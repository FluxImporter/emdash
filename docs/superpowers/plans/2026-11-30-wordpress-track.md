# WordPress track (weeks 2-4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. This is a track plan. Tasks 1-3, 14-15, 20-24 and 25-33 are built from this document. Each parity slice task (4-13 for slices 1-10, 16-19 for slices 11-14, 34 for slice 15) starts by writing the slice's own spec and plan in the WordPress repo, and its implementer then works from that plan. Each task stands alone: its Interfaces block names everything it uses from other tasks. "Parallel execution" says what runs together.

**Goal:** The free Flux Importer plugin for WordPress does what the EmDash plugin (0.9.0) does, within what WordPress allows. It reads and writes the shared template format and is submitted to wordpress.org. The Flux Importer Pro add-on adds FTP, FTPS and SFTP directly, and SQL Server through Flux Relay, behind the shared licence.

**Architecture:** The WordPress rewrite (slices A-R) moves onto template v1. A PHP validator and engine evaluate the same templates EmDash does. JSONata comes from a fork of `jhumanj/jsonata-php`, behind a policy and limits layer that mirrors EmDash's. The rewrite's single importer record gives way to EmDash's model, with templates, saved sources, schedules, jobs and per-record rows each in its own table. Every source that fetches uses one source-provider interface: URL feeds in the free plugin, connectors in Pro. Providers fetch in resumable steps of at most 20 s, so shared hosting's 30 s limit never cuts a run or leaves a partial file. The admin is rebuilt to the design handoff with `@wordpress/components`. Pro is a separate GPL plugin. It registers source providers through a filter and checks its licence against `licence-api.md`.

**Tech Stack:** PHP 8.1+ (CI on 8.1 and 8.3), WordPress 6.5+, Composer, PHPUnit 10, PHPStan level 8, Itineris PHPCS. JavaScript through `@wordpress/scripts` 27 with `@wordpress/components` and Jest. `@wordpress/env` (Docker) runs a real-WordPress suite. Libraries: `league/commonmark` 2 (free plugin); phpseclib 3 prefixed with Strauss, and PHP's cURL extension (Pro).

**Spec:** `docs/superpowers/specs/2026-11-30-flux-two-platforms-pro-design.md`: "WordPress parity", "Decisions", "Schedule" and "Review focus". With it come the shared contracts `docs/shared/template-format.md`, `docs/shared/connectors.md` and `docs/shared/licence-api.md`, which are binding for WordPress behaviour, and the handoff `docs/superpowers/plans/2026-11-30-week1-handoff.md`.

## Global Constraints

- **Repos and paths:**
  - free plugin: `FluxImporter/fluximporter` (private) at `/home/dan/Code/misc/fluximporter`;
  - Pro add-on: new private repo `FluxImporter/fluximporter-pro` at `/home/dan/Code/misc/fluximporter-pro` (Task 20);
  - JSONata fork: new public repo `FluxImporter/jsonata-php` (Task 3);
  - shared contracts and fixtures: `docs/shared/` in public `FluxImporter/emdash` at `/home/dan/Code/misc/emdash-fluximporter`.
- **The shared contracts are binding.** If WordPress has to behave differently from them, the contract changes first, in its own PR to the emdash repo. That PR merges before the slice that depends on it.
- **Owner decisions of 2026-11-30:**
  - **D1:** `regex` filters are left unconverted. The migration keeps the importer and asks the user to rewrite the filter.
  - **D2:** `portableText` is written on WordPress as sanitised HTML.
  - **D3:** there is no `delete` missing-entries action. Missing entries are trashed or unpublished.
  - **D4:** block layouts come from patterns only. Using an existing page as a layout is out for launch.
  - **D5:** placeholder values are escaped.
  - **D6:** the SFTP host key is pinned on first connect (TOFU), and a changed key is refused.
  - **D7:** connector hosts may be private or loopback.
  - **D8:** this plan handles shared hosting's ~30 s `max_execution_time` against the 120 s connector total (Decision P5).
  - **Licence:** one Flux Importer Pro licence covers both platforms, with shared seats. WordPress sends platform `wordpress`.
  - **FTPS:** verifies the server certificate. `ftp_ssl_connect` isn't used.
- **WordPress:**
  - PHP 8.1+ and WordPress 6.5+;
  - shared hosting is the norm: no long-running process, no extra service, `max_execution_time` around 30 s.
- **wordpress.org rules (free plugin):**
  - GPL-2.0-or-later;
  - no locked or trial features;
  - no request to a service the admin hasn't set up: no telemetry and no licence call;
  - no `Update URI` header.

  Pro is GPL-2.0-or-later too. Its key gates updates and support, never code that is already installed (spec "Lapsed licence").
- **Names:**
  - "Flux Importer": slug and text domain `flux-importer`; exported templates carry `generator.plugin: "flux-importer"`.
  - "Flux Importer Pro": slug and text domain `flux-importer-pro`.
  - REST namespace: `flux-importer/v1`.
- **Admin copy** (`docs/flux-design-handoff/admin/Copy.dc.html`):
  - nouns: import, template, source, schedule, dry run, rollback, record rules;
  - times in UTC;
  - zero counts are hidden, and all zero reads "No changes";
  - every string is translatable, with plural forms.
- **Limits, copied from EmDash:**

  | Limit | Value |
  | --- | --- |
  | Template JSON | 262,144 bytes |
  | Expression | 4,096 bytes |
  | Expression evaluation | 100,000 steps; sequences of 100,000; depth 200; 1,000 ms per evaluation |
  | `$pad` width | 10,000 |
  | Array nesting | 32 levels |
  | Connector connect / total | 15 s / 120 s |
  | Source file and fetch | `wp_max_upload_size()`, the counterpart of EmDash's `maxSourceBytes` |
  | XLSX workbook | 10 MiB, or the upload limit when it is lower |
  | One record | 4 MiB |
  | Image and file mappings | 5 per template |
  | URL sources | 2,048 characters; at most 5 redirects |
- **Licence gating** (`licence-api.md` §5):
  - a status check is cached for 7 days;
  - a cached `ok` keeps working for 30 days without a successful check;
  - a `4xx` answer is final;
  - a lapsed licence keeps already-activated sites working.
- **Code:**
  - the rules of `RECREATE_PROMPT.md` §15, §16 and §18: strict types, final classes, Yoda conditions, 120 columns, PHPStan level 8;
  - a PHPUnit test for every class, named `test_snake_case`;
  - no `__experimental*` components.
- **Git:**
  - one branch per task, merged into `main` by PR; branch names describe the work;
  - commit and PR text carries no AI attribution: no `Co-Authored-By`, no "Generated with";
  - stage files by name. `.claude/skills/frontend-design/` stays untracked in the WordPress repo, and `sites/dev/emdash-env.d.ts` stays dirty in the emdash repo;
  - in the WordPress repo, write the commit message to a file and commit with `-F`, as slice R's plan does, and run `source ~/.nvm/nvm.sh && nvm use 20` before npm.
- **Database versions:** slice 1 takes version 6. Every later slice that adds a table takes the next free `FLUX_IMPORTER_DB_VERSION` when it merges, rebasing if another slice took it first. Each migration only creates or alters its own tables.
- **Definition of done:**
  - WordPress and Pro repos: `composer style:check && composer phpstan && composer test && npm run lint:js && npm test && npm run build && npm run test:wp`, with CI green, plus the browser walk `tests/e2e/run.mjs` when a task changes a screen;
  - emdash repo: `pnpm format && pnpm typecheck && pnpm lint && pnpm test`.

## Review Focus

1. **A run on an unchanged source, started by a schedule.** WP-Cron runs with no logged-in user, so kses filters the content, and `wp_unique_post_slug` may have renamed a slug. Expected: every record is `unchanged` and nothing is written, the same as from the wizard. Tests: Task 9, `test_unchanged_source_is_unchanged_from_cron_as_from_wizard`; Task 11, `test_scheduled_run_writes_nothing_on_unchanged_feed`.
2. **A request killed by `max_execution_time` in the middle of a step** (a fetch step or a job chunk). Expected:
   - the next step resumes;
   - no record is written twice;
   - no partial download is imported;
   - the job never stays `running` with nothing advancing it.

   Tests: Task 6, `test_resumes_after_a_partial_download_without_importing_it`; Task 9, `test_killed_chunk_resumes_without_rewriting_records`.
3. **Rotated salts or a changed `FLUX_IMPORTER_ENCRYPTION_KEY`.** Stored credentials and the Pro key can no longer be decrypted. Expected:
   - the source fails with `CREDENTIAL_MISSING` and asks for the value again;
   - Pro asks for the key again;
   - nothing sends a garbled header, and nothing fatals.

   Tests: Task 6, `test_undecryptable_credential_is_credential_missing`; Task 20, `test_undecryptable_key_asks_for_it_again`.
4. **Two WP-Cron requests start the same schedule at once**, from two page loads, or from WP-Cron and the real-cron endpoint. Expected: one job and no duplicate posts. Test: Task 7, `test_concurrent_ticks_start_one_job`.
5. **An empty source with missing entries turned on.** Examples: a SQL query with no rows through Relay, a feed that briefly answers `[]`, a CSV with only its header. Expected: the missing phase refuses once `maxPercent` is passed (default 25) instead of trashing or unpublishing every owned entry. Tests: Task 11, `test_empty_source_refuses_missing_phase`; Task 23, `test_empty_relay_result_never_removes_entries`.

---

## Decisions this plan makes

The spec, the handoff and the owner left these open.

| # | Decision | Why |
| --- | --- | --- |
| P1 | Parity slices are numbered, not lettered. Their files are `docs/superpowers/specs/<date>-parity-NN-<name>-design.md` and `docs/superpowers/plans/<date>-parity-NN-<name>.md`, with the lettered slices' header lines (Status, Spec authority, Predecessor). Slices S and T, which slice R's design planned, wait until after launch. The exception is the destination-prefix lookup that `template-format.md` §3 needs, which slice 1 takes. | Letters A-R are used, and S and T are reserved. |
| P2 | The data model follows EmDash. Each entity has its own table: `fluximporter_templates` (slice 1); `fluximporter_sources` (slice 3); `fluximporter_schedules` (slice 4); `fluximporter_jobs` and `fluximporter_records` (slice 6, replacing `fluximporter_logs`). Slice 1 converts and drops `fluximporter_importers`. Job and record statuses are EmDash's (`packages/emdash/src/engine/types.ts`: `JobStatus`, `RecordStatus`). | The Jobs, Templates, Sources and Schedules tabs show these entities. Per-record rows hold the diff, the journal and the run log. |
| P3 | Slice 1 removes the old importer screens (main list, create, edit, run). Until Task 15 lands, imports run from WP-CLI and REST, and the Imports home (Task 14) shows what exists. | There are no users, and the owner decided the screens are reshaped, not kept. An adapter keeping them alive would be thrown away within days. |
| P4 | `taxonomies` (`match`, `separator`, `hierarchy`, `create`) land in slice 1. Slice 11 covers references, authors, and the value rules for `post_author`, `post_parent`, term `parent` and `role`. | The spec's first review-focus test is a CSV of posts with taxonomies. |
| P5 (D8) | **Fetch steps.** A fetch runs in steps. Each step lasts at most `StepBudget::seconds()`: 20 s, or `max_execution_time` minus 8 s when that is lower, but never under 5 s. Before each step the runner tries `set_time_limit()`; where that works and the limit is 0 or at least 150 s, the fetch runs in one step.<br>**Resuming.** A download resumes by byte offset: FTP and FTPS `REST`, an SFTP offset read, or HTTP `Range` with `If-Range` when the server sends `Accept-Ranges: bytes` and a strong `ETag`. The 120 s total is fetch time summed over the steps, and connect (15 s) applies per step.<br>**A changed file.** If the file changes between steps (path, size and mtime, or `ETag`), the download starts again. That counts toward the total.<br>**Steps of an import.** Job chunks use the same budget in place of `ImportBudget::MAX_EXECUTION_TIME` (25 s).<br>**Partial files.** The partial file is kept outside the staged-file store and moved in only when complete: its byte count matches and its hash is computed.<br>**No resume.** A server that can't resume and can't finish within one step fails with `TIMEOUT`, and the message names the host's time limit and suggests WP-CLI or Relay. | The 120 s connector budget has to fit a host that stops each request at 30 s. |
| P6 | Mapping types whose behaviour comes in a later slice validate from slice 1: `image` and `file` (slice 9), `reference` (slice 11). Until that slice lands, job creation refuses them with the problem `not_supported_yet`, naming the field. | Templates round-trip from day one. |
| P7 | **The fork.** JSONata comes from the public fork `FluxImporter/jsonata-php`, which renames its namespace to `FluxImporter\Vendor\Jsonata` and requires PHP `>=8.1`. The policy and limits layer lives in the plugin, under `src/Expressions/`. | `spikes/jsonata/FINDINGS.md` recommends a fork. The renamed namespace can't clash with another plugin that bundles upstream. |
| P8 (D2) | **How `portableText` becomes HTML on WordPress:**<br>`html`: `wp_kses_post`.<br>`markdown`: CommonMark through `league/commonmark` (EmDash's markdown-it is CommonMark too), then `wp_kses_post`.<br>`text`: paragraphs split on blank lines, single line breaks as `<br>`, every value escaped.<br>**Removed markup.** When kses removes markup, the record gets the warning `removed_markup`. With `unknownMarkup: "fail"`, the record fails with `unknown_markup` instead.<br>**Other options.** `baseUrl`, `images` and `imageErrors` keep their EmDash meaning; images go through slice 9. | The owner chose sanitised HTML. The codes are EmDash's `PortableTextCode`. |
| P9 (D1) | **A regex rule.** An importer with a `regex` rule becomes a template without `source.filter`. Its old rules are kept in the row's `migration_notes`. Job creation refuses with `filter_rewrite_needed` until the user saves a filter or clears the note. | Dropping the rule would import records it used to filter out (`template-format.md` §7.2). |
| P10 | **Shared fixtures.** They live in `docs/shared/fixtures/` in the emdash repo, written by `packages/emdash/scripts/shared-fixtures.mjs` from the EmDash engine (Task 1).<br>**In the WordPress repo.** The repo copies them into `tests/Fixtures/shared/`, pinned to an emdash commit recorded in `tests/Fixtures/shared/SOURCE`. CI fetches that commit (the emdash repo is public) and fails on any difference. | The two platforms are tested against the same expected outputs, not against two readings of the docs. |
| P11 | **The real-WordPress suite.** It lives in `tests/WordPress/` and runs in `@wordpress/env` (`npm run test:wp`). It covers what WordPress's own code must decide: `parse_blocks`, `serialize_blocks`, kses, media sideloading, cron and `dbDelta`. The stub-based unit suite stays. | The e2e README records three defects that the stubs hid. |
| P12 | **The admin.** It uses `@wordpress/components` plus WordPress admin markup (`wp-list-table`, `notice`). The Kumo elements of `admin/Spec.dc.html` map onto those components, and Task 14 writes that map down. Tailwind goes with the old screens. Fonts come from the system, never from Google Fonts. | The owner wants it to look native in wp-admin, and the free plugin makes no unconsented requests. |
| P13 | **CSV delimiter.** The rewrite's CSV `delimiter` stays a source setting, stored on the upload or saved source and passed to the reader. It is never a template key, and it defaults to a comma. Adding `source.delimiter` to the shared format is offered to the EmDash/Pro track. | Template objects are strict, and the rewrite already reads semicolon files (`tests/e2e/fixture-semicolons.csv`). |
| P14 | **Secrets.** `FluxImporter\Security\SecretBox` encrypts them with sodium `secretbox`. The key is `hash_hkdf('sha256', AUTH_KEY . AUTH_SALT, 32, 'flux-importer-secrets-v1')`, or the `FLUX_IMPORTER_ENCRYPTION_KEY` constant when it is defined.<br>**Credential kinds.** A `header` credential is printable ASCII of up to 4,096 characters. A `secret` is any UTF-8 text of up to 65,536 characters, which covers PEM keys. | `connectors.md` §2 leaves WordPress encryption to the builder. EmDash's header-only store can't hold a PEM key (handoff, "Provider secrets"). |
| P15 | **FTP and FTPS.** One cURL client serves both: plain for FTP, `CURLUSESSL_ALL` for FTPS, which gives `AUTH TLS` then `PROT P`. Verification uses `CURLOPT_SSL_VERIFYPEER` and `CURLOPT_SSL_VERIFYHOST = 2`, with `CURLOPT_CAINFO` pointing at a private temporary file that holds WordPress's `wp-includes/certificates/ca-bundle.crt` plus the source's `ca`. `CURLOPT_CAINFO_BLOB` would need PHP 8.2.<br>**Listing and resuming.** Listing uses `MLSD` through `CURLOPT_CUSTOMREQUEST`, then `MDTM`, then no mtime, as the EmDash connector does. Downloads resume with `CURLOPT_RESUME_FROM_LARGE`. | `ftp_ssl_connect` can't verify a certificate. cURL is on almost every host, more often than `ext-ftp`. One client also means one glob, limit and resume path. |
| P16 | **SQL Server on WordPress.** It is a `url` source, as `connectors.md` §8.7 prescribes: the URL `https://<relay>/v1/sources/<name>`, an `Authorization` credential and `source.format: "jsonl"`. Pro adds a "SQL Server (through Flux Relay)" setup option that fills those in and checks `/health`. There is no new source kind. | Relay already enforces its licence, and the WordPress side is an HTTPS fetch. |
| P17 | **Pro updates.** Pro uses the `Update URI` header with the `update_plugins_licences.fluximporter.com` filter (WordPress 5.8+).<br>**The package.** The update answer's `package` is the plain `/v1/download/wordpress/<version>` URL. An `upgrader_pre_download` filter downloads it with the key in `Authorization: Bearer`, so no key or token ever appears in a URL. | `licence-api.md` §4.6 leaves the download authorisation to this slice. The handoff requires the key in a header. |
| P18 | **The licence domain** is `home_url()`'s host in punycode, through WordPress's bundled `WpOrg\Requests\IdnaEncoder::encode()`, so it doesn't depend on `ext-intl`. | The handoff says the service rejects Unicode domain names. |
| P19 | **The free plugin's one Pro mention** is a single line in the Sources tab's empty state, linking to fluximporter.com/pricing. Nothing appears outside the plugin's own screens. | wordpress.org guideline 11. |
| P20 | **Submission is gated** on slices 1-10 and Tasks 14-15 being merged, with Task 24's checklist passing. Slices 11-14 ship in later releases. | The spec says to submit "as soon as the free plugin is complete" and puts slices 1-10 first. |

## Cross-track dependencies (EmDash/Pro track owns these)

| Needed by | What | If late |
| --- | --- | --- |
| Task 20 | `GET /v1/update/wordpress` and `GET /v1/download/wordpress/<version>`, both taking the key in `Authorization: Bearer` (handoff: "Download and update routes take the key in a header"). The answer has the shape Task 20 proposes for `licence-api.md` §4.6. | Task 20 is built and tested against a fake server. Its live check waits for the routes. |
| Task 20 | The bucket and path where the Pro zip is uploaded, and how a buyer downloads the first zip from fluximporter.com without a key in the URL. | The release workflow attaches the zip to a GitHub release, and the owner uploads it by hand. |
| Task 8, round trip WordPress → EmDash | The EmDash re-map step (`template-format.md` §8 item 2). | The WordPress side ships its fixture. The EmDash side tests it when its step lands. |
| Task 6, Relay through slice 3 | Range support in Relay's `GET /v1/sources/<name>`, offered as an addition to `connectors.md` §8.4. | A Relay result that can't be fetched within one step fails with `TIMEOUT` on hosts with short limits (P5). |
| Task 12 amendment, Tasks 25 and 28 | The EmDash/Pro plan's Task 28: `post_thumbnail`, `source.paging` and `allowedTags` in `template-format.md` (and paging lines in `connectors.md` §4-§5). | Task 12 ships without `post_thumbnail`, and a follow-up PR adds it. Tasks 25 and 28 wait. |
| Task 28 | The EmDash/Pro plan's Task 32: `docs/shared/fixtures/paging-cases.json`. | The parity test is added when the fixture lands. |
| Tasks 33 and 34 (after launch) | The EmDash/Pro plan's Task 39 (contract), and Task 41's `children-cases.json`. | They wait. |

Generic gaps (2026-12-01, spec `2026-12-01-generic-gaps-design.md`): how a `json` mapping is stored in meta is already settled in `template-format.md` §3 ("Values written to meta", PR #81, from Task 4), so no task repeats it. The hook amendments to Tasks 9-11, and Tasks 26-27 and 29-32, need nothing from the EmDash/Pro plan.

Controller rulings on these (2026-11-30): the EmDash/Pro plan now owns `GET /v1/update/wordpress` (its Task 12, with the answer shape proposed here), the first zip download (a Bearer-key download button on the checkout success page, its Task 24) and Relay `Range` (its Task 20).

**Sandbox and live licence services.** The EmDash/Pro plan (its Task 10) moves the sandbox service to `https://licences-sandbox.fluximporter.com`; `https://licences.fluximporter.com` becomes the live service. The Pro add-on accepts exactly these two base URLs, live by default, the sandbox one only through the `FLUX_IMPORTER_PRO_LICENCE_URL` constant in `wp-config.php` (for tests and the live check against the sandbox); the `Update URI` header stays the live host.

## Facts this plan relies on

| # | Fact | Checked in |
| --- | --- | --- |
| W1 | `@wordpress/env` runs on this machine (Docker under WSL2) with WordPress 6.5 and the latest 6.x, on PHP 8.1. | Task 2, Step 1. If it doesn't run, the suite runs in the e2e site's WordPress install through `wp eval-file`. |
| W2 | The connector spike's Docker servers (`spikes/connectors/servers.md`) still start. The FTPS variant with a self-signed certificate accepts cURL with `CURLOPT_CAINFO` set to that certificate, and refuses it without. | Task 21, Step 1 |
| W3 | WordPress 6.5+ has `update_plugins_{$hostname}`, the `Requires Plugins` header and `WpOrg\Requests\IdnaEncoder`. | Task 20, Step 1, from developer.wordpress.org |
| W4 | Whether the Abilities API and the MCP adapter are documented and stable for the WordPress version the plugin targets. | Task 19, Step 1 |
| W5 | How `@wordpress/env` runs a multisite install for the real-WordPress suite. | Task 32, Step 1 |

## File map

- **Emdash repo:**
  - `docs/shared/template-format.md`, `docs/shared/connectors.md`, `docs/shared/licence-api.md` (amended);
  - `docs/shared/fixtures/**`;
  - `packages/emdash/scripts/shared-fixtures.mjs` (Task 1);
  - this plan.
- **WordPress repo, existing slice docs:** `docs/superpowers/specs/*-parity-NN-*-design.md` and `docs/superpowers/plans/*-parity-NN-*.md`, one pair per slice.
- **WordPress repo, new code by area:**

  | Area | Contents | Task |
  | --- | --- | --- |
  | `src/Expressions/` | JSONata policy and limits | 3 |
  | `src/Template/` | validator, engine, value converters, Luxon formats, filter migration | 4 |
  | `src/Sources/Readers/` | csv, json, jsonl, xml (slice 1); xlsx (slice 2) | 4, 5 |
  | `src/Sources/Provider/` | the provider interface and fetch steps | 6 |
  | `src/Security/` | `SecretBox`, `CredentialStore`, `UrlGuard` | 6 |
  | `src/Schedules/` | | 7 |
  | `src/Jobs/` | jobs, records, diff, journal, rollback, rules, missing entries | 9-11 |
  | `src/Media/` | | 12 |
  | `src/Blocks/` | | 13 |
  | `src/Cli/` | | 4 |
  | `src/Jobs/Hooks.php`, `docs/hooks.md` | the `flux_importer/*` hooks | 9-11 (amendments) |
  | `src/Notifications/` | run notifications | 27 |
  | `src/Sources/Url/Paging.php` | API paging | 28 |
  | `src/Schedules/TriggerEndpoint.php` | the push trigger | 29 |
  | `src/Admin/ImportMetaBox.php`, `ImportListColumn.php` | import info on posts | 31 |
  | `src/Multisite/` | multisite | 32 |
  | `src/Security/OAuthClient.php` | OAuth client credentials | 33 |
  | `assets/admin/js/imports/` | Imports home and wizard; this replaces `main`, `create-import` and `run-import` | 14, 15 |
  | `tests/WordPress/` | the real-WordPress suite | 2 |
  | `tests/Fixtures/shared/` | the copied shared fixtures | 2 |
  | `.github/workflows/ci.yml` | CI | 2 |
- **Pro repo:**
  - `flux-importer-pro.php`;
  - `src/Licence/`, `src/Updates/`, `src/Connectors/Ftp/`, `src/Connectors/Sftp/`, `src/Relay/`;
  - `tests/`, `tests/docker/` (the spike's servers);
  - `bin/build-zip.sh`, `.github/workflows/{ci,release}.yml`.

## Parallel execution

- **Start:** Tasks 1 (emdash repo) and 2 (WordPress repo) run in parallel. Task 3 follows Task 2.
- **Stream A, engine:** Task 3, then Task 4 (slice 1). Once slice 1 merges:
  - A1: Task 6 (slice 3), then Task 7 (slice 4);
  - A2: Task 5 (slice 2);
  - A3: Task 8 (slice 5);
  - A4: Task 9 (slice 6), then Task 10 (slice 7), then Task 11 (slice 8);
  - A5: Task 12 (slice 9), then Task 13 (slice 10). Task 13's Map-step UI waits for Task 15.
- **Stream B, admin:** Task 14 starts after Task 2. Task 15 starts after slices 1, 3 and 6 merge.
- **Stream C, Pro:** Task 20 starts after Task 2. Tasks 21, 22 and 23 run in parallel after slice 3 merges.
- **Stream D, as time allows:**
  - Task 16 (slice 11) after slice 1;
  - Task 17 (slice 12) after slice 7;
  - Task 18 (slice 13) after Task 15;
  - Task 19 (slice 14) after slices 5 and 6.
- **Stream E, generic gaps (2026-12-01):**
  - Task 25 after Task 4 and the EmDash/Pro plan's Task 28;
  - Task 26 after Tasks 7 and 9, then Task 27;
  - Task 28 after Task 6 and the EmDash/Pro plan's Task 28;
  - Task 29 after Task 7;
  - Task 30 after Tasks 9 and 11, then Task 31 (also after Task 14);
  - Task 32 after slices 1-8, before Task 24's Step 3;
  - after launch: Tasks 33 and 34, after the EmDash/Pro plan's Task 39.
- **Finish:** Task 24 after slices 1-10 and Tasks 14-15 merge. Its preparation steps (1-3) can start in week 3.
- **Target weeks:**
  - week 2: Tasks 1-3, 14 and 20, and slice 1;
  - week 3: slices 2-7 and Task 15;
  - week 4: slices 8-10, Tasks 21-23, and Task 24 submitted by the end of the week.

## How a parity slice task runs

Every slice task has the same five steps. The slice's own spec and plan, written in Step 1, carry the design. This plan fixes what the slice must deliver: acceptance criteria against the shared contracts, and the tests that prove parity.

- **Step 1: the slice spec and plan.**
  - Write them in the WordPress repo (P1 names).
  - The spec's "Spec authority" line cites this task, the shared-contract sections named, and the EmDash reference listed. Its decisions are numbered. It quotes the EmDash behaviour it matches, with `file:line`.
  - The plan follows the writing-plans skill: header, Global Constraints, Review Focus, and tasks with Interfaces.
  - Any contract change goes to a PR in the emdash repo, which merges first.
  - Any new shared fixture the task's tests name is added to `packages/emdash/scripts/shared-fixtures.mjs` in that PR, then copied in with `bin/sync-shared-fixtures.sh <sha>`.
  - Commit both documents on the slice branch.
- **Step 2: the failing parity tests.** Write the tests the task lists, under the names it gives, and run them to see each one fail.
- **Step 3: implement.** Work through the slice plan.
- **Step 4: verify.**
  - Run the Definition of done.
  - Run the slice's named tests with `vendor/bin/phpunit --filter '<SliceTestClass>'` and `npm run test:wp -- --filter '<class>'`.
  - Expected: all pass, and CI is green.
- **Step 5: PR and merge.** Open a PR titled "Parity slice N: <name>", with the acceptance list as its checklist. Merge it once review passes.

---

### Task 1: Settle the shared contract before slice 1 (emdash repo)

**Files:**
- Modify `docs/shared/template-format.md` (§2, §3, §5, §7, §9) and `docs/shared/connectors.md` (§9).
- Create `packages/emdash/scripts/shared-fixtures.mjs`, `docs/shared/fixtures/README.md` and the `docs/shared/fixtures/` files below.

**Interfaces:** Produces these fixtures, in the emdash repo, for the WordPress repo (P10):

| Fixture | Holds |
| --- | --- |
| `jsonata-cases.json` | The 512 cases of the spike, regenerated. |
| `value-cases.json` | Mapping conversions: `{ mapping, input, output \| error.code }` for `text`, `number`, `date`, `boolean`, `select`, `multiSelect`, `json`, `slug`. |
| `readers/<name>.<ext>` with `readers/<name>.expected.json` | Records, or errors with codes, for CSV, JSON, JSON Lines and XML now. Task 5 adds XLSX. |
| `templates/emdash-posts-csv.json` and `templates/posts.csv` | A template file exported by EmDash's `exportTemplate`, with `fields`, `taxonomies` with `hierarchy` and `create`, `publishAt` and `rules`. |

- [ ] **Step 1: Record D1-D8 as settled.**
  - Move D1-D5 in `template-format.md` §9, and D6-D8 in `connectors.md` §9, from "Open" to "Settled", with the owner's wording above.
  - D3 and D4 also amend the spec rows they narrow: slice 8 "delete", and the block-layout "existing page", both out for launch.
  - D8 cites P5.
- [ ] **Step 2: Settle the six pre-slice-1 points in `template-format.md`.**
  1. **§3, `publishAt`:**
     - `publishAt` and a mapped `post_status` can't be in the same template (problem at `publishAt`);
     - WordPress honours the job option `publish` (default `true`, as in EmDash `engine/jobs.ts:290`): `false` writes new posts as `draft`;
     - a mapped `post_status` overrides the option per record;
     - `publishAt` needs `publish: true`, as `engine/jobs.ts:175` requires.
  2. **§7.1, filter migration:**
     - an index segment is appended without a dot (`items[0]`);
     - `S` follows PHP's `(string)`, floats included, with the §7.3 item 4 difference;
     - `is_empty` on arrays is §7.3 item 3.
  3. **§2, taxonomy names:** WordPress applies `^[a-z0-9_-]{1,32}$`, the same rule as `target.taxonomy`, to the keys of `taxonomies`. EmDash's rule is `^[a-z][a-z0-9_]{0,62}$`, so a name only WordPress accepts is re-mapped on import into EmDash (§6).
  4. **§3, field key length:** a whole field key (`meta:<key>`, `acf:<field>`, `<prefix>:<name>`) is at most 200 characters, so it fits an `updateFields` entry (`MAX_UPDATE_FIELDS` items of `max(200)`). In practice `meta:` takes 1 to 195 characters.
  5. **§1, record shapes:** the shapes in `fluximporter-site/src/content/docs/emdash/reference/source-formats.md` (CSV, JSON, JSON Lines, XML, XLSX) are normative for both platforms, and the reader fixtures pin them.
  6. **§5, the `portableText` row:** state P8.
- [ ] **Step 3: Commit the generator.**
  - Move `.superpowers/wt/jsonata-cases/gen.mjs` to `packages/emdash/scripts/shared-fixtures.mjs`, with paths relative to the repo. It bundles `src/engine/expressions.ts` with the workspace's esbuild and writes `docs/shared/fixtures/jsonata-cases.json`.
  - Extend it to write `value-cases.json` through `fieldConverter` (`src/engine/template.ts:489`), the reader fixtures through `src/sources/readers.ts`, and the template file through `exportTemplate` (`src/plugin/template-files.ts`) on a fake store.
  - Run: `node packages/emdash/scripts/shared-fixtures.mjs && git diff --stat docs/shared/fixtures`. Expected: the files listed in Interfaces; a second run gives no diff.
- [ ] **Step 4: Write the fixtures README.** `docs/shared/fixtures/README.md` says how to regenerate the files, and that a changed fixture needs a matching change in the WordPress repo's pinned copy.
- [ ] **Step 5: Commit, PR and merge.** Use branch `shared-contract-wordpress`. Commit with `git add docs/shared packages/emdash/scripts/shared-fixtures.mjs`, then open the PR "Settle the shared contract for the WordPress track" and merge it.

### Task 2: Groundwork in the WordPress repo

**Files:**
- Create `.github/workflows/ci.yml`, `.wp-env.json`, `tests/WordPress/bootstrap.php`, `tests/WordPress/SmokeTest.php`, `phpunit-wp.xml`, `bin/sync-shared-fixtures.sh` and `tests/Fixtures/shared/SOURCE`.
- Modify `package.json` (scripts `test:wp`, `wp-env`), `fluximporter.php` (`Requires at least: 6.5`), `src/Api/BaseEndpoint.php`, `src/Api/RestController.php`, `assets/admin/js/**` (namespace), `tests/e2e/run.mjs`, and every endpoint test.

**Interfaces:** Produces:
- `npm run test:wp` and the `tests/WordPress/` suite, under namespace `FluxImporter\Tests\WordPress`, with a real WordPress and the plugin active;
- the REST namespace `flux-importer/v1`, in place of `wp/v2/fluximporter`;
- `tests/Fixtures/shared/` (P10).

- [ ] **Step 1: Check W1.** `npx wp-env start` with `.wp-env.json` (`core` latest 6.x, `phpVersion` 8.1, `plugins: ["."]`), then `npx wp-env run tests-cli wp eval 'echo get_bloginfo("version");'`. Expected: a 6.x version. If it fails, use the fallback recorded in W1.
- [ ] **Step 2: Write the smoke tests.** `tests/WordPress/SmokeTest.php` holds:
  - `test_plugin_is_active`;
  - `test_parse_serialize_round_trip`: a paragraph block whose attribute holds `-->` serializes and parses back to the same tree;
  - `test_rest_namespace_is_flux_importer_v1`: `rest_get_server()->get_namespaces()` contains `flux-importer/v1` and not `wp/v2/fluximporter`.
- [ ] **Step 3: Watch the namespace test fail.** Run `npm run test:wp`. Expected: the namespace test fails.
- [ ] **Step 4: Move the routes and update their callers.** Move every route to `flux-importer/v1`, in `BaseEndpoint::NAMESPACE`, the `apiFetch` paths and the e2e walk. Raise `Requires at least` to 6.5.
- [ ] **Step 5: Add CI and the fixture sync.**
  - `ci.yml` runs the Definition of done on PHP 8.1 and 8.3, plus `test:wp`.
  - `bin/sync-shared-fixtures.sh <emdash-sha>` copies `docs/shared/fixtures/` at that sha into `tests/Fixtures/shared/` and writes `SOURCE`. CI re-runs it at `SOURCE`'s sha and fails with `git diff --exit-code tests/Fixtures/shared`.
- [ ] **Step 6: Run everything.** Run the Definition of done and the browser walk. Expected: all pass.
- [ ] **Step 7: Commit, PR and merge.** Use branch `groundwork-ci-wp-suite`; PR "CI, a real-WordPress test suite and the flux-importer/v1 namespace".

### Task 3: JSONata fork and the policy and limits layer

**Files:**
- Fork: `FluxImporter/jsonata-php`, with its `composer.json` and namespace changed and `.github/workflows/ci.yml` added.
- WordPress repo:
  - modify `composer.json`, adding a `vcs` repository and `fluximporter/jsonata-php: ^0.1`;
  - create `src/Expressions/ExpressionCompiler.php`, `CompiledExpression.php`, `Evaluation.php`, `ExpressionPolicy.php`, `ExpressionLimits.php`, `JsonValue.php`;
  - tests in `tests/Unit/Expressions/*Test.php`, among them `SharedCasesTest.php`.

**Interfaces:** Produces:
```php
final class ExpressionLimits { public const MAX_BYTES = 4096; public const STEPS = 100000; public const TIMEOUT_MS = 1000;
    public const DEPTH = 200; public const SEQUENCE = 100000; public const PAD_MAX_WIDTH = 10000; public const ARRAY_MAX_DEPTH = 32; }
final class ExpressionCompiler { public function compile(string $expr): CompiledExpression|string /* problem text, EmDash's wording */; }
final class CompiledExpression { public function evaluate(mixed $input): Evaluation; /* never throws */ }
final class Evaluation { public function __construct(public readonly bool $ok, public readonly mixed $value = null,
    public readonly bool $undefined = false, public readonly bool $limit = false, public readonly string $message = '') {} }
final class JsonValue { public static function decode(string $json): mixed; public static function encode(mixed $value): string; }
```
`JsonValue::decode` returns arrays, with an empty object decoded as the `JsonValue::emptyObject()` marker, which `encode` writes back as `{}`. Records reach the engine in this form.

- [ ] **Step 1: Make the fork.**
  - Fork `jhumanj/jsonata-php` to `FluxImporter/jsonata-php` and keep `LICENSE` (MIT).
  - Rename the namespace to `FluxImporter\Vendor\Jsonata` and set `"php": ">=8.1"`.
  - Add CI that runs upstream's fixture suite on PHP 8.1.
  - Fix the spike's numeric and object differences in the fork: integers above 2^53 read as floats and written as JavaScript writes them; `{}` kept distinct from `[]`; `1 / 0` gives no result; `$toMillis('')` throws D3110.
  - Tag `v0.1.0`.
- [ ] **Step 2: Write the failing tests.**
  - `SharedCasesTest::test_shared_case` has a data provider over `tests/Fixtures/shared/jsonata-cases.json`. It uses `run.php`'s comparison rules: a JSON match, `{}` distinct from `[]`, and an expected error matched by its code. Every case passes except those `FINDINGS.md` lists as "jsonata-js quirks not to copy", which carry an `@expected-difference` entry naming the case.
  - `ExpressionPolicyTest`: each refusal in `FINDINGS.md` "What the wrapper must add" item 1 gives EmDash's problem text (from the cases' `problem` field).
  - `ExpressionLimitsTest`: `$count([1..5000000])`, `$pad('a', 100000000)` and a 3000 x 3000 nested `$map` each end in `Evaluation(ok: false, limit: true)` within 2 s and under 64 MiB.
- [ ] **Step 3: Watch them fail.** Run `vendor/bin/phpunit --filter 'Expressions'`. Expected: FAIL, class not found.
- [ ] **Step 4: Implement.**
  - `ExpressionPolicy` walks the fork's public AST and mirrors `compileExpression` (`packages/emdash/src/engine/expressions.ts:600`). It allows `ALLOWED_FUNCTIONS` (`:62`) and nothing else.
  - The step, sequence and depth limits run through the fork's evaluator hooks. The time limit uses `hrtime` checks per step.
  - `undefined` is a sentinel.
- [ ] **Step 5: Run the tests.** Same command as Step 3. Expected: PASS.
- [ ] **Step 6: Commit, PR and merge.** Use branch `jsonata-policy-layer`; PR "JSONata expressions with EmDash's policy and limits".

### Task 4: Parity slice 1: template format and migration

**Files:**
- `src/Template/` (`TemplateValidator`, `Template`, `TemplateEngine`, `MappedRecord`, `Problem`, `ValueConverters`, `LuxonFormat`, `FilterMigration`, `PortableTextHtml`);
- `src/Sources/Readers/` (csv, json, jsonl, xml);
- `src/Storage/Repositories/TemplateRepository.php`;
- `src/Storage/Database/Migrator.php` (DB version 6);
- `src/Importer/StepBudget.php`;
- `src/Cli/ImportCommand.php`;
- `src/Api/Endpoints/TemplatesEndpoint.php`;
- removal of the old importer screens (P3);
- tests in `tests/Unit/Template/`, `tests/Unit/Sources/Readers/` and `tests/WordPress/Template/`.

**Interfaces:**
- Consumes Task 3 (`ExpressionCompiler`, `JsonValue`) and Task 2 (fixtures, `test:wp`).
- Produces:
```php
final class Problem { public function __construct(public readonly string $path, public readonly string $message) {} }
final class TemplateValidator { /** @return list<Problem> */ public function validate(mixed $template): array;
    /** Site checks at job creation: target exists, taxonomies registered, ACF active, not_supported_yet (P6). @return list<Problem> */
    public function checkSite(Template $t): array; }
final class Template { public static function fromValidated(array $t): self; public function toArray(): array; /* unchanged, ignored keys kept */ }
final class MappedRecord { public ?string $key; public ?string $slug; /** @var array<string,mixed> */ public array $fields;
    /** @var array<string,list<string>> */ public array $taxonomies; public ?string $publishAt; public bool $filtered;
    /** @var list<array{field:string,code:string,message:string}> */ public array $errors; public array $warnings; }
final class TemplateEngine { public function map(Template $t, array $record, MapContext $ctx): MappedRecord; }
interface ReaderInterface { /** @return \Generator<int, array|ReaderError> */ public function records(string $path, array $source, array $options): \Generator; }
final class ReaderFactory { public function for(string $format): ReaderInterface; }   // slice 2 registers 'xlsx'
final class StepBudget { public static function seconds(): float; }                     // P5
final class TemplateRepository { public function create(string $name, ?string $description, array $template, ?array $migrationNotes = null): string;
    public function find(string $id): ?array; /* id,name,description,template,revision,migration_notes,created_at,updated_at */
    public function update(string $id, int $revision, array $patch): bool; /* compare-and-set on revision */
    public function delete(string $id, int $revision): bool; /** @return list<array> */ public function all(): array; }
```
- The supporting types:
  - `MapContext { string $timezone /* the site's, for tz: "site" */; int $nowMs; bool $publish }`;
  - `ReaderError { int $seq; string $code /* EmDash's: invalid_record, column_count, … */; string $message; bool $fatal /* source_syntax, csv_syntax */ }`.
- REST `flux-importer/v1/templates` (list, get, create) and `flux-importer/v1/jobs` (create from a template id and an uploaded file id, then run with the existing chunked processor).
- WP-CLI `wp flux-importer import --template=<id|file.json> --file=<path> [--delimiter=<c>]`.

**Reference:**
- `template-format.md` §1-§7 and Task 1's amendments;
- the site's `emdash/reference/template-format.md` and `source-formats.md`;
- EmDash `engine/template.ts`, `engine/values.ts`, `engine/dates.ts`, `engine/portable-text.ts` (options only), `sources/readers.ts`;
- `RECREATE_PROMPT.md` §10-11.

**Acceptance:**
- **Strict validation.**
  - The validator accepts every key template v1 defines, plus `target`, the WordPress field targets and the `blocks` shape.
  - It refuses any other key, with the EmDash page's messages and paths.
  - `collection`, `locale`, `bylines` and `translationOf` are ignored and kept (`template-format.md` §5); `bylines` and `translationOf` warn when a job is created.
- **Field targets** follow `template-format.md` §3, with prefixes resolved through the destination registry (P1).
- **The engine** gives `value-cases.json`'s output or error code for every case. `LuxonFormat` supports the Luxon tokens the cases use. Validation refuses a localised macro token (`D`, `DD`, `t`, `f`, …) with `unsupported_date_format`, and Step 1's contract PR records that difference in `template-format.md` §5.
- **The readers** give each `readers/*.expected.json`.
- **`portableText`** follows P8. **`taxonomies`** follow P4.
- **The migration (DB version 6)** converts every `fluximporter_importers` row into a template:
  - the source settings become `source` (`api`: `records`; `file`: format and `records`; XML XPath: the `/` path where it has one, otherwise a migration note, since XPath stays WordPress-only);
  - `title_source`, `content_template`, the mappings and `transform` become `fields`, the transforms as `expr` or mapping types;
  - `unique_fields` becomes `key`;
  - the filters become `source.filter` through `FilterMigration` (`template-format.md` §7), with D1 handled by P9;
  - the CSV delimiter becomes a source setting (P13);
  - the importer id becomes `rules.owner`.

  Then the migration drops `fluximporter_importers`. Each rule it can't convert is a migration note, never silently dropped.
- **Removed:** `ReconciliationService` and the `removed` post status. Slice 8 replaces them.

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-01-template-format`. Its spec lists every old `field_mapping` and `source_config` key with its conversion, and the Luxon tokens supported. Settle the contract PR for `unsupported_date_format` first.
- [ ] **Step 2: Write the failing parity tests.**
  - `ValueCasesTest::test_value_case`, over `value-cases.json`;
  - `ReaderCasesTest::test_reader_case`, over `readers/`;
  - `TemplateValidatorTest`:
    - `test_accepts_every_template_on_the_emdash_page`, with the page's examples copied into `tests/Fixtures/templates/emdash-page/`;
    - `test_accepts_the_three_wordpress_examples`, from `template-format.md` §2-§4;
    - `test_refuses_unknown_keys_with_path`;
    - `test_keeps_collection_locale_bylines_translationOf`;
  - `FilterMigrationTest`:
    - `test_matches_record_filter`: 30 rules over all 14 operators, each on the 38 values of §7, comparing `ExpressionCompiler` with `RecordFilter::apply` and allowing only differences 1-3 of §7.3, each warned;
    - `test_regex_keeps_rules_and_needs_rewrite`;
    - `test_over_4096_bytes_needs_rewrite`;
  - in the WordPress suite:
    - `RoundTripTest::test_emdash_csv_posts_template_imports_and_runs`: import `templates/emdash-posts-csv.json` with `target: {entity: post, postType: post}` and re-mapped fields, then run it on `posts.csv` with WP-CLI. The posts carry their terms, hierarchy included and created where `create` is set, and `publishAt` gives `future` posts;
    - `MigrationTest::test_v5_importer_rows_become_templates`.
- [ ] **Step 3: Implement.** Work through the slice plan.
- [ ] **Step 4: Verify.** Run the Definition of done plus `--filter 'Template|Readers|Migration|RoundTrip'`. Expected: all pass.
- [ ] **Step 5: Open and merge the PR** "Parity slice 1: template format and migration".

### Task 5: Parity slice 2: XLSX source

**Files:** `src/Sources/Readers/XlsxReader.php`, `src/Sources/Readers/Xlsx/` (zip and sheet XML through `XMLReader`); `docs/shared/fixtures/readers/*.xlsx` (emdash repo); tests `tests/Unit/Sources/Readers/XlsxReaderTest.php`.

**Interfaces:** Consumes `ReaderInterface` and `ReaderFactory` (Task 4). Produces `ReaderFactory::for('xlsx')` and the `source.sheet` / `source.headerRow` behaviour.

**Reference:** `source-formats.md` "XLSX"; EmDash `sources/xlsx.ts`, `sources/xlsx-workbook.ts`, `sources/zip.ts`; spec `2026-10-27-flux-import-m3d-xlsx-design.md`.

**Acceptance:**
- **Library.** The reader is the plugin's own, on `ZipArchive`, falling back to WordPress's bundled `PclZip` when `ext-zip` is missing. It doesn't use PhpSpreadsheet, which costs memory and dependencies.
- **Records** match EmDash's for every XLSX reader fixture:
  - sheet by name, ignoring case, or by number;
  - `headerRow`;
  - `column_C` names and `_2` suffixes, with their warnings;
  - `_row`;
  - empty and error cells empty;
  - formula cells give their cached values.
- **Booleans and dates (handoff, slice 2).** A `t="b"` cell is a PHP `bool`. A number cell whose style is a date (built-in number formats 14-22 and 45-47, or a custom format with date or time tokens outside quotes and brackets) becomes ISO 8601 text without a timezone: `2026-03-01`, or `2026-03-01T09:30:00` with a time. Both the 1900 and the 1904 system are read.
- **Limits.** The workbook is limited to 10 MiB or the upload limit; one part to 100 MiB uncompressed. Encrypted workbooks, `.xls` files and ZIP64 archives are `invalid_source`.

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-02-xlsx`. Add the XLSX fixtures to the emdash generator: booleans, dates in both systems, formulas, a header on row 3, a renamed duplicate header, an empty sheet, and an encrypted workbook.
- [ ] **Step 2: Write the failing tests.**
  - `ReaderCasesTest` covers the new fixtures with no change;
  - `XlsxReaderTest::test_reads_without_ext_zip_through_pclzip`;
  - `XlsxReaderTest::test_refuses_part_over_100_mib`.
- [ ] **Step 3: Implement.** Work through the slice plan.
- [ ] **Step 4: Verify.** Run the Definition of done plus `--filter 'Xlsx|ReaderCases'`. Expected: all pass.
- [ ] **Step 5: Open and merge the PR** "Parity slice 2: XLSX source".

### Task 6: Parity slice 3: URL sources, credentials and fetch steps

**Files:**
- `src/Sources/Provider/` (`SourceProviderInterface`, `FetchStepInput`, `FetchStepResult`, `LastFetch`, `FetchLimits`, `ProviderError`, `ProviderRegistry`, `FetchRunner`);
- `src/Sources/Url/UrlProvider.php`;
- `src/Security/` (`SecretBox`, `CredentialStore`, `UrlGuard`);
- `src/Storage/Repositories/SourceRepository.php` (table `fluximporter_sources`, the next DB version);
- `src/Api/Endpoints/SourcesEndpoint.php`, `CredentialsEndpoint.php`;
- tests in `tests/Unit/Sources/Provider/`, `tests/Unit/Security/` and `tests/WordPress/Sources/`.

**Interfaces:**
- Consumes `StepBudget`, `ReaderFactory` and `TemplateValidator` (Task 4).
- Produces, for Tasks 7, 21-23 and Pro:
```php
interface SourceProviderInterface {
    public function kind(): string;                      // /^[a-z0-9-]{1,64}$/; 'url' is the built-in
    /** @throws ProviderError BAD_CONFIG */ public function parseConfig(array $config): array; // keeps 'credentials' => [secretName => credentialName]
    public function fetchStep(FetchStepInput $in): FetchStepResult; }
final class FetchStepInput { public readonly array $config; public readonly array $secrets; public readonly ?LastFetch $previous;
    public readonly bool $force; public readonly ?array $cursor; /* provider state between steps */ public readonly string $partPath;
    public readonly FetchLimits $limits; /** @var callable(): float */ public $now; }
final class FetchStepResult { public static function more(array $cursor): self; public static function unchanged(LastFetch $f): self;
    public static function changed(LastFetch $f): self; /* the runner moves partPath into the staged store */ }
final class LastFetch { public string $at; public int $status; public ?string $etag; public ?string $lastModified; public string $sha256;
    public int $bytes; public string $stagedId; public ?int $records; /** @var array<string,string|int|float>|null */ public ?array $state; }
final class FetchLimits { public int $maxBytes; public int $connectSeconds = 15; public int $totalSeconds = 120; public float $stepSeconds; public float $usedSeconds; }
final class ProviderError extends \RuntimeException { public function __construct(public readonly string $errorCode, string $message, public readonly int $httpStatus = 502) }
final class CredentialStore { public function set(string $name, string $value, string $kind /* header|secret */): void;
    public function get(string $name): ?string; /* null when missing or undecryptable */ public function has(string $name): bool; public function delete(string $name): void; }
final class UrlGuard { /** @throws ProviderError BLOCKED */ public function check(string $url): ResolvedUrl; /* pinned IP for CURLOPT_RESOLVE */ }
```
- `ResolvedUrl { string $url; string $host; string $ip; int $port }`, passed to cURL as `CURLOPT_RESOLVE` `host:port:ip`.
- The filter `flux_importer/source_providers`, `(array<SourceProviderInterface> $providers): array`, which Pro uses.

**Reference:**
- `connectors.md` §4-§8 (change detection, limits, timeouts, errors, Relay use from WordPress);
- the site's `emdash/guides/url-sources.mdx`;
- EmDash `sources/fetcher.ts`, `sources/net.ts`, `sources/provider.ts`, `plugin/sources.ts`, `plugin/credentials.ts`;
- spec `2026-10-26-flux-import-m3c-url-sources-design.md`.

**Acceptance:**
- **Saved sources.** A saved feed has a name, URL, format and credential header. Fetches are conditional: `If-None-Match` and `If-Modified-Since`, then a SHA-256 comparison. A source keeps `lastFetch` and `lastError`.
- **Limits and timeouts:**
  - the upload limit, with `TOO_LARGE` from the response's `Content-Length` before any download and when the body grows past the limit;
  - 15 s for response headers, 120 s in total (P5);
  - URLs of at most 2,048 characters and at most 5 redirects, each redirect checked again.
- **The SSRF guard.** It refuses private, loopback, link-local and metadata addresses unless `wp_get_environment_type()` is `local` or `development`, as EmDash refuses them in production. It pins the checked IP for the request with `CURLOPT_RESOLVE`, so DNS rebinding fails.
- **Relay errors.** On a failed response whose JSON body is `{error: {code, message}}`, `lastError` shows the body's code and message, otherwise the HTTP status. A failed or short response (a body shorter than `Content-Length`) stages nothing and leaves `lastFetch` unchanged (spec review focus: "Relay unreachable or with a wrong token").
- **Credentials** follow P14. They are write-only: no endpoint, export or log returns them. A credential that can't be decrypted is `CREDENTIAL_MISSING`.
- **Staged files** live in `wp-content/uploads/flux-importer/staged/` under random 32-hex names, with an `index.php` and a deny-all `.htaccess`. They are deleted when no source or job uses them.
- **Fetch steps** follow P5. The runner records which step it is in on the source row and is re-entrant.

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-03-url-sources`. Offer Relay `Range` support to the EmDash/Pro track (see Cross-track dependencies).
- [ ] **Step 2: Write the failing tests.**
  - `FetchRunnerTest`:
    - `test_conditional_fetch_unchanged_by_etag`;
    - `test_unchanged_by_hash_keeps_previous_file`;
    - `test_too_large_by_content_length_before_download`;
    - `test_too_large_when_body_grows`;
    - `test_resumes_after_a_partial_download_without_importing_it` (Review Focus 2);
    - `test_restarts_when_etag_changes_between_steps`;
    - `test_timeout_after_120s_of_summed_steps`;
    - `test_short_body_is_a_failure`;
  - `UrlProviderTest::test_relay_error_body_code_and_message_shown`, with a 401 `UNAUTHORIZED` and a 503 `NOT_STAGED`;
  - `UrlGuardTest`:
    - `test_refuses_private_loopback_link_local_metadata_in_production`;
    - `test_allows_them_in_local_environment`;
    - `test_dns_rebinding_refused`;
    - `test_each_redirect_rechecked`;
  - `CredentialStoreTest`:
    - `test_write_only_never_listed`;
    - `test_undecryptable_credential_is_credential_missing` (Review Focus 3);
    - `test_secret_kind_holds_a_pem_key`;
  - WordPress suite: `StagedFilesTest::test_staged_dir_not_web_readable`.
- [ ] **Step 3: Implement.** Work through the slice plan.
- [ ] **Step 4: Verify.** Run the Definition of done plus `--filter 'Fetch|Url|Credential|Staged'`. Expected: all pass.
- [ ] **Step 5: Open and merge the PR** "Parity slice 3: URL sources".

### Task 7: Parity slice 4: schedules

**Files:**
- `src/Schedules/` (`ScheduleRepository`, table `fluximporter_schedules`; `Scheduler`; `CronEndpoint`; `CronSyntax`);
- `src/Api/Endpoints/SchedulesEndpoint.php`;
- tests in `tests/Unit/Schedules/` and `tests/WordPress/Schedules/`.

**Interfaces:**
- Consumes `TemplateRepository` (Task 4), and `SourceRepository` and `FetchRunner` (Task 6). Job creation and running come from Task 9 when present. Before that, the schedule runs the slice 1 job path, and Task 9 swaps its runner in.
- Produces:
  - `Scheduler::tick(): void`, hooked to `flux_importer_tick`, a recurring WP-Cron event every 5 minutes;
  - `POST flux-importer/v1/cron`, authenticated by `X-Flux-Cron-Token`, compared in constant time with a 32-byte token stored hashed and shown once.

**Reference:** the site's `emdash/guides/schedules.mdx`; EmDash `plugin/schedules.ts`, `plugin/scheduler.ts`, `plugin/cron-syntax.ts`, `plugin/launch.ts`, `plugin/pump.ts`; spec `2026-11-17-flux-import-m6b-scheduled-imports-design.md`.

**Acceptance:**
- **What a schedule is.** It runs a saved template on a saved source. It takes EmDash's cron syntax (`cron-syntax.ts`, at most `CRON_MAX_LENGTH` = 256), in UTC, and can be active or paused. An unchanged source is skipped, and `force` runs anyway.
- **Repeated failures.** After `LAUNCH_FAILURES_TO_PAUSE` (3) failed launches in a row, the schedule pauses itself.
- **Who a run acts as.** The run acts as the user who saved the schedule (`wp_set_current_user`). If that user no longer has `manage_options`, the schedule pauses with a clear error.
- **How work advances.** Each tick does at most one `StepBudget` of work: fetch steps, then job chunks. When work is left, a `flux_importer_tick` single event is scheduled 10 seconds later. The real-cron endpoint does the same.
- **Locking.** One lock per schedule, an atomic `add_option` row with a 10-minute expiry, means overlapping ticks start one job.

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-04-schedules`.
- [ ] **Step 2: Write the failing tests.**
  - `CronSyntaxTest::test_matches_emdash_cases`, over the new shared fixture `cron-cases.json`, generated from `cron-syntax.ts`;
  - WordPress suite:
    - `SchedulerTest::test_concurrent_ticks_start_one_job` (Review Focus 4: two ticks in parallel processes through `wp-env run`);
    - `test_skips_unchanged_source`;
    - `test_pauses_after_three_failed_launches`;
    - `test_runs_as_owner_and_pauses_when_owner_loses_capability`;
    - `test_continues_work_across_ticks_within_step_budget`;
  - `CronEndpointTest::test_refuses_wrong_token`.
- [ ] **Step 3: Implement.** Work through the slice plan.
- [ ] **Step 4: Verify.** Run the Definition of done plus `--filter 'Schedule|Cron'`. Expected: all pass.
- [ ] **Step 5: Open and merge the PR** "Parity slice 4: schedules".

### Task 8: Parity slice 5: templates as files, with revisions

**Files:** `src/Template/TemplateFiles.php`; `src/Template/Remap.php`; `src/Api/Endpoints/TemplatesEndpoint.php` (complete); tests in `tests/Unit/Template/TemplateFilesTest.php` and `tests/WordPress/Template/TemplateRoundTripTest.php`; `docs/shared/fixtures/templates/wordpress-posts-csv.json` (emdash repo).

**Interfaces:**
- Consumes `TemplateRepository`, `TemplateValidator` and `Template` (Task 4).
- Produces REST `templates` routes: update with `revision` (409 `STALE_REVISION`), delete with `revision`, `export` and `import`, using EmDash's names and error codes from `plugin/routes.ts`.
- `TemplateFiles::export(string $id): array{filename:string, file:array}` and `TemplateFiles::import(array $file, ?string $name): ImportResult`, where `ImportResult { string $id; bool $needsRemap; list<Problem> $problems }`. An imported template that needs re-mapping is kept in a `remap` state (`needs_remap = 1`) until saved.

**Reference:** the site's `emdash/guides/templates.mdx`; EmDash `plugin/templates.ts` and `plugin/template-files.ts` (`TEMPLATE_MAX_BYTES` 262,144, names up to 100, descriptions up to 2,000, the filename rule); spec `2026-11-16-flux-import-m6a-templates-design.md`; `template-format.md` §6.

**Acceptance:**
- **The file shape** is EmDash's (`format`, `formatVersion`, `exportedAt`, `generator {plugin: "flux-importer", version}`, `name`, `description`, `template`). The template is exported as stored.
- **Importing an EmDash file** keeps `collection`, `locale`, `bylines` and `translationOf`. It asks for `target` and a WordPress target for each field, and rewrites `rules.updateFields` with the fields (`template-format.md` §6). If no `updateFields` entry is left, it asks which fields to update.
- **Saving and deleting** both compare the revision.

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-05-templates`.
- [ ] **Step 2: Write the failing tests.**
  - `TemplateFilesTest`:
    - `test_export_matches_emdash_file_shape`, compared key by key with `templates/emdash-posts-csv.json`, less `generator` and `exportedAt`;
    - `test_import_over_max_bytes_refused`;
    - `test_stale_revision_refused`;
  - WordPress suite:
    - `TemplateRoundTripTest::test_emdash_file_round_trips`: import, re-map, export, then compare with the EmDash file. Everything both platforms have is identical; `collection` and `locale` are kept; only `fields` keys and `target` differ;
    - `test_updateFields_rewritten_with_remap`;
    - `test_wordpress_export_fixture_written`: export the slice 1 round-trip template to `tests/Fixtures/out/wordpress-posts-csv.json`. Step 4 copies it to the emdash repo's `docs/shared/fixtures/templates/` for the EmDash side's re-map test.
- [ ] **Step 3: Implement.** Work through the slice plan.
- [ ] **Step 4: Verify.** Run the Definition of done plus `--filter 'TemplateFiles|TemplateRoundTrip'`. Expected: all pass. Then commit the WordPress fixture to the emdash repo (branch `wordpress-template-fixture`, PR "Add the WordPress-exported template fixture").
- [ ] **Step 5: Open and merge the PR** "Parity slice 5: templates as files".

### Task 9: Parity slice 6: jobs, records and the dry run

**Files:**
- `src/Jobs/` (`JobRepository`, table `fluximporter_jobs`; `RecordRepository`, table `fluximporter_records`; `JobRunner`; `Diff`; `Fingerprints`);
- a migration at the next DB version, which replaces `fluximporter_logs`;
- `src/Api/Endpoints/JobsEndpoint.php` (replacing the import-process endpoints);
- tests in `tests/Unit/Jobs/` and `tests/WordPress/Jobs/`.

**Interfaces:**
- Consumes `TemplateEngine`, `ReaderFactory` and `StepBudget` (Task 4), and `FetchRunner` (Task 6).
- Produces:
```php
final class JobRunner { public function create(string $templateId, JobSource $source, array $options /* dryRun, publish, force */): int;
    public function step(int $jobId): JobProgress; /* at most StepBudget::seconds(); resumable */ }
final class RecordRepository { public function put(int $jobId, int $seq, RecordRow $row): void; /* idempotent on (job_id, seq) */
    /** @return list<RecordRow> */ public function page(int $jobId, int $afterSeq, int $limit, ?string $status = null): array; }
final class RecordRow { public string $status; /* RecordStatus */ public ?string $sourceKey; public ?int $entityId; public ?string $action;
    /** @var list<array{field:string,before:mixed,after:mixed}> */ public array $changes; public array $errors; public array $warnings; }
```
- `JobSource { string $kind /* upload|source */; string $id }`; `JobProgress { string $status /* JobStatus */; bool $more; array $counters /* EmDash Counters */ }`. Task 7's tick calls `step()` while `$more`.
- `Fingerprints::of(array $mappedFields): array<string,string>` (16 hex characters per field, as `engine/fingerprints.ts`), stored on the entity as meta `_flux_importer_fp`.

**Reference:** the site's `emdash/reference/job-states.md` and `emdash/guides/wizard.mdx` "Preview"; EmDash `engine/jobs.ts`, `engine/batch.ts`, `engine/diff.ts`, `engine/fingerprints.ts`, `plugin/dry-runs.ts`.

**Acceptance:**
- **Statuses and counters** are EmDash's (`created`, `running`, `paused`, `completed`, `cancelled`, `failed`). A dry run checks every record and writes nothing. Its per-record plan (`create`, `update`, `unchanged`) carries field changes with `before` and `after`.
- **Dry runs come first.** A real run can only start from a finished dry run with at least one record. A dry run is cleared after an hour without use (`DRY_RUN_IDLE_MS`).
- **Unchanged.** A record counts as `unchanged` when its mapped fingerprints equal those stored, so kses and `wp_unique_post_slug` can't make it look changed (Review Focus 1).
- **Resuming.** A killed step resumes from the last record written. `put()` is idempotent, and a record in `writing` is repaired by its fingerprint.

**Amendment (2026-12-01): hooks for other plugins** (spec `2026-12-01-generic-gaps-design.md`, item 5). The rewrite's
old engine hooks go away with this slice, so this slice adds the stable ones. The add-on `Flux Courses` and themes
build on them.

- **Files:** `src/Jobs/Hooks.php`; `docs/hooks.md` in the WordPress repo (the reference page: each hook's name,
  arguments, when it fires and an example); tests in `tests/WordPress/Jobs/HooksTest.php`.
- **Interfaces:**
```php
final class Hooks { public const RECORD_WRITTEN = 'flux_importer/record_written'; public const RECORD_REMOVED = 'flux_importer/record_removed';
    public const JOB_FINISHED = 'flux_importer/job_finished';
    /** @param array{entity:string,action:string,job_id:int,template_id:string,schedule_id:?int,owner:string,key:?string,changes:list<array{field:string,before:mixed,after:mixed}>} $context */
    public static function recordWritten(int $objectId, array $context): void;   /* catches \Throwable from listeners */
    public static function recordRemoved(int $objectId, array $context): void;
    /** @param array{status:string,counters:array<string,int>,template_id:string,schedule_id:?int,origin:string,kind:string} $summary */
    public static function jobFinished(int $jobId, array $summary): void; }
```
- **Acceptance:**
  - **When they fire.** `do_action(Hooks::RECORD_WRITTEN, $id, $context)` runs after each create (`action`
    `create`) or update (`update`), once the entity, its meta and terms and its journal row are written.
    `Hooks::JOB_FINISHED` runs once when a job reaches `completed`, `failed` or `cancelled`, with `kind` `import`.
  - **Dry runs** fire nothing.
  - **Delivery** is at least once: a step killed after the hook may fire it again for that record on resume.
    `docs/hooks.md` says listeners must be idempotent.
  - **A throwing listener** gives the record the warning `hook_failed` (EmDash's warning shape). The write stands and
    the job goes on.
  - **Stability.** Names and argument shapes are stable from 1.0.0. A new context key may be added; none is removed.
- **Tests,** added to Step 2:
  - `HooksTest::test_record_written_fires_after_create_and_update_with_context`;
  - `test_not_fired_on_dry_run`;
  - `test_job_finished_fires_once_with_counters`;
  - `test_throwing_listener_warns_hook_failed_and_write_stands`;
  - `test_killed_step_fires_again_only_for_the_unfinished_record`.

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-06-dry-run`.
- [ ] **Step 2: Write the failing tests.**
  - `DiffTest::test_matches_emdash_same_cases`, over the new shared fixture `diff-cases.json`, generated from `engine/diff.ts` `same()`;
  - WordPress suite:
    - `DryRunTest::test_writes_nothing`;
    - `test_plan_create_update_unchanged_with_changes`;
    - `test_real_run_needs_finished_dry_run`;
    - `test_unchanged_source_is_unchanged_from_cron_as_from_wizard` (Review Focus 1: run once as an administrator, then again with `wp_set_current_user(0)` under `DOING_CRON`, with an `<iframe>` in the content and a slug WordPress renamed; the second run is all `unchanged`);
    - `JobRunnerTest::test_killed_chunk_resumes_without_rewriting_records` (Review Focus 2: kill the process after record 3 of 10 in `writing`).
- [ ] **Step 3: Implement.** Work through the slice plan.
- [ ] **Step 4: Verify.** Run the Definition of done plus `--filter 'Jobs|DryRun|Diff'`. Expected: all pass.
- [ ] **Step 5: Open and merge the PR** "Parity slice 6: dry run".

### Task 10: Parity slice 7: run journal and rollback

**Files:** `src/Jobs/Journal.php`, `src/Jobs/Rollback.php`, `src/Jobs/Retention.php`; `src/Api/Endpoints/JobsEndpoint.php` (rollback routes); tests in `tests/Unit/Jobs/` and `tests/WordPress/Jobs/RollbackTest.php`.

**Interfaces:**
- Consumes `JobRunner`, `RecordRepository` and `RecordRow` (Task 9).
- Produces:
  - `Rollback::plan(int $jobId): RollbackPlan`, the dry rollback, where `RollbackPlan { int $toDelete; int $toRestore; int $toBringBack; int $kept }` (the four tiles of `Rollback.dc.html`);
  - `Rollback::start(int $jobId): int`, a rollback job.

**Reference:** the site's `emdash/guides/rollback.mdx`; EmDash `engine/journal.ts`, `engine/rollback.ts`, `engine/revert.ts`, `engine/rollback-values.ts`, `plugin/retention.ts` (`RETENTION_DAYS_DEFAULT` 30); spec `2026-11-03-flux-import-m5a-journal-rollback-design.md`; `admin/Rollback.dc.html`.

**Acceptance:**
- **The journal** keeps each written entity's prior values: core fields, every meta key the template wrote, and terms.
- **Rolling back**
  - deletes the entities the run created;
  - restores the ones it updated, to their prior values;
  - brings back the ones it trashed (slice 8);
  - keeps, and counts, any entity edited since the run, with EmDash's `kept` semantics.
- **Created attachments.** A rollback deletes attachments the run created that nothing else uses.
- **Retention.** Journal rows are pruned after 30 days.

**Amendment (2026-12-01): rollback fires the hooks** (spec item 5). It uses `Hooks` from Task 9's amendment, so an
add-on that keeps its own table stays in step after a rollback.

- **Acceptance:**
  - A restored entity fires `Hooks::RECORD_WRITTEN` with `action` `restore`. That includes an entity brought back from
    the trash.
  - A created post moved to the Trash fires `Hooks::RECORD_REMOVED` with `action` `trash`; a deleted created user
    or term fires it with `delete`. A post deleted for good because the Trash is off (`EMPTY_TRASH_DAYS` 0) is
    `delete` (WordPress Ruling 33).
  - The rollback job ends with `Hooks::JOB_FINISHED`, `kind` `rollback`.
  - A dry rollback fires nothing.
- **Tests,** added to Step 2: `RollbackTest::test_rollback_fires_restore_and_delete_hooks` and
  `test_dry_rollback_fires_no_hook`.

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-07-journal-rollback`.
- [ ] **Step 2: Write the failing tests.** WordPress suite, all in `RollbackTest`:
  - `test_deletes_created_restores_updated`;
  - `test_keeps_entries_edited_since`;
  - `test_dry_rollback_counts_match_real_rollback`;
  - `test_restores_meta_and_terms`;
  - `test_rollback_resumes_after_killed_step`;
  - `test_retention_prunes_after_30_days`.
- [ ] **Step 3: Implement.** Work through the slice plan.
- [ ] **Step 4: Verify.** Run the Definition of done plus `--filter 'Rollback|Journal|Retention'`. Expected: all pass.
- [ ] **Step 5: Open and merge the PR** "Parity slice 7: run journal and rollback".

### Task 11: Parity slice 8: record rules and missing entries

**Files:** `src/Jobs/Rules.php`, `src/Jobs/Owner.php`, `src/Jobs/Missing.php`; tests in `tests/Unit/Jobs/RulesTest.php` and `tests/WordPress/Jobs/{RecordRulesTest,MissingTest}.php`.

**Interfaces:**
- Consumes `JobRunner`, `Fingerprints` (Task 9) and `Journal` (Task 10).
- Produces:
  - the missing phase, run after the last record of a job whose template has `rules.missing`;
  - the job option `missing: { maxPercent }`.

**Reference:** the site's `emdash/guides/record-rules.md` and `missing-entries.md`; EmDash `engine/rules.ts`, `engine/owner.ts`, `engine/missing.ts`; specs `2026-11-04-flux-import-m5b-record-rules-design.md` and `2026-11-12-flux-import-m5c-missing-entries-design.md`.

**Acceptance:**
- **`rules.mode`:** `upsert`, `create` (an existing entity is `conflict`) and `update` (a missing entity is `conflict`).
- **`updateFields`** limits updates to the listed fields.
- **`protectEdited`** skips, with EmDash's warning, an entity whose stored fingerprints differ from the last import's.
- **Owners.** An entity a template creates is owned through meta `_flux_importer_owner`. Two templates with the same owner act as one import.
- **Missing entries.**
  - The actions are `trash` (`wp_trash_post`) and `unpublish` (`draft`).
  - **D3:** `"delete"` stays invalid, as in template v1, and the slice spec says so.
  - The phase refuses when the share of owned entries missing passes `maxPercent` (default 25), and when two URL sources share an owner.
  - A trashed entry whose key comes back is the `missing_trashed` conflict.
  - Rollback restores the phase's work.

**Amendment (2026-12-01): the missing phase fires `record_removed`** (spec item 5).

- **Acceptance:**
  - Each entry the missing phase trashes or unpublishes fires `Hooks::RECORD_REMOVED`, with `action` `trash` or
    `unpublish`.
  - A refused phase (over `maxPercent`) fires nothing.
- **Tests,** added to Step 2: `MissingTest::test_missing_phase_fires_record_removed` and
  `test_refused_phase_fires_nothing`.

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-08-record-rules`.
- [ ] **Step 2: Write the failing tests.**
  - `RulesTest::test_matches_emdash_rules_cases`, over the new shared fixture `rules-cases.json`, generated from `engine/rules.ts`;
  - WordPress suite:
    - `RecordRulesTest::test_create_only_conflicts_on_existing`;
    - `test_update_only_conflicts_on_missing`;
    - `test_update_fields_limit`;
    - `test_protect_edited_skips_after_manual_edit`;
    - `MissingTest::test_trash_and_unpublish`;
    - `test_empty_source_refuses_missing_phase` (Review Focus 5: a header-only CSV and a 0-byte JSON Lines file, each against 10 owned entries, are refused and nothing is removed);
    - `test_delete_action_invalid`;
    - `test_missing_trashed_conflict`;
    - `test_scheduled_run_writes_nothing_on_unchanged_feed` (Review Focus 1, through Task 7's tick).
- [ ] **Step 3: Implement.** Work through the slice plan.
- [ ] **Step 4: Verify.** Run the Definition of done plus `--filter 'Rules|Missing|RecordRules'`. Expected: all pass.
- [ ] **Step 5: Open and merge the PR** "Parity slice 8: record rules".

### Task 12: Parity slice 9: media from URLs

**Files:** `src/Media/MediaImporter.php`, `src/Media/HtmlImages.php`; tests in `tests/Unit/Media/` and `tests/WordPress/Media/`.

**Interfaces:**
- Consumes `UrlGuard` (Task 6), `TemplateEngine` (Task 4) and `Journal` (Task 10).
- Produces, for Task 13:
```php
final class MediaResult { public function __construct(public readonly ?int $attachmentId, public readonly ?string $url,
    public readonly ?array $warning /* {code, message} */) {} }
final class MediaImporter { public function fromUrl(string $url, ?string $alt, bool $refresh, int $parentPostId): MediaResult; }
```

**Reference:** the site's `emdash/guides/media.md`; EmDash `engine/media.ts` (`MAX_MEDIA_MAPPINGS` 5, `MAX_ALT_LENGTH` 1,000, `UPLOAD_ALLOWLIST`), `sources/media-fetch.ts` (`MEDIA_LIMITS` 10 s headers, 30 s total; filenames up to 100 characters), `engine/portable-text-images.ts`; spec `2026-10-27-flux-import-m4c-media-design.md`.

**Acceptance:**
- **The `image` and `file` mapping types.** They download through `UrlGuard` within EmDash's media limits and the upload limit, and only allowlisted types are accepted. Media are deduplicated by SHA-256, stored as meta `_flux_importer_sha256` on the attachment, so the same bytes reuse the attachment. `refresh` downloads again.
- **Alt text.** It is trimmed and limited to 1,000 characters (`alt_too_long`).
- **Images inside HTML.** In `portableText` HTML (P8), each `<img src>` goes through the media pipeline when `images: "import"`, and its `src` is rewritten. Failures follow `imageErrors`.
- **Rollback.** Attachments a run created are journaled for rollback.
- **The P6 refusal** of `image` and `file` is removed.

**Amendment (2026-12-01): the featured image** (spec item 3). Needs the EmDash/Pro plan's Task 28 (the contract PR
adding `post_thumbnail` to `template-format.md` §3) merged first. If it is late, this slice ships without the target,
and a follow-up PR adds it.

- **Acceptance:**
  - `post_thumbnail` is a core post field. It accepts only an `image` mapping and only for `"entity": "post"`. Any
    other type is a validation problem at `fields.post_thumbnail.type`.
  - The attachment from `MediaImporter::fromUrl()` is set with `set_post_thumbnail()`. An empty value calls
    `delete_post_thumbnail()`.
  - A post type without `post_type_supports($type, 'thumbnail')` is refused at job creation with
    `thumbnail_not_supported`.
  - It is fingerprinted, protected and journaled like any field: `updateFields`, `protectEdited` and rollback restore
    the previous `_thumbnail_id`.
- **Tests,** added to Step 2: `ThumbnailTest::test_image_mapping_sets_post_thumbnail`;
  `test_empty_value_removes_thumbnail`; `test_non_image_type_on_post_thumbnail_refused`;
  `test_post_type_without_thumbnail_support_refused`; `test_rollback_restores_previous_thumbnail`;
  `test_unchanged_image_keeps_thumbnail_without_download`.

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-09-media`.
- [ ] **Step 2: Write the failing tests.** WordPress suite:
  - `MediaImporterTest::test_dedupes_by_hash_across_urls`;
  - `test_refresh_downloads_again`;
  - `test_refuses_type_outside_allowlist`;
  - `test_refuses_private_host_in_production`;
  - `test_too_large_refused`;
  - `HtmlImagesTest::test_img_src_imported_and_rewritten`;
  - `test_image_errors_drop_or_fail`.
- [ ] **Step 3: Implement.** Work through the slice plan.
- [ ] **Step 4: Verify.** Run the Definition of done plus `--filter 'Media|HtmlImages'`. Expected: all pass.
- [ ] **Step 5: Open and merge the PR** "Parity slice 9: media from URLs".

### Task 13: Parity slice 10: Gutenberg block layouts

**Files:**
- `src/Blocks/` (`BlockLayout`, `PlaceholderFiller`, `Contexts`);
- `src/Api/Endpoints/LayoutsEndpoint.php`: lists synced patterns and registered patterns, and warns about placeholders in unsupported contexts;
- the Map step's "a block layout" picker in `assets/admin/js/imports/wizard/map/` (after Task 15);
- tests in `tests/WordPress/Blocks/`.

**Interfaces:**
- Consumes `MediaImporter` (Task 12), `TemplateValidator` (Task 4) and the Map step (Task 15).
- Produces:
  - `BlockLayout::load(string $pattern): array`, the parsed blocks, read once per job;
  - `PlaceholderFiller::fill(array $blocks, array $record, string $format, FillContext $ctx): FillResult`, where `FillContext { int $postId; MediaImporter $media; bool $dryRun }` and `FillResult { array $blocks; list<array{code:string,message:string}> $warnings; ?array $error /* not_scalar */ }`.

**Reference:** `template-format.md` §4, in full; spec "Gutenberg block layouts"; `admin/StepMap.dc.html`.

**Acceptance:**
- **The mapping.** A `blocks` mapping on `post_content` fills the pattern given by digits (a `wp_block` ID) or by `namespace/name`.
- **Placeholders** are found by `\{\{\s*([^{}]+?)\s*\}\}` in a single pass, in exactly the §4 contexts. Each context gets its own escaping (D5).
- **Values:**
  - a missing, `null` or blank value inserts nothing and leaves the block empty;
  - an object or array fails the record with `not_scalar`;
  - a link value that isn't absolute `http`, `https` or `mailto` inserts nothing, with a warning;
  - an image goes through the media pipeline, which sets `id`/`mediaId`, the URL, `src` and `wp-image-<id>`.
- **Output.** The result is written with `serialize_blocks()` and must parse back into the same tree. A synced pattern is copied, never inserted as `core/block`.
- **D4.** There is no `layout.page`. The slice spec records that it is out for launch.
- **Image placeholders and the media limit (handoff, slice 10).** Each image context in a layout counts as one toward the 5 image and file mappings, checked at job creation with a problem at `fields.post_content.layout.pattern`. Each one costs a download per record, as a mapping does.

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-10-block-layouts`. If the WordPress version in CI has changed a context in its `block.json`, re-check the §4 context table against it before writing.
- [ ] **Step 2: Write the failing tests.** WordPress suite:
  - `PlaceholderFillerTest::test_escapes_html_and_comment_close` (spec review focus: a value holding `<b>x</b>`, `-->` and `{{other}}` appears as text, and `parse_blocks(serialize_blocks(...))` equals the filled tree);
  - `test_missing_value_leaves_block_empty_not_placeholder`;
  - `test_object_value_fails_not_scalar`;
  - `test_link_context_refuses_javascript_url`;
  - `test_image_context_imports_media_and_sets_id_and_class`;
  - `test_unsupported_context_left_as_written`;
  - `test_synced_pattern_copied_not_referenced`;
  - `test_sixth_image_context_refused`;
  - `test_template_example_42_fills_page`, the `template-format.md` §4 example run end to end.
- [ ] **Step 3: Implement.** Work through the slice plan.
- [ ] **Step 4: Verify.** Run the Definition of done plus `--filter 'Blocks|Placeholder'`, and the browser walk choosing a layout. Expected: all pass.
- [ ] **Step 5: Open and merge the PR** "Parity slice 10: block layouts".

### Task 14: Admin shell: the Imports home and its tabs

**Files:**
- `assets/admin/js/imports/` (`index.js`, `home/Home.jsx`, `home/{jobs,templates,sources,schedules}/`, `ui/states.jsx`, `ui/When.jsx`, `ui/RecordCounts.jsx`, `ui/COMPONENTS.md`, the component map of P12);
- `src/Admin/ImportsPageController.php`, replacing `MainPageController`;
- `webpack.config.js`, `src/Admin/MenuRegistrar.php`;
- tests in `assets/admin/js/imports/**/__tests__/`.

**Interfaces:**
- Consumes the REST routes as each slice adds them: templates (slices 1 and 5), sources (3), schedules (4), jobs (6, 7, 12).
- Produces:
  - the menu slug `flux-importer` showing the Imports home;
  - the shared `When` component (UTC times, "Today 18:38 UTC");
  - the shared `RecordCounts` component (zero counts hidden, "No changes");
  - state components for empty, loading, failed and site-locked;
  - `useTab()`, which keeps the tab in `?tab=`.

**Reference:** `docs/flux-design-handoff/admin/Home.dc.html`, `Jobs.dc.html`, `Templates.dc.html`, `Sources.dc.html`, `Schedules.dc.html`, `States.dc.html`, `RunLog.dc.html`, `Spec.dc.html`, `Copy.dc.html`; EmDash `src/admin/home/**` for behaviour; spec `2026-11-24-flux-import-m7b-imports-home-design.md`.

**Copy:** taken verbatim from `Copy.dc.html`:
- "No imports yet · Bring in a CSV, JSON, XML or Excel file, or a URL feed. Every run shows up here.";
- "Imports could not be loaded. The server did not answer. Your imports are not affected. [Try again]";
- the other rows of that file.

- [ ] **Step 1: Write the component map and a short spec.**
  - The map, in `ui/COMPONENTS.md`, gives one row per `Spec.dc.html` element: Tabs → `TabPanel`, Dialog → `Modal`, DropdownMenu → `DropdownMenu`, Table → `wp-list-table widefat striped`, Badge → a styled `span` with text and an icon, Meter → `<progress>`.
  - Write `docs/superpowers/specs/<date>-imports-home-design.md` in the WordPress repo, covering the tab layout, the summary line and the states.
- [ ] **Step 2: Write the failing Jest tests.**
  - `Home.test.jsx`:
    - `renders four tabs with counts`;
    - `keeps the tab in the URL`;
    - `shows the empty state copy for no imports`;
    - `shows the failed state with Try again`;
  - `When.test.jsx`: `formats times in UTC with Today`;
  - `RecordCounts.test.jsx`: `hides zeros and reads No changes`;
  - `axe.test.jsx`: `has no axe violations`, using `jest-axe`.
- [ ] **Step 3: Watch them fail.** Run `npm test -- imports`. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - Build the shell with the tabs. A tab whose slice hasn't landed shows the empty state.
  - Remove `main` and the Tailwind setup once nothing uses them.
  - Load no remote fonts.
- [ ] **Step 5: Verify.** Run the Definition of done and the browser walk, with screenshots at 1280 and 782 px wide, the latter being WordPress's narrow admin breakpoint. Expected: all pass, with no horizontal scroll.
- [ ] **Step 6: Open and merge the PR** "Imports home with Jobs, Templates, Sources and Schedules tabs". Each later slice task adds its tab's content in its own PR.

### Task 15: The New import wizard: Source, Map, Preview, Run

**Files:**
- `assets/admin/js/imports/wizard/` (`Wizard.jsx`, `source/`, `map/`, `preview/`, `run/`, `state.js`);
- `src/Admin/ImportsPageController.php`, with the `?view=new` route;
- removal of `assets/admin/js/create-import/` and `run-import/` after their reusable parts move: the source config components, mapping rows, AI suggest and Detect setup;
- `tests/e2e/run.mjs`, rewritten for the new flow.

**Interfaces:**
- Consumes:
  - templates and validation (slices 1 and 5);
  - saved sources and uploads (slice 3);
  - dry runs, jobs and records (slice 6);
  - the AI endpoints that already exist (the rewrite's lettered slices P and Q).
- Produces:
  - the Map step's mapping panel, with a "Content" target picker into which Task 13 adds "a block layout";
  - wizard state as a template plus a source reference (`state.js`: `{ template, source, dryRunJobId }`).

**Reference:** `admin/Wizard.dc.html`, `StepSource.dc.html`, `StepMap.dc.html`, `StepPreview.dc.html`, `StepRun.dc.html`, `Copy.dc.html` ("Next: Target / Next: Options / Run import", "6 of 9 fields mapped…", "Dry run of 10 records. Nothing is written yet.", "Import complete. 10 entries updated."); EmDash `src/admin/wizard/**` and the site's `emdash/guides/wizard.mdx` for behaviour (any change after Preview discards the dry run).

**Acceptance:**
- **The four steps:**
  - Source: upload, URL, saved source or a template;
  - Map: WordPress field targets, with `target` chosen at the top of the step;
  - Preview: a dry run with per-record changes;
  - Run: live counts with Pause and Cancel, then the result.
- **Re-mapping on import.** A template imported from EmDash opens in Map with each field to re-map (slice 5).
- **XPath.** XPath record selection stays available for XML as a WordPress-only option (exempt by the spec).
- **The browser walk** goes upload → map → preview → run → re-run unchanged ("No changes").

- [ ] **Step 1: Write the spec.** Write `docs/superpowers/specs/<date>-new-import-wizard-design.md` in the WordPress repo: the step contents, what moves from the old wizard, and what is dropped.
- [ ] **Step 2: Write the failing tests.**
  - Jest:
    - `Wizard.test.jsx`: `walks Source Map Preview Run`;
    - `discards the dry run when the mapping changes`;
    - `Run import is disabled until a dry run finished with a record`;
    - `opens an EmDash template in Map with fields to re-map`;
    - `has no axe violations`;
  - the e2e walk, rewritten.
- [ ] **Step 3: Implement.** Reuse the old wizard's components where they fit the new steps, and delete the rest.
- [ ] **Step 4: Verify.** Run the Definition of done and the browser walk. Expected: all pass.
- [ ] **Step 5: Open and merge the PR** "New import wizard: Source, Map, Preview, Run".

### Task 16: Parity slice 11: references, authors and core-field values (as time allows)

**Reference:** the site's `emdash/guides/taxonomies.md`; EmDash `engine/links.ts` and `engine/resolve.ts` (`MAX_REFERENCES` 50); spec `2026-10-27-flux-import-m4b-taxonomies-references-design.md`.

**Acceptance.** The `reference` mapping type works (`match: id | slug | key`, a separator, the same post type unless the slice spec widens it), and the P6 refusal is removed. The value rules, which settle the handoff's slice 11 item:
- `post_author`: matches an existing user by ID (digits), then login, then email, and fails the field with `author_not_found`. It never creates a user.
- `post_parent`: a `reference` resolves to an ID; a `text` or `number` value must be an existing post ID of the same type.
- term `parent`: matched by slug, then name, then ID.
- `role`: an existing role. Roles with `manage_options` or `promote_users` are refused with `role_not_allowed`, so a feed can't create administrators.

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-11-references-authors`.
- [ ] **Step 2: Write the failing tests.** WordPress suite:
  - `ReferencesTest::test_reference_by_key_slug_id`;
  - `AuthorsTest::test_author_by_id_login_email_never_created`;
  - `UsersTest::test_role_administrator_refused`;
  - `TermsTest::test_parent_by_slug_name_id`.
- [ ] **Steps 3-5: Implement, verify and merge.** Implement and verify as in "How a parity slice task runs", run `--filter 'References|Authors|Users|Terms'`, then open and merge the PR "Parity slice 11: references and authors".

### Task 17: Parity slice 12: run log with CSV export (as time allows)

**Reference:** EmDash `engine/log.ts` (`LOG_COLUMNS`, `csvCell`, which blocks formula injection) and `plugin/routes.ts:687` (`jobs/log.csv`); `admin/RunLog.dc.html`.

**Acceptance.** `GET flux-importer/v1/jobs/<id>/log.csv` streams the records in `LOG_COLUMNS` order, with the same `csvCell` escaping, as `fluximporter-<id>.csv`. The Run log dialog shows a schedule's last 10 runs.

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-12-run-log`.
- [ ] **Step 2: Write the failing tests.**
  - `LogCsvTest::test_matches_emdash_csv_cells`, over the new shared fixture `csv-cell-cases.json`, generated from `engine/log.ts` `csvCell`;
  - `test_formula_prefixes_quoted`;
  - `test_streams_without_loading_all_rows`.
- [ ] **Steps 3-5: Implement, verify and merge.** Implement and verify, then open and merge the PR "Parity slice 12: run log".

### Task 18: Parity slice 13: AI mapping parity (as time allows)

**Reference:** the site's `emdash/guides/ai-mapping.md`; EmDash `plugin/ai/*`, `plugin/suggest.ts` (`UNMAPPED_MAX` 100); spec `2026-11-19-flux-import-m6d-ai-mapping-design.md`; the WordPress repo's `src/Ai/`.

**Acceptance.**
- Suggestions come back as template field mappings (`from` or `expr`, with type and options), with EmDash's prompt structure and its refusal to invent targets.
- The same sample gives the same mapping shape on both platforms with a fake client.
- The rewrite's AI chat stays WordPress-only (exempt).

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-13-ai-mapping`.
- [ ] **Step 2: Write the failing tests.**
  - `FieldMappingSuggesterTest::test_answer_becomes_template_fields`;
  - `test_unknown_targets_dropped`;
  - `test_prompt_matches_emdash_payload_shape`.
- [ ] **Steps 3-5: Implement, verify and merge.** Implement and verify, then open and merge the PR "Parity slice 13: AI mapping".

### Task 19: Parity slice 14: agent access (as time allows)

**Reference:** the site's `emdash/guides/agents.md` and `emdash/reference/agent-tools.md`; EmDash `plugin/mcp.ts`, `plugin/agent.ts`.

**Acceptance.**
- If W4 holds, the same tools as `agent-tools.md` are registered as abilities: list and get templates, create a job, read a dry run, start a run, read the log.
- If it doesn't, the same operations are on the REST surface with application-password auth, plus `wp flux-importer` WP-CLI commands.
- Every operation needs `manage_options`.

- [ ] **Step 1: Check W4 and write the slice spec and plan.** Check W4 on developer.wordpress.org, then write `parity-14-agent-access`.
- [ ] **Step 2: Write the failing tests.**
  - `AgentToolsTest::test_every_emdash_tool_has_a_wordpress_counterpart`, a table test over `agent-tools.md`'s tool names;
  - `test_requires_manage_options`.
- [ ] **Steps 3-5: Implement, verify and merge.** Implement and verify, then open and merge the PR "Parity slice 14: agent access".

### Task 20: Pro add-on: repo, licence and updates

**Files:**
- New repo `FluxImporter/fluximporter-pro`;
- `flux-importer-pro.php`, with these headers:
  - `Requires Plugins: flux-importer`;
  - `Update URI: https://licences.fluximporter.com/v1/update/wordpress`;
  - `License: GPL-2.0-or-later`;
  - `Requires PHP: 8.1`;
  - `Requires at least: 6.5`;
- `src/Licence/` (`LicenceClient`, `Gate`, `GateResult`, `LicenceScreen`, `Domain`);
- `src/Updates/UpdateChecker.php`;
- `assets/admin/js/licence/`;
- `bin/build-zip.sh`, `.github/workflows/{ci,release}.yml`;
- tests in `tests/Unit/Licence/` and `tests/Unit/Updates/`.

**Interfaces:**
- Consumes `SecretBox` (Task 6) from the free plugin, which Pro requires.
- Produces, for Tasks 21-23:
```php
final class GateResult { public function __construct(public readonly bool $allowed, public readonly string $code /* ok|LICENCE_INACTIVE */, public readonly string $message) {} }
final class Gate { public function check(): GateResult; /* cached per licence-api §5; calls GET /v1/status only when due */ }
final class LicenceClient { public function activate(string $key): array; public function deactivate(): array;
    public function status(): array; public function activations(): array; /* licence-api §4.1-4.4, key in body or Bearer */ }
final class Domain { public static function current(): string; /* P18 */ }
```

**Reference:** `licence-api.md` §1-§6.2; spec "Runtime gating", "Lapsed licence"; P17, P18.

**Acceptance:**
- **The licence screen,** under the Imports menu:
  - activates when a key is saved;
  - shows `SITE_LIMIT` and `LICENCE_LAPSED` with the service's message and the `seats` numbers;
  - deactivates on removal, keeping the key on `409 LICENCE_LAPSED`;
  - lists activations, with whether each is counted;
  - shows "Updates until …".
- **The gate:**
  - checks on first Pro use and after `checkAgainAfter`, through WP-Cron;
  - keeps a cached `ok` for 30 days while the service is unreachable;
  - treats `LICENCE_NOT_FOUND`, `not_activated` and `revoked` as final;
  - lets lapsed with `ok` keep working.
- **The key** is never logged or put in a URL, and is stored through `SecretBox`.
- **Updates.** The update checker offers a version only while `updatesUntil` hasn't passed, and downloads through `upgrader_pre_download` with the Bearer header.

- [ ] **Step 1: Check W3 and propose the update answer.**
  - Check W3 on developer.wordpress.org.
  - Propose the `/v1/update/wordpress` answer in a PR to the emdash repo's `licence-api.md` §4.6: `{ "version", "package", "url", "tested", "requires", "requires_php", "sections": { "changelog" } }`, `204` when no update is offered, and the §1 errors. Branch `licence-api-wordpress-update`.
- [ ] **Step 2: Write the failing tests,** against a fake `wp_remote_*`.
  - `GateTest`:
    - `test_checks_on_first_use_then_caches_7_days`;
    - `test_unreachable_keeps_ok_for_30_days_then_stops`;
    - `test_revoked_and_not_activated_stop_at_once`;
    - `test_lapsed_ok_keeps_working`;
    - `test_undecryptable_key_asks_for_it_again` (Review Focus 3);
  - `LicenceClientTest`:
    - `test_key_in_body_or_bearer_never_in_url`;
    - `test_site_limit_message_and_seats_shown`;
    - `test_deactivate_lapsed_keeps_key`;
  - `DomainTest::test_punycode_home_url_host`, where `bücher.example` becomes `xn--bcher-kva.example`;
  - `UpdateCheckerTest`:
    - `test_offers_update_until_updates_until`;
    - `test_pre_download_sends_bearer_and_returns_file`;
    - `test_no_key_in_package_url`.
- [ ] **Step 3: Watch them fail.** Run `composer test`. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - Create the repo with the WordPress repo's tooling: composer, phpunit, phpstan and phpcs configs copied.
  - `release.yml` builds the zip with `bin/build-zip.sh`, which runs `composer install --no-dev` and Strauss, and attaches it to the GitHub release.
- [ ] **Step 5: Verify.** Run the Definition of done. Expected: all pass. When the service routes exist, run a live check against the sandbox licence: activate, check status, then offer an update.
- [ ] **Step 6: Open and merge the PR** "Licence activation and updates".

### Task 21: Pro connectors: FTP and FTPS

**Files:** `src/Connectors/Ftp/` in the Pro repo (`FtpProvider` for kinds `ftp` and `ftps`, `CurlFtpClient`, `Glob`, `CaBundle`); `tests/docker/` with the spike's FTP and FTPS servers; tests in `tests/Unit/Connectors/Ftp/` and `tests/Integration/Ftp*Test.php`.

**Interfaces:**
- Consumes `SourceProviderInterface`, `FetchStepInput`, `FetchStepResult`, `LastFetch`, `ProviderError` and `CredentialStore` (Task 6), and `Gate` (Task 20).
- Produces the `ftp` and `ftps` providers, registered on `flux_importer/source_providers`.

**Reference:** `connectors.md` §2.1, §2.2 and §3-§7; P15; the handoff's FTP modification-time order (MLSD, MDTM, none).

**Acceptance:**
- **Configuration** is strict, with §2's fields and defaults. The password is a secret.
- **Choosing the file.** A glob applies only in the last segment, following §3.1. The newest match wins; a tie goes to the greatest name. `NOT_FOUND` names the directory and the pattern.
- **Change detection** follows §4: `state` holds `{path, size, mtime}`, then the hash is compared.
- **Size.** A file listed over the upload limit is `TOO_LARGE` before download, and so is one that grows past it.
- **Errors and time.** Errors use §7's codes, and messages contain no secret. Fetch steps follow P5.
- **FTPS** refuses a certificate it can't verify, and accepts a self-signed one given as `ca`.
- **The licence.** A provider whose `Gate::check()` isn't allowed throws `ProviderError('LICENCE_INACTIVE')`.
- **The admin** says next to the FTP settings that plain FTP sends the password in clear text.

- [ ] **Step 1: Check W2.** Start the spike's `spike-ftp` server, plain and FTPS. With a cURL probe: FTPS with `CURLOPT_CAINFO` set to the certificate connects, and without it the connection fails.
- [ ] **Step 2: Write the failing tests.**
  - `GlobTest::test_matches_connectors_3_1_cases`;
  - integration tests:
    - `test_newest_match_by_mtime_then_name`;
    - `test_unchanged_by_state_skips_download`;
    - `test_too_large_before_download`;
    - `test_resumes_with_rest_after_step_cut`;
    - `test_ftps_refuses_unverified_certificate`;
    - `test_ftps_accepts_ca`;
    - `test_auth_failed_message_has_no_password`;
    - `test_licence_inactive_refuses`.
- [ ] **Step 3: Implement.** Use P15.
- [ ] **Step 4: Verify.** Run the Definition of done plus `composer test -- --group docker`. Expected: all pass.
- [ ] **Step 5: Open and merge the PR** "FTP and FTPS connectors".

### Task 22: Pro connector: SFTP

**Files:** `src/Connectors/Sftp/SftpProvider.php` and `HostKeys.php` in the Pro repo; `composer.json` (`phpseclib/phpseclib: ^3`, prefixed by Strauss to `FluxImporterPro\Vendor\phpseclib3`); tests in `tests/Integration/SftpTest.php` and `tests/Unit/Connectors/Sftp/`.

**Interfaces:** Consumes Task 6's provider types and Task 20's `Gate`. Produces the `sftp` provider.

**Reference:** `connectors.md` §2.3 and §3-§7; D6; D7.

**Acceptance:**
- **Login.** Exactly one of `password` and `privateKey` (OpenSSH or PEM, RSA, ECDSA or Ed25519, at most 16,384 characters) may be set. `passphrase` is accepted only with `privateKey`. All three are `secret` credentials (P14).
- **Host key pinning (D6).** On the first successful connection, the server key's SHA-256 fingerprint, from `PublicKeyLoader::load()->getFingerprint('sha256')`, is stored on the source as `hostKey` and shown to the admin. A different key later is `CONNECT_FAILED`, with both fingerprints in the message. The admin can trust the new key only by an explicit action.
- **Private and loopback hosts** are allowed (D7).
- **Downloads** resume by offset, following P5.
- **Prefixing.** Strauss's prefix keeps a site with another plugin's phpseclib working.
- **The licence.** The provider is gated as in Task 21 (`LICENCE_INACTIVE`).

- [ ] **Step 1: Write the failing tests.**
  - Integration, against `spike-sftp`:
    - `test_password_and_key_login`;
    - `test_pins_host_key_on_first_connect`;
    - `test_changed_host_key_refused_until_trusted`;
    - `test_glob_newest_and_unchanged_state`;
    - `test_resumes_by_offset`;
    - `test_too_large_before_download`;
    - `test_loopback_host_allowed`;
    - `test_licence_inactive_refuses`;
  - unit: `test_both_password_and_key_refused_bad_config`, and `test_coexists_with_unprefixed_phpseclib`, which loads upstream phpseclib 3 first.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Verify.** Run the Definition of done plus `--group docker`. Expected: all pass.
- [ ] **Step 4: Open and merge the PR** "SFTP connector with host-key pinning".

### Task 23: Pro: SQL Server through Flux Relay

**Files:** `src/Relay/RelaySetup.php` and `assets/admin/js/relay/` in the Pro repo; tests in `tests/Unit/Relay/` and `tests/Integration/RelayTest.php`, with a fake Relay that serves §8's endpoints.

**Interfaces:** Consumes the free plugin's `SourceRepository`, `CredentialStore` and `UrlProvider` (Task 6), and `Gate` (Task 20). Produces the "SQL Server (through Flux Relay)" option in the Sources dialog (P16).

**Reference:** `connectors.md` §1, §3.2 and §8.

**Acceptance:**
- **Setup.** The option asks for the Relay address, the connection name (§8.4 rule) and the token. It calls `GET /health` and shows the version, or the `503 LICENCE_INACTIVE` body. It saves a `url` source with `source.format: "jsonl"` and an `Authorization: Bearer` header credential.
- **Errors.** `401 UNAUTHORIZED`, `503 NOT_STAGED` (with `Retry-After`), `502` and `504` show the body's code and message, and nothing is imported.
- **A query with no rows.** An empty 0-byte result is a valid source with no records.

- [ ] **Step 1: Write the failing tests.**
  - `test_health_ok_saves_jsonl_url_source`;
  - `test_licence_inactive_health_shown`;
  - `test_wrong_token_clear_error_no_import`;
  - `test_unreachable_relay_clear_error_no_partial_import`;
  - `test_empty_relay_result_never_removes_entries` (Review Focus 5: an empty result with `rules.missing` against 10 owned entries is refused by `maxPercent`).
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Verify.** Run the Definition of done. Expected: all pass.
- [ ] **Step 4: Open and merge the PR** "SQL Server through Flux Relay".

### Task 24: wordpress.org submission and release packaging

**Files:** `readme.txt`, `bin/build-zip.sh`, `.github/workflows/release.yml`, `.wordpress-org/` (icon, banner, screenshots), `uninstall.php`; a checklist at `docs/wordpress-org-checklist.md` in the WordPress repo.

**Interfaces:** Consumes every merged task. Produces `flux-importer-<version>.zip` and the submission.

**Amendment (2026-12-01)** (spec `2026-12-01-generic-gaps-design.md`).

- The `__return_true` checklist line names two token-checked endpoints: the cron endpoint and Task 29's trigger
  endpoint.
- The checklist adds: "Task 32's multisite checks pass: network activation, a new site, a deleted site, and uninstall
  on a network".
- `readme.txt`'s FAQ says notifications go only to the addresses the admin enters (Task 27).
- `docs/hooks.md` (Task 9's amendment) ships in the zip as `HOOKS.md`.

- [ ] **Step 1: Write the readme.**
  - Fields: `Contributors`, `Tags` (at most 5), `Requires at least: 6.5`, `Tested up to` (the current WordPress release), `Requires PHP: 8.1`, `Stable tag`, `License: GPLv2 or later`, and a short description of at most 150 characters.
  - Sections: Description, Installation, FAQ, Screenshots, Changelog.
  - An "External services" section names each service the plugin can call and when: the AI providers (OpenAI, Anthropic, only after the admin adds a key), and URL sources and media URLs (only the addresses the admin enters). Each entry links the provider's terms and privacy policy.
  - A "Source code" section says that the unminified admin sources ship in `assets/admin/js/`.
- [ ] **Step 2: Build the zip.** `bin/build-zip.sh` runs `composer install --no-dev --classmap-authoritative` and `npm run build`, and packs the plugin with `vendor/`, `build/`, `assets/admin/js/` (sources) and `languages/`. It leaves out `tests/`, `node_modules/`, `docs/`, `spikes/` and dotfiles.
  - Run `bin/build-zip.sh && unzip -l dist/flux-importer-*.zip | grep -cE 'tests/|node_modules/|spikes/'`. Expected: `0`.
- [ ] **Step 3: Run the checklist** and record each item as passed in `docs/wordpress-org-checklist.md`:
  - Plugin Check (`wp plugin check flux-importer` in wp-env) shows no errors;
  - every REST route has a `permission_callback`. The only `__return_true` is the cron endpoint, which checks its own token;
  - every output is escaped, every input sanitised, and every non-REST form has a nonce;
  - functions, classes, options, hooks, tables and transients are all prefixed `flux_importer`, `FluxImporter` or `fluximporter_`;
  - no remote asset (fonts, CDN), no request at activation, no telemetry;
  - no `Update URI` header, and no Pro code or licence calls in the free plugin;
  - upsells: only P19's line, and every notice can be dismissed;
  - `uninstall.php` drops every `fluximporter_` table, `flux_importer_*` option and transient, the scheduled events, and `uploads/flux-importer/`;
  - bundled libraries are GPL-compatible and keep their licence files: the JSONata fork (MIT) and `league/commonmark` (BSD-3-Clause);
  - the text domain is `flux-importer` everywhere (`npm run makepot` finds no other domain);
  - a fresh install on WordPress 6.5 with PHP 8.1, and on the latest WordPress with PHP 8.3, passes the browser walk.
- [ ] **Step 4: Submit (owner).** The owner submits the zip at wordpress.org/plugins/developers/add/ under their account, asks for the slug `flux-importer`, and answers review emails. Fixes go through PRs on this repo.
- [ ] **Step 5: Release.** Tag `v1.0.0` in the WordPress repo, and attach the zip to the GitHub release so fluximporter.com can offer it while review is pending (spec "Launch").

## Generic import gaps (added 2026-12-01)

**Spec:** `docs/superpowers/specs/2026-12-01-generic-gaps-design.md`. Every gap the CoursesWP analysis found that isn't
specific to courses goes into Flux Importer on both platforms (owner, 2026-12-01). The EmDash side, and the two
shared-contract PRs, are in the EmDash/Pro plan's Stream F (its Tasks 28-42). Some items amend Tasks 9-12 and 24
above. The rest are Tasks 25-34 below.

- **Before launch:** Tasks 25-32. They ship in 1.0.0 when merged before Task 24's Step 5, otherwise in 1.0.x. Only
  Task 32 gates the submission, through Task 24's checklist.
- **After launch:** Tasks 33-34.
- **Names shared with EmDash, as written:** `notify`, `minRecords`, `TOO_FEW_RECORDS`, `reuseStaged`, `onlyKey`,
  `NO_STAGED_FILE`, `KEY_NOT_FOUND`, `X-Flux-Trigger-Token`, `TOO_MANY_PAGES`, `PAGING_OTHER_HOST`.

### Task 25: Allowed tags for rich text fields

**Files:** `src/Template/PortableTextHtml.php` and `src/Template/TemplateValidator.php`; tests in
`tests/Unit/Template/PortableTextHtmlTest.php` and `tests/WordPress/Template/AllowedTagsTest.php`.

**Interfaces:**
- Consumes `PortableTextHtml` and `TemplateValidator` (Task 4), and the contract from the EmDash/Pro plan's Task 28.
- Produces `PortableTextHtml::ALLOWED_TAG_SET`, and the `allowedTags` option on `portableText` mappings with `format`
  `html` or `markdown`.

**Reference:** `template-format.md` §5, the `portableText` row (after the EmDash/Pro plan's Task 28); P8; EmDash Task 36
for the behaviour.

**Acceptance:**
- **Narrowing kses.** The allowed tags are the intersection of `allowedTags` and `wp_kses_post`'s list, with that
  list's attributes for each tag. The option never widens it.
- **A tag outside the list** is unwrapped, its text kept, with the warning `removed_markup`. With `unknownMarkup:
  "fail"`, the record fails with `unknown_markup`.
- **Images.** Without `img`, images are dropped before the media pipeline, so nothing downloads.
- **Validation.** `allowedTags` with `format: "text"`, or with a tag outside the fixed set, is a problem at
  `fields.<name>.allowedTags`.

- [ ] **Step 1: Write the failing tests.**
  - `PortableTextHtmlTest`:
    - `test_allowed_tags_narrow_kses`;
    - `test_tag_outside_list_unwrapped_text_kept_removed_markup`;
    - `test_unknown_markup_fail_fails_record`;
    - `test_never_widens_wp_kses_post`;
  - `AllowedTagsTest`:
    - `test_img_outside_list_dropped_without_download`;
    - `test_allowed_tags_refused_with_text_format`;
    - `test_tag_outside_fixed_set_refused`.
- [ ] **Step 2: Watch them fail.** Run `vendor/bin/phpunit --filter 'PortableTextHtml|AllowedTags'`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** Run the Definition of done plus the same filter. Expected: all pass.
- [ ] **Step 5: Open and merge the PR.** Use branch `portable-text-allowed-tags`; PR "Limit rich text to chosen tags per
  field".

### Task 26: Fail a run when the source has too few records

**Files:**
- `src/Schedules/ScheduleRepository.php` (column `min_records`, at the next DB version);
- `src/Jobs/JobRunner.php` (a counting pass before the first write);
- `src/Api/Endpoints/SchedulesEndpoint.php` and `JobsEndpoint.php`;
- the schedule dialog in `assets/admin/js/imports/home/schedules/`;
- tests in `tests/Unit/Jobs/MinRecordsTest.php`, `tests/WordPress/Jobs/MinRecordsTest.php` and the dialog's
  `__tests__/`.

**Interfaces:**
- Consumes `JobRunner` (Task 9) and the schedules (Task 7).
- Produces:
  - the job option and schedule setting `minRecords` (1 to 1,000,000);
  - a job below it ends `failed` with the error `TOO_FEW_RECORDS`, which Task 27 alerts on:
```php
final class MinRecords { public const MAX = 1000000; /** @return ?array{code:string,message:string} */ public static function check(int $count, ?int $min): ?array; }
```

**Reference:** spec "Platform notes", item 2; EmDash Task 30 (same messages).

**Acceptance:**
- **The count** comes from the readers with the template's `source` and filter, before any write.
- **Below `minRecords`:**
  - nothing is written;
  - the missing phase doesn't run;
  - the job fails with "The source has 3 records; this import needs at least 50".
- **Dry runs** report the same problem.
- **The setting** is empty by default.

- [ ] **Step 1: Write the failing tests.**
  - `MinRecordsTest::test_check_below_at_and_above_minimum`;
  - `test_min_records_out_of_range_refused`;
  - WordPress suite:
    - `MinRecordsTest::test_job_below_min_records_fails_too_few_records_and_writes_nothing`;
    - `test_missing_phase_not_run_below_min_records` (lands with Task 11 if Task 11 merges later);
    - `test_dry_run_reports_too_few_records`;
    - `test_schedule_passes_min_records_to_its_job`;
  - Jest: `ScheduleDialog.test.jsx`, `sets Fail when fewer than N records`.
- [ ] **Step 2: Watch them fail.** Run `vendor/bin/phpunit --filter 'MinRecords'` and `npm test -- schedules`.
  Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** Run the Definition of done plus the filters, and the browser walk. Expected: all pass.
- [ ] **Step 5: Open and merge the PR.** Use branch `min-records-guard`; PR "Fail a run when the source has too few
  records".

### Task 27: Run notifications

**Files:**
- `src/Notifications/` (`Notifier`, `SummaryMessage`, `AlertPolicy`, `NotificationRepository`, with table
  `fluximporter_notifications` at the next DB version);
- hooks into `src/Schedules/Scheduler.php` (launch failures, pauses) and `src/Jobs/JobRunner.php` (job end);
- `SchedulesEndpoint` (the `notify` setting) and `JobsEndpoint` (the job's notifications);
- the schedule dialog and the Run log in `assets/admin/js/imports/home/schedules/`;
- tests in `tests/Unit/Notifications/` and `tests/WordPress/Notifications/`.

**Interfaces:**
- Consumes the schedules (Task 7), `JobRunner` and `RecordRepository` (Task 9), and `TOO_FEW_RECORDS` (Task 26).
- Produces:
```php
final class Notifier { public function jobFinished(int $jobId): void; public function launchFailed(int $scheduleId, string $code, string $message): void;
    public function schedulePaused(int $scheduleId, string $reason): void; }
final class AlertPolicy { /** First failure of a kind after a success, or a pause; never a repeat. */
    public static function shouldAlert(?array $lastLaunch, string $kind, bool $pausing): bool; }
```
- The schedule setting `notify`: `{ recipients: list<string> (0-10, is_email), summary: 'always'|'problems'|'off' }`.
- Notification kinds: `summary`, `fetch_failed`, `source_syntax`, `too_few_records`, `schedule_paused`.
- One row per send: `{ job_id?, schedule_id, kind, recipient, sent_at, ok, error? }`.

**Reference:** spec "Platform notes", item 1; EmDash Task 31 (same subjects, body and alert rules); the earlier
proposal's "Client-facing email digest" for the summary layout.

**Acceptance:**
- **Sending.** One plain-text `wp_mail()` per recipient. The subject is "Import report: <schedule> · <site name> ·
  <date>", or for an alert "Import problem: …". The body has the non-zero counts (or "No changes"), at most 10 failed
  rows with key and message, the source, the next run in UTC, and a link to the job.
- **Which runs.** `summary: "problems"` sends only when the job failed, a record failed, or the missing phase refused.
  Alerts follow `AlertPolicy`. Dry runs and wizard jobs never notify.
- **Failures.** A failed send is recorded (from `wp_mail`'s `false` or the `wp_mail_failed` error) and never fails the
  job or the launch.
- **wordpress.org.** Mail goes only to addresses the admin entered (Task 24's readme FAQ says so).

- [ ] **Step 1: Write the failing tests.**
  - `AlertPolicyTest`:
    - `test_alert_once_then_on_pause`;
    - `test_no_alert_on_repeated_same_failure`;
  - `SummaryMessageTest`:
    - `test_hides_zero_counts_and_reads_no_changes`;
    - `test_lists_at_most_10_failed_rows`;
  - WordPress suite, capturing mail through `pre_wp_mail`:
    - `NotifierTest::test_summary_sent_to_each_recipient_after_scheduled_job`;
    - `test_problems_only_skips_clean_run`;
    - `test_too_few_records_and_source_syntax_alert`;
    - `test_each_send_recorded_with_failure`;
    - `test_dry_run_and_wizard_jobs_never_notify`;
    - `test_more_than_10_recipients_refused`;
  - Jest:
    - `edits recipients and the summary switch`;
    - `run log shows who was told`.
- [ ] **Step 2: Watch them fail.** Run `vendor/bin/phpunit --filter 'Notif|AlertPolicy|SummaryMessage'` and
  `npm test -- schedules`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** Run the Definition of done plus the filters, and the browser walk with a schedule's
  Notifications section. Expected: all pass.
- [ ] **Step 5: Open and merge the PR.** Use branch `run-notifications`; PR "Email a summary and alerts for scheduled
  imports".

### Task 28: Paging through API results for URL sources

**Files:**
- `src/Sources/Url/Paging.php`;
- `src/Sources/Url/UrlProvider.php` (paged fetch steps);
- `src/Template/TemplateValidator.php` (`source.paging`);
- the wizard's Source step in `assets/admin/js/imports/wizard/source/` (a "Pages" section);
- `tests/Fixtures/shared/paging-cases.json`, synced with `bin/sync-shared-fixtures.sh`;
- tests in `tests/Unit/Sources/Url/` and `tests/WordPress/Sources/`.

**Interfaces:**
- Consumes `UrlProvider`, `FetchStepInput`, `FetchStepResult` and `UrlGuard` (Task 6), and the contract from the
  EmDash/Pro plan's Task 28.
- Produces:
```php
final class Paging { public const MAX_PAGES = 1000; public const DEFAULT_PAGES = 100;
    /** @throws ProviderError PAGING_OTHER_HOST */ public static function nextUrl(array $paging, string $current, array $headers, mixed $body, int $records, int $index, string $origin): ?string;
    public static function merge(string $format, ?string $recordsPath, array $pagePaths, string $outPath): void; }
```
- The fetch cursor holds `{ page, nextUrl, pagePaths }`, so a fetch resumes at a page boundary (P5).

**Reference:** the paging section of `template-format.md` and `connectors.md` §4-§5 (after the EmDash/Pro plan's Task
28); EmDash Task 32 and its `paging-cases.json`; the rewrite's `src/Sources/Api/ApiSource.php` (`pagination.type` `page`
or `offset`, `param`, `limit`, `max_pages`), whose settings map onto `page`, `offset` and `maxPages`. There are no
users, so no old settings are converted. Slice 1's migration note stays as it is.

**Acceptance:**
- **The kinds.** `link`, `next`, `page` and `offset`, with the stop rules and `maxPages` of the contract.
- **Merging.** Pages are merged into page 1's document at `source.records` (for JSON Lines, lines in order) before the
  staged file is moved in.
- **Origin.** Every next URL goes through `UrlGuard` and must have the source's origin (`PAGING_OTHER_HOST`). The
  credential header goes only there.
- **Limits and errors:**
  - every page counts toward the upload limit and the 120 s total;
  - reaching `maxPages` with a next page left is `TOO_MANY_PAGES`;
  - paging with a format other than `json` and `jsonl` is a validation problem.
- **Change detection** uses the merged SHA-256 only.

- [ ] **Step 1: Write the failing tests.**
  - `PagingCasesTest::test_paging_case`, over `paging-cases.json`;
  - `PagingTest`:
    - `test_link_header_next_followed`;
    - `test_next_url_from_body_path`;
    - `test_page_and_offset_stop_on_empty_page`;
    - `test_too_many_pages_fails`;
    - `test_other_origin_next_refused_and_no_credential_sent`;
    - `test_every_page_counts_toward_upload_limit`;
    - `test_unchanged_by_merged_hash`;
    - `test_resumes_at_page_boundary_after_step_cut`;
    - `test_paging_refused_for_csv`.
- [ ] **Step 2: Watch them fail.** Run `vendor/bin/phpunit --filter 'Paging'`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** Run the Definition of done plus the filter, and the browser walk with a paged feed. Expected:
  all pass.
- [ ] **Step 5: Open and merge the PR.** Use branch `url-source-paging`; PR "Page through API results for URL sources".

### Task 29: A push trigger for schedules

**Files:**
- `src/Schedules/TriggerEndpoint.php` (`POST flux-importer/v1/schedules/<id>/trigger`);
- `ScheduleRepository` (`trigger_token_hash`, `last_trigger_at`);
- `SchedulesEndpoint` (create, rotate or revoke the token);
- the schedule dialog;
- tests in `tests/Unit/Schedules/TriggerEndpointTest.php` and `tests/WordPress/Schedules/TriggerTest.php`.

**Interfaces:** Consumes `Scheduler` and the schedule lock (Task 7). Produces:
- the route, whose `permission_callback` is `__return_true`; it checks its own token, as the cron endpoint does;
- the header `X-Flux-Trigger-Token`;
- the answers `202 { due }`, `401 UNAUTHORIZED` (the same for a wrong token, no token and an unknown schedule),
  `409 SCHEDULE_PAUSED`, and `429 TOO_MANY_TRIGGERS` with `Retry-After` within 60 s of the last accepted trigger.

**Reference:** spec "Refinements" (a token, not a signature); Task 7's cron token; EmDash Task 33.

**Acceptance:**
- **The token** is 32 random bytes, shown once, and stored as a SHA-256 hash. It is compared in constant time.
- **A trigger** marks the schedule due and schedules a `flux_importer_tick` single event at once. It never bypasses the
  lock or the pause rules, and the body is ignored.
- **Task 24's checklist** names this endpoint next to the cron endpoint (Task 24's amendment).

- [ ] **Step 1: Write the failing tests.**
  - `TriggerEndpointTest`:
    - `test_valid_token_sets_due_and_answers_202`;
    - `test_wrong_missing_token_or_unknown_schedule_answer_401_alike`;
    - `test_token_stored_hashed_and_shown_once`;
    - `test_second_trigger_within_60s_is_429_with_retry_after`;
    - `test_paused_schedule_is_409`;
    - `test_rotated_token_refuses_old`;
  - WordPress suite: `TriggerTest::test_trigger_then_tick_starts_one_job`.
- [ ] **Step 2: Watch them fail.** Run `vendor/bin/phpunit --filter 'Trigger'`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** Run the Definition of done plus the filter. Expected: all pass.
- [ ] **Step 5: Open and merge the PR.** Use branch `schedule-push-trigger`; PR "Let a webhook start a schedule".

### Task 30: Re-run on the last staged file, and re-import one record

**Files:** `src/Jobs/JobRunner.php` (the options `reuseStaged` and `onlyKey`), `JobsEndpoint`, the Jobs tab action in
`assets/admin/js/imports/home/jobs/`; tests in `tests/WordPress/Jobs/RerunTest.php` and the Jobs tab's `__tests__/`.

**Interfaces:**
- Consumes `JobRunner` (Task 9), the source's staged file (Task 6) and the missing phase (Task 11).
- Produces the job options:
  - `reuseStaged` (with a saved source only, never with `force`). It refuses with `NO_STAGED_FILE` when the file is
    gone.
  - `onlyKey` (1 to 200 characters). A dry run that finds no record with the key ends with the problem `KEY_NOT_FOUND`.
    Task 31's meta box uses it.

**Reference:** spec "Platform notes", item 8; EmDash Task 34.

**Acceptance:**
- **`reuseStaged`** makes no request to the source and is never skipped as unchanged.
- **`onlyKey`** maps only the records with that key, and always turns the missing phase off.
- **A real run** still needs its finished dry run.
- **The Jobs tab** offers "Run again on the same file" while the staged file exists.

- [ ] **Step 1: Write the failing tests.**
  - WordPress suite:
    - `RerunTest::test_reuse_staged_makes_no_request`;
    - `test_reuse_staged_no_file_is_409`;
    - `test_rerun_never_skipped_as_unchanged`;
    - `test_only_key_plans_one_record`;
    - `test_only_key_turns_missing_phase_off`;
    - `test_only_key_without_match_is_key_not_found`;
  - Jest: `Run again on the same file starts a dry run`.
- [ ] **Step 2: Watch them fail.** Run `npm run test:wp -- --filter 'Rerun'` and `npm test -- jobs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** Run the Definition of done plus the filters. Expected: all pass.
- [ ] **Step 5: Open and merge the PR.** Use branch `rerun-staged-and-one-record`; PR "Re-run on the last fetched file
  and re-import one record".

### Task 31: Import info on posts: a meta box and a list column

**Files:**
- `src/Admin/ImportMetaBox.php` and `src/Admin/ImportListColumn.php`;
- `RecordRepository::latestForEntities()`, with an index on the records' entity column at the next DB version if Task
  9's table has none;
- a "Show a Last import column" setting per post type;
- tests in `tests/WordPress/Admin/`.

**Interfaces:**
- Consumes `RecordRepository` (Task 9), the owner meta `_flux_importer_owner` (Task 11), `onlyKey` (Task 30) and the
  Jobs tab links (Task 14).
- Produces:
```php
final class RecordRepository { /** @param list<int> $ids @return array<int, array{job_id:int,status:string,at:string,key:?string,template_id:string}> */
    public function latestForEntities(string $entity, array $ids): array; /* one query */ }
```

**Reference:** spec "Platform notes", item 9; EmDash Task 35 (same wording).

**Acceptance:**
- **The meta box** shows only on posts Flux owns. It reads "Imported by <template>, last run <time UTC> · <status>",
  with links to the job's log and to "Re-import this post", which starts a dry run with `onlyKey` and opens it.
- **The list column** is off by default and turned on per post type. It costs one query per list page.
- **Output** is escaped, and the re-import action checks a nonce and `manage_options`.

- [ ] **Step 1: Write the failing tests.** WordPress suite:
  - `ImportMetaBoxTest::test_shows_owner_last_job_status_and_log_link`;
  - `test_hidden_for_posts_flux_does_not_own`;
  - `test_reimport_starts_dry_run_with_only_key`;
  - `test_reimport_needs_nonce_and_capability`;
  - `ImportListColumnTest::test_column_off_by_default_and_on_per_post_type`;
  - `test_one_query_per_list_page`;
  - `test_output_escaped`.
- [ ] **Step 2: Watch them fail.** Run `npm run test:wp -- --filter 'ImportMetaBox|ImportListColumn'`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** Run the Definition of done plus the filter, and the browser walk with screenshots of the edit
  screen and the list at 1280 and 782 px. Expected: all pass.
- [ ] **Step 5: Open and merge the PR.** Use branch `post-import-info`; PR "Show import info on posts".

### Task 32: Multisite

**Files:** `src/Multisite/SiteLifecycle.php`, `src/Storage/Database/Migrator.php` (per-site install),
`uninstall.php`, `.wp-env.multisite.json`; tests in `tests/WordPress/Multisite/`.

**Interfaces:** Consumes every slice's migrations and Task 7's cron events. Produces
`SiteLifecycle::register(): void`, which hooks `wp_initialize_site` and `wp_delete_site`.

**Reference:** spec "Platform notes", item 13; the gap analysis rows H1-H2. Multisite network admin screens stay a
non-goal (two-platforms spec).

**Acceptance:**
- **Network activation** creates the tables and options on every site. A site added while the plugin is network-active
  gets them on `wp_initialize_site`.
- **Deleting a site** with `wp_delete_site` drops its `fluximporter_` tables, options, scheduled events and its
  `uploads/flux-importer/` directory.
- **WP-Cron** ticks run per site, with each site's own schedules and locks.
- **Uninstall** on a network loops over every site.
- **Activating on one site** of a network touches only that site.

- [ ] **Step 1: Check W5.** Check how `@wordpress/env` runs a multisite install (its config, or `wp core
  multisite-convert` in the tests container), and record it.
- [ ] **Step 2: Write the failing tests.** WordPress suite, on multisite:
  - `SiteLifecycleTest::test_network_activation_creates_tables_on_every_site`;
  - `test_new_site_gets_tables_when_network_active`;
  - `test_deleted_site_tables_and_files_dropped`;
  - `test_cron_tick_runs_per_site`;
  - `test_uninstall_drops_every_sites_tables`;
  - `test_single_site_activation_touches_one_site`.
- [ ] **Step 3: Watch them fail.** Run `npm run test:wp:multisite`. Expected: FAIL.
- [ ] **Step 4: Implement.** Add `test:wp:multisite` to CI.
- [ ] **Step 5: Verify.** Run the Definition of done plus `test:wp:multisite`. Expected: all pass.
- [ ] **Step 6: Open and merge the PR.** Use branch `multisite-support`; PR "Support WordPress multisite".

### Task 33: OAuth 2.0 client credentials for URL sources (after launch, Pro add-on)

**Amendment (2026-12-01, owner):** OAuth stays Pro. This task moves into the WordPress Pro add-on
(`FluxImporter/fluximporter-pro`, after Task 20) and is licence-gated through Task 20's `Gate`, like the connectors.
The free plugin keeps only a refusal: a source whose credential is `oauth2-client` fails with the problem code
`PRO_REQUIRED` ("needs Flux Importer Pro"), the same code as the EmDash core. Run notifications (Tasks 26 and 27)
are confirmed free. Paths below are in the add-on unless they name the free plugin's `CredentialStore` or `UrlProvider`.

**Files:** `src/Security/OAuthClient.php`, `CredentialStore` (kind `oauth2-client`), `UrlProvider` (Bearer from the
token), the Credentials dialog; tests in `tests/Unit/Security/OAuthClientTest.php` and
`tests/WordPress/Sources/OAuthTest.php`.

**Interfaces:**
- Consumes `CredentialStore`, `SecretBox`, `UrlGuard` and `UrlProvider` (Task 6), and the contract from the EmDash/Pro
  plan's Task 39.
- Produces:
```php
final class OAuthClient { public const SKEW_SECONDS = 60; /** @throws ProviderError AUTH_FAILED|CREDENTIAL_MISSING */
    public function accessToken(string $credentialName): string; /* cached in a transient, encrypted with SecretBox */ }
```

**Reference:** `connectors.md`'s `oauth2-client` section (after the EmDash/Pro plan's Task 39); EmDash Task 40 (the same split: refusal in the core, implementation in the Pro package).

**Acceptance:**
- **The grant.** It uses the client-credentials grant. The token is cached until 60 s before it expires.
- **A 401 from the source** gets one new token and then fails with `AUTH_FAILED`, showing the token endpoint's `error`
  code and never the secret.
- **The token URL** passes `UrlGuard`.
- **The secret** is write-only, like every credential (P14).
- **The gate.** Without an active licence, or in the free plugin alone, a source using an `oauth2-client` credential
  fails with `PRO_REQUIRED`.

- [ ] **Step 1: Write the failing tests.**
  - `OAuthClientTest`:
    - `test_client_credentials_grant_and_bearer_sent`;
    - `test_token_cached_until_60s_before_expiry`;
    - `test_one_refresh_on_401_then_auth_failed`;
    - `test_secret_never_in_errors_or_logs`;
    - `test_token_url_checked_by_url_guard`;
    - `test_unlicensed_or_free_only_refuses_with_pro_required`;
  - WordPress suite: `OAuthTest::test_cached_token_undecryptable_fetches_new_one`.
- [ ] **Step 2: Watch them fail.** Run `vendor/bin/phpunit --filter 'OAuth'`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** Run the Definition of done plus the filter. Expected: all pass.
- [ ] **Step 5: Open and merge the PR.** Use branch `oauth-client-credentials`; PR "Sign in to APIs with OAuth client
  credentials".

### Task 34: Parity slice 15: child records (after launch)

**Reference:** the child-records section of `template-format.md` (after the EmDash/Pro plan's Task 39); EmDash Tasks
41-42 and their `children-cases.json`; Tasks 9-11 (jobs, journal, missing phase).

**Acceptance:**
- **Writing children.** Each child is an entity of its own `target` (a post type), linked to its parent through the
  meta key the template names.
- **Per child:**
  - children are fingerprinted, journaled and rolled back each on its own;
  - a changed child updates only that child;
  - a child that leaves the feed is left alone by default, and unpublished or trashed, scoped to its parent, when its
    map says so (`template-format.md` section 13.4; amended 2026-12-22 by the Task 39 review's C1).
- **Hooks.** Children fire `Hooks::RECORD_WRITTEN` and `Hooks::RECORD_REMOVED` (Task 9's amendment) with
  `context.parent_id`.
- **Screens.** The wizard's Map and Preview steps show child maps and rows (as EmDash Task 42).

- [ ] **Step 1: Write the slice spec and plan.** Write `parity-15-child-records`.
- [ ] **Step 2: Write the failing parity tests.**
  - `ChildCasesTest::test_children_case`, over `children-cases.json`;
  - WordPress suite:
    - `ChildRecordsTest::test_children_written_as_posts_linked_to_parent`;
    - `test_changed_child_updates_only_that_child`;
    - `test_child_leaving_feed_trashed_scoped_to_parent`;
    - `test_rollback_restores_children`;
    - `test_more_than_1000_children_fails_record`;
    - `test_child_hooks_carry_parent_id`.
- [ ] **Steps 3-5: Implement, verify and merge.** Implement and verify as in "How a parity slice task runs", running
  `--filter 'Child'`. Then open and merge the PR "Parity slice 15: child records".

---

## Outside this plan

- The site work, which the spec's "Site and legal" lists: the WordPress page and the WordPress docs section on fluximporter.com, and the checkout. This plan supplies `readme.txt` and the slice specs as source material.
- The licence service, and the Pro download and update routes (Cross-track dependencies).
- The EmDash changes of `template-format.md` §8 and the handoff's "EmDash/Pro plan" items.
- The Flux Courses add-on (`docs/superpowers/specs/2026-12-01-flux-courses-addon-design.md`): a stub with no tasks until the owner settles its price and platform order. It builds on Tasks 9-12's amendments and Tasks 26-32.
- The generic gaps' non-goals: a SOAP adapter, pushing one template to many sites, push ingestion, and multisite network admin.
- Airtable and Passle Pro sources, and articles for Pro features (added 2026-12-17). They are designed once for both platforms in the EmDash/Pro track's Stream G (Tasks 43-44). Their WordPress tasks are added here when the spec is approved.
