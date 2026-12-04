import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { db, factoryOrder, playbookItem } from '@repo/db';
import { eq } from 'drizzle-orm';
import { createProject } from '#tests/helpers/app';
import { resetDb } from '#tests/helpers/db';
import {
  checkoutEvent,
  fakeStripe,
  issueOf,
  postWebhook,
  scaffold,
  stateOf,
  WEBHOOK_SECRET,
} from '../helpers';

// The Stripe webhook: a paid checkout session in test mode becomes an order, its client
// initiative and one work packet ticket per catalogue item on the session's prices.

const ENV = ['STRIPE_WEBHOOK_SECRET', 'STRIPE_SECRET_KEY', 'STRIPE_API_BASE'] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let stripe: ReturnType<typeof fakeStripe>;

const orderRows = () => db.select().from(factoryOrder);

describe('Stripe webhook', () => {
  beforeAll(() => {
    stripe = fakeStripe();
  });
  afterAll(() => stripe.stop());
  beforeEach(async () => {
    await resetDb();
    stripe.state.prices = ['price_profile'];
    stripe.state.fail = false;
    stripe.state.requests = 0;
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.STRIPE_SECRET_KEY = 'sk_test_x';
    process.env.STRIPE_API_BASE = stripe.url;
  });
  afterEach(() => {
    for (const k of ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('files a paid checkout as an order with its client initiative and packets', async () => {
    const { god, alice, con } = await scaffold();
    const res = await postWebhook(checkoutEvent());
    expect(res).toEqual({ status: 200, body: { ok: true, handled: 'order' } });

    const orders = (await con.factory.orders.get({ query: {} })).data!;
    expect(orders.total).toBe(1);
    const order = orders.items[0]!;
    expect(order).toMatchObject({
      number: `ORD-${String(order.id).padStart(4, '0')}`,
      source: 'stripe',
      customerEmail: 'olive@oakwell.example',
      customerName: 'Olive Owner',
      company: 'Oakwell',
      amountPence: 15000,
      initiative: { title: 'Oakwell' },
      onboardedAt: null,
    });
    expect(order.onboardingUrl).toMatch(/\/onboard\/[A-Za-z0-9_-]{43}$/);
    expect(order.orderUrl).toMatch(/\/order\/[A-Za-z0-9_-]{43}$/);
    expect(order.packets.map((p) => p.title)).toEqual([
      'Profile website build',
      'Directory listings',
    ]);
    const [first, second] = order.packets;
    expect(first!.assignee).toEqual({ id: alice.id, name: 'Alice Maker' });
    expect(first!.state).toBe('waiting');
    expect(await stateOf(god, first!.identifier)).toBe('backlog');
    expect(await stateOf(god, second!.identifier)).toBe('unstarted');
    expect(second!.state).toBe('ready');

    const lists = (await god.api.issues({ issueId: first!.issueId }).checklists.get()).data!;
    expect(lists).toHaveLength(1);
    expect(lists[0]!.title).toBe('Packet');
    expect(lists[0]!.items.map((i) => i.content)).toEqual([
      'Brief read',
      'Site built',
      'Client walkthrough',
    ]);
    const ticket = await issueOf(god, first!.identifier);
    expect(ticket).toMatchObject({
      initiative: { id: order.initiative.id },
      valueOverridePence: 15000,
    });

    const client = (await god.api.initiatives({ initiativeId: order.initiative.id }).get()).data!;
    expect(client).toMatchObject({
      status: 'active',
      revenueClass: 'new',
      billingModel: 'retainer',
      monthlyFeePence: 15000,
    });
  });

  it('answers a repeated event as a duplicate and files nothing twice', async () => {
    const { con } = await scaffold();
    expect((await postWebhook(checkoutEvent())).body.handled).toBe('order');
    expect(await postWebhook(checkoutEvent())).toEqual({
      status: 200,
      body: { ok: true, handled: 'duplicate' },
    });
    const orders = (await con.factory.orders.get({ query: {} })).data!;
    expect(orders.total).toBe(1);
    expect(orders.items[0]!.packets).toHaveLength(2);
  });

  it("files a returning client's second order under the same initiative", async () => {
    const { con } = await scaffold();
    await postWebhook(checkoutEvent());
    await postWebhook(
      checkoutEvent({ id: 'evt_2', session: 'cs_test_2', email: 'olive@oakwell.example' }),
    );
    const orders = (await con.factory.orders.get({ query: {} })).data!.items;
    expect(orders).toHaveLength(2);
    expect(orders[0]!.initiative.id).toBe(orders[1]!.initiative.id);
  });

  it('refuses a bad or stale signature', async () => {
    await scaffold();
    expect((await postWebhook(checkoutEvent(), { secret: 'whsec_other' })).status).toBe(400);
    const stale = Math.floor(Date.now() / 1000) - 301;
    expect((await postWebhook(checkoutEvent(), { timestamp: stale })).status).toBe(400);
    expect((await postWebhook(checkoutEvent(), { signature: 'nonsense' })).status).toBe(400);
    expect(await orderRows()).toHaveLength(0);
  });

  it('refuses live mode events and live keys', async () => {
    await scaffold();
    const live = await postWebhook(checkoutEvent({ livemode: true }));
    expect(live.status).toBe(400);
    expect(live.body.code).toBe('live_mode_refused');

    process.env.STRIPE_SECRET_KEY = 'sk_live_x';
    const liveKey = await postWebhook(checkoutEvent());
    expect(liveKey.status).toBe(400);
    expect(liveKey.body.code).toBe('live_mode_refused');
    expect(stripe.state.requests).toBe(0);
    expect(await orderRows()).toHaveLength(0);
  });

  it('answers 503 while the webhook secret is unset', async () => {
    await scaffold();
    delete process.env.STRIPE_WEBHOOK_SECRET;
    expect((await postWebhook(checkoutEvent())).status).toBe(503);
  });

  it('ignores other events and unpaid sessions', async () => {
    await scaffold();
    expect((await postWebhook(checkoutEvent({ type: 'payment_intent.succeeded' }))).body).toEqual({
      ok: true,
      handled: 'ignored',
    });
    const unpaid = checkoutEvent();
    unpaid.data.object.payment_status = 'unpaid';
    expect((await postWebhook(unpaid)).body.handled).toBe('ignored');
    expect(await orderRows()).toHaveLength(0);
    expect(stripe.state.requests).toBe(0);
  });

  it('answers 409 for a price no item has, and files the order once one does', async () => {
    const { con, build } = await scaffold();
    stripe.state.prices = ['price_unknown'];
    const res = await postWebhook(checkoutEvent());
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('NO_CATALOGUE_ITEM');
    expect(await orderRows()).toHaveLength(0);

    await con.playbook({ itemId: build.id }).patch({ stripePriceId: 'price_unknown' });
    expect((await postWebhook(checkoutEvent())).body.handled).toBe('order');
    const order = (await con.factory.orders.get({ query: {} })).data!.items[0]!;
    expect(order.packets.map((p) => p.title)).toEqual(['Profile website build']);
  });

  it('answers 409 when the price is on items in two projects', async () => {
    const { god, con } = await scaffold();
    await createProject(god.api, { key: 'OPS', name: 'Operations' });
    const ops = god.api.projects({ projectKey: 'OPS' });
    const shop = (await ops.initiatives.post({ title: 'Shop catalogue' })).data!;
    const other = (await ops.playbook.post({ initiativeId: shop.id, title: 'Audit' })).data!;
    // The item routes refuse this, so it is set in the database.
    await db
      .update(playbookItem)
      .set({ stripePriceId: 'price_profile' })
      .where(eq(playbookItem.id, other.id));
    const res = await postWebhook(checkoutEvent());
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ITEMS_IN_SEVERAL_PROJECTS');
    expect((await con.factory.orders.get({ query: {} })).data!.total).toBe(0);
  });

  it('answers 502 when Stripe fails, leaving no order to make the retry a duplicate', async () => {
    await scaffold();
    stripe.state.fail = true;
    expect((await postWebhook(checkoutEvent())).status).toBe(502);
    expect(await orderRows()).toHaveLength(0);
    stripe.state.fail = false;
    expect((await postWebhook(checkoutEvent())).body.handled).toBe('order');
  });

  it('copies a monthly item into the client once and keeps catalogue items off the cycle', async () => {
    const { god, con, build } = await scaffold();
    const today = new Date().toISOString().slice(0, 10);
    const cycle = (await con.cycles.post({ name: 'Now', startDate: today, endDate: today })).data!;
    await postWebhook(checkoutEvent());
    await postWebhook(checkoutEvent({ id: 'evt_2', session: 'cs_test_2' }));

    const orders = (await con.factory.orders.get({ query: {} })).data!.items;
    const clientId = orders[0]!.initiative.id;
    const groups = (await con.playbook.get()).data!;
    const client = groups.find((g) => g.initiativeId === clientId)!;
    expect(client.items.map((i) => [i.title, i.stripePriceId])).toEqual([
      ['Profile website build', null],
    ]);
    const ticket = await issueOf(god, orders[0]!.packets[0]!.identifier);
    expect(ticket.cycle?.id).toBe(cycle.id);

    const due = (await god.api.cycles({ cycleId: cycle.id }).playbook.get()).data!;
    const offered = [...due.due, ...due.adHoc].map((i) => i.id);
    expect(offered).not.toContain(build.id);
    // This month's packet already stands for the client's copy, so it is not due again.
    expect(offered).not.toContain(client.items[0]!.id);
    expect(due.added.map((a) => a.itemId)).toContain(client.items[0]!.id);
  });
});
