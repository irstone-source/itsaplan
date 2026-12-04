import { t } from 'elysia';
import { pageQueryFields, pageResponse } from '#shared/pagination';

export const OnboardingAnswer = t.Object({
  itemId: t.Number(),
  questionId: t.String(),
  label: t.String(),
  value: t.String(),
});

const packetState = t.Union([
  t.Literal('waiting'),
  t.Literal('ready'),
  t.Literal('in_progress'),
  t.Literal('done'),
]);

export const OrderPacket = t.Object({
  issueId: t.Number(),
  identifier: t.String(),
  title: t.String(),
  assignee: t.Nullable(t.Object({ id: t.String(), name: t.String() })),
  state: packetState,
  playbookItemId: t.Nullable(t.Number()),
  dockets: t.Array(
    t.Object({
      id: t.Number(),
      number: t.Nullable(t.String()),
      reviewStatus: t.Nullable(
        t.Union([t.Literal('pending'), t.Literal('approved'), t.Literal('returned')]),
      ),
      outcome: t.Nullable(t.Union([t.Literal('complete'), t.Literal('blocked')])),
      proofSentAt: t.Nullable(t.String()),
    }),
  ),
});

export const OrderResponse = t.Object({
  id: t.Number(),
  number: t.String(),
  projectKey: t.String(),
  initiative: t.Object({ id: t.Number(), title: t.String() }),
  source: t.Union([t.Literal('stripe'), t.Literal('manual')]),
  customerEmail: t.String(),
  customerName: t.String(),
  company: t.String(),
  amountPence: t.Nullable(t.Number()),
  currency: t.String(),
  reference: t.String(),
  onboardingUrl: t.String(),
  onboardingExpiresAt: t.String(),
  onboardedAt: t.Nullable(t.String()),
  orderUrl: t.String(),
  answers: t.Array(OnboardingAnswer),
  packets: t.Array(OrderPacket),
  createdAt: t.String(),
});

export const OrderPageResponse = pageResponse(OrderResponse);

export const listOrdersQuery = t.Object({ ...pageQueryFields });

export const newOrderBody = t.Object({
  playbookItemIds: t.Array(t.Integer(), {
    minItems: 1,
    maxItems: 20,
    description: 'Active playbook items of this project, one work packet each.',
  }),
  customerEmail: t.String({ format: 'email', maxLength: 320 }),
  customerName: t.Optional(t.String({ maxLength: 200 })),
  company: t.String({ minLength: 1, maxLength: 200 }),
  amountPence: t.Optional(t.Integer({ minimum: 0 })),
  reference: t.Optional(t.String({ maxLength: 100, description: 'e.g. the invoice number.' })),
  initiativeId: t.Optional(
    t.Integer({ description: 'An existing client initiative; skips the lookup by email.' }),
  ),
});

export const orderParams = t.Object({ orderId: t.Numeric() });
export const docketParams = t.Object({ docketId: t.Numeric() });
export const tokenParams = t.Object({ token: t.String({ minLength: 1, maxLength: 200 }) });

export const SendOnboardingResponse = t.Object({ sent: t.Literal(true), to: t.String() });

export const WebhookAckResponse = t.Object({
  ok: t.Literal(true),
  handled: t.Union([t.Literal('order'), t.Literal('duplicate'), t.Literal('ignored')]),
});

export const ProofDraft = t.Object({
  orderId: t.Number(),
  to: t.String(),
  subject: t.String(),
  text: t.String(),
  summary: t.String(),
  hours: t.Number(),
  screenshots: t.Number(),
  sentAt: t.Nullable(t.String()),
});

export const sendProofBody = t.Object({
  subject: t.String({ minLength: 1, maxLength: 200 }),
  text: t.String({ minLength: 1, maxLength: 10_000 }),
  summary: t.String({ minLength: 1, maxLength: 2000, description: 'Shown on the order page.' }),
  includeHours: t.Boolean(),
  includeScreenshots: t.Boolean(),
});

export const ProofResponse = t.Object({
  id: t.Number(),
  docketId: t.Number(),
  orderId: t.Number(),
  to: t.String(),
  sentAt: t.String(),
  includeHours: t.Boolean(),
  includeScreenshots: t.Boolean(),
});

export const PublicOrderResponse = t.Object({
  number: t.String(),
  company: t.String(),
  createdAt: t.String(),
  onboarded: t.Boolean(),
  packets: t.Array(
    t.Object({
      title: t.String(),
      state: packetState,
      proofs: t.Array(
        t.Object({
          docketNumber: t.String(),
          sentAt: t.String(),
          summary: t.String(),
          hours: t.Nullable(t.Number()),
          screenshots: t.Array(t.Object({ url: t.String(), filename: t.String() })),
        }),
      ),
    }),
  ),
});
