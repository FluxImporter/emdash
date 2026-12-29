# Shared fixtures

Expected outputs of the EmDash engine that the WordPress plugin is tested against (WordPress track plan, Decision
P10). Both platforms implement `docs/shared/template-format.md`; these files pin the behaviour that document leaves to
the EmDash engine, so the two platforms are tested against the same outputs rather than two readings of the docs.

Every file here is generated, except these, which are **hand-written** and normative: this README, everything in
`connectors/` (recorded API exchanges, `connectors/README.md`), everything in `rich-text/` (Wave 6's rich-text cases,
`connectors/README.md`), everything in `oauth/` (OAuth vectors and recorded token exchanges, below), everything in `push/` (webhook push
vectors and cases, below), everything in `download-auth/` (Wave 7's authenticated media downloads, its own
`README.md`), the sample
feeds `presets/*.xml` and the sample connector outputs `presets/*.jsonl`. Don't edit the generated files by hand. The
script neither compares nor removes the hand-written ones; for `connectors/` it only checks that every
`exchange.json` is valid JSON, that every `notion-blocks/<case>.json` has its `<case>.html`, that every
`wxr/<case>.xml` has its `<case>.jsonl` (unless its `<case>.config.json` expects an error or is a picker case) and
that every `mirror/<case>/` has `previous.jsonl`, `listing.json`, `fetched.jsonl` and `expected.jsonl`, for
`rich-text/` that every `<case>.json` is valid JSON and has its `<case>.html`, and for `oauth/` that every `.json`
file is valid JSON and that every `token/<case>/` has both
`exchange.json` and `expected.json`, and for `push/` that every `.json` file is valid JSON and that `signatures.json`,
`receive/`, `hints/` and `inbox/` are there, and for `download-auth/` that `cases.json` parses, that no two cases
share a name, that every hook entry has a boolean `fresh`, and that every string `authorization` in it starts
`Bearer test-download-token-` or `Basic dGVzdA` (and every stored token `test-download-token-`).
The preset files themselves are in `docs/shared/presets/` (its README), and
the script checks them before it writes anything.

## Regenerating

From the repository root:

```sh
node packages/emdash/scripts/shared-fixtures.mjs           # writes the fixtures
node packages/emdash/scripts/shared-fixtures.mjs --check   # exits 1 if one is stale
```

The script bundles the engine's TypeScript with the workspace's esbuild and runs it on the cases it defines. A second
run gives no diff. The unit test `packages/emdash/tests/unit/shared-fixtures.test.ts` runs `--check`, so CI fails
when an engine change alters a fixture and the fixtures weren't regenerated.

**A changed fixture is a contract change.** The WordPress repo keeps a pinned copy in `tests/Fixtures/shared/`, with the
emdash commit it came from in `tests/Fixtures/shared/SOURCE`, and its CI fails on any difference. A pull request that
changes a file here needs a matching change in the WordPress repo: the new copy, the new commit in `SOURCE`, and the
behaviour change the new outputs ask for. The same holds for `docs/shared/presets/`, and for the Pro repo, which pins
`connectors/` and the presets in `packages/connectors/test/fixtures/shared/` with its own `SOURCE`; WordPress Pro
pins the connector fixtures and the presets as well. `oauth/` is pinned by all three: the WordPress repo (its free
core runs the callback cases and the core layer of the token cases), and the Pro and WordPress Pro repos (their
protocols run the protocol layer of every token case). `push/` is pinned by the Pro repo (its receivers run
`signatures.json` and `hints/`) and by WordPress Pro, which owns the WordPress route and inbox (it runs every file
there); the EmDash core runs `receive/` and `inbox/` from this folder directly, and the WordPress repo's free core,
which only marks schedules due (`connectors.md` §11.6), runs only `push/pin-cases.json`. `download-auth/` is pinned by
the WordPress repo, whose free core runs every case through `Media\MediaImporter`; the EmDash core runs it from this
folder directly.

## Files

| File | Holds |
| --- | --- |
| `jsonata-cases.json` | 593 expressions, each with its input record and what the engine gives (`engine/expressions.ts`). |
| `value-cases.json` | One mapping's conversion of one value (`fieldConverter`, `engine/template.ts`). |
| `readers/<name>.<ext>`, `readers/<name>.expected.json` | A source file and the records the reader reads from it (`sources/readers.ts`). |
| `templates/emdash-posts-csv.json`, `templates/posts.csv` | A template file exported by `exportTemplate` (`plugin/template-files.ts`), and a CSV it imports. |
| `templates/wordpress-books-csv.json`, `templates/books.csv`, `templates/wordpress-books-csv.remap.json` | A template file as the WordPress plugin writes it, a CSV it imports, and its import into EmDash through the re-map step (`engine/remap.ts`). |
| `templates/wordpress-courses-json.json`, `templates/courses.json`, `templates/wordpress-courses-json.remap.json` | A WordPress template file with a child map (`template-format.md` §13), a JSON feed it imports, and its import into EmDash through the re-map step, child map included (§6). |
| `templates/wordpress-posts-csv.json`, `templates/wordpress-posts-csv.remap.json` | The posts template above as the WordPress plugin exports it after its re-map to WordPress targets (the WordPress repo's `TemplateRoundTripTest` checks its export equals this file), and its import back into EmDash through the re-map step, on a site whose `posts` collection has the template's fields. |
| `cron-cases.json` | Schedule expressions as `cronProblem` judges them (`plugin/cron-syntax.ts`), and the next runs of each accepted one as EmDash computes them. |
| `paging-cases.json` | Paged URL sources (`source.paging`, `template-format.md` §10) as EmDash's fetcher reads them (`sources/fetcher.ts`, `sources/paging.ts`): the requests made with the headers each sent, and the merged staged file, the error code, or the template problem paths. |
| `diff-cases.json` | Whether a stored value equals a mapped one under each comparison (`same`, `engine/diff.ts`), which decides whether a record is `update` or `unchanged`. |
| `rules-cases.json` | The record rules (`engine/rules.ts`: `modeSkip`, `narrowRecord`, `editedMappings`, `sameFields`, `protectPlan`) and the missing phase's threshold, its entry and its count (`missingLimitOf`, `engine/jobs.ts`; `enterMissing`, `missingPass`, `engine/missing.ts`). |
| `allowed-tags-cases.json` | A `portableText` mapping's `allowedTags` (`template-format.md` §5) as EmDash applies it (`unwrapTags`, `engine/portable-text.ts`): the text and elements left, and the field's warning or error. |
| `csv-cell-cases.json` | One cell of a job's log CSV as EmDash writes it (`csvCell`, `engine/log.ts`): the formula guard and the quoting. |
| `ai-suggest-cases.json` | What a mapping suggestion sends an AI provider and how its answer is read (`plugin/ai/*`): the prompt, the reply schema, the payload with its cuts and size cap, the reply validation, and each provider's request and envelope. |
| `agent-tools.json` | The MCP tools an AI agent calls (`plugin/mcp.ts`): each tool's name, route, whether it is destructive, and its input schema. |
| `published-at-cases.json` | The top-level `publishedAt` (`template-format.md` §11) read from one value: the UTC instant written (to the whole second), empty, or the record's error code, and whether the value named no timezone. |
| `publish-guard-cases.json` | A source's publish guard (`connectors.md` §2.18.5, D43, D50, D72) from its kind and config: the guard key, the filter the wizard can insert (none for a draft mode), EmDash's default `publish`, and the warning of a job that publishes without and with the alternative. |
| `slug-cases.json` | The top-level `slug` (`template-format.md` §1) read from one value and planned against a new or an existing entry: the slug written or none, the plan's action and slug change, or the record's error code. |
| `presets/<feed>.xml` | **Hand-written.** Sample feeds for the shared presets (`docs/shared/presets/`): `rss2-basic`, `rss2-no-guid`, `rss2-dates`, `rss2-podcast`, `rss1-rdf`, `atom-basic`, `atom-xhtml` and `not-a-feed` for `rss`; `merchant-rss`, `merchant-atom` and `merchant-prices` for `google-merchant`. |
| `presets/<case>.jsonl` | **Hand-written.** Sample connector outputs (API records, one per line) for the Wave 6 presets: `contentful-blog`, `contentful-custom` and `contentful-markdown-body` for `contentful`; `sanity-blog` and `sanity-custom` for `sanity`; `strapi-blog` and `strapi-markdown` for `strapi`; `ghost-posts`, `ghost-pages`, `ghost-members-hidden` and `ghost-single-public-tag` for `ghost`; `webflow-items` for `webflow` (Wave 7); `drupal-nodes` for `drupal` (Wave 7); `hubspot-blog-posts` for `hubspot` (Wave 7); `odoo-products`, `odoo-blog-posts` and `odoo-events` for `odoo`; `akeneo-products` for `akeneo` (Wave 7); and `not-a-cms`, tried against all nine. |
| `presets/<feed>.expected.json` | Generated: for each feed or `.jsonl` sample and its preset, the variant chosen (or `PRESET_NO_MATCH`) and, per record, the key, slug, `publishedAt`, each role's converted value (as `value-cases.json` converts with no target; for a media role the whole request: `url`, `key` and, when present, `filename`, `expiresAt`, `refresh` and `auth`) or error code, an image role's alt text when its mapping has `alt`, and each taxonomy role's terms. |
| `preset-cases.json` | Generated: `applyPreset` (`engine/presets.ts`) on a preset, a variant and a collection's fields and taxonomies, and the template and `unmatched` roles it gives. |
| `media-cases.json` | Generated: an `image` or `file` mapping's value (`template-format.md` §12.2) and the media request it gives (`url`, `key`, and an attachment's `expiresAt`, `refresh` and `auth`), empty, or the error code; and one HTML case with the images it gives (Wave 3). Wave 7 adds an attachment with `auth: "source"` (its request keeps `auth: "source"`), one with `auth: true` (no `auth`), and to the HTML case an `<img>` with `data-flux-attachment-auth="source"` (`template-format.md` §12.3). |
| `children-cases.json` | Generated: child records (`template-format.md` §13.7): how a parent's array reads, `invalid_children`, the 1,000-children limit, a `$parent` key, the template problems, and whole runs on a fake site with their rows, counters, warnings and entry statuses (removal, the threshold, the cascade, retry, resume, dry run, rollback, an editor's change with and without `protectEdited`). |
| `connectors/` | **Hand-written.** Recorded API exchanges for the Google Sheets and Airtable connectors, what each fetch gives, and the Google auth test key and JWT (`connectors/README.md`). |
| `connectors/s3/`, `connectors/s3-sigv4/cases.json` | **Hand-written.** Recorded S3 exchanges, with the `object.bin` bodies of the cases that download, and SigV4 signing vectors, AWS's published examples first (`connectors/README.md`). |
| `connectors/webflow/` | **Hand-written.** Recorded Webflow Data API exchanges, doc-derived (`connectors/README.md`, Wave 7). |
| `connectors/graphql/`, `connectors/graphql-documents.json` | **Hand-written.** Recorded GraphQL exchanges, and query documents with whether the connector accepts each and its operations. |
| `connectors/google-drive/`, `connectors/dropbox/`, `connectors/onedrive/` | **Hand-written.** Recorded drive exchanges, with the `object.bin` bodies of the cases that download (`connectors/README.md`, "Wave 7: the drives"). |
| `connectors/notion/` | **Hand-written.** Recorded Notion exchanges, with a `previous.jsonl` where a case reuses page content. |
| `connectors/notion-blocks/<case>.json`, `<case>.html` | **Hand-written.** Notion block trees and the exact HTML the block mapping writes for each (`connectors.md` §3.4). |
| `connectors/notion-properties.json` | **Hand-written.** One Notion property value of each type and its output value. |
| `connectors/contentful/`, `connectors/sanity/`, `connectors/strapi/`, `connectors/ghost/` | **Hand-written.** Recorded Contentful, Sanity, Strapi and Ghost exchanges (Wave 6, `connectors.md` §2.14 to §2.17), written from the providers' API reference pages: doc-derived, re-recorded from real responses at the live check before the release. |
| `connectors/odoo/` | **Hand-written.** Odoo exchanges (Wave 7, `connectors.md` §2.21), recorded from the official Odoo 17, 18 and 19 Docker images and trimmed (`connectors/README.md`). |
| `connectors/html-attributes.json` | **Hand-written.** Upstream HTML and the same with its `data-flux-*` attribute names neutralised (`connectors.md` §3.3), for the Wave 7 connectors. `--check` checks its shape. |
| `connectors/drupal/` | **Hand-written.** Recorded Drupal JSON:API exchanges (Wave 7, `connectors.md` §2.24), from a local `drupal:11` container, trimmed. |
| `connectors/hubspot/` | **Hand-written.** Recorded HubSpot exchanges (Wave 7, `connectors.md` §2.25), written from HubSpot's API reference pages: doc-derived, re-recorded from a developer test account at the article capture. |
| `connectors/ghost-jwt.json` | **Hand-written.** A test-only Ghost Admin API key, a fixed clock and the exact HS256 token for them. |
| `rich-text/contentful/<case>.json`, `rich-text/sanity/<case>.json`, `rich-text/strapi/<case>.json`, each with its `<case>.html` | **Hand-written.** Contentful Rich Text, Sanity Portable Text and Strapi Blocks inputs, with the asset map each converter is given, and the exact HTML each mapping writes (`connectors.md` §3.5). |
| `connectors/wordpress/` | **Hand-written.** Recorded WordPress REST exchanges (Wave 5, train 5B), from a local WordPress 7.1.5 container, trimmed, with a `previous.jsonl` where a case lists and reuses (`connectors.md` §2.18, §4.3). |
| `connectors/wxr/<case>.xml`, `<case>.jsonl`, `<case>.config.json` | **Hand-written.** WordPress export files, and the records the `wordpress` source's WXR mode writes from each (`connectors.md` §2.18.4, §2.18.6). |
| `connectors/mirror/<case>/` | **Hand-written.** List-and-reuse cases with no API: a previous output, a listing and its plan, the fetched records and the output (`connectors.md` §4.3), shared by the `wordpress`, `shopify` and `woocommerce` connectors and by push hints. |
| `connectors/html-entities.json` | **Hand-written.** The entity decoder for WordPress titles and term names (`connectors.md` §2.18.6). |
| `oauth/pkce.json`, `oauth/authorize-urls.json`, `oauth/shopify-callback-hmac.json` | **Hand-written.** PKCE pairs (RFC 7636 Appendix B first), authorisation URLs byte for byte, and Shopify callback `hmac` vectors (Shopify's published example first) (`connectors.md` §10.9; below). |
| `oauth/callback/<case>.json` | **Hand-written.** A callback's state record and raw query, and the redirect it gives (`connectors.md` §10.3, §10.8). |
| `oauth/token/<case>/exchange.json`, `expected.json` | **Hand-written.** Recorded token-endpoint exchanges (client credentials, code exchange, refresh, Google revocation) and the token state, error or completion result each gives (`connectors.md` §10.3 to §10.7). |
| `push/signatures.json`, `push/receive/<case>.json`, `push/hints/<case>.json`, `push/inbox/<case>.json` | **Hand-written.** Webhook signature vectors, the push route's answer and effects per delivery, the record IDs a delivery hints, and the inbox's recording, reading, draining and sweep (`connectors.md` §11; below). |
| `download-auth/cases.json`, `download-auth/README.md` | **Hand-written.** Authenticated media downloads (Wave 7, `template-format.md` §12.3, `connectors.md` §3.6): one batch's attachments, the provider's `downloadHeaders` answers and the download server's responses, and the requests made with the `Authorization` each carried, the number of provider calls and each field's result. The README gives the format, the readings the cases settle and the 52 cases. |

In `presets/<feed>.expected.json` a feed named `merchant-*` is read with `google-merchant`, any other with `rss`.
A `.jsonl` sample named `contentful-*`, `sanity-*`, `strapi-*`, `ghost-*`, `akeneo-*`, `webflow-*`, `drupal-*`, `hubspot-*` or `odoo-*` is read with that preset. Any other
`.jsonl` sample (`not-a-cms`) is read with all nine, and its expected file is a list of the nine outcomes in that
order, each `{ "preset", "error": "PRESET_NO_MATCH" }` when the preset finds no records with its variants'
`requires` paths.
The variant is the first that finds records with a value for each of its `requires` paths in the feed's first 20
records (`chooseVariant`). A taxonomy role's terms are split as its mapping says; with `hierarchy` each term is a path.
An image role whose mapping has `alt` adds `alt` beside its outcome: `{ "output": { "url", "key", … }, "alt": {
"output": "A brass desk lamp" } }`, the alt text as the import reads it (trimmed, `null` when empty), or
`{ "error": { "code" } }`.

### `jsonata-cases.json`

An array of `{ id, source, expr, input, expected }`. `source` says where the case comes from (the unit tests, a docs
page, or a language feature). `expected.status` is:

- `"ok"` with `value`, or with `undefined: true` when the expression gives nothing;
- `"error"` with `message`: evaluation failed;
- `"compile_error"` with `message`: the expression is refused when the template is saved.

The messages are EmDash's. `spikes/jsonata/FINDINGS.md` in the WordPress repo lists where its engine differs.

Where the two platforms still differ (the WordPress plugin lists each case as an `@expected-difference` in
`tests/Unit/Expressions/SharedCasesTest.php`):

- **Near a limit.** The step, depth and time limits have the same values on both platforms, but each engine counts
  steps over its own syntax tree. On the shared cases the WordPress count equals EmDash's for about 60% of expressions;
  the rest range from about half of it (an array passed straight to a built-in, such as `$sum(xs)`) to about 2.4 times
  it (an object path, such as `nested.a.b.c`). A loop repeats its body's difference, so an expression within that
  margin of a limit may finish on one platform and stop with a limit on the other. Recursion costs the same on both:
  a tail-recursive loop such as `$f($n - 1)` stops at the same iteration, and the depth limit stops nested blocks and
  non-tail recursion at the same level. Time depends on the machine.
- **Objects keyed `0`, `1`, ...** An object whose keys are exactly `"0"` to `"n-1"` is an object on EmDash but reads as
  an array on WordPress, where PHP decodes it to a list (`$type`, `$count`, `$string` and `` o.`0` `` differ).
- **A missing `$replace` pattern or replacement, or `$split` separator.** EmDash fails with a JavaScript TypeError; the
  WordPress plugin gives no result. An EmDash fix is planned, after which these cases give no result on both.
- **`$fromMillis` with a negative offset that isn't a whole hour** (`'-0530'`). jsonata-js is an hour out; the WordPress
  plugin gives the right time.

### `value-cases.json`

The conversions are the EmDash engine's, value-to-text included: numbers as JavaScript writes them (`1e21` is
`"1e+21"`) and booleans as `"true"` and `"false"`, not PHP's `(string)` (`template-format.md` §3). An array of cases:

- `mapping`: the field mapping as a template writes it (`from` is always `"v"`);
- `target` (optional): the field written to, its `type` and select `options`; without it, no field is known, so any
  option is accepted and a date is written as a UTC ISO time;
- `siteTimezone` (optional): the site's timezone for `tz: "site"`; `UTC` when absent;
- `input`: the value read at `v`; a case without `input` reads a missing path;
- `output`: the converted value (`null` is empty), or `error.code`: the record's error code.

### `readers/`

Each `<name>.expected.json` holds the `source` block the file is read with, and either:

- `records`: each record's `seq` (from 0) and `value`, or its record-level `error.code` (`column_count`,
  `invalid_record`), the other records going on; CSV also has `columns`, the header names as the reader gives them,
  and XLSX has `columns` and `warnings`, the conversion's job warnings in order (header renames, cells right of the
  header, rows skipped, cells unreadable); or
- `error.code`: the source is refused or stops (`csv_syntax`, `source_syntax`, `invalid_source`,
  `unsupported_encoding`, `xml_dtd_not_allowed`). Records read before the error aren't pinned.

`xml-record-nesting` pins the nesting cap inside a record (`template-format.md` §1): an element 1,001 levels deep,
the record element first, fails that record with `invalid_record`, and the next record is read.

These pin the record shapes of the Source formats reference page
(`fluximporter-site/src/content/docs/emdash/reference/source-formats.md`), which is normative on both platforms
(`template-format.md` §1).

The `xlsx-*` workbooks are built by the script as Excel lays them out. Their records are those of the JSON Lines that
`openXlsx` (`sources/xlsx.ts`) converts the chosen sheet to, read back with the `xlsx` reader, as a job reads them.
A conversion that fails (`XlsxError`) is `invalid_source`, as job creation reports it (`plugin/xlsx.ts`). Every part is
deflated as one block of fixed Huffman codes holding literals only, so the bytes don't depend on the zlib build.

Key order follows JavaScript's: a header that is an array index (`2026`) comes first in the record, before the
other names in column order (`xlsx-header-row-3`).

### `templates/`

`emdash-posts-csv.json` is a template saved as EmDash saves it (`templateForSave`, which fills defaults) and exported
with `exportTemplate`. The script fixes the export's clock (`exportedAt` is `2026-11-30T12:00:00.000Z`) and its
`generator.version` (`0.0.0-fixture`), so the file doesn't change with the date or a release. Every column the template
reads is in `posts.csv`. Its `publishedAt` reads the same column as `publishAt` (§11.3, D15), so
`wordpress-posts-csv.json` and its re-map pin that `publishedAt` carries over between the platforms as written.

`wordpress-books-csv.json` is a template file made on WordPress (`generator.plugin` `"flux-importer"`), as
`template-format.md` §2 and §3 define it: a `target`, WordPress field targets (`post_title`, `meta:price`,
`post_excerpt`), a taxonomy name EmDash refuses (`book-format`) and `rules.updateFields` naming both. It is written by
hand in the script, with the same fixed clock and generator version. `wordpress-books-csv.remap.json` pins its import
into EmDash (§6): `needs`, what the re-map step asks (`remapNeeds`); `remap`, the answers given; and `template`, the
template EmDash saves (`applyRemap`, then `templateForSave`). Every column the saved template reads is in `books.csv`.

`wordpress-courses-json.json` does the same for child records (§13, EmDash Task 42): a course template whose
`sessions` map writes `session` posts with WordPress field targets (`post_title`, `meta:starts_at`, `meta:seats`), a
parent link EmDash can't use as a field slug (`meta:_course_id`) and `"missing": "trash"`. Its `.remap.json` pins
the child map's `needs` (collection, every field and the parent link asked), the answers (the `sessions` collection,
its fields and its `course` reference field) and the saved template. Every key the saved template reads is in
`courses.json`.

### `cron-cases.json`

An array of `{ cron, problem, runs? }`, starting with the cases of `packages/emdash/tests/unit/cron-syntax.test.ts`.
`problem` is `cronProblem`'s answer: `null` when the expression is accepted, else the message EmDash gives (the
schedule routes answer `INVALID_CRON` with it, then `CRON_RULE`). Lengths are counted in UTF-16 code units and
whitespace is JavaScript's `\s`, as `cron-syntax.ts` counts and splits them.

Each accepted case has `runs`: for each of six `from` times (`2026-11-30T12:00:00.000Z` to
`2028-02-28T00:00:00.000Z`, one of them exactly on a run and one half a second before it), the next three runs,
each computed from the one before. They are croner's (`new Cron(cron, { timezone: "UTC" }).nextRun(from)`), the
library EmDash's `nextCronTime` uses, loaded as the installed EmDash resolves it. So a run is strictly after `from`,
whole minutes only, in UTC; a day of month and a day of week that are both restricted match either, and `7` is
Sunday, also inside a stepped range (`5-7/2` is Friday and Sunday).

### `paging-cases.json`

An array of `{ name, source, credential?, previous?, paging, pages, maxBytes?, expected }`. `source` is the URL source
and its template block (`url`, `format`, `records`); `paging` is `source.paging`. `credential`, when present, is
`{ header }`: the source has a credential sent in that header (its value isn't in the fixture). `previous`, when
present, is the source's last fetch's `{ etag, lastModified }`, whose file is gone. `pages` are the replies to the
requests, in the order they are made, redirect hops included. Each is `{ status?, headers?, body? }` (`status` 200 when
absent; `body` is the reply's text, empty when absent), or `{ fail }`, a request that fails in transport (a connection
error). `headers` is an object, or an array of `[name, value]` pairs when a header field repeats (separate `Link`
fields). `maxBytes`, when present, is the size limit (`maxSourceBytes` on EmDash) for that case; the others are under
any limit.

`expected` is one of:

- `{ urls, headers, merged }`: the fetch succeeded. `urls` are the URLs requested, in order, redirect hops included,
  each exactly as the fetcher built it (`page` and `offset` keep every other parameter's text and the fragment).
  `headers` are, for each request, the names of the headers it sent, lowercased and sorted. `merged` is the staged
  file's text.
- `{ error, urls, headers }`: the fetch failed with the code `error` and staged nothing. `urls` and `headers` are the
  requests made before it failed; a next URL on another origin (`PAGING_OTHER_HOST`) is never among them.
- `{ problems }`: the source block is a template problem (§10 "Problems"), so nothing is fetched and `pages` is empty.
  `problems` are the problem paths, sorted and without duplicates. The messages are each platform's own.

The cases cover each kind, the stop rules and `maxPages` (`TOO_MANY_PAGES`, on `page`, `link` and `next`), a next
URL that repeats one already requested, same-origin next URLs (another host, scheme or port; an internationalised host against its ASCII
form), relative next URLs, separate `Link` header fields, redirects inside paging, the credential on every request and
no validators, the merge at `source.records` (page 1's empty objects and arrays kept), the offset moving by the records
each page returned, the size limit over all pages, a transport failure, the problem paths, and these readings, which
§10 states:

- **Failures on a page.** Invalid JSON on any page, a page 1 without its records array, a later page whose records
  value is neither an array, missing nor `null`, a `next` value that isn't a string, a next URL that isn't a valid
  URL, and a next URL equal to one already requested (the fragment aside) all fail with `INVALID_SOURCE`, the code of an unreadable source without paging. `FETCH_FAILED` is a transport
  failure. An HTTP error is `HTTP_ERROR`, as without paging.
- **Redirects.** A page's redirects follow the fetcher's rules: the credential is dropped from the first hop to
  another origin on, and a redirect to another host is followed, not refused as `PAGING_OTHER_HOST`. A relative next
  URL resolves against the URL requested for the page, not where a redirect ended, and the same-origin check is
  against the source URL.
- **`next` on JSON Lines** is a template problem at `source.paging.kind`.
- **JSON Lines lines.** A line is the bytes between two LFs. One of only spaces, tabs and CRs is blank; any other is
  kept byte for byte, a CR before its LF included, and ended by an LF. A byte order mark at the start of each page is
  dropped, as it is from a JSON page.
- **The merged JSON** is `JSON.stringify` of page 1's document with the records array replaced. It keeps page 1's key
  order, keeps `{}` an object (decode WordPress pages as objects, not associative arrays), and doesn't escape `/` or
  non-ASCII characters, which `wp_json_encode` with `JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE` matches for the
  strings and integers in these cases.

### `diff-cases.json`

An array of `{ before, after, how, same }`. `before` is the value an entry holds, `after` the mapped value, `how` the
comparison (`plain`, `instant`, `boolean` or `deep`, as `comparisonsOf` picks it from the target field's type), and
`same` what `same(before, after, how)` answers. Each pair is judged under all four comparisons. JSON has no
`undefined` or `-0`, so neither appears: `same` reads a missing `before` as `null`, and `-0` as `0`.

The readings worth knowing: `instant` compares two texts as the instants `Date.parse` reads, and anything else by
identity; `boolean` and `deep` accept `1` and `0` for a mapped `true` and `false` (EmDash stores booleans so); `deep`
compares objects with keys in any order and arrays in order; `plain` accepts a stored object for mapped text that is
exactly its `JSON.stringify` (keys in stored order, no spaces), since EmDash reads such text back parsed.

The cases are generated with the clock zone set to UTC, as on workerd, so `Date.parse` reads a date-time without a zone
(`2026-12-01T06:00:00`, `2026-12-01 06:00:00`) as UTC. Beyond the ECMA-262 date time string format, the cases hold the
other forms V8's `Date.parse` reads that imports commonly carry: a space for `T`, `UTC`/`GMT` and offsets without a
colon, `2026/12/01`, `12/01/2026` (month first), English month names and the `toUTCString` form. They also pin text
compared without Unicode normalisation, astral characters, integers above 2^53 (read as doubles), and `[]` against
`{}`.

### `rules-cases.json`

An object of case lists, one per function. The records are EmDash's `MappedRecord`, with WordPress field targets as
their field names, which the functions take as written.

- `modeSkip`: `{ mode, entry, existing, warning }`. `entry` is the entry the key finds (`{ id }`) or `null`;
  `existing` is the record's own earlier row (`{ status, entryId }`) or `null`. `warning` is what skips the record
  (`exists` or `not_found`, with EmDash's message) or `null`. A skipped record is `unchanged`, `planned` with action
  `unchanged` in a dry run (`engine/batch.ts`). In `create` mode the record's own entry, one its earlier row was
  writing or names, is never skipped.
- `narrowRecord`: `{ record, keep, narrowed, names }`. `keep` lists the `rules.updateFields` names; `narrowed` is the
  record an update of an existing entry writes, and `names` its mapping names (`recordMappings`). The key and
  `publishAt` always stay; `publishedAt` is a mapping name like `slug` (`template-format.md` §11.4), kept only when
  listed.
- `editedMappings`: `{ names, stored, current, edited }`. `stored` is the fingerprint of each mapping as the import
  last wrote it (`null`: none kept), `current` the fingerprint of what the entry holds now, `edited` the mappings
  `protectEdited` keeps. Every case is an entry that moved since the import wrote it (WordPress has no revision to
  vouch for an unmoved one), so a mapping is edited when its fingerprint is missing or differs.
- `sameFields`: `{ a, b, same }`, whether two fingerprint maps hold the same names and values (`a` `null`: none).
- `protectPlan`: `{ plan, guarded, result }` over one record (`slug`, `post_title`, `meta:price`, `post_excerpt`,
  `taxonomies.category`, `taxonomies.post_tag`, `publishAt`, `publishedAt`). A guarded `publishedAt` drops its
  change and gets `field_edited`, as any mapping; `publishAt` is never guarded. `result` is the plan without the guarded mappings'
  changes (an update left without changes is `unchanged`), the protected names in the record's order with `slug`
  first, and a `field_edited` warning for each.
- `missingLimit`: `{ missing, option, limit }`: the job's threshold from `rules.missing` and the job option `missing`
  (`null` when the template has no `rules.missing`, `false` when the option turns the phase off; 25 by default).
- `enterMissing`: `{ limit, unkeyed, counters, seq, result }`: after a completed first pass, whether the phase is
  entered (`done` false) or skipped with its warning. An empty feed, or one whose every record was filtered out, read
  no record with a key and is skipped. The warning for records with no readable key is singular for 1 record ("1
  record had no readable key (or was skipped by the reader), so its entry may be in the feed").
- `count`: `{ maxPercent, owned, found, created, dryRun, foreign, result }`: the count stage over `owned` candidates of
  owner `shop-feed`, none in the feed, of which the first `found` still exist; the job created `created` entries;
  `foreign` gives one candidate another saved source. `result` holds the verdict (`act` or `refused`), the stage
  after the count (`done`, or `act` to go on) and the job warning with its numbers. The base is the candidates less the
  job's creates on a real run, the candidates on a dry run.

### `allowed-tags-cases.json`

An array of `{ name, format, allowedTags, unknownMarkup, input, expected }`. `format` is `html` or `markdown`;
`input` is the field's source text; `allowedTags` is `null` for a mapping without the option (the `nesting-*` cases,
`template-format.md` §5 "Nesting"). Each case is about `allowedTags` alone: no link, image or address in it gives
another warning on either platform, and every attribute in it is one `wp_kses_post` keeps. The `*comment*` cases pin
that an HTML comment (bogus ones too, and one left open to the end) is dropped with everything written inside it, and
counts as neither unwrapped nor removed. So are the `processing-instruction*`, `cdata-*`, `doctype-dropped` and
`closer-comments-dropped` cases: a processing instruction (`<?php … ?>`), CDATA and a closer such as `</3>` are bogus
comments that end at the first `>`, so `cdata-ended-at-first-angle` leaves what follows a `>` inside one as text.

`expected` pins what `allowedTags` leaves, before the conversion: EmDash then builds Portable Text from it, WordPress
sanitises it as HTML, so the outputs themselves aren't comparable. It holds:

- `text`: the text of what is left, every character of every text node in document order, character references
  decoded and nothing trimmed or collapsed: the spaces and newlines unwrapping adds (Ruling 40) are in it. For a
  `markdown` case it includes the newlines the Markdown renderer writes between blocks (`markdown-it` on EmDash,
  `league/commonmark` on WordPress, which write the same HTML for these cases);
- `tags`: the names of the elements left, in document order;
- `top`: the fragment's top-level nodes in order, `[name, text]` for an element (with all the text inside it) and
  `[null, text]` for a run of text. It pins where a kept element ends: a kept `p`, `li` or heading that the parser
  ends at a tag that is unwrapped ends there, so the unwrapped text that follows is outside it
  (`kept-p-ended-by-unwrapped-div`: `[["p", "Intro"], [null, "Body "]]`), and a platform that writes HTML must close
  it there;
- `issue`: the field's `removed_markup` warning, or its error (`unknown_markup` with `unknownMarkup: "fail"`, or
  `portable_text_too_complex` past the nesting limit), as `{ code, message }`, or `null` when nothing was unwrapped or
  removed. The message is EmDash's, which counts the
  elements whose text was kept and the elements of active content removed with their text. On WordPress the same
  words open the message, and markup `wp_kses_post` removes besides is named after them.

A case whose field fails (`unknown_markup`, `portable_text_too_complex`) has `text`, `tags` and `top` `null`: nothing
is written.

The text and elements are those of the fragment as the HTML standard's parser builds it (EmDash uses `parse5`), so an
element the parser adds counts like one written (`table-implied-tbody`: the `tbody` of a `tr` written straight in a
`table`), and so does one it ends early (`implied-paragraph-ends`, `implied-list-item-ends`: a `p` or `li` left
open ends where the next one starts). `parse5` reads the fragment in a `template`: a closer before any opener is
ignored (`stray-closers`), and after one a `</p>` is an empty paragraph and a `</br>` a `br`
(`stray-closers-after-a-tag`). An unfinished tag at the end gives nothing (`unfinished-tag-at-end`). A `<` in
text stays text when the tag after it is unwrapped (`raw-less-than-before-unwrapped`), and a `br` first in a kept
`pre` still gives a newline although the parser drops one straight after `<pre>` (`kept-pre-first-br`).

The cases keep to markup whose tree a token walk can rebuild. The WordPress plugin, which reads tokens with
WordPress's HTML API rather than building parse5's tree, doesn't reproduce these, and no case holds them: formatting
elements reopened after a misnested closer (the adoption agency algorithm, `<b><p>a</b>b</p>`), text or elements
moved out of a table (foster parenting, `<table>a<tr>`), and a table cell or row written outside any table
(which parse5's `template` context still reads as one). Where they differ, the counts in the message or a space may differ; the text is kept on both.

### `csv-cell-cases.json`

An array of `{ name, input?, output }`: `output` is what `csvCell(input)` writes for one cell of a job's log CSV
(`jobs/log.csv`, whose columns are `LOG_COLUMNS` in `engine/log.ts`). A case without `input` is `undefined`, which JSON
can't hold; it writes the same empty cell as `null`. Two rules, in this order:

1. **The formula guard.** A cell whose text starts with `=`, `+`, `-`, `@`, a tab or a CR gets a `'` first, so a
   spreadsheet shows it rather than running it. Only the first character counts: a cell that starts with a space, an
   LF or a no-break space before one of these isn't prefixed (it is quoted by rule 2 instead), nor is a full-width
   `＝`. A negative number is prefixed too (`-1` writes `'-1`).
2. **Quoting.** A cell, prefix included, that holds a `"`, a comma, a CR or an LF, or that JavaScript's `trim()` would
   change, is wrapped in `"` with each `"` doubled. `trim()` removes JavaScript's whitespace and line terminators at
   either end: space, tab, vertical tab, form feed, no-break space, the byte order mark, every other Unicode space
   separator (U+3000 among them), LF, CR, U+2028 and U+2029, but not a zero-width space (U+200B) or NEL (U+0085). So a
   tab first is prefixed and not quoted (`'\tx`), and a tab alone is both (`"'\t"`).

Values are turned to text as JavaScript's `String()` does: `null` and `undefined` as empty, numbers as JavaScript
writes them (`1e+21`, `1e-7`), booleans as `true` and `false`, an array as its items' text joined with commas (a
`null` item empty, nested arrays flattened), and any other object as `[object Object]`. The log's own cells are only
text, whole numbers and empty, so the arrays and objects pin `String()` rather than anything the log writes.

### `ai-suggest-cases.json`

One object pinning EmDash's mapping suggestions (M6d spec "What data leaves the site", "Provider requests",
"Validating a reply"), so the WordPress plugin's AI suggester sends the same request and keeps the same answer:

- `system` and `schema`: the static system prompt (`SYSTEM_PROMPT`) and reply schema (`REPLY_SCHEMA`), the same for
  every request and both providers. `payloadMaxBytes`, `maxTokens`, `defaultModel` and `fallbackBeta` are the constants
  around them.
- `payloads`: `{ name, collection, fields, sample, keys, expected }`. `buildPayload` builds the user message from the
  fields and keys sent and the sample's first records. `sample.rows` are objects here; a key a record lacks is absent,
  which differs from `null` (sent as `"null"`). `expected` is `{ ok: true, user, sent, fieldsSent, keysSent, steps,
  warnings }`, `user` being the whole user message (`<import_data>`, the payload as JSON with `<`, `>`, `&`, U+2028 and
  U+2029 escaped, `</import_data>`), or `{ ok: false, steps, warnings }` when the payload can't fit 48 KiB after the
  seven reductions, and no call is made. `steps` lists the reductions applied.
- `replies`: a model's answer as `validateReply` keeps it, against `fields`, `keys` and `sample` (the context's
  `keyColumn`, `keepKey` and `keepSlug` per case). An item for a field that wasn't sent, a second item for a field, and
  a key not sent are dropped and counted (`ai_unknown_field`, `ai_duplicate_field`, `ai_unknown_key`); a key already used
  leaves its field without one (`ai_duplicate_key`). Each kept pair carries the mapping the suggester's value checks
  give its field type, with the model's `dateFormat`, `decimalComma` or `portableTextFormat` only when every sampled
  value reads with it (`ai_option_dropped` otherwise). A reply that breaks the schema is `null`.
- `anthropic`: `params`, the request body for the default model and another (the SDK sends `betas` as the
  `anthropic-beta` header, not in the body), and `messages`, a Messages API body and the outcome `readMessage` gives.
- `openai`: which token field an OpenAI-compatible endpoint gets (`tokenField`), and `completions`, a Chat Completions
  body and the outcome `readCompletion` gives (with model `model-x` and status 200).
- `timeouts` (`aiTimeoutMs`, by fields sent) and `statuses` (`codeForStatus`, an HTTP status's failure code).

### `agent-tools.json`

The eight MCP tools of `plugin/mcp.ts` (`MCP_TOOLS`), sorted by name, so the WordPress plugin's agent access (its
parity slice 14) offers a counterpart for each with the same inputs. Each item is `{ name, route, destructive, input }`:

- `route` is the plugin route the tool calls, and `destructive` whether clients ask before each call.
- `input` is the tool's input as an agent sees it: draft-7 JSON Schema in input mode (`z.toJSONSchema(input, { target:
  "draft-7", io: "input" })`), as `tests/unit/mcp.test.ts` reads it, without `description` or `$schema`. A strict input
  has `"additionalProperties": false`. Rules JSON Schema can't hold are not here: `dry_run` takes exactly one of `text`
  and `sourceId`, and `text` is at most 1 MiB.

### `published-at-cases.json`

An array of `{ publishedAt, siteTimezone?, now, input?, output | error, noTimezone? }`, one value each, with no
`publishAt` in the template:

- `publishedAt`: the key as a template writes it (`from` is always `"v"`), with `format` and `tz` when set;
- `siteTimezone` (optional): the site's timezone for `tz: "site"`; `UTC` when absent;
- `now`: the moment the record is processed, which the future rule compares with: `2026-11-30T12:00:00.000Z`, or
  `2026-11-30T12:00:00.500Z` for the cases that pin whole seconds against a `now` with milliseconds;
- `input`: the value read at `v`; a case without `input` reads a missing path;
- `output`: the date written, a UTC instant truncated to its whole second (always `.000Z`), or `null` for an empty
  value, which writes no date; or `error.code`: the record's error for the field `publishedAt` (`invalid_date`,
  `not_scalar`, `published_in_future`);
- `noTimezone` (only with a date in `output`): `true` when the template sets no `tz` and the value named no timezone,
  so the job gets the warning `published_date_no_timezone` (`template-format.md` §11.1).

The script parses each case's `publishedAt` with `templateSchema` as a real top-level key and calls the engine's
`readPublishedAt` (`engine/published-at.ts`, EmDash 0.11.0) with the case's `now`. Its conversion is `publishAt`'s, a
`date` mapping into a `datetime` field; then WordPress's zero dates (`0000-00-00 00:00:00`, `0000-00-00T00:00:00`,
`0000-00-00`, trimmed, whatever the format) are empty; the instant is truncated to its whole second toward the past;
one before `1000-01-01T00:00:00.000Z` is `invalid_date`; one 60 seconds or more after `now` (both whole seconds) is
`published_in_future`; and `noTimezone` marks ISO 8601 text with no `Z` or offset after its time, a date-only value,
or text read with a `format` that has no unquoted `Z` or `z` token, when `tz` isn't set. A record that `publishAt`
schedules skips the future rule (§11.3, D15); the file has no such case, so each platform tests that pair itself.

The readings worth knowing: an ISO 8601 date-time without an offset (`2024-03-01T09:30:00`, WordPress's `date_gmt`)
is read in `tz`, UTC by default, and marked `noTimezone`; an explicit `"tz": "UTC"` reads it the same with no mark; a
space for `T` (`2024-03-01 09:30:00`) isn't ISO 8601 and needs a `format`; WordPress's zero dates are empty, and Go's
zero time `0001-01-01T00:00:00Z` is below the floor; milliseconds are dropped (`09:30:00.250Z`, `unixMs`), and Unix
`-1.5` truncates toward the past; a date 59.999 seconds ahead is written as `…59.000Z` and one 60 seconds ahead is
refused, also when `now` has milliseconds; the floor is judged on the instant, so `1000-01-01T10:00` in a zone 14
hours ahead of UTC is refused; and a local time ahead of UTC (`Pacific/Kiritimati`) is judged by the instant it names.

### `publish-guard-cases.json`

An array of `{ kind, config, guardKey, filter, publishDefault, warning, warningWithAlternative,
warningWithRecordedFilter }`, one source each
(`connectors.md` §2.18.5, D43, D50, D72):

- `kind`: the source's kind, or `null` for a URL source;
- `config`: the source's config as stored, or `null` for none;
- `guardKey`: what `guardKeyOf(kind, config)` gives, the key the guard is looked up by: `"mode:drafts"` when the
  config reads unpublished content (a draft mode: Sanity `perspective: "drafts"`, Strapi `status: "draft"`, Ghost
  `status: "all"`, Contentful `api: "preview"`, Notion `archived: true`, the value itself and of the kind's own key
  only), else the config's `resource` when it is text, else `"products"`. The guard is looked up by kind and then by
  this key, falling back to the kind's `"*"` guard (`wordpress`); the source has no guard when `warning` is `null`;
- `filter`: the filter the wizard inserts with `rules.missing` unpublish as the alternative, or `null`: no guard, or
  a draft mode's guard, which has none, so the wizard offers no alternative;
- `publishDefault`: **EmDash only**, a job's `publish` when it is left out: `false` for a draft-by-default kind or a
  draft mode. WordPress keeps its job option `publish` at `true` for every source, and ignores this field;
- `warning`: the warning a job carries when it publishes with a template that has neither a `source.filter` nor
  `rules.missing`, not dismissed; `null` when the source has no guard;
- `warningWithAlternative`: the warning a job carries when it publishes and runs `rules.missing: { "action":
  "unpublish" }`, its template's `source.filter` being `filter` as the wizard inserted it (recorded beside the saved
  template). When `filter` is `null` the template has no `source.filter` and no record of one (an inline template):
  a guard without a filter is never guarded by a template without one, so a draft mode still warns. `null` when the
  alternative guards the job, or when there is no guard;
- `warningWithRecordedFilter`: the same job, its template's `source.filter` being `status = 'published'` recorded as
  the wizard's: a filter that is no guard's own never guards the job, so this is always `warning`. For a draft mode
  it pins that a guard without a filter carries nothing (on WordPress, `carries()` refuses an empty guard).

Every guard's warning goes away when the job doesn't publish or the warning was dismissed for its template; the file
doesn't repeat those cases. The script calls the engine's `guardKeyOf`, `publishGuardOf`, `publishDefaultOf` and
`publishingOf` (`plugin/publish-guards.ts`, EmDash 0.12.0) on a source row of each case. On WordPress the template is
the job's (`PublishWarnings::forJob()` with a post target and the job option `publish` on), and the inserted filter
may follow a filter the wizard kept (`carries()`).

### `slug-cases.json`

An array of `{ slug, input?, entry, output | error, action?, change? }`, one value each (`template-format.md` §1,
ruling 12-24). The template reads `{ "k": "K1", "title": "Desk", "v": <input> }` with key `k`, the case's `slug` and
one `text` mapping `title`.

- `slug`: the top-level `slug` as a template writes it, `{ "from": "v" }` or an `expr`;
- `input`: the value read at `v`; a case without `input` reads a missing path;
- `entry`: `null` for a new entry (a create), or `{ "slug": "kept-slug" }` for an existing entry whose `title` is
  already `Desk` (an update);
- `output`: the slug the record writes, or `null` when it writes none; or `error.code`: the record's error for the
  field `slug` (`empty_slug`, `not_scalar`), the same for both entries;
- `action` (only with `output`): `create`, `update` or `unchanged`;
- `change` (only with `output`): the plan's slug change, `{ before, after }`, or `null` when the plan changes no slug.

The script reads each value with `applyTemplate` (`engine/template.ts`) and plans it with `planRecord`
(`engine/diff.ts`). A missing, `null` or blank value (blank after trimming, whitespace included) writes no slug, as a
`slug` mapping reads it empty (`value-cases.json`): a create sends none, so the platform makes the entry's slug as it
does for an entry created without one, and an update keeps the entry's slug (`unchanged` here). An expression that
gives `null`, nothing or blank text is the same. Non-blank text with nothing left after slugify (`---`, ` ! `, `日本語`)
still fails `empty_slug`. The cases' whitespace is ASCII.

### `media-cases.json`

An array of `{ input, output }`, one `image` or `file` mapping value each (`template-format.md` §12.2). There is no
`mapping`: the two types read a value the same way.

- `input`: the value read at the mapping's path;
- `output`: one of
  - `{ url, key }`: the media request, with the normalised URL and the media map key (`u` plus the SHA-256 of the URL
    in hex for text, `a` plus the SHA-256 of the attachment's `id` in hex for an attachment), and an attachment's
    `expiresAt` and `refresh` when it has them (Wave 3), and `auth` when it is exactly `"source"` (Wave 7);
  - `{ empty: true }`: the field is empty;
  - `{ error: { code } }`: the record's error for the field (`not_scalar`, `invalid_media_url`).

One case (Wave 3) is `{ html, output: { images } }` instead: the HTML of a `portableText` mapping with
`format: "html"`, and its distinct images in document order, each `{ url, key, alt }` with `expiresAt` and `refresh`
when set, and `auth: "source"` for an image with `data-flux-attachment-auth="source"` (Wave 7). An `<img>` with a valid `data-flux-attachment-id` is one image per id, whatever its signed URL, keyed `a`
plus the SHA-256 of the id; any other is keyed by its URL (`u` plus the SHA-256), and a `data-flux-attachment-ref`
without an id counts for nothing. What is stored keeps no `data-flux-*` attribute: EmDash's Portable Text has none
(the script checks it), and WordPress strips them from the post content.

Unlike `value-cases.json`, the error sits inside `output`. The script runs each input through `fieldConverter` on an
`image` mapping (`engine/template.ts`, which calls `mediaUrlConverter` in `engine/media.ts`, EmDash 0.12.0), and the
HTML case through `convertPortableText` (`engine/portable-text.ts`).

The readings worth knowing: the rest of a list after its first attachment is ignored; a list of strings and an object
without `id` fail `not_scalar`; an attachment's blank `url` fails `invalid_media_url` instead of being empty; an `id`'s
length counts code points, so 200 emoji are accepted and 201 ASCII characters are not; an optional key of the
wrong type is ignored, not refused; and a `refresh` of 501 characters fails `not_scalar`, as a bad `id` does.

Wave 7 (`template-format.md` §12.3) adds three inputs, generated once the engine keeps `auth`: `{ id: "a1", url:
"https://pim.example.com/f.jpg", auth: "source" }`, giving `{ url, key, auth: "source" }`; the same with `auth: true`,
giving `{ url, key }` without `auth`; and, in the HTML case, `<img data-flux-attachment-id="a2"
data-flux-attachment-auth="source" src="https://pim.example.com/g.jpg">`, whose image has `auth: "source"`. When the
core asks for a header and where it sends it are `download-auth/`'s (its `README.md`).

### `children-cases.json`

One object pinning `template-format.md` §13 for both platforms. EmDash runs each case on its engine with the unit
tests' fakes (`tests/fixtures/children-cases.ts`); nothing in it names an entry ID, a job ID or a time.

- `schemas`: the fields of the three collections the cases use (`courses`, the parents; `sessions` and `tutors`, the
  children), each child collection with a `course` reference field bound to a relation to `courses`. On WordPress, read
  them as post types with `meta:course` as the parent field.
- `template`: the base template, with both maps. A case's own `template` is complete.
- `arrays`: `{ name, template, record | generate, result }`, what one parent record's children read as (§13.1).
  `result` is `{ ok: true, maps, total }`, with each map's count of children or `null` when the record says nothing
  (a missing path, an expression that gives nothing), or `{ ok: false, error }` with the parent's error
  (`invalid_children`, `too_many_children`). `generate` stands for a record too large to list: `record` with each list
  made of `count` copies of `item`, `<n>` counting from 1.
- `keys`: a child key built with `$parent`, from the item and the parent record.
- `templateProblems`: `{ name, template, problems }`, each problem `path: message` as job creation reports it.
- `jobProblems`: the parent field's check at job creation (§13.2), with the child collection's fields.
- `runs`: `{ name, template, steps, result }`. Each case starts on an empty site and takes its `steps` in order: `run`
  imports those parent records as a new real job (`options` as job options; `batches` stops after that many batches,
  which leaves the job `running`), `retry` retries the last job, `lock` marks the entry of that collection and key as
  being edited, `refuse` makes the site refuse every child written with that many `seats` (`null` stops it), and
  `block` makes a `content:beforeDelete` plugin refuse to trash the entry of that collection and key, and `edit` is an
  editor saving the entry of that collection and key with the fields in `data` (and publishing it, on EmDash).
  `result` is the last job's: `status`, `rows` in order (`key`, `status`, `action`, `map` and `parent` for a child's
  row, `changes`, `errors`, `warnings`), `counters`, job `warnings`, `childCursor` while a parent's children are part
  written, `refused` (the maps whose threshold refused), and `site`: each entry's status by collection and key.
  The missing phase decides a parent first and cascades its children only once it is removed (or planned in a dry
  run). Their rows sort just below the parent's: on EmDash a cascaded child's seq is `S - 1/64 + (i + 1) / 2^26`,
  for the parent's seq `S` and the child's index `i`.
- `rollbacks`: `{ name, template, steps, result }`, the steps' runs and then a rollback of the last; `result` holds the
  rollback's rows, in the order of the rows they undo (a rollback undoes them newest first, so children before a
  parent the job created), and the site after it.

### `oauth/`

**Hand-written and normative** (`connectors.md` §10, train 5A of Wave 5). The values in the `hmac` vectors and the PKCE
challenges were computed once with a throwaway Node script (`node:crypto`), then deleted; the unit test
`shared-fixtures.test.ts` recomputes each one. Every case uses the clock `2026-12-01T12:00:00.000Z` and obviously fake
credentials (`test-…-not-real`, the client ID `flux-fixture-client`, the shop `flux-fixture.myshopify.com`), which match
no provider's token pattern. Hosts are `auth.example.com` (a generic provider), `oauth2.googleapis.com` and
`<shop>.myshopify.com`. The redirect URLs are `https://cms.example.com/_emdash/api/plugins/fluximporter/oauth/callback`
(EmDash) and `https://wp.example.com/wp-admin/admin-post.php?action=flux_importer_oauth` (WordPress).

| File | Holds |
| --- | --- |
| `pkce.json` | `[{ name, verifier, challenge, source }]`. The first entry is RFC 7636 Appendix B's pair; `fixture-flow` is the verifier the token cases send. |
| `authorize-urls.json` | `[{ name, profile, credential, state, challenge, redirectUri, scope, url }]` for `generic` without and with `scope`, `generic` whose `authorizeUrl` already has a query (the parameters follow with `&`), `google` (with the WordPress redirect URL, whose `?` and `=` are encoded) and `shopify` (no `grant_options[]`). `credential` holds `authorizeUrl` (`generic`), `clientId`, and `shop` (`shopify`); `scope` is `null` when there is none. `url` is the address `authorizeUrl` builds, byte for byte. |
| `shopify-callback-hmac.json` | `[{ name, source, secret, rawQuery, valid }]`: whether `rawQuery`'s `hmac` verifies with `secret` by `connectors.md` §10.9's rule. First Shopify's own example, then Flux's: a callback, a reordered query, a tampered `shop`, an `hmac` in upper case (invalid), a `signature` piece dropped like `hmac`, a repeated key (`ids[]=1&ids[]=2`) and the same with its values swapped (invalid), no `hmac`, and two. Only the first vector is Shopify's; the repeated-key vectors pin Flux's own rule, since Shopify documents no array parameters on an OAuth callback. |
| `callback/<case>.json` | One callback (below). |
| `token/<case>/exchange.json`, `expected.json` | One token-endpoint exchange (below). |

**Callback cases** (`connectors.md` §10.3, step 3): `{ now, protocol?, state, record, secrets?, rawQuery, expected }`.

- The replay runs the callback as the signed-in user `record.userId`. On WordPress that is a user with
  `manage_options` whom the test maps to `fixture-admin`; the `other_user` check is the completion route's on EmDash,
  and isn't a callback case.
- `protocol`: `false` when no OAuth protocol is registered (`no-protocol`); absent, Flux Importer Pro's protocol is.
- `record`: the state record stored under `state` before the callback (the fields the callback reads: `credential`,
  `profile`, `shop` for `shopify`, `redirectUri`, `userId`, `createdAt`), holding no code unless it has `code` and
  `codeAt` (`second-callback`).
- `secrets.clientSecret`: the credential's client secret, which the core resolves for a `shopify` record's `hmac`.
- `rawQuery`: the callback URL's query, byte for byte, without `?`.
- `expected.oauth`: the `oauth` parameter of the redirect: `complete`, or a completion result (`connectors.md` §10.8).
  With `complete`, `expected.state` is the redirect's `state` and `expected.code` the code stored on the record. The
  rest of the `Location` is each platform's own (EmDash's Sources tab, WordPress's).
- `expected.record`: `kept` (holding `code`, with `codeAt` equal to `now`) or `deleted`.
- `expected.absent` (optional): texts that must appear nowhere in the answer (the `Location` and any body), such as
  the provider's error text.

The cases: `ok`, `provider-error-with-text` (`denied`, and the provider's `error`, description and URI appear
nowhere), `iss-google-ok`, `iss-mismatch` (`mixup`), `iss-absent-supported-refused` (a `google` callback without
`iss`: `mixup`, as RFC 9207 §2.4 asks of a provider that says it supports `iss`), `iss-absent-unsupported-ok` (a
`generic` callback without `iss` completes), `shopify-shop-mismatch` (a valid `hmac` over another `shop`:
`shop_mismatch`), `shopify-bad-hmac` (`bad_signature`), `missing-code` (neither `code` nor `error`: `error`),
`second-callback` (a record that already holds a code: `expired`, and neither code survives), `expired` (a record
601 s old: `expired`), `no-protocol` (`pro_required`, for a `generic` record too).

**Token cases** (`connectors.md` §10.3 to §10.7). `exchange.json` follows the connector fixtures' layout
(`connectors/README.md`: `requests` with `method`, `host`, `path`, `query`, `form`, `headers`, `wait`, and `response`
with `status`, `headers`, `body` and `delayMs`), with these keys around it:

- `name`: the credential's name (messages may quote it); `credential`: its fields without the secret, `kind` and
  `profile` included; `secrets`: `{ "clientSecret" }`, or `{}` for a public client;
- `grant`: `client_credentials`, `authorization_code`, `refresh_token` or `revoke` (Google's disconnect);
- `input` (`authorization_code`): `{ code, redirectUri, verifier }`, from the state record and the callback;
- `stored` (`refresh_token`, `revoke`): the token state before the call;
- `now`: the clock. `response.delayMs` past 30,000 runs out the token-request cap (`refresh-timeout-after-send-not-retried`).

Times in `stored`, `tokens` and `answer` are ISO strings here; the code holds them as epoch milliseconds.

`requests[].headers` pins `content-type`, `accept` and, for `basic`, `authorization`. A `post` or `none` request must
carry no `Authorization` header at all (`connectors.md` §10.9), which the replay checks though `headers` doesn't list
it. `form` is compared as pairs in any order. `expected.json` is exactly one of:

- `{ "tokens": { accessToken, refreshToken?, expiresAt?, refreshExpiresAt?, scope? } }`: the token state written, a
  key absent when there is none (`connectedAt`, `connectedBy` and `needsReconnect` are the core's and aren't pinned);
  times as `connectors.md` §10.9 says. `{ "tokens": null }`: the tokens were deleted (`google-revoke`).
- `{ "error": "<code>", "messageIncludes": "<text>", "requests": <n> }`: the call failed with that code, its message
  contains that text, and exactly `n` requests were sent. Optional: `needsReconnect: true` (the credential now shows
  Reconnect) and `messageExcludes`, texts the message must not contain (tokens, secrets, an HTML body's text).
- `{ "result": "<completion result>" }`: the completion answer a code exchange gives (`invalid_grant`).

It may also hold `answer`, for the protocol layer, and for a `revoke` case `revoke`: what the core reports for the
revoke on a delete (`revoked` or `failed`, `connectors.md` §10.5).

**Which layer checks what.** A token case is replayed at two layers, and each compares its own keys:

- **The protocol** (Flux Importer Pro's `exchange`, `refresh`, `clientCredentials` and `revoke`, in
  `@fluximporter/connectors` and WordPress Pro) checks `requests`, including the client-credentials retry, and
  `answer`: the `TokenAnswer` it returns, `{ accessToken, refreshToken?, expiresAt?, refreshExpiresAt?, scope? }` taken
  from the body alone, with nothing stored or requested filled in. `{ "invalidGrant": true }` means it throws its
  invalid-grant error; `null` means it returns nothing (`revoke`, on a `200` or a `400` with `error=invalid_token`:
  the grant is already gone); `{ "revokeFailed": true }` means `revoke` throws its masked error (no answer, a
  timeout or any other status). The core deletes the tokens either way. Without `answer`, the protocol
  returns `tokens` (a success), or throws `error` with its `messageIncludes` and `messageExcludes`, which the core
  passes through.
- **The core** (the token source, `oauth/complete` and disconnect, on EmDash and WordPress free) replays the case
  through a protocol and checks `tokens`, `needsReconnect`, `result`, and the message of an `error` whose `answer` is
  `invalidGrant` (the reconnect message). Section 10.5's carry-over rules make `tokens` from the answer and `stored`:
  that is where `refresh-keeps-old-when-absent`, `refresh-no-expires-in` and `code-exchange-public-client` differ
  from their `answer`.

The cases: `client-credentials-basic`, `client-credentials-post` (with `audience`), `basic-auth-encoding` (an ID and
secret holding `:`, a space and `%`, form-encoded before base64, RFC 6749 §2.3.1), `code-exchange` (a lower-case
`bearer`), `code-exchange-public-client` (no scope in the answer: the requested one is stored), `refresh` (the same
refresh token echoed), `refresh-rotation`, `refresh-keeps-old-when-absent` (the old refresh token and its
`refreshExpiresAt` kept together), `refresh-no-expires-in` (a stale stored `expiresAt` and a new refresh token without
`refresh_token_expires_in`: neither time survives), `invalid-grant-exchange`, `invalid-grant-refresh`,
`refresh-401-invalid-grant` (a `401` whose body says `invalid_grant`), `invalid-client`, `invalid-scope`,
`scope-narrowed`, `no-expires-in`, `non-bearer-refused`, `html-error-body`, `no-access-token` (JSON without
`access_token`), `redirect-refused`, `client-credentials-5xx-retried-once` (`503`, 2 s, then the token, whose
`expiresAt` counts from the second answer), `client-credentials-5xx-twice` and `client-credentials-429-twice`
(`CONNECT_FAILED` after the one retry), `refresh-5xx-not-retried`, `refresh-timeout-after-send-not-retried`,
`shopify-client-credentials` (Shopify's documented answer: `access_token`, `scope`, `expires_in` 86399, no
`token_type`), `shopify-no-token-type` (an answer with neither `token_type` nor `expires_in`), `shopify-code-expiring`
(`expiring=1`; `refresh_token_expires_in` 7776000), `shopify-refresh-rotation`, `google-code-offline` (with the
WordPress redirect URL), `google-revoke` (the refresh token, in the form body), `google-revoke-access-token` (no
refresh token stored: the access token), `google-revoke-fails` (a `400` with `error=invalid_token`: the grant is
already gone, so it counts as revoked), `google-revoke-server-error` (a `500` from Google: `revoke` throws, the core
reports `failed`, and the tokens are deleted anyway).

### `push/`

**Hand-written and normative** (`connectors.md` §11, train 5D of Wave 5). The HMACs and body hashes were computed once
with a throwaway Node script (`node:crypto`), then deleted; the unit test `shared-fixtures.test.ts` recomputes each
one. Every case uses the clock `2026-12-01T12:00:00.000Z` (minute 29935440) unless a step gives its own `now`, and
obviously fake values: the Shopify client secret `test-shopify-client-secret-not-real`, the WooCommerce secrets
`0123456789abcdef…` (current) and `fedcba9876543210…` (previous), each 64 hex digits, the shop
`flux-fixture-shop.myshopify.com`, the store `https://shop.example.com`, and the push IDs `Zml4dHVyZS1wdXNoLWlkMQ`
(Shopify), `Zml4dHVyZS1wdXNoLWlkMg` (WooCommerce) and `Zml4dHVyZS1wdXNoLWlkOQ` (no source), base64url of
`fixture-push-id1`, `…2` and `…9`.

**Where the bodies come from.** The WooCommerce deliveries, their headers and the ping were recorded on 2026-12-24 from
a throwaway WooCommerce 11.0.2 (WordPress Pro's pinned test zip, sha256
`000a7d7e704f0fb03cf4a27caff46830095b3c7f374561305972f2cad43df804`) on WordPress 6.9.12 and PHP 8.1, with webhooks for
the four product topics pointing at a local capture endpoint, synchronous delivery, and a simple product (22), a
variable product (23) with variations (24, 25), a product moved to the trash and back, and a product deleted before its
delivery was built. `woocommerce-recorded` in `signatures.json` is a delivery as sent, with the capture's secret
`fixture-woocommerce-webhook-secret-…`; elsewhere the address `http://localhost:9455` is replaced by
`https://shop.example.com` (so the bodies change) and the signatures are recomputed with the fixture secrets. The
environment is gone. The Shopify bodies are **doc-derived**: `products/delete` and the ID 788032119674292922 are
Shopify's 2026-10 sample, the others are written to the `includeFields` shape, and none is a recorded delivery (no
Shopify store exists for the fixtures; the owner's dev store checks them at article capture). The bodies of 1 MiB and
more are generated, not stored (below).

**Bodies.** A request body is `{ "base64" }`, or generated: `{ "prefix", "fill", "suffix", "bytes" }` is `prefix`, then
`fill` repeated, then `suffix`, `bytes` bytes in all (UTF-8, all ASCII here). In `hints/` the body is the text itself.

| File | Holds |
| --- | --- |
| `signatures.json` | `[{ receiver, name, source, secret, previous?, now?, headers, body, valid }]`: whether `verify` passes `body` (base64) with `headers` and the secrets. `previous` is `{ secret, rotatedAt }` and `now` the clock, for the rotation vectors: the core passes the previous secret only while `now` is before `rotatedAt` + 24 hours (`connectors.md` §11.7, "Secrets"), so a vector whose 24 hours are over is replayed with `previous: null`. `valid` is `true`, `false`, or `"ping"` (`verify` answers `"ping"`). Shopify: Flux's vector by the documented recipe (Shopify publishes none), a tampered body, the header name in another case, a hex digest, an empty secret, and a non-canonical base64 of the right bytes (invalid: the comparison is of strings). WooCommerce: a recorded delivery, a tampered body, the recorded ping, the current secret during the 24 hours, the previous one 1 ms before they end (valid) and exactly when they end (invalid). |
| `hints/<case>.json` | `{ description, receiver, config, headers, body, expected }`: `expected` is `{ "recordIds": [...] }` (typed as the connector's ID key) or `{ "error": "unreadable" }` (`hints` throws, anything). Times in every push fixture are ISO 8601 UTC strings; a core that stores epoch milliseconds converts before comparing. |
| `receive/<case>.json` | One delivery through the route (below). |
| `inbox/<case>.json` | One inbox script (below). |
| `pin-cases.json` | `{ description, cases: [{ name, kind, before, after, samePin }] }`: whether a provider source's schedule pin moves from config `before` to `after`, with the keys push owns left out (`connectors.md` §11.6). Each core compares two of its own pins; the pins differ between the cores. Both cores replay every case, and EmDash's admin agrees on each (its "Also update these schedules" prompt shows exactly when the pin moves). |

**Hint cases**: `shopify-products-update` (the GID from `admin_graphql_api_id`), `shopify-products-delete-id-only`
(`gid://shopify/Product/<id>`, the ID past 2^53 kept to the digit), `shopify-collections-delete-id-only`,
`shopify-other-resource-topic-no-record` (`[]`), `shopify-gid-wrong-type-uses-id`, `shopify-not-an-object-unreadable`,
`shopify-other-shop-no-record` (`[]`), `shopify-shop-compared-as-parsed`, `woo-product-updated`, `woo-variation-updated-maps-to-parent` (recorded:
variation 24's delivery hints 23), `woo-product-deleted`, `woo-deleted-before-delivery-unreadable` (recorded: the
REST error body), `woo-variation-parent-zero-unreadable` (recorded: variation 25 deleted before its body was built)
and `woo-unknown-topic-no-record` (`[]`).

**Receive cases**: `{ description, now, licence, source, secrets, before, request, expected }`.

- `licence`: `active`, `inactive` (a cached "ok but lapsed") or `missing` (no cached answer), what `licenceCached` reads.
- `source`: `{ id, kind, pushId, pushRotatedAt?, config, schedules }`, or `null` when no source has the `to` (the
  lookup finds nothing). `schedules`: `[{ id, paused, busy, lastTriggerAt }]`.
- `secrets`: `{ current, previous }` as stored: the credential's `clientSecret` for Shopify, the generated secret and
  the previous one (`null` once revoked) for WooCommerce. The core decides from `pushRotatedAt` whether to pass
  `previous` to `verify`.
- `before`: `{ meta, markers, rate, unverified }`: the meta record (`null` when there is none yet), the pending markers
  `[{ recordId, seq }]`, and this minute's rate and failed-verification counters.
- `request`: `{ method, query, headers, body }`, headers lower-case, as they reach the receiver.
- `expected`: `status` and `body` (the answer, byte for byte); `hmac` (whether any HMAC was computed); `rows` (the rows
  added, `[{ seq, recordId, receivedAt }]`); `meta`, `markers`, `rate` and `unverified` after (the whole meta record and
  marker list; `meta: null` means none was written, which WordPress, whose meta row always exists, reads as
  "unchanged from `before`", and a `before.meta` of `null` as the default counters); `marks` (`[{ schedule, result, dueAt }]`, `result` one of
  `marked`, `deferred`, `busy`, `paused`); `log: "warning"` when a warning is logged; and `absent`, texts that must
  appear in no answer, log line, error or warning (the secrets, the request's signature and the source's `pushId`).

The cases: `unknown-push-id-401`, `bad-signature-401`, `unverified-flood-1mib-valid-202`,
`unverified-over-limit-over-1mib-401-no-hmac`, `replayed-delivery-200-no-mark`, `shopify-stale-triggered-at-200`,
`over-rate-existing-hint-no-overflow`, `woo-previous-secret-within-24h-202`, `woo-previous-secret-after-24h-401`,
`woo-previous-secret-revoked-401`, `shopify-update-202`, `shopify-delete-without-gid-202`, `woo-ping-200`,
`woo-update-202`, `woo-variation-update-202` (it shares `woo-update-202`'s delivery ID, as WooCommerce sent them, and
isn't a replay), `verified-over-rate-202-overflow`, `shopify-over-1mib-202-overflow`, `unreadable-body-202-overflow`
(the recorded REST error body of a product deleted before delivery), `licence-lapsed-202-held-not-marked`,
`licence-cache-missing-202-held`, `inbox-full-202-overflow`, `paused-schedule-not-marked`, `busy-run-deferred`,
`unresolved-secret-401` (no HMAC), `push-off-401`, `malformed-to-401`, `replayed-over-cap-200-no-overflow` (the
replay check comes before the cap), `topic-names-no-record-202` and `joined-delivery-id-not-a-ring-key`.

WordPress replays the receive cases through its own route URL (`/wp-json/flux-importer-pro/v1/push/<pushId>` instead
of `?to=`), with the meta record's names in snake case, without `inflight`, and ignoring `markers` (it has none,
`connectors.md` §11.7).

**Inbox cases**: `{ description, platforms, sourceId, now, before, steps, after }`.

- `platforms`: `["emdash", "wordpress"]`, or `["emdash"]` for the cases that split a delivery into its EmDash phases or
  depend on `inflight`; WordPress serialises a delivery under its meta row lock and replays only the others.
- `before`: `{ meta, rows, markers, rate, committed }`. `rows` is `[{ seq, recordId, receivedAt }]`, or `null` when
  the case never reads them (`record-at-10000-sets-overflow`, whose 10,000 rows aren't listed); `committed` is the
  last committed fetch's `state` (`connectors.md` §4.3), or `null`. The fetch was full when its `fullAt` equals its
  `startedAt`.
- `steps`, in order, each with its `expect`:
  - `record` `{ now, recordId, deliveryKey }`: a whole delivery's recording; `expect.result` is `stored` (with its
    `seq`), `pending` or `overflow`;
  - EmDash's phases of one delivery, named by `delivery`: `check` `{ now, recordId }` (`expect.decision`: `store`,
    `pending` or `overflow`), `reserve` `{ now }` (`expect.seq`), `write` `{ now }` (`expect.written`), `settle`
    `{ now, deliveryKey }` (`expect.overflow`: whether the settle took an overflow), and `crash` (that delivery does
    nothing more);
  - `replayCheck` `{ deliveryKey }`: whether the key is in `recent` (`expect.replay`);
  - `beginRead` `{ now }` (`expect`: `{ count, overflow, seq }`, what the fetch's `push` gets); `pages`
    (`expect`: `{ rows, ids }`, the rows read up to `readMark` and the distinct IDs in `seq` order); `plan`
    `{ fullDue }` (`expect.kind`: `full`, `hint-only` or `list`);
  - `commit` `{ state }`: the fetch committed with that state; `fail`: it failed or was refused, committing nothing;
  - `drain` `{ now }` (`expect`: `{ deleted, count, overflow }`) and `sweep` `{ now }` (the same);
  - `pushOff` `{ now }`: push turned off (`expect.deleted`, the rows deleted; `connectors.md` §11.7, "Turning push
    off");
  - `runEnd` `{ outcome, licence }`: the run ended (`outcome` `committed` or `failed`, `licence` what
    `licenceCached` reads); `expect.remark` is whether the end-of-run re-mark marks the schedules.
- `after`: `{ meta, rows, markers, rate }` once every step has run (`rows: null` when `before.rows` is, meaning no row
  was added; `rate`, like `before.rate`, is the counter of the case's `now` minute, so a hint stored in a later minute
  doesn't move it).

The cases: `record-new`, `record-pending-key-adds-nothing`, `record-after-read-appends`,
`record-concurrent-same-id-coalesced-on-read`, `record-at-10000-sets-overflow`, `drain-up-to-mark`,
`drain-keeps-row-delivered-after-read`, `count-recomputed-after-drain`, `count-recomputed-after-crash-gap`,
`sweep-unread-sets-overflow`, `refused-fetch-drains-nothing`, `overflow-cleared-after-full`,
`no-hints-lists-and-reuses`, `one-hint-hint-only`, `row-landing-after-begin-read-not-drained`,
`crash-before-row-retry-not-swallowed`, `stale-inflight-dropped-after-60s`, `late-row-write-sets-overflow`,
`sweep-unread-means-above-committed-inbox-mark`, `rate-counter-counts-stored-hints-only`, `push-off-keeps-seq`,
`overflow-during-busy-run-remarked`, `failed-run-remarks-nothing`, `overflow-pending-takes-no-seq` and
`remark-only-when-seq-above-mark`.
