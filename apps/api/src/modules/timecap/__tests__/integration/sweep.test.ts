import { describe, it, expect, beforeEach } from 'bun:test';
import { db, timeDayTotal } from '@repo/db';
import { resetDb } from '#tests/helpers/db';
import { createProject, type Api } from '#tests/helpers/app';
import { addProjectMember } from '#tests/helpers/members';
import { createRole } from '#tests/helpers/roles';
import { addUser, joinProject, setup } from '../../../god/__tests__/helpers';
import { londonDate, londonWeekStart } from '../../london';
import { pruneDayTotals } from '../../service';

// The end-of-day sweep: new work becomes a "Scope change" ticket, internal and unclear time
// arrives as totals per day, and the team view breaks each member's week down by where the
// time went.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const today = () => londonDate(new Date());
const daysAgo = (n: number) => londonDate(new Date(Date.now() - n * DAY));

async function scaffold(api: Api, key = 'CON') {
  await createProject(api, { key, name: key });
  const project = api.projects({ projectKey: key });
  const columns = (await project.get()).data!.columns;
  return { project, columns };
}

async function scopeLabels(api: Api, key = 'CON') {
  const labels = (await api.projects({ projectKey: key }).get()).data!.labels;
  return labels.filter((l) => l.name.toLowerCase() === 'scope change');
}

describe('Sweep tickets', () => {
  beforeEach(resetDb);

  it('creates the ticket in the first unstarted column, assigned to the caller, labelled once', async () => {
    const { god } = await setup();
    const { columns } = await scaffold(god.api);
    const member = await addUser({ name: 'Jo' });
    await joinProject(god, member, 'CON', 'member');

    const [a, b] = await Promise.all([
      member.api.time.agent.tickets.post({ projectKey: 'CON', title: 'Fix  the\nfeed for @kate' }),
      member.api.time.agent.tickets.post({ projectKey: 'CON', title: 'Second piece' }),
    ]);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(a.data).toMatchObject({ title: 'Fix the feed for @​kate' });
    expect(a.data!.identifier).toMatch(/^CON-\d+$/);

    const labels = await scopeLabels(god.api);
    expect(labels).toHaveLength(1);
    const firstUnstarted = [...columns]
      .sort((x, y) => x.position - y.position)
      .find((c) => c.stateType === 'unstarted')!;
    for (const created of [a.data!, b.data!]) {
      const issue = (await god.api.issues({ issueId: created.id }).get()).data!;
      expect(issue).toMatchObject({
        assigneeUserId: member.id,
        columnId: firstUnstarted.id,
        labelIds: [labels[0]!.id],
      });
    }
    const third = await member.api.time.agent.tickets.post({ projectKey: 'CON', title: 'Third' });
    expect(third.status).toBe(201);
    expect(await scopeLabels(god.api)).toHaveLength(1);
  });

  it('reuses a label named in another case', async () => {
    const { god } = await setup();
    await scaffold(god.api);
    const made = await god.api
      .projects({ projectKey: 'CON' })
      .labels.post({ name: 'SCOPE CHANGE' });
    expect(made.status).toBe(201);
    const created = await god.api.time.agent.tickets.post({ projectKey: 'CON', title: 'x' });
    const issue = (await god.api.issues({ issueId: created.data!.id }).get()).data!;
    expect(issue.labelIds).toEqual([made.data!.id]);
    expect(await scopeLabels(god.api)).toHaveLength(1);
  });

  it('needs work_items create on the project, and a project the caller can reach', async () => {
    const { god } = await setup();
    await scaffold(god.api);
    const reader = await createRole(god.api, 'CON', {
      name: 'Reader',
      permissions: { work_items: { read: true } },
    });
    const member = await addProjectMember(god.api, 'CON', reader.data!.id);
    expect((await member.time.agent.tickets.post({ projectKey: 'CON', title: 'x' })).status).toBe(
      403,
    );
    const stranger = await addUser({ name: 'Sam' });
    expect(
      (await stranger.api.time.agent.tickets.post({ projectKey: 'CON', title: 'x' })).status,
    ).toBe(404);
    expect((await god.api.time.agent.tickets.post({ projectKey: 'NOPE', title: 'x' })).status).toBe(
      404,
    );
    expect((await god.api.time.agent.tickets.post({ projectKey: 'CON', title: '  ' })).status).toBe(
      400,
    );
    expect(await scopeLabels(god.api)).toHaveLength(0);
  });
});

describe('Sweep day totals', () => {
  beforeEach(resetDb);

  it('records a sweep once, however often it is sent', async () => {
    const { god } = await setup();
    const body = {
      device: 'mac',
      sweepId: 'sweep-0001',
      days: [
        { date: daysAgo(1), internalSeconds: 1800, unclearSeconds: 600 },
        { date: today(), internalSeconds: 0, unclearSeconds: 300 },
      ],
    };
    const first = await god.api.time.agent['day-totals'].post(body);
    expect(first.status).toBe(200);
    expect(first.data).toEqual({ inserted: 2, skipped: 0 });
    expect((await god.api.time.agent['day-totals'].post(body)).data).toEqual({
      inserted: 0,
      skipped: 2,
    });
    const other = await god.api.time.agent['day-totals'].post({ ...body, sweepId: 'sweep-0002' });
    expect(other.data).toEqual({ inserted: 2, skipped: 0 });
    expect(await db.select().from(timeDayTotal)).toHaveLength(4);
  });

  it('takes today back to 8 days ago, and 0 to 86400 seconds', async () => {
    const { god } = await setup();
    const post = (date: string, internalSeconds = 60, unclearSeconds = 0) =>
      god.api.time.agent['day-totals'].post({
        device: 'mac',
        sweepId: `sweep-${date}-${internalSeconds}-${unclearSeconds}`,
        days: [{ date, internalSeconds, unclearSeconds }],
      });
    expect((await post(daysAgo(8))).status).toBe(200);
    expect((await post(daysAgo(10))).status).toBe(400);
    expect((await post(londonDate(new Date(Date.now() + 2 * DAY)))).status).toBe(400);
    expect((await post(today(), 86_400, 86_400)).status).toBe(200);
    expect((await post(today(), 86_401)).status).not.toBe(200);
    expect((await post(today(), 0, -1)).status).not.toBe(200);
    expect((await post('2026-02-30')).status).toBe(400);
    const twice = await god.api.time.agent['day-totals'].post({
      device: 'mac',
      sweepId: 'sweep-twice',
      days: [
        { date: today(), internalSeconds: 1, unclearSeconds: 0 },
        { date: today(), internalSeconds: 2, unclearSeconds: 0 },
      ],
    });
    expect(twice.status).toBe(400);
    const empty = await god.api.time.agent['day-totals'].post({
      device: 'mac',
      sweepId: 'sweep-empty',
      days: [],
    });
    expect(empty.status).not.toBe(200);
  });

  it('prunes day totals after 13 months', async () => {
    const { god } = await setup();
    await god.api.time.agent['day-totals'].post({
      device: 'mac',
      sweepId: 'sweep-keep',
      days: [{ date: today(), internalSeconds: 60, unclearSeconds: 0 }],
    });
    const [kept] = await db.select().from(timeDayTotal);
    await db.insert(timeDayTotal).values([
      { ...kept!, id: undefined, sweepId: 'old', date: daysAgo(400) },
      { ...kept!, id: undefined, sweepId: 'year', date: daysAgo(370) },
    ]);
    expect(await pruneDayTotals()).toBe(1);
    expect((await db.select().from(timeDayTotal)).map((r) => r.sweepId).sort()).toEqual([
      'sweep-keep',
      'year',
    ]);
  });
});

describe('Open tickets', () => {
  beforeEach(resetDb);

  it("lists only the caller's open tickets, across projects", async () => {
    const { god } = await setup();
    const con = await scaffold(god.api, 'CON');
    const ops = await scaffold(god.api, 'OPS');
    const member = await addUser({ name: 'Jo' });
    await joinProject(god, member, 'CON', 'member');
    await ops.project.members.post({ userId: member.id, role: 'member' });
    const col = (columns: typeof con.columns, state: string) =>
      columns.find((c) => c.stateType === state)!.id;
    const make = async (
      p: typeof con,
      title: string,
      state: string,
      assigneeUserId: string | null = member.id,
    ) =>
      (await p.project.issues.post({ columnId: col(p.columns, state), title, assigneeUserId }))
        .data!;
    const todo = await make(con, 'Todo', 'unstarted');
    const doing = await make(ops, 'Doing', 'started');
    await make(con, 'Done', 'completed');
    await make(con, 'Backlog', 'backlog');
    await make(con, 'Theirs', 'started', god.id);
    await make(con, 'Nobody', 'started', null);
    const archived = await make(con, 'Archived', 'started');
    expect((await god.api.issues({ issueId: archived.id }).archive.post({})).status).toBe(200);

    const res = await member.api.me.time['open-tickets'].get();
    expect(res.status).toBe(200);
    expect(res.data).toEqual([
      { id: todo.id, identifier: todo.identifier, title: 'Todo', projectKey: 'CON' },
      { id: doing.id, identifier: doing.identifier, title: 'Doing', projectKey: 'OPS' },
    ]);
    expect((await god.api.me.time['open-tickets'].get()).data).toMatchObject([{ title: 'Theirs' }]);
  });
});

describe('Week breakdown', () => {
  beforeEach(resetDb);

  it('splits each member’s week by how time reached a ticket, across projects', async () => {
    const { god } = await setup();
    const con = await scaffold(god.api, 'CON');
    const ops = await scaffold(god.api, 'OPS');
    const todo = (c: typeof con) => c.columns.find((x) => x.stateType === 'unstarted')!.id;
    const ticket = (await con.project.issues.post({ columnId: todo(con), title: 'Ads' })).data!;
    const other = (await ops.project.issues.post({ columnId: todo(ops), title: 'Ops' })).data!;
    const member = await addUser({ name: 'Jo' });
    await joinProject(god, member, 'CON', 'member');

    // Laid out from three hours ago, or from the week's first minute when that is later,
    // so every block falls in the current week.
    const start = Math.max(Date.now() - 3 * HOUR, londonWeekStart(new Date()).getTime() + MINUTE);
    let at = start;
    const block = (key: string, minutes: number, issueId: number, via?: string) => {
      const b = {
        sourceKey: `${key}-00000000`,
        source: 'activity' as const,
        startedAt: new Date(at).toISOString(),
        endedAt: new Date(at + minutes * MINUTE).toISOString(),
        app: 'Code',
        title: '',
        domain: null,
        issueId,
        detail: via ? { via } : undefined,
      };
      at += minutes * MINUTE;
      return b;
    };
    const upload = await god.api.time.agent.blocks.post({
      device: 'mac',
      blocks: [
        block('session', 60, ticket.id, 'session'),
        block('legacy', 30, other.id),
        block('swept', 30, ticket.id, 'sweep'),
        block('new', 15, ticket.id, 'sweep-new'),
      ],
    });
    expect(upload.data).toEqual({ inserted: 4, updated: 0, skipped: 0, refused: [] });
    await god.api.time.agent.blocks.post({
      device: 'mac',
      blocks: [{ ...block('pending', 60, ticket.id, 'sweep'), issueId: undefined }],
    });
    const date = londonDate(new Date(start));
    for (const [sweepId, internalSeconds, unclearSeconds] of [
      ['sweep-aaa', 1200, 900],
      ['sweep-bbb', 600, 0],
    ] as const) {
      await god.api.time.agent['day-totals'].post({
        device: 'mac',
        sweepId,
        days: [{ date, internalSeconds, unclearSeconds }],
      });
    }

    // Treaty revives the 'YYYY-MM-DD' string as a Date.
    const weekStart = new Date(londonDate(londonWeekStart(new Date())));
    const team = await con.project.time.team.get();
    expect(team.status).toBe(200);
    expect(team.data).toEqual([
      expect.objectContaining({
        userId: member.id,
        week: {
          weekStart,
          sessionSeconds: 0,
          sweptSeconds: 0,
          newWorkSeconds: 0,
          internalSeconds: 0,
          unclearSeconds: 0,
          unplannedPercent: null,
        },
      }),
      expect.objectContaining({
        userId: god.id,
        week: {
          weekStart,
          sessionSeconds: 5400,
          sweptSeconds: 1800,
          newWorkSeconds: 900,
          internalSeconds: 1800,
          unclearSeconds: 900,
          // (900 + 900) / 10800
          unplannedPercent: 17,
        },
      }),
    ]);

    const lastWeek = londonDate(new Date(londonWeekStart(new Date()).getTime() - 3 * DAY));
    const previousMonday = londonDate(londonWeekStart(new Date(`${lastWeek}T12:00:00Z`)));
    const back = await con.project.time.team.get({ query: { weekStart: previousMonday } });
    expect(back.status).toBe(200);
    expect(back.data!.find((m) => m.userId === god.id)!.week).toMatchObject({
      weekStart: new Date(previousMonday),
      sessionSeconds: 0,
      internalSeconds: 0,
      unplannedPercent: null,
    });
  });

  it("shows a project owner only the project's time, and the instance owner all of it", async () => {
    const { god } = await setup();
    const con = await scaffold(god.api, 'CON');
    const ops = await scaffold(god.api, 'OPS');
    const todo = (c: typeof con) => c.columns.find((x) => x.stateType === 'unstarted')!.id;
    const ticket = (await con.project.issues.post({ columnId: todo(con), title: 'Ads' })).data!;
    const other = (await ops.project.issues.post({ columnId: todo(ops), title: 'Ops' })).data!;
    const owner = await addUser({ name: 'Tim' });
    await joinProject(god, owner, 'CON', 'owner');
    const member = await addUser({ name: 'Jo' });
    await joinProject(god, member, 'CON', 'member');
    await ops.project.members.post({ userId: member.id, role: 'member' });

    const start = Math.max(Date.now() - 3 * HOUR, londonWeekStart(new Date()).getTime() + MINUTE);
    const block = (key: string, offset: number, minutes: number, issueId?: number) => ({
      sourceKey: `${key}-00000000`,
      source: 'activity' as const,
      startedAt: new Date(start + offset * MINUTE).toISOString(),
      endedAt: new Date(start + (offset + minutes) * MINUTE).toISOString(),
      app: 'Code',
      title: '',
      domain: null,
      issueId,
      detail: { via: 'sweep' },
    });
    const sent = await member.api.time.agent.blocks.post({
      device: 'mac',
      blocks: [block('con', 0, 60, ticket.id), block('ops', 60, 30, other.id), block('p', 90, 15)],
    });
    expect(sent.data).toMatchObject({ inserted: 3, refused: [] });
    const date = londonDate(new Date(start));
    for (const [sweepId, device] of [
      ['sweep-aaa', 'mac'],
      ['sweep-bbb', 'pc'],
    ] as const) {
      await member.api.time.agent['day-totals'].post({
        device,
        sweepId,
        days: [{ date, internalSeconds: 60_000, unclearSeconds: 10_000 }],
      });
    }

    const seen = async (api: Api) =>
      (await api.projects({ projectKey: 'CON' }).time.team.get()).data!.find(
        (m) => m.userId === member.id,
      )!;
    const byOwner = await seen(owner.api);
    expect(byOwner).toMatchObject({ confirmedSecondsThisWeek: 3600, pendingSecondsThisWeek: 0 });
    expect(byOwner.week).toMatchObject({
      sweptSeconds: 3600,
      internalSeconds: 0,
      unclearSeconds: 0,
    });
    const byGod = await seen(god.api);
    expect(byGod).toMatchObject({ confirmedSecondsThisWeek: 5400, pendingSecondsThisWeek: 900 });
    // Two sweeps of one day add up to 24 hours at most.
    expect(byGod.week).toMatchObject({
      sweptSeconds: 5400,
      internalSeconds: 86_400,
      unclearSeconds: 0,
    });
  });

  it('takes weekStart only as a Monday that has begun, and only for owners', async () => {
    const { god } = await setup();
    const con = await scaffold(god.api);
    const member = await addUser({ name: 'Jo' });
    await joinProject(god, member, 'CON', 'member');
    const monday = londonDate(londonWeekStart(new Date()));
    const team = (weekStart: string) => con.project.time.team.get({ query: { weekStart } });
    expect((await team(monday)).status).toBe(200);
    const tuesday = londonDate(new Date(londonWeekStart(new Date()).getTime() + 30 * HOUR));
    expect((await team(tuesday)).status).toBe(400);
    const nextMonday = londonDate(new Date(londonWeekStart(new Date()).getTime() + 7.5 * DAY));
    expect((await team(nextMonday)).status).toBe(400);
    expect((await team('2026-13-01')).status).toBe(400);
    expect((await team('monday')).status).not.toBe(200);
    expect(
      (
        await member.api
          .projects({ projectKey: 'CON' })
          .time.team.get({ query: { weekStart: monday } })
      ).status,
    ).toBe(403);
  });
});
