# Pro integrations, Wave 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking. See "Order and parallel work" for which tasks may run at the same time. Each task stands alone: its Interfaces block names everything it uses from other tasks.

**Goal:** Ship the RSS/Atom and Google Merchant presets and the Google Sheets and Airtable connectors in Flux Importer Pro on EmDash and WordPress in one release, with the site's CTA component and animation pipeline ready for the articles that follow.

**Architecture:** The shared contract changes first (template format: `"rfc2822"` dates and attachment objects; connectors: two kinds, the "API records" output, choice fields, provider form hints; shared preset files and fixtures). Each free core then gains the generic pieces (the date format, attachment media, choice fields, suggestion hints, dotted keys, a dormant preset mechanism). The Pro packages add the connectors (Node-free on EmDash so they run on Workers), picker routes and the preset files, all behind the licence gate. The site's guide CTA gains a top placement and the founder code, plus an HTML-only animation component and a local recording and conversion tool.

**Tech Stack:** Plugin repo: TypeScript 5.9 strict ESM, Vitest 4.1, Biome 2, EmDash 1.7, Luxon, pnpm 10.18. Pro repo: the same toolchain; WebCrypto and `fetch` only in `@fluximporter/connectors/api`. WordPress: PHP 8.1, WordPress 6.5+, PHPUnit, PHPCS, PHPStan, `@wordpress/scripts` (Jest). Site: Astro 7.3.7 + Starlight, Vitest with happy-dom; `tools/animations` with Playwright and `ffmpeg-static` in its own `package.json`.

**Spec:** `docs/superpowers/specs/2026-12-22-pro-integrations-wave-1-design.md` (the appendix; "§" below means its sections), which is bound by `docs/superpowers/specs/2026-12-22-pro-integrations-design.md` ("Calls made for the builder"). Contracts: `docs/shared/template-format.md`, `docs/shared/connectors.md`, `docs/shared/fixtures/README.md`.

## Global Constraints

- Repos and paths:
  - plugin `FluxImporter/emdash` at `/home/dan/Code/misc/emdash-fluximporter` (public, MIT; the core is `packages/emdash`);
  - Pro `FluxImporter/pro` at `/home/dan/Code/misc/flux-pro` (private; `packages/connectors`, `packages/emdash-pro`);
  - WordPress free `FluxImporter/wordpress` at `/home/dan/Code/misc/fluximporter` (public, GPL);
  - WordPress Pro at `/home/dan/Code/misc/fluximporter-pro` (private);
  - site `FluxImporter/fluximporter-site` at `/home/dan/Code/misc/fluximporter-site` (public).
- Every change lands through a branch and a PR merged into `main`. Branch names describe the work, with no `claude`, AI, bot or model names. Commits, PR titles and PR bodies carry no AI attribution (no `Co-Authored-By`, no "Generated with"). Stage files by name, never `git commit -a`. Worktrees and scratch go under `.superpowers/wt/`. `cat` is aliased to `cat -n`: write files with the editor tools, never heredocs. Git goes over Windows `ssh.exe`.
- "Every integration ships on EmDash and WordPress in the same release wave, under the same shared contract." "A wave releases only when both platforms pass the same fixtures. A slip on one platform holds back the other."
- "No free feature is taken away." "The free engine only changes where the contract needs it. Free imports behave the same with or without Pro." (§10 D5 explains the dormant preset mechanism.)
- "No per-connector entitlements. Every Pro licence tier gets every integration. The licence service doesn't change. Each connector refuses to run without an active licence, as the current connectors do."
- "Nothing upstream deletes anything by default." Missing entries follow `rules.missing`, which presets never set.
- "Automated tests use recorded API responses and fixtures, never live accounts. Live accounts are used only to capture the articles."
- "Each npm publish, tag and live licence-service release still waits for the owner's go."
- "Article screenshots and animations come only from real imports … No mock-ups." Animations are "at most about 1 MB", "lazy-loaded, … a still poster frame and alt text, and respect `prefers-reduced-motion`". "Recordings are made locally, in WSL, with Playwright. CI doesn't record." "The site sells software only."
- The product is "Flux Importer Pro", never "Flux Pro".
- Secrets (`serviceAccountKey`, `apiKey`, `token`) are write-only: no API, export, log or error message returns them, and quoted upstream text goes through `quoteSafely`. Access tokens are never stored in plain text.
- Connector limits (`connectors.md` §5-§7): connect 15 s per request, total 120 s per fetch (rate-limit waits included), the site's size limit on output; codes `BAD_CONFIG`, `CONNECT_FAILED`, `AUTH_FAILED`, `NOT_FOUND`, `TOO_LARGE`, `TIMEOUT`, plus `RATE_LIMITED`.
- API connectors call only the hosts of §6, with redirects refused.
- EmDash code: check the EmDash docs (`emdash-docs` `search_docs`) before using any EmDash API. TypeScript strict, ESM, `import type`, `.js` extensions on internal imports. Admin routes need `X-EmDash-Request: 1`. Node ≥ 22.16 via `source ~/.nvm/nvm.sh && nvm use >/dev/null &&`.
- "A changed fixture is a contract change": a PR that changes `docs/shared/fixtures/` or `docs/shared/presets/` needs a matching WordPress PR updating `tests/Fixtures/shared/` and its `SOURCE`, and a Pro PR updating `packages/connectors/test/fixtures/shared/` and its `SOURCE`.
- CI is off in the private repos (Pro, WordPress Pro): run their DoD locally and paste the output in the PR.
- Definition of done, per repo:
  - plugin: `pnpm format && pnpm typecheck && pnpm lint && pnpm test && node packages/emdash/scripts/shared-fixtures.mjs --check`, plus `pnpm test:integration` where a task says, and `pnpm test:cf` for Task 11's Workers check;
  - Pro: `pnpm format && pnpm typecheck && pnpm lint && pnpm test`;
  - WordPress (both): `composer test && composer style:check && composer phpstan && npm run lint:js && npm test && npm run test:wp`;
  - site: `pnpm typecheck && pnpm test && pnpm build && pnpm check-links`.

## Review Focus

1. **Airtable attachment URLs change on every fetch and expire after two hours.** A scheduled re-run must reuse the media items, not download duplicates, and the entries must stay `unchanged`. A real run made hours after its dry run must name the expired link. Tests: Task 4 ("an attachment whose url changed reuses the media item without downloading"; "a 410 on an attachment says the link may have expired") and Task 12 (the same two on WordPress).
2. **A Google sheet the key can't read.** The sheet isn't shared with the service account, the file is an Excel file stored in Drive, or the Sheets API isn't enabled. Each gives its own message naming what to do, never a bare `403`. Tests: Task 9 and Task 15 (the `not-shared`, `excel-in-drive` and `api-not-enabled` fixtures).
3. **Field or header names containing a dot** (Airtable `No. of units`, a Sheets header `price.eur`). The value must be readable from the Map step and from suggestions without hand-written JSONata. Tests: Task 6 ("offers a dotted JSON Lines key as a backtick expression"), Task 13, and the `dotted-header` and `dotted-name` fixtures in Tasks 9 and 10.
4. **Real-world feed dates and Atom quirks**: `GMT`, `EST`, a one-digit day, no or wrong weekday, several Atom `link`s, `xhtml` content. Each must give the right instant or an empty role, never a failed feed. Tests: Task 3 (the `rfc2822` value cases) and Task 7 (the `rss2-dates` and `atom-xhtml` feed fixtures), with the same fixtures in Tasks 12 and 14.
5. **Airtable's rate and monthly limits.** A busy base answers `429`; a Free workspace runs out of its 1,000 monthly calls. The fetch must wait 30 s at most twice, then fail with `RATE_LIMITED` and Airtable's message, never `PROVIDER_FAILED`. An hourly schedule's skip check costs one call. Tests: Task 10 and Task 16 (the `rate-limited`, `rate-limited-twice` and `check-unchanged` fixtures, the last asserting exactly one request).

---

## Facts this plan relies on

| # | Fact | Status |
| --- | --- | --- |
| F1 | A stored secret credential takes 1-16,384 characters including LF (`SECRET_VALUE`, `plugin/credentials.ts`); a service-account JSON is about 2.4 KB. | Read in the code; Task 1 proves the round trip on Node and workerd |
| F2 | WebCrypto `RSASSA-PKCS1-v1_5`/`SHA-256` with a PKCS#8 key signs in Node and workerd with identical, deterministic output. | Unverified → Task 1 |
| F3 | An API key can read Drive `files.get` `modifiedTime` for a file shared with "Anyone with the link". | Unverified (not on the `files.get` page) → Task 1 check 3 (owner-gated); fallback: no early skip for API keys (§5.3) |
| F4 | `index.workerd.ts` registers no source provider today; the Workers bundle must not import `node:` modules. | Read in the code (`packages/emdash-pro/src/index.workerd.ts`, `packages/connectors/src/config.ts` imports `node:net`) |
| F5 | The core's media map is keyed by the normalised URL only (`mediaMapKey`, `engine/media.ts`). | Read in the code; Task 4 adds attachment keys |
| F6 | WordPress's `FetchRunner` counts only step time against the 120 s total and calls a `more` step again with its cursor. | Read in the code (`src/Sources/Provider/FetchRunner.php`) |

## Decisions this plan makes

| Topic | Decision |
| --- | --- |
| Where the API connectors live | `packages/connectors/src/api/`, exported as `@fluximporter/connectors/api`, importing only types from `../config.js`, so the Workers entry can import it. `connectors` (Node) lists all six kinds, and `apiConnectors` the two. |
| Shared connector fixtures | Hand-written and normative in `docs/shared/fixtures/connectors/` (not generated), replayed by both Pro test suites from pinned copies. |
| Preset files in the Pro packages | Byte copies of `docs/shared/presets/*.json`: `packages/emdash-pro/src/presets/` and WordPress Pro `presets/`, each checked against the pinned shared copy by a test. |
| Versions | `@fluximporter/emdash` 0.12.0; `@fluximporter/emdash-pro` 1.1.0 (dependency `~0.12.0`); Flux Importer for WordPress 1.1.0; Flux Importer Pro for WordPress 1.1.0. |
| Picker route names | EmDash `pro/google-sheets/tabs`, `pro/google-sheets/rows`, `pro/airtable/bases`, `pro/airtable/tables`, `pro/airtable/views`; WordPress the same paths under `flux-importer-pro/v1/`. |

## Order and parallel work

```
Task 1 (spike) ─────────────────────────────┐ gates the service-account parts of 9 and 15
Task 2 (contract) ─┬─ EmDash: 3 ∥ 4, then 5 → 6 → 7; Pro 8 → (9 ∥ 10) → 11 (needs 5, 6, 7)
                   └─ WordPress: 12 ∥ 13, then 14; WP Pro (15 ∥ 16) needs 13, 17 needs 14
Tasks 18, 19 (site) ─ any time, parallel with everything
Task 20 (release prep) ─ after 11 and 17
Task 21 (articles) ─ gated on the live release
```

- Task 1 and Task 2 can run at the same time.
- **After Task 2, the EmDash track (Tasks 3-11) and the WordPress track (Tasks 12-17) run in parallel.**
- Inside the EmDash core: 3 and 4 run in parallel (different files); 5, 6 and 7 run in order (shared admin files).
- Task 8 needs only Task 2. Tasks 9 and 10 run in parallel after 8. Task 11 needs a core build with Tasks 5-7: use a workspace link or a pre-release tarball, never a publish.
- WordPress free: 12 and 13 in parallel, 14 after 13. WordPress Pro: 15 and 16 in parallel after 13, 17 after 14.
- Tasks 18 and 19 touch only the site and can run any time.

---

### Task 1: Service-account spike

**Files:**
- Create: `flux-pro/spikes/google-service-account/README.md`, `FINDINGS.md`, `sign.mjs` (Node), `worker/` (a minimal Worker run by `wrangler dev`), `store-check.md` (the steps run against the dev sites)
- Create (spike branch of the plugin repo only, never merged): a throwaway provider in `sites/dev` and `sites/dev-cf` that stages `sha256(secrets.serviceAccountKey)`

**Interfaces:**
- Consumes: `docs/shared/fixtures/connectors/google-auth/` from Task 2 (`test-key.pem`, `service-account.json`, `expected.jwt`, `clock.json`). If Task 2 hasn't landed, generate the same files in the spike and hand them to Task 2.
- Produces: `FINDINGS.md` with PASS or FAIL for checks 1-3 of §9, and the decision of the fallback (§9 "Fallback").

- [ ] **Step 1:** Run check 1 (§9) on `sites/dev` (Node) and `sites/dev-cf` (`wrangler dev`). Record the `credentials/list` answer (without the value) and that the staged hash equals `sha256(service-account.json)`.
- [ ] **Step 2:** Run check 2: `node spikes/google-service-account/sign.mjs` and the Worker's `/sign` both print `expected.jwt` byte for byte, and `crypto.verify("RSA-SHA256", …)` with the public key returns `true`.
- [ ] **Step 3:** If the owner has provided the Google test project (Owner actions), run check 3 and record only status codes and field names, never keys or tokens. Otherwise write "not run" in `FINDINGS.md`.
- [ ] **Step 4:** Write the decision: "service-account path in Wave 1" (both checks 1-2 PASS), or the fallback taken. Commit the spike on branch `service-account-spike` and open a Pro PR "Spike Google service-account keys on Node and Workers".

```bash
git add spikes/google-service-account/README.md spikes/google-service-account/FINDINGS.md spikes/google-service-account/sign.mjs spikes/google-service-account/worker spikes/google-service-account/store-check.md
git commit -m "Spike Google service-account keys on Node and Workers"
```

---

### Task 2: Shared contract, presets and hand-written fixtures

**Files (plugin repo):**
- Modify: `docs/shared/template-format.md` (§4.1 A, B, C of the appendix as new sections 12.1 and 12.2, the `format` rows, and the first-release table)
- Modify: `docs/shared/connectors.md` (§4.2: sections 1, 2.6, 2.7, 2.8, 3.3, 4, 5, 6, 7, 9)
- Create: `docs/shared/presets/rss.json`, `docs/shared/presets/google-merchant.json`, `docs/shared/presets/README.md` (the preset file format, §2.2)
- Create: `docs/shared/fixtures/presets/<case>.xml` for the 11 cases of §4.4
- Create: `docs/shared/fixtures/connectors/README.md`, `google-sheets/<case>/exchange.json` + `expected.*` (16 cases of §4.4), `airtable/<case>/…` (16 cases), `google-auth/{test-key.pem,service-account.json,clock.json,expected.jwt}`
- Modify: `docs/shared/fixtures/README.md` (rows for the new files; "hand-written" for `connectors/` and `presets/*.xml`)
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (validates the preset files against §2.2 and `templateSchema`, and fails `--check` on an invalid one; the generated outputs come in Tasks 3, 4 and 7)
- Test: `packages/emdash/tests/unit/shared-fixtures.test.ts` (existing; runs `--check`)

**Interfaces:**
- Produces: the exact preset files (role names and paths of §5.1 and §5.2), the fixture layout `exchange.json` = `{ config, secrets, previous?, now, requests: [{ method, host, path, query: [[name, value]…], response: { status, headers, body } }] }`, and expected outputs. Every later task reads these.

- [ ] **Step 1:** Write the contract text. Copy §3 into `connectors.md` §3.3 word for word. Give `RATE_LIMITED` its row in §7.
- [ ] **Step 2:** Write the two preset files with every role, path, match list and WordPress target of §5.1 and §5.2. Write the 11 feeds. `merchant-prices` holds `15.00 USD`, `1,299.00 USD`, `15,99 EUR`, `1299 EUR`, `abc`, and a missing price. `rss2-dates` holds `GMT`, `+0200`, `EST`, one-digit day, no weekday, wrong weekday, two-digit year, and `not a date`.
- [ ] **Step 3:** Write the connector exchanges from the API shapes cited in §12. Every `expected.jsonl` follows §3 and §5.3/§5.4 by hand. Generate the test RSA key once with `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048` and mark it `TEST ONLY — never trusted anywhere` in the README. Compute `expected.jwt` with Node's `crypto.sign`.
- [ ] **Step 4:** Add the preset validation to `shared-fixtures.mjs`. Run `node packages/emdash/scripts/shared-fixtures.mjs --check`. Expected: exit 0; and exit 1 naming the file when a role in `fields` isn't in `roles` (try it, then revert).
- [ ] **Step 5:** Commit on branch `wave-1-contract`; PR "Add the Wave 1 integrations to the shared contract".

```bash
git add docs/shared/template-format.md docs/shared/connectors.md docs/shared/presets docs/shared/fixtures/presets docs/shared/fixtures/connectors docs/shared/fixtures/README.md packages/emdash/scripts/shared-fixtures.mjs
git commit -m "Add the Wave 1 integrations to the shared contract"
```

---

### Task 3: Core: the `"rfc2822"` date format

**Files:**
- Modify: `packages/emdash/src/engine/dates.ts`, `packages/emdash/src/engine/published-at.ts`, `packages/emdash/src/engine/template.ts` (the `format` checks that accept `"unix"`/`"unixMs"`)
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (the `value-cases.json` and `published-at-cases.json` cases of §4.1 A)
- Test: `packages/emdash/tests/unit/dates.test.ts`, `packages/emdash/tests/unit/published-at.test.ts`

**Interfaces:**
- Produces: `export const RFC2822_FORMAT = "rfc2822"`; `export function parseRfc2822(text: string): { fields: { year: number; month: number; day: number; hour: number; minute: number; second: number }; offsetMinutes: number | null } | null` in `engine/dates.ts`. `offsetMinutes` is `null` when no zone was given, and `dateConverter` then reads the fields in `tz`.

- [ ] **Step 1: Write the failing tests**

```ts
it("reads RFC 2822 dates with GMT, US zones, a one-digit day and no weekday", () => {
  const read = dateConverter({ format: "rfc2822", tz: "UTC" }, "datetime");
  expect(read("Tue, 10 Jun 2003 04:00:00 GMT")).toEqual({ ok: true, value: "2003-06-10T04:00:00.000Z" });
  expect(read("10 Jun 2003 04:00 EST")).toEqual({ ok: true, value: "2003-06-10T09:00:00.000Z" });
  expect(read("Mon, 1 jun 03 04:00:00 +0200 (CEST)")).toEqual({ ok: true, value: "2003-06-01T02:00:00.000Z" });
});
it("ignores a weekday that doesn't match the date", () => { /* "Fri, 10 Jun 2003 …" reads 10 June */ });
it("reads two-digit years 49 as 2049 and 50 as 1950", () => { /* … */ });
it("reads a text without a zone in tz and marks it as naming no timezone", () => { /* readPublishedAt(...).noTimezone === true */ });
it("refuses 31 Feb, 24:00, ISO text and numbers with invalid_date", () => { /* code === "invalid_date" */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash exec vitest run tests/unit/dates.test.ts tests/unit/published-at.test.ts`. Expected: FAIL (`"rfc2822"` read as a Luxon format).
- [ ] **Step 3:** Implement `parseRfc2822` as §4.1 A specifies: a regex over the cleaned text and the fixed zone table. Don't use Luxon's `fromRFC2822`, which checks the weekday. Wire it into `dateConverter`. A zone-less result reuses the existing `localInstant` path. Make the template `format` checks accept it everywhere `"unix"` is accepted.
- [ ] **Step 4:** Add the fixture cases to `shared-fixtures.mjs`, run it, then run the tests and `--check`. Expected: PASS; `value-cases.json` and `published-at-cases.json` gain only the new cases (`git diff --stat`).
- [ ] **Step 5:** Commit on `rfc2822-dates`; PR "Read RFC 2822 dates in date mappings and publishedAt".

---

### Task 4: Core: attachment objects in `image` and `file`

**Files:**
- Modify: `packages/emdash/src/engine/media.ts` (conversion, keys, the expired-link message), the media resolver it calls, `packages/emdash/src/engine/suggest.ts` (attachment lists as `image`/`file` candidates)
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (new `media-cases.json`)
- Test: `packages/emdash/tests/unit/media.test.ts`, `tests/unit/media-resolve.test.ts`, `tests/unit/suggest.test.ts`

**Interfaces:**
- Produces:
  - `export interface Attachment { id: string; url: string; filename?: string; type?: string; size?: number }`;
  - `export function attachmentOf(raw: unknown): Attachment | null`;
  - `export function attachmentMapKey(id: string): string` (`"a" + sha256hex(id)`);
  - `MediaRequest` gains `key: string` (the media map key, URL- or attachment-based) and `filename?: string`.
- `mediaUrlConverter` keeps its name and accepts text, an attachment, or a list whose first item is one.

- [ ] **Step 1: Write the failing tests**

```ts
it("converts an attachment and keys it by id", () => {
  expect(mediaUrlConverter({ id: "att1", url: "https://dl.example/a.png?x=1", filename: "a.png" }))
    .toMatchObject({ ok: true, value: { url: "https://dl.example/a.png?x=1", key: attachmentMapKey("att1"), filename: "a.png" } });
});
it("takes the first attachment of a list and treats an empty list as empty", () => { /* … */ });
it("still refuses a list of strings and an object without id with not_scalar", () => { /* … */ });
it("an attachment whose url changed reuses the media item without downloading", async () => {
  // media map holds key a<sha(att1)> → media m1; fetch spy never called; result mediaId === "m1"
});
it("a 410 on an attachment says the link may have expired", async () => {
  // error message ends with "The attachment link may have expired: fetch the source again."
});
it("suggests an attachment-list column for an image field", () => { /* suggestByName picks "Photos" for field "photo" */ });
```

- [ ] **Step 2:** Run the three test files. Expected: FAIL.
- [ ] **Step 3:** Implement. URL keys stay `mediaMapKey(url)`, so stored media maps don't change. The expired-link sentence is added only when the request came from an attachment.
- [ ] **Step 4:** Add the `media-cases.json` generator (the §4.1 B cases, written as `{ input, output: { url, key } | { empty: true } | { error: { code } } }`), regenerate, and run the tests and `--check`. Expected: PASS.
- [ ] **Step 5:** Commit on `attachment-media`; PR "Import attachment objects as media, keyed by their id".

---

### Task 5: Core: choice fields, provider `format` and picker input

**Files:**
- Modify: `packages/emdash/src/sources/provider.ts` (types), `packages/emdash/src/plugin/sources.ts` (`sources/kinds` passes the new keys through), `packages/emdash/src/sources/xlsx.ts` (export the header and row helpers), `packages/emdash/src/index.ts` (exports)
- Create: `packages/emdash/src/plugin/pickers.ts`
- Modify: `packages/emdash/src/admin/home/sources/ProviderFields.tsx`, `packages/emdash/src/admin/api.ts`, `packages/emdash/src/admin/wizard/source/SourceSettings.tsx`
- Test: `packages/emdash/tests/unit/pickers.test.ts` (new), `tests/unit/provider.test.ts` (or the existing provider-registry test file), `tests/admin/provider-fields.test.tsx`, `tests/unit/formats.test.ts`

**Interfaces:**
- Produces (in `sources/provider.ts`, exported from the package):

```ts
export interface ProviderChoices { route: string; after?: readonly string[]; valueType?: "text" | "number" }
// ProviderFormField["type"] gains "choice"; ProviderFormField gains `choices?: ProviderChoices` (required when type is "choice")
export interface ProviderSuggest { key?: string; referenceMatch?: "id" | "slug" | "key" }
// ProviderForm gains `format?: SourceFormat; suggest?: ProviderSuggest`
export interface PickerItem { value: string | number; label: string }
export interface PickerAnswer { items: PickerItem[]; notice?: string }
```

- In `plugin/pickers.ts`, exported: `export async function readPickerInput(ctx: RouteContext, secretNames: readonly string[]): Promise<{ config: Record<string, unknown>; secrets: Record<string, string> }>`. It refuses a malformed body with `400 BAD_REQUEST`, resolves `credentials` through `getCredential` (`CREDENTIAL_MISSING`), lets a typed `secrets` value win, and drops any secret not in `secretNames`.
- Exported from `sources/xlsx.ts`: `headerNames(cells: readonly unknown[]): string[]` and `recordOfRow(names: readonly string[], cells: readonly unknown[], row: number): Record<string, unknown> | null`, the existing logic at `xlsx.ts:202-240`, renamed if needed with no behaviour change.

- [ ] **Step 1: Write the failing tests**

```ts
it("readPickerInput prefers a typed secret over the stored credential and never returns other secrets", async () => { /* … */ });
it("readPickerInput answers CREDENTIAL_MISSING for a deleted credential", async () => { /* … */ });
it("providerRegistry refuses a choice field without choices.route", () => { /* throws naming the field */ });
// admin
it("asks the choice route once its after fields and secret have values, and lists the items", async () => {
  // render ProviderFields with a form { name: "base", type: "choice", choices: { route: "pro/airtable/bases", after: ["token"] } }
  // type a token → api.pick called with { config: {}, secrets: { token: "pat…" } } → options shown
});
it("stores a number choice as a number", async () => { /* headerRow valueType number → config.headerRow === 3 */ });
it("proposes a saved source's format from its provider form before its address", () => {
  // proposedFormat(row with kind "airtable", forms) === "jsonl"; a sqlserver row without form.format still gives "jsonl"
});
```

- [ ] **Step 2:** Run the four test files. Expected: FAIL.
- [ ] **Step 3:** Implement the types, the registry check, `readPickerInput`, `api.pick(route, body)` (POST with `X-EmDash-Request: 1`), the choice select in `ProviderFields` (shows the route's error message inline; keeps a stored value that isn't in the list as "<value> (not found)"), and `proposedFormat` reading `form.format` first. `proposedFormat` takes the kinds list as a new argument.
- [ ] **Step 4:** Run the tests, then `pnpm typecheck && pnpm lint`. Expected: PASS.
- [ ] **Step 5:** Commit on `provider-choice-fields`; PR "Let source providers offer choice fields and name their output format".

---

### Task 6: Core: suggestion hints and dotted keys

**Files:**
- Modify: `packages/emdash/src/engine/suggest.ts` (`SuggestOptions.hints`, dotted keys as `expr`), `packages/emdash/src/plugin/suggest.ts` (validate and pass `hints`), `packages/emdash/src/sources/paths.ts` and `packages/emdash/src/admin/wizard/sample.ts` (dotted keys in the path list), `packages/emdash/src/admin/wizard/map/useSuggestions.ts` (sends the saved source's `form.suggest`)
- Test: `packages/emdash/tests/unit/suggest.test.ts`, `tests/unit/paths.test.ts`, `tests/unit/admin-sample.test.ts`

**Interfaces:**
- Consumes: `ProviderSuggest` (Task 5).
- Produces: `SuggestOptions` gains `hints?: ProviderSuggest`. `SuggestedMapping` becomes `({ from: string } | { expr: string }) & { type: MappingType } & Record<string, unknown>`. The `templates/suggest` input gains optional `hints`, shaped like `ProviderSuggest`; anything else is refused with `400 VALIDATION_ERROR`.

- [ ] **Step 1: Write the failing tests**

```ts
it("proposes the hinted key when the sample has it", () => { /* hints { key: "_id" } → reply.key.from === "_id" */ });
it("writes the hinted match into suggested reference mappings", () => { /* mapping.match === "key" */ });
it("offers a dotted JSON Lines key as a backtick expression", () => {
  // sample keys ["No. of units"] for field "units" → mapping { type: "number", expr: "`No. of units`" }
});
it("lists a dotted key as an expression column and skips a key with a backtick", () => { /* sampleColumns */ });
```

- [ ] **Step 2:** Run the three files. Expected: FAIL.
- [ ] **Step 3:** Implement. A key needs quoting when it contains `.`. Nested keys quote only the segment that needs it (``meta.`a.b` ``).
- [ ] **Step 4:** Run the tests, plus `pnpm test:integration -- templates` for the suggest route. Expected: PASS.
- [ ] **Step 5:** Commit on `suggest-hints-dotted-keys`; PR "Use provider hints in mapping suggestions and quote dotted keys".

---

### Task 7: Core: the preset mechanism

**Files:**
- Create: `packages/emdash/src/engine/presets.ts`, `packages/emdash/src/plugin/presets.ts`
- Modify: `packages/emdash/src/sources/provider.ts` (`FluxImporterExtensions.presets`), `packages/emdash/src/plugin/definition.ts` (validate the files once; drop and `console.warn` an invalid one), `packages/emdash/src/plugin/routes.ts` (register `presets/list` and `presets/apply`), `packages/emdash/src/index.ts`
- Modify (admin): `src/admin/api.ts`, `src/admin/wizard/state.ts`, `src/admin/wizard/source/TemplatePicker.tsx`, `src/admin/wizard/map/useSuggestions.ts`, `src/admin/wizard/map/MapStep.tsx`
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (`presets/<case>.expected.json` and `preset-cases.json`)
- Test: `packages/emdash/tests/unit/presets.test.ts`, `tests/unit/preset-routes.test.ts`, `tests/admin/wizard-presets.test.tsx`

**Interfaces:**
- Produces (`engine/presets.ts`):

```ts
export interface PresetFile { format: "fluximporter.preset"; formatVersion: 1; id: string; label: string; description: string;
  variants: PresetVariant[]; roles: Record<string, PresetRole>; taxonomies?: Record<string, PresetRole> }
export interface PresetVariant { id: string; label: string; requires: string[]; template: Record<string, unknown> }
export interface PresetRole { label: string; match: string[]; wordpress?: string }
export function presetProblems(raw: unknown): string[];               // §2.2 rules, [] when valid
export function chooseVariant(preset: PresetFile, recordsByVariant: ReadonlyMap<string, readonly unknown[]>): PresetVariant | null; // §2.3
export function applyPreset(preset: PresetFile, variant: PresetVariant, target: {
  collection: string; locale: string; fields: readonly SchemaFieldWithLabel[]; taxonomies: readonly { name: string; label: string }[];
}): { template: Template; unmatched: string[] };                       // §2.4
```

- `FluxImporterExtensions.presets?: { files: readonly unknown[]; require(context: ProviderContext): Promise<void> }`.
- Routes (permission `import:execute`):
  - `presets/list` `{}` → `{ presets: { id, label, description }[] }`;
  - `presets/apply` `{ presetId, uploadId, collection?, locale? }` → `{ variant: { id, label }, source }`, plus `{ template, unmatched }` when `collection` and `locale` are given. Errors: `404 NO_PRESETS` / `PRESET_NOT_FOUND`, `400 PRESET_NO_MATCH`, the gate's refusal with its status.

- [ ] **Step 1: Write the failing tests**

```ts
it("chooses rss1 for an RDF feed and refuses a non-feed with null", () => { /* from the presets/*.xml fixtures */ });
it("maps roles onto the blog collection as preset-cases.json pins", () => {
  for (const c of presetCases) expect(applyPreset(...c.input)).toEqual(c.expected);
});
it("retypes a text role into a select field with ignoreCase", () => { /* availability → { type: "select", ignoreCase: true } */ });
it("never sets rules.missing", () => { /* template.rules === { mode: "upsert" } */ });
it("presets/apply asks the extension's require before reading the upload", async () => { /* require rejects → 409 NOT_ACTIVATED, sampler not called */ });
it("answers 404 NO_PRESETS without an extension", async () => { /* … */ });
// admin
it("shows Start from a preset only when the extension lists presets", async () => { /* … */ });
it("loads the preset's template on entering Map and lists unmatched roles", async () => { /* … */ });
```

- [ ] **Step 2:** Run the three files. Expected: FAIL.
- [ ] **Step 3:** Implement `engine/presets.ts` with the existing `nameScore`, `norm`, `eligibleFields` and `COMPATIBLE`. `presets/apply` reads each variant's first 20 records with the job's reader, through the same sampler as `sample`. The wizard gets `presetChosen` and `presetApplied` actions; Map calls `presets/apply` instead of `templates/suggest` when a preset is chosen and nothing is mapped.
- [ ] **Step 4:** Add the generators to `shared-fixtures.mjs`: for each `presets/<case>.xml`, the variant and each record's key, slug, `publishedAt`, role values (converted as `value-cases.json` converts with no target) and taxonomy terms; and `preset-cases.json` for the four collections of §4.4. Regenerate, review the outputs against §5.1/§5.2 by hand (the `merchant-prices` amounts, the `rss2-dates` instants, `atom-xhtml` content empty), run the tests, `--check` and `pnpm test:integration -- wizard`. Expected: PASS.
- [ ] **Step 5:** Commit on `preset-mechanism`; PR "Let an extension offer presets in the import wizard".

---

### Task 8: Pro: the Node-free API connector base

**Files (Pro repo):**
- Modify: `packages/connectors/package.json` (`exports["./api"] = "./src/api/index.ts"`; description), `packages/connectors/src/config.ts` (`ConnectorKind` gains `"google-sheets" | "airtable"`; `SECRET_NAMES` gains `serviceAccountKey`, `apiKey`, `token`; `ConnectorFetchInput` gains `fetch?: typeof fetch`), `packages/connectors/src/errors.ts` (`RATE_LIMITED`)
- Create: `packages/connectors/src/api/index.ts`, `src/api/http.ts`, `src/api/records.ts`, `src/api/backoff.ts`, `scripts/sync-shared.mjs` (copies `docs/shared/fixtures/connectors` and `docs/shared/presets` from an emdash checkout and writes `SOURCE`), `packages/connectors/test/fixtures/shared/` (the copy), `packages/connectors/test/unit/replay.ts` (fixture replay helper)
- Test: `packages/connectors/test/unit/api-http.test.ts`, `test/unit/api-records.test.ts`, `test/unit/api-entry.test.ts`

**Interfaces:**
- Produces:

```ts
// src/api/http.ts
export interface ApiRequest { method: "GET" | "POST"; url: URL; headers?: Record<string, string>; body?: string }
export interface ApiClient { send(req: ApiRequest): Promise<{ status: number; headers: Headers; json: unknown; text: string }> }
export function apiClient(opts: { hosts: readonly string[]; fetch: typeof fetch; deadline: ApiDeadline; secrets: Record<string, string> }): ApiClient;
export interface ApiDeadline { remainingMs(): number; sleep(ms: number): Promise<void> } // TIMEOUT when a wait or request would pass 120 s
// src/api/records.ts
export function jsonlRecords(records: Iterable<Record<string, unknown>>, maxBytes: number): { bytes: Uint8Array; count: number }; // TOO_LARGE past maxBytes
// src/api/backoff.ts
export function googleBackoffMs(attempt: number, random: () => number): number; // min(2^attempt*1000 + random()*1000, 32000)
export const AIRTABLE_WAIT_MS = 30_000;
// test/unit/replay.ts
export function replay(caseDir: string): { fetch: typeof fetch; requests(): ApiRequest[]; input: ConnectorFetchInput };
```

- `apiClient` refuses a host not in `hosts` with `CONNECT_FAILED` before calling `fetch`. It sends `redirect: "manual"` and turns a `3xx` into `CONNECT_FAILED`. It applies the 15 s connect timeout per request (headers received) and quotes upstream text through `quoteSafely`.

- [ ] **Step 1: Write the failing tests**

```ts
it("refuses a request to a host not in the list before fetching", async () => { /* fetch spy not called; code CONNECT_FAILED */ });
it("treats a redirect as CONNECT_FAILED", async () => { /* 302 → CONNECT_FAILED */ });
it("times out a request whose headers take more than 15 s", async () => { /* fake timers → TIMEOUT */ });
it("writes one object per line with a final LF and stops past maxBytes with TOO_LARGE", () => { /* … */ });
it("the api entry imports no node: module", async () => {
  // bundle src/api/index.ts with esbuild (platform: "neutral") and assert no "node:" import in the metafile
});
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/connectors test`. Expected: FAIL.
- [ ] **Step 3:** Implement. `api/` imports only types from `../config.js` and values from `../errors.js` and `../limits.js`. Check that neither imports `node:`, and move `Deadline` to a Node-free file if it needs one.
- [ ] **Step 4:** Run `node scripts/sync-shared.mjs /home/dan/Code/misc/emdash-fluximporter`, the tests and the DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `api-connector-base`; PR "Add a Node-free base for HTTPS API connectors".

---

### Task 9: Pro: Google auth and the Google Sheets connector

**Files:**
- Create: `packages/connectors/src/api/google-auth.ts`, `packages/connectors/src/api/google-sheets.ts`
- Modify: `packages/connectors/src/api/index.ts` (export), `packages/connectors/src/index.ts` (`connectors` gains `google-sheets`)
- Test: `packages/connectors/test/unit/google-auth.test.ts`, `test/unit/google-sheets.test.ts`

**Interfaces:**
- Consumes: Task 8's `apiClient`, `jsonlRecords`, `googleBackoffMs`, `replay`; the Task 1 decision.
- Produces:

```ts
export interface ServiceAccountKey { clientEmail: string; privateKeyId: string; privateKeyPem: string; tokenUri: "https://oauth2.googleapis.com/token" }
export function parseServiceAccountKey(text: string): ServiceAccountKey;           // BAD_CONFIG naming the bad member
export function signJwt(key: ServiceAccountKey, nowSeconds: number): Promise<string>; // §5.3 header and claims
export function accessToken(key: ServiceAccountKey, client: ApiClient, now: () => number): Promise<string>; // cached until expires_in - 60 s
export const GOOGLE_HOSTS = ["oauth2.googleapis.com", "sheets.googleapis.com", "www.googleapis.com"] as const;
export const googleSheets: Connector;                                             // kind "google-sheets"
export function spreadsheetIdOf(text: string): string | null;
export function sheetsDate(serial: number): string | null;                       // §5.3 step 4
export function listTabs(input: { config: Record<string, unknown>; secrets: Record<string, string>; fetch?: typeof fetch; now: () => number }): Promise<PickerAnswer>;
export function previewRows(input: /* same */): Promise<PickerAnswer>;
```

- `parseConfig` follows §5.3 (a URL becomes the ID). `secretProblem` requires exactly one of `serviceAccountKey` and `apiKey`. `state` is `{ spreadsheet, sheetId, headerRow, modifiedTime }`.

- [ ] **Step 1: Write the failing tests**

```ts
it("signs the fixture JWT byte for byte", async () => {
  expect(await signJwt(parseServiceAccountKey(fixture("google-auth/service-account.json")), clock.iat)).toBe(fixture("google-auth/expected.jwt").trim());
});
it("refuses a key whose token_uri is another host", () => { /* BAD_CONFIG */ });
for (const name of sheetsCases) {
  it(`replays google-sheets/${name}`, async () => {
    const r = replay(`google-sheets/${name}`);
    const out = await run(googleSheets, r.input);             // body text, or error code, or unchanged + state
    expect(r.requests()).toEqual(r.expectedRequests);          // method, host, path, decoded query
    expect(out).toEqual(r.expected);
  });
}
it("reuses a cached access token for a second fetch with the same key", async () => { /* one token request */ });
it("waits with backoff on 429 and gives RATE_LIMITED when the 120 s run out", async () => { /* fake clock */ });
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement with WebCrypto (`crypto.subtle.importKey("pkcs8", …, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"])`). `packages/connectors` doesn't depend on the core, so port the core's `headerNames` and `recordOfRow` (the core stays the reference) and add a test that runs the port on the cells of the core's XLSX reader fixtures for header naming and gets the same records. If Task 1 took the fallback, `serviceAccountKey` gives `BAD_CONFIG` "Service accounts come in the next release" and its tests are `it.todo`.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, all 16 Sheets fixtures.
- [ ] **Step 5:** Commit on `google-sheets-connector`; PR "Add the Google Sheets connector".

---

### Task 10: Pro: the Airtable connector

**Files:**
- Create: `packages/connectors/src/api/airtable.ts`
- Modify: `packages/connectors/src/api/index.ts`, `packages/connectors/src/index.ts`
- Test: `packages/connectors/test/unit/airtable.test.ts`

**Interfaces:**
- Consumes: Task 8.
- Produces:

```ts
export const AIRTABLE_HOSTS = ["api.airtable.com"] as const;
export const airtable: Connector;                                          // kind "airtable"
export function airtableValue(fieldType: string, value: unknown): unknown; // §5.4 values table (absent checkbox handled by the caller)
export function listBases(input: PickerInputLike): Promise<PickerAnswer>;
export function listTables(input: PickerInputLike): Promise<PickerAnswer>;
export function listViews(input: PickerInputLike): Promise<PickerAnswer>;  // first item { value: "", label: "All records" }
export const FULL_FETCH_EVERY_MS = 86_400_000;
export const MIN_REQUEST_GAP_MS = 250;
```

- `state` is `{ base, table, view, since, fullAt }` (§5.4 "Incremental runs"). `secretProblem` requires `token`.

- [ ] **Step 1: Write the failing tests**

```ts
for (const name of airtableCases) it(`replays airtable/${name}`, async () => { /* as Task 9 */ });
it("check-unchanged makes exactly one request", async () => { expect(r.requests()).toHaveLength(1); });
it("keeps at least 250 ms between requests to one base", async () => { /* fake clock timestamps */ });
it("restarts the listing once on LIST_RECORDS_ITERATOR_NOT_AVAILABLE", async () => { /* … */ });
it("writes since from the Date header of the first records page minus 60 s", async () => { /* … */ });
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. Map field IDs to names from the schema fetched first. Rename collisions with `_id`/`_createdTime` by adding `_2`. Build the incremental check's `filterByFormula` exactly as §5.4 writes it, with `since` as ISO 8601 UTC.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, all 16 Airtable fixtures.
- [ ] **Step 5:** Commit on `airtable-connector`; PR "Add the Airtable connector".

---

### Task 11: Pro: wire the connectors, pickers and presets into EmDash Pro

**Files:**
- Modify: `packages/emdash-pro/src/index.ts` (all connectors), `src/index.workerd.ts` (`apiConnectors` behind the gate), `src/forms.ts` (forms for `google-sheets` and `airtable` with choice fields, `format: "jsonl"`, Airtable `suggest`; `sqlserver` gains `format: "jsonl"`), `src/extensions.ts` (picker routes, `presets`), `src/providers.ts` (no change expected beyond kinds; adjust if the secret rules need it)
- Create: `packages/emdash-pro/src/pickers.ts`, `src/presets.ts`, `src/presets/rss.json`, `src/presets/google-merchant.json`
- Modify: `packages/emdash-pro/package.json` (`@fluximporter/emdash` `~0.12.0`, description, keywords `google-sheets`, `airtable`, `rss`), `README.md` ("Outbound hosts", §6), `CHANGELOG.md`
- Test: `packages/emdash-pro/test/pickers.test.ts`, `test/presets.test.ts`, `test/index.test.ts`, `test/providers.test.ts`, `test/forms.test.ts`, `test/emdash-pin.test.ts` (follows the new core pin)

**Interfaces:**
- Consumes: Task 5 (`readPickerInput`, `ProviderChoices`, `PickerAnswer`), Task 6 (`ProviderSuggest`), Task 7 (`FluxImporterExtensions.presets`), Tasks 9-10 (`listTabs`, `previewRows`, `listBases`, `listTables`, `listViews`, `googleSheets`, `airtable`, `apiConnectors`).
- Produces: `export function pickerRoutes(gate: LicenceGate): Record<string, PluginRoute>`, with the five routes of the Decisions table, each `methods: ["POST"]`, the core's `import:execute` permission, the gate first, and `ConnectorError` mapped to `PluginRouteError(code, message, 400 | 502)`. Also `export function presetExtension(gate: LicenceGate): NonNullable<FluxImporterExtensions["presets"]>`.

- [ ] **Step 1: Write the failing tests**

```ts
it("the Workers entry registers google-sheets and airtable and no file or database connector", () => { /* kinds */ });
it("every picker route asks the licence gate first", async () => { /* gate refuses → NOT_ACTIVATED, fetch not called */ });
it("pro/airtable/bases answers the bases of the airtable fixture with the typed token", async () => { /* replay */ });
it("ships preset files byte-equal to the pinned shared copies", () => { /* readFileSync compare with connectors/test/fixtures/shared/presets */ });
it("presets.require refuses without an active licence", async () => { /* … */ });
it("the forms name format jsonl and Airtable's suggest hints", () => { /* … */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL.
- [ ] **Step 3:** Implement against a local core build. Write the README section with the §6 table.
- [ ] **Step 4:** Run the DoD. Then, in the plugin repo with this Pro build linked into `sites/dev-cf`, run `pnpm test:cf`. Expected: PASS, and the Workers dev site lists the two kinds in `sources/kinds`.
- [ ] **Step 5:** Commit on `emdash-pro-api-connectors`; PR "Offer Google Sheets, Airtable and feed presets in Flux Importer Pro for EmDash".

---

### Task 12: WordPress free: `"rfc2822"` dates and attachment media

**Files (WordPress free repo):**
- Modify: `src/Template/ValueConverters.php`, `src/Template/PublishedAt.php`, `src/Template/LuxonFormat.php`, `src/Template/TemplateValidator.php`, `src/Media/MediaUrl.php`, `src/Media/RecordMedia.php`, `src/Media/MediaImporter.php`
- Modify: `tests/Fixtures/shared/` (the new copy from the plugin repo's `main` after Tasks 3, 4 and 7, with `SOURCE`)
- Test: the existing shared-case tests (they pick up the new `value-cases.json` and `published-at-cases.json` cases), `tests/Unit/Media/MediaCasesTest.php` (new), `tests/Integration/Media/AttachmentMediaTest.php` (new, wp-env)

**Interfaces:**
- Consumes: Task 2's contract; the fixtures of Tasks 3 and 4.
- Produces: `FluxImporter\Template\Rfc2822::parse(string $text): ?array{fields: array{year:int,month:int,day:int,hour:int,minute:int,second:int}, offsetMinutes: ?int}` and `FluxImporter\Media\Attachment::of(mixed $raw): ?Attachment` (`id`, `url`, `filename`, `type`, `size`). The media key is stored in meta `_flux_importer_media_key`.

- [ ] **Step 1:** Copy the shared fixtures and run `composer test`. Expected: FAIL on the new `rfc2822` and media cases.
- [ ] **Step 2: Write the failing integration tests**: "an attachment whose url changed reuses the attachment without downloading" (`pre_http_request` spy not called; the same attachment ID); "a 410 on an attachment says the link may have expired".
- [ ] **Step 3:** Implement as §4.1 A and B and §7.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `rfc2822-and-attachments`; PR "Read RFC 2822 dates and import attachment objects as media".

---

### Task 13: WordPress free: choice fields, suggestion hints and dotted keys

**Files:**
- Modify: `src/Sources/Provider/ProviderForm.php` (`TYPES` gains `choice`; `choices` checked; form `format` and `suggest` checked and passed through), `src/Api/Endpoints/SourcesEndpoint.php` (`sources/kinds`), `assets/admin/js/imports/home/sources/ProviderFields.jsx`, `assets/admin/js/imports/home/sources/api.js`, `assets/admin/js/imports/wizard/source/formats.js`, `src/Ai/FieldMappingSuggester.php`, `src/Importer/SourceFieldPaths.php`
- Create: `src/Sources/Provider/PickerInput.php`
- Test: `tests/Unit/Sources/Provider/ProviderFormTest.php`, `tests/Unit/Sources/Provider/PickerInputTest.php`, `assets/admin/js/imports/home/sources/__tests__/ProviderFields.test.jsx`, `assets/admin/js/imports/wizard/source/__tests__/formats.test.js`, `tests/Unit/Ai/FieldMappingSuggesterTest.php`

**Interfaces:**
- Produces: `PickerInput::read(WP_REST_Request $request, array $secretNames): array{config: array<string, mixed>, secrets: array<string, string>}`, the twin of Task 5's `readPickerInput`, with the same refusals. Pro's REST routes call it.

- [ ] **Step 1: Write the failing tests** — the WordPress twins of Task 5's and Task 6's tests, plus "a choice route outside the `namespace/vN/path` shape is refused".
- [ ] **Step 2:** Run `composer test && npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. The select calls `apiFetch({ path: route, method: "POST", data })`.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `provider-choice-fields`; PR "Let source providers offer choice fields and suggestion hints".

---

### Task 14: WordPress free: the preset mechanism

**Files:**
- Create: `src/Template/Presets.php`
- Modify: `src/Api/Endpoints/TemplatesEndpoint.php` (`GET presets`, `POST presets/apply`), `assets/admin/js/imports/wizard/source/TemplatePicker.jsx`, the wizard's Map step and its state (under `assets/admin/js/imports/wizard/`)
- Test: `tests/Unit/Template/PresetsTest.php`, `tests/Integration/Api/PresetsEndpointTest.php`, a Jest test beside `TemplatePicker.jsx`

**Interfaces:**
- Consumes: Task 13; the filter `flux_importer/presets` (each item `['file' => array, 'require' => callable(): ?WP_Error]`).
- Produces: `Presets::problems(mixed $raw): list<string>`, `Presets::chooseVariant(array $preset, array $recordsByVariant): ?array`, `Presets::apply(array $preset, array $variant, string $postType): array{template: array, unmatched: list<string>}` (§2.4 "WordPress").

- [ ] **Step 1: Write the failing tests**:
  - for each `presets/<case>.xml`, the variant and every record's role values equal `<case>.expected.json` (read through `Template` with no target, as the shared value cases are);
  - "maps RSS roles to post_title, post_content, post_excerpt and post_thumbnail on a post type with thumbnails";
  - "leaves post_thumbnail unmatched on a post type without thumbnail support";
  - "never sets rules.missing";
  - "presets/apply calls require first and answers its WP_Error".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `preset-mechanism`; PR "Let an add-on offer presets in the import wizard".

---

### Task 15: WordPress Pro: API base, Google auth and Google Sheets

**Files (WordPress Pro repo):**
- Create: `src/Connectors/Api/HostGuard.php`, `src/Connectors/Api/ApiHttp.php`, `src/Connectors/Api/JsonlWriter.php`, `src/Connectors/Api/Backoff.php`, `src/Connectors/Google/GoogleAuth.php`, `src/Connectors/Google/SheetsClient.php`, `src/Connectors/Google/SheetsCells.php`, `src/Connectors/Google/SheetsProvider.php`, `src/Connectors/Google/SheetsStep.php`, `src/Connectors/Google/SheetsPickers.php`
- Modify: `src/Plugin.php` (provider and routes behind the version gate of §7), `tests/Fixtures/shared/` (connectors and presets copy + `SOURCE`)
- Test: `tests/Unit/Connectors/Api/*Test.php`, `tests/Unit/Connectors/Google/GoogleAuthTest.php`, `tests/Unit/Connectors/Google/SheetsProviderTest.php` (replays every Sheets fixture through a transport fake like `tests/Support/FakeTransport.php`), `tests/Integration/GoogleSheetsTest.php` (wp-env: the REST pickers with `manage_options` and the nonce)

**Interfaces:**
- Consumes: Task 13's `PickerInput::read`, choice fields; the Task 1 decision.
- Produces: `GoogleAuth::signJwt(array $key, int $now): string` (equal to the fixture JWT), `SheetsProvider` (kind `google-sheets`, `DescribesForm`), REST `flux-importer-pro/v1/google-sheets/tabs` and `/rows`.

- [ ] **Step 1: Write the failing tests**: the fixture JWT byte for byte with `openssl_sign` and with phpseclib; each Sheets fixture replayed through steps of a 5 s budget (a `429` wait crosses steps through `retryAt`); "the cached access token is encrypted with SecretBox"; "a picker route asks the licence gate first".
- [ ] **Step 2:** Run `composer test`. Expected: FAIL.
- [ ] **Step 3:** Implement as §5.3 and §7.
- [ ] **Step 4:** Run the WordPress DoD locally (CI is off). Expected: PASS.
- [ ] **Step 5:** Commit on `google-sheets-connector`; PR "Add the Google Sheets connector".

---

### Task 16: WordPress Pro: Airtable

**Files:**
- Create: `src/Connectors/Airtable/AirtableClient.php`, `src/Connectors/Airtable/AirtableValues.php`, `src/Connectors/Airtable/AirtableProvider.php`, `src/Connectors/Airtable/AirtableStep.php`, `src/Connectors/Airtable/AirtablePickers.php`
- Modify: `src/Plugin.php`
- Test: `tests/Unit/Connectors/Airtable/AirtableProviderTest.php` (every Airtable fixture, in steps), `tests/Unit/Connectors/Airtable/AirtableValuesTest.php`, `tests/Integration/AirtableTest.php`

**Interfaces:**
- Consumes: Task 15's `Connectors/Api/*`; Task 13.
- Produces: `AirtableProvider` (kind `airtable`); REST `flux-importer-pro/v1/airtable/bases`, `/tables`, `/views`.

- [ ] **Step 1: Write the failing tests**: each fixture through steps; "check-unchanged makes exactly one request"; "two 429s give RATE_LIMITED with Airtable's message"; "the offset and records written survive a step boundary".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §5.4 and §7.
- [ ] **Step 4:** Run the WordPress DoD locally. Expected: PASS.
- [ ] **Step 5:** Commit on `airtable-connector`; PR "Add the Airtable connector".

---

### Task 17: WordPress Pro: presets, version gates and notices

**Files:**
- Create: `src/Presets/PresetRegistry.php`, `presets/rss.json`, `presets/google-merchant.json`
- Modify: `src/Plugin.php` (`flux_importer/presets` with the gate as `require`; `freePluginIsCurrent` and `oldFreePluginNotice()` gain the choice-field and presets checks), `flux-importer-pro.php` and `readme` (version 1.1.0 is set in Task 20, not here)
- Test: `tests/Unit/Presets/PresetRegistryTest.php`, `tests/Unit/PluginTest.php`

**Interfaces:**
- Consumes: Task 14's filter shape.
- Produces: the registry, and the gate rule "Sheets, Airtable and presets only with a free plugin that has `choice` and the presets filter".

- [ ] **Step 1: Write the failing tests**: "ships preset files byte-equal to tests/Fixtures/shared/presets"; "adds no API provider or preset to a free plugin without choice fields, and the notice names the update"; "presets require an active licence".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD locally. Expected: PASS.
- [ ] **Step 5:** Commit on `feed-presets`; PR "Offer the RSS/Atom and Google Merchant presets".

---

### Task 18: Site: the guide CTA and the animation component

**Files (site repo):**
- Modify: `src/components/guides/GuideCTA.astro` (§8.1)
- Create: `src/components/guides/GuideAnimation.astro` (§8.2)
- Modify: `src/content/docs/design-preview.mdx` (one example of each placement and an animation, with small committed sample assets under `src/assets/design-preview/`)
- Test: `test/guide-components.test.ts` (new; reads the built `/design-preview/` page)

**Interfaces:**
- Consumes: `INTEGRATIONS` from `src/data/integrations.ts`, `FOUNDER_OFFER_ENDS` from `src/data/launch.ts`.
- Produces: `GuideCTA` props `{ platform: "emdash" | "wordpress"; plan: "free" | "pro"; placement?: "top" | "end"; integration?: string }`; `GuideAnimation` props `{ alt: string; poster: ImageMetadata; animation: ImageMetadata; fallback?: ImageMetadata; posterDark?: ImageMetadata; animationDark?: ImageMetadata; caption?: string }`.

- [ ] **Step 0:** Check that `src/data/integrations.ts` on `main` shows Google Sheets, Airtable, RSS/Atom and the Google Merchant feed with plan `Pro` (§10 D9). If not, stop and report: the relabel PR comes first.
- [ ] **Step 1: Write the failing tests**

```ts
it("the top CTA names the integration and links pricing", () => {
  const top = builtPage("/design-preview/").querySelector(".fx-guide-cta[data-placement='top']");
  expect(top?.textContent).toContain("Flux Importer Pro adds the Airtable connector");
  expect(top?.querySelector("a")?.getAttribute("href")).toBe("/pricing/");
});
it("the end CTA shows the founder line with data-ends while the offer runs", () => { /* or none after FOUNDER_OFFER_ENDS */ });
it("an animation shows the poster under reduced motion and lazy-loads", () => {
  const pic = builtPage("/design-preview/").querySelector(".fx-guide-animation picture");
  expect([...pic!.querySelectorAll("source")].every((s) => s.getAttribute("media") === "(prefers-reduced-motion: no-preference)")).toBe(true);
  expect(pic!.querySelector("img")?.getAttribute("loading")).toBe("lazy");
  expect(pic!.querySelector("img")?.getAttribute("alt")).not.toBe("");
});
it("the page ships no script for the animation", () => { /* no <script> inside .fx-guide-animation */ });
```

- [ ] **Step 2:** Run `pnpm build && pnpm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. An unknown `integration` slug throws at build. Generate `PRO_ADDS` from the integrations data.
- [ ] **Step 4:** Run the site DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `guide-cta-and-animation`; PR "Add a top call to action and an animation component for guides".

---

### Task 19: Site: the animation tool and its size spike

**Files:**
- Create: `tools/animations/package.json` (`playwright`, `ffmpeg-static`, pinned), `tools/animations/args.mjs` (pure), `tools/animations/record.mjs`, `tools/animations/convert.mjs`, `tools/animations/specs/example.json`, `tools/animations/README.md`, `tools/animations/FINDINGS.md`, `tools/animations/.gitignore` (`.recordings/`, `node_modules/`)
- Test: `test/animations.test.ts` (imports `tools/animations/args.mjs`)

**Interfaces:**
- Produces: `ffmpegArgs(opts: { input: string; output: string; from: number; to: number; fps: number; width: number; kind: "webp" | "gif" | "poster"; at?: number }): string[][]` (one or two passes) and `checkSize(bytes: number, limit = 1_048_576): void` (throws naming the size). The defaults (fps, width, WebP quality, GIF or not) come from the spike.

- [ ] **Step 1: Write the failing tests**: "builds a two-pass palette GIF", "builds an animated WebP with loop 0", "takes the poster frame at the given second", "refuses an output over 1,048,576 bytes naming its size".
- [ ] **Step 2:** Run `pnpm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. `record.mjs` reads the spec and uses `chromium.launch()` with `recordVideo: { dir, size: { width: 1280, height: 800 } }`.
- [ ] **Step 4:** Run the spike (§8.3) on a real import from the EmDash dev site, write `FINDINGS.md` with the table of bytes and the chosen defaults, and set those defaults in `args.mjs`. Run the site DoD. Expected: PASS. Nothing under `.recordings/` is committed.
- [ ] **Step 5:** Commit on `animation-tool`; PR "Add a local tool to record and convert guide animations".

---

### Task 20: Release prep

**Files:**
- Plugin repo:
  - `packages/emdash/package.json`, `src/meta.ts` and `tests/unit/definition.test.ts` → 0.12.0 (as "Release 0.11.1" did); the release notes go in the GitHub release the tag makes;
  - `docs/shared/template-format.md` §5 and `connectors.md` (the numbers in the first-release table).
- Pro repo: `packages/emdash-pro/package.json` → 1.1.0, `CHANGELOG.md`, the tarball under `releases/`.
- WordPress free: `fluximporter.php`, `readme.txt` (`Stable tag`, changelog) → 1.1.0.
- WordPress Pro: `flux-importer-pro.php` → 1.1.0, changelog; `MIN_FREE_VERSION` stays `1.0.0` (the feature checks of Task 17 gate the new parts).
- Site:
  - docs pages `src/content/docs/emdash/pro/google-sheets.md`, `emdash/pro/airtable.md`, `emdash/pro/presets.md` and the WordPress twins under `wordpress/pro/`, each with auth, pickers, incremental runs, limits, the outbound hosts (EmDash) and the Airtable call arithmetic;
  - `emdash/reference/template-format.md` and `source-formats.md` (`"rfc2822"`, attachments, dotted keys);
  - `src/data/integrations.ts`, flipping the four rows to `Available` at release.

**Interfaces:**
- Consumes: every earlier task merged.

- [ ] **Step 1:** Run the shared-fixture parity check on both platforms from the same plugin commit: `node packages/emdash/scripts/shared-fixtures.mjs --check`; WordPress free `composer test` with `tests/Fixtures/shared/SOURCE` equal to that commit; Pro `pnpm test` and WordPress Pro `composer test` with their `SOURCE` equal to it. Expected: all PASS. Any failure holds back both platforms.
- [ ] **Step 2:** Run every repo's DoD, plus the plugin's `pnpm test:integration` and `pnpm test:cf`, and a manual walk on each platform: an RSS preset import, a Merchant preset import, a Sheets import with each auth, an Airtable import with linked records and attachments, then a re-run showing `unchanged`.
- [ ] **Step 3:** Open the version and docs PRs ("Release 0.12.0", "Release Flux Importer Pro 1.1.0 for EmDash", "Release 1.1.0" on both WordPress repos, "Document the Wave 1 integrations" on the site). Merge the docs PR only when the release is live.
- [ ] **Step 4:** Ask the owner for the go on each publish and tag. Publish nothing without it. After the go: the `v0.12.0` tag (npm via `release.yml`), the Pro release, both WordPress releases (the free one to WordPress.org only once its review allows updates), then the site's `sync-version.yml`.

---

### Task 21: Articles (gated: starts only when the Wave 1 release is live)

**Files (site repo):** eight guides under `src/content/docs/guides/`, slugs settled by the keyword check:
- `import-rss-atom-feeds-into-emdash.mdx`, `import-rss-atom-feeds-into-wordpress.mdx`;
- `import-google-merchant-feed-into-emdash.mdx`, `import-google-merchant-feed-into-wordpress.mdx`;
- `import-google-sheets-into-emdash.mdx`, `import-google-sheets-into-wordpress.mdx`;
- `import-airtable-into-emdash.mdx`, `import-airtable-into-wordpress.mdx`.

Each has its screenshots and animations under `src/assets/guides/<slug>/` and its sample files under `public/samples/`. `src/data/integrations.ts` links each card to its two articles.

- [ ] **Step 1:** Run the keyword check for each integration and platform (the guides design, `.superpowers/sdd/articles/2026-12-09-site-articles-design.md`). It picks the title and angle, not whether the page exists.
- [ ] **Step 2:** Capture from real imports with the owner's accounts (Owner actions): screenshots at 1280 wide in the existing style, and two or three animations each (connecting, mapping, the run result) with Task 19's tool.
- [ ] **Step 3:** Write each article per the guides design:
  - say first that a basic import works with the free plugin (an RSS feed is XML, a published sheet is CSV), then show what Pro adds;
  - a top `GuideCTA placement="top"` and an end one;
  - links to the integration's docs page, `/pricing/`, and the other platform's article.
- [ ] **Step 4:** Run the site DoD and check each page's weight against an existing guide (only lazy media added). PR "Add the Wave 1 integration guides". The owner requests indexing in Search Console after deploy.

---

## Self-review notes

- **Spec coverage.** Each section of the appendix has a task:
  - §2: Tasks 2, 7, 11, 14, 17;
  - §3: Tasks 2, 8-10, 15-16;
  - §4.1: Tasks 3, 4, 12;
  - §4.2: Tasks 2, 5, 13;
  - §4.3: Tasks 6, 13;
  - §5: Tasks 9, 10, 15, 16;
  - §6: Tasks 8, 11;
  - §7: Tasks 12-17;
  - §8: Tasks 18, 19;
  - §9: Task 1;
  - D9: Task 18 Step 0;
  - owner actions: Tasks 1, 20, 21.
- **Names used across tasks** are those of the Interfaces blocks: `readPickerInput`, `PickerAnswer`, `ProviderChoices`, `ProviderSuggest`, `applyPreset`, `chooseVariant`, `presetProblems`, `attachmentMapKey`, `parseRfc2822`, `apiClient`, `jsonlRecords`, `listTabs`, `previewRows`, `listBases`, `listTables`, `listViews`, `pickerRoutes`, `presetExtension`, and `PickerInput::read`.
