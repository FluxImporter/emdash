# Generic import gaps on both platforms: design addendum

Date: 2026-12-01. Status: owner decision recorded; classification and sequencing by the controller. Addendum to
`docs/superpowers/specs/2026-11-30-flux-two-platforms-pro-design.md`.

## Intent

A gap analysis compared a client proposal, "CoursesWP" (a WordPress plugin replacing WP All Import for daily course
feeds), with Flux Importer. It found 71 requirements. Most are already shipped on EmDash or planned on the WordPress
track. The rest are gaps.

**Owner decision (2026-12-01).** Every gap that is not specific to courses goes into Flux Importer itself, on both
platforms (the EmDash plugin and the WordPress plugin), by default. Only course-specific features go into a separate
paid add-on, "Flux Courses" (`2026-12-01-flux-courses-addon-design.md`).

This document says which gaps are generic, what each one changes in the shared contracts, how each platform does it,
and in what order. The tasks are in the two track plans: `2026-11-30-emdash-pro-track.md` (Tasks 28-42) and
`2026-11-30-wordpress-track.md` (amendments to Tasks 9-12, and Tasks 25-34).

Sources: the analysis page (source `.superpowers/wt/gap-analysis/courseswp-gap.html`, rows A1-J5 and plan items
M0-M9, N1-N9), the gist (`courseswp-proposal.md`) and the earlier importer proposal
(`courseswp/courseswp-importer-proposal.md`).

## Classification

Core means both platforms and the free plugin, unless the row says otherwise.

| # | Item | Where | Gap rows | Why |
| --- | --- | --- | --- | --- |
| 1 | Run notifications: recipients per schedule; a summary email per run with an "only when something went wrong" switch; alerts on fetch failure, source syntax error, a too-small source and a schedule pausing itself; a record of who was told per job | Core | E4-E7, M1 | Every unattended import needs to say when it breaks. A schedule already pauses itself after 3 failed launches and tells no one. |
| 2 | Opt-in "fail the run when the source has fewer than N records" (`minRecords`) | Core | A9, M4 | A feed that briefly answers `[]` is a feed problem, not a course problem. |
| 3 | Featured image target | Core, WordPress only in practice | D1, M2 | Any post type with images wants a thumbnail. EmDash has no separate featured image: an `image` mapping into the collection's image field (such as the blog template's `featured_image`) already does it. |
| 4 | How a `json` mapping is stored in WordPress meta | Contract, done | C7, M5 | Settled in `template-format.md` §3, "Values written to meta" (PR #81, from WordPress Task 4). Nothing more here. |
| 5 | Lifecycle hooks for other plugins | WordPress; EmDash through its own content hooks | M3 | Add-ons and themes need a stable place to plug in. See "Platform notes" for EmDash. |
| 6 | Paging through API results (Link header, next URL in the body, page or offset parameter, page cap) | Core | A5, M9 | Paged APIs are common. The WordPress rewrite's `ApiSource` pages today (`page` and `offset`, `max_pages`), and slice 1 drops it. The site lists "REST and GraphQL APIs with pagination" as planned and free. |
| 7 | Push trigger: an authenticated endpoint that runs one schedule now | Core | A10, N5 | Any feed that can call a URL saves a polling delay. |
| 8 | Re-run a job from the source's last staged file without fetching; re-import one record by key | Core | B16, G5, N2, N3 | Fixing a template and re-running, or refreshing one entry, are generic. |
| 9 | Per-entry import info: owning import, last job, status, link to the log | Core | G3, G4, N1 | Editors on any site ask "where did this come from". |
| 10 | Child records: records from a nested array, written as their own entries and linked to the parent | Core, after launch | B4, B10, C5, N8 | Sessions of a course, variants of a product, rooms of a hotel. Large, and changes the contract. |
| 11 | OAuth 2.0 client-credentials credentials for URL sources | Pro, after launch | A4, N7 | Stays "Planned, Pro" (owner decision, 2026-12-01). Many APIs need it. Built in the Pro packages and licence-gated like the connectors: on EmDash in `@fluximporter/emdash-pro` (private repo FluxImporter/pro), through the core's extension surface; on WordPress in the Pro add-on (WordPress Task 20). The shared contract still defines the `oauth2-client` credential kind so a template is portable. The free plugin refuses it with the problem code `PRO_REQUIRED` and the message "needs Flux Importer Pro". |
| 12 | A per-field allowed-tags option for rich text | Core | B6, N4 | Feeds send uneven HTML on every kind of site. |
| 13 | Multisite verification and `wp_initialize_site` / `wp_delete_site` handling | WordPress only | H1, H2, M8 | A WordPress platform fact. Not network admin, which stays a non-goal. |

**Refinements, with evidence:**

- **Item 2 is a schedule and job option, not a template key.** The right N depends on the feed, not on the mapping: the
  same template file is reused across sites whose feeds differ in size. Template objects are strict on both platforms,
  so a template key would also need a contract change and an EmDash release before any template could use it. The
  name `minRecords` is shared, on the schedule and on job creation, so it reads the same on both platforms.
- **Item 6's settings live in the template, as `source.paging`.** Merging pages needs `source.records`, which is a
  template key, and a job or schedule always has its template when it fetches. A source fetched without a template
  (a "Fetch now" button, field suggestions) reads page 1 only and says so.
- **Item 7 uses a token in a header, not a signature.** Senders vary (feed vendors, cron services, no-code tools); most
  can send a fixed header and few can compute an HMAC. A per-schedule token, stored hashed and compared in constant
  time, is what WordPress Task 7's cron endpoint already uses. The token never goes in a URL. EmDash plugin routes
  can't read `Authorization` (EmDash strips credential headers from route requests), so the header is
  `X-Flux-Trigger-Token` on both platforms.
- **Item 5 on EmDash.** The EmDash docs list a fixed hook set, declared when a plugin is defined, with no
  plugin-to-plugin events (docs.emdashcms.com/reference/hooks/). So EmDash gets no `job_finished` counterpart: that hook
  is WordPress-only, for this reason. Other EmDash plugins can already use `content:afterSave` and
  `content:afterDelete` on entries Flux writes, because Flux writes through the runtime's content handlers
  (`src/emdash/content.ts`), and tell Flux's entries apart by the indexed `flux_source_id` field. Whether those hooks
  fire for runtime writes is not stated in the docs: EmDash Task 29 proves it with a test and documents it.
- **The site's "Webhooks (push ingestion)" row (Pro, planned)** is a different feature: the request body carries the
  records. Item 7 only starts a schedule's normal fetch. The row stays as it is.
- **The contract work is split in two.** Items 3, 6 and 12 go in one contract PR now (item 3 blocks WordPress Task 12).
  Item 10's shape and item 11's credential kind go in a second contract PR at the start of the post-launch work, so the
  pre-launch PR doesn't freeze a large design nobody will build for weeks.

## Contract changes

All in the emdash repo, through the two contract tasks. This PR doesn't edit `docs/shared/`.

**First contract PR (EmDash Task 28, now):**

- `template-format.md` §1: the "What this document adds" table gains three rows (`post_thumbnail`, `source.paging`,
  `allowedTags`). `version` stays `1`: they are optional keys. An older plugin refuses a template using them, as with
  `target` before 0.9.0, so §5 gets one line saying which release accepts each key.
- `template-format.md` §3: `post_thumbnail`, a core post field. Valid only with the `image` mapping type and only for
  `"entity": "post"`. WordPress sets it with `set_post_thumbnail()` and removes it with `delete_post_thumbnail()` on
  an empty value. A post type without `thumbnail` support is a problem at job creation (`thumbnail_not_supported`).
  §6 (re-map) needs no change: on EmDash, `post_thumbnail` is one more field to map, to an `image` field.
- `template-format.md`, a new section for `source.paging`: the four kinds (`link`, `next` with `path`, `page` with
  `param` and `start`, `offset` with `param`, `size` and `sizeParam`), `maxPages` (1-1,000, default 100), the stop
  rules (no next link, a `null` or missing next URL, a page with no records at `source.records`), and the merged
  staged file (page 1's document with the array at `source.records` replaced by every page's records in order; for
  JSON Lines, the pages' lines in order). Paging is valid for `json` and `jsonl` only; it has no effect on uploads and
  connector sources. Every next URL must have the source URL's origin, so the credential header never goes to
  another host (`PAGING_OTHER_HOST`). Reaching `maxPages` while a next page exists fails the fetch with
  `TOO_MANY_PAGES`, so a missing-entries phase can never run on a partial feed.
- `connectors.md` §4 and §5: one line each. A paged fetch is unchanged when the merged file's SHA-256 is; validators
  (`ETag`, `Last-Modified`) aren't used for paged fetches. Every page counts toward the size limit and the 120 s total.
- `template-format.md` §5, the `portableText` row: the `allowedTags` option, a list of lowercase tag names from a fixed
  set (`p`, `br`, `strong`, `b`, `em`, `i`, `u`, `s`, `a`, `ul`, `ol`, `li`, `blockquote`, `h2`-`h6`, `code`, `pre`,
  `hr`, `img`), valid with `format` `html` or `markdown`. A tag outside the list is unwrapped and its text kept, with
  the `removed_markup` warning. It only narrows what each platform already allows, never widens it.

**Second contract PR (EmDash Task 39, after launch):**

- `template-format.md`, a new section for child records: a top-level `children` map. Each entry names an array path
  in the record, its own `key`, its own destination (`collection` and `locale` on EmDash, `target` on WordPress), its
  own `fields`, and a `parent` link: the child's reference field (EmDash) or meta key (WordPress) that holds the
  parent's ID. Children of a parent that leave the feed are trashed, scoped to that parent. Limits: at most 2 child
  maps, at most 1,000 children per record. The task settles the exact shape.
- `connectors.md`: a credential kind for URL sources, `oauth2-client` (Pro: the free plugin on either platform refuses it
  with the problem code `PRO_REQUIRED`, "needs Flux Importer Pro"): `tokenUrl`, `clientId`, `clientSecret` (a
  secret), optional `scope` and `audience`. The token is fetched with the client-credentials grant, cached until
  60 s before it expires, and sent as `Authorization: Bearer`. The token URL passes the same network guard as the
  source URL, and no token or secret is ever logged or returned.

Shared names that are not template keys (both platforms use them as written): the schedule setting
`notify { recipients, summary }`, the option `minRecords`, the error code `TOO_FEW_RECORDS`, the job options
`reuseStaged` and `onlyKey`, the header `X-Flux-Trigger-Token`.

## Platform notes

**1. Notifications.**

- **Settings.** A schedule gets `notify: { recipients: string[] (0-10 addresses), summary: "always" | "problems" |
  "off" }`. "Problems" means the job failed, any record failed, or the missing phase refused.
- **Alerts.** Fetch failure, source syntax error, `TOO_FEW_RECORDS`, and the schedule pausing itself. Each goes to the
  same recipients. An alert of one kind is sent on the first failure after a success, and again when the schedule
  pauses. It is not repeated on every retry.
- **Record.** Each job keeps `notifications: { kind, to, at, ok, error? }[]`. A failed launch that made no job is
  recorded on the schedule (its last 20).
- **EmDash.** The plugin declares `email:send` and calls `ctx.email.send()`. The message shape is `{ to, cc?,
  replyTo?, subject, text, html? }`, with `to` a single address. Sending needs an active email provider (Settings →
  Email: SMTP or a provider plugin); dev uses the console provider. What `send()` does with no provider is not in the
  docs, so EmDash Task 31 tests it and records "no email provider" as a failed notification.
- **WordPress.** `wp_mail()`. wordpress.org allows this in the free plugin because mail only goes to addresses the
  admin enters.

**2. `minRecords`.** An integer from 1 to 1,000,000 on the schedule and on job creation. It counts the staged file's
records before any write. Below it, the job fails with `TOO_FEW_RECORDS`, writes nothing and skips the missing phase.
A dry run reports the same problem. It complements the missing phase's `maxPercent` guard, which only protects
removals.

**5. Hooks (WordPress).**

- **The hooks.** `flux_importer/record_written` (`int $object_id`, `array $context`) runs after a create or update.
  `flux_importer/record_removed` (`int $object_id`, `array $context`) runs after the missing phase trashes or
  unpublishes an entry. `flux_importer/job_finished` (`int $job_id`, `array $summary`) runs once per job.
- **Context.** `entity`, `action` (`create`, `update`, `restore`, `trash`, `unpublish`, `delete`), `job_id`,
  `template_id`, `schedule_id`, `owner`, `key` and `changes`.
- **Rollback** fires them too: a restored entry is `record_written` with `restore`. A created post goes to the
  Trash and is `record_removed` with `trash`; a created user or term is deleted, `delete`. With the Trash turned off
  (`EMPTY_TRASH_DAYS` 0) WordPress deletes the post for good, and the action says what happened: `delete`. No hook
  fires when an editor brings the post back from the Trash (core's `untrashed_post` covers that). An add-on that keeps
  its own table stays in step, and treats a rollback's `trash` as the missing phase's.
- **Delivery.** Never on dry runs. At least once: a step killed after the hook may fire it again on resume, so
  listeners must be idempotent. A listener that throws gives the record the warning `hook_failed`, and the write stands.

**8. Re-run and re-import.** `reuseStaged: true` with a source creates the job from the source's latest staged file
without fetching (`NO_STAGED_FILE` when there is none). `onlyKey: "<key>"` limits a job to the records whose key
equals it, and always turns the missing phase off.

**9. Import info.**

- **EmDash.** A content editor panel (`contentEditorPanels`) and a content-list column (`contentListColumns`) exported
  from the plugin's trusted admin module, as the EmDash docs describe for native plugins. The docs don't say which
  EmDash release added them, so the task checks the peer range first. The list column is hidden below 672 px, so the
  panel is the editor's way in on a phone.
- **WordPress.** A meta box on the edit screen, and an optional "Last import" list column for post types Flux owns.

**12. Allowed tags.**

- **WordPress.** The list narrows `wp_kses_post`'s allowed tags.
- **EmDash.** Tags outside the list are unwrapped before the HTML becomes Portable Text.

**13. Multisite.** Per-site tables are created on `wp_initialize_site` when the plugin is network-active and dropped on
`wp_delete_site`. WP-Cron runs per site, network activation is checked, and uninstall loops over sites.

## Sequencing

The owner's goal for the month is "connectors and the WordPress plugin in so we can start to promote".

1. **Now, because slices in flight depend on them.** Item 3 (contract PR, then a WordPress Task 12 amendment) and item 5
   (amendments to WordPress Tasks 9, 10 and 11; EmDash Task 29). Item 4 is already done.
2. **Before launch.**
   - Items 1 and 2: WordPress after Tasks 7 and 9; EmDash in parallel, now.
   - Items 6, 7, 8, 9 and 12, on both platforms.
   - Item 13, on WordPress.
   - On EmDash they ship in 0.10.0 (Task 38). On WordPress they ship in 1.0.0 when merged before Task 24's release
     step, otherwise in 1.0.x. They don't gate the wordpress.org submission, except multisite, which Task 24's
     checklist runs.
3. **After launch, in the first post-launch release.** Items 10 and 11, after the second contract PR.

## Non-goals

- A SOAP adapter. A SOAP feed goes through DataBridge or Flux Relay.
- Pushing one template to many client sites. Agent tools (WordPress Task 19, EmDash's MCP tools) cover it later.
- Push ingestion, where the webhook body carries the records (the site's "Webhooks (push ingestion)" row stays Pro and
  planned).
- WordPress multisite network admin (spec non-goal), and an EmDash `job_finished` event (no mechanism; see above).
- Course-specific features: the Flux Courses add-on.

## Open questions for the owner

1. **Notifications: free or Pro?** Decided (owner, 2026-12-01): free, in core. The pricing page's "Pro operations
   features (planned)" line and the FAQ must stop promising them to Pro buyers only; the site changes are in EmDash
   Task 37. Open: what else, if anything, stays in that line.
2. **OAuth for APIs: core or Pro?** Decided (owner, 2026-12-01): stays Pro, not core. The `/integrations/` row "OAuth
   for APIs" stays Planned, Pro. No site change moves it to Free.
3. **Flux Courses.** Its price and licence (its own product, a Pro tier feature, or free), and which platform comes
   first (WordPress first is assumed).
4. **Notification audiences.** The earlier proposal sends some alerts to the client and some to the support team. This
   design sends everything to one list per schedule. Is that enough for launch?
