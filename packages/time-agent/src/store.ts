import { createHash, createHmac, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { MIN_BLOCK_MS, type Block } from './transform';

// What waits on this machine for the person's approval: blocks in the outbox, and the open
// work session with its screenshots.

export function dataDir(): string {
  const home = process.env.PLAN_TIME_HOME;
  return home ? join(home, 'data') : join(homedir(), '.local', 'share', 'plan-time');
}

async function ensureDir(path: string): Promise<string> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  return path;
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

async function listDir(path: string): Promise<string[]> {
  try {
    return (await readdir(path)).sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

function outboxDir(): string {
  return join(dataDir(), 'outbox');
}

interface Span {
  start: number;
  end: number;
}

type Swept = Partial<Record<Block['source'], Span[]>>;

// A sync reads back up to 7 days, so a swept span is kept a little longer than that.
const SWEPT_KEEP_MS = 9 * 24 * 60 * 60_000;

function sweptPath(): string {
  return join(dataDir(), 'swept.json');
}

async function readSwept(): Promise<Swept> {
  return (await readJson<Swept>(sweptPath())) ?? {};
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

// The parts of a block outside the time already swept from its source. A block that is still
// growing, or a call read again, comes back from a sync with the same key; only its unswept
// part may be offered again. A part that starts later than the block is keyed by the block's
// key and its own start, and a cut part shorter than a block is dropped.
export function unswept(block: Block, swept: Swept): Block[] {
  const start = Date.parse(block.startedAt);
  const end = Date.parse(block.endedAt);
  let parts: Span[] = [{ start, end }];
  for (const cut of swept[block.source] ?? []) {
    parts = parts.flatMap((p) =>
      [
        { start: p.start, end: Math.min(p.end, cut.start) },
        { start: Math.max(p.start, cut.end), end: p.end },
      ].filter((q) => q.end > q.start),
    );
  }
  if (parts.length === 1 && parts[0]!.start === start && parts[0]!.end === end) return [block];
  return parts
    .filter((p) => p.end - p.start >= MIN_BLOCK_MS)
    .map((p) => ({
      ...block,
      sourceKey:
        p.start === start
          ? block.sourceKey
          : createHash('sha256')
              .update(`${block.sourceKey}|${iso(p.start)}`)
              .digest('hex'),
      startedAt: iso(p.start),
      endedAt: iso(p.end),
    }));
}

async function writeOutbox(blocks: Block[], merge: boolean): Promise<void> {
  const byDay = new Map<string, Block[]>();
  for (const block of blocks) {
    const day = block.startedAt.slice(0, 10);
    byDay.set(day, [...(byDay.get(day) ?? []), block]);
  }
  const dir = await ensureDir(outboxDir());
  for (const [day, added] of byDay) {
    const path = join(dir, `${day}.json`);
    const merged = new Map(
      (merge ? ((await readJson<Block[]>(path)) ?? []) : []).map((b) => [b.sourceKey, b]),
    );
    for (const block of added) merged.set(block.sourceKey, block);
    await writeJson(
      path,
      [...merged.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
    );
  }
}

// One file per day of the block's start; a block's key fixes its start minute, so a block
// that grew since the last sync replaces its earlier copy in the same file.
export async function addToOutbox(blocks: Block[]): Promise<number> {
  const swept = await readSwept();
  await writeOutbox(
    blocks.flatMap((b) => unswept(b, swept)),
    true,
  );
  return blocks.length;
}

export async function readOutbox(): Promise<Block[]> {
  const out: Block[] = [];
  for (const name of await listDir(outboxDir())) {
    if (name.endsWith('.json'))
      out.push(...((await readJson<Block[]>(join(outboxDir(), name))) ?? []));
  }
  return out;
}

export function spansOf(blocks: Block[]): Array<Span & { source: Block['source'] }> {
  return blocks.map((b) => ({
    source: b.source,
    start: Date.parse(b.startedAt),
    end: Date.parse(b.endedAt),
  }));
}

// Records time as dealt with, sent or deleted, and takes it out of every block waiting in
// the outbox, including a copy that a concurrent sync extended since it was read.
export async function markSwept(
  spans: Array<Span & { source: Block['source'] }>,
  now = Date.now(),
): Promise<void> {
  const swept = await readSwept();
  for (const span of spans) {
    swept[span.source] = [...(swept[span.source] ?? []), { start: span.start, end: span.end }];
  }
  const kept: Swept = {};
  for (const source of Object.keys(swept) as Array<Block['source']>) {
    const merged: Span[] = [];
    for (const span of [...swept[source]!].sort((a, b) => a.start - b.start)) {
      const last = merged[merged.length - 1];
      if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
      else merged.push({ ...span });
    }
    swept[source] = merged;
    kept[source] = merged.filter((s) => s.end > now - SWEPT_KEEP_MS);
  }
  const waiting = await readOutbox();
  await rm(outboxDir(), { recursive: true, force: true });
  await writeOutbox(
    waiting.flatMap((b) => unswept(b, swept)),
    false,
  );
  await ensureDir(dataDir());
  await writeJson(sweptPath(), kept);
}

// The key a block is uploaded under: a keyed hash of its local key, so the server cannot
// test a guessed window title against it. The secret never leaves this computer.
export async function uploadKey(sourceKey: string): Promise<string> {
  return createHmac('sha256', await deviceSecret())
    .update(sourceKey)
    .digest('hex');
}

async function deviceSecret(): Promise<string> {
  const path = join(dataDir(), 'secret');
  try {
    return (await readFile(path, 'utf8')).trim();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  await ensureDir(dataDir());
  const secret = randomBytes(32).toString('hex');
  await writeFile(path, `${secret}\n`, { mode: 0o600, flag: 'wx' }).catch(
    (err: NodeJS.ErrnoException) => {
      if (err.code !== 'EEXIST') throw err;
    },
  );
  return (await readFile(path, 'utf8')).trim();
}

export type Pile = 'ticket' | 'new' | 'internal' | 'personal' | 'unclear';

export interface SweepRow {
  pile: Pile;
  blocks: Block[];
  // 'ticket': the chosen ticket. 'new': set once its ticket is created.
  issueId: number | null;
  // 'new': index into SweepRecord.tickets.
  ticket: number | null;
}

// An approved sweep. Each step is recorded as it completes, so a `review` run again after a
// failure resumes instead of creating a ticket or sending a block twice.
export interface SweepRecord {
  id: string;
  rows: SweepRow[];
  tickets: Array<{
    projectKey: string;
    title: string;
    // Set before the ticket is asked for, so a resumed run looks for it first.
    requested?: boolean;
    created: { id: number; identifier: string } | null;
  }>;
  blocksSent: boolean;
  // The local keys of blocks Plan refused: their ticket is one the person cannot edit.
  refused?: string[];
  // The London day the person approved the sweep on; day totals count back from it.
  approvedOn?: string;
  totalsSent: boolean;
}

function sweepPath(): string {
  return join(dataDir(), 'sweep.json');
}

export function readSweep(): Promise<SweepRecord | null> {
  return readJson<SweepRecord>(sweepPath());
}

export async function saveSweep(sweep: SweepRecord): Promise<void> {
  await ensureDir(dataDir());
  await writeJson(sweepPath(), sweep);
}

export async function deleteSweep(): Promise<void> {
  await rm(sweepPath(), { force: true });
}

export interface Session {
  id: string;
  identifier: string;
  issueId: number;
  projectId: number;
  title: string;
  agent: string | null;
  startedAt: string;
  // Each pause; `to` is null while the session is paused.
  pauses: Array<{ from: string; to: string | null }>;
  // Set once the person approves the docket. Each step is recorded as it completes, so a
  // `finish` run again after a failure resumes instead of uploading twice.
  attach?: Attach;
}

export interface Attach {
  endedAt: string;
  who: string;
  // 'complete' with the evidence it is done, or 'blocked' with the blocker.
  outcome: 'complete' | 'blocked';
  evidence: string;
  activeMs: number;
  idleMs: number;
  // The ticked blocks and screenshot names.
  blocks: Block[];
  shots: string[];
  // The summary built from the ticked items, and the ticked file names. Absent on a session
  // approved by an older plan-time.
  summary?: string;
  files?: string[];
  // Screenshot name → the URL it is embedded by.
  uploaded: Record<string, { id: string; url: string }>;
  // The publicId of the uploaded docket markdown.
  docketFile: string | null;
  // The stamped docket Plan made from the session.
  docket: { id: number; number: string } | null;
  blocksSent: boolean;
  outboxTrimmed: boolean;
}

function sessionsDir(): string {
  return join(dataDir(), 'sessions');
}

export function sessionDir(id: string): string {
  return join(sessionsDir(), id);
}

export function shotsDir(id: string): string {
  return join(sessionDir(id), 'shots');
}

export function isPaused(session: Session): boolean {
  return session.pauses.some((p) => p.to === null);
}

export async function openSession(): Promise<Session | null> {
  for (const id of await listDir(sessionsDir())) {
    const session = await readJson<Session>(join(sessionDir(id), 'session.json'));
    if (session) return session;
  }
  return null;
}

export async function saveSession(session: Session): Promise<void> {
  await ensureDir(shotsDir(session.id));
  await writeJson(join(sessionDir(session.id), 'session.json'), session);
}

export async function deleteSession(id: string): Promise<void> {
  await rm(sessionDir(id), { recursive: true, force: true });
}

export interface Shot {
  name: string;
  path: string;
  bytes: number;
}

export async function listShots(id: string): Promise<Shot[]> {
  const shots: Shot[] = [];
  for (const name of await listDir(shotsDir(id))) {
    if (!name.endsWith('.png')) continue;
    const path = join(shotsDir(id), name);
    const info = await stat(path);
    shots.push({ name, path, bytes: info.size });
  }
  return shots;
}
