# Pro integrations, Wave 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. See "Order and parallel work" for which tasks may run at the same time. Each task stands alone: its Interfaces block names everything it uses from other tasks.

**Goal:** Ship the S3/R2 file pickup, GraphQL and Notion connectors in Flux Importer Pro on EmDash and WordPress in one release, then write their six articles.

**Architecture:** The shared contract changes first: three connector kinds, the Notion block-to-HTML mapping, attachment refresh, and recorded exchange fixtures. Each free core then gains six dormant extension points: guarded HTTP for hosts the user types, reading the previous output, a provider's own total time, attachment refresh with HTML image identity, static choice options, and an HTML suggestion hint. The Pro packages add the connectors (Node-free on EmDash, so they run on Workers), the pickers and the refresh hooks, behind the licence gate. S3 reuses the FTP/SFTP file rules. GraphQL and Notion write Wave 1's "API records".

**Tech Stack:** Plugin repo: TypeScript 5.9 strict ESM, Vitest 4.1, Biome 2, EmDash 1.7, pnpm 10.18. Pro repo: the same toolchain; WebCrypto and `fetch` only in `@fluximporter/connectors/api`; MinIO (Docker) and `graphql` + `graphql-http` for tests. WordPress: PHP 8.1, WordPress 6.5+, PHPUnit, PHPCS, PHPStan, `@wordpress/scripts` (Jest). Site: Astro 7.3.7 + Starlight, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-pro-integrations-wave-3-design.md` (the appendix; "§" below means its sections). It is bound by `docs/superpowers/specs/2026-12-22-pro-integrations-design.md` ("Calls made for the builder") and builds on `docs/superpowers/specs/2026-12-22-pro-integrations-wave-1-design.md` ("W1 §") and its plan (`docs/superpowers/plans/2026-12-22-pro-integrations-wave-1.md`, "W1 Task"). Contracts: `docs/shared/connectors.md`, `docs/shared/template-format.md`, `docs/shared/fixtures/README.md`.

## Global Constraints

- **Repos and paths:**
  - plugin `FluxImporter/emdash` at `/home/dan/Code/misc/emdash-fluximporter` (the core is `packages/emdash`);
  - Pro `FluxImporter/pro` at `/home/dan/Code/misc/flux-pro` (`packages/connectors`, `packages/emdash-pro`);
  - WordPress free `FluxImporter/wordpress` at `/home/dan/Code/misc/fluximporter`;
  - WordPress Pro at `/home/dan/Code/misc/fluximporter-pro`;
  - site `FluxImporter/fluximporter-site` at `/home/dan/Code/misc/fluximporter-site`.
- **Dependency on Wave 1.** Wave 3 code starts only once the Wave 1 pieces of §2 are merged on each repo's `main`:
  - Task 1 needs W1 Task 2;
  - Tasks 2-8 need W1 Tasks 4, 5, 6, 8 and 11;
  - Tasks 9-15 need W1 Tasks 12, 13, 15 and 17;
  - the articles need W1 Tasks 18 and 19.

  Wave 3 releases after Wave 1 and Wave 2.
- **Git.** Every change lands through a branch and a PR merged into `main`. Branch names describe the work, with no `claude`, AI, bot or model names. Commits, PR titles and PR bodies carry no AI attribution (no `Co-Authored-By`, no "Generated with"). Stage files by name, never `git commit -a`. Worktrees and scratch go under `.superpowers/wt/`. `cat` is aliased to `cat -n`: write files with the editor tools, never heredocs. Git goes over Windows `ssh.exe`.
- "Every integration ships on EmDash and WordPress in the same release wave, under the same shared contract." "A wave releases only when both platforms pass the same fixtures. A slip on one platform holds back the other."
- "No free feature is taken away." "Free imports behave the same with or without Pro." The free-core additions of §3 are dormant without Pro (§11 D3).
- "Each connector refuses to run without an active licence, as the current connectors do." This includes `refreshAttachment` and every picker route.
- "Nothing upstream deletes anything by default." Missing pages, keys and records follow `rules.missing`.
- "Automated tests use recorded API responses and fixtures, never live accounts." MinIO and the local GraphQL server are emulators, not accounts.
- "Each npm publish, tag and live licence-service release still waits for the owner's go."
- Articles: real imports only, animations "at most about 1 MB", lazy-loaded with a poster and alt text, `prefers-reduced-motion` respected, recorded locally in WSL. "The site sells software only." The product is "Flux Importer Pro", never "Flux Pro".
- Secrets (`secretAccessKey`, `sessionToken`, `token`) are write-only. Quoted upstream text goes through `quoteSafely`, cut to 500 characters.
- **Limits.**
  - Connect 15 s per request.
  - Total 120 s per fetch; Notion 240 s (§3.3); the cap a provider may declare is 270 s.
  - The site's size limit applies to the output, and for GraphQL to the bytes received.
  - Codes: `BAD_CONFIG`, `CONNECT_FAILED`, `AUTH_FAILED`, `NOT_FOUND`, `TOO_LARGE`, `QUERY_FAILED`, `TIMEOUT`, `RATE_LIMITED`, `TOO_MANY_PAGES`.
- **Hosts.**
  - The S3 endpoint and the GraphQL URL go only through the core's guard (§3.1): public addresses, private in development, never a redirect.
  - Notion calls only `api.notion.com`.
  - Ports: MinIO on `127.0.0.1:9400`; the GraphQL test server on an ephemeral port. Never 4392, 4396, 4397 or 8890-8898.
- **EmDash code.** Check `emdash-docs` `search_docs` before using an EmDash API. TypeScript strict, ESM, `import type`, `.js` extensions on internal imports. Node ≥ 22.16 via `source ~/.nvm/nvm.sh && nvm use >/dev/null &&`.
- "A changed fixture is a contract change": a plugin PR that changes `docs/shared/fixtures/` needs matching WordPress free, Pro and WordPress Pro PRs updating their pinned copies and `SOURCE`.
- CI is off in the private repos (Pro, WordPress Pro). Run their DoD locally and paste the output in the PR.
- **Definition of done, per repo:**
  - plugin: `pnpm format && pnpm typecheck && pnpm lint && pnpm test && node packages/emdash/scripts/shared-fixtures.mjs --check`, plus `pnpm test:integration` and `pnpm test:cf` where a task says;
  - Pro: `pnpm format && pnpm typecheck && pnpm lint && pnpm test`, plus `pnpm --filter @fluximporter/connectors test:docker:api` where a task says;
  - WordPress (both): `composer test && composer style:check && composer phpstan && npm run lint:js && npm test && npm run test:wp`;
  - site: `pnpm typecheck && pnpm test && pnpm build && pnpm check-links`.

## Review Focus

1. **Notion's signed URLs change on every read.** A scheduled re-run of an unchanged data source must come back `unchanged`, and must never download a file twice or duplicate media. Tests: Task 7 ("unchanged when only signed URLs differ"), Task 14 (the same test), and the `unchanged-signed-urls` fixture.
2. **A real run that starts more than an hour after its fetch** (a dry run approved later, or a long run's late batches) meets expired Notion links. New files must still download, through one refresh each, and the record must not fail. Tests: Task 3 and Task 10 ("an expired attachment is refreshed once, then downloaded"; "a 403 on download refreshes once and retries"; "an HTML image with an attachment id is keyed by it and refreshed"), and the `refresh-*` fixtures in Tasks 7 and 14.
3. **S3 keys and buckets that break signing or addressing.** These are keys with spaces, `+`, `%`, non-ASCII characters or a trailing `/`, and bucket names with dots over HTTPS. The fetch must sign correctly, use path style for dotted buckets, and never treat a "folder" key as a file. Tests: Task 4 and Task 11 (the `s3-sigv4` vectors), Task 5 and Task 12 (`special-chars-key`, `dotted-bucket-path-style`, `folder-markers-ignored`), and the MinIO Docker test with a key containing a space.
4. **GraphQL servers that answer `200` with `errors` beside partial `data`, or report `hasNextPage: true` with a repeated cursor.** Flux must never import part of a result and never loop. Tests: Task 6 and Task 13 (`partial-data-errors`, `repeat-cursor`, `has-next-without-cursor`).
5. **A typed host that points inside the network**: `http://169.254.169.254/`, `localhost`, or a name resolving to `10.0.0.5`. It must be refused before any request in production, and allowed in development. Tests: Task 2 ("extension fetch refuses a name that resolves to a private address and never calls fetch"), Task 9 (the same on WordPress), and Tasks 5 and 6 ("a guard refusal is CONNECT_FAILED with the guard's message").

---

## Facts this plan relies on

| # | Fact | Status |
| --- | --- | --- |
| F1 | `ProviderContext` has no network helper (`packages/emdash/src/sources/provider.ts:93-100`); the URL source's guard is `guardedFetch`/`guardedRequest` in `sources/net.ts`, with `allowPrivateNetwork()` from `astro/config.ts`. | Read in the code |
| F2 | WordPress's `UrlGuard::forSite()` allows private networks on `local`/`development` sites; `WpHttpTransport` pins the checked address with `CURLOPT_RESOLVE` and only does GET. | Read in the code |
| F3 | `FetchLimits` (WordPress) already takes `totalSeconds`; EmDash passes `limits.totalMs` to providers. | Read in the code |
| F4 | Notion `2026-12-01` needs `filter_properties`; file URLs last 1 hour; rate limit about 3 requests a second. | Notion docs, 2026-12-22 (§14) |
| F5 | Page `last_edited_time` moving on block edits. | Unverified; design doesn't rely on it (§11 D5) |
| F6 | R2 path-style addressing. | Not in R2's docs; MinIO tests path style; confirmed at capture (§12 F4) |
| F7 | Node's default `server.requestTimeout` is 300,000 ms. | Checked on Node 22.23.1 |

## Decisions this plan makes

| Topic | Decision |
| --- | --- |
| Where the connectors live | `packages/connectors/src/api/s3.ts`, `graphql.ts`, `notion/` (several files), exported from `@fluximporter/connectors/api` (Node-free). `connectors` lists them; `apiConnectors` (W1 Task 8) gains them. |
| Error code for a guard refusal | The core's `URL_BLOCKED` (or `FETCH_FAILED` for DNS) becomes the connector's `CONNECT_FAILED`, keeping the guard's message. |
| Picker routes | EmDash `pro/s3/buckets`, `pro/notion/data-sources`; WordPress the same paths under `flux-importer-pro/v1/`. |
| Notion version constant | `NOTION_VERSION = "2026-12-01"` in `packages/connectors/src/api/notion/client.ts` and `NotionClient::VERSION`. |
| Versions | Set in Task 16 to the next minor of each package at that time (Wave 1 ships `@fluximporter/emdash` 0.12.0 and Pro 1.1.0). `@fluximporter/emdash-pro` depends on `~<that core minor>`. |
| Test compose file | `packages/connectors/test/servers/api/compose.yaml`, project `flux-connectors-api-test`, separate from the FTP/SFTP/SQL Server file that Wave 2 extends. |

## Order and parallel work

```
Task 1 (contract) ─┬─ EmDash core: 2 → 3 ─────────────────────────────┐
                   ├─ Pro connectors: 4 → (5 ∥ 6 ∥ 7) ────────────────┴─ 8 (EmDash Pro wiring)
                   └─ WordPress free: 9 → 10;  WP Pro: 11 (needs 9) → (12 ∥ 13 ∥ 14; 14 needs 10) → 15
Task 16 (release prep) ─ after 8 and 15
Tasks 17-22 (articles) ─ gated on the live release, all parallel
```

| Group | Tasks | Starts when |
| --- | --- | --- |
| G0 | 1 | W1 Task 2 merged |
| G1 | 2, 4, 9 | Task 1 merged |
| G2 | 3 (after 2), 5 ∥ 6 ∥ 7 (after 4), 10 (after 9), 11 (after 9) | as noted |
| G3 | 8 (after 3, 5, 6, 7); 12 ∥ 13 ∥ 14 (after 11; 14 also after 10) | as noted |
| G4 | 15 (after 12, 13, 14) | |
| G5 | 16 (after 8 and 15) | |
| G6 | 17 ∥ 18 ∥ 19 ∥ 20 ∥ 21 ∥ 22 | the release is live |

Tasks 4-7 don't import the core: they take the guarded fetch and `readPrevious` as injected functions, so they can run
alongside Tasks 2 and 3. Task 8 needs a core build with Tasks 2-3. Use a workspace link or a pre-release tarball, never
a publish.

---

### Task 1: Shared contract and recorded fixtures

**Files (plugin repo):**
- Modify: `docs/shared/connectors.md` (§4.1 of the appendix: sections 1, 2.8, 2.9-2.11, 3.1, 3.3, new 3.4, 4, new 4.2, 6, 7, 9)
- Modify: `docs/shared/template-format.md` (§4.2: section 12.2 additions and a first-release row)
- Create: `docs/shared/fixtures/connectors/s3/<case>/exchange.json` + `expected.json` (+ `object.bin`), `s3-sigv4/cases.json`, `graphql/<case>/…`, `graphql-documents.json`, `notion/<case>/…` (+ `previous.jsonl`), `notion-blocks/<case>.json` + `<case>.html`, `notion-properties.json`
- Modify: `docs/shared/fixtures/connectors/README.md` (created by W1 Task 2: the added exchange fields of §9.1, "hand-written and normative"), `docs/shared/fixtures/README.md` (rows for the new files)
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (`--check` also checks that every `exchange.json` parses and that every `notion-blocks/<case>.json` has its `.html`; the `media-cases.json` additions of §4.2 are generated in Task 3)
- Test: `packages/emdash/tests/unit/shared-fixtures.test.ts` (existing; runs `--check`)

**Interfaces:**
- Produces:
  - **Exchange layout** (`exchange.json`): W1's layout plus optional `requests[].headers` (lower-case names, exact values), `requests[].body` (compared as parsed JSON), `response.bodyFile`, top-level `previousFile` and `refresh: { ref, expected: { url, expiresAt } | null }`.
  - **Expected outputs:** `expected.jsonl` (API records), `expected.json` holding `{ "file": "<name>", "sha256": "…", "state": {…} }` for S3, `{ "error": "<code>", "messageIncludes": "<text>" }`, or `{ "unchanged": true, "state": {…} }`.
  - **The cases.**
    - `s3`: `single-key`, `glob-newest`, `glob-tie`, `list-paging`, `no-match`, `too-large-listed`, `unchanged`, `changed-etag`, `access-denied`, `signature-mismatch`, `clock-skew`, `no-such-bucket`, `wrong-region`, `aws-virtual-host`, `dotted-bucket-path-style`, `r2-path-style`, `session-token`, `special-chars-key`, `folder-markers-ignored`, `slow-down-retry`, `redirect-refused`, `buckets-picker`, `buckets-picker-denied`.
    - `graphql`: `no-paging`, `cursor-relay-edges`, `cursor-nodes`, `offset`, `offset-size-variable`, `union-keys`, `errors-array`, `partial-data-errors`, `data-null`, `request-error-400`, `auth-401`, `bearer-auth`, `header-auth`, `throttled-extension`, `rate-limited-429`, `server-error-retry`, `records-missing`, `records-not-objects`, `has-next-without-cursor`, `repeat-cursor`, `too-many-pages`, `not-graphql-body`, `redirect-refused`, `unchanged-hash`.
    - `notion`: `query-basic`, `query-paging`, `filter-properties-ids`, `all-property-types`, `people-null-name`, `relation-has-more`, `files-property`, `cover-and-icon`, `content-blocks`, `content-nested`, `content-paging`, `synced-block`, `synced-original-not-shared`, `content-off`, `archived-included`, `name-collision`, `dotted-name`, `result-limit`, `content-reuse`, `content-full-due`, `unchanged-signed-urls`, `rate-limited-retry-after`, `rate-limited-blocked`, `server-error-retry`, `unauthorized`, `no-read-capability`, `not-shared`, `validation-error`, `timeout-budget`, `picker-data-sources`, `refresh-block-file`, `refresh-property-file`, `refresh-gone`.
    - `notion-blocks`: one case per row of the §5.3 table, plus `rich-text-annotations`, `rich-text-links-schemes`, `list-grouping`, `numbered-start`, `empty-page`.

- [ ] **Step 1:** Write the contract text. Copy §5.3's block table and rich-text rules into `connectors.md` §3.4 word for word. Copy §3.4's refresh rules into `template-format.md` §12.2.
- [ ] **Step 2:** Write the S3 exchanges. For the signed requests, compute each `authorization` header once with a throwaway Node script (`node:crypto` HMAC, outside the repo) from fixed keys `AKIDEXAMPLE`/`wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY` and `now` `2026-12-01T12:00:00Z`. Put the AWS documentation's example vectors (<https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html>) first in `s3-sigv4/cases.json`, each with its source URL. Our own vectors follow.
- [ ] **Step 3:** Write the GraphQL exchanges and `graphql-documents.json`, with these documents: shorthand `{ a }`, named query, two queries, `mutation`, `subscription`, a fragment plus a query, a `# mutation` comment, `"mutation"` in a string, a block string, and an empty document.
- [ ] **Step 4:** Write the Notion exchanges from the reference pages cited in §5.3 (version `2026-12-01` shapes). Write `notion-blocks` HTML by hand, following §5.3 exactly. `content-reuse` gives a `previous.jsonl` with three pages, one of them changed: one block request, for that page only. `unchanged-signed-urls` gives the same pages with new signed URLs and expects `{ "unchanged": true }`.
- [ ] **Step 5:** Add the `--check` file checks to `shared-fixtures.mjs`. Run `node packages/emdash/scripts/shared-fixtures.mjs --check`. Expected: exit 0. Then delete one `notion-blocks/*.html`, run it again, and expect exit 1 naming the case. Revert.
- [ ] **Step 6:** Commit on branch `wave-3-contract`; PR "Add the Wave 3 integrations to the shared contract".

```bash
git add docs/shared/connectors.md docs/shared/template-format.md docs/shared/fixtures/connectors docs/shared/fixtures/README.md packages/emdash/scripts/shared-fixtures.mjs
git commit -m "Add the Wave 3 integrations to the shared contract"
```

---

### Task 2: EmDash core: extension points

**Files:**
- Modify: `packages/emdash/src/sources/provider.ts` (types below; `providerRegistry` checks `totalMs` and choices), `packages/emdash/src/sources/net.ts` (`extensionFetch`), `packages/emdash/src/plugin/sources.ts` (`providerContext` adds `fetch`; the fetch input adds `readPrevious`; `limits.totalMs` from the provider), `packages/emdash/src/index.ts` (exports)
- Modify (admin): `packages/emdash/src/admin/home/sources/ProviderFields.tsx` (static `options`, `allowOther`), `packages/emdash/src/engine/suggest.ts` and `packages/emdash/src/plugin/suggest.ts` (`hints.html`)
- Test: `packages/emdash/tests/unit/net.test.ts`, `tests/unit/source-provider.test.ts`, `tests/unit/sources.test.ts`, `tests/unit/suggest.test.ts`, `tests/admin/sources.test.tsx`

**Interfaces:**
- Consumes: W1 Task 5 (`ProviderChoices`, `PickerItem`), W1 Task 6 (`ProviderSuggest`, `SuggestOptions.hints`).
- Produces (exported from `@fluximporter/emdash`):

```ts
export interface ExtensionFetchInit { method: "GET" | "POST"; headers: Record<string, string>; body?: string | Uint8Array; signal?: AbortSignal }
export type ExtensionFetch = (url: string, init: ExtensionFetchInit) => Promise<Response>;
export function createExtensionFetch(): ExtensionFetch;          // allowPrivateNetwork() + defaultResolver()
// ProviderContext gains: fetch: ExtensionFetch
// ProviderFetchInput gains: readPrevious(): Promise<ReadableStream<Uint8Array> | null>
export const PROVIDER_TOTAL_MS_MAX = 270_000;
export interface RefreshInput { config: Readonly<Record<string, unknown>>; secrets: Record<string, string>; context: ProviderContext; refresh: string; now: () => number }
export interface RefreshedLink { url: string; expiresAt?: string }
// SourceProvider gains: totalMs?: number; refreshAttachment?(input: RefreshInput): Promise<RefreshedLink | null>
// ProviderChoices becomes: { route?: string; options?: readonly PickerItem[]; after?: readonly string[]; valueType?: "text" | "number"; allowOther?: boolean }  — exactly one of route/options; options 1-50 items
// ProviderSuggest gains: html?: readonly string[]
```

- In `sources/net.ts`: `export function extensionFetch(net: NetOptions): ExtensionFetch`. It calls `parseSourceUrl` and `checkAddresses`, then `net.fetch` with `redirect: "manual"`. It returns the response unbuffered, a `3xx` included, and refuses `opaqueredirect` or status 0 with `URL_BLOCKED`.

- [ ] **Step 1: Write the failing tests**

```ts
it("extension fetch refuses a name that resolves to a private address and never calls fetch", async () => {
  const fetchSpy = vi.fn();
  const f = extensionFetch({ resolver: async () => ["10.0.0.5"], allowPrivateNetwork: false, fetch: fetchSpy });
  await expect(f("https://minio.example/x", { method: "GET", headers: {} })).rejects.toMatchObject({ code: "URL_BLOCKED" });
  expect(fetchSpy).not.toHaveBeenCalled();
});
it("extension fetch refuses 169.254.169.254 and localhost literally", async () => { /* both URL_BLOCKED */ });
it("extension fetch allows a private address when allowPrivateNetwork is true", async () => { /* fetch called once */ });
it("extension fetch never follows a redirect and returns the 302", async () => { /* status 302, one call, redirect: "manual" passed */ });
it("readPrevious answers the previous staged bytes, and null without previous", async () => { /* … */ });
it("a provider's totalMs becomes limits.totalMs, and 270001 is refused at registration", () => { /* … */ });
it("refuses a choice field with both route and options", () => { /* throws naming the field */ });
it("writes format html and images import for a key listed in hints.html", () => {
  // sample key "_content", field "body" (portableText) → { type: "portableText", from: "_content", format: "html", images: "import", imageErrors: "drop" }
});
// admin
it("a static choice lists its options, and allowOther keeps a typed value as typed", async () => { /* … */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash exec vitest run tests/unit/net.test.ts tests/unit/source-provider.test.ts tests/unit/sources.test.ts tests/unit/suggest.test.ts tests/admin/sources.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement. `readPrevious` opens the staged upload through the same storage port as the job reader. The route context builds `context.fetch` from `services.sources.net`, so the integration's `allowPrivateNetwork` applies.
- [ ] **Step 4:** Run the tests, then the plugin DoD and `pnpm test:integration -- sources`. Expected: PASS. An existing URL-source test still passes unchanged, which proves the guard behaviour didn't move.
- [ ] **Step 5:** Commit on `extension-points-wave-3`; PR "Give source providers guarded HTTP, their previous output and their own time limit".

---

### Task 3: EmDash core: expiring attachments and refresh

**Files:**
- Modify: `packages/emdash/src/engine/media.ts` (`Attachment` keys, refresh in resolution), `packages/emdash/src/engine/portable-text.ts` and `engine/portable-text-images.ts` (`<img data-flux-attachment-*>`), `packages/emdash/src/plugin/services.ts` (a refresher built from the job's source provider)
- Create: `packages/emdash/src/engine/refresh.ts`
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (generate the §4.2 cases)
- Test: `packages/emdash/tests/unit/media.test.ts`, `tests/unit/media-resolve.test.ts`, `tests/unit/portable-text-images.test.ts`, `tests/unit/refresh.test.ts` (new)

**Interfaces:**
- Consumes: Task 2 (`RefreshInput`, `RefreshedLink`, `SourceProvider.refreshAttachment`); W1 Task 4 (`Attachment`, `attachmentOf`, `attachmentMapKey`, `MediaRequest.key`).
- Produces:

```ts
// engine/media.ts — Attachment gains expiresAt?: string; refresh?: string (1-500); MediaRequest gains expiresAt?: string; refresh?: string
export const REFRESH_LEAD_MS = 300_000;
export const REFRESH_STATUSES: readonly number[] = [400, 401, 403, 404, 410];
// engine/refresh.ts
export const MAX_REFRESHES_PER_JOB = 1000;
export interface AttachmentRefresher { refresh(ref: string): Promise<RefreshedLink | null> }
export function cachedRefresher(call: (ref: string) => Promise<RefreshedLink | null>, max?: number): AttachmentRefresher; // one call per ref, null past max
// PortableTextImage gains key?: string; refresh?: string; expiresAt?: string
```

- [ ] **Step 1: Write the failing tests**

```ts
it("an expired attachment is refreshed once, then downloaded", async () => {
  // request { key: a<sha(id)>, url: old, expiresAt: now-1s, refresh: "block:b1" }; refresher → { url: fresh }
  // fetch called once with fresh; refresher called once
});
it("a 403 on download refreshes once and retries", async () => { /* old → 403, fresh → 200; second 403 → expired-link message */ });
it("without a refresher the expired-link message stays as Wave 1 wrote it", async () => { /* … */ });
it("caches refreshes by ref and stops after MAX_REFRESHES_PER_JOB", async () => { /* 1001st → null, no call */ });
it("an HTML image with an attachment id is keyed by it and refreshed", () => {
  // <img src="https://x/a.png?sig=1" data-flux-attachment-id="notion:b:…" data-flux-attachment-ref="block:b1">
  // → image key attachmentMapKey("notion:b:…"), refresh "block:b1", and no data-flux attribute in the output
});
it("a known attachment id is reused without refresh or download", async () => { /* media map hit */ });
```

- [ ] **Step 2:** Run the four test files. Expected: FAIL.
- [ ] **Step 3:** Implement as §3.4. The refresher comes from the job's source row: `services.ts` builds it from `providers.get(row.kind)?.refreshAttachment` with the row's config, secrets and context. An upload job gets none. A refresh that would start with less than `MEDIA_MIN_LEFT_MS` left throws `MediaDeferred`.
- [ ] **Step 4:** Regenerate the fixtures, then run the tests, `--check`, the DoD and `pnpm test:integration -- media`. Expected: PASS. `media-cases.json` gains only the new cases (`git diff --stat`).
- [ ] **Step 5:** Commit on `attachment-refresh`; PR "Refresh expired attachment links during an import".

---

### Task 4: Pro connectors: the Wave 3 base

**Files (Pro repo):**
- Modify: `packages/connectors/src/config.ts`:
  - `ConnectorKind` gains `"s3" | "graphql" | "notion"`;
  - `SECRET_NAMES` gains `secretAccessKey` and `sessionToken`;
  - `ConnectorFetchInput` gains `guardedFetch?: GuardedFetch` and `readPrevious?: () => Promise<ReadableStream<Uint8Array> | null>`;
  - `Connector` gains `totalMs?: number` and `refreshAttachment?(input: ConnectorRefreshInput): Promise<{ url: string; expiresAt?: string } | null>`.
- Modify: `packages/connectors/src/errors.ts` (`TOO_MANY_PAGES`).
- Create: `packages/connectors/src/api/open.ts`, `src/api/sigv4.ts`.
- Modify: `packages/connectors/test/unit/replay.ts` (the §9.1 fields), `scripts/sync-shared.mjs` (copies the new fixture folders), `test/fixtures/shared/` (the copy and `SOURCE`).
- Test: `packages/connectors/test/unit/open.test.ts`, `test/unit/sigv4.test.ts`, `test/unit/api-entry.test.ts` (existing: still no `node:` import).

**Interfaces:**
- Consumes: W1 Task 8 (`ApiRequest`, `ApiClient`, `ApiDeadline`, `replay`).
- Produces:

```ts
// config.ts
export type GuardedFetch = (url: string, init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string | Uint8Array; signal?: AbortSignal }) => Promise<Response>;
export interface ConnectorRefreshInput { config: Record<string, unknown>; secrets: Record<string, string>; refresh: string; now: () => number; fetch?: typeof fetch }
// api/open.ts
export interface OpenResponse { status: number; headers: Headers; body: ReadableStream<Uint8Array> | null }
export interface OpenClient extends ApiClient { stream(req: ApiRequest): Promise<OpenResponse> }
export function openClient(opts: { fetch: GuardedFetch; deadline: ApiDeadline; secrets: Record<string, string> }): OpenClient;
// a guard rejection (an error with code URL_BLOCKED or FETCH_FAILED) → ConnectorError("CONNECT_FAILED", <its message>); 15 s to headers per request
// api/sigv4.ts
export const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
export function uriEncode(text: string, keepSlash: boolean): string;
export interface SigV4Input { method: "GET"; url: URL; headers: Record<string, string>; accessKeyId: string; secretAccessKey: string; sessionToken?: string; region: string; nowMs: number }
export function signV4(input: SigV4Input): Promise<{ headers: Record<string, string>; canonicalRequest: string; stringToSign: string }>;
```

- `replay(caseDir)` gains: `headers` and `body` checks, `bodyFile`, `input.readPrevious` from `previousFile`, `input.guardedFetch` (the replay fetch), and `refreshCase()` for the `refresh` block.

- [ ] **Step 1: Write the failing tests**

```ts
for (const v of sigv4Cases) it(`signs ${v.name} exactly`, async () => {
  const out = await signV4(v.input);
  expect(out.canonicalRequest).toBe(v.canonicalRequest);
  expect(out.stringToSign).toBe(v.stringToSign);
  expect(out.headers.authorization).toBe(v.authorization);
});
it("encodes a space as %20, keeps / in the key and encodes it in the query", () => {
  expect(uriEncode("a b/ü+%.txt", true)).toBe("a%20b/%C3%BC%2B%25.txt");
  expect(uriEncode("a/b", false)).toBe("a%2Fb");
});
it("a guard refusal is CONNECT_FAILED with the guard's message", async () => { /* fetch rejects { code: "URL_BLOCKED", message: "The address 10.0.0.5 is not public" } */ });
it("openClient streams a body without buffering it", async () => { /* body is the same ReadableStream */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/connectors test`. Expected: FAIL.
- [ ] **Step 3:** Implement with `crypto.subtle` only (`digest("SHA-256")`, `importKey("raw", …, { name: "HMAC", hash: "SHA-256" })`, `sign`). Signed headers are sorted lower-case; values are trimmed, with runs of spaces collapsed.
- [ ] **Step 4:** Run `node scripts/sync-shared.mjs /home/dan/Code/misc/emdash-fluximporter`, the tests and the DoD. Expected: PASS, every `s3-sigv4` vector included.
- [ ] **Step 5:** Commit on `connectors-wave-3-base`; PR "Add SigV4 signing and an HTTP client for user-entered hosts".

---

### Task 5: Pro connectors: S3 and R2

**Files:**
- Create: `packages/connectors/src/api/s3.ts`, `packages/connectors/test/servers/api/compose.yaml`, `test/servers/api/seed.sh` (bucket and uploads through MinIO's `mc`, keys including `exports/products 2026.csv`, 1,050 keys under `many/`)
- Modify: `packages/connectors/src/api/index.ts`, `src/index.ts`, `packages/connectors/package.json` (scripts `servers:api:up`, `servers:api:down`, `test:docker:api`)
- Test: `packages/connectors/test/unit/s3.test.ts`, `test/docker/s3.test.ts`

**Interfaces:**
- Consumes: Task 4 (`openClient`, `signV4`, `uriEncode`, `GuardedFetch`, `replay`); the existing `splitPath`, `globMatcher`, `pickNewest`, `isUnchanged` (extended to compare `etag`) and `tooLarge`.
- Produces:

```ts
export const s3: Connector;                                                  // kind "s3"
export function s3ObjectUrl(config: S3Config, key: string): URL;            // §5.1 addressing
export function globLiteralStart(pattern: string): string;                  // text before the first * ? [ \
export function listBuckets(input: { config: Record<string, unknown>; secrets: Record<string, string>; fetch: GuardedFetch; now: () => number }): Promise<PickerAnswer>;
export interface S3Config { endpoint?: string; region: string; bucket: string; path: string; addressing: "auto" | "path" | "virtual"; accessKeyId: string }
```

- `state` is `{ path, size, mtime, etag }`. `secretProblem` requires `secretAccessKey`, allows `sessionToken`, and refuses any other secret.

- [ ] **Step 1: Write the failing tests**

```ts
for (const name of s3Cases) it(`replays s3/${name}`, async () => {
  const r = replay(`s3/${name}`);
  const out = await run(s3, r.input);
  expect(r.requests()).toEqual(r.expectedRequests);   // method, host, path, query, signed headers
  expect(out).toEqual(r.expected);
});
it("uses path style for a dotted bucket on AWS and virtual-host style otherwise", () => {
  expect(s3ObjectUrl({ region: "eu-west-1", bucket: "a.b", path: "k", addressing: "auto", accessKeyId: "x" }, "k").href)
    .toBe("https://s3.eu-west-1.amazonaws.com/a.b/k");
  expect(s3ObjectUrl({ region: "eu-west-1", bucket: "ab", path: "k", addressing: "auto", accessKeyId: "x" }, "k").href)
    .toBe("https://ab.s3.eu-west-1.amazonaws.com/k");
});
it("narrows the listing prefix with the glob's literal start", () => { expect(globLiteralStart("products-*.csv")).toBe("products-"); });
it("refuses an endpoint with a path or user info as BAD_CONFIG", () => { /* … */ });
// docker (MinIO on 127.0.0.1:9400, plain fetch injected as guardedFetch)
it("picks the newest match and stages it byte for byte", async () => { /* … */ });
it("reads a key with a space", async () => { /* exports/products 2026.csv */ });
it("pages a listing of 1,050 keys", async () => { /* many/*.csv → newest */ });
it("answers unchanged on a second fetch with the first fetch's state", async () => { /* … */ });
it("gives AUTH_FAILED for a wrong secret and NOT_FOUND for a missing bucket", async () => { /* … */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/connectors test`. Expected: FAIL.
- [ ] **Step 3:** Implement as §5.1. Parse XML with a small streaming reader over `ListBucketResult` (no DOM, no DTD), so the module stays Node-free. Pin MinIO by digest in `compose.yaml`, bound to `127.0.0.1:9400`, with made-up credentials.
- [ ] **Step 4:** Run the tests, `pnpm --filter @fluximporter/connectors test:docker:api` and the DoD. Expected: PASS, all 23 S3 fixtures and every Docker test.
- [ ] **Step 5:** Commit on `s3-connector`; PR "Add the S3 and R2 file connector".

---

### Task 6: Pro connectors: GraphQL

**Files:**
- Create: `packages/connectors/src/api/graphql.ts`, `src/api/graphql-document.ts`, `packages/connectors/test/servers/graphql/server.mjs`, `test/servers/graphql/global-setup.ts`
- Modify: `packages/connectors/src/api/index.ts`, `src/index.ts`, `packages/connectors/package.json` (devDependencies `graphql`, `graphql-http`, pinned), `vitest` config for `test/docker` (`globalSetup`)
- Test: `packages/connectors/test/unit/graphql.test.ts`, `test/unit/graphql-document.test.ts`, `test/docker/graphql.test.ts`

**Interfaces:**
- Consumes: Task 4 (`openClient`, `GuardedFetch`, `replay`); W1 Task 8 (`jsonlRecords`).
- Produces:

```ts
export const graphql: Connector;                                                         // kind "graphql"
export function operationsOf(document: string): { kind: "query" | "mutation" | "subscription"; name: string | null }[]; // BAD_CONFIG on an unterminated string or block string
export function recordsAt(data: unknown, path: string): Record<string, unknown>[];      // §5.2 "Records"; QUERY_FAILED otherwise
export function unionRecords(records: readonly Record<string, unknown>[]): Record<string, unknown>[]; // every key, first-appearance order, null fill
export function defaultPageInfoPath(records: string): string;                           // "products.edges" → "products.pageInfo"
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const c of documentCases) it(`reads the operations of ${c.name}`, () => {
  if (c.accepted) expect(operationsOf(c.document)).toEqual(c.operations);
  else expect(() => graphql.parseConfig({ url: "https://api.example/graphql", query: c.document, records: "a" })).toThrow(/Flux only reads|no operation/);
});
for (const name of graphqlCases) it(`replays graphql/${name}`, async () => { /* as Task 5 */ });
it("never sends the cursor variable on the first request and refuses it in variables", () => { /* BAD_CONFIG */ });
it("refuses partial data with errors as QUERY_FAILED naming the first error and the count", async () => {
  // { data: { products: … }, errors: [{ message: "Price unavailable", path: ["products", 3, "price"] }, { message: "x" }] }
  // → QUERY_FAILED, message includes "Price unavailable" and "1 more"
});
// docker: the local reference server
it("pages a Relay connection over three pages", async () => { /* 25 products, first: 10 */ });
it("pages by offset until an empty page", async () => { /* … */ });
it("gives AUTH_FAILED without the bearer token", async () => { /* … */ });
it("waits out THROTTLED and then succeeds", async () => { /* … */ });
```

- [ ] **Step 2:** Run the unit tests. Expected: FAIL.
- [ ] **Step 3:** Implement as §5.2. The lexer handles `#` comments, `"…"` strings with escapes and `"""…"""` block strings, and counts top-level `{` depth. The server uses `graphql-http`'s `createHandler` on `node:http`, with `listen(0)`. `global-setup.ts` exports its URL to the tests via `provide`.
- [ ] **Step 4:** Run the tests, `test:docker:api` (which runs the GraphQL tests too) and the DoD. Expected: PASS, all 24 GraphQL fixtures.
- [ ] **Step 5:** Commit on `graphql-connector`; PR "Add the GraphQL connector".

---

### Task 7: Pro connectors: Notion

**Files:**
- Create: `packages/connectors/src/api/notion/client.ts` (requests, pacing, retries), `notion/properties.ts`, `notion/blocks.ts` (blocks to HTML), `notion/content.ts` (reuse and the full refresh), `notion/connector.ts`, `notion/refresh.ts`, `notion/index.ts`
- Modify: `packages/connectors/src/api/index.ts`, `src/index.ts`
- Test: `packages/connectors/test/unit/notion.test.ts`, `test/unit/notion-blocks.test.ts`, `test/unit/notion-properties.test.ts`

**Interfaces:**
- Consumes: W1 Task 8 (`apiClient` with `hosts: ["api.notion.com"]`, `jsonlRecords`); Task 4 (`replay`, `ConnectorRefreshInput`, `readPrevious`).
- Produces:

```ts
export const NOTION_VERSION = "2026-12-01";
export const NOTION_HOSTS = ["api.notion.com"] as const;
export const NOTION_MIN_GAP_MS = 350;
export const NOTION_TOTAL_MS = 240_000;
export const FULL_CONTENT_EVERY_MS = 86_400_000;
export const notion: Connector;                                   // kind "notion", totalMs NOTION_TOTAL_MS, refreshAttachment
export function propertyValue(type: string, value: unknown, ctx: { pageId: string; propertyId: string }): unknown; // §5.3 table
export function blocksToHtml(blocks: readonly NotionBlock[]): string;                                            // §5.3 block table
export interface NotionBlock { id: string; type: string; last_edited_time: string; has_children: boolean; children?: NotionBlock[]; [type: string]: unknown }
export function stableHash(records: readonly Record<string, unknown>[]): Promise<string>;                        // §5.3 step 4
export function listDataSources(input: { secrets: Record<string, string>; fetch?: typeof fetch; now: () => number }): Promise<PickerAnswer>;
```

- `state` is `{ dataSource, content, archived, startedAt, fullAt, stableHash }`. `secretProblem` requires `token`.

- [ ] **Step 1: Write the failing tests**

```ts
for (const c of blockCases) it(`maps notion-blocks/${c.name}`, () => { expect(blocksToHtml(c.blocks)).toBe(c.html); });
for (const c of propertyCases) it(`converts a ${c.type} property`, () => { expect(propertyValue(c.type, c.value, c.ctx)).toEqual(c.output); });
for (const name of notionCases) it(`replays notion/${name}`, async () => { /* as Task 5, refresh cases via refreshCase() */ });
it("sends Notion-Version 2026-12-01 and one filter_properties per property ID, never double-encoded", async () => {
  // schema id "%3AUPp" → query has filter_properties=%3AUPp
});
it("keeps at least 350 ms between requests", async () => { /* fake clock timestamps */ });
it("reuses content for unchanged pages and fetches it for the changed one", async () => { /* content-reuse: one children request */ });
it("unchanged when only signed URLs differ", async () => { /* unchanged-signed-urls → { unchanged: true } */ });
it("reports how far content got when the 240 s run out", async () => { /* TIMEOUT, "content of 412 of 950 pages" */ });
it("never writes raw HTML or a javascript: link", () => { /* rich text href "javascript:alert(1)" → text only */ });
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as §5.3. `content.ts` reads `readPrevious()` with the JSON Lines splitter that `jsonl.ts` already has, keeping only `_id`, `_lastEditedTime` and `_content` per line. Attachment IDs use `crypto.subtle.digest`. `refresh.ts` parses the three reference forms; any other form answers `null`.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, all 33 Notion fixtures and every block case.
- [ ] **Step 5:** Commit on `notion-connector`; PR "Add the Notion connector".

---

### Task 8: EmDash Pro: wire the connectors, pickers and refresh

**Files:**
- Modify: `packages/emdash-pro/src/index.ts`, `src/index.workerd.ts` (the three connectors in `apiConnectors`), `src/forms.ts` (forms for `s3`, `graphql` and `notion`: static choices, `allowOther`, `format: "jsonl"` for GraphQL and Notion, Notion's `suggest`, the help text of §5), `src/providers.ts` (pass `context.fetch` as `guardedFetch`, `readPrevious`, `totalMs`, `refreshAttachment` behind the gate), `src/pickers.ts` (two routes), `src/extensions.ts`
- Modify: `packages/emdash-pro/package.json` (keywords `s3`, `r2`, `graphql`, `notion`), `README.md` ("Outbound hosts", §6), `CHANGELOG.md`
- Test: `packages/emdash-pro/test/providers.test.ts`, `test/pickers.test.ts`, `test/forms.test.ts`, `test/index.test.ts`

**Interfaces:**
- Consumes: Task 2 (`ProviderContext.fetch`, `readPrevious`, `totalMs`, `refreshAttachment`, `createExtensionFetch`, static choices); Task 3 (the refresh path); Tasks 5-7 (`s3`, `graphql`, `notion`, `listBuckets`, `listDataSources`); W1 Task 11 (`pickerRoutes`, the gate).
- Produces: `pickerRoutes(gate)` gains `pro/s3/buckets` and `pro/notion/data-sources`. Each uses `readPickerInput` and `createExtensionFetch()`, and asks the gate first.

- [ ] **Step 1: Write the failing tests**

```ts
it("the Workers entry registers s3, graphql and notion", () => { /* kinds */ });
it("passes the core's guarded fetch to s3 and graphql, never globalThis.fetch", async () => { /* spy */ });
it("notion's provider declares totalMs 240000", () => { /* … */ });
it("refreshAttachment asks the licence gate first", async () => { /* gate refuses → throws NOT_ACTIVATED, no request */ });
it("pro/s3/buckets answers the denied notice for a key without ListBuckets", async () => { /* replay buckets-picker-denied */ });
it("pro/notion/data-sources lists the shared data sources", async () => { /* replay picker-data-sources */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL.
- [ ] **Step 3:** Implement against the local core build.
- [ ] **Step 4:** Run the Pro DoD. Then, in the plugin repo with this build linked into `sites/dev-cf`, run `pnpm test:cf`. It must show the three kinds in `sources/kinds`, and a GraphQL fetch from the Workers dev site against the local server must pass. On Workers dev, `allowPrivateNetwork` covers the local server. Expected: PASS.
- [ ] **Step 5:** Commit on `emdash-pro-wave-3`; PR "Offer S3, GraphQL and Notion sources in Flux Importer Pro for EmDash".

---

### Task 9: WordPress free: extension points

**Files (WordPress free repo):**
- Create: `src/Sources/Url/GuardedHttp.php`, `src/Sources/Provider/DeclaresLimits.php`, `src/Sources/Provider/RefreshesAttachments.php`
- Modify: `src/Sources/Url/WpHttpTransport.php` (`request()` with a method and body; `get()` delegates), `src/Sources/Url/HttpTransport.php` (`request()`), `src/Sources/Provider/FetchStepInput.php` (`previousFile()`), `src/Sources/Provider/FetchRunner.php` (sets it; `totalSeconds` from `DeclaresLimits`), `src/Sources/Provider/ProviderForm.php` (`options`, `allowOther`, `suggest.html`), `assets/admin/js/imports/home/sources/ProviderFields.jsx`, `src/Ai/FieldMappingSuggester.php`
- Test: `tests/Unit/Sources/Url/GuardedHttpTest.php`, `tests/Unit/Sources/Provider/FetchRunnerTest.php`, `tests/Unit/Sources/Provider/ProviderFormTest.php`, `tests/Unit/Ai/FieldMappingSuggesterTest.php`, `assets/admin/js/imports/home/sources/__tests__/ProviderFields.test.jsx`

**Interfaces:**
- Consumes: W1 Task 13 (choice fields, `PickerInput`).
- Produces:
  - `GuardedHttp::forSite(): self`;
  - `GuardedHttp::request(string $method, string $url, array $headers, ?string $body, float $headersDeadline, float $deadline, Closure $onHead, Closure $onBody): TransportResult` (§3.1);
  - `FetchStepInput::previousFile(): ?string`;
  - `interface DeclaresLimits { public function totalSeconds(): int; }` (120 to 270);
  - `interface RefreshesAttachments { public function refreshAttachment(array $config, array $secrets, string $refresh): ?array; }` (returns `['url' => string, 'expiresAt' => ?string]` or null).

- [ ] **Step 1: Write the failing tests**:
  - "a name that resolves to a private address is refused before the transport is called";
  - "169.254.169.254 is refused";
  - "a redirect is returned, not followed";
  - "POST sends the body with the pinned address";
  - "previousFile is the staged file's path, and null without previous";
  - "a provider's totalSeconds sets the limit and 271 is refused";
  - "a static choice lists its options";
  - "html keys get format html with images imported".
- [ ] **Step 2:** Run `composer test && npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. `GuardedHttp` checks with `UrlGuard::forSite()` and calls `WpHttpTransport::request()` with the resolved target.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS. The existing URL-source tests pass unchanged.
- [ ] **Step 5:** Commit on `extension-points-wave-3`; PR "Give source providers guarded HTTP, their previous output and their own time limit".

---

### Task 10: WordPress free: expiring attachments and refresh

**Files:**
- Create: `src/Media/AttachmentRefresher.php`
- Modify: `src/Media/Attachment.php` (W1: `expiresAt`, `refresh`), `src/Media/HtmlImages.php` (read and strip `data-flux-attachment-*`; key by attachment), `src/Media/RecordMedia.php` and `src/Media/MediaImporter.php` (refresh before or after a refused download; a refresh that can't start with `MIN_LEFT_SECONDS` left throws `MediaDeferred`), `tests/Fixtures/shared/` (copy and `SOURCE`)
- Test: W1 Task 12's `media-cases.json` test (picks up the new cases), `tests/Unit/Media/AttachmentRefresherTest.php`, `tests/WordPress/Media/AttachmentRefreshTest.php`, `tests/WordPress/Media/HtmlImagesTest.php`

**Interfaces:**
- Consumes: Task 9 (`RefreshesAttachments`); W1 Task 12 (`Attachment::of`, meta `_flux_importer_media_key`).
- Produces: `AttachmentRefresher::forJob(?SourceProviderInterface $provider, array $config, array $secrets): self`, `refresh(string $ref): ?array`, `MAX = 1000`, `LEAD_SECONDS = 300`, `STATUSES = [400, 401, 403, 404, 410]`.

- [ ] **Step 1: Write the failing tests**: the WordPress twins of Task 3's tests, plus "post_content keeps no data-flux attribute after import".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §3.4. A refresh that wouldn't fit in the step budget defers the record, as a download does.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `attachment-refresh`; PR "Refresh expired attachment links during an import".

---

### Task 11: WordPress Pro: the Wave 3 base

**Files (WordPress Pro repo):**
- Create: `src/Connectors/Api/OpenHttp.php` (over `GuardedHttp`, with W1's deadline and quoting rules), `src/Connectors/S3/SigV4.php`
- Modify: W1 Task 15's exchange replay over `tests/Support/FakeTransport.php` (the §9.1 fields), `tests/Fixtures/shared/` (connectors copy and `SOURCE`)
- Test: `tests/Unit/Connectors/Api/OpenHttpTest.php`, `tests/Unit/Connectors/S3/SigV4Test.php`

**Interfaces:**
- Consumes: Task 9 (`GuardedHttp`); W1 Task 15 (`Connectors/Api/*`).
- Produces: `OpenHttp::send(string $method, string $url, array $headers, ?string $body, ApiDeadline $d): ApiResponse`; `OpenHttp::stream(...)` writing to a file handle; `SigV4::sign(array $input): array{headers: array<string,string>, canonicalRequest: string, stringToSign: string}`; `SigV4::uriEncode(string $s, bool $keepSlash): string`.

- [ ] **Step 1: Write the failing tests**: every `s3-sigv4` vector, byte for byte; "a guard refusal is CONNECT_FAILED with the guard's message".
- [ ] **Step 2:** Run `composer test`. Expected: FAIL.
- [ ] **Step 3:** Implement with `hash_hmac('sha256', …, true)` and `rawurlencode` semantics, corrected to the §7 rules (`~` unescaped, space `%20`).
- [ ] **Step 4:** Run the WordPress DoD locally (CI is off). Expected: PASS.
- [ ] **Step 5:** Commit on `wave-3-base`; PR "Add SigV4 signing and an HTTP client for user-entered hosts".

---

### Task 12: WordPress Pro: S3 and R2

**Files:**
- Create: `src/Connectors/S3/S3Client.php`, `S3Listing.php` (XMLReader, `LIBXML_NONET`), `S3Provider.php`, `S3Step.php`, `S3Pickers.php`
- Test: `tests/Unit/Connectors/S3/S3ProviderTest.php` (every S3 fixture, in steps of a 5 s budget), `tests/Integration/S3MinioTest.php` (skips without `FLUX_TEST_S3_ENDPOINT`)

**Interfaces:**
- Consumes: Task 11 (`OpenHttp`, `SigV4`); Wave 1's FTP `Glob`/`RemoteFiles` newest-match rules (WordPress Pro `src/Connectors/Ftp/Glob.php`, `RemoteFiles.php`).
- Produces: `S3Provider` (kind `s3`, `DescribesForm`); REST `flux-importer-pro/v1/s3/buckets`.

- [ ] **Step 1: Write the failing tests**:
  - each fixture through steps;
  - "a download resumes with Range and If-Match after a step boundary";
  - "a 412 restarts the download once";
  - "a dotted bucket uses path style";
  - against MinIO: "picks the newest match", "reads a key with a space", "unchanged on the second fetch".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §5.1 and §8.
- [ ] **Step 4:** Start MinIO with the Pro repo's `pnpm --filter @fluximporter/connectors servers:api:up`. Run the WordPress DoD with `FLUX_TEST_S3_ENDPOINT=http://<docker bridge gateway>:9400`, then stop MinIO. Expected: PASS.
- [ ] **Step 5:** Commit on `s3-connector`; PR "Add the S3 and R2 file connector".

---

### Task 13: WordPress Pro: GraphQL

**Files:**
- Create: `src/Connectors/GraphQl/GraphQlDocument.php`, `GraphQlClient.php`, `GraphQlProvider.php`, `GraphQlStep.php`
- Test: `tests/Unit/Connectors/GraphQl/GraphQlDocumentTest.php` (`graphql-documents.json`), `tests/Unit/Connectors/GraphQl/GraphQlProviderTest.php` (every GraphQL fixture, in steps), `tests/Integration/GraphQlServerTest.php` (skips without `FLUX_TEST_GRAPHQL_URL`)

**Interfaces:**
- Consumes: Task 11 (`OpenHttp`); W1 Task 15 (`JsonlWriter`, `Backoff`).
- Produces: `GraphQlProvider` (kind `graphql`); `GraphQlDocument::operations(string $doc): list<array{kind: string, name: ?string}>`.

- [ ] **Step 1: Write the failing tests**: each fixture; "the page variables and records written survive a step boundary"; "a THROTTLED wait crosses steps through retryAt".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §5.2. The records written so far go to the part file. The key order (first appearance) lives in the cursor, and the null fill runs in the last step, which rewrites the part file once.
- [ ] **Step 4:** Run the WordPress DoD, with the Pro repo's GraphQL server started by `node packages/connectors/test/servers/graphql/server.mjs --port 0`, which prints its URL into `FLUX_TEST_GRAPHQL_URL`. Expected: PASS.
- [ ] **Step 5:** Commit on `graphql-connector`; PR "Add the GraphQL connector".

---

### Task 14: WordPress Pro: Notion

**Files:**
- Create: `src/Connectors/Notion/NotionClient.php`, `NotionProperties.php`, `NotionBlocks.php`, `NotionContent.php`, `NotionProvider.php` (implements `DeclaresLimits`, `RefreshesAttachments`), `NotionStep.php`, `NotionPickers.php`
- Test: `tests/Unit/Connectors/Notion/NotionBlocksTest.php`, `NotionPropertiesTest.php`, `NotionProviderTest.php` (every Notion fixture, in steps)

**Interfaces:**
- Consumes: W1 Task 15 (`ApiHttp` with `HostGuard` for `api.notion.com`, `JsonlWriter`); Task 9 (`previousFile`, `DeclaresLimits`, `RefreshesAttachments`); Task 10 (the refresh path).
- Produces: `NotionProvider` (kind `notion`, `totalSeconds()` 240); REST `flux-importer-pro/v1/notion/data-sources`; `NotionBlocks::toHtml(array $blocks): string`; `NotionClient::VERSION = '2026-12-01'`.

- [ ] **Step 1: Write the failing tests**:
  - every `notion-blocks` case, byte-equal to its `.html`;
  - every property case;
  - every exchange, in steps;
  - "unchanged when only signed URLs differ";
  - "the content queue and the block stack survive a step boundary";
  - "a 429 wait crosses steps through retryAt";
  - "refreshAttachment asks the licence gate first".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §5.3 and §8.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `notion-connector`; PR "Add the Notion connector".

---

### Task 15: WordPress Pro: registration, version gate and notices

**Files:**
- Modify: `src/Plugin.php` (register the three providers and two picker routes behind the gate; `freePluginIsCurrent` and `oldFreePluginNotice()` gain the `GuardedHttp`, `DeclaresLimits` and `RefreshesAttachments` checks), the readme's "Outbound hosts" and FAQ sections
- Test: `tests/Unit/PluginTest.php`, `tests/Integration/Wave3ProvidersTest.php`

**Interfaces:**
- Consumes: Tasks 12-14.
- Produces: the gate rule "S3, GraphQL and Notion only with a free plugin that has `GuardedHttp`, `DeclaresLimits` and `RefreshesAttachments`".

- [ ] **Step 1: Write the failing tests**: "adds no Wave 3 provider to an older free plugin, and the notice names the update"; "the picker routes need manage_options and the REST nonce"; "sources/kinds lists s3, graphql and notion with their forms".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD locally. Expected: PASS.
- [ ] **Step 5:** Commit on `wave-3-providers`; PR "Offer S3, GraphQL and Notion sources in Flux Importer Pro for WordPress".

---

### Task 16: Release prep

**Files:**
- Plugin repo: `packages/emdash/package.json`, `src/meta.ts`, `tests/unit/definition.test.ts` → the next minor; `docs/shared/template-format.md` and `connectors.md` first-release rows.
- Pro repo: `packages/emdash-pro/package.json` (version, core pin), `CHANGELOG.md`, the tarball under `releases/`.
- WordPress free: `fluximporter.php`, `readme.txt` → the next minor.
- WordPress Pro: `flux-importer-pro.php`, changelog → the next minor; `MIN_FREE_VERSION` unchanged (Task 15's feature checks gate the new parts).
- Site:
  - docs pages `src/content/docs/emdash/pro/s3.md`, `emdash/pro/graphql.md`, `emdash/pro/notion.md` and their twins under `wordpress/pro/`;
  - each page covers auth, the fields, paging, incremental runs, limits (Notion's 240 s and its request arithmetic; the Workers Paid subrequest note), the outbound hosts (EmDash), errors and what each error asks the user to do;
  - `emdash/reference/template-format.md` (attachment `expiresAt`/`refresh`, `<img>` attributes);
  - `src/data/integrations.ts` flips S3/R2, GraphQL and Notion to `Available` at release.

**Interfaces:**
- Consumes: every earlier task merged.

- [ ] **Step 1:** Run the shared-fixture parity check from one plugin commit:
  - `node packages/emdash/scripts/shared-fixtures.mjs --check`;
  - WordPress free `composer test` with `tests/Fixtures/shared/SOURCE` equal to that commit;
  - Pro `pnpm test` and WordPress Pro `composer test`, with their `SOURCE` equal to it.

  Expected: all PASS. Any failure holds back both platforms.
- [ ] **Step 2:** Run every repo's DoD, plus `pnpm test:integration`, `pnpm test:cf` and Pro `test:docker:api`. Then walk through each platform by hand:
  - an S3 import from MinIO;
  - a GraphQL import from the local server;
  - a Notion source replayed through a dev-only recorded transport (`FLUX_NOTION_REPLAY=<case dir>`, development builds only);
  - a re-run of each, showing `unchanged`.
- [ ] **Step 3:** Open the version and docs PRs: "Release <version>" on the plugin and both WordPress repos, "Release Flux Importer Pro <version> for EmDash", and "Document the Wave 3 integrations" on the site. Merge the docs PR only when the release is live.
- [ ] **Step 4:** Ask the owner for the go on each publish and tag, and publish nothing without it. After the go: the core tag (npm via `release.yml`), the Pro release, both WordPress releases, then the site's `sync-version.yml`.

---

### Tasks 17-22: Articles (gated: start only when the Wave 3 release is live)

Each article is its own task and PR on the site repo, and all six can run in parallel. Each follows the same steps:

- [ ] **Step 1:** Run the keyword check (`.superpowers/sdd/articles/2026-12-09-site-articles-design.md`). It picks the title, slug and angle, not whether the page exists.
- [ ] **Step 2:** Capture from a real import with the owner's account. Take screenshots at 1280 wide in the existing style. Record two or three animations (connecting, mapping, the run result) with W1 Task 19's `tools/animations`, each at most 1,048,576 bytes, with a poster.
- [ ] **Step 3:** Write it per the guides design:
  - say first what the free plugin already does (§10 "Free first"), then show what Pro adds;
  - a `GuideCTA placement="top" integration="<slug>"` and an end `GuideCTA`;
  - links to the docs page, `/pricing/` and the other platform's article.
- [ ] **Step 4:** Run the site DoD, and check the page's weight against an existing guide (only lazy media added). The PR is named in the table. The owner requests indexing in Search Console after deploy.

| Task | File under `src/content/docs/guides/` | Assets | Account | PR |
| --- | --- | --- | --- | --- |
| 17 | `import-files-from-s3-r2-into-emdash.mdx` | `src/assets/guides/import-files-from-s3-r2-into-emdash/` | the owner's R2 bucket and token | "Add the S3 and R2 guide for EmDash" |
| 18 | `import-files-from-s3-r2-into-wordpress.mdx` | `src/assets/guides/import-files-from-s3-r2-into-wordpress/` | the same | "Add the S3 and R2 guide for WordPress" |
| 19 | `import-graphql-api-into-emdash.mdx` | `src/assets/guides/import-graphql-api-into-emdash/` | none (`https://mock.shop/api`) | "Add the GraphQL guide for EmDash" |
| 20 | `import-graphql-api-into-wordpress.mdx` | `src/assets/guides/import-graphql-api-into-wordpress/` | none | "Add the GraphQL guide for WordPress" |
| 21 | `import-notion-database-into-emdash.mdx` | `src/assets/guides/import-notion-database-into-emdash/` | the owner's Notion workspace and connection token | "Add the Notion guide for EmDash" |
| 22 | `import-notion-database-into-wordpress.mdx` | `src/assets/guides/import-notion-database-into-wordpress/` | the same | "Add the Notion guide for WordPress" |

Each task also updates `src/data/integrations.ts` to link its card to the article (the last of each pair links both).
The R2 tasks confirm §12 F4 (path style) during capture. If R2 refuses path style, they open a docs fix setting
`addressing: "virtual"` for R2 before publishing.

---

## Self-review notes

- **Spec coverage.**
  - §2 (Wave 1 dependencies): Global Constraints, Tasks 1-15.
  - §3.1: Tasks 2, 4, 9, 11. §3.2: Tasks 2, 7, 9, 14. §3.3: Tasks 2, 8, 9, 14. §3.4: Tasks 1, 3, 7, 10, 14. §3.5 and §3.6: Tasks 2, 8, 9.
  - §4: Task 1.
  - §5.1: Tasks 5, 12. §5.2: Tasks 6, 13. §5.3: Tasks 7, 14.
  - §6: Task 8 (README), Task 16 (docs). §7: Tasks 4, 11. §8: Tasks 9-15. §9: Tasks 1, 4-7, 11-14.
  - §10: Tasks 17-22. §11: owner review. §12 F4: Tasks 17-18. §13: Task 16 and Tasks 17-22.
- **Names used across tasks** are those of the Interfaces blocks: `ExtensionFetch`, `createExtensionFetch`, `readPrevious`, `previousFile`, `PROVIDER_TOTAL_MS_MAX`, `RefreshInput`, `RefreshedLink`, `refreshAttachment`, `cachedRefresher`, `AttachmentRefresher`, `GuardedFetch`, `openClient`, `signV4`, `uriEncode`, `s3`, `listBuckets`, `graphql`, `operationsOf`, `notion`, `blocksToHtml`, `propertyValue`, `stableHash`, `listDataSources`, `GuardedHttp`, `DeclaresLimits`, `RefreshesAttachments`, `OpenHttp`, `SigV4`.
- **Task count:** 22, in seven groups (G0-G6).
