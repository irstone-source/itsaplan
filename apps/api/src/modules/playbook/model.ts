import { t } from 'elysia';

export const playbookParams = t.Object({ projectKey: t.String(), itemId: t.Numeric() });

const billing = t.Union([t.Literal('billable'), t.Literal('retainer'), t.Literal('non_billable')], {
  description:
    'billable: charged at its price; retainer: covered by the monthly fee; non_billable: a cost.',
});
const cadence = t.Union([t.Literal('monthly'), t.Literal('quarterly'), t.Literal('ad_hoc')], {
  description: 'monthly: due every cycle; quarterly: due once a quarter; ad_hoc: added by hand.',
});

// A question a client answers on the onboarding page before a packet from the item starts.
export const OnboardingQuestion = t.Object({
  id: t.String({ pattern: '^[a-z0-9_]{1,40}$' }),
  label: t.String({ minLength: 1, maxLength: 200 }),
  kind: t.Union([
    t.Literal('text'),
    t.Literal('long_text'),
    t.Literal('url'),
    t.Literal('email'),
    t.Literal('choice'),
  ]),
  required: t.Boolean(),
  options: t.Optional(
    t.Array(t.String({ minLength: 1, maxLength: 100 }), {
      minItems: 1,
      maxItems: 20,
      description: "For kind 'choice' only.",
    }),
  ),
});

export const PlaybookItemResponse = t.Object({
  id: t.Number(),
  initiativeId: t.Number(),
  title: t.String(),
  description: t.String(),
  pricePence: t.Number(),
  billing: t.String(),
  estimateMinutes: t.Nullable(t.Number()),
  measure: t.String(),
  cadence: t.String(),
  quarterMonth: t.Number(),
  typeId: t.Nullable(t.Number()),
  labelIds: t.Array(t.Number()),
  active: t.Boolean(),
  position: t.Number(),
  stripePriceId: t.Nullable(t.String()),
  ownerUserId: t.Nullable(t.String()),
  checklist: t.Array(t.String()),
  onboardingQuestions: t.Array(OnboardingQuestion),
});

export const PlaybookGroupResponse = t.Object({
  initiativeId: t.Number(),
  title: t.String(),
  billingModel: t.Nullable(t.String()),
  revenueClass: t.Nullable(t.String()),
  monthlyFeePence: t.Nullable(t.Number()),
  // What the active monthly items and a third of the quarterly ones are priced at.
  monthlyPricedPence: t.Number(),
  // The team minutes allocated a month, and what the active items plan: monthly
  // estimates plus a third of the quarterly ones.
  monthlyMinutes: t.Nullable(t.Number()),
  plannedMinutes: t.Number(),
  // Time tracked in Rize this calendar month, and where it stands against the limit:
  // flag at 60%, stop (down tools) at 70%.
  trackedMinutes: t.Number(),
  timeState: t.UnionEnum(['none', 'ok', 'flag', 'stop']),
  items: t.Array(PlaybookItemResponse),
});

export const PlaybookResponse = t.Array(PlaybookGroupResponse);

export const createPlaybookItemBody = t.Object({
  initiativeId: t.Integer({ description: 'The client initiative. From list_initiatives.' }),
  title: t.String({ minLength: 1 }),
  description: t.Optional(t.String()),
  pricePence: t.Optional(t.Integer({ minimum: 0, description: 'Outcome price in pence.' })),
  billing: t.Optional(billing),
  estimateMinutes: t.Optional(
    t.Nullable(t.Integer({ minimum: 0, description: 'For capacity only, never for value.' })),
  ),
  measure: t.Optional(t.String({ description: 'How the outcome is judged.' })),
  cadence: t.Optional(cadence),
  quarterMonth: t.Optional(
    t.Integer({ minimum: 1, maximum: 3, description: 'Month of the quarter (1-3) it is due.' }),
  ),
  typeId: t.Optional(t.Nullable(t.Integer())),
  labelIds: t.Optional(t.Array(t.Integer())),
  active: t.Optional(t.Boolean()),
  position: t.Optional(t.Number()),
  ownerUserId: t.Optional(
    t.Nullable(t.String({ description: 'A project member a work packet is assigned to.' })),
  ),
  checklist: t.Optional(
    t.Array(t.String({ minLength: 1, maxLength: 200 }), {
      maxItems: 50,
      description: 'The lines of the "Packet" checklist on each work packet.',
    }),
  ),
  onboardingQuestions: t.Optional(t.Array(OnboardingQuestion, { maxItems: 20 })),
  stripePriceId: t.Optional(
    t.Nullable(
      t.String({
        pattern: '^price_[A-Za-z0-9]+$',
        description: 'The Stripe price this item is sold at; makes it a catalogue item.',
      }),
    ),
  ),
});

export const updatePlaybookItemBody = t.Partial(createPlaybookItemBody);

export const CyclePlaybookResponse = t.Object({
  // Items whose cadence makes them due in the cycle's month and not yet in it.
  due: t.Array(PlaybookItemResponse),
  // Ad-hoc items, offered but never due.
  adHoc: t.Array(PlaybookItemResponse),
  // Items already in the cycle, by the issue each became.
  added: t.Array(t.Object({ itemId: t.Number(), issueId: t.Number() })),
});

export const addPlaybookBody = t.Object({
  itemIds: t.Array(t.Integer(), { minItems: 1, description: 'Playbook item ids to add.' }),
});

export const importPlaybookBody = t.Object({
  rows: t.Array(
    t.Object({
      client: t.String({ description: 'The part of an initiative title before " — ", e.g. GSG.' }),
      deliverable: t.String(),
      price: t.Optional(t.String({ description: 'Pounds, e.g. 250 or £1,200.' })),
      billing: t.Optional(t.String({ description: 'billable, retainer or non_billable.' })),
      cadence: t.Optional(t.String({ description: 'monthly, quarterly or ad_hoc.' })),
      quarterMonth: t.Optional(t.String({ description: 'Month of the quarter, 1-3.' })),
      estimateHours: t.Optional(t.String()),
      measure: t.Optional(t.String()),
    }),
    { maxItems: 500 },
  ),
  setup: t.Boolean({
    description:
      'Also set the known clients revenue classes, create the MGM initiative, label and items, and a quarterly review per committed client.',
  }),
  apply: t.Boolean({ description: 'false: only report what would happen.' }),
});

export const ImportPlaybookResponse = t.Object({
  actions: t.Array(
    t.Object({
      kind: t.UnionEnum(['class', 'label', 'initiative', 'item', 'skip']),
      text: t.String(),
    }),
  ),
});

export const AddPlaybookResponse = t.Object({
  created: t.Array(t.Object({ itemId: t.Number(), issueId: t.Number() })),
  skipped: t.Array(t.Number()),
});
