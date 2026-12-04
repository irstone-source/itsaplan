import type { Outcome } from './review';
import type { Session } from './store';
import type { AwEvent, Block } from './transform';

// The plain report of a work session. Nothing here reads a window title.

export interface Interval {
  start: number;
  end: number;
}

const MAX_FILES = 50;
const MAX_SUMMARY = 2000;
const MAX_EVIDENCE = 200;

// The session's active stretches: its time with the pauses taken out.
export function sessionsOf(session: Pick<Session, 'startedAt' | 'pauses'>, end: Date): Interval[] {
  const out: Interval[] = [];
  let from = Date.parse(session.startedAt);
  for (const pause of session.pauses) {
    const at = Date.parse(pause.from);
    if (at > from) out.push({ start: from, end: Math.min(at, end.getTime()) });
    from = pause.to ? Date.parse(pause.to) : Infinity;
  }
  if (from < end.getTime()) out.push({ start: from, end: end.getTime() });
  return out;
}

export function duration(ms: number): string {
  const m = Math.round(ms / 60_000);
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
}

export function blockMs(b: Block): number {
  return Date.parse(b.endedAt) - Date.parse(b.startedAt);
}

// Time per site, else per app, longest first.
export function timeByAppOrSite(blocks: Block[]): Array<{ name: string; ms: number }> {
  const totals = new Map<string, number>();
  for (const b of blocks) {
    const name = b.domain ?? b.app;
    totals.set(name, (totals.get(name) ?? 0) + blockMs(b));
  }
  return [...totals]
    .map(([name, ms]) => ({ name, ms }))
    .sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name));
}

// The base names of the files an editor watcher saw, without their folders.
export function filesTouched(events: AwEvent[]): string[] {
  const names = new Set<string>();
  for (const e of events) {
    const file = typeof e.data.file === 'string' ? e.data.file : '';
    const name = file.split(/[\\/]/).pop()?.trim() ?? '';
    if (name) names.add(name);
    if (names.size >= MAX_FILES) break;
  }
  return [...names];
}

const londonDay = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const londonClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function list(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

function firstLine(text: string): string {
  const line = text.trim().split('\n')[0]!.replace(/\s+/g, ' ').trim();
  return line.slice(0, MAX_EVIDENCE).replace(/[.!?\s]+$/, '');
}

export interface SummaryInput {
  identifier: string;
  title: string;
  sessions: Interval[];
  activeMs: number;
  // Only the blocks and screenshots the person left ticked.
  blocks: Block[];
  shots: number;
  outcome: Outcome;
  evidence: string;
}

// One paragraph, the same for the same input. No window title, file name or folder.
export function summarise(input: SummaryInput): string {
  const first = input.sessions[0];
  const last = input.sessions.at(-1);
  let when = ` for ${duration(input.activeMs)}`;
  if (input.sessions.length > 1) when += ` across ${input.sessions.length} sessions`;
  if (first && last) {
    const from = new Date(first.start);
    const to = new Date(last.end);
    const day = londonDay.format(from);
    when +=
      day === londonDay.format(to)
        ? ` on ${day}, between ${londonClock.format(from)} and ${londonClock.format(to)}`
        : `, from ${day} ${londonClock.format(from)} to ${londonDay.format(to)} ${londonClock.format(to)}`;
  }
  const sentences = [`Worked on ${`${input.identifier} ${input.title}`.trim()}${when}.`];
  const top = timeByAppOrSite(input.blocks).slice(0, 3);
  if (top.length) {
    sentences.push(
      `Most of the time was in ${list(top.map((a) => `${a.name} (${duration(a.ms)})`))}.`,
    );
  }
  if (input.shots > 0) {
    sentences.push(`${input.shots} screenshot${input.shots === 1 ? '' : 's'} attached.`);
  }
  const evidence = firstLine(input.evidence);
  if (input.outcome === 'blocked') {
    sentences.push(`Outcome: blocked.${evidence ? ` Blocker: ${evidence}.` : ''}`);
  } else {
    sentences.push(`Outcome: complete.${evidence ? ` Evidence: ${evidence}.` : ''}`);
  }
  return sentences.join(' ').slice(0, MAX_SUMMARY);
}
