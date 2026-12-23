# Pro integrations, Wave 6 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. See "Order and parallel work" for which tasks may run at the same time. Each task stands alone: its Interfaces block names everything it uses from other tasks.

**Goal:** Ship the Contentful, Sanity, Strapi and Ghost migration integrations (a connector and a preset each) in Flux Importer Pro on EmDash and WordPress in one release, then write their eight articles.

**Architecture:** The shared contract changes first: four connector kinds, three rich-text-to-HTML mappings with exact-byte rules, the Ghost JWT vector, recorded exchanges, the optional preset key `sources` (absent means every source) and the suggestion hint `suggest.translationOf`. Each free core then learns both keys (EmDash also proposes `translationOf` from the hint). The Pro packages add a shared rich-text writer with three converters, the four connectors (Node-free on EmDash, so they run on Workers), their pickers and the four preset files, behind the licence gate. Every connector writes Wave 1's API records; rich text arrives as HTML, which EmDash's existing converter turns into Portable Text and WordPress stores through `wp_kses_post`.

**Tech Stack:** Plugin repo: TypeScript 5.9 strict ESM, Vitest 4.1, Biome 2, EmDash 1.7, pnpm 10.18. Pro repo: the same toolchain; WebCrypto and `fetch` only in `@fluximporter/connectors/api`. WordPress: PHP 8.1, WordPress 6.5+, PHPUnit, PHPCS, PHPStan, `@wordpress/scripts` (Jest). Site: Astro 7.3.7 + Starlight, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-23-pro-integrations-wave-6-design.md` (the appendix; "§" below means its sections). It is bound by `docs/superpowers/specs/2026-12-22-pro-integrations-design.md` ("Calls made for the builder") and builds on the Wave 1 appendix and plan ("W1 §", "W1 Task") and the Wave 3 appendix and plan ("W3 §", "W3 Task"). Contracts: `docs/shared/connectors.md`, `docs/shared/template-format.md`, `docs/shared/presets/README.md`, `docs/shared/fixtures/README.md`.

## Global Constraints

- **Repos and paths:**
  - plugin `FluxImporter/emdash` at `/home/dan/Code/misc/emdash-fluximporter` (the core is `packages/emdash`);
  - Pro `FluxImporter/pro` at `/home/dan/Code/misc/flux-pro` (`packages/connectors`, `packages/emdash-pro`);
  - WordPress free `FluxImporter/wordpress` at `/home/dan/Code/misc/fluximporter`;
  - WordPress Pro at `/home/dan/Code/misc/fluximporter-pro`;
  - site `FluxImporter/fluximporter-site` at `/home/dan/Code/misc/fluximporter-site`.
- **Dependencies on earlier waves.** Wave 6 code starts only once these are merged on each repo's `main`:
  - the preset mechanism and Pro presets wiring: W1 Tasks 7, 11, 14 and 17;
  - API records, attachment objects, choice fields, `suggest`: W1 Tasks 4, 5, 6, 8, 12, 13, 15;
  - guarded HTTP, `createExtensionFetch` and `openClient` / `OpenHttp`: W3 Tasks 2, 4, 8, 9, 11; HTML image identity: W3 Tasks 3, 10; Notion's HTML writers: W3 Tasks 7 and 14;
  - the articles need W1 Tasks 18 and 19.

  Wave 6 needs nothing from Wave 5 (§7). Child records (Wave 4) are used only in docs examples, so the docs task waits for the Wave 4 release.
- **Git.** Every change lands through a branch and a PR merged into `main`. Branch names describe the work, with no `claude`, AI, bot or model names. Commits, PR titles and PR bodies carry no AI attribution (no `Co-Authored-By`, no "Generated with"). Stage files by name, never `git commit -a`. Worktrees and scratch go under `.superpowers/wt/`. `cat` is aliased to `cat -n`: write files with the editor tools, never heredocs. Git goes over Windows `ssh.exe`.
- "Every integration ships on EmDash and WordPress in the same release wave, under the same shared contract." "A wave releases only when both platforms pass the same fixtures. A slip on one platform holds back the other."
- "No free feature is taken away." "Free imports behave the same with or without Pro." An absent `sources` keeps every preset offered on every source, as today (§3.1, D2).
- "Each connector refuses to run without an active licence, as the current connectors do." This includes every picker route.
- "Nothing upstream deletes anything by default." Presets never set `rules.missing`.
- "Automated tests use recorded API responses and fixtures, never live accounts." The one manual live check before the go (§12) needs the owner's yes (open question 1); local Docker Strapi and Ghost are emulators, not accounts.
- "Each npm publish, tag and live licence-service release still waits for the owner's go."
- **Dependencies.** No new runtime dependency in any package: the converters are hand-written tables (§5.1) and the Ghost JWT uses WebCrypto or `hash_hmac`. Any new dev dependency is at least 14 days old (`minimumReleaseAge: 20160` in both `pnpm-workspace.yaml` files). No new `minimumReleaseAgeExclude` entry.
- **Workers.** The connectors run on EmDash on Workers: at most 50 subrequests per fetch on Workers Free and 10,000 on Paid, 128 MB per isolate, CPU time per invocation (§4.6). On Workers, Pro's `providerFor` gives every connector `min(limits.maxBytes, limits.bufferBytes)` as `maxBytes` (Task 10), and each connector, Sanity's held records included, stops with `TOO_LARGE` past it.
- Articles: real imports only, animations "at most about 1 MB", lazy-loaded with a poster and alt text, `prefers-reduced-motion` respected, recorded locally in WSL. "The site sells software only." The product is "Flux Importer Pro", never "Flux Pro".
- Secrets (`token`, `contentKey`, `adminKey`) are write-only and never in a URL, except Ghost's Content key, which the Content API requires as `key=` and which is never logged. Quoted upstream text goes through `quoteSafely`, cut to 500 characters; Ghost adds its current JWT to the withheld secrets.
- **Limits.** Connect 15 s per request; total 120 s per fetch; the site's size limit on the output. Codes: `BAD_CONFIG`, `CONNECT_FAILED`, `AUTH_FAILED`, `NOT_FOUND`, `TOO_LARGE`, `TIMEOUT`, `RATE_LIMITED`.
- **Hosts.** Contentful and Sanity are pinned (§8; `preview.eu.contentful.com` only once F2 is confirmed). The Strapi URL and the Ghost admin domain go only through the core's guard: public addresses, private in development, never a redirect (a `3xx` names its target, cut to a base URL without query or fragment and quoted through `quoteSafely`).
- **Rich text** is converted to HTML in the Pro connectors only (§5). No free core gains a rich-text format.
- **EmDash code.** Check `emdash-docs` `search_docs` before using an EmDash API. TypeScript strict, ESM, `import type`, `.js` extensions on internal imports. Node ≥ 22.16 via `source ~/.nvm/nvm.sh && nvm use >/dev/null &&`.
- "A changed fixture is a contract change": a plugin PR that changes `docs/shared/fixtures/` or `docs/shared/presets/` needs matching WordPress free, Pro and WordPress Pro PRs updating their pinned copies and `SOURCE`.
- CI is off in the private repos (Pro, WordPress Pro). Run their DoD locally and paste the output in the PR.
- **Definition of done, per repo:**
  - plugin: `pnpm format && pnpm typecheck && pnpm lint && pnpm test && node packages/emdash/scripts/shared-fixtures.mjs --check`, plus `pnpm test:integration` and `pnpm test:cf` where a task says;
  - Pro: `pnpm format && pnpm typecheck && pnpm lint && pnpm test`;
  - WordPress (both): `composer test && composer style:check && composer phpstan && npm run lint:js && npm test && npm run test:wp`;
  - site: `pnpm typecheck && pnpm test && pnpm build && pnpm check-links`.

## Review Focus

1. **Rich text must never let markup through.** Contentful `hyperlink` URIs, Sanity `link` annotations and Strapi `link` nodes with `javascript:` or `data:` schemes keep their text only; text holding `<script>` is escaped; an image whose `src` isn't `http` or `https` (a Strapi server is user-controlled) writes nothing. Tests: Task 5 and Task 11 ("never writes raw HTML or an unsafe link", "an image with a non-http src writes nothing", every `rich-text/*` case byte-equal).
2. **Media identity across re-runs.** A second fetch of unchanged content must not download any asset again, a Contentful asset replaced under the same ID must be downloaded once, and a Strapi file used in `cover` and in Blocks must be one media item. Tests: Task 6 ("attachment id changes only when file.url changes"), Task 8 (`same-file-cover-and-blocks`), Tasks 12 and 14 twins, and the `assets-stable` exchange cases.
3. **Paging that never loops or skips.** Contentful's cursor `pages.next`, Sanity's `_id > $lastId`, Strapi's `pageCount` with a lower `maxLimit`, Ghost's `meta.pagination.next`. Tests: the `paging*` cases of each connector, Strapi's `max-limit-lower`, Contentful's `response-too-big`.
4. **Typed hosts that point inside the network or redirect** (Strapi and Ghost URLs): refused before any request in production, allowed in development; a redirect is refused with its target named. Tests: Tasks 8 and 9 (`guard-refused`, `redirect-refused`), Tasks 14 and 15 twins.
5. **Ghost secrets and personal data.** The JWT is exact, short-lived, never logged and never quoted back; no author e-mail address is written. Tests: Task 9 and Task 15 (`ghost-jwt.json` byte for byte; "a new token when less than 60 s is left"; `jwt-echo-withheld`; "no e-mail address in the output" on `tags-and-authors`).

---

## Facts this plan relies on

| # | Fact | Status |
| --- | --- | --- |
| F1 | The preset group shows for every source once sampled, and `presets/apply` takes only an `uploadId` (`admin/wizard/source/TemplatePicker.tsx`, `plugin/presets.ts`). So today every preset is offered on every source. | Read in the code |
| F2 | The preset loader refuses unknown keys (`presetProblems`, `engine/presets.ts`), so `sources` needs a core change first. | Read in the code |
| F3 | The Map step has a `translationOf` row when the target names a translation locale (`admin/wizard/map/FieldsPane.tsx`); `ProviderSuggest` has `key`, `referenceMatch` and `html` (`sources/provider.ts`). | Read in the code |
| F4 | The core converter knows `h1`-`h6`, `blockquote`, `pre`/`code`, `figure`/`figcaption`, `sup`/`sub`, tables flattened (cells holding `<p>` join with LF, `portable-text.ts`); a field's HTML is capped at 512 KiB. | Read in the code |
| F5 | Notion's writer exports `escapeHtml`, `isLinkable` and `richTextHtml`, and keeps `isLoadable` private (`packages/connectors/src/api/notion/blocks.ts`). | Read in the code |
| F6 | `ApiConnectorKind` and `apiConnectors` (`Readonly<Record<ApiConnectorKind, Connector>>`) gain a kind only together, per `config.ts`'s comment; `replay.ts` routes guarded connectors through `GUARDED`; a `Replay` has `input`, `fetch`, `done()` and `expected`. | Read in the code |
| F7 | `shared-fixtures.mjs` reads only `presets/*.xml` and picks the preset by the `merchant-` prefix, else `rss`; WordPress free's `tests/Unit/Template/PresetsTest.php` replays them from `tests/Fixtures/shared-presets/` and `tests/Fixtures/shared/presets/`. | Read in the code |
| F8 | Vendor facts §12 F1-F13; F2-F4, F6, F8 and F10 settled by the live check if the owner agrees, else shipped unconfirmed. | Docs, 2026-12-23 |

## Decisions this plan makes

| Topic | Decision |
| --- | --- |
| Where the code lives | `packages/connectors/src/api/rich-text/` (`html.ts`, `contentful.ts`, `sanity.ts`, `strapi.ts`), `src/api/contentful.ts`, `sanity.ts`, `strapi.ts`, `ghost.ts`, `ghost-jwt.ts`, exported from `@fluximporter/connectors/api`. `src/index.ts` (socket connectors) doesn't change. |
| Kinds | Each connector task adds its own kind to `ApiConnectorKind` and its entry to `apiConnectors` in the same commit, and rebases over the others (a trivial conflict). Tasks 8 and 9 also add `strapi` and `ghost` to `GUARDED` in `test/unit/replay.ts`. |
| Shared HTML writer | Notion's `escapeHtml`, `isLinkable`, `isLoadable` and mark nesting move to `rich-text/html.ts`; `notion/blocks.ts` imports them. Notion's fixtures must still pass unchanged. |
| Picker routes | EmDash `pro/contentful/content-types`, `pro/contentful/locales`, `pro/sanity/types`, `pro/strapi/locales`; WordPress the same paths under `flux-importer-pro/v1/`. Picker functions take `PickerInputLike` (as `api/airtable.ts`). |
| Version constants | `SANITY_API_VERSION = "v2025-02-19"`, `GHOST_ACCEPT_VERSION = "v5.0"`. |
| Preset files | `docs/shared/presets/contentful.json`, `sanity.json`, `strapi.json`, `ghost.json`; shipped in `packages/emdash-pro/src/presets/` and WordPress Pro `presets/`. |
| Versions | Set in Task 17 to the next minor of each package at that time. `@fluximporter/emdash-pro` depends on `~<that core minor>`, which has `sources` and `suggest.translationOf`. |

## Order and parallel work

```
Task 1 (contract, exchanges, rich-text fixtures) ─┬─ EmDash core: 2 → 3 (preset files, generator, fixtures) → WordPress free: 4
                                                  ├─ Pro: 5 → (6 ∥ 7 ∥ 8);  9 ───────────── 10 (needs 2, 3, 6-9)
                                                  └─ WP Pro: 11 → (12 ∥ 13 ∥ 14);  15 ────── 16 (needs 3, 4, 12-15)
Task 17 (release prep, live check if agreed) ─ after 10 and 16
Tasks 18-25 (articles) ─ gated on the live release, all parallel
```

| Group | Tasks | Starts when |
| --- | --- | --- |
| G0 | 1 | the earlier-wave tasks above are merged |
| G1 | 2, 5, 9, 11, 15 | Task 1 merged |
| G2 | 3 (after 2); 6 ∥ 7 ∥ 8 (after 5); 12 ∥ 13 ∥ 14 (after 11) | as noted |
| G3 | 4 (after 3); 10 (after 3, 6, 7, 8, 9) | as noted |
| G4 | 16 (after 3, 4, 12, 13, 14, 15) | |
| G5 | 17 (after 10 and 16) | |
| G6 | 18 ∥ 19 ∥ 20 ∥ 21 ∥ 22 ∥ 23 ∥ 24 ∥ 25 | the release is live |

Ghost (Tasks 9 and 15) passes HTML through and needs no converter, so it starts with G1, and re-pins Task 1's fixtures itself, as Tasks 5 and 11 do (whichever merges second rebases; both pin Task 1's commit). Task 4 waits for Task 3 because WordPress free's preset runner replays the new `.jsonl` samples. Tasks 5-9 don't import the core: they take the guarded fetch as an injected function. Task 10 needs a core build with Task 2: use a workspace link or a pre-release tarball, never a publish. Task 3's fixtures are re-pinned by Task 4 (WordPress free), Task 10 (Pro, `sync-shared.mjs`) and Task 16 (WordPress Pro).

---

### Task 1: Shared contract, recorded exchanges and rich-text fixtures

**Files (plugin repo):**
- Modify: `docs/shared/connectors.md`:
  - section 1 (four rows, all direct everywhere);
  - section 2.8: `suggest.translationOf` (§3.2);
  - new sections 2.14 Contentful, 2.15 Sanity, 2.16 Strapi, 2.17 Ghost (§4.1-§4.4);
  - section 2's secret names gain `contentKey` and `adminKey`;
  - section 3.3's list of API-record connectors;
  - new section 3.5, rich text (§5.2-§5.5, word for word, including §5.2's exact-byte rules);
  - section 4 (§4.5); section 5 (§4.6, the Workers table); section 7 (no new code);
  - section 9: the next free D numbers for §11 D1, D3, D8 (Wave 5 may take numbers first: rebase and renumber).
- Modify: `docs/shared/presets/README.md` (the opening becomes "the user picks a source and a preset"; the `sources` key, absent meaning every source, and the `presets/list` filter, §3.1), `docs/shared/template-format.md` (a note in section 5 that EmDash proposes `translationOf` from `suggest.translationOf`, §3.2)
- Create:
  - `docs/shared/fixtures/connectors/contentful/<case>/`, `sanity/<case>/`, `strapi/<case>/`, `ghost/<case>/` (`exchange.json`, `expected.jsonl` + `expected.state.json`, or `expected.json`);
  - `docs/shared/fixtures/connectors/ghost-jwt.json` (a throwaway Admin key marked test-only, a fixed clock, the exact token);
  - `docs/shared/fixtures/rich-text/contentful/<case>.json` + `.html`, `rich-text/sanity/<case>.json` + `.html`, `rich-text/strapi/<case>.json` + `.html` (each `.json` holds the input and, where images appear, the asset map the converter is given).
- Modify: `docs/shared/fixtures/README.md` and `docs/shared/fixtures/connectors/README.md` (rows; "hand-written and normative"), `packages/emdash/scripts/shared-fixtures.mjs` (`--check`: every `rich-text/**/<case>.json` has its `.html`; every new `exchange.json` parses)
- Test: `packages/emdash/tests/unit/shared-fixtures.test.ts` (existing; runs `--check`)

**Interfaces:**
- Produces:
  - **Exchange layout:** Wave 1's and Wave 3's, unchanged.
  - **The cases.**
    - `contentful`: `entries-basic`, `paging-cursor`, `paging-cursor-limit-halved`, `all-field-types`, `field-types-key`, `rich-text-field`, `assets-resolved`, `asset-not-resolvable`, `entry-link-unresolved`, `assets-stable`, `asset-replaced`, `locale-fr`, `locale-fallback`, `tags`, `preview-api`, `eu-region`, `eu-preview-refused`, `response-too-big`, `check-unchanged`, `check-changed-asset`, `full-due`, `rate-limited-reset`, `rate-limited-thrice`, `token-invalid`, `content-type-missing`, `bad-content-type-id`, `name-collision`, `picker-content-types`, `picker-locales`.
    - `sanity`: `documents-basic`, `paging-by-id`, `portable-text-field`, `images-and-files`, `asset-missing`, `references`, `slug-objects`, `nested-arrays`, `drafts-perspective`, `language-filter`, `field-level-i18n-v5`, `field-level-i18n-v4`, `translation-of`, `public-no-token`, `union-keys`, `check-unchanged`, `check-changed`, `rate-limited`, `token-invalid`, `dataset-missing`, `query-error`, `picker-types`.
    - `strapi`: `v5-basic`, `v4-refused`, `paging`, `max-limit-lower`, `blocks-field`, `markdown-field`, `media-relative-url`, `media-absolute-url`, `media-has-document-id`, `same-file-cover-and-blocks`, `relations`, `components-and-dynamic-zone`, `locale`, `draft-status`, `populate-fragment`, `populate-refused`, `base-path-prefix`, `public-no-token`, `check-unchanged`, `check-changed`, `forbidden`, `collection-missing`, `guard-refused`, `redirect-refused`, `picker-locales`, `picker-locales-forbidden`.
    - `ghost`: `content-key-posts`, `content-key-pages`, `members-only-hidden`, `admin-key-posts`, `admin-email-only-sent`, `admin-status-all`, `paging`, `tags-and-authors` (the Admin answer carries author e-mails; the output has none), `dates-with-offset`, `subdirectory-install`, `jwt-renewed`, `jwt-echo-withheld`, `check-unchanged`, `check-changed`, `bad-key`, `not-ghost`, `guard-refused`, `redirect-refused` (a custom domain to `*.ghost.io`), `redirect-key-withheld` (a Content API redirect whose `Location` carries `?key=`), `rate-limited`.
    - `rich-text/contentful`: one case per row of §5.3, plus `marks-all`, `marks-nesting`, `unsafe-links`, `unsafe-image-src`, `empty-trailing-paragraph`, `paragraph-only-embedded-entry`, `list-item-paragraphs`, `list-item-nested-list`, `table-header-row`, `table-cell-paragraphs`, `apostrophe-not-escaped`, `empty-document`.
    - `rich-text/sanity`: one case per row of §5.4, plus `list-levels`, `list-level-jump`, `list-mixed`, `inline-object`, `unsafe-links`, `unsafe-image-src`, `newlines`, `custom-blocks-dropped`.
    - `rich-text/strapi`: one case per row of §5.5, plus `nested-list-first`, `unsafe-links`, `unsafe-image-src`, `modifiers-all`, `empty-paragraph`.

- [ ] **Step 1:** Write the contract text. Copy §5.2-§5.5 into `connectors.md` §3.5 word for word, and §3.1 into the presets README.
- [ ] **Step 2:** Write the exchanges from the reference pages cited in §4 and §15. Contentful and Strapi attachment IDs in `expected.jsonl` are computed once with a throwaway Node script outside the repo (`node:crypto` SHA-256), then the script is deleted.
- [ ] **Step 3:** Write `ghost-jwt.json`: a made-up key (`id` 24 hex, `secret` 64 hex), `now` `2026-12-01T12:00:00Z`, and the token computed once with `node:crypto` HMAC outside the repo.
- [ ] **Step 4:** Write the rich-text cases by hand, following §5 exactly.
- [ ] **Step 5:** Add the `--check` file checks. Run `node packages/emdash/scripts/shared-fixtures.mjs --check`. Expected: exit 0. Delete one `rich-text/sanity/*.html`, run again, expect exit 1 naming the case. Revert.
- [ ] **Step 6:** Commit on branch `wave-6-contract`; PR "Add the Wave 6 migration integrations to the shared contract".

```bash
git add docs/shared/connectors.md docs/shared/template-format.md docs/shared/presets/README.md docs/shared/fixtures/connectors docs/shared/fixtures/rich-text docs/shared/fixtures/README.md packages/emdash/scripts/shared-fixtures.mjs
git commit -m "Add the Wave 6 migration integrations to the shared contract"
```

---

### Task 2: EmDash core: preset `sources` and `suggest.translationOf`

**Files:**
- Modify: `packages/emdash/src/engine/presets.ts` (`PresetFile.sources?`, `presetProblems` checks it, `offeredFor`), `packages/emdash/src/plugin/presets.ts` (`listPresets(presets, sourceKind?)`), `packages/emdash/src/plugin/routes.ts` (`presets/list` input), `packages/emdash/src/sources/provider.ts` (`ProviderSuggest.translationOf`, checked at registration like `key`), `packages/emdash/src/admin/api.ts`, `src/admin/wizard/source/TemplatePicker.tsx` (sends the source's kind), `src/admin/wizard/map/FieldsPane.tsx` or its state (the proposal)
- Test: `packages/emdash/tests/unit/presets.test.ts`, `tests/unit/plugin-presets.test.ts`, `tests/unit/source-provider.test.ts`, `tests/integration/portable-text-limit.test.ts` (new), `tests/admin/template-picker.test.tsx`, `tests/admin/map-step.test.tsx`

**Interfaces:**
- Consumes: W1 Task 7 (`PresetFile`, `presetProblems`, `listPresets`); W1 Task 6 (`ProviderSuggest`).
- Produces:

```ts
// engine/presets.ts
// PresetFile gains: sources?: string[]   (1-16 items; "url" | "upload" | /^[a-z0-9-]{1,64}$/); absent = every source
export function offeredFor(preset: PresetFile, sourceKind: string): boolean;
// plugin/presets.ts
export function listPresets(presets: Presets | null, sourceKind?: string): { presets: { id: string; label: string; description: string }[] };
// sources/provider.ts — ProviderSuggest gains: translationOf?: string   (a record key, 1-256 characters)
```

- [ ] **Step 1: Write the failing tests**

```ts
it("accepts sources and refuses an empty list, 17 items or a bad kind", () => {
  expect(presetProblems({ ...rss, sources: ["contentful"] })).toEqual([]);
  expect(presetProblems({ ...rss, sources: [] })).toEqual(["sources: must list 1 to 16 source kinds"]);
  expect(presetProblems({ ...rss, sources: Array(17).fill("url") })).toEqual(["sources: must list 1 to 16 source kinds"]);
  expect(presetProblems({ ...rss, sources: ["Bad Kind"] })).toEqual(['sources[0]: "Bad Kind" is not url, upload or a source kind']);
});
it("a preset without sources is offered for every source; one with sources only for those kinds", () => {
  for (const kind of ["url", "upload", "sftp", "s3", "graphql", "contentful"]) expect(offeredFor(rss, kind)).toBe(true);
  const ghost = { ...rss, id: "ghost", sources: ["ghost"] };
  expect(offeredFor(ghost, "ghost")).toBe(true);
  expect(offeredFor(ghost, "url")).toBe(false);
});
it("presets/list with sourceKind lists the presets offered for it; without, lists all", () => {
  const presets = { files: [rss, merchant, ghost], require: async () => {} };
  expect(listPresets(presets, "sftp").presets.map((p) => p.id)).toEqual(["rss", "google-merchant"]);
  expect(listPresets(presets, "ghost").presets.map((p) => p.id)).toEqual(["rss", "google-merchant", "ghost"]);
  expect(listPresets(presets).presets.map((p) => p.id)).toEqual(["rss", "google-merchant", "ghost"]);
});
it("presets/apply ignores sources", async () => {
  const ghost = { ...rss, id: "ghost", sources: ["ghost"] };   // inline: Task 3's files don't exist yet
  // apply ghost to an inline upload of rss's own sample feed → the same variant rss gives for it
});
it("refuses a suggest.translationOf that isn't a 1-256 character string at registration", () => { /* throws naming the provider */ });
it("a jsonl record whose converted HTML is over 512 KiB fails that record only", async () => {
  // two records, one html field of 600 KiB → record 1 failed (the existing size error), record 2 created
});
// admin
it("the preset group lists the RSS preset for an SFTP source, and the Ghost preset only for a ghost source", async () => {
  // presets/list called with sourceKind "sftp" → rss, google-merchant; "ghost" → rss, google-merchant, ghost
});
it("proposes suggest.translationOf for the translationOf row when the sample has that key", async () => {
  // contentful form suggest.translationOf "_id", sample has _id → { from: "_id" }
});
it("proposes _translationOf for a Sanity source, and nothing when the sample lacks it", async () => {
  // sanity form suggest.translationOf "_translationOf": sample with _translationOf → { from: "_translationOf" };
  // sample without it (no baseLanguage) → the row stays empty; never { from: "_id" }
});
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash exec vitest run tests/unit/presets.test.ts tests/unit/plugin-presets.test.ts tests/unit/source-provider.test.ts tests/admin/template-picker.test.tsx tests/admin/map-step.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement as §3. The existing preset fixtures regenerate byte-identical.
- [ ] **Step 4:** Run the tests, `pnpm test:integration -- portable-text-limit` and the plugin DoD. Expected: PASS; `git diff --stat docs/shared/fixtures` empty.
- [ ] **Step 5:** Commit on `preset-sources`; PR "Offer presets by source kind and propose translation keys".

---

### Task 3: Shared preset files, the generator and preset fixtures

**Files (plugin repo):**
- Create: `docs/shared/presets/contentful.json`, `sanity.json`, `strapi.json`, `ghost.json` (§6, each with `sources`), `docs/shared/fixtures/presets/<case>.jsonl` (`contentful-blog`, `contentful-custom`, `contentful-markdown-body`, `sanity-blog`, `sanity-custom`, `strapi-blog`, `strapi-markdown`, `ghost-posts`, `ghost-pages`, `ghost-members-hidden`, `ghost-single-public-tag`, `not-a-cms`)
- Modify: `packages/emdash/scripts/shared-fixtures.mjs` (the preset generator reads `presets/*.jsonl` too; prefix → preset: `contentful-`, `sanity-`, `strapi-`, `ghost-`; `merchant-` and the rest of `*.xml` as today; `not-a-cms.jsonl` is tried against all four and its expected file holds one `PRESET_NO_MATCH` per preset)
- Generate: `docs/shared/fixtures/presets/<case>.expected.json`; `docs/shared/fixtures/preset-cases.json` (new cases)
- Modify: `docs/shared/presets/README.md` (table rows; "How the shipped presets read their records"), `docs/shared/fixtures/README.md` (the `.jsonl` samples and the `not-a-cms` shape)
- Test: `packages/emdash/tests/unit/shared-fixtures.test.ts`, `tests/unit/presets.test.ts` (the new files load)

**Interfaces:**
- Consumes: Task 2 (`sources`); Task 1 (the output keys of §4).
- Produces: the four preset files, normative for both platforms; the `.jsonl` preset samples and their expected files.

- [ ] **Step 1: Write the failing tests:**
  - "every shipped preset loads without problems";
  - "ghost-posts maps title, html, the public tags as a list, feature_image with its alt, url to source_url, and publishedAt to the post's instant" (`2026-11-20T09:30:00Z` from `_publishedAt`);
  - "ghost-single-public-tag gives a list of one term, not a split string";
  - "contentful-custom leaves content and image unmatched and names their expressions";
  - "not-a-cms gives PRESET_NO_MATCH for each of the four".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Write the files and the generator change. Role expressions read the first non-empty name (`title ? title : name ? name : headline`); taxonomy expressions are wrapped in `[…]`.
- [ ] **Step 4:** Generate the expected files, run `--check` and the DoD. Expected: PASS; the Wave 1 `.xml` expected files unchanged.
- [ ] **Step 5:** Commit on `wave-6-presets`; PR "Add the Contentful, Sanity, Strapi and Ghost presets".

---

### Task 4: WordPress free: preset `sources`, `suggest.translationOf` and the re-pin

**Files (WordPress free repo):**
- Modify: `src/Template/Presets.php` (validation, `offeredFor`), `TemplatesEndpoint.php` (`presets?sourceKind=`), `src/Sources/Provider/ProviderForm.php` (accepts `suggest.translationOf` and ignores it), `assets/admin/js/imports/wizard/source/TemplatePicker.jsx`, `tests/Unit/Template/PresetsTest.php`'s fixture runner (reads `presets/*.jsonl` with the prefix rule of Task 3 and the new presets from `tests/Fixtures/shared-presets/`), `tests/Fixtures/shared/` and `tests/Fixtures/shared-presets/` (copies and `SOURCE` at Task 3's commit)
- Test: `tests/Unit/Template/PresetsTest.php`, `tests/WordPress/Api/PresetsEndpointTest.php`, `tests/Unit/Sources/Provider/ProviderFormTest.php`, `assets/admin/js/imports/wizard/source/__tests__/TemplatePicker.test.jsx`

**Interfaces:**
- Consumes: Task 3 (the preset files and `.jsonl` fixtures); W1 Task 14 (`Presets`, filter `flux_importer/presets`).
- Produces: `Presets::offeredFor(array $preset, string $sourceKind): bool` (absent `sources` = every source).

- [ ] **Step 1: Write the failing tests:**
  - "accepts sources and refuses an empty list, 17 items or a bad kind" (the same messages as Task 2);
  - "a preset without sources is offered for every source; one with sources only for those kinds" (`url`, `upload`, `sftp`, `s3`, `graphql`, `contentful` all true for `rss`; `ghost` true and `url` false for a preset with `sources: ["ghost"]`);
  - "presets?sourceKind=sftp lists rss and google-merchant; sourceKind=ghost adds ghost; no sourceKind lists all";
  - "a provider form with suggest.translationOf registers";
  - "every preset fixture, .xml and .jsonl, gives its expected file" (the WordPress rules of W1 §2.4);
  - "the picker sends the source's kind".
- [ ] **Step 2:** Run `composer test && npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `preset-sources`; PR "Offer presets by source kind and read the Wave 6 preset fixtures".

---

### Task 5: Pro: the shared rich-text writer and three converters

**Files (Pro repo):**
- Create: `packages/connectors/src/api/rich-text/html.ts`, `rich-text/contentful.ts`, `rich-text/sanity.ts`, `rich-text/strapi.ts`, `rich-text/index.ts`
- Modify: `packages/connectors/src/api/notion/blocks.ts` (imports the writer), `src/api/index.ts`, `scripts/sync-shared.mjs` (copies `rich-text/`), `test/fixtures/shared/` (copy and `SOURCE`)
- Test: `packages/connectors/test/unit/rich-text-html.test.ts`, `test/unit/rich-text-contentful.test.ts`, `test/unit/rich-text-sanity.test.ts`, `test/unit/rich-text-strapi.test.ts`, `test/unit/notion-blocks.test.ts` (existing, unchanged)

**Interfaces:**
- Consumes: W3 Task 7 (`escapeHtml`, `isLinkable`, `isLoadable`, mark order).
- Produces:

```ts
// rich-text/html.ts
export type Mark = "a" | "code" | "strong" | "em" | "s" | "u" | "sup" | "sub";
export const MARK_ORDER: readonly Mark[];
export function escapeHtml(text: string): string;                        // &amp; &lt; &gt; &quot; only
export function isLinkable(url: unknown): url is string;                 // http, https, mailto
export function isLoadable(url: unknown): url is string;                 // http, https
export function textHtml(text: string, marks: ReadonlySet<Mark>, href?: string): string;
export interface ImageRef { id: string; url: string; alt?: string; caption?: string }
export function figureHtml(img: ImageRef): string;                        // §5.2; "" when !isLoadable(img.url)
// converters (synchronous: identities are computed before, so no hashing here)
export interface ContentfulAsset { id: string; url: string; filename: string; type: string; title?: string; description?: string; attachmentId: string }
export function contentfulRichTextToHtml(doc: unknown, assets: ReadonlyMap<string, ContentfulAsset>): string;
export function portableTextToHtml(blocks: readonly unknown[], assets: ReadonlyMap<string, ImageRef>): string;   // keyed by asset _id
export function strapiBlocksToHtml(blocks: readonly unknown[], media: ReadonlyMap<string, ImageRef>): string;    // keyed by media hash
export function strapiImageHashes(blocks: readonly unknown[]): string[];  // the hashes to precompute identities for
export function isStrapiBlocks(value: unknown): value is unknown[];
export function isPortableText(value: unknown): value is unknown[];
```

- [ ] **Step 1: Write the failing tests**

```ts
for (const c of richTextCases("contentful")) it(`converts rich-text/contentful/${c.name}`, () => {
  expect(contentfulRichTextToHtml(c.input, c.assets)).toBe(c.html);
});
// the same loops for sanity and strapi
it("never writes raw HTML or an unsafe link", () => {
  const doc = { nodeType: "document", content: [{ nodeType: "paragraph", content: [
    { nodeType: "hyperlink", data: { uri: "javascript:alert(1)" }, content: [{ nodeType: "text", value: "<b>x</b>", marks: [], data: {} }] }] }] };
  expect(contentfulRichTextToHtml(doc, new Map())).toBe("<p>&lt;b&gt;x&lt;/b&gt;</p>");
});
it("an image with a non-http src writes nothing", () => {
  expect(figureHtml({ id: "strapi:x", url: "javascript:alert(1)" })).toBe("");
});
it("nests marks in MARK_ORDER whatever order the source lists them", () => {
  // italic + bold + code on one text node → "<p><code><strong><em>x</em></strong></code></p>"
});
it("writes an apostrophe as it is", () => { expect(escapeHtml("it's")).toBe("it's"); });
it("Notion's block cases still pass after the move", () => { /* existing suite */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/connectors test`. Expected: FAIL.
- [ ] **Step 3:** Implement as §5, with no `node:` import and no new dependency.
- [ ] **Step 4:** Run `node scripts/sync-shared.mjs /home/dan/Code/misc/emdash-fluximporter`, the tests and the DoD. Expected: PASS, every rich-text case and every Notion block case.
- [ ] **Step 5:** Commit on `rich-text-converters`; PR "Convert Contentful, Sanity and Strapi rich text to HTML".

---

### Task 6: Pro: Contentful

**Files:**
- Create: `packages/connectors/src/api/contentful.ts`
- Modify: `packages/connectors/src/config.ts` (`ApiConnectorKind` gains `"contentful"`), `src/api/index.ts` (`apiConnectors` gains `contentful`, exports)
- Test: `packages/connectors/test/unit/contentful.test.ts`

**Interfaces:**
- Consumes: Task 5 (`contentfulRichTextToHtml`); W1 Task 8 (`apiClient` with pinned hosts, `jsonlRecords`, `replay`).
- Produces:

```ts
export const CONTENTFUL_HOSTS = ["cdn.contentful.com", "cdn.eu.contentful.com", "preview.contentful.com"] as const;  // preview.eu only once F2 is confirmed
export const CONTENTFUL_MIN_GAP_MS = 100;
export const contentful: Connector;                                         // kind "contentful"
export function contentfulHost(config: { region: "us" | "eu"; api: "delivery" | "preview" }): string;
export function contentfulValue(field: ContentfulField, value: unknown, ctx: ContentfulCtx): unknown;  // §4.1 table; assets pre-resolved
export function contentfulAttachmentId(space: string, env: string, assetId: string, fileUrl: string): Promise<string>;
export function listContentfulContentTypes(input: PickerInputLike): Promise<PickerAnswer>;
export function listContentfulLocales(input: PickerInputLike): Promise<PickerAnswer>;
```

- `state` is `{ space, environment, region, api, contentType, locale, count, updated, assetsUpdated, fullAt }`. `secretProblem` requires `token`.

- [ ] **Step 1: Write the failing tests**

```ts
for (const name of contentfulCases) it(`replays contentful/${name}`, async () => {
  const r = replay(join(CASES_DIR, name));
  const outcome = await run(r.input);          // the file's own helper around contentful.fetch, as notion.test.ts has
  r.done();
  expect(outcome).toEqual(r.expected);
});
it("attachment id changes only when file.url changes", async () => { /* same asset, new token segment → new id */ });
it("halves limit on a too-big response, down to 10, then TOO_LARGE", async () => { /* … */ });
it("keeps at least 100 ms between requests", async () => { /* fake clock timestamps over a 3-page fetch */ });
it("never sends access_token in a URL", async () => { /* every recorded request */ });
it("writes an entry link's ID even when it isn't resolvable, and leaves an unresolvable asset out of a list", async () => { /* entry-link-unresolved, asset-not-resolvable */ });
it("refuses a content type ID with a / or an environment with .. as BAD_CONFIG before any request", () => { /* … */ });
it("refuses preview with region eu as BAD_CONFIG before any request", () => { /* eu-preview-refused */ });
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.1 and §4.5. Compute every asset's attachment ID for a page before converting its rich text.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, all 29 Contentful cases.
- [ ] **Step 5:** Commit on `contentful-connector`; PR "Add the Contentful connector".

---

### Task 7: Pro: Sanity

**Files:**
- Create: `packages/connectors/src/api/sanity.ts`
- Modify: `packages/connectors/src/config.ts` (`ApiConnectorKind` gains `"sanity"`), `src/api/index.ts` (`apiConnectors`, exports)
- Test: `packages/connectors/test/unit/sanity.test.ts`

**Interfaces:**
- Consumes: Task 5 (`portableTextToHtml`, `isPortableText`); W1 Task 8; W3 Task 6 (`unionRecords`).
- Produces:

```ts
export const SANITY_API_VERSION = "v2025-02-19";
export const SANITY_PAGE = 500;
export const sanity: Connector;                                           // kind "sanity"
export function sanityHost(projectId: string): string;                    // `${projectId}.api.sanity.io`, after the pattern check
export function normaliseSanity(value: unknown, ctx: SanityCtx): unknown; // §4.2 table, recursive, precedence as listed
export function listSanityTypes(input: PickerInputLike): Promise<PickerAnswer>;
```

- `state` is `{ projectId, dataset, type, perspective, language, baseLanguage, count, updated, fullAt }`. `token` optional.

- [ ] **Step 1: Write the failing tests:** each replay (as Task 6); "pages by _id and stops on a short page"; "stops with TOO_LARGE when the records held for the key union pass maxBytes"; "strips drafts. from _id and from references"; "picks the language from v4 and v5 internationalized arrays"; "a host is built only from a valid projectId" (`"a.evil.com/x"` → `BAD_CONFIG` before any request); "the type and language go as params, never in the query text".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.2. Queries go as POST with `params`.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, all 22 Sanity cases.
- [ ] **Step 5:** Commit on `sanity-connector`; PR "Add the Sanity connector".

---

### Task 8: Pro: Strapi

**Files:**
- Create: `packages/connectors/src/api/strapi.ts`
- Modify: `packages/connectors/src/config.ts` (`ApiConnectorKind` gains `"strapi"`), `src/api/index.ts` (`apiConnectors`, exports), `test/unit/replay.ts` (`GUARDED` gains `strapi`)
- Test: `packages/connectors/test/unit/strapi.test.ts`

**Interfaces:**
- Consumes: Task 5 (`strapiBlocksToHtml`, `strapiImageHashes`, `isStrapiBlocks`); W3 Task 4 (`openClient`, `GuardedFetch`).
- Produces:

```ts
export const strapi: Connector;                                            // kind "strapi"
export function strapiBase(url: string): URL;                              // parseSourceUrl rules, no user info/query/fragment; path kept as prefix
export function parsePopulate(fragment: string): URLSearchParams;          // only populate… params; BAD_CONFIG otherwise
export function strapiMediaId(origin: string, hash: string): Promise<string>; // "strapi:" + SHA-256 hex
export function normaliseStrapi(value: unknown, ctx: StrapiCtx): unknown;  // §4.3 table, media before related documents; identities pre-computed
export function listStrapiLocales(input: PickerInputLike & { fetch: GuardedFetch }): Promise<PickerAnswer>;
```

- `state` is `{ url, collection, locale, status, populate, count, updated, fullAt }`. `token` optional.

- [ ] **Step 1: Write the failing tests:** each replay (as Task 6); "follows pageCount when the server caps pageSize"; "makes a relative media URL absolute against the base URL's origin"; "a media object with a documentId is media, not a relation"; "one file in cover and in Blocks gets one attachment id" (`same-file-cover-and-blocks`); "keeps a base path prefix: https://example.com/cms gives /cms/api/articles"; "refuses a URL with user info, a query or a fragment"; "refuses a populate fragment holding filters or fields"; "refuses a Strapi 4 answer with BAD_CONFIG naming the version"; "a guard refusal is CONNECT_FAILED with the guard's message"; "a redirect is CONNECT_FAILED naming its Location"; "the locales picker answers no items with a notice when forbidden".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.3. Collect every media `hash` of a page (fields and Blocks) and compute its identity before converting.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, all 26 Strapi cases.
- [ ] **Step 5:** Commit on `strapi-connector`; PR "Add the Strapi connector".

---

### Task 9: Pro: Ghost and its Admin token

**Files:**
- Create: `packages/connectors/src/api/ghost.ts`, `src/api/ghost-jwt.ts`
- Modify: `packages/connectors/src/config.ts` (`ApiConnectorKind` gains `"ghost"`), `src/api/index.ts` (`apiConnectors`, exports), `test/unit/replay.ts` (`GUARDED` gains `ghost`), `test/fixtures/shared/` (copy and `SOURCE` at Task 1's commit, via `scripts/sync-shared.mjs`)
- Test: `packages/connectors/test/unit/ghost.test.ts`, `test/unit/ghost-jwt.test.ts`

**Interfaces:**
- Consumes: W3 Task 4 (`openClient`); W1 Task 8 (`jsonlRecords`, `replay`, `quoteSafely`).
- Produces:

```ts
export const GHOST_ACCEPT_VERSION = "v5.0";
export const ghost: Connector;                                             // kind "ghost"
export function ghostBase(url: string): URL;                               // as strapiBase: path kept as prefix
export function ghostAdminToken(adminKey: string, nowMs: number): Promise<{ token: string; expiresMs: number }>; // HS256, exp now+300 s
export function parseAdminKey(key: string): { id: string; secret: Uint8Array };                                 // BAD_CONFIG on a bad shape
```

- `state` is `{ url, resource, status, auth: "content" | "admin", count, updated, fullAt }`. Exactly one of `contentKey` and `adminKey`.

- [ ] **Step 1: Write the failing tests**

```ts
it("signs the shared vector byte for byte", async () => {
  expect((await ghostAdminToken(vector.key, Date.parse(vector.now))).token).toBe(vector.token);
});
it("makes a new token when less than 60 s is left", async () => { /* fake clock across 250 s */ });
it("never quotes the current token back", async () => { /* jwt-echo-withheld: a 400 whose message holds the token */ });
it("writes no e-mail address", async () => { /* tags-and-authors: no "@" in any authors item */ });
for (const name of ghostCases) it(`replays ghost/${name}`, async () => { /* as Task 6 */ });
it("asks formats=html and status:[published,sent] on the Admin API", async () => { /* query check */ });
it("joins a subdirectory install: https://example.com/blog gives /blog/ghost/api/admin/posts/", async () => { /* … */ });
it("a redirect is CONNECT_FAILED naming its target without query or key", async () => { /* redirect-refused, redirect-key-withheld */ });
```

- [ ] **Step 2:** Run `node scripts/sync-shared.mjs /home/dan/Code/misc/emdash-fluximporter` (Task 1's commit), then the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.4 with `crypto.subtle` HMAC only. The current token joins the secrets map passed to `quoteSafely`.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, all 20 Ghost cases and the vector.
- [ ] **Step 5:** Commit on `ghost-connector`; PR "Add the Ghost connector".

---

### Task 10: EmDash Pro: wire the connectors, pickers and presets

**Files:**
- Modify: `packages/emdash-pro/src/index.ts`, `src/index.workerd.ts` (the four kinds from `apiConnectors`; passes `workers: true` to `providerFor`), `src/forms.ts` (four forms: static choices, `allowOther`, `format: "jsonl"`, `suggest` per §4 (`key`, `referenceMatch`, `translationOf`, and `html: ["html"]` for Ghost only), the help text of §4 and §11 D7), `src/providers.ts` (the guarded fetch for Strapi and Ghost; `providerFor(connector, gate, { workers })` passes `maxBytes: workers ? Math.min(limits.maxBytes, limits.bufferBytes) : limits.maxBytes`, §4.6), `src/routes.ts` or `src/pickers.ts` (four routes), `src/extensions.ts` (the four preset files with the existing gate)
- Create: `packages/emdash-pro/src/presets/contentful.json`, `sanity.json`, `strapi.json`, `ghost.json` (byte-for-byte copies via `sync-shared.mjs`, which also re-pins the connectors package's fixtures at Task 3's commit)
- Modify: `packages/emdash-pro/package.json` (keywords, core range `~<Task 2's minor>`), `README.md` ("Outbound hosts", §8; the Workers note, §4.6), `CHANGELOG.md`
- Test: `packages/emdash-pro/test/providers.test.ts`, `test/pickers.test.ts`, `test/forms.test.ts`, `test/presets.test.ts`, `test/index.test.ts`

**Interfaces:**
- Consumes: Task 2 (`sources`, `presets/list` filter, `suggest.translationOf`); Task 3 (the preset files); Tasks 6-9 (connectors and picker functions); W1 Task 11 (`pickerRoutes`, the gate, preset wiring); W3 Task 8 (`createExtensionFetch`).
- Produces: `pickerRoutes(gate)` gains `pro/contentful/content-types`, `pro/contentful/locales`, `pro/sanity/types`, `pro/strapi/locales`, each asking the gate first.

- [ ] **Step 1: Write the failing tests:** "the Workers entry registers contentful, sanity, strapi and ghost"; "on Workers a connector gets min(maxBytes, bufferBytes) as maxBytes; on Node, maxBytes" (limits `{ maxBytes: 100 MiB, bufferBytes: 32 MiB }` → 32 MiB and 100 MiB); "Strapi and Ghost get the core's guarded fetch, never globalThis.fetch"; "each shipped preset equals its pinned shared copy"; "presets/list for a ghost source lists rss, google-merchant and ghost"; "each form's suggest.translationOf is _id, _id, _translationOf, absent"; "each picker asks the licence gate first"; "the Ghost form refuses both keys at once".
- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL.
- [ ] **Step 3:** Implement against the local core build.
- [ ] **Step 4:** Run the Pro DoD. Then, in the plugin repo with this build linked into `sites/dev-cf`, run `pnpm test:cf`: `sources/kinds` shows the four kinds. Expected: PASS.
- [ ] **Step 5:** Commit on `emdash-pro-wave-6`; PR "Offer Contentful, Sanity, Strapi and Ghost sources in Flux Importer Pro for EmDash".

---

### Task 11: WordPress Pro: rich-text converters

**Files (WordPress Pro repo):**
- Create: `src/Connectors/RichText/HtmlWriter.php`, `ContentfulRichText.php`, `SanityPortableText.php`, `StrapiBlocks.php`
- Modify: `src/Connectors/Notion/NotionBlocks.php` (uses `HtmlWriter`), `tests/Fixtures/shared/` (copy and `SOURCE`)
- Test: `tests/Unit/Connectors/RichText/*Test.php`, `tests/Unit/Connectors/Notion/NotionBlocksTest.php` (existing, unchanged)

**Interfaces:**
- Consumes: Task 1 (the `rich-text/` fixtures); W3 Task 14 (`NotionBlocks`).
- Produces: `HtmlWriter::escape(string): string`, `::text(string $text, array $marks, ?string $href): string`, `::figure(array $img): string` (`''` for a non-http `src`); `ContentfulRichText::toHtml(array $doc, array $assets): string`; `SanityPortableText::toHtml(array $blocks, array $assets): string`; `StrapiBlocks::toHtml(array $blocks, array $mediaByHash): string`.

- [ ] **Step 1: Write the failing tests:** every `rich-text/*` case byte-equal to its `.html`; "never writes raw HTML or an unsafe link"; "an image with a non-http src writes nothing"; "writes an apostrophe as it is"; the Notion block suite still passes.
- [ ] **Step 2:** Run `composer test`. Expected: FAIL.
- [ ] **Step 3:** Implement with `htmlspecialchars($text, ENT_COMPAT)`, as `connectors.md` §3.4 says (`&amp;`, `&lt;`, `&gt;`, `&quot;` only).
- [ ] **Step 4:** Run the WordPress DoD locally. Expected: PASS.
- [ ] **Step 5:** Commit on `rich-text-converters`; PR "Convert Contentful, Sanity and Strapi rich text to HTML".

---

### Task 12: WordPress Pro: Contentful

**Files:** Create `src/Connectors/Contentful/ContentfulClient.php`, `ContentfulValues.php`, `ContentfulProvider.php`, `ContentfulStep.php`, `ContentfulPickers.php`. Test `tests/Unit/Connectors/Contentful/ContentfulProviderTest.php` (every case, in steps of a 5 s budget).

**Interfaces:**
- Consumes: Task 11 (`ContentfulRichText`); W1 Task 15 (`ApiHttp` + `HostGuard` with the four hosts, `JsonlWriter`, `Backoff`).
- Produces: `ContentfulProvider` (kind `contentful`); REST `flux-importer-pro/v1/contentful/content-types` and `…/locales`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "the cursor and the records written survive a step boundary"; "a rate-limit wait crosses steps through retryAt"; "attachment id changes only when file.url changes"; "keeps at least 100 ms between requests".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.1 and Wave 1 §7's step rules.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `contentful-connector`; PR "Add the Contentful connector".

---

### Task 13: WordPress Pro: Sanity

**Files:** Create `src/Connectors/Sanity/SanityClient.php`, `SanityValues.php`, `SanityProvider.php`, `SanityStep.php`, `SanityPickers.php`. Test `tests/Unit/Connectors/Sanity/SanityProviderTest.php`.

**Interfaces:**
- Consumes: Task 11 (`SanityPortableText`); W1 Task 15.
- Produces: `SanityProvider` (kind `sanity`); REST `flux-importer-pro/v1/sanity/types`; `SanityClient::API_VERSION = 'v2025-02-19'`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "the last _id and the key order survive a step boundary"; the Task 7 shape tests.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.2. The first-appearance key order lives in the cursor; the null fill runs in the last step, as GraphQL's does (W3 Task 13).
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `sanity-connector`; PR "Add the Sanity connector".

---

### Task 14: WordPress Pro: Strapi

**Files:** Create `src/Connectors/Strapi/StrapiClient.php`, `StrapiValues.php`, `StrapiProvider.php`, `StrapiStep.php`, `StrapiPickers.php`. Test `tests/Unit/Connectors/Strapi/StrapiProviderTest.php`.

**Interfaces:**
- Consumes: Task 11 (`StrapiBlocks`); W3 Task 11 (`OpenHttp` over `GuardedHttp`).
- Produces: `StrapiProvider` (kind `strapi`); REST `flux-importer-pro/v1/strapi/locales`.

- [ ] **Step 1: Write the failing tests:** each case through steps; the Task 8 tests.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.3.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `strapi-connector`; PR "Add the Strapi connector".

---

### Task 15: WordPress Pro: Ghost

**Files:** Create `src/Connectors/Ghost/GhostToken.php`, `GhostClient.php`, `GhostProvider.php`, `GhostStep.php`. Modify `tests/Fixtures/shared/` (copy and `SOURCE` at Task 1's commit). Test `tests/Unit/Connectors/Ghost/GhostTokenTest.php`, `GhostProviderTest.php`.

**Interfaces:**
- Consumes: Task 1 (`ghost-jwt.json`, the exchanges); W3 Task 11 (`OpenHttp`).
- Produces: `GhostProvider` (kind `ghost`); `GhostToken::make(string $adminKey, int $now): array{token: string, expires: int}` (`hash_hmac('sha256', …, true)`, base64url without padding).

- [ ] **Step 1:** Copy Task 1's `docs/shared/fixtures/connectors/ghost/` and `ghost-jwt.json` into `tests/Fixtures/shared/` and set `SOURCE` to Task 1's commit, as Task 11 does (whichever merges second rebases).
- [ ] **Step 2: Write the failing tests:** the vector byte for byte; each case through steps; "the token is renewed across steps when less than 60 s is left"; "never quotes the current token back"; "writes no e-mail address"; "joins a subdirectory install"; "a redirect is CONNECT_FAILED naming its target without query or key". Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.4.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `ghost-connector`; PR "Add the Ghost connector".

---

### Task 16: WordPress Pro: registration, presets and version gate

**Files:**
- Modify: `src/Plugin.php` (register the four providers and their picker routes behind the gate; `freePluginIsCurrent` and `oldFreePluginNotice()` gain the `Presets::offeredFor` check), `src/Presets/PresetRegistry.php` (the four files), readme "Outbound hosts" and FAQ, `tests/Fixtures/shared/` (re-pin at Task 3's commit)
- Create: `presets/contentful.json`, `sanity.json`, `strapi.json`, `ghost.json` (pinned copies)
- Test: `tests/Unit/PluginTest.php`, `tests/Unit/Presets/PresetRegistryTest.php`, `tests/Integration/Wave6ProvidersTest.php`

**Interfaces:**
- Consumes: Task 3 (the preset files); Task 4 (`offeredFor`); Tasks 12-15.
- Produces: the gate rule "the four providers and presets only with a free plugin that has `Presets::offeredFor`".

- [ ] **Step 1: Write the failing tests:** "adds no Wave 6 provider or preset to an older free plugin, and the notice names the update"; "each shipped preset equals its pinned shared copy"; "the picker routes need manage_options and the REST nonce"; "sources/kinds lists the four kinds with their forms".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD locally. Expected: PASS.
- [ ] **Step 5:** Commit on `wave-6-providers`; PR "Offer Contentful, Sanity, Strapi and Ghost sources in Flux Importer Pro for WordPress".

---

### Task 17: Release prep

**Files:**
- Plugin repo: `packages/emdash/package.json`, `src/meta.ts`, `tests/unit/definition.test.ts` → the next minor; first-release rows in `connectors.md`, `template-format.md` and the presets README.
- Pro repo: `packages/emdash-pro/package.json` (version, core pin), `CHANGELOG.md`, the tarball under `releases/`.
- WordPress free: `fluximporter.php`, `readme.txt` → the next minor.
- WordPress Pro: `flux-importer-pro.php`, changelog → the next minor.
- Site:
  - docs pages `src/content/docs/emdash/pro/contentful.md`, `sanity.md`, `strapi.md`, `ghost.md` and their twins under `wordpress/pro/`;
  - each covers auth (where to make the token or key, the least privilege), the fields, what each field type becomes, rich text, locales and `translationOf` (importing linked types such as authors in each locale), change detection, limits, the Workers subrequest arithmetic and the Paid-plan note (EmDash, §4.6), the outbound hosts (EmDash), errors and what each asks the user to do;
  - Contentful: Markdown `Text` bodies and `_fieldTypes` (§11 D7); Strapi: Strapi 5 only, the `populate` fragment, Markdown vs Blocks, a base path, one child map over a repeatable component; Sanity: `baseLanguage` and one child map; Ghost: Content key vs Admin key, members-only posts and newsletters, embeds (§11 D10), hosted files to move first, a subdirectory install, keeping old URLs for redirects;
  - `emdash/reference/presets` (or the template-format page): the `sources` key;
  - `src/data/integrations.ts` flips the four to `Available` at release.

**Interfaces:**
- Consumes: every earlier task merged.

- [ ] **Step 1:** Run the shared-fixture parity check from one plugin commit: `--check`; WordPress free `composer test`, Pro `pnpm test` and WordPress Pro `composer test`, each with `SOURCE` equal to that commit. Expected: all PASS. Any failure holds back both platforms.
- [ ] **Step 2:** Run every repo's DoD, plus `pnpm test:integration` and `pnpm test:cf`.
- [ ] **Step 3:** Import from local emulators on both platforms, with the preset applied to the blog collection or post type, a real import and a re-run showing `unchanged`:
  - **Ghost:** the official `ghost` Docker image (SQLite, development mode) pinned by digest, with made-up posts (one members-only, one email-only newsletter) created through its Admin API. Confirms F10 and F12.
  - **Strapi 5:** Strapi has no official application image, so build one in a scratch folder under `.superpowers/wt/` with `npx create-strapi@<a version at least 14 days old>` and its blog example, run it with `npm run develop`, and add a Read-only API token. Nothing from it is committed. Confirms F8.
- [ ] **Step 4 (open question 1):** once the capture accounts exist, run the manual live check by hand: confirm F2, F3, F4 and F6 against the owner's Contentful space and Sanity project, and re-record the Contentful and Sanity exchanges from the real responses, with every secret replaced by its test value. A changed fixture is a contract change: open the plugin PR and the three re-pin PRs. Any failed fact is fixed on both platforms before the go; a confirmed F2 adds `preview.eu.contentful.com` and an EU preview case on both platforms. If the owner said no, skip this step: EU preview stays refused, and Step 5 writes the "unconfirmed" lines of §12 into the release notes, the Pro changelog and the docs pages.
- [ ] **Step 5:** Open the version and docs PRs: "Release <version>" on the plugin and both WordPress repos, "Release Flux Importer Pro <version> for EmDash", and "Document the Wave 6 migration integrations" on the site. Merge the docs PR only when the release is live.
- [ ] **Step 6:** Ask the owner for the go on each publish and tag, and publish nothing without it. After the go: the core tag (npm via `release.yml`), the Pro release, both WordPress releases, then the site's `sync-version.yml`.

---

### Tasks 18-25: Articles (gated: start only when the Wave 6 release is live)

Each article is its own task and PR on the site repo, and all eight can run in parallel. Each follows the same steps:

- [ ] **Step 1:** Run the keyword check (`.superpowers/sdd/articles/2026-12-09-site-articles-design.md`). It picks the title, slug and angle ("migrate X to EmDash" or "import X into EmDash"), not whether the page exists.
- [ ] **Step 2:** Capture from a real import (open question 2 gives the accounts). Take screenshots at 1280 wide in the existing style. Record two or three animations (connecting, the preset's mapping, the run result) with W1 Task 19's `tools/animations`, each at most 1,048,576 bytes, with a poster.
- [ ] **Step 3:** Write it per the guides design:
  - say first what the free plugin already does (§13 "Free first"), then show what Pro adds;
  - a `GuideCTA placement="top" integration="<slug>"` and an end `GuideCTA`;
  - links to the docs page, `/pricing/` and the other platform's article.
- [ ] **Step 4:** Run the site DoD, and check the page's weight against an existing guide (only lazy media added). The owner requests indexing in Search Console after deploy.

| Task | File under `src/content/docs/guides/` | Source for capture | PR |
| --- | --- | --- | --- |
| 18 | `migrate-contentful-to-emdash.mdx` | the owner's Contentful space | "Add the Contentful migration guide for EmDash" |
| 19 | `migrate-contentful-to-wordpress.mdx` | the same | "Add the Contentful migration guide for WordPress" |
| 20 | `migrate-sanity-to-emdash.mdx` | the owner's Sanity project | "Add the Sanity migration guide for EmDash" |
| 21 | `migrate-sanity-to-wordpress.mdx` | the same | "Add the Sanity migration guide for WordPress" |
| 22 | `migrate-strapi-to-emdash.mdx` | the local Strapi 5 of Task 17 with Strapi's blog example | "Add the Strapi migration guide for EmDash" |
| 23 | `migrate-strapi-to-wordpress.mdx` | the same | "Add the Strapi migration guide for WordPress" |
| 24 | `migrate-ghost-to-emdash.mdx` | the local Docker Ghost of Task 17, or the owner's Ghost(Pro) trial | "Add the Ghost migration guide for EmDash" |
| 25 | `migrate-ghost-to-wordpress.mdx` | the same | "Add the Ghost migration guide for WordPress" |

Assets go under `src/assets/guides/<slug>/`. Each task also updates `src/data/integrations.ts` to link its card to the article (the last of each pair links both). If the facts shipped unconfirmed (open question 1 answered no), the Contentful and Sanity tasks confirm them during capture, and a fact that fails opens a fix PR on both platforms before the article publishes.

---

## Open questions for the owner

The design's §14 list, repeated here. Most important first; each has the default the builder takes if there is no answer.

1. **One manual live check before the go.** *Default:* yes, once the capture accounts exist: confirm F2-F4, F6, F8 and F10 and re-record the Contentful and Sanity exchanges from real responses, by hand, before release.
2. **Test spaces and accounts.** *Default:* the owner creates a free Contentful space (a small blog model with a second locale, a delivery and a preview token) and a free Sanity project (blog template, two languages, a Viewer robot token), keys in 1Password; Strapi and Ghost run locally in Docker, with no accounts.
3. **The Ghost Admin key**, a full-access secret that members-only posts and newsletters need. *Default:* support both keys; the form and docs recommend a dedicated Custom Integration for the move, deleted afterwards, and the Content key for public-only sites.
4. **Ghost content beyond published posts.** *Default:* with the Admin key, import email-only newsletters (status `sent`) with the published posts; Ghost-hosted video, audio and file cards keep their links to the old site, and the docs say to move those files before shutting Ghost down.
5. **Workers Free plan.** *Default:* accept that large migrations on Workers need the Paid plan, and say so in the docs and articles; no fetch splitting.
6. **Markdown bodies** (Contentful `Text`, Strapi Markdown). *Default:* HTML stays the preset's default; the form help, Contentful's `_fieldTypes` and the docs tell users to switch a Markdown body (D7).
7. **Release train.** *Default:* its own minor after Wave 3 (core, EmDash Pro, WordPress free and Pro), not held for Wave 5.
8. **Strapi 4.** *Default:* Strapi 5 only, Strapi 4 refused with a clear message (D9); add it later only if users ask.
9. **Authors as EmDash bylines.** *Default:* not in Wave 6. Presets can't carry `bylines`, so authors stay a reference (Ghost: text); a user can map bylines by hand on EmDash.
10. **Drafts.** *Default:* published content only by default; drafts are opt-in per CMS (Contentful preview token, Sanity `drafts`, Strapi `status=draft`, Ghost `status=all`).
11. **What is dropped from rich text** (Contentful embedded entries, Sanity custom blocks other than images and code, Ghost embed cards). *Default:* dropped and documented (D10); common ones can be mapped later if users ask.
12. **Ghost(Pro) for the Ghost articles.** *Default:* no; capture from local Docker Ghost with a members-only post and a newsletter, and mention Ghost(Pro) in the text.
13. **Article titles.** *Default:* the keyword check decides between "Import X into …" and "Migrate X to …" per article.
14. **"Connect Contentful" through OAuth.** *Default:* not in Wave 6; revisit after Wave 5.
15. **D1-D11.** *Default:* accepted as recommended.

---

## Self-review notes

- **Spec coverage.**
  - §2 (earlier waves): Global Constraints.
  - §3.1: Tasks 1, 2, 3, 4, 10, 16. §3.2: Tasks 1, 2, 4, 10.
  - §4.1: Tasks 6, 12. §4.2: Tasks 7, 13. §4.3: Tasks 8, 14. §4.4: Tasks 9, 15. §4.5: Tasks 1, 6-9, 12-15. §4.6: Tasks 1, 2 (the 512 KiB test), 10 (README), 17 (docs).
  - §5: Tasks 1, 5, 11. §6: Tasks 3, 4, 10, 16. §7: Task 17 (docs), open question 14. §8: Task 10 (README), Task 16 (readme), Task 17.
  - §9: Tasks 2, 6, 7, 8, 17. §10: Task 17 (docs examples). §11: owner review. §12: Task 17 Steps 3 and 4, Tasks 18-25. §13: Tasks 18-25. §14: Task 17, open questions.
- **Names used across tasks** are those of the Interfaces blocks: `offeredFor`, `listPresets`, `ProviderSuggest.translationOf`, `MARK_ORDER`, `textHtml`, `figureHtml`, `isLoadable`, `contentfulRichTextToHtml`, `portableTextToHtml`, `strapiBlocksToHtml`, `strapiImageHashes`, `isStrapiBlocks`, `isPortableText`, `contentful`, `contentfulAttachmentId`, `listContentfulContentTypes`, `listContentfulLocales`, `sanity`, `SANITY_API_VERSION`, `normaliseSanity`, `listSanityTypes`, `strapi`, `strapiBase`, `parsePopulate`, `strapiMediaId`, `normaliseStrapi`, `listStrapiLocales`, `ghost`, `ghostBase`, `ghostAdminToken`, `parseAdminKey`, `HtmlWriter`, `ContentfulRichText`, `SanityPortableText`, `StrapiBlocks`, `GhostToken`.
- **Task count:** 25, in seven groups (G0-G6).
