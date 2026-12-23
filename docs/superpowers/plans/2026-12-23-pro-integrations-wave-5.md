# Pro integrations, Wave 5 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. See "Order and parallel work" for which tasks may run at the same time. Each task stands alone: its Interfaces block names everything it uses from other tasks.

**Goal:** Ship OAuth for APIs (client credentials and authorisation code), WordPress REST and WXR sync, Shopify, WooCommerce, and webhook push for Shopify and WooCommerce sources, in Flux Importer Pro on EmDash and WordPress. They ship as four release trains, followed by their ten articles.

**Architecture:** Each train starts with its shared-contract task. The free cores own everything stateful, dormant until Pro uses it:
- the `oauth2-client` and `oauth2-code` credential kinds, with a `PRO_REQUIRED` refusal;
- the token store, the token source, the refresh lock and the refresh order;
- the OAuth state records and routes;
- a `credential` form field and a `file` form field;
- the push route, the hint inbox, and the source hooks.

The Pro packages add pure protocol code behind the licence gate:
- the OAuth protocol (authorisation URLs, callback checks, exchange, refresh, client credentials, Google revocation);
- the `wordpress`, `shopify` and `woocommerce` connectors (Node-free on EmDash, so they run on Workers), sharing one list-and-reuse helper;
- the push receivers (verify a delivery, name the IDs it hints), whose hints the next fetch re-reads into a mirrored whole feed.

**Tech Stack:**
- Plugin repo: TypeScript 5.9 strict ESM, Vitest 4.1, Biome 2, EmDash 1.7, pnpm 10.18.
- Pro repo: the same toolchain. WebCrypto and `fetch` only in `@fluximporter/connectors/api`. Docker (MinIO, WordPress, MariaDB) for tests.
- WordPress: PHP 8.1, WordPress 6.5+, PHPUnit, PHPCS, PHPStan, `@wordpress/scripts` (Jest), wp-env (with WooCommerce as a test-only plugin).
- Site: Astro 7.3.7 + Starlight, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-23-pro-integrations-wave-5-design.md` (the appendix; "§" below means its sections).
- It is bound by `docs/superpowers/specs/2026-12-22-pro-integrations-design.md` ("Calls made for the builder").
- It builds on the Wave 1 and Wave 3 appendices ("W1 §", "W3 §") and plans ("W1 Task", "W3 Task"), and on Wave 4's child records (`template-format.md` §13; EmDash Tasks 41-42, WordPress Task 34).
- Contracts: `docs/shared/connectors.md`, `docs/shared/template-format.md`, `docs/shared/fixtures/README.md`, `docs/shared/presets/README.md`.
- The review this revision answers: `.superpowers/sdd/integrations/wave-5/plan-review.md`.

**Folded tasks.** Tasks 1-6 below replace EmDash Pro Task 40, WordPress Task 33 (`.superpowers/sdd/integrations/wave-4/`) and Task 39 step 2.
- Their tests are kept, and restated where Wave 5 changes their meaning (Tasks 2, 4, 5 and 6).
- Their branch names and PR titles are not used.
- Task 1 Step 5 marks them as moved in the Wave 4 ledger.

## Global Constraints

- **Repos and paths:**
  - plugin `FluxImporter/emdash` at `/home/dan/Code/misc/emdash-fluximporter` (the core is `packages/emdash`);
  - Pro `FluxImporter/pro` at `/home/dan/Code/misc/flux-pro` (`packages/connectors`, `packages/emdash-pro`);
  - WordPress free `FluxImporter/wordpress` at `/home/dan/Code/misc/fluximporter`;
  - WordPress Pro `FluxImporter/fluximporter-pro` at `/home/dan/Code/misc/fluximporter-pro`;
  - site `FluxImporter/fluximporter-site` at `/home/dan/Code/misc/fluximporter-site`.
- **Dependencies on earlier waves and trains** (§1.1).
  - Train 5A needs Waves 1 and 3 merged (Sheets, GraphQL, guarded HTTP).
  - Train 5B needs Wave 3 merged (`readPrevious`, `previousFile`, guarded HTTP, `totalMs`).
  - Train 5C needs 5A (OAuth, the `credential` field), 5B (`mirror.ts`, `Mirror.php`, REST-root discovery, the mirror fixtures) and Wave 4's child-record engines (EmDash Tasks 41-42, WordPress Task 34).
  - Train 5D needs 5C.

  Each train releases after the trains and waves it needs.
- **Git.**
  - Every change lands through a branch and a PR merged into `main`.
  - Branch names describe the work, with no `claude`, AI, bot or model names.
  - Commits, PR titles and PR bodies carry no AI attribution (no `Co-Authored-By`, no "Generated with").
  - Stage files by name, never `git commit -a`.
  - Worktrees and scratch go under `.superpowers/wt/`.
  - `cat` is aliased to `cat -n`: write files with the editor tools, never heredocs.
  - Git goes over Windows `ssh.exe`.
- **Both platforms.** "Every integration ships on EmDash and WordPress in the same release wave, under the same shared contract." "A wave releases only when both platforms pass the same fixtures. A slip on one platform holds back the other." This holds per train (§1.1).
- **Where it runs.** "HTTPS API integrations run directly on every EmDash setup, sandboxed and Cloudflare Workers included." Every Wave 5 connector, OAuth call and push receiver is HTTPS and WebCrypto only.
- **Workers limits.** 128 MB of memory per isolate; 50 subrequests per request on Workers Free, 10,000 on Paid; CPU time as configured on Paid.
  - Nothing holds a whole inbox, export or feed in memory.
  - Inbox reads and drains are paged (100 rows).
  - The push route makes no subrequest; the OAuth callback makes none, and completion makes one.
  - A push delivery reads and writes single keys only: no storage list or query. Its source is found by the KV key `push:to:<pushId>`.
  - Tasks 10 and 23 measure CPU and memory on `pnpm test:cf`.
- **No hosted service.** Flux runs nothing for customers: no OAuth broker, push relay or token store. Everything runs on the customer's own site.
- **Free stays free.** "No free feature is taken away." "Free imports behave the same with or without Pro."
  - The free-core additions of §10 are dormant without Pro (§16 D9).
  - The only visible free change: the two OAuth credential kinds are named and refused with `PRO_REQUIRED`.
- **The licence gate.** "Each connector refuses to run without an active licence, as the current connectors do." That includes every OAuth route, token refresh, picker and `refreshAttachment`.
  - The gate refuses with `403` and `LICENCE_REQUIRED`, `LICENCE_LAPSED`, `LICENCE_REVOKED`, `LICENCE_NOT_FOUND` or `LICENCE_UNREACHABLE`.
  - A core with no Pro protocol registered refuses with `403 PRO_REQUIRED`.
  - The push route is the exception (§9.3). It reads only the cached licence state, never the network, and holds hints while the licence isn't active.
- **Nothing deleted by default.** "Nothing upstream deletes anything by default." Records gone from a feed or a mirror follow `rules.missing` (default: leave them).
- **Test accounts.** "Automated tests use recorded API responses and fixtures, never live accounts." "Live accounts are used only to capture the articles." The OAuth reference server, the WordPress container and wp-env with WooCommerce are emulators, not accounts.
- **Owner gates.** "Each npm publish, tag and live licence-service release still waits for the owner's go." The licence service doesn't change in Wave 5.
- **Supply chain.**
  - No new runtime dependency on any platform.
  - Test-only additions (Docker images by digest, the WooCommerce zip by version and checksum) must be at least 14 days old on the day they are pinned.
  - **No new exemptions.** The existing `minimumReleaseAgeExclude` entries stay as they are: `emdash`, `@emdash-cms/*` and `@cloudflare/kumo` in the plugin workspace; `@fluximporter/emdash` in the Pro workspace.
  - Use WebCrypto and PHP's `hash_hmac`, `random_bytes` and `hash_equals`, never a crypto package.
- **Articles.**
  - Real imports only.
  - Animations "at most about 1 MB", lazy-loaded, with a poster and alt text, respecting `prefers-reduced-motion`.
  - Recorded locally in WSL.
  - "The site sells software only": no setup service, no "we'll register your Shopify app".
  - The product is "Flux Importer Pro", never "Flux Pro".
- **Secrets.**
  - Write-only fields: `clientSecret`, `tokens`, `appPassword`, `token`, `consumerSecret`, `webhookSecret`, and the generated push secret.
  - No token, code, verifier or secret appears in a log, an error, a route answer, a redirect, an export or a plain KV value.
  - Quoted upstream text goes through `quoteSafely`, cut to 500 characters.
- **Limits.**

  | Limit | Value |
  | --- | --- |
  | Connect, per request | 15 s |
  | Token request, total | 30 s |
  | Fetch total | 120 s; `shopify`, `woocommerce` and `wordpress` declare 240 s (W3 §3.3); the cap is 270 s |
  | Push route body | 8 MiB (EmDash's maximum); receiver caps: Shopify 1 MiB, WooCommerce 8 MiB |
  | Inbox | 10,000 rows per source, hints only, no payloads; read and drained 100 rows at a time |
  | Push rate | 600 new hints a minute per source (past it: `202` and `overflow`; a hint already pending never sets `overflow`). Bodies up to 1 MiB are always verified; past 120 failed verifications a minute per source, larger bodies get `401` without an HMAC. The rate counter is incremented only when a hint is stored |
  | Push replays | a ring of the last 64 delivery IDs per source; Shopify deliveries triggered more than 5 hours ago are ignored (`200`) |
  | WooCommerce secret rotation | the previous secret is accepted for 24 hours |
  | OAuth state | 600 s; the code waits at most 120 s for completion; at most 20 open records per site |
  | Refresh | starts 60 s before expiry; the lock lasts 90 s with no renewal; the token write gives up 10 s before the lock expires; waiters give up after 90 s |

- **Codes:** `BAD_CONFIG`, `CONNECT_FAILED`, `AUTH_FAILED`, `NOT_FOUND`, `TOO_LARGE`, `QUERY_FAILED`, `TIMEOUT`, `RATE_LIMITED`, `TOO_MANY_PAGES`, `PRO_REQUIRED`, and the gate's `LICENCE_*`. The OAuth completion results form a fixed enum (Task 2).
- **Hosts.**
  - Token URLs, WordPress sites and WooCommerce stores go only through the core's guard (W3 §3.1), when saved and at each use.
  - Shopify calls only `<shop>.myshopify.com`, by the `shop` rule.
  - Google calls `oauth2.googleapis.com` (token and revocation), `www.googleapis.com` and `sheets.googleapis.com`.
  - Authorisation URLs are opened in the browser and never fetched.
- **Ports.**
  - MinIO on `127.0.0.1:9400`, WordPress on `127.0.0.1:9401` (Pro compose project `flux-connectors-api-test`).
  - The OAuth server on an ephemeral port; wp-env's defaults.
  - Never 4392, 4396, 4397 or 8890-8898.
- **EmDash code.**
  - Check `emdash-docs` `search_docs` before using an EmDash API: public routes, raw responses, `request.headers`, storage queries and cursors, KV `compareAndSet`.
  - TypeScript strict, ESM, `import type`, `.js` extensions on internal imports.
  - Node ≥ 22.16 via `source ~/.nvm/nvm.sh && nvm use >/dev/null &&`.
- **Contract changes.**
  - "A changed fixture is a contract change": a plugin PR that changes `docs/shared/fixtures/` needs matching WordPress free, Pro and WordPress Pro PRs updating their pinned copies and `SOURCE`.
  - "A changed preset is a contract change" too: the same applies to `docs/shared/presets/`.
- **Private repos.** CI is off in the private repos (Pro, WordPress Pro). Run their DoD locally and paste the output in the PR.
- **Definition of done, per repo:**
  - plugin: `pnpm format && pnpm typecheck && pnpm lint && pnpm test && node packages/emdash/scripts/shared-fixtures.mjs --check`, plus `pnpm test:integration` and `pnpm test:cf` where a task says;
  - Pro: `pnpm format && pnpm typecheck && pnpm lint && pnpm test`, plus `pnpm --filter @fluximporter/connectors test:docker:api` where a task says;
  - WordPress (both): `composer test && composer style:check && composer phpstan && npm run lint:js && npm test && npm run test:wp`;
  - site: `pnpm typecheck && pnpm test && pnpm build && pnpm check-links`.

## Review Focus

1. **A rotated refresh token used twice, or lost.** This can happen when:
   - two fetches, or a fetch and a picker, refresh one credential at once;
   - a refresh is retried after the provider processed it;
   - a refresh succeeds but its write fails.

   In each case Shopify retires the token, and the credential breaks. Only one refresh may run, the lock must outlive the request, a sent refresh is never retried, and the new tokens are written until the write lands.

   Tests:
   - Task 2: "two concurrent get() calls make one refresh request", "the lock outlives a 25 s refresh", "a 5xx after sending isn't retried", "a write conflict after a refresh retries until it lands", "a refresh that times out gives CONNECT_FAILED, and the next caller may get invalid_grant";
   - Task 5: the same, plus "a write to B during A's refresh keeps A's new tokens";
   - Task 3: the OAuth server's reuse detection.
2. **The sign-in.** None of these may write tokens:
   - a replayed, expired or edited-mid-flow `state`, or a second callback for the same `state`;
   - completion by another user, or from a tab that didn't start the flow (on both platforms, a code brought by a link must fail even in the admin's own browser);
   - a Shopify `hmac` or `shop` that doesn't match;
   - a Google `iss` from another issuer.

   No redirect may leave the site or carry provider text, and no token may appear in any answer.

   Tests:
   - Task 2: the callback and completion cases, the `Origin` cases, the state cap, "provider error text never reaches the Location";
   - Task 3: the `shopify-callback-hmac` vectors;
   - Task 5: the WordPress twins, including "a state approved by another account and delivered to the admin's browser connects nothing";
   - Task 6: the end-to-end flow against the OAuth server.
3. **A forged or flooding webhook, and a webhook killed by our own answers.**
   - These must each answer `401` before the inbox is touched: an unknown push ID, a bad signature, a large unverified body past the limit.
   - These must each answer `2xx`: every verified delivery, including one during a flood of bad signatures, one over the rate, one over a receiver's cap, one the receiver can't read, and one during a lapsed licence.
   - A replayed delivery must not mark a schedule again or set `overflow`.
   - An overflowing inbox must become a full refresh, not lost changes.

   Tests: Task 21 and Task 25 (the route steps), Task 22 (`signatures.json`, "overflow makes the next fetch full").
4. **An old delivery overwriting newer data.** Shopify and WooCommerce deliveries arrive out of order. A hint must always re-read the record from the API, and a variation hint must re-read its parent. Tests: Task 22 ("hinted IDs are fetched fresh, the payload is never imported", "a variation hint re-reads its parent").
5. **List and reuse producing a wrong whole feed.**
   - A record dropped, duplicated or left stale after a post is published mid-fetch, an ID listed twice, or a post edited within the minute of the last fetch.
   - The output must equal a full fetch's output, byte for byte, whenever nothing changed in between.

   Tests: Task 9 ("reuse equals a full fetch", "X-WP-Total changing mid-fetch restarts once"), Task 15, Task 16, and the `mirror-*` fixtures in Task 7.
6. **The inbox on Workers.**
   - A delivery must not list the inbox.
   - A fetch must not hold the inbox in memory.
   - A drain must delete only what a committed fetch read.

   Tests: Task 21 ("a delivery makes no list and no query", "a drain never deletes a hint delivered after the read", "a row landing after beginRead isn't drained", "a crashed delivery's retry isn't swallowed", "count is recomputed after a drain", "a refused result drains nothing", "a hint delivered during a run re-marks the schedule"), Task 23 (a full inbox measured on `test:cf`).

---

## Facts this plan relies on

| # | Fact | Status |
| --- | --- | --- |
| F1 | `FluxImporterExtensions` allows no public route (`packages/emdash/src/sources/provider.ts`, header and `routes`). The core already has the public raw route `schedules/trigger` (`plugin/routes.ts`, `pushTrigger`). | Read in the code |
| F2 | Credentials are one JSON object in the encrypted `credentials` setting, updated by compare-and-set with 5 attempts (`plugin/credentials.ts`). Today's kinds are `header` and `secret`. `ProviderContext.settings.get` answers only keys the extension declares. | Read in the code |
| F3 | `ConnectorFetchInput` has `guardedFetch` and `readPrevious`; `Connector` has `totalMs` and `refreshAttachment` (Pro `packages/connectors/src/config.ts`). | Read in the code |
| F4 | WordPress free has `CredentialStore` (a whole-option read and write, no lock), `SecretBox`, `UrlGuard`, `GuardedHttp`, `DeclaresLimits`, `RefreshesAttachments`, `TriggerEndpoint` and `OptionLock` (direct-SQL reads). WordPress Pro has `Licence/Gate.php` and `Connectors/Api/*`. | Read in the code |
| F5 | EmDash public routes, `bytes` bodies, declared headers, `maxBytes` up to 8 MiB, raw `Location` rules, `403` for a foreign `Origin`; private routes need `X-EmDash-Request` even on `GET`. | EmDash docs, 2026-12-23 (§14 F1) |
| F6 | `triggerSchedule` refuses within 60 s (`TOO_MANY_TRIGGERS`) and while busy (`SCHEDULE_BUSY`), and defers neither (`plugin/schedules.ts`). | Read in the code |
| F7 | Pro's gate refuses with `ProviderError(code, message, 403)` and may call `GET /v1/status` when its cache is stale. Its cache lives in KV (`STATE_KEY`) and is read asynchronously; a lapsed licence is cached as an ok answer (`emdash-pro/src/licence/gate.ts`). | Read in the code |
| F8 | Shopify's grants and token lifetimes, no `token_type` in its answers, rotation and the 2026-12-01 rule; legacy custom apps closed from 2026-01-01; webhook retries and removal; `includeFields`. | Shopify docs and changelog, 2026-12-23 (§14 F3, F4) |
| F9 | The Shopify API version to pin. | To confirm in Task 14 (§14 F12) |
| F10 | Google and Shopify accept a registered redirect URL with a query string. | To confirm in Task 1 (§14 F13) |
| F11 | `OptionLock` has `acquire` and `release` only, with a TTL set in its constructor; `acquire` doesn't block (`Schedules/OptionLock.php`). | Read in the code |
| F12 | EmDash storage collections have `count(where?)`, `deleteMany` and `compareAndSet`. | EmDash storage docs, 2026-12-23 |

## Decisions this plan makes

| Topic | Decision |
| --- | --- |
| Where OAuth lives | The core owns storage, the token source, the lock, the state records and the routes: `packages/emdash/src/plugin/oauth/` on EmDash, `src/Security/OAuth*` in WordPress free. The protocol is pure functions: in `packages/connectors/src/api/oauth/` (Node-free), wrapped as an `OAuthProtocol` by `packages/emdash-pro/src/oauth/protocol.ts`, and in WordPress Pro `src/OAuth/`. |
| Where push lives | EmDash: the core owns the route, `pushId`, the generated secret, the inbox (`pushHints` storage plus a meta record), rate counters, draining and marking due. Pro supplies `PushReceiver`s (pure), `licenceCached`, and source hooks for Shopify subscriptions. WordPress: Pro owns the route, the tables and the receivers; the free plugin gives `markDueSoon` and the source and run actions. |
| Where the connectors live | `packages/connectors/src/api/wordpress/`, `shopify/`, `woocommerce.ts`, `push/` (receivers and hints only) and `mirror.ts`, exported from `@fluximporter/connectors/api`. `apiConnectors` gains `wordpress`, `shopify` and `woocommerce`. |
| Route names | EmDash core: `oauth/start`, `oauth/complete` and `oauth/disconnect` (private); `oauth/callback` and `push` (public). EmDash Pro picker: `pro/wordpress/post-types` (the OAuth path for Sheets has no spreadsheet picker, §4.6). WordPress: `flux-importer/v1/oauth/start` and `…/oauth/disconnect` (free, REST); `admin-post.php?action=flux_importer_oauth` (free); `flux-importer-pro/v1/wordpress/post-types` and `flux-importer-pro/v1/push/<pushId>` (Pro). |
| Constants | `OAUTH_STATE_TTL_MS = 600_000`, `OAUTH_CODE_TTL_MS = 120_000`, `OAUTH_MAX_STATES = 20`, `OAUTH_TOKEN_SKEW_MS = 60_000`, `OAUTH_LOCK_MS = 90_000`, `OAUTH_WRITE_MARGIN_MS = 10_000`, `OAUTH_WAIT_MS = 90_000`, `PUSH_MAX_BYTES = 8_388_608`, `PUSH_ALWAYS_VERIFY_BYTES = 1_048_576`, `PUSH_INFLIGHT_MAX_AGE_MS = 60_000`, `PUSH_ROW_WRITE_LIMIT_MS = 30_000`, `PUSH_RATE_PER_MINUTE = 600`, `PUSH_UNVERIFIED_PER_MINUTE = 120`, `PUSH_RECENT_IDS = 64`, `SHOPIFY_PUSH_MAX_AGE_MS = 18_000_000`, `PUSH_PREVIOUS_SECRET_MS = 86_400_000`, `INBOX_MAX_ROWS = 10_000`, `INBOX_PAGE = 100`, `INBOX_MAX_AGE_MS = 604_800_000`, `MIRROR_FULL_EVERY_MS = 86_400_000`, `HINT_ONLY_MAX = 250`, `SHOPIFY_API_VERSION` (Task 14). |
| Presets | Shared files `docs/shared/presets/wordpress.json`, `shopify.json` and `woocommerce.json`, written in the contract tasks (7, 14), with no children (§16 D11). Each Pro package ships byte-for-byte copies (`packages/emdash-pro/src/presets/`, WordPress Pro `presets/`) with the existing copy test. |
| Versions | Set in Task 26, per train, to the next minor of each package at that time (Wave 3 is EmDash Pro 1.2.0 and WordPress Pro 1.2.0). `@fluximporter/emdash-pro` depends on `~<that core minor>`. |
| Test servers | The OAuth server is `packages/connectors/test/servers/oauth/server.mjs`. WordPress and MariaDB join `packages/connectors/test/servers/api/compose.yaml`. The WordPress repos use wp-env with a test-only WooCommerce zip under `tests/plugins/` (checksum in `tests/plugins/SHA256SUMS`). |

## Order and parallel work

```
Train 5A (OAuth)       Task 1 ─┬─ core 2 ───────────┬─ 4 (EmDash Pro)
                               ├─ connectors 3 ─────┘
                               └─ WP free 5 ─ WP Pro 6 (needs 3's fixtures only)
Train 5B (WordPress)   Task 7 ─┬─ core 8 ─────────────────────┬─ 11 (EmDash Pro)
                               ├─ connectors 9 → 10 ──────────┘
                               └─ WP free 12 ─ WP Pro 13
Train 5C (commerce)    Task 14 ─┬─ connectors 15 ∥ 16 (need 3, 9) ─ 17 (EmDash Pro, needs 4, 11)
                                └─ WP Pro 18 ∥ 19 (need 6, 13)
Train 5D (push)        Task 20 ─┬─ core 21 ─────────────────────────┬─ 23 (EmDash Pro, needs 17)
                                ├─ connectors 22 (needs 15, 16) ────┘
                                └─ WP free 24 ─ WP Pro 25 (needs 18, 19)
Task 26 (release prep) ─ per train, after its last tasks
Tasks 27-36 (articles) ─ per train, gated on that train's live release
```

| Group | Tasks | Starts when |
| --- | --- | --- |
| G0 (contracts) | 1, 7, 14, 20 | 1 and 7 at once. 14 once 7 is merged (it cites §4's list and reuse and the mirror fixtures); it also sets up wp-env with WooCommerce in WordPress Pro. 20 once 14 is merged. Each edits only its own sections; rebase before the PR. |
| G1 | 2, 3, 5 (after 1); 8, 9, 12 (after 7); 21, 24 (after 20) | as noted |
| G2 | 4 (after 2, 3); 6 (after 5); 10 (after 9); 13 (after 12; it uses Task 7's fixtures); 15 ∥ 16 (after 14, 3, 9; 16 uses Task 14's wp-env setup) | as noted |
| G3 | 11 (after 8, 9, 10); 17 (after 4, 11, 15, 16, Wave 4 Tasks 41-42); 18 ∥ 19 (after 6, 13, 14, Wave 4 WP Task 34); 22 (after 20, 15, 16) | as noted |
| G4 | 23 (after 21, 22, 17); 25 (after 24, 18, 19) | as noted |
| G5 | 26, once per train: 5A after 4 and 6; 5B after 11 and 13; 5C after 17-19; 5D after 23 and 25 | as noted |
| G6 | 27-28 (5A), 29-30 (5B), 31-34 (5C), 35-36 (5D) | that train's release is live; the tasks of one train run in parallel |

Tasks 3, 9, 10, 15, 16 and 22 don't import the core. They take the guarded fetch, `readPrevious`, `readFile`, token
sources and inbox pages as injected functions, so they run alongside the core tasks. Tasks 4, 11, 17 and 23 need a core
build with their train's core tasks: use a workspace link or a pre-release tarball, never a publish.

---

## Train 5A: OAuth for APIs

### Task 1: Shared contract: OAuth credentials and fixtures

**Files (plugin repo):**
- Modify `docs/shared/connectors.md`:
  - a new section 10, "OAuth 2.0 credentials" (§4.2-4.7 word for word, the redirect URLs, the completion results, and the `PRO_REQUIRED` refusal);
  - a new section 2.8 entry, the `credential` form field (§10.2);
  - section 2.6, Sheets (`auth: "oauth"`, no spreadsheet picker on this path);
  - section 2.10, GraphQL (`auth: "oauth"`, `credential`);
  - section 7, `PRO_REQUIRED` (403);
  - section 9, decisions for §16 D1, D3, D6, D9 and D10.
- Modify `docs/shared/template-format.md`: the credential reference rules (a source naming an OAuth credential imports and exports unchanged); the first-release table row.
- Create:
  - `docs/shared/fixtures/oauth/pkce.json`;
  - `oauth/authorize-urls.json`;
  - `oauth/shopify-callback-hmac.json`;
  - `oauth/callback/<case>.json` (query → result);
  - `oauth/token/<case>/exchange.json` + `expected.json`.
- Modify:
  - `docs/shared/fixtures/README.md`, `docs/shared/fixtures/connectors/README.md` (the `tokens` exchange field, §11);
  - `packages/emdash/scripts/shared-fixtures.mjs` (`--check` parses every new JSON file and checks every `oauth/token/<case>/` has both files).
- Test: `packages/emdash/tests/unit/shared-fixtures.test.ts` (existing; runs `--check`).
- Modify (local ledger, not committed): `.superpowers/sdd/integrations/wave-4/progress.md`.

**Interfaces:**
- Produces:
  - **Token exchange cases:**
    - `client-credentials-basic`, `client-credentials-post`, `basic-auth-encoding` (an ID and secret with `:`, space and `%`, form-encoded before base64, RFC 6749 §2.3.1);
    - `code-exchange`, `code-exchange-public-client`, `refresh`, `refresh-rotation`, `refresh-keeps-old-when-absent`;
    - `invalid-grant-exchange`, `invalid-grant-refresh`, `invalid-client`, `invalid-scope`, `scope-narrowed`;
    - `no-expires-in`, `non-bearer-refused`, `html-error-body`, `redirect-refused`;
    - `client-credentials-5xx-retried-once`, `refresh-5xx-not-retried`, `refresh-timeout-after-send-not-retried`;
    - `shopify-client-credentials`, `shopify-no-token-type`, `shopify-code-expiring`, `shopify-refresh-rotation`;
    - `google-code-offline`, `google-revoke`.
  - **`expected.json`:** `{ "tokens": {…} }` (secrets replaced by fixed fixture strings), `{ "error": "<code>", "messageIncludes": "<text>", "requests": <n> }`, or `{ "result": "<completion result>" }`.
  - **Completion results** (the only values that reach a URL): `connected`, `expired`, `denied`, `mixup`, `bad_signature`, `shop_mismatch`, `other_user`, `invalid_grant`, `error`, `pro_required`.
  - **`pkce.json`:** `[{ name, verifier, challenge, source }]`. The first entry is RFC 7636 Appendix B's (`dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk` → `E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM`).
  - **`authorize-urls.json`:** `[{ name, profile, credential, state, challenge, redirectUri, scope, url }]` for `generic` (with and without `scope`), `google` and `shopify` (no `grant_options[]`).
  - **`shopify-callback-hmac.json`:** `[{ name, secret, rawQuery, valid }]`, including:
    - Shopify's documented example;
    - a reordered query;
    - a tampered `shop`;
    - an `hmac` in upper case (invalid);
    - a `signature` parameter that must be dropped like `hmac`;
    - a repeated key (`ids[]=1&ids[]=2`), which is why the raw query is used.
  - **Callback cases** (`oauth/callback/`): `ok`, `provider-error-with-text` (the result is `denied`, and the provider's text appears nowhere), `iss-google-ok`, `iss-mismatch`, `iss-absent-ok`, `shopify-shop-mismatch`, `shopify-bad-hmac`, `missing-code`.

- [ ] **Step 1:** Write the contract text: §4 into `connectors.md` §10 word for word, and the source changes into §2.6 and §2.10. Re-read RFC 6749 §2.3.1, §4.1, §4.4, §5.1, §5.2 and §6, RFC 7636 §4, RFC 9207 and RFC 9700 §4.7, and the Google and Shopify pages in §20. Record anything they now say differently in the PR, and fix the text before writing fixtures.
- [ ] **Step 2:** Confirm F13 (§14). Check Google's and Shopify's redirect-URL rules for a query string. Record the outcome in the PR and, if either refuses one, change §4.3's WordPress redirect URL to the rewrite path before writing `authorize-urls.json`.
- [ ] **Step 3:** Write the fixtures. Compute each HMAC and challenge once with a throwaway Node script outside the repo (`node:crypto`), then delete it. Put each external example first, with its source URL.
- [ ] **Step 4:** Add the `--check` rules. Run `node packages/emdash/scripts/shared-fixtures.mjs --check`. Expected: exit 0. Delete one `expected.json`, run it again, and expect exit 1 naming the case. Revert.
- [ ] **Step 5:** In `.superpowers/sdd/integrations/wave-4/progress.md`, mark EmDash Pro Task 40, WordPress Task 33 and Task 39 step 2 "moved to Wave 5 Tasks 1-6 (emdash PR <this PR>)". The ledger is local and isn't committed.
- [ ] **Step 6:** Commit on branch `wave-5-oauth-contract`; PR "Add OAuth credentials to the shared contract".

```bash
git add docs/shared/connectors.md docs/shared/template-format.md docs/shared/fixtures/oauth docs/shared/fixtures/README.md docs/shared/fixtures/connectors/README.md packages/emdash/scripts/shared-fixtures.mjs
git commit -m "Add OAuth credentials to the shared contract"
```

---

### Task 2: EmDash core: OAuth credentials, token sources, sign-in routes, and the dormant push route

**Files:**
- Modify:
  - `packages/emdash/src/plugin/credentials.ts`: the two kinds, `oauthIdentity` (with the fixed scope for `google` and `shopify`), `setOAuthTokens` (retries until it lands, the identity changes, or its deadline), listing without secrets;
  - `packages/emdash/src/sources/provider.ts`: `OAuthProtocol`, `TokenAnswer`, `TokenSource`, the `credential` form field, `ProviderFetchInput.tokens`, `ProviderContext.tokenSource`;
  - `packages/emdash/src/sources/fetcher.ts`: the Bearer hook, the refusal, one `invalidate()` after `401`;
  - `packages/emdash/src/sources/fetch.ts` (or wherever `createExtensionFetch` lives): `RequestNotSentError` for failures before any byte is sent, where the runtime says so;
  - `packages/emdash/src/plugin/sources.ts`: builds `tokens` for providers; validates `credential` fields against kind and profile;
  - `packages/emdash/src/plugin/routes.ts`: registers the OAuth routes and the push route;
  - `packages/emdash/src/plugin/retention.ts`: sweeps expired `oauth:state:*` records and stale `oauth:lock:*` keys;
  - `packages/emdash/src/index.ts`: exports.
- Create:
  - `packages/emdash/src/plugin/oauth/tokens.ts` (the token source and the lock);
  - `plugin/oauth/state.ts` (state records, the cap of 20);
  - `plugin/oauth/routes.ts`;
  - `packages/emdash/src/plugin/push-route.ts` (the dormant shell: the final route declaration and a handler that answers `401`).
- Modify (admin):
  - `packages/emdash/src/admin/home/sources/Credentials.tsx` and `messages.ts`: the two kinds when a protocol is registered (fields per profile, with `shop` for Shopify); Connect, Reconnect and Disconnect; the redirect URL with a copy button;
  - `packages/emdash/src/admin/home/sources/ProviderFields.tsx`: the `credential` field (a select filtered by `kinds` and `profile`, with "Add a credential");
  - Connect keeps `{ state, tabSecret }` from `oauth/start` in `sessionStorage` (`fluximporter.oauth.<state>`) before navigating;
  - the imports page: on `?oauth=complete&state=…`, only when that state is in `sessionStorage`, post `oauth/complete` with `{ state, tabSecret }`, remove the entry, show the result, and `history.replaceState` the query away. Any other state is ignored.
- Test:
  - `packages/emdash/tests/unit/credentials.test.ts`, `tests/unit/oauth-tokens.test.ts` (new), `tests/unit/oauth-routes.test.ts` (new), `tests/unit/push-route.test.ts` (new), `tests/unit/fetcher.test.ts`, `tests/unit/sources.test.ts`, `tests/unit/retention.test.ts`;
  - `tests/admin/credentials.test.tsx`, `tests/admin/provider-fields.test.tsx`;
  - `tests/integration/oauth.test.ts` (new, with a fake protocol and a fake token endpoint).

**Interfaces:**
- Consumes: Task 1 (the contract); W3 Task 2 (`createExtensionFetch`).
- Produces (exported from `@fluximporter/emdash`):

```ts
export type OAuthProfile = "generic" | "google" | "shopify";
export interface OAuthClientFields { profile: "generic" | "shopify"; tokenUrl?: string; shop?: string; clientId: string; clientSecret: string; scope?: string; audience?: string; clientAuth: "basic" | "post" }
export interface OAuthCodeFields { profile: OAuthProfile; authorizeUrl?: string; tokenUrl?: string; shop?: string; clientId: string; clientSecret?: string; scope?: string; clientAuth: "basic" | "post" | "none" }
export interface OAuthTokens { accessToken: string; refreshToken?: string; expiresAt?: number; refreshExpiresAt?: number; scope?: string; connectedAt: number; connectedBy: string }
export type StoredCredential =
  | { kind: "header"; header: string; value: string }
  | { kind: "secret"; value: string }
  | ({ kind: "oauth2-client" } & OAuthClientFields & { tokens?: OAuthTokens })
  | ({ kind: "oauth2-code" } & OAuthCodeFields & { tokens?: OAuthTokens; needsReconnect?: boolean });
export function oauthIdentity(c: StoredCredential): string;   // SHA-256 of profile, shop, tokenUrl, authorizeUrl, clientId, scope
export function setOAuthTokens(settings: CredentialSettings, name: string, tokens: OAuthTokens | null, expectedIdentity: string, opts: { deadline: number; needsReconnect?: boolean }): Promise<"written" | "identity-changed">;
// retries compare-and-set until it lands; "identity-changed" only when the identity no longer matches;
// past opts.deadline (10 s before the lock expires, or the fetch deadline) it logs and throws CONNECT_FAILED
export interface CredentialInfo { name: string; kind: StoredCredential["kind"]; header?: string; profile?: string; shop?: string; connected?: boolean; connectedAt?: number; expiresAt?: number; scope?: string; needsReconnect?: boolean }

export interface TokenAnswer { accessToken: string; refreshToken?: string; expiresAt?: number; refreshExpiresAt?: number; scope?: string }
export class OAuthInvalidGrant extends Error {}
export class RequestNotSentError extends Error {}               // DNS or TCP connect failure (Node: ENOTFOUND, EAI_AGAIN, ECONNREFUSED); never thrown on Workers
export interface OAuthProtocol {
  profiles: { "oauth2-client": readonly ("generic" | "shopify")[]; "oauth2-code": readonly OAuthProfile[] };
  fixedScope(profile: OAuthProfile): string | undefined;   // google: the Sheets scope; shopify: read_products,read_content; generic: undefined
  authorizeUrl(input: { credential: OAuthCodeFields; redirectUri: string; state: string; challenge: string; scope?: string }): string;
  verifyCallback?(input: { profile: OAuthProfile; rawQuery: string; clientSecret: string }): Promise<boolean>; // Shopify hmac
  exchange(input: { credential: OAuthCodeFields; clientSecret?: string; code: string; verifier: string; redirectUri: string; fetch: GuardedFetch }): Promise<TokenAnswer>;
  refresh(input: { credential: OAuthCodeFields; clientSecret?: string; refreshToken: string; fetch: GuardedFetch }): Promise<TokenAnswer>;   // throws OAuthInvalidGrant; retries only on RequestNotSentError
  clientCredentials(input: { credential: OAuthClientFields; clientSecret: string; fetch: GuardedFetch }): Promise<TokenAnswer>;            // one retry after 2 s on 429/5xx
  revoke?(input: { credential: OAuthCodeFields; clientSecret?: string; token: string; fetch: GuardedFetch }): Promise<void>;               // google only in Wave 5
  require(context: ProviderContext): Promise<void>;           // the licence gate
}
// FluxImporterExtensions gains oauth?: OAuthProtocol

export interface TokenSource { get(): Promise<string>; invalidate(): Promise<string> }
export function createTokenSource(deps: TokenDeps, name: string): TokenSource;   // the core's; never given to the extension's storage
export const OAUTH_TOKEN_SKEW_MS = 60_000, OAUTH_LOCK_MS = 90_000, OAUTH_WRITE_MARGIN_MS = 10_000, OAUTH_WAIT_MS = 90_000;
// get() calls protocol.require(context) first, every time
export const OAUTH_STATE_TTL_MS = 600_000, OAUTH_CODE_TTL_MS = 120_000, OAUTH_MAX_STATES = 20;
export interface OAuthStateRecord { credential: string; identity: string; verifier: string; tabSecretHash: string; redirectUri: string; userId: string; createdAt: number; profile: OAuthProfile; shop?: string; code?: string; codeAt?: number }
export function oauthRedirectUri(siteUrl: string, dev: boolean): string;   // BAD_CONFIG unless https (or http localhost/127.0.0.1 in dev)
export type OAuthResult = "connected" | "expired" | "denied" | "mixup" | "bad_signature" | "shop_mismatch" | "other_user" | "invalid_grant" | "error" | "pro_required";

// ProviderFormField.type gains "credential", with kinds: readonly StoredCredential["kind"][] and profile?: string
// ProviderFetchInput gains tokens: Readonly<Record<string, TokenSource>>   // keyed by credential field, OAuth kinds only
// ProviderContext gains tokenSource(credential: string): TokenSource       // OAuth kinds only; PRO_REQUIRED without a protocol
export const PUSH_HEADERS: readonly string[];                                // §10.4, fixed from 5A on
export const PUSH_MAX_BYTES = 8_388_608;
```

- **Routes** (`plugin/oauth/routes.ts`, `push-route.ts`):
  - `oauth/start`: private, `POST { credential }`. It asks `protocol.require` and `oauthRedirectUri`, makes the state, the verifier and the tab secret, stores the record (with the tab secret's SHA-256), and answers `{ authorizeUrl, state, tabSecret }`.
  - `oauth/callback`: `public: true`, `methods: ["GET"]`, `request: { body: "none" }`, `response: "raw"`. It is single-use (§4.3):
    - it checks the record, `error`, `iss`, `shop` and `hmac` (from the raw `request.url`);
    - a record that already holds a code, and every failed check, deletes the record;
    - on success it stores `code` and `codeAt` by `compareAndSet` on the version it read, and answers `303` to `/_emdash/admin/plugins/fluximporter/imports?tab=sources&oauth=complete&state=<state>`; a lost compare-and-set deletes the record;
    - on failure it answers `303` to `…&oauth=<result>`, where the result is from the enum only;
    - it makes no outbound request.
  - `oauth/complete`: private, `POST { state, tabSecret }`. In order:
    - it checks `routeCtx.user.id === record.userId` (else `other_user`) and the tab secret against `tabSecretHash` in constant time (else `expired`, deleting the record);
    - it waits for the credential's lock as a refresh waiter does (every 500 ms, up to 90 s); if the lock doesn't come free, it answers `error` and leaves the record to expire;
    - holding the lock, it compare-and-deletes the record, requires `codeAt` within 120 s, exchanges, writes the tokens, releases the lock, and answers `{ result }`.
  - `oauth/disconnect`: private, `POST { credential }`. For `google` it first calls `revoke`, whatever the answer. Then it deletes the tokens and answers `{ disconnected: true }`.
  - `push`: `public: true`, `methods: ["POST"]`, `request: { body: "bytes", maxBytes: PUSH_MAX_BYTES, headers: PUSH_HEADERS }`, `response: "raw"`. It answers `401 {"error":"unauthorized"}` to everything until Task 21, which keeps that body for an unknown target and a bad signature.
  - State records live in the core's KV under `oauth:state:<hex sha256(state)>`. At most 20 exist; starting a 21st deletes the oldest.

- [ ] **Step 1: Write the failing tests.** Every security test has a concrete assertion.

```ts
// credentials
it("refuses a source with an oauth2-client credential with PRO_REQUIRED and makes no request", async () => {
  const fetchSpy = vi.fn();
  await expect(runUrlSource({ credential: "api", fetch: fetchSpy, extensions: {} })).rejects.toMatchObject({ code: "PRO_REQUIRED", status: 403 });
  expect(fetchSpy).not.toHaveBeenCalled();
});
it("lists an oauth2-code credential without secrets", async () => {
  const list = await listCredentials(settings);
  expect(list).toContainEqual(expect.objectContaining({ name: "api", kind: "oauth2-code", profile: "generic", connected: false }));
  expect(JSON.stringify(list)).not.toMatch(/fixture-client-secret|fixture-access|fixture-refresh/);
});
it("drops tokens when tokenUrl, clientId, scope, shop or profile changes, and keeps them for a new clientSecret", async () => {
  await saveCredential(settings, "api", { ...code, clientId: "other" });
  expect((await getCredential(settings, "api")).tokens).toBeUndefined();
  await saveCredential(settings, "api2", { ...connected, clientSecret: "new" });
  expect((await getCredential(settings, "api2")).tokens?.accessToken).toBe("fixture-access");
});
it("setOAuthTokens retries past five conflicting writes until it lands", async () => {
  const s = conflictingSettings(7);   // the first 7 compareAndSet calls lose
  expect(await setOAuthTokens(s, "api", tokens, identity)).toBe("written");
  expect(s.compareAndSet).toHaveBeenCalledTimes(8);
});
it("setOAuthTokens answers identity-changed and writes nothing when the credential was edited", async () => {
  expect(await setOAuthTokens(settings, "api", tokens, "old-identity")).toBe("identity-changed");
  expect((await getCredential(settings, "api")).tokens).toBeUndefined();
});
// token source
it("answers the stored token while it has more than 60 s left, with no request", async () => {
  expect(await source.get()).toBe("fixture-access");
  expect(protocol.refresh).not.toHaveBeenCalled();
});
it("two concurrent get() calls make one refresh request and both answer the new token", async () => {
  const [a, b] = await Promise.all([source.get(), otherSource.get()]);
  expect(protocol.refresh).toHaveBeenCalledTimes(1);
  expect([a, b]).toEqual(["new-access", "new-access"]);
});
it("the lock outlives a 25 s refresh: a second caller waits instead of refreshing", async () => {
  protocol.refresh.mockImplementation(() => clock.after(25_000, answer));
  const [a, b] = await Promise.all([source.get(), clock.after(20_000, () => otherSource.get())]);
  expect(protocol.refresh).toHaveBeenCalledTimes(1);
  expect([a, b]).toEqual(["new-access", "new-access"]);
});
it("a refresh that times out gives CONNECT_FAILED, and the next caller's refresh may get invalid_grant and Reconnect", async () => {
  protocol.refresh.mockRejectedValueOnce(Object.assign(new Error("timeout"), { code: "CONNECT_FAILED" }));
  await expect(source.get()).rejects.toMatchObject({ code: "CONNECT_FAILED" });
  protocol.refresh.mockRejectedValueOnce(new OAuthInvalidGrant());
  await expect(otherSource.get()).rejects.toMatchObject({ code: "AUTH_FAILED" });
  expect((await getCredential(settings, "api")).needsReconnect).toBe(true);
});
it("get() asks the licence gate first: a lapsed licence on the URL source refuses with LICENCE_LAPSED and no request", async () => {
  protocol.require.mockRejectedValueOnce(Object.assign(new Error("lapsed"), { code: "LICENCE_LAPSED", status: 403 }));
  await expect(source.get()).rejects.toMatchObject({ code: "LICENCE_LAPSED" });
  expect(protocol.refresh).not.toHaveBeenCalled();
});
it("a holder that dies frees the lock after 90 s", async () => {
  await kv.set("oauth:lock:api", { holder: "dead", at: clock.now() });
  clock.advance(90_001);
  expect(await source.get()).toBe("new-access");
});
it("a refresh that fails after sending is not retried and gives CONNECT_FAILED", async () => {
  protocol.refresh.mockRejectedValueOnce(Object.assign(new Error("502"), { code: "CONNECT_FAILED" }));
  await expect(source.get()).rejects.toMatchObject({ code: "CONNECT_FAILED" });
  expect(protocol.refresh).toHaveBeenCalledTimes(1);
});
it("a write conflict after a successful refresh retries until the new tokens land", async () => {
  settings.loseNext(6);
  await source.get();
  expect((await getCredential(settings, "api")).tokens?.refreshToken).toBe("rotated-refresh");
});
it("a write that can't land by 10 s before the lock expires fails CONNECT_FAILED, still holding the lock", async () => {
  settings.loseForever(); protocol.refresh.mockImplementation(() => clock.after(25_000, answer));
  await expect(source.get()).rejects.toMatchObject({ code: "CONNECT_FAILED" });
  expect(clock.now() - lockTakenAt).toBeLessThanOrEqual(80_000);
});
it("invalid_grant on refresh sets needsReconnect and fails AUTH_FAILED naming the credential", async () => {
  protocol.refresh.mockRejectedValueOnce(new OAuthInvalidGrant());
  await expect(source.get()).rejects.toMatchObject({ code: "AUTH_FAILED", message: expect.stringContaining("Reconnect api") });
  expect((await getCredential(settings, "api")).needsReconnect).toBe(true);
});
it("undecryptable tokens are treated as none", async () => { /* corrupt the stored tokens; client-credentials get() fetches anew */
  expect(await clientSource.get()).toBe("new-access");
});
// routes
it("start stores a hashed state record bound to the user and answers the protocol's URL", async () => {
  const res = await start({ credential: "api" }, { user: { id: "u1" } });
  const [key, record] = kv.only("oauth:state:");
  expect(key).toMatch(/^oauth:state:[0-9a-f]{64}$/);
  expect(record).toMatchObject({ credential: "api", userId: "u1" });
  expect(res.authorizeUrl).toBe(protocol.authorizeUrl.mock.results[0].value);
});
it("keeps at most 20 state records, dropping the oldest", async () => {
  for (let i = 0; i < 21; i++) await start({ credential: "api" }, admin);
  expect(kv.keys("oauth:state:")).toHaveLength(20);
});
it("a second callback for the same state deletes the record and stores nothing", async () => {
  await callback(`?code=mine&state=${state}`);
  const res = await callback(`?code=theirs&state=${state}`);
  expect(res.headers.get("location")).toMatch(/oauth=expired$/);
  expect(await readState(state)).toBeNull();
  expect(await complete({ state, tabSecret }, admin)).toEqual({ result: "expired" });
});
it("a failed callback deletes the record", async () => {
  await callback(`?error=access_denied&state=${state}`);
  expect(await readState(state)).toBeNull();
});
it("a callback that loses the compare-and-set to another deletes the record", async () => {
  kv.loseNextCompareAndSet();
  await callback(`?code=c&state=${state}`);
  expect(await readState(state)).toBeNull();
});
it("callback stores the code and 303s to the admin page, exchanging nothing", async () => {
  const res = await callback(`?code=c&state=${state}`);
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(`/_emdash/admin/plugins/fluximporter/imports?tab=sources&oauth=complete&state=${state}`);
  expect(protocol.exchange).not.toHaveBeenCalled();
});
it("provider error text never reaches the Location", async () => {
  const res = await callback(`?error=access_denied&error_description=${encodeURIComponent("<script>x</script>")}&state=${state}`);
  expect(res.headers.get("location")).toMatch(/oauth=denied$/);
  expect(res.headers.get("location")).not.toMatch(/script|access_denied/);
});
it("an iss other than Google's for a google credential redirects mixup and stores no code", async () => {
  const res = await callback(`?code=c&state=${googleState}&iss=https://evil.example`);
  expect(res.headers.get("location")).toMatch(/oauth=mixup$/);
  expect((await readState(googleState))?.code).toBeUndefined();
});
it("a Shopify callback for another shop redirects shop_mismatch", async () => {
  const res = await callback(`?code=c&state=${shopState}&shop=other.myshopify.com&hmac=${validHmacFor("other")}`);
  expect(res.headers.get("location")).toMatch(/oauth=shop_mismatch$/);
});
it("the Shopify hmac is checked over the raw query, repeated keys included", async () => {
  await callback(rawQueryWithRepeatedKeys);
  expect(protocol.verifyCallback).toHaveBeenCalledWith(expect.objectContaining({ rawQuery: rawQueryWithRepeatedKeys.slice(1) }));
});
it("the callback answers with no Origin header, and a foreign Origin gets 403", async () => {
  expect((await callback(`?code=c&state=${state}`, { origin: null })).status).toBe(303);
  expect((await callback(`?code=c&state=${state}`, { origin: "https://evil.example" })).status).toBe(403);
});
it("the redirect never takes a URL from the request", async () => {
  const res = await callback(`?code=c&state=${state}&return=https://evil.example`);
  expect(new URL(res.headers.get("location")!, "https://site.test").origin).toBe("https://site.test");
});
it("complete by another user answers other_user and writes nothing", async () => {
  await callback(`?code=c&state=${state}`);
  expect(await complete({ state, tabSecret }, { user: { id: "u2" } })).toEqual({ result: "other_user" });
  expect(protocol.exchange).not.toHaveBeenCalled();
});
it("complete writes the tokens while holding the credential's lock", async () => {
  await callback(`?code=c&state=${state}`);
  let heldDuringWrite = false;
  spyOnSetOAuthTokens(async () => { heldDuringWrite = (await kv.get("oauth:lock:api")) !== null; });
  await complete({ state, tabSecret }, admin);
  expect(heldDuringWrite).toBe(true);
  expect(await kv.get("oauth:lock:api")).toBeNull();
});
it("complete waits for a refresh's lock, then writes", async () => {
  await callback(`?code=c&state=${state}`);
  await kv.set("oauth:lock:api", { holder: "refresh", at: clock.now() });
  const done = complete({ state, tabSecret }, admin);
  clock.advance(5_000); await kv.delete("oauth:lock:api");
  expect(await done).toEqual({ result: "connected" });
});
it("complete with another tab's secret answers expired, deletes the record and exchanges nothing", async () => {
  await callback(`?code=c&state=${state}`);
  expect(await complete({ state, tabSecret: "not-this-tab" }, admin)).toEqual({ result: "expired" });
  expect(await readState(state)).toBeNull();
  expect(protocol.exchange).not.toHaveBeenCalled();
});
it("a second complete with the same state answers expired and writes nothing", async () => {
  await complete({ state, tabSecret }, admin);
  expect(await complete({ state, tabSecret }, admin)).toEqual({ result: "expired" });
  expect(protocol.exchange).toHaveBeenCalledTimes(1);
});
it("a code older than 120 s answers expired", async () => {
  await callback(`?code=c&state=${state}`); clock.advance(120_001);
  expect(await complete({ state, tabSecret }, admin)).toEqual({ result: "expired" });
});
it("a credential edited during sign-in keeps no tokens", async () => {
  await callback(`?code=c&state=${state}`);
  await saveCredential(settings, "api", { ...code, clientId: "edited" });
  expect(await complete({ state, tabSecret }, admin)).toEqual({ result: "error" });
  expect((await getCredential(settings, "api")).tokens).toBeUndefined();
});
it("callback and complete without a protocol answer pro_required", async () => {
  expect((await callbackWithout(`?code=c&state=${state}`)).headers.get("location")).toMatch(/oauth=pro_required$/);
});
it("start refuses an http siteUrl outside development with BAD_CONFIG", () => {
  expect(() => oauthRedirectUri("http://site.test", false)).toThrow(expect.objectContaining({ code: "BAD_CONFIG" }));
});
it("retention deletes expired state records and stale locks", async () => {
  clock.advance(600_001); await sweep();
  expect(kv.keys("oauth:state:")).toEqual([]);
});
// sources
it("the URL source sends Bearer on every page and calls invalidate once after 401", async () => {
  // page 1 401 → invalidate() → page 1 200, page 2 200 with the same token; a second 401 → AUTH_FAILED
  expect(feed.authHeaders()).toEqual(["Bearer t1", "Bearer t2", "Bearer t2"]);
});
it("a provider gets tokens keyed by credential field, for OAuth credentials only", async () => {
  expect(Object.keys(providerInput.tokens)).toEqual(["credential"]);
});
it("a credential field refuses a credential of another kind or profile", async () => {
  await expect(saveSource({ credential: "plain-secret" })).rejects.toMatchObject({ code: "BAD_CONFIG" });
});
// push route shell
it("the push route is declared with its final options and answers 401", async () => {
  expect(routes.push).toMatchObject({ public: true, methods: ["POST"], request: { body: "bytes", maxBytes: 8_388_608 } });
  expect((await post("push?to=x", new Uint8Array())).status).toBe(401);
});
// admin
it("Connect posts oauth/start, keeps the state and tab secret in sessionStorage, and navigates to the answer", async () => {
  expect(JSON.parse(sessionStorage.getItem("fluximporter.oauth.s")!)).toEqual({ state: "s", tabSecret: "t" });
});
it("on ?oauth=complete it posts complete for a state it started, shows Connected, and strips the query", async () => {
  expect(api.post).toHaveBeenCalledWith("oauth/complete", { state: "s", tabSecret: "t" });
  expect(sessionStorage.getItem("fluximporter.oauth.s")).toBeNull();
  expect(history.replaceState).toHaveBeenCalledWith(null, "", "/_emdash/admin/plugins/fluximporter/imports?tab=sources");
});
it("the page ignores a state it didn't start", async () => {
  renderAt("?tab=sources&oauth=complete&state=foreign");
  expect(api.post).not.toHaveBeenCalled();
});
it("shows the redirect URL to register with a copy button", async () => { /* … */ });
it("the credential field lists only credentials of its kinds and profile", async () => { /* … */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash exec vitest run tests/unit/credentials.test.ts tests/unit/oauth-tokens.test.ts tests/unit/oauth-routes.test.ts tests/unit/push-route.test.ts tests/unit/fetcher.test.ts tests/unit/sources.test.ts tests/admin`. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.2-4.5, §10.1, §10.2 and §10.4's route declaration.
  - The token source follows §4.5's steps exactly. The lock key is `oauth:lock:<name>`, holding `{ holder, at }` by `compareAndSet`, with no renewal: it lasts 90 s, and the write's deadline is 10 s before that. A waiter re-reads every 500 ms for up to 90 s.
  - `setOAuthTokens` is called only while holding the lock, `complete` included.
  - `routeCtx.user` is read on `start` and `complete`. The public callback has none (F5).
  - Check the API routes page in `emdash-docs` before writing the route options. The `Location` is always a path on the site.
- [ ] **Step 4:** Run the tests, then the plugin DoD and `pnpm test:integration -- oauth`. Expected: PASS. The existing credential and URL-source tests pass unchanged.
- [ ] **Step 5:** Commit on `oauth-core`; PR "Store OAuth credentials and tokens, and add the sign-in routes". The PR body says the update adds two public routes (the sign-in callback, and push, which stays inactive), so EmDash asks for consent once (§14 F2).

---

### Task 3: Pro connectors: the OAuth protocol, and OAuth for GraphQL and Sheets

**Files (Pro repo):**
- Create:
  - `packages/connectors/src/api/oauth/pkce.ts`, `oauth/urls.ts`, `oauth/tokens.ts` (exchange, refresh, client credentials, Google revocation, error mapping), `oauth/shopify.ts` (the callback check), `oauth/index.ts`;
  - `packages/connectors/test/servers/oauth/server.mjs`, `test/servers/oauth/global-setup.ts`.
- Modify:
  - `packages/connectors/src/config.ts`: `ConnectorFetchInput.tokens?: Record<string, TokenSource>`;
  - `src/api/graphql.ts`: `auth: "oauth"`, `credential`;
  - `src/api/google-sheets.ts`: `auth: "oauth"` (spreadsheet by URL, no Drive call on this path);
  - `src/api/index.ts`, `scripts/sync-shared.mjs` (copies `oauth/`), `test/unit/replay.ts` (the `tokens` field), `test/fixtures/shared/`.
- Test:
  - `packages/connectors/test/unit/oauth-pkce.test.ts`, `oauth-urls.test.ts`, `oauth-tokens.test.ts`, `oauth-shopify.test.ts`, `graphql.test.ts`, `google-sheets.test.ts`;
  - `test/docker/oauth.test.ts` (the OAuth server);
  - `test/unit/api-entry.test.ts` (still no `node:` import).

**Interfaces:**
- Consumes: Task 1 (fixtures); W3 Task 4 (`openClient`, `GuardedFetch`, `replay`); W1 Task 8 (`apiClient`). It doesn't import the core: `TokenSource`, `TokenAnswer` and the two field types are re-declared structurally, and Task 4's typecheck proves they match.
- Produces:

```ts
export interface TokenSource { get(): Promise<string>; invalidate(): Promise<string> }
export interface TokenAnswer { accessToken: string; refreshToken?: string; expiresAt?: number; refreshExpiresAt?: number; scope?: string }
export function pkcePair(random?: (n: number) => Uint8Array): Promise<{ verifier: string; challenge: string }>;
export function challengeOf(verifier: string): Promise<string>;
export function randomState(random?: (n: number) => Uint8Array): string;   // 32 bytes, base64url
export function authorizeUrl(input: { credential: OAuthCodeFields; redirectUri: string; state: string; challenge: string; scope?: string }): string;
export function exchangeCode(input: { credential: OAuthCodeFields; clientSecret?: string; code: string; verifier: string; redirectUri: string; fetch: GuardedFetch; now: () => number }): Promise<TokenAnswer>;
export function refreshToken(input: { credential: OAuthCodeFields; clientSecret?: string; refreshToken: string; fetch: GuardedFetch; now: () => number; notSent: (e: unknown) => boolean }): Promise<TokenAnswer>; // invalid_grant → OAuthInvalidGrantError; retries once only when notSent(e)
export function clientCredentialsToken(input: { credential: OAuthClientFields; clientSecret: string; fetch: GuardedFetch; now: () => number }): Promise<TokenAnswer>;
export function revokeGoogle(input: { token: string; fetch: GuardedFetch }): Promise<void>;
export function shopifyCallbackValid(rawQuery: string, clientSecret: string): Promise<boolean>;   // constant-time
export const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
export const GOOGLE_SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
export const SHOPIFY_SCOPES = "read_products,read_content";
export class OAuthInvalidGrantError extends ConnectorError {}
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const v of pkceCases) it(`derives the challenge for ${v.name}`, async () => { expect(await challengeOf(v.verifier)).toBe(v.challenge); });
for (const c of authorizeCases) it(`builds the ${c.name} URL byte for byte`, () => { expect(authorizeUrl(c.input)).toBe(c.url); });
for (const c of hmacCases) it(`checks Shopify's callback hmac: ${c.name}`, async () => { expect(await shopifyCallbackValid(c.rawQuery, c.secret)).toBe(c.valid); });
for (const name of tokenCases) it(`replays oauth/token/${name}`, async () => { /* replay → exchangeCode | refreshToken | clientCredentialsToken per case; expected tokens, error or request count */ });
it("form-encodes the client ID and secret before base64 in client_secret_basic", async () => {
  expect(replayed("basic-auth-encoding").headers.authorization).toBe(expectedBasic);
});
it("refuses a token_type other than Bearer for generic and google", async () => {
  await expect(replay("non-bearer-refused")).rejects.toMatchObject({ code: "AUTH_FAILED" });
});
it("accepts a Shopify answer with no token_type", async () => {
  expect((await replay("shopify-no-token-type")).accessToken).toBe("fixture-shopify-access");
});
it("never retries a refresh after a 5xx or a timeout after sending", async () => {
  expect(requestsOf("refresh-5xx-not-retried")).toBe(1);
  expect(requestsOf("refresh-timeout-after-send-not-retried")).toBe(1);
});
it("retries a refresh once when the first attempt was never sent", async () => {
  const fetch = vi.fn().mockRejectedValueOnce(notSentError).mockResolvedValueOnce(okAnswer);
  await refreshToken({ ...input, fetch, notSent: (e) => e === notSentError });
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("never puts a secret, code or verifier in an error message", async () => {
  for (const c of errorCases) expect((await caught(c)).message).not.toMatch(/fixture-(secret|code|verifier|refresh)/);
});
it("graphql with auth oauth sends Bearer from tokens and calls invalidate once after 401", async () => { /* … */ });
it("sheets with auth oauth reads the pasted spreadsheet and makes no Drive request", async () => {
  expect(requests.map((r) => new URL(r.url).host)).not.toContain("www.googleapis.com");
});
// docker: the OAuth server
it("runs code + PKCE end to end and refuses a wrong verifier", async () => { /* … */ });
it("the server detects a reused rotated refresh token", async () => { /* the second use of the old token → invalid_grant */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/connectors test`. Expected: FAIL.
- [ ] **Step 3:** Implement with `crypto.subtle` (`digest`, HMAC `importKey`/`sign`) and `crypto.getRandomValues` only.
  - Compare signatures by HMAC-ing both sides and comparing the digests in constant time.
  - The Shopify check parses the raw query itself: it drops `hmac` and `signature`, sorts the rest, and joins them with `&` as Shopify documents.
  - Every token request has a 30 s total timeout.
  - The OAuth server is `node:http` with no dependencies, started by `globalSetup` on `listen(0)`, and its URL is `provide`d. It has the 25 s slow-refresh mode of §11.
- [ ] **Step 4:** Run `node scripts/sync-shared.mjs /home/dan/Code/misc/emdash-fluximporter`, the tests, `test:docker:api` and the DoD. Expected: PASS, every OAuth fixture included.
- [ ] **Step 5:** Commit on `oauth-engine`; PR "Add the OAuth protocol and sign-in for GraphQL and Google Sheets".

---

### Task 4: EmDash Pro: the OAuth protocol, forms and Workers (folds Task 40)

**Files:**
- Create: `packages/emdash-pro/src/oauth/protocol.ts`: an `OAuthProtocol` over Task 3's functions, with the gate as `require`. It translates the connectors' `OAuthInvalidGrantError` into the core's `OAuthInvalidGrant`, and passes `notSent: (e) => e instanceof RequestNotSentError` to `refreshToken`.
- Modify:
  - `packages/emdash-pro/src/extensions.ts`: `oauth`;
  - `src/forms.ts`: GraphQL and Sheets `auth` options and `credential` fields (`type: "credential"`, kinds and profile per §4.1);
  - `src/providers.ts`: passes `input.tokens` to connectors;
  - `src/index.workerd.ts`, `README.md` (outbound hosts, §12.1), `CHANGELOG.md`.
- Test:
  - `packages/emdash-pro/test/oauth-protocol.test.ts`, `test/providers.test.ts`, `test/forms.test.ts`;
  - `test/integration/oauth-flow.test.ts`: the OAuth server, plus a feed server that checks Bearer, through the core's routes.

**Interfaces:**
- Consumes: Task 2 (`OAuthProtocol`, `TokenSource`, the `credential` field); Task 3 (the protocol functions); W1 Task 11 (the gate).
- Produces: `export function oauthProtocol(gate: LicenceGate): OAuthProtocol;`. Profiles: `oauth2-client`: `generic`, `shopify`; `oauth2-code`: `generic`, `google`, `shopify`.

- [ ] **Step 1: Write the failing tests.** Task 40's tests, restated for the core-owned token source:
  - "fetches a token with the client-credentials grant and sends it as Bearer" (unchanged);
  - "reuses the stored token until 60 s before it expires" (was "cached"; the token now lives in the encrypted credential);
  - "fetches a new token after a 401 once, then fails AUTH_FAILED" (unchanged);
  - "shows the token endpoint's error code and never the secret" (unchanged);
  - "refuses a blocked token URL when saved with BAD_CONFIG, and at use with CONNECT_FAILED" (was "checks the token URL like a source URL" expecting `BLOCKED`; the core says `URL_BLOCKED` inside those codes);
  - "lists an OAuth credential without its secret" (now `toContainEqual(expect.objectContaining({ name, kind }))`, since `CredentialInfo` gains `profile` and `connected`);
  - "the core alone and a lapsed licence both refuse: PRO_REQUIRED and LICENCE_LAPSED, each 403".

  And these:

```ts
it("stores the client-credentials token in the encrypted credential, not KV", async () => {
  expect(JSON.stringify(await kv.dump())).not.toContain("fixture-access");
});
it("every protocol call asks the licence gate first", async () => {
  gate.lapse();
  await expect(protocol.require(context)).rejects.toMatchObject({ code: "LICENCE_LAPSED", status: 403 });
  expect(server.requests()).toHaveLength(0);
});
it("translates invalid_grant into the core's OAuthInvalidGrant, so needsReconnect is set", async () => {
  await expect(protocol.refresh(replayInput("invalid-grant-refresh"))).rejects.toBeInstanceOf(OAuthInvalidGrant);
});
it("retries a refresh once only for the core's RequestNotSentError", async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new RequestNotSentError("ECONNREFUSED")).mockResolvedValueOnce(okAnswer);
  await protocol.refresh({ ...input, fetch });
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("answers one fixed scope per profile", () => {
  expect(protocol.fixedScope("google")).toBe("https://www.googleapis.com/auth/spreadsheets.readonly");
  expect(protocol.fixedScope("generic")).toBeUndefined();
});
it("offers Sheets' auth oauth only with an oauth2-code google credential field", () => {
  expect(field("google-sheets", "credential")).toMatchObject({ type: "credential", kinds: ["oauth2-code"], profile: "google" });
});
// integration: the full flow against the OAuth server, through the core's routes, on Node and in pnpm test:cf
it("connects with code + PKCE, imports a feed with Bearer, and refreshes after expiry", async () => { /* … */ });
it("a 25 s refresh in slow mode still makes one refresh request for two concurrent fetches", async () => { /* server counts 1 */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL.
- [ ] **Step 3:** Implement against the local core build (Task 2). `protocol.ts` holds no state and touches no storage.
- [ ] **Step 4:** Run the Pro DoD. Then, in the plugin repo with this build linked into `sites/dev-cf`, run `pnpm test:cf`: the PKCE vectors, and the flow against the OAuth server, which `allowPrivateNetwork` reaches in development. Take screenshots of the Credentials dialog (both kinds, connected and needing reconnect) and of the `credential` field, in both themes at 1280 and 390. Expected: PASS.
- [ ] **Step 5:** Commit on `emdash-pro-oauth`; PR "Sign in to APIs with OAuth in Flux Importer Pro for EmDash".

---

### Task 5: WordPress free: OAuth credentials, token store, sign-in and the credential field

**Files (WordPress free repo):**
- Create:
  - `src/Security/OAuthProtocol.php` (the interface Pro implements, the twin of Task 2's);
  - `src/Security/OAuthTokenStore.php` (per-credential sealed options under `OptionLock`, direct-SQL reads);
  - `src/Security/OAuthTokenSource.php`;
  - `src/Security/OAuthStates.php`: one option per state record (`flux_importer_oauth_state_<sha256(state)>`), read by direct SQL; single use from a direct SQL `DELETE`'s affected-row count, as `OptionLock` does; the cap of 20;
  - `src/Security/OAuthStart.php` (REST `POST flux-importer/v1/oauth/start` and `…/oauth/disconnect`, nonce and `manage_options`);
  - `src/Security/OAuthCallback.php` (`admin_post_flux_importer_oauth`): checks, then stores the code single-use (a direct SQL `UPDATE … WHERE` no code is stored yet) and redirects to the Sources tab with `oauth=complete&state=`; it never exchanges;
  - `src/Security/OAuthComplete.php` (REST `POST flux-importer/v1/oauth/complete`, nonce and `manage_options`): checks the user and the tab secret, takes the credential's lock (every 500 ms, up to 30 s), takes single use from the `DELETE`'s row count, exchanges and writes;
  - `src/Sources/Provider/TokenSource.php` (interface).
- Modify:
  - `src/Security/CredentialStore.php`: the two kinds (fields only; tokens live in `OAuthTokenStore`); deleting or editing a credential's identity deletes its tokens under the lock;
  - `src/Sources/Url/UrlProvider.php`: Bearer from the token source, one `invalidate()` after `401`, `PRO_REQUIRED` without a protocol;
  - `src/Sources/Provider/ProviderForm.php`: `type: "credential"` with `kinds` and `profile`;
  - `src/Sources/Provider/FetchStepInput.php` (`tokens()`), `src/Sources/Provider/FetchRunner.php` (a waiter yields with `retryAt`);
  - `assets/admin/js/imports/home/sources/Credentials.jsx` and `api.js`: the kinds when a protocol is registered (fields per profile, `shop` for Shopify), Connect (keeping `{ state, tabSecret }` in `sessionStorage`), Reconnect, Disconnect, the redirect URL;
  - the Sources tab: on `oauth=complete&state=…`, only for a state in its own `sessionStorage`, post `oauth/complete`, remove the entry, show the result, and strip the query;
  - `assets/admin/js/imports/home/sources/ProviderFields.jsx`: the `credential` field.
- Test:
  - `tests/Unit/Security/CredentialStoreTest.php`, `tests/Unit/Security/OAuthTokenStoreTest.php`, `tests/Unit/Security/OAuthTokenSourceTest.php`, `tests/Unit/Sources/Url/UrlProviderTest.php`, `tests/Unit/Sources/Provider/ProviderFormTest.php`, `tests/Unit/Sources/Provider/FetchRunnerTest.php`;
  - `tests/WordPress/Security/OAuthCallbackTest.php`, `tests/WordPress/Security/OAuthCompleteTest.php`, `tests/WordPress/Security/OAuthTokenStoreTest.php` (a real database and an object cache);
  - `assets/admin/js/imports/home/sources/__tests__/Credentials.test.jsx`, `__tests__/ProviderFields.test.jsx`.

**Interfaces:**
- Consumes: Task 1.
- Produces:

```php
interface OAuthProtocol {
    /** @return array{'oauth2-client': list<string>, 'oauth2-code': list<string>} */
    public function profiles(): array;
    public function fixedScope(string $profile): ?string;
    public function authorizeUrl(array $credential, string $redirectUri, string $state, string $challenge, ?string $scope): string;
    public function verifyCallback(string $profile, string $rawQuery, string $clientSecret): bool;
    /** @return array{accessToken: string, refreshToken?: string, expiresAt?: int, refreshExpiresAt?: int, scope?: string} */
    public function exchange(array $credential, ?string $clientSecret, string $code, string $verifier, string $redirectUri): array;
    /** @throws OAuthInvalidGrant */
    public function refresh(array $credential, ?string $clientSecret, string $refreshToken): array;
    public function clientCredentials(array $credential, string $clientSecret): array;
    public function revoke(array $credential, ?string $clientSecret, string $token): void;
    public function requireLicence(): void;
}
final class OAuthProtocols { public static function register(OAuthProtocol $p): void; public static function get(): ?OAuthProtocol; }
final class OAuthTokenStore {
    public function read(string $name): ?array;                                 // direct SQL, SecretBox::open
    /** Caller holds the lock. Direct SQL INSERT … ON DUPLICATE KEY UPDATE, then wp_cache_delete; the identity is read past the cache. */
    public function write(string $name, ?array $tokens, string $expectedIdentity, float $deadline): string;   // 'written'|'identity-changed'; CONNECT_FAILED past $deadline
    public function withLock(string $name, callable $run): mixed;               // new OptionLock($wpdb, null, 90); no renewal; a credential save waits up to 30 s, then "try again"
}
interface TokenSource { public function get(): string; public function invalidate(): string; }
// FetchStepInput::tokens(): array<string, TokenSource>
```

- [ ] **Step 1: Write the failing tests.** These are the twins of Task 2's. Each line gives the test and its assertion:
  - `test_oauth_source_without_protocol_fails_pro_required_without_request`: the error code is `PRO_REQUIRED`, status 403, and the HTTP mock recorded 0 requests.
  - `test_oauth_credentials_round_trip_export_and_list_without_secrets`: the exported JSON equals the input minus secrets, and `wp_json_encode($list)` contains no fixture secret.
  - `test_identity_change_deletes_tokens_and_secret_change_keeps_them`: `read('api')` is `null` after a `clientId` change, and `accessToken` is unchanged after a `clientSecret` change.
  - `test_tokens_live_in_their_own_sealed_option_not_in_credentials`: the raw `flux_importer_credentials` row has no `accessToken`, and the raw token option doesn't contain the fixture token in clear.
  - `test_write_to_b_during_a_refresh_keeps_a_new_tokens`: A holds its lock and refreshes; meanwhile B's tokens are written and an admin edits credential C. Afterwards `OAuthTokenStore::read('a')['refreshToken'] === 'rotated-a'`.
  - `test_read_bypasses_object_cache`: after `wp_cache_set` plants a stale copy, `read('api')['accessToken'] === 'fresh'`.
  - `test_concurrent_get_makes_one_refresh`: two sources through `OptionLock`; the protocol mock's refresh count is 1, and both answer `'new-access'`.
  - `test_refresh_not_retried_after_send`: after a 502 the error is `CONNECT_FAILED` and the refresh count is 1.
  - `test_refresh_timeout_then_next_caller_invalid_grant_shows_reconnect`: the second caller gets `AUTH_FAILED`, and `needsReconnect` is `true`.
  - `test_write_retries_until_written_after_refresh`: with 6 lost writes, `read('api')['refreshToken'] === 'rotated'`.
  - `test_write_gives_up_10s_before_lock_expiry`: the error is `CONNECT_FAILED`, and the clock shows at most 80 s since the lock was taken.
  - `test_credential_save_during_refresh_waits_then_says_try_again`: with the lock held for 31 s, the save answers a `WP_Error` whose message contains "try again".
  - `test_waiter_yields_with_retry_at_instead_of_sleeping`: the step result has `retryAt === now + 2`, and no `sleep` call was recorded.
  - `test_invalid_grant_sets_needs_reconnect`: the error is `AUTH_FAILED` with "Reconnect api", and the stored credential has `needsReconnect === true`.
  - `test_get_asks_the_gate_first`: with a lapsed gate the error code is `LICENCE_LAPSED`, and the refresh count is 0.
  - `test_callback_stores_code_and_never_exchanges`: the redirect ends `oauth=complete&state=<state>`, the record holds the code, and the exchange count is 0.
  - `test_code_from_link_in_admin_browser_connects_nothing`: the state is approved by another provider account, and its redirect is delivered to the admin's signed-in browser. The callback stores that code; the Sources tab opened by the link has no `sessionStorage` entry and posts nothing; the admin's own callback then finds a code and deletes the record. Afterwards the exchange count is 0, and `read('api')` is `null`.
  - `test_complete_with_another_tabs_secret_answers_expired`: the answer is `{ result: 'expired' }`, the record option is gone, and the exchange count is 0.
  - `test_complete_other_user_answers_other_user_and_writes_nothing`: the answer is `{ result: 'other_user' }`, and `read('api')` is `null`.
  - `test_second_callback_deletes_record`: after two callbacks for one state, the record option is gone and `complete` answers `expired`.
  - `test_double_clicked_complete_exchanges_once`: two `complete` requests race on one state; the exchange count is 1 (the `DELETE` affected 1 row for one of them only).
  - `test_callback_iss_mismatch_redirects_mixup`: the redirect ends `oauth=mixup`, the record option is gone, and the exchange count is 0.
  - `test_callback_shop_mismatch_redirects_shop_mismatch`: the redirect ends `oauth=shop_mismatch`, the record option is gone, and the exchange count is 0.
  - `test_callback_location_never_contains_provider_text`: with `error_description=<script>`, the `Location` doesn't contain `script` or `access_denied`.
  - `test_complete_writes_under_the_credential_lock`: while another holder has the lock, `complete` waits, and its tokens are written after the holder releases it; with the lock held for 31 s it answers `{ result: 'error' }` and the record stays.
  - `test_state_records_capped_at_20`: after 21 starts, the count of `flux_importer_oauth_state_%` options is 20.
  - `test_edited_credential_keeps_no_tokens`: `complete` answers `{ result: 'error' }`, and `read('api')` is `null`.
  - `test_url_source_sends_bearer_each_page_and_invalidates_once_after_401`: the recorded `Authorization` headers are `['Bearer t1', 'Bearer t2', 'Bearer t2']`.
  - `test_credential_field_refuses_wrong_kind_or_profile`: saving the source answers `BAD_CONFIG`.
  - Jest: "Connect posts start, keeps the state and tab secret in sessionStorage, and navigates"; "the Sources tab completes a state it started and strips the query"; "the Sources tab ignores a state it didn't start" (`apiFetch` not called); "the credential field lists only matching credentials".
- [ ] **Step 2:** Run `composer test && npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.3-4.5 and §12.2.
  - Token options: `flux_importer_oauth_<sha256(name)>`, autoload off, written by direct SQL then `wp_cache_delete`.
  - Lock option: `flux_importer_oauth_lock_<sha256(name)>`, through `new OptionLock($wpdb, null, 90)`, with no renewal. The token write's deadline is 10 s before the lock expires.
  - `complete` writes the tokens under the credential's lock, as refresh does. The callback never exchanges.
  - The callback reads `$_SERVER['QUERY_STRING']` raw for Shopify's check.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS. The existing credential and URL-source tests pass unchanged.
- [ ] **Step 5:** Commit on `oauth-credential-kinds`; PR "Store OAuth credentials and tokens, and add the sign-in handler".

---

### Task 6: WordPress Pro: the OAuth protocol, forms and admin (folds WordPress Task 33)

**Files (WordPress Pro repo):**
- Create:
  - `src/OAuth/Protocol.php` (implements the free `OAuthProtocol`, with the gate as `requireLicence`);
  - `src/OAuth/Pkce.php`, `src/OAuth/AuthorizeUrls.php`, `src/OAuth/TokenRequests.php` (exchange, refresh, client credentials, Google revocation), `src/OAuth/ShopifyCallback.php`, `src/OAuth/Profiles.php`.
- Modify:
  - `src/Connectors/GraphQl/GraphQlProvider.php` and `src/Connectors/Google/SheetsProvider.php`: `auth: "oauth"` with `credential` fields;
  - `src/Plugin.php`: registers the protocol behind the gate; the version gate on `OAuthProtocols`;
  - `assets/admin/…/credentials-profiles.js`: tells the free Credentials dialog which profiles exist and their fields. For the `shopify` profile that is `shop`, shown in place of the token and authorisation URLs.
  - the readme's outbound hosts;
  - `tests/Fixtures/shared/` (copy and `SOURCE`).
- Test:
  - `tests/Unit/OAuth/PkceTest.php`, `AuthorizeUrlsTest.php`, `TokenRequestsTest.php`, `ShopifyCallbackTest.php`;
  - `tests/WordPress/OAuth/OAuthFlowTest.php`, `tests/WordPress/Sources/OAuthTest.php`;
  - Jest: `assets/admin/…/__tests__/credentials-profiles.test.js`.

**Interfaces:**
- Consumes: Task 5 (`OAuthProtocol`, `OAuthProtocols`, the token store and source); the free plugin's `UrlGuard`, `GuardedHttp`; `Licence/Gate.php`; Task 1's fixtures.
- Produces:

```php
final class TokenRequests {
    /** WordPress Task 33's entry point, now delegating to the free token source. @throws ProviderError AUTH_FAILED|CREDENTIAL_MISSING */
    public static function accessToken(string $credentialName): string;
}
final class Pkce { public static function pair(): array /* {verifier, challenge} */; public static function challenge(string $verifier): string; }
final class ShopifyCallback { public static function valid(string $rawQuery, string $secret): bool; }
```

- [ ] **Step 1: Write the failing tests.** WordPress Task 33's tests, restated where their meaning changes:
  - `test_client_credentials_grant_and_bearer_sent` (unchanged);
  - `test_token_reused_until_60s_before_expiry` (was "cached");
  - `test_one_refresh_on_401_then_auth_failed` (unchanged);
  - `test_secret_never_in_errors_or_logs` (unchanged);
  - `test_token_url_checked_by_url_guard` (`BAD_CONFIG` when saved, `CONNECT_FAILED` at use);
  - `test_unlicensed_refuses_with_licence_code_and_free_only_with_pro_required` (both 403);
  - `OAuthTest::test_undecryptable_token_option_fetches_new_one` (was "cached token"; now the per-credential option).

  And these:
  - every `pkce.json`, `authorize-urls.json`, `shopify-callback-hmac.json`, `oauth/callback/*` and `oauth/token/*` case;
  - `test_shopify_answer_without_token_type_accepted`;
  - `test_refresh_not_retried_after_send`;
  - `test_every_protocol_call_asks_the_gate_first`;
  - Jest: "a Shopify-profile credential shows `shop` and hides the URLs";
  - `OAuthFlowTest::test_code_pkce_flow_against_oauth_server` (skips without `FLUX_TEST_OAUTH_URL`).
- [ ] **Step 2:** Run `vendor/bin/phpunit --filter 'OAuth|Pkce|ShopifyCallback|TokenRequests'`. Expected: FAIL.
- [ ] **Step 3:** Implement as §4 and §12.2. Use `random_bytes` for the state and verifier, and `hash_equals` for comparisons. `Protocol.php` holds no state.
- [ ] **Step 4:** Run the WordPress DoD, with the Pro repo's OAuth server started by `node packages/connectors/test/servers/oauth/server.mjs --port 0`. It prints the URL to put in `FLUX_TEST_OAUTH_URL`. Take screenshots of the dialog. Expected: PASS.
- [ ] **Step 5:** Commit on `oauth-sign-in`; PR "Sign in to APIs with OAuth in Flux Importer Pro for WordPress".

---

## Train 5B: WordPress REST and WXR sync

### Task 7: Shared contract: the `wordpress` connector, list and reuse, the file field, and the preset

**Files (plugin repo):**
- Modify `docs/shared/connectors.md`:
  - section 1, the `wordpress` row;
  - section 2.14, WordPress (§5 word for word);
  - section 2.8, the `file` field (§10.3);
  - section 4, list and reuse (§8, as a subsection every Wave 5 connector cites);
  - section 4.2, `readFile` / `file()`;
  - section 9, decisions for §16 D5 and D11.
- Modify `docs/shared/template-format.md`: the first-release row.
- Create:
  - `docs/shared/presets/wordpress.json`: one variant, `post`, for any post type, with `requires: ["modified_gmt", "link"]` so it doesn't match other JSON Lines feeds; roles title, slug, content, excerpt, featured image and published date, with their `wordpress` targets; taxonomy roles categories and tags. No children.
  - `docs/shared/fixtures/connectors/wordpress/<case>/exchange.json` + `expected.jsonl` | `expected.json`;
  - `connectors/wxr/<case>.xml` + `<case>.jsonl` (+ `<case>.config.json`);
  - `connectors/mirror/<case>/` (`previous.jsonl`, `listing.json`, `fetched.jsonl`, `expected.jsonl`, optional `hints.json`): the list-and-reuse cases shared by Tasks 9, 13, 15, 16, 18, 19, 22 and 25;
  - `connectors/html-entities.json` (the title decoder's cases).
- Modify:
  - `docs/shared/presets/README.md`: the table row for `wordpress.json`;
  - `docs/shared/fixtures/README.md`;
  - `packages/emdash/scripts/shared-fixtures.mjs`: `--check` requires each WXR case's `.jsonl` and each mirror case's four files. Presets are already checked.

**Interfaces:**
- Produces:
  - **`wordpress` cases:**
    - `discover-link-header`, `discover-fallback-wp-json`, `discover-rest-route`, `no-rest-api`;
    - `posts-basic`, `pages`, `custom-type`, `paging-total-pages`, `total-changed-restart`, `total-changed-twice`;
    - `with-app-password-raw-title`, `without-password-entities`, `drafts-need-password`, `status-param-refused`;
    - `terms-by-taxonomy-not-index` (a site whose `wp:term[0]` is a custom taxonomy), `custom-taxonomy`, `featured-image`, `no-featured-image`, `meta-show-in-rest`;
    - `author-embed`, `date-gmt-null-for-draft`, `name-collision`;
    - `incremental-reuse`, `incremental-new-and-gone`, `incremental-within-minute`, `full-refresh-due`, `unchanged`;
    - `auth-401-header-dropped`, `rest-no-route`, `redirect-to-www`, `server-error-retry`, `guard-refusal`, `picker-post-types`.
  - **`wxr` cases:**
    - `wxr-1.2-posts`, `wxr-1.1`, `wxr-1.0`, `pages-and-custom-type`, `statuses-filter`;
    - `featured-from-thumbnail-id`, `thumbnail-id-missing-attachment`, `terms-domains`, `custom-domain`;
    - `meta-named-only`, `meta-serialised-array`, `meta-serialised-object-kept-as-string`;
    - `comments-approved-only`, `comments-no-email-or-ip`, `zero-dates-null`, `entities-and-cdata`;
    - `not-wxr`, `external-entity-refused`, `no-items-of-type`.
  - **`mirror` cases:**
    - `first-fetch`, `nothing-changed`, `one-changed`, `one-new`, `one-gone`, `within-minute-refetched`;
    - `full-due-24h`, `config-changed`, `force`, `order-by-id`;
    - `hints-merge`, `hint-gone-upstream`, `hint-only-skips-listing`, `overflow-full` (all used by Train 5D).

- [ ] **Step 1:** Write the contract text from §5, §8 and §10.3. Re-read the REST handbook pages for posts, types, taxonomies and application passwords, and note any difference in the PR.
- [ ] **Step 2:** Write the preset file. Run `--check` and expect its preset rules to pass.
- [ ] **Step 3:** Write the WXR fixtures.
  - Export the `1.2` cases from a local wp-env with seeded content, then hand-trim them.
  - Write the `1.0` and `1.1` cases by hand from those versions' namespaces.
  - `external-entity-refused` holds a DOCTYPE with an external entity, and expects `BAD_CONFIG` with no file read.
- [ ] **Step 4:** Write the REST exchanges from the handbook's response shapes (`_embedded`, `X-WP-Total`, `X-WP-TotalPages`, `Link`), and the mirror cases.
- [ ] **Step 5:** Add the `--check` rules and run them. Expected: exit 0; exit 1 with a case's `.jsonl` deleted.
- [ ] **Step 6:** Commit on `wave-5-wordpress-contract`; PR "Add the WordPress source, list and reuse, and provider file fields to the shared contract".

---

### Task 8: EmDash core: the provider file field

**Files:**
- Modify:
  - `packages/emdash/src/sources/provider.ts`: `type: "file"`, `accept`; `ProviderFetchInput.readFile`;
  - `packages/emdash/src/plugin/sources.ts`: stores `{ uploadId, name, bytes, sha256 }`; deletes the old upload on replace and on source delete;
  - `packages/emdash/src/plugin/retention.ts`: the keep set includes uploads named by sources;
  - `packages/emdash/src/admin/home/sources/ProviderFields.tsx`: the file input, the staged upload, the name and size shown, Replace.
- Test: `packages/emdash/tests/unit/source-provider.test.ts`, `tests/unit/sources.test.ts`, `tests/unit/retention.test.ts`, `tests/admin/sources.test.tsx`.

**Interfaces:**
- Consumes: Task 7.
- Produces:

```ts
// ProviderFormField.type gains "file"; ProviderFormField gains accept?: readonly string[]   // 1-10 extensions like ".xml"
export interface ProviderFileValue { uploadId: string; name: string; bytes: number; sha256: string }
// ProviderFetchInput gains readFile(field: string): Promise<ReadableStream<Uint8Array> | null>   // callable more than once
```

- [ ] **Step 1: Write the failing tests**

```ts
it("refuses a file field without accept, or with an entry that isn't an extension", () => {
  expect(() => registerProvider(withField({ type: "file", accept: ["xml"] }))).toThrow(/accept/);
});
it("stores the staged upload's id, name, bytes and sha256 under the field", async () => {
  expect((await getSource(id)).config.file).toEqual({ uploadId: "u1", name: "export.xml", bytes: 2048, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
});
it("readFile answers the same bytes twice, and null for a field that isn't set", async () => {
  expect(await text(await input.readFile("file"))).toBe(await text(await input.readFile("file")));
  expect(await input.readFile("other")).toBeNull();
});
it("retention keeps an upload a source names and deletes it once replaced", async () => {
  await replaceFile(id, "u2"); await sweep();
  expect(await storage.has("u1")).toBe(false);
  expect(await storage.has("u2")).toBe(true);
});
it("deleting the source deletes its file", async () => { await deleteSource(id); expect(await storage.has("u2")).toBe(false); });
it("the dialog uploads a file, shows its name and size, and offers Replace", async () => { /* admin */ });
```

- [ ] **Step 2:** Run the four test files. Expected: FAIL.
- [ ] **Step 3:** Implement as §10.3, through the same staged-upload path the wizard uses. The upload limit is the site's `maxSourceBytes`.
- [ ] **Step 4:** Run the plugin DoD and `pnpm test:integration -- sources`. Expected: PASS.
- [ ] **Step 5:** Commit on `provider-file-field`; PR "Let a source provider take an uploaded file".

---

### Task 9: Pro connectors: list and reuse, and the `wordpress` REST mode

**Files:**
- Create: `packages/connectors/src/api/mirror.ts`, `src/api/wordpress/rest.ts` (with `discoverRestRoot`, also used by Task 16), `wordpress/entities.ts` (the title decoder), `wordpress/records.ts` (the shared record shape), `wordpress/connector.ts`, `wordpress/index.ts`.
- Modify:
  - `packages/connectors/src/config.ts`: `ApiConnectorKind` gains `"wordpress"`; `ConnectorFetchInput.readFile?`;
  - `src/api/index.ts`;
  - `packages/connectors/test/servers/api/compose.yaml`: `wordpress` and `mariadb` by digest, `127.0.0.1:9401`, with `WORDPRESS_CONFIG_EXTRA: define('WP_ENVIRONMENT_TYPE', 'local');` so application passwords work over `http`;
  - `test/servers/api/seed-wordpress.sh` (WP-CLI: two post types, terms, a featured image, an application password, a draft, a custom taxonomy registered before `category`).
- Test: `packages/connectors/test/unit/mirror.test.ts`, `wordpress-rest.test.ts`, `wordpress-entities.test.ts`, `test/docker/wordpress.test.ts`.

**Interfaces:**
- Consumes: Task 7 (fixtures); W3 Task 4 (`openClient`, `GuardedFetch`, `replay`); W1 Task 8 (`jsonlRecords`).
- Produces:

```ts
// mirror.ts
export const MIRROR_FULL_EVERY_MS = 86_400_000;
export const HINT_ONLY_MAX = 250;
export interface ListedItem { id: string; modified: string }
export interface MirrorState { startedAt: number; fullAt: number; configHash: string; count: number; inboxMark: number }
export interface MirrorPlan { full: boolean; fetch: string[]; reuse: string[]; gone: string[]; hintOnly: boolean }
export function planMirror(input: { listing: readonly ListedItem[] | null; previous: ReadonlyMap<string, { modified: string }> | null; state?: MirrorState; configHash: string; force: boolean; now: number; hints?: readonly string[]; hintCount?: number; overflow?: boolean }): MirrorPlan;
export function readPreviousLines(stream: ReadableStream<Uint8Array> | null, idKey: string, modifiedKey: string): Promise<Map<string, { modified: string; line: string }>>;
export function writeMirror(order: readonly string[], fresh: ReadonlyMap<string, string>, reused: ReadonlyMap<string, string>): ReadableStream<Uint8Array>;
// wordpress
export const wordpress: Connector;   // kind "wordpress", totalMs 240_000
export function discoverRestRoot(site: string, fetch: GuardedFetch): Promise<string>;
export function decodeEntities(text: string): string;
export function listPostTypes(input: { config: Record<string, unknown>; secrets: Record<string, string>; fetch: GuardedFetch; now: () => number }): Promise<PickerAnswer>;
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const name of mirrorCases) it(`plans and writes mirror/${name}`, async () => {
  expect(await text(writeMirror(...planned(name)))).toBe(await fixture(`mirror/${name}/expected.jsonl`));
});
it("reuse equals a full fetch when nothing changed", async () => {
  expect(await secondRunBytes()).toEqual(await forcedFullBytes());
});
for (const c of entityCases) it(`decodes ${c.name}`, () => { expect(decodeEntities(c.input)).toBe(c.output); });
for (const name of wordpressCases) it(`replays wordpress/${name}`, async () => { /* as W3 Task 5 */ });
it("matches embedded terms by taxonomy, never by position", async () => {
  expect((await first("terms-by-taxonomy-not-index")).categories).toEqual(["News"]);
});
it("X-WP-Total changing mid-fetch restarts once, then fails CONNECT_FAILED", async () => {
  await expect(replay("total-changed-twice")).rejects.toMatchObject({ code: "CONNECT_FAILED" });
});
// docker (WordPress on 127.0.0.1:9401, plain fetch as guardedFetch)
it("reads posts with raw titles using the application password", async () => { /* … */ });
it("a second fetch after editing one post fetches only that post", async () => {
  expect(requestLog.filter((r) => r.includes("include="))).toEqual([expect.stringContaining(`include=${editedId}`)]);
});
it("reads a custom post type and its taxonomy", async () => { /* … */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/connectors test`. Expected: FAIL.
- [ ] **Step 3:** Implement as §5.1-5.3 and §8. Pin the WordPress and MariaDB images by digest, each published at least 14 days before the pin date. Record the dates in `compose.yaml` comments.
- [ ] **Step 4:** Run the tests, `test:docker:api` and the DoD. Expected: PASS, every `wordpress` and `mirror` fixture.
- [ ] **Step 5:** Commit on `wordpress-rest-connector`; PR "Add the WordPress REST source and incremental list-and-reuse".

---

### Task 10: Pro connectors: the `wordpress` WXR mode

**Files:**
- Create: `packages/connectors/src/api/wordpress/wxr.ts`, a streaming reader:
  - a small tokenizer over the UTF-8 stream, with no DOM;
  - a DOCTYPE with an internal subset or an external entity is refused.
- Modify: `packages/connectors/src/api/wordpress/connector.ts` (`mode: "wxr"`, `file` from `input.readFile`).
- Test: `packages/connectors/test/unit/wordpress-wxr.test.ts`, `test/unit/wordpress-wxr-memory.test.ts`.

**Interfaces:**
- Consumes: Task 9 (`records.ts`, `wordpress`); Task 7 (WXR fixtures).
- Produces:

```ts
export interface WxrOptions { postType: string; statuses: readonly string[]; meta: readonly string[]; comments: boolean }
export function wxrRecords(open: () => Promise<ReadableStream<Uint8Array>>, options: WxrOptions): AsyncIterable<Record<string, unknown>>; // two passes: attachments, then items
export function wxrPostTypes(stream: ReadableStream<Uint8Array>): Promise<string[]>;
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const c of wxrCases) it(`reads wxr/${c.name}`, async () => { /* → <case>.jsonl byte for byte, or the expected error */ });
it("refuses an external entity without reading further", async () => {
  await expect(read("external-entity-refused")).rejects.toMatchObject({ code: "BAD_CONFIG" });
  expect(open).toHaveBeenCalledTimes(1);
});
it("never outputs a comment's email, URL or IP", async () => {
  expect(await text(read("comments-no-email-or-ip"))).not.toMatch(/@example\.com|https?:\/\/commenter|192\.0\.2\./);
});
it("keeps memory flat on a 50 MiB generated export", async () => { expect(heapDeltaMiB).toBeLessThan(32); });
it("is unchanged when the file's sha256 matches previous.state", async () => { expect(result.unchanged).toBe(true); });
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as §5.4. The attachment map needs the whole file before items are written, so the reader makes two passes over `readFile`, which re-opens the upload. It never holds the file in memory. WXR from a URL is later (§18).
- [ ] **Step 4:** Run the tests and the DoD. In the plugin repo with the build linked into `sites/dev-cf`, run `pnpm test:cf` with the 50 MiB case, and record its CPU time and peak memory in the PR (§12.1). Expected: PASS.
- [ ] **Step 5:** Commit on `wxr-reader`; PR "Read WordPress export files as a source".

---

### Task 11: EmDash Pro: the WordPress source and its preset

**Files:**
- Modify:
  - `packages/emdash-pro/src/index.ts`, `src/index.workerd.ts`: `wordpress` in `apiConnectors`;
  - `src/forms.ts`: the `wordpress` form, with:
    - the static `mode` choice;
    - `postType` from `pro/wordpress/post-types` with `allowOther`;
    - `statuses`, `user` and `appPassword`, `meta`, `comments`;
    - `file` (`accept: [".xml"]`);
    - the help of §5 (including the application-password note on https, `local` sites and TLS-ending proxies);
    - `format: "jsonl"`, and `suggest: { key: "_id", html: ["content", "excerpt"] }`;
  - `src/providers.ts`: `readFile`, `guardedFetch`, `readPrevious`, `totalMs`;
  - `src/pickers.ts`;
  - `src/presets/wordpress.json` (a byte-for-byte copy of `docs/shared/presets/wordpress.json`), `src/presets/SOURCE`;
  - `src/extensions.ts`: presets;
  - `README.md`, `CHANGELOG.md`.
- Test: `packages/emdash-pro/test/providers.test.ts`, `test/forms.test.ts`, `test/pickers.test.ts`, `test/presets.test.ts` (the existing copy test, now covering `wordpress.json`).

**Interfaces:**
- Consumes: Task 8 (`readFile`, file fields); Tasks 9-10 (`wordpress`, `listPostTypes`, `wxrPostTypes`); Task 7 (the preset); W1 Task 11 (`pickerRoutes`, the gate); the preset mechanism (emdash PR #176).
- Produces: `pro/wordpress/post-types` (rest: from the site; wxr: from the uploaded file); the preset.

- [ ] **Step 1: Write the failing tests**

```ts
it("the Workers entry registers wordpress", () => { expect(workerdConnectors).toContain("wordpress"); });
it("passes readFile for wxr and the core's guarded fetch for rest", async () => { /* spies */ });
it("post-types lists the site's REST types, and the file's types in wxr mode", async () => { /* replay picker-post-types; wxr fixture */ });
it("the preset copy equals the shared file byte for byte", async () => {
  expect(await bytes("src/presets/wordpress.json")).toEqual(await sharedBytes("presets/wordpress.json"));
});
it("the preset maps keys the wordpress output has", () => { /* every role's from is a key of expected.jsonl */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL.
- [ ] **Step 3:** Implement against the local core build.
- [ ] **Step 4:** Run the Pro DoD. Then run `pnpm test:cf` with the build linked: a REST fetch from the Workers dev site against the WordPress container, and a WXR upload import. Walk through the preset in the dev site. Expected: PASS.
- [ ] **Step 5:** Commit on `emdash-pro-wordpress`; PR "Offer the WordPress source in Flux Importer Pro for EmDash".

---

### Task 12: WordPress free: the provider file field

**Files (WordPress free repo):**
- Modify:
  - `src/Sources/Provider/ProviderForm.php`: `file`, `accept`;
  - `src/Sources/Provider/FetchStepInput.php`: `file()`;
  - `src/Sources/Provider/FetchRunner.php`;
  - the sources REST endpoint: a file upload into the plugin's protected uploads folder (`index.php` and deny rules, as staged files have);
  - retention;
  - `assets/admin/js/imports/home/sources/ProviderFields.jsx`.
- Test: `tests/Unit/Sources/Provider/ProviderFormTest.php`, `tests/Unit/Sources/Provider/FetchRunnerTest.php`, `tests/WordPress/Sources/ProviderFileTest.php`, `assets/admin/js/imports/home/sources/__tests__/ProviderFields.test.jsx`.

**Interfaces:**
- Consumes: Task 7.
- Produces:
  - the form field `type: "file"` with `accept`;
  - the stored value `{uploadId, name, bytes, sha256}`;
  - `FetchStepInput::file(string $field): ?string`.

- [ ] **Step 1: Write the failing tests:** the twins of Task 8's, each with its assertion, plus "the stored file isn't reachable by URL": an HTTP request to its path gets 403 or 404.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. The limit is `wp_max_upload_size()`. Only `manage_options` with the REST nonce may upload.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `provider-file-field`; PR "Let a source provider take an uploaded file".

---

### Task 13: WordPress Pro: the WordPress source (REST and WXR)

**Files (WordPress Pro repo):**
- Create:
  - `src/Connectors/Api/Mirror.php`;
  - `src/Connectors/WordPress/WpRestClient.php` (with `discoverRestRoot`, also used by Task 19), `Entities.php`, `WxrReader.php` (XMLReader, `LIBXML_NONET`, no `LIBXML_NOENT`, DOCTYPE refused), `WordPressRecords.php`, `WordPressProvider.php` (`DeclaresLimits` 240), `WordPressStep.php`, `WordPressPickers.php`;
  - `presets/wordpress.json` (byte-for-byte copy), `presets/SOURCE`.
- Modify: `src/Plugin.php` (registration behind the gate; the version gate on the free `file` field), the readme (the application-password note), `tests/Fixtures/shared/`.
- Test:
  - `tests/Unit/Connectors/Api/MirrorTest.php`;
  - `tests/Unit/Connectors/WordPress/EntitiesTest.php`;
  - `WpRestProviderTest.php` (every `wordpress` fixture, in steps of a 5 s budget);
  - `WxrReaderTest.php` (every `wxr` fixture);
  - `tests/Unit/Presets/PresetCopyTest.php` (existing, now covering `wordpress.json`);
  - `tests/Integration/WordPressSourceTest.php` (skips without `FLUX_TEST_WP_URL`).

**Interfaces:**
- Consumes: Task 12 (`file()`); W3 (`previousFile`, `GuardedHttp`, `DeclaresLimits`); W1 Task 15 (`JsonlWriter`); Task 7's fixtures and preset.
- Produces:
  - `WordPressProvider` (kind `wordpress`);
  - REST `flux-importer-pro/v1/wordpress/post-types`;
  - `Mirror::plan(array $input): array` and `Mirror::write(...)`, the twins of Task 9's;
  - `WpRestClient::discoverRestRoot(string $site): string`.

- [ ] **Step 1: Write the failing tests:**
  - every `mirror`, `wordpress`, `wxr` and `html-entities` case;
  - "the listing page, the changed-ID queue and the WXR item index survive a step boundary";
  - "a WXR step re-opens XMLReader and resumes at the next item";
  - "older free plugin: no wordpress provider, and the notice names the update";
  - against the Pro repo's WordPress container: "reads posts", "one edit fetches one post".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §5, §8 and §12.2.
- [ ] **Step 4:** Start the container with the Pro repo's `pnpm --filter @fluximporter/connectors servers:api:up`. Run the WordPress DoD with `FLUX_TEST_WP_URL=http://<docker bridge gateway>:9401`, then stop it. Expected: PASS.
- [ ] **Step 5:** Commit on `wordpress-source`; PR "Offer the WordPress source in Flux Importer Pro for WordPress".

---

## Train 5C: Shopify and WooCommerce

### Task 14: Shared contract: Shopify and WooCommerce

**Files (plugin repo):**
- Modify `docs/shared/connectors.md`:
  - section 1, the `shopify` and `woocommerce` rows;
  - section 2.15, Shopify (§6 word for word);
  - section 2.16, WooCommerce (§7);
  - section 3.3, the variant child arrays and the 1,000-children limit;
  - section 9, decisions for §16 D4, D7 and D8.
- Modify `docs/shared/template-format.md`: §13's example list gains variants; the first-release row.
- Create:
  - `docs/shared/presets/shopify.json`: variants `products` (`requires: ["variants"]`) and `articles` (`requires: ["blog"]`), with no children;
  - `docs/shared/presets/woocommerce.json`: the variant `products` (`requires: ["permalink", "stock_status"]`), with no children;
  - `docs/shared/fixtures/connectors/shopify/<case>/`, `connectors/woocommerce/<case>/`.
- Modify: `docs/shared/presets/README.md` (the two rows).

**Files (WordPress Pro repo), a second PR in this task:**
- Create:
  - `tests/plugins/woocommerce-<version>.zip` (test-only, published at least 14 days before the pin date), with `tests/plugins/SHA256SUMS`;
  - `tests/bin/seed-woocommerce.sh` (WP-CLI: simple and variable products, variations, categories, a Read key, and a webhook pointing at the test site);
  - `tests/Unit/TestPluginsChecksumTest.php` ("the zip's checksum matches SHA256SUMS").
- Modify: `.wp-env.json` (the zip, for the test environment only).

**Interfaces:**
- Produces:
  - wp-env with the pinned WooCommerce, seeded, used by Tasks 16, 19, 23 and 25.
  - `SHOPIFY_API_VERSION`, fixed in this task from Shopify's versioning page on the day (§14 F12).
  - **`shopify` cases:**
    - `token-auth`, `client-credentials-auth`, `code-auth`, `version-fallforward-warning`;
    - `products-basic`, `products-paging`, `variants-over-50-followup`, `images-over-10-followup`, `variants-over-1000-refused`;
    - `metafields`, `inventory-forces-full`, `collections`, `collections-products-over-250`, `articles`, `pages`;
    - `status-filter`, `incremental-reuse`, `incremental-nodes-batches`, `unchanged`;
    - `cost-wait` (`currentlyAvailable` under the next cost), `throttled-then-ok`, `throttled-exhausted`;
    - `access-denied-scope`, `unauthorized`, `frozen-402`, `locked-423`, `shop-404`, `errors-beside-data`, `repeat-cursor`;
    - `custom-domain-refused`, `media-identity`.
  - **`woocommerce` cases:**
    - `products-basic`, `paging`, `variable-with-variations`, `variations-paging`, `variations-off`;
    - `categories`, `status-filter`, `meta-named`, `images-and-featured`;
    - `incremental-reuse`, `incremental-variations-refetched`, `unchanged`, `total-changed-restart`;
    - `key-in-query`, `cannot-view-401`, `auth-error-401`, `no-route-404`, `rate-limited-429`, `http-refused`, `timeout-progress`.
  - Each case's `requests[].body` pins the exact GraphQL document and variables. Each Shopify response carries `extensions.cost`.

- [ ] **Step 1:** Read Shopify's versioning page and set `SHOPIFY_API_VERSION` to the newest stable version. Confirm the scope names for articles and pages in that version, and record both in the PR.
- [ ] **Step 2:** Write the two preset files and run `--check`.
- [ ] **Step 3:** Write the Shopify exchanges from the GraphQL Admin reference for that version. Choose the page sizes so each recorded `requestedQueryCost` is at most 1,000.
- [ ] **Step 4:** In the WordPress Pro repo, pin the WooCommerce zip by version and checksum, add the seed and the checksum test, and open PR "Add a test-only WooCommerce for wp-env" on branch `wp-env-woocommerce`. Then write the WooCommerce exchanges from the REST docs, and confirm their shapes against that wp-env: run the requests once, compare by hand, and fix the fixtures (no live account).
- [ ] **Step 5:** Run `--check`. Expected: exit 0.
- [ ] **Step 6:** Commit on `wave-5-commerce-contract`; PR "Add Shopify and WooCommerce to the shared contract".

---

### Task 15: Pro connectors: Shopify

**Files:**
- Create: `packages/connectors/src/api/shopify/queries.ts` (the documents per resource, the listing and `nodes(ids:)` queries), `shopify/throttle.ts`, `shopify/records.ts`, `shopify/connector.ts`, `shopify/index.ts`.
- Modify: `packages/connectors/src/config.ts` (`"shopify"`), `src/api/index.ts`.
- Test: `packages/connectors/test/unit/shopify.test.ts`, `test/unit/shopify-throttle.test.ts`.

**Interfaces:**
- Consumes: Task 14 (fixtures, `SHOPIFY_API_VERSION`); Task 3 (`TokenSource`, `SHOP_DOMAIN`); Task 9 (`planMirror`, `writeMirror`); W3 Task 6 (the GraphQL client's cursor rules).
- Produces:

```ts
export const SHOPIFY_API_VERSION: string;
export const SHOPIFY_TOTAL_MS = 240_000;
export const shopify: Connector;
export function waitForCost(status: { currentlyAvailable: number; restoreRate: number }, nextCost: number): number; // ms
export function shopifyFetchIds(input: { config: Record<string, unknown>; ids: readonly string[]; token: () => Promise<string>; fetch?: typeof fetch; now: () => number }): Promise<Map<string, Record<string, unknown> | null>>; // for push hints (Task 22)
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const name of shopifyCases) it(`replays shopify/${name}`, async () => { /* as W3 Task 5 */ });
it("waits (cost - available) / restoreRate before an expensive query", () => { expect(waitForCost({ currentlyAvailable: 100, restoreRate: 50 }, 600)).toBe(10_000); });
it("refuses a custom domain and names the myshopify address", () => {
  expect(() => validate({ shop: "shop.example.com" })).toThrow(expect.objectContaining({ code: "BAD_CONFIG", message: expect.stringContaining("myshopify.com") }));
});
it("keys media by GID, not by the versioned CDN URL", async () => {
  expect((await first("media-identity")).featuredImage.id).toMatch(/^shopify:demo\.myshopify\.com:media:gid:\/\/shopify\/MediaImage\/\d+$/);
});
it("adds a warning, not a failure, when Shopify answers another API version", async () => { /* … */ });
it("with inventory every fetch is full", async () => { expect(plan.full).toBe(true); });
it("a product with more than 1,000 variants fails as too_many_children says", async () => { /* variants-over-1000-refused */ });
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as §6. Auth is `X-Shopify-Access-Token`: the `token` secret, or `input.tokens.credential.get()`. After a `401` it calls `invalidate()` once.
- [ ] **Step 4:** Run the tests and the DoD. Record each resource's `requestedQueryCost` and the 1,000-product first-fetch estimate (§6.5) in the PR. Expected: PASS, every Shopify fixture.
- [ ] **Step 5:** Commit on `shopify-connector`; PR "Add the Shopify connector".

---

### Task 16: Pro connectors: WooCommerce

**Files:**
- Create: `packages/connectors/src/api/woocommerce.ts`.
- Modify:
  - `packages/connectors/src/config.ts` (`"woocommerce"`), `src/api/index.ts`;
  - `packages/connectors/test/docker/README.md`: how to reach Task 14's wp-env through `FLUX_TEST_WOO_URL`.
- Test: `packages/connectors/test/unit/woocommerce.test.ts`, `test/docker/woocommerce.test.ts` (skips without `FLUX_TEST_WOO_URL`).

**Interfaces:**
- Consumes: Task 14 (fixtures, and the seeded wp-env in WordPress Pro); Task 9 (`discoverRestRoot`, `planMirror`, `writeMirror`); W3 Task 4 (`openClient`).
- Produces:

```ts
export const WOO_TOTAL_MS = 240_000;
export const woocommerce: Connector;
export function wooFetchIds(input: { config: Record<string, unknown>; secrets: Record<string, string>; ids: readonly number[]; fetch: GuardedFetch; now: () => number }): Promise<Map<number, Record<string, unknown> | null>>; // for push hints (Task 22)
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const name of wooCases) it(`replays woocommerce/${name}`, async () => { /* … */ });
it("refuses http outside development", () => { expect(() => validate({ store: "http://shop.test" }, { dev: false })).toThrow(expect.objectContaining({ code: "BAD_CONFIG" })); });
it("reports how far variations got when 240 s run out", async () => {
  await expect(replay("timeout-progress")).rejects.toMatchObject({ code: "TIMEOUT", message: expect.stringContaining("412 of 950") });
});
it("sends the key in the query only with keyInQuery", async () => { /* … */ });
// docker (wp-env with the pinned WooCommerce)
it("reads a variable product with its variations", async () => { /* … */ });
it("records whether a variation edit moves the parent's date_modified", async () => {
  /* writes the observation to the test log, for §14 F8 */
});
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as §7.
- [ ] **Step 4:** Run the tests, the Docker test with Task 14's wp-env up (from the WordPress Pro repo), and the DoD. Record F8's observation in the PR. (Task 20 records the `parent_id` delivery.) Expected: PASS.
- [ ] **Step 5:** Commit on `woocommerce-connector`; PR "Add the WooCommerce connector".

---

### Task 17: EmDash Pro: Shopify and WooCommerce, and their presets

**Files:**
- Modify:
  - `packages/emdash-pro/src/index.ts`, `src/index.workerd.ts`;
  - `src/forms.ts`:
    - the `shopify` form: static `auth` and `resource` choices, `shop`, then `token` or `credential` (`type: "credential"`, the kind per `auth`, `profile: "shopify"`), `status`, `metafields`, `inventory`;
    - the `woocommerce` form;
    - both with `format: "jsonl"` and `suggest: { key: "_id", html: [...] }`;
  - `src/providers.ts`;
  - `src/presets/shopify.json`, `src/presets/woocommerce.json` (byte-for-byte copies), `src/presets/SOURCE`, `src/extensions.ts`;
  - `README.md`, `CHANGELOG.md` (the children map as a manual step, D11).
- Test:
  - `packages/emdash-pro/test/providers.test.ts`, `test/forms.test.ts`, `test/presets.test.ts`;
  - `test/integration/children.test.ts` (variants mapped by hand through Wave 4's child engine).

**Interfaces:**
- Consumes: Task 4 (the protocol, `fixedScope` for Shopify); Task 11 (the preset copy test); Tasks 15-16; Task 14 (the presets); Wave 4 Tasks 41-42 (child records on EmDash).
- Produces: the two preset copies, registered.

- [ ] **Step 1: Write the failing tests**

```ts
it("the Workers entry registers shopify and woocommerce", () => { expect(workerdConnectors).toEqual(expect.arrayContaining(["shopify", "woocommerce"])); });
it("a Shopify source with authorization-code gets the credential's token source", async () => { expect(connectorInput.tokens.credential).toBe(tokens.credential); });
it("the Shopify sign-in asks exactly read_products and read_content", () => { expect(protocol.fixedScope("shopify")).toBe("read_products,read_content"); });
it("the preset copies equal the shared files byte for byte", async () => { /* … */ });
it("a template with a children map imports variants as children linked to their product", async () => { /* integration through the core's child engine */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL.
- [ ] **Step 3:** Implement against the local core build.
- [ ] **Step 4:** Run the Pro DoD and `pnpm test:cf`:
  - a WooCommerce import from the dev site against wp-env;
  - a Shopify fetch, which the `test:cf` harness's own worker replays by wrapping `fetch`, as W3's cf tests do. Nothing in the shipped package reads a replay switch.

  Expected: PASS.
- [ ] **Step 5:** Commit on `emdash-pro-commerce`; PR "Offer Shopify and WooCommerce sources in Flux Importer Pro for EmDash".

---

### Task 18: WordPress Pro: Shopify

**Files (WordPress Pro repo):**
- Create: `src/Connectors/Shopify/ShopifyQueries.php`, `ShopifyThrottle.php`, `ShopifyRecords.php`, `ShopifyClient.php` (over `GraphQlClient`), `ShopifyProvider.php` (`DeclaresLimits` 240), `ShopifyStep.php`, `presets/shopify.json` (copy).
- Modify: `src/OAuth/Profiles.php` (Shopify scopes), `src/Plugin.php` (registration; version gate), the readme, `tests/Fixtures/shared/`, `presets/SOURCE`.
- Test: `tests/Unit/Connectors/Shopify/ShopifyProviderTest.php` (every Shopify fixture, in steps), `ShopifyThrottleTest.php`, `tests/WordPress/Connectors/ShopifyChildrenTest.php`.

**Interfaces:**
- Consumes: Task 6 (the protocol); Task 5 (`FetchStepInput::tokens()`, the `credential` field); Task 13 (`Mirror`, the preset copy test); Task 14; W3 (`GraphQlClient`); Wave 4 WP Task 34 (children).
- Produces: `ShopifyProvider` (kind `shopify`); `ShopifyClient::fetchIds(array $ids): array` (for Task 25).

- [ ] **Step 1: Write the failing tests:**
  - every fixture through steps;
  - "a cost wait crosses steps through retryAt";
  - "the follow-up queue for long variant lists survives a step boundary";
  - "variants import as child posts linked to their product, with the children map set by hand";
  - the preset copy test.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §6 and §12.2.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `shopify-source`; PR "Offer the Shopify source in Flux Importer Pro for WordPress".

---

### Task 19: WordPress Pro: WooCommerce

**Files:**
- Create: `src/Connectors/WooCommerce/WooClient.php`, `WooProvider.php` (`DeclaresLimits` 240), `WooStep.php`, `presets/woocommerce.json` (copy).
- Modify: `src/Plugin.php`, the readme, `presets/SOURCE`.
- Test: `tests/Unit/Connectors/WooCommerce/WooProviderTest.php` (every WooCommerce fixture, in steps), `tests/WordPress/Connectors/WooCommerceLiveTest.php` (wp-env with WooCommerce seeded).

**Interfaces:**
- Consumes: Task 13 (`Mirror`, `WpRestClient::discoverRestRoot`, the preset copy test); Task 14 (fixtures, and the seeded wp-env); Wave 4 WP Task 34.
- Produces: `WooProvider` (kind `woocommerce`); `WooClient::fetchIds(array $ids): array` (for Task 25).

- [ ] **Step 1: Write the failing tests:**
  - every fixture through steps;
  - "the variation queue survives a step boundary";
  - against wp-env: "reads a variable product with variations", "a second fetch after one edit fetches one product".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §7.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `woocommerce-source`; PR "Offer the WooCommerce source in Flux Importer Pro for WordPress".

---

## Train 5D: Webhook push

### Task 20: Shared contract: push for Shopify and WooCommerce

**Files (plugin repo):**
- Modify `docs/shared/connectors.md`:
  - a new section 11, "Push" (§9 word for word: the receivers, the route steps, the headers, the answers, the inbox and draining);
  - sections 2.15 and 2.16, the push options for Shopify and WooCommerce (`push`, `webhookSecret`);
  - section 9, decision for §16 D2.
- Create:
  - `docs/shared/fixtures/push/signatures.json`;
  - `push/receive/<case>.json` (request → answer, inbox effect, meta effect, marks);
  - `push/hints/<case>.json` (topic and body → record IDs);
  - `push/inbox/<case>.json` (meta and rows before → after, for record and drain).

**Interfaces:**
- Produces:
  - **`signatures.json`:** `[{ receiver, name, secret, headers, body (base64), valid }]`.
    - Shopify: the documented example, a tampered body, the header name in another case.
    - WooCommerce: valid, tampered, the ping with no signature (valid as a ping only), the previous secret within 24 hours of a rotation (valid), and after them (invalid).
  - **Receive cases:**
    - `unknown-push-id-401`, `bad-signature-401`, `unverified-flood-1mib-valid-202`, `unverified-over-limit-over-1mib-401-no-hmac`;
    - `replayed-delivery-200-no-mark`, `shopify-stale-triggered-at-200`, `over-rate-existing-hint-no-overflow`;
    - `woo-previous-secret-within-24h-202`, `woo-previous-secret-after-24h-401`, `woo-previous-secret-revoked-401`;
    - `shopify-update-202`, `shopify-delete-without-gid-202`, `woo-ping-200`, `woo-update-202`, `woo-variation-update-202`;
    - `verified-over-rate-202-overflow`, `shopify-over-1mib-202-overflow`, `unreadable-body-202-overflow`;
    - `licence-lapsed-202-held-not-marked`, `licence-cache-missing-202-held`, `inbox-full-202-overflow`, `paused-schedule-not-marked`, `busy-run-deferred`.
  - **Hint cases:**
    - `shopify-products-update` (the GID from `admin_graphql_api_id`);
    - `shopify-products-delete-id-only` (`gid://shopify/Product/<id>`);
    - `shopify-collections-delete-id-only`;
    - `woo-product-updated`;
    - `woo-variation-updated-maps-to-parent`;
    - `woo-product-deleted`.
  - **Inbox cases:**
    - `record-new`, `record-pending-key-adds-nothing`, `record-after-read-appends`, `record-concurrent-same-id-coalesced-on-read`, `record-at-10000-sets-overflow`;
    - `drain-up-to-mark`, `drain-keeps-row-delivered-after-read`, `count-recomputed-after-drain`, `count-recomputed-after-crash-gap`;
    - `sweep-unread-sets-overflow`, `refused-fetch-drains-nothing`, `overflow-cleared-after-full`;
    - `no-hints-lists-and-reuses`, `one-hint-hint-only`;
    - `row-landing-after-begin-read-not-drained`, `crash-before-row-retry-not-swallowed`, `stale-inflight-dropped-after-60s`, `late-row-write-sets-overflow`;
    - `sweep-unread-means-above-committed-inbox-mark`, `rate-counter-counts-stored-hints-only`.

- [ ] **Step 1:** Write the contract text from §9 and §10.4. Re-read Shopify's webhook, `includeFields` and troubleshooting pages and WooCommerce's webhook page, and note any difference in the PR.
- [ ] **Step 2:** In Task 14's wp-env, save a variation of a variable product with a webhook pointing at a local capture server, and record whether WooCommerce's `product.updated` delivery carries the variation's `id` and `parent_id` (§14 F6). Write `woo-variation-updated-maps-to-parent` from that captured body, and record the observation in the PR. If no delivery fires for a variation save, write the case as "no hint" and say so in §9.1.
- [ ] **Step 3:** Write the other fixtures. Compute HMACs once with a throwaway script outside the repo.
- [ ] **Step 4:** Run `--check`. Expected: exit 0.
- [ ] **Step 5:** Commit on `wave-5-push-contract`; PR "Add push for Shopify and WooCommerce to the shared contract".

---

### Task 21: EmDash core: push, the inbox and source hooks

**Files:**
- Modify:
  - `packages/emdash/src/plugin/push-route.ts`: the handler (§9.3);
  - `packages/emdash/src/sources/provider.ts`: `PushReceiver`, `PushSecretRef`, `FluxImporterExtensions.pushReceivers`, `.licenceCached`, `.onSourceSaved`, `.onSourceDeleted`; `ProviderFetchInput.push`;
  - `packages/emdash/src/plugin/definition.ts`: the `pushHints` storage collection, append-only rows keyed `<sourceId>:<seq>` (indexes `sourceId`, `["sourceId", "seq"]`). The `pushId` lookup is the KV key `push:to:<pushId>`, written and cleared with `pushId`, so it needs no storage index;
  - `packages/emdash/src/plugin/sources.ts`:
    - on save, generates or clears `pushId` and the WooCommerce secret when the receiver's toggle field changes;
    - calls `onSourceSaved` and `onSourceDeleted`, whose errors become a source warning;
    - passes `push` into fetch;
    - drains at the start of the next fetch, up to the committed `inboxMark`;
  - `packages/emdash/src/plugin/schedules.ts`: `markDueSoon` (defers instead of refusing, F6); the end-of-run re-mark;
  - `packages/emdash/src/plugin/retention.ts`: deletes hint rows older than 7 days (setting `overflow` when any were unread, then recomputing `count`), stale pending markers, stale rate counters, and previous secrets (`<name>-previous` credentials) past 24 hours after `pushRotatedAt`;
  - `packages/emdash/src/admin/home/sources/`: the push section (the URL with a copy button, the WooCommerce secret shown once with Rotate and the note to paste it into WooCommerce, **Revoke the old secret now**, **Last delivery**).
- Create: `packages/emdash/src/plugin/push-inbox.ts`.
- Test:
  - `packages/emdash/tests/unit/push-route.test.ts`, `tests/unit/push-inbox.test.ts`, `tests/unit/schedules.test.ts`, `tests/unit/sources.test.ts`;
  - `tests/admin/push.test.tsx`;
  - `tests/integration/push.test.ts` (a fake receiver).

**Interfaces:**
- Consumes: Task 20; Task 2 (the route shell and its `401` body, `PUSH_HEADERS`); EmDash Pro track Task 33's trigger (`triggerSchedule`, the launch claim; `.superpowers/sdd/integrations/wave-4/emdash-pro-track-plan.md`).
- Produces:

```ts
export const PUSH_RATE_PER_MINUTE = 600, PUSH_UNVERIFIED_PER_MINUTE = 120, PUSH_ALWAYS_VERIFY_BYTES = 1_048_576;
export const PUSH_INFLIGHT_MAX_AGE_MS = 60_000, PUSH_ROW_WRITE_LIMIT_MS = 30_000;
export const PUSH_RECENT_IDS = 64, SHOPIFY_PUSH_MAX_AGE_MS = 18_000_000, PUSH_PREVIOUS_SECRET_MS = 86_400_000;
export const INBOX_MAX_ROWS = 10_000, INBOX_PAGE = 100, INBOX_MAX_AGE_MS = 604_800_000;
export type PushSecretRef = { credentialField: string; part: "clientSecret" } | { secretField: string } | { generated: true };   // generated: the current secret, and the previous one for 24 h
export interface PushReceiver {
  toggleField: string;                                         // the boolean form field that turns push on ("push")
  maxBytes: number;
  secretOf(config: Readonly<Record<string, unknown>>): PushSecretRef | null;
  deliveryId(headers: Readonly<Record<string, string>>): string | null;          // for the replay ring
  triggeredAt?(headers: Readonly<Record<string, string>>): number | null;        // Shopify: x-shopify-triggered-at
  verify(input: { body: Uint8Array; headers: Readonly<Record<string, string>>; secrets: readonly string[] }): Promise<"valid" | "invalid" | "ping">;
  hints(input: { body: Uint8Array; headers: Readonly<Record<string, string>>; config: Readonly<Record<string, unknown>> }): readonly string[] | "unreadable";
}
// FluxImporterExtensions gains:
//   pushReceivers?: Readonly<Record<string, PushReceiver>>
//   licenceCached?(context: ProviderContext): Promise<"active" | "inactive">   // reads the cached state from KV; never the network; lapsed or missing → "inactive"
//   onSourceSaved?(input: { source: { id: string; kind: string; config: Readonly<Record<string, unknown>> }; previous: Readonly<Record<string, unknown>> | null; pushUrl: string | null; tokens: Readonly<Record<string, TokenSource>>; context: ProviderContext }): Promise<void>
//   onSourceDeleted?(input: { source: { id: string; kind: string; config: Readonly<Record<string, unknown>> }; tokens: Readonly<Record<string, TokenSource>>; context: ProviderContext }): Promise<void>
// ProviderFetchInput gains push?: { url: string; count: number; overflow: boolean; seq: number; pages(): AsyncIterable<readonly string[]> }   // seq is the readMark from beginRead; pages go up to it, 100 IDs a page
export interface PushMeta { count: number; seq: number; readMark: number; inflight: readonly { seq: number; at: number }[]; overflow: boolean; overflowSeq: number; lastDeliveryAt: number | null; recent: readonly string[] }
export function recordHints(deps: InboxDeps, sourceId: string, ids: readonly string[], opts: { overRate: boolean; deliveryId: string | null }): Promise<"stored" | "pending" | "overflow">;
// per ID (§9.4): read the pending marker; pending (marker.seq > readMark) → nothing but `recent`;
// else reserve by compare-and-set (seq+1, count+1, inflight += {seq, at}), or overflow;
// write the row and the marker (skipped, with overflow, if more than 30 s passed since reserving);
// settle by compare-and-set (inflight -= seq), then add deliveryId to recent; the caller increments push:rate only for "stored"
export function beginRead(deps: InboxDeps, sourceId: string): Promise<{ readMark: number; count: number; overflow: boolean }>;
// compare-and-set: drop inflight entries older than 60 s; readMark = inflight.length ? min(inflight.seq) - 1 : seq
export function drainInbox(deps: InboxDeps, sourceId: string, mark: number, clearOverflow: boolean): Promise<void>;           // paged deletes of seq ≤ mark, then count recomputed by an indexed count
export function markDueSoon(deps: RunDeps, sourceId: string): Promise<number>;   // active schedules marked or deferred
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const c of receiveCases) it(`answers push/receive/${c.name}`, async () => {
  const res = await post(c.request);
  expect(res.status).toBe(c.status);
  expect(inbox.rows()).toEqual(c.rowsAfter);
  expect(inbox.meta()).toMatchObject(c.metaAfter);
});
for (const c of inboxCases) it(`applies push/inbox/${c.name}`, async () => { /* … */ });
it("an unknown push ID and a bad signature answer the same 401 body", async () => {
  expect(await (await post(unknown)).text()).toBe(await (await post(badSig)).text());
});
it("a valid small delivery during a flood of bad signatures still answers 202", async () => {
  for (let i = 0; i < 500; i++) await post(badSig);
  expect((await post(valid)).status).toBe(202);
  expect(inbox.meta().overflow).toBe(false);
});
it("past 120 failed verifications a minute, a valid 1 MiB body is still verified, and a body over 1 MiB answers 401 without an HMAC", async () => {
  for (let i = 0; i < 120; i++) await post(badSig);
  expect((await post(validOfBytes(1_048_576))).status).toBe(202);
  await post(badSigOfBytes(1_048_577));
  expect(receiver.verify).toHaveBeenCalledTimes(121);
});
it("the rate counter counts stored hints only", async () => {
  await post(valid); await post(validFor(1, { deliveryId: "again" }));   // second is pending
  expect(await kv.get(`push:rate:${id}:${minute}`)).toBe(1);
});
it("the 601st new hint in a minute answers 202 and sets overflow", async () => {
  for (let i = 0; i < 600; i++) await post(validFor(i));
  const res = await post(validFor(600));
  expect(res.status).toBe(202);
  expect(inbox.meta().overflow).toBe(true);
});
it("over the rate, a hint already pending adds nothing and never sets overflow", async () => {
  for (let i = 0; i < 600; i++) await post(validFor(i));
  await post(validFor(3, { deliveryId: "fresh" }));
  expect(inbox.meta().overflow).toBe(false);
});
it("a replayed delivery ID answers 200 and marks nothing", async () => {
  await post(valid); schedules.reset();
  const res = await post(valid);
  expect(res.status).toBe(200);
  expect(schedules.marked()).toEqual([]);
});
it("a Shopify delivery triggered more than 5 hours ago answers 200 and does nothing", async () => {
  const res = await post(shopifyValid({ triggeredAt: clock.now() - 18_000_001 }));
  expect(res.status).toBe(200);
  expect(inbox.rows()).toEqual([]);
});
it("the previous WooCommerce secret verifies for 24 hours after Rotate, then not", async () => {
  await rotate(sourceId);
  expect((await post(signedWithOld)).status).toBe(202);
  clock.advance(86_400_001);
  expect((await post(signedWithOld)).status).toBe(401);
});
it("Revoke the old secret now stops the previous secret at once", async () => {
  await rotate(sourceId); await revokePrevious(sourceId);
  expect((await post(signedWithOld)).status).toBe(401);
  expect(await credentials.has(`${secretName}-previous`)).toBe(false);
});
it("a delivery finds its source by one KV key read", async () => {
  await post(valid);
  expect(kv.calls("get").map((c) => c.key)).toContain(`push:to:${pushId}`);
});
it("a lapsed licence holds the hint, marks nothing, and answers 202", async () => {
  ext.licenceCached.mockResolvedValue("inactive");
  expect((await post(valid)).status).toBe(202);
  expect(inbox.rows()).toHaveLength(1);
  expect(schedules.marked()).toEqual([]);
});
it("makes no outbound request on any path", async () => {
  for (const c of receiveCases) await post(c.request);
  expect(globalFetch).not.toHaveBeenCalled();
});
it("a delivery makes no list and no query", async () => {
  await post(valid);
  expect(kv.calls("list")).toBe(0);
  expect(storage.calls("query")).toBe(0);
  expect(storage.calls("count")).toBe(0);
});
it("a drain never deletes a hint delivered after the read", async () => {
  await post(validFor(1)); const { readMark } = await beginRead(deps, id);
  await post(validFor(1, { deliveryId: "later" }));            // same record ID, after the read
  await drainInbox(deps, id, readMark, false);
  expect(inbox.rows().map((r) => r.recordId)).toEqual([recordIdOf(1)]);
});
it("a row landing after beginRead isn't drained", async () => {
  const delivery = post(validFor(1), { pauseAfterReserve: true });   // reserved, row not yet written
  const { readMark } = await beginRead(deps, id);
  expect(readMark).toBe(inbox.meta().seq - 1);                         // held below the in-flight seq
  await resume(delivery);
  await drainInbox(deps, id, readMark, false);
  expect(inbox.rows().map((r) => r.recordId)).toEqual([recordIdOf(1)]);
});
it("a crashed delivery's retry isn't swallowed by the replay ring", async () => {
  await post(validFor(1, { deliveryId: "d1" }), { crashAfterReserve: true });
  expect(inbox.meta().recent).not.toContain("d1");
  const retry = await post(validFor(1, { deliveryId: "d1" }));
  expect(retry.status).toBe(202);
  expect(inbox.rows()).toHaveLength(1);
});
it("beginRead drops in-flight entries older than 60 s as crashes", async () => {
  inbox.setMeta({ seq: 9, inflight: [{ seq: 7, at: clock.now() - 60_001 }] });
  expect((await beginRead(deps, id)).readMark).toBe(9);
});
it("a row write more than 30 s after its reservation is skipped and sets overflow", async () => {
  await post(validFor(1), { delayBeforeRowMs: 30_001 });
  expect(inbox.rows()).toEqual([]);
  expect(inbox.meta().overflow).toBe(true);
});
it("count is recomputed from storage after a drain, so a crash gap doesn't drift", async () => {
  inbox.setMeta({ count: 9_999 });                               // drifted
  await drainInbox(deps, id, 0, false);
  expect(inbox.meta().count).toBe(inbox.rows().length);
});
it("the sweep sets overflow when it deletes rows above the committed inboxMark, and recomputes count", async () => {
  await post(valid); await fetchFailedAfterBeginRead();             // readMark advanced, nothing committed
  clock.advance(604_800_001); await sweep();
  expect(inbox.meta()).toMatchObject({ overflow: true, count: 0 });
});
it("a delivery within 60 s of the last, or during a run, is deferred, not refused", async () => {
  await post(valid); await post(validFor(2));
  expect(schedules.dueAt(id)).toBe(lastTrigger + 60_000);
});
it("a hint delivered during a run re-marks the schedule when the run ends", async () => {
  await runStarted(); await post(valid); await runFinished();
  expect(schedules.marked()).toContain(scheduleId);
});
it("drains at the start of the next fetch only up to the committed inboxMark", async () => {
  await fetchCommitted({ inboxMark: 5 }); await post(validFor(6)); await nextFetchStarts();
  expect(inbox.rows().map((r) => r.seq)).toEqual([6]);
});
it("a refused fetch result drains nothing", async () => {
  await fetchRefused({ inboxMark: 5 }); await nextFetchStarts();
  expect(inbox.rows()).toHaveLength(5);
});
it("pages() yields 100 IDs at a time in seq order, up to the seq it started at", async () => { /* 250 rows → 100, 100, 50 */ });
it("turning push on generates a pushId and calls onSourceSaved with the push URL; deleting calls onSourceDeleted", async () => {
  expect(ext.onSourceSaved).toHaveBeenCalledWith(expect.objectContaining({ pushUrl: expect.stringMatching(/\/push\?to=[A-Za-z0-9_-]{22}$/) }));
});
it("an onSourceSaved failure saves the source and shows a warning", async () => { /* … */ });
it("a site without Pro answers 401 for any push ID", async () => { /* … */ });
```

- [ ] **Step 2:** Run the test files. Expected: FAIL.
- [ ] **Step 3:** Implement as §9.3, §9.4 and §10.4.
  - Check the storage query, count and cursor docs (F14) before writing the `pushHints` queries and the count recompute.
  - The secrets the core resolves go only to `verify`.
  - Rate counters are KV `push:rate:<sourceId>:<minute>` (new hints) and `push:unverified:<sourceId>:<minute>` (failed verifications), by `compareAndSet`.
  - Pending markers are KV `push:pending:<sourceId>:<sha256(recordId)>`; the replay ring and `inflight` live in the meta record. A delivery's ID enters `recent` only in the settling compare-and-set.
  - `push:to:<pushId>` is written and cleared in the same save that sets or clears `pushId`.
  - The previous WooCommerce secret is the credential `<name>-previous`, with `pushRotatedAt` on the source row.
- [ ] **Step 4:** Run the plugin DoD and `pnpm test:integration -- push`. Expected: PASS.
- [ ] **Step 5:** Commit on `push-route`; PR "Take webhook pushes for sources an extension handles".

---

### Task 22: Pro connectors: the push receivers and hint merging

**Files:**
- Create:
  - `packages/connectors/src/api/push/signatures.ts`;
  - `push/hints.ts` (`shopifyHints`, `wooHints`);
  - `push/shopify-subscriptions.ts` (list, create with `includeFields`, delete; used by Task 23 and by the Shopify connector's daily check);
  - `push/index.ts`.
- Modify:
  - `packages/connectors/src/config.ts`: `ConnectorFetchInput.push?`, the twin of the core's;
  - `src/api/shopify/connector.ts` and `src/api/woocommerce.ts`:
    - hints join the mirror plan;
    - hint-only fetches;
    - `state.inboxMark`;
    - on Shopify's full refresh with push on, missing subscriptions are recreated with a warning;
  - `src/api/index.ts`.
- Test: `packages/connectors/test/unit/push-signatures.test.ts`, `push-hints.test.ts`, `shopify-subscriptions.test.ts`, `shopify.test.ts`, `woocommerce.test.ts`.

**Interfaces:**
- Consumes: Task 20 (fixtures); Tasks 15-16 (`shopifyFetchIds`, `wooFetchIds`); Task 9 (`planMirror`, `mirror/hints-*` fixtures).
- Produces:

```ts
export function verifyShopify(header: string | undefined, body: Uint8Array, secret: string): Promise<boolean>;
export function verifyWoo(header: string | undefined, body: Uint8Array, secrets: readonly string[]): Promise<boolean>;   // current, then previous
export function shopifyDeliveryId(headers: Readonly<Record<string, string>>): string | null;   // x-shopify-webhook-id, else x-shopify-event-id
export function shopifyTriggeredAt(headers: Readonly<Record<string, string>>): number | null;
export function wooDeliveryId(headers: Readonly<Record<string, string>>): string | null;       // x-wc-webhook-delivery-id
export function isWooPing(headers: Readonly<Record<string, string>>, body: Uint8Array): boolean;
export function shopifyHints(topic: string, body: Uint8Array): readonly string[] | "unreadable";   // GID from admin_graphql_api_id, else built from id and the topic
export function wooHints(topic: string, body: Uint8Array): readonly string[] | "unreadable";       // a variation names its parent_id
export const SHOPIFY_PUSH_TOPICS: Readonly<Record<"products" | "collections", readonly string[]>>;
export const SHOPIFY_INCLUDE_FIELDS: readonly string[];   // ["id", "admin_graphql_api_id", "updated_at"]
export function syncShopifySubscriptions(input: { config: Record<string, unknown>; pushUrl: string | null; token: () => Promise<string>; fetch?: typeof fetch; now: () => number }): Promise<{ created: number; deleted: number }>;
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const c of signatureCases) it(`verifies ${c.receiver}/${c.name}`, async () => { expect(await verify(c)).toBe(c.valid); });
for (const c of hintCases) it(`reads hints from push/hints/${c.name}`, () => { expect(hintsOf(c)).toEqual(c.ids); });
it("a variation hint re-reads its parent", () => {
  expect(wooHints("product.updated", body({ id: 51, parent_id: 50 }))).toEqual(["50"]);
});
it("a Shopify delete body with only id builds the GID from the topic", () => {
  expect(shopifyHints("products/delete", body({ id: 7 }))).toEqual(["gid://shopify/Product/7"]);
});
it("hinted IDs are fetched fresh, the payload is never imported", async () => {
  expect((await fetchWithHint(staleTitleBody)).find((r) => r._id === gid).title).toBe("Title from the API");
});
it("a hint-only fetch skips the listing with 1 to 250 hints and no full refresh due", async () => {
  expect(requestLog.some(isListingQuery)).toBe(false);
});
it("a fetch with no hints lists and reuses", async () => {
  expect(requestLogWithNoHints.some(isListingQuery)).toBe(true);
});
it("reads an ID once when several rows name it", async () => {
  expect(fetchedIds).toEqual(["gid://shopify/Product/7"]);
});
it("overflow makes the next fetch full", async () => { expect(plan.full).toBe(true); });
it("a hinted ID the API no longer returns leaves the output", async () => { /* mirror/hint-gone-upstream */ });
it("the fetch records the seq it read up to as state.inboxMark", async () => { expect(result.state.inboxMark).toBe(42); });
it("creates subscriptions with includeFields and the push URL, and deletes them when push is off", async () => {
  expect(mutations[0].variables.webhookSubscription.includeFields).toEqual(["id", "admin_graphql_api_id", "updated_at"]);
});
it("a full refresh recreates missing subscriptions and warns", async () => {
  expect(result.warnings).toContain("Shopify had removed the push subscriptions; they were recreated");
});
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as §9.1, §9.4 and §9.5. Every comparison is constant-time over HMAC digests.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, every push fixture.
- [ ] **Step 5:** Commit on `push-receivers`; PR "Add push receivers for Shopify and WooCommerce".

---

### Task 23: EmDash Pro: push receivers, the licence state and Shopify subscriptions

**Files:**
- Create: `packages/emdash-pro/src/push/receivers.ts` (a `PushReceiver` for `shopify` and `woocommerce`), `src/push/hooks.ts` (`onSourceSaved` and `onSourceDeleted`: Shopify subscriptions).
- Modify:
  - `packages/emdash-pro/src/extensions.ts`: `pushReceivers`, `licenceCached` (the gate's cached state, with no call), the hooks;
  - `src/forms.ts`: **Push changes** (`push`) on Shopify (products and collections) and WooCommerce (products); `webhookSecret` on Shopify with `auth: "token"`;
  - `src/providers.ts`: passes `push` into fetch;
  - `src/licence/gate.ts`: `cachedState(): Promise<"active" | "inactive">`, reading `STATE_KEY` from KV without calling the licence service; a cached lapsed answer and a missing cache are `"inactive"`;
  - `README.md`, `CHANGELOG.md`.
- Test:
  - `packages/emdash-pro/test/push-receivers.test.ts`, `test/push-hooks.test.ts`, `test/licence-gate.test.ts`;
  - `test/integration/push-flow.test.ts`, on Node and in `pnpm test:cf`.

**Interfaces:**
- Consumes: Task 21 (`PushReceiver`, the hooks, `ProviderFetchInput.push`); Task 22; Task 17.
- Produces: `export function pushReceivers(): Record<"shopify" | "woocommerce", PushReceiver>;` and `cachedState(): Promise<"active" | "inactive">` on the gate.

- [ ] **Step 1: Write the failing tests**

```ts
it("the Shopify receiver's secret is the credential's clientSecret, or webhookSecret with auth token", () => {
  expect(receivers.shopify.secretOf({ auth: "authorization-code" })).toEqual({ credentialField: "credential", part: "clientSecret" });
  expect(receivers.shopify.secretOf({ auth: "token" })).toEqual({ secretField: "webhookSecret" });
});
it("the WooCommerce receiver uses the generated secret", () => { expect(receivers.woocommerce.secretOf({})).toEqual({ generated: true }); });
it("licenceCached reads a cold KV cache and never calls the licence service, even when stale", async () => {
  const fresh = coldIsolate(kvWith({ [STATE_KEY]: staleOkActive }));
  expect(await fresh.ext.licenceCached(fresh.context)).toBe("active");
  expect(licenceServer.requests()).toHaveLength(0);
});
it("a cached lapsed answer and a missing cache are inactive", async () => {
  expect(await coldIsolate(kvWith({ [STATE_KEY]: okLapsed })).ext.licenceCached(context)).toBe("inactive");
  expect(await coldIsolate(kvWith({})).ext.licenceCached(context)).toBe("inactive");
});
it("turning push on creates the Shopify subscriptions with the source's push URL; off and delete remove them", async () => { /* replay */ });
// integration, on Node and in pnpm test:cf
it("a signed WooCommerce delivery marks the schedule due and the next run re-reads that product only", async () => { /* wp-env when FLUX_TEST_WOO_URL is set, else the recorded exchange */ });
it("a full inbox of 10,000 hints is read in pages within memory on Workers", async () => {
  /* test:cf: 10,000 rows; fetch reads them in pages; records peak memory in the PR; under 32 MiB above baseline */
});
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL.
- [ ] **Step 3:** Implement as §9.
- [ ] **Step 4:** Run the Pro DoD and `pnpm test:cf`: a push to the Workers dev site imports at the next cron tick of the dev harness, and the full-inbox measurement runs. Take screenshots of the push section of each source dialog. Expected: PASS.
- [ ] **Step 5:** Commit on `emdash-pro-push`; PR "Take webhook pushes in Flux Importer Pro for EmDash".

---

### Task 24: WordPress free: mark a source's schedules due, and source and run actions

**Files (WordPress free repo):**
- Modify:
  - `src/Schedules/Scheduler.php`: `markDueSoon`;
  - `src/Schedules/TriggerEndpoint.php`: shares the due path;
  - the run finisher: fires `flux_importer_run_finished`;
  - the sources store: fires `flux_importer_source_saved` and `flux_importer_source_deleted`.
- Test: `tests/Unit/Schedules/SchedulerTest.php`, `tests/WordPress/Schedules/TriggerTest.php`, `tests/WordPress/Sources/SourceActionsTest.php`.

**Interfaces:**
- Consumes: Task 20; WordPress track Task 29's trigger (`.superpowers/sdd/integrations/wave-4/wordpress-track-plan.md`).
- Produces:
  - `Scheduler::markDueSoon(int $sourceId): int`. It marks each active schedule on the source due, under the schedule lock and pause rules, at the earliest moment allowed (60 s after the last trigger, or the end of a busy run). It schedules a `flux_importer_tick` for that moment.
  - `do_action('flux_importer_run_finished', int $sourceId, int $scheduleId, string $outcome)`.
  - `do_action('flux_importer_source_saved', int $sourceId, array $config, ?array $previousConfig)` and `do_action('flux_importer_source_deleted', int $sourceId, array $config)`.

- [ ] **Step 1: Write the failing tests:**
  - `test_marks_active_schedules_due_and_skips_paused`;
  - `test_mark_within_60s_is_deferred_not_refused` (the due time is the last trigger plus 60 s);
  - `test_mark_during_busy_run_is_deferred_to_run_end`;
  - `test_run_finished_action_fires_with_outcome`;
  - `test_source_saved_and_deleted_actions_fire`;
  - `test_trigger_still_passes_its_tests` (the existing suite unchanged).
- [ ] **Step 2:** Run `vendor/bin/phpunit --filter 'Scheduler|Trigger|SourceActions'`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `mark-source-due`; PR "Let an add-on mark a source's schedules due and follow source changes".

---

### Task 25: WordPress Pro: push

**Files (WordPress Pro repo):**
- Create:
  - `src/Push/PushRoute.php`: `POST flux-importer-pro/v1/push/(?P<push_id>[A-Za-z0-9_-]{22})`, `permission_callback` `__return_true`, raw body;
  - `src/Push/Inbox.php`: tables `{prefix}flux_importer_push` (append-only rows, auto-increment `seq`) and `{prefix}flux_importer_push_meta` (one row per source: the counters, `read_mark`, the replay ring, and the push settings, §9.4), created by `dbDelta` on activation and upgrade;
  - `src/Push/RateLimit.php`, `src/Push/Signatures.php`;
  - `src/Push/Receivers/Shopify.php`, `src/Push/Receivers/WooCommerce.php`;
  - `src/Push/PushSettings.php`: the push section of the source dialog;
  - `src/Push/SourceHooks.php`: on `flux_importer_source_saved` and `…_deleted`, it manages `pushId`, the generated secret (with the previous one for 24 hours after Rotate) and Shopify subscriptions. It stores them in the meta table, never through the free source store, so it doesn't fire `flux_importer_source_saved` again. On `flux_importer_run_finished`, it re-marks when the inbox has rows past the committed mark.
  - `src/Connectors/Shopify/ShopifySubscriptions.php`;
  - `assets/admin/…/push-section.js`: the push URL with a copy button, the secret shown once, Rotate, **Revoke the old secret now**, the **Push changes** toggle, **Last delivery**, and `webhookSecret` for legacy tokens.
- Modify:
  - `src/Connectors/Shopify/ShopifyProvider.php` and `src/Connectors/WooCommerce/WooProvider.php`: hints, hint-only, the drain at fetch start, the daily subscription check;
  - `src/Plugin.php`: the route, the tables, the hooks, the version gate on `markDueSoon`;
  - `src/Licence/Gate.php`: `cachedState(): string` (`'active'` or `'inactive'`), read from its cached option with no request; a cached lapsed answer and a missing cache are `'inactive'`;
  - uninstall (drops both tables), the readme.
- Test:
  - `tests/Unit/Push/SignaturesTest.php` (`signatures.json`), `tests/Unit/Push/HintsTest.php` (hint cases), `tests/Unit/Push/PushRouteTest.php` (every receive case), `tests/Unit/Push/InboxTest.php` (inbox cases);
  - `tests/WordPress/Push/PushFlowTest.php`;
  - Jest: `assets/admin/…/__tests__/push-section.test.js`.

**Interfaces:**
- Consumes: Task 24; Tasks 18-19 (`fetchIds`); Task 20.
- Produces:
  - the route;
  - `Inbox::record(int $sourceId, array $ids, bool $overRate): string` (`'stored'`, `'pending'` or `'overflow'`), under a row lock on the source's meta row;
  - `Inbox::beginRead(int $sourceId): int` (sets and answers `read_mark`, under the same lock);
  - `Inbox::pages(int $sourceId, int $upToSeq): \Generator`;
  - `Inbox::drain(int $sourceId, int $mark, bool $clearOverflow): void`.

- [ ] **Step 1: Write the failing tests.** Each line gives the test and its assertion:
  - every signature, hint, receive and inbox case, each asserting the case's status, rows and meta;
  - `test_content_length_over_8_mib_is_refused_before_reading_body`: the answer is 413, and the receiver mock recorded 0 calls. `Content-Length` is checked first, since PHP has already read the body.
  - `test_every_verified_delivery_answers_2xx`: over each verified receive case, every status is in 200-299.
  - `test_valid_delivery_up_to_1_mib_during_flood_answers_202`: after 500 bad signatures, a valid 1 MiB delivery gets 202 and one row.
  - `test_unverified_limit_skips_hmac_over_1_mib_only`: past 120 failures, a 2 MiB body gets 401 with the verify count unchanged, and a valid 1 MiB body gets 202.
  - `test_rate_counter_counts_stored_hints_only`: after one stored and one pending delivery, the minute's counter is 1.
  - `test_revoke_old_secret_now`: after Rotate and Revoke, a body signed with the old secret gets 401, and `previous_secret` is `NULL`.
  - `test_replayed_delivery_id_answers_200_and_marks_nothing`: the status is 200, and `Scheduler::markDueSoon` was called 0 times.
  - `test_stale_shopify_triggered_at_answers_200`: the status is 200, and the rows count is 0.
  - `test_pending_hint_over_rate_never_sets_overflow`: `overflow` stays 0.
  - `test_previous_woo_secret_valid_for_24_hours`: 202 just after Rotate, and 401 after 24 hours and 1 second.
  - `test_lapsed_licence_holds_hints_and_marks_nothing`: the status is 202, there is one row, 0 marks, and the HTTP mock recorded 0 requests (the gate's cached state).
  - `test_missing_licence_cache_counts_as_inactive`: with the cached option deleted, a delivery is held and not marked.
  - `test_delivery_does_not_scan_the_inbox`: the query log holds no `SELECT` on the rows table without `key_hash`, and no `COUNT(*)`.
  - `test_drain_never_deletes_row_delivered_after_read`: after `beginRead`, a new delivery for the same ID, and a drain up to the mark, one row remains, with `seq > mark`.
  - `test_count_recomputed_after_drain`: with a drifted `count = 9999`, after a drain `count` equals `SELECT COUNT(*)`.
  - `test_sweep_of_unread_rows_sets_overflow`: rows above the committed `inboxMark` (with `read_mark` advanced by a failed fetch) are swept; `overflow` is 1, and `count` is 0.
  - `test_run_finished_re_marks_when_inbox_has_new_rows`: `markDueSoon` was called once with the source ID.
  - `test_push_settings_saved_without_refiring_source_saved`: `did_action('flux_importer_source_saved')` is unchanged after Rotate.
  - `test_uninstall_drops_tables`: `SHOW TABLES LIKE '%flux_importer_push%'` is empty.
  - Jest: "the secret is shown once, and Rotate makes a new one and says to paste it into WooCommerce".
  - `PushFlowTest::test_signed_woocommerce_push_then_tick_reads_that_product`: after the tick, the request log holds one `include=<id>` and no listing.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §9 and §12.2. Comparisons use `hash_equals`.
- [ ] **Step 4:** Run the WordPress DoD. Take screenshots of the push section. Expected: PASS.
- [ ] **Step 5:** Commit on `push`; PR "Take webhook pushes in Flux Importer Pro for WordPress".

---

## Task 26: Release prep (once per train)

**Files, per train:**
- Plugin repo (5A, 5B, 5D): `packages/emdash/package.json`, `src/meta.ts`, `tests/unit/definition.test.ts` → the next minor; the first-release rows in `connectors.md` and `template-format.md`.
- Pro repo: `packages/emdash-pro/package.json` (version, core pin), `CHANGELOG.md`, the tarball under `releases/`.
- WordPress free (5A, 5B, 5D): `fluximporter.php`, `readme.txt` → the next minor.
- WordPress Pro: `flux-importer-pro.php`, changelog → the next minor. `MIN_FREE_VERSION` stays unchanged: the feature checks gate each train's parts.
- Site:
  - docs pages under `src/content/docs/emdash/pro/` and `wordpress/pro/`: `oauth.md` (5A), `wordpress.md` (5B), `shopify.md` and `woocommerce.md` (5C), `push.md` (5D);
  - each covers:
    - setup: registering an OAuth client or a Shopify app (custom distribution, one store per app), the redirect URL, the `siteUrl` prerequisite;
    - the fields, incremental runs, and the children map as a manual step;
    - limits: 240 s, the capacity arithmetic, when Workers Paid is needed;
    - outbound hosts (EmDash);
    - the push URL and secret, the risk of disabled webhooks, and how to re-enable a WooCommerce webhook;
    - errors, and what each asks the user to do;
  - `src/data/integrations.ts` flips the train's cards to `Available` at release.

**Interfaces:**
- Consumes: the train's tasks merged.

- [ ] **Step 1:** Run the shared-fixture and preset parity check from one plugin commit:
  - `node packages/emdash/scripts/shared-fixtures.mjs --check`;
  - WordPress free `composer test` with `tests/Fixtures/shared/SOURCE` equal to that commit;
  - Pro `pnpm test` and WordPress Pro `composer test`, with their fixture and preset `SOURCE` files equal to it.

  Expected: all PASS. Any failure holds back both platforms.
- [ ] **Step 2:** Run every repo's DoD, plus `pnpm test:integration`, `pnpm test:cf` and Pro `test:docker:api`. Then walk through the train by hand on each platform:
  - 5A: connect to the OAuth server, import a feed, expire the token, re-run;
  - 5B: a REST import from the container, a WXR upload import, a re-run showing `unchanged`;
  - 5C: a WooCommerce import from wp-env with variations, a Shopify import replayed;
  - 5D: a WooCommerce delivery from wp-env, a lapsed-licence delivery held then imported after renewal, an overflow.
- [ ] **Step 3:** Check the supply chain:
  - no new runtime dependency: a `git diff` of every `package.json` and `composer.json` since the last release shows only test-only additions;
  - every pin is at least 14 days old;
  - `minimumReleaseAgeExclude` is unchanged.
- [ ] **Step 4:** Open the version and docs PRs:
  - "Release <version>" on the plugin and both WordPress repos, only where the train changes them;
  - "Release Flux Importer Pro <version> for EmDash";
  - "Document <train's integrations>" on the site, merged only when the release is live.
- [ ] **Step 5:** Ask the owner for the go on each publish and tag, and publish nothing without it. After the go: the core tag (npm via `release.yml`) where there is one, the Pro release, both WordPress releases (per §15 question 4), then the site's `sync-version.yml`.

---

## Tasks 27-36: Articles (gated: each pair starts only when its train's release is live)

Each article is its own task and PR on the site repo. All articles of a live train can run in parallel. Each follows
the same steps:

- [ ] **Step 1:** Run the keyword check (`.superpowers/sdd/articles/2026-12-09-site-articles-design.md`). It picks the title, slug and angle, not whether the page exists. For 5B, check against the free guide "Keep WordPress and EmDash in sync while you migrate" so the two don't compete for the same query.
- [ ] **Step 2:** Capture from a real import with the owner's account.
  - Take screenshots at 1280 wide in the existing style.
  - Record two or three animations (connecting or signing in, mapping, the run result) with W1 Task 19's `tools/animations`, each at most 1,048,576 bytes, with a poster.
  - No token, secret, push URL or store domain the owner hasn't approved appears in any frame.
- [ ] **Step 3:** Write it per the guides design:
  - say first what the free plugin already does (§17 "Free first"), then show what Pro adds;
  - a `GuideCTA placement="top" integration="<slug>"` and an end `GuideCTA`;
  - links to the docs page, `/pricing/` and the other platform's article;
  - no paid service offered.
- [ ] **Step 4:** Run the site DoD, and check the page's weight against an existing guide (only lazy media added). The PR is named in the table. The owner requests indexing in Search Console after deploy.

| Task | Train | File under `src/content/docs/guides/` | Account | PR |
| --- | --- | --- | --- | --- |
| 27 | 5A | `import-from-oauth-apis-into-emdash.mdx` | the owner's Google OAuth client; a client-credentials API account (§15 question 8) | "Add the OAuth APIs guide for EmDash" |
| 28 | 5A | `import-from-oauth-apis-into-wordpress.mdx` | the same | "Add the OAuth APIs guide for WordPress" |
| 29 | 5B | `import-wordpress-into-emdash-wxr-rest.mdx` | the owner's public WordPress site and its export | "Add the WordPress REST and WXR guide for EmDash" |
| 30 | 5B | `sync-wordpress-sites-wxr-rest.mdx` | the same | "Add the WordPress REST and WXR guide for WordPress" |
| 31 | 5C | `import-shopify-products-into-emdash.mdx` | the owner's Shopify dev store and Dev Dashboard app | "Add the Shopify guide for EmDash" |
| 32 | 5C | `import-shopify-products-into-wordpress.mdx` | the same | "Add the Shopify guide for WordPress" |
| 33 | 5C | `import-woocommerce-products-into-emdash.mdx` | the owner's WooCommerce store and Read key | "Add the WooCommerce guide for EmDash" |
| 34 | 5C | `import-woocommerce-products-into-wordpress.mdx` | the same | "Add the WooCommerce guide for WordPress" |
| 35 | 5D | `webhook-push-import-emdash.mdx` | the dev store and WooCommerce store above, on a public site | "Add the webhook push guide for EmDash" |
| 36 | 5D | `webhook-push-import-wordpress.mdx` | the same | "Add the webhook push guide for WordPress" |

Each task also updates `src/data/integrations.ts` to link its card to the article (the last of each pair links both).
Task 29 also adds the one-sentence link in the free sync guide's limits section (§17). Task 31 checks the Shopify
fixtures against the dev store during capture. Any difference becomes a fixture-fix PR on the plugin repo before the
next release (§11).

---

## Self-review notes

- **Spec coverage.**
  - §1.1 (trains): "Order and parallel work", Task 26.
  - §2 (earlier waves): Global Constraints, the Consumes lines.
  - §3 (approaches): reflected in Tasks 2, 4, 9, 15-17, 21-22.
  - §4: Tasks 1-6 (4.4-4.5 in the cores: Tasks 2 and 5; 4.6: Tasks 3, 4, 6).
  - §5: Tasks 7, 9-11, 13.
  - §6: Tasks 14, 15, 17, 18.
  - §7: Tasks 14, 16, 17, 19.
  - §8: Tasks 7, 9, 13, 15, 16.
  - §9: Tasks 20-25.
  - §10.1-10.2: Tasks 2, 5. §10.3: Tasks 8, 12. §10.4: Tasks 2 (the route shell), 21, 24, 25.
  - §11: Tasks 1, 3, 7, 9, 14, 16, 19, 20.
  - §12: Tasks 4, 5, 10, 11, 13, 17, 23, 25, 26.
  - §13-16: owner review.
  - §17: Tasks 27-36.
  - §18 (later): nothing in Wave 5.
  - §19: Task 26, Tasks 27-36.
- **Folded tasks.** Task 40's tests are in Task 4 Step 1, restated where the token's home changed. WordPress Task 33's tests are in Task 6 Step 1, restated likewise. Task 39 step 2 is Task 1. Task 1 Step 5 updates the Wave 4 ledger.
- **Names used across tasks** are those of the Interfaces blocks:
  - core and WordPress free: `StoredCredential`, `OAuthTokens`, `TokenAnswer`, `oauthIdentity`, `setOAuthTokens`, `TokenSource`, `createTokenSource`, `OAuthProtocol`, `OAuthStateRecord`, `OAuthResult`, `oauthRedirectUri`, `RequestNotSentError`, `ProviderFileValue`, `readFile`, `PUSH_HEADERS`, `PushReceiver`, `PushSecretRef`, `recordHints`, `beginRead`, `drainInbox`, `markDueSoon`, `OAuthProtocols`, `OAuthTokenStore`;
  - connectors: `pkcePair`, `challengeOf`, `authorizeUrl`, `exchangeCode`, `refreshToken`, `clientCredentialsToken`, `revokeGoogle`, `shopifyCallbackValid`, `SHOP_DOMAIN`, `planMirror`, `writeMirror`, `discoverRestRoot`, `wordpress`, `wxrRecords`, `shopify`, `shopifyFetchIds`, `woocommerce`, `wooFetchIds`, `verifyShopify`, `verifyWoo`, `shopifyHints`, `wooHints`, `syncShopifySubscriptions`;
  - EmDash Pro: `oauthProtocol`, `pushReceivers`, `cachedState`.
- **Task count:** 36. That is 26 build tasks (four contract tasks, 21 platform tasks, and one release-prep task run once per train) and 10 articles, in seven groups (G0-G6) and four trains. The generic push source was removed from Tasks 20, 22, 23 and 25 without changing the numbering.
