# Pro integrations, Wave 6 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. See "Order and parallel work" for which tasks may run at the same time. Each task stands alone: its Interfaces block names everything it uses from other tasks.

**Goal:** Ship the Contentful, Sanity, Strapi and Ghost migration integrations (a connector and a preset each) in Flux Importer Pro on EmDash and WordPress in one release, then write their eight articles.

**Architecture:** The shared contract changes first: four connector kinds, three rich-text-to-HTML mappings, the Ghost JWT vector, recorded exchanges, and one optional preset key (`sources`). Each free core then learns `sources` (EmDash also proposes `translationOf` from `suggest.key`). The Pro packages add a shared rich-text writer with three converters, the four connectors (Node-free on EmDash, so they run on Workers), their pickers and the four preset files, behind the licence gate. Every connector writes Wave 1's API records; rich text arrives as HTML, which EmDash's existing converter turns into Portable Text and WordPress stores through `wp_kses_post`.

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
  - guarded HTTP and `openClient` / `OpenHttp`: W3 Tasks 2, 4, 9, 11; HTML image identity: W3 Tasks 3, 10; Notion's HTML writer: W3 Task 7;
  - the articles need W1 Tasks 18 and 19.

  Wave 6 needs nothing from Wave 5 (§7). Child records (Wave 4) are used only in docs examples, so the docs task waits for the Wave 4 release.
- **Git.** Every change lands through a branch and a PR merged into `main`. Branch names describe the work, with no `claude`, AI, bot or model names. Commits, PR titles and PR bodies carry no AI attribution (no `Co-Authored-By`, no "Generated with"). Stage files by name, never `git commit -a`. Worktrees and scratch go under `.superpowers/wt/`. `cat` is aliased to `cat -n`: write files with the editor tools, never heredocs. Git goes over Windows `ssh.exe`.
- "Every integration ships on EmDash and WordPress in the same release wave, under the same shared contract." "A wave releases only when both platforms pass the same fixtures. A slip on one platform holds back the other."
- "No free feature is taken away." "Free imports behave the same with or without Pro." The `sources` key is optional and dormant (§3, D2).
- "Each connector refuses to run without an active licence, as the current connectors do." This includes every picker route.
- "Nothing upstream deletes anything by default." Presets never set `rules.missing`.
- "Automated tests use recorded API responses and fixtures, never live accounts."
- "Each npm publish, tag and live licence-service release still waits for the owner's go."
- Articles: real imports only, animations "at most about 1 MB", lazy-loaded with a poster and alt text, `prefers-reduced-motion` respected, recorded locally in WSL. "The site sells software only." The product is "Flux Importer Pro", never "Flux Pro".
- Secrets (`token`, `contentKey`, `adminKey`) are write-only and never in a URL (Ghost's Content key is the one exception the Content API requires: it is sent as `key=` and never logged). Quoted upstream text goes through `quoteSafely`, cut to 500 characters.
- **Limits.** Connect 15 s per request; total 120 s per fetch; the site's size limit on the output. Codes: `BAD_CONFIG`, `CONNECT_FAILED`, `AUTH_FAILED`, `NOT_FOUND`, `TOO_LARGE`, `TIMEOUT`, `RATE_LIMITED`.
- **Hosts.** Contentful and Sanity are pinned (§8). The Strapi URL and the Ghost admin domain go only through the core's guard: public addresses, private in development, never a redirect.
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

1. **Rich text must never let markup through.** Contentful `hyperlink` URIs, Sanity `link` annotations and Strapi `link` nodes with `javascript:` or `data:` schemes keep their text only; text holding `<script>` is escaped. Tests: Task 5 and Task 11 ("never writes raw HTML or an unsafe link", every `rich-text/*` case byte-equal).
2. **Media identity across re-runs.** A second fetch of unchanged content must not download any asset again, and a Contentful asset replaced under the same ID must be downloaded once. Tests: Task 6 ("attachment id changes only when file.url changes"), Tasks 7 and 8 (identity cases), Task 12-14 twins, and the `assets-stable` exchange cases.
3. **Paging that never loops or skips.** Contentful's cursor `pages.next`, Sanity's `_id > $lastId`, Strapi's `pageCount` with a lower `maxLimit`, Ghost's `meta.pagination.next`. Tests: the `paging*` cases of each connector, Strapi's `max-limit-lower`, Contentful's `response-too-big`.
4. **Typed hosts that point inside the network** (Strapi and Ghost URLs): refused before any request in production, allowed in development. Tests: Tasks 8 and 9 ("a guard refusal is CONNECT_FAILED"), Tasks 14 and 15 twins.
5. **The Ghost JWT** is exact, short-lived and never logged. Tests: Task 9 and Task 15 (`ghost-jwt.json` byte for byte; "a new token when less than 60 s is left"; "the Authorization header never appears in an error message").

---

## Facts this plan relies on

| # | Fact | Status |
| --- | --- | --- |
| F1 | Presets apply to any staged upload: `presets/apply` takes an `uploadId`, not a source kind (`packages/emdash/src/plugin/presets.ts`). | Read in the code |
| F2 | The preset loader refuses unknown keys (`presetProblems`, `engine/presets.ts`), so `sources` needs a core change first. | Read in the code |
| F3 | The Map step has a `translationOf` row when the target names a translation locale (`admin/wizard/map/FieldsPane.tsx`). | Read in the code |
| F4 | The core converter knows `h1`-`h6`, `blockquote`, `pre`/`code`, `figure`/`figcaption`, `sup`/`sub`, tables flattened (`engine/portable-text.ts`); a field's HTML is capped at 512 KiB. | Read in the code |
| F5 | Notion's writer exports `escapeHtml`, `isLinkable` and `richTextHtml` (`packages/connectors/src/api/notion/blocks.ts`). | Read in the code |
| F6 | Vendor facts §12 F1-F10, with F2, F3, F4, F6, F8 and F10 confirmed at capture. | Docs, 2026-12-23 |

## Decisions this plan makes

| Topic | Decision |
| --- | --- |
| Where the code lives | `packages/connectors/src/api/rich-text/` (`html.ts`, `contentful.ts`, `sanity.ts`, `strapi.ts`), `src/api/contentful.ts`, `sanity.ts`, `strapi.ts`, `ghost.ts`, `ghost-jwt.ts`, exported from `@fluximporter/connectors/api`; `apiConnectors` gains the four kinds. |
| Shared HTML writer | Notion's `escapeHtml`, `isLinkable` and mark nesting move to `rich-text/html.ts`; `notion/blocks.ts` imports them. Notion's fixtures must still pass unchanged. |
| Picker routes | EmDash `pro/contentful/content-types`, `pro/contentful/locales`, `pro/sanity/types`, `pro/strapi/locales`; WordPress the same paths under `flux-importer-pro/v1/`. |
| Version constants | `SANITY_API_VERSION = "v2025-02-19"`, `GHOST_ACCEPT_VERSION = "v5.0"`. |
| Preset files | `docs/shared/presets/contentful.json`, `sanity.json`, `strapi.json`, `ghost.json`; shipped in `packages/emdash-pro/src/presets/` and WordPress Pro `presets/`. |
| Versions | Set in Task 17 to the next minor of each package at that time. `@fluximporter/emdash-pro` depends on `~<that core minor>`, which has `sources`. |

## Order and parallel work

```
Task 1 (contract, exchanges, rich-text fixtures) ─┬─ EmDash core: 2 → 3 (preset files + fixtures)
                                                  ├─ WordPress free: 4
                                                  ├─ Pro: 5 → (6 ∥ 7 ∥ 8);  9 ────────────┐
                                                  │                         10 (needs 2, 3, 6-9)
                                                  └─ WP Pro: 11 → (12 ∥ 13 ∥ 14);  15 ─── 16 (needs 3, 4, 12-15)
Task 17 (release prep) ─ after 10 and 16
Tasks 18-25 (articles) ─ gated on the live release, all parallel
```

| Group | Tasks | Starts when |
| --- | --- | --- |
| G0 | 1 | the earlier-wave tasks above are merged |
| G1 | 2, 4, 5, 9, 11, 15 | Task 1 merged |
| G2 | 3 (after 2); 6 ∥ 7 ∥ 8 (after 5); 12 ∥ 13 ∥ 14 (after 11) | as noted |
| G3 | 10 (after 3, 6, 7, 8, 9); 16 (after 3, 4, 12, 13, 14, 15) | as noted |
| G4 | 17 (after 10 and 16) | |
| G5 | 18 ∥ 19 ∥ 20 ∥ 21 ∥ 22 ∥ 23 ∥ 24 ∥ 25 | the release is live |

Ghost (Tasks 9 and 15) passes HTML through and needs no converter, so it starts with G1. Tasks 5-9 don't import the core: they take the guarded fetch as an injected function. Task 10 needs a core build with Task 2: use a workspace link or a pre-release tarball, never a publish.

---

### Task 1: Shared contract, recorded exchanges and rich-text fixtures

**Files (plugin repo):**
- Modify: `docs/shared/connectors.md`:
  - section 1 (four rows, all direct everywhere);
  - new sections 2.14 Contentful, 2.15 Sanity, 2.16 Strapi, 2.17 Ghost (§4.1-§4.4);
  - section 2's secret names gain `contentKey` and `adminKey`;
  - section 3.3's list of API-record connectors;
  - new section 3.5, rich text (§5.2-§5.5, word for word);
  - section 4 (§4.5); section 7 (no new code);
  - section 9: the next free D numbers for §11 D1, D3, D8 (Wave 5 may take numbers first: rebase and renumber).
- Modify: `docs/shared/presets/README.md` (the `sources` key and the `presets/list` filter, §3.1), `docs/shared/template-format.md` (a note in section 5 that EmDash proposes `translationOf` from `suggest.key`, §3.2)
- Create:
  - `docs/shared/fixtures/connectors/contentful/<case>/`, `sanity/<case>/`, `strapi/<case>/`, `ghost/<case>/` (`exchange.json`, `expected.jsonl` or `expected.json`);
  - `docs/shared/fixtures/connectors/ghost-jwt.json` (a throwaway Admin key marked test-only, a fixed clock, the exact token);
  - `docs/shared/fixtures/rich-text/contentful/<case>.json` + `.html`, `rich-text/sanity/<case>.json` + `.html`, `rich-text/strapi/<case>.json` + `.html` (each `.json` holds the input and, where images appear, the asset map the converter is given).
- Modify: `docs/shared/fixtures/README.md` and `docs/shared/fixtures/connectors/README.md` (rows; "hand-written and normative"), `packages/emdash/scripts/shared-fixtures.mjs` (`--check`: every `rich-text/**/<case>.json` has its `.html`; every new `exchange.json` parses)
- Test: `packages/emdash/tests/unit/shared-fixtures.test.ts` (existing; runs `--check`)

**Interfaces:**
- Produces:
  - **Exchange layout:** Wave 1's and Wave 3's, unchanged.
  - **The cases.**
    - `contentful`: `entries-basic`, `paging-cursor`, `paging-skip-fallback`, `all-field-types`, `rich-text-field`, `assets-resolved`, `asset-not-resolvable`, `assets-stable`, `asset-replaced`, `locale-fr`, `locale-fallback`, `tags`, `preview-api`, `eu-region`, `response-too-big`, `check-unchanged`, `check-changed-asset`, `full-due`, `rate-limited-reset`, `rate-limited-thrice`, `token-invalid`, `content-type-missing`, `name-collision`, `picker-content-types`, `picker-locales`.
    - `sanity`: `documents-basic`, `paging-by-id`, `portable-text-field`, `images-and-files`, `asset-missing`, `references`, `slug-objects`, `nested-arrays`, `drafts-perspective`, `language-filter`, `field-level-i18n-v5`, `field-level-i18n-v4`, `translation-of`, `public-no-token`, `union-keys`, `check-unchanged`, `check-changed`, `rate-limited`, `token-invalid`, `dataset-missing`, `query-error`, `picker-types`.
    - `strapi`: `v5-basic`, `v4-attributes`, `paging`, `max-limit-lower`, `blocks-field`, `markdown-field`, `media-relative-url`, `media-absolute-url`, `relations`, `components-and-dynamic-zone`, `locale`, `draft-status`, `populate-fragment`, `populate-refused`, `public-no-token`, `check-unchanged`, `check-changed`, `forbidden`, `collection-missing`, `guard-refused`, `picker-locales`, `picker-locales-forbidden`.
    - `ghost`: `content-key-posts`, `content-key-pages`, `members-only-hidden`, `admin-key-posts`, `admin-status-all`, `paging`, `tags-and-authors`, `dates-with-offset`, `jwt-renewed`, `check-unchanged`, `check-changed`, `bad-key`, `not-ghost`, `guard-refused`, `rate-limited`.
    - `rich-text/contentful`: one case per row of §5.3, plus `marks-all`, `marks-nesting`, `unsafe-links`, `list-item-paragraphs`, `table-header-row`, `empty-document`.
    - `rich-text/sanity`: one case per row of §5.4, plus `list-levels`, `list-mixed`, `unsafe-links`, `newlines`, `custom-blocks-dropped`.
    - `rich-text/strapi`: one case per row of §5.5, plus `nested-list-first`, `unsafe-links`, `modifiers-all`.

- [ ] **Step 1:** Write the contract text. Copy §5.2-§5.5 into `connectors.md` §3.5 word for word, and §3.1 into the presets README.
- [ ] **Step 2:** Write the exchanges from the reference pages cited in §4 and §15. Contentful asset IDs in `expected.jsonl` are computed once with a throwaway Node script outside the repo (`node:crypto` SHA-256), then the script is deleted.
- [ ] **Step 3:** Write `ghost-jwt.json`: a made-up key (`id` 24 hex, `secret` 64 hex), `now` `2026-12-01T12:00:00Z`, and the token computed once with `node:crypto` HMAC outside the repo.
- [ ] **Step 4:** Write the rich-text cases by hand, following §5 exactly.
- [ ] **Step 5:** Add the `--check` file checks. Run `node packages/emdash/scripts/shared-fixtures.mjs --check`. Expected: exit 0. Delete one `rich-text/sanity/*.html`, run again, expect exit 1 naming the case. Revert.
- [ ] **Step 6:** Commit on branch `wave-6-contract`; PR "Add the Wave 6 migration integrations to the shared contract".

```bash
git add docs/shared/connectors.md docs/shared/template-format.md docs/shared/presets/README.md docs/shared/fixtures/connectors docs/shared/fixtures/rich-text docs/shared/fixtures/README.md packages/emdash/scripts/shared-fixtures.mjs
git commit -m "Add the Wave 6 migration integrations to the shared contract"
```

---

### Task 2: EmDash core: preset `sources` and the `translationOf` proposal

**Files:**
- Modify: `packages/emdash/src/engine/presets.ts` (`PresetFile.sources?`, `presetProblems` checks it, `offeredFor`), `packages/emdash/src/plugin/presets.ts` (`listPresets(presets, sourceKind?)`), `packages/emdash/src/plugin/routes.ts` (`presets/list` input), `packages/emdash/src/admin/api.ts`, `src/admin/wizard/source/TemplatePicker.tsx` (sends the source's kind), `src/admin/wizard/map/FieldsPane.tsx` or its state (the proposal)
- Test: `packages/emdash/tests/unit/presets.test.ts`, `tests/unit/plugin-presets.test.ts`, `tests/admin/template-picker.test.tsx`, `tests/admin/map-step.test.tsx`

**Interfaces:**
- Consumes: W1 Task 7 (`PresetFile`, `presetProblems`, `listPresets`); W1 Task 6 (`ProviderSuggest.key`).
- Produces:

```ts
// engine/presets.ts
export const PRESET_SOURCES_DEFAULT: readonly string[] = ["url", "upload"];
// PresetFile gains: sources?: string[]   (1-16 items; "url" | "upload" | /^[a-z0-9-]{1,64}$/)
export function offeredFor(preset: PresetFile, sourceKind: string): boolean;
// plugin/presets.ts
export function listPresets(presets: Presets | null, sourceKind?: string): { presets: { id: string; label: string; description: string }[] };
```

- [ ] **Step 1: Write the failing tests**

```ts
it("accepts sources and refuses an empty list, 17 items or a bad kind", () => { /* presetProblems */ });
it("a preset without sources is offered for url and upload only", () => {
  expect(offeredFor(rss, "url")).toBe(true);
  expect(offeredFor(rss, "contentful")).toBe(false);
});
it("presets/list with sourceKind lists only the presets offered for it; without, lists all", () => { /* … */ });
it("presets/apply ignores sources", async () => { /* ghost preset applied to an upload still chooses its variant */ });
// admin
it("the preset group lists the Contentful preset for a contentful source only", async () => { /* … */ });
it("proposes suggest.key for the translationOf row", async () => { /* target with translation locale, sample has _id → { from: "_id" } */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/emdash exec vitest run tests/unit/presets.test.ts tests/unit/plugin-presets.test.ts tests/admin/template-picker.test.tsx tests/admin/map-step.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement as §3. The existing preset fixtures regenerate byte-identical.
- [ ] **Step 4:** Run the tests and the plugin DoD. Expected: PASS; `git diff --stat docs/shared/fixtures` empty.
- [ ] **Step 5:** Commit on `preset-sources`; PR "Offer each preset only for the sources it reads".

---

### Task 3: Shared preset files and preset fixtures

**Files (plugin repo):**
- Create: `docs/shared/presets/contentful.json`, `sanity.json`, `strapi.json`, `ghost.json` (§6, with `sources`), `docs/shared/fixtures/presets/<case>.jsonl` (`contentful-blog`, `contentful-custom`, `sanity-blog`, `sanity-custom`, `strapi-v5-blog`, `strapi-markdown`, `ghost-posts`, `ghost-pages`, `ghost-members-hidden`, `not-a-cms`)
- Generate: `docs/shared/fixtures/presets/<case>.expected.json`; `docs/shared/fixtures/preset-cases.json` (new cases)
- Modify: `docs/shared/presets/README.md` (table rows; "How the shipped presets read their records")
- Test: `packages/emdash/tests/unit/shared-fixtures.test.ts`, `tests/unit/presets.test.ts` (the new files load)

**Interfaces:**
- Consumes: Task 2 (`sources`); Task 1 (the output keys of §4).
- Produces: the four preset files, normative for both platforms.

- [ ] **Step 1: Write the failing tests:** "every shipped preset loads without problems"; "ghost-posts maps title, html, tags (public only), feature_image with its alt, url to source_url"; "contentful-custom leaves content and image unmatched and names their expressions"; "not-a-cms gives PRESET_NO_MATCH for each of the four".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Write the files. Role expressions read the first non-empty name (`title ? title : name ? name : headline`). Ghost's `tags` taxonomy reads `tags[visibility = "public"].name`.
- [ ] **Step 4:** Generate the expected files, run `--check` and the DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `wave-6-presets`; PR "Add the Contentful, Sanity, Strapi and Ghost presets".

---

### Task 4: WordPress free: preset `sources`

**Files (WordPress free repo):**
- Modify: `src/Template/Presets.php` (validation, `offeredFor`), `TemplatesEndpoint.php` (`presets?sourceKind=`), `assets/admin/js/imports/wizard/source/TemplatePicker.jsx`, `tests/Fixtures/shared/` (copy and `SOURCE`)
- Test: `tests/Unit/Template/PresetsTest.php`, `tests/WordPress/Api/PresetsEndpointTest.php`, `assets/admin/js/imports/wizard/source/__tests__/TemplatePicker.test.jsx`

**Interfaces:**
- Consumes: W1 Task 14 (`Presets`, filter `flux_importer/presets`).
- Produces: `Presets::offeredFor(array $preset, string $sourceKind): bool`; `Presets::SOURCES_DEFAULT = ['url', 'upload']`.

- [ ] **Step 1: Write the failing tests:** the WordPress twins of Task 2's first four tests, and "the picker sends the source's kind".
- [ ] **Step 2:** Run `composer test && npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `preset-sources`; PR "Offer each preset only for the sources it reads".

---

### Task 5: Pro: the shared rich-text writer and three converters

**Files (Pro repo):**
- Create: `packages/connectors/src/api/rich-text/html.ts`, `rich-text/contentful.ts`, `rich-text/sanity.ts`, `rich-text/strapi.ts`, `rich-text/index.ts`
- Modify: `packages/connectors/src/api/notion/blocks.ts` (imports the writer), `src/api/index.ts`, `scripts/sync-shared.mjs` (copies `rich-text/`), `test/fixtures/shared/` (copy and `SOURCE`)
- Test: `packages/connectors/test/unit/rich-text-html.test.ts`, `test/unit/rich-text-contentful.test.ts`, `test/unit/rich-text-sanity.test.ts`, `test/unit/rich-text-strapi.test.ts`, `test/unit/notion-blocks.test.ts` (existing, unchanged)

**Interfaces:**
- Consumes: W3 Task 7 (`escapeHtml`, `isLinkable`, mark order).
- Produces:

```ts
// rich-text/html.ts
export type Mark = "a" | "code" | "strong" | "em" | "s" | "u" | "sup" | "sub";
export const MARK_ORDER: readonly Mark[];
export function escapeHtml(text: string): string;
export function isLinkable(url: unknown): url is string;                 // http, https, mailto
export function textHtml(text: string, marks: ReadonlySet<Mark>, href?: string): string;
export interface ImageRef { id: string; url: string; alt?: string; caption?: string }
export function figureHtml(img: ImageRef): string;                        // §5.2
// converters
export interface ContentfulAsset { id: string; url: string; filename: string; type: string; title?: string; description?: string; attachmentId: string }
export function contentfulRichTextToHtml(doc: unknown, assets: ReadonlyMap<string, ContentfulAsset>): string;
export function portableTextToHtml(blocks: readonly unknown[], assets: ReadonlyMap<string, ImageRef>): string;
export function strapiBlocksToHtml(blocks: readonly unknown[], media: (image: Record<string, unknown>) => ImageRef): string;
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
it("nests marks in MARK_ORDER whatever order the source lists them", () => { /* italic+bold+code → <code><strong><em>… */ });
it("Notion's block cases still pass after the move", () => { /* existing suite */ });
```

- [ ] **Step 2:** Run `pnpm --filter @fluximporter/connectors test`. Expected: FAIL.
- [ ] **Step 3:** Implement as §5, with no `node:` import.
- [ ] **Step 4:** Run `node scripts/sync-shared.mjs /home/dan/Code/misc/emdash-fluximporter`, the tests and the DoD. Expected: PASS, every rich-text case and every Notion block case.
- [ ] **Step 5:** Commit on `rich-text-converters`; PR "Convert Contentful, Sanity and Strapi rich text to HTML".

---

### Task 6: Pro: Contentful

**Files:**
- Create: `packages/connectors/src/api/contentful.ts`
- Modify: `packages/connectors/src/config.ts` (`ConnectorKind` gains `"contentful" | "sanity" | "strapi" | "ghost"`, done here once; the other connector tasks rebase onto it), `src/api/index.ts`, `src/index.ts`
- Test: `packages/connectors/test/unit/contentful.test.ts`

**Interfaces:**
- Consumes: Task 5 (`contentfulRichTextToHtml`); W1 Task 8 (`apiClient` with pinned hosts, `jsonlRecords`, `replay`).
- Produces:

```ts
export const CONTENTFUL_HOSTS = ["cdn.contentful.com", "cdn.eu.contentful.com", "preview.contentful.com", "preview.eu.contentful.com"] as const;
export const contentful: Connector;                                         // kind "contentful"
export function contentfulHost(config: { region: "us" | "eu"; api: "delivery" | "preview" }): string;
export function contentfulValue(field: ContentfulField, value: unknown, ctx: ContentfulCtx): Promise<unknown>; // §4.1 table
export function contentfulAttachmentId(space: string, env: string, assetId: string, fileUrl: string): Promise<string>;
export function listContentTypes(input: PickerInput): Promise<PickerAnswer>;
export function listLocales(input: PickerInput): Promise<PickerAnswer>;
```

- `state` is `{ space, environment, region, api, contentType, locale, count, updated, assetsUpdated, fullAt }`. `secretProblem` requires `token`.

- [ ] **Step 1: Write the failing tests**

```ts
for (const name of contentfulCases) it(`replays contentful/${name}`, async () => {
  const r = replay(`contentful/${name}`);
  const out = await run(contentful, r.input);
  expect(r.requests()).toEqual(r.expectedRequests);
  expect(out).toEqual(r.expected);
});
it("attachment id changes only when file.url changes", async () => { /* same asset, new token segment → new id */ });
it("halves limit on a too-big response, down to 10, then TOO_LARGE", async () => { /* … */ });
it("never sends access_token in a URL", async () => { /* every recorded request */ });
it("refuses preview with region eu when the host is unconfirmed", () => { /* only if F2 fails at Task 1 */ });
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.1 and §4.5. Pace at 10 requests a second.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, all 25 Contentful cases.
- [ ] **Step 5:** Commit on `contentful-connector`; PR "Add the Contentful connector".

---

### Task 7: Pro: Sanity

**Files:**
- Create: `packages/connectors/src/api/sanity.ts`
- Modify: `packages/connectors/src/api/index.ts`, `src/index.ts`
- Test: `packages/connectors/test/unit/sanity.test.ts`

**Interfaces:**
- Consumes: Task 5 (`portableTextToHtml`, `isPortableText`); W1 Task 8; W3 Task 6 (`unionRecords`).
- Produces:

```ts
export const SANITY_API_VERSION = "v2025-02-19";
export const SANITY_PAGE = 500;
export const sanity: Connector;                                           // kind "sanity"
export function sanityHost(projectId: string): string;                    // `${projectId}.api.sanity.io`, after the pattern check
export function normaliseSanity(value: unknown, ctx: SanityCtx): unknown; // §4.2 table, recursive
export function listTypes(input: PickerInput): Promise<PickerAnswer>;
```

- `state` is `{ projectId, dataset, type, perspective, language, count, updated, fullAt }`. `token` optional.

- [ ] **Step 1: Write the failing tests:** each replay; "pages by _id and stops on a short page"; "strips drafts. from _id and from references"; "picks the language from v4 and v5 internationalized arrays"; "a host is built only from a valid projectId" (`"a.evil.com/x"` → `BAD_CONFIG` before any request).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.2. Queries go as POST with `params`, never interpolated.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, all 22 Sanity cases.
- [ ] **Step 5:** Commit on `sanity-connector`; PR "Add the Sanity connector".

---

### Task 8: Pro: Strapi

**Files:**
- Create: `packages/connectors/src/api/strapi.ts`
- Modify: `packages/connectors/src/api/index.ts`, `src/index.ts`
- Test: `packages/connectors/test/unit/strapi.test.ts`

**Interfaces:**
- Consumes: Task 5 (`strapiBlocksToHtml`, `isStrapiBlocks`); W3 Task 4 (`openClient`, `GuardedFetch`).
- Produces:

```ts
export const strapi: Connector;                                            // kind "strapi"
export function parsePopulate(fragment: string): URLSearchParams;          // only populate… params; BAD_CONFIG otherwise
export function flattenV4(item: unknown): unknown;                         // { id, attributes } and { data } wrappers
export function normaliseStrapi(value: unknown, ctx: StrapiCtx): Promise<unknown>; // §4.3 table
export function listStrapiLocales(input: PickerInput & { fetch: GuardedFetch }): Promise<PickerAnswer>;
```

- `state` is `{ url, collection, locale, status, populate, count, updated, fullAt }`. `token` optional.

- [ ] **Step 1: Write the failing tests:** each replay; "follows pageCount when the server caps pageSize"; "makes a relative media URL absolute against the base URL"; "refuses a populate fragment holding filters or fields"; "a guard refusal is CONNECT_FAILED with the guard's message"; "the locales picker answers no items with a notice when forbidden".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.3.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, all 22 Strapi cases.
- [ ] **Step 5:** Commit on `strapi-connector`; PR "Add the Strapi connector".

---

### Task 9: Pro: Ghost and its Admin token

**Files:**
- Create: `packages/connectors/src/api/ghost.ts`, `src/api/ghost-jwt.ts`
- Modify: `packages/connectors/src/api/index.ts`, `src/index.ts`
- Test: `packages/connectors/test/unit/ghost.test.ts`, `test/unit/ghost-jwt.test.ts`

**Interfaces:**
- Consumes: W3 Task 4 (`openClient`); W1 Task 8 (`jsonlRecords`, `replay`).
- Produces:

```ts
export const GHOST_ACCEPT_VERSION = "v5.0";
export const ghost: Connector;                                             // kind "ghost"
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
it("the Authorization header never appears in an error message", async () => { /* 401 replay */ });
for (const name of ghostCases) it(`replays ghost/${name}`, async () => { /* as Task 6 */ });
it("asks formats=html on the Admin API", async () => { /* query check */ });
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.4 with `crypto.subtle` HMAC only.
- [ ] **Step 4:** Run the tests and the DoD. Expected: PASS, all 15 Ghost cases and the vector.
- [ ] **Step 5:** Commit on `ghost-connector`; PR "Add the Ghost connector".

---

### Task 10: EmDash Pro: wire the connectors, pickers and presets

**Files:**
- Modify: `packages/emdash-pro/src/index.ts`, `src/index.workerd.ts` (the four kinds in `apiConnectors`), `src/forms.ts` (four forms: static choices, `allowOther`, `format: "jsonl"`, `suggest: { key: "_id", referenceMatch: "key", html: [...] }` per CMS, the help text of §4 and §11 D7), `src/providers.ts` (the guarded fetch for Strapi and Ghost), `src/routes.ts` or `src/pickers.ts` (four routes), `src/extensions.ts` (the four preset files with the existing gate)
- Create: `packages/emdash-pro/src/presets/contentful.json`, `sanity.json`, `strapi.json`, `ghost.json` (byte-for-byte copies via `sync-shared.mjs`)
- Modify: `packages/emdash-pro/package.json` (keywords, core range `~<Task 2's minor>`), `README.md` ("Outbound hosts", §8), `CHANGELOG.md`
- Test: `packages/emdash-pro/test/providers.test.ts`, `test/pickers.test.ts`, `test/forms.test.ts`, `test/presets.test.ts`, `test/index.test.ts`

**Interfaces:**
- Consumes: Task 2 (`sources`, `presets/list` filter); Task 3 (the preset files); Tasks 6-9 (connectors and picker functions); W1 Task 11 (`pickerRoutes`, the gate, preset wiring); W3 Task 8 (`createExtensionFetch`).
- Produces: `pickerRoutes(gate)` gains `pro/contentful/content-types`, `pro/contentful/locales`, `pro/sanity/types`, `pro/strapi/locales`, each asking the gate first.

- [ ] **Step 1: Write the failing tests:** "the Workers entry registers contentful, sanity, strapi and ghost"; "Strapi and Ghost get the core's guarded fetch, never globalThis.fetch"; "each shipped preset equals its pinned shared copy"; "presets/list for a ghost source lists the Ghost preset only"; "each picker asks the licence gate first"; "the Ghost form refuses both keys at once".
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
- Produces: `HtmlWriter::escape(string): string`, `::text(string $text, array $marks, ?string $href): string`, `::figure(array $img): string`; `ContentfulRichText::toHtml(array $doc, array $assets): string`; `SanityPortableText::toHtml(array $blocks, array $assets): string`; `StrapiBlocks::toHtml(array $blocks, Closure $media): string`.

- [ ] **Step 1: Write the failing tests:** every `rich-text/*` case byte-equal to its `.html`; "never writes raw HTML or an unsafe link"; the Notion block suite still passes.
- [ ] **Step 2:** Run `composer test`. Expected: FAIL.
- [ ] **Step 3:** Implement with `htmlspecialchars(…, ENT_QUOTES | ENT_HTML5)` corrected to §5.2's exact escapes (`&`, `<`, `>`, `"` only).
- [ ] **Step 4:** Run the WordPress DoD locally. Expected: PASS.
- [ ] **Step 5:** Commit on `rich-text-converters`; PR "Convert Contentful, Sanity and Strapi rich text to HTML".

---

### Task 12: WordPress Pro: Contentful

**Files:** Create `src/Connectors/Contentful/ContentfulClient.php`, `ContentfulValues.php`, `ContentfulProvider.php`, `ContentfulStep.php`, `ContentfulPickers.php`. Test `tests/Unit/Connectors/Contentful/ContentfulProviderTest.php` (every case, in steps of a 5 s budget).

**Interfaces:**
- Consumes: Task 11 (`ContentfulRichText`); W1 Task 15 (`ApiHttp` + `HostGuard` with the four hosts, `JsonlWriter`, `Backoff`).
- Produces: `ContentfulProvider` (kind `contentful`); REST `flux-importer-pro/v1/contentful/content-types` and `…/locales`.

- [ ] **Step 1: Write the failing tests:** each case through steps; "the cursor and the records written survive a step boundary"; "a rate-limit wait crosses steps through retryAt"; "attachment id changes only when file.url changes".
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

- [ ] **Step 1: Write the failing tests:** each case through steps; the Task 8 tests; "a guard refusal is CONNECT_FAILED".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.3.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `strapi-connector`; PR "Add the Strapi connector".

---

### Task 15: WordPress Pro: Ghost

**Files:** Create `src/Connectors/Ghost/GhostToken.php`, `GhostClient.php`, `GhostProvider.php`, `GhostStep.php`. Test `tests/Unit/Connectors/Ghost/GhostTokenTest.php`, `GhostProviderTest.php`.

**Interfaces:**
- Consumes: Task 1 (`ghost-jwt.json`, the exchanges); W3 Task 11 (`OpenHttp`).
- Produces: `GhostProvider` (kind `ghost`); `GhostToken::make(string $adminKey, int $now): array{token: string, expires: int}` (`hash_hmac('sha256', …, true)`, base64url without padding).

- [ ] **Step 1: Write the failing tests:** the vector byte for byte; each case through steps; "the token is renewed across steps when less than 60 s is left"; "the Authorization header never appears in an error message".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as §4.4.
- [ ] **Step 4:** Run the WordPress DoD. Expected: PASS.
- [ ] **Step 5:** Commit on `ghost-connector`; PR "Add the Ghost connector".

---

### Task 16: WordPress Pro: registration, presets and version gate

**Files:**
- Modify: `src/Plugin.php` (register the four providers and their picker routes behind the gate; `freePluginIsCurrent` and `oldFreePluginNotice()` gain the `Presets::offeredFor` check), `src/Presets/PresetRegistry.php` (the four files), readme "Outbound hosts" and FAQ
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
  - each covers auth (where to make the token or key, the least privilege), the fields, what each field type becomes, rich text, locales and `translationOf`, change detection, limits, the outbound hosts (EmDash), errors and what each asks the user to do;
  - Strapi: the `populate` fragment, Markdown vs Blocks (§11 D7) and one child map over a repeatable component; Sanity: one child map; Ghost: Content key vs Admin key, members-only posts, embeds (§11 D10), keeping old URLs for redirects;
  - `emdash/reference/presets` (or the template-format page): the `sources` key;
  - `src/data/integrations.ts` flips the four to `Available` at release.

**Interfaces:**
- Consumes: every earlier task merged.

- [ ] **Step 1:** Run the shared-fixture parity check from one plugin commit: `--check`; WordPress free `composer test`, Pro `pnpm test` and WordPress Pro `composer test`, each with `SOURCE` equal to that commit. Expected: all PASS. Any failure holds back both platforms.
- [ ] **Step 2:** Run every repo's DoD, plus `pnpm test:integration` and `pnpm test:cf`. Then walk through each platform by hand: each connector replayed through a dev-only recorded transport (`FLUX_REPLAY=<case dir>`, development builds only), its preset applied to the blog collection or post type, a real import, and a re-run showing `unchanged`. Also run Strapi 5 and Ghost locally in Docker once each (their official images, made-up content) and import from them on both platforms: these are emulators, not accounts.
- [ ] **Step 3:** Open the version and docs PRs: "Release <version>" on the plugin and both WordPress repos, "Release Flux Importer Pro <version> for EmDash", and "Document the Wave 6 migration integrations" on the site. Merge the docs PR only when the release is live.
- [ ] **Step 4:** Ask the owner for the go on each publish and tag, and publish nothing without it. After the go: the core tag (npm via `release.yml`), the Pro release, both WordPress releases, then the site's `sync-version.yml`.

---

### Tasks 18-25: Articles (gated: start only when the Wave 6 release is live)

Each article is its own task and PR on the site repo, and all eight can run in parallel. Each follows the same steps:

- [ ] **Step 1:** Run the keyword check (`.superpowers/sdd/articles/2026-12-09-site-articles-design.md`). It picks the title, slug and angle ("migrate X to EmDash" or "import X into EmDash"), not whether the page exists.
- [ ] **Step 2:** Capture from a real import (open questions 1 and 2 give the accounts). Take screenshots at 1280 wide in the existing style. Record two or three animations (connecting, the preset's mapping, the run result) with W1 Task 19's `tools/animations`, each at most 1,048,576 bytes, with a poster.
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
| 22 | `migrate-strapi-to-emdash.mdx` | a local Strapi 5 in Docker with Strapi's blog example | "Add the Strapi migration guide for EmDash" |
| 23 | `migrate-strapi-to-wordpress.mdx` | the same | "Add the Strapi migration guide for WordPress" |
| 24 | `migrate-ghost-to-emdash.mdx` | a local Ghost in Docker, or the owner's Ghost(Pro) trial | "Add the Ghost migration guide for EmDash" |
| 25 | `migrate-ghost-to-wordpress.mdx` | the same | "Add the Ghost migration guide for WordPress" |

Assets go under `src/assets/guides/<slug>/`. Each task also updates `src/data/integrations.ts` to link its card to the article (the last of each pair links both). The Contentful tasks confirm §12 F2-F4 during capture; Sanity F6; Strapi F8; Ghost F10. A fact that fails opens a fix PR on both platforms before the article publishes.

---

## Open questions for the owner

Most important first. Each has the default the builder takes if there is no answer.

1. **Test spaces and accounts for article capture.** Contentful: a free Community space with a small blog model (post, author, asset, a second locale) and a delivery token, plus a preview token. Sanity: a free project with the blog template, a few documents in two languages, and a Viewer robot token. Strapi and Ghost: run locally in Docker, so no account. *Default:* the owner creates the Contentful and Sanity accounts (keys in 1Password, never in a repo); Strapi and Ghost are captured from local Docker sites.
2. **Ghost(Pro) for the Ghost articles?** A real Ghost(Pro) site shows the `*.ghost.io` admin domain and members-only posts as readers meet them. *Default:* no; capture from local Docker Ghost with a members-only post, and mention Ghost(Pro) in the text.
3. **The Ghost Admin key.** It is a full-access secret (Ghost has no read-only Admin key), and members-only posts need it. *Default:* support both keys; the form and docs recommend a dedicated Custom Integration for the move, deleted afterwards, and the Content key for public-only sites.
4. **Strapi 4.** *Default:* read Strapi 4's shape too (D9); drop it if the owner prefers Strapi 5 only, which removes two fixtures and one function per platform.
5. **Release train.** Wave 6 needs Wave 1's presets in Pro and Wave 3's base, not Wave 5. *Default:* its own minor after Wave 3 (core, EmDash Pro, WordPress free and Pro), not held for Wave 5.
6. **Drafts.** *Default:* published content only by default; drafts are opt-in per CMS (Contentful preview token, Sanity `drafts`, Strapi `status=draft`, Ghost `status=all`).
7. **What is dropped from rich text.** Contentful embedded entries, Sanity custom blocks other than images and code, Ghost embed cards. *Default:* dropped and documented (D10); a later release can map common ones (video embeds as links) if users ask.
8. **Article titles.** The programme says "Import X into EmDash"; migration searches often say "migrate X to WordPress". *Default:* the keyword check decides per article.
9. **"Connect Contentful" through OAuth** (§7). *Default:* not in Wave 6; revisit after Wave 5 if users find the token step hard.
10. **D1-D10.** *Default:* accepted as recommended.

---

## Self-review notes

- **Spec coverage.**
  - §2 (earlier waves): Global Constraints.
  - §3.1: Tasks 1, 2, 3, 4, 10, 16. §3.2: Tasks 1, 2.
  - §4.1: Tasks 6, 12. §4.2: Tasks 7, 13. §4.3: Tasks 8, 14. §4.4: Tasks 9, 15. §4.5: Tasks 1, 6-9, 12-15. §4.6: Task 17 (docs).
  - §5: Tasks 1, 5, 11. §6: Tasks 3, 10, 16. §7: Task 17 (docs), open question 9. §8: Task 10 (README), Task 16 (readme), Task 17.
  - §9: Tasks 2, 6, 7, 8, 17. §10: Task 17 (docs examples). §11: owner review. §12: Tasks 18-25. §13: Tasks 18-25. §14: Task 17, open questions.
- **Names used across tasks** are those of the Interfaces blocks: `PRESET_SOURCES_DEFAULT`, `offeredFor`, `listPresets`, `MARK_ORDER`, `textHtml`, `figureHtml`, `contentfulRichTextToHtml`, `portableTextToHtml`, `strapiBlocksToHtml`, `isStrapiBlocks`, `isPortableText`, `contentful`, `contentfulAttachmentId`, `listContentTypes`, `listLocales`, `sanity`, `SANITY_API_VERSION`, `normaliseSanity`, `listTypes`, `strapi`, `parsePopulate`, `flattenV4`, `normaliseStrapi`, `listStrapiLocales`, `ghost`, `ghostAdminToken`, `parseAdminKey`, `HtmlWriter`, `ContentfulRichText`, `SanityPortableText`, `StrapiBlocks`, `GhostToken`.
- **Task count:** 25, in six groups (G0-G5).
