# Week 1: shared specs, licence service, legal pages, source providers, JSONata in PHP — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking. Task 0 runs first and alone: it proves Facts V1-V5 and changes no tracked file; a failed fact gates the tasks it names. Then the five streams run in parallel (see "Parallel execution"); inside a stream, tasks run in order. Each task stands alone: its Interfaces block names everything it uses from other tasks.

**Goal:** The foundations both tracks build on: the shared template-format and connector specs, a working licence service on Paddle sandbox, the Terms, Refund and Licence pages, a source-provider extension point in the EmDash core, and a decision on JSONata in PHP.

**Architecture:** Five independent streams in four repos. The specs are documents in the plugin repo. The licence service is a new private repo: a Cloudflare Worker with D1 that verifies Paddle webhooks, keeps licences and activations, and answers the plugins' activation API. The EmDash core gains a `SourceProvider` interface that a wrapper package (Pro, next plan) passes to `createPlugin`; the core ships no Pro code. The WordPress spike answers one question with evidence and changes no product code.

**Tech Stack:** Plugin repo as today (TypeScript 5.9 strict ESM, Vitest 4.1, Biome 2, EmDash 1.6). Licence service: TypeScript, Wrangler 4, D1, `@cloudflare/vitest-pool-workers`, no other runtime dependency. Site: Astro 7.3.7 + Starlight 0.42.10 as today. WordPress spike: PHP 8.1, Composer.

**Spec:** `docs/superpowers/specs/2026-11-30-flux-two-platforms-pro-design.md` (approved, PR #43). Its "Decisions" table is binding, including the rows marked "designer's call".

## Global Constraints

- Repos and paths: plugin `FluxImporter/emdash` at `/home/dan/Code/misc/emdash-fluximporter`; site `FluxImporter/fluximporter-site` at `/home/dan/Code/misc/fluximporter-site`; WordPress rewrite `FluxImporter/fluximporter` at `/home/dan/Code/misc/fluximporter`; licence service: new private repo `FluxImporter/licence-service` at `/home/dan/Code/misc/flux-licence-service` (Task 3 creates it).
- Every change lands through a branch and a pull request merged into `main`; branch names describe the work; commit and PR text has no AI attribution (no `Co-Authored-By`, no "Generated with"). Stage files by name, never `git commit -a` (the plugin repo has a dirty tracked `sites/dev/emdash-env.d.ts`).
- Paddle: sandbox only in this plan (`paddle-sandbox` MCP). Every Flux webhook and catalog item is recognised by `custom_data.app === "fluximporter"`; anything else is acknowledged with 200 and ignored. Sandbox price IDs (from the catalog created 2026-11-30): Site first-year `pri_01m8nvfjhg316qbm16znpc38sn`, renewal `pri_01m8nvfjpj9xcnxxzcty403gkp`; Studio `pri_01m8nvfk1xjvq0nkab1np6tn16`, `pri_01m8nvfk69jwjsedfcbnws1q8e`; Agency `pri_01m8nvfkgn9tgd3npn2qaaedpv`, `pri_01m8nvfknanb4dx4ex37qp5mks`. They live in the Worker's `wrangler.jsonc` `vars`, not in code.
- Secrets (Paddle API key, webhook secret, email credentials) only via `wrangler secret put`; never in the repo, never printed in logs or PR text.
- Seats: Site 1, Studio 5, Agency unlimited (`null`). Licence statuses: `active`, `past_due`, `lapsed`, `revoked`.
- Production-domain rule (spec "Production site", verbatim): a site's domain (host without `www.`). Not counted: `localhost`, IP addresses, `*.local`, `*.test`, `*.localhost`, `*.example`, hosts starting `staging.`, `stage.`, `dev.`, `preview.`, and preview domains `*.pages.dev`, `*.workers.dev`, `*.vercel.app`, `*.netlify.app`.
- Runtime gating (spec, verbatim values): cache an activation check 7 days; work offline from a cached activation 30 days; lapsed keeps activated sites working; revoked stops at the next check.
- Terms values (spec): Romanian law, courts of Iași; liability capped at fees paid in the previous 12 months; Pro support by email, first reply within 2 business days; a refund ends the licence; 30-day no-questions refund; the business details from `fluximporter-site/src/data/business.ts`.
- EmDash code: check the EmDash docs (Docs MCP `search_docs` or llms.txt) before any EmDash-specific API; never guess. Node ≥ 22.16 via `source ~/.nvm/nvm.sh && nvm use >/dev/null &&` in the plugin repo. `cat` is aliased to `cat -n`: write files with the editor tools, not heredocs.
- Definition of done per repo: plugin `pnpm format && pnpm typecheck && pnpm lint && pnpm test`; site `pnpm build && pnpm typecheck && pnpm check-links`; licence service `pnpm typecheck && pnpm test`; WordPress spike `composer test` still passes on its branch.

## Review Focus

1. **A webhook delivered twice, out of order, or for agentbolt.dev.** Expected: one licence per transaction; a `subscription.created` before `transaction.completed` still ends with one licence and a scheduled renewal price; an agentbolt event changes nothing. Tests: Task 4 ("ignores another app's event", "is idempotent on notification_id", "creates one licence when subscription.created arrives first").
2. **Domain counting edge cases.** `www.shop.com` and `shop.com` count once; `Shop.COM.` normalises; `staging.shop.com`, `shop.pages.dev`, `127.0.0.1`, `[::1]` are free; Agency never hits a limit; re-activating the same domain doesn't use a second seat. Tests: Task 5 (`productionDomain` table, "reuses the seat for the same domain", "never limits Agency").
3. **A refund after activations, and a lapse.** Expected: refund (`adjustment.updated` approved refund on the licence's transaction) sets `revoked`, and `status` answers `revoked` for every activation; a lapse keeps `status` `ok` for existing activations and refuses new ones with `LICENCE_LAPSED`. Tests: Task 6.
4. **A forged or stale webhook.** Wrong signature, missing header, timestamp older than 5 minutes: 401, nothing stored. Tests: Task 4.
5. **A source provider that throws, returns too much, or is missing.** Expected: the source row gets `lastError` with the provider's code, no staged file is left behind on failure, a file over `maxSourceBytes` is refused with `TOO_LARGE`, and a source whose `kind` has no registered provider fails with `PROVIDER_MISSING` (409) instead of crashing. Tests: Task 8.

---

## Facts this plan relies on

| # | Fact | Status |
| --- | --- | --- |
| V1 | **A wrapper package can be a native plugin entrypoint.** A descriptor with `entrypoint: "@fluximporter/emdash-pro"` whose module exports `createPlugin(options)` returning the core's `createPlugin(options, { sourceProviders })` loads in EmDash 1.6 on Node and workerd, with the same plugin `id`, storage and admin entry. Descriptor `options` must be JSON-serialisable; providers are passed in code, not options. | Unverified → Task 0; gates Task 8's export shape (fallback: the core reads providers from a module-level registry the wrapper fills before `createPlugin` runs) |
| V2 | **Paddle Billing webhook signatures** are `Paddle-Signature: ts=<unix>;h1=<hex>` with `h1 = HMAC-SHA256(secret, "<ts>:<raw body>")`; sandbox notification settings can be created through the API and simulations can fire `transaction.completed`, `subscription.created` and `adjustment.updated`. | Unverified → Task 0 reads Paddle's docs; Task 7 proves it live against the deployed Worker (no third-party request bins); gates Tasks 4 and 7 |
| V3 | **The renewal switch:** `subscriptions.update(id, { items: [{ price_id: <renewal>, quantity: 1 }], proration_billing_mode: "do_not_bill" })` on a just-created yearly subscription changes the next renewal's amount without charging now. | Unverified → Task 0 in sandbox with a test card transaction; gates Task 6 (fallback: `scheduled_change` is not available for price swaps; then swap on `transaction.completed` of the renewal is impossible, so use the same call later, on `subscription.updated` with `next_billed_at` within 30 days) |
| V4 | **Email from the Worker:** whether Cloudflare's Email Service (sending) is available on account `15c5a533e80669c68347367dba1c237c` for `fluximporter.com`. | Unverified → Task 0 (`cloudflare:cloudflare-email-service` skill); gates Task 7's email step (fallback: key on the success page only, email step reported as open) |
| V5 | **A maintained JSONata implementation for PHP** exists, or none does. | Unverified → Task 10 is the spike |

Read while drafting (plugin repo at `c220f89`): the core descriptor passes `options` through (`src/index.ts:9-20`); `createPlugin(_options)` builds the plugin (`src/plugin/definition.ts:116`); a URL source is fetched only through `fetchSource` (`src/plugin/sources.ts:313`) which calls `downloadSource` (`src/sources/fetcher.ts:185`) and stores `LastFetch` (`fetcher.ts:30-44`) on `SourceRow` (`sources.ts:22-36`).

## File map

- Plugin repo: `docs/shared/template-format.md`, `docs/shared/connectors.md` (Task 1); `src/sources/provider.ts`, changes to `src/plugin/sources.ts`, `src/plugin/definition.ts`, `src/index.ts`, `tests/unit/source-provider.test.ts` (Task 8); docs page `fluximporter-site/src/content/docs/emdash/reference/source-providers.md` is NOT added (the extension point is undocumented until Pro ships).
- Licence service (new): `src/index.ts` (router), `src/paddle.ts` (signature, event parsing), `src/licences.ts` (D1 data), `src/domains.ts` (`productionDomain`), `src/api.ts` (plugin API), `src/email.ts`, `migrations/0001_init.sql`, `wrangler.jsonc`, `test/*.test.ts`.
- Site: `src/components/legal/Terms.astro`, `RefundPolicy.astro`, `LicencePage.astro`, the three `.mdx` pages, `src/data/faq.ts` (two answers) (Task 9).
- WordPress repo: `spikes/jsonata/` only (Task 10).

## Parallel execution

Task 0 alone. Then streams in parallel: **A** Task 1 · **B** Tasks 3 → 4 → 5 → 6 → 7 · **C** Task 8 · **D** Task 9 · **E** Task 10. Task 2 (shared spec review) after Task 1.

---

### Task 0: Verify Facts V1-V4

**Files:** none tracked; notes in `.superpowers/wt/week1/facts.md` (plugin repo, untracked).

- [ ] **Step 1: V1.** Read EmDash's docs on native plugin descriptors (`search_docs` "native plugin descriptor entrypoint options"). In `.superpowers/wt/week1/wrapper/`, make a throwaway package `wrapper-probe` whose `index.ts` exports `createPlugin(o)` calling `@fluximporter/emdash`'s `createPlugin(o)`, link it into `sites/dev` (temporarily, restore after), set the descriptor `entrypoint` to it, run `pnpm dev`, and check: the plugin is listed as `fluximporter`, `/_emdash/admin/plugins/fluximporter/imports` opens, `sources/list` answers. Repeat on `sites/dev-cf` (`FLUX_CF_PORT`). Record pass/fail and the exact descriptor shape.
- [ ] **Step 2: V2.** Read Paddle's "Verify webhook signatures" page; record the header format and the tolerance Paddle recommends.
- [ ] **Step 3: V3.** In sandbox: create a customer and address, a transaction for Site first-year (`collection_mode: "automatic"` needs a card, so use the sandbox checkout with test card `4242 4242 4242 4242` through a `client.transactions.create` checkout URL opened in Playwright, or `collection_mode: "manual"` and mark paid if Paddle allows); then call the V3 update and `subscriptions.get` to read `next_billed_at` and the recurring items' price. Record the result and the subscription ID; cancel it afterwards.
- [ ] **Step 4: V4.** Follow the `cloudflare:cloudflare-email-service` skill to check sending availability for the account and domain. Record yes/no and what setup it needs.
- [ ] **Step 5:** Write the results into `facts.md` and report them; a failed V-fact goes to the tasks it gates with its fallback.

### Task 1: Shared template format and connector specs

**Files:** Create `docs/shared/template-format.md`, `docs/shared/connectors.md` (plugin repo).

**Interfaces:** Produces the two documents the EmDash/Pro and WordPress plans cite by section.

- [ ] **Step 1:** `template-format.md`: state that EmDash template v1 (fluximporter.com/emdash/reference/template-format/) is the shared format, then specify, with one complete JSON example each: the `target` block (`entity` `post`|`user`|`term`, `postType`, `taxonomy`; required on WordPress, ignored by EmDash); WordPress field targets (core names, `meta:<key>`, third-party `acf:<field>`); the `blocks` field type (`"layout": { "pattern": "<slug or wp_block id>" }`, placeholder syntax `{{path}}` with dot paths, contexts: rich text, `url`/`href`/`alt`/`src` attributes, image blocks through media); what each platform does with keys it doesn't support (EmDash: rejects `blocks`; WordPress: ignores `collection`, maps `locale` later); the filter-operator mapping table from the WordPress rewrite's operators (`equals` … `regex`, see its `RECREATE_PROMPT.md` §11) to template `filter` expressions.
- [ ] **Step 2:** `connectors.md`: one section per connector (FTP, FTPS, SFTP, SQL Server) with the config fields and types from the spec's table, the output (newest file matching path/glob; SQL rows as JSON Lines, one object per row, column names as keys, `Date` as ISO 8601, binary as base64), change detection (size + mtime; SHA-256 of the JSON Lines for SQL), limits (refuse over the site's `maxSourceBytes` with `TOO_LARGE`), error codes (`CONNECT_FAILED`, `AUTH_FAILED`, `NOT_FOUND`, `TOO_LARGE`, `QUERY_FAILED`, `TIMEOUT`), timeouts (connect 15 s, total 120 s, as URL sources), and the Relay protocol (`GET /health`, `GET|HEAD /v1/sources/<name>` with `Authorization: Bearer`, `ETag` = the SHA-256, error body `{ "error": { "code", "message" } }`).
- [ ] **Step 3:** `pnpm format`, then commit on branch `shared-specs` and open the PR.

### Task 2: Review of the shared specs

- [ ] **Step 1:** A fresh reviewer reads Task 1's two documents against the spec and the WordPress rewrite's `RECREATE_PROMPT.md` §7-11, and lists contradictions or gaps; fix them on the same branch; merge.

### Task 3: Licence service repo and schema

**Files:** Create the repo with `package.json`, `tsconfig.json`, `wrangler.jsonc`, `vitest.config.ts`, `migrations/0001_init.sql`, `src/index.ts`, `src/licences.ts`, `test/licences.test.ts`, `README.md`, `.gitignore`.

**Interfaces:** Produces
- `type Tier = "site" | "studio" | "agency"`; `type LicenceStatus = "active" | "past_due" | "lapsed" | "revoked"`;
- `interface Licence { key: string; tier: Tier; status: LicenceStatus; email: string; paddleCustomerId: string; paddleSubscriptionId: string | null; paddleTransactionId: string; renewsAt: string | null; createdAt: string; updatedAt: string }`;
- `seatsFor(tier: Tier): number | null` (1, 5, null);
- `newLicenceKey(): string` → `FLUX-` + 4 groups of 5 Crockford base32 characters from `crypto.getRandomValues` (100 bits), e.g. `FLUX-7K2QD-M9XRT-04HNB-WZ3FE`;
- D1 functions in `src/licences.ts`: `getLicence(db, key)`, `getLicenceByTransaction(db, txnId)`, `getLicenceBySubscription(db, subId)`, `insertLicence(db, l)`, `setStatus(db, key, status, renewsAt?)`, `listActivations(db, key)`, `upsertActivation(db, a)`, `deleteActivation(db, key, platform, domain)`, `seenEvent(db, notificationId): Promise<boolean>` (inserts, returns `true` if it already existed).

- [ ] **Step 1:** `gh repo create FluxImporter/licence-service --private`, clone to the path in Global Constraints, scaffold with Wrangler 4 (`main: src/index.ts`, `compatibility_date` today, D1 binding `DB`, `vars` with the six price IDs as `PRICE_SITE_FIRST` … `PRICE_AGENCY_RENEWAL` and `PADDLE_ENV = "sandbox"`).
- [ ] **Step 2:** `migrations/0001_init.sql`: tables `licences` (columns as `Licence`, `key` primary key, unique `paddle_transaction_id`, index on `paddle_subscription_id`), `activations` (`licence_key`, `platform` CHECK in `emdash`,`wordpress`,`relay`, `domain`, `counted` INTEGER 0/1, `first_seen`, `last_seen`, primary key `(licence_key, platform, domain)`), `events` (`notification_id` primary key, `received_at`).
- [ ] **Step 3: Tests** (`test/licences.test.ts`, vitest-pool-workers with the migration applied): `newLicenceKey` matches `/^FLUX(-[0-9A-HJKMNP-TV-Z]{5}){4}$/` and 1,000 keys are distinct; insert/get round trip; `seenEvent` returns `false` then `true`; `upsertActivation` twice keeps one row and updates `last_seen`.
- [ ] **Step 4:** Implement; `pnpm typecheck && pnpm test` pass; commit, PR, merge.

### Task 4: Paddle webhooks: verification and purchases

**Files:** Create `src/paddle.ts`, `test/paddle.test.ts`; modify `src/index.ts`.

**Interfaces:** Consumes Task 3. Produces `verifySignature(secret: string, header: string | null, body: string, now: number): Promise<boolean>` (5-minute tolerance) and the route `POST /paddle/webhook`.

- [ ] **Step 1: Tests:** "rejects a missing or wrong signature with 401"; "rejects a timestamp older than 5 minutes"; "ignores another app's event" (`custom_data.app` absent or `"agentbolt"` on the transaction's items' price: 200, no row); "creates a licence on transaction.completed" (tier from the price's `custom_data.tier`, email from the event's customer, status `active`, key format); "is idempotent on notification_id"; "creates one licence when subscription.created arrives first" (the subscription handler waits for the licence: it stores `paddleSubscriptionId` when the licence exists, else upserts by `transaction_id` from the subscription's `transaction_id` field).
- [ ] **Step 2:** Implement; the event payload fields used are listed in a comment with the Paddle docs URL they come from (Fact V2). The customer's email comes from `client` call `customers.get` only if the event lacks it: prefer the event's `customer` include; if absent, the service calls Paddle's API with `PADDLE_API_KEY` (secret).
- [ ] **Step 3:** Tests pass; commit, PR, merge.

### Task 5: Plugin API: activate, status, deactivate

**Files:** Create `src/domains.ts`, `src/api.ts`, `test/domains.test.ts`, `test/api.test.ts`; modify `src/index.ts`.

**Interfaces:** Produces `productionDomain(host: string): string | null` (normalised domain, or `null` when not counted) and:
- `POST /v1/activate` body `{ key, domain, platform }` → 200 `{ status, tier, seats: { used, allowed: number | null } }`; errors `{ error: { code, message } }`: `LICENCE_NOT_FOUND` 404, `LICENCE_REVOKED` 403, `LICENCE_LAPSED` 403 (new domain only), `SITE_LIMIT` 409, `BAD_REQUEST` 400;
- `GET /v1/status?key=&domain=&platform=` → 200 `{ status: "ok" | "revoked" | "not_activated", licence: LicenceStatus, checkAgainAfter: <ISO, now + 7 days> }`;
- `POST /v1/deactivate` body `{ key, domain, platform }` → 200 `{ deactivated: true }`.

- [ ] **Step 1: Tests** (`domains.test.ts`, one table): `www.Shop.COM.` → `shop.com`; `shop.com` → `shop.com`; `localhost`, `127.0.0.1`, `[::1]`, `site.local`, `site.test`, `site.localhost`, `site.example`, `staging.shop.com`, `stage.shop.com`, `dev.shop.com`, `preview.shop.com`, `x.pages.dev`, `x.workers.dev`, `x.vercel.app`, `x.netlify.app` → `null`; `shop.co.uk` → `shop.co.uk`; `blog.shop.com` → `blog.shop.com` (a subdomain is its own site).
- [ ] **Step 2: Tests** (`api.test.ts`): "activates a production domain and counts it"; "reuses the seat for the same domain" (www and apex); "does not count a staging domain"; "refuses a second production domain on Site with SITE_LIMIT"; "allows five on Studio, refuses the sixth"; "never limits Agency" (20 domains); "refuses a new domain on a lapsed licence, keeps the old one ok"; "answers revoked for a revoked licence"; "deactivate frees the seat".
- [ ] **Step 3:** Implement; CORS off (server-to-server only); rate limiting is out of scope. Tests pass; commit, PR, merge.

### Task 6: Subscription lifecycle, renewal price, refunds

**Files:** Modify `src/paddle.ts`; create `test/lifecycle.test.ts`.

**Interfaces:** Consumes Tasks 3-5 and Fact V3.

- [ ] **Step 1: Tests** with a mocked Paddle API (`fetch` mock): "on subscription.created, switches the items to the tier's renewal price with do_not_bill" (asserts the request body); "does not switch twice" (a second event for the same subscription); "maps subscription.updated past_due → past_due, active → active"; "on subscription.canceled sets lapsed and keeps activations"; "on adjustment.updated with action refund and status approved for the licence's transaction sets revoked"; "a partial refund or a credit does not revoke".
- [ ] **Step 2:** Implement with the Paddle REST API (`https://sandbox-api.paddle.com` when `PADDLE_ENV = "sandbox"`, else `https://api.paddle.com`), `Authorization: Bearer ${PADDLE_API_KEY}`. Tests pass; commit, PR, merge.

### Task 7: Key delivery, deploy and the sandbox end-to-end

**Files:** Create `src/email.ts`, `test/checkout.test.ts`; modify `src/index.ts`, `wrangler.jsonc`, `README.md`.

**Interfaces:** Produces `GET /v1/checkout/:transactionId` → 200 `{ key, tier }` once the licence exists, 202 `{ pending: true }` before, 404 for an unknown or non-Flux transaction (the success page polls it, next plan).

- [ ] **Step 1: Tests:** pending then ready; unknown → 404.
- [ ] **Step 2:** `src/email.ts`: if Fact V4 holds, send the key email (from `licences@fluximporter.com`, subject "Your Flux Importer Pro licence key", plain text with the key, tier, seats, how to activate on EmDash and WordPress with links to the docs root, and the support address `enquiry@fluximporter.com`) after a licence is created; else skip and record the gap in the README.
- [ ] **Step 3:** Deploy: create the D1 database, apply the migration, set secrets (`PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`), deploy to a custom domain `licences.fluximporter.com` (zone `fluximporter.com`).
- [ ] **Step 4:** Create the sandbox notification setting through the Paddle MCP (destination `https://licences.fluximporter.com/paddle/webhook`, events `transaction.completed`, `subscription.created`, `subscription.updated`, `subscription.canceled`, `adjustment.updated`), put its secret in `PADDLE_WEBHOOK_SECRET`.
- [ ] **Step 5:** End to end in sandbox: buy Pro Site with the test card (as in Task 0 Step 3), then: the licence exists, `/v1/checkout/<txn>` returns its key, the subscription's next billing uses the renewal price, `activate` for `example-shop.com` succeeds and a second domain returns `SITE_LIMIT`; refund the transaction in sandbox and `status` answers `revoked`. Record the IDs in the README's "Sandbox check" section; commit, PR, merge.

### Task 8: Source providers in the EmDash core

**Files:** Create `packages/emdash/src/sources/provider.ts`, `packages/emdash/tests/unit/source-provider.test.ts`; modify `src/plugin/sources.ts` (`SourceRow`, `CreateSourceInput`, `fetchSource`), `src/plugin/definition.ts` (`createPlugin`), `src/index.ts` (exports), the `sources/create` and `sources/update` route schemas in `src/plugin/routes.ts`.

**Interfaces:** Produces, exported from `@fluximporter/emdash` (Fact V1's shape):
```ts
export interface SourceProvider {
	/** Stored on the source row as `kind`; `"url"` is reserved for the built-in URL source. */
	kind: string;
	/** Validates and normalises a source's config; throws ProviderError("BAD_CONFIG", …). */
	parseConfig(config: unknown): Record<string, unknown>;
	/** Writes the source's current content into a staged upload and returns what fetchSource stores. */
	fetch(input: ProviderFetchInput): Promise<ProviderFetchResult>;
}
export interface ProviderFetchInput {
	config: Record<string, unknown>;
	secrets: Record<string, string>;
	previous?: LastFetch;
	force: boolean;
	stage: (body: ReadableStream<Uint8Array> | Uint8Array, bytes?: number) => Promise<{ uploadId: string; sha256: string; bytes: number }>;
	limits: FetchLimits;
	now: () => number;
}
export type ProviderFetchResult = { changed: false; fetch: LastFetch } | { changed: true; fetch: LastFetch };
export class ProviderError extends Error { constructor(code: string, message: string, httpStatus?: number) }
export interface FluxImporterExtensions { sourceProviders?: readonly SourceProvider[] }
export function createPlugin(options?: FluxImporterOptions, extensions?: FluxImporterExtensions): ReturnType<typeof definePlugin>;
```
`SourceRow` gains optional `kind?: string` (absent = `"url"`) and `config?: Record<string, unknown>`; for a non-url kind, `url` is absent. Secrets for providers reuse the credentials store: `config` may name credentials, which `fetchSource` resolves into `secrets` by name.

- [ ] **Step 1: Tests** (`source-provider.test.ts`, with a fake provider `kind: "fake"` that stages given bytes): "creates a fake source with parsed config and no url"; "rejects a config parseConfig refuses with BAD_CONFIG (400)"; "fetches through the provider and stores lastFetch"; "reports unchanged when the provider says so and keeps the staged file"; "stores the provider's error code in lastError and leaves no staged file"; "refuses more than maxSourceBytes with TOO_LARGE" (the `stage` helper enforces the limit); "fails with PROVIDER_MISSING (409) for a kind no provider registered"; "url sources behave exactly as before" (the existing sources tests pass unchanged); "rejects a provider whose kind is url" at `createPlugin`.
- [ ] **Step 2:** Implement: `fetchSource` dispatches on `kind`; the `stage` helper wraps `EmDashUploads` with the same length/limit handling `downloadSource` uses on Workers (reuse its internals, don't copy them). Routes accept `{ kind, config }` for non-url kinds; MCP `list_sources` shows `kind` and never `config` values that name credentials' values.
- [ ] **Step 3:** `pnpm format && pnpm typecheck && pnpm lint && pnpm test` pass; commit on `source-providers`, PR, CI green, merge. No version bump (released with 0.9.0 or later).

### Task 9: Terms, Refund policy and Licence pages

**Files:** Create `src/components/legal/Terms.astro`, `RefundPolicy.astro`, `LicencePage.astro` (as `PrivacyPolicy.astro`: Marketing frame, `UPDATED`, `.policy` styles moved into a shared `src/components/legal/policy.css` or a `LegalPage.astro` wrapper used by all four); replace `src/content/docs/{terms,refund-policy,licence}.mdx` bodies; modify `src/data/faq.ts` (answers for "What counts as a site?" and "How much is the renewal, and does it renew automatically?"); remove `LegalStub.astro` if nothing uses it.

- [ ] **Step 1:** Terms sections: who the terms are between (Paddle as merchant of record for Pro purchases, the PFA for services and for the licence itself; business details from `BUSINESS`); licences and plans (tiers and seats, production-site rule in plain words, lapse behaviour); payment and renewal (yearly, renewal price, automatic, cancel any time from Paddle's customer portal or by email); refunds (30 days, a refund ends the licence, link to Refund policy); support (Pro, email, first reply within 2 business days); liability (cap: fees paid in the previous 12 months; nothing limits liability the law doesn't allow to be limited); changes (notice by email, 30 days before they apply to a renewal); governing law and courts (Romanian law, courts of Iași; EU consumers keep their mandatory rights); contact.
- [ ] **Step 2:** Refund policy: 30-day no-questions refund from purchase, through Paddle (link to Paddle's buyer help) or by email; what a refund does (licence revoked, activated sites stop using Pro at their next check); renewals are refundable within 30 days of the renewal charge; services are refunded per their quote.
- [ ] **Step 3:** Licence page: Core under MIT (existing text); Flux Importer Pro for EmDash and Flux Relay under the Flux Importer Pro licence (use on the number of production sites the tier allows, no redistribution, no sublicensing, updates while the licence is active, the installed version keeps working after a lapse, a refund ends the right to use it); Flux Importer Pro for WordPress under GPL-2.0-or-later, with the key covering updates and support.
- [ ] **Step 4:** FAQ answers from Global Constraints (production-site rule; yearly renewal at the renewal price, automatic, cancel any time). Search-index the three pages (remove `pagefind: false`) and drop them from `llms.txt`'s `SKIP` set.
- [ ] **Step 5:** Site definition of done; screenshots in both themes at 1280 and 390 (no horizontal scroll, focus visible); commit on `legal-pages`, PR, merge, check live.
- [ ] **Step 6:** Report to the owner the two dashboard steps only they can take, once the pages are live: add `fluximporter.com` as a checkout domain in the live Paddle account (Paddle reviews the site), and request the `digital-goods` tax category.

### Task 10: JSONata in PHP spike

**Files:** `spikes/jsonata/` in the WordPress repo, on branch `spike/jsonata` (merged as a spike folder, no product code).

- [ ] **Step 1:** Search Packagist and GitHub for PHP JSONata implementations; for each candidate record version, last release date, licence (must be GPL-compatible), open issues, and whether it's pure PHP 8.1.
- [ ] **Step 2:** Collect every `expr` example from the EmDash template docs (fluximporter-site `src/content/docs/emdash/reference/template-format.md` "Expressions" and guide pages) and the EmDash plugin's expression tests (`packages/emdash/tests/unit/*expression*`), with the outputs the EmDash engine gives (run them through `packages/emdash/src/engine/expressions.ts` in a small script); save as `spikes/jsonata/cases.json`.
- [ ] **Step 3:** Run every case through each candidate (`spikes/jsonata/run.php`), record pass/fail per case.
- [ ] **Step 4:** `spikes/jsonata/FINDINGS.md`: the recommendation — a candidate (if it passes every case, or the failures are fixable), or a documented subset implemented in-house (list the functions and operators the cases need), with effort estimates. Commit, PR, merge.

---

## After this plan

Two plans follow, written once Task 0's facts and Tasks 1-2's specs exist: **EmDash/Pro track** (`@fluximporter/connectors`, `@fluximporter/emdash-pro` with activation, Relay image, Workers parity through Relay, live catalog, checkout on the site) and **WordPress track** (parity slices 1-14 from the spec, the admin reshaped to the design handoff, the Pro add-on, wordpress.org submission).
