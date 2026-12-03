# Upgrade to upstream v1.13.0

Branch `feat/v1.13-cambray` is `feat/evidence-dockets` (v1.10.0-cambray.3 plus the end-of-day
sweep) with the upstream tag `v1.13.0` merged in. It covers upstream v1.11.0, v1.12.0 and
v1.13.0. Release it as `v1.13.0-cambray.1`.

## 1. Upstream changes that matter to Cambray

### In v1.13.0

| Change | Effect on Cambray |
| --- | --- |
| Agents panel with chat and runs; team owners and managers reach every project of their team (#993) | Access change. A team **owner** now reaches every project of the team as an owner, and a team **manager** reads every project, without a `project_member` row. Everything Cambray built on `getProjectAccess` follows: Today, All Work, My time and the team time rules, Performance, the docket register. Before shipping, list who is owner or manager of each team (query in section 5). Anyone with that rank in the team that owns BRIDGE can read BRIDGE. |
| Repository issues sync to the board (#990) | New webhook events `issues` and `issue_comment`, offered beside Cambray's `release` event. Cambray's release recording is kept: a managed GitHub or Gitea webhook now asks for `release` and, when issue sync is on, the issue events. |
| Italian interface language (#981) | Cambray's namespaces (dockets, playbook, time, timecap, today, tracker, finance, performance, releases, allWork) and Cambray keys in shared namespaces are added to `messages/it` in English, as for the other non-English languages. |
| Docs home, page rail, private pages shared with chosen members (#962, #968, #991) | No Cambray overlap. |
| Initiative favourites in the sidebar (#965) | The Initiatives entry becomes a submenu when a member has favourites. Playbook, Time and Dockets stay below it, under the same permission. |
| Slack notifications and Slack tools for agents (#973) | Optional. Not configured. |
| Notifications of all projects in one place, with defaults (#997) | New account page. Docket notifications (`notifyCommentTo`) go through the same inbox rows and follow these settings. |
| Stop agent runs; record who stopped one and who started it (#959, #967, #971) | Docket drafts of agent runs are unaffected. |
| Agents can list a project's repositories (#976) | New MCP tool `list_project_repositories`. |
| MCP tool search treats "ticket" as "issue" (catalog mode, v1.12) | Two Cambray MCP tools had "ticket" in their names and outranked `get_issue` for "ticket details". They are renamed: `list_my_open_tickets` is now `list_my_open_issues`, `create_scope_change_ticket` is now `create_scope_change_issue`. Their tool descriptions say "issue". A routine or prompt that names the old tools must use the new names. The HTTP routes are unchanged, so `plan-time` is unaffected. |

### In v1.12.0 and v1.11.0

| Change | Effect on Cambray |
| --- | --- |
| Colour palettes and a custom colour theme (#922) | A member can pick a palette in the user menu. Cambray's instance accent (#00E5CC, God → Branding) applies on the default palette. A member who picks another palette or a custom theme sees that palette's primary colour instead: its selectors (`:root[data-palette=…]`, inline variables on `<html>`) outrank the accent's `:root` rule. |
| Theme and language buttons replaced by one interface menu | The standalone pages (Today, All Work, Performance, Finance, Tracker, My time, Time setup) show the interface menu (theme, palette, language) beside the user menu, as the project header does. |
| Emoji reactions on comments (#918) | Docket comments can take reactions like any comment. Their text stays locked against edit and delete (409). |
| Background jobs configured in God mode (#875) | Upstream's job intervals moved from env vars to God → Jobs. Each service copies its old env values into the settings once, at its first start. Cambray's two loops keep their env vars: `RIZE_SYNC_INTERVAL_MS` (default 15 min) and `TIME_BLOCK_PRUNE_INTERVAL_MS` (default 1 h). |
| Web Push notifications (#890) | Optional. Needs `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY` and `WEB_PUSH_SUBJECT`; without them the feature is off. |
| Who can read the API docs (#880), email templates (#823), product tour and startup screens (#870) | No Cambray overlap. The tour and the what's new screen show once to each account after the upgrade. |
| Team slug rules moved to `@repo/db` | Cambray's reserved slugs (`all-work`, `finance`, `performance`, `time`, `today`, `tracker`) are kept there, plus `docket`, which the docket page uses and was not reserved before. |

### Not in v1.13.0

These upstream features landed on upstream `main` after the v1.13.0 tag and are **not** in
this branch. They arrive with the next upstream release:

- views can match any of their filters (#1056)
- record who created an issue and filter views by it (#1049)
- closed checklists required before an issue moves to a completed column (#1044)
- a member custom field that holds several people (#1062)
- Email and Microsoft 365 Mail tools for agents (#1035)

The checklist gate will need a check against the docket review flow: a lead's approval moves
the ticket to a completed column, so an open checklist on the ticket would refuse it.

## 2. Migration approach

Cambray's schema moved out of upstream's migrations folder into a build migrations folder of
its own, the mechanism upstream added in v1.10 for builds on top of the core:

- `packages/db/cambray/0000_cambray.sql`: the same re-runnable SQL that was
  `packages/db/drizzle/0175_cambray.sql`. Every statement is `IF NOT EXISTS` or guarded.
- `packages/db/cambray/meta/_journal.json`: its journal (one entry, tag `0000_cambray`).
- `packages/db/src/migrate.ts`: always applies `packages/db/cambray` as the build folder,
  after every upstream migration, under the same advisory lock and pre-migration backup, and
  records it in `drizzle.__build_migrations`. It refuses to start when `BUILD_MIGRATIONS_DIR`
  names another folder, which would leave the database without the Cambray tables.
- `packages/db/drizzle/` is upstream's folder unchanged: migrations 0000 to 0200 and their
  journal.

What happens on the live database (v1.10.0-cambray.3, ledger ending at `0175_cambray`):

1. The ledger record of `0175_cambray` (when `1795302642760`) is in no journal entry any more.
   `migrate.ts` leaves it out of the pending count, takes the backup when one is due, then
   deletes it.
2. drizzle applies upstream 0175 to 0200 (26 migrations), which the old record would have hidden.
3. The Cambray folder runs `0000_cambray`. The tables are already there, so each statement
   skips.

Upstream numbering can no longer collide with Cambray's. A later Cambray schema change is a
new file in `packages/db/cambray/` (`0001_<name>.sql`) with a journal entry whose `when` is
newer than the last one. Editing `0000_cambray.sql` in place needs its `when` raised, as
before. Apply migrations with `migrate.ts`, not `bun run db:migrate` (drizzle-kit, which does
not read the Cambray folder).

`bun run db:generate` is turned off in `drizzle.config.ts`: upstream's snapshots do not hold
the Cambray schema, so a generated migration would create every Cambray table and add every
Cambray column again, and fail on the live database. `CAMBRAY_GENERATE=1` turns it on for an
upstream change; delete every Cambray statement from what it writes.

`migrate.ts` deletes a ledger record that is in no journal entry only when it is older than
the newest entry (the old `0175_cambray` record). A record newer than every entry was
written by a later release whose images were rolled back without its database: it is kept,
and a warning says to restore the matching backup.

### Rehearsal after the QA fixes (3 December 2026, same cluster)

| Case | Result |
| --- | --- |
| Database migrated by `v1.10.0-cambray.3` (`17ab9859`) and seeded with a user, a device, a personal and a team ignore rule and a finance year, then migrated by this branch with the backup on, twice | Run 1: backup of 27 pending (26 upstream plus 1 Cambray), 1 orphan record dropped, applied. Run 2: nothing pending, no backup. Ledgers 201 core rows ending at `0200`, 1 build row. Seeded rows unchanged. |
| Empty database migrated from zero, twice | Applied, then nothing pending. Sorted `pg_dump -s` of the upgraded and the fresh database: no difference. |
| The run 1 backup restored into a new database, then migrated by `v1.10.0-cambray.3` | Ledger back at `0175_cambray` (176 rows), nothing pending. |
| A fake ledger record newer than `0200` added, then migrated | Warning printed, record kept, nothing else changed. |
| `BUILD_MIGRATIONS_DIR=/tmp/other` | Refused at startup. Set to the Cambray folder: runs. |

### Rehearsal (3 December 2026, native Postgres 17 on port 54339)

| Case | Result |
| --- | --- |
| Fresh database migrated by `feat/evidence-dockets`, filled by its docket and sweep tests (3 users, a project, an issue, a stamped docket with an attachment), copied, then migrated by this branch with the backup on | Backup written (27 pending: 26 upstream plus 1 Cambray), 1 orphan record dropped, migrations applied. Core ledger 201 rows ending at `0200`, build ledger 1 row. The docket row is byte-for-byte unchanged. |
| The same database migrated a second time | Nothing pending, no backup, no error. |
| Empty database migrated from zero, twice | Applied, then nothing pending. Its schema equals the upgraded one (sorted `pg_dump -s` diff is empty). |
| The backup restored into a new database, then migrated by `feat/evidence-dockets` | Ledger back at `0175_cambray`, nothing pending: the previous release starts on it. |
| The shared `itsaplan_test` database (`bun run db:migrate:test`) | Upgraded in place the same way. |

## 3. Environment changes

None are required. The Cambray folder is the default, so Railway needs no new variable and the
Dockerfile needs no change (`COPY . .` already copies `packages/db/cambray`).

Optional:

- `BUILD_MIGRATIONS_DIR`: must be unset (or name `packages/db/cambray`). Any other value
  stops the api at startup with a message, before anything is migrated.
- `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_SUBJECT`: only to turn
  on Web Push.
- The upstream job interval variables (`WEBHOOK_POLL_INTERVAL_MS`, `AUTO_ARCHIVE_INTERVAL_MS`,
  `AGENT_RUN_TIMEOUT_MS` and the rest) are read once and copied into God → Jobs. After the
  first start they can be removed from Railway; leaving them does no harm.

## 4. Rollback

The deploy script backs up the database before it switches images (`SKIP_PRE_MIGRATION_BACKUP=1`
is set on the api for that reason).

- **Restore the backup together with the images.** `scripts/cambray-deploy.sh --rollback
  <rollback file>`, then load the matching `prod-<time>.sql.gz`. The rehearsal above shows the
  previous release starts cleanly on the restored dump.
- **Do not roll back the images alone and then roll forward again without a restore.** The
  previous release's `migrate.ts` (cambray.3) reads the 26 upstream ledger records as orphans, deletes them
  and re-runs its `0175_cambray` (safe, re-runnable). The upstream tables and columns stay, and
  the old code runs on them. A later roll forward then finds 0175 to 0200 unrecorded and runs
  them again; they are not re-runnable, so the api would fail to start. If an images-only
  rollback has happened, restore the pre-upgrade backup before rolling forward, or upgrade from
  a fresh restore of the current data.
- Upstream migrations 0175 to 0200 drop and rename nothing, so the old code reads the new
  schema without errors.

## 5. Fixes from the v1.13 QA pass

The code review (`qa-v1.13-review.md`) and the screen walk (`qa-v1.13-ui.md`) of 3 December
2026 were worked through on this branch:

| Finding | Change |
| --- | --- |
| A project owner's ignore rule hid everyone's time | Only a rule that names a ticket or an initiative can be shared. A team rule without one, made before, applies to nobody. |
| A block that grew after a sweep was sent again; calls came back after every sweep | The agent keeps the spans it has sent or deleted and offers only time outside them. |
| A hash of the window title was uploaded | Blocks are uploaded under an HMAC key made with a secret that stays on the computer. |
| A project owner saw each member's whole week | The team view counts that project's tickets and initiatives. Pending time and internal and unclear totals show on an internal project and to god accounts. |
| `review --yes` sent without the page | The flag is gone. |
| Blocks on a ticket the person cannot edit were lost | Plan returns their keys; they stay on the computer for the next review. |
| Session dockets sent window titles | The docket and its blocks carry no window titles. |
| Late resume, duplicate scope-change ticket, days over 24 hours | Said in the terminal; the ticket is looked up before it is made again; days are capped at 24 hours in the team view. |
| `BUILD_MIGRATIONS_DIR`, orphan cleanup, `db:generate` | See section 2. |
| Docket comment wording | New dockets say "Complete, pending review". Dockets stamped before still verify. |
| The docket review page did not work (a quote lost in the sweep commit) | Fixed; a test now parses the script of both local pages. |
| Dates in US format | English dates are British: "20 Nov 2026", "09:00". |
| Time page clipped on a phone; register table cut at 1440 wide; docket number wrapped on a phone | Fixed layouts. |
| All work asked for `/projects/ALL/initiatives/options` (404) | A board without initiatives no longer asks. |
| Sweep page: UTC times, ISO days, project ref, banner after the heartbeat, "internal 0:00" | London times, "Wed 2 Dec", the project's name, "Nothing on this page has been sent yet", zero parts left out. |
| Copy: dashes, "Sept", "Returned 0" in red, no heading for dockets on a ticket, "Upgrade to Pro" for god accounts | Fixed. |

Not changed: the any-filter (#1056) and the checklist gate (#1044) are in the next upstream
release; short Gantt bars without a label are upstream behaviour.

## 6. Before shipping

1. Check who the new team-rank access reaches:

   ```sql
   select t.name as team, u.email, tm.role
   from team_member tm join team t on t.id = tm.team_id join "user" u on u.id = tm.user_id
   where tm.role in ('owner', 'manager')
   order by t.name, tm.role;
   ```

   Each owner now reaches every project of that team as an owner; each manager reads every one.
2. Rehearse on a restored production backup (`scripts/cambray-deploy.sh --backup`, restore into
   a local database, run `packages/db/src/migrate.ts` from this branch twice).
3. Ship with `scripts/cambray-deploy.sh --apply` as usual.

## 7. Ship checklist

Do these in order. Each step says what to check before going on.

1. **Read-only checks on Railway.**
   - `BUILD_MIGRATIONS_DIR` is not set on the api service (`railway variables --service api`,
     read only). If it is, remove it first: the api refuses to start with it.
   - Run the team-rank query in section 6 and confirm the list.
   - Count team ignore rules made before the fix:
     `select count(*) from time_rule where user_id is null and issue_id is null and initiative_id is null;`
     They stop applying after the upgrade. Tell their owners if any exist.
2. **Backup.** `scripts/cambray-deploy.sh --backup`. Check the file in `~/backups/itsaplan` is
   not empty and its size is close to the last one.
3. **Rehearse on the backup.** Restore it into a local database and run
   `packages/db/src/migrate.ts` from this branch twice with `SKIP_PRE_MIGRATION_BACKUP=0`
   and `BACKUP_DIR` set to a local folder. Expect: 27 pending, 1 orphan dropped, then nothing
   pending.
4. **Release.** Tag `v1.13.0-cambray.1` on this branch, then `scripts/cambray-deploy.sh` (plan
   only) and read the plan, then `TAG=v1.13.0-cambray.1 scripts/cambray-deploy.sh --apply`.
   The script backs up again, switches the api (which migrates), then worker, bot and web.
5. **Migrate order on the live database** (done by the api on startup): upstream 0175 to 0200,
   then `0000_cambray` in `drizzle.__build_migrations`. The api log shows "Dropped 1 record(s)"
   and "Migrations applied".
6. **Environment changes.** None required. Optional: Web Push keys; the old upstream job
   interval variables can be removed after the first start.
7. **Smoke tests on plan.cambray.co** (signed in as Ian, then as Jo):
   - Today, All work (no 404 in the browser console), Performance, Finance (month labels "Sep",
     ranges with "to"), Tracker, Playbook and God mode load.
   - A ticket with a docket shows the "Dockets" heading; the docket page and the register
     load; Check on an old docket says verified.
   - The project Time page shows Team setup and This week; open it at phone width.
   - Dates read "3 Dec 2026", times "09:00".
   - Download `https://plan.cambray.co/plan-time.mjs`, run `plan-time review` on one computer
     with some time waiting, put one row on a ticket and press Send. In My time the block
     shows the app or site and no window title.
8. **Tell staff** (section 8) and ask each person to download `plan-time.mjs` again.

**Rollback.**
- `scripts/cambray-deploy.sh --rollback <rollback file>` puts the previous images back.
- Restore the `--apply` backup (`prod-<time>.sql.gz`) at the same time. The rehearsal shows
  cambray.3 starts cleanly on the restored dump.
- Do not roll back the images alone (section 4).
- The new `plan-time` works only with this release's api (it reads `refused` from the upload
  reply; an older api leaves it out and the agent treats every block as sent). After a
  rollback, staff can keep the new agent; nothing breaks, but blocks refused by an older api
  are not kept.

## 8. Staff notes

What Jo, Tim and Zak see that is new:

- **Dates** are written the British way everywhere in English: "3 Dec 2026", "09:00".
- **Initiatives** can be favourited and show in the sidebar. Agents have a panel with chat and
  runs. Comments take emoji reactions. A palette can be picked in the interface menu.
- **Notifications** for all projects are in one account page, with defaults.
- **Team owners and managers** now reach every project of their team without being added.
- **Dockets** on a ticket sit under a "Dockets" heading. New docket comments say "Complete,
  pending review".
- **My time** shows the app or website as the main line for time sent from a sweep or a
  docket, because those carry no window title.
- **Jo** (god mode) sees each person's whole week on the project Time page. A project owner
  without god mode sees only that project's time.

**How the end-of-day sweep works, in plain words.**

1. During the day `plan-time watch` writes down which app and website were in front, on your
   computer only. Nothing is sent, apart from a heartbeat saying the computer is on.
2. When you work on one ticket, `plan-time start CON-12` and `plan-time finish CON-12` make a
   docket for it. That time is then dealt with.
3. At the end of the day, run `plan-time review`. A page opens in your browser, on your
   computer. It lists the rest of your time, one row per app or website per day.
4. Put each row in a pile:
   - **Client work: existing ticket.** Pick or type the ticket. The time is logged on it.
   - **Client work: new ticket.** Pick the project and write a title. Plan makes the ticket,
     labelled "Scope change", and logs the time on it.
   - **Internal or admin** and **Unclear.** Only one total per day is sent.
   - **Personal or break.** Deleted from your computer. Never sent.
5. The page shows exactly what will be sent. Press Send.
6. Window titles never leave your computer. Time you have sent or deleted is not offered again.
7. If a ticket is one you cannot edit, the terminal says so and the time waits for your next
   review.

Download the new agent first, with the same command as at install:
`curl -fsSL https://plan.cambray.co/plan-time.mjs -o ~/.local/bin/plan-time.mjs`. Then run
`plan-time review` as before. Your setup and waiting time are kept.
