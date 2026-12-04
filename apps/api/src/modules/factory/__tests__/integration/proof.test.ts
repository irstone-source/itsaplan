import { beforeEach, describe, expect, it } from 'bun:test';
import { db, factoryOrder, factoryProof, issueDocket } from '@repo/db';
import { eq } from 'drizzle-orm';
import { api } from '#tests/helpers/app';
import { resetDb } from '#tests/helpers/db';
import type { Actor } from '../../../god/__tests__/helpers';
import { scaffold } from '../helpers';

// Proof to the client: a lead drafts and sends the proof of an approved docket on a work
// packet, and the client's order page lists what was sent.

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

async function sessionDocket(author: Actor, issueId: number, clientKey = 'k1') {
  const res = await author.api.issues({ issueId }).dockets.post({
    clientKey,
    outcome: 'complete',
    evidence: 'Site live at oakwell.example.\nSecond line.',
    body: '## Evidence docket',
    device: 'mac',
    sessionStartedAt: hoursAgo(5),
    sessionEndedAt: hoursAgo(1),
    activeSeconds: 11_520,
    attachmentIds: [],
  });
  if (!res.data) throw new Error(`docket ${res.status} ${JSON.stringify(res.error?.value)}`);
  return res.data;
}

async function orderWithDocket() {
  const s = await scaffold();
  const order = (
    await s.con.factory.orders.post({
      customerEmail: 'olive@oakwell.example',
      customerName: 'Olive Owner',
      company: 'Oakwell',
      playbookItemIds: [s.build.id, s.listing.id],
    })
  ).data!;
  const packet = order.packets[0]!;
  const docket = await sessionDocket(s.alice, packet.issueId);
  return { ...s, order, packet, docket };
}

const approve = (lead: Actor, docketId: number) =>
  lead.api.dockets({ docketId }).review.post({ decision: 'approve' });

const proofOf = (actor: Actor, docketId: number) => actor.api.factory.dockets({ docketId }).proof;

const sendBody = {
  subject: 'ORD-0001: done',
  text: 'Hello',
  summary: 'We built and launched the profile site.',
  includeHours: false,
  includeScreenshots: false,
};

async function publicOrder(orderUrl: string) {
  const token = orderUrl.split('/order/')[1]!;
  return api.factory.public.orders({ token }).get();
}

describe('Proof to client', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('drafts the proof of an approved docket for a lead only', async () => {
    const { god, alice, con, order, docket } = await orderWithDocket();

    expect((await proofOf(god, docket.id).get()).status).toBe(409);
    await approve(god, docket.id);
    // With a local summary on the docket, the draft still starts from the evidence.
    await db
      .update(issueDocket)
      .set({ summary: 'Worked on CON-1 for 3h 12m.' })
      .where(eq(issueDocket.id, docket.id));

    const draft = await proofOf(god, docket.id).get();
    expect(draft.status).toBe(200);
    expect(draft.data).toMatchObject({
      orderId: order.id,
      to: 'olive@oakwell.example',
      subject: `${order.number}: Profile website build is done`,
      summary: 'Site live at oakwell.example.\nSecond line.',
      hours: 3.2,
      screenshots: 0,
      sentAt: null,
    });
    // The lead keeps the send button after approving; the author never gets it.
    expect((await god.api.dockets({ docketId: docket.id }).get()).data!.canSendProof).toBe(true);
    expect((await alice.api.dockets({ docketId: docket.id }).get()).data!.canSendProof).toBe(false);
    expect(draft.data!.text).toContain(`Follow your order: ${order.orderUrl}`);
    expect(draft.data!.text).toContain(`Proof reference: ${docket.number}`);
    expect(draft.data!.text).toContain('Root');

    expect((await proofOf(alice, docket.id).get()).status).toBe(403);

    // A docket on a ticket that is not a packet of an order.
    const { columns } = (await con.get()).data!;
    const plain = (await con.issues.post({ title: 'Internal', columnId: columns[0]!.id })).data!;
    const loose = await sessionDocket(alice, plain.id, 'k2');
    await approve(god, loose.id);
    expect((await proofOf(god, loose.id).get()).status).toBe(409);
  });

  it('refuses to send without an email provider, storing nothing', async () => {
    const { god, docket } = await orderWithDocket();
    await approve(god, docket.id);
    expect((await proofOf(god, docket.id).post(sendBody)).status).toBe(503);
    expect(await db.select().from(factoryProof)).toHaveLength(0);
    expect((await proofOf(god, docket.id).post({ ...sendBody, subject: '' })).status).toBe(400);
  });

  it('lists a sent proof on the order page, with hours and images only when chosen', async () => {
    const { god, con, order, docket } = await orderWithDocket();
    await approve(god, docket.id);
    await db
      .update(issueDocket)
      .set({
        attachments: [
          {
            publicId: 'p-shot',
            filename: 'shot.png',
            contentType: 'image/png',
            bytes: 3,
            sha256: 'a',
          },
          {
            publicId: 'p-md',
            filename: 'docket.md',
            contentType: 'text/markdown',
            bytes: 3,
            sha256: 'b',
          },
        ],
      })
      .where(eq(issueDocket.id, docket.id));
    // A sent proof, standing for a send through a provider the tests do not have.
    const [proof] = await db
      .insert(factoryProof)
      .values({
        docketId: docket.id,
        orderId: order.id,
        toEmail: 'olive@oakwell.example',
        subject: 's',
        text: 't',
        summary: 'We built and launched the profile site.',
        includeHours: false,
        includeScreenshots: false,
      })
      .returning();
    expect((await proofOf(god, docket.id).post(sendBody)).status).toBe(409);
    expect((await proofOf(god, docket.id).get()).data!.sentAt).toBeInstanceOf(Date);

    const read = (await con.factory.orders.get({ query: {} })).data!.items[0]!;
    expect(read.packets[0]!.dockets[0]).toMatchObject({
      id: docket.id,
      reviewStatus: 'approved',
      outcome: 'complete',
    });
    expect(read.packets[0]!.dockets[0]!.proofSentAt).toBeInstanceOf(Date);

    const page = await publicOrder(order.orderUrl);
    expect(page.status).toBe(200);
    expect(page.data!.packets[0]).toMatchObject({
      title: 'Profile website build',
      // The lead's approval moved the ticket to its completed column.
      state: 'done',
      proofs: [
        {
          docketNumber: docket.number!,
          summary: 'We built and launched the profile site.',
          hours: null,
          screenshots: [],
        },
      ],
    });

    await db
      .update(factoryProof)
      .set({ includeHours: true, includeScreenshots: true })
      .where(eq(factoryProof.id, proof!.id));
    const shown = (await publicOrder(order.orderUrl)).data!.packets[0]!.proofs[0]!;
    expect(shown.hours).toBe(3.2);
    expect(shown.screenshots).toEqual([{ url: '/attachments/p-shot/raw', filename: 'shot.png' }]);
  });

  it('shows the client only titles, states and proofs', async () => {
    const { god, con, order, packet } = await orderWithDocket();
    expect((await api.factory.public.orders({ token: 'nope' }).get()).status).toBe(404);

    const page = await publicOrder(order.orderUrl);
    const text = JSON.stringify(page.data);
    for (const hidden of ['olive@oakwell.example', 'Olive Owner', 'Alice', '15000', 'answers'])
      expect(text).not.toContain(hidden);
    expect(page.data).toMatchObject({ number: order.number, company: 'Oakwell', onboarded: false });
    expect(page.data!.packets.map((p) => p.state)).toEqual(['waiting', 'ready']);

    const { columns } = (await con.get()).data!;
    const started = columns.find((c) => c.stateType === 'started')!;
    await god.api.issues({ issueId: packet.issueId }).patch({ columnId: started.id });
    const moved = (await publicOrder(order.orderUrl)).data!;
    expect(moved.packets[0]!.state).toBe('in_progress');

    await db.update(factoryOrder).set({ onboardedAt: new Date() });
    expect((await publicOrder(order.orderUrl)).data!.onboarded).toBe(true);
  });
});
