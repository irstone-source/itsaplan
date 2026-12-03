import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlanClient, type Fetch } from '../client';
import type { Config } from '../config';
import { addToOutbox, dataDir, readOutbox, readSweep } from '../store';
import { groupRows, londonDay, reviewOutbox } from '../sweep';
import type { Block } from '../transform';

const saved = process.env.PLAN_TIME_HOME;

beforeEach(async () => {
  process.env.PLAN_TIME_HOME = await mkdtemp(join(tmpdir(), 'plan-time-sweep-'));
});

afterAll(() => {
  if (saved === undefined) delete process.env.PLAN_TIME_HOME;
  else process.env.PLAN_TIME_HOME = saved;
});

const NOW = new Date('2026-11-02T18:00:00.000Z');

function config(): Config {
  return {
    url: 'https://plan.test',
    device: 'mac',
    cursor: {},
    private: { apps: [], domains: [], titles: [] },
  };
}

let n = 0;
function block(app: string, from: string, to: string, title: string, day = '2026-11-02'): Block {
  n++;
  return {
    sourceKey: `key${String(n).padStart(6, '0')}`,
    source: 'activity',
    startedAt: `${day}T${from}:00.000Z`,
    endedAt: `${day}T${to}:00.000Z`,
    app,
    title,
    domain: app === 'Google Chrome' ? 'figma.com' : null,
  };
}

// Code has a ticket id in a title; Chrome is new work; Mail internal (one block 10 days old);
// Messages personal; Slack unclear.
function outbox(): Block[] {
  return [
    block('Code', '09:00', '09:30', 'fix CON-158 secret-title-a'),
    block('Code', '11:00', '11:10', 'secret-title-b'),
    block('Google Chrome', '09:30', '10:00', 'secret-title-c'),
    block('Mail', '10:00', '10:20', 'secret-title-d'),
    block('Mail', '10:00', '10:30', 'secret-title-e', '2026-10-23'),
    block('Messages', '12:00', '12:40', 'secret-title-f'),
    block('Slack', '13:00', '13:10', 'secret-title-g'),
  ];
}

interface Request {
  method: string;
  path: string;
  json: unknown;
}

function fakePlan(
  failBlocksOnce = false,
  failTicketReply = false,
): { fetch: Fetch; requests: Request[] } {
  const requests: Request[] = [];
  let failBlocks = failBlocksOnce;
  let created = 0;
  const fetch: Fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? 'GET';
    const json = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    requests.push({ method, path, json });
    const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
    if (path === '/me/time/open-tickets') {
      return reply([
        { id: 42, identifier: 'CON-158', title: 'Build it', projectKey: 'CON' },
        ...(created
          ? [{ id: 101, identifier: 'CON-201', title: 'New login page', projectKey: 'CON' }]
          : []),
      ]);
    }
    if (path === '/projects') {
      return reply([{ key: 'CON', ref: 'cambray.CON', name: 'Consulting', extra: 1 }]);
    }
    if (path === '/projects/CON/issues/9') {
      return reply({ id: 90, identifier: 'CON-9', title: 'x', columnId: 1, projectId: 7 });
    }
    if (path === '/time/agent/tickets') {
      created++;
      if (failTicketReply) {
        failTicketReply = false;
        return reply({ error: 'gone' }, 400);
      }
      return reply(
        { id: 100 + created, identifier: `CON-${200 + created}`, title: json.title },
        201,
      );
    }
    if (path === '/time/agent/blocks') {
      if (failBlocks) {
        failBlocks = false;
        return reply({ error: 'bad' }, 400);
      }
      const refused = json.blocks
        .filter((b: { issueId?: number }) => b.issueId === 90)
        .map((b: { sourceKey: string }) => b.sourceKey);
      return reply({
        inserted: json.blocks.length - refused.length,
        updated: 0,
        skipped: refused.length,
        refused,
      });
    }
    if (path === '/time/agent/day-totals') return reply({ inserted: json.days.length, skipped: 0 });
    return reply({ error: 'not found' }, 404);
  };
  return { fetch, requests };
}

function ids(): Promise<Record<string, string>> {
  return readOutbox().then((blocks) =>
    Object.fromEntries(groupRows(blocks).map((g) => [`${g.day} ${g.app}`, g.id])),
  );
}

// Starts a sweep and returns the page URL, its HTML and a function that posts the piles.
async function open(plan: ReturnType<typeof fakePlan>) {
  let opened: (url: string) => void = () => {};
  const reviewUrl = new Promise<string>((resolve) => {
    opened = resolve;
  });
  const logs: string[] = [];
  const reviewing = reviewOutbox(
    config(),
    new PlanClient('https://plan.test', 'key', { fetch: plan.fetch, backoffMs: 1 }),
    { log: (m) => logs.push(m), openUrl: (url) => opened(url), now: NOW },
  );
  const url = await reviewUrl;
  const token = new URL(url).searchParams.get('token')!;
  const html = await (await fetch(url)).text();
  const post = (path: string, body: unknown) =>
    fetch(new URL(`${path}?token=${token}`, url), { method: 'POST', body: JSON.stringify(body) });
  return { reviewing, html, post, logs };
}

async function piles(): Promise<Record<string, unknown>> {
  const id = await ids();
  return {
    [id['2026-11-02 Code']]: { pile: 'ticket', ticket: 'con-158' },
    [id['2026-11-02 Google Chrome']]: {
      pile: 'new',
      project: 'cambray.CON',
      title: '  New  login page ',
    },
    [id['2026-11-02 Mail']]: { pile: 'internal' },
    [id['2026-10-23 Mail']]: { pile: 'internal' },
    [id['2026-11-02 Messages']]: { pile: 'personal' },
    [id['2026-11-02 Slack']]: { pile: 'unclear' },
  };
}

describe('end-of-day sweep', () => {
  it('groups by London day, app and site, and starts a row with the ticket in its title', () => {
    const groups = groupRows([...outbox(), block('Code', '23:30', '23:50', 'late', '2026-07-01')]);
    expect(groups.map((g) => `${g.day} ${g.app} ${g.blocks.length}`)).toEqual([
      '2026-07-02 Code 1',
      '2026-10-23 Mail 1',
      '2026-11-02 Code 2',
      '2026-11-02 Google Chrome 1',
      '2026-11-02 Mail 1',
      '2026-11-02 Messages 1',
      '2026-11-02 Slack 1',
    ]);
    expect(groups.find((g) => g.app === 'Code' && g.day === '2026-11-02')?.ref).toBe('CON-158');
    expect(londonDay('2026-07-01T23:30:00.000Z')).toBe('2026-07-02');
  });

  it('sends exactly what each pile sends, and no window title', async () => {
    await addToOutbox(outbox());
    const plan = fakePlan();
    const { reviewing, html, post } = await open(plan);
    expect(plan.requests.map((r) => r.path).sort()).toEqual(['/me/time/open-tickets', '/projects']);
    expect(html).toContain('"ref":"CON-158"');
    expect(() => new Function(html.split('<script>')[1]!.split('</script>')[0]!)).not.toThrow();
    expect((await post('approve', { rows: await piles() })).status).toBe(200);
    expect(await reviewing).toBe(3);

    const sent = plan.requests.slice(2);
    expect(sent.map((r) => `${r.method} ${r.path}`)).toEqual([
      'POST /time/agent/tickets',
      'POST /time/agent/blocks',
      'POST /time/agent/day-totals',
    ]);
    expect(sent[0].json).toEqual({ projectKey: 'cambray.CON', title: 'New login page' });
    const blocks = (sent[1].json as { blocks: Array<Block & { issueId: number }> }).blocks;
    expect(blocks.map((b) => [b.app, b.issueId, b.detail, b.title])).toEqual([
      ['Code', 42, { via: 'sweep' }, ''],
      ['Code', 42, { via: 'sweep' }, ''],
      ['Google Chrome', 101, { via: 'sweep-new' }, ''],
    ]);
    const totals = sent[2].json as { device: string; sweepId: string; days: unknown[] };
    expect(totals.device).toBe('mac');
    expect(totals.sweepId).toMatch(/^[0-9a-f]{24}$/);
    expect(totals.days).toEqual([
      { date: '2026-11-02', internalSeconds: 1200, unclearSeconds: 600 },
    ]);
    const everything = JSON.stringify(plan.requests);
    expect(everything).not.toContain('secret-title');
    expect(everything).not.toContain('Messages');
    expect(await readOutbox()).toEqual([]);
    expect(await readSweep()).toBeNull();
  });

  it('refuses rows without a pile or with an unknown ticket, then cancels sending nothing', async () => {
    await addToOutbox(outbox());
    const plan = fakePlan();
    const { reviewing, post } = await open(plan);
    const id = await ids();
    const some = { [id['2026-11-02 Slack']]: { pile: 'unclear' } };
    const unset = await post('approve', { rows: some });
    expect(unset.status).toBe(400);
    expect(await unset.json()).toEqual({ error: 'Choose a pile for every row.' });
    const all = await piles();
    const unknown = await post('approve', {
      rows: { ...all, [id['2026-11-02 Code']]: { pile: 'ticket', ticket: 'CON-404' } },
    });
    expect(unknown.status).toBe(400);
    const badTitle = await post('approve', {
      rows: {
        ...all,
        [id['2026-11-02 Google Chrome']]: { pile: 'new', project: 'cambray.CON', title: ' ' },
      },
    });
    expect(badTitle.status).toBe(400);
    const typed = await post('approve', {
      rows: { ...all, [id['2026-11-02 Code']]: { pile: 'ticket', ticket: 'CON-9' } },
    });
    expect(typed.status).toBe(200);
    await reviewing;
    const blocks = plan.requests.find((r) => r.path === '/time/agent/blocks')!.json as {
      blocks: Array<{ issueId: number }>;
    };
    expect(blocks.blocks.map((b) => b.issueId)).toEqual([90, 90, 101]);
  });

  it('sends nothing when the page is cancelled', async () => {
    await addToOutbox(outbox());
    const plan = fakePlan();
    const { reviewing, post } = await open(plan);
    await post('cancel', {});
    expect(await reviewing).toBe(0);
    expect(plan.requests.filter((r) => r.method === 'POST')).toEqual([]);
    expect(await readOutbox()).toHaveLength(7);
  });

  it('resumes a failed send without creating a ticket twice', async () => {
    await addToOutbox(outbox());
    const plan = fakePlan(true);
    const { reviewing, post } = await open(plan);
    await post('approve', { rows: await piles() });
    await expect(reviewing).rejects.toThrow('failed with 400');
    expect((await readSweep())?.tickets[0].created).toEqual({ id: 101, identifier: 'CON-201' });
    expect(await readOutbox()).toHaveLength(7);

    const sent = await reviewOutbox(
      config(),
      new PlanClient('https://plan.test', 'key', { fetch: plan.fetch }),
      {
        log: () => {},
        openUrl: () => {
          throw new Error('no page on resume');
        },
        now: NOW,
      },
    );
    expect(sent).toBe(3);
    const paths = plan.requests.filter((r) => r.method === 'POST').map((r) => r.path);
    expect(paths).toEqual([
      '/time/agent/tickets',
      '/time/agent/blocks',
      '/time/agent/blocks',
      '/time/agent/day-totals',
    ]);
    expect(await readOutbox()).toEqual([]);
    expect(existsSync(join(dataDir(), 'sweep.json'))).toBe(false);
  });

  it('leaves a block that grew while the page was open', async () => {
    const first = block('Slack', '13:00', '13:10', 'a');
    await addToOutbox([first]);
    const plan = fakePlan();
    const { reviewing, post } = await open(plan);
    await addToOutbox([{ ...first, endedAt: '2026-11-02T13:25:00.000Z' }]);
    const [group] = groupRows([first]);
    await post('approve', { rows: { [group.id]: { pile: 'unclear' } } });
    await reviewing;
    expect((await readOutbox()).map((b) => b.endedAt)).toEqual(['2026-11-02T13:25:00.000Z']);
  });

  it('offers only the new part of a block that grew after it was swept', async () => {
    const first = block('Mail', '09:00', '09:30', 'inbox');
    await addToOutbox([first]);
    const plan = fakePlan();
    const one = await open(plan);
    const [group] = groupRows([first]);
    await one.post('approve', { rows: { [group.id]: { pile: 'internal' } } });
    await one.reviewing;
    await addToOutbox([{ ...first, endedAt: '2026-11-02T10:00:00.000Z' }]);
    const waiting = await readOutbox();
    expect(waiting.map((b) => [b.startedAt, b.endedAt])).toEqual([
      ['2026-11-02T09:30:00.000Z', '2026-11-02T10:00:00.000Z'],
    ]);
    expect(waiting[0].sourceKey).not.toBe(first.sourceKey);
    const two = await open(plan);
    await two.post('approve', { rows: { [groupRows(waiting)[0].id]: { pile: 'internal' } } });
    await two.reviewing;
    const days = plan.requests
      .filter((r) => r.path === '/time/agent/day-totals')
      .map((r) => (r.json as { days: Array<{ internalSeconds: number }> }).days[0].internalSeconds);
    expect(days).toEqual([1800, 1800]);
    await addToOutbox([{ ...first, endedAt: '2026-11-02T10:00:00.000Z' }]);
    expect(await readOutbox()).toEqual([]);
  });

  it('does not offer a swept call again when the calls are read again', async () => {
    const call: Block = { ...block('Phone', '15:00', '15:20', 'Call with Kate'), source: 'call' };
    await addToOutbox([call]);
    const plan = fakePlan();
    const { reviewing, post } = await open(plan);
    await post('approve', { rows: { [groupRows([call])[0].id]: { pile: 'personal' } } });
    await reviewing;
    await addToOutbox([call]);
    expect(await readOutbox()).toEqual([]);
  });

  it('uploads a key the window title cannot be tested against', async () => {
    const code = block('Code', '09:00', '09:30', 'fix CON-158 secret');
    await addToOutbox([code]);
    const plan = fakePlan();
    const { reviewing, post } = await open(plan);
    await post('approve', {
      rows: { [groupRows([code])[0].id]: { pile: 'ticket', ticket: 'CON-158' } },
    });
    await reviewing;
    const sent = plan.requests.find((r) => r.path === '/time/agent/blocks')!.json as {
      blocks: Block[];
    };
    expect(sent.blocks[0].sourceKey).toMatch(/^[0-9a-f]{64}$/);
    expect(sent.blocks[0].sourceKey).not.toBe(code.sourceKey);
  });

  it('keeps blocks on this computer when Plan refuses their ticket', async () => {
    const code = block('Code', '09:00', '09:30', 'x');
    await addToOutbox([code]);
    const plan = fakePlan();
    const { reviewing, post, logs } = await open(plan);
    await post('approve', {
      rows: { [groupRows([code])[0].id]: { pile: 'ticket', ticket: 'CON-9' } },
    });
    expect(await reviewing).toBe(0);
    expect(logs.some((m) => m.includes('you cannot edit that ticket'))).toBe(true);
    expect((await readOutbox()).map((b) => b.sourceKey)).toEqual([code.sourceKey]);
  });

  it('finds the ticket a stopped run created instead of creating it again', async () => {
    await addToOutbox(outbox());
    const plan = fakePlan(false, true);
    const { reviewing, post } = await open(plan);
    await post('approve', { rows: await piles() });
    await expect(reviewing).rejects.toThrow();
    const resumed = await reviewOutbox(
      config(),
      new PlanClient('https://plan.test', 'key', { fetch: plan.fetch }),
      { log: () => {}, openUrl: () => {}, now: NOW },
    );
    expect(resumed).toBe(3);
    expect(plan.requests.filter((r) => r.path === '/time/agent/tickets')).toHaveLength(1);
  });

  it('says so when a resumed sweep is too late to send a day total', async () => {
    await addToOutbox(outbox());
    const plan = fakePlan(true);
    const { reviewing, post } = await open(plan);
    await post('approve', { rows: await piles() });
    await expect(reviewing).rejects.toThrow('failed with 400');
    const logs: string[] = [];
    await reviewOutbox(
      config(),
      new PlanClient('https://plan.test', 'key', { fetch: plan.fetch }),
      { log: (m) => logs.push(m), openUrl: () => {}, now: new Date('2026-11-12T18:00:00.000Z') },
    );
    expect(logs.some((m) => m.includes('1 day is now too old'))).toBe(true);
    expect(plan.requests.some((r) => r.path === '/time/agent/day-totals')).toBe(false);
  });
});
