import { Elysia, t } from 'elysia';
import { authContext } from '#shared/auth-context';
import { requireUser } from '#shared/access';
import { entityGuard, guards } from '#shared/guards';
import { HttpError, errorAnswer } from '#shared/lib';
import { paginate } from '#shared/pagination';
import { clientAddress, hitPublicLimit } from '#shared/public-rate-limit';
import { accessErrors, commonErrors, errors } from '#shared/responses';
import { mayReview } from '#modules/dockets/review';
import { docketProjectId } from '#modules/dockets/service';
import {
  OrderPageResponse,
  OrderResponse,
  ProofDraft,
  ProofResponse,
  PublicOrderResponse,
  SendOnboardingResponse,
  WebhookAckResponse,
  docketParams,
  listOrdersQuery,
  newOrderBody,
  orderParams,
  sendProofBody,
  tokenParams,
} from './model';
import {
  createManualOrder,
  getOrder,
  getProofDraft,
  getPublicOrder,
  listOrders,
  orderProjectId,
  sendOnboardingEmail,
  sendProof,
} from './service';
import { receiveStripeEvent } from './stripe';

// Requests a minute from one address across the public onboarding and order pages.
export const PUBLIC_BUCKET = 'public';
export const PUBLIC_PER_ADDRESS = 60;

// Unauthenticated: the Stripe webhook (its signature is the authentication) and the
// client's order page (its token is). Mounted on the root app beside the git webhook.
export const factoryPublicRoutes = new Elysia({
  name: 'factory-public',
  detail: { tags: ['Factory'] },
})
  // The planner's error mapping does not reach routes mounted on the root app before it.
  .onError(({ code, error, set }) => {
    const answer = errorAnswer(code, error);
    if (answer.status === 500) console.error('[factory] unhandled error:', error);
    if (error instanceof HttpError && error.headers) Object.assign(set.headers, error.headers);
    set.status = answer.status;
    return answer.body;
  })
  .post(
    '/factory/stripe/webhook',
    async ({ body, headers }) => ({
      ok: true as const,
      handled: await receiveStripeEvent(body, headers['stripe-signature']),
    }),
    {
      parse: 'text',
      body: t.String(),
      response: { 200: WebhookAckResponse, ...errors(400, 409, 502, 503) },
      detail: {
        summary: 'Receive a Stripe webhook',
        description:
          'A paid checkout session in Stripe test mode becomes an order with its work packets. ' +
          'Verified by the Stripe signature; live mode is refused. Sends no email.',
        security: [],
      },
    },
  )
  .get(
    '/factory/public/orders/:token',
    ({ params, request, server }) => {
      hitPublicLimit(PUBLIC_BUCKET, clientAddress(request, server), PUBLIC_PER_ADDRESS, 60_000);
      return getPublicOrder(params.token);
    },
    {
      params: tokenParams,
      response: { 200: PublicOrderResponse, ...errors(404, 429) },
      detail: {
        summary: "Read a client's order page",
        description:
          'The packets of an order and the proofs sent for them, by the order page token. ' +
          'No names, emails, answers or amounts. Public, rate limited.',
        security: [],
      },
    },
  );

export const factoryRoutes = new Elysia({ name: 'factory', detail: { tags: ['Factory'] } })
  .use(authContext)
  .use(guards)
  .macro({
    order: entityGuard('initiatives', 'Order not found', (p) => orderProjectId(Number(p.orderId))),
    proofDocket: entityGuard('work_items', 'Docket not found', (p) =>
      docketProjectId(Number(p.docketId)),
    ),
  })
  .get(
    '/projects/:projectKey/factory/orders',
    ({ project, query }) => paginate(query, (window) => listOrders(project.id, window)),
    {
      query: listOrdersQuery,
      permission: ['initiatives', 'read'],
      response: { 200: OrderPageResponse, ...commonErrors },
      detail: { summary: "List a project's orders", description: 'Newest first.' },
    },
  )
  .post(
    '/projects/:projectKey/factory/orders',
    async ({ project, body, user, set }) => {
      const order = await createManualOrder(project.id, body, requireUser(user).id);
      set.status = 201;
      return order;
    },
    {
      body: newOrderBody,
      permission: ['initiatives', 'edit'],
      response: { 201: OrderResponse, ...commonErrors, ...errors(409) },
      detail: {
        summary: 'Create an order',
        description:
          'An order taken outside Stripe, e.g. on an invoice: the client initiative, one work ' +
          'packet ticket per playbook item, and an onboarding link. Sends no email.',
      },
    },
  )
  .get(
    '/factory/orders/:orderId',
    async ({ params }) => {
      const order = await getOrder(params.orderId);
      if (!order) throw new HttpError(404, 'Order not found');
      return order;
    },
    {
      params: orderParams,
      order: 'read',
      response: { 200: OrderResponse, ...accessErrors },
      detail: { summary: 'Get an order' },
    },
  )
  .post(
    '/factory/orders/:orderId/send-onboarding',
    ({ params }) => sendOnboardingEmail(params.orderId),
    {
      params: orderParams,
      order: 'edit',
      response: { 200: SendOnboardingResponse, ...accessErrors, ...errors(409, 502, 503) },
      detail: {
        summary: 'Email the onboarding link',
        description: 'Sends the client the onboarding link, only when a person clicks to send it.',
      },
    },
  )
  .get(
    '/factory/dockets/:docketId/proof',
    async ({ params, projectId, user }) => {
      const caller = requireUser(user);
      if (!(await mayReview(projectId, caller)))
        throw new HttpError(403, 'Only a lead may send proof to a client');
      return getProofDraft(params.docketId, caller.id);
    },
    {
      params: docketParams,
      proofDocket: 'read',
      response: { 200: ProofDraft, ...accessErrors, ...errors(409) },
      detail: {
        summary: 'Draft the proof email of a docket',
        description: 'The email a lead may send the client for an approved docket on a packet.',
      },
    },
  )
  .post(
    '/factory/dockets/:docketId/proof',
    async ({ params, body, projectId, user, set }) => {
      const caller = requireUser(user);
      if (!(await mayReview(projectId, caller)))
        throw new HttpError(403, 'Only a lead may send proof to a client');
      const proof = await sendProof(params.docketId, body, caller.id);
      set.status = 201;
      return proof;
    },
    {
      params: docketParams,
      body: sendProofBody,
      proofDocket: 'read',
      response: { 201: ProofResponse, ...commonErrors, ...errors(409, 502, 503) },
      detail: {
        summary: 'Send the proof of a docket to the client',
        description:
          'Emails the client the text the lead wrote and records it for the order page. ' +
          'Nothing is stored when the send fails.',
      },
    },
  );
