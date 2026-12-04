# The factory: build spec v1

Cambray Design Ltd. 4 December 2026. Branch `feat/factory`, off `feat/v1.13-cambray`
(live `v1.13.0-cambray.1`). Plain-language version for staff: [the-factory.md](the-factory.md).

Ian, 3 December: "the website and the e-commerce system capture payments, then there is an
onboarding flow for our clients. The work packets are delivered into It's a Plan and given to
the relevant owner. Then the evidence docket locally processes screen activity, turns it into
a summary and a report, logs and audits the time, allows you to sign off the docket, and then
post it as the evidence of the work having been completed. It could span outsource companies,
agents."

From the call with Zak: the website (Tim's build) is where people buy. It's a Plan is the
factory: delivery and the shipping notification. The docket is pinned back to the order to say
it is done. "Input this, output this, tick." Target: the first 10 clients through end to end
before Christmas (Oakwell profile at £150, FGE and GSG checking out for their products).

This spec is the smallest complete version: four slices, three builders.

```
Stripe checkout ─┐
                 ├─> S1 order ─> client initiative + work packet tickets + onboarding link
"New order" ─────┘                                   │
                                                     v
                         S2 client answers on /onboard/<token> ─> tickets move to ready
                                                     │
                         owner: plan-time start CON-12 ... finish CON-12
                                                     v
                         S3 local summary + report, person signs off ─> stamped docket
                                                     │
                         lead approves (existing review)
                                                     v
                         S4 "Send proof to client" (one click) + /order/<token> page
```

## Rules every slice keeps

- KISS and YAGNI. Reuse playbook, initiatives, issues, checklists, comments, attachments,
  `issue_docket`, the docket review, `@repo/mailer` (Resend), god mode and roles.
- Stripe test mode only. A secret that starts `sk_live_` or `rk_live_`, or an event with
  `livemode: true`, is refused. Secrets come from env only and are never logged or returned.
- Nothing is emailed to a client unless a person clicks a send button in Plan. The webhook
  sends no email. The onboarding link is shown to the buyer by the Stripe success redirect,
  and a person may send it by email with a click.
- Window titles never leave the person's computer. Nothing about a person's activity is sent
  until they approve it on their own computer (`plan-time` review page).
- UI copy: plain British English, no em or en dashes, never the word "free". Staff are
  salaried; never present a docket, hours or an order as pay.
- No deploy, no Railway, no push to `main`, no force-push.

## Data model (all builders read this; B1 writes it)

Every change goes in `packages/db/src/schema/app.ts` and, as re-runnable SQL, at the end of
`packages/db/cambray/0000_cambray.sql` (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT
EXISTS`, `CREATE INDEX IF NOT EXISTS`, constraints inside `DO $$ ... EXCEPTION WHEN
duplicate_object THEN NULL; END $$`). Raise the `when` of the `0000_cambray` entry in
`packages/db/cambray/meta/_journal.json` to the commit time, or live instances skip the edit.
Apply with `packages/db/src/migrate.ts`, never `bun run db:migrate`. Do not run
`db:generate` (it is off; `CAMBRAY_GENERATE=1` is for upstream changes only).

### Changed tables

`playbook_item`

| column | type | note |
| --- | --- | --- |
| `owner_user_id` | text, FK user, `set null` | who a packet from this item is assigned to |
| `checklist` | jsonb `string[]`, default `[]` | becomes one checklist "Packet" on the ticket |
| `onboarding_questions` | jsonb `OnboardingQuestion[]`, default `[]` | see contracts |
| `stripe_price_id` | exists | items sharing one price id are the packets of that product |

Index `playbook_item_stripe_price_idx` on `(stripe_price_id) WHERE stripe_price_id IS NOT
NULL`. Not unique: one Stripe price can produce several packets. All items with one price id
must be in one project (checked on create and update, 400).

A playbook item with a `stripe_price_id` is a catalogue item: a product on sale. Catalogue
items live under one initiative per project named "Shop catalogue" (an ordinary initiative,
`billing_model` `internal`). `getCyclePlaybook` leaves catalogue items out of `due` and
`adHoc`, so they never become cycle work by themselves.

`initiative`

| column | type | note |
| --- | --- | --- |
| `client_email` | text, nullable | the buyer's email, lower case |
| `client_company` | text, nullable | |

Unique index `initiative_client_email_uq` on `(project_id, client_email) WHERE client_email IS
NOT NULL`. This is how a returning client's initiative is reused.

`issue_docket`

| column | type | note |
| --- | --- | --- |
| `summary` | text, nullable | the plain-English paragraph from S3; null on agent dockets and older dockets |

### New tables

`factory_order`

| column | type | note |
| --- | --- | --- |
| `id` | serial PK | shown as `ORD-<id, 4 digits>` |
| `project_id` | int FK project, cascade | |
| `initiative_id` | int FK initiative, cascade | the client |
| `source` | text, check `stripe` or `manual` | |
| `stripe_event_id` | text unique, nullable | idempotency key |
| `stripe_session_id` | text unique, nullable | for the success redirect |
| `customer_email` | text not null | lower case |
| `customer_name` | text not null default `''` | |
| `company` | text not null default `''` | |
| `amount_pence` | int nullable, check `>= 0` | |
| `currency` | text not null default `gbp` | |
| `reference` | text not null default `''` | invoice number for a manual order |
| `onboarding_token` | text unique not null | 32 random bytes, base64url |
| `onboarding_expires_at` | timestamptz not null | created + 30 days |
| `onboarded_at` | timestamptz nullable | |
| `answers` | jsonb `OnboardingAnswer[]` default `[]` | the client's answers |
| `order_token` | text unique not null | 32 random bytes, base64url; the client order page |
| `created_by` | text FK user, `set null` | null for Stripe |
| `created_at` | timestamptz default now | |

Index `factory_order_project_idx` on `(project_id, created_at desc)`.

The answers are kept on the order, which belongs to the client initiative. A client who buys
twice has two orders, and the second set of answers does not overwrite the first.

`factory_order_item`

| column | type | note |
| --- | --- | --- |
| `order_id` | int FK factory_order, cascade | |
| `issue_id` | int FK issue, cascade, unique | the work packet ticket |
| `playbook_item_id` | int FK playbook_item, `set null` | the catalogue item it came from |
| `position` | int | order of the packets; 0 is the first ticket |

PK `(order_id, issue_id)`.

`factory_proof`

| column | type | note |
| --- | --- | --- |
| `id` | serial PK | |
| `docket_id` | int FK issue_docket, cascade, unique | one proof per docket |
| `order_id` | int FK factory_order, cascade | |
| `to_email` | text not null | |
| `subject` | text not null | as sent |
| `text` | text not null | as sent |
| `summary` | text not null | what the order page shows for this packet |
| `include_hours` | boolean not null | |
| `include_screenshots` | boolean not null | |
| `sent_by` | text FK user, `set null` | |
| `sent_at` | timestamptz not null default now | |

No revision triggers: none of these tables feeds a live board scope.

### Environment

| variable | used by | rule |
| --- | --- | --- |
| `STRIPE_WEBHOOK_SECRET` | api | `whsec_...`; webhook answers 503 when unset |
| `STRIPE_SECRET_KEY` | api | must start `sk_test_` or `rk_test_`; anything else refuses every event (400 `live_mode_refused`) |
| `STRIPE_API_BASE` | api, tests only | default `https://api.stripe.com`; a test points it at a local `Bun.serve` |

Add the first two to `.env.example`, the five compose files and the Helm chart as
`AGENTS.md` says (B1). Production is Railway: setting them there is Ian's step, not a build
step.

## Shared contracts

TypeBox in the owning module's `model.ts`; the web reads them through
`apps/web/src/lib/api/endpoints/*.ts`. Dates are ISO strings. Money is integer pence.

```ts
// playbook_item.onboarding_questions
type OnboardingQuestion = {
  id: string;            // ^[a-z0-9_]{1,40}$, unique within the item
  label: string;         // 1..200
  kind: 'text' | 'long_text' | 'url' | 'email' | 'choice';
  required: boolean;
  options?: string[];    // kind 'choice' only, 1..20 options of 1..100
};

// factory_order.answers
type OnboardingAnswer = {
  itemId: number;        // playbook item (catalogue) id
  questionId: string;
  label: string;         // copied at submit, so a later edit of the item does not change it
  value: string;         // 0..5000
};
```

### Playbook item (B1, `modules/playbook`)

`PlaybookItemResponse` gains `ownerUserId: string | null`, `checklist: string[]`,
`onboardingQuestions: OnboardingQuestion[]`. `createPlaybookItemBody` and its partial update
gain `ownerUserId?`, `checklist?` (max 50 entries of 1..200), `onboardingQuestions?` (max 20),
`stripePriceId?` (`^price_[A-Za-z0-9]+$` or null). 400 when the owner is not a project member,
or the price id is already on an item in another project.

### Orders (B1, `modules/factory`)

```ts
type OrderPacket = {
  issueId: number; identifier: string; title: string;
  assignee: { id: string; name: string } | null;
  state: 'waiting' | 'ready' | 'in_progress' | 'done';   // backlog / unstarted / started / completed column
  playbookItemId: number | null;
  dockets: Array<{ id: number; number: string | null; reviewStatus: 'pending' | 'approved' | 'returned' | null;
                   outcome: 'complete' | 'blocked' | null; proofSentAt: string | null }>;
};

type OrderResponse = {
  id: number; number: string;                     // "ORD-0007"
  projectKey: string;
  initiative: { id: number; title: string };
  source: 'stripe' | 'manual';
  customerEmail: string; customerName: string; company: string;
  amountPence: number | null; currency: string; reference: string;
  onboardingUrl: string;                          // `${webOrigin}/onboard/${token}`
  onboardingExpiresAt: string; onboardedAt: string | null;
  orderUrl: string;                               // `${webOrigin}/order/${orderToken}`
  answers: OnboardingAnswer[];
  packets: OrderPacket[];
  createdAt: string;
};
```

| route | access | body / query | answer |
| --- | --- | --- | --- |
| `POST /factory/stripe/webhook` | none; Stripe signature | raw text, `parse: 'text'` | 200 `{ ok: true, handled: 'order' \| 'duplicate' \| 'ignored' }`; 400 bad signature, bad JSON or live mode; 409 `NO_CATALOGUE_ITEM` or `ITEMS_IN_SEVERAL_PROJECTS`; 503 not configured |
| `GET /projects/:projectKey/factory/orders` | `permission: ['initiatives','read']` | `...pageQueryFields` | `pageResponse(OrderResponse)` newest first |
| `POST /projects/:projectKey/factory/orders` | `permission: ['initiatives','edit']` | `NewOrderBody` | 201 `OrderResponse` |
| `GET /factory/orders/:orderId` | entityGuard `initiatives` `read` | | `OrderResponse` |
| `POST /factory/orders/:orderId/send-onboarding` | entityGuard `initiatives` `edit` | | 200 `{ sent: true, to }`; 409 already onboarded; 503 no email provider |
| `GET /factory/dockets/:docketId/proof` | lead (`mayReview`) | | `ProofDraft`; 409 not approved or no order; 404 |
| `POST /factory/dockets/:docketId/proof` | lead (`mayReview`) | `SendProofBody` | 201 `ProofResponse`; 409 not approved, no order or already sent; 502 send failed (nothing stored) |
| `GET /factory/public/orders/:token` | none, rate limited | | `PublicOrderResponse`; 404 |

```ts
type NewOrderBody = {
  playbookItemIds: number[];                 // 1..20, active items of this project
  customerEmail: string;                     // format email
  customerName?: string;                     // ..200
  company: string;                           // 1..200
  amountPence?: number;                      // >= 0
  reference?: string;                        // ..100, e.g. invoice number
  initiativeId?: number;                     // an existing client initiative; skips the email lookup
};

type ProofDraft = {
  orderId: number; to: string;
  subject: string;                           // "ORD-0007: Profile website build is done"
  text: string;                              // see S4 for the template
  summary: string;                           // docket.evidence ?? docket.summary ?? ''
  hours: number;                             // activeSeconds / 3600, one decimal
  screenshots: number;                       // image attachments on the docket
  sentAt: string | null;                     // when the proof of this docket was sent
};

type SendProofBody = {
  subject: string;                           // 1..200
  text: string;                              // 1..10000
  summary: string;                           // 1..2000, shown on the order page
  includeHours: boolean;
  includeScreenshots: boolean;
};

type ProofResponse = { id: number; docketId: number; orderId: number; to: string; sentAt: string;
                       includeHours: boolean; includeScreenshots: boolean };

type PublicOrderResponse = {
  number: string; company: string; createdAt: string; onboarded: boolean;
  packets: Array<{
    title: string;
    state: 'waiting' | 'ready' | 'in_progress' | 'done';
    proofs: Array<{ docketNumber: string; sentAt: string; summary: string;
                    hours: number | null;                       // only when includeHours
                    screenshots: Array<{ url: string; filename: string }> }>;  // only when includeScreenshots
  }>;
};
```

`PublicOrderResponse` carries no assignee, no email, no answers, no amounts and no time
detail beyond `hours`.

### Onboarding (B2, `modules/onboarding`)

| route | access | body | answer |
| --- | --- | --- | --- |
| `GET /onboarding/:token` | none, rate limited | | `OnboardingForm`; 404 unknown; 410 expired |
| `POST /onboarding/:token` | none, rate limited | `{ answers: Array<{ itemId, questionId, value }>, note?: string }` | 200 `{ onboardedAt }`; 400 missing required or bad value; 404; 409 already submitted; 410 expired |
| `POST /onboarding/:token/files` | none, rate limited | multipart `file` | 201 `{ filename, bytes }`; 404; 409 already submitted; 410; 413 |
| `GET /onboarding/session/:sessionId` | none, rate limited | | 200 `{ token }` while the order is under 24 hours old; 404 otherwise (not arrived yet, or older) |

```ts
type OnboardingForm = {
  orderNumber: string; company: string; customerName: string;
  items: Array<{ itemId: number; title: string; questions: OnboardingQuestion[] }>;
  files: Array<{ filename: string; bytes: number }>;      // uploaded so far
  submitted: boolean; expiresAt: string;
};
```

### Docket report (B3, `modules/dockets` and `packages/time-agent`)

`createSessionDocketBody` gains `summary?: string` (1..2000). `DocketResponse` gains
`summary: string | null`.

### Shared rate limit (B1, `apps/api/src/shared/public-rate-limit.ts`)

```ts
// Fixed window per (bucket, key) in this process; throws HttpError 429 RATE_LIMITED with retry-after.
export function hitPublicLimit(bucket: string, key: string, limit: number, windowMs: number): void;
// The client address: first x-forwarded-for entry, else the socket address, else 'unknown'.
export function clientAddress(request: Request, server: { requestIP(r: Request): { address: string } | null } | null): string;
```

Limits: per address 60 requests a minute across `/onboarding/*` and `/factory/public/*`;
per token 10 submits or uploads an hour. In-process windows, so each api replica counts on
its own, as `key-rate-limit.ts` does.

## S1 Order intake (api, B1)

Files: `apps/api/src/modules/factory/{index.ts,model.ts,service.ts,stripe.ts,orders.ts}`,
`apps/api/src/shared/public-rate-limit.ts`, `apps/api/src/app.ts` (mount),
`apps/api/src/planner.ts` (mount), `apps/api/src/shared/auth-context.ts` (`PUBLIC_GET`),
`apps/api/src/modules/playbook/{model.ts,service.ts,index.ts}`, schema files, env files.

### Webhook

`factoryPublicRoutes` (webhook and public order page) is mounted on the root app in `app.ts`
beside `gitWebhookRoutes`, because the planner answers 401 to an unauthenticated POST.

1. If `STRIPE_WEBHOOK_SECRET` is unset: 503. If `STRIPE_SECRET_KEY` is set and does not start
   `sk_test_` or `rk_test_`: 400 `live_mode_refused`.
2. Verify `stripe-signature` over the raw text: `t=<ts>,v1=<hex>`, HMAC-SHA256 of
   `${t}.${body}` with the `whsec_` string, constant-time compare, 300 s tolerance. Port of
   `cambray-website-wt/profile/web/src/lib/stripeSignature.ts`. Fail: 400.
3. Parse JSON. `livemode: true` on the event or its object: 400 `live_mode_refused`.
4. Any type other than `checkout.session.completed`: 200 `ignored`. Also ignore a session with
   `payment_status` not `paid` (a delayed payment method).
5. Fetch the line items: `GET ${STRIPE_API_BASE}/v1/checkout/sessions/<id>/line_items?limit=100`
   with `Authorization: Bearer ${STRIPE_SECRET_KEY}`. This works for Checkout sessions and
   Payment Links alike and needs no change on the website. A failed fetch: 502, so Stripe
   retries.
6. Find active playbook items whose `stripe_price_id` is one of the line items' `price.id`.
   None: 409 `NO_CATALOGUE_ITEM` (Stripe retries for three days; set the price id on the item
   and the order arrives by itself). Items in two projects: 409 `ITEMS_IN_SEVERAL_PROJECTS`.
7. Claim: insert `factory_order` with `stripe_event_id` and `stripe_session_id`
   `ON CONFLICT DO NOTHING`. Nothing inserted: 200 `duplicate`.
8. `createOrder` (shared with the manual order). On any failure: delete the issues it made and
   the order row, then rethrow (500), so Stripe's retry starts clean.

Customer fields: `customer_details.email` (lower case), `customer_details.name`,
`metadata.client_business` else `customer_details.name` for `company`, `amount_total`,
`currency`.

### `createOrder(projectId, order, items, actor | null)`

1. Client initiative: `initiativeId` when given (must be in the project, 400 otherwise); else
   the initiative with this `client_email` in the project; else create one with
   `title = company`, `client_email`, `client_company`, `revenue_class 'new'`, `status 'active'`,
   `owner_user_id` = the catalogue initiative's owner, `billing_model 'retainer'` and
   `monthly_fee_pence` = the sum of monthly item prices when any item is monthly, else
   `day_rate` with no rate.
2. Recurring items: for each item with cadence `monthly` or `quarterly`, copy it into the
   client initiative (same fields, `stripe_price_id` null) unless the initiative already has an
   item with the same title. The cycle page's "Repeatable work" then produces next month's
   packet with no new code.
3. One ticket per item, in item position order, through `createIssue(project, input, actor)`:
   title = item title; description = item description plus `**Measure:**` as in
   `addPlaybookToCycle`; `initiativeId` = client; `typeId`, `labelIds`, `estimateMinutes`
   from the item; `valueOverridePence` = the item price (non-billable: 0); `assigneeUserId` =
   item `owner_user_id`, else the client initiative's owner, else none; `cycleId` = the
   project's active cycle, if any; column = first `backlog` column when the item has
   onboarding questions, else the first `unstarted` column (either missing: use the other).
   `playbookItemId` = the client copy for a recurring item, else the catalogue item.
4. Checklist: when `item.checklist` is not empty, `createChecklist(issueId, 'Packet')` then
   `createChecklistItems`.
5. Insert `factory_order_item` rows with `position`.
6. When no item has onboarding questions, set `onboarded_at = now()`: nothing waits.

Tokens: `randomBytes(32).toString('base64url')`. The web origin for URLs is
`trustedOrigins[0]` from `@repo/auth`, as invite emails use.

### Manual "New order" (B2 builds the UI, B1 the route)

`POST /projects/:projectKey/factory/orders` with `NewOrderBody`, `source 'manual'`, actor =
the caller. Same `createOrder`.

### Sending the onboarding link

`POST /factory/orders/:orderId/send-onboarding`: a person's click. Uses
`getInstanceEmailConfig` + `hasEmailProvider` + `sendEmail` exactly as
`sendTeamInviteEmail` does. Subject "Your order ORD-0007: a few questions before we start".
Text: greeting, what was ordered (item titles), the link, the expiry date, "Reply to this
email if anything is unclear." No tracking, no attachments.

### S1 tests (`apps/api/src/modules/factory/__tests__/integration/`)

`stripe-webhook.test.ts`. Each test starts a `Bun.serve` on port 0 that answers
`/v1/checkout/sessions/:id/line_items` with fixed price ids, sets `STRIPE_API_BASE` to it,
`STRIPE_WEBHOOK_SECRET=whsec_test_x`, `STRIPE_SECRET_KEY=sk_test_x`, and signs bodies with the
same HMAC helper. Setup through the API: project, "Shop catalogue" initiative, two playbook
items with `stripePriceId: 'price_profile'` (one with two onboarding questions and a checklist
of three, one without), owner set on the first.

1. Signed `checkout.session.completed` creates one order, a client initiative titled with
   `metadata.client_business`, two tickets: the first in the backlog column assigned to the
   item owner with a "Packet" checklist of three, the second in the unstarted column. The
   order read back has `onboardedAt: null` and two packets.
2. The same event delivered twice: second answer 200 `duplicate`; still one order, two
   tickets.
3. A second event for the same customer email creates a second order under the same
   initiative.
4. Bad signature: 400, no order. Timestamp 301 s old: 400.
5. `livemode: true`: 400 `live_mode_refused`. `STRIPE_SECRET_KEY=sk_live_x`: 400, and the
   fake Stripe server received no request.
6. `STRIPE_WEBHOOK_SECRET` unset: 503.
7. `payment_intent.succeeded`: 200 `ignored`, no order.
8. Unknown price id: 409 `NO_CATALOGUE_ITEM`, no order row. Set the price id on an item and
   resend the same event: 200 `order`.
9. Items with that price in two projects: 409 `ITEMS_IN_SEVERAL_PROJECTS`. (Set up through
   the DB: the item routes refuse it.)
10. Line items fetch answers 500: webhook 502, no order row (so the retry is not a duplicate).
11. A monthly item is copied into the client initiative once; a second order for the same
    client does not copy it again; `GET /cycles/:id/playbook` lists no catalogue item as due.

`orders.test.ts`

12. `POST /projects/:key/factory/orders` by a member with `initiatives:edit`: 201, packets as
    in test 1, `source 'manual'`, `reference` kept. Non-member: 403. Item from another
    project: 400. Empty `playbookItemIds`: 400. 21 ids: 400.
13. `initiativeId` of an initiative in another project: 400.
14. `GET /projects/:key/factory/orders` pages newest first; `GET /factory/orders/:id` as a
    non-member: 403 (entity guard).
15. `send-onboarding` with no email provider: 503; after onboarding: 409. (A sent email is not
    asserted: there is no test transport; the 503 path proves no send happens without a
    provider.)

`playbook` tests (extend `modules/playbook/__tests__`)

16. Create and update an item with `ownerUserId`, `checklist`, `onboardingQuestions`,
    `stripePriceId`; read back equal. A question id with a space: 400. `kind 'choice'` with no
    options: 400. An owner who is not a member: 400. A price id used in another project: 400.

## S2 Onboarding (web + api, B2)

Files: `apps/api/src/modules/onboarding/{index.ts,model.ts,service.ts}` and its tests;
`apps/web/src/app/onboard/[token]/page.tsx`, `apps/web/src/app/onboard/s/[sessionId]/page.tsx`,
`apps/web/src/features/client-onboard/**` (the name `onboarding` is taken by the product
tour), `apps/web/src/lib/api/endpoints/onboarding.ts`, `apps/web/src/proxy.ts`
(`OPEN_PATHS` gains `/onboard` and `/order`), `apps/web/messages/*/clientOnboard.json` plus
its `coreMessages` entry.

`onboardingRoutes` is mounted on the root app in `app.ts` (B1 adds the line in its first
commit; see Sequence).

### Page `/onboard/<token>` (no login)

- Header: Cambray branding (`GET /settings/branding`), "Order ORD-0007 for <company>".
- One section per item: its title and questions. `text`, `url`, `email`: input; `long_text`:
  textarea; `choice`: radio group. Required marked "Required".
- A final optional field "Anything else we should know".
- Files: "Add files" (logo, brand guide, access notes). Each file uploads at once to
  `POST /onboarding/:token/files` and is listed. 10 files at most, each within the
  project's attachment limits (`assertAttachmentUploadAllowed`).
- Button "Send answers". After submit: "Thank you. We have your answers and the work has
  started. You can follow it here: <order page link>." Read-only on revisit.
- Expired (410): "This link has expired. Reply to your order email and we will send a new
  one." Unknown (404): "This link is not valid."
- Copy has no dashes and never says "free".

`/onboard/s/<sessionId>` is the Stripe success URL (`success_url =
https://plan.cambray.co/onboard/s/{CHECKOUT_SESSION_ID}` on the website). It calls
`GET /onboarding/session/:sessionId` every 2 seconds up to 10 times, then redirects to
`/onboard/<token>`. Still 404 after that: "Payment received. Your onboarding link is on its
way; we will be in touch today." (A person then sends it with the S1 button.)

### Submit (`POST /onboarding/:token`)

1. Token found, not expired (410), not submitted (409).
2. Every required question of every item has a non-empty value; `url` parses as http(s);
   `email` is an email; `choice` is one of the options; value ≤ 5000; unknown
   `itemId`/`questionId`: 400.
3. Store `answers` (with labels copied) and `onboarded_at` on the order.
4. Post one comment on the order's first ticket with `createComment({ issueId, body,
   authorName: customerName || company })`: "Onboarding answers for ORD-0007", then each
   label in bold and the answer, then the note, then the file names. Every client-written
   value is escaped with the rules of `inert` in `packages/time-agent/src/session.ts` (copy
   it as `plain()` in `onboarding/service.ts`): no markdown, no remote images, no mentions.
5. Move every packet of the order that is in a `backlog` column to the project's first
   `unstarted` column with `updateIssue` (actor null).

Files: `POST /onboarding/:token/files` stores the bytes with `storeAttachmentObject` +
`createAttachment` on the first ticket, the same steps as `POST /issues/:issueId/attachments`
without a session. 10 files per order (409 after).

### S2 tests

`apps/api/src/modules/onboarding/__tests__/integration/onboarding.test.ts` (orders made with
the manual route from S1):

1. `GET /onboarding/:token` returns the items and their questions; no email, amount or
   assignee in the body.
2. Submit with all required answers: 200; the order has `onboardedAt` and the answers; the
   first ticket has one comment by the customer's name listing the answers; both packets in
   the backlog moved to the unstarted column.
3. Missing required answer: 400, nothing stored, tickets unmoved. Bad url: 400. Choice not
   in options: 400. Unknown question id: 400.
4. Second submit: 409. Expired token (set `onboarding_expires_at` in the past through the
   DB): GET and POST 410. Unknown token: 404.
5. An answer `![x](https://evil.example/a.png) @someone` is stored as typed but the comment
   body renders it inert (escaped `!`, `[`, `(`, zero-width space after `@`).
6. File upload: 201 and the file is an attachment of the first ticket; 11th file: 409;
   empty file: 400.
7. `GET /onboarding/session/:sessionId` for a Stripe order under 24 hours old: the token;
   for an order 25 hours old (DB): 404; unknown: 404.
8. Rate limit: 61st request in a minute from one address: 429 with `retry-after`.

Web: one component test for the form's required-field check
(`features/client-onboard/components/*.test.tsx`), run alone:
`cd apps/web && bun test src/features/client-onboard`. Never run the whole web suite
(`ProjectSwitcher.test.tsx` takes over 10 GB).

## S3 Docket report (time-agent, local, B3)

Files: `packages/time-agent/src/{report.ts,session.ts,review.ts,aw.ts,client.ts}` and tests,
`apps/web/public/plan-time.mjs` (rebuilt bundle),
`apps/api/src/modules/dockets/{model.ts,service.ts,stamp.ts}` and tests.

### On the person's computer

`plan-time finish CON-12` already builds the docket from ActivityWatch, shows the local
review page (127.0.0.1, one-time token), and sends only what is approved. Add:

1. `report.ts` with pure functions:
   - `sessionsOf(session, end)`: the active stretches between pauses (`activeWindow`).
   - `timeByAppOrSite(blocks)`: the existing totals, sorted, as data.
   - `filesTouched(events)`: base names (no folders) from ActivityWatch editor buckets
     (`app.editor.activity`, field `file`), de-duplicated, at most 50; empty when no such
     bucket exists.
   - `summarise(input): string`: one paragraph, deterministic, no model call, built only
     from approved data. Template:
     "Worked on CON-12 Profile website build for 3h 10m across 2 sessions on 4 December 2026,
     between 09:05 and 14:20. Most of the time was in Figma (1h 40m), cambray.co (55m) and
     Slack (20m). 6 screenshots attached. Outcome: complete. Evidence: <first line of the
     person's evidence, up to 200 characters>."
     Up to three apps or sites; "Outcome: blocked. Blocker: ..." for a blocked docket; the
     screenshot sentence left out at 0; times in Europe/London. Never a window title, file
     name or folder.
2. Review page (`review.ts`): a "Summary" box showing the paragraph built from everything
   currently listed, with the note "Written from the blocks and screenshots you leave
   ticked. Window titles are not used." A "Files" list (base names) with every box unticked
   by default and the note "Tick a file name to include it in the docket."
3. After approval (`approve` in `session.ts`): rebuild the summary from only the ticked
   blocks, ticked screenshots and the evidence, and keep it, with the ticked file names, in
   `session.attach` so a resumed `finish` sends the same text.
4. `docketMarkdown`: new sections, in this order after the header: "Summary" (the
   paragraph), then the existing Timeline, then "Sessions" (start, end, length of each),
   "Apps and sites" (existing), "Files" (only when any were ticked), "Screenshots: N",
   then evidence and the screenshot embeds as today.
5. `client.createDocket` sends `summary`.

Window titles stay out of every part: the summary, the report, the markdown and the upload.

### On the server

- `createSessionDocketBody.summary` optional, 1..2000, stored in `issue_docket.summary`,
  returned on `DocketResponse.summary`.
- Fingerprint: `FINGERPRINT_VERSION = 2` adds `summary` as the last key of the canonical
  JSON. A docket stamped with version 1 is verified with the version 1 form (read
  `fingerprint_version` from the row), so every existing docket still verifies.
- The docket page (`/docket/:id`) shows the summary above the evidence (B2 adds the line
  in `features/dockets`, see Ownership).

### S3 tests

`packages/time-agent/src/__tests__/report.test.ts`:

1. `summarise` on fixed blocks (Figma 100 min, Chrome on cambray.co 55 min, Slack 20 min,
   Mail 5 min), 2 sessions, 6 shots, outcome complete: equals the template string exactly.
2. Blocked outcome: "Outcome: blocked. Blocker: ..." and no "Evidence:".
3. No screenshots: no screenshot sentence. One app: no "and".
4. A block whose title is "Payslip November.pdf" never appears in the summary or in
   `docketMarkdown` output (assert the title string is absent).
5. `filesTouched` returns base names only (`/Users/x/clients/oakwell/brief.md` gives
   `brief.md`), unique, capped at 50; no editor bucket gives `[]`.
6. Only ticked blocks feed the summary: unticking the Slack block removes "Slack".

`packages/time-agent/src/__tests__/session.test.ts` (extend): a finish with an approved
decision sends `summary` in the `createDocket` body; a resumed finish sends the same summary.

`apps/api/src/modules/dockets/__tests__/integration/` (extend):

7. Create a session docket with `summary`: returned on read; `GET /dockets/:id/verify` is
   `verified`. Change `summary` in the DB: `changed`.
8. A version 1 docket created before the change (insert through the old path or set
   `fingerprint_version = 1` with a v1 fingerprint) still verifies.
9. `summary` of 2001 characters: 400. Absent: stored as null, still 201.

Rebuild the bundle with the package's existing build script and commit
`apps/web/public/plan-time.mjs`.

## S4 Proof to client (api + web; B1 api, B2 web)

### Send proof (api, B1)

`GET /factory/dockets/:docketId/proof` builds the draft; `POST` sends it. Both require:
the caller may review (`mayReview` from `modules/dockets/review.ts`), the docket is
`attached` with `review_status 'approved'`, its issue is a packet of an order
(`factory_order_item`). Else 409 with a message saying which.

Draft text (plain text, no dashes):

```
Hello <customer name or company>,

Your order <ORD-0007> has moved on.

<packet title> was completed on <review date, e.g. 4 December 2026>.

What was done:
<docket summary, else evidence>

Proof reference: <docket number>
Follow your order: <order page URL>

<approver name>
Cambray Design
```

With `includeHours` the line "Time spent: 3.2 hours" follows "What was done". The approver
edits subject, text and the client-facing summary in the dialog, ticks or unticks
"Include hours" (default off) and "Include screenshots" (default off), and clicks "Send to
<email>". On that click only: `sendEmail(config, { to, subject, text, html })` with html =
the text escaped and line breaks as `<br>`, `idempotencyKey: 'proof-' + docketId`. On
`ok`: insert `factory_proof` and post an internal comment on the ticket "Proof sent to
<email> by <name>". On failure: 502 and nothing stored. A docket already sent: 409.

`GET /factory/public/orders/:token` (`PublicOrderResponse`): proofs are the `factory_proof`
rows of the order; `hours` only when `include_hours`; `screenshots` only when
`include_screenshots`, from the docket's image attachments, as
`/attachments/<publicId>/raw` URLs (the existing public raw route). Packet `state` from
its column's state type. `PUBLIC_GET` in `auth-context.ts` gains `^/factory/public/` so
the planner does not answer 401 (the route sits on the root app anyway; this keeps both
mounts safe).

### Web (B2)

- Docket page (`features/dockets/components/DocketPageReview.tsx` area): when the docket is
  approved, the viewer may review, and `GET /factory/dockets/:id/proof` answers 200, show
  "Send proof to client". It opens a dialog with the draft fields, the two ticks, and the
  send button. After send: "Proof sent to <email> on <date>". 409 "already sent": the same
  line.
- Order page for the client: `apps/web/src/app/order/[token]/page.tsx` +
  `features/factory/OrderPublicPage.tsx`. Order number, company, date, each packet with a
  state chip ("Waiting for your answers", "Ready", "In progress", "Done") and its proofs
  (date, summary, hours when present, screenshots when present). No login. Footer "Proof
  references can be checked with Cambray Design."
- Orders in Plan: `apps/web/src/app/[teamRef]/(shell)/[projectKey]/orders/page.tsx` +
  `features/factory/OrdersPage.tsx`: table of orders (number, company, source, created,
  onboarding state, packets done of total), a row opens the order: customer, answers,
  packets with links to tickets, dockets with review state and proof state, buttons
  "Copy onboarding link", "Send onboarding link", "Copy order page link".
- "New order" dialog on the Orders page: pick playbook items (active, any initiative of the
  project), customer email, name, company, amount, reference, optional existing client
  initiative. Shown to members with `initiatives:edit`.
- Playbook item dialog (`features/playbook/components/PlaybookAddDialog.tsx` and the edit
  path): fields for owner, checklist (one line each), onboarding questions (add, edit,
  remove, kind, required, options), Stripe price id.
- Sidebar: "Orders" below Playbook, same permission as Playbook.
- Translations: new namespace `factory` in every language file, English text; other
  languages copy English until translated.

### S4 tests

`apps/api/src/modules/factory/__tests__/integration/proof.test.ts`:

1. Approved session docket on a packet: GET draft has subject, `to` = customer email,
   summary = docket summary, the order URL. Docket pending: 409. Docket on a ticket with no
   order: 409. Caller who is the docket author but not a lead: 403.
2. POST with no email provider configured: 503 and no `factory_proof` row. (A test
   provider is not available; the send path is covered by this refusal plus a unit test of
   the text builder.)
3. Insert a `factory_proof` row through the DB to stand for a sent proof: a second POST is
   409; `GET /factory/public/orders/:token` lists the proof with `hours: null` and no
   screenshots; with `include_hours` and `include_screenshots` true it lists hours with one
   decimal and the image attachment URLs only (the `.md` docket file is not listed).
4. Public order: unknown token 404; body has no email, answers, amount or assignee; packet
   states follow columns (move a ticket to a started column: `in_progress`).
5. `unit/proof-text.test.ts`: the text builder output for a fixed docket equals the
   template; with hours adds the line; contains no em or en dash.

Web: `features/factory` component test for the send dialog (ticks default off, send
disabled with an empty subject), run alone.

## Partners and agents (document, build nothing)

- **Outsource partner.** Invite them to the one project their work is in, with a role that
  can edit issues and attach dockets but not manage members (a project invite puts them in
  the team as a plain member; a plain member reaches only the projects they joined; see
  `docs/dev/access-model.md`). Assign the packet to them. They install `plan-time`, run
  `start`/`finish` on the ticket, and their docket goes through the same lead review and the
  same "Send proof to client". They never see other projects, Finance or Performance.
  Gap that blocks this today: sign-in is Google only through an Internal OAuth client, which
  admits only Cambray Workspace accounts. A partner cannot sign in until Ian either turns on
  email sign-in in god mode or makes the Google client External. This is a settings decision,
  not a build step, and it does not block S1 to S4.
- **Agent.** Delegate the packet to an agent (`delegateUserId`). When its run ends, Plan
  drafts a docket of the run (`dockets/draft.ts`); a person attaches it, a lead approves
  it, and "Send proof to client" works the same way. An agent docket has no `summary`, so
  the draft uses its evidence, and the approver writes the client-facing summary in the
  dialog.

## Bonus groundwork (nothing built)

Bonuses are being developed on top of salaries. The record they can later read already
exists after this spec:

- approved dockets per person per cycle: `issue_docket` with `status 'attached'`,
  `review_status 'approved'`, `author_user_id`, `reviewed_at`, joined to `issue.cycle_id`;
- the value of the work: `issue.value_override_pence` (the packet price) and the order it
  belongs to (`factory_order_item`);
- whether the client was told: `factory_proof.sent_at`;
- the existing bonus unlock on `/performance` (team break-even gate).

Example query, for reference only:

```sql
select d.author_user_id, i.cycle_id, count(*) as approved_dockets,
       sum(coalesce(i.value_override_pence, 0)) as packet_value_pence
from issue_docket d join issue i on i.id = d.issue_id
where d.status = 'attached' and d.review_status = 'approved'
group by 1, 2;
```

No UI shows dockets as pay, and no copy says a docket earns money.

## Ownership and sequence

Three builders, each in its own worktree off `feat/factory`. No two builders edit the
same file. Each commits only its own paths (`git add <paths>`, check
`git diff --cached --stat`), with the trailer
`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

| builder | owns |
| --- | --- |
| B1 | `packages/db/src/schema/app.ts`, `packages/db/cambray/**`, `apps/api/src/modules/factory/**`, `apps/api/src/modules/playbook/**`, `apps/api/src/shared/public-rate-limit.ts`, `apps/api/src/shared/auth-context.ts`, `apps/api/src/app.ts`, `apps/api/src/planner.ts`, `.env.example`, compose files, `charts/**` |
| B2 | `apps/web/**` except `apps/web/public/plan-time.mjs`; `apps/api/src/modules/onboarding/**` |
| B3 | `packages/time-agent/**`, `apps/web/public/plan-time.mjs`, `apps/api/src/modules/dockets/**` |

Sequence:

1. **B1 phase 0** (first commit, before the others start): schema and SQL for every table
   and column above (including `issue_docket.summary`), journal `when` raised, the shared
   rate limit, the env entries, and the mounts in `app.ts` and `planner.ts` for
   `factoryPublicRoutes`, `factoryRoutes` and `onboardingRoutes`, with
   `apps/api/src/modules/onboarding/index.ts` as an empty `new Elysia({ name:
   'onboarding' })` export. From this commit on, `modules/onboarding/**` belongs to B2.
2. **In parallel**: B1 builds S1 and the S4 api; B2 builds the S2 api and all web; B3
   builds S3. B2 codes against the contracts above and the playbook fields from B1.
3. **Merge order**: B1, then B3, then B2. Each runs its own tests after rebasing.

Per builder before handing back: `bun run typecheck`, `bun run lint`,
`bun run format:check` on the workspace; the module's own tests against the native
Postgres (`pg_ctl`, cluster on 127.0.0.1:54339, user `postgres`; run
`packages/db/src/migrate.ts` on the test database first); then the `tidy`, `code-review`
and `security-audit` skills on the new code.

## Out of scope for v1

- Subscription renewals (`invoice.paid`): next month's packet comes from "Repeatable work" on
  the cycle page, as for retained clients today.
- Refunds, cancellations, failed payments.
- Live Stripe keys. Switching to live is a separate decision with its own review.
- Client sign-off of a docket (Ian, 21 November: a separate later process).
- Automatic emails of any kind.
- The Shopify-style metrics dashboard (Tim's website build).
