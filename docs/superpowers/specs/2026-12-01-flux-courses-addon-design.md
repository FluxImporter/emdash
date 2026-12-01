# Flux Courses add-on: design stub

Date: 2026-12-01. Status: stub. Goals, scope and dependencies only; no tasks until the owner answers the open
questions. Companion to `2026-12-01-generic-gaps-design.md`.

## Intent

CoursesWP is a client proposal for daily course feeds on WordPress sites, with sessions, course screens, faceted
search and college groups across a multisite network. Flux Importer covers the sync itself: fetching, mapping, change
detection, writing, the log, rollback and, once the generic gaps land, notifications, paging and hooks.

The owner decided (2026-12-01) that only course-specific features go into a separate paid add-on. This is that add-on,
"Flux Courses". It requires Flux Importer and builds on its hooks. It never fetches or maps feeds itself.

## Goals

1. A college or training provider can run a course catalogue from a feed with Flux plus Flux Courses, with no custom
   code beyond a template.
2. Visitors can filter by session (date range, venue), not only by course.
3. Editors see the course data that matters on the course list and edit screens.
4. A college group's site can show its member sites' courses.

## Scope

All WordPress first. EmDash later, only if wanted.

| Part | What it does |
| --- | --- |
| Course post type and taxonomies | Optional. Registers `course` with subject and level taxonomies for sites that have none. A site that already has a course type maps to it instead. |
| Sessions table | One indexed table of sessions per site (`start`, `end`, `venue`, `price`, `capacity`, `places_left`, `status`, plus the external session id and a hash). Fed from Flux: until child records exist (generic item 10, after launch), from a `json` meta field through `flux_importer/record_written` (generic item 5), using the stored structure `template-format.md` §3 defines (generic item 4). It diffs sessions by external id, so a changed session is one row update. Rollback keeps it in step through the same hooks. |
| A default session | A course with no sessions in the feed gets none, or one default session, by setting. |
| Admin columns and meta boxes | Course list columns: sessions, next start date, venue. A sessions meta box on the edit screen, read-only for fields Flux owns. |
| Category-image fallback | A course without its own image shows a random image from its category's term images. Display logic only; Flux's featured image (generic item 3) stays the source of truth. |
| REST fields | Sessions and the next start date on the course's REST response, registered with `register_rest_field` or `register_meta`. |
| FacetWP indexer | Per-session facets (date range, venue, price) through FacetWP's indexer filter, so one course with three sessions indexes three rows. |
| Multisite group aggregation and cross-site search | A group site lists and searches its member sites' courses, from the member sites' sessions tables, with a cached index. Needs generic item 13 first. |
| Starter course template | A Flux template file for a typical course feed: key, fields, JSONata for derived values, terms, missing entries, protected image, plus a schedule with notifications. One per client feed after that. |

## Dependencies on Flux Importer core

| Needs | Generic item | Plan tasks |
| --- | --- | --- |
| Stable hooks: `record_written`, `record_removed`, `job_finished` | 5 | WordPress Tasks 9-11 amendments |
| How a `json` mapping is stored in meta | 4 | Done: `template-format.md` §3 (PR #81) |
| Featured image target | 3 | EmDash Task 28; WordPress Task 12 amendment |
| Run notifications and `minRecords` | 1, 2 | WordPress Tasks 26-27 |
| Paging, if a client feed pages | 6 | WordPress Task 28 |
| Re-import one course from its screen | 8 | WordPress Task 30 |
| Multisite handling | 13 | WordPress Task 32 |
| Sessions as entries of their own, if the owner wants them as posts | 10 | WordPress Task 34 (after launch) |
| The WordPress plugin's critical path: Tasks 3, 4, 6, 7, 9, 11, 12, 14 and 15 | | WordPress track |

The add-on can be built against a stand-in that fires the three hooks while WordPress Task 9 lands.

## Non-goals

- Fetching, mapping or scheduling feeds (Flux does it).
- SOAP feeds (through DataBridge or Flux Relay).
- Theme templates for course archives and single courses (the theme's job; Flux block layouts can fill content).
- A raw copy of each course's feed record (Flux keeps the run's staged file and per-record diffs).

## Open questions for the owner

1. **Price and licence.** Its own paid product with its own licence, a feature of a Flux Importer Pro tier, or free?
   This sets its name, its repo, how it checks a licence (`licence-api.md`) and how the site sells it.
2. **Platform order.** WordPress first is assumed. Is an EmDash version wanted at all?
3. **Sessions table or posts.** Do visitors filter by session from day one? If "next start date and venue per course"
   is enough, posts and meta suffice and the sessions table can wait. If sessions must be posts, that waits for child
   records (after launch).
4. **First client.** Which feed comes first, and does it need multisite, paging or OAuth? A sample feed settles the
   starter template.
