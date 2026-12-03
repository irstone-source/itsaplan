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
- `packages/db/src/migrate.ts`: `BUILD_MIGRATIONS_DIR` defaults to `packages/db/cambray`.
  It applies the folder after every upstream migration, under the same advisory lock and
  pre-migration backup, and records it in `drizzle.__build_migrations`.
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
before. Do not use `bun run db:generate` for Cambray tables, and apply migrations with
`migrate.ts`, not `bun run db:migrate` (drizzle-kit, which does not read the Cambray folder).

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

- `BUILD_MIGRATIONS_DIR`: leave unset. Set it only to point at another folder; doing so
  replaces the Cambray folder, and a database migrated without the Cambray folder has no
  Cambray tables.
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
  previous release's `migrate.ts` reads the 26 upstream ledger records as orphans, deletes them
  and re-runs its `0175_cambray` (safe, re-runnable). The upstream tables and columns stay, and
  the old code runs on them. A later roll forward then finds 0175 to 0200 unrecorded and runs
  them again; they are not re-runnable, so the api would fail to start. If an images-only
  rollback has happened, restore the pre-upgrade backup before rolling forward, or upgrade from
  a fresh restore of the current data.
- Upstream migrations 0175 to 0200 drop and rename nothing, so the old code reads the new
  schema without errors.

## 5. Before shipping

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
