# EmDash / Flux Importer Pro track (weeks 2-4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking. Four streams run in parallel from day one (see "Parallel execution"); inside a stream, tasks run in order unless a task says otherwise. Stream E is owner-gated and runs last. Stream F (added 2026-12-01) holds the generic import gaps of `docs/superpowers/specs/2026-12-01-generic-gaps-design.md`. Each task stands alone: its Interfaces block names everything it uses from other tasks.

**Goal:** Flux Importer Pro on sale for EmDash: core 0.9.0 with the week-1 follow-ups, the private connector package, `@fluximporter/emdash-pro` with activation and gating, Flux Relay on GHCR with a Workers parity run, licence downloads and the key email, Paddle checkout on the site, and the switch to Paddle live.

**Architecture:** Four repos. The public core gains the rest of the extension surface Pro needs (provider context, host-key pins, declarative source forms, extension routes and admin pages) and the template-format §8 work, all MIT, no Pro code. A new private monorepo holds `@fluximporter/connectors` (a private workspace package, never published), `@fluximporter/emdash-pro` (wraps the core's `createPlugin`, bundles the connectors) and Flux Relay (a Node service in a public Docker image). The licence service gains a sandbox/live split, downloads from R2 with the key in a header, the key email and retention. The site gets Paddle.js checkout behind a build flag until launch.

**Tech Stack:** Plugin repo as today (TypeScript 5.9 strict ESM, Vitest 4.1, Biome 2, EmDash 1.6, pnpm 10.18). Pro repo: the same toolchain; `basic-ftp` 6.2.6, `ssh2-sftp-client` 12.1.1 (`ssh2` 1.17.0), `tedious` (the spike ran 20.3.9; take the newest release older than 14 days); Docker test servers from the spike. Licence service: Wrangler 4, D1, R2, Cloudflare Email Sending, `@cloudflare/vitest-plugin`. Site: Astro 7.3.7 + Starlight, Paddle.js v2.

**Spec:** `docs/superpowers/specs/2026-11-30-flux-two-platforms-pro-design.md` (the authority), read with `docs/superpowers/plans/2026-11-30-week1-handoff.md` (facts V1-V4, decisions, deferred items) and the contracts `docs/shared/connectors.md`, `docs/shared/licence-api.md`, `docs/shared/template-format.md`.

## Global Constraints

- Repos: plugin `FluxImporter/emdash` at `/home/dan/Code/misc/emdash-fluximporter` (public, MIT); licence service `FluxImporter/licence-service` at `/home/dan/Code/misc/flux-licence-service` (private); site `FluxImporter/fluximporter-site` at `/home/dan/Code/misc/fluximporter-site` (public); Pro: new private repo `FluxImporter/pro` at `/home/dan/Code/misc/flux-pro` (Task 15 creates it).
- Every change lands through a branch and a PR merged into `main`. Branch names describe the work. Commit and PR text carries no AI attribution (no `Co-Authored-By`, no "Generated with"). Stage files by name, never `git commit -a` (`sites/dev/emdash-env.d.ts` is tracked and dirty). Worktrees and scratch go under `.superpowers/wt/` (`/tmp` is wiped on WSL restart).
- The product is "Flux Importer Pro", never "Flux Pro"; tiers "Pro Site", "Pro Studio", "Pro Agency".
- Paddle: sandbox only until Stream E. The live account is shared with agentbolt.dev: every Flux item carries `custom_data.app = "fluximporter"`, and nothing is created or changed in live without asking the owner first. Sandbox prices: Site `pri_01m8nvfjhg316qbm16znpc38sn` / renewal `pri_01m8nvfjpj9xcnxxzcty403gkp`; Studio `pri_01m8nvfk1xjvq0nkab1np6tn16` / `pri_01m8nvfk69jwjsedfcbnws1q8e`; Agency `pri_01m8nvfkgn9tgd3npn2qaaedpv` / `pri_01m8nvfknanb4dx4ex37qp5mks`.
- Prices (site `pricing.ts`): Site $149 first year, $99 renewal; Studio $299/$199 (5 production sites); Agency $599/$399 (unlimited); same amounts in EUR in the eurozone; VAT on top. `FLUXFOUNDER`: 40% off first-year prices only, expires launch day + 60 days.
- Production-site rule: the spec's "Production site" row plus single-label hosts (`docs/shared/licence-api.md` §3). One licence covers EmDash and WordPress; one production domain uses one seat whatever platforms activate it; Relay never uses a seat.
- Runtime gating: check on first connector use, cache 7 days (`checkAgainAfter`), a cached `ok` works 30 days without reaching the service, lapsed keeps activated sites working, revoked stops at the next check, a refunded renewal revokes (owner, 2026-11-30).
- The licence key never goes in a URL, a log or an error message. Secrets (Paddle keys, webhook secrets, licence keys used in tests) go through `wrangler secret put` or env vars, never into a repo, a PR or a printed command.
- Connectors (`docs/shared/connectors.md`): connect 15 s, total 120 s; limit = the site's `maxSourceBytes` (default 50 MiB); Relay `maxBytes` default 50 MiB; error codes `CONNECT_FAILED`, `AUTH_FAILED`, `NOT_FOUND`, `TOO_LARGE`, `QUERY_FAILED`, `TIMEOUT`, `BAD_CONFIG`. Private and loopback connector hosts are allowed (owner, D7). SFTP pins the host key on first connect and refuses a changed one (owner, D6). Implicit FTPS isn't supported.
- Not at launch (owner): a `delete` missing-entries action (D3), an existing page as a layout (D4). D1 `regex` stays unconvertible (WordPress track).
- Licences: core MIT; `@fluximporter/connectors`, `@fluximporter/emdash-pro` and Relay under the Flux Importer Pro licence (`/licence/`); `connectors` is never published to any registry.
- EmDash code: check the EmDash docs (`search_docs` or llms.txt) before using any EmDash API; never guess capability strings, hooks or config keys. Verified while drafting: `ctx.site.url` (string, always set), `ctx.kv`, `ctx.settings.get/getVersioned/compareAndSet`, `admin.settingsSchema` `type: "secret"`, `admin.entry` = descriptor `adminEntry`, plugin route `request: { body: "json", maxBytes }`.
- Plugin repo: Node ≥ 22.16 via `source ~/.nvm/nvm.sh && nvm use >/dev/null &&`. `cat` is aliased to `cat -n`: write files with the editor tools, never heredocs. pnpm `minimumReleaseAge: 20160` (14 days) applies in the Pro repo too.
- npm publishing and public image pushes happen only after asking the owner (`@fluximporter/emdash` publishes by pushing a `v*` tag; `release.yml` uses npm trusted publishing).
- Definition of done: plugin `pnpm format && pnpm typecheck && pnpm lint && pnpm test` (plus `test:integration`, `test:cf`, `test:build` where a task says); Pro repo `pnpm format && pnpm typecheck && pnpm lint && pnpm test` (plus `pnpm test:docker` for connector and Relay tasks); licence service `pnpm typecheck && pnpm test`; site `pnpm build && pnpm typecheck && pnpm check-links`.

## Review Focus

1. **A lapsed customer's CI reinstalls Pro.** A deploy pipeline runs `pnpm install --frozen-lockfile` months after the licence lapsed. Expected: the version they installed (released before `updatesUntil`) still downloads; only versions released after it are refused with `UPDATES_ENDED`. Test: Task 12 ("serves a version released before updatesUntil to a lapsed licence").
2. **The licence service unreachable for weeks.** A site with a cached `ok` keeps importing for 30 days after the last successful check, retries on each use, and stops on day 31 with a clear message; a `4xx` answer (`not_activated`, `revoked`, `LICENCE_NOT_FOUND`) stops at once and clears the cache. Tests: Task 19 ("keeps working on day 29 offline", "stops on day 31 offline", "a revoked answer clears the cached ok").
3. **An SFTP server whose host key changes.** Expected: `CONNECT_FAILED` naming the expected and offered fingerprints, nothing downloaded, `lastFetch` unchanged; the admin's "Forget host key" lets the next fetch pin the new key. Tests: Task 16 ("refuses a changed host key") and Task 8 ("Forget host key clears hostKey").
4. **Relay restarted while upstream is down, or with a wrong token.** Expected: `503 NOT_STAGED` (or the first failure's status and code), `401 UNAUTHORIZED` for a wrong token, and EmDash shows Relay's `code` and `message` and imports nothing. Tests: Task 20 ("answers the first failure before any staged file"), Task 4 ("shows Relay's code and message"), Task 21 ("a wrong token imports nothing and shows UNAUTHORIZED").
5. **The checkout success page reloaded, or the webhook slow.** Expected: the transaction id leaves the URL on first load, the poll stops after 20 tries with the fallback message (key by email, support address), and a reload shows the fallback instead of polling forever. Tests: Task 24 ("stops after 20 polls and shows the fallback", "strips the transaction id from the URL", "shows the fallback without polling when the page has no transaction id").

---

## Facts this plan relies on

| # | Fact | Status |
| --- | --- | --- |
| V1 | A wrapper's `createPlugin(options)` calling the core's `createPlugin(options, { sourceProviders })` loads as plugin `fluximporter` on Node and workerd; a pnpm site that installs only the wrapper can't resolve `@fluximporter/emdash/astro/upload`. | Proven in week 1 (handoff); the resolution fix is Task 7 + Task 18 |
| V3 | `PATCH /subscriptions/{id}` with the renewal price and `proration_billing_mode: "do_not_bill"` swaps the price, `next_billed_at` unchanged. | Proven on a manual-collection subscription; card-paid proof is owner action 2 during Task 24 |
| V4 | Email Sending needs Workers Paid, domain onboarding (`cf-bounce` MX/SPF/DKIM, `_dmarc p=reject`) and a `send_email` binding. | Proven; owner decided to do it (Task 14 waits on it) |
| V5 | npm and pnpm send `Authorization: Bearer <token>` for a plain tarball URL when `.npmrc` has `//<host>/:_authToken=${ENV}`; the lockfile stores only the URL; a frozen reinstall re-sends the header; without the variable the server answers 401 and the install fails. pnpm sends one `HEAD` without auth first and proceeds on 401. No `.tgz` suffix is needed. | Proven while drafting (2026-11-30, local server, npm 10.9.8, pnpm 10.18.0, Node 22.23.1); Task 22 repeats it against the real route with npm 11 |
| V6 | Astro's Cloudflare build resolves the `workerd` export condition, so a package can ship a Workers entry without Node-only drivers. | Unverified → Task 18 Step 1; fallback in that step |
| V7 | Paddle's subscription entity has `canceled_at`, the cancel time, on `subscription.canceled`. | Unverified → Task 11 Step 1 reads Paddle's docs (`paddle-sandbox` MCP search) |
| V8 | `tedious` can return `decimal`/`numeric`/`money` values exactly. | Unverified → Task 17 Step 1; fallback in that step |

## Decisions this plan makes (not settled by the spec or handoff)

| Topic | Decision |
| --- | --- |
| Where the connectors live | A private workspace package `packages/connectors` (`"private": true`) in the new private monorepo `FluxImporter/pro`, next to `packages/emdash-pro` and `packages/relay`. The spec makes `connectors`, `emdash-pro` and Relay commercial and never published; a workspace package in the public plugin repo would publish its source on GitHub, and a separate connectors-only repo would need a private registry or git dependencies to share it. Built bundles carry its code; its own `package.json` is never packed. |
| Installing the Pro tarball without the key in a URL | `.npmrc` line `//licences.fluximporter.com/:_authToken=${FLUX_PRO_KEY}` plus `pnpm add https://licences.fluximporter.com/v1/download/emdash/<version>` (Fact V5). The key lives in the `FLUX_PRO_KEY` env var locally and in CI. Fallback for package managers that don't send it: download once with `curl -H "Authorization: Bearer $FLUX_PRO_KEY"`, commit the tarball, install `file:vendor/emdash-pro-<version>.tgz`. |
| What downloads gate on | A version downloads when the licence isn't revoked and the version's release date is on or before `updatesUntil`; today's date doesn't matter, so a lapsed site can reinstall what it has (anti-goal "Pro code that stops a site working"). |
| Sandbox and live | `licences-sandbox.fluximporter.com` (Wrangler env `sandbox`) keeps the current D1 `flux-licences` and the sandbox Paddle destination; `licences.fluximporter.com` becomes the live Worker with a new D1 `flux-licences-live`. Clients read `FLUX_LICENCE_URL` only when it is one of these two origins. |
| V1's pnpm issue | Pro re-exports the routes integration (`fluxImporterProRoutes`) and the upload route (`@fluximporter/emdash-pro/astro/upload`); the core's integration gains `uploadEntrypoint` and `bundle` options. A site installs only Pro. |
| Pro on Workers | A `workerd` export condition builds Pro without connector drivers; it registers no direct connectors there and the docs send Workers and sandboxed sites to Relay via a URL source. |
| Admin forms for connectors | Providers describe their settings declaratively (`SourceProvider.form`); the core admin renders them from a new `sources/kinds` route. Secret fields become `secret`-kind credentials. No Pro React code in the core. |
| Pro's hooks into the core | `ProviderFetchInput.context` (`kv`, `settings.get`, `siteUrl`) for the licence gate; `extensions.routes` and `extensions.admin` for the licence page; `ProviderFetchResult.pin` for TOFU host keys, stored once in `config.hostKey`. |
| Re-map on template import | Stateless: `templates/import` answers `409 REMAP_REQUIRED` with what to re-map; the dialog asks and calls again with `remap`. |
| Relay's error body in EmDash | The code stays `HTTP_ERROR` with its status; `lastError.remote = { code, message }` carries Relay's body and the admin shows it. |
| A refund before its licence exists | The service looks the transaction up in Paddle; a Flux one is kept in `pending_revocations`, and the licence is created revoked when its webhook arrives. |
| Relay details left open | Config `refreshMinutes`, default 60 (1-1440, per connection override). Without `tls`, Relay refuses a non-loopback `listen.host` unless `behindProxy: true`. When the licence stops Relay, every `/v1/sources*` route answers `503 LICENCE_INACTIVE`, fetching stops, and the check repeats hourly. Pins live in `<dataDir>/pins.json`. |
| Success page | Paddle.js's `checkout.completed` event sends the browser to `/pricing/thanks/#<txn>`; the page reads the fragment and strips it at once. |
| Customer portal in the Terms and the key email | "From the link in your Paddle receipt email, or email us." |
| Versions | `@fluximporter/emdash-pro` 1.0.0 depends on `@fluximporter/emdash` `~0.9.0`; Relay 1.0.0. |

## File map

- Plugin repo: `docs/shared/*.md`, the spec (Task 1); `packages/emdash/src/engine/template.ts`, new `src/engine/remap.ts`, `src/plugin/template-files.ts`, `routes.ts` (Task 2); `src/admin/home/templates/ImportTemplateDialog.tsx`, new `RemapStep.tsx` (Task 3); `src/sources/fetcher.ts`, `src/plugin/sources.ts`, `src/admin/home/sources/display.ts` (Task 4); `src/plugin/credentials.ts`, `routes.ts`, `src/admin/home/sources/Credentials.tsx` (Task 5); `src/sources/provider.ts`, `sources.ts`, `suggest.ts`, `routes.ts` (Task 6); `provider.ts`, `definition.ts`, `services.ts`, `sources.ts`, `src/astro/integration.ts`, `src/index.ts` (Task 7); `src/admin/home/sources/*`, `src/admin/wizard/source/SavedSourceTab.tsx` (Task 8); `package.json`, `src/meta.ts` (Task 9); `tests/integration-cf/relay.test.ts` (Task 21).
- Licence service: `wrangler.jsonc`, `src/paddle.ts`, `src/checkout.ts`, `src/licences.ts`, new `src/download.ts`, `src/retention.ts`, `src/email.ts`, `migrations/0003`-`0006`, `scripts/publish-release.mjs`, `README.md` (Tasks 10-14).
- Pro repo (new): `packages/connectors/src/{config,errors,glob,limits,files,ftp,sftp,sqlserver,index}.ts`, `test/servers/compose.yaml`; `packages/emdash-pro/src/{index,index.workerd,providers,licence/*,routes}.ts`, `src/admin/index.tsx`, `src/astro/upload.ts`; `packages/relay/src/{config,staging,scheduler,server,licence,main}.ts`, `Dockerfile`; `.github/workflows/{ci,relay}.yml`; `scripts/relay-parity.sh` (Tasks 15-22).
- Site: `src/components/legal/Terms.astro`, `src/data/faq.ts` (Task 23); `src/data/checkout.ts`, `src/components/pricing/{Pricing.astro,checkout.ts,CheckoutThanks.astro,thanks.ts}`, `src/content/docs/pricing/thanks.mdx`, `public/_headers` (Task 24); `src/content/docs/emdash/pro/*.md`, `src/data/pricing.ts` (Task 25); launch edits (Task 27); `src/data/integrations.ts` (Task 37); docs pages (Tasks 29, 36, 38).
- Plugin repo, Stream F: `docs/shared/template-format.md`, `docs/shared/connectors.md` (Tasks 28, 39); `tests/integration/content-hooks.test.ts` (Task 29); `src/plugin/schedules.ts`, `src/engine/jobs.ts` (Task 30); new `src/plugin/notify.ts`, `launch.ts`, `pump.ts`, `definition.ts` (Task 31); new `src/sources/paging.ts`, `fetcher.ts`, `scripts/shared-fixtures.mjs` (Task 32); `routes.ts` `schedules/trigger` (Task 33); `routes.ts`, `src/engine/batch.ts`, `src/admin/home/jobs/*` (Task 34); new `src/admin/entry/*`, `src/admin/index.tsx` (Task 35); `src/engine/portable-text.ts` (Task 36); new `src/sources/oauth.ts`, `credentials.ts` (Task 40); new `src/engine/children.ts`, `src/admin/wizard/map/*` (Tasks 41-42).

## Parallel execution

| Stream | Repo | Tasks (in order) | Waits on |
| --- | --- | --- | --- |
| A Core | plugin | 1 → 2 → 3, 4, 5 → 6 → 7 → 8 → 9 | Task 3 after 2; Tasks 4 and 5 after 1, in parallel with 2-3; Task 6 after 5 |
| B Licence service | licence-service | 10 → 11 → 12 → 13 → 14 | Task 14 waits on owner action "Workers Paid + email onboarding" |
| C Pro | pro | 15 → 16, 17 (parallel) → 18 → 19 → 20 → 21 → 22 | Task 18 needs Tasks 5, 6, 7 merged (develops against the local core via `link:`); Task 21 needs Tasks 4 and 20; Task 22 needs Tasks 9 (0.9.0 on npm), 12 and 19 |
| D Site | site | 23, 24 (parallel) → 25 | Task 24 needs Task 10 (sandbox URL); Task 25 needs Tasks 19, 20, 22 |
| E Launch | all | 26 → 27 | Everything above; owner go-ahead at each step |
| F Generic gaps, now | plugin | 28, 29 | Nothing; both may merge before 0.9.0 |
| F Generic gaps, before launch | plugin, site | 30 → 31; 32 and 36 after 28; 33; 34 → 35; 37; then 38 | Tasks 30-36 merge after Task 9 tags `v0.9.0`; Task 37 waits on the owner's answer (spec open question 2); Task 38 needs Tasks 30-36 and the owner's go-ahead for the tag. Stream F's `test:integration` and `test:cf` runs don't overlap Task 21's |
| F Generic gaps, after launch | plugin | 39 → 40; 39 → 41 → 42 | Task 27 (launch) |

Migration numbers in the licence service are fixed per task (0003 Task 11, 0004 Task 12, 0005 Task 13, 0006 Task 14), so Stream B stays sequential.

## Cross-track dependencies (generic gaps, 2026-12-01)

| Needed by (WordPress track) | What this plan provides | If late |
| --- | --- | --- |
| Task 12 amendment (featured image), Tasks 25 and 28 | Task 28: `post_thumbnail`, `allowedTags` and `source.paging` in the shared contract | Task 12 ships without `post_thumbnail`, and a follow-up PR adds it. Tasks 25 and 28 wait. |
| Task 28 (paging) | Task 32: `docs/shared/fixtures/paging-cases.json` | WordPress tests against its own cases, and the parity test is added when the fixture lands. |
| Tasks 33 and 34 (after launch) | Task 39 (contract), and Task 41's `children-cases.json` | They wait. |

The WordPress plan's Tasks 9-11 amendments (the `flux_importer/*` hooks) and Tasks 26-27, 29-32 need nothing from this plan beyond the spec.

---

## Stream A: core (`/home/dan/Code/misc/emdash-fluximporter`)

### Task 1: Shared contract corrections and the owner's decisions

**Files:** Modify `docs/shared/licence-api.md`, `docs/shared/connectors.md`, `docs/shared/template-format.md`, `docs/superpowers/specs/2026-11-30-flux-two-platforms-pro-design.md`.

**Interfaces:** Produces the contract text Tasks 11-22 implement: the download route (§4.6), `UNAUTHORIZED`, `UPDATES_ENDED`, `VERSION_NOT_FOUND`, SFTP `hostKey`, Relay `refreshMinutes`.

- [ ] **Step 1: `licence-api.md`.** (a) §1: the checkout `405` has a JSON body `{ "error": { "code": "METHOD_NOT_ALLOWED", … } }` (the plugin API's 405 stays plain text); `domain` is sent in ASCII (punycode, as `new URL(…).hostname` gives it), and the service refuses Unicode host names with `BAD_REQUEST`. (b) The `LICENCE_LAPSED` row says "this site isn't already activated on this platform". (c) Replace §4.6 with the built route: `GET|HEAD /v1/download/<platform>/<version>`, `Authorization: Bearer <key>` only; `200` with the file (`application/gzip` for `emdash`, `application/zip` for `wordpress`, `Cache-Control: private, no-store`); errors `401 UNAUTHORIZED` with `WWW-Authenticate: Bearer` (no header), `404 LICENCE_NOT_FOUND`, `403 LICENCE_REVOKED`, `404 VERSION_NOT_FOUND`, `403 UPDATES_ENDED` (the version was released after `updatesUntil`); the rule "a version downloads when its release date ≤ `updatesUntil`"; the install recipe from "Decisions" (`.npmrc` `_authToken`). `GET /v1/update/wordpress` stays "decided by the WordPress update slice", key in a header. (d) §2: after an immediate cancel `updatesUntil` is the cancel time. (e) §1: `FLUX_LICENCE_URL` is accepted by clients only for `https://licences.fluximporter.com` and `https://licences-sandbox.fluximporter.com`.
- [ ] **Step 2: `connectors.md`.** (a) §2.3: optional `hostKey`, `SHA256:` followed by 43 base64 characters (OpenSSH's fingerprint form); absent, the first successful connection pins the offered key (stored with the source; Relay: `<dataDir>/pins.json`); a different key is `CONNECT_FAILED` naming both fingerprints. (b) §4: FTP modification time comes from `MLSD` when the server has it, else `MDTM` per matching file, else none. (c) §8.4: Relay honours `If-None-Match` (`304`) and `HEAD`; it ignores `If-Modified-Since`. (d) §8.3: `refreshMinutes` (default 60, 1-1440; a connection may override it). (e) §8.6: while the licence stops Relay, every `/v1/sources*` route answers `503 LICENCE_INACTIVE` and nothing is fetched. (f) §9: move D6 and D7 to "Settled" with the owner's answers (TOFU pinning; private and loopback hosts allowed).
- [ ] **Step 3: `template-format.md` §9.** Move D3 (no `delete` at launch) and D4 (no page layout at launch) to "Settled"; D1 stays (b).
- [ ] **Step 4: The spec.** Rows "EmDash distribution" and "Licence service → Plugin API": replace `tgz?key=…` and `?key=` with the header form and a pointer to `licence-api.md` §4.6, marked "(updated 2026-11-30)". Leave the rest unchanged.
- [ ] **Step 5:** `pnpm format`; commit on `pro-contract-updates`; PR "Update the shared contracts for the Pro track"; merge.

### Task 2: `target` and the re-map at template import (engine and route)

**Files:** Modify `packages/emdash/src/engine/template.ts` (`templateSchema`), `src/plugin/template-files.ts` (`importTemplate`), `src/plugin/routes.ts` (`templates/import` input); create `src/engine/remap.ts`; tests `tests/unit/remap.test.ts`, `tests/unit/template.test.ts`, `tests/unit/template-files.test.ts`.

**Interfaces:** Produces
```ts
// engine/template.ts
export const targetSchema: z.ZodType<{ entity: "post" | "user" | "term"; postType?: string; taxonomy?: string }>;
// engine/remap.ts
export interface RemapNeeds {
	collection: boolean;
	locale: boolean;
	fields: { key: string; type: string; reason: "remap" | "invalid-name" | "blocks" }[];
	updateFields: string[] | null;
}
export interface Remap {
	collection: string;
	locale: string;
	/** Old field key → new field slug, null to drop, or a replacement mapping (for `blocks`). */
	fields: Record<string, string | null | { to: string; mapping: unknown }>;
	updateFields?: string[];
}
export function remapNeeds(body: unknown): RemapNeeds | null;
export function applyRemap(body: Record<string, unknown>, remap: Remap): Record<string, unknown>;
```
`templates/import` input gains `remap?: Remap`; errors `409 REMAP_REQUIRED` (details: `RemapNeeds`) and `400 REMAP_UPDATE_FIELDS`.

- [ ] **Step 1: Write the failing tests**
```ts
it("accepts and ignores target", () => expect(templateSchema.parse({ ...base, target: { entity: "post", postType: "book" } }).target).toEqual({ entity: "post", postType: "book" }));
it("refuses postType on a term target", () => expect(issuePath(templateSchema.safeParse({ ...base, target: { entity: "term", taxonomy: "genre", postType: "x" } }))).toEqual(["target"]));
it("keeps target on save and export", async () => expect((await exportTemplate(deps, saved.id)).template.target).toEqual(target));
it("needs nothing for an EmDash template", () => expect(remapNeeds(emdashTemplate)).toBeNull());
it("lists every field of a template without collection", () => expect(remapNeeds(wpBook)).toEqual({ collection: true, locale: true, fields: [{ key: "post_title", type: "text", reason: "remap" }, { key: "meta:price", type: "number", reason: "remap" }], updateFields: ["meta:price"] }));
it("flags meta: keys and blocks in a template with collection", () => expect(remapNeeds(withCollection).fields.map((f) => f.reason)).toEqual(["invalid-name", "blocks"]));
const REMAP_BOOKS = { collection: "books", locale: "en", fields: { post_title: "title", "meta:price": "price" } };
it("renames fields and rewrites updateFields", () => expect(applyRemap(wpBook, REMAP_BOOKS)).toMatchObject({ collection: "books", locale: "en", fields: { title: wpBook.fields.post_title, price: wpBook.fields["meta:price"] }, rules: { updateFields: ["price"] } }));
it("keeps slug and taxonomies entries of updateFields", () => expect(applyRemap({ ...wpBook, rules: { mode: "upsert", updateFields: ["slug", "taxonomies.genre", "meta:price"] } }, REMAP_BOOKS).rules.updateFields).toEqual(["slug", "taxonomies.genre", "price"]));
it("refuses a remap that empties updateFields", () => expect(() => applyRemap(wpBook, { ...REMAP_BOOKS, fields: { post_title: "title", "meta:price": null } })).toThrow(expect.objectContaining({ code: "REMAP_UPDATE_FIELDS" })));
it("replaces a blocks mapping or drops it", () => expect(Object.keys(applyRemap(withBlocks, { …, fields: { post_content: { to: "body", mapping: { type: "text", from: "description" } } } }).fields)).toEqual(["title", "body"]));
it("import answers REMAP_REQUIRED with the needs", async () => expect(await importError(wpFile)).toMatchObject({ code: "REMAP_REQUIRED", status: 409, details: { collection: true } }));
it("import with remap creates the template", async () => expect((await importTemplate(deps, user, { file: wpFile, remap })).template.collection).toBe("books"));
```
`wpBook` is the `book` example of `template-format.md` §2 (with `"rules": { "mode": "upsert", "updateFields": ["meta:price"] }` added).

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash exec vitest run tests/unit/remap.test.ts tests/unit/template.test.ts tests/unit/template-files.test.ts`. Expected: FAIL (`remap.js` missing; `target` refused as an unrecognised key).
- [ ] **Step 3: Implement.** `targetSchema` with the rules of `template-format.md` §2 (postType 1-20 of `[a-z0-9_-]`, taxonomy 1-32 of the same; strict). `remapNeeds` returns `null` when the body has `collection` and `locale` and every field key matches `SLUG_RE` and no mapping is `blocks`; otherwise it reports, with `reason: "remap"` for every field when `collection` is missing. `applyRemap` follows §6: renamed entries take the new key, dropped ones go, `slug`/`taxonomies.<name>`/`bylines` entries stay, an emptied list throws `ServiceError("REMAP_UPDATE_FIELDS", "Choose which fields to update: every entry of rules.updateFields was dropped", 400)` unless `remap.updateFields` is given. `importTemplate` calls `remapNeeds` before `templateForSave`: needs and no `remap` → `ServiceError("REMAP_REQUIRED", "This template needs a collection, a locale and a collection field for each mapping", 409, needs)`; with `remap`, `applyRemap` then the existing path (the result must parse, so a bad remap is the usual `INVALID_FILE`/validation problem).
- [ ] **Step 4:** Run the tests again, then the plugin definition of done. Expected: PASS.
- [ ] **Step 5:** Commit on `template-target-remap`; PR "Accept target and re-map imported templates"; merge.

### Task 3: The re-map step in the Import template dialog

**Files:** Modify `packages/emdash/src/admin/home/templates/ImportTemplateDialog.tsx`, `messages.ts`, `src/admin/api.ts`; create `src/admin/home/templates/RemapStep.tsx`; test `tests/admin/templates.test.tsx`.

**Interfaces:** Consumes Task 2 (`REMAP_REQUIRED` details `RemapNeeds`; `remap` input). The collection and field lists come from the existing schema queries the wizard's Target step uses.

- [ ] **Step 1: Write the failing tests** (Testing Library, the existing harness):
```ts
it("shows the re-map step for a WordPress template", …expect(screen.getByRole("heading", { name: "Re-map this template" })).toBeVisible());
it("asks for collection and locale, then a field per mapping", …expect(screen.getAllByRole("combobox", { name: /Field for/ })).toHaveLength(2));
it("offers Drop and Text from a column for a blocks mapping", …expect(screen.getByRole("option", { name: "Drop this mapping" })).toBeInTheDocument());
it("asks which fields to update when every updateFields entry is dropped", …expect(screen.getByRole("group", { name: "Fields to update" })).toBeVisible());
it("sends the remap and announces the import", …expect(api.importTemplate).toHaveBeenLastCalledWith(expect.objectContaining({ remap: { collection: "books", locale: "en", fields: { post_title: "title", "meta:price": "price" } } })));
it("keeps focus in the dialog and on the first empty choice", …expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Collection" })));
```
- [ ] **Step 2:** `pnpm --filter @fluximporter/emdash exec vitest run tests/admin/templates.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement `RemapStep(props: { needs: RemapNeeds; onSubmit(remap: Remap): void; onBack(): void })`. Copy lives in `messages.ts` (heading "Re-map this template"; intro "This template was made for another site or platform. Choose where each mapping goes on this site."; blocks note "Block layouts are WordPress-only."). Field choices list the chosen collection's fields; `updateFields` asks only when Task 2's rule would empty it.
- [ ] **Step 4:** Tests pass; plugin definition of done; screenshots of the step in both themes at 1280 and 390 wide (Playwright setup in the memory note), no horizontal scroll.
- [ ] **Step 5:** Commit on `template-remap-dialog`; PR "Add the re-map step to template import"; merge.

### Task 4: Show Relay's error body on a failed URL fetch

**Files:** Modify `packages/emdash/src/sources/fetcher.ts` (non-2xx branch, lines 248-255), `src/sources/net.ts` (`UrlSourceError` gains `remote`), `src/plugin/sources.ts` (`SourceRow.lastError.remote`), `src/admin/home/sources/display.ts` and `SourcesTab.tsx`; tests `tests/unit/fetcher.test.ts`, `tests/admin/sources.test.tsx`.

**Interfaces:** Produces `SourceRow.lastError.remote?: { code: string; message: string }` and `REMOTE_ERROR_MAX_BYTES = 8192`.

- [ ] **Step 1: Write the failing tests**
```ts
it("shows Relay's code and message", async () => { const e = await failWith(502, { "content-type": "application/json" }, '{"error":{"code":"CONNECT_FAILED","message":"Could not reach files.example.com:21"}}'); expect(e).toMatchObject({ code: "HTTP_ERROR", httpStatus: 502, remote: { code: "CONNECT_FAILED", message: "Could not reach files.example.com:21" } }); expect(e.message).toBe("The server answered HTTP 502: CONNECT_FAILED: Could not reach files.example.com:21"); });
it("ignores a body that isn't JSON", async () => expect((await failWith(500, { "content-type": "text/html" }, "<h1>x</h1>")).remote).toBeUndefined());
it("reads at most 8 KiB of the body", async () => expect((await failWith(502, json, bigBody(1_000_000))).remote).toBeUndefined());
it("strips control characters and cuts the message at 500 characters", async () => expect((await failWith(502, json, withMessage("a\u0007".repeat(600)))).remote.message).toHaveLength(500));
it("refuses a code that isn't UPPER_SNAKE", async () => expect((await failWith(502, json, '{"error":{"code":"x y","message":"m"}}')).remote).toBeUndefined());
it("lists the remote code next to the status", …expect(row).toHaveTextContent("HTTP 502 · CONNECT_FAILED"));
```
- [ ] **Step 2:** Run `tests/unit/fetcher.test.ts tests/admin/sources.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement: for a non-2xx response whose `Content-Type` starts with `application/json`, read at most `REMOTE_ERROR_MAX_BYTES` (cancel the rest), parse `{ error: { code, message } }` with `code` matching `/^[A-Z][A-Z0-9_]{0,63}$/` and `message` a string (control characters removed, cut to 500); anything else keeps today's message. `fetchSource` saves `remote` on `lastError`.
- [ ] **Step 4:** Tests pass; plugin definition of done.
- [ ] **Step 5:** Commit on `url-source-error-body`; PR "Show the error a server returns for a failed URL fetch"; merge.

### Task 5: Secret credentials for multi-line values

**Files:** Modify `packages/emdash/src/plugin/credentials.ts`, `src/sources/fetcher.ts` (`Credential`), `src/plugin/sources.ts` (URL sources refuse a secret), `src/plugin/routes.ts` (`credentials/set` input), `src/plugin/definition.ts` (setting label), `src/admin/home/sources/Credentials.tsx`, `src/admin/api.ts`; tests `tests/unit/credentials.test.ts`, `tests/unit/sources.test.ts`, `tests/admin/sources.test.tsx`.

**Interfaces:** Produces
```ts
export type StoredCredential = { kind: "header"; header: string; value: string } | { kind: "secret"; value: string };
export const SECRET_VALUE: RegExp; // 1-16,384 characters, no control characters except \t \n \r
export interface CredentialInfo { name: string; kind: "header" | "secret"; header?: string }
export function setCredential(settings: CredentialSettings, name: string, credential: StoredCredential): Promise<CredentialInfo>;
export function getCredential(settings: CredentialSettings, name: string): Promise<StoredCredential | null>;
```
`credentials/set` takes `{ name, header, value }` (stored as `kind: "header"`, unchanged for callers) or `{ name, kind: "secret", value }`. Stored entries without `kind` read as `"header"`.

- [ ] **Step 1: Write the failing tests**
```ts
it("stores a PEM key as a secret", async () => { await setCredential(s, "sftp-key", { kind: "secret", value: PEM }); expect(await getCredential(s, "sftp-key")).toEqual({ kind: "secret", value: PEM }); });
it("reads an entry saved before kinds as a header", async () => expect(await getCredential(legacy, "api")).toEqual({ kind: "header", header: "Authorization", value: "Bearer x" }));
it("refuses a secret over 16,384 characters or with NUL", () => { expect(SECRET_VALUE.test("a".repeat(16_385))).toBe(false); expect(SECRET_VALUE.test("a\u0000b")).toBe(false); });
it("lists kinds and never values", async () => expect(await listCredentials(s)).toEqual([{ name: "api", kind: "header", header: "Authorization" }, { name: "sftp-key", kind: "secret" }]));
it("a URL source refuses a secret credential", async () => expect(createSource(deps, { name: "x", url, credential: "sftp-key" })).rejects.toMatchObject({ code: "VALIDATION_ERROR", httpStatus: 400 }));
it("a provider gets a secret's value", async () => expect(seen.secrets.privateKey).toBe(PEM));
it("the credentials list shows Secret for a secret", …expect(row).toHaveTextContent("Secret"));
```
- [ ] **Step 2:** Run the three test files. Expected: FAIL.
- [ ] **Step 3:** Implement. The settings label becomes "Credentials"; the description names both kinds. A URL source whose credential is a secret fails at create, update and fetch (`CREDENTIAL_MISSING` is unchanged for a deleted one).
- [ ] **Step 4:** Tests pass; plugin definition of done.
- [ ] **Step 5:** Commit on `secret-credentials`; PR "Store multi-line secrets as credentials"; merge.

### Task 6: Provider hardening and the suggest `NOT_FOUND` fix

**Files:** Modify `packages/emdash/src/sources/provider.ts` (`providerRegistry`), `src/plugin/sources.ts` (`fetchFromProvider`), `src/plugin/suggest.ts:232-238`, `src/plugin/routes.ts` (`sources/create`, `sources/update`); tests `tests/unit/source-provider.test.ts`, `tests/unit/suggest-route.test.ts`.

**Interfaces:** Produces `SOURCE_BODY_MAX_BYTES = 256 * 1024` (a 65,536-character query or CA in UTF-8 fits), applied to `sources/create` and `sources/update` as `request: { body: "json", maxBytes }`.

- [ ] **Step 1: Write the failing tests**
```ts
it("a provider cannot change the stored config", async () => { await fetchSource(deps, id); expect((await getSource(deps, id)).config).toEqual(original); }); // provider tries Object.assign(input.config, { host: "evil" }) and input.limits.maxBytes = 1e12 inside try/catch
it("passes frozen copies of config, previous and limits", async () => expect([Object.isFrozen(seen.config), Object.isFrozen(seen.previous), Object.isFrozen(seen.limits)]).toEqual([true, true, true]));
it("stage rejects after fetch settled", async () => { await fetchSource(deps, id); await expect(stash.stage(new Uint8Array([1]))).rejects.toThrow("stage() was called after fetch() settled"); expect(await uploadCount()).toBe(1); });
it("refuses a provider whose parseConfig or fetch isn't a function", () => expect(() => providerRegistry([{ kind: "x", parseConfig: 1, fetch } as never])).toThrow('fluximporter: source provider "x" must have parseConfig and fetch functions'));
it("caps the sources/create body at 256 KiB", async () => expect((await callRoute("sources/create", hugeBody(300 * 1024))).status).toBe(413));
it("keeps a provider's NOT_FOUND in suggest", async () => expect(await suggestError({ sourceId })).toMatchObject({ code: "NOT_FOUND", message: "No file matches /exports/*.csv on files.example.com:21" }));
it("answers SOURCE_NOT_FOUND when the source is deleted during suggest", async () => expect(await suggestError({ sourceId: deletedMidway })).toMatchObject({ code: "SOURCE_NOT_FOUND" }));
```
- [ ] **Step 2:** Run the two files. Expected: FAIL.
- [ ] **Step 3:** Implement: `structuredClone` then a deep freeze for `config`, `previous` and `limits`; a `settled` flag that makes `stage` reject; the registry check; the route caps. In `suggest.ts`, map a `NOT_FOUND` to `SOURCE_NOT_FOUND` only when `deps.getSource(id)` now returns `null`; otherwise rethrow.
- [ ] **Step 4:** Tests pass; plugin definition of done.
- [ ] **Step 5:** Commit on `provider-hardening`; PR "Harden source providers and keep their NOT_FOUND in suggestions"; merge.

### Task 7: The extension surface Pro needs

**Files:** Modify `packages/emdash/src/sources/provider.ts`, `src/plugin/definition.ts`, `src/plugin/services.ts` (`buildServices`: `SourceDeps.context`), `src/plugin/sources.ts` (`fetchFromProvider`, pins), `src/plugin/routes.ts` (`sources/kinds`), `src/astro/integration.ts`, `src/index.ts`; tests `tests/unit/source-provider.test.ts`, `tests/unit/definition.test.ts`, `tests/unit/integration.test.ts`.

**Interfaces:** Produces, exported from `@fluximporter/emdash`:
```ts
export interface ProviderContext {
	kv: PluginContext["kv"];
	settings: Pick<PluginContext["settings"], "get">;
	/** `ctx.site.url`. */
	siteUrl: string;
}
// ProviderFetchInput gains:   context: ProviderContext;
// ProviderFetchResult (both arms) gains:   pin?: Record<string, string>;
export interface ProviderFormField {
	/** A config key, or a secret's name when `type` is "secret" or "secret-textarea". */
	name: string;
	label: string;
	type: "text" | "number" | "boolean" | "textarea" | "secret" | "secret-textarea";
	required?: boolean;
	default?: string | number | boolean;
	help?: string;
	/** Shown, not editable; the admin offers "Forget" to clear it (SFTP hostKey). */
	readOnly?: boolean;
}
export interface ProviderForm { label: string; notice?: string; fields: readonly ProviderFormField[] }
// SourceProvider gains:   form?: ProviderForm;
export interface FluxImporterExtensions {
	sourceProviders?: readonly SourceProvider[];
	/** Added to the plugin's routes with the core's permission (`import:execute`); a name the core uses throws. */
	routes?: Readonly<Record<string, PluginRoute>>;
	/** `entry` replaces the admin entry (it must equal the descriptor's `adminEntry`); pages are appended; settings fields are added to `settingsSchema`. */
	admin?: { entry: string; pages?: readonly AdminPage[]; settings?: Readonly<Record<string, SettingField>> };
}
export interface FluxImporterRoutesOptions { maxSourceBytes?: number; allowPrivateNetwork?: boolean; uploadEntrypoint?: string; bundle?: readonly string[] }
```
`AdminPage` and `SettingField` are derived from `definePlugin`'s parameter type (`Parameters<typeof definePlugin>[0]`), not imported by name from EmDash internals. Route `sources/kinds` → `{ kinds: { kind: string; label: string; form: ProviderForm | null }[] }`, sorted by `kind`, not an MCP tool.

- [ ] **Step 1: Write the failing tests**
```ts
it("hands the provider the site URL, kv and settings", async () => expect(seen.context.siteUrl).toBe("https://shop.example.org"));
it("stores a provider's pin in config once", async () => { await fetchSource(deps, id); expect((await getSource(deps, id)).config.hostKey).toBe("SHA256:abc…"); });
it("never replaces a stored pin", async () => { /* provider returns pin { hostKey: "SHA256:other" } */ expect((await getSource(deps, id)).config.hostKey).toBe("SHA256:abc…"); });
it("re-parses the config with the pin and drops a pin parseConfig refuses", async () => expect((await getSource(deps, id)).config).not.toHaveProperty("evil"));
it("adds extension routes with the core's permission", () => expect(plugin.routes["pro/licence"].permission).toBe("import:execute"));
it("throws on an extension route the core has", () => expect(() => createPlugin({}, { routes: { "sources/list": r } })).toThrow('fluximporter: the route "sources/list" is the core\'s'));
it("uses the extension's admin entry and appends its pages", () => expect(plugin.admin).toMatchObject({ entry: "@fluximporter/emdash-pro/admin", pages: expect.arrayContaining([expect.objectContaining({ path: "/licence" })]) }));
it("lists provider kinds with their forms", async () => expect(await callRoute("sources/kinds", {})).toEqual({ kinds: [{ kind: "fake", label: "Fake", form: fakeForm }] }));
it("injects the upload route from uploadEntrypoint and bundles the extra packages", () => expect(setup({ uploadEntrypoint: "@fluximporter/emdash-pro/astro/upload", bundle: ["@fluximporter/emdash-pro"] })).toMatchObject({ entrypoint: "@fluximporter/emdash-pro/astro/upload", noExternal: ["@fluximporter/emdash", "@fluximporter/emdash-pro"] }));
```
- [ ] **Step 2:** Run the three files. Expected: FAIL.
- [ ] **Step 3:** Implement. `buildServices` sets `SourceDeps.context` from `ctx.kv`, `{ get: (k) => ctx.settings.get(k) }` and `ctx.site.url`. The pin is merged inside the same `saveFetchResult` write as `lastFetch`: only keys absent from `config`, then `parsedConfig(provider, merged)`; if that throws, the pin is dropped and the fetch still succeeds. Extension routes are bound with `bindSourceProviders` like the core's. Update `provider.ts`'s header comment to document the surface.
- [ ] **Step 4:** Tests pass; plugin definition of done plus `pnpm test:build` (the Cloudflare build still loads).
- [ ] **Step 5:** Commit on `pro-extension-surface`; PR "Let a wrapper package add routes, admin pages and source forms"; merge.

### Task 8: Provider sources in the admin

**Files:** Modify `packages/emdash/src/admin/home/sources/SourcesTab.tsx`, `SourceDialog.tsx`, `display.ts`, `messages.ts`, `src/admin/queries.ts`, `src/admin/api.ts`, `src/admin/wizard/source/SavedSourceTab.tsx`; create `src/admin/home/sources/ProviderFields.tsx`; tests `tests/admin/sources.test.tsx`, `tests/admin/source.test.tsx`.

**Interfaces:** Consumes Task 5 (`credentials/set` with `kind: "secret"`) and Task 7 (`sources/kinds`, `ProviderForm`). Produces `credentialNameFor(sourceName: string, secret: string, taken: ReadonlySet<string>): string` (lowercase slug of the source name cut to 40, `-`, the secret name lowercased, `-2`, `-3`… until free; always matches `CREDENTIAL_NAME`).

- [ ] **Step 1: Write the failing tests**
```ts
it("shows a provider source's kind and host instead of an empty address", …expect(row).toHaveTextContent("SFTP · sftp.example.com"));
it("hides Edit for a kind with no provider or no form", …expect(screen.queryByRole("menuitem", { name: /Edit/ })).toBeNull());
it("offers each registered kind in Add a source", …expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["URL", "FTP", "FTPS", "SFTP", "SQL Server"]));
it("renders the form and its notice", …expect(screen.getByText("Plain FTP sends the password and the file in clear text.")).toBeVisible());
it("saves secrets as secret credentials and names them in config.credentials", …expect(api.createSource).toHaveBeenCalledWith(expect.objectContaining({ kind: "sftp", config: expect.objectContaining({ credentials: { privateKey: "nightly-stock-privatekey" } }) })));
it("keeps a stored secret when its field is left blank on edit", …expect(api.setCredential).not.toHaveBeenCalled());
it("Forget host key clears hostKey", …expect(api.updateSource).toHaveBeenCalledWith(expect.objectContaining({ config: expect.not.objectContaining({ hostKey: expect.anything() }) })));
it("lists provider sources in the wizard's saved sources with their kind", …expect(option).toHaveTextContent("Nightly stock (SFTP)"));
it("credentialNameFor avoids taken names", () => expect(credentialNameFor("Nightly stock!", "privateKey", new Set(["nightly-stock-privatekey"]))).toBe("nightly-stock-privatekey-2"));
```
- [ ] **Step 2:** Run the two files. Expected: FAIL.
- [ ] **Step 3:** Implement. The row shows `form.label` (else the raw kind) and `config.host` when it is a string. A dialog edit that changes `host` or `port` drops `hostKey` from the config it sends. Copy in `messages.ts`.
- [ ] **Step 4:** Tests pass; plugin definition of done; screenshots of the Sources tab and the SFTP dialog (with a fake provider in `sites/dev`, reverted after) in both themes at 1280 and 390.
- [ ] **Step 5:** Commit on `provider-sources-admin`; PR "Create and edit provider sources in the admin"; merge.

### Task 9: Release 0.9.0

**Files:** Modify `packages/emdash/package.json` (`version`), `src/meta.ts` (`FLUX_IMPORTER_VERSION`); site docs `fluximporter-site/src/content/docs/emdash/` (template import re-map, `target`, secret credentials, Relay errors); release notes in the GitHub release.

**Interfaces:** Consumes Tasks 1-8 merged. Produces `@fluximporter/emdash@0.9.0` on npm (Task 18 switches to it from `link:`).

- [ ] **Step 1:** `npm view emdash version`. Expected `1.6.0`; if newer, stop and report to the controller (peer ranges and the Kumo table may change).
- [ ] **Step 2:** On combined `main`: `pnpm format && pnpm typecheck && pnpm lint && pnpm test && pnpm test:integration && pnpm test:cf && pnpm test:build`. Expected: all pass (`test:cf` 29+ tests; see the memory note on stray workerd kills). Then the browser pass the memory note lists for the new screens (#34-#38) and Tasks 3 and 8, in both themes.
- [ ] **Step 3:** Write the release notes (format of v0.8.0's): install line; "Upgrading" (EmDash 1.6, Kumo 2.19.0, no migration); "Changes" for PRs #32-#42 and Tasks 2-8; and "Changed responses", read from `git diff v0.8.0 -- packages/emdash/src/plugin/sources.ts packages/emdash/src/plugin/routes.ts`: `sources/create` without `url` for a URL source, and with `config` or `kind` keys on a URL source, each with the old and the new status, code and message.
- [ ] **Step 4:** Bump to 0.9.0; site docs PR in the site repo with the four doc changes; commit on `release-0.9.0`; PR "Release 0.9.0" with the notes in the body; merge after CI.
- [ ] **Step 5:** Ask the owner: (a) to confirm npm's trusted publisher for `FluxImporter/emdash` `release.yml` exists; (b) for the go-ahead to push tag `v0.9.0`. Only then `git tag v0.9.0 && git push origin v0.9.0`, watch `release.yml`, check `npm view @fluximporter/emdash version` is `0.9.0`, create the GitHub release with the notes, and run the site's `sync-version.yml`.

## Stream B: licence service (`/home/dan/Code/misc/flux-licence-service`)

### Task 10: Sandbox and live environments

**Files:** Modify `wrangler.jsonc`, `src/checkout.ts` (`SITE_ORIGINS` from a var), `README.md`; test `test/checkout.test.ts`.

**Interfaces:** Produces the sandbox service at `https://licences-sandbox.fluximporter.com` (env `sandbox`, Worker `flux-licence-service-sandbox`, D1 `flux-licences` as today, `PADDLE_ENV: "sandbox"`, the sandbox price vars, `SITE_ORIGINS: "https://www.fluximporter.com http://localhost:4321"`) and the live service at `https://licences.fluximporter.com` (top level, D1 `flux-licences-live` new and empty, `PADDLE_ENV: "live"`, price vars empty until Task 26, `SITE_ORIGINS: "https://www.fluximporter.com"`).

- [ ] **Step 1: Write the failing test:** `it("allows each SITE_ORIGINS origin and no other", …)`: a request with `Origin: http://localhost:4321` under the sandbox vars gets that origin back in `Access-Control-Allow-Origin`; `Origin: https://evil.example` gets none.
- [ ] **Step 2:** `pnpm test test/checkout.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement; split `wrangler.jsonc` as above; `wrangler d1 create flux-licences-live`, apply migrations to both (`--env sandbox` for the old one).
- [ ] **Step 4:** Deploy both (`npx wrangler deploy --env sandbox`, `npx wrangler deploy`); copy the sandbox secrets to the sandbox Worker (`wrangler secret put … --env sandbox`, the owner pastes values that aren't in hand); point the Paddle **sandbox** notification destination `ntfset_01m8p276mz1dpkpqyctevhzmme` at `https://licences-sandbox.fluximporter.com/paddle/webhook` (`paddle-sandbox` MCP). Check: `curl -s -o /dev/null -w '%{http_code}' https://licences-sandbox.fluximporter.com/v1/status` → `400`; the same on `licences.` → `400`; a sandbox simulation reaches the sandbox Worker (Workers Logs, errors only).
- [ ] **Step 5:** README "Environments" section; commit on `sandbox-live-envs`; PR "Split the licence service into sandbox and live"; merge.

### Task 11: `updatesUntil` after an immediate cancel, and refunds that arrive first

**Files:** Modify `src/paddle.ts` (`PaddleSubscription`, `subscriptionStatusHandler`, `handleAdjustment`, both licence-creating handlers), `src/licences.ts`; create `migrations/0003_pending_revocations.sql`; tests `test/lifecycle.test.ts`.

**Interfaces:** Consumes Fact V7. Produces table `pending_revocations (transaction_id TEXT PRIMARY KEY, reason TEXT NOT NULL CHECK (reason IN ('refund','chargeback')), occurred_at TEXT NOT NULL, created_at TEXT NOT NULL)` and `isFluxTransaction(env: Env, transactionId: string): Promise<boolean>` (`GET /transactions/{id}`, true when an item's price has `custom_data.app === "fluximporter"`).

- [ ] **Step 1:** Read Paddle's subscription entity and `subscription.canceled` docs (`paddle-sandbox` MCP search); record the field name for the cancel time in a code comment with the docs URL. If there is no such field, use the event's `occurred_at` and say so in the comment.
- [ ] **Step 2: Write the failing tests**
```ts
it("an immediate cancel ends updatesUntil at the cancel time", async () => { await deliver(canceled({ canceled_at: "2026-12-10T09:00:00Z", current_billing_period: { ends_at: "2027-11-30T10:00:00Z" } })); expect((await status(key)).updatesUntil).toBe("2026-12-10T09:00:00.000Z"); });
it("a cancel at period end keeps the period end", async () => expect((await status(key)).updatesUntil).toBe("2027-11-30T10:00:00.000Z"));
it("keeps a refund that arrives before its licence and creates the licence revoked", async () => { await deliver(refundApproved(txn)); await deliver(transactionCompleted(txn)); expect((await getLicenceByTransaction(db, txn)).status).toBe("revoked"); expect(paddle.cancelled).toContain(sub); });
it("drops an early refund for another app's transaction", async () => { paddle.transaction(txn, { app: "agentbolt" }); await deliver(refundApproved(txn)); expect(await pendingCount()).toBe(0); });
```
- [ ] **Step 3:** `pnpm test test/lifecycle.test.ts`. Expected: FAIL.
- [ ] **Step 4:** Implement: on `lapsed`, set `renews_at` to the cancel time when it is earlier than the stored one; on an approved full refund or chargeback with no licence, `isFluxTransaction` then insert into `pending_revocations`; both creation paths check it and create the licence `revoked`, then cancel the subscription as `handleAdjustment` does.
- [ ] **Step 5:** `pnpm typecheck && pnpm test`; apply the migration to both D1s; deploy both; commit on `cancel-and-early-refund`; PR "Stop updates at an immediate cancel and keep refunds that arrive first"; merge.

### Task 12: Pro downloads from R2

**Files:** Create `src/download.ts`, `migrations/0004_releases.sql`, `scripts/publish-release.mjs`, `test/download.test.ts`; modify `src/index.ts`, `wrangler.jsonc` (both envs: `r2_buckets: [{ "binding": "RELEASES", "bucket_name": "flux-pro-releases" }]`), `README.md`.

**Interfaces:** Produces `GET|HEAD /v1/download/<platform>/<version>` per `licence-api.md` §4.6 (Task 1); table `releases (platform TEXT NOT NULL CHECK (platform IN ('emdash','wordpress')), version TEXT NOT NULL, released_at TEXT NOT NULL, r2_key TEXT NOT NULL, sha512 TEXT NOT NULL, PRIMARY KEY (platform, version))`; R2 keys `emdash/<version>.tgz`, `wordpress/<version>.zip`; `node scripts/publish-release.mjs <platform> <version> <file> [--env sandbox]` (validates `^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$`, uploads with `wrangler r2 object put --remote`, inserts the row with `wrangler d1 execute --remote` using the validated values; `released_at` = now).

- [ ] **Step 1: Write the failing tests**
```ts
it("asks for the key with 401 and WWW-Authenticate", async () => { const r = await get("/v1/download/emdash/1.0.0"); expect(r.status).toBe(401); expect(r.headers.get("WWW-Authenticate")).toBe("Bearer"); });
it("answers HEAD without a key with 401 and no body", async () => expect((await head("/v1/download/emdash/1.0.0")).status).toBe(401));
it("serves the tarball to an active licence", async () => { const r = await get(url, active); expect(r.status).toBe(200); expect(r.headers.get("Content-Type")).toBe("application/gzip"); expect(r.headers.get("Cache-Control")).toBe("private, no-store"); expect(await bytes(r)).toEqual(TGZ); });
it("serves a version released before updatesUntil to a lapsed licence", async () => expect((await get(url, lapsedAfterRelease)).status).toBe(200));
it("refuses a version released after updatesUntil with UPDATES_ENDED", async () => expect(await error(get(newer, lapsed))).toEqual({ status: 403, code: "UPDATES_ENDED" }));
it("refuses a revoked licence", async () => expect(await error(get(url, revoked))).toEqual({ status: 403, code: "LICENCE_REVOKED" }));
it("answers VERSION_NOT_FOUND for an unknown version and BAD_REQUEST for a bad one", async () => { expect(await error(get("/v1/download/emdash/9.9.9", active))).toEqual({ status: 404, code: "VERSION_NOT_FOUND" }); expect(await error(get("/v1/download/emdash/..%2Fx", active))).toEqual({ status: 400, code: "BAD_REQUEST" }); });
it("never reads ?key=", async () => expect((await get(url + "?key=" + KEY)).status).toBe(401));
```
- [ ] **Step 2:** `pnpm test test/download.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement (stream the R2 body; `Content-Length`, `ETag` from R2). Create the bucket (`wrangler r2 bucket create flux-pro-releases`), migrate both D1s, deploy both.
- [ ] **Step 4:** `pnpm typecheck && pnpm test`; live check on the sandbox Worker with a throwaway `emdash/0.0.1-test.tgz` and a sandbox key (from the env var, never printed): 200 with the key, 401 without; delete the test object and row afterwards.
- [ ] **Step 4b: `GET /v1/update/wordpress` (cross-track, controller ruling).** The WordPress track's Pro add-on (its Task 20) needs it. Key in `Authorization: Bearer`, never in the URL; `domain`, `version` query parameters. The answer is the shape the WordPress plan proposes for `licence-api.md` §4.6: `{ "version", "package", "url", "tested", "requires", "requires_php", "sections": { "changelog" } }` from the newest `wordpress` release the licence may download (released on or before `updatesUntil`); `204` when the given version is current; `package` is the plain `/v1/download/wordpress/<version>` URL (the add-on adds the header). `releases` gains nullable `tested`, `requires`, `requires_php`, `changelog` columns, set by `publish-release.mjs` flags. Tests: "offers the newest allowed version", "204 when current", "a lapsed licence is offered nothing newer than updatesUntil", "never reads ?key=". Add the route to `licence-api.md` §4.6.
- [ ] **Step 5:** README "Releases" section (the script, the gate rule); commit on `pro-downloads`; PR "Serve Pro downloads from R2"; merge.

### Task 13: Delete licence data 2 years after it ends

**Files:** Create `src/retention.ts`, `migrations/0005_ended_at.sql`, `test/retention.test.ts`; modify `src/licences.ts` (every status write), `src/index.ts` (`scheduled`), `wrangler.jsonc` (`"triggers": { "crons": ["30 3 * * *"] }`, both envs), `README.md`.

**Interfaces:** Produces `licences.ended_at TEXT` (set when the status becomes `lapsed` or `revoked`, cleared when it returns to `active`/`past_due`; the migration backfills `updated_at` for rows already ended) and `purgeEnded(db: D1Database, now: number): Promise<{ licences: number; activations: number; events: number }>`.

- [ ] **Step 1: Write the failing tests**
```ts
it("deletes a licence that ended 2 years and 1 day ago with its activations", async () => expect(await purgeEnded(db, now)).toMatchObject({ licences: 1, activations: 2 }));
it("keeps a licence that ended 2 years minus 1 day ago", async () => expect(await getLicence(db, recent)).not.toBeNull());
it("keeps an active licence created 5 years ago", async () => expect(await getLicence(db, oldActive)).not.toBeNull());
it("clears ended_at when a lapsed licence becomes active again", async () => expect((await row(key)).ended_at).toBeNull());
it("deletes webhook event ids older than 2 years", async () => expect((await purgeEnded(db, now)).events).toBe(1));
```
"2 years" is calendar years in UTC (`setUTCFullYear(year - 2)`).
- [ ] **Step 2:** `pnpm test test/retention.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement; the cron handler logs only counts, via `console.error` only on failure (request logs stay off).
- [ ] **Step 4:** `pnpm typecheck && pnpm test`; migrate both D1s; deploy both; `wrangler triggers` shows the cron.
- [ ] **Step 5:** Commit on `licence-retention`; PR "Delete licence data two years after a licence ends"; merge.

### Task 14: The key email and the 72-hour checkout cutoff

**Waits on the owner:** Workers Paid on account `15c5a533e80669c68347367dba1c237c` and onboarding `fluximporter.com` for Email Sending (README "Email delivery", V4). Ask before starting; check with `npx wrangler email sending list`.

**Files:** Create `src/email.ts`, `migrations/0006_key_emailed_at.sql`, `test/email.test.ts`; modify `src/paddle.ts` (after each licence write), `src/checkout.ts` (`LOOKUP_WINDOW_MS`), `wrangler.jsonc` (both envs: `"send_email": [{ "name": "EMAIL" }]`, restricted to the sender `licences@fluximporter.com` as Cloudflare's "Configure send bindings" page documents), `README.md`.

**Interfaces:** Produces `keyEmail(licence: Licence): { subject: string; text: string; html: string }` and `sendKeyEmailOnce(env: Env, licence: Licence): Promise<void>` (claims `key_emailed_at` with `UPDATE … SET key_emailed_at = ? WHERE key = ? AND key_emailed_at IS NULL`; only the writer that changed the row sends; a failed send resets it and throws, so Paddle's retry sends again). `LOOKUP_WINDOW_MS = 72 * 60 * 60 * 1000`.

- [ ] **Step 1:** Read Cloudflare's Workers API page for Email Sending (`https://developers.cloudflare.com/email-service/api/send-emails/workers-api/index.md`) and "Configure send bindings"; run `npx wrangler types` after adding the binding and use the generated type, not a handwritten one.
- [ ] **Step 2: Write the failing tests** (the `EMAIL` binding replaced by a recorder)
```ts
it("emails the key once when the licence is made", async () => { await deliver(transactionCompleted(txn)); await deliver(subscriptionCreated(sub)); expect(sent).toHaveLength(1); expect(sent[0]).toMatchObject({ to: "buyer@example.com", from: { email: "licences@fluximporter.com", name: "Flux Importer" }, replyTo: "enquiry@fluximporter.com", subject: "Your Flux Importer Pro licence key" }); });
it("puts the key, tier, sites, activation links and support in the text", () => expect(keyEmail(l).text).toMatch(/FLUX-[0-9A-Z-]+[\s\S]*Pro Studio[\s\S]*5 production sites[\s\S]*https:\/\/www\.fluximporter\.com\/emdash\/pro\/[\s\S]*Paddle receipt[\s\S]*enquiry@fluximporter\.com/));
it("never emails a revoked licence", async () => expect(sent).toHaveLength(0));
it("retries a failed send on the next delivery", async () => { email.failNext(); await expect(deliver(e)).rejects.toThrow(); await deliver(e); expect(sent).toHaveLength(1); });
it("the checkout lookup stops 72 hours after the licence was made", async () => expect((await lookupAt(created + 72 * 3600_000 + 1)).status).toBe(404));
```
The HTML part says the same as the text, escaped.
- [ ] **Step 3:** `pnpm test test/email.test.ts test/checkout.test.ts`. Expected: FAIL.
- [ ] **Step 4:** Implement; migrate; deploy both; send one real sandbox purchase's email to an address the owner controls and check SPF/DKIM pass in its headers.
- [ ] **Step 5:** README: replace "Email delivery: not set up" with how it works; commit on `key-email`; PR "Email the licence key and shorten the checkout lookup to 72 hours"; merge.

## Stream C: Pro (`/home/dan/Code/misc/flux-pro`, private)

### Task 15: The Pro repo, the connector core, FTP and FTPS

**Files:** Create the repo: `package.json` (workspace, `"private": true`), `pnpm-workspace.yaml` (`packages/*`, `minimumReleaseAge: 20160`), `tsconfig.base.json`, `biome.json` (copied from the plugin repo), `LICENSE` (Flux Importer Pro licence: the text of `/licence/` with its URL), `.github/workflows/ci.yml`; `packages/connectors/package.json` (`"name": "@fluximporter/connectors"`, `"private": true`, deps `basic-ftp` 6.2.6), `src/{errors,config,glob,limits,files,ftp,index}.ts`, `test/servers/compose.yaml`, `test/servers/gen-certs.sh`, `test/unit/*.test.ts`, `test/docker/ftp.test.ts`.

**Interfaces:** Produces
```ts
export type ConnectorKind = "ftp" | "ftps" | "sftp" | "sqlserver";
export type ConnectorErrorCode = "BAD_CONFIG" | "CONNECT_FAILED" | "AUTH_FAILED" | "NOT_FOUND" | "TOO_LARGE" | "QUERY_FAILED" | "TIMEOUT";
export class ConnectorError extends Error { constructor(readonly code: ConnectorErrorCode, message: string) }
export const CONNECT_MS = 15_000;
export const TOTAL_MS = 120_000;
export interface FileState { path: string; size: number; mtime?: number }
export interface ConnectorFetchInput {
	config: Record<string, unknown>;           // a parseConfig result
	secrets: Record<string, string>;           // by secret name: password, privateKey, passphrase
	previous?: { state?: Record<string, string | number> };
	maxBytes: number;
	now: () => number;
}
export type ConnectorFetchResult =
	| { unchanged: true; state?: FileState; hostKey?: string }
	| { unchanged: false; body: ReadableStream<Uint8Array>; bytes?: number; fileName: string; contentType: string; state?: FileState; hostKey?: string };
export interface Connector {
	kind: ConnectorKind;
	/** Strict (connectors.md §2), defaults applied; never holds a secret. */
	parseConfig(raw: unknown): Record<string, unknown>;
	/** The secret names and the §2.3 rules over them; returns a problem or null. */
	secretProblem(names: readonly string[]): string | null;
	fetch(input: ConnectorFetchInput): Promise<ConnectorFetchResult>;
}
export const connectors: Readonly<Record<ConnectorKind, Connector>>;
export function globMatcher(pattern: string): (name: string) => boolean;
export function pickNewest(files: readonly { name: string; size: number; mtime?: number }[]): { name: string; size: number; mtime?: number } | null;
```
The body stream errors with `TOO_LARGE` past `maxBytes` and `TIMEOUT` past `TOTAL_MS` from the start of `fetch`. Test servers (from the spike's `servers.md`): `ftp` delfer/alpine-ftp-server on 2121 (passive 21000-21010), `ftps` the same image with the generated cert on 2122 (passive 21100-21110), `sftp` atmoz/sftp on 2222 (password and an Ed25519 key, with and without passphrase), `mssql` `mcr.microsoft.com/mssql/server:2022-latest` on 14330; made-up credentials, fixtures `products.csv` and `products-2.csv` (newer).

- [ ] **Step 1:** `gh repo create FluxImporter/pro --private`, clone to the path above, scaffold as listed, CI running `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm test:docker` (compose up, tests, compose down).
- [ ] **Step 2: Write the failing unit tests**
```ts
it.each([["products-*.csv", "products-1.csv", true], ["products-?.csv", "products-10.csv", false], ["[a-c]x", "bx", true], ["a\\*b", "a*b", true], ["*.CSV", "x.csv", false]])("glob %s on %s", (p, n, m) => expect(globMatcher(p)(n)).toBe(m));
it("picks the newest, ties by greatest name in code-point order", () => expect(pickNewest([{ name: "a", size: 1, mtime: 5 }, { name: "b", size: 1, mtime: 5 }])?.name).toBe("b"));
it("parses FTP config strictly with defaults", () => expect(connectors.ftp.parseConfig({ host: "h", user: "u", path: "/x.csv" })).toEqual({ host: "h", port: 21, user: "u", path: "/x.csv", passive: true }));
it("refuses an unknown key and a glob outside the last segment", () => { expect(() => connectors.ftp.parseConfig({ ...ok, extra: 1 })).toThrow(expect.objectContaining({ code: "BAD_CONFIG" })); expect(() => connectors.ftp.parseConfig({ ...ok, path: "/e*/x.csv" })).toThrow(expect.objectContaining({ code: "BAD_CONFIG" })); });
it("refuses a secret value in config", () => expect(() => connectors.ftp.parseConfig({ ...ok, password: "p" })).toThrow(expect.objectContaining({ code: "BAD_CONFIG" })));
it("FTPS takes ca up to 65,536 characters", () => expect(() => connectors.ftps.parseConfig({ ...ok, ca: "x".repeat(65_537) })).toThrow(expect.objectContaining({ code: "BAD_CONFIG" })));
it("FTP mtime: MLSD, then MDTM, then none", async () => { expect(await mtimeOf(fakeFtp({ mlsd: true }))).toBe(1764500000); expect(await mtimeOf(fakeFtp({ mlsd: false, mdtm: true }))).toBe(1764500000); expect(await mtimeOf(fakeFtp({ mlsd: false, mdtm: false }))).toBeUndefined(); });
it("reports unchanged without downloading when path, size and mtime match", async () => expect(await fetchWith(fake, { previous: { state: same } })).toEqual({ unchanged: true, state: same }));
it("never puts the password in an error message", async () => expect((await fetchError(authFails)).message).not.toContain("s3cret-pass"));
```
- [ ] **Step 3: Write the failing Docker tests** (`test/docker/ftp.test.ts`): "downloads the newest match from FTP" (bytes equal `products-2.csv`, `state.mtime` set from MDTM, as vsftpd has no MLSD); "FTPS verifies the certificate against ca"; "FTPS without ca fails with CONNECT_FAILED"; "FTPS for a host the certificate doesn't name fails with CONNECT_FAILED"; "a wrong password is AUTH_FAILED"; "a missing file is NOT_FOUND naming the directory and the pattern"; "a listed size over maxBytes is TOO_LARGE before downloading"; "a closed port is CONNECT_FAILED within 15 s".
- [ ] **Step 4:** Run `pnpm --filter @fluximporter/connectors test` and `test:docker`. Expected: FAIL. Implement `files.ts` (glob, newest, state comparison, body guard) and `ftp.ts` over `basic-ftp` (`secure: true` and `secureOptions: { ca, servername: host }` for FTPS; certificate checks stay on). Run again. Expected: PASS.
- [ ] **Step 5:** Pro definition of done; commit on `connectors-ftp`; PR "Add the connector core with FTP and FTPS"; merge.

### Task 16: SFTP with host-key pinning

**Files:** Create `packages/connectors/src/sftp.ts`, `test/unit/sftp.test.ts`, `test/docker/sftp.test.ts`; modify `src/index.ts`, `package.json` (`ssh2-sftp-client` 12.1.1).

**Interfaces:** Consumes Task 15. Produces `connectors.sftp` with config `hostKey?` (`/^SHA256:[A-Za-z0-9+/]{43}$/`) and `fingerprint(key: Uint8Array): string` (`SHA256:` + unpadded base64 of the SHA-256 of the raw public key, as OpenSSH prints it). The pin is read only from `config.hostKey`; when it is absent, the result carries the offered key as `hostKey` (EmDash stores it through `pin`, Relay in `pins.json`, and each passes it back as `config.hostKey`).

- [ ] **Step 1: Write the failing tests**
```ts
it("needs exactly one of password and privateKey, passphrase only with privateKey", () => { expect(connectors.sftp.secretProblem(["password", "privateKey"])).not.toBeNull(); expect(connectors.sftp.secretProblem(["password", "passphrase"])).not.toBeNull(); expect(connectors.sftp.secretProblem(["privateKey", "passphrase"])).toBeNull(); });
it("fingerprints like ssh-keygen -lf", () => expect(fingerprint(ED25519_PUB)).toBe(KNOWN_FINGERPRINT));
// docker
it("pins the host key on first connect", async () => expect((await fetchSftp({})).hostKey).toMatch(/^SHA256:/));
it("accepts the pinned key", async () => expect((await fetchSftp({ hostKey: pinned })).unchanged).toBe(false));
it("refuses a changed host key", async () => expect(await fetchError({ hostKey: OTHER })).toMatchObject({ code: "CONNECT_FAILED", message: `The host key of 127.0.0.1:2222 changed: expected ${OTHER}, got ${pinned}. If the server was rekeyed, forget the stored host key in the source's settings.` }));
it("logs in with an Ed25519 key and a passphrase", async () => expect((await fetchSftp({}, { privateKey: KEY_ENC, passphrase: "test-pass" })).unchanged).toBe(false));
it("a wrong key is AUTH_FAILED", async () => expect(await fetchError({}, { privateKey: OTHER_KEY })).toMatchObject({ code: "AUTH_FAILED" }));
it("a missing path is NOT_FOUND", async () => expect(await fetchError({ path: "upload/none-*.csv" })).toMatchObject({ code: "NOT_FOUND", message: expect.stringContaining("none-*.csv") }));
```
- [ ] **Step 2:** Run unit and Docker tests. Expected: FAIL.
- [ ] **Step 3:** Implement with `hostVerifier` (record the offered key; return false on a mismatch and raise the message above), `readyTimeout: CONNECT_MS`; `stat` gives size and mtime.
- [ ] **Step 4:** Tests pass; Pro definition of done.
- [ ] **Step 5:** Commit on `connectors-sftp`; PR "Add the SFTP connector with host-key pinning"; merge.

### Task 17: SQL Server as JSON Lines

**Files:** Create `packages/connectors/src/sqlserver.ts`, `src/jsonl.ts`, `test/unit/sqlserver.test.ts`, `test/docker/sqlserver.test.ts`; modify `src/index.ts`, `package.json` (`tedious`).

**Interfaces:** Consumes Task 15. Produces `connectors.sqlserver` (config of `connectors.md` §2.4, `fileName: "query.jsonl"`, `contentType: "application/jsonl"`, never `state`) and `toJsonValue(column: { name: string; type: string; precision?: number; scale?: number }, value: unknown): unknown` (§3.2's table).

- [ ] **Step 1:** Fact V8: read `tedious`'s docs and source for an option that returns `decimal`/`numeric`/`money` exactly (as text or raw). If there is one, use it. If not: format with the column's `scale` (`toFixed(scale)`) when `Number.isSafeInteger(Math.round(value * 10 ** scale))`, and fail any other value with `QUERY_FAILED` "Column <name> holds a decimal too large to read exactly; CAST it to varchar in the query". Record which in a comment.
- [ ] **Step 2: Write the failing tests**
```ts
it.each(TYPE_CASES)("maps %s", (type, value, json) => expect(toJsonValue({ name: "c", type, scale: 2 }, value)).toEqual(json)); // every row of connectors.md §3.2, incl. bigint 2^53 → "9007199254740992", uniqueidentifier uppercase, datetime "2026-03-01T09:30:00.000", datetimeoffset "2026-03-01T08:30:00.000Z", varbinary base64 with padding
// docker
it("writes rows as JSON Lines in column order with a trailing newline", async () => expect(await text(fetchSql("SELECT sku, title, price FROM dbo.products ORDER BY sku"))).toBe('{"sku":"SKU-001","title":"Blue Mug","price":"9.50"}\n{"sku":"SKU-002",…}\n{"sku":"SKU-003",…}\n'));
it("an empty result is a 0-byte file", async () => expect((await bytesOf(fetchSql("SELECT 1 AS a WHERE 1 = 0"))).length).toBe(0));
it("a duplicate or unnamed column is QUERY_FAILED naming it", async () => expect(await sqlError("SELECT 1 AS a, 2 AS a")).toMatchObject({ code: "QUERY_FAILED", message: expect.stringContaining('"a"') }));
it("two result sets are QUERY_FAILED", async () => expect(await sqlError("SELECT 1 AS a; SELECT 2 AS b")).toMatchObject({ code: "QUERY_FAILED" }));
it("sql_variant is QUERY_FAILED naming the column", async () => expect(await sqlError("SELECT CAST(1 AS sql_variant) AS v")).toMatchObject({ code: "QUERY_FAILED", message: expect.stringContaining('"v"') }));
it("a result past maxBytes is TOO_LARGE", async () => expect(await sqlError(bigQuery, { maxBytes: 1024 })).toMatchObject({ code: "TOO_LARGE" }));
it("a wrong password or a database the login can't open is AUTH_FAILED", async () => { expect(await sqlError(q, { password: "wrong" })).toMatchObject({ code: "AUTH_FAILED" }); expect(await sqlError(q, { database: "nope" })).toMatchObject({ code: "AUTH_FAILED" }); });
it("encrypt with an untrusted certificate is CONNECT_FAILED; trustServerCertificate accepts it", async () => { expect(await sqlError(q, { encrypt: true })).toMatchObject({ code: "CONNECT_FAILED" }); expect((await fetchSql(q, { encrypt: true, trustServerCertificate: true })).unchanged).toBe(false); });
it("reads at most pageSize rows ahead", async () => expect(maxBuffered(fetchSql(rows5000, { pageSize: 100 }))).toBeLessThanOrEqual(100));
```
- [ ] **Step 3:** Run unit and Docker tests. Expected: FAIL.
- [ ] **Step 4:** Implement over `tedious` (`connectTimeout: CONNECT_MS`, `requestTimeout: TOTAL_MS`, `request.pause()`/`resume()` around a queue of `pageSize` rows). Tests pass; Pro definition of done.
- [ ] **Step 5:** Commit on `connectors-sqlserver`; PR "Add the SQL Server connector"; merge.

### Task 18: `@fluximporter/emdash-pro`: the wrapper and connector providers

**Files:** Create `packages/emdash-pro/package.json`, `src/index.ts`, `src/index.workerd.ts`, `src/providers.ts`, `src/forms.ts`, `src/astro/upload.ts`, `src/admin/index.tsx`, `scripts/build.mjs`, `test/providers.test.ts`, `test/package.test.ts`.

**Interfaces:** Consumes Tasks 5-7 (`SourceProvider`, `ProviderForm`, `pin`, `extensions`, `uploadEntrypoint`, `bundle`) through `"@fluximporter/emdash": "link:../../../emdash-fluximporter/packages/emdash"` until Task 9 ships, then `~0.9.0`; and Tasks 15-17. Produces
```ts
export function fluxImporterPro(options?: FluxImporterOptions): PluginDescriptor<FluxImporterOptions>; // id "fluximporter", entrypoint "@fluximporter/emdash-pro", adminEntry "@fluximporter/emdash-pro/admin"
export function createPlugin(options?: FluxImporterOptions): ReturnType<typeof coreCreatePlugin>;
export function fluxImporterProRoutes(options?: Omit<FluxImporterRoutesOptions, "uploadEntrypoint" | "bundle">): AstroIntegration;
// internal (src/providers.ts, src/forms.ts), tested but not exported from the package:
function providerFor(connector: Connector, gate: LicenceGate): SourceProvider;
const FORMS: Readonly<Record<ConnectorKind, ProviderForm>>;
```
Exports: `"."` with conditions `{ "workerd": "./dist/index.workerd.js", "default": "./dist/index.js" }`, `"./admin"` (TSX source, shipped as the core ships its admin, for Astro to bundle), `"./astro/upload"`. `@fluximporter/connectors` is a `workspace:*` devDependency; `scripts/build.mjs` bundles with esbuild (ESM, `bundle: true`, `external` = the package's `dependencies` and `peerDependencies`), so connector code is inlined and the drivers stay dependencies; types come from `tsc --emitDeclarationOnly` and expose no connector type. `index.workerd.ts` registers no connector providers. `LicenceGate` comes from Task 19; until then `providerFor` takes `{ require(context: ProviderContext): Promise<void> }` and tests pass an allow-all gate.

- [ ] **Step 1: Fact V6.** Build a probe: `sites/dev-cf` with a `link:` to the package, `pnpm build`, and check the Worker bundle has no `ssh2`, `basic-ftp` or `tedious`. If the `workerd` condition isn't used, add `vite.resolve.conditions` through `fluxImporterProRoutes` (check Astro's and Cloudflare's docs for the option first) and record what worked.
- [ ] **Step 2: Write the failing tests**
```ts
it("parseConfig keeps credentials and applies the connector's rules", () => expect(providerFor(connectors.sftp, allow).parseConfig({ host: "h", user: "u", path: "p", credentials: { privateKey: "k", passphrase: "kp" } })).toEqual({ host: "h", port: 22, user: "u", path: "p", credentials: { privateKey: "k", passphrase: "kp" } }));
it("refuses both password and privateKey with BAD_CONFIG", …);
it("stages a changed file and returns state", async () => expect(await fetchVia(fakeConnector)).toMatchObject({ changed: true, fetch: { status: 200, state: { path: "/x/p.csv", size: 3 } } }));
it("returns previous's file when the hash is equal", async () => expect(await fetchVia(sameBytes)).toMatchObject({ changed: false, fetch: { uploadId: previous.uploadId } }));
it("returns a pin for a first SFTP connect", async () => expect((await fetchVia(sftpFirst)).pin).toEqual({ hostKey: "SHA256:…" }));
it("passes limits.maxBytes as given (the core already lowers it to maxXlsxBytes for an XLSX template)", async () => { await fetchVia(c, allow, { limits: { ...LIMITS, maxBytes: 1234 } }); expect(c.lastInput.maxBytes).toBe(1234); });
it("maps ConnectorError to ProviderError with the same code", async () => expect(await fetchErr(notFound)).toMatchObject({ name: "ProviderError", code: "NOT_FOUND", httpStatus: 502 }));
it("checks the licence before connecting", async () => { await expect(fetchVia(c, deny)).rejects.toMatchObject({ code: "LICENCE_REQUIRED" }); expect(c.calls).toBe(0); });
it("the packed tarball has no @fluximporter/connectors dependency", async () => expect(Object.keys((await packedManifest()).dependencies)).not.toContain("@fluximporter/connectors"));
```
- [ ] **Step 3:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL. Implement. `FORMS` holds each connector's fields from `connectors.md` §2 with labels, the FTP and `encrypt: false` clear-text notices, `hostKey` as `readOnly`.
- [ ] **Step 4: V1 on a clean site.** In `.superpowers/wt/pro-site/` (plugin repo), a fresh EmDash 1.6 site that depends on only the packed Pro tarball (its core from `link:`/npm as available): `astro.config.mjs` uses `fluxImporterPro()` and `fluxImporterProRoutes()`; `pnpm build` and `node ./dist/server/entry.mjs` on Node; the same with `@astrojs/cloudflare` under `wrangler dev`. Check: the plugin is `fluximporter`, `/_emdash/admin/plugins/fluximporter/imports` opens, an upload through `/_emdash/api/fluximporter/uploads` succeeds, `sources/kinds` lists four kinds on Node and none on workerd.
- [ ] **Step 5:** Pro definition of done; commit on `emdash-pro-wrapper`; PR "Add the EmDash Pro wrapper with connector sources"; merge.

### Task 19: Activation, runtime gating and the licence page

**Files:** Create `packages/emdash-pro/src/licence/{client,gate,state}.ts`, `src/routes.ts`, `src/admin/LicencePage.tsx`, `test/licence.test.ts`, `test/admin/licence.test.tsx`; modify `src/index.ts`, `src/admin/index.tsx`.

**Interfaces:** Consumes Task 7 (`ProviderContext`, `extensions.routes/admin`), Task 18. Produces
```ts
export const LICENCE_URL = "https://licences.fluximporter.com";
export const ALLOWED_LICENCE_URLS = ["https://licences.fluximporter.com", "https://licences-sandbox.fluximporter.com"] as const;
export const KEY_SETTING = "proLicenceKey";          // settingsSchema type "secret"
export const STATE_KEY = "state:pro-licence";        // ctx.kv
export interface LicenceState { keyHash: string; host: string; licence: "active" | "past_due" | "lapsed"; updatesUntil: string | null; lastSuccess: string; checkAgainAfter: string }
export type GateCode = "LICENCE_REQUIRED" | "NOT_ACTIVATED" | "LICENCE_REVOKED" | "LICENCE_NOT_FOUND" | "LICENCE_UNREACHABLE" | "SITE_LIMIT" | "LICENCE_LAPSED";
export interface LicenceGate { require(context: ProviderContext): Promise<void> } // throws ProviderError(code, message, 403)
export function createGate(deps: { fetch: typeof fetch; now: () => number; baseUrl: string }): LicenceGate;
```
Routes (admin, through `extensions.routes`): `pro/licence` → `{ hasKey, keyHint (last 5 characters), host, state, updatesUntil, activations?, seats? }` (never the key); `pro/licence/activate` `{ key }`; `pro/licence/deactivate` `{}`; `pro/licence/check` `{}`. Admin page `{ path: "/licence", label: "Pro licence", icon: "key", group: "Imports" }`.

- [ ] **Step 1: Write the failing tests** (fake `fetch` for the service, fake kv/settings)
```ts
it("checks on first use and caches ok for 7 days", async () => { await gate.require(ctx); await gate.require(ctxAt(days(6))); expect(service.statusCalls).toBe(1); });
it("checks again after checkAgainAfter", async () => { await gate.require(ctxAt(days(8))); expect(service.statusCalls).toBe(2); });
it("keeps working on day 29 offline", async () => { service.down(); await expect(gate.require(ctxAt(days(29)))).resolves.toBeUndefined(); });
it("stops on day 31 offline", async () => expect(gate.require(ctxAt(days(31)))).rejects.toMatchObject({ code: "LICENCE_UNREACHABLE" }));
it("a revoked answer clears the cached ok", async () => { service.answer({ status: "revoked" }); await expect(gate.require(ctxAt(days(8)))).rejects.toMatchObject({ code: "LICENCE_REVOKED" }); expect(await kv.get(STATE_KEY)).toBeNull(); });
it("lapsed with status ok keeps working", async () => { service.answer({ status: "ok", licence: "lapsed" }); await expect(gate.require(ctxAt(days(8)))).resolves.toBeUndefined(); });
it("re-activates when the site's host changes and shows SITE_LIMIT", async () => expect(gate.require(ctxWithUrl("https://new-shop.com"))).rejects.toMatchObject({ code: "SITE_LIMIT", message: expect.stringContaining("1 of 1") }));
it("sends the punycode host for a Unicode site URL", async () => { await gate.require(ctxWithUrl("https://bücher.example")); expect(service.lastDomain).toBe("xn--bcher-kva.example"); });
it("sends the key only in the Authorization header", async () => expect(service.urls.every((u) => !u.includes("FLUX-"))).toBe(true));
it("ignores FLUX_LICENCE_URL outside the allowed list", () => expect(licenceBaseUrl("https://evil.example")).toBe(LICENCE_URL));
it("deactivate on a lapsed licence keeps the key and shows the message", async () => expect(await route("pro/licence/deactivate")).toMatchObject({ error: { code: "LICENCE_LAPSED" } }));
it("the page shows Updates until and the sites using the licence", …expect(screen.getByText("Updates until 30 November 2027")).toBeVisible());
```
- [ ] **Step 2:** Run the two files. Expected: FAIL.
- [ ] **Step 3:** Implement: `keyHash` is the SHA-256 of the key (so a key change invalidates the state); the host is `new URL(context.siteUrl).hostname`; `checkAgainAfter` is the service's; unreachable = network error, timeout (10 s) or `5xx`. The licence page uses Kumo like the core's pages and shows `SITE_LIMIT` with the seat numbers.
- [ ] **Step 4:** Tests pass; Pro definition of done; against `licences-sandbox` with a sandbox key in `FLUX_TEST_LICENCE_KEY` (never printed): activate `pro-check.example` (not counted), status `ok`, deactivate. Screenshots of the licence page in both themes at 1280 and 390.
- [ ] **Step 5:** Commit on `emdash-pro-licence`; PR "Activate and check the Pro licence"; merge.

### Task 20: Flux Relay

**Files:** Create `packages/relay/package.json` (`"private": true`, version `1.0.0`), `src/{config,secrets,staging,scheduler,server,licence,main}.ts`, `Dockerfile`, `relay.example.json`, `README.md` (Relay's own documentation: config reference, TLS, deactivation), `test/*.test.ts`, `test/docker/relay.test.ts`; `.github/workflows/relay.yml`.

**Interfaces:** Consumes Tasks 15-17, `licence-api.md` §6.3. Produces the HTTP API of `connectors.md` §8 and the config file (JSON, path from `RELAY_CONFIG`, default `/config/relay.json`):
```ts
interface RelayConfig {
	licenceKey: string;
	publicHost: string;                               // the activation's domain
	tokens: string[];                                 // each 43-512 characters of [A-Za-z0-9_-]
	listen?: { host?: string; port?: number };        // default 0.0.0.0:8080
	tls?: { cert: string; key: string };              // file paths
	behindProxy?: boolean;                            // required without tls unless listen.host is loopback
	dataDir?: string;                                 // default /data
	maxBytes?: number;                                // default 52428800
	refreshMinutes?: number;                          // default 60, 1-1440
	connections: Record<string, { kind: ConnectorKind; refreshMinutes?: number; [field: string]: unknown }>; // secrets inline by name, or { "env": "NAME" }
}
export function loadConfig(text: string, env: Record<string, string | undefined>): RelayConfig; // throws naming the path of each problem, never a value
export const RELEASED_AT: string; // from the image's RELAY_RELEASED_AT env, baked at build
```
Image `ghcr.io/fluximporter/relay:<version>` (also `:1` and `:latest`), `linux/amd64` and `linux/arm64`, Node 22 slim, non-root, `HEALTHCHECK` with a Node one-liner on `/health`.

- [ ] **Step 1: Write the failing tests**
```ts
it("refuses a short token, an unknown key and a bad connection name, naming paths not values", () => expect(() => loadConfig(bad, {})).toThrow(/tokens\[0\].*connections\.Bad Name/s));
it("refuses plain HTTP on a public listen address without behindProxy", () => expect(() => loadConfig(noTls, {})).toThrow("listen.host"));
it("health is unauthenticated", async () => expect(await json(get("/health"))).toEqual({ status: "ok", version: "1.0.0" }));
it("a wrong token is 401 UNAUTHORIZED with WWW-Authenticate", async () => { const r = await get("/v1/sources/products", "wrong"); expect(r.status).toBe(401); expect(r.headers.get("WWW-Authenticate")).toBe("Bearer"); });
it("serves the staged file with the headers of §8.4", async () => expect(headersOf(await get("/v1/sources/products", T))).toMatchObject({ "content-type": "text/csv", etag: `"${SHA}"`, "cache-control": "no-store", "content-disposition": 'attachment; filename="products-2.csv"' }));
it("answers 304 to If-None-Match and HEAD without a body", …);
it("serves a byte range with 206, Content-Range and the same ETag; If-Range with a stale ETag gets the whole file", …); // cross-track: WordPress fetches in resumable steps (its P5); add Range to connectors.md §8.4
it("answers NOT_STAGED with Retry-After 30 before the first fetch", …);
it("answers the first failure before any staged file", async () => expect(await errorOf(get("/v1/sources/down", T))).toEqual({ status: 502, code: "CONNECT_FAILED" }));
it("keeps the last staged file and sets Flux-Last-Error after a failed refresh", …);
it("refresh answers 202 started, then running while it runs", …);
it("never makes a request wait on an upstream fetch", async () => expect(await timeOf(get("/v1/sources/slow", T))).toBeLessThan(200));
it("over maxBytes is TOO_LARGE 413", …);
it("refuses to serve on LICENCE_NOT_FOUND, revoked, or a key whose updates ended before the image's release", async () => expect(await errorOf(get("/health"))).toEqual({ status: 503, code: "LICENCE_INACTIVE" }));
it("a lapsed, activated licence keeps serving; unreachable keeps serving for 30 days", …);
it("a licence revoked at the daily check stops /v1/sources with 503 LICENCE_INACTIVE", …);
it("pins an SFTP host key in dataDir/pins.json and refuses a changed one", …);
```
Docker test: the image built locally, config with the Task 15 servers, an FTP and a SQL Server connection, fetched and served end to end.
- [ ] **Step 2:** Run `pnpm --filter relay test` and `test:docker`. Expected: FAIL.
- [ ] **Step 3:** Implement: staging under `<dataDir>/staged/<name>/` (file + `meta.json`, written to a temp file and renamed); licence at start (activate, then status, platform `relay`, domain `publicHost`), daily, and hourly while inactive; the 30-day rule from a cache in `<dataDir>/licence.json`. `relay.yml` builds on tag `relay-v*` with `RELAY_RELEASED_AT` = the tag's commit time.
- [ ] **Step 4:** Tests pass; Pro definition of done; `docker build` and run locally with a sandbox key (`FLUX_LICENCE_URL=https://licences-sandbox.fluximporter.com`).
- [ ] **Step 5:** Commit on `flux-relay`; PR "Add Flux Relay"; merge. Then ask the owner before pushing tag `relay-v1.0.0` (a public image); after the push, the owner sets the GHCR package `relay` to public in the org's package settings.

### Task 21: EmDash on Workers through Relay (parity run)

**Files:** Create `scripts/relay-parity.sh` (Pro repo); in the plugin repo `packages/emdash/tests/integration-cf/relay.test.ts` (skipped unless `FLUX_RELAY_URL` and `FLUX_RELAY_TOKEN` are set) and a `test:relay` script.

**Interfaces:** Consumes Task 4 (`lastError.remote`), Task 20 (image or local build), the plugin repo's `test:cf` harness (`sites/dev-cf`, `FLUX_CF_PORT`).

- [ ] **Step 1: Write the tests** (`relay.test.ts`, through the dev-cf site's routes as `parity.test.ts` does)
```ts
it("imports products.csv from FTP through Relay", async () => expect(await importVia("products-ftp", csvTemplate)).toMatchObject({ status: "completed", created: 3 }));
it("imports SQL Server rows as JSON Lines through Relay", async () => expect(await importVia("products-sql", { ...jsonlTemplate, source: { format: "jsonl" } })).toMatchObject({ created: 3 }));
it("an unchanged source is skipped", async () => expect(await importVia("products-ftp", csvTemplate)).toEqual(expect.objectContaining({ skipped: "unchanged" })));
it("a wrong token imports nothing and shows UNAUTHORIZED", async () => { expect(await fetchErr(withToken("x"))).toMatchObject({ code: "HTTP_ERROR", remote: { code: "UNAUTHORIZED" } }); expect(await jobsCount()).toBe(before); });
it("an upstream failure shows Relay's code and message and imports nothing", async () => expect(await fetchErr("down-ftp")).toMatchObject({ remote: { code: "CONNECT_FAILED", message: expect.stringContaining("127.0.0.1:2199") } }));
```
- [ ] **Step 2:** `relay-parity.sh`: `docker compose up` the Task 15 servers; run Relay (connections `products-ftp`, `products-sql`, `down-ftp` on a closed port) with the sandbox key from `FLUX_TEST_LICENCE_KEY`; expose it with `docker run cloudflare/cloudflared tunnel --url http://relay:8080` (a public `trycloudflare.com` HTTPS host, so the URL source's private-address guard applies as in production); export `FLUX_RELAY_URL`/`FLUX_RELAY_TOKEN`; run `pnpm test:relay` in the plugin repo; tear down.
- [ ] **Step 3:** Run it. Expected: 5 passed. Record the versions and the result in the PR body.
- [ ] **Step 4:** Plugin definition of done (the new file is skipped in CI).
- [ ] **Step 5:** Commit in both repos on `relay-parity`; PRs "Run the Workers parity check through Flux Relay"; merge.

### Task 22: The Pro release pipeline and the install check

**Files:** Create `scripts/release-emdash-pro.sh` (Pro repo), `packages/emdash-pro/README.md` (install summary); modify `packages/emdash-pro/package.json` (`"@fluximporter/emdash": "~0.9.0"`, version `1.0.0`).

**Interfaces:** Consumes Task 9 (0.9.0 on npm), Task 12 (`publish-release.mjs`), Tasks 18-19. Produces `emdash/1.0.0.tgz` in R2 with a `releases` row in the sandbox D1 (live at launch, Task 27).

- [ ] **Step 1:** Switch the core dependency from `link:` to `~0.9.0`; Pro definition of done; `pnpm pack`; check the tarball: no `@fluximporter/connectors` in `dependencies`, connector code in `dist`, `LICENSE` is the Pro licence, no source maps that embed `packages/connectors` paths.
- [ ] **Step 2:** `scripts/release-emdash-pro.sh 1.0.0` runs Step 1's checks and `publish-release.mjs emdash 1.0.0 <tgz> --env sandbox`.
- [ ] **Step 3: Install check (Fact V5 on the real route).** Two fresh EmDash 1.6 sites under `.superpowers/wt/pro-install/`, one with npm 11, one with pnpm 10, each with `.npmrc` `//licences-sandbox.fluximporter.com/:_authToken=${FLUX_PRO_KEY}` and `FLUX_PRO_KEY` from the sandbox key: install `https://licences-sandbox.fluximporter.com/v1/download/emdash/1.0.0`; build; run; open the licence page; activate. Then: the lockfile holds no key (`grep -c FLUX- package-lock.json pnpm-lock.yaml` → 0); a frozen reinstall works; without `FLUX_PRO_KEY` it fails with 401. Record the results in the PR body.
- [ ] **Step 4:** Commit on `emdash-pro-release`; PR "Package and upload EmDash Pro 1.0.0 to the sandbox"; merge.

## Stream D: site (`/home/dan/Code/misc/fluximporter-site`)

### Task 23: Terms and FAQ updates

**Files:** Modify `src/components/legal/Terms.astro` (sites list at lines 71-72, the platforms sentence, the cancel paragraph at line 106, `UPDATED`), `src/data/faq.ts` ("What counts as a site?").

- [ ] **Step 1:** Add "single-label hosts without a dot, such as `wordpress`" to the uncounted hosts in both places (wording of `licence-api.md` §3).
- [ ] **Step 2:** Add to Terms and the FAQ: "One Flux Importer Pro licence covers EmDash and WordPress. A site uses one of your licence's places whichever platforms activate it."
- [ ] **Step 3:** Cancel and portal: "in Paddle's customer portal, from the link in your Paddle receipt email, or by emailing us". Leave "we work to fix bugs" as it is (owner decision pending, see "Owner actions").
- [ ] **Step 4:** Site definition of done; screenshots of the two changed sections in both themes at 1280 and 390.
- [ ] **Step 5:** Commit on `terms-single-label-hosts`; PR "Update the Terms and FAQ for single-label hosts and both platforms"; merge; check live.

### Task 24: Paddle checkout on /pricing/ and the success page (sandbox)

**Files:** Create `src/data/checkout.ts`, `src/components/pricing/checkout.ts`, `src/components/pricing/CheckoutThanks.astro`, `src/components/pricing/thanks.ts`, `src/content/docs/pricing/thanks.mdx`, `public/_headers`, `test/thanks.test.ts` (adds `vitest` to the site, the version the plugin repo uses), `vitest.config.ts`; modify `src/components/pricing/Pricing.astro`, `package.json` (`test` script).

**Interfaces:** Consumes Task 10 (`https://licences-sandbox.fluximporter.com`, CORS for `http://localhost:4321`). Produces
```ts
// data/checkout.ts
export type CheckoutMode = "off" | "sandbox" | "live";
export const CHECKOUT: { mode: CheckoutMode; clientToken: string; licenceUrl: string; prices: Record<"site" | "studio" | "agency", string> };
// from PUBLIC_CHECKOUT (default "off") and PUBLIC_PADDLE_CLIENT_TOKEN; sandbox prices are the first-year IDs in Global Constraints; live ones are added in Task 26
// thanks.ts
export function readTransactionId(hash: string): string | null;  // /^#(txn_[a-z0-9]{26})$/
export function pollKey(txn: string, deps: { fetch: typeof fetch; sleep: (ms: number) => Promise<void>; licenceUrl: string }): Promise<{ key: string; tier: string } | null>; // 20 tries, 3,000 ms apart
```
The success page also offers "Download Flux Importer Pro for WordPress": a button that fetches `/v1/download/wordpress/<latest>` with the key in `Authorization: Bearer` and saves the blob as a file (no key in any URL), shown once a `wordpress` release exists (cross-track, controller ruling).
`public/_headers`: `/pricing/thanks/*` with `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex`; the page also has `<meta name="referrer" content="no-referrer">` and `pagefind: false`.

- [ ] **Step 1:** Read Paddle.js v2's checkout docs (`paddle:paddle-checkout-web` skill): `Paddle.Environment.set`, `Paddle.Initialize({ token, eventCallback })`, `Paddle.Checkout.open({ items: [{ priceId, quantity: 1 }], settings: { displayMode: "overlay", showAddDiscounts: true } })`, and the `checkout.completed` event's transaction id field. Use what the docs say where it differs.
- [ ] **Step 2: Write the failing tests**
```ts
it("reads a transaction id from the fragment only", () => { expect(readTransactionId("#txn_01m8p27mamny3tcmh5fzqeeenn")).toBe("txn_01m8p27mamny3tcmh5fzqeeenn"); expect(readTransactionId("#txn_x")).toBeNull(); });
it("polls through 404 and returns the key", async () => expect(await pollKey(TXN, after404s(3))).toEqual({ key: "FLUX-…", tier: "site" }));
it("stops after 20 polls and shows the fallback", async () => { expect(await pollKey(TXN, always404)).toBeNull(); expect(calls).toBe(20); });
it("sends no custom headers, no credentials and no referrer", async () => expect(lastInit).toEqual({ credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" }));
it("strips the transaction id from the URL", () => expect(replaced).toEqual(["/pricing/thanks/"]));
it("shows the fallback without polling when the page has no transaction id", async () => { await mountThanks(""); expect(calls).toBe(0); expect(text()).toContain("Your key is on its way by email"); });
```
- [ ] **Step 3:** `pnpm test`. Expected: FAIL. Implement. With `mode: "off"` the pricing page is byte-for-byte today's (check the built HTML). With a mode on, each tier's button reads "Buy Pro Site" etc. and opens the overlay; `checkout.completed` sends the browser to `/pricing/thanks/#<txn>`. The thanks page shows the key with a Copy button, the tier, the next steps (link to `/emdash/pro/`), and the fallback: "Your key is on its way by email. If it hasn't arrived within an hour, write to enquiry@fluximporter.com with your Paddle receipt number."
- [ ] **Step 4:** `PUBLIC_CHECKOUT=sandbox pnpm dev` with the sandbox client token (the owner creates it in the sandbox dashboard if none exists); one purchase with Paddle's test card. **Owner action 2:** the owner makes this card purchase; then check that the subscription moved to the renewal price with `next_billed_at` unchanged (`paddle-sandbox` MCP, Fact V3 on a card-paid subscription) and record it in the licence service README. Site definition of done; screenshots of the tier cards (mode on) and the thanks page (key, fallback) in both themes at 1280 and 390.
- [ ] **Step 5:** Commit on `paddle-checkout`; PR "Add Paddle checkout and the purchase confirmation page (off by default)"; merge. Production stays `off` until Task 27.

### Task 25: Pro documentation

**Files:** Create `src/content/docs/emdash/pro/{index,install,licence,connectors,relay}.md`; modify the docs sidebar config, `src/data/pricing.ts` (`PLATFORMS`: FTP on Workers "Via Flux Relay"; FTPS on Node "Direct" without the `nodeTodo`, as Task 15 proved it in the plugin's code path).

**Interfaces:** Consumes Tasks 18-22 (exports, `.npmrc` recipe, licence page, forms, Relay README).

- [ ] **Step 1:** `install`: the `.npmrc` line, `FLUX_PRO_KEY` locally and in CI (Workers Builds, GitHub Actions), `pnpm add https://licences.fluximporter.com/v1/download/emdash/<version>`, `fluxImporterPro()` and `fluxImporterProRoutes()` replacing the core's two calls, the vendored-tarball fallback, Workers and sandboxed sites through Relay. `licence`: activation, seats, what counts, offline 30 days, lapsed, deactivating. `connectors`: each connector's settings (from `connectors.md` §2), host-key pinning, clear-text warnings, format choice, limits and errors. `relay`: `docker run` with a config file, the config reference, TLS or a proxy, the URL source with `Authorization: Bearer`, the API, licence behaviour.
- [ ] **Step 2:** Site definition of done (links checked); screenshots of `install` in both themes at 390.
- [ ] **Step 3:** Commit on `pro-docs`; PR "Document Flux Importer Pro for EmDash and Flux Relay"; merge (pages can go live before launch: they describe installing, which needs a key).

## Stream E: launch (owner-gated)

### Task 26: The live catalog and the live licence service

**Waits on:** the owner's go-ahead for each live change below, Paddle's approval of `fluximporter.com` as a checkout domain, and the answer on `digital-goods`.

**Files:** Modify licence service `wrangler.jsonc` (top-level live price vars), `README.md` ("Live" and "Runbook"); site `src/data/checkout.ts` (live price IDs).

- [ ] **Step 1:** Ask the owner for the go-ahead and the planned launch day. Then with the `paddle-live` MCP: read the sandbox products and prices and create their live twins exactly (names "Flux Importer Pro Site/Studio/Agency", first-year and renewal yearly prices, USD with the sandbox's EUR override country list, `tax_mode`, quantity 1, `custom_data { app: "fluximporter", tier, kind }`, tax category `digital-goods` if approved, else `standard`). Show the owner the six new price IDs.
- [ ] **Step 2:** Create the live discount `FLUXFOUNDER`: percentage `40`, restricted to the three live first-year prices, not recurring, enabled for checkout, `expires_at` = launch day + 60 days at 23:59:59 UTC. Create it in sandbox too if it doesn't exist there, for testing.
- [ ] **Step 3:** The owner creates a live API key and puts it with `npx wrangler secret put PADDLE_API_KEY` (live Worker); create the live notification destination (`https://licences.fluximporter.com/paddle/webhook`, the sandbox destination's event list) and the owner puts its secret with `wrangler secret put PADDLE_WEBHOOK_SECRET`. Set the live price vars; deploy the live Worker.
- [ ] **Step 4:** The owner turns off plan changes in the live customer portal settings. README "Runbook": a tier change in Paddle uses the new tier's **renewal** price; refunds revoke (also renewals); how to read a licence's state with `wrangler d1 execute` without printing keys.
- [ ] **Step 5:** Check: a live `simulation` of `transaction.completed` for a Flux price reaches the live Worker (Workers Logs show no error); an agentbolt-style event is ignored. Commit on `live-catalog`; PRs in both repos "Add the live Paddle catalog"; merge.

### Task 27: Launch day

**Waits on:** Task 14 (the key email is live: checkout doesn't open without it), Task 22 and Task 26, and the owner's go-ahead for the day.

**Files:** Site `src/components/pricing/Pricing.astro` (waitlist form and buttons), `src/data/pricing.ts` (`PRO.status`, the header comment), `src/data/faq.ts` (lines 19 and 83), `src/components/legal/Terms.astro` (line 28), `RefundPolicy.astro` (line 22), `PrivacyPolicy.astro` (lines 5, 95, 163, 184, 234: present tense; Cloudflare Email Sending sends the key email), each page's `UPDATED`.

- [ ] **Step 1:** `node scripts/publish-release.mjs emdash 1.0.0 <tgz>` against the live D1 (the same R2 object); check `curl -sI -H "Authorization: Bearer $FLUX_PRO_KEY" …` is 200 with a live key once one exists (Step 4), 401 without.
- [ ] **Step 2:** Remove the waitlist form and every "not on sale yet" and "in development" line listed above; the FAQ's founder answer says the code goes to waitlist members by email and works until launch day + 60; dates set to launch day.
- [ ] **Step 3:** Build with `PUBLIC_CHECKOUT=live` and the live client token (Workers Builds variables); site definition of done; screenshots of /pricing/ in both themes at 1280 and 390.
- [ ] **Step 4:** Owner's choice: one real Pro Site purchase and refund to prove live end to end (licence made, key email arrives, download works, refund revokes). Commit on `launch`; PR "Open Flux Importer Pro checkout"; merge; check live; the owner emails `FLUXFOUNDER` to the waitlist.
- [ ] **Step 5:** Confirm `FLUXFOUNDER`'s `expires_at` matches the real launch day + 60; correct it in Paddle live if the day moved.

## Stream F: generic import gaps (`/home/dan/Code/misc/emdash-fluximporter`; Task 37 in the site)

**Spec:** `docs/superpowers/specs/2026-12-01-generic-gaps-design.md` (added 2026-12-01). The owner decided that every
gap the CoursesWP analysis found that isn't specific to courses goes into Flux Importer on both platforms. These tasks
are the EmDash side and the two shared-contract PRs; the WordPress side is in `2026-11-30-wordpress-track.md`
(amendments to its Tasks 9-12, and its Tasks 25-34).

**Order.**

- **Now:** Tasks 28 and 29. They are documentation and tests, so they can merge before 0.9.0.
- **Before launch:** Tasks 30-36. They can be developed now, but they merge after Task 9 tags `v0.9.0`, so 0.9.0's
  release notes stay true. Task 37 waits on the owner. Task 38 releases 0.10.0.
- **After launch:** Tasks 39-42, in the first post-launch release.

### Task 28: Shared contract: featured image, API paging and allowed tags

**Files:** Modify `docs/shared/template-format.md` (§1 table, §3, §5, a new section for `source.paging`),
`docs/shared/connectors.md` (§4, §5).

**Interfaces:** Produces the contract text that WordPress Tasks 12 (amendment), 25 and 28 and EmDash Tasks 32 and 36
implement: the core post field `post_thumbnail`, `source.paging`, the `portableText` option `allowedTags`, and the
codes `thumbnail_not_supported`, `TOO_MANY_PAGES` and `PAGING_OTHER_HOST`. The spec's "Contract changes" section gives
the content.

- [ ] **Step 1: §1 and §5.** Add three rows to the "What this document adds" table. Add one line to §5 saying an older
  plugin refuses a template that uses them, with the first release that accepts each key (EmDash 0.10.0; WordPress
  1.0.0 or the release that ships the task).
- [ ] **Step 2: §3, `post_thumbnail`.** Write the row and rules:
  - only the `image` type, only `"entity": "post"`;
  - `set_post_thumbnail()`, and `delete_post_thumbnail()` on an empty value;
  - `thumbnail_not_supported` at job creation when the post type lacks `thumbnail` support;
  - on EmDash, an `image` mapping into an `image` field is the counterpart, and §6's re-map asks for one.
- [ ] **Step 3: The paging section.** Cover:
  - the four kinds and `maxPages`;
  - the stop rules and the merged staged file;
  - `json` and `jsonl` only, and no effect on uploads and connector sources;
  - same-origin next URLs (`PAGING_OTHER_HOST`), and `TOO_MANY_PAGES`;
  - one example per kind.
- [ ] **Step 4: `allowedTags` in §5's `portableText` row.** Give the fixed tag set, the `html`/`markdown` rule, unwrap
  with `removed_markup`, and the rule that it never widens.
- [ ] **Step 5: `connectors.md` §4 and §5.** Add one line each: a paged fetch is unchanged when the merged SHA-256 is,
  validators aren't used, and every page counts toward the size limit and the 120 s total.
- [ ] **Step 6:** Run `pnpm format`. Commit on `shared-contract-generic-gaps`. Open the PR "Settle the shared contract
  for featured images, API paging and allowed tags", then merge it.

### Task 29: Content hooks for other plugins: test and document

**Files:** Create `packages/emdash/tests/integration/content-hooks.test.ts` and a listener plugin at
`tests/integration/fixtures/hook-listener/`, registered by the integration server's config
(`tests/integration/server.ts`). In the site, create `src/content/docs/emdash/guides/other-plugins.md` and add it to the
sidebar.

**Interfaces:** Produces the documented promise to other EmDash plugins: `content:afterSave` and `content:afterDelete`
see the entries an import writes and the missing phase trashes; `content.data.flux_source_id` tells them apart. There
is no job-finished event on EmDash (spec, "Refinements").

- [ ] **Step 1: Write the failing tests.**
```ts
it("content:afterSave sees each entry an import creates and updates", async () => expect(listener.saves.map((s) => [s.isNew, s.content.data.flux_source_id])).toEqual([[true, "a"], [true, "b"], [false, "a"]]));
it("content:afterDelete sees an entry the missing phase trashes, with permanent false", async () => expect(listener.deletes).toEqual([{ collection: "posts", id: trashedId, permanent: false }]));
it("a dry run fires no content hook", async () => expect(listener.saves).toHaveLength(0));
it("a rollback's restores and deletes reach the hooks", async () => expect(listener.events.map((e) => e.hook)).toEqual(["content:afterSave", "content:afterDelete"]));
```
- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash test:integration -- content-hooks`. Expected: FAIL (no
  listener yet).
- [ ] **Step 3: Add the listener and run again.**
  - If a hook doesn't fire for the runtime's writes, stop and report to the controller with the failing case. The page
    in Step 4 then says hooks are WordPress-only on EmDash, and the spec's item 5 row gets that reason.
  - Don't change engine code in this task.
- [ ] **Step 4: Write the guide page.** "For other plugins": which hooks fire, the event fields, `flux_source_id`, that
  they fire at least once (so handlers must be idempotent), that dry runs fire nothing, and that there's no job-finished
  event. Link the EmDash hook reference.
- [ ] **Step 5:** Run the plugin's Definition of done plus `test:integration`, and the site's Definition of done. Commit
  on `content-hooks-for-plugins`. Open the PRs "Test and document the content hooks imports fire" (plugin) and
  "Document how other plugins see imported entries" (site), then merge both.

### Task 30: Fail a run when the source has too few records (`minRecords`)

**Files:**
- Modify `packages/emdash/src/plugin/schedules.ts` (`ScheduleRow.minRecords`, create and update inputs) and
  `src/plugin/routes.ts` (`createInput.minRecords`).
- Modify `src/engine/jobs.ts` (a counting pass before the first batch), `src/plugin/launch.ts` (a schedule passes it on),
  `src/admin/home/schedules/ScheduleDialog.tsx` and `messages.ts`.
- Tests: `tests/unit/jobs.test.ts`, `tests/unit/schedule.test.ts`, `tests/admin/schedules.test.tsx`.

**Interfaces:** Produces:
```ts
export const MIN_RECORDS_MAX = 1_000_000;
// ScheduleRow gains:  minRecords?: number;      jobs/create input gains:  minRecords?: number (1..MIN_RECORDS_MAX)
// A job below it ends "failed" with error { code: "TOO_FEW_RECORDS", message: "The source has 3 records; this import needs at least 50" }
```
Task 31 alerts on `TOO_FEW_RECORDS`.

- [ ] **Step 1: Write the failing tests.**
```ts
it("fails TOO_FEW_RECORDS before writing anything", async () => { const job = await runReal({ minRecords: 50 }, threeRecords); expect(job).toMatchObject({ status: "failed", error: { code: "TOO_FEW_RECORDS" } }); expect(await entryCount()).toBe(0); });
it("does not run the missing phase below minRecords", async () => expect((await runReal({ minRecords: 50 }, threeRecordsWithMissing)).counters.removed).toBe(0));
it("a dry run reports TOO_FEW_RECORDS too", async () => expect((await runDry({ minRecords: 50 }, threeRecords)).error.code).toBe("TOO_FEW_RECORDS"));
it("refuses 0 and MIN_RECORDS_MAX + 1", () => { expect(parse({ minRecords: 0 }).success).toBe(false); expect(parse({ minRecords: 1_000_001 }).success).toBe(false); });
it("a schedule passes minRecords to its job", async () => expect((await launchJob(scheduleWith({ minRecords: 10 }))).options.minRecords).toBe(10));
it("the schedule dialog sets Fail when fewer than N records", …expect(api.updateSchedule).toHaveBeenCalledWith(expect.objectContaining({ minRecords: 50 })));
```
- [ ] **Step 2:** Run the three files. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The count reads the staged file through the readers (`sources/readers.ts`) with the template's `source` block and
    filter, before any write.
  - The schedule dialog's field reads "Fail the run when the source has fewer than [N] records". It is empty by
    default.
- [ ] **Step 4:** The tests pass; run the plugin's Definition of done.
- [ ] **Step 5:** Commit on `min-records-guard`. Open the PR "Fail a run when the source has too few records", then
  merge it.

### Task 31: Run notifications

**Files:**
- Create `packages/emdash/src/plugin/notify.ts`.
- Modify:
  - `src/plugin/schedules.ts` (`notify`, the last 20 launch notifications);
  - `src/plugin/launch.ts` (alerts on a failed launch and on a pause);
  - `src/plugin/pump.ts` (a summary when a scheduled job ends);
  - `src/engine/types.ts` (`Job.notifications`);
  - `src/plugin/definition.ts` (capability `email:send`, and the comment that justifies it);
  - `src/plugin/routes.ts` (schedule inputs; `jobs/get` returns `notifications`);
  - `src/admin/home/schedules/ScheduleDialog.tsx`, `RunLog.tsx` and `messages.ts`.
- Tests: `tests/unit/notify.test.ts`, `tests/unit/schedule.test.ts`, `tests/admin/schedules.test.tsx`,
  `tests/integration/schedules.test.ts`.

**Interfaces:** Consumes Task 30 (`TOO_FEW_RECORDS`). Produces:
```ts
export const NOTIFY_MAX_RECIPIENTS = 10;
export interface ScheduleNotify { recipients: string[]; summary: "always" | "problems" | "off" }
export type NotificationKind = "summary" | "fetch_failed" | "source_syntax" | "too_few_records" | "schedule_paused";
export interface NotificationRecord { kind: NotificationKind; to: string; at: string; ok: boolean; error?: string }
/** True on the first failure of a kind after a success, and when the schedule pauses; false on a repeat. */
export function shouldAlert(previous: ScheduleRow["lastLaunch"], kind: NotificationKind, pausing: boolean): boolean;
export function summaryMessage(job: Job, schedule: ScheduleRow, site: { name: string; url: string }): { subject: string; text: string };
```
One `ctx.email.send({ to, subject, text })` per recipient, so addresses stay private. Checked in the EmDash docs:
`email:send` gives `ctx.email.send()`, the message is `{ to, cc?, replyTo?, subject, text, html? }`, and sending needs
an active email provider (Settings → Email). What `send()` does with no provider isn't in the docs. Step 3 finds out in
`sites/dev` and records whatever it does as a failed notification ("No email provider is set up in Settings → Email").

- [ ] **Step 1: Write the failing tests.**
```ts
it("sends a summary to each recipient after a scheduled job", async () => expect(sent.map((m) => m.to)).toEqual(["a@example.com", "b@example.com"]));
it("sends nothing on a clean run when summary is problems", async () => expect(sent).toHaveLength(0));
it("a failed record makes it a problem run and lists at most 10 failed rows", async () => expect(sent[0].text.match(/^ {2}- /gm)).toHaveLength(10));
it("alerts once on the first fetch failure and again when the schedule pauses", async () => expect(kinds(sent)).toEqual(["fetch_failed", "schedule_paused"]));
it("does not alert on a retry that fails the same way", () => expect(shouldAlert({ outcome: "failed", code: "HTTP_ERROR" } as never, "fetch_failed", false)).toBe(false));
it("alerts on TOO_FEW_RECORDS and on a source syntax error", async () => expect(kinds(sent)).toEqual(["too_few_records", "source_syntax"]));
it("records each notification on the job, a failed send included", async () => expect((await getJob(deps, id)).notifications).toEqual([{ kind: "summary", to: "a@example.com", at: NOW, ok: false, error: "No email provider is set up in Settings → Email" }]));
it("never notifies for a dry run or a wizard job", async () => expect(sent).toHaveLength(0));
it("refuses 11 recipients and an invalid address", () => expect(issues(scheduleInput({ notify: { recipients: [...eleven], summary: "always" } }))).toEqual(["notify.recipients"]));
it("edits recipients and the summary switch", …expect(api.updateSchedule).toHaveBeenCalledWith(expect.objectContaining({ notify: { recipients: ["ops@example.com"], summary: "problems" } })));
it("the run log shows who was told", …expect(row).toHaveTextContent("Emailed ops@example.com"));
```
Integration test (`tests/integration/schedules.test.ts`): a scheduled run against the feed server with recipients
reaches the dev console provider (`GET /_emdash/api/dev/emails`) with the summary subject.
- [ ] **Step 2:** Run the four files. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **The summary** follows the earlier proposal's digest example:
    - subject "Import report: <schedule> · <site name> · <date>";
    - the non-zero counts, or "No changes";
    - failed rows with key and message;
    - the source;
    - the next run in UTC;
    - a link to the job built from `ctx.site.url`.
  - **Alert subjects** start "Import problem:".
  - **Text** is plain text only; there is no HTML part.
  - **A failed send** never fails the job or the launch.
- [ ] **Step 4:** The tests pass. Run the plugin's Definition of done plus `test:integration`. Take screenshots of the
  schedule dialog's Notifications section in both themes at 1280 and 390, with no horizontal scroll.
- [ ] **Step 5:** Commit on `run-notifications`. Open the PR "Email a summary and alerts for scheduled imports", then
  merge it.

### Task 32: Paging through API results for URL sources

**Files:**
- Create `packages/emdash/src/sources/paging.ts`.
- Modify:
  - `src/engine/template.ts` (`pagingSchema` in `sourceSchema`);
  - `src/sources/fetcher.ts` (paged fetch; no validators when paged);
  - `src/plugin/sources.ts` (`fetchSource` takes the template's paging; without a template it reads page 1 and notes it
    in `lastFetch`);
  - the wizard's URL source step under `src/admin/wizard/source/` (a "Pages" section);
  - `scripts/shared-fixtures.mjs` (writes `docs/shared/fixtures/paging-cases.json`).
- Tests: `tests/unit/paging.test.ts`, `tests/unit/fetcher.test.ts`, `tests/unit/template.test.ts`,
  `tests/integration/url-sources.test.ts` (feed server pages), `tests/admin/source.test.tsx`.

**Interfaces:** Consumes Task 28's contract. Produces:
```ts
export const PAGING_MAX_PAGES = 1000;
export const PAGING_DEFAULT_PAGES = 100;
export type Paging =
	| { type: "link"; maxPages?: number }
	| { type: "next"; path: string; maxPages?: number }
	| { type: "page"; param: string; start?: number; maxPages?: number }
	| { type: "offset"; param: string; size: number; sizeParam?: string; maxPages?: number };
export function nextPageUrl(paging: Paging, current: URL, page: { headers: Headers; body: unknown; records: number; index: number }, origin: string): URL | null; // throws PAGING_OTHER_HOST
export function mergePages(format: "json" | "jsonl", records: string | undefined, pages: readonly Uint8Array[]): Uint8Array;
```
`UrlSourceError` gains the codes `TOO_MANY_PAGES` and `PAGING_OTHER_HOST`. `paging-cases.json` holds
`{ paging, pages, expected: { urls, merged } | { error } }` cases for WordPress Task 28.

- [ ] **Step 1: Write the failing tests.**
```ts
it("follows a Link rel=next header until there is none", async () => expect(requested).toEqual(["/c?p=1", "/c?p=2", "/c?p=3"]));
it("follows a next URL from the body at path, relative or absolute", () => expect(nextPageUrl({ type: "next", path: "links.next" }, u("/c"), page({ links: { next: "/c?cursor=x" } }), ORIGIN)?.href).toBe("https://api.example.com/c?cursor=x"));
it("stops a page or offset source on the first page with no records", async () => expect(requested).toHaveLength(3));
it("merges pages into page 1's document at source.records", () => expect(JSON.parse(text(mergePages("json", "data.items", [p1, p2])))).toEqual({ data: { items: [1, 2, 3, 4] }, meta: { page: 1 } }));
it("fails TOO_MANY_PAGES when maxPages is reached and a next page exists", async () => expect(await fetchError({ maxPages: 2 })).toMatchObject({ code: "TOO_MANY_PAGES" }));
it("refuses a next URL on another origin and sends it no credential", async () => { expect(await fetchError(otherHostNext)).toMatchObject({ code: "PAGING_OTHER_HOST" }); expect(otherHost.requests).toHaveLength(0); });
it("counts every page toward maxSourceBytes", async () => expect(await fetchError(bigPages)).toMatchObject({ code: "TOO_LARGE" }));
it("is unchanged when the merged hash is, and sends no If-None-Match", async () => { expect(result.changed).toBe(false); expect(headersSeen[0]["if-none-match"]).toBeUndefined(); });
it("refuses paging with format csv", () => expect(issuePath(templateSchema.safeParse(csvWithPaging))).toEqual(["source", "paging"]));
it("a fetch without a template reads page 1 and says so", async () => expect((await fetchSource(deps, id)).pagesRead).toBe(1));
it("sets paging on the URL source step", …expect(state.template.source.paging).toEqual({ type: "link" }));
```
- [ ] **Step 2:** Run the five files. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Each page goes through `net.ts`'s guard and redirect checks.
  - The credential header is sent only to the source's origin.
  - The 120 s total is summed over pages.
  - Add the paging cases to the generator and run it.
- [ ] **Step 4:** The tests pass. Run the plugin's Definition of done plus `test:integration`, and
  `node packages/emdash/scripts/shared-fixtures.mjs && git diff --stat docs/shared/fixtures`. Expected: only
  `paging-cases.json` is new, and a second run gives no diff.
- [ ] **Step 5:** Commit on `url-source-paging`. Open the PR "Page through API results for URL sources", then merge it.

### Task 33: A push trigger for schedules

**Files:**
- Modify `packages/emdash/src/plugin/schedules.ts` (`triggerTokenHash`, `lastTriggerAt`) and `src/plugin/routes.ts`:
  - `schedules/trigger`: public, `POST`, `request: { body: "none", headers: ["x-flux-trigger-token"] }`;
  - `schedules/trigger-token`: private; create, rotate or revoke.
- Modify `src/admin/home/schedules/ScheduleDialog.tsx` and `messages.ts`.
- Tests: `tests/unit/schedule-routes.test.ts`, `tests/admin/schedules.test.tsx`, `tests/integration/schedules.test.ts`.

**Interfaces:** Produces:
- `POST /_emdash/api/plugins/fluximporter/schedules/trigger?id=<scheduleId>`, with the header `X-Flux-Trigger-Token`.
- Answers:
  - `202 { due: <at> }`;
  - `401 UNAUTHORIZED`, the same for a wrong token, no token and an unknown schedule;
  - `409 SCHEDULE_PAUSED`;
  - `429 TOO_MANY_TRIGGERS` with `Retry-After`, within 60 s of the last accepted trigger.
- `TRIGGER_TOKEN_BYTES = 32`.
- `createTriggerToken(deps, scheduleId): Promise<{ token: string }>`: shown once; only its SHA-256 is stored.

Checked in the EmDash docs: a `public: true` route skips authentication, and requests without `Origin` (servers) are
allowed. Only headers named in `request.headers` reach the handler. Credential headers (`Authorization`) can't be
declared, hence the custom header.

- [ ] **Step 1: Write the failing tests.**
```ts
it("sets the schedule due on a valid token and answers 202", async () => { expect((await trigger(id, token)).status).toBe(202); expect((await getSchedule(deps, id)).due).toEqual({ at: NOW }); });
it("answers 401 alike for a wrong token, no token and an unknown schedule", async () => expect([await trigger(id, "x"), await trigger(id), await trigger("nope", token)].map((r) => r.status)).toEqual([401, 401, 401]));
it("stores only the token's hash", async () => expect(JSON.stringify(await rawSchedule(id))).not.toContain(token));
it("answers 429 with Retry-After for a second trigger within 60 s", async () => expect((await trigger(id, token)).headers.get("Retry-After")).toBe("60"));
it("answers 409 SCHEDULE_PAUSED for a paused schedule", async () => expect(await errorOf(trigger(paused, token))).toMatchObject({ status: 409, code: "SCHEDULE_PAUSED" }));
it("rotating the token makes the old one fail", async () => expect((await trigger(id, oldToken)).status).toBe(401));
it("shows the trigger URL and the token once", …expect(screen.getByRole("textbox", { name: "Trigger token" })).toHaveValue(token));
```
Integration: a trigger followed by the pump starts exactly one job, and a second trigger during the run doesn't start
another (the schedule's launch claim).
- [ ] **Step 2:** Run the three files. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Compare tokens in constant time over the hashes.
  - The trigger reuses `schedules/run`'s `due` path, so it never bypasses the launch claim or the pause rules.
  - The dialog explains: "Give this URL and token to a service that can call a webhook. Keep the token secret; it can
    start this schedule."
- [ ] **Step 4:** The tests pass. Run the plugin's Definition of done plus `test:integration`. Take screenshots of the
  dialog section in both themes at 1280 and 390.
- [ ] **Step 5:** Commit on `schedule-push-trigger`. Open the PR "Let a webhook start a schedule", then merge it.

### Task 34: Re-run on the last staged file, and re-import one record

**Files:**
- Modify:
  - `packages/emdash/src/plugin/routes.ts` (`createInput`: `reuseStaged`, `onlyKey`);
  - `src/plugin/sources.ts` (`jobFromSource` without a fetch);
  - `src/engine/jobs.ts` and `src/engine/batch.ts` (the key filter; the missing phase off);
  - `src/admin/home/jobs/actions.ts`, `JobRow.tsx` and `messages.ts`.
- Tests: `tests/unit/sources.test.ts`, `tests/unit/jobs.test.ts`, `tests/admin/jobs.test.tsx`.

**Interfaces:** Produces:
```ts
// jobs/create input gains:
reuseStaged?: boolean; // with sourceId only, never with force: the source's latest staged file, no fetch
onlyKey?: string;      // 1-200 characters: only records whose key equals it; the missing phase is off
// errors: 409 NO_STAGED_FILE; 400 VALIDATION_ERROR for reuseStaged without sourceId or with force
// a dry run with onlyKey and no matching record ends with the problem KEY_NOT_FOUND
```
Task 35's panel calls `onlyKey`.

- [ ] **Step 1: Write the failing tests.**
```ts
it("reuseStaged creates the job from the latest staged file without a fetch", async () => { await create({ sourceId, reuseStaged: true, dryRun: true }); expect(feed.requests).toHaveLength(0); });
it("reuseStaged answers NO_STAGED_FILE when the file is gone", async () => expect(await createError({ sourceId: cleaned, reuseStaged: true })).toMatchObject({ code: "NO_STAGED_FILE", status: 409 }));
it("a re-run on the same file is never skipped as unchanged", async () => expect(await create({ sourceId, reuseStaged: true, dryRun: false })).not.toHaveProperty("skipped"));
it("onlyKey plans only the records with that key", async () => expect((await dryRun({ onlyKey: "isbn-2" })).records.map((r) => r.sourceKey)).toEqual(["isbn-2"]));
it("onlyKey turns the missing phase off", async () => expect((await realRun({ onlyKey: "isbn-2" }, withMissing)).counters.removed).toBe(0));
it("onlyKey with no matching record ends the dry run with KEY_NOT_FOUND", async () => expect((await dryRun({ onlyKey: "nope" })).error.code).toBe("KEY_NOT_FOUND"));
it("Run again on the same file starts a dry run from the staged file", …expect(api.createJob).toHaveBeenCalledWith(expect.objectContaining({ reuseStaged: true, dryRun: true })));
```
- [ ] **Step 2:** Run the three files. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The Jobs tab offers "Run again on the same file" on a source job whose staged file still exists.
  - A real run still needs its finished dry run.
- [ ] **Step 4:** The tests pass; run the plugin's Definition of done.
- [ ] **Step 5:** Commit on `rerun-staged-and-one-record`. Open the PR "Re-run on the last fetched file and re-import
  one record", then merge it.

### Task 35: Import info on entries: an editor panel and a list column

**Files:**
- Create `packages/emdash/src/admin/entry/ImportPanel.tsx`, `ImportColumn.tsx` and `messages.ts`.
- Modify `src/admin/index.tsx` (exports `contentEditorPanels` and `contentListColumns`) and `src/plugin/routes.ts`
  (`entries/info`).
- Tests: `tests/unit/entry-info.test.ts`, `tests/admin/entry-info.test.tsx`.

**Interfaces:** Consumes Task 34 (`onlyKey`). Produces route `entries/info`:
`{ collection, locale, ids: string[] (1-100) } → { [id]: { template: string; schedule?: string; jobId: string; status: RecordStatus; at: string; key: string } }`.
Entries Flux never wrote are absent.

Checked in the EmDash docs ("React admin extensions"): a native plugin's trusted admin module may export
`contentEditorPanels` (a section in a saved entry's settings sidebar) and `contentListColumns` (read-only cells, hidden
below 672 px). Both need `adminEntry` and `admin.entry`, which the plugin has. The docs don't say which EmDash release
added them.

- [ ] **Step 1: Check the EmDash version.** Check that the pinned `emdash` and `@emdash-cms/admin` export
  `ContentEditorPanelExtension` and `ContentListColumnExtension`. If they don't, stop and report: the task then needs
  an EmDash peer bump, which the controller decides. Then check that record rows can be found by entry ID with an index
  (`STORAGE` in `src/plugin/definition.ts`). If not, add the index in this task.
- [ ] **Step 2: Write the failing tests.**
```ts
it("answers the latest import of each entry for up to 100 ids in one call", async () => expect(Object.keys(await info(ids50))).toHaveLength(50));
it("leaves out entries Flux never wrote", async () => expect(await info([manual])).toEqual({}));
it("refuses 101 ids", async () => expect(await infoError(ids101)).toMatchObject({ code: "VALIDATION_ERROR" }));
it("the panel shows the import, last job, status and a link to its log", …expect(screen.getByRole("link", { name: "Open the run log" })).toHaveAttribute("href", expect.stringContaining(jobId)));
it("the panel's Re-import starts a dry run with onlyKey and links to it", …expect(api.createJob).toHaveBeenCalledWith(expect.objectContaining({ onlyKey: "isbn-2", dryRun: true })));
it("the panel is hidden for an entry Flux doesn't own", …expect(isVisible(manualEntry)).resolves.toBe(false));
it("the column shows the last import time and fetches once per page of rows", …expect(api.entriesInfo).toHaveBeenCalledTimes(1));
```
- [ ] **Step 3:** Run the two files. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - The panel reads "Imported by <template>, last run <When> · <status>", with links to the job and to "Re-import this
    entry".
  - The column is "Last import". Batch the visible IDs, as the docs' column example does.
- [ ] **Step 5:** The tests pass. Run the plugin's Definition of done. Take screenshots of the panel and the column in
  `sites/dev`, in both themes at 1280, and of the panel at 390.
- [ ] **Step 6:** Commit on `entry-import-info`. Open the PR "Show import info on entries", then merge it.

### Task 36: Allowed tags for rich text fields

**Files:** Modify `packages/emdash/src/engine/template.ts` (`portableText.allowedTags`) and
`src/engine/portable-text.ts` (unwrap before conversion). Tests: `tests/unit/portable-text.test.ts`,
`tests/unit/template.test.ts`. In the site, modify `src/content/docs/emdash/reference/template-format.md`.

**Interfaces:** Consumes Task 28's contract. Produces `ALLOWED_TAG_SET` (the fixed set) and the option
`allowedTags?: string[]` on `portableText` with `format` `html` or `markdown`.

- [ ] **Step 1: Write the failing tests.**
```ts
it("accepts allowedTags with html and markdown, and refuses it with text", () => expect(issuePath(parseField({ type: "portableText", format: "text", from: "d", allowedTags: ["p"] }))).toEqual(["allowedTags"]));
it("refuses a tag outside the fixed set", () => expect(issuePath(parseField({ ...html, allowedTags: ["script"] }))).toEqual(["allowedTags", 0]));
it("unwraps a tag outside the list and keeps its text, with removed_markup", () => expect(convert("<h2>Hi</h2><p>x</p>", { allowedTags: ["p"] })).toMatchObject({ text: ["Hi", "x"], warnings: [{ code: "removed_markup" }] }));
it("drops images when img is not listed, with no download", () => expect(convert('<p><img src="https://x/a.png">t</p>', { allowedTags: ["p"] }).images).toHaveLength(0));
it("with unknownMarkup fail, a removed tag fails the field", () => expect(convert("<h2>Hi</h2>", { allowedTags: ["p"], unknownMarkup: "fail" }).error.code).toBe("unknown_markup"));
it("without allowedTags the output is unchanged", () => expect(convert(SAMPLE, {})).toEqual(convertBefore(SAMPLE)));
```
- [ ] **Step 2:** Run the two files. Expected: FAIL.
- [ ] **Step 3: Implement.** Add the option to the template-format reference page in the site repo.
- [ ] **Step 4:** The tests pass. Run the plugin's and the site's Definitions of done.
- [ ] **Step 5:** Commit on `portable-text-allowed-tags` in both repos. Open the PRs "Limit rich text to chosen tags
  per field" (plugin) and "Document allowedTags" (site), then merge both.

### Task 37: Site: OAuth stays Pro; run notifications listed as Free

**Amendment (2026-12-01, owner):** the owner decided that OAuth for APIs stays Pro and run notifications are free. The
original task (move the `api-oauth` row to Free) is dropped. The task now keeps OAuth listed as Pro and lists run
notifications as Free on the pricing and integrations pages. The task number stays.

**Files:** In the site, modify `src/data/integrations.ts` (row `api-oauth` stays `plan: "Pro"`, `status: "Planned"`;
add or update a run-notifications row as `plan: "Free"`), `src/data/pricing.ts` (`PRO.includes`: remove run
notifications from the "Pro operations features" line; add them to the free plan's list) and `src/data/faq.ts` (line
18: stop promising notifications to Pro buyers only).

- [ ] **Step 1:** Make the edits. Run the site's Definition of done. Check `/integrations/` and `/pricing/` in the
  build output: OAuth for APIs shows Pro, run notifications show Free.
- [ ] **Step 2:** Commit on `notifications-free-oauth-pro`. Open the PR "List run notifications as free and keep OAuth
  in Pro", then merge it.

### Task 38: Release 0.10.0

**Files:** Modify `packages/emdash/package.json` (`version`) and `src/meta.ts` (`FLUX_IMPORTER_VERSION`). In the site,
update the docs under `src/content/docs/emdash/` (notifications, `minRecords`, paging, the trigger, re-run and re-import,
the entry panel, `allowedTags`).

**Interfaces:** Consumes Tasks 30-36 merged after `v0.9.0`. Produces `@fluximporter/emdash@0.10.0` on npm.

- [ ] **Step 1: Check the EmDash version.** Run `npm view emdash version`. If it is newer than the pinned peer, stop and
  report to the controller.
- [ ] **Step 2: Run everything.** On `main`, run `pnpm format && pnpm typecheck && pnpm lint && pnpm test &&
  pnpm test:integration && pnpm test:cf && pnpm test:build`. Expected: all pass. Then do a browser pass of the new
  screens (schedule dialog sections, the Jobs action, the panel and column) in both themes.
- [ ] **Step 3: Write the release notes** in v0.9.0's format. Under "Upgrading", say:
  - the plugin now declares `email:send`, and notifications need an email provider;
  - it adds one public route, `schedules/trigger`;
  - a template using `source.paging` or `allowedTags` needs 0.10.0.
- [ ] **Step 4: Open the PRs.** Bump to 0.10.0. Open the site docs PR. Commit on `release-0.10.0` and open the PR
  "Release 0.10.0" with the notes in the body. Merge it after CI.
- [ ] **Step 5: Tag only with the owner's go-ahead.**
  - Ask the owner for the go-ahead to push tag `v0.10.0`.
  - Only then push the tag and watch `release.yml`.
  - Check that `npm view @fluximporter/emdash version` is `0.10.0`.
  - Create the GitHub release and run the site's `sync-version.yml`.

### Task 39: Shared contract: child records and OAuth client credentials (after launch)

**Amendment (2026-12-01, owner):** OAuth stays Pro. The contract still defines the `oauth2-client` credential kind so a
template is portable, and says the free core on either platform refuses it with the problem code `PRO_REQUIRED`
("needs Flux Importer Pro"); only the Pro packages implement it.

**Files:** Modify `docs/shared/template-format.md` (a new child-records section; §1 table; §5; §6 for re-mapping
`children`) and `docs/shared/connectors.md` (a URL-source credential kind `oauth2-client`).

**Interfaces:** Produces the contract for EmDash Tasks 40-42 and WordPress Tasks 33-34. The spec's "Second contract
PR" gives the starting shape.

- [ ] **Step 1: Write the child-records section.**
  - The `children` map, each child's `from` array path, `key`, destination (`collection` and `locale`, or `target`),
    `fields` and `parent`.
  - Missing children are trashed per parent. **Amended (controller ruling on the Task 39 review, 2026-12-22):** a
    child that leaves its parent is left alone by default; a map opts into `"unpublish"` or `"trash"`, with a per-map
    `maxPercent` (`template-format.md` section 13.4, D23).
  - Limits: 2 maps, and 1,000 children per record.
  - How a child's errors count toward the parent's record status.
  - What a rollback does.
  - A course with sessions as the example.
  - Settle the open points with the controller before writing; record each as a numbered decision in §9.
- [ ] **Step 2: Write the OAuth credential section.**
  - The `oauth2-client` fields.
  - The client-credentials grant (RFC 6749 §4.4), and the token cached until 60 s before `expires_in`.
  - `Authorization: Bearer`.
  - The token URL checked like a source URL.
  - The token endpoint's `error` code shown as `AUTH_FAILED: <error>`, never the secret.
  - Pro only: the free core refuses a source that uses an `oauth2-client` credential with the problem code
    `PRO_REQUIRED` and the message "needs Flux Importer Pro". The template still imports and exports unchanged.
- [ ] **Step 3:** Run `pnpm format`. Commit on `shared-contract-children-oauth`. Open the PR "Settle child records and
  OAuth credentials in the shared contract", then merge it.

### Task 40: OAuth 2.0 client credentials for URL sources (after launch, Pro)

**Amendment (2026-12-01, owner):** this moves out of the core into the Pro wrapper package `@fluximporter/emdash-pro`
(private repo FluxImporter/pro), through the core's extension surface (Task 7), and is licence-gated like the
connectors (Task 19's gate). The core keeps only the refusal: a source whose credential is `oauth2-client` fails with
`PRO_REQUIRED` ("needs Flux Importer Pro"). Branch and PR names change to match.

**Files:**
- Modify (core, `packages/emdash/`): `src/plugin/credentials.ts` (the kind `oauth2-client` is known and listed, but
  the core's fetcher refuses it with `PRO_REQUIRED`); `src/sources/fetcher.ts` (the refusal, and a hook for the
  extension to supply the Bearer token).
- Create (Pro repo, `packages/emdash-pro/`): `src/oauth.ts` (the token fetch and its KV cache, behind the licence
  gate); modify `src/providers.ts`, `src/forms.ts` (the Credentials dialog gains the "OAuth 2.0 (client credentials)"
  kind) and `src/admin/index.tsx`.
- Tests: core `tests/unit/credentials.test.ts` (the refusal); Pro `test/oauth.test.ts`, `test/admin/credentials.test.tsx`
  and an integration test against a feed server with a token endpoint (the gate: without a valid licence the kind is
  refused with `PRO_REQUIRED`).

**Interfaces:** Consumes Task 39. Produces:
```ts
// StoredCredential gains:
| { kind: "oauth2-client"; tokenUrl: string; clientId: string; clientSecret: string; scope?: string; audience?: string }
export const OAUTH_TOKEN_SKEW_MS = 60_000;
export function accessToken(deps: SourceDeps, credentialName: string): Promise<string>; // throws AUTH_FAILED, CREDENTIAL_MISSING
```

- [ ] **Step 1: Write the failing tests.**
```ts
it("fetches a token with the client-credentials grant and sends it as Bearer", async () => expect(feed.lastAuth).toBe("Bearer tok-1"));
it("reuses the cached token until 60 s before it expires", async () => expect(tokenServer.calls).toBe(1));
it("fetches a new token after a 401 once, then fails AUTH_FAILED", async () => expect(await fetchError()).toMatchObject({ code: "AUTH_FAILED" }));
it("shows the token endpoint's error code and never the secret", async () => expect(JSON.stringify(await sourceRow())).not.toContain(SECRET));
it("checks the token URL like a source URL", async () => expect(await setError({ tokenUrl: "http://169.254.169.254/" })).toMatchObject({ code: "BLOCKED" }));
it("lists an OAuth credential without its secret", async () => expect(await listCredentials(s)).toContainEqual({ name: "api", kind: "oauth2-client" }));
```
- [ ] **Step 2:** Run the core and Pro test files. Expected: FAIL.
- [ ] **Step 3:** Implement. Add a gate test: the core alone and a lapsed licence both answer `PRO_REQUIRED`. The Credentials dialog gains an "OAuth 2.0 (client credentials)" kind.
- [ ] **Step 4:** The tests pass. Run the core's and the Pro repo's Definitions of done plus `test:integration`. Take
  screenshots of the dialog in both themes.
- [ ] **Step 5:** Commit on `oauth-client-credentials` in both repos. Open the PR "Sign in to APIs with OAuth client credentials",
  then merge it.

### Task 41: Child records: engine and jobs (after launch)

**Files:**
- Create `packages/emdash/src/engine/children.ts`.
- Modify:
  - `src/engine/template.ts` (`children`);
  - `src/engine/batch.ts` (write children after their parent, linked by the parent's ID);
  - `src/engine/missing.ts` (scoped per parent);
  - `src/engine/journal.ts` and `src/engine/rollback.ts`;
  - `src/engine/fingerprints.ts` (per child).
- Tests: `tests/unit/children.test.ts`, `tests/integration/children.test.ts`.
- A short design `docs/superpowers/specs/<date>-child-records-design.md` (Step 1).

**Interfaces:** Consumes Task 39. Produces:
- the `children` template key;
- record rows for children (`RecordRow.parentSeq`);
- the counters `childrenCreated`, `childrenUpdated` and `childrenRemoved`;
- `docs/shared/fixtures/children-cases.json` for WordPress Task 34.

- [ ] **Step 1: Write the design.** Cover batch sizing, the per-child fingerprints, and what a failed child does to its
  parent. **Amended (Task 39 review I4, 2026-12-22):** a parent's children may span several batches; a batch ends
  between children (or defers one for media) and the next resumes at the first unwritten child, without writing the
  parent or the written children again (`template-format.md` section 13.3, "Resuming"). Get the controller's approval.
- [ ] **Step 2: Write the failing tests.**
```ts
it("writes children as entries of their collection, linked to the parent", async () => expect(sessions.map((s) => s.data.course)).toEqual([parentId, parentId]));
it("a changed child updates only that child", async () => expect(counters).toMatchObject({ childrenUpdated: 1, childrenCreated: 0 }));
it("a child that leaves the feed is trashed, scoped to its parent, when its map says trash", async () => expect(trashed).toEqual([oldSessionId]));
it("a child that leaves the feed is left alone by default", async () => expect(trashed).toEqual([]));
it("rollback restores and deletes children with their parent", async () => expect(await sessionsAfterRollback()).toEqual(before));
it("more than 1,000 children fails the record", async () => expect(row.errors[0].code).toBe("too_many_children"));
it("a dry run plans children without writing", async () => expect(await entryCount("sessions")).toBe(0));
```
- [ ] **Step 3:** Run them. Expected: FAIL.
- [ ] **Step 4:** Implement the change and add the cases to the shared fixtures. Then run the plugin's Definition of
  done plus `test:integration`.
- [ ] **Step 5:** Commit on `child-records-engine`. Open the PR "Import child records as their own entries", then merge
  it.

### Task 42: Child records: wizard and run screens (after launch)

**Files:** Modify the wizard's Map step (`src/admin/wizard/map/`, a "Child records" section), Preview (child rows under
their parent), the Jobs tab and the run log (child counts). Tests: `tests/admin/map.test.tsx`,
`tests/admin/preview.test.tsx`, `tests/admin/jobs.test.tsx`.

**Interfaces:** Consumes Task 41.

- [ ] **Step 1: Write the failing tests.**
```ts
it("adds a child map from an array path the sample has", …expect(state.template.children.sessions.from).toBe("sessions"));
it("asks for the child collection, key and parent link", …expect(screen.getByRole("combobox", { name: "Link to the parent through" })).toBeVisible());
it("proposes a child key built with the parent's key", …expect(state.template.children.sessions.key.expr).toBe("$parent.id & '-' & id"));
it("shows child rows under their parent in Preview", …expect(within(parentRow).getAllByRole("row")).toHaveLength(3));
it("shows child counts in the run summary", …expect(summary).toHaveTextContent("4 sessions created"));
```
- [ ] **Step 2:** Run the three files. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** The tests pass. Run the plugin's Definition of done. Take screenshots in both themes at 1280 and 390.
- [ ] **Step 5:** Commit on `child-records-admin`. Open the PR "Map and preview child records in the wizard", then
  merge it.

---

## Stream G: more Pro sources, and articles for Pro features (after launch; added 2026-12-17)

The owner asked on 2026-12-17 for two new Pro sources, **Airtable** and **Passle**, on both platforms. They also
asked for how-to articles for these sources and for the Pro features that already exist. Like the generic gaps,
each source needs a short design before any tasks are written: brainstorm with the owner, then a spec under
`docs/superpowers/specs/`, then tasks here and in the WordPress track. Nothing in this stream starts before Tasks
39-42 unless the owner moves it up.

What is known now. Check each point against the services' current API docs when the design starts; don't rely on
these notes alone.

- **Airtable** (airtable.com, a spreadsheet-style database). It has a REST API over bases, tables and records,
  with personal access tokens or OAuth, offset paging, a per-base rate limit, field types (attachments, linked
  records, multiple selects, rich text) and a last-modified time. The free URL source can already page through
  its API with a saved credential. The Pro connector adds:
  - a base and table picker;
  - mapping that knows the field types;
  - attachments imported as media;
  - linked records as references;
  - incremental runs on the last-modified time;
  - rate-limit handling.
- **Passle** (passle.net, a content platform for professional-services firms, posts with authors and tags). It
  has an API with an API key. The Pro connector maps Passle posts, their authors, tags and images to entries or
  posts.
  - First confirm with the owner that Passle (passle.net) is the service meant.
  - Then confirm which API version and plan give access to it.

### Task 43: Design the Airtable and Passle sources (owner brainstorm)

- [ ] **Step 1:** Brainstorm with the owner: what each source must import, and whether it runs one-off or on a
  schedule. Also settle:
  - attachment handling;
  - linked records (references, or child records from Tasks 39-42);
  - the auth they support (token, or OAuth from Task 40);
  - free or Pro (expected: Pro);
  - the order (Airtable first?).
- [ ] **Step 2:** Write the spec, a shared-contract change if the source kinds need one, and tasks in this plan and
  in `2026-11-30-wordpress-track.md`. Add the sources to the site's pricing and integrations pages as "Planned"
  only after the owner approves the spec.

### Task 44: Articles for Pro features

These follow the guides design (`.superpowers/sdd/articles/2026-12-09-site-articles-design.md`): keyword check
first, one guide per search need, plain language, and real screenshots from a working import. Write an article only
once its feature has shipped; until then it stays a planned title.

Can be written now (the features have shipped):
- Import files from SFTP or FTP into EmDash (Pro). The WordPress version exists.
- Import a SQL Server database into EmDash (Pro). The WordPress version exists.
- Import from a private database or file server when EmDash runs on Cloudflare Workers (Flux Relay).

After the sources ship:
- Import Airtable into EmDash.
- Import Airtable into WordPress.
- Import Passle posts into WordPress.
- Import Passle posts into EmDash.
- Import MySQL or PostgreSQL into EmDash or WordPress, once those connectors exist.

Each article links the Pro pricing page and the platform's docs page for the source.

---

## Owner actions this plan waits on

1. Workers Paid and Email Sending onboarding for `fluximporter.com`, including the strict `_dmarc` record (Task 14; checkout waits on it).
2. npm trusted publisher for `release.yml`, and the go-ahead to push `v0.9.0` (Task 9).
3. The sandbox client token for Paddle.js, and the sandbox card purchase (Task 24, handoff owner action 2).
4. Live Paddle: approve `fluximporter.com` as a checkout domain and request `digital-goods` (handoff action 4); go-ahead for the live catalog and `FLUXFOUNDER`; the live API key and webhook secret entered with `wrangler secret put`; plan changes off in the customer portal; the launch day (Tasks 26-27).
5. The go-ahead to push `relay-v1.0.0`, and setting the GHCR package public (Task 20).
6. Answers to the generic-gaps spec's open questions: notifications free or Pro (decided 2026-12-01: free; Task 31 builds them free, Task 37 lists them); OAuth for APIs (decided 2026-12-01: stays Pro; Tasks 37 and 40); the Flux Courses add-on's price and platform order (no task yet). The go-ahead to push `v0.10.0` (Task 38).
7. Terms: keep or drop "we work to fix bugs" (Task 23 leaves it); the lawyer review of the lost-data exclusion and the Iași courts clause (recommended, not blocking).

## Not in this plan

the WordPress Pro add-on and its zip uploads (WordPress track; Task 12 serves `wordpress/<version>.zip` and `GET /v1/update/wordpress`); D1 `regex` and D2 `portableText` on WordPress; MySQL and PostgreSQL connectors; a Portable Text layout counterpart to `blocks`; the licence service's "Can wait" list in the handoff. The Flux Courses add-on (`docs/superpowers/specs/2026-12-01-flux-courses-addon-design.md`, a stub with no tasks); the generic gaps' non-goals (SOAP, pushing one template to many sites, push ingestion, an EmDash job-finished event).
