# The factory: QA, 4 December 2026

Branch `feat/factory`: merges of `feat/factory-b1` (order intake, proof, schema),
`feat/factory-b3` (docket summary and report) and `feat/factory-b2` (onboarding page, orders,
proof dialog), plus the QA fixes below. Not deployed. Spec: [factory-spec.md](factory-spec.md).

## What was checked and how

### Build

- `bun install`, `bun run typecheck`, `bun run lint`, `bun run format:check`: clean.
- The one merge conflict, `apps/api/src/modules/onboarding/index.ts` (B1's empty stub and
  B2's module), was resolved by taking B2's file.

### Tests

Run one file per process against a private Postgres 17 cluster:

| Suite | Files | Pass | Fail |
| --- | --- | --- | --- |
| api: factory, onboarding, dockets, timecap, playbook, public rate limit | 16 | 115 | 0 |
| api: OpenAPI, MCP catalogue (unit and integration), auth context | 4 | 45 | 0 |
| `packages/time-agent` | all | 73 | 0 |
| web: `ClientOnboardForm`, `DocketPageProofDialog` | 2 | 3 | 0 |

`bun run build` of the time agent reproduces the committed `apps/web/public/plan-time.mjs`
byte for byte. The whole web suite was not run (one upstream test needs over 10 GB).

### Migrations

`packages/db/src/migrate.ts`, with the pre-migration backup skipped:

- Fresh database: migrated twice, then `0000_cambray.sql` run twice more with `psql -v
  ON_ERROR_STOP=1`. No errors; `factory_order`, `factory_order_item`, `factory_proof` and
  the new columns exist.
- Copy of the live backup `prod-20261203-082633.sql.gz`, restored into Postgres 18 (the
  production version), twice: migrated twice each. Counts of issues and users unchanged.
- The live upgrade path, twice: the backup restored, migrated with the `0000_cambray`
  journal of the live build (`2c8be01f`), then with this branch, then again. The second
  entry in `drizzle.__build_migrations` appears once, so live instances apply the factory
  SQL exactly once.

### End to end, locally

api and web against local Postgres, with stand-ins on this machine for S3 (in memory),
Stripe's line items endpoint, ActivityWatch and an SMTP catch-all. Nothing left the
machine. The time agent ran with `PLAN_TIME_HOME` set and a `screencapture` stand-in, so
no real screen was captured. Screenshots at 1440x900 and 390x844 are in
`out/factory-qa/` (not committed).

1. **Order.** A `checkout.session.completed` event signed with a test secret set only in
   the process env created `ORD-0001`, the client initiative "Oakwell Dental" and two
   tickets assigned to the packet owner: `CON-1` in the backlog (it has questions) and
   `CON-2` ready. No email was sent.
2. **Onboarding.** `/onboard/<token>`: answers and a logo file. The answers went on
   `CON-1` as one comment, the file on `CON-1`, and both tickets moved to ready.
3. **Docket.** `plan-time start CON-1` moved the ticket to In Progress and took a
   screenshot; `plan-time finish CON-1` opened the local review page with the summary;
   Complete with evidence, then Attach. The server stored `D-CON-1-001` with the summary,
   3 screenshots, the docket file and 9 time blocks. No window title is in any stored row
   or file.
4. **Approval.** The author got 403 on review and on proof. The lead approved on the
   ticket.
5. **Proof.** On the docket page the lead opened **Send proof to client**: the preview
   showed subject, email and order page text, nothing sent. With hours and screenshots
   ticked, one click sent one email to the catch-all. `/order/<token>` showed the packet as
   done with the proof, hours and screenshots.

### Security pass

| Check | Result |
| --- | --- |
| Webhook without signature, wrong secret, tampered body, timestamp 10 minutes old or ahead | 400 |
| Replay of a delivered event, and a new event id for the same checkout session | 200 `duplicate`, no second order |
| `livemode: true` event | 400 `live_mode_refused` |
| `STRIPE_SECRET_KEY=sk_live_...` | every webhook 400 before Stripe is called; the key is not logged |
| Other event types | 200 `ignored` |
| Guessed onboarding, order or session tokens | 404 (tokens are 32 random bytes) |
| Expired onboarding link | 410 on read and submit |
| Second submit of answers | 409 |
| 65 reads from one address in a minute | 60 answered, 5 refused with 429 |
| Order page JSON | no email, name, amount, assignee, app, site, device or window title |
| Onboarding form JSON | no email, amount, assignee or answers |
| Email without a click | none: the webhook, the manual order and onboarding sent nothing; the only email was the proof click |
| Window titles on the server | none in `time_block`, `issue_docket` or `factory_proof` |

## Fixed during QA

- **The proof button never appeared.** `DocketPageProof` required `canReview`, which is
  false once a docket is approved. The docket DTO gains `canSendProof` (a lead, an attached
  and approved docket); the page uses it. Covered in `proof.test.ts`.
- **The proof button came back after a reload** and gave a 409 on send. `ProofDraft`
  gains `sentAt`; the page shows "Proof sent" from it.
- **Hours reached the client without the tick.** The draft's order page text started from
  the local summary, which states the hours and the apps used. It starts from the person's
  evidence line now; the lead can still paste the summary in.
- Copy: the staff packet chip read "Waiting for your answers" (now "Waiting for answers");
  the client thank-you said the work "has started" when the tickets are only ready; the
  Stripe fallback promised a link "on its way" that only a person sends.

## Remaining gaps

- **No S3 in production.** Onboarding files and docket screenshots are stored in the object
  store. Production has none configured, so both fail there until `S3_*` is set.
- **The per-address rate limit trusts the first `X-Forwarded-For` entry.** A client that
  sends its own header gets a fresh window each time (65 of 65 answered in the test). The
  per-token limit and the 256-bit tokens still hold. The right fix depends on the
  production proxy chain, which was not checked.
- **Attachment links need no sign-in** (upstream raw route). A screenshot in a proof can
  be opened by anyone with its link, and a screenshot can show window titles of anything on
  screen. The lead decides per proof whether screenshots go.
- **The order page link does not expire.**
- A Stripe session with no customer email answers 400, and Stripe keeps retrying it. A
  failed order creation leaves the client initiative it created. Neither path has a test.
- `.env.example` still lacks `STRIPE_WEBHOOK_SECRET` and `STRIPE_SECRET_KEY` (a deny rule
  blocks agents from editing it).
- Stripe's success redirect to `/onboard/s/<sessionId>` was not walked: the website's
  checkout is not part of this repo.
- The docket page shows the summary twice (in Summary and inside the record).
- Only English copy was polished; other locales keep the builders' text.

## Production environment

Names only:

- `STRIPE_WEBHOOK_SECRET` (`whsec_...` of a test mode endpoint at
  `<api>/factory/stripe/webhook`, event `checkout.session.completed`)
- `STRIPE_SECRET_KEY` (`sk_test_...` or `rk_test_...` with read access to checkout
  sessions; a live key is refused)
- `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (and
  `S3_REGION`, `S3_FORCE_PATH_STYLE` where the store needs them)
- `APP_URL`: its first origin is used in the onboarding and order links.
- An email provider (Resend or SMTP) set in God mode, Email. It is stored in the database,
  not in env.
- `STRIPE_API_BASE` is for tests only; leave it unset.
