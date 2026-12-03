import { randomBytes } from 'node:crypto';
import {
  parseIdentifier,
  type DayTotal,
  type OpenTicket,
  type OutgoingBlock,
  type PlanClient,
  type ProjectOption,
} from './client';
import type { Config } from './config';
import { esc, serveReview } from './review';
import {
  deleteSweep,
  markSwept,
  readOutbox,
  readSweep,
  saveSweep,
  spansOf,
  uploadKey,
  type Pile,
  type SweepRecord,
  type SweepRow,
} from './store';
import type { Block } from './transform';

// The end-of-day sweep: the person puts each group of outbox blocks in a pile on a local
// page. Ticket piles send their blocks without window titles, internal and unclear time
// leaves as one total per day, and personal time is deleted unsent.

const PILES: Pile[] = ['ticket', 'new', 'internal', 'personal', 'unclear'];
const DAY_SECONDS = 86_400;
// The api accepts day totals from 8 London days back; one day is kept spare.
const TOTALS_MAX_AGE_DAYS = 7;
const MAX_TITLE = 300;
// Follows issueRefs in apps/api/src/modules/rize/match.ts.
const TICKET_REF = /\b([A-Z][A-Z0-9]{1,9})-(\d+)\b/g;

const LONDON = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function londonDay(at: Date | string): string {
  return LONDON.format(typeof at === 'string' ? new Date(at) : at);
}

// The first London day a sweep approved on `day` reports totals for.
function oldestDay(day: string): string {
  return addDays(day, -TOTALS_MAX_AGE_DAYS);
}

function addDays(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

function seconds(block: Block): number {
  return Math.max(0, Math.round((Date.parse(block.endedAt) - Date.parse(block.startedAt)) / 1000));
}

export interface Group {
  id: string;
  day: string;
  app: string;
  domain: string | null;
  blocks: Block[];
  // The first ticket identifier in a window title, to start the row with.
  ref: string | null;
}

export function groupRows(blocks: Block[]): Group[] {
  const groups = new Map<string, Group>();
  const sorted = [...blocks].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  for (const block of sorted) {
    const day = londonDay(block.startedAt);
    const key = JSON.stringify([day, block.app, block.domain]);
    let group = groups.get(key);
    if (!group) {
      group = {
        id: `r${groups.size}`,
        day,
        app: block.app,
        domain: block.domain,
        blocks: [],
        ref: null,
      };
      groups.set(key, group);
    }
    group.blocks.push(block);
    if (!group.ref) {
      const match = [...block.title.matchAll(TICKET_REF)][0];
      if (match) group.ref = `${match[1]}-${match[2]}`;
    }
  }
  return [...groups.values()].sort(
    (a, b) => a.day.localeCompare(b.day) || a.app.localeCompare(b.app),
  );
}

const LONDON_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  hour: '2-digit',
  minute: '2-digit',
});

function hhmm(iso: string): string {
  return LONDON_TIME.format(new Date(iso));
}

// '2026-12-02' as 'Wed 2 Dec'.
export function dayLabel(day: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
    .format(new Date(`${day}T12:00:00Z`))
    .replace(',', '');
}

function length(totalSeconds: number): string {
  const m = Math.round(totalSeconds / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
}

function page(
  groups: Group[],
  tickets: OpenTicket[],
  projects: ProjectOption[],
  device: string,
  oldest: string,
): string {
  const rows = groups
    .map((g) => {
      const total = g.blocks.reduce((sum, b) => sum + seconds(b), 0);
      const blocks = g.blocks
        .map(
          (b) =>
            `<tr><td class="when">${hhmm(b.startedAt)} to ${hhmm(b.endedAt)}</td><td>${length(seconds(b))}</td><td>${esc(b.title)}</td></tr>`,
        )
        .join('');
      return `<section class="row" data-id="${g.id}">
<div class="head"><span class="day">${esc(dayLabel(g.day))}</span> <strong>${esc(g.app)}</strong>${g.domain ? ` <span class="site">${esc(g.domain)}</span>` : ''} <span class="len">${length(total)}</span></div>
<div class="pick"><select class="pile" aria-label="Pile"><option value="">Choose a pile</option><option value="ticket">Client work: existing ticket</option><option value="new">Client work: new ticket</option><option value="internal">Internal or admin</option><option value="personal">Personal or break</option><option value="unclear">Unclear</option></select>
<span class="for-ticket" hidden><input class="ticket" list="tickets" placeholder="CON-12" size="12" aria-label="Ticket"></span>
<span class="for-new" hidden><select class="project" aria-label="Project"><option value="">Project</option>${projects.map((p) => `<option value="${esc(p.ref)}">${esc(p.key)} ${esc(p.name)}</option>`).join('')}</select> <input class="title" maxlength="${MAX_TITLE}" placeholder="Ticket title" size="32" aria-label="Ticket title"></span></div>
<details><summary>${g.blocks.length} block${g.blocks.length === 1 ? '' : 's'} (window titles stay on this computer)</summary><table>${blocks}</table></details>
</section>`;
    })
    .join('');
  const data = JSON.stringify({
    rows: groups.map((g) => ({
      id: g.id,
      day: g.day,
      label: dayLabel(g.day),
      ref: g.ref,
      count: g.blocks.length,
      seconds: g.blocks.reduce((sum, b) => sum + seconds(b), 0),
    })),
    tickets: tickets.map((t) => t.identifier),
    oldest,
    oldestLabel: dayLabel(oldest),
  }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>plan-time sweep</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;margin:0 auto;max-width:860px;padding:16px;color:#1b1b1b;background:#fff}
h1{font-size:22px;margin:8px 0}h2{font-size:17px;margin:24px 0 8px}
.banner{background:#e7f6ec;border:1px solid #86c99b;padding:10px 14px;border-radius:6px;font-weight:600}
.rules{padding-left:20px;margin:8px 0}
.row{border-bottom:1px solid #ddd;padding:10px 0}.head{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline}
.day{color:#555;min-width:84px}.site{color:#555}.len{margin-left:auto;font-variant-numeric:tabular-nums}
.pick{margin:8px 0;display:flex;flex-wrap:wrap;gap:8px}.pick input,.pick select{max-width:100%}
details{color:#555}table{border-collapse:collapse;width:100%}td{border-bottom:1px solid #eee;padding:2px 6px;vertical-align:top;overflow-wrap:anywhere}
.when{white-space:nowrap}
.uploads{background:#f6f6f6;border:1px solid #ddd;padding:10px 14px;border-radius:6px}
.note{color:#8a4b00}input,select{font:inherit;padding:4px 6px}
button{font:inherit;padding:8px 18px;margin:0 8px 8px 0;cursor:pointer}
</style></head><body>
<p class="banner">Nothing on this page has been sent yet.</p>
<h1>Your time on ${esc(device)}</h1>
<p>Put each row in a pile, then press Send.</p>
<ul class="rules"><li>Client work: logged on the ticket with start, end, app and site. No window title.</li><li>Internal and unclear: one total per day.</li><li>Personal: deleted from this computer, never sent.</li></ul>
<datalist id="tickets">${tickets.map((t) => `<option value="${esc(t.identifier)}">${esc(t.identifier)} ${esc(t.title)}</option>`).join('')}</datalist>
<p><button id="rest">Set the rest to Internal</button></p>
${rows}
<h2>What Send will upload</h2>
<div class="uploads"><ul id="uploads"></ul></div>
<p class="note" id="need"></p>
<p><button id="go" disabled>Send</button><button id="cancel">Cancel</button></p>
<script>
const DATA = ${data};
const TOKEN = new URLSearchParams(location.search).get('token');
const rowEl = (id) => document.querySelector('.row[data-id="' + id + '"]');
const field = (id, cls) => rowEl(id).querySelector('.' + cls).value.trim();
const hm = (s) => { const m = Math.round(s / 60); return m >= 60 ? Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm' : m + 'm'; };
for (const r of DATA.rows) if (r.ref) { rowEl(r.id).querySelector('.pile').value = 'ticket'; rowEl(r.id).querySelector('.ticket').value = r.ref; }
function choice(r) {
  const pile = field(r.id, 'pile');
  if (pile === 'ticket') return { pile, ticket: field(r.id, 'ticket').toUpperCase() };
  if (pile === 'new') {
    const select = rowEl(r.id).querySelector('.project');
    return { pile, project: field(r.id, 'project'), projectName: select.value ? select.selectedOptions[0].text : '', title: field(r.id, 'title') };
  }
  return { pile };
}
function missing(c) {
  if (!c.pile) return 'Choose a pile for every row.';
  if (c.pile === 'ticket' && !/^[A-Z][A-Z0-9]*-\\d+$/.test(c.ticket)) return 'Choose or type a ticket like CON-12 for every client work row.';
  if (c.pile === 'new' && (!c.project || !c.title)) return 'Choose a project and write a title for every new ticket.';
  return '';
}
function update() {
  const items = [];
  const totals = {};
  const tickets = {};
  let personal = 0;
  let need = '';
  for (const r of DATA.rows) {
    const el = rowEl(r.id);
    const c = choice(r);
    el.querySelector('.for-ticket').hidden = c.pile !== 'ticket';
    el.querySelector('.for-new').hidden = c.pile !== 'new';
    need = need || missing(c);
    if (c.pile === 'personal') personal += r.count;
    if (c.pile === 'internal' || c.pile === 'unclear') {
      if (r.day < DATA.oldest) continue;
      const t = (totals[r.day] = totals[r.day] || { label: r.label, internal: 0, unclear: 0 });
      t[c.pile] += r.seconds;
    }
    if ((c.pile === 'ticket' && c.ticket) || (c.pile === 'new' && c.project && c.title)) {
      const key = c.pile === 'ticket' ? c.ticket : 'a new ticket in ' + c.projectName + ' called "' + c.title + '", labelled Scope change';
      tickets[key] = (tickets[key] || 0) + r.count;
    }
  }
  for (const [key, n] of Object.entries(tickets)) {
    if (key.startsWith('a new ticket')) items.push(key);
    items.push(n + ' time block' + (n === 1 ? '' : 's') + ' logged against ' + (key.startsWith('a new ticket') ? 'that ticket' : key) + ': start, end, app and site, no window title');
  }
  for (const [, t] of Object.entries(totals).sort()) {
    const parts = [];
    if (t.internal) parts.push('internal ' + hm(t.internal));
    if (t.unclear) parts.push('unclear ' + hm(t.unclear));
    items.push(t.label + ': ' + parts.join(', ') + ' (one total for the day)');
  }
  if (personal) items.push(personal + ' personal block' + (personal === 1 ? '' : 's') + ': deleted from this computer, not sent');
  if (DATA.rows.some((r) => r.day < DATA.oldest)) items.push('Internal and unclear time from before ' + DATA.oldestLabel + ' is too old to send: it is deleted, not sent');
  const list = document.getElementById('uploads');
  list.innerHTML = '';
  for (const text of items) { const li = document.createElement('li'); li.textContent = text; list.append(li); }
  document.getElementById('need').textContent = need;
  document.getElementById('go').disabled = !!need;
}
document.addEventListener('change', update);
document.addEventListener('input', update);
update();
document.getElementById('rest').onclick = () => {
  for (const r of DATA.rows) { const s = rowEl(r.id).querySelector('.pile'); if (!s.value) s.value = 'internal'; }
  update();
};
async function post(path, body) {
  const res = await fetch(path + '?token=' + encodeURIComponent(TOKEN), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (res.ok) { document.body.innerHTML = '<p class="banner">Done. The terminal shows what was sent. You can close this tab.</p>'; return; }
  const error = (await res.json().catch(() => ({}))).error;
  document.getElementById('need').textContent = error || 'Failed: ' + res.status;
}
document.getElementById('go').onclick = () => {
  const rows = {};
  for (const r of DATA.rows) rows[r.id] = choice(r);
  post('approve', { rows });
};
document.getElementById('cancel').onclick = () => post('cancel', {});
</script></body></html>`;
}

type Choice = Record<string, unknown>;

// Turns the posted piles into a sweep record, or says why they cannot be sent.
export async function approveSweep(
  groups: Group[],
  body: Record<string, unknown>,
  open: OpenTicket[],
  projects: ProjectOption[],
  client: Pick<PlanClient, 'issue'>,
): Promise<Omit<SweepRecord, 'id'> | { error: string }> {
  const posted = (body.rows && typeof body.rows === 'object' ? body.rows : {}) as Record<
    string,
    Choice
  >;
  const rows: SweepRow[] = [];
  const tickets: SweepRecord['tickets'] = [];
  for (const group of groups) {
    const choice = posted[group.id];
    const pile = choice?.pile as Pile;
    if (!choice || !PILES.includes(pile)) return { error: 'Choose a pile for every row.' };
    const row: SweepRow = { pile, blocks: group.blocks, issueId: null, ticket: null };
    if (pile === 'ticket') {
      const typed = typeof choice.ticket === 'string' ? choice.ticket.trim().toUpperCase() : '';
      const known = open.find((t) => t.identifier.toUpperCase() === typed);
      if (known) row.issueId = known.id;
      else {
        try {
          parseIdentifier(typed);
          row.issueId = (await client.issue(typed)).id;
        } catch {
          return { error: `Ticket ${typed || '(none)'} was not found.` };
        }
      }
    }
    if (pile === 'new') {
      const project = projects.find((p) => p.ref === choice.project);
      const title =
        typeof choice.title === 'string' ? choice.title.replace(/\s+/g, ' ').trim() : '';
      if (!project) return { error: 'Choose a project for every new ticket.' };
      if (!title || title.length > MAX_TITLE) {
        return { error: `Write a title of 1 to ${MAX_TITLE} characters for every new ticket.` };
      }
      let index = tickets.findIndex((t) => t.projectKey === project.ref && t.title === title);
      if (index < 0) index = tickets.push({ projectKey: project.ref, title, created: null }) - 1;
      row.ticket = index;
    }
    rows.push(row);
  }
  return { rows, tickets, blocksSent: false, totalsSent: false };
}

// Internal and unclear seconds per London day, from `oldest` on, each capped at one day.
export function dayTotals(rows: SweepRow[], oldest: string): DayTotal[] {
  const days = new Map<string, DayTotal>();
  for (const row of rows) {
    if (row.pile !== 'internal' && row.pile !== 'unclear') continue;
    for (const block of row.blocks) {
      const date = londonDay(block.startedAt);
      if (date < oldest) continue;
      const day = days.get(date) ?? { date, internalSeconds: 0, unclearSeconds: 0 };
      if (row.pile === 'internal') day.internalSeconds += seconds(block);
      else day.unclearSeconds += seconds(block);
      days.set(date, day);
    }
  }
  return [...days.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      date: d.date,
      internalSeconds: Math.min(d.internalSeconds, DAY_SECONDS),
      unclearSeconds: Math.min(d.unclearSeconds, DAY_SECONDS),
    }));
}

// What a ticket pile sends of a block: no window title, no call detail, and a key the
// title cannot be recovered from.
async function outgoing(
  block: Block,
  issueId: number,
  via: 'sweep' | 'sweep-new',
): Promise<OutgoingBlock> {
  return {
    ...block,
    sourceKey: await uploadKey(block.sourceKey),
    title: '',
    detail: { via },
    issueId,
  };
}

async function send(
  sweep: SweepRecord,
  config: Config,
  client: PlanClient,
  log: (message: string) => void,
  now: Date,
): Promise<number> {
  for (const ticket of sweep.tickets) {
    if (ticket.created) continue;
    // A run that stopped after asking for the ticket may have created it already.
    const made = ticket.requested
      ? (await client.openTickets()).find(
          (t) => ticket.projectKey.split('.').pop() === t.projectKey && t.title === ticket.title,
        )
      : undefined;
    if (made) {
      ticket.created = { id: made.id, identifier: made.identifier };
    } else {
      ticket.requested = true;
      await saveSweep(sweep);
      const created = await client.createTicket(ticket.projectKey, ticket.title);
      ticket.created = { id: created.id, identifier: created.identifier };
      log(`created ${created.identifier} (Scope change): ${ticket.title}`);
    }
    await saveSweep(sweep);
  }
  const outgoingBlocks: OutgoingBlock[] = [];
  const byUploadKey = new Map<string, Block>();
  for (const row of sweep.rows) {
    const issueId =
      row.pile === 'ticket'
        ? row.issueId
        : row.pile === 'new' && row.ticket !== null
          ? sweep.tickets[row.ticket]!.created!.id
          : null;
    if (issueId === null) continue;
    for (const block of row.blocks) {
      const sent = await outgoing(block, issueId, row.pile === 'new' ? 'sweep-new' : 'sweep');
      byUploadKey.set(sent.sourceKey, block);
      outgoingBlocks.push(sent);
    }
  }
  if (!sweep.blocksSent) {
    if (outgoingBlocks.length) {
      const result = await client.uploadBlocks(config.device, outgoingBlocks);
      sweep.refused = result.refused.map((key) => byUploadKey.get(key)?.sourceKey ?? key);
      const logged = outgoingBlocks.length - result.refused.length;
      log(`sent ${logged} time block${logged === 1 ? '' : 's'} to tickets`);
      if (result.refused.length) {
        log(
          `${result.refused.length} block${result.refused.length === 1 ? ' was' : 's were'} ` +
            'not logged: you cannot edit that ticket. They are still waiting; run plan-time ' +
            'review again to choose another.',
        );
      }
    }
    sweep.blocksSent = true;
    await saveSweep(sweep);
  }
  if (!sweep.totalsSent) {
    const days = dayTotals(sweep.rows, oldestDay(sweep.approvedOn ?? londonDay(now)));
    const sendable = days.filter((d) => d.date >= oldestDay(londonDay(now)));
    if (sendable.length < days.length) {
      log(
        `internal and unclear time for ${days.length - sendable.length} day` +
          `${days.length - sendable.length === 1 ? ' is' : 's is'} now too old for Plan and ` +
          'was deleted, not sent',
      );
    }
    if (sendable.length) {
      await client.dayTotals(config.device, sweep.id, sendable);
      log(
        `sent internal and unclear totals for ${sendable.length} ` +
          `day${sendable.length === 1 ? '' : 's'}`,
      );
    }
    sweep.totalsSent = true;
    await saveSweep(sweep);
  }
  const refused = new Set(sweep.refused ?? []);
  await markSwept(
    spansOf(sweep.rows.flatMap((r) => r.blocks).filter((b) => !refused.has(b.sourceKey))),
    now.getTime(),
  );
  const personal = sweep.rows.filter((r) => r.pile === 'personal').flatMap((r) => r.blocks).length;
  if (personal) log(`deleted ${personal} personal blocks from this computer`);
  await deleteSweep();
  return outgoingBlocks.length - refused.size;
}

export interface ReviewOptions {
  log: (message: string) => void;
  openUrl: (url: string) => void;
  reviewTimeoutMs?: number;
  now?: Date;
}

// Sorts the outbox into piles on the local page and sends what each pile sends. Returns the
// number of blocks logged on tickets. A sweep that stopped part way is finished before
// anything new is shown.
export async function reviewOutbox(
  config: Config,
  client: PlanClient,
  options: ReviewOptions,
): Promise<number> {
  const { log } = options;
  const now = options.now ?? new Date();
  const unfinished = await readSweep();
  if (unfinished) {
    log('finishing the sweep that stopped part way');
    return send(unfinished, config, client, log, now);
  }
  const blocks = await readOutbox();
  if (blocks.length === 0) {
    log('nothing waiting for review');
    return 0;
  }
  const groups = groupRows(blocks);
  const [open, projects] = await Promise.all([client.openTickets(), client.projects()]);
  const today = londonDay(now);
  const review = await serveReview({
    html: () => page(groups, open, projects, config.device, oldestDay(today)),
    timeoutMs: options.reviewTimeoutMs,
    approve: (body) => approveSweep(groups, body, open, projects, client),
  });
  log(`sort your time in your browser: ${review.url}`);
  options.openUrl(review.url);
  const decision = await review.decision;
  if ('approved' in decision) {
    log(`nothing sent (${decision.reason}); the blocks are still waiting`);
    return 0;
  }
  const sweep: SweepRecord = {
    id: randomBytes(12).toString('hex'),
    ...decision,
    approvedOn: today,
  };
  await saveSweep(sweep);
  return send(sweep, config, client, log, now);
}
