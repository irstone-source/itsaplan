# QA review: v1.13 upgrade and end-of-day sweep

Reviewed on 3 December 2026: the diff `feat/evidence-dockets..feat/v1.13-cambray` (commits
`cf3ee150`, `23a4eac2` and `7dcc43ae`) and the sweep commits `dcdd6b18` and `e95b309e`.
The review changed no code. The scratch tests written for findings 1, 2 and 3 were run and
then deleted, and the working tree was left clean.

Test runs at review time: `packages/time-agent` had 57 pass and 0 fail. `apps/api` timecap
plus `dockets/stamped.test.ts` had 59 pass and 0 fail, run against the local Postgres on
port 54339.

Findings are ranked by severity. Each finding gives the file and line, then a failure
scenario.

## High

### 1. One project owner can hide everyone's time on the instance with a team ignore rule

`apps/api/src/modules/timecap/service.ts:976-1007` (`promoteRule`) and `:351-372`
(`rulesFor`).

`promoteRule` checks only a rule's issue or initiative against the project. An ignore rule
has neither, so the check passes and the rule becomes a team rule with `userId = null`.
`rulesFor` keeps any team rule without a target for every user, whatever their project
access.

Scenario: a plain user creates a team and the project `MAL`. They add the personal rule
`{ field: 'app', pattern: 'Chrome', ignore: true }` and promote it with
`POST /projects/MAL/time/rules/:id/promote`. The promote returns 200. A second user with no
access to `MAL` then uploads a Chrome block. That block is stored as `ignored` and the user
sees the stranger's rule in `GET /me/time/rules`. `pruneBlocks` deletes ignored blocks after
7 days, so the time is lost.

A scratch integration test reproduced this: promote returned 200 and the victim's block
status was `ignored`.

Fix: refuse to promote an ignore rule, or store the project id on a team rule and filter
every team rule by `getProjectAccess`.

### 2. A block that grows after it was swept is sent again, and internal or unclear time is counted twice

`packages/time-agent/src/store.ts:47-88` (`addToOutbox` / `removeFromOutbox`),
`packages/time-agent/src/sync.ts:86-90` (`newSince`) and `packages/time-agent/src/sweep.ts:354`.

A block's `sourceKey` is fixed by its start minute. A block that is still open at sync time
comes back on the next sync with the same key and a later `endedAt`. `removeFromOutbox`
removes only the copy whose `endedAt` matches, so the grown copy is offered in the next
sweep.

Scenario: sync at 09:30 holds Mail from 09:00 to 09:30. The person sweeps it as internal
and 1800 s is sent. Mail stays in front until 10:00. The next sync re-adds the block as
09:00 to 10:00, and the next sweep sends another 3600 s under a new `sweepId`. The server
then records 90 minutes for 60 minutes of work.

A scratch test reproduced this: `dayTotals` were called with `[1800, 3600]`.

If the same block is put on a ticket instead, the re-upload has the same key. The server
skips it because the block is already `confirmed` (`service.ts:561`), so the extra 30 minutes
are lost.

Fix: hold back blocks whose `endedAt` is within the refetch window of now, or keep a local
ledger of swept `sourceKey` and `endedAt` and send only the part after the swept end.

### 3. Calls come back after every sweep (`--calls`)

`packages/time-agent/src/sync.ts:127-131` (`phoneBlocks`) and `sync.ts:183`.

Calls are read for the full 7-day lookback on every sync, with no cursor. They were made
safe to read again by the server upsert. The sweep removes them only from the local outbox.

Scenario: with `watch --calls` or autostart with `--calls`, a call swept as Personal is
added back within 15 minutes. It appears in every sweep for 7 days. This contradicts the
page and the notice ("deleted from this computer, not sent"). A call swept as Internal or
Unclear each time is added to the day totals again in every sweep. The same failure as
finding 2 applies, every day.

Fix: keep a local set of swept call keys and drop them in `phoneBlocks`.

### 4. An unsalted hash of the window title is uploaded with every swept block

`packages/time-agent/src/transform.ts:217-221` (`sourceKeyOf`) and
`packages/time-agent/src/sweep.ts:305-307` (`outgoing` keeps `sourceKey`).

The value sent is `sourceKey = sha256(device | app | title | start minute)`. The same request
also sends `device`, `app` and `startedAt`. The only unknown is the title, so the server or
anyone who reads the database can test guessed titles.

Scenario: an operator hashes common titles such as "Inbox - Gmail", "<client> - Google Docs"
or "CON-12 ..." and confirms which one a person had open. A scratch test confirmed a title
guess this way. This conflicts with the rule that window titles never leave the device.

Fix: key the block with an HMAC of those fields under a secret kept on the device, or with a
random id stored beside the block. Do the same for session uploads.

## Medium

### 5. A project owner sees each member's whole week across all their projects

`apps/api/src/modules/timecap/service.ts:1190-1284` (`weekBreakdowns`, `getTeamTime`).

The team view of project X counts session, swept, new-work, internal and unclear seconds for
every member of X across every project they work in. It also lists their device names. The
docs describe this behaviour, but it reaches further than the project.

Scenario: a member works for two clients. The owner of client A's project can see how many
hours the member spent on other clients and on internal work, and can see their unplanned
percentage. None of that is A's business.

Ian needs to decide whether this is wanted. If not, limit the week to blocks whose issue or
initiative is in X, and limit day totals to owners of an internal project.

### 6. `review --yes` sends day totals without the review page, and with no prompt when stdin is not a terminal

`packages/time-agent/src/sweep.ts:393-408` and `packages/time-agent/src/cli.ts:222-227`.

`--yes` turns every row into an Unclear day total. `confirm` is passed only when stdin is a
TTY.

Scenario: the command runs from a script, from cron, or from an agent's shell, which has no
TTY. Day totals are then sent with no approval at all. Only durations leave the machine.
Even so, the privacy rule says the sweep uploads only what the person approved on the local
review page.

Fix: refuse `--yes` without a TTY, or drop the flag.

### 7. A ticket the person can read but not edit is accepted, then the server skips the blocks and the outbox deletes them

`packages/time-agent/src/sweep.ts:251-262`, `sweep.ts:333-354` and
`apps/api/src/modules/timecap/service.ts:565-569`.

`approveSweep` checks the ticket with `client.issue`, which needs read access only. The
server skips a block whose issue the caller cannot edit. `send` then removes every swept
block from the outbox.

Scenario: a viewer-role member types `ACME-4` and presses Send. The terminal prints
"... 0 new, 0 updated, 12 skipped" and the 12 blocks are gone from this computer.

Fix: refuse the approval when an issue is not editable (add `canEdit` to the issue lookup),
or keep skipped blocks in the outbox.

### 8. Session docket uploads still send window titles

`packages/time-agent/src/session.ts:546-553` (`...b` keeps `title`) and `session.ts:353`
(the docket markdown table lists titles).

This is documented in `time-capture.md:62` and the person approves it on the docket page.
It still conflicts with the stricter wording of the rule, "window titles never leave the
device".

Ian needs to confirm that dockets are the agreed exception. If they are, say so in the
notice next to the sweep wording.

## Low

### 9. Day totals of a resumed sweep are dropped quietly when the resume is late

`packages/time-agent/src/sweep.ts:344-346`.

`oldest` is computed when the send happens, not when the person approved.

Scenario: the person approves on Friday and the totals request fails. They resume the
following Monday week. Internal and unclear days older than 7 days are left out, and the
blocks are still removed. No message says so.

### 10. A ticket can be created twice if the agent stops between create and save

`packages/time-agent/src/sweep.ts:316-321`.

`createTicket` is not idempotent. If the process dies after the 201 and before `saveSweep`,
the resume creates a second "Scope change" issue.

Fix: send a `clientKey` such as `sweepId:index` and dedupe on the server.

### 11. Day totals can exceed 24 hours for a day

`apps/api/src/modules/timecap/service.ts:1076-1101`.

The day cap applies per sweep. Two sweeps, or two devices, on the same day are added
together in `weekBreakdowns`.

Scenario: a laptop and a desktop are both left on while idle. That can give 30 hours of
"internal" time on one day.

### 12. `BUILD_MIGRATIONS_DIR` replaces the Cambray folder instead of adding to it

`packages/db/src/migrate.ts:32-33`.

If any environment sets `BUILD_MIGRATIONS_DIR`, for example an upstream feature or a
leftover Railway variable, `0000_cambray.sql` never runs. On a fresh database the Cambray
tables are then missing.

Before the deploy, check that the variable is not set on the live service. That is a
read-only check for Ian.

### 13. The orphan cleanup deletes ledger rows written by a newer release

`packages/db/src/migrate.ts:91` and `:129-132`.

Any ledger row not in this journal is deleted, not only `0175_cambray`.

Scenario: a later release migrates the database, then the images alone are rolled back to
this one. This release deletes the newer release's records. Rolling forward again re-runs
upstream migrations that are not re-runnable.

`docs/cambray/upgrade-v1.13.md` §4 already says to restore with the images. A safer rule
would delete only rows older than the newest journal entry, or only the known Cambray
timestamps.

### 14. `bun run db:generate` will try to create every Cambray table in `drizzle/`

`packages/db/drizzle/meta/0200_snapshot.json` does not contain the Cambray tables in
`src/schema/app.ts`.

The upgrade doc warns about this, but the next person to change an upstream table with
`db:generate` gets a migration full of `CREATE TABLE` statements without `IF NOT EXISTS`.
That migration fails on the live database.

Fix: add a `tablesFilter` in `drizzle.config.ts` that excludes the Cambray tables.

### 15. The docket text uses an en dash

`packages/time-agent/src/session.ts:339` (`Session: <start> – <end>`, built into
`apps/web/public/plan-time.mjs:1386`).

This breaks the copy rule. Changing it changes the markdown of new dockets only. Stamped
dockets keep their stored body and fingerprint.

### 16. Renamed MCP tools

`apps/api/src/modules/timecap/index.ts:101` and `:123`.

`create_scope_change_ticket` is now `create_scope_change_issue`, and `list_my_open_tickets`
is now `list_my_open_issues`. No code in the repo uses the old names. Any saved agent
prompt or routine on the live instance that names them will fail. The upgrade doc says so.

## Checked and found sound

- **Review server.** It listens on `127.0.0.1` on a random port. It needs a 48-hex token,
  compared in constant time, on every route. The body is capped. It sends `no-store` and
  `no-referrer`. Titles are HTML-escaped, the inline JSON escapes `<`, and the ticket refs
  are set with `.value`.
- **Sweep uploads.** A ticket pile sends `title: ''` and `detail: { via }`. Internal and
  unclear time goes as per-day totals only. Personal blocks are not sent. Nothing is sent
  before Send, apart from the ticket lookups that Send itself starts.
- **Authorisation.** `createSweepTicket` checks access, reachability and `work_items:create`.
  `listOpenTickets` and `ticketNamed` filter by `getProjectAccess`. Team rules that name a
  ticket or initiative are filtered by project access (but see finding 1). The team view and
  promote are `projectOwner` only.
- **Dockets.** `apps/api/src/modules/dockets/*` is unchanged by the merge except for a test
  fixture (`new Uint8Array(object.body)`). The fingerprint code is unchanged. The 409 on
  editing or deleting a docket comment is kept (`issues/index.ts:330`). The only other
  comment-delete caller is the docket review undo.
- **Migrations.**
  - The old journal and the new one differ only in `0175_cambray` (`when` 1795302642760).
    Upstream 0000 to 0174 are byte-identical and keep their timestamps.
  - The new entries 0175 to 0200 are monotonic and newer than 0174, so they apply after the
    orphan is dropped. The orphan is dropped under the advisory lock and after the backup.
  - The build ledger sees a missing `__build_migrations` as all pending, so the live
    upgrade backs up for 27 migrations.
  - The `apps/*/Dockerfile` final stage copies `packages/db/cambray`, which is not in
    `.dockerignore`.
- **Merge resolutions.** A line-level check of the Cambray lines in the conflicted API files
  (cycles, git, god, issues, projects, rize, settings, initiatives, notifications) found
  them all present. The only exceptions were descriptions reworded from "ticket" to
  "issue" and signatures widened by upstream, such as `'release'` beside
  `'issue' | 'comment'`. The only Cambray-only file the merge deleted is `LabelBadge.tsx`,
  which upstream now provides in `IssueBadges.tsx`.
