# Pro integrations, Wave 1: design appendix

Date: 2026-12-22. Appendix to `docs/superpowers/specs/2026-12-22-pro-integrations-design.md` (the programme design,
emdash PR #165), whose "Calls made for the builder" bind this document. Wave 1 covers four Flux Importer Pro
integrations, each on EmDash and WordPress: the RSS/Atom preset, the Google Merchant feed preset, the Google Sheets
connector and the Airtable connector. It also covers the site's shared article pieces: the call-to-action component
and the animation pipeline.

Plan: `docs/superpowers/plans/2026-12-22-pro-integrations-wave-1.md`.

Where this document disagrees with the programme design, it says so in section 10, "Deviations", with a
recommendation. Nothing is changed silently.

## 1. Summary of the decisions

| Topic | Decision | Section |
| --- | --- | --- |
| What a preset is | A shared preset file (`docs/shared/presets/<id>.json`): one or more variants, each an ordinary template v1 without `collection`, `locale` or `target`, whose `fields` are keyed by role names, plus each role's match names and WordPress target. Applying a preset gives an ordinary template, which the user edits, saves and exports like any other. No template key records the preset. | 2 |
| Where presets are applied | A dormant mechanism in each free core: an extension point, a route and the wizard's "Start from a preset". The Pro plugins supply the preset files and the licence check. Free without Pro offers no presets. | 2.4, 10 (D5) |
| The API connectors' output | A new connector output kind, "API records": JSON Lines, one object per record, every key on every record, typed values, attachments as attachment objects and linked records as lists of record IDs. The import engines read it with the existing JSON Lines reader. | 3 |
| Contract changes | Template format: the date format `"rfc2822"` and attachment objects in `image` and `file` mappings. Connectors: two kinds (`google-sheets`, `airtable`), the API records output, choice fields, the provider form's `format` and `suggest` hints, change detection, rate limits and `RATE_LIMITED`. New shared preset files and fixtures. | 4 |
| Outbound hosts on EmDash | Not declarable in a manifest: Flux Importer Pro is the core's native plugin, which already declares `network:request:unrestricted` and calls `fetch()` directly. Each API connector pins its own host list in code and refuses any other host, including redirects. The Pro README and docs list the hosts. | 6, 10 (D1) |
| Google service account | The JSON key is a stored secret credential; the connector signs an RS256 JWT with WebCrypto and exchanges it for an access token. A spike opens the wave; if it fails, Sheets ships with the API-key path first. | 5.3, 9 |
| Airtable incremental runs | A one-request check (records modified since the last full fetch, by `LAST_MODIFIED_TIME()`) skips an unchanged table. A full fetch runs at least every 24 hours, and always with `force`, because deletions and computed-field changes don't move `LAST_MODIFIED_TIME()`. | 5.4, 10 (D4) |
| Article pieces | `GuideCTA` gains a top placement, an integration name and the founder code; a new `GuideAnimation` component shows an animation with a poster frame, using plain HTML; a recording and conversion tool lives in its own folder with its own dependencies. | 8 |

## 2. Presets

### 2.1 What a preset is

A preset is a Pro-shipped mapping for a well-known feed shape. The user picks a URL source (or a saved URL source), picks
the preset, and gets a template already mapped onto their collection (EmDash) or post type (WordPress). The mapping
stays editable. Once saved, the result is an ordinary template: it exports and imports on both platforms, runs on a
schedule, and keeps working if the licence lapses, as any saved template does. Only creating a template from a preset
needs an active licence (section 2.6).

The programme design left the internal shape to the builder: "a template the Pro plugin ships, or a source kind". It is
neither exactly. A source kind would hide the feed behind a connector, and the feeds are plain XML over HTTP, which
the URL source already fetches with its conditional requests, size limits and schedules. A plain template can't work
either, because it has to name a collection and fields that only exist on the user's site. So a preset is a file of
templates keyed by *roles* (`title`, `price`, `image`), plus the rules that match each role to a field of the chosen
collection.

### 2.2 The preset file

`docs/shared/presets/<id>.json` is normative. Each Pro plugin ships a byte-for-byte copy, pinned to the emdash commit
it came from, as the WordPress plugin pins the fixtures.

```json
{
  "format": "fluximporter.preset",
  "formatVersion": 1,
  "id": "rss",
  "label": "RSS or Atom feed",
  "description": "Blog posts, news and podcasts from an RSS 2.0, RSS 1.0 (RDF) or Atom 1.0 feed.",
  "variants": [
    {
      "id": "rss2",
      "label": "RSS 2.0",
      "requires": [],
      "template": {
        "version": 1,
        "source": { "format": "xml", "records": "rss/channel/item" },
        "key": { "expr": "guid ? guid : link" },
        "slug": { "from": "title" },
        "fields": {
          "title": { "type": "text", "from": "title" }
        },
        "taxonomies": {
          "categories": { "from": "category", "create": true }
        },
        "publishedAt": { "from": "pubDate", "format": "rfc2822" },
        "rules": { "mode": "upsert" }
      }
    }
  ],
  "roles": {
    "title": { "label": "Title", "match": ["title", "name", "headline"], "wordpress": "post_title" }
  },
  "taxonomies": {
    "categories": { "label": "Categories", "match": ["category", "categories", "tags", "topics"], "wordpress": "category" }
  }
}
```

(The example is cut to one role. Sections 5.1 and 5.2 list every role.)

| Key | Type | Rule |
| --- | --- | --- |
| `format`, `formatVersion` | `"fluximporter.preset"`, `1` | Required. |
| `id` | string | Required: 1 to 64 characters of `a-z`, `0-9` and `-`. Unique among the presets a plugin ships. |
| `label`, `description` | string | Required: 1 to 100 and 1 to 300 characters, plain text. |
| `variants` | array, 1 to 8 items | Required. Tried in order (section 2.3). |
| `variants[].id` | string | Required: as `id`, unique within the preset. |
| `variants[].label` | string | Required: 1 to 100 characters. |
| `variants[].requires` | array of paths | Optional, default `[]`: paths (as `from` reads them) of which each must have a value in at least one sampled record for the variant to match. |
| `variants[].template` | object | Required: a template v1 as `docs/shared/template-format.md` defines it, with no `collection`, `locale`, `target`, `bylines`, `translationOf` or `publishAt`. Each key of `fields` is a role named in `roles`; each key of `taxonomies` is a taxonomy role named in `taxonomies`. A variant may leave a role out. |
| `roles` | object | Required: each role's name (the same syntax as an EmDash field slug, `^[a-z][a-z0-9_]{0,62}$`) to `{ label, match, wordpress? }`. Key order is priority order (section 2.4). |
| `roles.<role>.match` | array of strings, 1 to 12 | Names a field may have for the role to match it (section 2.4). |
| `roles.<role>.wordpress` | string | Optional: the WordPress field target the role maps to (`post_title`, `post_content`, `post_excerpt`, `post_thumbnail` or a `meta:<key>`). Without it the role isn't mapped on WordPress unless the user maps it. |
| `taxonomies` | object | Optional: each taxonomy role to `{ label, match, wordpress? }`, as for roles; `wordpress` names a taxonomy. |

Both plugins check a preset file when they load it, against these rules and against their template validation (every
variant's template is a valid template once a collection or target is added). An invalid preset is a bug in the Pro
plugin, so the Pro plugin's unit tests load every shipped preset file. At runtime an invalid preset is left out of the
list and logged, rather than failing the plugin.

### 2.3 Choosing the variant

Presets are applied to a source the wizard has already fetched and staged. Each variant's `source` block is tried, in
order, on the staged file's first 20 records, read as a job would read them. The first variant that reads at least one
record, and finds a value for each of its `requires` paths in at least one of them, wins. If none matches, the answer
is `PRESET_NO_MATCH` (HTTP 400, "This feed doesn't look like <preset label>: none of <variant labels> found records")
and nothing changes in the wizard.

### 2.4 Applying a preset

**EmDash.** `applyPreset` (`packages/emdash/src/engine/presets.ts`) is a pure function of the preset, the chosen variant,
the collection's fields (slug, label, type, options) and its taxonomies (name, label). It returns a template and the
roles it couldn't place.

1. For each role, in the order `roles` lists them, among the variant's `fields`:
   - The candidates are the collection's fields that aren't taken yet and aren't `flux_source_id`, whose type the role's
     mapping can write (`COMPATIBLE` in `engine/template.ts`). There is one retype: a `text` mapping into a `select`
     field becomes `{ "type": "select", "ignoreCase": true }` with the same `from` or `expr`.
   - Each candidate is scored with the deterministic suggester's name score (`nameScore`, `engine/suggest.ts`)
     against each of the role's `match` names and the role's own name, keeping the best. Candidates below
     `CANDIDATE_MIN_HUNDREDTHS` are dropped.
   - The best score wins. A tie goes to the field that comes first in the collection. The field is then taken.
2. Taxonomy roles are matched the same way against the collection's taxonomies (name and label). The winner becomes
   `taxonomies.<site taxonomy name>`.
3. `key`, `slug`, `publishedAt`, `source` and `rules` are copied from the variant. `rules` is always
   `{ "mode": "upsert" }`: no `missing`, so items that leave a feed are left alone (feeds are windows, not full lists;
   call 8 of the programme design).
4. The result gets the collection and the wizard's locale, and goes through the same validation as any template. Roles
   left without a field are returned as `unmatched`, in role order. The wizard lists them under the mapping, with each
   role's `from` or `expr` ready to use, so a user can add a field and map it by hand.

The function is deterministic. `docs/shared/fixtures/preset-cases.json` pins it (section 4.4).

**WordPress.** For the chosen post type, each role with a `wordpress` target that is valid there (`post_thumbnail`
needs `thumbnail` support) maps to that target. The same `select` retype applies to ACF select fields, the only select
targets on WordPress. A taxonomy role maps to its `wordpress` taxonomy when that taxonomy is registered for the post
type. Everything else is unmatched, as on EmDash. WordPress has no collection field names to score, so the match lists
aren't used there.

### 2.5 The wizard

Both wizards change the same way, in their core:

- **Source step.** Under the saved templates, a "Start from a preset" group lists the presets the extension supplies,
  once the data is sampled. Picking one calls `presets/apply` without a collection: it answers the variant and its
  `source` block, which replaces the step's source settings, so the sample shows the feed's records.
- **Target step.** Unchanged.
- **Map step.** On entry, with a preset chosen and nothing mapped, the wizard calls `presets/apply` with the collection
  (or post type) and loads the template it answers, instead of asking for mapping suggestions. "Suggest mapping" stays
  available and works as before. The unmatched roles are listed as described above.
- The loaded template is unsaved. Saving it is the existing "Save as template".

With no extension presets (the free plugin alone), the group isn't shown and the routes answer `404 NO_PRESETS`.

### 2.6 Licence

The extension point carries a `require(context)` check, which Pro wires to its licence gate, exactly as the connectors
do: `presets/apply` asks it first and answers the gate's refusal (`LICENCE_REQUIRED`, `NOT_ACTIVATED` and so on) with
the gate's status. Listing the presets needs no licence, so the wizard can show what Pro offers and say why it is
locked. Templates made from a preset run without the licence, like any saved template (call 7: "Each connector refuses
to run without an active licence"; a preset isn't a connector).

## 3. The "API records" connector output kind

Google Sheets and Airtable produce **API records**: one staged JSON Lines file, read with the template's
`source.format: "jsonl"`, which the provider form names (section 4.2), so the wizard proposes it.

- **Encoding.** UTF-8, one JSON object per record, each followed by `\n` (the last one too). An empty table or sheet
  stages an empty file (0 bytes): a valid source with no records.
- **The whole table.** The connector reads every page before staging anything. A failure on any page fails the fetch,
  and nothing is staged, so no import ever sees part of a table (section 5 of `connectors.md` applies as for the other
  connectors).
- **Keys.** Each connector defines its keys (sections 5.3 and 5.4), in a fixed order. Every record has every key: an
  empty value is `null`, never a missing key, so a path the template reads is never "not found in the first 20
  records" because the first rows happen to be empty. A name containing `.` is kept as written. It can't be named by a
  `from` path, so the wizards offer it as an expression with the name in backticks (`` `No. of units` ``; section 4.3).
- **Values.** JSON `null`, booleans, numbers, strings, lists and objects as each connector's table says. Numbers are
  finite JSON numbers. Date-only values are `"YYYY-MM-DD"`. Date-times are ISO 8601: with `Z` when the API gives an
  instant (Airtable), without a zone when it gives a wall-clock value (Sheets, as the XLSX reader writes it).
- **Attachments.** A list of *attachment objects*:
  `{ "id": "<stable id>", "url": "<download URL>", "filename": "<name>", "type": "<MIME type>", "size": <bytes> }`, plus
  `width` and `height` for images when the API gives them. `id` is stable for the same file across fetches and unique
  across the site's sources. `url` may be temporary. The `image` and `file` mappings read attachment objects (section
  4.1), and the media identity is `id`, not `url`.
- **Linked records.** A list of the linked records' IDs (strings), in the API's order. A `reference` mapping with
  `match: "key"` links them to entries imported from the linked table with its record ID as their key.
- **Size.** The connector counts the bytes it writes against the site's limit (`maxSourceBytes` on EmDash,
  `wp_max_upload_size()` on WordPress) and stops with `TOO_LARGE` past it.

## 4. Contract changes

### 4.1 `docs/shared/template-format.md`

**A. The date format `"rfc2822"`** (new section 12.1, and the `format` rows of `date`, `publishAt` and `publishedAt`).
RSS 2.0 dates (`pubDate`) are RFC 822 dates as RFC 5322 §3.3 updates them. Real feeds use `GMT`, `UT`, the US zone
names, one-digit days, no weekday, or a weekday that doesn't match the date. A Luxon token format can't read all of
these, so `format` gains a third named value next to `"unix"` and `"unixMs"`. It reads text as follows, defined here so
the two platforms don't depend on one library's parser:

1. Comments in parentheses are replaced by a space, runs of whitespace (space, tab, CR, LF) become one space, and the
   text is trimmed. A comment runs from `(` to its matching `)`, and comments nest (`(a (b) c)` is one comment); an
   unmatched `(` or `)` makes the text `invalid_date`.
2. Then it must be `[day-name ","] day month year time [zone]`, the parts separated by one space, except that the space
   after the comma may be missing (`Mon,20 Nov 2026 09:30:00 GMT`). A zone needs its space (`09:30:00+0200` is
   `invalid_date`):
   - `day-name` is `Mon` to `Sun` (any case). It is ignored, even when it doesn't match the date.
   - `day` is 1 or 2 digits.
   - `month` is `Jan` to `Dec` (any case).
   - `year` is 4 digits, or 2 digits read as RFC 5322 §4.3 says: `00` to `49` as 2000 to 2049, `50` to `99` as 1950 to
     1999.
   - `time` is `HH:mm` or `HH:mm:ss`, 24-hour.
   - `zone` is `+hhmm` or `-hhmm`; `UT`, `GMT` or `Z` (UTC); `EST`, `EDT`, `CST`, `CDT`, `MST`, `MDT`, `PST` or `PDT`
     (RFC 5322 §4.3 offsets; any case). `-0000` is UTC.
3. A text without `zone` is read in `tz` and counts as "named no timezone" for `published_date_no_timezone`. Any other
   text, an impossible date (`31 Feb`) or a time past `23:59:59` is `invalid_date`. A number is `invalid_date`, as for
   any `format` but `"unix"` and `"unixMs"`.

Errors, whole-second truncation, the future rule and the year range work as for any `publishedAt` or `date` value. The
fixture cases: `value-cases.json` gets `date` cases with `"format": "rfc2822"` (each zone form, a one-digit day, no
day-name, a wrong day-name, no space after the comma, a zone without its space, two-digit years `49` and `50`, a
comment, a nested comment, an unmatched `(`, extra spaces, no zone with `tz`, `31 Feb`, `24:00`, an ISO string, a
number, `null`). `published-at-cases.json` gets four cases (`GMT`, `+0200`, no zone, no zone
with `tz: "UTC"`) with the `noTimezone` mark.

**B. Attachment objects in `image` and `file`** (new section 12.2). Today these mappings take text only, and an object
or list fails `not_scalar`. From this release:

- They take text (unchanged), an **attachment** (an object with a string `url` and a string `id` of 1 to 200
  characters; `filename`, `type` and `size` optional; other keys ignored), or a list whose first item is an attachment.
  The rest of the list is ignored; an `expr` such as `Photos[1]` picks another item. An empty list is empty. Any other
  object or list still fails `not_scalar`, so records that failed before fail the same way unless their value is an
  attachment.
- `url` is checked and normalised as a media URL is today (`invalid_media_url`).
- **Identity.** With an attachment, the media map is keyed by its `id`: on EmDash `a` plus the SHA-256 of `id` in hex
  (URL keys are `u` plus the SHA-256 of the URL, so they can't collide); on WordPress the same string in the
  attachment's meta `_flux_importer_media_key`. A hit reuses the media item without downloading, even when `url` has
  changed since. A miss downloads `url`. `refresh: true` downloads again, as for a URL.
- The file name comes from `filename` when it is set, and otherwise from the URL as today. The type rules apply to the
  downloaded file as today.
- A download refused with `403`, `404` or `410` adds to its message: "The attachment link may have expired: fetch the
  source again."
- Portable Text images and `alt` don't change.

New fixture `media-cases.json`: one mapping value each, with the media request it gives (`url`, `key`), empty, or the
error code. The cases: text; an attachment; a list of two attachments; an empty list; a list of strings; an object
without `id`; an `id` of 201 characters; an attachment with an `ftp:` URL; `null`; a number.

**C. First release** (section 5's table). `"format": "rfc2822"` and attachment objects: EmDash 0.12.0, WordPress 1.1.0.

### 4.2 `docs/shared/connectors.md`

- **Section 1.** Two rows: `google-sheets` and `airtable`, direct on EmDash on Node, on Workers and on sandboxed sites,
  and direct on WordPress. HTTPS API connectors never go through Relay. The sentence "A connector produces one staged
  file" gains the third output, API records.
- **Section 2.6, Google Sheets; section 2.7, Airtable.** The configurations of sections 5.3 and 5.4. The secret names
  `serviceAccountKey`, `apiKey` and `token` join `password`, `privateKey` and `passphrase` (a configuration holding one
  is refused).
- **Section 2.8, provider forms** (both platforms; EmDash `ProviderForm`, WordPress `ProviderForm::of()`):
  - **Choice fields.** `type: "choice"` with `choices: { "route": "<route>", "after": ["<field>", …],
    "valueType": "text" | "number" }`. The source dialog asks `route` for the items once every field named in `after`
    has a value: a typed or stored secret counts. It shows them in a select. `route` is an extension route: on EmDash a
    plugin route name (`pro/airtable/bases`), on WordPress a REST route (`flux-importer-pro/v1/airtable/bases`).
    `valueType` (default `"text"`) is how the value is stored in `config`.
  - **The picker request** (a POST): `{ "config": { …the non-secret fields so far… }, "credentials": { "<secret>":
    "<credential name>" }, "secrets": { "<secret>": "<typed value>" } }`. A typed value wins over a stored credential.
    The route resolves names with the core's credential store (`CREDENTIAL_MISSING` for a deleted one) and never
    returns a secret. The answer: `{ "items": [{ "value": "<text or number>", "label": "<text>" }], "notice": "<text>" }`,
    at most 1,000 items, `notice` optional. Failures use the connector's codes (section 7) with its message.
  - **`format`** on the form: the format the provider's output always has (`"jsonl"` for API records and for SQL
    Server). The wizard proposes it before every other rule of section 1. The core's `row.kind === "sqlserver"` rule
    stays for a Pro plugin older than this release.
  - **`suggest`** on the form: `{ "key": "<path>", "referenceMatch": "id" | "slug" | "key" }`. The deterministic
    suggester proposes `key` as the import key when the sample has it, and writes `referenceMatch` into each
    `reference` mapping it suggests.
- **Section 3.3, API records.** Section 3 of this appendix, word for word.
- **Section 4, change detection.** Sheets and Airtable: section 5.3 "Incremental runs" and section 5.4 "Incremental
  runs". Then, as for SQL Server, the SHA-256 of the output against the last fetch's: equal is unchanged.
- **Sections 5 and 6.** Limits and timeouts apply per request (connect 15 s, response headers included) and per fetch
  (120 s total, waits for rate limits included). The page and cell budgets are in section 5.
- **Section 7, errors.** A new code, `RATE_LIMITED`: the API kept refusing for its rate limit, or the account's
  monthly allowance is used up, past the waits section 5 allows. `CONNECT_FAILED` also covers a `5xx` answer that a
  retry didn't cure. Relay doesn't serve these connectors, so section 8 doesn't change.
- **Section 9.** D13 (this appendix's preset and API-records shape) and D14 (Airtable's 24-hour full fetch).

### 4.3 Source formats and the wizards (both platforms)

The Source formats reference gains one rule: in JSON and JSON Lines, a key containing `.` is offered in the Map step's
path list and by the suggester as an expression with the key in backticks (nested: ``meta.`a.b` ``). In such a path
every other key that isn't a plain name is in backticks too, by the rule `template-format.md` section 7.1 gives
(`` `product-info`.`No. of units` ``); a path with no `.` in any key stays a `from` path. A key containing a backtick
isn't offered. The engines don't change: they already read such expressions.

### 4.4 Shared files and fixtures

| File | Holds | Made by |
| --- | --- | --- |
| `docs/shared/presets/rss.json`, `docs/shared/presets/google-merchant.json` | The two presets (sections 5.1 and 5.2). | Hand-written, normative. `shared-fixtures.mjs --check` validates them. |
| `docs/shared/fixtures/presets/<case>.xml` | Sample feeds: `rss2-basic`, `rss2-no-guid`, `rss2-dates`, `rss2-podcast`, `rss1-rdf`, `atom-basic`, `atom-xhtml`, `merchant-rss`, `merchant-atom`, `merchant-prices`, `not-a-feed`. | Hand-written inputs. |
| `docs/shared/fixtures/presets/<case>.expected.json` | For each feed and its preset: the variant chosen (or `PRESET_NO_MATCH`) and, per record, the key, slug, `publishedAt`, each role's converted value (as `value-cases.json` converts with no target) or error code, and each taxonomy role's terms. | Generated from the EmDash engine. |
| `docs/shared/fixtures/preset-cases.json` | `applyPreset` on EmDash: preset, variant, collection fields and taxonomies, and the template and `unmatched` it gives. The collections: a blog (`title`, `excerpt`, `body`, `featured_image`, `source_url`, a `tags` taxonomy), a shop (`name`, `price`, `currency`, `photo`, `brand`, an `availability` select, `gtin`), one with only `title`, and one where two fields tie. | Generated. |
| `docs/shared/fixtures/media-cases.json` | Section 4.1 B. | Generated. |
| `value-cases.json`, `published-at-cases.json` | The `rfc2822` cases of section 4.1 A. | Regenerated. |
| `docs/shared/fixtures/connectors/google-sheets/<case>/` and `…/airtable/<case>/` | Recorded API exchanges: `exchange.json` (the configuration, the secrets by name with test values, `previous` state when any, a fixed clock, and each request the connector must make, compared by method, host, path and decoded query parameters, with the response to give it) and `expected.jsonl` or `expected.json` (`{ "error": "<code>" }` or `{ "unchanged": true, "state": … }`). | Hand-written and normative, like the preset files: both Pro plugins' tests replay them. The fixtures README says so. |
| `docs/shared/fixtures/connectors/google-auth/` | A throwaway RSA key pair marked test-only, a service-account JSON around it, and the exact JWT for a fixed clock (RS256 with PKCS#1 v1.5 is deterministic, so both platforms must produce the same bytes). | Hand-written. |

The Sheets cases: `typed-cells` (numbers, booleans, text, `DATE`, `DATE_TIME`, `TIME`, an error cell, an empty cell,
a percent), `header-row-3`, `header-names` (blank, repeated and padded headers, a header named `_row`, a numeric
header), `blocks` (more rows than one request reads), `renamed-tab` (found by `sheetId`), `missing-tab`, `not-shared`
(`403`, message names the service account's email), `excel-in-drive` (`400 FAILED_PRECONDITION`), `api-not-enabled`
(`403 SERVICE_DISABLED`), `api-key-restricted` (`403 API_KEY_SERVICE_BLOCKED`: `AUTH_FAILED` naming the API key's
restriction), `rate-limited` (`429`, then `200`), `unchanged` (Drive's `modifiedTime` equal: no Sheets
request), `api-key` (no token request, `key=` on each request), `drive-unavailable` (Drive `403`: no early skip, the
hash decides), `empty-sheet`, `dotted-header`, `token-invalid-grant` (the token endpoint's `400 invalid_grant`:
`AUTH_FAILED`). Seventeen cases (`api-key-restricted` was added after Task 9); the Airtable list below has sixteen.

The Airtable cases: `field-types` (every type of section 5.4's table, including a formula error), `empty-fields`
(omitted by the API, `null` or `false` in the output), `paging` (three pages), `view`, `iterator-expired` (`422
LIST_RECORDS_ITERATOR_NOT_AVAILABLE`, restarted once), `rate-limited` (`429`, a 30 s wait, then `200`), `rate-limited-twice`
(`RATE_LIMITED`), `auth-failed` (`401`), `no-permission` (`403`), `table-gone` (not in the schema), `view-gone`,
`check-unchanged` (one request), `check-changed` (a full fetch follows), `full-due` (24 hours since the last full fetch:
no check), `name-collision` (a field named `_id`), `dotted-name`.

## 5. Per-integration behaviour

### 5.1 RSS/Atom preset (`rss`)

Reads RSS 2.0, RSS 1.0 (RDF) and Atom 1.0 from a URL source (`source.format: "xml"`). Namespaced names are read as
written (Source formats: "Names with a namespace prefix are used as written"), so the preset uses the conventional
prefixes `content:`, `dc:`, `media:` and `atom:`. A feed that binds them to other prefixes leaves those roles empty;
the user can map them by hand.

| Variant | `source.records` | `requires` |
| --- | --- | --- |
| `rss2` | `rss/channel/item` | none |
| `rss1` | `rdf:RDF/item` | none |
| `atom` | `feed/entry` | none |

| Role | Mapping | RSS 2.0 | RSS 1.0 | Atom | WordPress |
| --- | --- | --- | --- | --- | --- |
| key | `key` | `guid`, else `link` | `@rdf:about`, else `link` | `id` | (key) |
| slug | `slug` | from `title` | from `title` | from `title` | (`post_name`) |
| `publishedAt` | top level | `pubDate`, `"format": "rfc2822"` | `dc:date` (ISO 8601) | `published`, else `updated` | (`post_date_gmt`) |
| `title` | `text` | `title` | `title` | `title` | `post_title` |
| `link` | `text` | `link` | `link` | the `href` of the first `link` whose `rel` is `alternate` or absent | `meta:source_url` |
| `summary` | `text` | `description` | `description` | `summary` | `post_excerpt` |
| `content` | `portableText`, `html`, `images: "import"`, `imageErrors: "drop"` | `content:encoded`, else `description` | `content:encoded`, else `description` | `content` when its `type` is `html` or `text` or absent; empty for `xhtml` | `post_content` |
| `author` | `text` | `dc:creator`, else `author` | `dc:creator` | `author/name` (the first) | none |
| `updated` | `date` | `atom:updated` | `dc:date` | `updated` | `meta:updated` |
| `image` | `image` | the first of: `enclosure/@url` whose `@type` starts `image/`, `media:content/@url` whose `@medium` is `image` or `@type` starts `image/`, `media:thumbnail/@url` | none | the `href` of the first `link` with `rel="enclosure"` and an `image/` type, else `media:thumbnail/@url` | `post_thumbnail` |
| `enclosure` | `file` | `enclosure/@url` when its `@type` doesn't start `image/` (podcasts) | none | the `href` of the first `link` with `rel="enclosure"` that isn't an image | none |
| `categories` (taxonomy) | `create: true` | `category` | `dc:subject` | `category/@term` | `category` |

EmDash match names: `title` (title, name, headline), `link` (link, url, source url, permalink, canonical), `summary`
(summary, excerpt, description, teaser, dek), `content` (content, body, text, article), `author` (author, byline,
creator, writer), `updated` (updated, modified, last updated, updated at), `image` (image, featured image, cover,
thumbnail, picture, photo, hero), `enclosure` (enclosure, audio, podcast, attachment, file, media), `categories`
(category, categories, tags, topics, subjects).

- **Schedules.** A template from this preset suits a schedule: the URL source skips an unchanged feed by `ETag` and
  `Last-Modified`, and items no longer in the feed are left alone (section 2.4). An item edited upstream is updated in
  place (same key). An item whose `guid` changes comes in as a new entry, which is how feeds define identity.
- **Errors.** A `pubDate` the `rfc2822` rules can't read fails that record with `invalid_date`. The rest of the feed
  imports. An Atom `xhtml` content is left empty rather than failing (`atom-xhtml` fixture).
- **Limits.** As for any XML URL source.

### 5.2 Google Merchant feed preset (`google-merchant`)

Reads RSS 2.0 and Atom product feeds in the `g:` namespace
(<https://support.google.com/merchants/answer/7052112>, product data specification). `title`, `link` and
`description` may be plain elements or `g:` elements: each role reads the plain one, then the `g:` one.

| Variant | `source.records` | `requires` |
| --- | --- | --- |
| `rss2` | `rss/channel/item` | `g:id` |
| `atom` | `feed/entry` | `g:id` |

| Role | Mapping | Reads | WordPress |
| --- | --- | --- | --- |
| key | `key` | `g:id` | (key) |
| slug | `slug` | from the title | (`post_name`) |
| `title` | `text` | `title`, else `g:title` | `post_title` |
| `description` | `portableText`, `html` | `description` (RSS) or `summary` (Atom), else `g:description` | `post_content` |
| `link` | `text` | `link` (RSS text or Atom `href`), else `g:link` | `meta:link` |
| `image` | `image` | `g:image_link` | `post_thumbnail` |
| `gallery` | `portableText`, `html`, `images: "import"`, `imageErrors: "drop"` | each `g:additional_image_link` (at most 10) as `<p><img src="…"></p>`, the URL's `"` written as `%22` and `&` as `&amp;` | none |
| `price` | `number` | the amount of `g:price` | `meta:price` |
| `currency` | `text` | the currency of `g:price` | `meta:currency` |
| `sale_price` | `number` | the amount of `g:sale_price` | `meta:sale_price` |
| `availability` | `text` (`select` into a select field) | `g:availability`, lower-cased, spaces as `_` (`in stock` gives `in_stock`) | `meta:availability` |
| `brand` | `text` | `g:brand` | `meta:brand` |
| `gtin` | `text` | `g:gtin` | `meta:gtin` |
| `mpn` | `text` | `g:mpn` | `meta:mpn` |
| `condition` | `text` (`select` into a select field) | `g:condition` | `meta:condition` |
| `product_type` | `text` | the first `g:product_type` | `meta:product_type` |
| `item_group_id` | `text` | `g:item_group_id` | `meta:item_group_id` |
| `product_categories` (taxonomy) | `create: true`, `hierarchy: ">"`, `separator: "\|"` | the first `g:product_type`: in a hierarchical taxonomy `Home > Lighting > Lamps` is one nested term path (Home, then Lighting under it, then Lamps); a flat taxonomy ignores `hierarchy` (with the usual warning) and takes the whole text as one term | none |

**Prices.** Merchant prices are a number, a space and an ISO 4217 code (`15.00 USD`), and Google's Merchant spec
writes the number with `.` as its decimal point and no thousands separator. The amount is the text before the last
space, passed as it is to the `number` mapping (default options), so an amount holding a `,` is never read as a number:
it fails the record with the number mapping's existing error, `invalid_number`, as any unreadable number does, and is
never silently misread. The currency is the text after the last space, upper-cased, and must be three letters;
anything else gives an empty currency. So `15.00 USD` gives 15 and `USD`; `1299 EUR` gives 1299; `1,299.00 USD`,
`15,99 EUR`, `1.299,00 EUR` and `abc` fail the record with `invalid_number`. The `merchant-prices` fixture pins each.
(Settled in the Wave 1 contract PR, emdash #169: an earlier draft read `,` as a separator, which misread
`1.299,00 EUR` as 1.299.)

**Variants.** `item_group_id` variants come in as separate products, each with its `item_group_id`, until Wave 4's
child records (programme design). The docs and the article say so.

EmDash match names: `title` (title, name, product name), `description` (description, body, content, details),
`link` (link, url, product url), `image` (image, photo, picture, main image, featured image), `gallery` (gallery,
images, additional images, photos), `price` (price, regular price, amount), `currency` (currency, price currency),
`sale_price` (sale price, offer price, discount price), `availability` (availability, stock status, stock),
`brand` (brand, manufacturer, make), `gtin` (gtin, ean, upc, isbn, barcode), `mpn` (mpn, part number, manufacturer
part number), `condition` (condition), `product_type` (product type, type), `item_group_id` (item group id, group id,
parent sku, variant group), `product_categories` (product category, categories, category, product type).

### 5.3 Google Sheets connector (`google-sheets`)

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `spreadsheet` | string | yes | A spreadsheet ID (`^[A-Za-z0-9_-]{20,128}$`), or a Sheets URL, from which `parseConfig` keeps the ID (`/spreadsheets/d/<id>/`). |
| `sheetId` | integer, 0 to 2^31 - 1 | yes | The tab's `sheetId` (the URL's `gid`), which stays the same when the tab is renamed. |
| `headerRow` | integer, 1 to 1,000 | no, default `1` | The row that holds the column names. Rows above it are ignored. |
| `serviceAccountKey` | string, secret | one of the two | A Google service account key, as the JSON file Google gives. |
| `apiKey` | string, secret | one of the two | An API key, for a sheet shared with "Anyone with the link". |

**Auth.**

- *Service account.* The key is a stored secret credential: a multi-line value up to 16,384 characters, as the core's
  credential store already takes for SFTP keys (`SECRET_VALUE`, `plugin/credentials.ts`). A key is about 2.4 KB. At
  fetch time the connector reads it as JSON. It must have `type: "service_account"`, a `client_email`, a
  `private_key` in PEM PKCS#8 and `token_uri` equal to `https://oauth2.googleapis.com/token`. Anything else is
  `BAD_CONFIG`, and in particular a `token_uri` naming another host, so a crafted key can't send a signed assertion
  elsewhere.
- The connector signs a JWT with RS256 (header `alg: "RS256"`, `typ: "JWT"`, `kid` set to `private_key_id`; claims
  `iss` the `client_email`, `scope` `https://www.googleapis.com/auth/spreadsheets.readonly
  https://www.googleapis.com/auth/drive.metadata.readonly`, `aud` the token URI, `iat` now, `exp` now + 3,600 s). It
  posts it to the token URI with `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`. EmDash signs with WebCrypto
  (`RSASSA-PKCS1-v1_5`, `SHA-256`), which Node and workerd both have. WordPress uses `openssl_sign()`, or the bundled
  phpseclib when OpenSSL is missing. The access token is cached in memory, never stored, until 60 s before
  `expires_in` runs out. The cache is keyed by the SHA-256 of `client_email` and `private_key_id`.
- The user shares the sheet with the service account's email, as with a person
  (<https://developers.google.com/workspace/guides/create-credentials>). The form's notice says so and names the email
  once a key is stored (the `tabs` picker answers it as its `notice`).
- *API key.* Sent as `key=` on each Sheets and Drive request, never in a header the core might log. It reads only
  files shared with "Anyone on the Internet with this link" (same page).
- OAuth for a person's own Google account waits for Wave 5 (programme design).

**Pickers.**

| Field | Route (EmDash; WordPress adds `flux-importer-pro/v1/`) | `after` | Items |
| --- | --- | --- | --- |
| `spreadsheet` | (text) | | |
| `sheetId` | `pro/google-sheets/tabs` | `spreadsheet` and a secret | Each grid tab: `sheetId`, labelled with its title. The `notice` names the service account's email, or the spreadsheet's title. |
| `headerRow` | `pro/google-sheets/rows` | `spreadsheet`, `sheetId` and a secret | Rows 1 to 10 of the tab, each labelled `Row <n>: <its first 6 non-empty cells, joined with ", ">`, with `valueType: "number"`. |

**Reading the sheet.**

1. Metadata: `GET https://sheets.googleapis.com/v4/spreadsheets/{id}` with
   `fields=properties.title,sheets.properties(sheetId,title,sheetType,gridProperties(rowCount,columnCount))`. The tab is
   found by `sheetId`: missing is `NOT_FOUND`, a non-`GRID` tab (a chart sheet) `BAD_CONFIG`.
2. Cells: blocks of rows from `headerRow` to `rowCount`, each `GET …/spreadsheets/{id}` with `ranges='<title>'!A<r1>:<last
   column><r2>` (the title quoted, `'` doubled) and
   `fields=sheets.data(startRow,rowData.values(effectiveValue,effectiveFormat.numberFormat.type))`
   (<https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get>: a field mask returns grid
   data). A block holds at most 50,000 cells: `max(1, floor(50000 / columnCount))` rows. That keeps each answer far
   under the 2 MB payload Google recommends (<https://developers.google.com/workspace/sheets/api/limits>).
3. Records follow the XLSX reader's rules exactly (Source formats, "XLSX"), using the core's `headerNames` and
   `recordOfRow`, which this wave exports:
   - header names are trimmed; an empty one becomes `column_<letter>` and a repeated one gets `_2`, `_3` and so on;
   - `_row` holds the sheet's row number, unless a header is named `_row`;
   - rows without values are skipped, and cells right of the last header are ignored.

   The renames aren't reported as warnings (a connector's output carries none). The sample shows them.
4. Cell values (<https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/cells>):
   `effectiveValue.stringValue` is text and `boolValue` a boolean. `numberValue` is a number, or a date when
   `effectiveFormat.numberFormat.type` is `DATE`, `TIME` or `DATE_TIME`. An `errorValue` or no value is `null`. Dates
   are serial numbers counted from 30 December 1899
   (<https://developers.google.com/workspace/sheets/api/reference/rest/v4/DateTimeRenderOption>). They are written as
   the XLSX reader writes dates: `YYYY-MM-DD` at midnight, else `YYYY-MM-DDTHH:mm:ss`, no zone, null outside the years
   0000 to 9999. Percentages stay fractions (`0.125`), as in XLSX.

**Mapping defaults.** None beyond the deterministic suggester. A sheet without an identifier column is keyed by `_row`
at best, and inserting a row then re-keys every row below it. The source dialog's help and the docs say to add an ID
column.

**Incremental runs.** Before reading, unless `force` is set or there is no previous fetch:
`GET https://www.googleapis.com/drive/v3/files/{id}?fields=modifiedTime&supportsAllDrives=true`
(<https://developers.google.com/workspace/drive/api/reference/rest/v3/files/get>). The fetch is unchanged, with no Sheets
request, when `previous.state` equals `{ spreadsheet, sheetId, headerRow, modifiedTime }`. Drive defines `modifiedTime`
as "the last time the file was modified by anyone"
(<https://developers.google.com/workspace/drive/api/reference/rest/v3/files>). Formula results that change without an
edit (`NOW()`, `IMPORTRANGE`, `GOOGLEFINANCE`) don't move it. The docs say so, and `force` reads the sheet anyway. When
Drive answers `403` or `404` (the Drive API isn't enabled for the key's project, or an API key can't read the file's
metadata), there is no early skip: the sheet is read, and the output's SHA-256 decides. A fetch that read the sheet records `state` with the `modifiedTime` Drive gave it, or
without `modifiedTime` when it didn't ask Drive (the first fetch, `force`) or Drive gave no usable answer: `modifiedTime`
is optional in `state`, and the next fetch then reads the sheet and the hash decides. Drive answers other than `200`
(a `401`, `429` or `5xx` too) only turn the early skip off; they are not retried and don't fail the fetch.

**Errors.**

| Answer | Code and message |
| --- | --- |
| Token endpoint `400 invalid_grant` | `AUTH_FAILED`: the key was deleted or disabled, or the server's clock is off. |
| `401` | `AUTH_FAILED`. |
| `403 PERMISSION_DENIED` | `AUTH_FAILED`: "The spreadsheet isn't shared with <client_email>", or with an API key, "isn't shared with Anyone with the link". |
| `403` with reason `SERVICE_DISABLED` or `accessNotConfigured` | `BAD_CONFIG`: "Enable the Google Sheets API in the Google Cloud project of this key". |
| `403` with reason `API_KEY_SERVICE_BLOCKED`, `API_KEY_HTTP_REFERRER_BLOCKED` or `API_KEY_IP_ADDRESS_BLOCKED` | `AUTH_FAILED`, naming the API key's restriction (`connectors.md` §2.6). |
| `404` | `NOT_FOUND`. |
| `400 FAILED_PRECONDITION` ("This operation is not supported for this document") | `BAD_CONFIG`: "This is an Excel file stored in Google Drive, not a Google Sheet. Open it in Google Sheets and save it as a Google Sheet, or import the .xlsx file from a URL." |
| `429`, `500`, `503` | Retried after `min(2^n s + up to 1 s, 32 s)`, n from 0, while the fetch's 120 s allow (the backoff the limits page describes). Then `RATE_LIMITED` for `429` or `CONNECT_FAILED` for `5xx`. |

**Limits.** The site's size limit applies to the output. Google's quotas are 300 read requests a minute per project and
60 a minute per user per project (<https://developers.google.com/workspace/sheets/api/limits>); with a service
account the "user" is the account. A fetch makes 2 requests plus one per block (a 100,000-row, 10-column sheet takes
22), so within the 120 s it reads several million cells. Past that it is `TIMEOUT`.

### 5.4 Airtable connector (`airtable`)

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `base` | string | yes | `^app[A-Za-z0-9]{14}$`. |
| `table` | string | yes | `^tbl[A-Za-z0-9]{14}$`: the table ID, which stays the same when the table is renamed. |
| `view` | string | no | `^viw[A-Za-z0-9]{14}$`: only that view's records, in its order. |
| `token` | string, secret | yes | A personal access token with the scopes `data.records:read` and `schema.bases:read`, with the base added to it (<https://airtable.com/developers/web/api/scopes>). |

**Auth.** `Authorization: Bearer <token>` on each request. The docs and the form's help ask for a token limited to
the two read scopes and to the bases being imported.

**Pickers.**

| Field | Route | `after` | Items |
| --- | --- | --- | --- |
| `base` | `pro/airtable/bases` | `token` | `GET /v0/meta/bases`, every page (up to 1,000 bases a page; <https://airtable.com/developers/web/api/list-bases>), labelled with each base's name. |
| `table` | `pro/airtable/tables` | `token`, `base` | `GET /v0/meta/bases/{base}/tables` (<https://airtable.com/developers/web/api/get-base-schema>), each table by name. |
| `view` | `pro/airtable/views` | `token`, `base`, `table` | First `""` labelled "All records", then the table's views by name. |

**Reading the table** (<https://airtable.com/developers/web/api/list-records>):

1. Schema: `GET https://api.airtable.com/v0/meta/bases/{base}/tables`. The table must be there (`NOT_FOUND` otherwise),
   and so must the view when one is set. This gives the fields in order, with their IDs, names and types.
2. Records: `GET https://api.airtable.com/v0/{base}/{table}?pageSize=100&returnFieldsByFieldId=true` with `view` and
   `offset` as needed, until a page has no `offset`. Field IDs are mapped to names from the schema of step 1, so a
   field renamed during the fetch doesn't change keys half-way.
3. A `422 LIST_RECORDS_ITERATOR_NOT_AVAILABLE` restarts the listing from the first page, once, as the docs advise.
   A second one is `CONNECT_FAILED`.

**Output keys.** `_id` (the record ID), `_createdTime` (ISO 8601 with `Z`), then every field of the table in schema
order, by name. A field named `_id` or `_createdTime` gets `_2` added, as repeated headers do. Airtable leaves empty
fields out of a record ("Returned records do not include any fields with 'empty' values"), so the connector writes
them as `null`, or `false` for a checkbox.

**Values** (<https://airtable.com/developers/web/api/field-model>, `cellFormat=json`):

| Field type | Output |
| --- | --- |
| `singleLineText`, `multilineText`, `richText` (Markdown), `email`, `url`, `phoneNumber`, `singleSelect` | string (a `singleSelect` given as `{ id, name }` gives `name`) |
| `number`, `percent` (fraction), `currency`, `duration` (seconds), `rating`, `autoNumber`, `count` | number |
| `checkbox` | `true`, or `false` when the API leaves it out |
| `date` | `"YYYY-MM-DD"` |
| `dateTime`, `createdTime`, `lastModifiedTime` | ISO 8601 with `Z` |
| `multipleSelects` | list of strings |
| `multipleRecordLinks` | list of record IDs |
| `multipleAttachments` | list of attachment objects: `id`, `url`, `filename`, `type`, `size`, and `width` and `height` for images (thumbnails left out) |
| `singleCollaborator`, `createdBy`, `lastModifiedBy` | `{ "id", "email", "name" }`; list of those for `multipleCollaborators` |
| `barcode` | its `text` |
| `button` | its `url`, or `null` |
| `aiText` | its `value` |
| `formula`, `rollup`, `lookup` (`multipleLookupValues`) | the value as the API gives it (a scalar or a list); an error value (`{ "error": … }`, `{ "specialValue": … }`) is `null` |
| any other type | the value as the API gives it |

**Mapping defaults.** The form's `suggest` is `{ "key": "_id", "referenceMatch": "key" }`. So the wizard keys every
Airtable table on its record ID, and a `reference` field reading a linked-record field links by those keys. A
linked-record field links only to entries imported from the linked table with key `_id`; the docs say to import the
linked table first. Attachment lists are suggested for `image` and `file` fields, multiple selects for `multiSelect`
fields, checkboxes for `boolean` fields and dates for `datetime` fields, by the core suggester's existing type rules
plus attachment objects (section 4.1 B).

**Attachments.** Airtable's URLs expire two hours after the API returns them (field model page). Each fetch returns new
ones. Because the media identity is the attachment's `id` (section 4.1 B), a re-run reuses the media item and never
downloads or duplicates it. A real run made long after its dry run, whose new attachments' URLs have expired, fails
those downloads with the "fetch the source again" message.

**Incremental runs.** `state` is `{ base, table, view, since, fullAt }`, with `view` `""` when none is set. Unless `force`
is set or there is no previous fetch:

1. A full fetch is due when `base`, `table` or `view` differ from `previous.state`, or when 24 hours or more have passed
   since `fullAt`.
2. Otherwise one request,
   `GET /v0/{base}/{table}?pageSize=1&filterByFormula=IS_AFTER(LAST_MODIFIED_TIME(),'<since>')`
   (with `view`), decides. No record means unchanged, and the state stays as it was. A record means a full fetch.
3. A full fetch records `since` as the `Date` header of its first records page answered `200` minus 60 s (the first
   one of the fetch, even when the listing restarts after `LIST_RECORDS_ITERATOR_NOT_AVAILABLE`), using Airtable's
   clock rather than the site's, and `fullAt` as the site's `now()`, both ISO 8601 UTC instants with milliseconds. A
   page without a `Date` header that parses falls back to the site's `now()` minus 60 s.

The check asks for no field (no `fields[]`): the state holds no field ID, and the primary field's ID would need the
schema call, so naming it would make the check two requests, or break it with `422 UNKNOWN_FIELD_NAME` once that field
is deleted. `pageSize=1` still caps the answer at one record. (Settled in the Wave 1 contract PR, emdash #169;
`docs/shared/connectors.md` §4.)

`LAST_MODIFIED_TIME()` "returns the date and time of the most recent modification made by a user in a non-computed
field in the table" (<https://support.airtable.com/docs/formula-field-reference>). So a deleted record, a change that
reaches a record only through a lookup or rollup, and a renamed field don't trigger a full fetch. The 24-hour full fetch
catches them, and so does any run with `force`. The docs say so. With the default "Missing entries" setting (leave them
alone) a deletion changes nothing anyway (call 8).

**Rate limits** (<https://airtable.com/developers/web/api/rate-limits>): 5 requests a second per base, and 50 a second
per user across their tokens. A `429` asks the caller to wait 30 seconds.

- The connector paces its own requests to at most 4 a second per base, within one fetch.
- On `429` it waits 30 s and retries the same request, at most twice in a fetch while the 120 s allow. Then it is
  `RATE_LIMITED`.
- `502` and `503` are retried once after 2 s. Then they are `CONNECT_FAILED`.
- Airtable also caps API calls a month per workspace by plan: 1,000 on Free, 100,000 on Team
  (<https://support.airtable.com/docs/managing-api-call-limits-in-airtable>). The incremental check costs one call. An
  hourly schedule costs about 744 calls a month in checks, plus `ceil(records / 100) + 1` calls a full fetch (a schema
  call and the record pages). The schedule dialog's help and the docs give this arithmetic, and the docs recommend
  every 2 hours or more on the Free plan.

**Errors.** `401` is `AUTH_FAILED`. `403` (`INVALID_PERMISSIONS`, `INVALID_PERMISSIONS_OR_MODEL_NOT_FOUND`) is
`AUTH_FAILED`: "The token can't read this base or table: add the base to the token and give it data.records:read and
schema.bases:read, or check the table still exists". `404` is `NOT_FOUND`. Any other `422` is `BAD_CONFIG` with
Airtable's message (<https://airtable.com/developers/web/api/errors>).

**Limits.** At 4 requests a second, the 120 s total reads about 45,000 records in one fetch, less any waits. A bigger
table needs a view that filters it. The docs say so (section 10, D6).

## 6. EmDash outbound hosts

The programme design asked the Pro plugin to "declare the minimum outbound hosts … each justified in the manifest". That
can't be done as written (section 10, D1): Flux Importer Pro is the core plugin `fluximporter` with extensions, in the
native format (`fluxImporterPro()` returns `format: "native"`). The core already declares
`network:request:unrestricted`, which requires an empty `allowedHosts`
(<https://docs.emdashcms.com/plugins/creating-plugins/manifest/>: "`network:request:unrestricted` requires an empty
list"). Native plugin code calls `fetch()` itself rather than `ctx.http`
(<https://docs.emdashcms.com/plugins/creating-plugins/choosing-a-format/>). An extension can't add capabilities to the
core's `definePlugin` call either.

Instead, each API connector holds its own host list as a constant and refuses to send a request to any other host,
redirects included (`redirect: "manual"`; a `3xx` is `CONNECT_FAILED`). A unit test asserts that a request built for
any other host is refused before `fetch` is called. IDs taken from the configuration are checked against their
patterns and percent-encoded before they go in a path. The hosts, listed in the Pro README, the Pro docs page and the
changelog:

| Host | Used by | Why |
| --- | --- | --- |
| `oauth2.googleapis.com` | Google Sheets, service account only | Exchanges the signed JWT for an access token. |
| `sheets.googleapis.com` | Google Sheets | The `tabs` and `rows` pickers, the metadata and the cells. |
| `www.googleapis.com` | Google Sheets | Drive `files.get` for `modifiedTime`, the skip check. |
| `api.airtable.com` | Airtable | Bases, schema, records and the incremental check. |
| `*.airtableusercontent.com` | The core's media download, not the connector | Airtable attachment files. They go through the core's existing media fetch and its SSRF guard, which already allows any public host. |

## 7. WordPress equivalents

| EmDash | WordPress (free) | WordPress Pro |
| --- | --- | --- |
| `engine/dates.ts` `"rfc2822"` | `src/Template/ValueConverters.php` and `src/Template/PublishedAt.php` read it with a regex of section 4.1 A (not `DATE_RFC2822`, which refuses `EST`, a missing weekday and two-digit years). `src/Template/LuxonFormat.php` accepts `"rfc2822"` as it accepts `"unix"`. | |
| `engine/media.ts` attachment objects, `a` keys | `src/Media/MediaUrl.php` and `src/Media/RecordMedia.php`: the same acceptance rules. The media key goes in the attachment's meta `_flux_importer_media_key` and is looked up before downloading. | |
| `ProviderForm` `choice`, `format`, `suggest` | `src/Sources/Provider/ProviderForm.php` (`TYPES` gains `choice`; `choices.route` must match `^[a-z0-9-]+/v[0-9]+(/[a-z0-9-]+)+$`), `assets/admin/js/imports/home/sources/ProviderFields.jsx` (a select fed by `apiFetch`), `assets/admin/js/imports/wizard/source/formats.js`, `src/Ai/FieldMappingSuggester.php` | Forms with choice fields; REST routes under `flux-importer-pro/v1` with `manage_options` and the REST nonce, as `RelaySetup` does. |
| Presets extension, `presets/apply`, wizard group | Filter `flux_importer/presets`, `src/Template/Presets.php` (validation, variant choice, the WordPress rules of section 2.4), REST `presets` and `presets/apply` in `TemplatesEndpoint.php`, `TemplatePicker.jsx` and the Map step | `src/Presets/PresetRegistry.php` adds the shipped files behind the licence gate. |
| `@fluximporter/connectors/api` | | `src/Connectors/Google/` (`GoogleAuth`, `SheetsClient`, `SheetsCells`, `SheetsProvider`, `SheetsStep`), `src/Connectors/Airtable/` (`AirtableClient`, `AirtableValues`, `AirtableProvider`, `AirtableStep`), `src/Connectors/Api/` (`HostGuard`, `JsonlWriter`, `Backoff`) |

- **Fetching in steps.** WordPress runs a fetch in steps within the host's time limit, with the 120 s total summed over
  the steps (connectors D8). An API connector's cursor holds its position: the Sheets block, or Airtable's `offset` and
  page count, plus the records written so far, appended to the part file. A wait for a rate limit sleeps inside a step
  only when the step's budget allows it. Otherwise the step returns `more` with `retryAt` in the cursor, and a step
  called before `retryAt` sleeps the rest within its budget, or returns `more` at once. No free-plugin change is needed
  for this: `FetchStepResult::more()` and the runner already work this way.
- **HTTP** goes through the WordPress HTTP API (`wp_remote_request`), as Relay does, with redirects off, the host guard,
  and the 15 s and 120 s limits.
- **Access tokens** are cached in a non-autoloaded transient, encrypted with the free plugin's `SecretBox` and keyed by
  the SHA-256 of the client email and key ID, with the expiry Google gives less 60 s. WordPress has no isolate memory
  that outlives a request.
- **Version gates.** WP Pro adds the Sheets and Airtable providers and the presets only when the free plugin has choice
  fields (`in_array('choice', ProviderForm::TYPES, true)`) and the presets filter. An older free plugin keeps FTP, SFTP
  and Relay, and Pro's notice asks for the update, as `oldFreePluginNotice()` does for older gaps.
- **Merchant gallery** on WordPress has no default target. `post_content` takes the description, and a meta field
  can't hold imported images. Users can map it to an ACF field or drop it. WooCommerce products come with Wave 5.

## 8. Article components

### 8.1 The call to action (`src/components/guides/GuideCTA.astro`)

The site already has a guide CTA at the end of each guide. It becomes the one CTA component, with two new props:

- `placement: "top" | "end"` (default `"end"`). `"top"` is one compact line under the introduction, after the reader
  knows the guide fits: "Flux Importer Pro adds the <integration name> connector · See pricing", the link going to
  `/pricing/`. `"end"` is today's block.
- `integration?: string`: a slug from `src/data/integrations.ts`, whose `name` the text uses, so names live in one place.
  An unknown slug fails the build.
- With `plan: "pro"` and `placement: "end"`, a founder line is added while the offer runs: "Founder price: use code
  FLUXFOUNDER at checkout until <FOUNDER_OFFER_ENDS.text>." The line is rendered only when the build runs before
  `FOUNDER_OFFER_ENDS`, and carries `data-ends="<iso>"`. A five-line inline script removes it once that day has passed,
  so a page built before the end and not rebuilt since doesn't offer an expired code. Without JavaScript the line
  shows until the next build.
- `PRO_ADDS` is generated from the integrations data's Pro rows marked `Available`, so the end text names Sheets and
  Airtable once they ship.

### 8.2 The animation (`src/components/guides/GuideAnimation.astro`)

```astro
<GuideAnimation alt="…" poster={ConnectPoster} animation={ConnectWebp} fallback={ConnectGif} caption="…" />
```

It renders plain HTML, with no JavaScript:

```html
<figure class="fx-guide-animation not-content">
  <picture>
    <source media="(prefers-reduced-motion: no-preference)" type="image/webp" srcset="…connect.webp">
    <source media="(prefers-reduced-motion: no-preference)" srcset="…connect.gif">
    <img src="…connect-poster.png" width="1280" height="800" alt="…" loading="lazy" decoding="async">
  </picture>
  <figcaption>…</figcaption>
</figure>
```

- Under `prefers-reduced-motion: reduce` neither source matches, so the browser shows the poster and never fetches the
  animation. `loading="lazy"` applies to whichever source the browser picks.
- `width` and `height` come from the poster, so nothing shifts when it loads.
- `fallback` is optional. The spike (section 8.3) decides whether a GIF fallback is shipped at all.
- `dark` variants are optional props, shown the way `AdminScreenshot` shows them (`display: none` plus lazy loading,
  so only the theme in use is fetched).

### 8.3 The pipeline (`tools/animations/`)

It has its own `package.json`, outside the site's dependencies, so CI never downloads a browser or ffmpeg. It is
installed with `pnpm --dir tools/animations install`.

- `record.mjs <spec.json>` drives Playwright's Chromium with `recordVideo` at 1280 × 800 against a local dev site (the
  EmDash dev site or wp-env), following the spec's steps (`goto`, `click`, `fill`, `select`, `waitFor`, `pause`). It
  writes `tools/animations/.recordings/<name>.webm`, which is git-ignored. Recordings are made locally in WSL, never
  in CI (call 11).
- `convert.mjs <name> --from <s> --to <s> [--fps 12] [--width 960] [--poster <s>]` uses the binary of the npm package
  `ffmpeg-static`. It writes `<name>.webp` (animated, `libwebp_anim`) and, unless `--no-gif`, `<name>.gif` (two-pass
  `palettegen`/`paletteuse`), plus `<name>-poster.png` at `--poster`. It fails when an output is over 1,048,576 bytes,
  naming the size, so nothing over about 1 MB lands.
- The argument building and the size guard are pure functions, tested by the site's Vitest. The binaries aren't needed
  for the tests.
- **Spike.** One 6 to 8 s flow from a real import, converted at widths 960 and 1280, at 10, 12 and 15 fps, WebP quality
  60 and 75, and GIF. `tools/animations/FINDINGS.md` records the bytes and a judgement of each. The defaults and the
  GIF decision follow from it. Page weight must not regress beyond the lazy-loaded media: the built guide's HTML grows
  only by the tags, and a poster stays under about 150 KB.

## 9. The service-account spike and its fallback

Call 9 asks a short spike to confirm two things before the Sheets build: that the credential store holds the JSON key,
and that RS256 JWT signing works with WebCrypto. Flux Importer Pro is a native plugin and never runs in EmDash's plugin
sandbox (section 10, D2). So the spike checks the places it does run: EmDash on Node, and the Workers build in workerd
(`sites/dev-cf` under `wrangler dev`).

**Checks** (in `flux-pro/spikes/google-service-account/`, results in its `FINDINGS.md`):

1. **Store.** A service-account JSON of the real shape and size, built around the test key, is saved through
   `credentials/set` as a secret on the Node dev site and on `sites/dev-cf`. `credentials/list` shows it without its
   value. A throwaway provider registered only in the spike stages the SHA-256 of `secrets.serviceAccountKey`, and the
   hash equals the file's.
2. **Sign.** The same code signs the fixture JWT (`docs/shared/fixtures/connectors/google-auth/`) in Node and in workerd.
   Both give the fixture's exact bytes, and `node:crypto` `verify` accepts the signature with the public key.
3. **Live, optional, owner-gated.** With the owner's test service account: one token exchange, one `spreadsheets.get`
   and one Drive `files.get`. With the owner's API key on a sheet shared with "Anyone with the link": one Drive
   `files.get` for `modifiedTime`, which settles whether the API-key path gets the early skip (section 5.3). Nothing
   from this check is committed, and no automated test depends on it (call 4).

**Fallback.**

- If check 1 fails, for a size or character the credential store refuses, the core widens `SECRET_VALUE` in the core
  task that adds the provider-form changes, and the spike is re-run.
- If check 2 fails in workerd, or check 1 can't be fixed in the core, the Sheets connector ships first with the API-key
  path only. The form shows only `apiKey`, and `serviceAccountKey` is refused as `BAD_CONFIG` with "Service accounts
  come in the next release". The service-account path follows in the next minor release, on both platforms together.
- If check 3 shows that an API key can't read Drive metadata, the API-key path keeps working without the early skip:
  the hash decides, as for SQL Server.

## 10. Deviations

- **D1. Outbound hosts can't be declared in a manifest** (call 2). Pro is the core's native plugin, the core declares
  `network:request:unrestricted` (which requires an empty `allowedHosts`), native code uses `fetch()`, and extensions
  can't add capabilities. *Recommendation:* the code-level host list of section 6, tested, and listed in the Pro
  README, docs and changelog. No manifest change.
- **D2. "The plugin sandbox"** (call 9). Pro never runs sandboxed. *Recommendation:* the spike runs in workerd and Node
  (section 9). A related change: `index.workerd.ts` registers no provider today. This wave registers the two API
  providers there, from a Node-free entry `@fluximporter/connectors/api` (WebCrypto and `fetch` only, no `node:`
  imports), so Sheets and Airtable run directly on Workers as the programme design requires.
- **D3. No `source.preset` key** (call 1 anticipated one). Applying a preset gives an ordinary template, so nothing in
  the template format records it. The template format does change, for other reasons: `"rfc2822"` dates, which RSS
  needs, and attachment objects, which Airtable needs.
- **D4. Airtable "incremental runs on the last-modified time"** can't be exact. `LAST_MODIFIED_TIME()` ignores
  deletions and computed fields, and Airtable has no cheap "table changed" call. *Recommendation:* the one-request check
  plus a full fetch at least every 24 hours and with `force` (section 5.4).
- **D5. Free code carries the preset mechanism.** Call 1 says "the free engine only changes where the contract needs
  it". Applying a preset reuses the core's name matching, validation and wizard, and the core admin has no slot an
  extension could fill. So the mechanism (`engine/presets.ts`, `presets/apply`, the wizard group) lives in each free
  core, dormant until Pro supplies presets. Free imports behave the same with or without Pro. *Recommendation:* accept.
  The alternative, a separate Pro wizard, would duplicate the Source, Target and Map steps on both platforms.
- **D6. The 120 s fetch limit caps the API connectors.** About 45,000 Airtable records, and several million Sheets cells
  within Google's per-minute quota. *Recommendation:* keep 120 s for Wave 1, in line with every other connector,
  document the cap, and revisit a longer total for API connectors if users meet it.
- **D7. Merchant additional images.** EmDash has no multi-image field the importer writes (`repeater` isn't a mapping
  target), and WordPress meta can't hold imported images. *Recommendation:* on EmDash a Portable Text gallery whose
  images are imported (section 5.2); on WordPress no default target.
- **D8. Linked records link by `_id`.** "References by the linked table's key" holds when the linked table was imported
  with key `_id`, which the wizard proposes for every Airtable table. Linking by another key would need extra calls per
  linked table, so it isn't in Wave 1.
- **D9. The integrations page still shows Sheets, Airtable, RSS/Atom and the Merchant feed as Free** on the site's main
  branch (`src/data/integrations.ts`). The programme design's resolved question 3 called for a relabel PR before Wave 1.
  *Recommendation:* land it before the Wave 1 contract PR. The plan's site task checks for it.

## 11. Owner actions

- **Google.** A Google Cloud project with the Google Sheets API and the Google Drive API enabled, a service account
  with a JSON key, and an API key restricted to those two APIs. A test spreadsheet shared with the service account, and
  one shared with "Anyone with the link". Needed for the spike's optional live check and for article capture after the
  release. Keys go in 1Password, never in a repo.
- **Airtable.** An account (Free is enough for capture, within 1,000 calls a month), a demo base with linked tables and
  attachments, and a personal access token with `data.records:read` and `schema.bases:read` on that base.
- **Releases.** The go for each publish: `@fluximporter/emdash` 0.12.0, `@fluximporter/emdash-pro` 1.1.0, Flux
  Importer for WordPress 1.1.0 (which goes to WordPress.org only once its review of 1.0.0 allows updates) and Flux
  Importer Pro for WordPress 1.1.0. The licence service doesn't change.
- **Search Console.** Request indexing of the eight articles after they publish.

## 12. References

- Google service accounts: <https://developers.google.com/identity/protocols/oauth2/service-account>
- Google credentials (API keys and service account keys):
  <https://developers.google.com/workspace/guides/create-credentials>
- Sheets scopes: <https://developers.google.com/workspace/sheets/api/scopes>
- Sheets limits: <https://developers.google.com/workspace/sheets/api/limits>
- Sheets `spreadsheets.get`: <https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get>
- Sheets cells: <https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/cells>
- Sheets date serials: <https://developers.google.com/workspace/sheets/api/reference/rest/v4/DateTimeRenderOption>
- Drive scopes: <https://developers.google.com/workspace/drive/api/guides/api-specific-auth>
- Drive `files` and `files.get`: <https://developers.google.com/workspace/drive/api/reference/rest/v3/files>,
  <https://developers.google.com/workspace/drive/api/reference/rest/v3/files/get>
- Airtable list records: <https://airtable.com/developers/web/api/list-records>
- Airtable rate limits: <https://airtable.com/developers/web/api/rate-limits>
- Airtable scopes: <https://airtable.com/developers/web/api/scopes>
- Airtable field model: <https://airtable.com/developers/web/api/field-model>
- Airtable base schema and bases: <https://airtable.com/developers/web/api/get-base-schema>,
  <https://airtable.com/developers/web/api/list-bases>
- Airtable errors: <https://airtable.com/developers/web/api/errors>
- Airtable formulas (`LAST_MODIFIED_TIME`): <https://support.airtable.com/docs/formula-field-reference>
- Airtable monthly API call limits: <https://support.airtable.com/docs/managing-api-call-limits-in-airtable>
- Google Merchant product data specification: <https://support.google.com/merchants/answer/7052112>
- EmDash capabilities and host allowlists: <https://docs.emdashcms.com/plugins/creating-plugins/capabilities/>
- EmDash manifest trust contract: <https://docs.emdashcms.com/plugins/creating-plugins/manifest/>
- EmDash plugin formats: <https://docs.emdashcms.com/plugins/creating-plugins/choosing-a-format/>
- RFC 5322 §3.3 and §4.3 (date and time): <https://www.rfc-editor.org/rfc/rfc5322>
