import { app, createProject } from '#tests/helpers/app';
import { addUser, joinProject, setup, type Actor } from '../../god/__tests__/helpers';
import { stripeSignatureHeader } from '../stripe';

export const WEBHOOK_SECRET = 'whsec_test_x';

// A stand-in for Stripe's line items endpoint. `prices` is what every session holds;
// `fail` makes it answer 500. `requests` counts what reached it.
export function fakeStripe() {
  const state = { prices: ['price_profile'], fail: false, requests: 0 };
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      state.requests += 1;
      const path = new URL(req.url).pathname;
      if (state.fail) return new Response('{}', { status: 500 });
      if (!/^\/v1\/checkout\/sessions\/[^/]+\/line_items$/.test(path))
        return new Response('{}', { status: 404 });
      return Response.json({ data: state.prices.map((id) => ({ price: { id } })) });
    },
  });
  return { state, url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

export function checkoutEvent(
  over: { id?: string; session?: string; email?: string; type?: string; livemode?: boolean } = {},
) {
  return {
    id: over.id ?? 'evt_1',
    type: over.type ?? 'checkout.session.completed',
    livemode: over.livemode ?? false,
    data: {
      object: {
        id: over.session ?? 'cs_test_1',
        livemode: false,
        payment_status: 'paid',
        amount_total: 15000,
        currency: 'gbp',
        customer_details: { email: over.email ?? 'Olive@Oakwell.example', name: 'Olive Owner' },
        metadata: { client_business: 'Oakwell' },
      },
    },
  };
}

export async function postWebhook(
  event: unknown,
  opts: { secret?: string; timestamp?: number; signature?: string } = {},
) {
  const body = JSON.stringify(event);
  const timestamp = opts.timestamp ?? Math.floor(Date.now() / 1000);
  const signature =
    opts.signature ?? stripeSignatureHeader(opts.secret ?? WEBHOOK_SECRET, body, timestamp);
  const res = await app.handle(
    new Request('http://localhost/factory/stripe/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signature },
      body,
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

// An issue of CON by its identifier ("CON-3").
export async function issueOf(actor: Actor, identifier: string) {
  const sequenceNumber = Number(identifier.split('-')[1]);
  return (await actor.api.projects({ projectKey: 'CON' }).issues({ sequenceNumber }).get()).data!;
}

export async function stateOf(actor: Actor, identifier: string): Promise<string> {
  const issue = await issueOf(actor, identifier);
  const { columns } = (await actor.api.projects({ projectKey: 'CON' }).get()).data!;
  return columns.find((c) => c.id === issue.columnId)!.stateType;
}

// A CON project with a member who owns packets, a "Shop catalogue" initiative and two
// catalogue items on one price: the first with two questions, a checklist and an owner.
export async function scaffold() {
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
      stripePriceId: 'price_profile',
      ownerUserId: alice.id,
      checklist: ['Brief read', 'Site built', 'Client walkthrough'],
      onboardingQuestions: [
        { id: 'domain', label: 'Your domain', kind: 'url', required: true },
        {
          id: 'tone',
          label: 'Tone',
          kind: 'choice',
          required: false,
          options: ['Plain', 'Bold'],
        },
      ],
    })
  ).data!;
  const listing = (
    await con.playbook.post({
      initiativeId: shop.id,
      title: 'Directory listings',
      pricePence: 0,
      cadence: 'ad_hoc',
      stripePriceId: 'price_profile',
    })
  ).data!;
  return { god, alice, con, shop, build, listing };
}
