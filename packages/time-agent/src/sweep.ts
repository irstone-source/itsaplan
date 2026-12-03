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
  readOutbox,
  readSweep,
  removeFromOutbox,
  saveSweep,
  type Pile,
  type SweepRecord,
  type SweepRow,
} from './store';
import { describe } from './sync';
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

function hhmm(iso: string): string {
  return iso.slice(11, 16);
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
      const total = Math.round(g.blocks.reduce((sum, b) => sum + seconds(b), 0) / 60);
      const blocks = g.blocks
        .map(
          (b) =>
            `<tr><td>${hhmm(b.startedAt)} to ${hhmm(b.endedAt)} UTC</td><td>${Math.round(seconds(b) / 60)}m</td><td>${esc(b.title)}</td></tr>`,
        )
        .join('');
      return `<section class="row" data-id="${g.id}">
<div class="head"><strong>${esc(g.day)}</strong> ${esc(g.app)}${g.domain ? ` (${esc(g.domain)})` : ''} · ${total}m · ${g.blocks.length} block${g.blocks.length === 1 ? '' : 's'}</div>
<div class="pick"><select class="pile"><option value="">Choose a pile</option><option value="ticket">Client work, existing ticket</option><option value="new">Client work, new ticket</option><option value="internal">Internal / admin</option><option value="personal">Personal / break</option><option value="unclear">Unclear</option></select>
<span class="for-ticket" hidden><input class="ticket" list="tickets" placeholder="CON-12" size="12"></span>
<span class="for-new" hidden><select class="project"><option value="">Project</option>${projects.map((p) => `<option value="${esc(p.ref)}">${esc(p.key)} ${esc(p.name)}</option>`).join('')}</select> <input class="title" maxlength="${MAX_TITLE}" placeholder="Ticket title" size="40"></span></div>
<details><summary>Blocks (window titles stay on this computer)</summary><table>${blocks}</table></details>
</section>`;
    })
    .join('');
  const data = JSON.stringify({
    rows: groups.map((g) => ({
      id: g.id,
      day: g.day,
      ref: g.ref,
      count: g.blocks.length,
      seconds: g.blocks.reduce((sum, b) => sum + seconds(b), 0),
    })),
    tickets: tickets.map((t) => t.identifier),
    oldest,
  }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>plan-time sweep</title>
<style>
body{font:14px/1.45 system-ui,sans-serif;margin:0 auto;max-width:1100px;padding:16px;color:#1b1b1b;background:#fff}
.banner{background:#e7f6ec;border:1px solid #86c99b;padding:10px 14px;border-radius:6px;font-weight:600}
.row{border-bottom:1px solid #ddd;padding:8px 0}.pick{margin:6px 0;display:flex;flex-wrap:wrap;gap:8px}
table{border-collapse:collapse;width:100%}td{border-bottom:1px solid #eee;padding:2px 6px;vertical-align:top}
.uploads{background:#f6f6f6;border:1px solid #ddd;padding:10px 14px;border-radius:6px}
.note{color:#8a4b00}input,select{font:inherit}
button{font:inherit;padding:8px 18px;margin-right:8px;cursor:pointer}
</style></head><body>
<p class="banner">Nothing has been sent from this computer.</p>
<h1>Time waiting on ${esc(device)}</h1>
<p>Put each row in a pile. Window titles are never sent. Internal and unclear time is sent as one total per day. Personal time is deleted from this computer and never sent.</p>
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
const hm = (s) => Math.floor(s / 3600) + ':' + String(Math.round((s % 3600) / 60)).padStart(2, '0');
for (const r of DATA.rows) if (r.ref) { rowEl(r.id).querySelector('.pile').value = 'ticket'; rowEl(r.id).querySelector('.ticket').value = r.ref; }
function choice(r) {
  const pile = field(r.id, 'pile');
  if (pile === 'ticket') return { pile, ticket: field(r.id, 'ticket').toUpperCase() };
  if (pile === 'new') return { pile, project: field(r.id, 'project'), title: field(r.id, 'title') };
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
      const t = (totals[r.day] = totals[r.day] || { internal: 0, unclear: 0 });
      t[c.pile] += r.seconds;
    }
    if ((c.pile === 'ticket' && c.ticket) || (c.pile === 'new' && c.project && c.title)) {
      const key = c.pile === 'ticket' ? c.ticket : 'a new ticket in ' + c.project + ' titled "' + c.title + '" (label Scope change)';
      tickets[key] = (tickets[key] || 0) + r.count;
    }
  }
  for (const [key, n] of Object.entries(tickets)) {
    if (key.startsWith('a new ticket')) items.push(key);
    items.push(n + ' time block' + (n === 1 ? '' : 's') + ' logged against ' + (key.startsWith('a new ticket') ? 'that ticket' : key) + ': start, end, app and site, no window title');
  }
  for (const [day, t] of Object.entries(totals).sort()) items.push(day + ': internal ' + hm(t.internal) + ', unclear ' + hm(t.unclear) + ' (one total for the day)');
  if (personal) items.push(personal + ' personal block' + (personal === 1 ? '' : 's') + ': deleted from this computer, not sent');
  if (DATA.rows.some((r) => r.day < DATA.oldest)) items.push('Internal and unclear time from before ' + DATA.oldest + ' is deleted, not sent');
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

// What a ticket pile sends of a block: no window title, and no call detail.
function outgoing(block: Block, issueId: number, via: 'sweep' | 'sweep-new'): OutgoingBlock {
  return { ...block, title: '', detail: { via }, issueId };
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
    const created = await client.createTicket(ticket.projectKey, ticket.title);
    ticket.created = { id: created.id, identifier: created.identifier };
    await saveSweep(sweep);
    log(`created ${created.identifier} (Scope change): ${ticket.title}`);
  }
  const outgoingBlocks: OutgoingBlock[] = [];
  for (const row of sweep.rows) {
    if (row.pile === 'ticket' && row.issueId !== null) {
      outgoingBlocks.push(...row.blocks.map((b) => outgoing(b, row.issueId!, 'sweep')));
    }
    if (row.pile === 'new' && row.ticket !== null) {
      const id = sweep.tickets[row.ticket].created!.id;
      outgoingBlocks.push(...row.blocks.map((b) => outgoing(b, id, 'sweep-new')));
    }
  }
  if (!sweep.blocksSent) {
    if (outgoingBlocks.length) {
      const result = await client.uploadBlocks(config.device, outgoingBlocks);
      log(
        `sent ${outgoingBlocks.length} time blocks to tickets: ${result.inserted} new, ` +
          `${result.updated} updated, ${result.skipped} skipped`,
      );
    }
    sweep.blocksSent = true;
    await saveSweep(sweep);
  }
  if (!sweep.totalsSent) {
    const oldest = londonDay(new Date(now.getTime() - TOTALS_MAX_AGE_DAYS * DAY_SECONDS * 1000));
    const days = dayTotals(sweep.rows, oldest);
    if (days.length) {
      await client.dayTotals(config.device, sweep.id, days);
      log(`sent internal and unclear totals for ${days.length} day${days.length === 1 ? '' : 's'}`);
    }
    sweep.totalsSent = true;
    await saveSweep(sweep);
  }
  await removeFromOutbox(sweep.rows.flatMap((r) => r.blocks));
  const personal = sweep.rows.filter((r) => r.pile === 'personal').flatMap((r) => r.blocks).length;
  if (personal) log(`deleted ${personal} personal blocks from this computer`);
  await deleteSweep();
  return outgoingBlocks.length;
}

export interface ReviewOptions {
  yes: boolean;
  log: (message: string) => void;
  openUrl: (url: string) => void;
  // With --yes at a terminal, asked after the list is printed.
  confirm?: (question: string) => Promise<boolean>;
  reviewTimeoutMs?: number;
  now?: Date;
}

// Sorts the outbox into piles and sends what each pile sends. Returns the number of blocks
// sent to tickets. A sweep that stopped part way is finished before anything new is shown.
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
  const id = randomBytes(12).toString('hex');
  let sweep: SweepRecord;
  if (options.yes) {
    for (const block of blocks) log(describe(block));
    if (
      options.confirm &&
      !(await options.confirm(`Send these ${blocks.length} blocks as Unclear day totals? (y/N)`))
    ) {
      log('nothing sent; the blocks are still waiting');
      return 0;
    }
    sweep = {
      id,
      rows: groups.map((g) => ({ pile: 'unclear', blocks: g.blocks, issueId: null, ticket: null })),
      tickets: [],
      blocksSent: false,
      totalsSent: false,
    };
  } else {
    const [open, projects] = await Promise.all([client.openTickets(), client.projects()]);
    const oldest = londonDay(new Date(now.getTime() - TOTALS_MAX_AGE_DAYS * DAY_SECONDS * 1000));
    const review = await serveReview({
      html: () => page(groups, open, projects, config.device, oldest),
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
    sweep = { id, ...decision };
  }
  await saveSweep(sweep);
  return send(sweep, config, client, log, now);
}
