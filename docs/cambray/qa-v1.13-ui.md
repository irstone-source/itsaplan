# UI QA: v1.13 Cambray build

Branch `feat/v1.13-cambray` (HEAD `7dcc43ae`), run locally on 3 December 2026. Screens were
taken with Chromium at 1440x900 (`-d`) and 390x844 (`-m`), locale en-GB, time zone
Europe/London. The screenshots are in `out/qa/` (ignored by git).

## Set-up

| Part | How |
| --- | --- |
| Database | `qa13` on the native Postgres 17 cluster (port 54339), migrated from zero by `packages/db/src/migrate.ts`: 201 core migrations, 1 Cambray build migration. |
| API | `apps/api`, port 3340, with an in-memory S3 stand-in (port 3329) so attachments and dockets work. |
| Web | `next dev`, port 3341. Branding set to "Cambray", accent #00E5CC, no logo. |
| Data | Seeded through the API: Ian (instance owner), Jo (project owner, god mode), Tim and Alex (members); project CON with two initiatives, cycles December 2026 and January 2027, 12 tickets, a checklist on CON-1, three dockets (pending, approved, blocked), time blocks and agent keys for Ian and Tim. |
| Jo's views | Created as Jo with the filters v1.13 has: "Friday: In progress" (table, state type is started, grouped by assignee), "Today per person" (board grouped by assignee; assignee is set, cycle is the active one, state type is not completed), "Gantt quarter" (timeline, quarter scale). |
| Sweep | `plan-time` source (`sync`, then `review`) with `PLAN_TIME_HOME` set, against the local API and a fake ActivityWatch on port 5699. The real ActivityWatch on this Mac was not read. |

All servers were stopped afterwards.

## What works

- Login, project board, ticket page, All work, Today, Cycles, Initiatives, Playbook,
  Releases, Performance, Finance, Tracker, Time, Dockets, My time and Time setup all load
  with no console errors except the one in finding 4.
- Cambray features present after the merge: card time and value with the cyan edge, the
  "At risk" label on a blocked docket, Today, All work, Performance, Finance, Tracker,
  Playbook, Time, Dockets, My time, Time setup, God mode Billing, Tracker and Rize, the
  Cambray sidebar entries, and the docket panel and docket comment on a ticket.
- Docket flow: register counts (Delivered 1, Pending 1, Blocked 1, Returned 0), docket page
  with stamp, fingerprint section and screenshot, Approve from the ticket moves it to Done
  and posts "Approved by Ian Stone".
- Jo's three views render as intended. Each is an all-conditions filter, so none of them
  needs the any-filter.
- Sweep: the review page lists four rows (Messages and the HSBC tab were left out by the
  private list; a one-minute Finder block was dropped). Send created CON-13 with the "Scope
  change" label, sent two blocks, one unclear day total, and deleted the personal block on
  the computer. Both stored blocks have an empty title in `time_block`: no window title left
  the computer. My time and the Time page show the swept time.
- God mode: Jo shows as God with the switch on; Ian as instance owner without a switch.

## Findings

Severity: **High** blocks a Cambray use; **Medium** wrong or misleading; **Low** polish.

| # | Sev | Where | Finding | Screenshot |
| - | --- | --- | --- | --- |
| 1 | High | Views | The any-filter (upstream #1056) is not in v1.13.0. A view still matches only when every condition matches. Jo's three views work because they need no "any". A view that needs "any of" cannot be built until the next upstream release. | `20-jo-friday`, `21-jo-today-per-person`, `22-jo-gantt-quarter` |
| 2 | High | Checklists | The checklist gate (upstream #1044) is not in v1.13.0. CON-1, with 0 of 2 checklist items done, moved to Done (`PATCH /issues/1 {columnId: 4}` returned 200). Moved back afterwards. | `03-issue-checklist` |
| 3 | Medium | Time setup, step 1 | The copy says the agent sends "app, window title, domain and time". The sweep sends no window title, and the sweep page says "Window titles are never sent". Ticket session blocks and the docket `.md` do carry window titles once the person ticks them on the finish page. The setup copy and Ian's rule ("window titles never leave the device") need to agree with what session dockets send. | `08-time-setup` |
| 4 | Medium | All work | Loading the page requests `GET /projects/ALL/initiatives/options` twice and gets 404. `ALL` is the merged board's placeholder key; the filter fields hook (`hooks/useFilterFields.ts`, unchanged by the merge) asks for it. No visible effect except an empty Initiative filter. | `06-all-work` |
| 5 | Medium | Project Time page, phone | At 390 px the page is wider than the screen and is clipped: the description, the "confirmed this month" line and the Team setup columns (device, confirmed, pending) are cut off with no horizontal scroll. | `09-project-time-m` |
| 6 | Medium | Dates and times | The interface language "English" formats as en-US even in an en-GB browser: "Nov 20, 2026" on tickets, "Week of Nov 30, 2026" on Time, "9:00 AM–10:15 AM" on My time. `getIntlLocale()` returns `en`. Cambray pages that format their own dates (dockets, Finance) are British. | `03-issue-checklist`, `09-project-time`, `53-time-my-after-sweep` |
| 7 | Medium | Docket comment | The server text of a docket comment is "Complete — pending review" (em dash, `apps/api/src/modules/dockets/stamp.ts:182`). | `14-ticket-docket-panel` |
| 8 | Low | Sweep page | "a new ticket in ian.CON" shows the internal team.project reference. "CON Consulting", as in the project picker, is the readable form. | `51-sweep-filled-d` |
| 9 | Low | Sweep page | Block times are in UTC ("10:55 to 12:00 UTC") and day headings are ISO dates ("2026-12-02"). Dockets use UK time. In summer the sweep and the docket would show different hours for the same work. | `51-sweep-filled-d` |
| 10 | Low | Sweep page | The banner says "Nothing has been sent from this computer" after `sync` has sent a heartbeat. "No activity has been sent" is accurate. | `50-sweep-d` |
| 11 | Low | Sweep page | "What Send will upload" lists "internal 0:00" on a day with no internal time. | `51-sweep-filled-d` |
| 12 | Low | Docket page, phone | The docket number wraps inside itself ("D-CON-4-" then "001") at 390 px. | `13-docket-blocked-m` |
| 13 | Low | Dockets register | At 1440 px the last column (Stamped) is cut at the right edge; the table scrolls sideways. On a phone only Number and Ticket are visible without scrolling. | `10-dockets-d`, `10-dockets-m` |
| 14 | Low | Dockets register | "Returned 0" is shown in red. A zero count in an alarm colour reads as a problem. | `10-dockets-d` |
| 15 | Low | Finance | The range heading "Dec 2026 – Nov 2027" uses an en dash. Each month reads "No cycle" while the "Cycles from" picker shows CON, because cycles are only matched after the year is saved; the picker suggests they are already linked. September is "Sept 2027" (en-GB Intl short month). | `31-finance-d` |
| 16 | Low | My time | Opens on yesterday (by design, `yesterdayLondon`). On a phone the time range wraps ("9:00 AM–10:15" / "AM") and the domain is cut to "ads.g...". | `07-time-my-m`, `53-time-my-after-sweep-m` |
| 17 | Low | Sidebar (new upstream) | A yellow "Upgrade to Pro" button sits above the product mark for every god account (Ian and Jo). It links out to upstream's Pro page. | `02-board-d` |
| 18 | Low | Ticket page | The docket row sits between Stats and Activity with no heading of its own. | `14-ticket-docket-panel` |
| 19 | Low | Gantt | Bars too short for a label (CON-1, CON-5, CON-9) show no title; upstream behaviour. | `22-jo-gantt-quarter-d` |

No Cambray feature was missing after the merge. God mode has no Finance or Performance
pages; those are the owner pages `/finance` and `/performance`, as before.

## Not covered

- `plan-time start` / `finish` (screenshots every 5 minutes, the finish page). The session
  docket was created through the API with an uploaded PNG instead.
- Dark theme and the new palettes.
- Live branding with the press-kit logo files.
