import { randomBytes } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afkBucketFor, isWebBucket, isWindowBucket } from './aw';
import type { Capturer } from './capture';
import { parseIdentifier, type IssueRef, type PlanClient } from './client';
import type { Config } from './config';
import {
  blockMs,
  duration,
  filesTouched,
  sessionsOf,
  summarise,
  timeByAppOrSite,
  type Interval,
} from './report';
import { startReview, type Choice, type Decision, type Outcome } from './review';
import {
  deleteSession,
  isPaused,
  listShots,
  markSwept,
  openSession,
  saveSession,
  shotsDir,
  type Attach,
  type Session,
  uploadKey,
} from './store';
import type { AwReader } from './sync';
import {
  applyPrivate,
  attachDomains,
  blockOf,
  clipToIntervals,
  domainOf,
  dropShort,
  isBrowser,
  isPrivate,
  mergePieces,
  notAfkIntervals,
  piecesOf,
  splitLong,
  type AwEvent,
  type Block,
} from './transform';

export const SHOT_INTERVAL_MS = 5 * 60_000;
// How far back the front window is looked for.
const FRONT_LOOKBACK_MS = 2 * 60_000;
const AFK_LOOKBACK_MS = 10 * 60_000;
// A not-afk state that ended longer ago than this says nothing about now.
const AFK_STALE_MS = 3 * 60_000;

type Log = (message: string) => void;

const EDITOR_BUCKET = 'app.editor.activity';

function latest(events: AwEvent[]): AwEvent | null {
  return events.reduce<AwEvent | null>(
    (best, e) => (!best || Date.parse(e.timestamp) > Date.parse(best.timestamp) ? e : best),
    null,
  );
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

// When ActivityWatch cannot say what is in front, no screenshot is taken.
export async function frontStatus(
  aw: AwReader,
  config: Config,
  now: Date,
): Promise<'ok' | 'afk' | 'private' | 'unknown'> {
  if (!(await aw.ok())) return 'unknown';
  const buckets = await aw.buckets();
  const windowBucket = buckets.find((b) => isWindowBucket(b.id));
  if (!windowBucket) return 'unknown';
  const afk = afkBucketFor(windowBucket.id, buckets);
  if (!afk) return 'unknown';
  const state = latest(await aw.events(afk.id, new Date(now.getTime() - AFK_LOOKBACK_MS), now));
  if (!state) return 'unknown';
  if (state.data.status !== 'not-afk') return 'afk';
  if (now.getTime() - (Date.parse(state.timestamp) + state.duration * 1000) > AFK_STALE_MS) {
    return 'unknown';
  }
  const since = new Date(now.getTime() - FRONT_LOOKBACK_MS);
  const front = latest(await aw.events(windowBucket.id, since, now));
  if (!front) return 'unknown';
  const app = text(front.data.app);
  let domain: string | null = null;
  if (isBrowser(app)) {
    const web = await Promise.all(
      buckets.filter((b) => isWebBucket(b.id)).map((b) => aw.events(b.id, since, now)),
    );
    const tab = latest(web.flat());
    domain = tab ? domainOf(text(tab.data.url)) : null;
  }
  return isPrivate({ app, title: text(front.data.title), domain }, config.private)
    ? 'private'
    : 'ok';
}

function shotName(at: Date): string {
  return `shot-${at.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}.png`;
}

function shotTime(name: string): number {
  const m = /^shot-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.png$/.exec(name);
  return m ? Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`) : NaN;
}

export type ShotResult =
  'taken' | 'no-session' | 'paused' | 'recent' | 'afk' | 'private' | 'unknown' | 'unavailable';

export interface ShotDeps {
  aw: AwReader;
  capture: Capturer;
  now: () => Date;
  log: Log;
  // `start` and `watch` may both run; a shot newer than this means the other one took it.
  minGapMs: number;
}

// Returns one tick of the screenshot loop. A capture failure turns screenshots off for the
// rest of the run, with one warning.
export function screenshotter(deps: ShotDeps): (config: Config) => Promise<ShotResult> {
  let disabled = false;
  return async (config) => {
    const session = await openSession();
    if (!session) return 'no-session';
    if (isPaused(session)) return 'paused';
    if (disabled) return 'unavailable';
    const now = deps.now();
    const shots = await listShots(session.id);
    const last = shots.length ? shotTime(shots[shots.length - 1].name) : NaN;
    if (now.getTime() - last < deps.minGapMs) return 'recent';
    const status = await frontStatus(deps.aw, config, now);
    if (status !== 'ok') return status;
    const file = join(shotsDir(session.id), shotName(now));
    try {
      await deps.capture(file);
    } catch (err) {
      disabled = true;
      await rm(file, { force: true });
      deps.log(
        `screenshots are off for this run: ${err instanceof Error ? err.message : String(err)}`,
      );
      return 'unavailable';
    }
    return 'taken';
  };
}

export interface SessionDeps {
  client: PlanClient;
  aw: AwReader;
  now: () => Date;
  confirm: (question: string) => Promise<boolean>;
  openUrl: (url: string) => void;
  log: Log;
  reviewTimeoutMs?: number;
}

export async function startSession(
  deps: SessionDeps,
  identifier: string,
  agent: string | null,
): Promise<Session> {
  const open = await openSession();
  if (open) {
    throw new Error(`a session for ${open.identifier} is already open; finish or discard it first`);
  }
  const issue = await deps.client.issue(identifier);
  // The identifier names the session folder, so only the strict KEY-number form is used.
  const { key, number } = parseIdentifier(issue.identifier);
  issue.identifier = `${key}-${number}`;
  const columns = await deps.client.columns(key);
  const current = columns.find((c) => c.id === issue.columnId);
  const started = columns.find((c) => c.stateType === 'started');
  if (
    started &&
    current?.stateType !== 'started' &&
    (await deps.confirm(`Move ${issue.identifier} to "${started.name}"? (y/N)`))
  ) {
    await deps.client.moveIssue(issue, started);
  }
  const now = deps.now();
  const session: Session = {
    // The id is the docket's clientKey, so it is not guessable.
    id: `${issue.identifier}-${now.getTime()}-${randomBytes(6).toString('hex')}`,
    identifier: issue.identifier,
    issueId: issue.id,
    projectId: issue.projectId,
    title: issue.title,
    agent,
    startedAt: now.toISOString(),
    pauses: [],
  };
  await saveSession(session);
  deps.log(`session started for ${issue.identifier} ${issue.title}`);
  return session;
}

function intersectLength(a: Interval[], b: Interval[]): number {
  let total = 0;
  for (const x of a) {
    for (const y of b) total += Math.max(0, Math.min(x.end, y.end) - Math.max(x.start, y.start));
  }
  return total;
}

export interface Docket {
  session: Session;
  endedAt: string;
  blocks: Block[];
  activeMs: number;
  idleMs: number;
  // Base names of the files an editor saw in the active time, private ones left out.
  files: string[];
}

function overlaps(e: AwEvent, window: Interval[]): boolean {
  const start = Date.parse(e.timestamp);
  const end = start + e.duration * 1000;
  return window.some((w) => start < w.end && end > w.start);
}

// The same steps as buildBlocks, with the events also cut to the session window.
export async function buildDocket(
  aw: AwReader,
  config: Config,
  session: Session,
  end: Date,
): Promise<Docket> {
  const window = sessionsOf(session, end);
  const total = window.reduce((sum, i) => sum + i.end - i.start, 0);
  const start = new Date(session.startedAt);
  const blocks: Block[] = [];
  let files: string[] = [];
  let activeMs = total;
  if (await aw.ok()) {
    const buckets = await aw.buckets();
    const webIds = buckets.filter((b) => isWebBucket(b.id)).map((b) => b.id);
    const web = (await Promise.all(webIds.map((id) => aw.events(id, start, end)))).flat();
    for (const bucket of buckets.filter((b) => isWindowBucket(b.id))) {
      const afk = afkBucketFor(bucket.id, buckets);
      let pieces = clipToIntervals(piecesOf(await aw.events(bucket.id, start, end)), window);
      if (afk) {
        const notAfk = notAfkIntervals(await aw.events(afk.id, start, end));
        pieces = clipToIntervals(pieces, notAfk);
        activeMs = intersectLength(notAfk, window);
      }
      pieces = dropShort(splitLong(mergePieces(attachDomains(pieces, web))));
      blocks.push(...applyPrivate(pieces, config.private).map((p) => blockOf(config.device, p)));
    }
    const editors = buckets.filter((b) => b.type === EDITOR_BUCKET);
    const edits = (await Promise.all(editors.map((b) => aw.events(b.id, start, end)))).flat();
    files = filesTouched(
      edits
        .filter((e) => overlaps(e, window))
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)),
    ).filter((name) => !isPrivate({ app: '', title: name, domain: null }, config.private));
  }
  return {
    session,
    endedAt: end.toISOString(),
    blocks,
    activeMs,
    idleMs: Math.max(0, total - activeMs),
    files,
  };
}

function utc(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

// Window titles, app and site names, the ticket title, the agent name and the user name
// are not text the person wrote: in the comment they must not mention anyone (the zero-width
// space after '@', as in apps/api/src/modules/dockets/draft.ts) or render as markdown or
// HTML, which could load a remote image. ':' and 'www.' are escaped so no autolink forms.
export function inert(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_[\]()!<>|#~:]/g, '\\$&')
    .replace(/www\./gi, (m) => `${m.slice(0, 3)}\\.`)
    .replace(/@/g, '@\u200b');
}

// The docket covers the session's active time, sent or rejected, so outbox blocks keep only
// their parts outside it; otherwise approving both would count that time twice.
function sweepWindow(window: Interval[], now: Date): Promise<void> {
  return markSwept(
    window.flatMap((w) => [
      { source: 'activity' as const, ...w },
      { source: 'call' as const, ...w },
    ]),
    now.getTime(),
  );
}

export interface DocketText {
  who: string;
  device: string;
  blocks: Block[];
  outcome: Outcome;
  evidence: string;
  shots: Array<{ name: string; url: string }>;
  summary: string;
  // The file names the person ticked.
  files: string[];
}

export function docketMarkdown(docket: Docket, t: DocketText): string {
  const s = docket.session;
  const lines = [
    `## Evidence docket: ${s.identifier}${t.outcome === 'blocked' ? ' (blocked)' : ''}`,
    '',
    `- Who: ${inert(t.who)} (device ${inert(t.device)})`,
    ...(s.agent ? [`- Agent: ${inert(s.agent)}`] : []),
    `- Session: ${utc(s.startedAt)} to ${utc(docket.endedAt)}`,
    `- Active: ${duration(docket.activeMs)} (idle ${duration(docket.idleMs)})`,
    '',
    '### Summary',
    '',
    inert(t.summary),
    '',
    '### Timeline',
    '',
  ];
  if (t.blocks.length) {
    lines.push('| Start | End | Length | App | Site |', '| --- | --- | --- | --- | --- |');
    for (const b of t.blocks) {
      lines.push(
        `| ${b.startedAt.slice(11, 16)} | ${b.endedAt.slice(11, 16)} | ${duration(blockMs(b))} | ` +
          `${inert(b.app)} | ${inert(b.domain ?? '')} |`,
      );
    }
  } else {
    lines.push('No activity blocks.');
  }
  lines.push('', '### Sessions', '', '| Start | End | Length |', '| --- | --- | --- |');
  for (const w of sessionsOf(s, new Date(docket.endedAt))) {
    const from = new Date(w.start).toISOString();
    lines.push(
      `| ${utc(from)} | ${utc(new Date(w.end).toISOString())} | ${duration(w.end - w.start)} |`,
    );
  }
  const totals = timeByAppOrSite(t.blocks);
  lines.push('', '### Apps and sites', '');
  if (totals.length) {
    lines.push('| App or site | Time |', '| --- | --- |');
    for (const { name, ms } of totals) lines.push(`| ${inert(name)} | ${duration(ms)} |`);
  } else {
    lines.push('None.');
  }
  if (t.files.length) {
    lines.push('', '### Files', '', ...t.files.map((f) => `- ${inert(f)}`));
  }
  lines.push('', `Screenshots: ${t.shots.length}`);
  if (t.evidence.trim()) {
    const heading = t.outcome === 'blocked' ? 'Blocker' : 'Evidence this is complete';
    // Shown as the person typed it: escaped line by line, so it renders no markup.
    const evidence = t.evidence
      .trim()
      .split('\n')
      .map((line) => (line.trim() ? inert(line) : ''));
    lines.push('', `### ${heading}`, '', ...evidence);
  }
  if (t.shots.length) {
    lines.push('', '### Screenshots', '');
    for (const shot of t.shots) lines.push(`![${inert(shot.name)}](${shot.url})`);
  }
  return `${lines.join('\n')}\n`;
}

export interface FinishResult {
  decision: Decision | null;
  sentShots: string[];
  sentBlocks: number;
}

const ATTACHMENT_URL = /^\/attachments\/[0-9a-f-]{36}\/raw$/i;

// The form the web editor embeds an uploaded image by (attachmentMarkdown in
// apps/web/src/components/common/editor/attachmentEmbed.ts): the web origin's media route.
function embedUrl(url: string): string {
  if (!ATTACHMENT_URL.test(url)) throw new Error(`unexpected attachment URL from Plan: ${url}`);
  return `/media${url}`;
}

async function approve(
  deps: SessionDeps,
  config: Config,
  session: Session,
): Promise<{ decision: Decision; attach: Attach | null }> {
  const end = deps.now();
  const docket = await buildDocket(deps.aw, config, session, end);
  const shots = await listShots(session.id);
  const who = (await deps.client.me())?.name ?? config.device;
  const summaryOf = (
    choice: Pick<Choice, 'outcome' | 'evidence'>,
    blocks: Block[],
    shots: number,
  ) =>
    summarise({
      identifier: session.identifier,
      title: session.title,
      sessions: sessionsOf(session, end),
      activeMs: docket.activeMs,
      blocks,
      shots,
      outcome: choice.outcome,
      evidence: choice.evidence,
    });
  const sample = embedUrl('/attachments/00000000-0000-0000-0000-000000000000/raw');
  const baseBytes = Buffer.byteLength(
    docketMarkdown(docket, {
      who,
      device: config.device,
      blocks: docket.blocks,
      outcome: 'complete',
      evidence: '',
      shots: shots.map((s) => ({ name: s.name, url: sample })),
      summary: summaryOf({ outcome: 'complete', evidence: '' }, docket.blocks, shots.length),
      files: docket.files,
    }),
  );
  const review = await startReview({
    heading: `Evidence docket for ${session.identifier} ${session.title}`,
    blocks: docket.blocks,
    shots,
    docket: {
      identifier: session.identifier,
      filename: docketFilename(session, end.toISOString()),
      baseBytes,
      files: docket.files,
    },
    summarise: (choice) => {
      const keys = new Set(choice.blocks);
      return summaryOf(
        choice,
        docket.blocks.filter((b) => keys.has(b.sourceKey)),
        choice.shots.length,
      );
    },
    timeoutMs: deps.reviewTimeoutMs,
  });
  deps.log(`review the docket in your browser: ${review.url}`);
  deps.openUrl(review.url);
  const decision = await review.decision;
  if (!decision.approved) return { decision, attach: null };
  const keys = new Set(decision.blocks);
  const ticked = new Set(decision.shots);
  const blocks = docket.blocks.filter((b) => keys.has(b.sourceKey));
  const attach: Attach = {
    endedAt: docket.endedAt,
    who,
    outcome: decision.outcome,
    evidence: decision.evidence,
    activeMs: docket.activeMs,
    idleMs: docket.idleMs,
    blocks,
    shots: shots.filter((s) => ticked.has(s.name)).map((s) => s.name),
    summary: summaryOf(decision, blocks, ticked.size),
    files: decision.files,
    uploaded: {},
    docketFile: null,
    docket: null,
    blocksSent: false,
    outboxTrimmed: false,
  };
  session.attach = attach;
  await saveSession(session);
  for (const shot of shots) if (!ticked.has(shot.name)) await rm(shot.path, { force: true });
  return { decision, attach };
}

function docketFilename(session: Session, endedAt: string): string {
  return `docket-${session.identifier}-${endedAt.slice(0, 10)}.md`;
}

export async function finishSession(
  deps: SessionDeps,
  config: Config,
  identifier: string,
  options: { keep: boolean },
): Promise<FinishResult> {
  const session = await openSession();
  if (!session || session.identifier.toUpperCase() !== identifier.trim().toUpperCase()) {
    throw new Error(`no open session for ${identifier}. Run: plan-time status`);
  }
  let decision: Decision | null = null;
  let attach = session.attach ?? null;
  if (attach) {
    deps.log('resuming the attach you approved earlier; steps already done are skipped');
  } else {
    ({ decision, attach } = await approve(deps, config, session));
    if (!attach) {
      deps.log(
        `nothing sent (${decision.approved ? '' : decision.reason}); the session is still open`,
      );
      return { decision, sentShots: [], sentBlocks: 0 };
    }
  }

  const issue: IssueRef = { id: session.issueId, identifier: session.identifier };
  const step = async (done: () => void) => {
    done();
    await saveSession(session);
  };
  for (const name of attach.shots) {
    if (attach.uploaded[name]) continue;
    const bytes = await readFile(join(shotsDir(session.id), name));
    const uploaded = await deps.client.uploadAttachment(issue, name, 'image/png', bytes);
    await step(() => {
      attach.uploaded[name] = { id: uploaded.id, url: embedUrl(uploaded.url) };
    });
    deps.log(`attached ${name}`);
  }
  const docket: Docket = {
    session,
    endedAt: attach.endedAt,
    blocks: attach.blocks,
    activeMs: attach.activeMs,
    idleMs: attach.idleMs,
    files: attach.files ?? [],
  };
  const markdown = docketMarkdown(docket, {
    who: attach.who,
    device: config.device,
    blocks: attach.blocks,
    outcome: attach.outcome,
    evidence: attach.evidence,
    shots: attach.shots.map((name) => ({ name, url: attach.uploaded[name].url })),
    summary: attach.summary ?? '',
    files: attach.files ?? [],
  });
  const filename = docketFilename(session, attach.endedAt);
  if (typeof attach.docketFile !== 'string') {
    const file = await deps.client.uploadAttachment(
      issue,
      filename,
      'text/markdown',
      Buffer.from(markdown),
    );
    await step(() => (attach.docketFile = file.id));
    deps.log(`attached ${filename}`);
  }
  if (!attach.docket) {
    const stamped = await deps.client.createDocket(issue, {
      clientKey: session.id,
      outcome: attach.outcome,
      evidence: attach.evidence,
      ...(attach.summary ? { summary: attach.summary } : {}),
      body: markdown,
      device: config.device,
      sessionStartedAt: session.startedAt,
      sessionEndedAt: attach.endedAt,
      activeSeconds: Math.floor(attach.activeMs / 1000),
      attachmentIds: [
        ...attach.shots.map((name) => attach.uploaded[name].id),
        attach.docketFile as string,
      ],
    });
    await step(() => (attach.docket = { id: stamped.id, number: stamped.number }));
  }
  if (!attach.blocksSent) {
    if (attach.blocks.length) {
      // Window titles stay on this computer, as in the sweep.
      const blocks = [];
      for (const b of attach.blocks) {
        blocks.push({
          ...b,
          sourceKey: await uploadKey(b.sourceKey),
          title: '',
          detail: { via: 'session' },
          issueId: session.issueId,
        });
      }
      await deps.client.uploadBlocks(config.device, blocks);
      deps.log(`sent ${attach.blocks.length} time blocks against ${session.identifier}`);
    }
    await step(() => (attach.blocksSent = true));
  }
  if (!attach.outboxTrimmed) {
    await sweepWindow(sessionsOf(session, new Date(attach.endedAt)), deps.now());
    await step(() => (attach.outboxTrimmed = true));
  }

  if (attach.outcome === 'blocked') {
    deps.log(
      `${session.identifier} stays open: docket ${attach.docket!.number} records the blocker`,
    );
  } else {
    deps.log(`sent for review: ${attach.docket!.number}`);
  }
  if (options.keep) deps.log(`session kept in ${shotsDir(session.id)}`);
  else await deleteSession(session.id);
  return { decision, sentShots: attach.shots, sentBlocks: attach.blocks.length };
}

export async function pauseSession(paused: boolean, now: Date): Promise<Session> {
  const session = await openSession();
  if (!session) throw new Error('no open session');
  if (paused === isPaused(session)) return session;
  if (paused) session.pauses.push({ from: now.toISOString(), to: null });
  else session.pauses[session.pauses.length - 1].to = now.toISOString();
  await saveSession(session);
  return session;
}
