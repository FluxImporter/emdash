# Pro integrations, Wave 5 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. See "Order and parallel work" for which tasks may run at the same time. Each task stands alone: its Interfaces block names everything it uses from other tasks.

**Goal:** Ship OAuth for APIs (client credentials and authorisation code), WordPress REST and WXR sync, Shopify, WooCommerce and webhook push in Flux Importer Pro on EmDash and WordPress, as four release trains, then write their ten articles.

**Architecture:** Each train starts with its shared-contract task. Then the free cores gain dormant extension points:
- the `oauth2-client` and `oauth2-code` credential kinds with a `PRO_REQUIRED` refusal;
- token sources for providers and the URL source;
- the OAuth start and callback routes;
- a provider `file` field;
- a public push route.

The Pro packages add the protocol work behind the licence gate:
- the OAuth engine (PKCE, exchange, single-flight refresh);
- the `wordpress`, `shopify`, `woocommerce` and `push` connectors (Node-free on EmDash, so they run on Workers), sharing one list-and-reuse helper;
- the webhook receivers, whose deliveries become change hints merged into a mirrored whole feed.

**Tech Stack:** Plugin repo: TypeScript 5.9 strict ESM, Vitest 4.1, Biome 2, EmDash 1.7, pnpm 10.18. Pro repo: the same toolchain; WebCrypto and `fetch` only in `@fluximporter/connectors/api`; Docker (MinIO, WordPress, MariaDB) for tests. WordPress: PHP 8.1, WordPress 6.5+, PHPUnit, PHPCS, PHPStan, `@wordpress/scripts` (Jest), wp-env (with WooCommerce as a test-only plugin). Site: Astro 7.3.7 + Starlight, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-23-pro-integrations-wave-5-design.md` (the appendix; "§" below means its sections). It is bound by `docs/superpowers/specs/2026-12-22-pro-integrations-design.md` ("Calls made for the builder") and builds on the Wave 1 and Wave 3 appendices ("W1 §", "W3 §") and plans ("W1 Task", "W3 Task"), and Wave 4's child records (`template-format.md` §13; EmDash Tasks 41-42, WordPress Task 34). Contracts: `docs/shared/connectors.md`, `docs/shared/template-format.md`, `docs/shared/fixtures/README.md`.

**Folded tasks.** EmDash Pro Task 40 and WordPress Task 33 (`.superpowers/sdd/integrations/wave-4/`) and Task 39 step 2 are replaced by Tasks 1-6 below. Their tests are all kept (named in Tasks 4 and 6). Their branch names and PR titles are not used. Mark them "moved to Wave 5 Tasks 1-6" in the Wave 4 ledger.

## Global Constraints

- **Repos and paths:**
  - plugin `FluxImporter/emdash` at `/home/dan/Code/misc/emdash-fluximporter` (the core is `packages/emdash`);
  - Pro `FluxImporter/pro` at `/home/dan/Code/misc/flux-pro` (`packages/connectors`, `packages/emdash-pro`);
  - WordPress free `FluxImporter/wordpress` at `/home/dan/Code/misc/fluximporter`;
  - WordPress Pro `FluxImporter/fluximporter-pro` at `/home/dan/Code/misc/fluximporter-pro`;
  - site `FluxImporter/fluximporter-site` at `/home/dan/Code/misc/fluximporter-site`.
- **Dependencies on earlier waves.**
  - Train 5A needs Waves 1 and 3 merged (Sheets, GraphQL, guarded HTTP).
  - Train 5B needs Wave 3 merged (`readPrevious`, `previousFile`, guarded HTTP, `totalMs`).
  - Train 5C needs 5A, and Wave 4's child-record engines (EmDash Tasks 41-42, WordPress Task 34).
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
- "Every integration ships on EmDash and WordPress in the same release wave, under the same shared contract." "A wave releases only when both platforms pass the same fixtures. A slip on one platform holds back the other." This holds per train (§1.1).
- "No free feature is taken away." "Free imports behave the same with or without Pro." The free-core additions of §10 are dormant without Pro (§16 D9). The only visible free change: the two OAuth credential kinds are named and refused with `PRO_REQUIRED`.
- "Each connector refuses to run without an active licence, as the current connectors do." This includes every OAuth route, token refresh, picker, push receiver and `refreshAttachment`.
- "Nothing upstream deletes anything by default." Records gone from a feed or a mirror follow `rules.missing` (default: leave them).
- "Automated tests use recorded API responses and fixtures, never live accounts." The OAuth reference server, the WordPress container and wp-env with WooCommerce are emulators, not accounts.
- "Each npm publish, tag and live licence-service release still waits for the owner's go."
- **Supply chain.** No new runtime dependency on any platform. Test-only additions (Docker images by digest, the WooCommerce zip by version and checksum) must be at least 14 days old on the day they are pinned. There are no exemptions. Use WebCrypto and PHP's `hash_hmac`, `random_bytes` and `hash_equals`, never a crypto package.
- Articles:
  - real imports only;
  - animations "at most about 1 MB", lazy-loaded with a poster and alt text, `prefers-reduced-motion` respected;
  - recorded locally in WSL;
  - "The site sells software only": no setup service, no "we'll register your Shopify app";
  - the product is "Flux Importer Pro", never "Flux Pro".
- **Secrets.** `clientSecret`, `tokens`, `appPassword`, `token`, `consumerSecret`, `webhookSecret` and `secret` are write-only. No token, code, verifier or secret appears in a log, an error, a route answer, an export or KV. Quoted upstream text goes through `quoteSafely`, cut to 500 characters.
- **Limits.**
  - Connect 15 s per request.
  - Total 120 s per fetch; `shopify`, `woocommerce` and `wordpress` declare 240 s (W3 §3.3); the cap is 270 s.
  - Push bodies are at most 1 MiB, with at most 100 records of at most 256 KiB each.
  - Inboxes hold at most 10,000 keys and 50 MiB per source.
  - At most 600 push requests a minute per source.
  - OAuth state lasts 600 s; refresh starts 60 s before expiry; the refresh lock holds at most 30 s.
  - Codes: `BAD_CONFIG`, `CONNECT_FAILED`, `AUTH_FAILED`, `NOT_FOUND`, `TOO_LARGE`, `QUERY_FAILED`, `TIMEOUT`, `RATE_LIMITED`, `TOO_MANY_PAGES`, `PRO_REQUIRED`.
- **Hosts.**
  - Token URLs, WordPress sites and WooCommerce stores go only through the core's guard (W3 §3.1).
  - Shopify calls only `<shop>.myshopify.com`, by the `shop` rule.
  - Google calls `oauth2.googleapis.com`, `www.googleapis.com` and `sheets.googleapis.com`.
  - Ports: MinIO on `127.0.0.1:9400` and WordPress on `127.0.0.1:9401` (Pro compose project `flux-connectors-api-test`); the OAuth server on an ephemeral port; wp-env's defaults. Never 4392, 4396, 4397 or 8890-8898.
- **EmDash code.** Check `emdash-docs` `search_docs` before using an EmDash API (public routes, raw responses, `request.headers`, KV `compareAndSet`). TypeScript strict, ESM, `import type`, `.js` extensions on internal imports. Node ≥ 22.16 via `source ~/.nvm/nvm.sh && nvm use >/dev/null &&`.
- "A changed fixture is a contract change": a plugin PR that changes `docs/shared/fixtures/` needs matching WordPress free, Pro and WordPress Pro PRs updating their pinned copies and `SOURCE`.
- CI is off in the private repos (Pro, WordPress Pro). Run their DoD locally and paste the output in the PR.
- **Definition of done, per repo:**
  - plugin: `pnpm format && pnpm typecheck && pnpm lint && pnpm test && node packages/emdash/scripts/shared-fixtures.mjs --check`, plus `pnpm test:integration` and `pnpm test:cf` where a task says;
  - Pro: `pnpm format && pnpm typecheck && pnpm lint && pnpm test`, plus `pnpm --filter @fluximporter/connectors test:docker:api` where a task says;
  - WordPress (both): `composer test && composer style:check && composer phpstan && npm run lint:js && npm test && npm run test:wp`;
  - site: `pnpm typecheck && pnpm test && pnpm build && pnpm check-links`.

## Review Focus

1. **A rotated refresh token used twice.** Two fetches, or a fetch and a picker, refresh one credential at the same time. Shopify then retires one result, and the credential breaks. Only one refresh may run, and the other caller must take the token it wrote. Tests: Task 4 and Task 6 ("two concurrent get() calls make one refresh request and both answer the new token"), and the OAuth server's reuse detection in Task 3.
2. **The callback.**
   - A replayed `state`, an expired one, one for a credential edited mid-flow, a Shopify `hmac` that doesn't verify, or an `iss` from another issuer must all fail without writing tokens.
   - No redirect may leave the site's origin.
   - No token may appear in any answer.

   Tests: Task 2 ("a second callback with the same state redirects expired and writes nothing", "a credential edited during sign-in keeps no tokens"), Task 3 (`shopify-callback-hmac` vectors), Tasks 4 and 6 (the end-to-end flow against the OAuth server).
3. **A forged, replayed or flooding webhook.**
   - A bad signature, a stale timestamp, a reused generic signature, an unknown push ID, a 2 MiB body and the 601st request in a minute must each be refused before the inbox is touched.
   - An overflowing inbox must turn into a full refresh, not lost changes.

   Tests: Task 21 and Task 25 (the route steps), Task 22 (`signatures.json`, "overflow makes the next fetch full").
4. **An old delivery overwriting newer data.** Shopify and WooCommerce deliveries arrive out of order. A generic delivery with an older `order` value must not replace a newer one. A hint must always re-read the record from the API. Tests: Task 22 ("hinted IDs are fetched fresh, the payload is never imported", "an older order value doesn't replace a newer one").
5. **List and reuse producing a wrong whole feed.**
   - A record dropped, duplicated or left stale after a post is published mid-fetch, an ID listed twice, or a post edited within the minute of the last fetch.
   - The output must equal a full fetch's output, byte for byte, whenever nothing changed in between.

   Tests: Task 9 ("reuse equals a full fetch", "X-WP-Total changing mid-fetch restarts once"), Task 15, Task 16 and the `mirror-*` fixtures in Tasks 7 and 14.

---

## Facts this plan relies on

| # | Fact | Status |
| --- | --- | --- |
| F1 | `FluxImporterExtensions` allows no public route (`packages/emdash/src/sources/provider.ts`, header and `routes`); the core already has the public raw route `schedules/trigger` (`plugin/routes.ts`, `pushTrigger`). | Read in the code |
| F2 | Credentials are one JSON object in the encrypted `credentials` setting, updated by compare-and-set (`plugin/credentials.ts`); kinds today are `header` and `secret`. | Read in the code |
| F3 | `ConnectorFetchInput` has `guardedFetch` and `readPrevious`; `Connector` has `totalMs` and `refreshAttachment` (Pro `packages/connectors/src/config.ts`). | Read in the code |
| F4 | WordPress free has `CredentialStore`, `SecretBox`, `UrlGuard`, `GuardedHttp`, `DeclaresLimits`, `RefreshesAttachments`, `TriggerEndpoint`, `OptionLock`; WordPress Pro has `Licence/Gate.php` and `Connectors/Api/*`. | Read in the code |
| F5 | EmDash public routes, `bytes` bodies, declared headers and raw `Location` rules; private routes need `X-EmDash-Request` even on `GET`. | EmDash docs, 2026-12-23 (§14 F1) |
| F6 | Shopify's grants, token lifetimes, rotation and the 2026-12-01 rule; legacy custom apps closed from 2026-01-01. | Shopify docs and changelog, 2026-12-23 (§14 F3) |
| F7 | The Shopify API version to pin. | To confirm in Task 14 (§14 F12) |

## Decisions this plan makes

| Topic | Decision |
| --- | --- |
| Where the OAuth engine lives | Pure functions in `packages/connectors/src/api/oauth/` (Node-free: PKCE, URL building, exchange, refresh, Shopify callback check). Storage, locks and routes are in `packages/emdash-pro/src/oauth/`. |
| Where the new connectors live | `packages/connectors/src/api/wordpress/`, `shopify/`, `woocommerce.ts`, `push.ts` and `mirror.ts`, exported from `@fluximporter/connectors/api`. `apiConnectors` gains `wordpress`, `shopify`, `woocommerce` and `push`. |
| Route names | EmDash core: `oauth/start`, `oauth/disconnect`, `oauth/callback`, `push`. EmDash Pro pickers: `pro/google/spreadsheets`, `pro/wordpress/post-types`, `pro/shopify/push`. WordPress Pro: the same names under `flux-importer-pro/v1/`. |
| Constants | `OAUTH_STATE_TTL_MS = 600_000`, `OAUTH_TOKEN_SKEW_MS = 60_000` (Task 40), `OAUTH_LOCK_MS = 30_000`, `PUSH_MAX_BYTES = 1_048_576`, `PUSH_RATE_PER_MINUTE = 600`, `INBOX_MAX_KEYS = 10_000`, `MIRROR_FULL_EVERY_MS = 86_400_000`, `HINT_ONLY_MAX = 250`, `SHOPIFY_API_VERSION` (Task 14). |
| Versions | Set in Task 26, per train, to the next minor of each package at that time (Wave 3 is EmDash Pro 1.2.0 and WordPress Pro 1.2.0). `@fluximporter/emdash-pro` depends on `~<that core minor>`. |
| Test servers | The OAuth server is `packages/connectors/test/servers/oauth/server.mjs`. WordPress and MariaDB join `packages/connectors/test/servers/api/compose.yaml`. The WordPress repos use wp-env with a test-only WooCommerce zip under `tests/plugins/` (checksum in `tests/plugins/SHA256SUMS`). |

## Order and parallel work

```
Train 5A (OAuth)       Task 1 ─┬─ core 2 ───────────┬─ 4 (EmDash Pro)
                               ├─ connectors 3 ─────┘
                               └─ WP free 5 ─ WP Pro 6
Train 5B (WordPress)   Task 7 ─┬─ core 8 ─────────────────────┬─ 11 (EmDash Pro)
                               ├─ connectors 9 → 10 ──────────┘
                               └─ WP free 12 ─ WP Pro 13
Train 5C (commerce)    Task 14 ─┬─ connectors 15 ∥ 16 (need 3) ─ 17 (EmDash Pro, needs 4)
                                └─ WP Pro 18 ∥ 19 (need 6)
Train 5D (push)        Task 20 ─┬─ core 21 ─────────────────────────┬─ 23 (EmDash Pro, needs 17)
                                ├─ connectors 22 (needs 15, 16) ────┘
                                └─ WP free 24 ─ WP Pro 25 (needs 18, 19)
Task 26 (release prep) ─ per train, after its last tasks
Tasks 27-36 (articles) ─ per train, gated on that train's live release
```

| Group | Tasks | Starts when |
| --- | --- | --- |
| G0 (contracts) | 1, 7, 14, 20 | at once, in parallel. Each edits only its own sections; rebase before the PR. |
| G1 | 2, 3, 5 (after 1); 8, 9, 12 (after 7); 21, 24 (after 20) | as noted |
| G2 | 4 (after 2, 3); 6 (after 5); 10 (after 9); 13 (after 12); 15 ∥ 16 (after 14 and 3) | as noted |
| G3 | 11 (after 8, 9, 10); 17 (after 4, 15, 16, Wave 4 Tasks 41-42); 18 ∥ 19 (after 6 and 14, Wave 4 WP Task 34); 22 (after 20, 15, 16) | as noted |
| G4 | 23 (after 21, 22, 17); 25 (after 24, 18, 19) | as noted |
| G5 | 26, once per train: 5A after 4 and 6; 5B after 11 and 13; 5C after 17-19; 5D after 23 and 25 | as noted |
| G6 | 27-28 (5A), 29-30 (5B), 31-34 (5C), 35-36 (5D) | that train's release is live; the tasks of one train run in parallel |

Tasks 3, 9, 10, 15, 16 and 22 don't import the core: they take the guarded fetch, `readPrevious`, `readFile`, token
sources and inbox entries as injected functions, so they run alongside the core tasks. Tasks 4, 11, 17 and 23 need a
core build with their train's core tasks. Use a workspace link or a pre-release tarball, never a publish.

---

## Train 5A: OAuth for APIs

### Task 1: Shared contract: OAuth credentials and fixtures

**Files (plugin repo):**
- Modify: `docs/shared/connectors.md`:
  - a new section 10, "OAuth 2.0 credentials" (§4.2-4.7 word for word, the redirect URLs, and the `PRO_REQUIRED` refusal);
  - section 2.6, Sheets (`auth: "oauth"`, the spreadsheet picker);
  - section 2.10, GraphQL (`auth: "oauth"`, `credential`);
  - section 7, `PRO_REQUIRED`;
  - section 9, decisions for §16 D1, D3, D6.
- Modify: `docs/shared/template-format.md` (the credential reference rules: a source naming an OAuth credential imports and exports unchanged; the first-release table row).
- Create:
  - `docs/shared/fixtures/oauth/pkce.json`;
  - `oauth/authorize-urls.json`;
  - `oauth/shopify-callback-hmac.json`;
  - `oauth/token/<case>/exchange.json` + `expected.json`.
- Modify: `docs/shared/fixtures/README.md`, `docs/shared/fixtures/connectors/README.md` (the `tokens` exchange field, §11).
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (`--check` parses every new JSON file and checks every `oauth/token/<case>/` has both files).
- Test: `packages/emdash/tests/unit/shared-fixtures.test.ts` (existing; runs `--check`).

**Interfaces:**
- Produces:
  - **Token exchange cases:**
    - `client-credentials-basic`, `client-credentials-post`, `basic-auth-encoding` (an ID and secret with `:`, space and `%`, form-encoded before base64, RFC 6749 §2.3.1);
    - `code-exchange`, `code-exchange-public-client`, `refresh`, `refresh-rotation`, `refresh-keeps-old-when-absent`;
    - `invalid-grant-exchange`, `invalid-grant-refresh`, `invalid-client`, `invalid-scope`, `scope-narrowed`;
    - `no-expires-in`, `non-bearer-refused`, `html-error-body`, `server-error-retry`, `redirect-refused`;
    - `shopify-client-credentials`, `shopify-code-expiring`, `shopify-refresh-rotation`;
    - `google-code-offline`, `revoke`.
  - **`expected.json`:** `{ "tokens": {…} }` (secrets replaced by fixed fixture strings), or `{ "error": "<code>", "messageIncludes": "<text>" }`, or `{ "redirect": "<oauth result>" }`.
  - **`pkce.json`:** `[{ name, verifier, challenge, source }]`, the first entry RFC 7636 Appendix B's (`dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk` → `E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM`).
  - **`authorize-urls.json`:** `[{ name, profile, credential, state, challenge, redirectUri, url }]` for `generic` (with and without `params`), `google` and `shopify`.
  - **`shopify-callback-hmac.json`:** `[{ name, secret, query, valid }]`. It includes Shopify's documented example, a reordered query, a tampered `shop`, an `hmac` in upper case (invalid), and a `signature` parameter that must be dropped like `hmac`.

- [ ] **Step 1:** Write the contract text: §4 into `connectors.md` §10, word for word, and the source changes into §2.6 and §2.10. Re-read RFC 6749 §2.3.1, §4.1, §4.4, §5.2 and §6, RFC 7636 §4, RFC 9207, and the Google and Shopify pages in §19. Record anything they now say differently in the PR, and fix the text before writing fixtures.
- [ ] **Step 2:** Write the fixtures. Compute each HMAC and challenge once with a throwaway Node script outside the repo (`node:crypto`), then delete it. Put each external example first, with its source URL.
- [ ] **Step 3:** Add the `--check` rules. Run `node packages/emdash/scripts/shared-fixtures.mjs --check`. Expected: exit 0. Delete one `expected.json`, run it again, and expect exit 1 naming the case. Revert.
- [ ] **Step 4:** Commit on branch `wave-5-oauth-contract`; PR "Add OAuth credentials to the shared contract".

```bash
git add docs/shared/connectors.md docs/shared/template-format.md docs/shared/fixtures/oauth docs/shared/fixtures/README.md docs/shared/fixtures/connectors/README.md packages/emdash/scripts/shared-fixtures.mjs
git commit -m "Add OAuth credentials to the shared contract"
```

---

### Task 2: EmDash core: OAuth credential kinds, routes and token sources

**Files:**
- Modify:
  - `packages/emdash/src/plugin/credentials.ts`: the kinds, `setOAuthTokens`, listing without secrets;
  - `packages/emdash/src/sources/provider.ts`: `OAuthExtension`, `TokenSource`, `ProviderFetchInput.tokens`, `ProviderContext.tokenSource`;
  - `packages/emdash/src/sources/fetcher.ts`: the Bearer hook, the refusal, one retry after `401`;
  - `packages/emdash/src/plugin/sources.ts`: builds `tokens` for providers;
  - `packages/emdash/src/plugin/routes.ts`: registers the routes;
  - `packages/emdash/src/index.ts`: exports.
- Create: `packages/emdash/src/plugin/oauth-routes.ts`.
- Modify (admin): `packages/emdash/src/admin/home/sources/Credentials.tsx` and `messages.ts`:
  - the two kinds when the extension registers them;
  - Connect, Reconnect and Disconnect;
  - the redirect URL with a copy button;
  - reading `?oauth=` on return.
- Test:
  - `packages/emdash/tests/unit/credentials.test.ts`, `tests/unit/oauth-routes.test.ts` (new), `tests/unit/fetcher.test.ts`, `tests/unit/sources.test.ts`;
  - `tests/admin/credentials.test.tsx`;
  - `tests/integration/oauth.test.ts` (new, with a fake extension).

**Interfaces:**
- Consumes: Task 1 (the contract); W3 Task 2 (`createExtensionFetch`).
- Produces (exported from `@fluximporter/emdash`):

```ts
export type StoredCredential =
  | { kind: "header"; header: string; value: string }
  | { kind: "secret"; value: string }
  | ({ kind: "oauth2-client" } & OAuthClientFields)
  | ({ kind: "oauth2-code" } & OAuthCodeFields & { tokens?: OAuthTokens; needsReconnect?: boolean });
export interface OAuthTokens { accessToken: string; refreshToken?: string; expiresAt?: number; refreshExpiresAt?: number; scope?: string; tokenType: "Bearer"; connectedAt: number; connectedBy: string }
export function oauthIdentity(c: StoredCredential): string;            // hash of profile, shop, tokenUrl, authorizeUrl, clientId, scope
export function setOAuthTokens(settings: CredentialSettings, name: string, tokens: OAuthTokens | null, expectedIdentity: string, needsReconnect?: boolean): Promise<"written" | "identity-changed">;
export interface CredentialInfo { name: string; kind: StoredCredential["kind"]; header?: string; profile?: string; connected?: boolean; connectedAt?: number; expiresAt?: number; scope?: string; needsReconnect?: boolean }
export interface TokenSource { get(): Promise<string>; invalidate(): Promise<string> }
export interface OAuthStateRecord { credential: string; identity: string; verifier: string; redirectUri: string; userId: string; createdAt: number; profile: string; shop?: string }
export interface OAuthExtension {
  profiles: Readonly<Record<"oauth2-client" | "oauth2-code", readonly string[]>>;
  start(input: { credential: StoredCredential & { kind: "oauth2-code" }; name: string; redirectUri: string; context: ProviderContext }): Promise<{ authorizeUrl: string; state: string; record: Omit<OAuthStateRecord, "credential" | "identity" | "redirectUri" | "userId" | "createdAt"> }>;
  complete(input: { record: OAuthStateRecord; query: Readonly<Record<string, string>>; credential: StoredCredential; context: ProviderContext }): Promise<OAuthTokens>;
  tokenSource(input: { name: string; context: ProviderContext }): TokenSource;
  revoke?(input: { credential: StoredCredential; context: ProviderContext }): Promise<void>;
  require(context: ProviderContext): Promise<void>;                     // the licence gate
}
// FluxImporterExtensions gains oauth?: OAuthExtension
// ProviderFetchInput gains tokens: Readonly<Record<string, TokenSource>>
// ProviderContext gains tokenSource(credential: string): TokenSource   // PRO_REQUIRED without the extension
export const OAUTH_STATE_TTL_MS = 600_000;
export function oauthRedirectUri(siteUrl: string, dev: boolean): string; // BAD_CONFIG unless https (or http localhost/127.0.0.1 in dev)
```

- Routes (`oauth-routes.ts`):
  - `oauth/start`: private, `POST { credential }` → `{ authorizeUrl }`;
  - `oauth/disconnect`: private, `POST { credential }` → `{ disconnected: true }`;
  - `oauth/callback`: `public: true`, `methods: ["GET"]`, `request: { body: "none" }`, `response: "raw"` → `303` to `/_emdash/admin/plugins/fluximporter/imports?tab=sources&oauth=<connected|expired|denied|mixup|bad_signature|invalid_grant|error|pro_required>&credential=<name>`.
  - State records live in KV under `oauth:state:<hex sha256(state)>`, at most 20.

- [ ] **Step 1: Write the failing tests**

```ts
it("refuses a source with an oauth2-client credential with PRO_REQUIRED and no request", async () => { /* no extension; fetch spy not called; code PRO_REQUIRED, status 402 */ });
it("keeps an oauth2-code credential through export and import, and lists it without secrets", async () => {
  // listCredentials → { name: "api", kind: "oauth2-code", profile: "generic", connected: false }; JSON has no clientSecret
});
it("never lists tokens, the client secret or the verifier", async () => { /* JSON.stringify(list) contains none of the fixture secrets */ });
it("drops tokens when tokenUrl, clientId, scope or profile changes, and keeps them for a new clientSecret", async () => { /* … */ });
it("start stores a hashed state record and answers the extension's authorizeUrl", async () => { /* KV key oauth:state:<sha256>; record has userId from routeCtx.user */ });
it("callback writes tokens and redirects connected", async () => { /* 303, Location same origin, setOAuthTokens called with the record's identity */ });
it("a second callback with the same state redirects expired and writes nothing", async () => { /* … */ });
it("a credential edited during sign-in keeps no tokens", async () => { /* identity changed → redirect error, credential unchanged */ });
it("callback without the extension redirects pro_required", async () => { /* … */ });
it("the redirect never takes a URL from the request", async () => { /* ?return=https://evil → ignored */ });
it("start refuses an http siteUrl outside development with BAD_CONFIG", () => { /* … */ });
it("the URL source sends Bearer from the token source on every page and retries once after 401", async () => {
  // page 1 401 → invalidate() → page 1 200, page 2 200 with the same token; second 401 → AUTH_FAILED
});
it("a provider gets tokens keyed by secret name for OAuth credentials only", async () => { /* … */ });
// admin
it("Connect posts oauth/start and navigates to the answer; ?oauth=connected shows a notice", async () => { /* … */ });
it("shows the redirect URL to register with a copy button", async () => { /* … */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash exec vitest run tests/unit/credentials.test.ts tests/unit/oauth-routes.test.ts tests/unit/fetcher.test.ts tests/unit/sources.test.ts tests/admin/credentials.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.2-4.4 and §10.1-10.2.
  - The callback deletes the state record with `compareAndDelete` before calling `complete`.
  - `routeCtx.user` is read only on `start` (the docs: public routes have no user).
  - The route checks the redirect target against `oauthRedirectUri`'s origin, as EmDash checks a public `Location`.
  - Check the API routes page in `emdash-docs` before writing the route options.
- [ ] **Step 4:** Run the tests, then the plugin DoD and `pnpm test:integration -- oauth`. Expected: PASS. The existing credential and URL-source tests pass unchanged.
- [ ] **Step 5:** Commit on `oauth-core`; PR "Know OAuth credentials and give extensions a sign-in callback".

---

### Task 3: Pro connectors: the OAuth engine, and OAuth for GraphQL and Sheets

**Files (Pro repo):**
- Create:
  - `packages/connectors/src/api/oauth/pkce.ts`, `oauth/urls.ts`, `oauth/tokens.ts` (exchange, refresh, client credentials, error mapping), `oauth/shopify.ts` (the callback check), `oauth/index.ts`;
  - `packages/connectors/test/servers/oauth/server.mjs`, `test/servers/oauth/global-setup.ts`.
- Modify:
  - `packages/connectors/src/config.ts`: `ConnectorFetchInput.tokens?: Record<string, TokenSource>`;
  - `src/api/graphql.ts`: `auth: "oauth"`, `credential`;
  - `src/api/google-sheets.ts`: `auth: "oauth"`, `listSpreadsheets`;
  - `src/api/index.ts`, `scripts/sync-shared.mjs` (copies `oauth/`), `test/unit/replay.ts` (the `tokens` field), `test/fixtures/shared/`.
- Test: `packages/connectors/test/unit/oauth-pkce.test.ts`, `oauth-urls.test.ts`, `oauth-tokens.test.ts`, `oauth-shopify.test.ts`, `graphql.test.ts`, `google-sheets.test.ts`, `test/docker/oauth.test.ts` (the OAuth server), `test/unit/api-entry.test.ts` (still no `node:` import).

**Interfaces:**
- Consumes: Task 1 (fixtures); W3 Task 4 (`openClient`, `GuardedFetch`, `replay`); W1 Task 8 (`apiClient`).
- Produces:

```ts
export interface TokenSource { get(): Promise<string>; invalidate(): Promise<string> }
export function pkcePair(random?: (n: number) => Uint8Array): Promise<{ verifier: string; challenge: string }>;
export function challengeOf(verifier: string): Promise<string>;
export function randomState(random?: (n: number) => Uint8Array): string;             // 32 bytes, base64url
export function authorizeUrl(input: { profile: "generic" | "google" | "shopify"; credential: OAuthCodeFields; redirectUri: string; state: string; challenge: string; scope?: string }): string;
export interface TokenAnswer { accessToken: string; refreshToken?: string; expiresAt?: number; refreshExpiresAt?: number; scope?: string }
export function exchangeCode(input: { credential: OAuthCodeFields; clientSecret?: string; code: string; verifier: string; redirectUri: string; fetch: GuardedFetch; now: () => number }): Promise<TokenAnswer>;
export function refreshToken(input: { credential: OAuthCodeFields; clientSecret?: string; refreshToken: string; fetch: GuardedFetch; now: () => number }): Promise<TokenAnswer>;          // invalid_grant → OAuthError("INVALID_GRANT")
export function clientCredentialsToken(input: { credential: OAuthClientFields; clientSecret: string; fetch: GuardedFetch; now: () => number }): Promise<TokenAnswer>;
export function revokeToken(input: { url: string; token: string; credential: OAuthCodeFields; clientSecret?: string; fetch: GuardedFetch }): Promise<void>;
export function shopifyCallbackValid(query: Readonly<Record<string, string>>, clientSecret: string): Promise<boolean>; // constant-time
export const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
export const GOOGLE_SHEETS_SCOPES: readonly string[];
export function listSpreadsheets(input: { token: TokenSource; fetch?: typeof fetch; now: () => number }): Promise<PickerAnswer>;
export class OAuthError extends ConnectorError { readonly oauthCode: string }   // AUTH_FAILED with the provider's error code
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const v of pkceCases) it(`derives the challenge for ${v.name}`, async () => { expect(await challengeOf(v.verifier)).toBe(v.challenge); });
for (const c of authorizeCases) it(`builds the ${c.name} URL byte for byte`, () => { expect(authorizeUrl(c.input)).toBe(c.url); });
for (const c of hmacCases) it(`checks Shopify's callback hmac: ${c.name}`, async () => { expect(await shopifyCallbackValid(c.query, c.secret)).toBe(c.valid); });
for (const name of tokenCases) it(`replays oauth/token/${name}`, async () => { /* replay → exchangeCode | refreshToken | clientCredentialsToken per case */ });
it("form-encodes the client ID and secret before base64 in client_secret_basic", async () => { /* basic-auth-encoding */ });
it("refuses a token_type other than Bearer", async () => { /* non-bearer-refused → AUTH_FAILED */ });
it("never puts a secret, code or verifier in an error message", async () => { /* every error case: message excludes fixture secrets */ });
it("graphql with auth oauth sends Bearer from tokens and calls invalidate once after 401", async () => { /* … */ });
it("sheets with auth oauth lists spreadsheets newest first and pages Drive", async () => { /* … */ });
// docker: the OAuth server
it("runs code + PKCE end to end and refuses a wrong verifier", async () => { /* … */ });
it("the server detects a reused rotated refresh token", async () => { /* second use of the old token → invalid_grant */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/connectors test`. Expected: FAIL.
- [ ] **Step 3:** Implement with `crypto.subtle` (`digest`, HMAC `importKey`/`sign`) and `crypto.getRandomValues` only. Compare signatures by HMAC-ing both sides and comparing the digests in constant time. The OAuth server is `node:http` with no dependencies, started by `globalSetup` on `listen(0)`, and its URL is `provide`d.
- [ ] **Step 4:** Run `node scripts/sync-shared.mjs /home/dan/Code/misc/emdash-fluximporter`, the tests, `test:docker:api` and the DoD. Expected: PASS, every OAuth fixture included.
- [ ] **Step 5:** Commit on `oauth-engine`; PR "Add the OAuth engine and sign-in for GraphQL and Google Sheets".

---

### Task 4: EmDash Pro: OAuth sign-in, token storage and refresh (folds Task 40)

**Files:**
- Create: `packages/emdash-pro/src/oauth/extension.ts` (the `OAuthExtension`), `src/oauth/token-source.ts` (cache-free; reads the credential, refreshes under the lock), `src/oauth/lock.ts` (KV `compareAndSet` lock).
- Modify:
  - `packages/emdash-pro/src/extensions.ts`: `oauth`;
  - `src/forms.ts`: GraphQL and Sheets `auth` options, `credential` fields; Sheets `spreadsheet` choice from `pro/google/spreadsheets`;
  - `src/pickers.ts`: `pro/google/spreadsheets`;
  - `src/providers.ts`: pass `input.tokens` to connectors;
  - `src/admin/index.tsx`, `src/index.workerd.ts`, `README.md` (outbound hosts, §12.1), `CHANGELOG.md`.
- Test:
  - `packages/emdash-pro/test/oauth.test.ts`, `test/oauth-lock.test.ts`, `test/providers.test.ts`, `test/pickers.test.ts`;
  - `test/admin/credentials.test.tsx`;
  - `test/integration/oauth-flow.test.ts`: the OAuth server, plus a feed server that checks Bearer.

**Interfaces:**
- Consumes: Task 2 (`OAuthExtension`, `setOAuthTokens`, `getCredential`, `oauthIdentity`, `TokenSource`); Task 3 (the engine); W1 Task 11 (the gate).
- Produces:

```ts
export const OAUTH_TOKEN_SKEW_MS = 60_000;
export const OAUTH_LOCK_MS = 30_000;
export function oauthExtension(gate: LicenceGate): OAuthExtension;
export function withRefreshLock<T>(kv: PluginContext["kv"], name: string, run: () => Promise<T>, opts?: { now?: () => number; sleep?: (ms: number) => Promise<void> }): Promise<T | "waited">;
```

- [ ] **Step 1: Write the failing tests.** Task 40's six tests, kept by name:
  - "fetches a token with the client-credentials grant and sends it as Bearer";
  - "reuses the cached token until 60 s before it expires";
  - "fetches a new token after a 401 once, then fails AUTH_FAILED";
  - "shows the token endpoint's error code and never the secret";
  - "checks the token URL like a source URL";
  - "lists an OAuth credential without its secret".

  And these:

```ts
it("stores the client-credentials token in the encrypted credential, not KV", async () => { /* KV dump has no token */ });
it("two concurrent get() calls make one refresh request and both answer the new token", async () => { /* server counts 1 refresh */ });
it("a holder that dies frees the lock after 30 s", async () => { /* fake clock */ });
it("invalid_grant on refresh marks needsReconnect and fails AUTH_FAILED naming the credential", async () => { /* … */ });
it("disconnect revokes when revokeUrl is set and deletes tokens whatever the answer", async () => { /* … */ });
it("every route, refresh and picker asks the licence gate first", async () => { /* lapsed → PRO_REQUIRED, no request */ });
it("the core alone and a lapsed licence both answer PRO_REQUIRED", async () => { /* Task 40's gate test */ });
// integration: the full flow against the OAuth server, through the core's routes, on Node and in pnpm test:cf
it("connects with code + PKCE, imports a feed with Bearer, refreshes after expiry", async () => { /* … */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL.
- [ ] **Step 3:** Implement against the local core build (Task 2).
  - `complete` exchanges the code, and for Shopify first checks `shopifyCallbackValid` and `shop`.
  - `tokenSource.get()` reads the credential and answers the token if it has more than 60 s left. Otherwise it takes the lock, re-reads (another holder may have refreshed), refreshes, and writes with `setOAuthTokens`.
  - A waiter re-reads every 500 ms for up to 30 s.
- [ ] **Step 4:** Run the Pro DoD. Then, in the plugin repo with this build linked into `sites/dev-cf`, run `pnpm test:cf`: the PKCE vectors, and the flow against the OAuth server, which `allowPrivateNetwork` reaches in development. Take screenshots of the Credentials dialog (both kinds, connected and needing reconnect) in both themes at 1280 and 390. Expected: PASS.
- [ ] **Step 5:** Commit on `emdash-pro-oauth`; PR "Sign in to APIs with OAuth in Flux Importer Pro for EmDash".

---

### Task 5: WordPress free: OAuth credential kinds and token sources

**Files (WordPress free repo):**
- Create: `src/Security/CredentialKinds.php` (registry), `src/Security/CredentialKindHandler.php` (interface), `src/Sources/Provider/TokenSource.php` (interface).
- Modify:
  - `src/Security/CredentialStore.php`: the two kinds, `setOAuthTokens()`, listing without secrets;
  - `src/Sources/Url/UrlProvider.php`: Bearer from the handler, one retry after `401`, `PRO_REQUIRED` without one;
  - `src/Sources/Provider/FetchStepInput.php` (`tokens()`), `src/Sources/Provider/FetchRunner.php`;
  - `assets/admin/js/imports/home/sources/Credentials.jsx` and `api.js`: the kinds when registered, Connect, Reconnect, Disconnect, the redirect URL, `?oauth=` on return.
- Test: `tests/Unit/Security/CredentialStoreTest.php`, `tests/Unit/Security/CredentialKindsTest.php`, `tests/Unit/Sources/Url/UrlProviderTest.php`, `tests/Unit/Sources/Provider/FetchRunnerTest.php`, `assets/admin/js/imports/home/sources/__tests__/Credentials.test.jsx`.

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `interface CredentialKindHandler { public function tokenSource(string $name): TokenSource; public function startUrl(string $name): string; }`;
  - `CredentialKinds::register(string $kind, CredentialKindHandler $h): void`, `CredentialKinds::handler(string $kind): ?CredentialKindHandler`;
  - `CredentialStore::setOAuthTokens(string $name, ?array $tokens, string $expectedIdentity, bool $needsReconnect = false): string` (`'written'` or `'identity-changed'`), `CredentialStore::identity(array $credential): string`;
  - `interface TokenSource { public function get(): string; public function invalidate(): string; }`;
  - `FetchStepInput::tokens(): array`.

- [ ] **Step 1: Write the failing tests**, twins of Task 2's core tests:
  - `test_oauth_source_without_handler_fails_pro_required`;
  - `test_oauth_credentials_round_trip_export_and_list_without_secrets`;
  - `test_identity_change_drops_tokens`;
  - `test_set_tokens_refuses_changed_identity`;
  - `test_url_source_sends_bearer_each_page_and_retries_once_after_401`;
  - Jest: "Connect posts start and navigates; ?oauth=connected shows a notice".
- [ ] **Step 2:** Run `composer test && npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. Tokens are encrypted with `SecretBox` inside the credential entry, like every credential (P14).
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS. The existing credential and URL-source tests pass unchanged.
- [ ] **Step 5:** Commit on `oauth-credential-kinds`; PR "Know OAuth credentials and let an add-on supply their tokens".

---

### Task 6: WordPress Pro: OAuth sign-in, token storage and refresh (folds WordPress Task 33)

**Files (WordPress Pro repo):**
- Create:
  - `src/OAuth/Pkce.php`, `src/OAuth/AuthorizeUrls.php`, `src/OAuth/OAuthClient.php` (exchange, refresh, client credentials, revoke), `src/OAuth/ShopifyCallback.php`;
  - `src/OAuth/StoredTokenSource.php`, `src/OAuth/OAuthRoutes.php` (`POST oauth/start` with nonce and `manage_options`; `POST oauth/disconnect`; public `GET oauth/callback` redirecting to the Sources tab), `src/OAuth/Handler.php` (implements `CredentialKindHandler`).
- Modify:
  - `src/Connectors/GraphQl/GraphQlProvider.php` and `src/Connectors/Google/SheetsProvider.php`: `auth: "oauth"`;
  - `src/Connectors/Google/SheetsPickers.php` (`google/spreadsheets`);
  - `src/Plugin.php`: registers the handler and routes behind the gate; the version gate on `CredentialKinds`;
  - the readme's outbound hosts;
  - `tests/Fixtures/shared/` (copy and `SOURCE`).
- Test: `tests/Unit/OAuth/PkceTest.php`, `AuthorizeUrlsTest.php`, `OAuthClientTest.php`, `ShopifyCallbackTest.php`, `StoredTokenSourceTest.php`, `tests/WordPress/OAuth/OAuthFlowTest.php`, `tests/WordPress/Sources/OAuthTest.php`.

**Interfaces:**
- Consumes: Task 5 (`CredentialKinds`, `setOAuthTokens`, `TokenSource`); the free plugin's `UrlGuard`, `GuardedHttp`, `OptionLock`, `SecretBox`; `Licence/Gate.php`; Task 1's fixtures.
- Produces:

```php
final class OAuthClient {
    public const SKEW_SECONDS = 60;
    /** @throws ProviderError AUTH_FAILED|CREDENTIAL_MISSING */
    public function accessToken(string $credentialName): string; // WordPress Task 33's signature, now backed by StoredTokenSource
}
final class Pkce { public static function pair(): array /* {verifier, challenge} */; public static function challenge(string $verifier): string; }
final class ShopifyCallback { public static function valid(array $query, string $secret): bool; }
```

- [ ] **Step 1: Write the failing tests.** WordPress Task 33's tests, kept by name:
  - `test_client_credentials_grant_and_bearer_sent`;
  - `test_token_cached_until_60s_before_expiry`;
  - `test_one_refresh_on_401_then_auth_failed`;
  - `test_secret_never_in_errors_or_logs`;
  - `test_token_url_checked_by_url_guard`;
  - `test_unlicensed_or_free_only_refuses_with_pro_required`;
  - `OAuthTest::test_cached_token_undecryptable_fetches_new_one`.

  And these:
  - every `pkce.json`, `authorize-urls.json`, `shopify-callback-hmac.json` and `oauth/token/*` case;
  - `test_concurrent_refresh_makes_one_request` (two processes simulated through `OptionLock`);
  - `test_replayed_state_redirects_expired`;
  - `test_edited_credential_keeps_no_tokens`;
  - `test_redirect_stays_on_admin_url`;
  - `test_invalid_grant_sets_needs_reconnect`;
  - `OAuthFlowTest::test_code_pkce_flow_against_oauth_server` (skips without `FLUX_TEST_OAUTH_URL`).
- [ ] **Step 2:** Run `vendor/bin/phpunit --filter 'OAuth|Pkce|ShopifyCallback'`. Expected: FAIL.
- [ ] **Step 3:** Implement as §4 and §12.2.
  - State records are transients under `flux_importer_pro_oauth_<sha256(state)>`, deleted before the exchange.
  - `random_bytes` for state and verifier; `hash_equals` for comparisons.
- [ ] **Step 4:** Run the WordPress DoD, with the Pro repo's OAuth server started by `node packages/connectors/test/servers/oauth/server.mjs --port 0`, which prints the URL to put in `FLUX_TEST_OAUTH_URL`. Take screenshots of the dialog. Expected: PASS.
- [ ] **Step 5:** Commit on `oauth-sign-in`; PR "Sign in to APIs with OAuth in Flux Importer Pro for WordPress".

---

## Train 5B: WordPress REST and WXR sync

### Task 7: Shared contract: the `wordpress` connector and the provider file field

**Files (plugin repo):**
- Modify:
  - `docs/shared/connectors.md`:
    - section 1, the `wordpress` row;
    - section 2.14, WordPress (§5 word for word);
    - section 2.8, the `file` field (§10.3);
    - section 4, list and reuse (§8, as a subsection every Wave 5 connector cites);
    - section 4.2, `readFile` / `file()`;
    - section 9, decisions for §16 D5, D9.
  - `docs/shared/template-format.md`: the first-release row.
- Create:
  - `docs/shared/fixtures/connectors/wordpress/<case>/exchange.json` + `expected.jsonl` | `expected.json`;
  - `connectors/wxr/<case>.xml` + `<case>.jsonl` (+ `<case>.config.json`);
  - `connectors/mirror/<case>/` (`previous.jsonl`, `listing.json`, `fetched.jsonl`, `expected.jsonl`), the list-and-reuse cases shared by Tasks 9, 13, 15, 16, 18 and 19;
  - `connectors/html-entities.json` (the title decoder's cases).
- Modify: `docs/shared/fixtures/README.md`, `packages/emdash/scripts/shared-fixtures.mjs` (`--check`: each WXR case has its `.jsonl`, each mirror case has all four files).

**Interfaces:**
- Produces:
  - **`wordpress` cases:**
    - `discover-link-header`, `discover-fallback-wp-json`, `discover-rest-route`, `no-rest-api`;
    - `posts-basic`, `pages`, `custom-type`, `paging-total-pages`, `total-changed-restart`, `total-changed-twice`;
    - `with-app-password-raw-title`, `without-password-entities`, `drafts-need-password`, `status-param-refused`;
    - `terms-by-taxonomy-not-index` (a site whose `wp:term[0]` is a custom taxonomy), `custom-taxonomy`, `featured-image`, `no-featured-image`, `meta-show-in-rest`, `acf-present`;
    - `author-embed`, `date-gmt-null-for-draft`, `name-collision`;
    - `incremental-reuse`, `incremental-new-and-gone`, `incremental-within-minute`, `full-refresh-due`, `unchanged`;
    - `auth-401-header-dropped`, `rest-no-route`, `redirect-to-www`, `server-error-retry`, `guard-refusal`, `picker-post-types`.
  - **`wxr` cases:**
    - `wxr-1.2-posts`, `wxr-1.1`, `wxr-1.0`, `pages-and-custom-type`, `statuses-filter`;
    - `featured-from-thumbnail-id`, `thumbnail-id-missing-attachment`, `terms-domains`, `custom-domain`;
    - `meta-named-only`, `meta-serialised-array`, `meta-serialised-object-kept-as-string`;
    - `comments-approved-only`, `comments-no-email-or-ip`, `zero-dates-null`, `entities-and-cdata`;
    - `not-wxr`, `external-entity-refused`, `no-items-of-type`.
  - **`mirror` cases:** `first-fetch`, `nothing-changed`, `one-changed`, `one-new`, `one-gone`, `within-minute-refetched`, `full-due-24h`, `config-changed`, `force`, `order-by-id`, `hints-merge` (used by Train 5D), `hint-deleted`, `hint-only-skips-listing`, `overflow-full`.

- [ ] **Step 1:** Write the contract text from §5, §8 and §10.3. Re-read the REST handbook pages for posts, types, taxonomies and application passwords, and note any difference in the PR.
- [ ] **Step 2:** Write the WXR fixtures. Export the `1.2` cases from a local wp-env with seeded content, then hand-trim them. Write the `1.0` and `1.1` cases by hand from those versions' namespaces. `external-entity-refused` holds a DOCTYPE with an external entity, and expects `BAD_CONFIG` with no file read.
- [ ] **Step 3:** Write the REST exchanges from the handbook's response shapes (`_embedded`, `X-WP-Total`, `X-WP-TotalPages`, `Link`), and the mirror cases.
- [ ] **Step 4:** Add the `--check` rules and run them. Expected: exit 0; exit 1 with a case's `.jsonl` deleted.
- [ ] **Step 5:** Commit on `wave-5-wordpress-contract`; PR "Add the WordPress source and provider file fields to the shared contract".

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
// ProviderFetchInput gains readFile(field: string): Promise<ReadableStream<Uint8Array> | null>
```

- [ ] **Step 1: Write the failing tests**

```ts
it("refuses a file field without accept, or with an entry that isn't an extension", () => { /* registration throws */ });
it("stores the staged upload's id, name, bytes and sha256 under the field", async () => { /* … */ });
it("readFile answers the bytes, and null for a field that isn't set", async () => { /* … */ });
it("retention keeps an upload a source names and deletes it once replaced", async () => { /* … */ });
it("deleting the source deletes its file", async () => { /* … */ });
it("the dialog uploads a file, shows its name and size, and offers Replace", async () => { /* admin */ });
```

- [ ] **Step 2:** Run the four test files. Expected: FAIL.
- [ ] **Step 3:** Implement as §10.3, through the same staged-upload path the wizard uses. The upload limit is the site's `maxSourceBytes`.
- [ ] **Step 4:** Run the plugin DoD and `pnpm test:integration -- sources`. Expected: PASS.
- [ ] **Step 5:** Commit on `provider-file-field`; PR "Let a source provider take an uploaded file".

---

### Task 9: Pro connectors: list and reuse, and the `wordpress` REST mode

**Files:**
- Create: `packages/connectors/src/api/mirror.ts`, `src/api/wordpress/rest.ts`, `wordpress/entities.ts` (the title decoder), `wordpress/records.ts` (the shared record shape), `wordpress/connector.ts`, `wordpress/index.ts`.
- Modify:
  - `packages/connectors/src/config.ts`: `ApiConnectorKind` gains `"wordpress"`; `ConnectorFetchInput.readFile?`;
  - `src/api/index.ts`;
  - `packages/connectors/test/servers/api/compose.yaml`: `wordpress` and `mariadb` by digest, `127.0.0.1:9401`;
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
export interface MirrorState { startedAt: number; fullAt: number; configHash: string; count: number }
export interface MirrorPlan { full: boolean; fetch: string[]; reuse: string[]; gone: string[]; hintOnly: boolean }
export function planMirror(input: { listing: readonly ListedItem[] | null; previous: ReadonlyMap<string, { modified: string }> | null; state?: MirrorState; configHash: string; force: boolean; now: number; hints?: readonly { id: string; deleted: boolean }[]; overflow?: boolean }): MirrorPlan;
export function readPreviousLines(stream: ReadableStream<Uint8Array> | null, idKey: string, modifiedKey: string): Promise<Map<string, { modified: string; line: string }>>;
export function writeMirror(order: readonly string[], fresh: ReadonlyMap<string, string>, reused: ReadonlyMap<string, string>): ReadableStream<Uint8Array>;
// wordpress
export const wordpress: Connector;                              // kind "wordpress", totalMs 240_000
export function discoverRestRoot(site: string, fetch: GuardedFetch): Promise<string>;
export function decodeEntities(text: string): string;
export function listPostTypes(input: { config: Record<string, unknown>; secrets: Record<string, string>; fetch: GuardedFetch; now: () => number }): Promise<PickerAnswer>;
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const name of mirrorCases) it(`plans and writes mirror/${name}`, async () => { /* planMirror + writeMirror → expected.jsonl byte for byte */ });
it("reuse equals a full fetch when nothing changed", async () => { /* two runs, second reused → identical bytes to a forced full */ });
for (const c of entityCases) it(`decodes ${c.name}`, () => { expect(decodeEntities(c.input)).toBe(c.output); });
for (const name of wordpressCases) it(`replays wordpress/${name}`, async () => { /* as W3 Task 5 */ });
it("matches embedded terms by taxonomy, never by position", async () => { /* terms-by-taxonomy-not-index */ });
it("X-WP-Total changing mid-fetch restarts once, then fails CONNECT_FAILED", async () => { /* … */ });
// docker (WordPress on 127.0.0.1:9401, plain fetch as guardedFetch)
it("reads posts with raw titles using the application password", async () => { /* … */ });
it("a second fetch after editing one post fetches only that post", async () => { /* request log: one include= */ });
it("reads a custom post type and its taxonomy", async () => { /* … */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/connectors test`. Expected: FAIL.
- [ ] **Step 3:** Implement as §5.1-5.3 and §8. Pin the WordPress and MariaDB images by digest, each published at least 14 days before the pin date (record the dates in `compose.yaml` comments).
- [ ] **Step 4:** Run the tests, `test:docker:api` and the DoD. Expected: PASS, every `wordpress` and `mirror` fixture.
- [ ] **Step 5:** Commit on `wordpress-rest-connector`; PR "Add the WordPress REST source and incremental list-and-reuse".

---

### Task 10: Pro connectors: the `wordpress` WXR mode

**Files:**
- Create: `packages/connectors/src/api/wordpress/wxr.ts` (a streaming reader: a small tokenizer over the UTF-8 stream, no DOM, a DOCTYPE with an internal subset or an external entity refused).
- Modify: `packages/connectors/src/api/wordpress/connector.ts` (`mode: "wxr"`, `file` from `input.readFile`, `url` through `guardedFetch`).
- Test: `packages/connectors/test/unit/wordpress-wxr.test.ts`, `test/unit/wordpress-wxr-memory.test.ts`.

**Interfaces:**
- Consumes: Task 9 (`records.ts`, `wordpress`); Task 7 (WXR fixtures).
- Produces:

```ts
export interface WxrOptions { postType: string; statuses: readonly string[]; meta: readonly string[]; comments: boolean }
export function wxrRecords(stream: ReadableStream<Uint8Array>, options: WxrOptions): AsyncIterable<Record<string, unknown>>; // two passes: attachments, then items
export function wxrPostTypes(stream: ReadableStream<Uint8Array>): Promise<string[]>;
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const c of wxrCases) it(`reads wxr/${c.name}`, async () => { /* → <case>.jsonl byte for byte, or the expected error */ });
it("refuses an external entity without opening anything", async () => { /* fetch and readFile spies not called again */ });
it("never outputs a comment's email, URL or IP", async () => { /* … */ });
it("keeps memory flat on a 50 MiB generated export", async () => { /* heap delta under 32 MiB */ });
it("is unchanged when the file's sha256 matches previous.state", async () => { /* … */ });
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as §5.4. The attachment map needs the whole file before items are written. The reader makes two passes over `readFile` (an upload is re-openable) or over a URL body it stages first. It never holds the file in memory.
- [ ] **Step 4:** Run the tests and the DoD. In the plugin repo with the build linked into `sites/dev-cf`, run `pnpm test:cf` with the 50 MiB case and record its CPU time in the PR (§12.1). Expected: PASS.
- [ ] **Step 5:** Commit on `wxr-reader`; PR "Read WordPress export files as a source".

---

### Task 11: EmDash Pro: the WordPress source and its presets

**Files:**
- Modify:
  - `packages/emdash-pro/src/index.ts`, `src/index.workerd.ts`: `wordpress` in `apiConnectors`;
  - `src/forms.ts`: the `wordpress` form, with the static `mode` choice, `postType` from `pro/wordpress/post-types` with `allowOther`, `statuses`, `user` and `appPassword`, `meta`, `comments`, `file` (`accept: [".xml"]`), `url`, the help of §5, `format: "jsonl"`, and `suggest: { key: "_id", html: ["content", "excerpt"] }`;
  - `src/providers.ts`: `readFile`, `guardedFetch`, `readPrevious`, `totalMs`;
  - `src/pickers.ts`;
  - `src/extensions.ts`: presets;
  - `README.md`, `CHANGELOG.md`.
- Create: `packages/emdash-pro/presets/wordpress-posts.json`, `wordpress-pages.json` (preset files per `docs/shared/presets/README.md`).
- Test: `packages/emdash-pro/test/providers.test.ts`, `test/forms.test.ts`, `test/pickers.test.ts`, `test/presets.test.ts`.

**Interfaces:**
- Consumes: Task 8 (`readFile`, file fields); Tasks 9-10 (`wordpress`, `listPostTypes`, `wxrPostTypes`); W1 Task 11 (`pickerRoutes`, the gate); the preset mechanism (emdash PR #176).
- Produces: `pro/wordpress/post-types` (rest: from the site; wxr: from the uploaded file); the two presets.

- [ ] **Step 1: Write the failing tests**

```ts
it("the Workers entry registers wordpress", () => { /* … */ });
it("passes readFile for wxr and the core's guarded fetch for rest", async () => { /* spies */ });
it("post-types lists the site's REST types, and the file's types in wxr mode", async () => { /* replay picker-post-types; wxr fixture */ });
it("each preset parses as a template and maps every key the wordpress output has", () => { /* preset files vs expected.jsonl keys */ });
it("the posts preset leaves missing entries alone", () => { /* rules.missing absent or leave */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL.
- [ ] **Step 3:** Implement against the local core build.
- [ ] **Step 4:** Run the Pro DoD. Then run `pnpm test:cf` with the build linked: a REST fetch from the Workers dev site against the WordPress container, and a WXR upload import. Walk through both presets in the dev site. Expected: PASS.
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
- Produces: the form field `type: "file"` with `accept`; the stored value `{uploadId, name, bytes, sha256}`; `FetchStepInput::file(string $field): ?string`.

- [ ] **Step 1: Write the failing tests:** the twins of Task 8's, plus "the stored file isn't reachable by URL" (an HTTP request to its path is refused).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. The limit is `wp_max_upload_size()`. Only `manage_options` with the REST nonce may upload.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `provider-file-field`; PR "Let a source provider take an uploaded file".

---

### Task 13: WordPress Pro: the WordPress source (REST and WXR)

**Files (WordPress Pro repo):**
- Create:
  - `src/Connectors/Api/Mirror.php`;
  - `src/Connectors/WordPress/WpRestClient.php`, `Entities.php`, `WxrReader.php` (XMLReader, `LIBXML_NONET`, no `LIBXML_NOENT`, DOCTYPE refused), `WordPressRecords.php`, `WordPressProvider.php` (`DeclaresLimits` 240), `WordPressStep.php`, `WordPressPickers.php`;
  - `presets/wordpress-posts.json`, `presets/wordpress-pages.json`.
- Modify: `src/Plugin.php` (registration behind the gate; the version gate on the free `file` field), the readme, `tests/Fixtures/shared/`.
- Test: `tests/Unit/Connectors/Api/MirrorTest.php`, `tests/Unit/Connectors/WordPress/EntitiesTest.php`, `WpRestProviderTest.php` (every `wordpress` fixture, in steps of a 5 s budget), `WxrReaderTest.php` (every `wxr` fixture), `tests/Integration/WordPressSourceTest.php` (skips without `FLUX_TEST_WP_URL`).

**Interfaces:**
- Consumes: Task 12 (`file()`); W3 (`previousFile`, `GuardedHttp`, `DeclaresLimits`); W1 Task 15 (`JsonlWriter`); Task 7's fixtures.
- Produces: `WordPressProvider` (kind `wordpress`); REST `flux-importer-pro/v1/wordpress/post-types`; `Mirror::plan(array $input): array` and `Mirror::write(...)`, the twins of Task 9's.

- [ ] **Step 1: Write the failing tests:**
  - every `mirror`, `wordpress`, `wxr` and `html-entities` case;
  - "the listing page, the changed-ID queue and the WXR item index survive a step boundary";
  - "a WXR step re-opens XMLReader and resumes at the next item";
  - "older free plugin: no wordpress provider and the notice names the update";
  - against the Pro repo's WordPress container: "reads posts", "one edit fetches one post".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §5, §8 and §12.2.
- [ ] **Step 4:** Start the container with the Pro repo's `pnpm --filter @fluximporter/connectors servers:api:up`. Run the WordPress DoD with `FLUX_TEST_WP_URL=http://<docker bridge gateway>:9401`, then stop it. Expected: PASS.
- [ ] **Step 5:** Commit on `wordpress-source`; PR "Offer the WordPress source in Flux Importer Pro for WordPress".

---

## Train 5C: Shopify and WooCommerce

### Task 14: Shared contract: Shopify and WooCommerce

**Files (plugin repo):**
- Modify:
  - `docs/shared/connectors.md`:
    - section 1, the `shopify` and `woocommerce` rows;
    - section 2.15, Shopify (§6 word for word);
    - section 2.16, WooCommerce (§7);
    - section 3.3, the variant child arrays;
    - section 9, decisions for §16 D4, D7, D8.
  - `docs/shared/template-format.md`: §13's example list gains variants; the first-release row.
- Create: `docs/shared/fixtures/connectors/shopify/<case>/`, `connectors/woocommerce/<case>/`.

**Interfaces:**
- Produces:
  - `SHOPIFY_API_VERSION`, fixed in this task from Shopify's versioning page on the day (§14 F12).
  - **`shopify` cases:**
    - `token-auth`, `client-credentials-auth`, `code-auth`, `version-fallforward-warning`;
    - `products-basic`, `products-paging`, `variants-over-50-followup`, `images-over-10-followup`;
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
- [ ] **Step 2:** Write the Shopify exchanges from the GraphQL Admin reference for that version. Choose the page sizes so each recorded `requestedQueryCost` is at most 1,000.
- [ ] **Step 3:** Write the WooCommerce exchanges from the REST docs, then confirm their shapes against wp-env with the pinned WooCommerce: run the requests once, compare by hand, and fix the fixtures (no live account).
- [ ] **Step 4:** Run `--check`. Expected: exit 0.
- [ ] **Step 5:** Commit on `wave-5-commerce-contract`; PR "Add Shopify and WooCommerce to the shared contract".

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
it("refuses a custom domain and names the myshopify address", () => { /* BAD_CONFIG */ });
it("keys media by GID, not by the versioned CDN URL", async () => { /* media-identity */ });
it("adds a warning, not a failure, when Shopify answers another API version", async () => { /* … */ });
it("with inventory every fetch is full", async () => { /* no reuse */ });
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as §6. Auth is `X-Shopify-Access-Token`: the `token` secret, or `input.tokens.credential.get()`. After a `401` it calls `invalidate()` once.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, every Shopify fixture.
- [ ] **Step 5:** Commit on `shopify-connector`; PR "Add the Shopify connector".

---

### Task 16: Pro connectors: WooCommerce

**Files:**
- Create: `packages/connectors/src/api/woocommerce.ts`.
- Modify: `packages/connectors/src/config.ts` (`"woocommerce"`), `src/api/index.ts`; `packages/connectors/test/servers/api/` (a `seed-woocommerce.sh` for an optional wp-env target, reached through `FLUX_TEST_WOO_URL`).
- Test: `packages/connectors/test/unit/woocommerce.test.ts`, `test/docker/woocommerce.test.ts` (skips without `FLUX_TEST_WOO_URL`).

**Interfaces:**
- Consumes: Task 14; Task 9 (`discoverRestRoot`, `planMirror`, `writeMirror`); W3 Task 4 (`openClient`).
- Produces:

```ts
export const WOO_TOTAL_MS = 240_000;
export const woocommerce: Connector;
export function wooFetchIds(input: { config: Record<string, unknown>; secrets: Record<string, string>; ids: readonly number[]; fetch: GuardedFetch; now: () => number }): Promise<Map<number, Record<string, unknown> | null>>; // for push hints (Task 22)
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const name of wooCases) it(`replays woocommerce/${name}`, async () => { /* … */ });
it("refuses http outside development", () => { /* BAD_CONFIG */ });
it("reports how far variations got when 240 s run out", async () => { /* TIMEOUT "variations of 412 of 950 products" */ });
it("sends the key in the query only with keyInQuery", async () => { /* … */ });
// docker (wp-env with the pinned WooCommerce)
it("reads a variable product with its variations", async () => { /* … */ });
it("records whether a variation edit moves the parent's date_modified", async () => { /* writes the observation to the test log for §14 F8 */ });
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as §7.
- [ ] **Step 4:** Run the tests, the Docker test with wp-env up (from the WordPress Pro repo), and the DoD. Record F8's observation in the PR. Expected: PASS.
- [ ] **Step 5:** Commit on `woocommerce-connector`; PR "Add the WooCommerce connector".

---

### Task 17: EmDash Pro: Shopify and WooCommerce, and their presets

**Files:**
- Modify:
  - `packages/emdash-pro/src/index.ts`, `src/index.workerd.ts`;
  - `src/forms.ts`: the `shopify` form, with static `auth` and `resource` choices, `shop`, `token` or `credential` (OAuth kinds with `profile: "shopify"`), `status`, `metafields`, `inventory`; the `woocommerce` form; both with `format: "jsonl"` and `suggest: { key: "_id", html: [...] }`;
  - `src/providers.ts`, `src/extensions.ts` (presets), `src/oauth/extension.ts` (the Shopify profile's fixed scopes);
  - `README.md`, `CHANGELOG.md`.
- Create: `packages/emdash-pro/presets/shopify-products.json`, `shopify-articles.json`, `woocommerce-products.json`.
- Test: `packages/emdash-pro/test/providers.test.ts`, `test/forms.test.ts`, `test/presets.test.ts`, `test/integration/children.test.ts` (variants through Wave 4's child engine).

**Interfaces:**
- Consumes: Task 4 (the OAuth extension); Tasks 15-16; Wave 4 Tasks 41-42 (child records on EmDash).
- Produces: the three presets, each with a `children` map for variants or variations (`template-format.md` §13), keyed by the variant's `_id`.

- [ ] **Step 1: Write the failing tests**

```ts
it("the Workers entry registers shopify and woocommerce", () => { /* … */ });
it("a Shopify source with authorization-code gets the credential's token source", async () => { /* … */ });
it("the Shopify sign-in asks exactly the connector's read scopes", async () => { /* authorize URL scope */ });
it("the products presets import variants as children linked to their product", async () => { /* integration through the core's child engine */ });
it("the presets leave missing entries alone", () => { /* … */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL.
- [ ] **Step 3:** Implement against the local core build.
- [ ] **Step 4:** Run the Pro DoD and `pnpm test:cf` (a WooCommerce import from the dev site against wp-env; a Shopify fetch replayed through a dev-only recorded transport, `FLUX_SHOPIFY_REPLAY=<case dir>`, development builds only). Expected: PASS.
- [ ] **Step 5:** Commit on `emdash-pro-commerce`; PR "Offer Shopify and WooCommerce sources in Flux Importer Pro for EmDash".

---

### Task 18: WordPress Pro: Shopify

**Files (WordPress Pro repo):**
- Create: `src/Connectors/Shopify/ShopifyQueries.php`, `ShopifyThrottle.php`, `ShopifyRecords.php`, `ShopifyClient.php` (over `GraphQlClient`), `ShopifyProvider.php` (`DeclaresLimits` 240), `ShopifyStep.php`, `presets/shopify-products.json`, `presets/shopify-articles.json`.
- Modify: `src/OAuth/Profiles` (Shopify scopes), `src/Plugin.php` (registration; version gate), the readme, `tests/Fixtures/shared/`.
- Test: `tests/Unit/Connectors/Shopify/ShopifyProviderTest.php` (every Shopify fixture, in steps), `ShopifyThrottleTest.php`, `tests/WordPress/Connectors/ShopifyChildrenTest.php`.

**Interfaces:**
- Consumes: Task 6 (OAuth, `StoredTokenSource`); Task 13 (`Mirror`); Task 14; W3 (`GraphQlClient`); Wave 4 WP Task 34 (children).
- Produces: `ShopifyProvider` (kind `shopify`); `ShopifyClient::fetchIds(array $ids): array` (for Task 25).

- [ ] **Step 1: Write the failing tests:**
  - every fixture through steps;
  - "a cost wait crosses steps through retryAt";
  - "the follow-up queue for long variant lists survives a step boundary";
  - "variants import as child posts linked to their product".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §6 and §12.2.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `shopify-source`; PR "Offer the Shopify source in Flux Importer Pro for WordPress".

---

### Task 19: WordPress Pro: WooCommerce

**Files:**
- Create: `src/Connectors/WooCommerce/WooClient.php`, `WooProvider.php` (`DeclaresLimits` 240), `WooStep.php`, `presets/woocommerce-products.json`; `tests/plugins/woocommerce-<version>.zip` (test-only, at least 14 days old) with `tests/plugins/SHA256SUMS`; `.wp-env.json` gains it for the test environment only.
- Modify: `src/Plugin.php`, the readme.
- Test: `tests/Unit/Connectors/WooCommerce/WooProviderTest.php` (every WooCommerce fixture, in steps), `tests/WordPress/Connectors/WooCommerceLiveTest.php` (wp-env with WooCommerce seeded).

**Interfaces:**
- Consumes: Task 13 (`Mirror`, `WpRestClient` discovery); Task 14; Wave 4 WP Task 34.
- Produces: `WooProvider` (kind `woocommerce`); `WooClient::fetchIds(array $ids): array` (for Task 25).

- [ ] **Step 1: Write the failing tests:**
  - every fixture through steps;
  - "the variation queue survives a step boundary";
  - "the zip's checksum matches SHA256SUMS" (a test that fails on a changed zip);
  - against wp-env: "reads a variable product with variations", "a second fetch after one edit fetches one product".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §7. Pin the WooCommerce release by version and checksum, published at least 14 days before the pin date.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `woocommerce-source`; PR "Offer the WooCommerce source in Flux Importer Pro for WordPress".

---

## Train 5D: Webhook push

### Task 20: Shared contract: push ingestion

**Files (plugin repo):**
- Modify:
  - `docs/shared/connectors.md`:
    - section 1, the `push` row;
    - section 2.17, the generic push source (§9.2);
    - a new section 11, "Push" (§9.1 and §9.3-9.5 word for word, the route, the headers, the answers);
    - section 2.15 and 2.16, push options for Shopify and WooCommerce;
    - section 9, decision for §16 D2.
- Create: `docs/shared/fixtures/push/signatures.json`, `push/receive/<case>.json` (request → answer and inbox effect), `push/mirror/<case>/` (`previous.jsonl`, `inbox.json`, `expected.jsonl`).

**Interfaces:**
- Produces:
  - **`signatures.json`:** `[{ receiver, name, secret, headers, body (base64), now, valid, reason? }]`:
    - generic: valid, tampered body, stale timestamp (301 s), future timestamp, reused signature within 10 minutes, the rotated secret during its 24 hours, the old secret after them, a missing `v1`, extra `v1` entries (any match counts);
    - Shopify: Shopify's documented example, a tampered body, the header in another case;
    - WooCommerce: valid, tampered, the ping with no signature (accepted as a ping only).
  - **Receive cases:** `unknown-push-id-401`, `bad-signature-401`, `too-large-413`, `rate-limited-429`, `lapsed-402`, `shopify-update-hint`, `shopify-delete-hint`, `woo-ping-200`, `woo-update-hint`, `generic-one-record`, `generic-batch`, `generic-bad-record-400`, `overflow-202-flag`, `paused-schedule-not-marked`.
  - **Mirror cases:** `generic-first`, `generic-upsert`, `generic-delete`, `generic-older-order-ignored`, `generic-union-keys`, `hint-fetch-fresh`, `hint-gone-upstream-is-delete`.

- [ ] **Step 1:** Write the contract text from §9 and §10.4. Re-read Shopify's and WooCommerce's webhook pages and note any difference in the PR.
- [ ] **Step 2:** Write the fixtures. Compute HMACs once with a throwaway script outside the repo.
- [ ] **Step 3:** Run `--check`. Expected: exit 0.
- [ ] **Step 4:** Commit on `wave-5-push-contract`; PR "Add push ingestion to the shared contract".

---

### Task 21: EmDash core: the push route

**Files:**
- Create: `packages/emdash/src/plugin/push-route.ts`.
- Modify:
  - `packages/emdash/src/sources/provider.ts`: `PushReceiver`, `FluxImporterExtensions.pushReceivers`;
  - `packages/emdash/src/plugin/sources.ts`: `pushId`, `overflow` on the row; `sources/update` lets the extension set `pushId`;
  - `packages/emdash/src/plugin/schedules.ts`: `markDueForSource`, sharing `triggerSchedule`'s due path;
  - `packages/emdash/src/plugin/routes.ts`, `src/plugin/retention.ts` (drops inbox entries older than 7 days through the receiver's `sweep`).
- Test: `packages/emdash/tests/unit/push-route.test.ts`, `tests/unit/schedules.test.ts`, `tests/integration/push.test.ts` (a fake receiver).

**Interfaces:**
- Consumes: Task 20; Task 33's trigger (`triggerSchedule`, the launch claim).
- Produces:

```ts
export const PUSH_MAX_BYTES = 1_048_576;
export const PUSH_RATE_PER_MINUTE = 600;
export const PUSH_HEADERS: readonly string[];                 // §10.4, fixed
export interface PushRequest { body: Uint8Array; headers: Readonly<Record<string, string>>; source: SourceRow; now: number }
export type PushVerdict = { ok: true; ping?: boolean } | { ok: false };
export interface PushReceiver {
  verify(input: PushRequest & { context: ProviderContext }): Promise<PushVerdict>;
  record(input: PushRequest & { context: ProviderContext }): Promise<{ accepted: number; overflow?: boolean }>; // throws ProviderError("BAD_PUSH", …, 400)
  sweep?(input: { context: ProviderContext; olderThan: number }): Promise<void>;
  require(context: ProviderContext): Promise<void>;
}
export function markDueForSource(deps: RunDeps, sourceId: string): Promise<number>;   // active schedules marked
```

- The route `push` is `public: true`, `methods: ["POST"]`, `request: { body: "bytes", maxBytes: PUSH_MAX_BYTES, headers: PUSH_HEADERS }`, `response: "raw"`. It answers `202 { success: true, data: { accepted } }`, `200` for a ping, or `400`, `401`, `402`, `413` or `429` (with `Retry-After`).

- [ ] **Step 1: Write the failing tests**

```ts
for (const c of receiveCases) it(`answers push/receive/${c.name}`, async () => { /* status, headers, receiver calls, inbox effect */ });
it("an unknown push ID and a bad signature answer the same 401 body", async () => { /* … */ });
it("counts requests per source per minute and answers 429 with Retry-After past 600", async () => { /* fake clock; KV compareAndSet */ });
it("marks every active schedule on the source due through the trigger's path, never a paused one", async () => { /* … */ });
it("makes no outbound request", async () => { /* fetch spy not called */ });
it("a site without Pro answers 401 for any push ID", async () => { /* … */ });
```

- [ ] **Step 2:** Run the test files. Expected: FAIL.
- [ ] **Step 3:** Implement as §9.3 and §10.4. Check the API routes page for `bytes` bodies and declared headers before writing the options. The release notes say the update adds public routes, which EmDash may ask to consent to (§14 F2).
- [ ] **Step 4:** Run the plugin DoD and `pnpm test:integration -- push`. Expected: PASS.
- [ ] **Step 5:** Commit on `push-route`; PR "Receive signed pushes for sources an extension handles".

---

### Task 22: Pro connectors: the push receivers, the generic `push` source and hint merging

**Files:**
- Create: `packages/connectors/src/api/push/signatures.ts`, `push/generic.ts` (parsing and coalescing records), `push/connector.ts` (kind `push`: previous ⊕ inbox), `push/hints.ts` (hint merging for Shopify and WooCommerce), `push/index.ts`.
- Modify: `packages/connectors/src/config.ts` (`"push"`; `ConnectorFetchInput.inbox?: readonly InboxEntry[]`, `overflow?: boolean`), `src/api/shopify/connector.ts` and `src/api/woocommerce.ts` (hints join the mirror plan; hint-only fetches), `src/api/index.ts`.
- Test: `packages/connectors/test/unit/push-signatures.test.ts`, `push-generic.test.ts`, `push-mirror.test.ts`, `shopify.test.ts`, `woocommerce.test.ts`.

**Interfaces:**
- Consumes: Task 20 (fixtures); Tasks 15-16 (`shopifyFetchIds`, `wooFetchIds`); Task 9 (`planMirror`).
- Produces:

```ts
export function verifyGeneric(input: { header: string | undefined; body: Uint8Array; secrets: readonly string[]; now: number; seen: (sigHash: string) => Promise<boolean> }): Promise<boolean>;
export function verifyShopify(header: string | undefined, body: Uint8Array, secret: string): Promise<boolean>;
export function verifyWoo(header: string | undefined, body: Uint8Array, secret: string): Promise<boolean>;
export interface InboxEntry { key: string; receivedAt: number; deleted: boolean; order?: string | number; record?: Record<string, unknown>; revision: string }
export function parseGenericPush(body: Uint8Array, config: { key: string; records?: string; order?: string; deleted?: string }): InboxEntry[]; // BAD_PUSH on any broken rule
export function shopifyHint(topic: string, body: Uint8Array): InboxEntry | null;
export function wooHint(topic: string, body: Uint8Array): InboxEntry | null;
export function coalesce(stored: InboxEntry | undefined, incoming: InboxEntry): InboxEntry;
export const push: Connector;                          // kind "push"
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const c of signatureCases) it(`verifies ${c.receiver}/${c.name}`, async () => { /* → c.valid */ });
for (const c of pushMirrorCases) it(`merges push/mirror/${c.name}`, async () => { /* → expected.jsonl */ });
it("an older order value doesn't replace a newer one", () => { /* coalesce */ });
it("hinted IDs are fetched fresh, the payload is never imported", async () => { /* shopify body with a stale title → output has the API's title */ });
it("a hint-only fetch skips the listing when 250 or fewer hints and no full refresh is due", async () => { /* request log */ });
it("overflow makes the next fetch full", async () => { /* … */ });
it("a hinted ID the API no longer returns leaves the output", async () => { /* … */ });
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as §9. Every comparison is constant-time over HMAC digests.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, every push fixture.
- [ ] **Step 5:** Commit on `push-receivers`; PR "Add push receivers and the generic push source".

---

### Task 23: EmDash Pro: push wiring, the inbox and Shopify subscriptions

**Files:**
- Create: `packages/emdash-pro/src/push/inbox.ts` (extension KV: `push:<sourceId>:<sha256(key)>`, bounds, compare-and-delete drain), `src/push/receivers.ts` (`PushReceiver` per kind), `src/push/shopify-subscriptions.ts` (`webhookSubscriptionCreate` and `webhookSubscriptionDelete`).
- Modify:
  - `packages/emdash-pro/src/extensions.ts`: `pushReceivers` for `shopify`, `woocommerce`, `push`;
  - `src/forms.ts`: **Push changes** on Shopify and WooCommerce; the `push` form; the push URL and secret shown once with copy buttons; Rotate;
  - `src/providers.ts`: `inbox` and `overflow` into fetch; drain after staging;
  - `src/pickers.ts`: `pro/shopify/push` turns subscriptions on and off;
  - `README.md`, `CHANGELOG.md`.
- Test: `packages/emdash-pro/test/push-inbox.test.ts`, `test/push-receivers.test.ts`, `test/shopify-subscriptions.test.ts`, `test/integration/push-flow.test.ts`.

**Interfaces:**
- Consumes: Task 21 (`PushReceiver`, `pushId`, `markDueForSource`); Task 22; Task 17.
- Produces: `INBOX_MAX_KEYS = 10_000`, `INBOX_MAX_BYTES = 52_428_800`, `INBOX_MAX_AGE_MS = 604_800_000`; `drainInbox(kv, sourceId, read: InboxEntry[]): Promise<void>`.

- [ ] **Step 1: Write the failing tests**

```ts
it("coalesces by key and keeps the newer order value", async () => { /* … */ });
it("past 10,000 keys sets overflow and stores nothing", async () => { /* … */ });
it("drains only the entries it read; a delivery during the fetch survives", async () => { /* revision changed → kept */ });
it("a failed fetch drains nothing", async () => { /* … */ });
it("turning push on creates the Shopify subscriptions with the source's push URL; off deletes them", async () => { /* replay */ });
it("every receiver asks the licence gate first", async () => { /* lapsed → 402 PRO_REQUIRED */ });
// integration, on Node and in pnpm test:cf
it("a signed generic push marks the schedule due and the next run imports the record", async () => { /* … */ });
it("a WooCommerce delivery for one product re-reads that product only", async () => { /* wp-env when FLUX_TEST_WOO_URL is set */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL.
- [ ] **Step 3:** Implement as §9.
- [ ] **Step 4:** Run the Pro DoD and `pnpm test:cf` (a push to the Workers dev site imports at the next cron tick of the dev harness). Take screenshots of the push section of each source dialog. Expected: PASS.
- [ ] **Step 5:** Commit on `emdash-pro-push`; PR "Take webhook pushes in Flux Importer Pro for EmDash".

---

### Task 24: WordPress free: mark a source's schedules due

**Files (WordPress free repo):**
- Modify: `src/Schedules/Scheduler.php` (`markDueForSource`), `src/Schedules/TriggerEndpoint.php` (shares the due path).
- Test: `tests/Unit/Schedules/SchedulerTest.php`, `tests/WordPress/Schedules/TriggerTest.php`.

**Interfaces:**
- Consumes: Task 20; WordPress Task 29's trigger.
- Produces: `Scheduler::markDueForSource(int $sourceId): int`. It marks each active schedule on the source due under the schedule lock and pause rules, with the 60 s rule, and schedules a `flux_importer_tick` at once.

- [ ] **Step 1: Write the failing tests:** `test_marks_active_schedules_due_and_skips_paused`; `test_second_mark_within_60s_is_coalesced`; `test_trigger_still_passes_its_tests` (the existing suite unchanged).
- [ ] **Step 2:** Run `vendor/bin/phpunit --filter 'Scheduler|Trigger'`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `mark-source-due`; PR "Let an add-on mark a source's schedules due".

---

### Task 25: WordPress Pro: push

**Files (WordPress Pro repo):**
- Create: `src/Push/PushRoute.php` (`POST flux-importer-pro/v1/push/(?P<push_id>[A-Za-z0-9_-]{22})`, `permission_callback` `__return_true`, raw body), `src/Push/Inbox.php` (table `{prefix}flux_importer_push`, created by `dbDelta` on activation and upgrade), `src/Push/RateLimit.php`, `src/Push/Receivers/Generic.php`, `Shopify.php`, `WooCommerce.php`, `src/Push/Signatures.php`, `src/Connectors/Push/PushProvider.php`, `src/Connectors/Shopify/ShopifySubscriptions.php`.
- Modify: `src/Connectors/Shopify/ShopifyProvider.php` and `src/Connectors/WooCommerce/WooProvider.php` (hints), `src/Plugin.php` (route, table, the version gate on `markDueForSource`), uninstall (drops the table), the readme.
- Test: `tests/Unit/Push/SignaturesTest.php` (`signatures.json`), `tests/Unit/Push/PushRouteTest.php` (every receive case), `tests/Unit/Push/MirrorTest.php` (push mirror cases), `tests/WordPress/Push/InboxTest.php`, `tests/WordPress/Push/PushFlowTest.php`.

**Interfaces:**
- Consumes: Task 24; Tasks 18-19 (`fetchIds`); Task 20.
- Produces: the route; `Inbox::record(...)`, `Inbox::read(int $sourceId): array`, `Inbox::drain(int $sourceId, array $read): void`.

- [ ] **Step 1: Write the failing tests:**
  - every signature, receive and mirror case;
  - `test_body_over_1_mib_is_413_before_reading_headers`;
  - `test_inbox_upsert_keeps_newer_order`;
  - `test_drain_keeps_rows_changed_since_read`;
  - `test_uninstall_drops_table`;
  - `PushFlowTest::test_signed_push_then_tick_imports_record`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §9 and §12.2. Comparisons use `hash_equals`.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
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
  - each covers setup (registering an OAuth client or Shopify app, the redirect URL, the `siteUrl` prerequisite), the fields, incremental runs, limits (240 s, capacity arithmetic, the Workers Paid note), outbound hosts (EmDash), the push URL and secret, errors and what each asks the user to do;
  - `src/data/integrations.ts` flips the train's cards to `Available` at release.

**Interfaces:**
- Consumes: the train's tasks merged.

- [ ] **Step 1:** Run the shared-fixture parity check from one plugin commit:
  - `node packages/emdash/scripts/shared-fixtures.mjs --check`;
  - WordPress free `composer test` with `tests/Fixtures/shared/SOURCE` equal to that commit;
  - Pro `pnpm test` and WordPress Pro `composer test`, with their `SOURCE` equal to it.

  Expected: all PASS. Any failure holds back both platforms.
- [ ] **Step 2:** Run every repo's DoD, plus `pnpm test:integration`, `pnpm test:cf` and Pro `test:docker:api`. Then walk through the train by hand on each platform:
  - 5A: connect to the OAuth server, import a feed, expire the token, re-run;
  - 5B: a REST import from the container, a WXR upload import, a re-run showing `unchanged`;
  - 5C: a WooCommerce import from wp-env with variations, a Shopify import replayed;
  - 5D: a generic push, a WooCommerce delivery from wp-env, an overflow.
- [ ] **Step 3:** Check the supply chain: no new runtime dependency (`git diff` of every `package.json` and `composer.json` since the last release shows test-only additions), and every pin is at least 14 days old.
- [ ] **Step 4:** Open the version and docs PRs: "Release <version>" on the plugin and both WordPress repos (only where the train changes them), "Release Flux Importer Pro <version> for EmDash", and "Document <train's integrations>" on the site. Merge the docs PR only when the release is live.
- [ ] **Step 5:** Ask the owner for the go on each publish and tag, and publish nothing without it. After the go: the core tag (npm via `release.yml`) where there is one, the Pro release, both WordPress releases, then the site's `sync-version.yml`.

---

## Tasks 27-36: Articles (gated: each pair starts only when its train's release is live)

Each article is its own task and PR on the site repo. All articles of a live train can run in parallel. Each follows
the same steps:

- [ ] **Step 1:** Run the keyword check (`.superpowers/sdd/articles/2026-12-09-site-articles-design.md`). It picks the title, slug and angle, not whether the page exists. For 5B, check against the free guide "Keep WordPress and EmDash in sync while you migrate" so the two don't compete for the same query.
- [ ] **Step 2:** Capture from a real import with the owner's account. Take screenshots at 1280 wide in the existing style. Record two or three animations (connecting or signing in, mapping, the run result) with W1 Task 19's `tools/animations`, each at most 1,048,576 bytes, with a poster. No token, secret, push URL or store domain the owner hasn't approved appears in any frame.
- [ ] **Step 3:** Write it per the guides design:
  - say first what the free plugin already does (§17 "Free first"), then show what Pro adds;
  - a `GuideCTA placement="top" integration="<slug>"` and an end `GuideCTA`;
  - links to the docs page, `/pricing/` and the other platform's article;
  - no paid service offered.
- [ ] **Step 4:** Run the site DoD, and check the page's weight against an existing guide (only lazy media added). The PR is named in the table. The owner requests indexing in Search Console after deploy.

| Task | Train | File under `src/content/docs/guides/` | Account | PR |
| --- | --- | --- | --- | --- |
| 27 | 5A | `import-from-oauth-apis-into-emdash.mdx` | the owner's Google OAuth client; a client-credentials API account (§15 Q5) | "Add the OAuth APIs guide for EmDash" |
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
  - §3 (approaches): reflected in Tasks 9, 15-17, 22.
  - §4: Tasks 1-6 (4.6: Tasks 3, 4, 6).
  - §5: Tasks 7, 9-11, 13.
  - §6: Tasks 14, 15, 17, 18.
  - §7: Tasks 14, 16, 17, 19.
  - §8: Tasks 7, 9, 13, 15, 16.
  - §9: Tasks 20-25.
  - §10.1-10.2: Tasks 2, 5. §10.3: Tasks 8, 12. §10.4: Tasks 21, 24, 25.
  - §11: Tasks 1, 3, 7, 9, 14, 16, 19, 20.
  - §12: Tasks 4, 10, 11, 13, 17, 23, 25, 26.
  - §13-16: owner review.
  - §17: Tasks 27-36.
  - §18: Task 26, Tasks 27-36.
- **Folded tasks.** Task 40's six tests are in Task 4 Step 1, and its gate test too. WordPress Task 33's seven tests are in Task 6 Step 1. Task 39 step 2 is Task 1.
- **Names used across tasks** are those of the Interfaces blocks:
  - core and WordPress free: `StoredCredential`, `OAuthTokens`, `oauthIdentity`, `setOAuthTokens`, `TokenSource`, `OAuthExtension`, `OAuthStateRecord`, `oauthRedirectUri`, `ProviderFileValue`, `readFile`, `PushReceiver`, `PushVerdict`, `markDueForSource`, `CredentialKinds`, `CredentialKindHandler`;
  - connectors: `pkcePair`, `challengeOf`, `authorizeUrl`, `exchangeCode`, `refreshToken`, `clientCredentialsToken`, `shopifyCallbackValid`, `SHOP_DOMAIN`, `listSpreadsheets`, `planMirror`, `writeMirror`, `wordpress`, `wxrRecords`, `shopify`, `shopifyFetchIds`, `woocommerce`, `wooFetchIds`, `verifyGeneric`, `verifyShopify`, `verifyWoo`, `InboxEntry`, `coalesce`, `push`;
  - EmDash Pro: `withRefreshLock`, `drainInbox`.
- **Task count:** 36: 26 build tasks (four contract tasks, 21 platform tasks, one release-prep task run once per train) and 10 articles, in seven groups (G0-G6).
