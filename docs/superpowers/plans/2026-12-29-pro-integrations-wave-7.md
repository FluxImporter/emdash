# Pro integrations, Wave 7 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. See "Order and parallel work" for which tasks may run at the same time. Each task stands alone: its Interfaces block names everything it uses from other tasks.

**Goal:** Give both free cores authenticated media downloads, then ship Odoo, Akeneo, Webflow, Drupal, HubSpot (blog, HubDB, CRM objects), Oracle and three cloud drives (Google Drive, Dropbox, OneDrive) in Flux Importer Pro on EmDash and WordPress, with five presets, their docs and eighteen articles.

**Architecture:** One shared-contract task per train, then the platforms in parallel. Train 7A adds an optional provider hook, `downloadHeaders`, to both free cores: for media marked `auth: "source"` the core asks the source's provider for an `Authorization` header once per origin per batch, sends it to that origin only, and never stores it. Trains 7B-7F add five API connectors that write Wave 1's API records (Akeneo and Drupal also implement the hook). Train 7G adds an Oracle engine to the SQL connector (node-oracledb Thin on Node; Relay on Workers and WordPress). Train 7H adds three file connectors shaped like S3. Every Pro connector refuses to run without a licence.

**Tech Stack:** Plugin repo: TypeScript 5.9 strict ESM, Vitest 4.1, Biome 2, EmDash 1.7+, pnpm 10.18. Pro repo: the same toolchain; WebCrypto and `fetch` only in `@fluximporter/connectors/api`; `oracledb` (Thin) in the Node entry, EmDash Pro's dependencies and Relay only. WordPress: PHP 8.1, WordPress 6.5+, PHPUnit, PHPCS, PHPStan, `@wordpress/scripts` (Jest). Site: Astro 7.3.7 + Starlight, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` (the appendix; "§" below means its sections). It is bound by `docs/superpowers/specs/2026-12-22-pro-integrations-design.md` ("Calls made for the builder") and builds on the Wave 1, 3, 5 and 6 appendices and plans ("W1 Task" and so on). Contracts: `docs/shared/connectors.md`, `docs/shared/template-format.md`, `docs/shared/presets/README.md`, `docs/shared/fixtures/README.md`, `docs/shared/sql-fixtures/README.md`. Scope and decisions: the owner's rulings in `.superpowers/sdd/integrations/wave-7/progress.md`; the review this revision answers: `plan-review.md` in the same folder.

## Global Constraints

- **Repos and paths:**
  - plugin `FluxImporter/emdash` at `/home/dan/Code/misc/emdash-fluximporter` (the core is `packages/emdash`);
  - Pro `FluxImporter/pro` at `/home/dan/Code/misc/flux-pro` (`packages/connectors`, `packages/emdash-pro`, `packages/relay`);
  - WordPress free `FluxImporter/wordpress` at `/home/dan/Code/misc/fluximporter`;
  - WordPress Pro `FluxImporter/fluximporter-pro` at `/home/dan/Code/misc/fluximporter-pro`;
  - site `FluxImporter/fluximporter-site` at `/home/dan/Code/misc/fluximporter-site`.
- **Pro branches (owner ruling, 2026-12-29).** On 2026-12-29 Pro's `origin/main` is still at #54, and Wave 6 lives on `origin/emdash-pro-wave-6` (at #60), whose EmDash Pro already needs the unreleased core `~0.12.0`. So:
  - before the first Pro task, cut **`emdash-pro-wave-7`** from `origin/emdash-pro-wave-6` and push it;
  - every R1 Pro task (Tasks 11, 17, 23, 26, 29, 30) branches from `emdash-pro-wave-7`, opens its PR **against `emdash-pro-wave-7`**, and runs its DoD there;
  - cut **`emdash-pro-wave-7-r2`** from `emdash-pro-wave-7` for the R2 Pro tasks (Tasks 8, 14, 20): each branches from it and opens its PR **against `emdash-pro-wave-7-r2`**. This keeps the new core range (Task 8) and Akeneo and Drupal out of an R1 release (§3.7). After R1 is cut, `emdash-pro-wave-7-r2` merges into `emdash-pro-wave-7`;
  - when a release lands Wave 6 on Pro's `main`, rebase `emdash-pro-wave-7` (and `-r2`) onto `main` and point the open PRs at `main`. Task 33 cuts a Pro release only after Wave 6's own release;
  - each Pro task's Step 5 names its base and PR target.

  The plugin repo, both WordPress repos and the site branch from `main` and open PRs against `main`, as usual. WordPress Pro's Wave 6 is already on `main`.
- **Dependencies on earlier waves.** Wave 7 code starts only once these are in place:
  - Wave 6 on the plugin repo, both WordPress repos and the site (`main`), and on Pro's `emdash-pro-wave-6` (above);
  - Wave 5's OAuth credentials (`oauth2-client`, `oauth2-code`, the `generic` profile, token sources), which Dropbox, OneDrive and Drupal's optional OAuth use;
  - W1's API records, attachment objects, choice fields, pickers and presets; W3's guarded fetch (`openClient` / `OpenHttp`) and attachment refresh; Wave 6's metadata keys, `suggest.translationOf` and preset `sources`.
- **Git.** Every change lands through a branch and a PR (into `main`, or into the Pro branches above). Branch names describe the work, with no `claude`, AI, bot or model names. Commits, PR titles and PR bodies carry no AI attribution (no `Co-Authored-By`, no "Generated with"). Stage files by name, never `git commit -a`. Worktrees and scratch go under `.superpowers/wt/`. `cat` is aliased to `cat -n`: write files with the editor tools, never heredocs. Git goes over Windows `ssh.exe`.
- "Every integration ships on EmDash and WordPress in the same release wave, under the same shared contract." "A wave releases only when both platforms pass the same fixtures. A slip on one platform holds back the other." Wave 7 has two release groups (decided, §14); within a group the rule holds.
- "No free feature is taken away." "Free imports behave the same with or without Pro." No free source writes `auth`; with no provider hook every download is as today (Task 5's `no-hook` and `upload-job` cases).
- "Each connector refuses to run without an active licence." This includes every picker route and every `downloadHeaders` call.
- "Nothing upstream deletes anything by default." Presets never set `rules.missing`.
- "Automated tests use recorded API responses and fixtures, never live accounts." Docker images (Odoo, Drupal, Oracle Database Free, MySQL) are emulators, not accounts; Akeneo CE is recorded once and replayed (Task 13). The live spikes S1 and S3 run at article capture (owner ruling, 2026-12-29), and **no train or release waits for them**.
- "Each npm publish, tag and live licence-service release still waits for the owner's go."
- **The product name is "Flux Importer Pro"**, never "Flux Pro".
- **Provider facts.** Cite the appendix, the research (`research-*.md` in the wave-7 folder), the spike notes (`spike-s2-hubspot.md`) or the official page. Never guess an endpoint, a field or a limit: a fact the contract task can't confirm from the reference or a Docker recording goes into its PR description as unconfirmed, with the appendix §10 fallback.
- **Dependencies.** One new runtime dependency in the whole wave: `oracledb` (Task 26), in `@fluximporter/connectors`' Node entry, EmDash Pro's runtime dependencies and Relay, imported lazily. Every new dependency, runtime or dev, is at least 14 days old (`minimumReleaseAge: 20160`); no new `minimumReleaseAgeExclude` entry. Docker images are pinned by digest, as `docs/shared/sql-fixtures/compose.yaml` does.
- **Workers.** The API and drive connectors run on EmDash on Workers: at most 50 subrequests per fetch on Workers Free, 10,000 on Paid; `providerFor` caps `maxBytes` at `bufferBytes` unless the connector declares `streamsWithKnownLength` (the three drives do). Each connector's `-workerd` test replays its largest case and asserts the request count matches §6's formula.
- **Secrets** are write-only and never in a URL, a log, an error message, the journal, the media map, a route answer or the browser. Quoted upstream text goes through `quoteSafely`, cut to 500 characters; the Akeneo token, Drupal's Basic value and every `downloadHeaders` answer join the withheld secrets. Odoo, Akeneo, and Drupal with credentials refuse an `http` base URL outside development (§4).
- **Upstream HTML**, and every other upstream string value the API connectors write into a record (recursively through arrays and objects, since any field may be mapped as HTML), has every `data-flux-*` attribute name neutralised, not removed (§4): `html.replace(/(?<=[\t\n\f\r /"'])(data-flux)-/gi, "$1&#45;")` in JavaScript, `preg_replace('/(?<=[\t\n\f\r \/"\'])(data-flux)-/i', '$1&#45;', $html)` in PHP, and nothing else (no tokeniser). Pro's `stripFluxAttributes` (`packages/connectors/src/api/html-attributes.ts`) and WordPress Pro's `HtmlAttributes::strip()` (`src/Connectors/Api/HtmlAttributes.php`) are these one-liners, created by Tasks 11 and 12, each as the **first PR** of its task ("Strip Flux attributes from upstream HTML"), pinned by `docs/shared/fixtures/connectors/html-attributes.json` (Task 10) and by a parser test. Tasks 14, 15, 17, 18, 20, 21, 23 and 24 use them and start their HTML work after that PR merges.
- **Limits and codes.** Connect 15 s per request; total 120 s per fetch (Webflow 240 s); the site's size limit. Codes: `BAD_CONFIG`, `CONNECT_FAILED`, `AUTH_FAILED`, `NOT_FOUND`, `TOO_LARGE`, `TIMEOUT`, `RATE_LIMITED`, `QUERY_FAILED` (Oracle).
- **Hosts.** Webflow, HubSpot, Google, Dropbox and Microsoft Graph hosts are pinned (§8). The Odoo, Akeneo and Drupal base URLs, Drive redirect targets and OneDrive download URLs go only through the core's guard: public addresses, private in development, never a redirect followed by a connector (a `3xx` names its target, cut to a base URL without query or fragment).
- **EmDash code.** Check `emdash-docs` `search_docs` before using an EmDash API. TypeScript strict, ESM, `import type`, `.js` extensions on internal imports. Node ≥ 22.16 via `source ~/.nvm/nvm.sh && nvm use >/dev/null &&`.
- "A changed fixture is a contract change": a plugin PR that changes `docs/shared/fixtures/`, `docs/shared/sql-fixtures/` or `docs/shared/presets/` needs matching WordPress free (when it pins the file), Pro and WordPress Pro PRs updating their pinned copies and `SOURCE`.
- **SQL fixtures order.** Tasks 19 and 25 both change `docs/shared/sql-fixtures/` (`cases.json`, `README.md`, `compose.yaml`, `check.mjs`): **Task 19 merges first; Task 25 rebases onto it.** The pinned copies are re-pinned once, at Task 25's commit: on Pro by Task 26 (after Task 20 merges; Task 20 pins Task 19's commit first); on WordPress Pro by Task 27 (after Task 21 merges; Task 21 pins Task 19's commit first). Each re-pin updates WordPress Pro's `tests/Unit/Connectors/Sql/SharedFixturesTest.php` file list.
- **Fixed numbers, so trains don't collide.** `connectors.md`: §2.21 Odoo, §2.22 Akeneo, §2.23 Webflow, §2.24 Drupal, §2.25 HubSpot, §2.26 Oracle, §2.27 Google Drive, §2.28 Dropbox, §2.29 OneDrive, §3.6 authenticated downloads; `template-format.md` §12.3. Decisions: D55-D57 (7A), D58-D59 (7B), D60-D61 (7C), D62 (7D), D63-D64 (7E), D65-D66 (7F), D67-D68 (7G), D69-D71 (7H). A train that needs fewer leaves its numbers unused. Shared lists (`ApiConnectorKind`, `apiConnectors`, `forms.ts`, `pickers.ts`, `Plugin.php`, `PresetRegistry.php`, the preset prefix list in `shared-fixtures.mjs`, `connectors.md` §1 and §3.3 lists, `packages/connectors/package.json`'s `servers:api:up` and `test:docker:api` scripts, `test/servers/api/compose.yaml`, READMEs and changelogs) gain one entry per task: whichever PR merges second rebases (a trivial conflict).
- CI is off in the private repos (Pro, WordPress Pro). Run their DoD locally and paste the output in the PR.
- **Definition of done, per repo:**
  - plugin: `pnpm format && pnpm typecheck && pnpm lint && pnpm test && node packages/emdash/scripts/shared-fixtures.mjs --check`, plus `pnpm test:integration` and `pnpm test:cf` where a task says; a task that changes `docs/shared/sql-fixtures/` also runs `node docs/shared/sql-fixtures/check.mjs --servers` against `compose.yaml`;
  - Pro: `pnpm format && pnpm typecheck && pnpm lint && pnpm test`, plus `pnpm --filter @fluximporter/connectors test:docker` (Oracle, Drupal 7) or `test:docker:api` (Odoo, Drupal) where a task says;
  - WordPress (both): `composer test && composer style:check && composer phpstan && npm run lint:js && npm test && npm run test:wp`;
  - site: `pnpm typecheck && pnpm test && pnpm build && pnpm check-links`.

## Review Focus

The five failures a user is likeliest to hit, each with the tests that guard it:

1. **Akeneo or Drupal images don't import.** Causes: an older core or free plugin; Drupal's private-file route ignoring Basic auth; an Akeneo download that redirects to another host. Tests: Tasks 15 and 21 "not registered with an older free plugin"; Task 8 "EmDash Pro's core range refuses an older core" (the package test of the `-r2` branch); Task 19's recorded private-file downloads (F15) and Task 20's Docker test "downloads a private file through the core with the header"; Task 13's recording of the media download (F8); Task 5's `message-fixed-text`.
2. **A large source fails on Workers Free with the subrequest limit.** Tests: each API and drive connector's `-workerd` test "the largest case uses the requests §6 counts" (Tasks 11, 14, 17, 20, 23, 29, 30).
3. **Can't connect to Oracle.** Causes: the TCPS listener on its own port; native network encryption; upper-case keys. Tests: Task 25's `tcps-connects`, `tcps-wrong-port-hint`, `login refused`, `native-encryption hint` (F13) and `upper-case keys`, replayed by Task 26 on Docker Oracle Free.
4. **An Odoo key that expired, or a plan without API access.** Tests: Task 10's `key-refused-json2` and `access-denied-jsonrpc`, with the 90-day wording and the Odoo Online plan note.
5. **A change that isn't picked up until the 24-hour full fetch.** Causes: Odoo variant-only edits, Akeneo's `updated` time zone (F17), HubSpot author renames. Tests: each connector's `check-*` and `full-due` cases; Akeneo `check-timezone`.

**Invariants** (security and correctness, all must hold):

1. **The download header never leaves its origin and is never kept.** Tests: Task 5's `redirect-cross-origin-drops`, `redirect-back-not-readded`, `redirect-downgrade-drops`, `401-after-cross-origin-redirect`, `message-fixed-text`, `token-busy-message-not-kept`; Task 6 "no header value in the media map, the journal or any logged line" and "the header goes to guardedFetch as credentialHeader"; Task 7 "drops Authorization at the first hop to another origin" and "MediaFetcher never logs a header".
2. **Bounded provider calls.** One call per origin per batch (a throw or a malformed answer cached as `null`), one fresh re-ask (`fresh: true`) per origin per batch after the header's own `401`, none after a `403`, at most 50 per batch, fresh ones included; a busy token, a token with too little time and a call past the minimum time left defer. Tests: `cached-per-origin`, `two-origins-two-calls`, `401-asks-again-once`, `401-reask-once-per-origin`, `401-twice-fails`, `401-fresh-null-refuses`, `401-fresh-throws-refuses`, `403-not-retried`, `cap-50`, `cap-then-fresh-refuses`, `hook-throws-cached`, `token-waiting-defers`, `token-deadline-defers`, `token-too-late-defers`, `token-fresh-call-media-deadline`, `bad-value-*` on both cores.
3. **Free imports unchanged.** Tests: `no-hook`, `upload-job`, `url-source-job`, `dry-run`, `hit-no-call`, `auth-true-ignored`; every existing `media-cases` and refresh test unchanged.
4. **Providers answer only for their own origin, behind the licence.** Tests: Tasks 14, 15, 20, 21 "downloadHeaders answers null for another origin" and "asks the licence gate first".
5. **Paging never loops or skips where the API allows.** Odoo by key (`deleted-mid-fetch-not-skipped`), Akeneo `search_after`, Drupal `links.next` on the same origin only (`next-other-origin-refused`), HubSpot `after`, drives' cursors on the pinned host only (`next-link-other-host-refused`). Webflow's offset paging can miss an item deleted mid-fetch; §4.3 states it as a known limit.
6. **Oracle values and the watermark are exact.** Tests: Task 25's `oracle:*` cases in `cases.json`, `values.json`, `watermark.json` and `clock.json`; Task 26 "the clock is read before SET TRANSACTION" and "the watermark SQL has no AS before flux_watermark".
7. **Drive downloads stream exactly the listed bytes.** Tests: Task 28's `length-mismatch`, `short-body`, `redirect-once-no-token`, `redirect-twice-refused`; Tasks 31 and 32 `range-ignored-restarts`, `etag-changed-restarts-once`.
8. **No forged Flux attributes, no secrets over http.** Tests: `html-attributes.json` on both Pro platforms; each HTML connector's `html-data-flux-stripped` case; Odoo, Akeneo and Drupal `http-refused` and `http-allowed-in-development`.

---

## Facts this plan relies on

| # | Fact | Status |
| --- | --- | --- |
| F1 | EmDash's `SourceProvider.refreshAttachment?(input: RefreshInput): Promise<RefreshedLink \| null>`; refreshes are capped at `MAX_REFRESHES_PER_JOB = 1000`. `batchRefresher(deps: { attachmentRefresh?: (sourceId) => Promise<RefreshCall \| null> }, job: Pick<Job, "dryRun" \| "kind" \| "sourceId" \| "feedSourceId" \| "refreshes">)` is async and reads `feedSourceId ?? sourceId` (`engine/refresh.ts`); `cachedRefresher` caches a thrown error as `null`. The refresh input carries no token sources (`plugin/sources.ts` `attachmentRefreshOf`); `tokenSourceOf(deps, name, stored, deadline)` builds a token source. | Read in the code |
| F2 | EmDash's media download is `createMediaFetcher(net, now, limits)` (`sources/media-fetch.ts`): 10 s to headers, 30 s total, over `guardedFetch` (`sources/net.ts`), which follows at most 5 redirects, checks each hop, and deletes `request.credentialHeader` at the first cross-origin hop. Wired at `plugin/services.ts`; called from `obtainMedia` (`engine/media.ts`). `MediaRequest` is built in `engine/template.ts` (`refreshRef`) and `engine/portable-text-images.ts`; the batch's refresher sits on `LookupCache` (`engine/resolve.ts`, `cache.refresher`). | Read in the code (and the review) |
| F3 | WordPress free downloads media through `Media\MediaFetcher` over `HttpTransport` / `WpHttpTransport` (`wp_remote_request`, `CURLOPT_RESOLVE` pin, `redirection` 0, guard per hop, at most 5 redirects, streamed to a temp file). No `download_url()`. `UrlProvider` already drops its credential header on a hop to another origin; `ResolvedUrl::origin()` writes an origin with its port. `AttachmentRefresher` has `MAX` 1000, `LEAD_SECONDS` 300, `STATUSES` [400, 401, 403, 404, 410] and a closure clock. `OAuthTokenSource::get()` throws `ProviderError::waiting(retryAt)` while another request holds the refresh lock. | Read in the code (and the review) |
| F4 | Pro's `Connector` (`packages/connectors/src/config.ts`) has `refreshAttachment?(input: ConnectorRefreshInput)`, `streamsWithKnownLength?: true`; `ConnectorFetchInput` has `guardedFetch`, `tokens`, `allowPrivateNetwork`. `providerFor` (`packages/emdash-pro/src/providers.ts`) wraps each connector behind the licence gate. EmDash Pro lists its drivers in `package.json` `dependencies`, `scripts/build.mjs` (`DRIVERS`, `external`) and `test/package.test.ts` (`DRIVERS`). | Read in the code (`emdash-pro-wave-6`) |
| F5 | Pro's `SECRET_NAMES` (`fields.ts`) lacks `clientSecret`. `google-auth.ts`'s scope is a constant, its token cache keys by the key only, and `signJwt(key, nowSeconds)` and `forgetToken(key, cache)` take no scope. WordPress Pro has no shared secret list: each provider keeps a private `SECRETS`. | Read in the code (and the review) |
| F6 | `SqlEngine` (`sql/engine.ts`) has `open`, `toJsonValue`, `quoteIdentifier`, `watermarkSql`, `clockSql?`, `watermarkText`, `clockText`, `watermarkHint`; MySQL's session reads a `before` clock (`SqlSession.before`). Engines live in `src/<kind>.ts` with types in `src/sql/<kind>-types.ts`; Relay validates `kind` against `SocketConnectorKind`. | Read in the code |
| F7 | `media-cases.json` and preset fixtures are generated by `packages/emdash/scripts/shared-fixtures.mjs`; `.jsonl` preset samples are picked by file-name prefix. `docs/shared/sql-fixtures/` is hand-written with `check.mjs` and `compose.yaml`; WordPress Pro pins it in `tests/Fixtures/sql/` and checks the file list in `SharedFixturesTest.php`, and runs the MySQL cases in `tests/Integration/MysqlTest.php`. | Read in the code (and the review) |
| F8 | WordPress Pro's `src/Relay/RelaySetup.php` names the engines in the label at line 407, the help near line 246, the connection-name help at line 267 and the docblock at line 25. | Read in the code (and the review) |
| F9 | Provider facts: appendix §4 and §10 (F1-F18), with citations; HubSpot page sizes, scopes, column types and rate limits from spike S2 (`spike-s2-hubspot.md`). | Research, spike S2 and official pages, 2026-12-29 |

## Decisions this plan makes

| Topic | Decision |
| --- | --- |
| Where the core code lives | EmDash: `sources/provider.ts` (types, registration check), new `engine/download-auth.ts` (the per-batch authoriser), `engine/media.ts` (asks it), `engine/template.ts` and `engine/portable-text-images.ts` (carry `auth` into `MediaRequest`), `engine/types.ts` (`EngineDeps.downloadAuth`), `engine/resolve.ts` (`LookupCache.authoriser`), `sources/media-fetch.ts` (`authorization` option), `plugin/sources.ts` (`downloadAuthOf`), `plugin/services.ts` (wiring beside `attachmentRefresh`). WordPress free: `src/Sources/Provider/SuppliesDownloadHeaders.php`, new `src/Media/DownloadAuthoriser.php`, `src/Media/MediaFetcher.php`, `src/Media/MediaImporter.php`, `src/Media/Attachment.php`, `src/Media/HtmlImages.php`, `src/Sources/Provider/FetchRunner.php`, `src/Jobs/JobRunner.php`, `src/Plugin.php`. |
| Where the Pro code lives | `packages/connectors/src/api/odoo.ts`, `akeneo.ts`, `webflow.ts`, `drupal.ts`, `hubspot.ts`, `google-drive.ts`, `dropbox.ts`, `onedrive.ts`, `html-attributes.ts` (each connector may become a folder like `notion/` if it passes 600 lines); `src/oracle.ts`, `src/sql/oracle-types.ts`. WordPress Pro: `src/Connectors/<Name>/` with `<Name>Client.php`, `<Name>Provider.php`, `<Name>Step.php`, `<Name>Pickers.php` and values classes, as Contentful's; `src/Connectors/Api/HtmlAttributes.php`, `src/Connectors/Api/DownloadHeadersGate.php`. |
| Pro branches | `emdash-pro-wave-7` (R1 work) from `origin/emdash-pro-wave-6`; `emdash-pro-wave-7-r2` (Tasks 8, 14, 20) from `emdash-pro-wave-7` (Global Constraints). |
| Kinds | `odoo`, `akeneo`, `webflow`, `drupal`, `hubspot`, `google-drive`, `dropbox`, `onedrive` join `ApiConnectorKind`; `oracle` joins `SocketConnectorKind` and `SqlKind`. Guarded kinds (`odoo`, `akeneo`, `drupal`) join `GUARDED` in `test/unit/replay.ts`. |
| Picker routes | EmDash `pro/odoo/languages`, `pro/odoo/websites`, `pro/akeneo/channels`, `pro/akeneo/locales`, `pro/akeneo/families`, `pro/webflow/sites`, `pro/webflow/collections`, `pro/drupal/bundles`, `pro/hubspot/tables`, `pro/hubspot/object-types`, `pro/google-drive/folders`, `pro/dropbox/folders`, `pro/onedrive/folders`; WordPress the same paths under `flux-importer-pro/v1/`. Picker functions take `PickerInputLike`. |
| Preset files | `docs/shared/presets/odoo.json`, `akeneo.json`, `webflow.json`, `drupal.json`, `hubspot.json`; shipped in `packages/emdash-pro/src/presets/` and WordPress Pro `presets/`, each pinned with `SOURCE`. |
| Docker or recorded | Odoo (17, 18, 19) and Drupal 11 run in Pro's `test:docker:api` with scripted seeds (Tasks 10, 11, 19, 20). Akeneo CE is recorded once from its dev stack and replayed only (Task 13): its stack (PHP, MySQL, Elasticsearch, the installer for the icecat catalogue) is too heavy for the test compose file. Oracle Free and MySQL run in `test:docker` and `check.mjs --servers`. |
| Versions | Set in Task 33 to the next minor of each package at that time. On `emdash-pro-wave-7-r2`, `@fluximporter/emdash-pro` depends on `~<the core minor with Task 6>`; WordPress Pro registers Akeneo and Drupal only when `freePluginHasDownloadHeaders()`. |
| Oracle pin | `oracledb`: the newest release at least 14 days old on the day Task 26 pins it (26.2.0, released 2026-12-24, qualifies from 2027-01-07). No exemption (decided). |

## Order and parallel work

```
G0:  T2 (S2 HubSpot, desk) — done 2026-12-29     T4 (site: Vote → Planned)
     T1 (S1 Drive) and T3 (S3 Webflow): live, deferred to article capture (start of T46 and T38); nothing waits for them

7A:  T5 contract ─┬─ T6 EmDash core ──────────────┬─ T8 Pro: Connector.downloadHeaders (on emdash-pro-wave-7-r2)
                  └─ T7 WP free (re-pins, merges after T6) ─┴─ T9 WP Pro: feature check
7B Odoo:     T10 contract (+ html-attributes.json) ─┬─ T11 Pro (first PR: stripFluxAttributes)
                                                    └─ T12 WP Pro (first PR: HtmlAttributes)
7C Akeneo:   T13 contract ─┬─ T14 Pro (needs T8; -r2)
                           └─ T15 WP Pro (needs T9)
7D Webflow:  T16 contract ─┬─ T17 Pro ∥ T18 WP Pro
7E Drupal:   T19 contract + D7 recipe (merges before T25) ─┬─ T20 Pro (needs T8; -r2) ∥ T21 WP Pro (needs T9)
7F HubSpot:  T22 contract ─┬─ T23 Pro ∥ T24 WP Pro
7G Oracle:   T25 contract + sql-fixtures (rebases on T19) ─┬─ T26 Pro (re-pins after T20) ∥ T27 WP Pro (re-pins after T21)
7H Drives:   T28 contract ─┬─ T29 Pro Drive ∥ T30 Pro Dropbox + OneDrive
                           └─ T31 WP Pro Drive ∥ T32 WP Pro Dropbox + OneDrive

T33 release prep ─ once per release group: R1 = 7B, 7D, 7F, 7G, 7H (from emdash-pro-wave-7); R2 = 7A, 7C, 7E (after -r2 merges)
T34-T51 articles ─ gated on each release being live, all parallel; T38 starts with T3, T46 with T1
```

| Group | Tasks | Starts when |
| --- | --- | --- |
| G0 | 2 (done), 4 | now |
| G1 | 5, 10, 13, 16, 19, 22, 25, 28 | the earlier-wave work above is in place; all eight contract tasks run in parallel (Task 25 rebases onto Task 19 before merging) |
| G2 | 6 (after 5); 7 (starts after 5, re-pins `media-cases.json` and merges after 6); 11 ∥ 12 (after 10); 17 ∥ 18 (after 16, and after the HTML-attributes PRs of 11 and 12); 23 ∥ 24 (after 22, same); 26 (after 25, re-pins after 20) ∥ 27 (after 25, re-pins after 21); 29 ∥ 30 ∥ 31 ∥ 32 (after 28) | as noted |
| G3 | 8 (after 6); 9 (after 7) | as noted |
| G4 | 14 (after 8, 13); 15 (after 9, 13); 20 (after 8, 19); 21 (after 9, 19) | as noted |
| G5 | 33-R1 (after 11, 12, 17, 18, 23, 24, 26, 27, 29-32, and Wave 6's Pro release); 33-R2 (after 6-9, 14, 15, 20, 21, and `emdash-pro-wave-7-r2` merged into `emdash-pro-wave-7`) | as noted |
| G6 | 34-51 (Task 3 runs at the start of 38; Task 1 at the start of 46) | the release that ships each integration is live |

Train 7A is on the critical path of 7C and 7E only. Akeneo and Drupal contract tasks (13, 19) don't wait for 7A: they write `auth: "source"` in their expected output, which Task 5 defines; if Task 5 hasn't merged, they rebase onto it before merging (the key is only text in a fixture until a core reads it). Tasks 14 and 20 need a Pro build with Task 8 and a core build with Task 6: use a workspace link or a pre-release tarball, never a publish.

---

### Task 1: Spike S1: Google Drive `alt=media` (live; runs at the start of Task 46)

Deferred to article capture (owner ruling, 2026-12-29). Nothing waits for it: Task 28 records both the `2xx` and the `3xx` case as main cases, and the R1 release notes and Drive docs list the redirect behaviour as unconfirmed until it runs (Task 33 Step 4).

**Files:** none committed. Notes in `.superpowers/sdd/integrations/wave-7/spike-s1-drive.md` (the ledger folder; not a repo file).

**Interfaces:**
- Consumes: the owner's existing Google Cloud service account (the one used for the Sheets article), a scratch Drive folder shared with it holding a 5 MiB CSV and a 30 MiB CSV. The owner provides access when Task 46 starts.
- Produces: for each file, whether `GET https://www.googleapis.com/drive/v3/files/<id>?alt=media&supportsAllDrives=true` with `Authorization: Bearer` answers `200` directly or `3xx`; if `3xx`, the `Location` host and whether a GET to it **without** the token answers `200`; whether `Content-Length` is present and equals `files.get`'s `size`; whether `Range: bytes=100-` gives `206`. Recorded with every token and signed query parameter replaced by `REDACTED`.

- [ ] **Step 1:** With a throwaway Node script under `.superpowers/wt/spike-s1/` (deleted after), sign a JWT with the service account key for scope `drive.readonly`, list the folder, and run the requests above with `redirect: "manual"`.
- [ ] **Step 2:** Write the notes. Compare with Task 28's recorded cases. If a redirect target refuses a request without the token, open a contract fix PR and the re-pin PRs on both platforms before the Drive articles publish (appendix §10 F1).
- [ ] **Step 3:** Delete the script and any downloaded file. Nothing is committed.

---

### Task 2: Spike S2: HubSpot page-size maxima (desk check) — done

**Done on 2026-12-29.** Results: `.superpowers/sdd/integrations/wave-7/spike-s2-hubspot.md`. No maximum is stated for any list endpoint. Documented defaults: posts 20, authors 100, tags 100, CRM objects 10; HubDB rows have neither a default nor a maximum. Owner ruling: Task 22 uses the documented defaults, and for HubDB rows sends no `limit` and follows `paging.next.after`. The spike also gave the read scopes, the 22-type HubDB column enum (F14) and the rate limits (100 or 190 requests per 10 s per private app; 10 per second for public HubDB reads), which Task 22 writes into the contract.

---

### Task 3: Spike S3: Webflow on Starter, and item IDs across locales (live; runs at the start of Task 38)

Deferred to article capture (owner ruling, 2026-12-29). Nothing waits for it: Webflow ships without a `translationOf` hint, and its cases are doc-derived until the capture re-records them.

**Files:** none committed. Notes in `.superpowers/sdd/integrations/wave-7/spike-s3-webflow.md`.

**Interfaces:**
- Consumes: the owner's Webflow account, one site from a blog template on the free Starter plan, a site token with `CMS:read` and `sites:read`; for the locale question, Localization on that site (a paid add-on) only if the owner chooses. The owner provides them when Task 38 starts.
- Produces: whether `GET /v2/sites`, `GET /v2/sites/{site_id}/collections` and `GET /v2/collections/{id}/items/live` answer `200` on Starter (and the `X-RateLimit-Limit` value); whether an item read with two `cmsLocaleId`s has the same `id`; whether `GET /v2/sites/{site_id}` lists the site's locales (field names); the request IDs' shape (24 hex or not). Redacted as Task 1.

- [ ] **Step 1:** Run the four requests with a throwaway script under `.superpowers/wt/spike-s3/`.
- [ ] **Step 2:** Write the notes; tell the parent the answers. If Starter refuses the Data API, the owner decides on a paid plan for the capture (appendix §14, still open). If item IDs are shared across locales, open a small PR on both platforms adding `translationOf: "_id"` to the Webflow form, with a contract note.
- [ ] **Step 3:** Delete the script.

---

### Task 4: Site: move the Wave 7 integrations from Vote to Planned

**Files (site repo):**
- Modify: `src/data/integrations.ts` (the rows whose `slug` is `odoo`, `akeneo`, `webflow`, `drupal`, `hubspot`, `oracle`, `cloud-drives`)
- Create: `src/data/integrations.test.ts` (there is no test of the data file yet)

**Interfaces:**
- Produces: the seven rows with `status: "Planned"`, `plan: "Pro"`; `emdash: "Node and Workers"`, `wordpress: "Yes"`, except `oracle` (`emdash: "Node; Workers through Flux Relay"`, `wordpress: "Through Flux Relay"`); `hubspot`'s `name` "HubSpot (blog, HubDB, CRM objects)"; `cloud-drives`' `note` "Google Drive, Dropbox and OneDrive". The rows for `salesforce`, `business-central`, `email-attachments`, `mongodb`, `sap` and `passle` stay `Vote`.

- [ ] **Step 1: Write the failing test** (rows found by `slug`): "the seven Wave 7 rows are Planned with plan Pro"; "salesforce, business-central, email-attachments, mongodb, sap and passle are still Vote".
- [ ] **Step 2:** Run `pnpm test`. Expected: FAIL.
- [ ] **Step 3:** Edit the rows.
- [ ] **Step 4:** Run the site DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `wave-7-planned`; PR "Mark the Wave 7 integrations as planned".

---

## Train 7A: Authenticated media downloads

### Task 5: Shared contract: `auth`, `downloadHeaders` and the download-auth cases

**Files (plugin repo):**
- Modify: `docs/shared/template-format.md` (new §12.3, appendix §3.2 and §3.4 word for word: the `auth` key, the `data-flux-attachment-auth` attribute, which source is asked, when the core asks, the caching of `null` and of throws, the busy-token deferral, the one fresh re-ask per origin and the order after a `401`, the caps, the message)
- Modify: `docs/shared/connectors.md` (new §3.6 "Authenticated downloads": the hook's contract, the provider's duty, the known limit of WordPress HTTP hooks (appendix §3.6); §3.3's attachment key order gains `auth` after `refresh`; §9 D55 (D1), D56 (D2), D57 (D3))
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (`--check` parses `download-auth/cases.json` and checks every case name is unique and every `authorization` value starts `Bearer test-download-token-` or `Basic dGVzdA`). The three new `media-cases` inputs are added by Task 6, because the generator can write `auth` only once the core keeps it.
- Create: `docs/shared/fixtures/download-auth/cases.json`, `docs/shared/fixtures/download-auth/README.md`
- Modify: `docs/shared/fixtures/README.md` (rows for `download-auth/` and, ahead of Task 6, the `media-cases` additions)
- Test: `packages/emdash/tests/unit/shared-fixtures.test.ts` (existing; runs `--check`)

**Interfaces:**
- Produces:
  - **`media-cases.json` additions:** `{ input: { id: "a1", url: "https://pim.example.com/f.jpg", auth: "source" } }` → `{ url, key, auth: "source" }`; the same with `auth: true` → `{ url, key }` (no `auth`); the HTML case gains an `<img data-flux-attachment-id="a2" data-flux-attachment-auth="source" src="https://pim.example.com/g.jpg">` whose image has `auth: "source"`.
  - **`download-auth/cases.json`:** the format, the readings and the case list are `docs/shared/fixtures/download-auth/README.md`'s, which Tasks 6 and 7 follow.

  **Amended by the contract's first review (PR #221, fix round 1):** `hook` entries carry `fresh`; `"deadline"` is clock-driven (`clock`, `elapsedMs`); a new answer `"token-source"` (a real token source with the header calls' 20 s allowance); `messageExcludes`; runner keys `refreshHit`, `html`; job kind `"url"`; 16 more cases (47 in all). **Amended by its second review (fix round 2):** `tokenSource.lockHeld` (a real token source whose lock is held, for `token-waiting-defers`); the `"waiting"` error quotes a test token; `--check` checks each `answer` kind; 4 more cases (51 in all).

- [ ] **Step 1:** Write §12.3 and §3.6 from the appendix, word for word where it gives exact rules.
- [ ] **Step 2:** Write the cases by hand. Field errors use the existing media error codes (the code `obtainMedia` gives today for an HTTP status); `messageIncludes` for `message-fixed-text` is "This file needs the source's credentials".
- [ ] **Step 3:** Add the `--check` rules. Run `node packages/emdash/scripts/shared-fixtures.mjs --check`. Expected: exit 0. Change one case's `authorization` to `Bearer real`, run again, expect exit 1 naming the case. Revert.
- [ ] **Step 4:** Commit on `download-auth-contract`; PR "Add authenticated media downloads to the shared contract".

```bash
git add docs/shared/template-format.md docs/shared/connectors.md docs/shared/fixtures/download-auth docs/shared/fixtures/README.md packages/emdash/scripts/shared-fixtures.mjs
git commit -m "Add authenticated media downloads to the shared contract"
```

---

### Task 6: EmDash core: the `downloadHeaders` hook

**Files:**
- Modify:
  - `packages/emdash/src/sources/provider.ts` (`DownloadHeadersInput`, `DownloadHeaders`, `SourceProvider.downloadHeaders?`, the registration check);
  - `src/sources/media-fetch.ts` (`MediaFetchOptions.authorization?`, passed as `credentialHeader: "authorization"`; `MediaError.finalOrigin`, the origin of the request that got the final status, from `guardedFetch`'s hops);
  - `src/engine/types.ts` (`EngineDeps.downloadAuth?`);
  - `src/engine/resolve.ts` (`LookupCache.authoriser`, beside `cache.refresher`);
  - `src/engine/template.ts` (where `MediaRequest` is built from `MediaSource`, beside `refreshRef`: carry `auth`) and `src/engine/portable-text-images.ts` (the same for HTML images; read `data-flux-attachment-auth`);
  - `src/engine/portable-text.ts` (strip `data-flux-attachment-auth` from what is stored);
  - `src/engine/media.ts` (`mediaUrlConverter` keeps `auth: "source"`; `obtainMedia` asks the authoriser; the `401` order, only for a `401` whose final hop is the header's origin; refused origins; the deferrals; the sentences: credentials for `401`, permission for `403`, `ATTACHMENT_EXPIRED` for `404`/`410`, never two);
  - `src/plugin/sources.ts` (`downloadAuthOf(deps, sourceId)`, built like `attachmentRefreshOf`, with token sources from `tokenSourceOf(deps, name, stored, deadline, { wait: false })`, built for each header call with that call's deadline);
  - `src/plugin/oauth/tokens.ts` (a marker on the `wait: false` busy error and on the `refreshTooLate` error, e.g. `ServiceError.tokenBusy` / `tokenTooLate`, so the authoriser can tell them from the provider's other failures; `createTokenSource` options `tokenRequestMs` and `writeMarginMs`, default `OAUTH_TOKEN_REQUEST_MS` / `OAUTH_WRITE_MARGIN_MS`, used by `refreshTooLate` and the token request's timeout; header calls pass 15_000 and 5_000);
  - `src/plugin/services.ts` (wires `downloadAuth` beside `attachmentRefresh`);
  - the batch runner that calls `batchRefresher` (builds the authoriser the same way and puts it on the `LookupCache`);
  - `packages/emdash/scripts/shared-fixtures.mjs` (the three `media-cases` inputs)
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
	/** True only on the one re-ask after a 401: the provider drops any cached token (`invalidate()`) first. */
	fresh: boolean;
	now: () => number;
}
export interface DownloadHeaders { authorization: string; expiresAt?: string; }
// SourceProvider: downloadHeaders?(input: DownloadHeadersInput): Promise<DownloadHeaders | null>;

// engine/types.ts — EngineDeps gains, mirroring attachmentRefresh:
//   downloadAuth?: (sourceId: string) => Promise<HeaderCall | null>;
/** `tokenDeadline`: wall-clock epoch ms for the token sources: the batch's first header call `now() + max(mediaDeadline - monotonic(), HEADER_TOKEN_ALLOWANCE_MS + HEADER_TOKEN_MARGIN_MS)`, later calls the media deadline, each capped at `cache.leaseDeadline` (the lease's end less `LEASE_MARGIN_MS`). */
export type HeaderCall = (origin: string, fresh: boolean, tokenDeadline: number) => Promise<DownloadHeaders | null>;

// engine/download-auth.ts
export const MAX_HEADER_CALLS = 50;              // fresh re-asks included
export const MAX_AUTHORIZATION_LENGTH = 8192;
export const HEADER_REUSE_LEAD_MS = 60_000;      // a cached header is reused while expiresAt is more than this away
export const HEADER_TOKEN_ALLOWANCE_MS = 20_000; // a header call's token sources: a 15 s token request + a 5 s write margin (a fetch's: 30 s + 10 s)
export const HEADER_TOKEN_MARGIN_MS = 2_000;     // added to the first call's deadline: the time the call spends (lock, stored credential) before the threshold check
export class MediaAuthDeferred extends Error {}  // a busy token source, a token source with too little time, or a header call that would start with less than MEDIA_MIN_LEFT_MS left: obtainMedia turns it into MediaDeferred
export interface DownloadAuthoriser {
	/** The header for this URL's origin, or null. `fresh` bypasses the cache once per origin per batch (after a 401); a fresh null, throw, malformed answer or a fresh call past the cap refuses the origin. Throws MediaAuthDeferred, never cached. */
	headerFor(url: string, fresh?: boolean): Promise<string | null>;
	/** After a fresh header also got a 401: later downloads to this origin make no request and count as a 401. */
	refuse(url: string): void;
	isRefused(url: string): boolean;
}
export async function batchAuthoriser(
	deps: Pick<EngineDeps, "downloadAuth">,
	job: Pick<Job, "dryRun" | "kind" | "sourceId" | "feedSourceId">,
	clock: { now: () => number; monotonic: () => number },   // wall clock, steady clock
	mediaDeadline: number,                                   // cache.mediaDeadline, on the steady clock
	leaseDeadline: number,                                   // cache.leaseDeadline, on the wall clock
): Promise<DownloadAuthoriser>;   // reads feedSourceId ?? sourceId; a no-op (always null, never calls) for dry runs, rollbacks, jobs without a source and URL sources
export function wellFormedHeader(value: unknown): DownloadHeaders | null;   // ^[\x20-\x7E\t]{1,8192}$, no space or tab at either end; a non-string expiresAt is null, a non-ISO string is dropped

// sources/media-fetch.ts — MediaFetchOptions gains: authorization?: string;
```

  `downloadAuthOf` answers `null` (no call) when the source has token fields but `context.oauth` is missing, where the provider's fetch would throw `proRequired()`. Its token sources are built with `wait: false` and the call's `tokenDeadline`.

- [ ] **Step 1: Write the failing tests**

```ts
for (const c of downloadAuthCases) it(`download-auth: ${c.name}`, async () => {
  // the file's own helper: a fake net from c.responses (elapsedMs moves the fake clocks), a fake provider from c.hook
  // (asserting each call's origin and fresh), c.clock for the media deadline and the lease, and a real token source
  // over c.tokenSource for "token-source"; the format is docs/shared/fixtures/download-auth/README.md's, not the brief's
  const outcome = await runDownloadAuthCase(c);
  expectDownloadAuthOutcome(outcome, c.expected);   // the helper's: requests, calls, fields, and messageIncludes / messageExcludes on each failed field
});
it("the header goes to guardedFetch as credentialHeader, so a cross-origin hop deletes it", async () => { /* spy on guardedFetch's request */ });
it("no header value in the media map, the journal or any logged line", async () => { /* run same-origin-sent with a capturing logger; search every stored row and log line for 'test-download-token' */ });
it("registerProvider refuses a downloadHeaders that isn't a function", () => { /* … */ });
it("mediaUrlConverter keeps auth only when it is exactly 'source'", () => { /* media-cases */ });
it("stored Portable Text has no data-flux-attachment-auth", () => { /* html-image-auth */ });
it("the hook gets the job's token sources, built per call with wait: false, the 20 s allowance, and the deadline max(media deadline, now + 20 s + 2 s) on the batch's first call (the media deadline after), capped at cache.leaseDeadline", async () => { /* a provider with an oauth2-client credential field sees tokens.credential; a held lock throws at once; token-expired-refreshes-default-budget refreshes with a 4 s budget; token-fresh-call-media-deadline */ });
it("the first call's threshold check still finds 20 s after the lock and the stored credential take up to 2 s", async () => { /* the shared cases' clocks stand still between the hook call and the check, so this one moves the wall clock 1.9 s inside the token source's lock and read, with 0 s of media time left and the lease far: it refreshes; at 2.1 s it defers */ });
it("a header call's token request is cut off after 15 s", async () => { /* a token endpoint that never answers: the request aborts at 15 s, not 30 s */ });
it("a 401 from a hop on another origin isn't re-asked and refuses nothing", async () => { /* 401-after-cross-origin-redirect; MediaError.finalOrigin */ });
it("the busy and too-late token errors defer, keep nothing of the error, and are never cached", async () => { /* token-waiting-defers, token-busy-message-not-kept, token-too-late-defers, then a second batch asks again */ });
it("a source with tokens but no OAuth extension gets no call", async () => { /* context.oauth missing */ });
it("asks the feed source's provider when the job has one", async () => { /* feed-source-asked */ });
```

- [ ] **Step 2:** Run `pnpm --filter emdash test`. Expected: FAIL.
- [ ] **Step 3:** Implement as §3.3-§3.6 (and `template-format.md` §12.3). The authoriser keys its cache by origin (`new URL(url).origin`); caches every outcome for the batch, `null` from a throw or a malformed answer included, but never an error or its message; never caches a `MediaAuthDeferred` (the busy and too-late token errors, by their marker); counts every call, fresh ones included, against `MAX_HEADER_CALLS`; reuses a cached header only while its `expiresAt` is more than `HEADER_REUSE_LEAD_MS` away; builds the token sources for each call with its `tokenDeadline`; defers a call, first or fresh, that would start with less than `MEDIA_MIN_LEFT_MS` left (not the batch's first download). `obtainMedia` asks it only for a miss (or a `refresh: true` hit) whose request has `auth: "source"`, after any Wave 3 refresh before the download. After a `401` whose `finalOrigin` is the header's: one `fresh` call per origin per batch and one more download; a second `401`, or a fresh `null`/throw/malformed/capped answer, calls `refuse`. A refused origin counts as a `401` without a request; only then a Wave 3 refresh-after-a-status if the attachment has `refresh`, whose URL is downloaded once (without a header on a refused origin). A `401` from another origin's hop: the credentials sentence, no call, no refusal. A `403`: the permission sentence, no re-ask, no refusal, Wave 3's refresh as before. Exactly one sentence per failed field, picked by the final status.
- [ ] **Step 4:** Add the `media-cases` inputs to the generator and regenerate. Run the plugin DoD and `pnpm test:integration`. Expected: PASS; every existing `media-cases` output unchanged.
- [ ] **Step 5:** Commit on `download-auth-emdash`; PR "Let a source supply credentials for its media downloads".

---

### Task 7: WordPress free: `SuppliesDownloadHeaders`

Starts after Task 5. It consumes Task 6's regenerated `media-cases.json`, so it re-pins and merges only after Task 6 merges.

**Files (WordPress free repo):**
- Create: `src/Sources/Provider/SuppliesDownloadHeaders.php`, `src/Media/DownloadAuthoriser.php`, `src/Security/TimeLimitedOAuthProtocol.php`
- Modify:
  - `src/Media/MediaFetcher.php` (`fetch(..., ?string $authorization = null)`; sends `Authorization` while the hop's origin equals the first URL's, compared with `ResolvedUrl::origin()`, then drops it for good; `MediaError` gains the final hop's origin beside `httpStatus`);
  - `src/Media/MediaImporter.php` (asks the authoriser for `auth: "source"` misses; the `401` order, only for a `401` whose final hop is the header's origin; refused origins; the deferrals; the sentences: credentials for `401`, permission for `403`, `EXPIRED_HINT` for `404`/`410`, never two);
  - `src/Security/OAuthTokenSource.php` (`checkTimeLeft()` throws a marked error, e.g. `ProviderError::tooLate()`, so the authoriser can tell it from the provider's other failures; a constructor option for the token request and write margin seconds, default `TOKEN_REQUEST_SECONDS` / `OAuthTokenStore::WRITE_MARGIN_SECONDS`, which header calls set to 15 and 5). `TOKEN_REQUEST_SECONDS` only feeds the threshold here: the token request's own 30 s is Flux Importer Pro's `TokenRequests::TOKEN_REQUEST_SECONDS` (`src/OAuth/TokenRequests.php`, the deadline it sets for each call), and `OAuthProtocol::refresh()` and `clientCredentials()` take no time limit. `OAuthProtocol`'s signatures don't change: an older Pro's `Protocol` implements them and would fatal against a new parameter. So when the token request seconds are set (header calls) and the protocol is an `instanceof TimeLimitedOAuthProtocol`, `renew()` calls `refreshWithin()` / `clientCredentialsWithin()` with them; otherwise it calls `refresh()` / `clientCredentials()` as today. A fetch's token sources set nothing, so fetches don't change. With an older Pro a header call's token request can run 30 s, which costs at most a deferral (accepted). Task 9 implements the interface in Pro;
  - `tests/Support/FakeOAuthProtocol.php` (records the calls; a variant that also implements `TimeLimitedOAuthProtocol`);
  - `src/Media/Attachment.php` (keeps `auth: "source"`), `src/Media/HtmlImages.php` (reads and strips `data-flux-attachment-auth`);
  - `src/Sources/Provider/FetchRunner.php` (beside `refresher()`: an `authoriser()` that builds the token sources the way `inputs($row, $provider, $deadline)` does, but for each header call, since `OAuthTokenSource`'s deadline is a readonly constructor argument: with the 20 s allowance and `$deadline` = `max(step's media deadline, now + 20 s + 2 s)` for the step's first header call and the media deadline for later ones, from the step clock, capped at the step's stop point, its lease's end less `LEASE_MARGIN_SECONDS`);
  - `src/Jobs/JobRunner.php` (the factory closure builds the authoriser per step, as it builds the refresher);
  - `src/Plugin.php` (wiring, if the factory lives there);
  - `tests/Fixtures/shared/` (copy and `SOURCE` at Task 6's commit)
- Test: `tests/Unit/Media/DownloadAuthoriserTest.php` (new), `tests/Unit/Media/MediaFetcherTest.php` (new: there is no fetcher test yet), `tests/WordPress/Media/MediaImporterTest.php` (existing, wp-env), `tests/WordPress/Media/DownloadAuthCasesTest.php` (new, wp-env: it runs through `MediaImporter`), the existing `media-cases` test

**Interfaces:**
- Consumes: Task 5 (cases); Task 6's merged commit (the regenerated `media-cases.json`).
- Produces:

```php
interface SuppliesDownloadHeaders {
    /** @param array<string, TokenSource> $tokens; $fresh: true only on the re-ask after a 401 (invalidate() first) @return array{authorization: string, expiresAt?: string}|null */
    public function downloadHeaders(array $config, array $secrets, array $tokens, string $origin, bool $fresh = false): ?array;
}
final class DownloadAuthoriser {
    public const MAX_CALLS = 50;              // fresh re-asks included
    public const MAX_LENGTH = 8192;
    public const REUSE_LEAD_SECONDS = 60;     // a cached header is reused while expiresAt is more than this away
    public const TOKEN_ALLOWANCE_SECONDS = 20; // a header call's token sources: a 15 s token request + a 5 s write margin
    public const TOKEN_MARGIN_SECONDS = 2;     // added to the first call's deadline: the time the call spends (lock, stored credential) before the threshold check
    /** @param \Closure(): float $clock the closure clock AttachmentRefresher and MediaFetcher use */
    /** @param \Closure(float $deadline): array<string, TokenSource> $tokens builds the token sources for one header call */
    public static function forJob(?SourceProviderInterface $provider, array $config, array $secrets, \Closure $tokens, \Closure $clock, float $mediaDeadline, float $stopAt): self;  // a no-op unless $provider implements SuppliesDownloadHeaders
    public function headerFor(string $url, bool $fresh = false): ?string;   // throws ProviderError::waiting and the token source's too-late error through, uncached; a fresh null/throw/malformed/capped answer refuses the origin
    public function refuse(string $url): void;
    public function isRefused(string $url): bool;
    public static function wellFormed(mixed $answer): ?array;
    public static function origin(string $url): string;   // the string given to the provider
}
/** Optional, beside OAuthProtocol (whose signatures don't change): a protocol that can bound one token request. */
interface TimeLimitedOAuthProtocol {
    /** As OAuthProtocol::refresh(), the whole call (a retry included) given at most $timeoutSeconds. */
    public function refreshWithin(array $credential, ?string $clientSecret, string $refreshToken, int $timeoutSeconds): array;
    /** As OAuthProtocol::clientCredentials(), within $timeoutSeconds. */
    public function clientCredentialsWithin(array $credential, string $clientSecret, int $timeoutSeconds): array;
}
```

  `DownloadAuthoriser::origin()` writes scheme, lower-cased host, and the port when not the scheme's default, matching `new URL(url).origin`; the hop comparison uses `ResolvedUrl::origin()`. A test checks that the two agree on the same URL. `MediaImporter` turns a `ProviderError::waiting` or the too-late error from `headerFor` into a deferred record (`MediaDeferred`), as a refresh that runs out of time, and defers a header call, first or fresh, that would start with less than `MIN_LEFT_SECONDS` left (not the step's first download). `wellFormed()` takes `^[\x20-\x7E\t]{1,8192}$` with no space or tab at either end. The case format is `docs/shared/fixtures/download-auth/README.md`'s, not the brief's.

- [ ] **Step 1: Write the failing tests:** every `download-auth` case through `MediaImporter` with a fake transport (its `elapsedMs` moving the closure clocks), a fake provider asserting each call's origin and `$fresh`, and a real `OAuthTokenSource` for `"token-source"` (wp-env); "drops Authorization at the first hop to another origin and never adds it back"; "MediaFetcher never logs a header" (a capturing logger); "no header in the media map row, the post meta, the job row or its warnings"; "DownloadAuthoriser::origin and ResolvedUrl::origin agree for default and explicit ports"; "a waiting or too-late token defers the record, keeps nothing of the error and isn't cached"; "a header call's token source calls refreshWithin and clientCredentialsWithin with 15 on a TimeLimitedOAuthProtocol, and refresh and clientCredentials on a protocol without it; a fetch's always calls the old methods" (the two `FakeOAuthProtocol` variants); "the token sources are built per header call: the step's first gets max(media deadline, now + 22 s) capped at the stop point, later ones the media deadline"; "the first call's threshold check still finds 20 s after the lock and the stored credential take up to 2 s" (the shared cases' clocks stand still between the hook call and the check, so this test moves the closure clock 1.9 s inside the token source's lock and read, with 0 s of media time left and the stop point far: it refreshes; at 2.1 s it defers); "a 401 from another origin's hop isn't re-asked"; the `media-cases` additions.
- [ ] **Step 2:** Run `composer test` and `npm run test:wp`. Expected: FAIL.
- [ ] **Step 3:** Implement. The transport (`WpHttpTransport`) doesn't change; no `wp_safe_remote_get` (D2, decided).
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `download-auth`; PR "Let a source supply credentials for its media downloads".

---

### Task 8: Pro: `Connector.downloadHeaders` behind the licence gate

**Files (Pro repo):**
- Modify: `packages/connectors/src/config.ts` (`ConnectorDownloadHeadersInput`, `Connector.downloadHeaders?`), `packages/emdash-pro/src/providers.ts` (`providerFor` exposes `downloadHeaders` when the connector has it: the gate first, then the connector with `guardedFetchOf(context)` and the tokens), `packages/emdash-pro/package.json` (core range `~<Task 6's minor>`, as a pre-release link until Task 33), `packages/emdash-pro/test/package.test.ts` (the range)
- Test: `packages/connectors/test/unit/config.test.ts`, `packages/emdash-pro/test/providers.test.ts`, `test/package.test.ts`

**Interfaces:**
- Consumes: Task 6 (`DownloadHeadersInput`, `DownloadHeaders`).
- Produces:

```ts
export interface ConnectorDownloadHeadersInput {
	config: Readonly<Record<string, unknown>>;
	secrets: Record<string, string>;
	tokens: Readonly<Record<string, TokenSource>>;
	origin: string;
	/** The core's re-ask after a 401: the connector drops any cached token (`invalidate()`) first. */
	fresh: boolean;
	now: () => number;
	guardedFetch: GuardedFetch;
	allowPrivateNetwork: boolean;
}
// Connector gains: downloadHeaders?(input: ConnectorDownloadHeadersInput): Promise<{ authorization: string; expiresAt?: string } | null>;
```

- [ ] **Step 1: Write the failing tests:** "providerFor has no downloadHeaders when the connector has none"; "downloadHeaders asks the licence gate first and returns null without a licence, calling nothing"; "downloadHeaders passes the core's guarded fetch, never globalThis.fetch"; "a connector's thrown error reaches the core as a throw, never with the secret in its message"; "a token source's busy (wait: false) and too-late errors pass through unchanged, marker included, so the core can defer"; "fresh reaches the connector as the core sent it"; "EmDash Pro's core range refuses an older core".
- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL.
- [ ] **Step 3:** Implement against the local core build.
- [ ] **Step 4:** Run the Pro DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `download-headers-hook`, branched from **`emdash-pro-wave-7-r2`**; PR against `emdash-pro-wave-7-r2`, "Let Pro connectors supply credentials for media downloads".

---

### Task 9: WordPress Pro: the download-headers feature check

**Files (WordPress Pro repo):**
- Modify: `src/Plugin.php` (`freePluginHasDownloadHeaders(): bool` = `interface_exists(\FluxImporter\Sources\Provider\SuppliesDownloadHeaders::class)`, plus a `bool|null` boot parameter beside `$wave3` and `$wave6` so tests can inject it; the existing "update the free plugin" notice names it when it is false), `phpstan` stubs or the free plugin's dev copy so PHPStan knows the interface
- Modify: `src/OAuth/TokenRequests.php` (gains `refreshWithin()` and `clientCredentialsWithin()`, with **no** `implements`: nothing type-checks it, and `Protocol` creates it at every boot, so an `implements` would fatal with a free plugin that lacks the interface. They run as `refresh()` and `clientCredentials()` with `requestToken()`'s deadline `now + $timeoutSeconds` in place of `TOKEN_REQUEST_SECONDS`, the retry included, and the timeout message naming the seconds used; `refresh()` and `clientCredentials()` keep their signatures and 30 s)
- Modify: `src/OAuth/Protocol.php` (drops `final`, keeps only `implements OAuthProtocol`, and makes `$tokens` protected so the subclass can delegate)
- Create: `src/OAuth/TimeLimitedProtocol.php` (`final class TimeLimitedProtocol extends Protocol implements TimeLimitedOAuthProtocol`: `refreshWithin()` and `clientCredentialsWithin()` each call `requireLicence()` and delegate to `$this->tokens`. The file is linked only when autoloaded, so it is never loaded with a free plugin that lacks the interface)
- Modify: `src/Plugin.php` (registers `new TimeLimitedProtocol(...)` with `OAuthProtocols::register()` when `interface_exists(\FluxImporter\Security\TimeLimitedOAuthProtocol::class)`, else `new Protocol(...)`, as `freePluginHasDownloadHeaders()` guards the download headers; the check is injectable for tests like `$wave3`)
- Create: `src/Connectors/Api/DownloadHeadersGate.php` (a trait: `gatedDownloadHeaders(callable $answer): ?array` checks the licence, then calls `$answer`; any other throw becomes `null`, but `ProviderError::waiting` and the token source's too-late error (Task 7's marker) are rethrown so the free plugin can defer. Providers implement `downloadHeaders(..., string $origin, bool $fresh = false)` and call `invalidate()` before `get()` when `$fresh`)
- Test: `tests/Unit/PluginTest.php`, `tests/Unit/Connectors/Api/DownloadHeadersGateTest.php` (new), `tests/Unit/OAuth/TimeLimitedProtocolTest.php` (new), the existing `TokenRequests` and `Protocol` tests

**Interfaces:**
- Consumes: Task 7 (`SuppliesDownloadHeaders`, `TimeLimitedOAuthProtocol`).
- Produces: `Plugin::freePluginHasDownloadHeaders()`, trait `DownloadHeadersGate`, used by Tasks 15 and 21; `TimeLimitedProtocol`, registered in place of `Protocol` when the free plugin has `TimeLimitedOAuthProtocol`.

- [ ] **Step 1: Write the failing tests:** "freePluginHasDownloadHeaders is false with an older free plugin, and the notice names the update"; "the gate returns null without a licence and never calls the answer"; "a throwing answer becomes null"; "a waiting token is rethrown"; "a too-late token is rethrown"; "refreshWithin and clientCredentialsWithin give up at 15 s when given 15, the retry included, and refresh keeps its 30 s"; "TimeLimitedProtocol checks the licence before each *Within call"; "Plugin registers TimeLimitedProtocol when the free plugin has TimeLimitedOAuthProtocol, and Protocol, without loading TimeLimitedProtocol, when it doesn't" (both choices, through the injected check; the second asserts `class_exists(TimeLimitedProtocol::class, false)` stays false in a separate process).
- [ ] **Step 2:** Run `composer test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `download-headers-gate`; PR "Check the free plugin supports authenticated media downloads".

---

## Train 7B: Odoo

### Task 10: Odoo contract, recorded exchanges, preset and the HTML-attributes fixture

**Files (plugin repo):**
- Modify: `docs/shared/connectors.md` (§1 row; §2.21 Odoo from appendix §4.1; §3.3 list and the two rules of appendix §4's intro (no secrets over `http`, no forged `data-flux-*` attributes); §4 and §5 rows; §9 D58 (published only, D6), D59 (image identity with `write_date`, D7))
- Create: `docs/shared/fixtures/connectors/odoo/<case>/` (`exchange.json`, `expected.jsonl` + `expected.state.json`, or `expected.json`), `docs/shared/fixtures/connectors/html-attributes.json` (`Array<{ name, html, expected }>`: double, single and unquoted values, upper-case names, several per tag, `data-flux-` after a space inside text or another attribute's value neutralised too, `data-fluxx-` left alone), `docs/shared/presets/odoo.json`, `docs/shared/fixtures/presets/odoo-products.jsonl` + `.expected.json`, `odoo-blog-posts.*`, `odoo-events.*`
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (prefix `odoo-`; `not-a-cms` gains `odoo`; `--check` parses `html-attributes.json`), regenerate `docs/shared/fixtures/presets/not-a-cms.expected.json`, `docs/shared/fixtures/README.md`, `docs/shared/fixtures/connectors/README.md`
- Test: `packages/emdash/tests/unit/shared-fixtures.test.ts`, `tests/unit/presets.test.ts` (the new preset loads)

**Interfaces:**
- Produces:
  - **The cases** (`odoo`): `version-saas-string`, `json2-products`, `json2-database-header`, `jsonrpc-18-products`, `jsonrpc-17-products`, `version-15-refused`, `database-missing-jsonrpc`, `paging-keyset`, `deleted-mid-fetch-not-skipped`, `fields-missing-skipped` (no `compare_list_price` in `fields_get`), `variants-child-array`, `public-categories-names`, `product-image-public`, `variant-image-access` and `gallery-image-access` (each written as F16's recording found: an attachment, or `null` / `[]`), `no-image`, `html-relative-urls`, `html-data-flux-stripped`, `website-url-absolute`, `blog-posts`, `events-venue`, `lang-fr`, `website-filter`, `is-published-fallback-field` (`website_published`), `check-unchanged`, `check-changed`, `full-due`, `key-refused-json2` (with the 90-day wording), `access-denied-jsonrpc`, `module-missing`, `rate-limited`, `server-error-once`, `http-refused`, `http-allowed-in-development`, `guard-refused`, `redirect-refused`, `picker-languages`, `picker-websites`.
  - **Recording.** From the official `odoo:17`, `odoo:18` and `odoo:19` Docker images (pinned by digest) with a PostgreSQL service, under `.superpowers/wt/odoo-recording/`: a compose file whose seed installs `website_sale`, `website_blog` and `website_event` with demo data into a database `flux` and creates an API key; the contract task writes the exact commands into the compose file and its PR, and Task 11 reuses them. A throwaway script records the exchanges, then they are trimmed; the API key is replaced by `test-odoo-key`. Record F5 (`bin_size`) and F16 (an anonymous GET of a published product's `/web/image/product.template/…`, `/web/image/product.product/…/image_variant_1920` and `/web/image/product.image/…/image_1920`, with each status) in the PR and in §2.21.
  - **Preset:** appendix §7's `odoo.json` row, variants `products`, `blog-posts`, `events`, `sources: ["odoo"]`; `source_url` maps `website_url` directly (written absolute).

- [ ] **Step 1:** Write §2.21 from appendix §4.1, including key paging, the HTML URL rule's exact bytes, `website_url` made absolute, and the image ID's input order. Write the §4 intro rules into §3.3.
- [ ] **Step 2:** Record the exchanges and F5 and F16; compute image IDs once with `node:crypto` outside the repo. Write `html-attributes.json` by hand.
- [ ] **Step 3:** Write `odoo.json` and the three samples; add the prefix; regenerate the preset fixtures.
- [ ] **Step 4:** Run `node packages/emdash/scripts/shared-fixtures.mjs --check` and the plugin DoD. Expected: exit 0, PASS.
- [ ] **Step 5:** Commit on `odoo-contract`; PR "Add Odoo to the shared contract".

---

### Task 11: Pro: Odoo connector and its EmDash Pro wiring

**Files (Pro repo):**
- First PR (small, merged before the rest of this task, because Tasks 14, 17, 20 and 23 use it): Create `packages/connectors/src/api/html-attributes.ts` (`stripFluxAttributes`), export it from `src/api/index.ts`; `stripFluxAttributes` is exactly `html.replace(/(?<=[\t\n\f\r /"'])(data-flux)-/gi, "$1&#45;")`; Test `packages/connectors/test/unit/html-attributes.test.ts` (every `html-attributes.json` case byte for byte, and, for every case, parse5's `parseFragment` of the result, templates included, finds no attribute starting `data-flux-`; parse5 is a dev dependency there, at the core's version); pin `html-attributes.json` in the connectors package's shared fixtures.
- Create: `packages/connectors/src/api/odoo.ts`
- Modify: `packages/connectors/src/config.ts` (`ApiConnectorKind` gains `"odoo"`), `src/api/index.ts` (`apiConnectors`, exports), `test/unit/replay.ts` (`GUARDED` gains `odoo`), `packages/connectors/package.json` (`servers:api:up` and `test:docker:api` name the `odoo` service and `test/docker/odoo.test.ts`), `test/servers/api/compose.yaml` (an `odoo:19` service and its PostgreSQL, pinned by digest, seeded with Task 10's commands), `packages/emdash-pro/src/index.ts`, `src/index.workerd.ts` (register), `src/forms.ts` (the form: fields, static choices, `format: "jsonl"`, `suggest`), `src/pickers.ts` (two routes), `src/presets.ts` and `src/presets/odoo.json` (pinned copy, `sync-shared.mjs`), `README.md` (outbound hosts), `CHANGELOG.md`
- Test: `packages/connectors/test/unit/odoo.test.ts`, `test/unit/odoo-workerd.test.ts`, `test/docker/odoo.test.ts` (new), `packages/emdash-pro/test/forms.test.ts`, `test/pickers.test.ts`, `test/presets.test.ts`, `test/index.test.ts`

**Interfaces:**
- Consumes: Task 10 (cases, preset, `html-attributes.json`); W3's `openClient`; W1's `jsonlRecords`, `replay`.
- Produces:

```ts
export function stripFluxAttributes(html: string): string;   // html-attributes.ts
export const odoo: Connector;   // kind "odoo"
export function odooApi(versionInfo: unknown): "json2" | "jsonrpc";  // "saas~N" counts as N; BAD_CONFIG below 16 or for another string
export function odooImageId(base: string, model: string, id: number, field: string, writeDate: string): Promise<string>;
export function absolutiseOdooHtml(html: string, base: string): string;   // also applies stripFluxAttributes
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
it("pages by id > last id and never sends offset", async () => { /* every recorded search_read body */ });
it("image id changes when write_date changes and not otherwise", async () => { /* odooImageId */ });
it("absolutiseOdooHtml rewrites src=\"/ and href=\"/ but not src=\"//", () => { /* … */ });
it("never sends the API key in a URL", async () => { /* every recorded request */ });
it("the largest case uses the requests connectors.md §2.21.7 counts", async () => { /* odoo-workerd.test.ts: json2-products, count requests */ });
it("image URLs end in ?download=1", async () => { /* every expected attachment */ });
```

  EmDash Pro: "the Workers entry registers odoo"; "the odoo form's suggest is key _id, referenceMatch key, html [website_description, description_ecommerce, content, description], translationOf _id"; "each odoo picker asks the licence gate first"; "the shipped odoo preset equals its pinned shared copy".
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.1 and §5.
- [ ] **Step 4:** Run the Pro DoD and `test:docker:api`. Expected: PASS, all Odoo cases. The Docker test also checks an anonymous GET of a template and a variant image URL: `200` when the product is published, `404` when unpublished or missing.
- [ ] **Step 5:** Commit on `strip-flux-attributes` (first PR, "Strip Flux attributes from upstream HTML") and `odoo-connector` ("Add the Odoo connector"), both branched from **`emdash-pro-wave-7`**, PRs against `emdash-pro-wave-7`.

---

### Task 12: WordPress Pro: Odoo

**Files:**
- First PR (small, merged before the rest, because Tasks 15, 18, 21 and 24 use it): Create `src/Connectors/Api/HtmlAttributes.php` (`HtmlAttributes::strip(string $html): string`); `strip()` is exactly `preg_replace('/(?<=[\t\n\f\r \/"\'])(data-flux)-/i', '$1&#45;', $html)`; Test `tests/Unit/Connectors/Api/HtmlAttributesTest.php` (every `html-attributes.json` case byte for byte) and, in the WordPress suite (`tests/Integration/`), for every case neither `WP_HTML_Tag_Processor` nor `WP_HTML_Processor` (where it doesn't bail out) finds an attribute starting `data-flux-` in the result; pin the fixture in `tests/Fixtures/shared/`.
- Create `src/Connectors/Odoo/OdooClient.php` (JSON-2 and JSON-RPC over `OpenHttp`), `OdooValues.php`, `OdooProvider.php`, `OdooStep.php`, `OdooPickers.php`; modify `src/Plugin.php` (register provider and routes behind the gate), `src/Presets/PresetRegistry.php`, `presets/odoo.json` (pinned), `tests/Fixtures/shared/` (re-pin), readme "Outbound hosts". Test `tests/Unit/Connectors/Odoo/OdooProviderTest.php` (every case, in steps of a 5 s budget), `OdooValuesTest.php`, `OdooPickersTest.php`, `tests/Unit/Presets/PresetRegistryTest.php`.

**Interfaces:**
- Consumes: Task 10; W1's `JsonlWriter`, `Backoff`, `StepClock`; W3's `OpenHttp`.
- Produces: `HtmlAttributes::strip()`; `OdooProvider` (kind `odoo`); REST `flux-importer-pro/v1/odoo/languages`, `…/websites`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "the last ID read and the records written survive a step boundary"; "always adds is_published = true"; "image id changes only with write_date"; "the HTML URL rule matches the fixtures byte for byte"; "the picker routes need manage_options and the REST nonce".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.1 and W1 §7's step rules: the step state keeps the last ID read, never an offset. JSON only: never XML-RPC.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `strip-flux-attributes` (first PR, "Strip Flux attributes from upstream HTML") and `odoo-connector` ("Add the Odoo connector").

---

## Train 7C: Akeneo

### Task 13: Akeneo contract, recorded exchanges and preset

**Files (plugin repo):**
- Modify: `docs/shared/connectors.md` (§1 row; §2.5 secret names gain `clientSecret`; §2.22 Akeneo from appendix §4.2; §3.3 list; §4, §5 rows; §9 D60 (token per call, D5), D61 (root models with variant children))
- Create: `docs/shared/fixtures/connectors/akeneo/<case>/`, `docs/shared/presets/akeneo.json`, `docs/shared/fixtures/presets/akeneo-products.jsonl` + `.expected.json`
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (prefix `akeneo-`; `not-a-cms`), the regenerated `not-a-cms.expected.json`, the fixtures READMEs

**Interfaces:**
- Consumes: Task 5's `auth` key (text only; rebase onto it before merging); Task 10's `html-attributes.json` rule.
- Produces:
  - **The cases** (`akeneo`): `token-then-products`, `token-refused`, `channel-locale-invalid`, `simple-products`, `models-with-variants`, `two-level-models`, `variants-out-of-order` (variants of one model spread over several pages), `variant-model-filtered-out`, `search-after-paging`, `family-filter`, `enabled-only`, `disabled-included`, `values-locale-and-scope`, `values-null-fallback`, `select-labels-linked-data`, `price-and-metric`, `wysiwyg-textarea`, `html-data-flux-stripped`, `media-attachments` (attachments with `auth: "source"`), `media-href-other-origin` (falls back to the built URL), `media-filename-from-code`, `categories`, `categories-labels`, `check-unchanged`, `check-changed-model`, `check-changed-product`, `check-timezone` (F17), `full-due`, `forbidden-resource`, `unprocessable`, `rate-limited`, `http-refused`, `http-allowed-in-development`, `guard-refused`, `redirect-refused`, `picker-channels`, `picker-locales`, `picker-families`, `download-headers-own-origin`, `download-headers-other-origin`.
  - `download-headers-*` cases are `{ config, secrets, origin, requests, expected: { authorization, expiresAt } | null }`.
  - **Recorded once, replayed only** (decided: the CE stack of PHP, MySQL and Elasticsearch, with its installer for the icecat catalogue, is too heavy for Pro's test compose file). The recording runs Akeneo PIM Community Edition from its own dev setup under `.superpowers/wt/akeneo-recording/`, following the install steps of Akeneo's `pim-community-dev` README (copied into the PR with the exact commands used), with the PIM time zone set to one other than UTC for F17, and a Connection created in the UI. Exchanges are trimmed; secrets replaced by `test-akeneo-*`. Record F7 (inherited values), F8 (the media download answers directly, or where it redirects) and F17 (the time zone the `updated` filter uses) in the PR and §2.22.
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
- Consumes: Task 13; Task 8 (`Connector.downloadHeaders`, `ConnectorDownloadHeadersInput`); Task 11's `stripFluxAttributes`.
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

  `state` is `{ url, resource, channel, locale, family, enabledOnly, updated, fullAt }`. `secretProblem` requires `clientSecret` and `password`. Models and variants are held **already shaped** (their output values, not the raw API objects), keyed by root model code, and their bytes count against `maxBytes` (appendix §4.2).

- [ ] **Step 1: Write the failing tests:** every case replayed; "requests one token per fetch and stores none" (state and output never contain it); "the token is withheld from quoted errors"; "downloadHeaders answers null for another origin"; "downloadHeaders asks the licence gate first" (through `providerFor`); "an exact locale and channel beat a null one"; "a variant whose model wasn't read is counted, not written"; "media attachments carry auth source and no token"; "held variants are shaped values and count against maxBytes" (`TOO_LARGE` at the limit); "the largest case uses the requests §6 counts" (workerd). EmDash Pro: registration, form `suggest` (`translationOf: "_id"`), pickers gated, preset pinned, "clientSecret is a secret field".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.2.
- [ ] **Step 4:** Run the Pro DoD (recorded cases only; no Akeneo in `test:docker:api`, decided in Task 13). Expected: PASS.
- [ ] **Step 5:** Commit on `akeneo-connector`, branched from **`emdash-pro-wave-7-r2`**; PR against `emdash-pro-wave-7-r2`, "Add the Akeneo connector".

---

### Task 15: WordPress Pro: Akeneo

**Files:** Create `src/Connectors/Akeneo/AkeneoClient.php`, `AkeneoToken.php`, `AkeneoValues.php`, `AkeneoProvider.php` (implements `SuppliesDownloadHeaders` with the `DownloadHeadersGate` trait; its own private `SECRETS` lists `clientSecret` and `password`), `AkeneoStep.php`, `AkeneoPickers.php`; modify `src/Plugin.php` (registers Akeneo only when `freePluginHasDownloadHeaders()`), every list that refuses secret names in a source's config (search for `SECRETS` and secret-name checks across `src/Connectors/` and `src/Sources/`; add `clientSecret` where a list names the others), `PresetRegistry.php`, `presets/akeneo.json`, `tests/Fixtures/shared/`, readme. Test `tests/Unit/Connectors/Akeneo/*Test.php`, `tests/Unit/PluginTest.php`.

**Interfaces:**
- Consumes: Task 13; Task 9 (`freePluginHasDownloadHeaders`, `DownloadHeadersGate`); Task 7 (`SuppliesDownloadHeaders`); Task 12's `HtmlAttributes::strip()`.
- Produces: `AkeneoProvider` (kind `akeneo`); REST `flux-importer-pro/v1/akeneo/channels`, `…/locales`, `…/families`.

- [ ] **Step 1: Write the failing tests:** each case through steps (the token requested again in each step, never stored in the step's state); "downloadHeaders answers null for another origin"; "not registered with an older free plugin"; "the search_after cursor and the held variants survive a step boundary"; "variants of one model spread over several steps end up in one record" (`variants-out-of-order`).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Step boundaries: the step state keeps the token's absence (a new token each step), the current listing (`models` or `products`) and its `search_after` link. Models and their variants are not held in memory across steps: each step appends root models and shaped variants to the step's temporary store (a JSON Lines file beside the output, keyed by root model code), writes simple products straight to the output, and the last step reads the store and writes each root model with its variants, in model order. The store is deleted with the step's other temporary files.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `akeneo-connector`; PR "Add the Akeneo connector".

---

## Train 7D: Webflow

### Task 16: Webflow contract, recorded exchanges and preset

**Files (plugin repo):** Modify `docs/shared/connectors.md` (§1 row; §2.23 from appendix §4.3, including the offset-paging known limit; §3.3; §4, §5 rows; §9 D62 (paced 1 a second on every plan)); create `docs/shared/fixtures/connectors/webflow/<case>/`, `docs/shared/presets/webflow.json`, `docs/shared/fixtures/presets/webflow-items.jsonl` + `.expected.json`; modify `shared-fixtures.mjs` (prefix `webflow-`), `not-a-cms.expected.json`, fixtures READMEs.

**Interfaces:**
- Consumes: Task 10's `html-attributes.json` rule.
- Produces:
  - **The cases** (`webflow`): `live-items`, `staged-items`, `paging-offset`, `all-field-types`, `option-names`, `references`, `multi-image`, `rich-text`, `html-data-flux-stripped`, `locale-id`, `eu-region`, `us-token-on-eu` (401), `total-absent-check`, `check-unchanged`, `check-changed`, `staged-check` (sorted, or `total` only if the staged list has no `sortBy`), `full-due`, `token-refused`, `collection-missing`, `bad-request`, `rate-limited`, `paced-one-per-second`, `picker-sites`, `picker-collections`, `picker-locales` (only if F9 confirms; else omitted).
  - **Written from the reference pages** cited in appendix §4.3 (doc-derived, as Wave 6's Contentful was); re-recorded from real responses at article capture, when spike S3 runs (Task 3, at the start of Task 38), with the token replaced by `test-webflow-token`.
  - **Preset:** appendix §7's `webflow.json` row, `sources: ["webflow"]`.

- [ ] **Step 1:** Read the Get Collection, List Items (staged), Get Site and List Sites reference pages; quote the field-type names and the locale field (F9) into §2.23, and confirm whether the staged list takes `sortBy` and `sortOrder` (appendix §4.3).
- [ ] **Step 2:** Write the exchanges, the preset and the sample; regenerate.
- [ ] **Step 3:** Run `--check` and the plugin DoD. Expected: PASS.
- [ ] **Step 4:** Commit on `webflow-contract`; PR "Add Webflow to the shared contract".

---

### Task 17: Pro: Webflow connector and its EmDash Pro wiring

**Files (Pro repo):** Create `packages/connectors/src/api/webflow.ts`; modify `config.ts` (`"webflow"`), `api/index.ts`, `packages/emdash-pro/src/index.ts`, `index.workerd.ts`, `forms.ts`, `pickers.ts`, `presets.ts`, `presets/webflow.json`, `README.md`, `CHANGELOG.md`. Test `packages/connectors/test/unit/webflow.test.ts`, `webflow-workerd.test.ts`, `packages/emdash-pro/test/*`.

**Interfaces:**
- Consumes: Task 16; W1's `apiClient` with pinned hosts; Task 11's `stripFluxAttributes`.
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

- [ ] **Step 1: Write the failing tests:** every case; "keeps at least 1,000 ms between requests" (fake clock); "an Option value becomes its name"; "never sends the token in a URL"; "the largest case uses the requests §6 counts" (workerd). EmDash Pro: registration, form (no `translationOf`, F10 unconfirmed), pickers gated, preset pinned, `totalMs` honoured by `providerFor`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.3.
- [ ] **Step 4:** Run the Pro DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `webflow-connector`, branched from **`emdash-pro-wave-7`**; PR against `emdash-pro-wave-7`, "Add the Webflow connector".

---

### Task 18: WordPress Pro: Webflow

**Files:** Create `src/Connectors/Webflow/WebflowClient.php`, `WebflowValues.php`, `WebflowProvider.php`, `WebflowStep.php`, `WebflowPickers.php`; modify `Plugin.php`, `PresetRegistry.php`, `presets/webflow.json`, `tests/Fixtures/shared/`, readme. Test `tests/Unit/Connectors/Webflow/*Test.php`.

**Interfaces:**
- Consumes: Task 16; W1's `ApiHttp` + `HostGuard` (the two hosts), `JsonlWriter`, `Backoff`, `StepClock`; Task 12's `HtmlAttributes::strip()`.
- Produces: `WebflowProvider` (kind `webflow`); REST `flux-importer-pro/v1/webflow/sites`, `…/collections`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "the 1-second pacing carries across a step boundary through retryAt"; "the offset survives a step boundary".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `webflow-connector`; PR "Add the Webflow connector".

---

## Train 7E: Drupal

### Task 19: Drupal contract, recorded exchanges, preset and the Drupal 7 recipe

Merges **before** Task 25, which rebases onto it (both change `docs/shared/sql-fixtures/`).

**Files (plugin repo):**
- Modify: `docs/shared/connectors.md` (§1 row; §2.24 from appendix §4.4, including the derived `include`, the absolute `path`, and F15's result; §3.3; §4, §5 rows; §9 D63 (paragraphs as objects, D8), D64 (image relationships included by default))
- Create: `docs/shared/fixtures/connectors/drupal/<case>/`, `docs/shared/presets/drupal.json`, `docs/shared/fixtures/presets/drupal-nodes.jsonl` + `.expected.json`
- Create: `docs/shared/sql-fixtures/drupal7.sql` (a `drupal7` database on the MySQL server: the tables `node`, `node_revision`, `field_data_body`, `field_data_field_tags`, `field_data_field_image`, `taxonomy_term_data`, `taxonomy_vocabulary`, `taxonomy_index`, `file_managed`, `url_alias`, `users`, with the columns Drupal 7.x's schema hooks define that the queries read, and seed rows: three articles, one unpublished, two tags, one image; and `GRANT SELECT ON drupal7.* TO flux_reader`)
- Modify: `docs/shared/sql-fixtures/cases.json` (cases `drupal7: articles`, `drupal7: terms` with `"engine": "mysql"`, `"database": "drupal7"`), `README.md` (the `database` key's values, the new seed), `compose.yaml` (the MySQL and MariaDB services also load `drupal7.sql`), `check.mjs` (`database` on MySQL)
- Modify: `shared-fixtures.mjs` (prefix `drupal-`), `not-a-cms.expected.json`, fixtures READMEs

**Interfaces:**
- Consumes: Task 5's `auth` key (text only); Task 10's `html-attributes.json` rule.
- Produces:
  - **The cases** (`drupal`): `nodes-basic`, `paging-next`, `next-other-origin-refused`, `short-pages` (fewer than 50 with a next link), `language-prefix`, `formatted-text-processed`, `html-data-flux-stripped`, `formatted-text-summary`, `path-alias-absolute`, `images-included-by-default` (page 1 requested twice), `include-derived-empty-field-missed`, `media-needs-typed-include`, `include-given`, `media-image`, `private-file-auth-oauth` (`auth: "source"`), `private-file-auth-basic` (`auth: "source"` or none, as F15 found), `private-file-auth-none` (no `auth`), `relationship-names`, `relationship-not-included`, `paragraphs-objects`, `taxonomy-terms`, `media-entities`, `subdirectory-install`, `basic-auth`, `oauth-client-credentials`, `check-unchanged`, `check-changed`, `full-due`, `jsonapi-off`, `bundle-missing`, `bad-include`, `forbidden`, `http-refused` (with `basic`), `http-allowed-without-auth`, `http-allowed-in-development`, `guard-refused`, `redirect-refused`, `picker-bundles`, `download-headers-basic`, `download-headers-oauth`, `download-headers-none`, `download-headers-other-origin`.
  - **Recording.** From a derived image of the official `drupal:11` (pinned by digest) under `.superpowers/wt/drupal-recording/`: the official image has no `drush`, so the compose file builds one that adds it with Composer, installs the standard profile, enables JSON:API and Basic Auth, configures a private file path and a private file field on articles, adds a second language, and creates content with a script. The contract task writes the exact commands into the compose file and its PR; Task 20 reuses them. `simple_oauth` exchanges are recorded if it installs cleanly in the same image, else written from its docs and marked doc-derived. Record F11, and **F15**: GET one private file's `uri.url` with Basic, and with a Bearer token if `simple_oauth` is scripted, and write each status into §2.24, which then states the rule appendix §4.4 picks for that result.
  - **Preset:** appendix §7's `drupal.json` row, `sources: ["drupal"]`; `source_url` maps `path` directly (written absolute).

- [ ] **Step 1:** Write §2.24.
- [ ] **Step 2:** Record and trim, F11 and F15 included; compute attachment IDs outside the repo.
- [ ] **Step 3:** Write `drupal7.sql` from Drupal 7's `node.install`, `field_sql_storage.module`, `taxonomy.install` and `system.install` (cite the Drupal 7.x file paths in the seed's header comment), and the two queries (appendix §4.4); run `node docs/shared/sql-fixtures/check.mjs --servers` against `compose.yaml` and paste the exact JSON Lines into `cases.json`.
- [ ] **Step 4:** Write the preset and sample; regenerate. Run `--check`, `check.mjs --servers` and the plugin DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `drupal-contract`; PR "Add Drupal to the shared contract".

---

### Task 20: Pro: Drupal connector and its EmDash Pro wiring

**Files (Pro repo):** Create `packages/connectors/src/api/drupal.ts` (or `drupal/`); modify `config.ts` (`"drupal"`), `api/index.ts`, `test/unit/replay.ts` (`GUARDED`), `packages/connectors/package.json` (`servers:api:up` and `test:docker:api` name the `drupal` service and `test/docker/drupal.test.ts`), `test/servers/api/compose.yaml` (the derived `drupal:11` service, seeded with Task 19's commands), `test/servers/compose.yaml` (the MySQL service also loads `drupal7.sql`), `test/fixtures/sql/` (pinned at Task 19's commit; Task 26 re-pins later), `packages/emdash-pro/src/index.ts`, `index.workerd.ts`, `forms.ts` (the `credential` field only when `auth` is `oauth`), `pickers.ts`, `presets.ts`, `presets/drupal.json`, `README.md`, `CHANGELOG.md`; `packages/connectors/test/docker/sql-servers.test.ts` runs the `drupal7:*` cases. Test `packages/connectors/test/unit/drupal.test.ts`, `drupal-workerd.test.ts`, `test/docker/drupal.test.ts` (new), `packages/emdash-pro/test/*`.

**Interfaces:**
- Consumes: Task 19; Task 8 (`downloadHeaders`); Wave 5's token sources (`tokens.credential`); Task 11's `stripFluxAttributes`.
- Produces:

```ts
export const drupal: Connector;   // kind "drupal"; has downloadHeaders
export function drupalRecord(resource: JsonApiResource, included: Map<string, JsonApiResource>, ctx: { base: string; language?: string; auth: "none" | "basic" | "oauth" }): Promise<Record<string, unknown>>;
export function parseInclude(value: string): string[];   // BAD_CONFIG on a bad path
export function derivedInclude(page1: JsonApiResource[]): string[];   // file--file relationships only
export function listDrupalBundles(input: PickerInputLike): Promise<PickerAnswer>;
```

  `state` is `{ url, entityType, bundle, language, include, auth, updated, fullAt }`.

- [ ] **Step 1: Write the failing tests:** every case; "a next link on another origin is CONNECT_FAILED"; "auth source only for private:// files and only with the credentials F15 confirmed"; "downloadHeaders: Bearer from the token source for oauth, Basic for basic only if F15 confirmed it, null for none and for another origin"; "the Basic value is withheld from quoted errors"; "the largest case uses the requests §6 counts" (workerd). EmDash Pro: registration, form, picker gated, preset pinned. Docker: the `drupal7:*` cases pass on MySQL 8.4; "downloads a private file through the core with the header" (`test/docker/drupal.test.ts`: the connector's `downloadHeaders` answer, then the core's media fetcher with that `authorization`, expecting `200` and the file's bytes, for each auth kind F15 confirmed).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.4.
- [ ] **Step 4:** Run the Pro DoD, `test:docker` and `test:docker:api`. Expected: PASS.
- [ ] **Step 5:** Commit on `drupal-connector`, branched from **`emdash-pro-wave-7-r2`**; PR against `emdash-pro-wave-7-r2`, "Add the Drupal connector".

---

### Task 21: WordPress Pro: Drupal

**Files:** Create `src/Connectors/Drupal/DrupalClient.php`, `DrupalRecords.php`, `DrupalProvider.php` (implements `SuppliesDownloadHeaders` with `DownloadHeadersGate`), `DrupalStep.php`, `DrupalPickers.php`; modify `Plugin.php` (registers Drupal only when `freePluginHasDownloadHeaders()`), `PresetRegistry.php`, `presets/drupal.json`, `tests/Fixtures/shared/` (connectors), `tests/Fixtures/sql/` (pinned at Task 19's commit, with `drupal7.sql`; Task 27 re-pins later), `tests/Unit/Connectors/Sql/SharedFixturesTest.php` (the pinned file list gains `drupal7.sql`), readme. Test `tests/Unit/Connectors/Drupal/*Test.php`; `tests/Integration/MysqlTest.php` gains the `drupal7:*` cases.

**Interfaces:**
- Consumes: Task 19; Tasks 7 and 9; Task 12's `HtmlAttributes::strip()`.
- Produces: `DrupalProvider` (kind `drupal`); REST `flux-importer-pro/v1/drupal/bundles`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "the next link and the derived include survive a step boundary"; "page 1 is requested again with the derived include only once, even across steps"; "downloadHeaders answers null for another origin"; "not registered with an older free plugin"; the `drupal7:*` cases through `mysqli`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Step boundaries: the step state keeps the next link to request (the first page's own URL until page 1 has been read with its final `include`), the derived `include` once computed, and whether page 1 has been written, so a step that ends between the two page-1 requests repeats neither the derivation nor the records.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `drupal-connector`; PR "Add the Drupal connector".

---

## Train 7F: HubSpot

### Task 22: HubSpot contract, recorded exchanges and preset

**Files (plugin repo):** Modify `docs/shared/connectors.md` (§1 row; §2.25 from appendix §4.5, with spike S2's results; §3.3; §4, §5 rows; §9 D65 (v3 paths, D9), D66 (no CRM list-and-reuse, D11)); create `docs/shared/fixtures/connectors/hubspot/<case>/`, `docs/shared/presets/hubspot.json`, `docs/shared/fixtures/presets/hubspot-blog-posts.jsonl` + `.expected.json`; modify `shared-fixtures.mjs` (prefix `hubspot-`), `not-a-cms.expected.json`, fixtures READMEs.

**Interfaces:**
- Consumes: Task 2's results (`spike-s2-hubspot.md`, done); Task 10's `html-attributes.json` rule.
- Produces:
  - **Page sizes and limits** (owner ruling on S2): posts `limit=20`, authors and tags `limit=100`, CRM objects `limit=10`, the documented defaults; HubDB rows send **no `limit`** and follow `paging.next.after`. Requests at least 100 ms apart. A `429` without `Retry-After` waits 10 s (the 10-second burst window of the 100 or 190 requests per app); a `429` whose `policyName` names the daily limit fails at once with `RATE_LIMITED` (the contract task quotes the exact `policyName` value from HubSpot's usage-guidelines page; until confirmed, only `Retry-After` and the 10 s wait apply). Public HubDB reads are limited to 10 a second, which the 100 ms gap respects.
  - **Scopes and column types** from S2 (appendix §4.5).
  - **The cases** (`hubspot`): `blog-posts`, `blog-paging-after`, `authors-and-tags`, `no-author-email` (the authors answer has e-mails; the output has none), `featured-image`, `no-featured-image`, `translated-post`, `html-data-flux-stripped`, `blog-check-unchanged`, `blog-check-changed`, `blog-full-due`, `hubdb-rows`, `hubdb-no-limit-sent`, `hubdb-public-portal`, `hubdb-column-types` (every documented value shape: `BOOLEAN` 0/1, `DATE` midnight UTC milliseconds, `DATETIME` milliseconds, `IMAGE`, `FILE`, `FOREIGN_ID`, `SELECT`, `MULTISELECT`, and one undocumented type written as given), `hubdb-paging`, `crm-products`, `crm-companies-properties`, `crm-custom-object`, `crm-paging`, `token-refused`, `scope-missing`, `tier-forbidden`, `table-missing`, `rate-limited`, `rate-limited-no-retry-after`, `daily-limit` (only once its `policyName` is confirmed), `paced-100-ms`, `picker-tables`, `picker-object-types`.
  - **Written from the reference pages** cited in appendix §4.5 and S2 (doc-derived); re-recorded at article capture with a developer test account, token replaced by `test-hubspot-token`.
  - **Preset:** appendix §7's `hubspot.json` row, `sources: ["hubspot"]`.

- [ ] **Step 1:** Write §2.25 with S2's defaults, scopes, column types and rate limits (quoting the S2 notes' URLs).
- [ ] **Step 2:** Write the exchanges, the preset and the sample; regenerate.
- [ ] **Step 3:** Run `--check` and the plugin DoD. Expected: PASS.
- [ ] **Step 4:** Commit on `hubspot-contract`; PR "Add HubSpot to the shared contract".

---

### Task 23: Pro: HubSpot connector and its EmDash Pro wiring

**Files (Pro repo):** Create `packages/connectors/src/api/hubspot.ts`; modify `config.ts` (`"hubspot"`), `api/index.ts`, `packages/emdash-pro/src/index.ts`, `index.workerd.ts`, `forms.ts` (fields shown per `mode`), `pickers.ts`, `presets.ts`, `presets/hubspot.json`, `README.md`, `CHANGELOG.md`. Test `packages/connectors/test/unit/hubspot.test.ts`, `hubspot-workerd.test.ts`, `packages/emdash-pro/test/*`.

**Interfaces:**
- Consumes: Task 22; W1's `apiClient`; Task 11's `stripFluxAttributes`.
- Produces:

```ts
export const HUBSPOT_HOST = "api.hubapi.com";
export const HUBSPOT_BLOG_LIMIT = 20;
export const HUBSPOT_AUTHOR_LIMIT = 100;
export const HUBSPOT_TAG_LIMIT = 100;
export const HUBSPOT_CRM_LIMIT = 10;
// HubDB rows: no limit constant; no limit is sent.
export const HUBSPOT_MIN_GAP_MS = 100;
export const hubspot: Connector;   // kind "hubspot"
export function listHubspotTables(input: PickerInputLike): Promise<PickerAnswer>;
export function listHubspotObjectTypes(input: PickerInputLike): Promise<PickerAnswer>;
```

  `state`: `blog` `{ mode, updated, fullAt }`; `hubdb` and `crm` `{ mode, table | objectType, properties }` (the output hash decides). `secretProblem` requires `token` except `hubdb` with `portalId`.

- [ ] **Step 1: Write the failing tests:** every case; "never writes an author e-mail"; "never writes authorName"; "hubdb with portalId sends no Authorization header"; "a HubDB rows request has no limit parameter"; "keeps at least 100 ms between requests"; "contacts isn't offered by the object-type picker"; "the largest case uses the requests §6 counts" (workerd). EmDash Pro: registration, form (`translationOf: "translatedFromId"`), pickers gated, preset pinned.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.5.
- [ ] **Step 4:** Run the Pro DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `hubspot-connector`, branched from **`emdash-pro-wave-7`**; PR against `emdash-pro-wave-7`, "Add the HubSpot connector".

---

### Task 24: WordPress Pro: HubSpot

**Files:** Create `src/Connectors/HubSpot/HubSpotClient.php`, `HubSpotRecords.php`, `HubSpotProvider.php`, `HubSpotStep.php`, `HubSpotPickers.php`; modify `Plugin.php`, `PresetRegistry.php`, `presets/hubspot.json`, `tests/Fixtures/shared/`, readme. Test `tests/Unit/Connectors/HubSpot/*Test.php`.

**Interfaces:**
- Consumes: Task 22; W1's `ApiHttp` + `HostGuard`, `JsonlWriter`, `Backoff`; Task 12's `HtmlAttributes::strip()`.
- Produces: `HubSpotProvider` (kind `hubspot`); REST `flux-importer-pro/v1/hubspot/tables`, `…/object-types`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "the after cursor survives a step boundary"; "authors and tags are read once per fetch, kept in the step's temp file"; "never writes an author e-mail"; "the 100 ms gap and a 429's wait carry across a step boundary through retryAt".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `hubspot-connector`; PR "Add the HubSpot connector".

---

## Train 7G: Oracle

### Task 25: Oracle contract and shared SQL fixtures

Rebases onto Task 19 before merging (both change `docs/shared/sql-fixtures/`).

**Files (plugin repo):**
- Modify: `docs/shared/connectors.md` (§1 row "Oracle | oracle | direct (node-oracledb Thin) | Relay | Relay"; §2.26 from appendix §4.6, including the port defaults, the TLS-listener hint and the session order; §3.2's type table gains Oracle; §4's engine table gains the Oracle row: the `before` clock `SELECT SYS_EXTRACT_UTC(SYSTIMESTAMP) FROM DUAL` read before `SET TRANSACTION READ ONLY`, then the check `SELECT COUNT(*), MAX("<watermark>"), SYS_EXTRACT_UTC(SYSTIMESTAMP) FROM (\n<query>\n) flux_watermark`, whose third column is `after`, and no `clockSql`; §8 Relay kinds; §9 D67 (Thin only, 12.1+, limits documented), D68 (no `trustServerCertificate`, D12))
- Create: `docs/shared/sql-fixtures/oracle.sql` (user `flux` with tables `type_cases`, `strings`, `numbers`, `products`; reader `flux_reader` with `SELECT` only)
- Modify: `docs/shared/sql-fixtures/cases.json`, `values.json`, `watermark.json` (`engine: "oracle"`; `Engines<T>` gains `oracle`), `clock.json` (Oracle cases: the `before` clock read before the snapshot, and the same-tick write between the clock and `SET TRANSACTION` caught), `README.md`, `compose.yaml` (a `gvenzl/oracle-free` service pinned by digest, seeded with `oracle.sql`, with a TCPS listener as appendix §4.6 says), `check.mjs`

**Interfaces:**
- Consumes: Task 19's merged `sql-fixtures` changes.
- Produces:
  - **cases.json** `oracle:` cases: one per row of appendix §4.6's type table (`NUMBER(10)`, `NUMBER(19)` beyond 2^53, `NUMBER(10,2)`, `NUMBER` without precision, `BINARY_FLOAT`, `BINARY_DOUBLE`, `BINARY_DOUBLE NaN` refused, `VARCHAR2` Unicode, `NVARCHAR2`, `CHAR` padding, `CLOB` over 32 KiB, `DATE`, `TIMESTAMP(9)` truncated, `TIMESTAMP WITH TIME ZONE`, `TIMESTAMP WITH LOCAL TIME ZONE`, `RAW`, `BLOB`, `ROWID`, `BOOLEAN`, `INTERVAL` refused, `JSON` refused), plus `upper-case keys`, `quoted alias keeps case`, `trailing semicolon refused`, `login refused` (`AUTH_FAILED`), `native-encryption hint` (F13, if the image can be set to require it; else the hint is unit-tested on the recorded error code), `read-only transaction refuses DML`, `tcps-connects` (with `ca` if F12 offers it), `tcps-wrong-port-hint` (encrypt on, port 1521: `CONNECT_FAILED` with the TLS-listener hint).
  - **watermark.json** gains `oracle` in each scenario whose type Oracle has (`TIMESTAMP(6)` for `sub-millisecond`, `DATE` for `date`).
  - Every expected byte is taken from `check.mjs --servers` against the Docker image, which runs node-oracledb Thin (installed in a scratch folder under `.superpowers/wt/`, never added to the plugin repo's dependencies).
  - **Recorded facts:** F12 (the `ca` option), F13 (error codes), F18 (whether `SET TRANSACTION` is accepted after the clock query, or needs a `COMMIT` before it), and the TCPS route taken (the image's documented setup, or a hand-made wallet and listener in the seed).

- [ ] **Step 1:** Write §2.26 and the §3.2 and §4 rows. Quote the SET TRANSACTION and SELECT references (appendix §4.6) and node-oracledb's Thin/Thick appendix in §2.26.
- [ ] **Step 2:** Write `oracle.sql`; add the service, with its TCPS listener, to `compose.yaml`; extend `check.mjs` to run `engine: "oracle"` cases with node-oracledb from the scratch folder (a `--oracledb <path>` flag).
- [ ] **Step 3:** Run `check.mjs --servers`; paste the outputs; record F12, F13, F18 and the TCPS route in §2.26.
- [ ] **Step 4:** Rebase onto Task 19. Run the plugin DoD and `check.mjs --servers` again. Expected: PASS.
- [ ] **Step 5:** Commit on `oracle-contract`; PR "Add Oracle to the shared contract".

---

### Task 26: Pro: the Oracle engine, Relay and Docker tests

**Files (Pro repo):**
- Create: `packages/connectors/src/oracle.ts` (`createSqlConnector(oracleEngine)`), `src/sql/oracle-types.ts`
- Modify:
  - `packages/connectors/src/config.ts` (`SocketConnectorKind` gains `"oracle"`), `src/sql/engine.ts` (`SqlKind` gains `"oracle"`), `src/index.ts` (`connectors.oracle`), `packages/connectors/package.json` (`oracledb` pinned, see Decisions);
  - `packages/emdash-pro/package.json` (`oracledb` in runtime `dependencies`, the same pin, beside `mysql2`, `pg` and `tedious`), `packages/emdash-pro/scripts/build.mjs` (`DRIVERS` and `external` gain `oracledb`), `packages/emdash-pro/test/package.test.ts` (`DRIVERS` gains `oracledb`);
  - `packages/relay/src/config.ts` (accepts `oracle` through `SocketConnectorKind`), `packages/relay/package.json` and its image (`oracledb`);
  - `packages/emdash-pro/src/index.ts` (Node entry registers `oracle`; `index.workerd.ts` doesn't), `src/forms.ts` (the Oracle form: "Service name" label; `port` defaults to 2484 with `encrypt` on and 1521 with it off);
  - `test/servers/compose.yaml` (`gvenzl/oracle-free`, same digest and TCPS setup as Task 25), `packages/connectors/test/docker/sql-servers.test.ts` (runs the pinned `oracle:` cases);
  - `test/fixtures/sql/` (re-pinned once at Task 25's commit, after Task 20 has merged its pin of Task 19's commit);
  - `README.md` files, `CHANGELOG.md`
- Test: `packages/connectors/test/unit/oracle-types.test.ts` (`values.json`), `test/unit/oracle.test.ts` (the SQL text and session order with a fake driver), `test/unit/config.test.ts`, `packages/relay/test/config.test.ts`, `packages/emdash-pro/test/index.test.ts`, `test/package.test.ts`

**Interfaces:**
- Consumes: Task 25; `SqlEngine`, `createSqlConnector` (`sql/engine.ts`, `sql/connector.ts`); MySQL's `SqlSession.before` pattern.
- Produces:

```ts
export const oracleEngine: SqlEngine;   // kind "oracle"; no clockSql: the check's third column is `after`; the session's `before` is read before SET TRANSACTION
export const oracle: Connector;         // kind "oracle", Node only; imports oracledb lazily in open()
export function oracleJsonValue(column: OracleColumn, value: unknown): JsonValue;   // throws QUERY_FAILED naming the column
export function oracleWatermarkSql(query: string, watermark: string): string;
export function oracleDefaultPort(encrypt: boolean): 2484 | 1521;
```

- [ ] **Step 1: Write the failing tests:** every `values.json` `oracle` case; "the watermark SQL has no AS before flux_watermark and doubles a quote in the name"; "the session runs ALTER SESSION SET TIME_ZONE = 'UTC', then the clock (before), then SET TRANSACTION READ ONLY (with COMMIT before it if F18 needs it), then the check, then the query, on one connection"; "the engine has no clockSql"; "callTimeout is the time left of the fetch"; "a trailing semicolon is BAD_CONFIG naming it"; "port defaults to 2484 with encrypt on and 1521 off"; "a connection failure with encrypt on carries the TLS-listener hint"; "Relay accepts kind oracle"; "the Workers entry doesn't register oracle; the Node entry does"; "loading the Node entry doesn't load oracledb until an Oracle source opens"; "@fluximporter/connectors/api doesn't import oracledb" (the existing `api-entry.test.ts` import check); "EmDash Pro's package lists oracledb as a driver" (`package.test.ts`). Docker: every `oracle:` case in `cases.json`, `watermark.json` and `clock.json` byte for byte, TCPS included.
- [ ] **Step 2:** Run `pnpm --filter @fluximporter/connectors test`. Expected: FAIL.
- [ ] **Step 3:** EmDash on Workers and WordPress read Oracle through Relay's URL exactly as they read SQL Server today, so nothing else changes there. Check `oracledb`'s release dates (`npm view oracledb time --json`) and pin the newest at least 14 days old (decided: no exemption). Implement as appendix §4.6.
- [ ] **Step 4:** Run the Pro DoD and `test:docker`. Expected: PASS.
- [ ] **Step 5:** Commit on `oracle-connector`, branched from **`emdash-pro-wave-7`**; PR against `emdash-pro-wave-7`, "Add the Oracle connector".

---

### Task 27: WordPress Pro: Oracle through Relay

**Files:** Modify `src/Relay/RelaySetup.php` (the label at line 407 becomes "Database through Flux Relay (SQL Server, MySQL, PostgreSQL, Oracle)"; the help text near line 246 names Oracle and links the Oracle docs page; the connection-name help at line 267 and the class docblock at line 25 name Oracle too), readme FAQ, `tests/Fixtures/sql/` (re-pinned once at Task 25's commit, after Task 21 has merged its pin of Task 19's commit; gains `oracle.sql`), `tests/Unit/Connectors/Sql/SharedFixturesTest.php` (the pinned file list gains `oracle.sql`). Test `tests/Unit/Relay/RelaySetupTest.php`, `SharedFixturesTest.php`.

**Interfaces:**
- Consumes: Task 25 (the docs wording and fixtures); Task 26 for the end-to-end check in Task 33.
- Produces: no new class. WordPress reads Oracle only through Relay, as SQL Server. The pinned `oracle.sql` and `oracle:` cases are kept for parity but not run on WordPress (no Oracle driver there); `SharedFixturesTest` only checks the files are pinned.

- [ ] **Step 1: Write the failing tests:** "the Relay label, help, connection-name help and docblock name Oracle"; "the pinned SQL fixtures include oracle.sql at SOURCE".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Edit the strings (translatable, text domain unchanged); re-pin.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `relay-oracle-wording`; PR "Name Oracle in the Flux Relay source".

---

## Train 7H: Cloud drives

### Task 28: Cloud drives contract and recorded exchanges

**Files (plugin repo):** Modify `docs/shared/connectors.md` (§1 rows; §2.27 Google Drive, §2.28 Dropbox, §2.29 OneDrive from appendix §4.7, with OneDrive's tenant admin consent explained; §2.6 the Google scope becomes per connector and the token cache keys by scope; §3.1's list of file connectors; §4, §5 rows; §9 D69 (listed size as the known length), D70 (Drive redirect followed once without the token), D71 (OneDrive app-only allowed)); create `docs/shared/fixtures/connectors/google-drive/<case>/`, `dropbox/<case>/`, `onedrive/<case>/` (`exchange.json`, `object.bin` where a case downloads, `expected.json`); modify fixtures READMEs.

**Interfaces:**
- Consumes: nothing from Task 1, which runs later at article capture.
- Produces:
  - **The cases** (each folder): `file-by-id` or `file-by-path`, `folder-glob-newest`, `no-match`, `paging`, `unchanged-no-download`, `changed-downloads`, `too-large-listed`, `length-mismatch`, `short-body`, `no-content-length-counted`, `token-refused`, `forbidden`, `not-found`, `rate-limited`, `picker-folders`. Plus Drive: `native-sheet-refused`, `native-doc-refused`, `shared-drive`, `download-direct` and `redirect-once-no-token` (**both main cases** until S1 runs), `redirect-twice-refused`, `scope-drive-readonly`, `token-cache-by-scope`; Dropbox: `continue-cursor`, `non-ascii-path-escaped`, `path-not-found-409`, `other-409-quoted`, `token-refreshed-once`; OneDrive: `me-drive-code`, `drive-id-app-only`, `drive-me-with-app-only-refused`, `download-url-no-token`, `next-link-other-host-refused`, `path-segments-encoded`.
  - **Written from the reference pages** cited in appendix §4.7 (doc-derived); re-recorded at article capture (Task 1 for Drive).

- [ ] **Step 1:** Write §2.27-§2.29. Quote Dropbox's `list_folder` rule for naming the top folder (appendix §4.7) and Microsoft's `downloadUrl` lifetime from the Graph page.
- [ ] **Step 2:** Write the exchanges and bodies; tokens are `test-*-token`.
- [ ] **Step 3:** Run `--check` and the plugin DoD. Expected: PASS.
- [ ] **Step 4:** Commit on `cloud-drives-contract`; PR "Add Google Drive, Dropbox and OneDrive to the shared contract".

---

### Task 29: Pro: Google Drive

**Files (Pro repo):** Create `packages/connectors/src/api/google-drive.ts`; modify `src/api/google-auth.ts` (`accessToken(key, client, now, cache, scope)`, `signJwt(key, nowSeconds, scope)` (the JWT's `scope` claim) and `forgetToken(key, cache, scope)`; the cache key is `key id + scope`; Sheets passes its existing scope), `config.ts` (`"google-drive"`), `api/index.ts`, `packages/emdash-pro/src/index.ts`, `index.workerd.ts`, `forms.ts`, `pickers.ts`, `README.md`, `CHANGELOG.md`. Test `packages/connectors/test/unit/google-drive.test.ts`, `google-drive-workerd.test.ts`, `test/unit/google-auth.test.ts`, `test/unit/google-sheets.test.ts` (unchanged cases still pass), `packages/emdash-pro/test/*`.

**Interfaces:**
- Consumes: Task 28; `files.ts`, `glob.ts`, `google-auth.ts`.
- Produces:

```ts
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
export const googleDrive: Connector;   // kind "google-drive"; streamsWithKnownLength: true
export function driveFileId(value: string): string;   // an ID or a /file/d/<id> or /folders/<id> URL; BAD_CONFIG otherwise
export function listDriveFolders(input: PickerInputLike): Promise<PickerAnswer>;
// google-auth.ts: signJwt, accessToken and forgetToken gain a `scope` parameter
```

- [ ] **Step 1: Write the failing tests:** every case; "a Sheets token is never used for Drive, nor the reverse"; "forgetToken forgets only the scope it is given"; "the JWT's scope claim is the connector's scope" (the existing Google auth vectors still pass for Sheets); "the redirect target gets no Authorization header"; "a folder ID with a quote is BAD_CONFIG before any request"; "streams exactly the listed size"; "the largest case uses the requests §6 counts" (workerd). EmDash Pro: registration, form, picker gated, `providerFor` keeps the full `maxBytes` on Workers.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as appendix §4.7.
- [ ] **Step 4:** Run the Pro DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `google-drive-connector`, branched from **`emdash-pro-wave-7`**; PR against `emdash-pro-wave-7`, "Add the Google Drive connector".

---

### Task 30: Pro: Dropbox and OneDrive

**Files (Pro repo):** Create `packages/connectors/src/api/dropbox.ts`, `onedrive.ts`; modify `config.ts` (`"dropbox"`, `"onedrive"`), `api/index.ts`, `packages/emdash-pro/src/index.ts`, `index.workerd.ts`, `forms.ts` (each with a `credential` field; the help gives the exact authorise and token URLs and scopes of appendix §4.7, and OneDrive's explains tenant admin consent), `pickers.ts`, `README.md`, `CHANGELOG.md`. Test `packages/connectors/test/unit/dropbox.test.ts`, `onedrive.test.ts`, their `-workerd` tests, `packages/emdash-pro/test/*`.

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

- [ ] **Step 1: Write the failing tests:** every case of both; "dropboxApiArg escapes é and emoji as \\uXXXX"; "a 401 invalidates the token source once, then AUTH_FAILED"; "OneDrive's downloadUrl gets no Authorization header and goes through the guarded fetch"; "drive me with an oauth2-client credential is BAD_CONFIG"; "the largest case uses the requests §6 counts" (workerd, each). EmDash Pro: registration, forms, pickers gated.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the Pro DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `dropbox-onedrive-connectors`, branched from **`emdash-pro-wave-7`**; PR against `emdash-pro-wave-7`, "Add the Dropbox and OneDrive connectors".

---

### Task 31: WordPress Pro: Google Drive

**Files:** Create `src/Connectors/GoogleDrive/DriveClient.php`, `DriveProvider.php`, `DriveStep.php` (resumable as `S3Step`), `DrivePickers.php`; modify `src/Connectors/Google/GoogleAuth.php` (scope parameter on signing, fetching and forgetting a token; cache keyed by scope), `Plugin.php`, `tests/Fixtures/shared/`, readme. Test `tests/Unit/Connectors/GoogleDrive/*Test.php`, `tests/Unit/Connectors/Google/GoogleAuthTest.php`.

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
- Consumes: Task 28; the free plugin's token sources (`FetchStepInput::tokens()`, `Security/OAuthTokenSource`); `S3Step`'s resume rules.
- Produces: `DropboxProvider` (kind `dropbox`), `OneDriveProvider` (kind `onedrive`); REST `…/dropbox/folders`, `…/onedrive/folders`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "range-ignored-restarts" for both; "OneDrive re-reads the item each step for a fresh downloadUrl"; "etag-changed-restarts-once, then CONNECT_FAILED on a second change"; "Dropbox-API-Arg escapes non-ASCII" (`json_encode` with no `JSON_UNESCAPED_UNICODE`, and `/` unescaped: compare with the TypeScript output byte for byte); "a waiting token source is passed through as the free plugin's waiting error".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `dropbox-onedrive-connectors`; PR "Add the Dropbox and OneDrive connectors".

---

### Task 33: Release prep (once per release group)

Run once for R1 (Odoo, Webflow, HubSpot, Oracle, drives: Pro and WordPress Pro only, no core change) and once for R2 (the core piece, Akeneo, Drupal: core, WordPress free, Pro, WordPress Pro). The groups are decided (§14).

**Pro release branches.** A Pro release is cut only after Wave 6's own Pro release has landed Wave 6 on Pro's `main`. Then `emdash-pro-wave-7` is rebased onto `main` and R1 is cut from it (it holds no R2 work). For R2, `emdash-pro-wave-7-r2` is merged into `emdash-pro-wave-7` (rebased onto `main`), and R2 is cut from that.

**Files:**
- Plugin repo (R2 only): `packages/emdash/package.json`, `src/meta.ts`, `tests/unit/definition.test.ts` → the next minor; first-release rows in `connectors.md` and `template-format.md`.
- WordPress free (R2 only): `fluximporter.php`, `readme.txt` → the next minor.
- Pro: `packages/emdash-pro/package.json` (version; R2: the core range), `CHANGELOG.md`, the tarball under `releases/`; Relay's version and image (R1, for Oracle).
- WordPress Pro: `flux-importer-pro.php`, changelog → the next minor; R2: the minimum free version.
- Site:
  - docs pages (appendix §12) for the group's integrations: `src/content/docs/emdash/pro/<slug>.md` and `wordpress/pro/<slug>.md` for `odoo`, `webflow`, `hubspot`, `oracle`, `google-drive`, `dropbox`, `onedrive` (R1) and `akeneo`, `drupal`, `drupal-7` (R2); Oracle's WordPress page is about Relay; the Oracle pages state the Thin limits and the TLS port; the OneDrive pages explain tenant admin consent; the Drive pages list the redirect behaviour as unconfirmed until S1 runs; the Drupal pages say which private-file auth F15 confirmed;
  - the template-format reference documents `auth` and `data-flux-attachment-auth`, and the WordPress HTTP-hooks limit (R2);
  - `src/content/docs/emdash/pro/relay.md` and its WordPress twin name Oracle (R1);
  - `src/data/integrations.ts` flips the group's rows to `Available` at release.

**Interfaces:**
- Consumes: every task of the group merged.

- [ ] **Step 1:** Run the shared-fixture parity check from one plugin commit: `--check`, `check.mjs --servers`; WordPress free `composer test` (R2), Pro `pnpm test` and `test:docker`, WordPress Pro `composer test`, each with `SOURCE` equal to that commit. Expected: all PASS. Any failure holds back both platforms.
- [ ] **Step 2:** Run every repo's DoD, plus `pnpm test:integration` and `pnpm test:cf` (R2), and `test:docker:api` (Pro).
- [ ] **Step 3:** Import end to end on both platforms from local emulators, with the preset applied, a real import, and a re-run showing `unchanged`: Odoo 19 (R1), Oracle Free through a local Relay on WordPress and on EmDash on Workers, and directly on EmDash on Node over TCPS (R1); Akeneo CE from the recording setup of Task 13 with images downloaded through `downloadHeaders` (R2: check the media library has the images and that no log line, journal row or media map row holds the token); Drupal 11 with a private image, with the auth kind F15 confirmed (R2). Webflow, HubSpot and the drives replay their recorded cases only, unless their capture accounts already exist.
- [ ] **Step 4:** Write any fact still unconfirmed (appendix §10: F1 and F10 until S1 and S3 run at capture, and any other the contract tasks couldn't settle) into the release notes, the changelogs and the docs pages, as Wave 6 did.
- [ ] **Step 5:** Open the version and docs PRs: "Release <version>" on the plugin and WordPress free (R2), "Release Flux Importer Pro <version> for EmDash", "Release Flux Importer Pro <version> for WordPress", and "Document the <group's integrations>" on the site. Merge the docs PR only when the release is live.
- [ ] **Step 6:** Ask the owner for the go on each publish and tag, and publish nothing without it. After the go: the core tag (R2; npm via `release.yml`), the Pro release, Relay's image (R1), both WordPress releases, then the site's `sync-version.yml`.

---

### Tasks 34-51: Articles (gated: start only when the release that ships the integration is live)

Each article is its own task and PR on the site repo; all can run in parallel. Each follows the same steps:

- [ ] **Step 1:** Ask the parent agent for the capture account in the table (owner ruling: accounts are asked for at article time). Docker sources need none. Task 38 starts by running spike S3 (Task 3) with the Webflow account, and Task 46 by running spike S1 (Task 1) with the Google service account; each follows the spike's own steps and records its result before the capture. No release waits on them: if a spike finds a difference from the recorded cases, Step 3's contract fix applies.
- [ ] **Step 2:** Run the keyword check (`.superpowers/sdd/articles/2026-12-09-site-articles-design.md`). It picks the title, slug and angle, not whether the page exists.
- [ ] **Step 3:** Capture from a real import. Screenshots at 1280 wide in the existing style; two or three animations with W1 Task 19's `tools/animations`, each at most 1,048,576 bytes, with a poster. If this capture is the first live run of a connector whose cases are doc-derived (Webflow, HubSpot, drives), compare the live answers with the recorded cases; a difference opens a contract fix PR (and the re-pin PRs) before the article publishes.
- [ ] **Step 4:** Write it per the guides design: what the free plugin already does first, then what Pro adds; `GuideCTA placement="top" integration="<slug>"` and an end `GuideCTA`; links to the docs page, `/pricing/` and the other platform's article. HubSpot articles say "publish", "sync" or "move", never "replace".
- [ ] **Step 5:** Run the site DoD and check the page's weight against an existing guide. The owner requests indexing in Search Console after deploy.

| Task | File under `src/content/docs/guides/` (the keyword check may rename) | Capture source (what the owner provides) | PR |
| --- | --- | --- | --- |
| 34 | `import-odoo-into-emdash.mdx` | Docker Odoo 19 with demo data (nothing) | "Add the Odoo guide for EmDash" |
| 35 | `import-odoo-into-wordpress.mdx` | the same | "Add the Odoo guide for WordPress" |
| 36 | `import-akeneo-into-emdash.mdx` | Akeneo CE from Task 13's recording setup, icecat catalogue (nothing) | "Add the Akeneo guide for EmDash" |
| 37 | `import-akeneo-into-wordpress.mdx` | the same | "Add the Akeneo guide for WordPress" |
| 38 | `migrate-webflow-to-emdash.mdx` | the owner's Webflow site and site token (runs S3 first) | "Add the Webflow migration guide for EmDash" |
| 39 | `migrate-webflow-to-wordpress.mdx` | the same | "Add the Webflow migration guide for WordPress" |
| 40 | `migrate-drupal-to-emdash.mdx` (with the Drupal 7 recipe) | Docker Drupal 11 and the Drupal 7 fixture database (nothing) | "Add the Drupal migration guide for EmDash" |
| 41 | `migrate-drupal-to-wordpress.mdx` | the same | "Add the Drupal migration guide for WordPress" |
| 42 | `move-hubspot-blog-to-emdash.mdx` | a HubSpot developer test account and a service key | "Add the HubSpot guide for EmDash" |
| 43 | `move-hubspot-blog-to-wordpress.mdx` | the same | "Add the HubSpot guide for WordPress" |
| 44 | `import-oracle-into-emdash.mdx` | Docker Oracle Free and a local Relay (nothing) | "Add the Oracle guide for EmDash" |
| 45 | `import-oracle-into-wordpress.mdx` | the same | "Add the Oracle guide for WordPress" |
| 46 | `import-google-drive-into-emdash.mdx` | the existing Google Cloud service account and a shared Drive folder (runs S1 first) | "Add the Google Drive guide for EmDash" |
| 47 | `import-google-drive-into-wordpress.mdx` | the same | "Add the Google Drive guide for WordPress" |
| 48 | `import-dropbox-into-emdash.mdx` | a free Dropbox account and an App Console app | "Add the Dropbox guide for EmDash" |
| 49 | `import-dropbox-into-wordpress.mdx` | the same | "Add the Dropbox guide for WordPress" |
| 50 | `import-onedrive-into-emdash.mdx` | a personal Microsoft account and an Entra app registration | "Add the OneDrive guide for EmDash" |
| 51 | `import-onedrive-into-wordpress.mdx` | the same | "Add the OneDrive guide for WordPress" |

Assets go under `src/assets/guides/<slug>/`. Each task links its integration card to the article (the second of each pair links both; the three drive pairs link from the `cloud-drives` card).

---

## Open questions for the owner

The appendix's §14, as it stands after the 2026-12-29 rulings.

**Decided on 2026-12-29** (recorded in `wave-7/progress.md`; the builder takes these as given):

1. **Pro branches:** Pro work stacks on `emdash-pro-wave-7`, cut from `origin/emdash-pro-wave-6`, with R2's Pro work on `emdash-pro-wave-7-r2` (Global Constraints), until Wave 6's release lands on Pro `main`.
2. **Spike S2** is done (`wave-7/spike-s2-hubspot.md`); Task 22 uses its defaults and sends no HubDB `limit`.
3. **Live spikes S1 and S3** wait for the owner's accounts at article time (Tasks 46 and 38). No train blocks on them.
4. **WordPress transport and redirects (D2, D3):** keep the existing guarded `wp_remote_request`; follow guarded redirects and drop the header at the first other origin.
5. **Release groups:** R1 (Odoo, Webflow, HubSpot, Oracle, drives) as a Pro minor; R2 (core piece, Akeneo, Drupal) as a core minor plus a Pro minor. Each publish still waits for the owner's go.
6. **Webflow's terms:** no confirmation asked; the customer's own site token; angle "move your Webflow CMS content".
7. **oracledb:** the newest release at least 14 days old when Task 26 runs; no exemption.
8. **Odoo versions:** 17 and later promised; 16 works untested.
9. **Oracle Thin limits** (12.1 and later; no native network encryption, so TCPS or clear text): accepted and documented.
10. **Microsoft tenant consent:** the OneDrive docs cover delegated `Files.Read` first and app-only `Files.Read.All` with tenant admin consent second.
11. **D1-D13:** accepted as recommended.

**Still open:**

1. **A paid Webflow site plan** for the capture, only if S3 finds Starter refused. *Default:* ask then.
2. **Capture accounts at article time:** a Webflow account, a HubSpot developer test account, a free Dropbox account, a Microsoft account with an Entra app, and the existing Google Cloud project. Odoo, Akeneo, Drupal and Oracle run locally.

---

## Self-review notes

- **Spec coverage.**
  - §1, §2: Global Constraints, Decisions.
  - §3 (shared piece): Tasks 5-9; §3.7 release gate and branches: Global Constraints, Tasks 8, 9, 14, 15, 20, 21, 33.
  - §4.1 Odoo: Tasks 10-12. §4.2 Akeneo: Tasks 13-15. §4.3 Webflow: Tasks 16-18 (and 3, at Task 38). §4.4 Drupal and Drupal 7: Tasks 19-21. §4.5 HubSpot: Tasks 22-24 (Task 2 done). §4.6 Oracle: Tasks 25-27. §4.7 drives: Tasks 28-32 (and 1, at Task 46). §4 intro rules (http refused, `data-flux-*` names neutralised): Tasks 10-12 and every connector's cases.
  - §5 change detection and §6 limits: each contract task's §4 and §5 rows; each connector's `check-*` cases.
  - §7 presets: Tasks 10, 13, 16, 19, 22 (files and fixtures), 11, 12, 14, 15, 17, 18, 20, 21, 23, 24 (shipping).
  - §8 hosts and §9 secrets: Global Constraints; each Pro and WordPress Pro task's README and readme; Task 14 (`clientSecret`).
  - §10 facts: Tasks 1-3 (spikes), contract tasks (F5, F7-F9, F11-F13, F15-F18), Task 33 Step 4.
  - §11 deviations: owner review; D numbers in each contract task.
  - §12 site: Task 4 (Planned), Task 33 (docs, Available). §13 articles: Tasks 34-51. §14: open questions.
- **Builder check** (read as someone who knows neither the code nor the research): every task names its repo, files, the names it consumes and produces, its test names, its branch and its PR title; every provider fact links to the appendix section that cites its source; every open fact names its fallback; numbering is fixed so parallel trains don't collide; every Pro task names its base and PR target (`emdash-pro-wave-7` or `emdash-pro-wave-7-r2`). Gaps fixed while checking: the WordPress Pro feature check got its own task (9) so Tasks 15 and 21 don't each invent one; Task 5's `media-cases` regeneration moved to Task 6, because the generator can't write `auth` before the core keeps it; the Drupal 7 fixtures moved into `docs/shared/sql-fixtures/` so `check.mjs` and both platforms' SQL runners already reach them; the Google token cache keyed by scope is in both Task 29 and Task 31.
- **Plan review (2026-12-29)** fixed: C1 (Pro branches, Global Constraints and every Pro task); I1-I3 (the authoriser's shape, deferral and caching, Tasks 5-7); I4-I9 (Odoo, Akeneo, Drupal, HubSpot, Oracle facts and files); I10 (the `-r2` branch); I11 (SQL fixtures order); I12 (Review Focus and `-workerd` counts); I13 (S1 and S3 at capture); and the Minor findings in the tasks they name.
- **Names used across tasks** are those of the Interfaces blocks: `DownloadHeadersInput`, `DownloadHeaders`, `downloadHeaders`, `batchAuthoriser`, `DownloadAuthoriser`, `MAX_HEADER_CALLS`, `wellFormedHeader`, `SuppliesDownloadHeaders`, `ConnectorDownloadHeadersInput`, `freePluginHasDownloadHeaders`, `DownloadHeadersGate`, `MediaAuthDeferred`, `HeaderCall`, `stripFluxAttributes`, `HtmlAttributes::strip`, `odoo`, `odooApi`, `odooImageId`, `absolutiseOdooHtml`, `akeneo`, `akeneoToken`, `akeneoValue`, `akeneoAttachmentId`, `webflow`, `WEBFLOW_HOSTS`, `WEBFLOW_MIN_GAP_MS`, `drupal`, `drupalRecord`, `parseInclude`, `derivedInclude`, `hubspot`, `HUBSPOT_BLOG_LIMIT`, `HUBSPOT_AUTHOR_LIMIT`, `HUBSPOT_TAG_LIMIT`, `HUBSPOT_CRM_LIMIT`, `HUBSPOT_MIN_GAP_MS`, `oracleEngine`, `oracle`, `oracleJsonValue`, `oracleWatermarkSql`, `oracleDefaultPort`, `googleDrive`, `DRIVE_SCOPE`, `driveFileId`, `dropbox`, `dropboxApiArg`, `onedrive`, `GRAPH_HOST`.
- **Task count:** 51.

| Train | Tasks | Count |
| --- | --- | --- |
| G0 (spikes, site) | 1-4 (2 done; 1 and 3 at capture) | 4 |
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
