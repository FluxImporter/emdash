# Pro integrations, Wave 7 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. See "Order and parallel work" for which tasks may run at the same time. Each task stands alone: its Interfaces block names everything it uses from other tasks.

**Goal:** Give both free cores authenticated media downloads, then ship Odoo, Akeneo, Webflow, Drupal, HubSpot (blog, HubDB, CRM objects), Oracle and three cloud drives (Google Drive, Dropbox, OneDrive) in Flux Importer Pro on EmDash and WordPress, with five presets, their docs and eighteen articles.

**Architecture:** One shared-contract task per train, then the platforms in parallel. Train 7A adds an optional provider hook, `downloadHeaders`, to both free cores: for media marked `auth: "source"` the core asks the source's provider for an `Authorization` header once per origin per batch, sends it to that origin only, and never stores it. Trains 7B-7F add five API connectors that write Wave 1's API records (Akeneo and Drupal also implement the hook). Train 7G adds an Oracle engine to the SQL connector (node-oracledb Thin on Node; Relay on Workers and WordPress). Train 7H adds three file connectors shaped like S3. Every Pro connector refuses to run without a licence.

**Tech Stack:** Plugin repo: TypeScript 5.9 strict ESM, Vitest 4.1, Biome 2, EmDash 1.7+, pnpm 10.18. Pro repo: the same toolchain; WebCrypto and `fetch` only in `@fluximporter/connectors/api`; `oracledb` (Thin) in the Node entry and Relay only. WordPress: PHP 8.1, WordPress 6.5+, PHPUnit, PHPCS, PHPStan, `@wordpress/scripts` (Jest). Site: Astro 7.3.7 + Starlight, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` (the appendix; "§" below means its sections). It is bound by `docs/superpowers/specs/2026-12-22-pro-integrations-design.md` ("Calls made for the builder") and builds on the Wave 1, 3, 5 and 6 appendices and plans ("W1 Task" and so on). Contracts: `docs/shared/connectors.md`, `docs/shared/template-format.md`, `docs/shared/presets/README.md`, `docs/shared/fixtures/README.md`, `docs/shared/sql-fixtures/README.md`. Scope: the owner's rulings in `.superpowers/sdd/integrations/wave-7/progress.md`.

## Global Constraints

- **Repos and paths:**
  - plugin `FluxImporter/emdash` at `/home/dan/Code/misc/emdash-fluximporter` (the core is `packages/emdash`);
  - Pro `FluxImporter/pro` at `/home/dan/Code/misc/flux-pro` (`packages/connectors`, `packages/emdash-pro`, `packages/relay`);
  - WordPress free `FluxImporter/wordpress` at `/home/dan/Code/misc/fluximporter`;
  - WordPress Pro `FluxImporter/fluximporter-pro` at `/home/dan/Code/misc/fluximporter-pro`;
  - site `FluxImporter/fluximporter-site` at `/home/dan/Code/misc/fluximporter-site`.
- **Dependencies on earlier waves.** Wave 7 code starts only once these are on each repo's `main`:
  - Wave 6 on every repo. On 2026-12-29 Pro's Wave 6 work is still on branch `emdash-pro-wave-6` (not in `origin/main`): Pro tasks branch from `main` after it merges, never from that branch;
  - Wave 5's OAuth credentials (`oauth2-client`, `oauth2-code`, the `generic` profile, token sources), which Dropbox, OneDrive and Drupal's optional OAuth use;
  - W1's API records, attachment objects, choice fields, pickers and presets; W3's guarded fetch (`openClient` / `OpenHttp`) and attachment refresh; Wave 6's metadata keys, `suggest.translationOf` and preset `sources`.
- **Git.** Every change lands through a branch and a PR merged into `main`. Branch names describe the work, with no `claude`, AI, bot or model names. Commits, PR titles and PR bodies carry no AI attribution (no `Co-Authored-By`, no "Generated with"). Stage files by name, never `git commit -a`. Worktrees and scratch go under `.superpowers/wt/`. `cat` is aliased to `cat -n`: write files with the editor tools, never heredocs. Git goes over Windows `ssh.exe`.
- "Every integration ships on EmDash and WordPress in the same release wave, under the same shared contract." "A wave releases only when both platforms pass the same fixtures. A slip on one platform holds back the other." Wave 7 has two release groups (§1, §14 question 4); within a group the rule holds.
- "No free feature is taken away." "Free imports behave the same with or without Pro." No free source writes `auth`; with no provider hook every download is as today (Task 5's `no-hook` and `upload-job` cases).
- "Each connector refuses to run without an active licence." This includes every picker route and every `downloadHeaders` call.
- "Nothing upstream deletes anything by default." Presets never set `rules.missing`.
- "Automated tests use recorded API responses and fixtures, never live accounts." Docker images (Odoo, Akeneo CE, Drupal, Oracle Database Free, MySQL) are emulators, not accounts. The two live spikes (Tasks 1 and 3) run only with the owner's yes, and no automated test depends on them.
- "Each npm publish, tag and live licence-service release still waits for the owner's go."
- **The product name is "Flux Importer Pro"**, never "Flux Pro".
- **Provider facts.** Cite the appendix, the research (`research-*.md` in the wave-7 folder) or the official page. Never guess an endpoint, a field or a limit: a fact the contract task can't confirm from the reference or a Docker recording goes into its PR description as unconfirmed, with the appendix §10 fallback.
- **Dependencies.** One new runtime dependency in the whole wave: `oracledb` (Task 26), Node entry and Relay only. Every new dependency, runtime or dev, is at least 14 days old (`minimumReleaseAge: 20160`); no new `minimumReleaseAgeExclude` entry. Docker images are pinned by digest, as `docs/shared/sql-fixtures/compose.yaml` does.
- **Workers.** The API and drive connectors run on EmDash on Workers: at most 50 subrequests per fetch on Workers Free, 10,000 on Paid; `providerFor` caps `maxBytes` at `bufferBytes` unless the connector declares `streamsWithKnownLength` (the three drives do).
- **Secrets** are write-only and never in a URL, a log, an error message, the journal, the media map, a route answer or the browser. Quoted upstream text goes through `quoteSafely`, cut to 500 characters; the Akeneo token, Drupal's Basic value and every `downloadHeaders` answer join the withheld secrets.
- **Limits and codes.** Connect 15 s per request; total 120 s per fetch (Webflow 240 s); the site's size limit. Codes: `BAD_CONFIG`, `CONNECT_FAILED`, `AUTH_FAILED`, `NOT_FOUND`, `TOO_LARGE`, `TIMEOUT`, `RATE_LIMITED`, `QUERY_FAILED` (Oracle).
- **Hosts.** Webflow, HubSpot, Google, Dropbox and Microsoft Graph hosts are pinned (§8). The Odoo, Akeneo and Drupal base URLs, Drive redirect targets and OneDrive download URLs go only through the core's guard: public addresses, private in development, never a redirect followed by a connector (a `3xx` names its target, cut to a base URL without query or fragment).
- **EmDash code.** Check `emdash-docs` `search_docs` before using an EmDash API. TypeScript strict, ESM, `import type`, `.js` extensions on internal imports. Node ≥ 22.16 via `source ~/.nvm/nvm.sh && nvm use >/dev/null &&`.
- "A changed fixture is a contract change": a plugin PR that changes `docs/shared/fixtures/`, `docs/shared/sql-fixtures/` or `docs/shared/presets/` needs matching WordPress free (when it pins the file), Pro and WordPress Pro PRs updating their pinned copies and `SOURCE`.
- **Fixed numbers, so trains don't collide.** `connectors.md`: §2.21 Odoo, §2.22 Akeneo, §2.23 Webflow, §2.24 Drupal, §2.25 HubSpot, §2.26 Oracle, §2.27 Google Drive, §2.28 Dropbox, §2.29 OneDrive, §3.6 authenticated downloads; `template-format.md` §12.3. Decisions: D55-D57 (7A), D58-D59 (7B), D60-D61 (7C), D62 (7D), D63-D64 (7E), D65-D66 (7F), D67-D68 (7G), D69-D71 (7H). A train that needs fewer leaves its numbers unused. Shared lists (`ApiConnectorKind`, `apiConnectors`, `forms.ts`, `pickers.ts`, `Plugin.php`, `PresetRegistry.php`, the preset prefix list in `shared-fixtures.mjs`, `connectors.md` §1 and §3.3 lists, READMEs and changelogs) gain one entry per task: whichever PR merges second rebases (a trivial conflict).
- CI is off in the private repos (Pro, WordPress Pro). Run their DoD locally and paste the output in the PR.
- **Definition of done, per repo:**
  - plugin: `pnpm format && pnpm typecheck && pnpm lint && pnpm test && node packages/emdash/scripts/shared-fixtures.mjs --check`, plus `pnpm test:integration` and `pnpm test:cf` where a task says; a task that changes `docs/shared/sql-fixtures/` also runs `node docs/shared/sql-fixtures/check.mjs --servers` against `compose.yaml`;
  - Pro: `pnpm format && pnpm typecheck && pnpm lint && pnpm test`, plus `pnpm --filter @fluximporter/connectors test:docker` (Oracle, Drupal 7) or `test:docker:api` (Odoo, Akeneo, Drupal) where a task says;
  - WordPress (both): `composer test && composer style:check && composer phpstan && npm run lint:js && npm test && npm run test:wp`;
  - site: `pnpm typecheck && pnpm test && pnpm build && pnpm check-links`.

## Review Focus

1. **The download header never leaves its origin and is never kept.** Sent only to the first URL's origin; dropped at the first hop to another origin and never added again; absent from the media map, the journal, every error message and every log line. Tests: Task 5's `download-auth` cases `redirect-cross-origin-drops`, `redirect-back-not-readded`, `message-fixed-text`; Task 6 "no header value in the media map, the journal or any logged line" and "the header goes to guardedFetch as credentialHeader"; Task 7 twins ("drops Authorization at the first hop to another origin", "MediaFetcher never logs a header").
2. **Bounded provider calls.** One call per origin per batch, one re-ask after a `401`, none after a `403`, at most 50 per batch; a throwing hook or a malformed answer is `null` and downloads go on without a header. Tests: `cached-per-origin`, `two-origins-two-calls`, `401-asks-again-once`, `401-twice-fails`, `403-not-retried`, `cap-50`, `hook-throws`, `bad-value-crlf`, `bad-value-too-long` on both cores.
3. **Free imports unchanged.** No hook, an upload job, a dry run and a media-map hit make no provider call and send no header; `auth` with any value other than `"source"` is ignored. Tests: `no-hook`, `upload-job`, `dry-run`, `hit-no-call`; `media-cases.json` "auth true is ignored"; every existing `media-cases` and refresh test unchanged.
4. **Providers answer only for their own origin.** Akeneo and Drupal return `null` for any origin but the base URL's, and check the licence first. Tests: Task 14 and Task 15 "downloadHeaders answers null for another origin" and "asks the licence gate first"; Tasks 20 and 21 the same.
5. **Paging that never loops or skips, and change checks that never miss an addition.** Odoo `offset` with `id asc`; Akeneo `search_after`; Webflow `offset` with a stable sort; Drupal `links.next` on the same origin only; HubSpot `after`; drives' `nextPageToken`, `/continue` and `@odata.nextLink` on the pinned host only. Tests: each connector's `paging*` and `check-*` cases; Drupal `next-other-origin-refused`; OneDrive `next-link-other-host-refused`.
6. **Oracle values are exact.** Integers beyond 2^53-1 as digits, scaled `NUMBER` as exact strings, `DATE`/`TIMESTAMP` without offset, `TIMESTAMP WITH TIME ZONE` in UTC, LOBs fully read, unsupported types refused with the column named; the watermark SQL byte for byte. Tests: Task 25's `oracle:*` cases in `cases.json`, `values.json` and `watermark.json`, replayed by Task 26 on Docker Oracle Free; Task 26 "the watermark SQL has no AS before flux_watermark".
7. **Drive downloads stream exactly the listed bytes.** A `Content-Length` that differs from the listing, or a stream that ends early or runs long, is `CONNECT_FAILED`; Drive's redirect is followed once without the token; WordPress resumes with `Range` and restarts on a `200`. Tests: Task 28's `length-mismatch`, `short-body`, `redirect-once-no-token`, `redirect-twice-refused`; Tasks 31 and 32 `range-ignored-restarts`, `etag-changed-restarts-once`.

---

## Facts this plan relies on

| # | Fact | Status |
| --- | --- | --- |
| F1 | EmDash's `SourceProvider.refreshAttachment?(input: RefreshInput): Promise<RefreshedLink \| null>`; refreshes are capped at `MAX_REFRESHES_PER_JOB = 1000` (`engine/refresh.ts`); the refresh input carries no token sources (`plugin/sources.ts` `attachmentRefreshOf`). | Read in the code |
| F2 | EmDash's media download is `createMediaFetcher(net, now, limits)` (`sources/media-fetch.ts`): 10 s to headers, 30 s total, over `guardedFetch` (`sources/net.ts`), which follows at most 5 redirects, checks each hop, and deletes `request.credentialHeader` at the first cross-origin hop. Wired at `plugin/services.ts`; called from `obtainMedia` (`engine/media.ts`). | Read in the code |
| F3 | WordPress free downloads media through `Media\MediaFetcher` over `HttpTransport` / `WpHttpTransport` (`wp_remote_request`, `CURLOPT_RESOLVE` pin, `redirection` 0, guard per hop, at most 5 redirects, streamed to a temp file). No `download_url()`. `UrlProvider` already drops its credential header on a hop to another origin. `AttachmentRefresher` has `MAX` 1000, `LEAD_SECONDS` 300, `STATUSES` [400, 401, 403, 404, 410]. | Read in the code |
| F4 | Pro's `Connector` (`packages/connectors/src/config.ts`) has `refreshAttachment?(input: ConnectorRefreshInput)`, `streamsWithKnownLength?: true`; `ConnectorFetchInput` has `guardedFetch`, `tokens`, `allowPrivateNetwork`. `providerFor` (`packages/emdash-pro/src/providers.ts`) wraps each connector behind the licence gate. | Read in the code (`emdash-pro-wave-6`) |
| F5 | Pro's `SECRET_NAMES` (`fields.ts`) lacks `clientSecret`. `google-auth.ts`'s scope is a constant and its token cache keys by the key only. | Read in the code |
| F6 | `SqlEngine` (`sql/engine.ts`) has `open`, `toJsonValue`, `quoteIdentifier`, `watermarkSql`, `clockSql?`, `watermarkText`, `clockText`, `watermarkHint`; engines live in `src/<kind>.ts` with types in `src/sql/<kind>-types.ts`; Relay validates `kind` against `SocketConnectorKind`. | Read in the code |
| F7 | `media-cases.json` and preset fixtures are generated by `packages/emdash/scripts/shared-fixtures.mjs`; `.jsonl` preset samples are picked by file-name prefix. `docs/shared/sql-fixtures/` is hand-written with `check.mjs` and `compose.yaml`. | Read in the code |
| F8 | WordPress Pro's `src/Relay/RelaySetup.php` labels Relay "Database through Flux Relay (SQL Server, MySQL, PostgreSQL)". | Read in the code |
| F9 | Provider facts: appendix §4 and §10 (F1-F14), with citations. | Research and official pages, 2026-12-29 |

## Decisions this plan makes

| Topic | Decision |
| --- | --- |
| Where the core code lives | EmDash: `sources/provider.ts` (types, registration check), new `engine/download-auth.ts` (the per-batch authoriser), `engine/media.ts` (asks it), `sources/media-fetch.ts` (`authorization` option), `plugin/sources.ts` (builds the hook call with token sources). WordPress free: `src/Sources/Provider/SuppliesDownloadHeaders.php`, new `src/Media/DownloadAuthoriser.php`, `src/Media/MediaFetcher.php`, `src/Media/MediaImporter.php`. |
| Where the Pro code lives | `packages/connectors/src/api/odoo.ts`, `akeneo.ts`, `webflow.ts`, `drupal.ts`, `hubspot.ts`, `google-drive.ts`, `dropbox.ts`, `onedrive.ts` (each may become a folder like `notion/` if it passes 600 lines); `src/oracle.ts`, `src/sql/oracle-types.ts`. WordPress Pro: `src/Connectors/<Name>/` with `<Name>Client.php`, `<Name>Provider.php`, `<Name>Step.php`, `<Name>Pickers.php` and values classes, as Contentful's. |
| Kinds | `odoo`, `akeneo`, `webflow`, `drupal`, `hubspot`, `google-drive`, `dropbox`, `onedrive` join `ApiConnectorKind`; `oracle` joins `SocketConnectorKind` and `SqlKind`. Guarded kinds (`odoo`, `akeneo`, `drupal`) join `GUARDED` in `test/unit/replay.ts`. |
| Picker routes | EmDash `pro/odoo/languages`, `pro/odoo/websites`, `pro/akeneo/channels`, `pro/akeneo/locales`, `pro/akeneo/families`, `pro/webflow/sites`, `pro/webflow/collections`, `pro/drupal/bundles`, `pro/hubspot/tables`, `pro/hubspot/object-types`, `pro/google-drive/folders`, `pro/dropbox/folders`, `pro/onedrive/folders`; WordPress the same paths under `flux-importer-pro/v1/`. Picker functions take `PickerInputLike`. |
| Preset files | `docs/shared/presets/odoo.json`, `akeneo.json`, `webflow.json`, `drupal.json`, `hubspot.json`; shipped in `packages/emdash-pro/src/presets/` and WordPress Pro `presets/`, each pinned with `SOURCE`. |
| Versions | Set in Task 33 to the next minor of each package at that time. The Pro minor of release group R2 depends on `~<the core minor with Task 6>`; WordPress Pro registers Akeneo and Drupal only when `interface_exists(SuppliesDownloadHeaders::class)`. |
| Oracle pin | `oracledb`: the newest release at least 14 days old on the day Task 26 pins it (26.2.0, released 2026-12-24, qualifies from 2027-01-07). |

## Order and parallel work

```
G0:  T1 (S1 Drive, live, owner yes) ∥ T2 (S2 HubSpot, desk) ∥ T3 (S3 Webflow, live, owner yes) ∥ T4 (site: Vote → Planned)

7A:  T5 contract ─┬─ T6 EmDash core ─┬─ T8 Pro: Connector.downloadHeaders + providerFor
                  └─ T7 WP free ─────┴─ T9 WP Pro: feature check
7B Odoo:     T10 contract ─┬─ T11 Pro + EmDash Pro
                           └─ T12 WP Pro
7C Akeneo:   T13 contract ─┬─ T14 Pro + EmDash Pro   (needs T8)
                           └─ T15 WP Pro             (needs T9)
7D Webflow:  T16 contract ─┬─ T17 Pro ∥ T18 WP Pro   (T3 refines; doesn't block)
7E Drupal:   T19 contract + D7 recipe ─┬─ T20 Pro (needs T8) ∥ T21 WP Pro (needs T9)
7F HubSpot:  T22 contract ─┬─ T23 Pro ∥ T24 WP Pro   (T2 sets page sizes; doesn't block)
7G Oracle:   T25 contract + sql-fixtures ─┬─ T26 Pro engine + Relay + Docker ∥ T27 WP Pro wording
7H Drives:   T28 contract ─┬─ T29 Pro Drive ∥ T30 Pro Dropbox + OneDrive
                           └─ T31 WP Pro Drive ∥ T32 WP Pro Dropbox + OneDrive     (T1 refines; doesn't block)

T33 release prep ─ once per release group: R1 = 7B, 7D, 7F, 7G, 7H; R2 = 7A, 7C, 7E
T34-T51 articles ─ gated on each release being live, all parallel
```

| Group | Tasks | Starts when |
| --- | --- | --- |
| G0 | 1, 2, 3, 4 | now (1 and 3 only with the owner's yes) |
| G1 | 5, 10, 13, 16, 19, 22, 25, 28 | the earlier-wave work above is merged; all eight contract tasks run in parallel |
| G2 | 6 ∥ 7 (after 5); 11 ∥ 12 (after 10); 17 ∥ 18 (after 16); 23 ∥ 24 (after 22); 26 ∥ 27 (after 25); 29 ∥ 30 ∥ 31 ∥ 32 (after 28) | as noted |
| G3 | 8 (after 6); 9 (after 7) | as noted |
| G4 | 14 (after 8, 13); 15 (after 9, 13); 20 (after 8, 19); 21 (after 9, 19) | as noted |
| G5 | 33-R1 (after 11, 12, 17, 18, 23, 24, 26, 27, 29-32); 33-R2 (after 6-9, 14, 15, 20, 21) | as noted |
| G6 | 34-51 | the release that ships each integration is live |

Train 7A is on the critical path of 7C and 7E only. Akeneo and Drupal contract tasks (13, 19) don't wait for 7A: they write `auth: "source"` in their expected output, which Task 5 defines; if Task 5 hasn't merged, they rebase onto it before merging (the key is only text in a fixture until a core reads it). Tasks 14 and 20 need a Pro build with Task 8 and a core build with Task 6: use a workspace link or a pre-release tarball, never a publish.

---

### Task 1: Spike S1: Google Drive `alt=media` (live, needs the owner's yes)

**Files:** none committed. Notes in `.superpowers/sdd/integrations/wave-7/spike-s1-drive.md` (the ledger folder; not a repo file).

**Interfaces:**
- Consumes: the owner's existing Google Cloud service account (the one used for the Sheets article), a scratch Drive folder shared with it holding a 5 MiB CSV and a 30 MiB CSV.
- Produces: for each file, whether `GET https://www.googleapis.com/drive/v3/files/<id>?alt=media&supportsAllDrives=true` with `Authorization: Bearer` answers `200` directly or `3xx`; if `3xx`, the `Location` host and whether a GET to it **without** the token answers `200`; whether `Content-Length` is present and equals `files.get`'s `size`; whether `Range: bytes=100-` gives `206`. Recorded with every token and signed query parameter replaced by `REDACTED`.

- [ ] **Step 1:** Ask the parent agent to get the owner's yes. Without it, skip the task: §4.7's design handles both answers, and Task 28 records both cases.
- [ ] **Step 2:** With a throwaway Node script under `.superpowers/wt/spike-s1/` (deleted after), sign a JWT with the service account key for scope `drive.readonly`, list the folder, and run the requests above with `redirect: "manual"`.
- [ ] **Step 3:** Write the notes. If a redirect target refuses a request without the token, tell the parent at once: §4.7 and Task 28 must change before Task 28 merges.
- [ ] **Step 4:** Delete the script and any downloaded file. Nothing is committed.

---

### Task 2: Spike S2: HubSpot page-size maxima (desk check)

**Files:** none committed. Notes in `.superpowers/sdd/integrations/wave-7/spike-s2-hubspot.md`.

**Interfaces:**
- Produces: `HUBSPOT_BLOG_LIMIT`, `HUBSPOT_HUBDB_LIMIT`, `HUBSPOT_CRM_LIMIT`, each the largest `limit` HubSpot's own reference or published OpenAPI specs state for `GET /cms/v3/blogs/posts`, `GET /cms/v3/hubdb/tables/{tableIdOrName}/rows` and `GET /crm/v3/objects/{objectType}`, with the URL and the quoted line; or "not stated", with the documented default instead. Also the authors and tags scopes and the HubDB table endpoint's column type list (appendix §10 F14), with URLs.

- [ ] **Step 1:** Read the posts, authors, tags, HubDB and CRM objects reference pages and HubSpot's public OpenAPI specs (developers.hubspot.com; the `HubSpot/HubSpot-public-api-spec-collection` repository on GitHub if the pages link it). No account, no request to `api.hubapi.com`.
- [ ] **Step 2:** Write the notes. A stated maximum replaces the default in Task 22's contract text; "not stated" keeps the default (posts 20). Never pick a number that no page states.

---

### Task 3: Spike S3: Webflow on Starter, and item IDs across locales (live, needs the owner's yes)

**Files:** none committed. Notes in `.superpowers/sdd/integrations/wave-7/spike-s3-webflow.md`.

**Interfaces:**
- Consumes: the owner's Webflow account, one site from a blog template on the free Starter plan, a site token with `CMS:read` and `sites:read`; for the locale question, Localization on that site (a paid add-on) only if the owner chooses.
- Produces: whether `GET /v2/sites`, `GET /v2/sites/{site_id}/collections` and `GET /v2/collections/{id}/items/live` answer `200` on Starter (and the `X-RateLimit-Limit` value); whether an item read with two `cmsLocaleId`s has the same `id`; whether `GET /v2/sites/{site_id}` lists the site's locales (field names); the request IDs' shape (24 hex or not). Redacted as Task 1.

- [ ] **Step 1:** Ask the parent agent for the owner's yes and the account. Without them, skip: Webflow ships with no `translationOf` hint (appendix §4.3) and the article waits for the account.
- [ ] **Step 2:** Run the four requests with a throwaway script under `.superpowers/wt/spike-s3/`.
- [ ] **Step 3:** Write the notes; tell the parent the answers. If Starter refuses the Data API, the owner decides on a paid plan for the capture (appendix §14 question 3).

---

### Task 4: Site: move the Wave 7 integrations from Vote to Planned

**Files (site repo):**
- Modify: `src/data/integrations.ts` (rows `odoo`, `akeneo`, `webflow`, `drupal`, `hubspot`, `oracle`, `cloud-drives`)
- Test: `src/data/integrations.test.ts` (existing, or the test that covers the data file)

**Interfaces:**
- Produces: the seven rows with `status: "Planned"`, `plan: "Pro"`; `emdash: "Node and Workers"`, `wordpress: "Yes"`, except `oracle` (`emdash: "Node; Workers through Flux Relay"`, `wordpress: "Through Flux Relay"`); `hubspot`'s `name` "HubSpot (blog, HubDB, CRM objects)"; `cloud-drives`' `note` "Google Drive, Dropbox and OneDrive". `salesforce`, `business-central`, `email-attachments`, `mongodb`, `sap` and `passle` stay `Vote`.

- [ ] **Step 1: Write the failing test:** "the seven Wave 7 rows are Planned with plan Pro"; "salesforce, business-central, email-attachments, mongodb, sap and passle are still Vote".
- [ ] **Step 2:** Run `pnpm test`. Expected: FAIL.
- [ ] **Step 3:** Edit the rows.
- [ ] **Step 4:** Run the site DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `wave-7-planned`; PR "Mark the Wave 7 integrations as planned".

---

## Train 7A: Authenticated media downloads

### Task 5: Shared contract: `auth`, `downloadHeaders` and the download-auth cases

**Files (plugin repo):**
- Modify: `docs/shared/template-format.md` (new §12.3, appendix §3.2 and §3.4 word for word: the `auth` key, the `data-flux-attachment-auth` attribute, when the core asks, the caps, the message)
- Modify: `docs/shared/connectors.md` (new §3.6 "Authenticated downloads": the hook's contract, the provider's duty, §3.3's attachment key order gains `auth` after `refresh`; §9 D55 (D1), D56 (D2), D57 (D3))
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (`--check` parses `download-auth/cases.json` and checks every case name is unique and every `authorization` value starts `Bearer test-download-token-` or `Basic dGVzdA`). The three new `media-cases` inputs are added by Task 6, because the generator can write `auth` only once the core keeps it.
- Create: `docs/shared/fixtures/download-auth/cases.json`, `docs/shared/fixtures/download-auth/README.md`
- Modify: `docs/shared/fixtures/README.md` (rows for `download-auth/` and, ahead of Task 6, the `media-cases` additions)
- Test: `packages/emdash/tests/unit/shared-fixtures.test.ts` (existing; runs `--check`)

**Interfaces:**
- Produces:
  - **`media-cases.json` additions:** `{ input: { id: "a1", url: "https://pim.example.com/f.jpg", auth: "source" } }` → `{ url, key, auth: "source" }`; the same with `auth: true` → `{ url, key }` (no `auth`); the HTML case gains an `<img data-flux-attachment-id="a2" data-flux-attachment-auth="source" src="https://pim.example.com/g.jpg">` whose image has `auth: "source"`.
  - **`download-auth/cases.json`:**

```ts
Array<{
  name: string;
  attachments: Array<{ id: string; url: string; auth?: unknown; expiresAt?: string; refresh?: string; mapHit?: true }>;
  job?: { kind: "source" | "upload"; dryRun?: true };   // default source, real run
  hook?: Array<{ origin: string; answer: { authorization: string; expiresAt?: string } | null | "throws" | { authorization: unknown } }>;  // answers in call order; absent = the provider has no hook
  refresh?: Array<{ url: string; expiresAt?: string } | null>;  // refreshAttachment answers, when a case uses it
  responses: Array<{ url: string; status: number; location?: string; body?: string }>;  // in request order
  now: string;
  expected: {
    requests: Array<{ url: string; authorization: string | null }>;
    hookCalls: number;
    fields: Array<{ id: string; media: true } | { id: string; error: string; messageIncludes: string }>;
  };
}>
```

  The cases (appendix §3.9): `same-origin-sent`, `other-origin-asks-provider-null`, `cached-per-origin`, `two-origins-two-calls`, `redirect-same-origin-keeps`, `redirect-cross-origin-drops`, `redirect-back-not-readded`, `401-asks-again-once`, `401-twice-fails`, `403-not-retried`, `hook-null`, `hook-throws`, `bad-value-crlf`, `bad-value-too-long`, `bad-value-not-string`, `expires-soon-asks-again`, `no-hook`, `upload-job`, `dry-run`, `hit-no-call`, `refresh-then-auth`, `cap-50`, `message-fixed-text`, `html-image-auth`, `auth-true-ignored`.

- [ ] **Step 1:** Write §12.3 and §3.6 from the appendix, word for word where it gives exact rules.
- [ ] **Step 2:** Write the cases by hand. Field errors use the existing media error codes (`media_fetch_failed` or the code `obtainMedia` gives today for an HTTP status); `messageIncludes` for `message-fixed-text` is "This file needs the source's credentials".
- [ ] **Step 3:** Add the `--check` rules. Run `node packages/emdash/scripts/shared-fixtures.mjs --check`. Expected: exit 0. Change one case's `authorization` to `Bearer real`, run again, expect exit 1 naming the case. Revert.
- [ ] **Step 4:** Commit on `download-auth-contract`; PR "Add authenticated media downloads to the shared contract".

```bash
git add docs/shared/template-format.md docs/shared/connectors.md docs/shared/fixtures/download-auth docs/shared/fixtures/README.md packages/emdash/scripts/shared-fixtures.mjs
git commit -m "Add authenticated media downloads to the shared contract"
```

---

### Task 6: EmDash core: the `downloadHeaders` hook

**Files:**
- Modify: `packages/emdash/src/sources/provider.ts` (`DownloadHeadersInput`, `DownloadHeaders`, `SourceProvider.downloadHeaders?`, the registration check), `src/sources/media-fetch.ts` (`MediaFetchOptions.authorization?`, passed as `credentialHeader: "authorization"`), `src/engine/media.ts` (`mediaUrlConverter` keeps `auth: "source"`; `obtainMedia` asks the authoriser; the 401 re-ask; the message), `src/engine/portable-text.ts` (reads and strips `data-flux-attachment-auth`), `src/plugin/sources.ts` (`downloadAuthOf(deps, sourceId)`, built like `attachmentRefreshOf` but with the job's token sources), the batch runner that builds the refresher (where `batchRefresher` is called) to build the authoriser too, `packages/emdash/scripts/shared-fixtures.mjs` (the three `media-cases` inputs)
- Create: `packages/emdash/src/engine/download-auth.ts`
- Regenerate: `docs/shared/fixtures/media-cases.json`
- Test: `packages/emdash/tests/unit/download-auth.test.ts` (new), `tests/unit/media-fetch.test.ts`, `tests/unit/media.test.ts`, `tests/unit/source-provider.test.ts`, `tests/integration/download-auth.test.ts` (new)

**Interfaces:**
- Consumes: Task 5 (the cases and the contract text).
- Produces:

```ts
// sources/provider.ts
export interface DownloadHeadersInput {
	config: Readonly<Record<string, unknown>>;
	secrets: Record<string, string>;
	tokens: Readonly<Record<string, TokenSource>>;
	context: ProviderContext;
	origin: string;
	now: () => number;
}
export interface DownloadHeaders { authorization: string; expiresAt?: string; }
// SourceProvider: downloadHeaders?(input: DownloadHeadersInput): Promise<DownloadHeaders | null>;

// engine/download-auth.ts
export const MAX_HEADER_CALLS = 50;
export const MAX_AUTHORIZATION_LENGTH = 8192;
export interface DownloadAuthoriser {
	/** The header for this URL's origin, or null. `fresh` bypasses the cache (after a 401). */
	headerFor(url: string, fresh?: boolean): Promise<string | null>;
}
export function batchAuthoriser(
	deps: { downloadHeaders?: (origin: string) => Promise<DownloadHeaders | null> },
	job: { dryRun: boolean; sourceId: string | null; rollback?: boolean },
	now: () => number,
): DownloadAuthoriser;   // a no-op authoriser (always null, never calls) for dry runs, rollbacks and jobs without a source
export function wellFormedHeader(value: unknown): DownloadHeaders | null;

// sources/media-fetch.ts
// MediaFetchOptions gains: authorization?: string;
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const c of downloadAuthCases) it(`download-auth: ${c.name}`, async () => {
  const outcome = await runDownloadAuthCase(c);   // the file's own helper: a fake net from c.responses, a fake provider from c.hook
  expect(outcome).toEqual(c.expected);
});
it("the header goes to guardedFetch as credentialHeader, so a cross-origin hop deletes it", async () => { /* spy on guardedFetch's request */ });
it("no header value in the media map, the journal or any logged line", async () => { /* run same-origin-sent with a capturing logger; search every stored row and log line for 'test-download-token' */ });
it("registerProvider refuses a downloadHeaders that isn't a function", () => { /* … */ });
it("mediaUrlConverter keeps auth only when it is exactly 'source'", () => { /* media-cases */ });
it("stored Portable Text has no data-flux-attachment-auth", () => { /* html-image-auth */ });
it("the hook gets the job's token sources", async () => { /* a provider with an oauth2-client credential field sees tokens.credential */ });
```

- [ ] **Step 2:** Run `pnpm --filter emdash test`. Expected: FAIL.
- [ ] **Step 3:** Implement as §3.3-§3.6. The authoriser keys its cache by origin (`new URL(url).origin`), keeps `null` answers, never keeps a thrown error, counts calls against `MAX_HEADER_CALLS`, and treats a cached header whose `expiresAt` is within `REFRESH_LEAD_MS` as absent. `obtainMedia` asks it only for a miss (or a `refresh: true` hit) whose request has `auth: "source"`, after any Wave 3 refresh; after a `401` with a header, it asks once with `fresh: true` and downloads once more.
- [ ] **Step 4:** Add the `media-cases` inputs to the generator and regenerate. Run the plugin DoD and `pnpm test:integration`. Expected: PASS; every existing `media-cases` output unchanged.
- [ ] **Step 5:** Commit on `download-auth-emdash`; PR "Let a source supply credentials for its media downloads".

---

### Task 7: WordPress free: `SuppliesDownloadHeaders`

**Files (WordPress free repo):**
- Create: `src/Sources/Provider/SuppliesDownloadHeaders.php`, `src/Media/DownloadAuthoriser.php`
- Modify: `src/Media/MediaFetcher.php` (`fetch(..., ?string $authorization = null)`; sends `Authorization` while the hop's origin equals the first URL's, then drops it for good), `src/Media/MediaImporter.php` (asks the authoriser for `auth: "source"` misses; the 401 re-ask; the message), the attachment reader (keeps `auth: "source"`), the HTML image reader (reads and strips `data-flux-attachment-auth`), the step that builds `AttachmentRefresher::forJob` (builds `DownloadAuthoriser::forJob` with the job's token sources), `tests/Fixtures/shared/` (copy and `SOURCE` at Task 6's commit)
- Test: `tests/Unit/Media/DownloadAuthoriserTest.php` (new), `tests/Unit/Media/MediaFetcherTest.php`, `tests/Unit/Media/MediaImporterTest.php`, `tests/Unit/SharedFixtures/DownloadAuthCasesTest.php` (new), the existing `media-cases` test

**Interfaces:**
- Consumes: Task 5 (cases); Task 6's merged commit (the regenerated `media-cases.json`).
- Produces:

```php
interface SuppliesDownloadHeaders {
    /** @param array<string, TokenSource> $tokens @return array{authorization: string, expiresAt?: string}|null */
    public function downloadHeaders(array $config, array $secrets, array $tokens, string $origin): ?array;
}
final class DownloadAuthoriser {
    public const MAX_CALLS = 50;
    public const MAX_LENGTH = 8192;
    public static function forJob(?object $provider, array $config, array $secrets, array $tokens, Clock $clock): self;  // a no-op unless $provider implements SuppliesDownloadHeaders
    public function headerFor(string $url, bool $fresh = false): ?string;
    public static function wellFormed(mixed $answer): ?array;
}
```

  `DownloadAuthoriser::origin(string $url): string` writes scheme, lower-cased host, and the port when not the scheme's default, matching `new URL(url).origin`.

- [ ] **Step 1: Write the failing tests:** every `download-auth` case through `MediaImporter` with a fake transport and a fake provider; "drops Authorization at the first hop to another origin and never adds it back"; "MediaFetcher never logs a header" (a capturing logger); "no header in the media map row or the post meta"; "the origin matches EmDash's for default and explicit ports"; the `media-cases` additions.
- [ ] **Step 2:** Run `composer test`. Expected: FAIL.
- [ ] **Step 3:** Implement. The transport (`WpHttpTransport`) doesn't change; no `wp_safe_remote_get` (D2).
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `download-auth`; PR "Let a source supply credentials for its media downloads".

---

### Task 8: Pro: `Connector.downloadHeaders` behind the licence gate

**Files (Pro repo):**
- Modify: `packages/connectors/src/config.ts` (`ConnectorDownloadHeadersInput`, `Connector.downloadHeaders?`), `packages/emdash-pro/src/providers.ts` (`providerFor` exposes `downloadHeaders` when the connector has it: the gate first, then the connector with `guardedFetchOf(context)` and the tokens), `packages/emdash-pro/package.json` (core range `~<Task 6's minor>`, as a pre-release link until Task 33)
- Test: `packages/connectors/test/unit/config.test.ts`, `packages/emdash-pro/test/providers.test.ts`

**Interfaces:**
- Consumes: Task 6 (`DownloadHeadersInput`, `DownloadHeaders`).
- Produces:

```ts
export interface ConnectorDownloadHeadersInput {
	config: Readonly<Record<string, unknown>>;
	secrets: Record<string, string>;
	tokens: Readonly<Record<string, TokenSource>>;
	origin: string;
	now: () => number;
	guardedFetch: GuardedFetch;
	allowPrivateNetwork: boolean;
}
// Connector gains: downloadHeaders?(input: ConnectorDownloadHeadersInput): Promise<{ authorization: string; expiresAt?: string } | null>;
```

- [ ] **Step 1: Write the failing tests:** "providerFor has no downloadHeaders when the connector has none"; "downloadHeaders asks the licence gate first and returns null without a licence, calling nothing"; "downloadHeaders passes the core's guarded fetch, never globalThis.fetch"; "a connector's thrown error reaches the core as a throw (which the core treats as null), never with the secret in its message".
- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL.
- [ ] **Step 3:** Implement against the local core build.
- [ ] **Step 4:** Run the Pro DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `download-headers-hook`; PR "Let Pro connectors supply credentials for media downloads".

---

### Task 9: WordPress Pro: the download-headers feature check

**Files (WordPress Pro repo):**
- Modify: `src/Plugin.php` (`supportsDownloadHeaders(): bool` = `interface_exists(\FluxImporter\Sources\Provider\SuppliesDownloadHeaders::class)`; the existing "update the free plugin" notice names it when it is false), `phpstan` stubs or the free plugin's dev copy so PHPStan knows the interface
- Create: `src/Connectors/Api/DownloadHeadersGate.php` (a trait: `gatedDownloadHeaders(callable $answer): ?array` checks the licence, then calls `$answer`; a throw becomes `null`)
- Test: `tests/Unit/PluginTest.php`, `tests/Unit/Connectors/Api/DownloadHeadersGateTest.php` (new)

**Interfaces:**
- Consumes: Task 7 (`SuppliesDownloadHeaders`).
- Produces: `Plugin::supportsDownloadHeaders()`, trait `DownloadHeadersGate`, used by Tasks 15 and 21.

- [ ] **Step 1: Write the failing tests:** "supportsDownloadHeaders is false with an older free plugin, and the notice names the update"; "the gate returns null without a licence and never calls the answer"; "a throwing answer becomes null".
- [ ] **Step 2:** Run `composer test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `download-headers-gate`; PR "Check the free plugin supports authenticated media downloads".

---

## Train 7B: Odoo

### Task 10: Odoo contract, recorded exchanges and preset

**Files (plugin repo):**
- Modify: `docs/shared/connectors.md` (§1 row; §2.21 Odoo from appendix §4.1; §3.3 list; §4 and §5 rows; §9 D58 (published only, D6), D59 (image identity with `write_date`, D7))
- Create: `docs/shared/fixtures/connectors/odoo/<case>/` (`exchange.json`, `expected.jsonl` + `expected.state.json`, or `expected.json`), `docs/shared/presets/odoo.json`, `docs/shared/fixtures/presets/odoo-products.jsonl` + `.expected.json`, `odoo-blog-posts.*`, `odoo-events.*`
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (prefix `odoo-`; `not-a-cms` gains `odoo`), regenerate `docs/shared/fixtures/presets/not-a-cms.expected.json`, `docs/shared/fixtures/README.md`, `docs/shared/fixtures/connectors/README.md`
- Test: `packages/emdash/tests/unit/shared-fixtures.test.ts`, `tests/unit/presets.test.ts` (the new preset loads)

**Interfaces:**
- Produces:
  - **The cases** (`odoo`): `json2-products`, `json2-database-header`, `jsonrpc-18-products`, `jsonrpc-17-products`, `version-15-refused`, `database-missing-jsonrpc`, `paging-offset`, `fields-missing-skipped` (no `compare_list_price` in `fields_get`), `variants-child-array`, `public-categories-names`, `product-images`, `no-image`, `html-relative-urls`, `blog-posts`, `events-venue`, `lang-fr`, `website-filter`, `is-published-fallback-field` (`website_published`), `check-unchanged`, `check-changed`, `full-due`, `key-refused-json2`, `access-denied-jsonrpc`, `module-missing`, `rate-limited`, `server-error-once`, `guard-refused`, `redirect-refused`, `picker-languages`, `picker-websites`.
  - **Recording.** Exchanges are recorded from the official `odoo:17`, `odoo:18` and `odoo:19` Docker images (pinned by digest) with demo data, through a throwaway script under `.superpowers/wt/`, then trimmed; the API key is replaced by `test-odoo-key`. Record F5 (`bin_size`) in the PR.
  - **Preset:** appendix §7's `odoo.json` row, variants `products`, `blog-posts`, `events`, `sources: ["odoo"]`.

- [ ] **Step 1:** Write §2.21 from appendix §4.1, including the HTML URL rule's exact bytes and the image ID's input order.
- [ ] **Step 2:** Record the exchanges; compute image IDs once with `node:crypto` outside the repo.
- [ ] **Step 3:** Write `odoo.json` and the three samples; add the prefix; regenerate the preset fixtures.
- [ ] **Step 4:** Run `node packages/emdash/scripts/shared-fixtures.mjs --check` and the plugin DoD. Expected: exit 0, PASS.
- [ ] **Step 5:** Commit on `odoo-contract`; PR "Add Odoo to the shared contract".

---

### Task 11: Pro: Odoo connector and its EmDash Pro wiring

**Files (Pro repo):**
- Create: `packages/connectors/src/api/odoo.ts`
- Modify: `packages/connectors/src/config.ts` (`ApiConnectorKind` gains `"odoo"`), `src/api/index.ts` (`apiConnectors`, exports), `test/unit/replay.ts` (`GUARDED` gains `odoo`), `packages/emdash-pro/src/index.ts`, `src/index.workerd.ts` (register), `src/forms.ts` (the form: fields, static choices, `format: "jsonl"`, `suggest`), `src/pickers.ts` (two routes), `src/presets.ts` and `src/presets/odoo.json` (pinned copy, `sync-shared.mjs`), `README.md` (outbound hosts), `CHANGELOG.md`
- Test: `packages/connectors/test/unit/odoo.test.ts`, `test/unit/odoo-workerd.test.ts`, `packages/emdash-pro/test/forms.test.ts`, `test/pickers.test.ts`, `test/presets.test.ts`, `test/index.test.ts`

**Interfaces:**
- Consumes: Task 10 (cases, preset); W3's `openClient`; W1's `jsonlRecords`, `replay`.
- Produces:

```ts
export const odoo: Connector;   // kind "odoo"
export function odooApi(versionInfo: unknown): "json2" | "jsonrpc";  // throws BAD_CONFIG below 16
export function odooImageId(base: string, model: string, id: number, field: string, writeDate: string): Promise<string>;
export function absolutiseOdooHtml(html: string, base: string): string;
export function listOdooLanguages(input: PickerInputLike): Promise<PickerAnswer>;
export function listOdooWebsites(input: PickerInputLike): Promise<PickerAnswer>;
```

  `state` is `{ url, database, resource, lang, websiteId, count, updated, fullAt }`. `secretProblem` requires `apiKey`.

- [ ] **Step 1: Write the failing tests**

```ts
for (const name of odooCases) it(`replays odoo/${name}`, async () => {
  const r = replay(join(CASES_DIR, name));
  const outcome = await run(r.input);
  r.done();
  expect(outcome).toEqual(r.expected);
});
it("always adds is_published = true to the domain", async () => { /* every recorded search_read body */ });
it("image id changes when write_date changes and not otherwise", async () => { /* odooImageId */ });
it("absolutiseOdooHtml rewrites src=\"/ and href=\"/ but not src=\"//", () => { /* … */ });
it("never sends the API key in a URL", async () => { /* every recorded request */ });
it("runs in workerd", async () => { /* odoo-workerd.test.ts: json2-products */ });
```

  EmDash Pro: "the Workers entry registers odoo"; "the odoo form's suggest is key _id, referenceMatch key, html [website_description, description_ecommerce, content, description], translationOf _id"; "each odoo picker asks the licence gate first"; "the shipped odoo preset equals its pinned shared copy".
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.1 and §5.
- [ ] **Step 4:** Run the Pro DoD and `test:docker:api` with an `odoo:19` service added to `test/servers/api/compose.yaml` (pinned by digest; a seed that installs `website_sale`, `website_blog`, `website_event` and makes an API key). Expected: PASS, all Odoo cases.
- [ ] **Step 5:** Commit on `odoo-connector`; PR "Add the Odoo connector".

---

### Task 12: WordPress Pro: Odoo

**Files:** Create `src/Connectors/Odoo/OdooClient.php` (JSON-2 and JSON-RPC over `OpenHttp`), `OdooValues.php`, `OdooProvider.php`, `OdooStep.php`, `OdooPickers.php`; modify `src/Plugin.php` (register provider and routes behind the gate), `src/Presets/PresetRegistry.php`, `presets/odoo.json` (pinned), `tests/Fixtures/shared/` (re-pin), readme "Outbound hosts". Test `tests/Unit/Connectors/Odoo/OdooProviderTest.php` (every case, in steps of a 5 s budget), `OdooValuesTest.php`, `OdooPickersTest.php`, `tests/Unit/Presets/PresetRegistryTest.php`.

**Interfaces:**
- Consumes: Task 10; W1's `JsonlWriter`, `Backoff`, `StepClock`; W3's `OpenHttp`.
- Produces: `OdooProvider` (kind `odoo`); REST `flux-importer-pro/v1/odoo/languages`, `…/websites`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "the offset and the records written survive a step boundary"; "always adds is_published = true"; "image id changes only with write_date"; "the HTML URL rule matches the fixtures byte for byte"; "the picker routes need manage_options and the REST nonce".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.1 and W1 §7's step rules. JSON only: never XML-RPC.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `odoo-connector`; PR "Add the Odoo connector".

---

## Train 7C: Akeneo

### Task 13: Akeneo contract, recorded exchanges and preset

**Files (plugin repo):**
- Modify: `docs/shared/connectors.md` (§1 row; §2.5 secret names gain `clientSecret`; §2.22 Akeneo from appendix §4.2; §3.3 list; §4, §5 rows; §9 D60 (token per call, D5), D61 (root models with variant children))
- Create: `docs/shared/fixtures/connectors/akeneo/<case>/`, `docs/shared/presets/akeneo.json`, `docs/shared/fixtures/presets/akeneo-products.jsonl` + `.expected.json`
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (prefix `akeneo-`; `not-a-cms`), the regenerated `not-a-cms.expected.json`, the fixtures READMEs

**Interfaces:**
- Consumes: Task 5's `auth` key (text only; rebase onto it before merging).
- Produces:
  - **The cases** (`akeneo`): `token-then-products`, `token-refused`, `channel-locale-invalid`, `simple-products`, `models-with-variants`, `two-level-models`, `variant-model-filtered-out`, `search-after-paging`, `family-filter`, `enabled-only`, `disabled-included`, `values-locale-and-scope`, `values-null-fallback`, `select-labels-linked-data`, `price-and-metric`, `wysiwyg-textarea`, `media-attachments` (attachments with `auth: "source"`), `media-href-other-origin` (falls back to the built URL), `media-filename-from-code`, `categories`, `categories-labels`, `check-unchanged`, `check-changed-model`, `check-changed-product`, `full-due`, `forbidden-resource`, `unprocessable`, `rate-limited`, `guard-refused`, `redirect-refused`, `picker-channels`, `picker-locales`, `picker-families`, `download-headers-own-origin`, `download-headers-other-origin`.
  - `download-headers-*` cases are `{ config, secrets, origin, requests, expected: { authorization, expiresAt } | null }`.
  - **Recording.** From Akeneo PIM Community Edition in Docker (its official dev compose, pinned by digest, under `.superpowers/wt/`) with the icecat demo catalogue, a Connection created in the UI, then trimmed; secrets replaced by `test-akeneo-*`. Record F7 (inherited values) and F8 (download answers directly) in the PR.
  - **Preset:** appendix §7's `akeneo.json` row, `sources: ["akeneo"]`.

- [ ] **Step 1:** Write §2.22, including the value table quoted from Akeneo's attributes concept page (list the type names exactly as the CE recording gives them).
- [ ] **Step 2:** Record; compute attachment IDs once outside the repo.
- [ ] **Step 3:** Write the preset and sample; regenerate.
- [ ] **Step 4:** Run `--check` and the plugin DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `akeneo-contract`; PR "Add Akeneo to the shared contract".

---

### Task 14: Pro: Akeneo connector and its EmDash Pro wiring

**Files (Pro repo):**
- Create: `packages/connectors/src/api/akeneo.ts` (or `akeneo/` with `client.ts`, `values.ts`, `records.ts`)
- Modify: `packages/connectors/src/config.ts` (`"akeneo"`), `src/fields.ts` (`SECRET_NAMES` gains `clientSecret`), `src/api/index.ts`, `test/unit/replay.ts` (`GUARDED`), `packages/emdash-pro/src/index.ts`, `index.workerd.ts`, `forms.ts`, `pickers.ts` (three routes), `presets.ts`, `presets/akeneo.json`, `README.md`, `CHANGELOG.md`
- Test: `packages/connectors/test/unit/akeneo.test.ts`, `akeneo-workerd.test.ts`, `packages/emdash-pro/test/*`

**Interfaces:**
- Consumes: Task 13; Task 8 (`Connector.downloadHeaders`, `ConnectorDownloadHeadersInput`).
- Produces:

```ts
export const akeneo: Connector;   // kind "akeneo"; has downloadHeaders
export function akeneoToken(input: { base: string; clientId: string; username: string; clientSecret: string; password: string; fetch: GuardedFetch; now: () => number }): Promise<{ token: string; expiresAt: number }>;
export function akeneoValue(attribute: AkeneoAttribute, values: AkeneoValue[] | undefined, ctx: { locale: string; channel: string; base: string }): Promise<unknown>;
export function akeneoAttachmentId(base: string, code: string): Promise<string>;
export function listAkeneoChannels(input: PickerInputLike): Promise<PickerAnswer>;
export function listAkeneoLocales(input: PickerInputLike): Promise<PickerAnswer>;
export function listAkeneoFamilies(input: PickerInputLike): Promise<PickerAnswer>;
```

  `state` is `{ url, resource, channel, locale, family, enabledOnly, updated, fullAt }`. `secretProblem` requires `clientSecret` and `password`.

- [ ] **Step 1: Write the failing tests:** every case replayed; "requests one token per fetch and stores none" (state and output never contain it); "the token is withheld from quoted errors"; "downloadHeaders answers null for another origin"; "downloadHeaders asks the licence gate first" (through `providerFor`); "an exact locale and channel beat a null one"; "a variant whose model wasn't read is counted, not written"; "media attachments carry auth source and no token"; "runs in workerd". EmDash Pro: registration, form `suggest` (`translationOf: "_id"`), pickers gated, preset pinned, "clientSecret is a secret field".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.2.
- [ ] **Step 4:** Run the Pro DoD and `test:docker:api` with Akeneo CE added (or, if the CE stack is too heavy for the compose file, record why in the PR and rely on the recorded cases). Expected: PASS.
- [ ] **Step 5:** Commit on `akeneo-connector`; PR "Add the Akeneo connector".

---

### Task 15: WordPress Pro: Akeneo

**Files:** Create `src/Connectors/Akeneo/AkeneoClient.php`, `AkeneoToken.php`, `AkeneoValues.php`, `AkeneoProvider.php` (implements `SuppliesDownloadHeaders` with the `DownloadHeadersGate` trait), `AkeneoStep.php`, `AkeneoPickers.php`; modify `src/Plugin.php` (registers Akeneo only when `supportsDownloadHeaders()`), the secret-name list (`clientSecret`), `PresetRegistry.php`, `presets/akeneo.json`, `tests/Fixtures/shared/`, readme. Test `tests/Unit/Connectors/Akeneo/*Test.php`, `tests/Unit/PluginTest.php`.

**Interfaces:**
- Consumes: Task 13; Task 9 (`supportsDownloadHeaders`, `DownloadHeadersGate`); Task 7 (`SuppliesDownloadHeaders`).
- Produces: `AkeneoProvider` (kind `akeneo`); REST `flux-importer-pro/v1/akeneo/channels`, `…/locales`, `…/families`.

- [ ] **Step 1: Write the failing tests:** each case through steps (the token requested again in each step, never stored in the step's state); "downloadHeaders answers null for another origin"; "not registered with an older free plugin"; "the search_after cursor and the held models survive a step boundary" (models held in the step's temp file, not in memory across steps).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `akeneo-connector`; PR "Add the Akeneo connector".

---

## Train 7D: Webflow

### Task 16: Webflow contract, recorded exchanges and preset

**Files (plugin repo):** Modify `docs/shared/connectors.md` (§1 row; §2.23 from appendix §4.3; §3.3; §4, §5 rows; §9 D62 (paced 1 a second on every plan)); create `docs/shared/fixtures/connectors/webflow/<case>/`, `docs/shared/presets/webflow.json`, `docs/shared/fixtures/presets/webflow-items.jsonl` + `.expected.json`; modify `shared-fixtures.mjs` (prefix `webflow-`), `not-a-cms.expected.json`, fixtures READMEs.

**Interfaces:**
- Produces:
  - **The cases** (`webflow`): `live-items`, `staged-items`, `paging-offset`, `all-field-types`, `option-names`, `references`, `multi-image`, `rich-text`, `locale-id`, `eu-region`, `us-token-on-eu` (401), `total-absent-check`, `check-unchanged`, `check-changed`, `full-due`, `token-refused`, `collection-missing`, `bad-request`, `rate-limited`, `paced-one-per-second`, `picker-sites`, `picker-collections`, `picker-locales` (only if F9 confirms; else omitted).
  - **Written from the reference pages** cited in appendix §4.3 (doc-derived, as Wave 6's Contentful was); re-recorded from real responses when spike S3 or the article capture runs, with the token replaced by `test-webflow-token`.
  - **Preset:** appendix §7's `webflow.json` row, `sources: ["webflow"]`.

- [ ] **Step 1:** Read the Get Collection, List Items (staged), Get Site and List Sites reference pages; quote the field-type names and the locale field (F9) into §2.23.
- [ ] **Step 2:** Write the exchanges, the preset and the sample; regenerate.
- [ ] **Step 3:** Run `--check` and the plugin DoD. Expected: PASS.
- [ ] **Step 4:** Commit on `webflow-contract`; PR "Add Webflow to the shared contract".

---

### Task 17: Pro: Webflow connector and its EmDash Pro wiring

**Files (Pro repo):** Create `packages/connectors/src/api/webflow.ts`; modify `config.ts` (`"webflow"`), `api/index.ts`, `packages/emdash-pro/src/index.ts`, `index.workerd.ts`, `forms.ts`, `pickers.ts`, `presets.ts`, `presets/webflow.json`, `README.md`, `CHANGELOG.md`. Test `packages/connectors/test/unit/webflow.test.ts`, `webflow-workerd.test.ts`, `packages/emdash-pro/test/*`.

**Interfaces:**
- Consumes: Task 16; W1's `apiClient` with pinned hosts.
- Produces:

```ts
export const WEBFLOW_HOSTS = ["api.webflow.com", "api.eu.webflow.com"] as const;
export const WEBFLOW_MIN_GAP_MS = 1000;
export const WEBFLOW_TOTAL_MS = 240_000;
export const webflow: Connector;   // kind "webflow"; totalMs 240000
export function webflowValue(field: WebflowField, value: unknown): unknown;
export function listWebflowSites(input: PickerInputLike): Promise<PickerAnswer>;
export function listWebflowCollections(input: PickerInputLike): Promise<PickerAnswer>;
```

  `state` is `{ region, collection, items, locale, count, updated, fullAt }`. `secretProblem` requires `token`.

- [ ] **Step 1: Write the failing tests:** every case; "keeps at least 1,000 ms between requests" (fake clock); "an Option value becomes its name"; "never sends the token in a URL"; "runs in workerd". EmDash Pro: registration, form (no `translationOf` unless F10 is confirmed), pickers gated, preset pinned, `totalMs` honoured by `providerFor`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.3.
- [ ] **Step 4:** Run the Pro DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `webflow-connector`; PR "Add the Webflow connector".

---

### Task 18: WordPress Pro: Webflow

**Files:** Create `src/Connectors/Webflow/WebflowClient.php`, `WebflowValues.php`, `WebflowProvider.php`, `WebflowStep.php`, `WebflowPickers.php`; modify `Plugin.php`, `PresetRegistry.php`, `presets/webflow.json`, `tests/Fixtures/shared/`, readme. Test `tests/Unit/Connectors/Webflow/*Test.php`.

**Interfaces:**
- Consumes: Task 16; W1's `ApiHttp` + `HostGuard` (the two hosts), `JsonlWriter`, `Backoff`, `StepClock`.
- Produces: `WebflowProvider` (kind `webflow`); REST `flux-importer-pro/v1/webflow/sites`, `…/collections`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "the 1-second pacing carries across a step boundary through retryAt"; "the offset survives a step boundary".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `webflow-connector`; PR "Add the Webflow connector".

---

## Train 7E: Drupal

### Task 19: Drupal contract, recorded exchanges, preset and the Drupal 7 recipe

**Files (plugin repo):**
- Modify: `docs/shared/connectors.md` (§1 row; §2.24 from appendix §4.4; §3.3; §4, §5 rows; §9 D63 (paragraphs as objects, D8), D64 (image relationships included by default))
- Create: `docs/shared/fixtures/connectors/drupal/<case>/`, `docs/shared/presets/drupal.json`, `docs/shared/fixtures/presets/drupal-nodes.jsonl` + `.expected.json`
- Create: `docs/shared/sql-fixtures/drupal7.sql` (a `drupal7` database on the MySQL server: the tables `node`, `node_revision`, `field_data_body`, `field_data_field_tags`, `field_data_field_image`, `taxonomy_term_data`, `taxonomy_vocabulary`, `taxonomy_index`, `file_managed`, `url_alias`, `users`, with the columns Drupal 7.x's schema hooks define that the queries read, and seed rows: three articles, one unpublished, two tags, one image)
- Modify: `docs/shared/sql-fixtures/cases.json` (cases `drupal7: articles`, `drupal7: terms` with `"engine": "mysql"`, `"database": "drupal7"`), `README.md` (the `database` key's values, the new seed), `compose.yaml` (the MySQL service also loads `drupal7.sql`; MariaDB too), `check.mjs`
- Modify: `shared-fixtures.mjs` (prefix `drupal-`), `not-a-cms.expected.json`, fixtures READMEs

**Interfaces:**
- Consumes: Task 5's `auth` key (text only).
- Produces:
  - **The cases** (`drupal`): `nodes-basic`, `paging-next`, `next-other-origin-refused`, `short-pages` (fewer than 50 with a next link), `language-prefix`, `formatted-text-processed`, `formatted-text-summary`, `path-alias`, `images-included-by-default`, `include-given`, `media-image`, `private-file-auth-basic` (`auth: "source"`), `private-file-auth-none` (no `auth`), `relationship-names`, `relationship-not-included`, `paragraphs-objects`, `taxonomy-terms`, `media-entities`, `subdirectory-install`, `basic-auth`, `oauth-client-credentials`, `check-unchanged`, `check-changed`, `full-due`, `jsonapi-off`, `bundle-missing`, `bad-include`, `forbidden`, `guard-refused`, `redirect-refused`, `picker-bundles`, `download-headers-basic`, `download-headers-oauth`, `download-headers-none`, `download-headers-other-origin`.
  - **Recording.** From the official `drupal:11` Docker image (pinned by digest) with the standard profile, JSON:API and Basic Auth enabled, generated content (two languages, a private file field), under `.superpowers/wt/`; `simple_oauth` exchanges written from its docs and marked doc-derived. Record F11 in the PR.
  - **Preset:** appendix §7's `drupal.json` row, `sources: ["drupal"]`.

- [ ] **Step 1:** Write §2.24.
- [ ] **Step 2:** Record and trim; compute attachment IDs outside the repo.
- [ ] **Step 3:** Write `drupal7.sql` from Drupal 7's `node.install`, `field_sql_storage.module`, `taxonomy.install` and `system.install` (cite the Drupal 7.x file paths in the seed's header comment), and the two queries (appendix §4.4); run `node docs/shared/sql-fixtures/check.mjs --servers` against `compose.yaml` and paste the exact JSON Lines into `cases.json`.
- [ ] **Step 4:** Write the preset and sample; regenerate. Run `--check`, `check.mjs --servers` and the plugin DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `drupal-contract`; PR "Add Drupal to the shared contract".

---

### Task 20: Pro: Drupal connector and its EmDash Pro wiring

**Files (Pro repo):** Create `packages/connectors/src/api/drupal.ts` (or `drupal/`); modify `config.ts` (`"drupal"`), `api/index.ts`, `test/unit/replay.ts` (`GUARDED`), `packages/emdash-pro/src/index.ts`, `index.workerd.ts`, `forms.ts` (the `credential` field only when `auth` is `oauth`), `pickers.ts`, `presets.ts`, `presets/drupal.json`, `README.md`, `CHANGELOG.md`; `packages/connectors/test/docker/sql-servers.test.ts` (or `mysql.test.ts`) runs the `drupal7:*` cases. Test `packages/connectors/test/unit/drupal.test.ts`, `drupal-workerd.test.ts`, `packages/emdash-pro/test/*`.

**Interfaces:**
- Consumes: Task 19; Task 8 (`downloadHeaders`); Wave 5's token sources (`tokens.credential`).
- Produces:

```ts
export const drupal: Connector;   // kind "drupal"; has downloadHeaders
export function drupalRecord(resource: JsonApiResource, included: Map<string, JsonApiResource>, ctx: { base: string; auth: "none" | "basic" | "oauth" }): Promise<Record<string, unknown>>;
export function parseInclude(value: string): string[];   // BAD_CONFIG on a bad path
export function listDrupalBundles(input: PickerInputLike): Promise<PickerAnswer>;
```

  `state` is `{ url, entityType, bundle, language, include, auth, updated, fullAt }`.

- [ ] **Step 1: Write the failing tests:** every case; "a next link on another origin is CONNECT_FAILED"; "auth source only for private:// files and only with credentials"; "downloadHeaders: Basic for basic, Bearer from the token source for oauth, null for none and for another origin"; "the Basic value is withheld from quoted errors"; "runs in workerd". EmDash Pro: registration, form, picker gated, preset pinned. Docker: the `drupal7:*` cases pass on MySQL 8.4.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.4.
- [ ] **Step 4:** Run the Pro DoD, `test:docker` and `test:docker:api` (a `drupal:11` service with a seed, or the recorded cases if the seed can't be scripted: say which in the PR). Expected: PASS.
- [ ] **Step 5:** Commit on `drupal-connector`; PR "Add the Drupal connector".

---

### Task 21: WordPress Pro: Drupal

**Files:** Create `src/Connectors/Drupal/DrupalClient.php`, `DrupalRecords.php`, `DrupalProvider.php` (implements `SuppliesDownloadHeaders` with `DownloadHeadersGate`), `DrupalStep.php`, `DrupalPickers.php`; modify `Plugin.php` (registers Drupal only when `supportsDownloadHeaders()`), `PresetRegistry.php`, `presets/drupal.json`, `tests/Fixtures/shared/` (connectors and sql-fixtures), readme. Test `tests/Unit/Connectors/Drupal/*Test.php`; `tests/WordPress/SqlFixturesTest.php` (or the existing MySQL fixtures runner) gains the `drupal7:*` cases.

**Interfaces:**
- Consumes: Task 19; Tasks 7 and 9.
- Produces: `DrupalProvider` (kind `drupal`); REST `flux-importer-pro/v1/drupal/bundles`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "the next link survives a step boundary"; "downloadHeaders answers null for another origin"; "not registered with an older free plugin"; the `drupal7:*` cases through `mysqli`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `drupal-connector`; PR "Add the Drupal connector".

---

## Train 7F: HubSpot

### Task 22: HubSpot contract, recorded exchanges and preset

**Files (plugin repo):** Modify `docs/shared/connectors.md` (§1 row; §2.25 from appendix §4.5, with Task 2's page sizes; §3.3; §4, §5 rows; §9 D65 (v3 paths, D9), D66 (no CRM list-and-reuse, D11)); create `docs/shared/fixtures/connectors/hubspot/<case>/`, `docs/shared/presets/hubspot.json`, `docs/shared/fixtures/presets/hubspot-blog-posts.jsonl` + `.expected.json`; modify `shared-fixtures.mjs` (prefix `hubspot-`), `not-a-cms.expected.json`, fixtures READMEs.

**Interfaces:**
- Consumes: Task 2's notes (if done; otherwise the documented defaults).
- Produces:
  - **The cases** (`hubspot`): `blog-posts`, `blog-paging-after`, `authors-and-tags`, `no-author-email` (the authors answer has e-mails; the output has none), `featured-image`, `no-featured-image`, `translated-post`, `blog-check-unchanged`, `blog-check-changed`, `blog-full-due`, `hubdb-rows`, `hubdb-public-portal`, `hubdb-column-types`, `hubdb-paging`, `crm-products`, `crm-companies-properties`, `crm-custom-object`, `crm-paging`, `token-refused`, `scope-missing`, `tier-forbidden`, `table-missing`, `rate-limited`, `picker-tables`, `picker-object-types`.
  - **Written from the reference pages** cited in appendix §4.5 (doc-derived); re-recorded at article capture with a developer test account, token replaced by `test-hubspot-token`.
  - **Preset:** appendix §7's `hubspot.json` row, `sources: ["hubspot"]`.

- [ ] **Step 1:** Write §2.25; take the limits from Task 2 or the defaults; complete the HubDB column types from the reference (F14).
- [ ] **Step 2:** Write the exchanges, the preset and the sample; regenerate.
- [ ] **Step 3:** Run `--check` and the plugin DoD. Expected: PASS.
- [ ] **Step 4:** Commit on `hubspot-contract`; PR "Add HubSpot to the shared contract".

---

### Task 23: Pro: HubSpot connector and its EmDash Pro wiring

**Files (Pro repo):** Create `packages/connectors/src/api/hubspot.ts`; modify `config.ts` (`"hubspot"`), `api/index.ts`, `packages/emdash-pro/src/index.ts`, `index.workerd.ts`, `forms.ts` (fields shown per `mode`), `pickers.ts`, `presets.ts`, `presets/hubspot.json`, `README.md`, `CHANGELOG.md`. Test `packages/connectors/test/unit/hubspot.test.ts`, `hubspot-workerd.test.ts`, `packages/emdash-pro/test/*`.

**Interfaces:**
- Consumes: Task 22; W1's `apiClient`.
- Produces:

```ts
export const HUBSPOT_HOST = "api.hubapi.com";
export const HUBSPOT_BLOG_LIMIT: number;   // Task 22's value
export const HUBSPOT_HUBDB_LIMIT: number;
export const HUBSPOT_CRM_LIMIT: number;
export const hubspot: Connector;   // kind "hubspot"
export function listHubspotTables(input: PickerInputLike): Promise<PickerAnswer>;
export function listHubspotObjectTypes(input: PickerInputLike): Promise<PickerAnswer>;
```

  `state`: `blog` `{ mode, updated, fullAt }`; `hubdb` and `crm` `{ mode, table | objectType, properties }` (the output hash decides). `secretProblem` requires `token` except `hubdb` with `portalId`.

- [ ] **Step 1: Write the failing tests:** every case; "never writes an author e-mail"; "never writes authorName"; "hubdb with portalId sends no Authorization header"; "contacts isn't offered by the object-type picker"; "runs in workerd". EmDash Pro: registration, form (`translationOf: "translatedFromId"`), pickers gated, preset pinned.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.5.
- [ ] **Step 4:** Run the Pro DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `hubspot-connector`; PR "Add the HubSpot connector".

---

### Task 24: WordPress Pro: HubSpot

**Files:** Create `src/Connectors/HubSpot/HubSpotClient.php`, `HubSpotRecords.php`, `HubSpotProvider.php`, `HubSpotStep.php`, `HubSpotPickers.php`; modify `Plugin.php`, `PresetRegistry.php`, `presets/hubspot.json`, `tests/Fixtures/shared/`, readme. Test `tests/Unit/Connectors/HubSpot/*Test.php`.

**Interfaces:**
- Consumes: Task 22; W1's `ApiHttp` + `HostGuard`, `JsonlWriter`, `Backoff`.
- Produces: `HubSpotProvider` (kind `hubspot`); REST `flux-importer-pro/v1/hubspot/tables`, `…/object-types`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "the after cursor survives a step boundary"; "authors and tags are read once per fetch, kept in the step's temp file"; "never writes an author e-mail".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `hubspot-connector`; PR "Add the HubSpot connector".

---

## Train 7G: Oracle

### Task 25: Oracle contract and shared SQL fixtures

**Files (plugin repo):**
- Modify: `docs/shared/connectors.md` (§1 row "Oracle | oracle | direct (node-oracledb Thin) | Relay | Relay"; §2.26 from appendix §4.6; §3.2's type table gains Oracle; §4's watermark table gains the Oracle row (`SELECT COUNT(*), MAX("<watermark>"), SYS_EXTRACT_UTC(SYSTIMESTAMP) FROM (\n<query>\n) flux_watermark`, then `SELECT SYS_EXTRACT_UTC(SYSTIMESTAMP) FROM DUAL`); §8 Relay kinds; §9 D67 (Thin only, 12.1+), D68 (no `trustServerCertificate`, D12))
- Create: `docs/shared/sql-fixtures/oracle.sql` (user `flux` with tables `type_cases`, `strings`, `numbers`, `products`; reader `flux_reader` with `SELECT` only)
- Modify: `docs/shared/sql-fixtures/cases.json`, `values.json`, `watermark.json` (`engine: "oracle"`; `Engines<T>` gains `oracle`), `clock.json` (an Oracle tick case if the tick differs), `README.md`, `compose.yaml` (a `gvenzl/oracle-free` service pinned by digest, seeded with `oracle.sql`), `check.mjs`

**Interfaces:**
- Produces:
  - **cases.json** `oracle:` cases: one per row of appendix §4.6's type table (`NUMBER(10)`, `NUMBER(19)` beyond 2^53, `NUMBER(10,2)`, `NUMBER` without precision, `BINARY_FLOAT`, `BINARY_DOUBLE`, `BINARY_DOUBLE NaN` refused, `VARCHAR2` Unicode, `NVARCHAR2`, `CHAR` padding, `CLOB` over 32 KiB, `DATE`, `TIMESTAMP(9)` truncated, `TIMESTAMP WITH TIME ZONE`, `TIMESTAMP WITH LOCAL TIME ZONE`, `RAW`, `BLOB`, `ROWID`, `BOOLEAN`, `INTERVAL` refused, `JSON` refused), plus `upper-case keys`, `quoted alias keeps case`, `trailing semicolon refused`, `login refused` (`AUTH_FAILED`), `read-only transaction refuses DML`.
  - **watermark.json** gains `oracle` in each scenario whose type Oracle has (`TIMESTAMP(6)` for `sub-millisecond`, `DATE` for `date`).
  - Every expected byte is taken from `check.mjs --servers` against the Docker image, which runs node-oracledb Thin (installed in a scratch folder under `.superpowers/wt/`, never added to the plugin repo's dependencies).

- [ ] **Step 1:** Write §2.26 and the §3.2 and §4 rows. Quote the SET TRANSACTION and SELECT references (appendix §4.6) and node-oracledb's Thin/Thick appendix in §2.26.
- [ ] **Step 2:** Write `oracle.sql`; add the service to `compose.yaml`; extend `check.mjs` to run `engine: "oracle"` cases with node-oracledb from the scratch folder (a `--oracledb <path>` flag).
- [ ] **Step 3:** Run `check.mjs --servers`; paste the outputs; confirm F12 and F13 and record them in §2.26.
- [ ] **Step 4:** Run the plugin DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `oracle-contract`; PR "Add Oracle to the shared contract".

---

### Task 26: Pro: the Oracle engine, Relay and Docker tests

**Files (Pro repo):**
- Create: `packages/connectors/src/oracle.ts` (`createSqlConnector(oracleEngine)`), `src/sql/oracle-types.ts`
- Modify: `packages/connectors/src/config.ts` (`SocketConnectorKind` gains `"oracle"`), `src/sql/engine.ts` (`SqlKind` gains `"oracle"`), `src/index.ts` (`connectors.oracle`), `packages/connectors/package.json` (`oracledb` pinned, see Decisions), `packages/relay/src/config.ts` (accepts `oracle` through `SocketConnectorKind`), `packages/relay/package.json` and its image (`oracledb`), `packages/emdash-pro/src/index.ts` (Node entry registers `oracle`; `index.workerd.ts` doesn't), `src/forms.ts` (the Oracle form: "Service name" label, `port` 1521), `test/servers/compose.yaml` (`gvenzl/oracle-free`, same digest as Task 25), `packages/connectors/test/docker/sql-servers.test.ts` (runs the pinned `oracle:` cases), `test/fixtures/sql/` (re-pin at Task 25's commit), `README.md` files, `CHANGELOG.md`
- Test: `packages/connectors/test/unit/oracle-types.test.ts` (`values.json`), `test/unit/oracle.test.ts` (the SQL text and session order with a fake driver), `test/unit/config.test.ts`, `packages/relay/test/config.test.ts`, `packages/emdash-pro/test/index.test.ts`

**Interfaces:**
- Consumes: Task 25; `SqlEngine`, `createSqlConnector` (`sql/engine.ts`, `sql/connector.ts`).
- Produces:

```ts
export const oracleEngine: SqlEngine;   // kind "oracle"
export const oracle: Connector;         // kind "oracle", Node only
export function oracleJsonValue(column: OracleColumn, value: unknown): JsonValue;   // throws QUERY_FAILED naming the column
export function oracleWatermarkSql(query: string, watermark: string): string;
export const ORACLE_CLOCK_SQL = "SELECT SYS_EXTRACT_UTC(SYSTIMESTAMP) FROM DUAL";
```

- [ ] **Step 1: Write the failing tests:** every `values.json` `oracle` case; "the watermark SQL has no AS before flux_watermark and doubles a quote in the name"; "the session runs ALTER SESSION SET TIME_ZONE = 'UTC', then SET TRANSACTION READ ONLY, then the check, then the query, on one connection"; "callTimeout is the time left of the fetch"; "a trailing semicolon is BAD_CONFIG naming it"; "Relay accepts kind oracle"; "the Workers entry doesn't register oracle; the Node entry does"; "@fluximporter/connectors/api doesn't import oracledb" (the existing `api-entry.test.ts` import check). Docker: every `oracle:` case in `cases.json` and `watermark.json` byte for byte.
- [ ] **Step 2:** Run `pnpm --filter @fluximporter/connectors test`. Expected: FAIL.
- [ ] **Step 3:** EmDash on Workers and WordPress read Oracle through Relay's URL exactly as they read SQL Server today, so nothing else changes there. Check `oracledb`'s release dates (`npm view oracledb time --json`) and pin the newest at least 14 days old; if none newer than the workspace already allows, say so in the PR. Implement as appendix §4.6.
- [ ] **Step 4:** Run the Pro DoD and `test:docker`. Expected: PASS.
- [ ] **Step 5:** Commit on `oracle-connector`; PR "Add the Oracle connector".

---

### Task 27: WordPress Pro: Oracle through Relay

**Files:** Modify `src/Relay/RelaySetup.php` (the label at line 407 becomes "Database through Flux Relay (SQL Server, MySQL, PostgreSQL, Oracle)"; the help text near line 246 names Oracle and links the Oracle docs page), readme FAQ. Test `tests/Unit/Relay/RelaySetupTest.php`.

**Interfaces:**
- Consumes: Task 25 (the docs wording); Task 26 for the end-to-end check in Task 33.
- Produces: no new class. WordPress reads Oracle only through Relay, as SQL Server.

- [ ] **Step 1: Write the failing test:** "the Relay label and help name Oracle".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Edit the strings (translatable, text domain unchanged).
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `relay-oracle-wording`; PR "Name Oracle in the Flux Relay source".

---

## Train 7H: Cloud drives

### Task 28: Cloud drives contract and recorded exchanges

**Files (plugin repo):** Modify `docs/shared/connectors.md` (§1 rows; §2.27 Google Drive, §2.28 Dropbox, §2.29 OneDrive from appendix §4.7; §2.6 the Google scope becomes per connector and the token cache keys by scope; §3.1's list of file connectors; §4, §5 rows; §9 D69 (listed size as the known length), D70 (Drive redirect followed once without the token), D71 (OneDrive app-only allowed)); create `docs/shared/fixtures/connectors/google-drive/<case>/`, `dropbox/<case>/`, `onedrive/<case>/` (`exchange.json`, `object.bin` where a case downloads, `expected.json`); modify fixtures READMEs.

**Interfaces:**
- Consumes: Task 1's notes (if done).
- Produces:
  - **The cases** (each folder): `file-by-id` or `file-by-path`, `folder-glob-newest`, `no-match`, `paging`, `unchanged-no-download`, `changed-downloads`, `too-large-listed`, `length-mismatch`, `short-body`, `no-content-length-counted`, `token-refused`, `forbidden`, `not-found`, `rate-limited`, `picker-folders`. Plus Drive: `native-sheet-refused`, `native-doc-refused`, `shared-drive`, `redirect-once-no-token`, `redirect-twice-refused`, `scope-drive-readonly`, `token-cache-by-scope`; Dropbox: `continue-cursor`, `non-ascii-path-escaped`, `path-not-found-409`, `other-409-quoted`, `token-refreshed-once`; OneDrive: `me-drive-code`, `drive-id-app-only`, `drive-me-with-app-only-refused`, `download-url-no-token`, `next-link-other-host-refused`, `path-segments-encoded`.
  - **Written from the reference pages** cited in appendix §4.7 (doc-derived); Drive's `redirect-once-no-token` follows Task 1's answer when known; re-recorded at article capture.

- [ ] **Step 1:** Write §2.27-§2.29. Quote Dropbox's `list_folder` rule for naming the top folder (appendix §4.7) and Microsoft's `downloadUrl` lifetime from the Graph page.
- [ ] **Step 2:** Write the exchanges and bodies; tokens are `test-*-token`.
- [ ] **Step 3:** Run `--check` and the plugin DoD. Expected: PASS.
- [ ] **Step 4:** Commit on `cloud-drives-contract`; PR "Add Google Drive, Dropbox and OneDrive to the shared contract".

---

### Task 29: Pro: Google Drive

**Files (Pro repo):** Create `packages/connectors/src/api/google-drive.ts`; modify `src/api/google-auth.ts` (`accessToken(key, client, now, cache, scope)`; cache key `key id + scope`; Sheets passes its existing scope), `config.ts` (`"google-drive"`), `api/index.ts`, `packages/emdash-pro/src/index.ts`, `index.workerd.ts`, `forms.ts`, `pickers.ts`, `README.md`, `CHANGELOG.md`. Test `packages/connectors/test/unit/google-drive.test.ts`, `google-drive-workerd.test.ts`, `test/unit/google-auth.test.ts`, `test/unit/google-sheets.test.ts` (unchanged cases still pass), `packages/emdash-pro/test/*`.

**Interfaces:**
- Consumes: Task 28; `files.ts`, `glob.ts`, `google-auth.ts`.
- Produces:

```ts
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
export const googleDrive: Connector;   // kind "google-drive"; streamsWithKnownLength: true
export function driveFileId(value: string): string;   // an ID or a /file/d/<id> or /folders/<id> URL; BAD_CONFIG otherwise
export function listDriveFolders(input: PickerInputLike): Promise<PickerAnswer>;
```

- [ ] **Step 1: Write the failing tests:** every case; "a Sheets token is never used for Drive, nor the reverse"; "the redirect target gets no Authorization header"; "a folder ID with a quote is BAD_CONFIG before any request"; "streams exactly the listed size"; "runs in workerd". EmDash Pro: registration, form, picker gated, `providerFor` keeps the full `maxBytes` on Workers.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.7.
- [ ] **Step 4:** Run the Pro DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `google-drive-connector`; PR "Add the Google Drive connector".

---

### Task 30: Pro: Dropbox and OneDrive

**Files (Pro repo):** Create `packages/connectors/src/api/dropbox.ts`, `onedrive.ts`; modify `config.ts` (`"dropbox"`, `"onedrive"`), `api/index.ts`, `packages/emdash-pro/src/index.ts`, `index.workerd.ts`, `forms.ts` (each with a `credential` field; the help gives the exact authorise and token URLs and scopes of appendix §4.7), `pickers.ts`, `README.md`, `CHANGELOG.md`. Test `packages/connectors/test/unit/dropbox.test.ts`, `onedrive.test.ts`, their `-workerd` tests, `packages/emdash-pro/test/*`.

**Interfaces:**
- Consumes: Task 28; Wave 5's token sources (`tokens.credential.get()`, `.invalidate()`, `.kind`).
- Produces:

```ts
export const DROPBOX_HOSTS = ["api.dropboxapi.com", "content.dropboxapi.com"] as const;
export const dropbox: Connector;    // kind "dropbox"; streamsWithKnownLength: true
export function dropboxApiArg(value: unknown): string;   // JSON with every character above U+007E as \uXXXX
export const GRAPH_HOST = "graph.microsoft.com";
export const onedrive: Connector;   // kind "onedrive"; streamsWithKnownLength: true
export function listDropboxFolders(input: PickerInputLike): Promise<PickerAnswer>;
export function listOneDriveFolders(input: PickerInputLike): Promise<PickerAnswer>;
```

- [ ] **Step 1: Write the failing tests:** every case of both; "dropboxApiArg escapes é and emoji as \\uXXXX"; "a 401 invalidates the token source once, then AUTH_FAILED"; "OneDrive's downloadUrl gets no Authorization header and goes through the guarded fetch"; "drive me with an oauth2-client credential is BAD_CONFIG"; "runs in workerd". EmDash Pro: registration, forms, pickers gated.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the Pro DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `dropbox-onedrive-connectors`; PR "Add the Dropbox and OneDrive connectors".

---

### Task 31: WordPress Pro: Google Drive

**Files:** Create `src/Connectors/GoogleDrive/DriveClient.php`, `DriveProvider.php`, `DriveStep.php` (resumable as `S3Step`), `DrivePickers.php`; modify `src/Connectors/Google/GoogleAuth.php` (scope parameter; cache keyed by scope), `Plugin.php`, `tests/Fixtures/shared/`, readme. Test `tests/Unit/Connectors/GoogleDrive/*Test.php`, `tests/Unit/Connectors/Google/GoogleAuthTest.php`.

**Interfaces:**
- Consumes: Task 28; `S3Step`'s resume rules; `GoogleAuth`; `OpenHttp` for the redirect target.
- Produces: `DriveProvider` (kind `google-drive`); REST `flux-importer-pro/v1/google-drive/folders`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "resumes with Range after a step boundary"; "range-ignored-restarts" (a `200` to a ranged request restarts from 0); "a 206 with another Content-Range is CONNECT_FAILED"; "the redirect target gets no Authorization header"; "a Sheets token is never used for Drive".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `google-drive-connector`; PR "Add the Google Drive connector".

---

### Task 32: WordPress Pro: Dropbox and OneDrive

**Files:** Create `src/Connectors/Dropbox/DropboxClient.php`, `DropboxProvider.php`, `DropboxStep.php`, `DropboxPickers.php`, `src/Connectors/OneDrive/OneDriveClient.php`, `OneDriveProvider.php`, `OneDriveStep.php`, `OneDrivePickers.php`; modify `Plugin.php`, `tests/Fixtures/shared/`, readme. Test `tests/Unit/Connectors/Dropbox/*Test.php`, `tests/Unit/Connectors/OneDrive/*Test.php`.

**Interfaces:**
- Consumes: Task 28; WordPress Pro's OAuth token sources (`src/OAuth/`); `S3Step`'s resume rules.
- Produces: `DropboxProvider` (kind `dropbox`), `OneDriveProvider` (kind `onedrive`); REST `…/dropbox/folders`, `…/onedrive/folders`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "range-ignored-restarts" for both; "OneDrive re-reads the item each step for a fresh downloadUrl"; "etag-changed-restarts-once, then CONNECT_FAILED on a second change"; "Dropbox-API-Arg escapes non-ASCII" (`json_encode` with no `JSON_UNESCAPED_UNICODE`, and `/` unescaped: compare with the TypeScript output byte for byte).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `dropbox-onedrive-connectors`; PR "Add the Dropbox and OneDrive connectors".

---

### Task 33: Release prep (once per release group)

Run once for R1 (Odoo, Webflow, HubSpot, Oracle, drives: Pro and WordPress Pro only, no core change) and once for R2 (the core piece, Akeneo, Drupal: core, WordPress free, Pro, WordPress Pro). The owner may merge the groups or release train by train (§14 question 4); the steps are the same for any grouping.

**Files:**
- Plugin repo (R2 only): `packages/emdash/package.json`, `src/meta.ts`, `tests/unit/definition.test.ts` → the next minor; first-release rows in `connectors.md` and `template-format.md`.
- WordPress free (R2 only): `fluximporter.php`, `readme.txt` → the next minor.
- Pro: `packages/emdash-pro/package.json` (version; R2: the core range), `CHANGELOG.md`, the tarball under `releases/`; Relay's version and image (R1, for Oracle).
- WordPress Pro: `flux-importer-pro.php`, changelog → the next minor; R2: the minimum free version.
- Site:
  - docs pages (appendix §12) for the group's integrations: `src/content/docs/emdash/pro/<slug>.md` and `wordpress/pro/<slug>.md` for `odoo`, `webflow`, `hubspot`, `oracle`, `google-drive`, `dropbox`, `onedrive` (R1) and `akeneo`, `drupal`, `drupal-7` (R2); Oracle's WordPress page is about Relay;
  - the template-format reference documents `auth` and `data-flux-attachment-auth` (R2);
  - `src/content/docs/emdash/pro/relay.md` and its WordPress twin name Oracle (R1);
  - `src/data/integrations.ts` flips the group's rows to `Available` at release.

**Interfaces:**
- Consumes: every task of the group merged.

- [ ] **Step 1:** Run the shared-fixture parity check from one plugin commit: `--check`, `check.mjs --servers`; WordPress free `composer test` (R2), Pro `pnpm test` and `test:docker`, WordPress Pro `composer test`, each with `SOURCE` equal to that commit. Expected: all PASS. Any failure holds back both platforms.
- [ ] **Step 2:** Run every repo's DoD, plus `pnpm test:integration` and `pnpm test:cf` (R2), and `test:docker:api` (Pro).
- [ ] **Step 3:** Import end to end on both platforms from local emulators, with the preset applied, a real import, and a re-run showing `unchanged`: Odoo 19 (R1), Oracle Free through a local Relay on WordPress and on EmDash on Workers, and directly on EmDash on Node (R1); Akeneo CE with images downloaded through `downloadHeaders` (R2: check the media library has the images and that no log line, journal row or media map row holds the token); Drupal 11 with a private image (R2). Webflow, HubSpot and the drives replay their recorded cases only, unless their capture accounts already exist.
- [ ] **Step 4:** Write any fact still unconfirmed (appendix §10) into the release notes, the changelogs and the docs pages, as Wave 6 did.
- [ ] **Step 5:** Open the version and docs PRs: "Release <version>" on the plugin and WordPress free (R2), "Release Flux Importer Pro <version> for EmDash", "Release Flux Importer Pro <version> for WordPress", and "Document the <group's integrations>" on the site. Merge the docs PR only when the release is live.
- [ ] **Step 6:** Ask the owner for the go on each publish and tag, and publish nothing without it. After the go: the core tag (R2; npm via `release.yml`), the Pro release, Relay's image (R1), both WordPress releases, then the site's `sync-version.yml`.

---

### Tasks 34-51: Articles (gated: start only when the release that ships the integration is live)

Each article is its own task and PR on the site repo; all can run in parallel. Each follows the same steps:

- [ ] **Step 1:** Ask the parent agent for the capture account in the table (owner ruling: accounts are asked for at article time). Docker sources need none.
- [ ] **Step 2:** Run the keyword check (`.superpowers/sdd/articles/2026-12-09-site-articles-design.md`). It picks the title, slug and angle, not whether the page exists.
- [ ] **Step 3:** Capture from a real import. Screenshots at 1280 wide in the existing style; two or three animations with W1 Task 19's `tools/animations`, each at most 1,048,576 bytes, with a poster. If this capture is the first live run of a connector whose cases are doc-derived (Webflow, HubSpot, drives), compare the live answers with the recorded cases; a difference opens a contract fix PR (and the re-pin PRs) before the article publishes.
- [ ] **Step 4:** Write it per the guides design: what the free plugin already does first, then what Pro adds; `GuideCTA placement="top" integration="<slug>"` and an end `GuideCTA`; links to the docs page, `/pricing/` and the other platform's article. HubSpot articles say "publish", "sync" or "move", never "replace".
- [ ] **Step 5:** Run the site DoD and check the page's weight against an existing guide. The owner requests indexing in Search Console after deploy.

| Task | File under `src/content/docs/guides/` (the keyword check may rename) | Capture source (what the owner provides) | PR |
| --- | --- | --- | --- |
| 34 | `import-odoo-into-emdash.mdx` | Docker Odoo 19 with demo data (nothing) | "Add the Odoo guide for EmDash" |
| 35 | `import-odoo-into-wordpress.mdx` | the same | "Add the Odoo guide for WordPress" |
| 36 | `import-akeneo-into-emdash.mdx` | Docker Akeneo CE, icecat catalogue (nothing) | "Add the Akeneo guide for EmDash" |
| 37 | `import-akeneo-into-wordpress.mdx` | the same | "Add the Akeneo guide for WordPress" |
| 38 | `migrate-webflow-to-emdash.mdx` | the owner's Webflow site and site token | "Add the Webflow migration guide for EmDash" |
| 39 | `migrate-webflow-to-wordpress.mdx` | the same | "Add the Webflow migration guide for WordPress" |
| 40 | `migrate-drupal-to-emdash.mdx` (with the Drupal 7 recipe) | Docker Drupal 11 and the Drupal 7 fixture database (nothing) | "Add the Drupal migration guide for EmDash" |
| 41 | `migrate-drupal-to-wordpress.mdx` | the same | "Add the Drupal migration guide for WordPress" |
| 42 | `move-hubspot-blog-to-emdash.mdx` | a HubSpot developer test account and a service key | "Add the HubSpot guide for EmDash" |
| 43 | `move-hubspot-blog-to-wordpress.mdx` | the same | "Add the HubSpot guide for WordPress" |
| 44 | `import-oracle-into-emdash.mdx` | Docker Oracle Free and a local Relay (nothing) | "Add the Oracle guide for EmDash" |
| 45 | `import-oracle-into-wordpress.mdx` | the same | "Add the Oracle guide for WordPress" |
| 46 | `import-google-drive-into-emdash.mdx` | the existing Google Cloud service account and a shared Drive folder | "Add the Google Drive guide for EmDash" |
| 47 | `import-google-drive-into-wordpress.mdx` | the same | "Add the Google Drive guide for WordPress" |
| 48 | `import-dropbox-into-emdash.mdx` | a free Dropbox account and an App Console app | "Add the Dropbox guide for EmDash" |
| 49 | `import-dropbox-into-wordpress.mdx` | the same | "Add the Dropbox guide for WordPress" |
| 50 | `import-onedrive-into-emdash.mdx` | a personal Microsoft account and an Entra app registration | "Add the OneDrive guide for EmDash" |
| 51 | `import-onedrive-into-wordpress.mdx` | the same | "Add the OneDrive guide for WordPress" |

Assets go under `src/assets/guides/<slug>/`. Each task links its integration card to the article (the second of each pair links both; the three drive pairs link from the `cloud-drives` card).

---

## Open questions for the owner

The appendix's §14 list, repeated. Most important first; each has the default the builder takes without an answer.

1. **The two live spikes** (S1 Drive with the existing service account; S3 Webflow with a Webflow account). *Default:* yes for S1; S3 waits for the Webflow account at article time, and Webflow ships without a `translationOf` hint.
2. **The WordPress transport (D2) and the redirect rule (D3).** *Default:* keep WordPress's guarded transport (no `wp_safe_remote_get`); follow guarded redirects and drop the header at the first other origin.
3. **A paid Webflow site plan** for the capture, only if S3 finds Starter refused. *Default:* ask then.
4. **Release grouping.** *Default:* R1 (Odoo, Webflow, HubSpot, Oracle, drives) as a Pro minor, R2 (core piece, Akeneo, Drupal) as a core minor plus a Pro minor. Each publish waits for the owner's go.
5. **Webflow's terms.** *Default:* no confirmation asked; the customer's own site token, angle "move your Webflow CMS content".
6. **The oracledb pin date.** *Default:* the newest release at least 14 days old when Task 26 runs; no exemption.
7. **Odoo versions.** *Default:* promise 17 and later; 16 works untested.
8. **Oracle Thin limits** (12.1 and later; no native network encryption, so TCPS or clear text). *Default:* accept and document.
9. **Microsoft tenant consent.** *Default:* the OneDrive docs cover delegated `Files.Read` (no admin consent) first and app-only `Files.Read.All` (admin consent) second.
10. **Capture accounts at article time:** a Webflow account, a HubSpot developer test account, a free Dropbox account, a Microsoft account with an Entra app, and the existing Google Cloud project. Odoo, Akeneo, Drupal and Oracle run in Docker.
11. **D1-D13.** *Default:* accepted as recommended.

---

## Self-review notes

- **Spec coverage.**
  - §1, §2: Global Constraints, Decisions.
  - §3 (shared piece): Tasks 5-9; §3.7 release gate: Tasks 8, 9, 15, 21, 33.
  - §4.1 Odoo: Tasks 10-12. §4.2 Akeneo: Tasks 13-15. §4.3 Webflow: Tasks 16-18 (and 3). §4.4 Drupal and Drupal 7: Tasks 19-21. §4.5 HubSpot: Tasks 22-24 (and 2). §4.6 Oracle: Tasks 25-27. §4.7 drives: Tasks 28-32 (and 1).
  - §5 change detection and §6 limits: each contract task's §4 and §5 rows; each connector's `check-*` cases.
  - §7 presets: Tasks 10, 13, 16, 19, 22 (files and fixtures), 11, 12, 14, 15, 17, 18, 20, 21, 23, 24 (shipping).
  - §8 hosts and §9 secrets: Global Constraints; each Pro and WordPress Pro task's README and readme; Task 14 (`clientSecret`).
  - §10 facts: Tasks 1-3 (spikes), contract tasks (F5, F7-F9, F11-F14), Task 33 Step 4.
  - §11 deviations: owner review; D numbers in each contract task.
  - §12 site: Task 4 (Planned), Task 33 (docs, Available). §13 articles: Tasks 34-51. §14: open questions.
- **Builder check** (read as someone who knows neither the code nor the research): every task names its repo, files, the names it consumes and produces, its test names, its branch and its PR title; every provider fact links to the appendix section that cites its source; every open fact names its fallback; numbering is fixed so parallel trains don't collide; the Pro base branch (`emdash-pro-wave-6` not yet in `main`) is called out. Gaps fixed while checking: the WordPress Pro feature check got its own task (9) so Tasks 15 and 21 don't each invent one; Task 5's `media-cases` regeneration moved to Task 6, because the generator can't write `auth` before the core keeps it; the Drupal 7 fixtures moved into `docs/shared/sql-fixtures/` so `check.mjs` and both platforms' SQL runners already reach them; the Google token cache keyed by scope is in both Task 29 and Task 31.
- **Names used across tasks** are those of the Interfaces blocks: `DownloadHeadersInput`, `DownloadHeaders`, `downloadHeaders`, `batchAuthoriser`, `DownloadAuthoriser`, `MAX_HEADER_CALLS`, `wellFormedHeader`, `SuppliesDownloadHeaders`, `ConnectorDownloadHeadersInput`, `supportsDownloadHeaders`, `DownloadHeadersGate`, `odoo`, `odooApi`, `odooImageId`, `absolutiseOdooHtml`, `akeneo`, `akeneoToken`, `akeneoValue`, `akeneoAttachmentId`, `webflow`, `WEBFLOW_HOSTS`, `WEBFLOW_MIN_GAP_MS`, `drupal`, `drupalRecord`, `parseInclude`, `hubspot`, `HUBSPOT_BLOG_LIMIT`, `oracleEngine`, `oracle`, `oracleJsonValue`, `oracleWatermarkSql`, `ORACLE_CLOCK_SQL`, `googleDrive`, `DRIVE_SCOPE`, `driveFileId`, `dropbox`, `dropboxApiArg`, `onedrive`, `GRAPH_HOST`.
- **Task count:** 51.

| Train | Tasks | Count |
| --- | --- | --- |
| G0 (spikes, site) | 1-4 | 4 |
| 7A authenticated media | 5-9 | 5 |
| 7B Odoo | 10-12 | 3 |
| 7C Akeneo | 13-15 | 3 |
| 7D Webflow | 16-18 | 3 |
| 7E Drupal | 19-21 | 3 |
| 7F HubSpot | 22-24 | 3 |
| 7G Oracle | 25-27 | 3 |
| 7H cloud drives | 28-32 | 5 |
| Release prep | 33 (run once per release group) | 1 |
| Articles | 34-51 | 18 |
