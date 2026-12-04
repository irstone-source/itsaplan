import { beforeEach, describe, expect, it } from 'bun:test';
import { createProject } from '#tests/helpers/app';
import { resetDb } from '#tests/helpers/db';
import { addUser } from '../../../god/__tests__/helpers';
import { scaffold, stateOf } from '../helpers';

// Orders entered by hand, e.g. against an invoice: the same packets as a Stripe order.

const customer = {
  customerEmail: 'Olive@Oakwell.example',
  customerName: 'Olive Owner',
  company: 'Oakwell',
  amountPence: 15000,
  reference: 'INV-0042',
};

describe('Manual orders', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('creates an order with its packets for a member with initiatives edit', async () => {
    const { god, alice, build, listing } = await scaffold();
    const res = await alice.api
      .projects({ projectKey: 'CON' })
      .factory.orders.post({ ...customer, playbookItemIds: [listing.id, build.id] });
    expect(res.status).toBe(201);
    expect(res.data).toMatchObject({
      source: 'manual',
      reference: 'INV-0042',
      customerEmail: 'olive@oakwell.example',
      company: 'Oakwell',
      onboardedAt: null,
      initiative: { title: 'Oakwell' },
    });
    const [first, second] = res.data!.packets;
    expect(first).toMatchObject({
      title: 'Profile website build',
      state: 'waiting',
      assignee: { id: alice.id },
      playbookItemId: build.id,
    });
    expect(second).toMatchObject({ title: 'Directory listings', state: 'ready' });
    expect(await stateOf(god, first!.identifier)).toBe('backlog');
  });

  it('refuses a non-member, a foreign item, and an empty or oversized order', async () => {
    const { god, con, build } = await scaffold();
    const stranger = await addUser({ email: 'stranger@example.com' });
    const asStranger = await stranger.api
      .projects({ projectKey: 'CON' })
      .factory.orders.post({ ...customer, playbookItemIds: [build.id] });
    expect(asStranger.status).toBe(403);

    await createProject(god.api, { key: 'OPS', name: 'Operations' });
    const ops = god.api.projects({ projectKey: 'OPS' });
    const opsShop = (await ops.initiatives.post({ title: 'Shop catalogue' })).data!;
    const foreign = (await ops.playbook.post({ initiativeId: opsShop.id, title: 'Audit' })).data!;
    expect(
      (await con.factory.orders.post({ ...customer, playbookItemIds: [foreign.id] })).status,
    ).toBe(400);
    expect((await con.factory.orders.post({ ...customer, playbookItemIds: [] })).status).toBe(400);
    const many = Array.from({ length: 21 }, () => build.id);
    expect((await con.factory.orders.post({ ...customer, playbookItemIds: many })).status).toBe(
      400,
    );
    expect(
      (
        await con.factory.orders.post({
          ...customer,
          customerEmail: 'nope',
          playbookItemIds: [build.id],
        })
      ).status,
    ).toBe(400);

    await con.playbook({ itemId: build.id }).patch({ active: false });
    expect(
      (await con.factory.orders.post({ ...customer, playbookItemIds: [build.id] })).status,
    ).toBe(400);
    expect((await con.factory.orders.get({ query: {} })).data!.total).toBe(0);
  });

  it('files under a named initiative, refusing one from another project', async () => {
    const { god, con, shop, build } = await scaffold();
    await createProject(god.api, { key: 'OPS', name: 'Operations' });
    const elsewhere = (
      await god.api.projects({ projectKey: 'OPS' }).initiatives.post({ title: 'Oakwell' })
    ).data!;
    const refused = await con.factory.orders.post({
      ...customer,
      playbookItemIds: [build.id],
      initiativeId: elsewhere.id,
    });
    expect(refused.status).toBe(400);

    const named = await con.factory.orders.post({
      ...customer,
      playbookItemIds: [build.id],
      initiativeId: shop.id,
    });
    expect(named.status).toBe(201);
    expect(named.data!.initiative.id).toBe(shop.id);
  });

  it('pages orders newest first and guards an order by its project', async () => {
    const { con, build } = await scaffold();
    const ids: number[] = [];
    for (const company of ['First', 'Second', 'Third']) {
      const res = await con.factory.orders.post({
        ...customer,
        customerEmail: `${company.toLowerCase()}@example.com`,
        company,
        playbookItemIds: [build.id],
      });
      ids.push(res.data!.id);
    }
    const page = (await con.factory.orders.get({ query: { page: 1, pageSize: 2 } })).data!;
    expect(page.total).toBe(3);
    expect(page.items.map((o) => o.company)).toEqual(['Third', 'Second']);
    const next = (await con.factory.orders.get({ query: { page: 2, pageSize: 2 } })).data!;
    expect(next.items.map((o) => o.company)).toEqual(['First']);

    const stranger = await addUser({ email: 'stranger@example.com' });
    expect((await stranger.api.factory.orders({ orderId: ids[0]! }).get()).status).toBe(403);
  });

  it('sends the onboarding link only with an email provider, and not once answered', async () => {
    const { god, con, build, listing } = await scaffold();
    const waiting = (await con.factory.orders.post({ ...customer, playbookItemIds: [build.id] }))
      .data!;
    const send = await god.api.factory.orders({ orderId: waiting.id })['send-onboarding'].post();
    expect(send.status).toBe(503);

    // An order with no questions is onboarded as it is made.
    const ready = (
      await con.factory.orders.post({
        ...customer,
        customerEmail: 'other@example.com',
        company: 'Other',
        playbookItemIds: [listing.id],
      })
    ).data!;
    expect(ready.onboardedAt).toBeInstanceOf(Date);
    expect(
      (await god.api.factory.orders({ orderId: ready.id })['send-onboarding'].post()).status,
    ).toBe(409);
  });
});
