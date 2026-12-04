import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { treaty } from '@elysiajs/eden';
import { db, factoryOrder } from '@repo/db';
import { eq } from 'drizzle-orm';
import { app, createProject } from '#tests/helpers/app';
import { resetDb } from '#tests/helpers/db';
import { addUser, joinProject, setup, type Actor } from '../../../god/__tests__/helpers';

// The client's onboarding page of an order made with the manual order route. The object
// store is a local stand-in that keeps what it is sent.

let s3: ReturnType<typeof Bun.serve>;
const stored = new Map<string, ArrayBuffer>();
let address = 0;

beforeAll(() => {
  s3 = Bun.serve({
    port: 0,
    async fetch(req) {
      const key = new URL(req.url).pathname;
      if (req.method === 'PUT') {
        stored.set(key, await req.arrayBuffer());
        return new Response('', { status: 200, headers: { etag: '"x"' } });
      }
      if (req.method === 'DELETE') {
        stored.delete(key);
        return new Response(null, { status: 204 });
      }
      const body = stored.get(key);
      return body ? new Response(body) : new Response('', { status: 404 });
    },
  });
  Object.assign(process.env, {
    S3_ENDPOINT: `http://127.0.0.1:${s3.port}`,
    S3_BUCKET: 'test',
    S3_ACCESS_KEY_ID: 'test',
    S3_SECRET_ACCESS_KEY: 'test',
  });
});

afterAll(() => s3.stop(true));

// Each test speaks from an address of its own, so the per-address limit of one test does
// not carry into the next.
function client(ip = `10.0.0.${++address}`) {
  return treaty(app, { headers: { 'x-forwarded-for': ip } });
}

async function scaffold() {
  const { god } = await setup();
  const alice = await addUser({ name: 'Alice Maker', email: 'alice@example.com' });
  await createProject(god.api, { key: 'CON', name: 'Consulting' });
  await joinProject(god, alice, 'CON', 'member');
  const con = god.api.projects({ projectKey: 'CON' });
  const shop = (await con.initiatives.post({ title: 'Shop catalogue', billingModel: 'internal' }))
    .data!;
  const build = (
    await con.playbook.post({
      initiativeId: shop.id,
      title: 'Profile website build',
      pricePence: 15000,
      ownerUserId: alice.id,
      onboardingQuestions: [
        { id: 'domain', label: 'Your domain', kind: 'url', required: true },
        { id: 'tone', label: 'Tone', kind: 'choice', required: false, options: ['Plain', 'Bold'] },
      ],
    })
  ).data!;
  const listing = (
    await con.playbook.post({
      initiativeId: shop.id,
      title: 'Directory listings',
      pricePence: 0,
      onboardingQuestions: [
        { id: 'contact', label: 'Contact email', kind: 'email', required: true },
      ],
    })
  ).data!;
  const order = (
    await con.factory.orders.post({
      playbookItemIds: [build.id, listing.id],
      customerEmail: 'olive@oakwell.example',
      customerName: 'Olive Owner',
      company: 'Oakwell',
      amountPence: 15000,
    })
  ).data!;
  const token = new URL(order.onboardingUrl).pathname.split('/').pop()!;
  return { god, con, build, listing, order, token };
}

async function columnState(god: Actor, issueId: number): Promise<string> {
  const issue = (await god.api.issues({ issueId }).get()).data!;
  const project = (await god.api.projects({ projectKey: 'CON' }).get()).data!;
  return project.columns.find((c) => c.id === issue.columnId)!.stateType;
}

async function comments(god: Actor, issueId: number) {
  const feed = (await god.api.issues({ issueId }).feed.get()).data!;
  return feed.items.filter((i) => i.kind === 'comment');
}

describe('Client onboarding', () => {
  beforeEach(resetDb);

  it('shows the questions and nothing internal', async () => {
    const { order, token, build, listing } = await scaffold();
    const res = await client().onboarding({ token }).get();
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({
      orderNumber: order.number,
      company: 'Oakwell',
      customerName: 'Olive Owner',
      submitted: false,
      files: [],
      orderUrl: order.orderUrl,
      items: [
        {
          itemId: build.id,
          title: 'Profile website build',
          questions: [{ id: 'domain' }, { id: 'tone' }],
        },
        { itemId: listing.id, title: 'Directory listings', questions: [{ id: 'contact' }] },
      ],
    });
    const text = JSON.stringify(res.data);
    for (const secret of ['olive@oakwell.example', '15000', 'Alice', 'amountPence', 'assignee'])
      expect(text).not.toContain(secret);
  });

  it('stores the answers, comments once and moves the packets to ready', async () => {
    const { god, order, token, build, listing } = await scaffold();
    const [first, second] = order.packets;
    expect(await columnState(god, first.issueId)).toBe('backlog');
    expect(await columnState(god, second.issueId)).toBe('backlog');

    const res = await client()
      .onboarding({ token })
      .post({
        answers: [
          { itemId: build.id, questionId: 'domain', value: 'https://oakwell.example' },
          { itemId: build.id, questionId: 'tone', value: 'Bold' },
          { itemId: listing.id, questionId: 'contact', value: 'desk@oakwell.example' },
        ],
        note: 'Logo to follow',
      });
    expect(res.status).toBe(200);
    expect(res.data!.orderUrl).toBe(order.orderUrl);

    const read = (await god.api.factory.orders({ orderId: order.id }).get()).data!;
    expect(read.onboardedAt).toBeInstanceOf(Date);
    expect(read.answers).toEqual([
      {
        itemId: build.id,
        questionId: 'domain',
        label: 'Your domain',
        value: 'https://oakwell.example',
      },
      { itemId: build.id, questionId: 'tone', label: 'Tone', value: 'Bold' },
      {
        itemId: listing.id,
        questionId: 'contact',
        label: 'Contact email',
        value: 'desk@oakwell.example',
      },
    ]);
    const posted = await comments(god, first.issueId);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ actorName: 'Olive Owner', actorUserId: null });
    expect(posted[0].body).toContain(`Onboarding answers for ${order.number}`);
    expect(posted[0].body).toContain('**Your domain**');
    expect(posted[0].body).toContain('Logo to follow');
    expect(await comments(god, second.issueId)).toHaveLength(0);
    expect(await columnState(god, first.issueId)).toBe('unstarted');
    expect(await columnState(god, second.issueId)).toBe('unstarted');

    const again = await client().onboarding({ token }).get();
    expect(again.data!.submitted).toBe(true);
  });

  it('refuses bad answers and changes nothing', async () => {
    const { god, order, token, build, listing } = await scaffold();
    const page = client().onboarding({ token });
    const contact = { itemId: listing.id, questionId: 'contact', value: 'desk@oakwell.example' };
    const domain = { itemId: build.id, questionId: 'domain', value: 'https://oakwell.example' };
    const cases = [
      [contact],
      [contact, { ...domain, value: 'oakwell.example' }],
      [contact, domain, { itemId: build.id, questionId: 'tone', value: 'Loud' }],
      [contact, domain, { itemId: build.id, questionId: 'nope', value: 'x' }],
      [{ ...contact, value: 'not an email' }, domain],
      [contact, { ...domain, value: 'javascript:alert(1)' }],
    ];
    for (const answers of cases) {
      const res = await page.post({ answers });
      expect(res.status).toBe(400);
    }
    const read = (await god.api.factory.orders({ orderId: order.id }).get()).data!;
    expect(read.onboardedAt).toBeNull();
    expect(read.answers).toEqual([]);
    expect(await comments(god, order.packets[0].issueId)).toHaveLength(0);
    expect(await columnState(god, order.packets[0].issueId)).toBe('backlog');
  });

  it('answers 409 to a second submit, 410 once expired and 404 to an unknown token', async () => {
    const { order, token, build, listing } = await scaffold();
    const answers = [
      { itemId: build.id, questionId: 'domain', value: 'https://oakwell.example' },
      { itemId: listing.id, questionId: 'contact', value: 'desk@oakwell.example' },
    ];
    expect((await client().onboarding({ token }).post({ answers })).status).toBe(200);
    expect((await client().onboarding({ token }).post({ answers })).status).toBe(409);

    await db
      .update(factoryOrder)
      .set({ onboardingExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(factoryOrder.id, order.id));
    expect((await client().onboarding({ token }).get()).status).toBe(410);
    expect((await client().onboarding({ token }).post({ answers })).status).toBe(410);
    expect((await client().onboarding({ token: 'nope' }).get()).status).toBe(404);
    expect((await client().onboarding({ token: 'nope' }).post({ answers })).status).toBe(404);
  });

  it('stores what the client typed but renders it inert in the comment', async () => {
    const { god, order, token, build, listing } = await scaffold();
    const typed = '![x](https://evil.example/a.png) @someone';
    const res = await client()
      .onboarding({ token })
      .post({
        answers: [
          { itemId: build.id, questionId: 'domain', value: 'https://oakwell.example' },
          { itemId: listing.id, questionId: 'contact', value: 'desk@oakwell.example' },
        ],
        note: typed,
      });
    expect(res.status).toBe(200);
    const [comment] = await comments(god, order.packets[0].issueId);
    expect(comment.body).not.toContain(typed);
    expect(comment.body).toContain('\\!\\[x\\]\\(https\\://evil.example/a.png\\) @​someone');
  });

  it('attaches up to 10 files to the first ticket', async () => {
    const { god, order, token } = await scaffold();
    const page = client().onboarding({ token });
    const first = await page.files.post({
      file: new File(['logo'], 'logo.png', { type: 'image/png' }),
    });
    expect(first.status).toBe(201);
    expect(first.data).toEqual({ filename: 'logo.png', bytes: 4 });
    const attachments = (
      await god.api.issues({ issueId: order.packets[0].issueId }).attachments.get()
    ).data!;
    expect(attachments.map((a) => a.filename)).toEqual(['logo.png']);
    expect((await page.get()).data!.files).toEqual([{ filename: 'logo.png', bytes: 4 }]);

    const empty = await page.files.post({
      file: new File([], 'empty.txt', { type: 'text/plain' }),
    });
    expect(empty.status).toBe(400);

    // The per-token limit allows 10 writes an hour; the 10-file cap is reached first.
    await db
      .update(factoryOrder)
      .set({ onboardingToken: `${token}-b` })
      .where(eq(factoryOrder.id, order.id));
    const fresh = client().onboarding({ token: `${token}-b` });
    for (let i = 2; i <= 10; i += 1) {
      const res = await fresh.files.post({
        file: new File(['x'], `f${i}.txt`, { type: 'text/plain' }),
      });
      expect(res.status).toBe(201);
    }
    await db
      .update(factoryOrder)
      .set({ onboardingToken: `${token}-c` })
      .where(eq(factoryOrder.id, order.id));
    const eleventh = await client()
      .onboarding({ token: `${token}-c` })
      .files.post({ file: new File(['x'], 'f11.txt', { type: 'text/plain' }) });
    expect(eleventh.status).toBe(409);
  });

  it('finds the token of a recent Stripe checkout only', async () => {
    const { order, token } = await scaffold();
    await db
      .update(factoryOrder)
      .set({ stripeSessionId: 'cs_test_42' })
      .where(eq(factoryOrder.id, order.id));
    const res = await client().onboarding.session({ sessionId: 'cs_test_42' }).get();
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ token });

    await db
      .update(factoryOrder)
      .set({ createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
      .where(eq(factoryOrder.id, order.id));
    expect((await client().onboarding.session({ sessionId: 'cs_test_42' }).get()).status).toBe(404);
    expect((await client().onboarding.session({ sessionId: 'cs_none' }).get()).status).toBe(404);
  });

  it('answers 429 to the 61st request in a minute from one address', async () => {
    const { token } = await scaffold();
    const page = client('10.9.9.9').onboarding({ token });
    for (let i = 0; i < 60; i += 1) expect((await page.get()).status).toBe(200);
    const res = await page.get();
    expect(res.status).toBe(429);
    expect(res.response.headers.get('retry-after')).toMatch(/^\d+$/);
  });
});
