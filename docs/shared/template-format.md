# Shared template format

Date: 2026-11-30. Applies to the EmDash plugin (`@fluximporter/emdash`) and the WordPress plugin (Flux Importer for
WordPress). Implements "Shared template format" and the "Template format" and "Gutenberg block layouts" decisions in
`docs/superpowers/specs/2026-11-30-flux-two-platforms-pro-design.md`.

## 1. The shared format

The shared format is **EmDash template v1**, as documented at
<https://www.fluximporter.com/emdash/reference/template-format/> (source:
`fluximporter-site/src/content/docs/emdash/reference/template-format.md`; engine:
`packages/emdash/src/engine/template.ts`). That page is normative for every key it defines. This document only adds
what WordPress needs and says how each platform treats the keys the other one has.

- `version` stays `1`. The additions below are optional keys and a new mapping type, not a new version.
- The template file (`"format": "fluximporter.template"`, `"formatVersion": 1`) is shared too. `generator.plugin` names
  the plugin that wrote it: `"fluximporter"` for EmDash, the WordPress plugin's slug for WordPress.
- Both platforms implement these keys with the meaning the EmDash page gives them: `version`; `source` (`format`,
  `records`, `sheet`, `headerRow`, `filter`); `key`; `slug`; `fields` with their mapping types and options; `from`
  paths and `expr` (JSONata, with the same function list and limits); `taxonomies`; `publishAt`; `rules` (`mode`,
  `updateFields`, `protectEdited`, `owner`, `missing`).
- **An editor's change on the next run** (ruling 12-28). With `rules.protectEdited` off, the default, an update writes
  each mapping it may write (every one, or the names `rules.updateFields` lists; never `user_pass` on an existing
  user) whose value differs from what the entry holds, so a re-import writes the feed's value over a change made
  outside the import, even when the source's value didn't change. With it on, a mapping changed outside the import
  since the import last wrote it keeps its value, and the record warns `field_edited`. Protection lifts once the
  feed's value is the entry's again, or when a run without `protectEdited` writes it. A mapping the import never wrote
  (a blank slug or an empty date at the last write, or one the template gained since) is written while nobody has
  saved the entry since the import's last write. Once someone has, it counts as changed and stays so (EmDash's
  `unconfirmed`), even after later runs write other mappings, until a run writes it or finds the feed's value already
  there. On WordPress the saved check reads a post's modified time, and the written state marks such a name; a user or
  a term keeps no such time, so there it always counts as changed. WordPress reads each mapping but skips comparing it
  while the feed sends what it sent at the last write and the entry still holds what that write left (after kses, slug
  uniquing and anything else WordPress did to it in that write), compares a mapped `future` status whose date has
  passed as `publish`, and a mapped `publish` on a post scheduled ahead whose date the update leaves alone as
  `future`, so none of these, nor its cron publishing a scheduled post, makes an update of its own. A value WordPress
  can't read back (a destination plugin's prefixed field, a user's role) is never compared or protected there: it is
  written whenever the feed's value changes, and a change made to it on the site is neither written over before then
  nor warned.
- **A blank top-level `slug` writes no slug** (ruling 12-24). The top-level `slug`'s value is read as a `slug`
  mapping reads it (`value-cases.json`): a missing path, `null`, or text that is blank after trimming is empty, and
  an empty slug writes no slug. The record doesn't fail. A new entry gets the slug its platform makes for an entry
  created without one: EmDash makes it from the collection's title field (or `title`, or `name`), unique in the
  locale, and leaves it empty when there is none; WordPress leaves a draft's `post_name` empty until it is published,
  makes a published post's from its title, a term's from its name and a user's `user_nicename` from the login. An
  update keeps the slug the entry has. An expression that gives `null`, nothing or blank text is the same. Non-blank
  text with nothing left after slugify (`---`, `日本語`) still fails the record with `empty_slug`, and an object or
  array with `not_scalar`. A child map's `slug` (section 13) follows the same rule. This amends the EmDash page's "A
  value with nothing left fails with `empty_slug`" for blank values. `slug-cases.json` pins it, for a create and an
  update. It ships in EmDash 0.12.0 and in the WordPress plugin's next release.
- The record shapes are shared too. The Source formats page
  (<https://www.fluximporter.com/emdash/reference/source-formats/>, source:
  `fluximporter-site/src/content/docs/emdash/reference/source-formats.md`) is normative on both platforms for CSV,
  JSON, JSON Lines, XML and XLSX: how a file is split into records, the value each record holds, and how a path names a
  value in it. The reader fixtures in `docs/shared/fixtures/readers/` pin those shapes.
- **Nesting.** A reader refuses nesting deeper than 1,000 levels: JSON arrays and objects anywhere in the file, and
  XML elements above the records, end the source as today. Inside one XML record, an element nested deeper than 1,000
  levels (the record element is the first) fails that record with `invalid_record`, and reading goes on with the next
  record. WordPress applies the record cap from parity slice 1 and EmDash from 0.10.0 (section 8). Without it a
  1.3 MB record nested 200,000 deep crashes PHP.
- **XLSX workbook lists.** A workbook is refused with `invalid_source` when it lists more than 131,072 relationships
  in `xl/_rels/workbook.xml.rels`, 65,536 sheets in `xl/workbook.xml`, 65,536 custom number formats (`numFmt`) or
  65,536 cell styles (`cellXfs/xf`) in its styles. Excel itself stays far below these (64,000 cell formats at most,
  a few hundred custom formats), so no real workbook meets them. Without them a 755 KB workbook listing 20 million
  styles exhausts PHP's memory, which PHP can't catch. WordPress applies them from parity slice 2's fix round and
  EmDash from 0.10.0 (section 8). Both count each list as it is read and refuse the workbook at the first item past
  its cap, with "The workbook has more than 65,536 cell styles" and the like.
- The fixtures in `docs/shared/fixtures/` (see its README) are generated from the EmDash engine and pin, for both
  platforms, the expression results, each mapping type's conversions, the reader records, an exported template
  file, and a template file made on WordPress with its import into EmDash through the re-map step (section 6).
- Objects stay strict on both platforms: a key that neither the EmDash page nor this document defines makes the
  template invalid. Section 5 lists the keys one platform accepts and ignores.
- `source.format` decides how a source is read, on both platforms, and defaults to `"csv"` as on the EmDash page
  (`engine/template.ts:321`). Neither platform guesses the format from a file name or extension. A connector's source
  sets `source.format` explicitly (`docs/shared/connectors.md` §1).

What this document adds:

| Addition | Where | Section |
| --- | --- | --- |
| `target` | top level | [2](#2-the-target-block) |
| WordPress field targets (`post_title`, `meta:<key>`, `acf:<field>`, …) | keys of `fields` | [3](#3-field-targets-on-wordpress) |
| Mapping type `blocks` | a value in `fields` | [4](#4-the-blocks-mapping-type) |
| Filter operators of the WordPress rewrite as `source.filter` | `source.filter` | [7](#7-filter-operators-from-the-wordpress-rewrite) |
| `post_thumbnail`, the featured image | a key of `fields` | [3](#3-field-targets-on-wordpress) |
| `source.paging`, paged API sources | `source` | [10](#10-api-paging-sourcepaging) |
| `allowedTags`, an option of the `portableText` mapping | a value in `fields` | [5](#5-keys-a-platform-doesnt-support) |
| `publishedAt`, the entry's original published date | top level | [11](#11-the-published-date-publishedat) |
| `"format": "rfc2822"`, RSS dates | `format` of a `date` mapping, `publishAt` and `publishedAt` | [12.1](#121-the-date-format-rfc2822) |
| Attachment objects, from API sources | the values `image` and `file` mappings read | [12.2](#122-attachment-objects-in-image-and-file) |
| `children`, child records written as entries of their own | top level | [13](#13-child-records-children) |
| Credential references: a source naming an OAuth credential | outside templates: sources and what carries them | [14](#14-credential-references) |

The EmDash changes these additions need are listed in [8](#8-required-work), except `source.paging`, `allowedTags`, `post_thumbnail`, `publishedAt` and `children`, which the EmDash/Pro track and the generic gaps plan own, and `"rfc2822"` and attachment objects, which the Wave 1 integrations plan owns (section 5 gives the release).

## 2. The `target` block

`target` says what a WordPress import writes: posts of a post type, users, or terms of a taxonomy. It is WordPress's
counterpart of EmDash's `collection`.

| Key | Type | Required | What it holds |
| --- | --- | --- | --- |
| `entity` | `"post"`, `"user"` or `"term"` | yes | What each record becomes. |
| `postType` | string | with `"post"` only | A registered post type name (`post`, `page` or a custom type): 1 to 20 characters of `a-z`, `0-9`, `_` and `-`. |
| `taxonomy` | string | with `"term"` only | A registered taxonomy name: 1 to 32 characters of `a-z`, `0-9`, `_` and `-`. |

Rules:

- `postType` is required when `entity` is `"post"` and refused otherwise; `taxonomy` is required when `entity` is
  `"term"` and refused otherwise. Any other key is refused.
- **WordPress** requires `target`. A template without it is incomplete there: template import and the wizard ask for
  it, and creating a job from it is refused with a problem at the path `target`. The post type or taxonomy must exist
  on the site when a job is created.
- **EmDash** accepts `target`, checks its shape with the rules above, and otherwise ignores it. Today's
  `templateSchema` is strict and refuses `target`, so this is required work (section 8).
- The top-level `taxonomies` key applies only to `"post"`, and only to taxonomies registered for that post type.
- **Taxonomy names.** WordPress applies the rule of `target.taxonomy` to the keys of `taxonomies`:
  `^[a-z0-9_-]{1,32}$`. EmDash's rule is `^[a-z][a-z0-9_]{0,62}$` (`engine/template.ts`, from EmDash's taxonomy
  definitions), so a name only WordPress accepts (`product-brand`, `2024_tags`) is re-mapped when the template is
  imported into EmDash (section 6). In the other direction, a name over 32 characters, which only EmDash accepts, is
  re-mapped when the template is imported into WordPress.
- The top-level `slug` writes `post_name` for posts, the term's `slug` for terms and `user_nicename` for users. A
  template that also maps that core field in `fields` is invalid.

A complete WordPress template for posts of the `book` post type:

```json
{
  "version": 1,
  "source": { "format": "csv" },
  "target": { "entity": "post", "postType": "book" },
  "key": { "from": "isbn" },
  "slug": { "from": "title" },
  "fields": {
    "post_title": { "type": "text", "from": "title" },
    "post_excerpt": { "type": "text", "from": "summary" }
  },
  "taxonomies": {
    "genre": { "from": "genres", "separator": ";", "create": true }
  },
  "rules": { "mode": "upsert" }
}
```

The other two shapes are `{ "entity": "user" }` and `{ "entity": "term", "taxonomy": "category" }`.

## 3. Field targets on WordPress

On EmDash the keys of `fields` are collection field slugs. On WordPress they name where the value is written:

| Key form | Entity | Writes to |
| --- | --- | --- |
| A core field name | post | `post_title`, `post_content`, `post_excerpt`, `post_status`, `post_date`, `post_author`, `post_parent`, `menu_order`, `post_thumbnail` (`post_name` comes from the top-level `slug`) |
| A core field name | user | `user_login`, `user_email`, `user_pass`, `display_name`, `first_name`, `last_name`, `description`, `user_url`, `role` (`user_nicename` comes from the top-level `slug`) |
| A core field name | term | `name`, `description`, `parent` (`slug` comes from the top-level `slug`) |
| `meta:<key>` | all | The post's, user's or term's meta field `<key>`: 1 to 195 characters after `meta:`. |
| `acf:<field>` | all | An Advanced Custom Fields field, by ACF selector (field name or `field_…` key), written with ACF's `update_field()`. Valid only when ACF is active. |
| `<prefix>:<name>` | as registered | A field of another destination registered in the WordPress plugin's destination registry under that prefix (for example WooCommerce). The prefix is 1 to 32 characters of `a-z`, `0-9` and `_`. |

Rules:

- The core field lists are the WordPress rewrite's `CORE_POST_FIELDS`, `CORE_USER_FIELDS` and `CORE_TERM_FIELDS`
  (`RECREATE_PROMPT.md` §8), less the fields the top-level `slug` writes. A bare name that isn't a core field of the
  entity is invalid: meta keys always take the `meta:` prefix.
- `meta`, `acf` and every registered prefix are matched before the colon; the rest of the key is passed to the
  destination unchanged.
- **Key length.** A whole key (`meta:<key>`, `acf:<field>`, `<prefix>:<name>`) is at most 200 characters, so that it
  fits a `rules.updateFields` entry (at most `MAX_UPDATE_FIELDS` entries of 1 to 200 characters,
  `engine/template.ts`). In practice `meta:` leaves 1 to 195 characters for the meta key and `acf:` 1 to 196 for the
  field.
- The mapping types keep the conversions the EmDash page gives them (`text`, `number`, `date`, `boolean`, and so on).
  The converted value is what the destination receives. That includes the EmDash engine's value-to-text: a number
  becomes its JavaScript text (`1e21` gives `"1e+21"`, `0.30000000000000004` keeps its 17 digits) and a boolean
  `"true"` or `"false"`, not PHP's `(string)`. `docs/shared/fixtures/value-cases.json` pins these. PHP's `(string)` in
  section 7 applies only to the one-off filter migration.
- **Values written to meta.** WordPress meta holds text or a serialised PHP value, so a `meta:<key>` target is
  written as follows, and `get_post_meta()` (or `get_user_meta()`, `get_term_meta()`) with `$single` reads back:
  - `text`, `slug`, `select` and `date`: the converted text. On WordPress a `date` mapping without `output` gives
    the instant as UTC ISO 8601 (`2024-03-01T09:30:00.000Z`), and with `output` the text that format writes in
    `tz`. EmDash's default for a date written to a text field (`yyyy-MM-dd`) doesn't apply, so an EmDash template
    re-mapped to a `meta:` target keeps the time unless the mapping sets `output`.
  - `number`: its JavaScript text (`39.5`, `1e+21`), the same text EmDash shows, never PHP's float-to-string.
  - `boolean`: `"1"` for true and `"0"` for false.
  - `multiSelect`: a PHP list of the option strings.
  - `json`: an object or an array is written as a PHP array, which WordPress serialises, so the value reads back with
    the structure EmDash holds in its `json` field: a JSON object as an associative array, a JSON array as a list,
    and the numbers, booleans and `null` inside it as PHP `int` or `float`, `bool` and `null`. `{}` and `[]` both
    read back as an empty array. A string, number or boolean at the top level is written as the rows above write
    text, numbers and booleans.
  - `reference`: a PHP list of the linked posts' IDs as `int`, in the source's order, even for one item, as EmDash
    keeps a reference as a list of entry IDs. An item a dry run can't resolve yet doesn't reach meta (a dry run writes
    nothing).
  - An empty value (`null`) deletes the meta key.

  An `acf:<field>` target receives the same PHP value (a boolean as `true` or `false`, a number as `int` or `float`)
  through `update_field()`, which stores it in the field type's own format; an empty value is written as `null`.
- **`publishAt`** writes `post_date`, with the `future` status for a time in the future; a past or empty time
  publishes the post now, as on EmDash. A template with `publishAt` can't also map `post_date` or `post_status`:
  either one is a problem at the path `publishAt`.
- **`publishedAt`** (section 11) writes `post_date_gmt` and `post_date`, like a `date` mapping into `post_date`, but
  it never schedules: a date in the future fails the record. A template with `publishedAt` can't also map `post_date`
  (a problem at the path `publishedAt`), and `publishedAt` is valid only for `"entity": "post"`. With `publishAt`
  too, a record `publishAt` schedules is scheduled and the other records are dated by `publishedAt` (section 11.3).
- **The job option `publish`** (default `true`, as on EmDash, `engine/jobs.ts:290`) applies on WordPress too: `false`
  writes new posts as `draft`. A mapped `post_status` overrides the option for each record. `publishAt` needs
  `publish: true`, as on EmDash (`engine/jobs.ts:175`): a job with `publishAt` and `publish: false` is refused with
  `invalid_options`.
- `blocks` (section 4) is valid only for `post_content` with `"entity": "post"`.
- **`rules.missing`** is valid only for `"entity": "post"`: EmDash's missing entries are content entries, and moving
  a user or a term to the Trash, or unpublishing it, has no meaning. Any other entity is a problem at the path `rules`
  ("rules.missing applies only to a post target"). `rules.owner` stays valid for every entity. The owner is kept in
  the entry's meta `_flux_importer_id`, where the WordPress rewrite kept its importer id, so the entries an importer
  wrote stay owned by the template the migration made of it.

  When the threshold refuses the missing entries, WordPress's warning is EmDash's (`engine/missing.ts`, the `count`
  cases of `fixtures/rules-cases.json`) without its last clause, "(with force: true for an unchanged URL source)":
  the sentence ends "to apply it." A WordPress job reads its source's latest fetch and never fetches, so it has no
  `force` to add.
- **`post_thumbnail`** is the post's featured image. It is valid only with the `image` mapping type and only for
  `"entity": "post"`; any other type or entity is a problem at the path `fields.post_thumbnail`, with the code the
  platform uses for a malformed template (`INVALID_TEMPLATE` on EmDash). The `image` mapping does what it does for any
  target (download, dedupe, reuse), and the attachment it makes is set with `set_post_thumbnail()`. An empty value, as
  the `image` mapping defines it for any target (a missing, `null` or blank value), removes the featured image with
  `delete_post_thumbnail()`. A failed download (`imageErrors`) leaves the featured image as it was: it never removes
  it. A post type without `thumbnail` support is a problem at `fields.post_thumbnail`, reported with the code
  `thumbnail_not_supported` when a job is created, and by a dry run too. On EmDash the featured image is an ordinary
  `image` field of the collection, not a core field, so an `image` mapping into an `image` field is the counterpart;
  the re-map step (section 6) needs no change, because `post_thumbnail` is one more field to map.
- **`reference`** links posts of the template's own `target.postType`, never another post type, a user or a term
  (WordPress meta has no field type to name a target collection). It is valid only for `"entity": "post"`, and only
  into `post_parent`, `meta:<key>`, `acf:<field>` or a registered `<prefix>:<name>`; any other entity or core field is
  a problem at `fields.<key>` when a job is created. The value is converted as on EmDash (`engine/links.ts`
  `referenceConverter`: items split on `separator`, trimmed, deduplicated, at most 50, each 1-200 characters or 256
  with `match: "key"`), and `post_parent` takes at most one item and one ID. Each item is looked up among posts of the
  type in any status but `trash` and `auto-draft`, exactly as written: `"id"` by the post ID (the item must be the
  ID's own digits), `"slug"` by `post_name`, `"key"` by the import key in `_flux_importer_key`, whichever template
  wrote it. A miss fails the record with `reference_not_found`; two posts with the key fail it with
  `ambiguous_source_id`, as on EmDash, and two with the slug (pages under different parents) with
  `ambiguous_reference`. In a dry run a key an earlier record of the same dry run would create counts as found, as on
  EmDash.
- **Lookup fields.** Before a record is planned, in a dry run as in a real run:
  - `post_author` (any type but `reference`) is an existing user of the site, matched by ID (its own digits), then
    login, then email; on a multisite network a user who isn't a member of the site isn't matched. No user is ever
    created. A miss is `author_not_found`.
  - `post_parent` from `text` or `number` is `0` or the ID of a post of the same type (`parent_not_found`).
  - A term's `parent` is a term of the target taxonomy matched by slug, then name (exactly, then ignoring case; two
    matches are `ambiguous_term`), then ID; `0` is the top level (`parent_not_found`).
  - `role` is a role of the site (`role_not_found`). A role granted `manage_options`, `promote_users`, `edit_users`,
    `create_users`, `delete_users`, `install_plugins`, `install_themes`, `activate_plugins`, `edit_plugins`,
    `edit_themes`, `update_core`, `edit_files` or any capability starting with `manage_network` is refused with
    `role_not_allowed`, so a feed can't create administrators, user managers or users who can run code.
  - An update whose `post_parent` or term `parent` is the entity itself, or below it, fails with `parent_loop`
    (WordPress would otherwise store `0` and say nothing). The real run writes record by record, so each record sees
    the parents earlier records wrote; a dry run reads the site with the parents its earlier records plan laid over
    it, so both give the same answer for a feed that reorders the hierarchy. Two cases still differ, both rare: a dry
    run can't see a loop through a post it would create first (it has no ID yet), and a later record that sets an
    entity's parent back to the stored one leaves the earlier planned parent in place.
  - An empty value keeps WordPress's own meaning (`0`, no author or no parent; for `role`, no role on the site).
- **Meta keys as stored.** WordPress stores a meta key through `wp_unslash()`, which removes its backslashes
  (`wp_\capabilities` is stored as `wp_capabilities`). A `meta:<key>`, `acf:<field>` or registered `<prefix>:<name>`
  key that `wp_unslash()` would change is a problem at `fields.<key>` with the code `meta_key_backslash`; every rule
  below reads the key as stored.
- **User meta keys are plain ASCII.** Every key written to a user, through `meta:`, `acf:` or a registered
  destination (its key and each meta key it says it stores), must match `^[A-Za-z0-9_-]+$` as stored. Anything else is
  a problem at `fields.<key>` with the code `meta_key_invalid` when a job is created, and the write is refused again
  for a template stored before the check. So no look-alike (a non-ASCII digit or low line, a trailing space) can
  collate with a key that holds roles. Post and term meta keys keep their own rules.
- **Capability meta.** A user target never writes, through `meta:<key>`, `acf:<field>` or a registered
  `<prefix>:<name>` (its key, and each meta key the destination says it stores), the user meta that holds roles and
  capabilities: `<prefix>capabilities` and `<prefix>user_level`, where `<prefix>` is the database's base table prefix,
  alone or followed by a site ID and `_` (any site of a network). The plain ASCII key is compared without regard to
  case, and, as a backstop, by the database under the user meta column's collation with exactly those keys of every
  site: a plugin's own `wp_myplugin_capabilities` is not one. Such a mapping is a problem at `fields.<key>` with the code `capability_meta`
  when a job is created, and the write is refused again, with nothing written, for a template stored before the
  check. A role is mapped to `role`, whose rules are above.

A complete WordPress template writing core fields, meta and an ACF field. It maps `post_status`, so it has no
`publishAt`:

```json
{
  "version": 1,
  "source": { "format": "json", "records": "data.products" },
  "target": { "entity": "post", "postType": "product" },
  "key": { "from": "sku" },
  "fields": {
    "post_title": { "type": "text", "from": "name" },
    "post_status": { "type": "text", "expr": "active ? 'publish' : 'draft'" },
    "meta:price": { "type": "number", "from": "price.amount" },
    "meta:_external_url": { "type": "text", "from": "url" },
    "acf:release_date": { "type": "date", "from": "released", "format": "dd/MM/yyyy", "output": "yyyyMMdd" }
  },
  "rules": { "mode": "upsert", "updateFields": ["meta:price"] }
}
```

## 4. The `blocks` mapping type

`blocks` fills a block layout for each record and writes the result to `post_content` as serialized blocks, editable
like any page. WordPress only. A `blocks` mapping, as the value of `fields.post_content`:

```json
{ "type": "blocks", "layout": { "pattern": "mytheme/product-page" } }
```

| Key | Type | Required | What it holds |
| --- | --- | --- | --- |
| `type` | `"blocks"` | yes | |
| `layout` | object | yes | Where the layout comes from. Strict: `pattern` is its only key. |
| `layout.pattern` | string, 1 to 200 characters | yes | Either a registered block pattern name (`namespace/name`, which covers theme patterns) or the ID of a synced pattern (a `wp_block` post), written as decimal digits (`"42"`). |

Rules:

- `blocks` takes neither `from` nor `expr`: the values come from the placeholders inside the layout. This is the one
  mapping type where "set exactly one of `from` and `expr`" doesn't apply.
- A `pattern` of only digits is a `wp_block` ID; anything else is a registered pattern name. The layout is read once,
  when the job is created, so every record of a job uses the same layout. A pattern that doesn't exist refuses the job
  with a problem at `fields.post_content.layout.pattern`.
- The layout's blocks are copied into each post. A synced pattern is copied too, not inserted as a `core/block`
  reference, because each post gets different values.
- A `core/block` (or `core/pattern`) reference inside the layout stays a reference: it is copied as written and never
  expanded, so the placeholders of the pattern it points to are not filled. When a template is saved, the template
  editor reads each referenced synced pattern (one level deep) and warns about the placeholders it holds.

### Placeholders

A placeholder is `{{`, optional spaces, a path, optional spaces, `}}`. As a regular expression:
`\{\{\s*([^{}]+?)\s*\}\}`. The path reads the record exactly as `from` does: in CSV and XLSX the column name as the
header has it (`{{Unit price}}`), in JSON and JSON Lines a dot path (`{{price.amount}}`), in XML a `/` path
(`{{price/@currency}}`).

- **Single pass.** The layout is scanned once, and each placeholder found is replaced by its value. Inserted values are
  never scanned again: a value containing `{{x}}` is inserted as text, escaped like any value, and is not a
  placeholder.
- **Supported contexts** (the table below): every placeholder is replaced, so none remains in the saved post. A missing
  path, `null` or blank text inserts nothing, and the block stays, empty if the placeholder was all it held. Numbers
  and booleans insert their text, as the `text` mapping converts them. An object or array fails the record with
  `not_scalar`.
- **Unsupported contexts** (everything the table doesn't list): the text is left exactly as written, placeholders
  included. When a template is saved, the template editor reads the layout and warns about each placeholder in an
  unsupported context.
- There is no escape for a literal `{{` in the layout: in a supported context every `{{…}}` is a placeholder.

### Contexts

Replacement happens in the parsed block tree (`parse_blocks()`), in block attributes and in the blocks' HTML, never in
the serialized text. The post is then written with `serialize_blocks()`. The supported contexts are these, by core block
name and attribute as each block's `block.json` defines them (written against WordPress 6.7.1 and checked unchanged on
6.5, 6.9.12 and 7.1.5):

| Context | Blocks and attributes | What is inserted |
| --- | --- | --- |
| Rich text | `core/paragraph` `content`; `core/heading` `content`; `core/list-item` `content`; `core/quote` `value` and `citation`; `core/pullquote` `value` and `citation`; `core/verse` `content`; `core/preformatted` `content`; `core/code` `content`; `core/details` `summary`; `core/table` `caption` and the `content` of each cell in `head`, `body` and `foot`; `core/button` `text`; `core/image` `caption` | The value as text, HTML-escaped (`&`, `<`, `>`, `"`, `'`). HTML in a value shows as text. |
| Link | `href` of an `<a>` inside the rich text above; `core/button` `url`; `core/image` `href`; `core/media-text` `href` | The value when it is an absolute `http`, `https` or `mailto` URL, escaped as WordPress escapes URLs (`esc_url`). Any other value inserts nothing, with a warning. |
| Alt text | `core/image` `alt`; `core/cover` `alt`; `core/media-text` `mediaAlt` | The value as text, trimmed, attribute-escaped, at most 1,000 characters (`alt_too_long`), as an `image` mapping's `alt`. |
| Image | `core/image` `url` (the `<img>` `src`); `core/cover` `url` (an image cover, not a video one); `core/media-text` `mediaUrl`, each when the attribute is exactly one placeholder (spaces around it allowed) | The value is an image URL. It goes through the media pipeline (download, dedupe by hash, reuse) under the rules of an `image` mapping. The block gets the attachment's ID (`id`, or `mediaId`) and URL, and the `<img>` its `src` and `wp-image-<id>` class. An image that can't be imported leaves the block without an image, with a warning. |

Any other block (including `core/html`, `core/freeform` and third-party blocks) and any other attribute, `className` and
block comment is an unsupported context. So is an image attribute where a placeholder is part of a larger URL
(`https://cdn.example/{{sku}}.jpg`): an image is one URL to import, so the attribute is left as written and the
template editor warns about it when the template is saved.

Values written into block attributes are JSON-encoded by `serialize_blocks()`, which escapes `--`, `<`, `>`, `&` and
`"`, and values in HTML are escaped as above, so a value containing `-->` or markup can't end a block comment or add
blocks. The saved `post_content` must parse back (`parse_blocks()`) into the same block tree that was serialized.

A complete WordPress template with a block layout:

```json
{
  "version": 1,
  "source": { "format": "csv", "filter": "status = 'active'" },
  "target": { "entity": "post", "postType": "page" },
  "key": { "from": "sku" },
  "slug": { "from": "name" },
  "fields": {
    "post_title": { "type": "text", "from": "name" },
    "post_content": { "type": "blocks", "layout": { "pattern": "42" } },
    "meta:sku": { "type": "text", "from": "sku" }
  },
  "rules": { "mode": "upsert", "protectEdited": true }
}
```

With synced pattern 42 holding:

```html
<!-- wp:heading --><h2 class="wp-block-heading">{{name}}</h2><!-- /wp:heading -->
<!-- wp:image {"sizeSlug":"large"} --><figure class="wp-block-image size-large"><img src="{{image_url}}" alt="{{name}}"/></figure><!-- /wp:image -->
<!-- wp:paragraph --><p>{{description}}</p><!-- /wp:paragraph -->
<!-- wp:buttons --><div class="wp-block-buttons"><!-- wp:button --><div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="{{shop_url}}">Buy {{name}}</a></div><!-- /wp:button --></div><!-- /wp:buttons -->
```

each record becomes a page with its name in the heading and the button, its photo imported into the media library, and
its description as escaped text.

## 5. Keys a platform doesn't support

| Key | EmDash | WordPress |
| --- | --- | --- |
| `target` | Accepted, shape checked, ignored. | Required (section 2). |
| `collection` | Required. | Ignored: kept unchanged when the template is saved or exported, so a round trip keeps it. |
| `locale` | Required. | Ignored and kept, like `collection`. Mapped to WPML or Polylang later (a non-goal this month). |
| `bylines` | Supported. | Ignored and kept, with a warning when a job is created. |
| `translationOf` | Supported. | Ignored and kept, with a warning when a job is created. |
| WordPress field targets (`post_title`, `meta:<key>`, `acf:<field>`, …) | Invalid: `fields` keys must be collection field slugs (`Invalid field name`) or fields of the collection. | Section 3. |
| Collection field slugs | Section "Field mappings" of the EmDash page. | Invalid unless the name is a core field of the entity. |
| `"type": "blocks"` | Refused: not a mapping type EmDash has. | Section 4. |
| A date format token WordPress doesn't implement (below) | Supported. | Refused: `unsupported_date_format`. |
| `"type": "portableText"` | Supported. | Written as sanitised HTML (D2, section 9; WordPress track plan, Decision P8): `"html"` through `wp_kses_post`; `"markdown"` converted with CommonMark (`league/commonmark`), then `wp_kses_post`; `"text"` as paragraphs split on blank lines, with single line breaks as `<br>` and every value escaped. When kses removes markup the record gets the warning `removed_markup`, or with `unknownMarkup: "fail"` fails with `unknown_markup`. `baseUrl`, `images` and `imageErrors` keep their EmDash meaning. The option `allowedTags` is described below. |
| `post_thumbnail` | Invalid, as for any WordPress target: map an `image` mapping to an `image` field instead (section 3). | Section 3. |
| `source.paging` | Supported on 0.10.0 and later. | Section 10. |
| `"type": "reference"` | Links entries of the reference field's target collection. | Links posts of the template's own post type only, into `post_parent`, meta, ACF and prefixed targets (section 3). |
| `children` | Section 13, from the release in "First release". | Section 13, from the release in "First release". |
| `children.<name>.collection` | Required. | Ignored and kept, like `collection`. |
| `children.<name>.locale` | Optional: the template's `locale` when absent. | Ignored and kept, like `locale`. |
| `children.<name>.target` | Accepted, shape checked, ignored. | Required: a post target (section 13). |
| `children.<name>.parent` | A reference field of the child collection (section 13.2). | `post_parent`, `meta:<key>`, `acf:<field>` or `<prefix>:<name>` (section 13.2). |

"Ignored and kept" means the key is validated as the EmDash page defines it, has no effect, and is written back
unchanged on save and export.

**Proposing `translationOf` (Wave 6).** On EmDash, when the Target step names a translation locale and the source's
provider form has `suggest.translationOf` (`connectors.md` §2.8), the Map step proposes `translationOf` as
`{ "from": "<hint>" }`, only when the sample has that key. It is a proposal like any other: the template key and its
meaning don't change. WordPress's provider form accepts the hint and ignores it, as it ignores `translationOf`.

**Date formats.** A `date` mapping's `format` and `output`, and `publishAt`'s `format`, are Luxon formats. EmDash
accepts every Luxon token. WordPress implements the tokens below, with Luxon's meaning, and refuses any other unquoted
letter, when the template is validated, with the problem `unsupported_date_format` at the key's path
(`fields.<name>.format`, `fields.<name>.output`, `publishAt.format`, `publishedAt.format`). That includes Luxon's localised macro tokens
(`D`, `DD`, `DDD`, `DDDD`, `t`, `tt`, `ttt`, `tttt`, `T`, `TT`, `TTT`, `TTTT`, `f`, `ff`, `fff`, `ffff`, `F`, `FF`,
`FFF`, `FFFF`), whose output depends on a locale, and letters Luxon would read as literal text: quote them
(`yyyy-MM-dd'T'HH:mm`).

| Tokens | Meaning |
| --- | --- |
| `y`, `yy`, `yyyy` | Year: as many digits as it has; two digits (read as 1961 to 2060); four digits |
| `M`, `MM`, `MMM`, `MMMM`, `L`, `LL`, `LLL`, `LLLL` | Month: number, two digits, English short name (`Mar`), English long name (`March`) |
| `d`, `dd`, `o`, `ooo` | Day of the month, two digits; day of the year, three digits |
| `E`, `EEE`, `EEEE`, `c`, `ccc`, `cccc` | Weekday: number (Monday is 1), English short name, English long name |
| `H`, `HH`, `h`, `hh`, `a` | Hour 0-23, two digits; hour 1-12, two digits; `AM` or `PM` |
| `m`, `mm`, `s`, `ss`, `S`, `SSS` | Minute, second and millisecond, unpadded and padded |
| `Z`, `ZZ`, `ZZZ`, `z` | Offset (`+5`, `+05:00`, `+0500`); IANA zone name |
| `X`, `x` | In `output` only: Unix time in seconds; in milliseconds. In `format` Luxon reads them as the literal letter, case-insensitively, on both platforms (`yyyy-MM-dd X` reads `2024-01-02 x`): use `"unix"` or `"unixMs"` to read Unix times |
| `'…'` | Literal text; `''` is a quote |

The other characters are literal on both platforms. `"unix"`, `"unixMs"` and `"rfc2822"` (section 12.1) work on
both; they are named formats, not Luxon tokens.

**`allowedTags`.** An optional option of the `portableText` mapping, valid with `format` `"html"` or `"markdown"` (a
problem at `fields.<name>.allowedTags` with `"text"` and for a value that isn't a list, and at
`fields.<name>.allowedTags.<index>` for a name outside the set or an item that isn't a string, `<index>` counting from
0). It is a list of lowercase tag names, each from this fixed set: `p`, `br`, `strong`, `b`, `em`, `i`, `u`, `s`,
`a`, `ul`, `ol`, `li`, `blockquote`, `h2`, `h3`, `h4`, `h5`, `h6`, `code`, `pre`, `hr`, `img`. For `"markdown"`, the
list applies to the HTML the Markdown converts to. A name listed twice is harmless. Rules:

- Tag names in the source HTML are matched case-insensitively (`<STRONG>` is `strong`).
- A tag not in the list is unwrapped: the tag goes and its content stays. That includes tags outside the fixed set
  that the platform would otherwise keep (`h1`, `table`, `div`, `span`).
- Active content is removed together with its content, exactly as when `allowedTags` isn't set: `script`, `style`,
  `noscript`, `template`, `iframe`, `frame`, `object`, `embed`, `video`, `audio`, `canvas`, `svg`, `math`, `form`,
  `input`, `button`, `select`, `textarea`, `link`, `meta`, `base`, `noembed`, `noframes`, `xmp`, `plaintext` and
  `title`. On WordPress that means these are removed with their content even though `wp_kses_post` alone keeps the
  text of some of them.
- Unwrapping adds no separator, except that every block-level or line-breaking element that is unwrapped leaves a
  single space where it ended, so words don't join: `br`, `hr`, `p`, `div`, `h1` to `h6`, `ul`, `ol`, `li`, `dl`,
  `dt`, `dd`, `blockquote`, `pre`, `table`, `thead`, `tbody`, `tfoot`, `tr`, `td`, `th`, `caption`, `section`,
  `article`, `main`, `header`, `footer`, `aside`, `nav`, `address`, `figure`, `figcaption`, `center`, `details`,
  `summary`, `legend`, `fieldset`, `hgroup`, `menu`, `dialog` and `search`. Inline tags (`span`, `font`, `b`, `em`
  and so on) add nothing. Inside a `pre` that stays, no space is added, and an unwrapped `br` leaves a newline (`\n`),
  the line break the `pre` gives a `br` when `allowedTags` isn't set, so `<pre>a<br>b</pre>` with `["pre"]` keeps
  `a` and `b` on separate lines.
- The attributes of a tag that stays are untouched by `allowedTags`: the platform's own rules decide them (`href`,
  `src`, `alt` and so on).
- The record gets the warning `removed_markup` once, however many tags were unwrapped or removed (or fails with
  `unknown_markup` under `unknownMarkup: "fail"`). Its message counts the two kinds separately: elements whose text was
  kept, and elements of active content removed with their text.
- The option only narrows what each platform already allows, and never widens it: on WordPress a tag `wp_kses_post`
  removes stays removed even when listed, and on EmDash a tag the Portable Text conversion has no block for stays
  dropped.
- An empty list unwraps every tag, so only the text stays.

**Nesting.** For `"html"` and `"markdown"`, with or without `allowedTags`, a field whose HTML (for `"markdown"`, the
HTML the Markdown converts to) has more than 256 elements open at once fails with `portable_text_too_complex` and the
message `The markup nests more than 256 elements deep`; the record fails. What counts is the HTML parser's stack of
open elements while it reads the field, before `allowedTags` or the removal of active content: every element it opens,
those it adds itself included (the `tbody` of a `tr` written straight in a `table`), until it ends them, at their
closer or where the parser ends them implicitly (a `p` at the next `p`). Elements that have no content (`br`, `img`,
`hr`, `input` and the other void elements, and an element written self-closing inside `svg` or `math`) don't count,
and neither does text, including the content the parser reads as text (`script`, `style`, `textarea`, and
`noscript`, as a browser with scripting on reads it), though such an element counts while it is open. It is the
depth of elements, not of lists: list levels deeper than 6 are not an error (EmDash writes them at level 6). `"text"`
has no limit.

**First release.** A plugin older than the release below refuses a template that uses the key, as it refused `target`
before 0.9.0:

| Key | EmDash | WordPress |
| --- | --- | --- |
| `post_thumbnail` | Never accepted: it is a WordPress target (section 3). | 1.0.0, or the release that ships the task. The task writes the number here when it is settled. |
| `source.paging` | 0.10.0 | As above. |
| `allowedTags` | 0.10.0 | As above. |
| `publishedAt` | 0.11.0 | As above. |
| `"format": "rfc2822"` (section 12.1) | 0.12.0 | 1.1.0 |
| Attachment objects in `image` and `file` (section 12.2) | 0.12.0 | 1.1.0 |
| Attachment `expiresAt` and `refresh`, and the `data-flux-attachment-*` image attributes (section 12.2, "Wave 3") | The Wave 3 release: its release prep writes the number here. | As EmDash. |
| `children` | The release that ships EmDash Task 41. The task writes the number here. | The release that ships WordPress Task 34. The task writes the number here. |
| A source naming an `oauth2-client` or `oauth2-code` credential (section 14) | The 5A core release (Wave 5): its release prep writes the number here. | The 5A free release (Wave 5): its release prep writes the number here. |
| A source with a `file` field (`connectors.md` §2.8: WXR for the `wordpress` source) | The 5B core release (Wave 5): its release prep writes the number here. | The 5B free release (Wave 5): its release prep writes the number here. |
| A provider's fetch warnings, which the `shopify` and `woocommerce` sources give (`connectors.md` D49) | The 5C core release (Wave 5): its release prep writes the number here. | The 5C free release (Wave 5): its release prep writes the number here. |

Two of these aren't keys. An older plugin doesn't refuse `"format": "rfc2822"` as a key: EmDash reads it as a Luxon
format, which no date matches, so every value fails `invalid_date`, and WordPress refuses its letters with
`unsupported_date_format`. Attachment objects are values, not template keys: an older plugin fails such a record with
`not_scalar`, as it always did. Nor are the Wave 3 additions: a plugin of 0.12.0 or 1.1.0 ignores `expiresAt` and
`refresh` (an attachment's other keys are ignored) and never refreshes; EmDash drops the `<img>` attributes, as it
drops every attribute Portable Text doesn't keep, and WordPress keeps them in the stored HTML, where they do nothing.

Nor are fetch warnings: a core before the 5C release drops them, and the fetch succeeds as it would otherwise.

Nor is a source naming an OAuth credential a template key (section 14). An older plugin doesn't know the two kinds:

- EmDash before the 5A release reads such a credential entry as no credential, so the source fails with
  `CREDENTIAL_MISSING`, and its next credential save writes the list back without the entry. Going back to an older
  core after connecting an OAuth credential therefore loses it: it must be added, with its client secret, and
  connected again.
- WordPress before the 5A release does the same: `CredentialStore` reads the entry as no credential
  (`CREDENTIAL_MISSING`), and its next save drops it, as it drops every entry of a kind it doesn't know. The sealed
  token options (`flux_importer_oauth_<sha256(name)>`, holding refresh tokens) and any state records are left behind,
  unused; the 5A plugin removes every `flux_importer_oauth_%` option on uninstall, and a credential's own options with
  the credential.

From the 5A release on, both cores keep a credential entry of a kind they don't know unchanged on every save, so a
later kind doesn't repeat this.

Nor is a `file` field a template key: its value, `{ uploadId, name, bytes, sha256 }`, belongs to a source's
configuration, and a template, a template file and a preset never hold it. The only source that has one is Flux
Importer Pro's `wordpress` in `wxr` mode, and Pro adds that mode only on a core that has the field: on WordPress, Pro
shows its `oldFreePluginNotice()` instead (design appendix `docs/superpowers/specs/2026-12-23-pro-integrations-wave-5-design.md`
§12.2). The `wordpress` preset itself (`docs/shared/presets/wordpress.json`) uses no new template key.

## 6. Moving a template between platforms

A template exported on one platform and imported on the other keeps everything both platforms have: `source`
(including `filter`), `key`, `slug`, each mapping's `type`, `from` or `expr` and options, `taxonomies`, `publishAt`,
`publishedAt` and `rules`. The field targets (the keys of `fields`) don't carry over, so the importing platform's re-map step asks to
re-map each one:

- **EmDash to WordPress:** the wizard asks for `target`, a WordPress target for each field, and a WordPress taxonomy
  for each key of `taxonomies` that WordPress's name rule refuses (longer than 32 characters, section 2). `collection`
  and `locale` stay in the template, unused. A `reference` mapping keeps its `match` and `separator`, but on WordPress
  it links posts of the template's own post type (section 3), not the collection it linked on EmDash, so the step
  says so beside each one: a key or slug that also exists among those posts would otherwise link the wrong post.
- **WordPress to EmDash:** the re-map step asks for `collection`, `locale`, a collection field for each mapping, and
  an EmDash taxonomy for each key of `taxonomies` that EmDash's name rule refuses (section 2). A
  `blocks` mapping has no EmDash target yet (a Portable Text layout comes later); the step asks to re-map it as
  another type or drop it. `target` stays in the template, ignored.

On EmDash the re-map step works like this (`packages/emdash/src/engine/remap.ts`):

- **Stateless.** `templates/import` keeps nothing between calls. A file that needs re-mapping is refused
  `409 REMAP_REQUIRED`, with what to ask in `details`: `collection` and `locale` (true when asked), `fields` (each
  with its `key`, `type` and `reason`), `taxonomies` (the names to re-map) and `updateFields` (as written, or
  `null`). The caller asks, then sends the same file again with `remap`: `collection`, `locale`, `fields` (old key
  to a collection field, `null` to drop it, or `{ "to", "mapping" }` to replace the mapping), optionally
  `taxonomies` (old name to an EmDash taxonomy, or `null` to drop it) and `updateFields` (section 6's choice). The
  re-mapped template is then checked like any other import.
- **What is asked.** A template without `collection` gets every field asked, with reason `remap`. A key EmDash
  can't use as a field slug (`meta:price`) is asked with reason `invalid-name`. A `blocks` mapping is always asked
  with reason `blocks`, collection or not, since only a replacement mapping answers it. A file another platform
  wrote (`generator.plugin` other than `"fluximporter"`) is also checked against the site. If its `collection`
  doesn't exist, `collection` and every field are asked. Otherwise each field the collection lacks is asked, so a
  template that went to WordPress and back, keeping `collection` but mapping `post_title`, is re-mapped. A file
  EmDash wrote keeps the import's existing behaviour: fields the site lacks are reported by the site check, so a
  template can be imported before `schema/apply` adds them.
- **Answers are checked.** An answer for a field or taxonomy the template doesn't map, or an asked mapping or
  taxonomy left without an answer, is refused `400 VALIDATION_ERROR`, naming each key. Two answers that put
  mappings, or taxonomies, under one name are refused `400 INVALID_TEMPLATE`.

The re-map step rewrites `rules.updateFields` together with the field mappings:

- an entry naming a re-mapped field takes the field's new key;
- an entry naming a dropped mapping is removed; if no entry is left, the step asks which fields to update instead of
  removing `updateFields`, which would widen updates to every field;
- an entry `taxonomies.<name>` of a re-mapped taxonomy takes the taxonomy's new name;
- `slug`, `publishedAt`, `bylines` and the other `taxonomies.<name>` entries carry over as written.

Taxonomy names that both platforms' rules accept, and `rules.owner`, carry over as written and are checked against the
site when a job is created.

**Child maps** (section 13) are re-mapped like the template itself, one map at a time. Each map's name, `from` or
`expr`, `key`, `slug`, `missing`, `maxPercent`, and each mapping's `type`, `from` or `expr` and options carry over. Its destination
and field targets don't:

- **EmDash to WordPress:** the wizard asks for each map's `target` (a post type), a WordPress target for each key of
  its `fields`, and a WordPress form of its `parent` (section 13.2). `collection` and `locale` stay in the map, unused.
- **WordPress to EmDash:** the re-map step asks for each map's `collection`, a field of that collection for each
  mapping, and a reference field of that collection for `parent`. `target` stays in the map, ignored. A map's
  questions are asked under the same reasons and checks as the template's (`remap`, `invalid-name`, `blocks`), and
  answering `null` for a map drops it. The map's `locale` isn't asked: a map without one takes the template's
  (section 13), which the step has just asked.

On EmDash (EmDash Task 42; `remapNeeds` and `applyRemap` in `engine/remap.ts`):

- **Details.** `REMAP_REQUIRED`'s `details.children` is present only when some map needs something. It holds, by map
  name, `{ "collection": boolean, "fields": [...], "parent": boolean }`. `collection` is true when the map has none,
  or when a file another platform wrote names a collection this site lacks. `fields` lists the map's mappings under
  the template's reasons: every one when `collection` is asked, otherwise each key that isn't a field slug
  (`invalid-name`), each the collection lacks (`remap`, for a file another platform wrote) and every `blocks` mapping.
  `parent` is true when `collection` is asked, when `parent` isn't a field slug (`meta:_course_id`), or when the
  collection lacks it. A map that needs nothing isn't listed, and the message adds "a destination for the child
  records <names>".
- **Answers.** `remap.children` holds, by map name, `null` to drop the map (`children` is removed when no map is
  left), or `{ "collection", "locale"?, "fields", "parent" }`. `fields` answers as the template's do: a collection
  field, `null` to drop the mapping, or `{ "to", "mapping" }`. The map takes the answer's `collection`, `parent` and,
  when given, `locale`, and its fields are renamed as answered. The admin's re-map step drops a child's `blocks`
  mapping, as only WordPress has block layouts.
- **Checks.** Answered under `remap.children.<name>`: a map the template doesn't have ("the template has no child map
  "<name>""), a field the map doesn't map ("the child map maps no field "<key>""), an asked field left unanswered
  ("answer with the collection field it writes to, or null to drop it", or "a replacement mapping" for `blocks`), and
  an asked map left unanswered ("answer with the collection, fields and parent link of its children, or null to drop
  it") are refused `400 VALIDATION_ERROR`. The re-mapped template is then checked like any other, so a parent link
  that isn't a reference field linking to the template's collection is refused there.

`docs/shared/fixtures/templates/wordpress-courses-json.json` and its `.remap.json` pin a WordPress template with a
child map and its import into EmDash.

## 7. Filter operators from the WordPress rewrite

The rewrite stores filters in `field_mapping` (`RECREATE_PROMPT.md` §10 and §11; `src/Api/Services/RecordFilter.php`):
a list of `{ "field", "operator", "value" }` rules and `filter_logic`, `"AND"` (the default, and the value for anything
that isn't `"OR"`) or `"OR"`. The migration to this format turns them into one `source.filter` expression. It runs
once, in the WordPress plugin (PHP), when the rewrite's columns are converted.

The expression reproduces `RecordFilter`'s result, PHP 8 semantics included, for missing, `null`, blank and padded
values and wherever else the expression language can express it. Section 7.3 lists the cases it can't, and the
migration warns on each rule they can affect.

### 7.1 Building the expression

- **Path `P`.** The rule's `field` is split on `.`. A segment of digits only, after the first, becomes an index,
  appended to the path without a dot: `items.0.name` becomes `items[0].name`. A segment matching
  `^[A-Za-z_][A-Za-z0-9_]*$` that isn't `and`, `or`, `in`, `true`, `false` or `null` is written as it is; any other
  segment is wrapped in backticks. The other segments are joined with `.`. A segment containing a backtick
  can't be written, so the migration drops that rule and reports it. An empty `field` reads no value in
  `RecordFilter`, so the migration runs the rule on `null` with `RecordFilter`'s own operator and writes the result as
  `true` or `false`.
- **Text `S`.** The value as PHP's `(string)` gives it: missing and `null` are `""`, `true` is `"1"`, `false` is `""`,
  numbers are their text as `(string)` writes them, floats included (`1.5`, `0.1`), and strings are unchanged, padding
  included. The expression writes a number as JSONata does, which differs from PHP for some floats (section 7.3,
  item 4):

  ```text
  ($type(P) = "null" ? "" : $type(P) = "boolean" ? (P ? "1" : "") : P & "")
  ```

- **String literal `"v"`.** The rule's `value` converted with PHP's `(string)`, written as a JSON string (`json_encode`
  with `JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE`). JSONata reads JSON string escapes.
- **Number literal `N`.** For the comparison operators, when `is_numeric(value)` is true (PHP 8: an optionally signed
  decimal or exponent number, leading and trailing whitespace allowed): `0 + trim(value)`, written as a JSON number.
- **PHP constants `KN`, `KT`, `KF`, `KA`.** For the comparison operators, the migration computes `RecordFilter`'s
  result (`$a <=> value`, read through the operator) for `$a` = `null`, `true`, `false` and an array, and writes each as
  `true` or `false`. They give missing and `null` values, booleans, and arrays and objects exactly PHP's result.
- **Combining.** Each converted rule is wrapped in parentheses and the rules are joined with ` and ` (`"AND"`) or
  ` or ` (`"OR"`). Rules with an unknown operator are dropped, as `RecordFilter` drops them. With no rule left there is
  no `source.filter`. If the template already has a `source.filter`, the two are joined as `(old) and (new)`.
- **Size.** An expression over 4,096 bytes (the template limit) can't be saved, so the migration converts nothing from
  that importer, keeps its old rules and asks the user to rewrite the filter, as for `regex`.

### 7.2 Operator table

| Operator | `source.filter` expression | Notes |
| --- | --- | --- |
| `equals` | `S = "v"` | |
| `not_equals` | `S != "v"` | |
| `contains` | `$contains(S, "v")` | An empty `v` matches every record, as in PHP. |
| `not_contains` | `$not($contains(S, "v"))` | |
| `starts_with` | `$substring(S, 0, $length("v")) = "v"` | |
| `ends_with` | `$substring(S, $length(S) - $length("v")) = "v"` | |
| `greater_than` | Comparison (below) with `>` | |
| `less_than` | Comparison with `<` | |
| `greater_or_equal` | Comparison with `>=` | |
| `less_or_equal` | Comparison with `<=` | |
| `is_empty` | `$not($exists(P) and $boolean(P)) or P = "0"` | True for missing, `null`, `""`, `"0"`, `0`, `false`, `[]` and `{}`, as PHP's `empty()`. Other arrays: section 7.3, item 3. |
| `is_not_empty` | `$exists(P) and $boolean(P) and P != "0"` | |
| `in_list` | `S in ["a", "b"]` | Each list item as a string literal. A `value` that isn't an array becomes `false`. |
| `not_in_list` | `$not(S in ["a", "b"])` | A `value` that isn't an array becomes `true`. |
| `regex` | No equivalent. | Unconvertible: D1 (section 9). The migration converts nothing from an importer that has a `regex` rule: it keeps the old rules and asks the user to rewrite the filter. Dropping the rule would import records it used to filter out. |

**Comparison**, with `OP` the operator, when `value` is numeric (`N` above):

```text
$type(P) = "number" ? P OP N : $type(P) = "string" ? ($trim(P) != "" and $count($filter($split($trim(P), ""), function($c) { $not($contains("0123456789.+-eE", $c)) })) = 0 ? $number($trim(P)) OP N : P OP "v") : $type(P) = "boolean" ? (P ? KT : KF) : $type(P) in ["array", "object"] ? KA : KN
```

A number compares as a number. Text that, trimmed, is non-empty and made only of `0-9 . + - e E` compares as a number,
so `" 5"` and `"5 "` read as 5, as in PHP. Other text (`""`, `" "`, `"N/A"`, `"0x1A"`) compares as text with `"v"`,
as PHP compares a non-numeric string: a blank cell is less than `"10"`. Booleans, arrays and objects, and missing
and `null` values take the PHP constants.

When `value` isn't numeric:

```text
$type(P) = "number" or $type(P) = "string" ? (P & "") OP "v" : $type(P) = "boolean" ? (P ? KT : KF) : $type(P) in ["array", "object"] ? KA : KN
```

Example. The rewrite's

```json
{
  "filters": [
    { "field": "status", "operator": "equals", "value": "published" },
    { "field": "price.amount", "operator": "less_than", "value": "10" },
    { "field": "tags", "operator": "is_not_empty", "value": "" }
  ],
  "filter_logic": "AND"
}
```

becomes

```json
{
  "source": {
    "format": "json",
    "filter": "(($type(status) = \"null\" ? \"\" : $type(status) = \"boolean\" ? (status ? \"1\" : \"\") : status & \"\") = \"published\") and ($type(price.amount) = \"number\" ? price.amount < 10 : $type(price.amount) = \"string\" ? ($trim(price.amount) != \"\" and $count($filter($split($trim(price.amount), \"\"), function($c) { $not($contains(\"0123456789.+-eE\", $c)) })) = 0 ? $number($trim(price.amount)) < 10 : price.amount < \"10\") : $type(price.amount) = \"boolean\" ? (price.amount ? false : true) : $type(price.amount) in [\"array\", \"object\"] ? false : true) and ($exists(tags) and $boolean(tags) and tags != \"0\")"
  }
}
```

### 7.3 Where the result differs from `RecordFilter`

These differences remain. The migration adds a warning to the migrated template for each rule they can affect, naming
the rule and the difference.

1. **Number-like text JSONata can't read.** Text made only of `0-9 . + - e E` that isn't a JSONata number (`"+5"`,
   `".5"`, `"5."`, `"1-2"`, `"e"`) fails the record with `filter_error` (JSONata `D3030`), where PHP compares `"+5"`,
   `".5"` and `"5."` as numbers and `"1-2"` and `"e"` as text. Warned on: every comparison rule with a numeric `value`.
2. **Vertical tab and form feed padding.** PHP reads `"5\v"` as the number 5; `$trim` doesn't remove `\v` or `\f`, so
   the expression compares it as text. Warned on: every comparison rule with a numeric `value`.
3. **Arrays.** PHP's `(string)` gives `"Array"` for an array, where `S` gives its JSON. A JSONata path through an array
   maps over its items, where `RecordFilter` reads nothing. An array holding only empty items (`["", 0]`) is empty for
   `$boolean` but not for PHP's `empty()`. Warned on: every rule whose path has more than one segment, and every
   `is_empty` and `is_not_empty` rule.
4. **Numbers as text.** For a number from a JSON source, `S` and PHP's `(string)` differ in these cases. Checked with
   PHP 8.1 and the EmDash engine on 2026-11-30.
   - **Exponent form.** PHP writes a float in exponent form from 1e14 and below 1e-4: `(string)1e14` is `1.0E+14`,
     `(string)0.00009` is `9.0E-5`, `(string)99999999999999.0` is `99999999999999`. JSONata writes a whole number in
     full below 1e21, and other numbers in exponent form only from 1e21 and below 1e-6. So a JSON `1e14` gives `S`
     `100000000000000` against PHP's `1.0E+14`.
   - **Significant digits.** PHP writes a float with 14 significant digits (the `precision` setting). JSONata rounds a
     number that isn't whole to 15 significant digits and writes a whole number in full. So `0.3333333333333333` gives
     `0.333333333333333` against PHP's `0.33333333333333`, and `123456789012345.6` gives `123456789012346` against
     `1.2345678901235E+14`.
   - **Integers beyond 2^53.** The readers keep an integer beyond 2^53 as its source text (section 1), so `S` is the
     text the file holds. PHP's `json_decode` reads one up to 2^63 as an int, whose `(string)` is its digits. So they
     agree for plain digits up to 2^63 (`9007199254740993`), and differ for any other spelling (a JSON `1e20` gives `S`
     `1e20` against PHP's `1.0E+20`) and beyond 2^63, where PHP reads a float (`9223372036854775808` against
     `9.2233720368548E+18`). In a comparison the expression reads such text with `$number`, as a double, where PHP
     compares ints exactly: `9007199254740993 > 9007199254740992` is false in the expression and true in PHP. The
     comparison rules are already warned on under item 1.

   Only JSON sources carry such numbers. Warned on: every rule using `S` (all
   operators except the comparisons, `is_empty` and `is_not_empty`) in an importer whose source is JSON (`api`, or
   `file` with `file_type` `json`).
5. **Text order.** A text comparison orders UTF-16 code units where PHP orders bytes. The order is the same except
   between characters above U+FFFF and characters from U+E000 to U+FFFF. Warned on: every comparison rule whose
   `value` isn't numeric. (`$length` and `$substring` count characters where PHP's `str_starts_with` and
   `str_ends_with` compare bytes; for valid UTF-8 the results are the same.)

Checked on 2026-11-30 with a reference migration in PHP 8.1 (the rules above) and the EmDash engine
(`packages/emdash/src/engine/expressions.ts`): 30 rules across all 14 operators, each on 38 values (missing, `null`,
blank, padded, numeric and non-numeric text, numbers, booleans, arrays and objects). The expression gave
`RecordFilter`'s result in 1,094 of 1,140 cases; the 46 others are exactly differences 1, 2 and 3.

## 8. Required work

These EmDash changes are needed before the cross-platform paths in this document and in `docs/shared/connectors.md`
work. The EmDash/Pro track plan owns and schedules them.

1. **Accept and ignore `target`.** Done (2026-11-30, PR #59). `templateSchema` accepts an optional `target`, checks
   its shape (section 2) and ignores it.
2. **A re-map step at template import.** Done (2026-11-30), shipping in 0.9.0: the engine and the `templates/import`
   route (PR #59 and its follow-up), and the Import template dialog's re-map step that asks the questions (PR #69 and
   its follow-up). `templates/import` no longer refuses a file without `collection` or `locale`, or with WordPress
   field targets (`meta:` keys, core field names) or `blocks` mappings. It answers `409 REMAP_REQUIRED` with what to
   ask: `collection`, `locale`, a collection field for each mapping, a replacement or drop for each `blocks` mapping,
   and an EmDash taxonomy for each name EmDash's rule refuses (section 2). The caller sends the file again with the
   answers, and `rules.updateFields` is rewritten with them (section 6).
3. **Show Relay's error body.** A URL source reports only the HTTP status of a failed response today
   (`sources/fetcher.ts:248-255`). For a response with a JSON body `{ "error": { "code", "message" } }`, it shows the
   `code` and `message` (`docs/shared/connectors.md` §8.7).
4. **Cap nesting inside an XML record.** Done (2026-12-02), shipping in 0.10.0. `parseXmlRecordText`
   (`sources/xml-record.ts`) fails a record whose elements nest deeper than `MAX_NESTING` (1,000) levels, the record
   element first, with `invalid_record` ("Invalid XML: Elements are nested deeper than 1000 levels"), as WordPress
   does: an empty element one level deeper is read. The reader fixture `xml-record-nesting` pins it.
5. **Cap the XLSX workbook lists.** Done (2026-12-02), shipping in 0.10.0. `sources/xlsx-workbook.ts` refuses a
   workbook past the caps of section 1 as it reads each list: `readWorkbook` on relationships and sheets,
   `readDateStyles` on `numFmt` and `xf` elements, each with an `XlsxError` such as "The workbook has more than 65,536
   cell styles". `readDateStyles` keeps only whether each custom format is a date, not its code. Shared strings, rows
   and columns were capped already.

## 9. Decisions

Open, for the owner: none (D1 to D5 decided 2026-11-30).

Decision numbers are per document since D12: another document's decisions are cited with their file (`connectors.md` D18).

Settled:

- **D1 `regex` (owner, 2026-11-30): (b).** `regex` stays unconvertible, and the migration keeps asking the user to
  rewrite the filter (section 7.2). Template v1 refuses regular expressions ("Regular expressions are not supported in
  templates"), because a JavaScript regular expression can backtrack for minutes inside one call and the step budget
  can't stop it. The rejected option (a) was a regular-expression literal as the second argument of `$contains` in
  `source.filter` only, with a length cap and a time limit both platforms enforce.
- **D2 `portableText` on WordPress (owner, 2026-11-30).** WordPress doesn't store Portable Text, so it reads the same
  options and writes sanitised HTML (`wp_kses_post`): the HTML for `"html"`, converted HTML for `"markdown"`, and
  paragraphs for `"text"`.
- **D3 Missing entries (owner, 2026-11-30).** No `delete` action at launch: missing entries are trashed or
  unpublished, the two actions template v1's `rules.missing.action` has. The spec's parity slice 8 lists delete too;
  adding `"delete"` later needs EmDash to accept it (it would otherwise refuse such a template).
- **D4 A page as a layout (owner, 2026-11-30).** Block layouts come from patterns only at launch (`layout.pattern`,
  section 4). An existing page as a layout is out for launch; it would need its own key (such as `layout.page`).
- **D5 HTML in block placeholders (owner, 2026-11-30).** Every placeholder is escaped. A value holding HTML (a product
  description) shows its markup as text; a later context (such as a paragraph whose only content is the placeholder,
  filled with sanitised HTML) can be added without breaking this format.
- **D9 (controller call, accepted as written).** WordPress ignores and keeps `bylines` and `translationOf`, with a
  warning when a job is created (section 5).
- **D10 (settled).** The EmDash import changes are listed in section 8, owned by the EmDash/Pro track plan.
- **D11 (settled).** The filter migration reproduces PHP's results for missing, `null`, blank and padded values where
  the expression language can express it, and warns on each rule a remaining difference can affect (section 7).
- **D12 The published date (2026-12-11).** A template keeps an entry's original published date with one top-level
  key, `publishedAt`, the same on both platforms (section 11). A date in the future is refused
  (`published_in_future`) rather than scheduled, so the key means one thing on both platforms; `publishAt` schedules
  (see D15 for a template that sets both).
  The rejected options were a WordPress-style core field target (`fields.post_date`), which section 6 re-maps between
  platforms instead of carrying over, and scheduling a future date, which on WordPress replaces a post's date with its
  schedule and on EmDash doesn't change the date of an entry already published.
- **D13 WordPress's zero dates are empty (review I1, 2026-12-11).** `0000-00-00 00:00:00`, `0000-00-00T00:00:00` and
  `0000-00-00` write no date instead of failing the record (section 11.1). Reason: it is WordPress's own "no date yet"
  for a floating draft, and EmDash core's WordPress importer reads it as absent too. Go's and .NET's zero time
  (`0001-01-01T00:00:00Z`) stays `invalid_date`, with an `expr` recipe, because it is a real instant.
- **D14 Source drafts have no published date (review I2, 2026-12-11).** No format change: section 11.3 tells templates
  to leave `publishedAt` empty for content the source never published. Reason: WordPress's REST API fills a draft's
  `date_gmt` with its last save, which would otherwise be frozen as the published date.
- **D15 `publishAt` and `publishedAt` together (review I3 option (a), 2026-12-11).** A template may set both: a record
  `publishAt` schedules is scheduled and its `publishedAt` is neither checked against the future rule nor written; any
  other record is dated by `publishedAt` (section 11.3). Reason: one template then migrates a site's scheduled posts
  with its published ones, as EmDash core's own WordPress importer does. Option (b), two templates split by
  `source.filter`, still works but was rejected as the main answer. Note: on WordPress `publishAt` with a past time
  already writes that time to `post_date` (it backdates), where EmDash dates the entry when it publishes it; with
  `publishedAt` set, `publishedAt`'s date wins on both.
- **D16 Whole seconds (review I4, 2026-12-11).** The date is truncated to its whole second, toward the past, before
  any rule, and the future rule compares whole seconds of the date and of now (section 11.1). Reason: WordPress
  stores and compares whole seconds, so millisecond dates would differ on every run and the 60-second edge would
  differ by up to a second.
- **D17 Dates without a timezone are never read silently (review I5, 2026-12-11).** When `publishedAt` sets no `tz`
  and a date read names no timezone, the job gets the warning `published_date_no_timezone` once (section 11.1), a
  plain string with section 11.1's text, byte for byte, on both platforms (the name is the contract's constant);
  an explicit `tz` (`"UTC"` included) silences it. Section 11 adds guidance for WordPress sources, and the wizards
  show a hint and suggest only `date_gmt`-style keys. Reason: the UTC default suits `date_gmt` but silently shifts
  WordPress's local `date`, `post_date` and date-only values by the source's offset.
- **D18 How EmDash writes the date (review I6, 2026-12-11).** EmDash sends `publishedAt` on the create call for a new
  entry that stays a draft, on the publish call when the record publishes, and on the update call for an existing
  draft (section 11.6). Reason: EmDash 1.6.0's `handleContentCreate` forwards `publishedAt` (its runtime passes the
  whole body to the handler, as EmDash's own WordPress importer relies on), so no second write is needed.
- **D19 Child records (Task 39, 2026-12-22).** A template writes items of an array inside each record as entries of
  their own with one top-level key, `children`, the same on both platforms (section 13): at most 2 maps, at most
  1,000 children per record across them, written resumably across batches. The points the generic gaps design left
  open are settled in D20 to D27.
- **D20 Child keys are import keys of their collection (Task 39, 2026-12-22).** A child's key identifies its entry in
  the child collection and locale (or post type), like a record's key, not within its parent. Reason: both platforms
  already key import links that way (EmDash's link rows are keyed by collection, locale and key), a `reference`
  mapping with `match: "key"` can find a child, and a child that moves to another parent is re-linked rather than
  removed and created again. Feeds whose child IDs repeat across parents build the key with `$parent` (D21), a key
  repeated in one job fails the later child (`child_key_repeated`) instead of merging two children silently, and a
  write that moves an entry to another parent across runs warns (`child_moved`). The rejected option was a key scoped to the parent, stored joined to the parent's key, which needs a separator no key
  can contain and gives keys no other template can match.
- **D21 `$parent` in child expressions (Task 39, 2026-12-22).** A child map's expressions have the variable `$parent`
  bound to the parent record, and `$parent` anywhere else is a template problem. Reason: it is the only way a child
  reads its parent's values (paths read the child item), and both expression engines take variable bindings already
  (jsonata-js's `evaluate(input, bindings)`, jsonata-php's `evaluate($expression, $context, $bindings)`). Refusing it
  elsewhere keeps an expression from meaning "nothing" on one platform and failing on the other.
- **D22 A missing array leaves children alone (Task 39, 2026-12-22; review I2).** A missing path, and an expression
  that gives nothing, mean the record says nothing about its children, so they are left as they are; `null` and `[]`
  mean none, so a map that removes children removes them. Reason: an API that drops a key for a moment would otherwise
  empty every parent. A JSONata filter gives nothing when nothing matches, so section 13.1's filter recipe keeps a
  missing array distinct from an empty selection (`$exists(sessions) ? [sessions[status = 'open']] : sessions`). XML
  can't write an empty list, so an XML template that wants a parent's last child removed says so with an expression
  (`"expr": "session ? session : []"`).
- **D23 Children follow Missing entries: left alone unless the map says otherwise (controller ruling on review C1,
  2026-12-22).** A child that leaves its parent's array is left as it is by default (`"missing": "leave"`); a map opts
  into `"unpublish"` or `"trash"`, scoped per parent. The opt-in actions keep the missing phase's safety nets: a map's
  step is skipped when no parent read listed any of its children, and a per-map `maxPercent` (25 by default) leaves
  them all alone, warns and pauses a schedule past the limit. The step needs no `rules.owner` (the map's link to the
  parent scopes it) and runs at the end of the job, so moves inside one feed settle first. Reason: the Pro
  integrations design's call 8 says nothing upstream deletes anything by default, and nested arrays are often capped
  (the first N items) or windowed (upcoming sessions only), so a parent's array isn't always its whole list. This
  replaces the generic gaps design's "children that leave the feed are trashed".
- **D24 A child's failure is its own (Task 39, 2026-12-22).** A child has its own row and status; a failed child fails
  only its row, and counts in the job's `failed`, so notifications and "only when something went wrong" summaries see
  it, but never in the missing phase's guards, which count parent records only. Retrying it re-reads its parent and
  re-writes only the retried rows; a parent's children resume where a batch stopped. A parent that fails writes no children; too many children, or an array that
  isn't one, fails the parent. Reason: the parent's write and its other children are valid on their own, and failing a
  created parent's row would contradict its entry existing.
- **D25 Children follow the parent's write mode (Task 39, 2026-12-22).** A child follows `rules.mode`,
  `rules.protectEdited` and the job option `publish`; `rules.updateFields` names the parent's mappings only, and a child
  map takes no `rules`, terms, bylines or dates in v1. Reason: one template, one write policy, and the smallest key set
  both platforms need for sessions, variants and rooms. Each can be added later as an optional key.
- **D26 A parent's removal cascades, never harder than the parent's (Task 39, 2026-12-22; review I1).** When the
  missing phase trashes or unpublishes a parent, its children get the milder of the parent's action and their map's
  `missing` (`"leave"` < `"unpublish"` < `"trash"`), so the default `"leave"` cascades nothing and an unpublished
  parent never trashes its children. A cascaded child that comes back is published again. Reason: a session of a
  course that left the site would otherwise stay published, linking to an entry in the Trash, but the action the user
  chose for parents must not be raised for their children. Rollback undoes both.
- **D27 The WordPress parent link (Task 39, 2026-12-22).** On WordPress `parent` is `post_parent`, a meta key, an ACF
  field or a registered prefix, and it holds the parent post's ID as a single `int`, not a list. Reason: WooCommerce
  variations link to their product through `post_parent`, and a single ID is what a meta query and an ACF post object
  field read. Children are posts only, because WordPress's missing entries apply to posts only (section 3). Section 3's
  same-type lookup and hierarchy rule don't apply to the link: it is the ID of the parent the job wrote or matched.

## 10. API paging (`source.paging`)

An optional key of `source`. It makes a URL source that returns one page at a time stage one file. It is valid when
`source.format` is `"json"` or `"jsonl"` and the source is a URL. It has no effect on uploads and connector sources
(`docs/shared/connectors.md`): they never page, and a template that has it still imports. Without `paging` a URL
source is fetched once, as before.

`paging` is an object with a `kind` and the keys that kind needs.

| `kind` | Keys | The next request |
| --- | --- | --- |
| `link` | none | The target of the first `rel="next"` entry of the page's `Link` header(s). |
| `next` | `path` | The string at `path` in the page's document (a path as in `from`, for example `meta.next`). |
| `page` | `param`, `start` | The source URL with `param` set to the page number. The first request uses `start` (an integer from 0, default 1) and each next one adds 1. |
| `offset` | `param`, `size`, `sizeParam` | The source URL with `param` set to the offset and `sizeParam` set to `size` (an integer from 1 to 10,000). The first request uses offset 0 and each next one adds the number of records the page returned, not `size`, so an API that returns fewer than `size` a page skips none. |

`start` and `sizeParam` are optional. `size` is the page size requested, and is sent only as `sizeParam`: without
`sizeParam` no size parameter is sent and `size` has no effect. The `offset` kind stops on an empty page (rule 1 below).

`maxPages` is an integer from 1 to 1,000, default 100, valid for every kind.

**Problems.** Each is a template problem at the path shown, with the code the platform uses for a malformed template
(`INVALID_TEMPLATE` on EmDash):

- `source.paging`: `format` isn't `json` or `jsonl`, or the value isn't an object.
- `source.paging.kind`: missing or not one of the four, or `next` with `format` `jsonl` (a next URL is read from a JSON
  document, and JSON Lines has none).
- `source.paging.<key>`: a missing required key, a value of the wrong type or out of range, or any other key (for
  example `path` on a `page` kind, at `source.paging.path`; one problem per unknown key, reported along with any
  other problem). `param` and `sizeParam` must differ (a problem at `source.paging.sizeParam`).
- `source.paging.maxPages`: not an integer from 1 to 1,000.

**Requests.** Every page request, the first included, sends the source's credential header and custom headers, and
follows the fetcher's rules for redirects and timeouts. The `page` and `offset` kinds build the URL from the source
URL: the parameter replaces every existing occurrence of that name in the query, or is appended when there is none;
the other parameters, their order and the fragment are kept; values are percent-encoded as
`application/x-www-form-urlencoded`. `sizeParam` is set on every request, the first included.

**Reading the next request.**

- `link`: `rel` is matched case-insensitively as one token in a space-separated list (`rel="next last"` counts), across
  all `Link` headers in order; the first entry with the `next` token wins, and its target is the text between `<` and
  `>`. No such entry means there is no next request.
- `next`: `null`, a missing value or an empty string means there is no next request. Any other value that isn't a
  string fails the fetch with `INVALID_SOURCE`, as does a next URL that isn't a valid URL (from `path` or `Link`).
- A relative next URL is resolved against the URL requested for that page, as RFC 3986 section 5 describes.
- A next URL (from `Link` or `path`) equal to a URL already requested in the same fetch, compared after resolving and
  without the fragment, fails the fetch with `INVALID_SOURCE` before it is requested again: the feed would never end.
  Rules 1 and 2 below come first, so an empty page stops the fetch whatever its next URL; otherwise the repeat is
  checked before the next request, the one rule 3 makes included.
- `page` and `offset` always have a next request.

**Stop rules and `maxPages`.** A page is empty when it has no records: no entries at `source.records` for `json`, no
non-blank lines for `jsonl`. An empty page is never counted and adds nothing. After each page, in this order:

1. If the page is empty, the fetch stops and succeeds.
2. If there is no next request (`link` and `next` only), the fetch stops and succeeds.
3. If `maxPages` pages with records have been fetched, the fetch makes one more request. If that page has records,
   the fetch fails with `TOO_MANY_PAGES` and stages nothing. If it is empty, rule 1 applies and the fetch succeeds.
   The extra request counts toward the size limit and the 120 s total.

So a feed of exactly `maxPages` pages succeeds, and `maxPages` caps the pages that return records.

**Merged staged file.** One file is staged, so everything after the fetch (readers, filters, the missing-entries
phase) sees one source.

- `json`: page 1's document with the array at `source.records` replaced by every page's records in order. With no
  `source.records`, the document is the array: the merged file is one array of every page's records. Page content
  that can't be read as the template says fails the fetch with `INVALID_SOURCE`, the code an unreadable source has
  without paging (EmDash pauses a schedule on it; `FETCH_FAILED` is kept for transport failures): invalid JSON on any
  page, a missing or non-array value at `source.records` on page 1, and on a later page a value that is neither an
  array, `null` nor missing. On a later page a missing or `null` value ends the feed like an empty page. A byte order
  mark at the start of a page is dropped before parsing. Keys of page 2 and later outside the records array are
  discarded. Page 1's other keys keep their order and values, an empty object `{}` staying an object. The merged file is written as compact JSON (`JSON.stringify` on EmDash;
  `wp_json_encode` with `JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE` on WordPress), so equal content gives the same
  SHA-256.
- `jsonl`: `source.records` doesn't apply. A line is the bytes between two LFs (or the page's start or end). A line of
  only spaces, tabs and CRs is blank and dropped. Every other line is kept byte for byte, a CR before its LF included,
  and ended by an LF, so a last line without a newline gets one before the next page is appended. A byte order mark
  at the start of each page is dropped. The merged file is the pages' kept lines in order.

**Same origin.** Every next URL, from a `Link` header or from `path`, must have the source URL's origin. The origin is
scheme (case-insensitive), host (case-insensitive, internationalised names as ASCII) and port, with the scheme's
default port filled in (`https://a` equals `https://a:443`). It differs when any part differs, `http` against `https`
included. The comparison is against the source URL's origin, not the origin a redirect ended on. The `page` and
`offset` kinds only change the query string, so they always stay on the origin.

**Failure.** Any failure on any page (an HTTP error, invalid JSON, a size or time limit, or the codes below) fails the
whole fetch and stages nothing. A platform that holds the pages in memory may cap them lower than the size limit, with
`TOO_LARGE`: EmDash on Workers caps all pages together at the smaller of the size limit and 32 MiB, and each page at
8 MiB.

| Code | When |
| --- | --- |
| `PAGING_OTHER_HOST` | A next URL has another origin than the source URL. The fetch fails before the request is made, so no credential goes there. |
| `TOO_MANY_PAGES` | `maxPages` pages with records were fetched and the next page also has records. It fails the fetch like `TOO_LARGE`, and appears where the other fetch errors do. A missing-entries phase never runs on a partial feed. |
| `INVALID_SOURCE` | A page's content can't be read as the template says, or a next URL repeats one already requested (see "Reading the next request" and "Merged staged file"). |

A missing-entries phase never runs on a partial feed: a job whose template has `paging` and `rules.missing`, run on a
file that is a URL source's fetch made without that paging (page 1 only, or other paging, format or records path), is
refused. EmDash refuses it with `PARTIAL_FEED` (HTTP 409).

The job options `reuseStaged` and `onlyKey` (both platforms, as written) meet this rule as follows. A job with
`reuseStaged: true` reads the source's latest staged file without fetching, so it is a whole feed only when that file
was fetched with the template's paging, format and records path; otherwise it is refused as above when it would run the
missing-entries phase. A job with `onlyKey` never runs that phase (one record is never the whole feed), so it is never
refused for a partial feed, and a staged page 1 serves it when the key is there (else the job ends with
`KEY_NOT_FOUND`). `reuseStaged` makes dry runs only: the real run names its completed dry run (`dryRunOf`) and imports
that dry run's own file with its missing-entries limit, so it passed this rule when the dry run was created.

Examples, one per kind:

```json
{ "source": { "format": "json", "records": "items", "paging": { "kind": "link" } } }
```

```json
{ "source": { "format": "json", "records": "data", "paging": { "kind": "next", "path": "meta.next", "maxPages": 50 } } }
```

```json
{ "source": { "format": "json", "records": "results", "paging": { "kind": "page", "param": "page", "start": 1 } } }
```

```json
{
  "source": {
    "format": "json",
    "records": "products",
    "paging": { "kind": "offset", "param": "skip", "size": 100, "sizeParam": "limit" }
  }
}
```

## 11. The published date (`publishedAt`)

An optional top-level key, the same on both platforms. It sets the date an entry was first published: EmDash's
`publishedAt`, WordPress's `post_date_gmt` and `post_date`. An import that moves content from another site uses it to
keep each entry's original date, which themes show and sort by, feeds carry and dated permalinks use. It doesn't
decide whether an entry is published or when: the job option `publish` (and on WordPress a mapped `post_status`)
decides that as before, and `publishAt` schedules (section 11.3).

```json
{ "publishedAt": { "from": "date_gmt" } }
```

```json
{ "publishedAt": { "from": "pubDate", "format": "EEE, dd MMM yyyy HH:mm:ss ZZZ" } }
```

```json
{ "publishedAt": { "from": "post_date_gmt", "format": "yyyy-MM-dd HH:mm:ss", "tz": "UTC" } }
```

| Key | Required | What it holds |
| --- | --- | --- |
| `from` or `expr` | exactly one | Where the value is read, as for any value. |
| `format` | no | As `publishAt.format`: a Luxon format, `"unix"`, `"unixMs"` or `"rfc2822"` (section 12.1); ISO 8601 when absent. WordPress refuses the tokens it doesn't implement (section 5) with `unsupported_date_format` at `publishedAt.format`. |
| `tz` | no | As `publishAt.tz`: an IANA timezone or `"site"`, `"UTC"` when absent. `"site"` is the site the import writes to, not the source's. |

Any other key is refused. These are `publishAt`'s keys, so the two are validated alike.

**For WordPress sources** (REST API, database export, WXR), map the UTC column: `date_gmt` (REST, ISO 8601 without
an offset, so the default UTC reads it right) or `post_date_gmt` (database, WXR, `"format": "yyyy-MM-dd HH:mm:ss"`).
Map the local `date` or `post_date` only with `tz` set to the source site's own IANA timezone: `"site"` is this site,
so it is right only when both sites share a timezone. Leave `publishedAt` empty for drafts (section 11.3).

### 11.1 Reading the value

The value is read and converted exactly as `publishAt` is: as a `date` mapping into a `datetime` field, which gives a
UTC instant. A value with an offset or `Z` keeps it. A value without one (`2024-03-01T09:30:00`, as WordPress's REST
API writes `date_gmt`) is read in `tz`; a date-only value (`2024-03-01`) is midnight in `tz`. A local time the clocks
skip fails and one that happens twice takes the earlier, as for `date`. Then, in this order:

- **Empty** (a missing path, `null`, blank text, an expression that gives nothing, or text that, trimmed, is one of
  WordPress's zero dates `0000-00-00 00:00:00`, `0000-00-00T00:00:00` and `0000-00-00`, whatever the `format`): the
  date isn't written. A new entry gets the platform's own date (the time it is first published) and an existing one
  keeps its date. It is not an error. The zero dates are WordPress's "no date yet" for a draft.
- **Not a date**: text the format can't read (`2024-03-01 09:30:00` is not ISO 8601; read it with
  `"format": "yyyy-MM-dd HH:mm:ss"`), an impossible date (`2024-02-30`), a number without `"unix"` or `"unixMs"`, a
  boolean, a year outside 0000 to 9999: `invalid_date`.
- **An object or an array**: `not_scalar`.
- **Whole seconds.** The instant is truncated to its whole second, toward the past (`09:30:00.250Z` is
  `09:30:00.000Z`, Unix `-1.5` is `23:59:58.000Z` the day before). Every rule below, the comparison of section 11.4
  and the fingerprint of `protectEdited` use the truncated instant. WordPress stores whole seconds.
- **Before the year 1000** (earlier than `1000-01-01T00:00:00.000Z`): `invalid_date`. WordPress keeps the date in a
  MySQL `DATETIME`, whose range starts there. Go's and .NET's zero time, `0001-01-01T00:00:00Z`, which some JSON APIs
  send for an unset date, fails here; empty it with an expression, such as
  `"expr": "created = '0001-01-01T00:00:00Z' ? null : created"`.
- **In the future**: the truncated date is 60 seconds or more after the moment the record is processed, also
  truncated to its whole second: `published_in_future`. This is WordPress's own comparison, so a date less than 60
  seconds ahead is written as it is, for clocks that differ a little, and WordPress publishes such a post rather than
  schedule it. A future date is `publishAt`'s job (section 11.3).

Each failure is the record's error for the field `publishedAt`, as for any value: the record fails, nothing of it is
written, and the next record goes on. The future rule compares instants, so a local time ahead of UTC is judged by
the instant it names.

**No timezone, said once.** When the template's `publishedAt` sets no `tz` and a date was read from a value
that names no timezone (ISO 8601 text with no `Z` or offset after its time, a date-only value, or text read with a
`format` that has no unquoted `Z` or `z` token; Unix times name an instant), the job gets the warning
`published_date_no_timezone` once. Job warnings are plain strings on both platforms: `published_date_no_timezone` is
the warning's name in this contract, kept as a constant in each plugin, and the job carries exactly this text, byte
for byte: "Some publishedAt values had no timezone and were read as UTC. Set publishedAt.tz to the source's timezone,
or to UTC if that is right." It counts when the date is read, whether or not the record
writes it (an unchanged record, one `publishAt` schedules, one that fails the future rule or another value). The
dates are written as read. An explicit `tz`, `"UTC"` included, means the template chose, and there is no warning. A
dry run shows the same warning.

`docs/shared/fixtures/published-at-cases.json` pins the whole reading for both platforms, the `noTimezone` mark
included. Its cases have no `publishAt`.

### 11.2 Template problems

Each is a template problem with the code the platform uses for a malformed template (`INVALID_TEMPLATE` on EmDash):

- On WordPress, `publishedAt` with `post_date` mapped in `fields`, at the path `publishedAt` ("A template with
  publishedAt can't also map post_date"), and `publishedAt` with a `target.entity` other than `"post"`, at the path
  `publishedAt` ("publishedAt applies only to a post target").
- Both `from` and `expr`, or neither, at `publishedAt`; another key, at `publishedAt` with `Unrecognized key:
  "<key>"` (as a strict object reports it, and as for `publishAt`); a `format` or `tz` that
  isn't valid, at `publishedAt.format` or `publishedAt.tz`; a `format` token WordPress doesn't implement, on WordPress,
  with `unsupported_date_format` at `publishedAt.format`.
- `"tz": "site"` when the site's timezone isn't a valid IANA timezone refuses the job, as for `publishAt`.

`publishedAt` needs no job option: unlike `publishAt`, it is valid with `publish: false`. A template may set both
`publishAt` and `publishedAt` (section 11.3).

### 11.3 Status and schedules

- **Published.** A record the job publishes is published with the date.
- **Draft.** A record written as a draft (`publish: false`, or on WordPress a mapped `post_status` such as `draft`)
  keeps the date, and publishing it later keeps it too: EmDash keeps an entry's `publishedAt` when it is published,
  and WordPress keeps a draft's date written with `edit_date`. On WordPress a mapped `post_status` of `future` with a
  past date is published, as WordPress resolves it. In an EmDash collection with revisions, an update that leaves new
  content waiting in a draft changes the live entry's date at once: the date is the entry's, not the draft's.
- **Source drafts have no published date.** This is for content the source did publish and the job stages as drafts.
  A draft in the source has no published date, and WordPress's REST API fills its `date_gmt` with its last save, which
  would be kept when the draft is published later. Leave `publishedAt` empty for drafts, for example
  `"expr": "status in ['publish', 'private'] ? date_gmt : null"`, or leave the key out of a drafts-only template.
- **With `publishAt`.** A template may set both. A record that `publishAt` schedules (a future time, by each
  platform's own `publishAt` rule) is scheduled as without `publishedAt`, and its `publishedAt` is neither checked
  against the future rule nor written: on WordPress the schedule is the post's date, and EmDash dates an entry that
  has no date yet with its scheduled time when it publishes it (one that already has a date keeps it). Any other
  record (an empty or past `publishAt` time) is published now and dated by `publishedAt`; an empty `publishedAt`
  leaves the date to `publishAt`'s own rule, which differs by platform: WordPress dates the post with the past
  `publishAt` time, EmDash with the time it publishes an entry that has no date (D15). So one template migrates
  scheduled and published posts alike: `"publishAt": { "from": "date_gmt" }` with
  `"publishedAt": { "from": "date_gmt" }`. `publishedAt`'s other failures (`invalid_date`, `not_scalar`) still fail
  the record.
- **Scheduled entries.** An existing entry that is scheduled and has never been published (EmDash's status
  `scheduled`, WordPress's `future`) keeps its date when the record leaves it scheduled, because on WordPress that date
  is its schedule. The record writes the rest and, when its date differs from the entry's (compared as in section
  11.4), gets the warning `published_date_scheduled` ("The entry is scheduled, so its date was left as it is"); the
  same date, or an empty one, warns of nothing. A record that publishes the entry, or schedules it again through
  `publishAt`, follows the rules above. An EmDash entry that is published and has scheduled changes isn't scheduled in
  this sense: its date is written.
- **After the import.** When an editor schedules a draft the import dated, the platforms differ: EmDash publishes it
  with the imported date (its scheduler uses the scheduled time only for an entry with no date), and WordPress makes
  the schedule the post's date. The import can't change this. At the next run, a `publishedAt` the feed didn't change
  leaves the editor's schedule alone on both. A time the template schedules with is another matter: on WordPress a
  `publishAt` or `post_date` mapping writes the feed's time over an editor's schedule at the next run, as any mapping
  does, unless `rules.protectEdited` keeps it, and a time that has passed publishes the post. When the feed changes
  `publishedAt` on a post an editor scheduled, the platforms differ again. On WordPress the post's date is its
  schedule, so a record that publishes the post (the job option `publish`, or a mapped `publish`) writes the feed's
  date, which publishes the post when that date has passed, unless `rules.protectEdited` keeps the editor's date
  (`field_edited`), and the schedule with it; a record that leaves the post scheduled keeps its date, as above. EmDash
  keeps its schedule apart from the published date.

### 11.4 Create, update and the record rules

A new entry gets the date. An update writes it when it differs from the stored date, compared as whole seconds (the
truncated instant against the stored one, truncated the same way); the same second is no change, so it never makes an
otherwise unchanged record an `update`. A dry run shows the change as `publishedAt`, before and after as UTC instants
(`before` is `null` for an entry with no date).

The record rules treat `publishedAt` as one more mapping name, like `slug`:

- `rules.updateFields` may list `publishedAt`. When it lists other names and not this one, an update leaves the date
  alone; a new entry still gets it.
- `rules.protectEdited` keeps a date changed outside the import since the import last wrote it, with the warning
  `field_edited` for `publishedAt`. The fingerprint is of the truncated instant.
- `mode: "create"` writes the date only on new entries, as every other mapping; `mode: "update"` only on existing
  ones.

### 11.5 Rollback

A rollback restores the date each entry had before the job: the stored instant, or no date (EmDash's `null`) for an
entry that had none. On WordPress `post_date` and `post_date_gmt` are both restored as they were. An entry the job
created is removed as before, its date with it. A rollback plan names the change `publishedAt` on both platforms, as
the dry run does.

### 11.6 On each platform

- **EmDash** writes the date with EmDash core's own `publishedAt` (EmDash 1.6.0): on the create call for a new entry
  that stays a draft, on the publish call when the record publishes, and on the update call for an existing entry that
  stays a draft. A rollback restores it with the update call. Core keeps the date on later publishes
  (<https://docs.emdashcms.com/reference/content-lifecycle/>: "set on first publish; preserved on later publishes
  unless an authorized caller overrides it"); create and update take it as a datetime override (`contentCreateBody`,
  `handleContentUpdate`).
- **WordPress** writes `post_date_gmt` from the instant, `post_date` from it in the site's timezone
  (`get_date_from_gmt()`), and `edit_date`, as a `date` mapping into `post_date` does today. A mapped `post_date` keeps
  WordPress's own meaning (a future date schedules the post) and is not carried to EmDash (section 6); `publishedAt` is
  the portable form.

## 12. Wave 1 additions

Two additions for the Wave 1 integrations of Flux Importer Pro (design appendix
`docs/superpowers/specs/2026-12-22-pro-integrations-wave-1-design.md` §4.1): a date format RSS feeds need, and the
attachment objects the API connectors write (`docs/shared/connectors.md` §3.3). Both are generic: free imports use
them too. Section 5 gives their first release. Section 12.2 ends with Wave 3's expiring links and their refresh;
section 12.3 adds Wave 7's attachments that need the source's credentials.

### 12.1 The date format `"rfc2822"`

`format` takes a third named value next to `"unix"` and `"unixMs"`: `"rfc2822"`, wherever it takes a Luxon format: a
`date` mapping's `format`, `publishAt.format` and `publishedAt.format` (not `output`). RSS 2.0 dates (`pubDate`) are
RFC 822 dates as RFC 5322 §3.3 updates them, and real feeds write them with `GMT`, `UT`, the US zone names, one-digit
days, no weekday, or a weekday that doesn't match the date. A Luxon token format can't read all of these, so the
format is defined here, and neither platform depends on one library's parser (on WordPress, not `DATE_RFC2822`, which
refuses `EST`, a missing weekday and two-digit years). It reads text as follows:

1. Comments in parentheses are replaced by a space, runs of whitespace (space, tab, CR, LF) become one space, and the
   text is trimmed of those four characters only (not other Unicode whitespace). A comment runs from `(` to its matching `)`, and comments nest (`(a (b) c)` is one comment); an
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
     (RFC 5322 §4.3 offsets: `-0500`, `-0400`, `-0600`, `-0500`, `-0700`, `-0600`, `-0800`, `-0700`; any case).
     `-0000` is UTC. A numeric zone is `hh` 00 to 23 and `mm` 00 to 59, and `HH` and `mm` of the time are two digits.
3. A text without `zone` is read in `tz` and counts as "named no timezone" for `published_date_no_timezone`
   (section 11.1). Any other text, an impossible date (`31 Feb`) or a time past `23:59:59` is `invalid_date`. A
   number is `invalid_date`, as for any `format` but `"unix"` and `"unixMs"`.

Errors, whole-second truncation, the future rule and the year range work as for any `publishedAt` or `date` value.
`value-cases.json` pins the reading with `date` cases using `"format": "rfc2822"` (each zone form, a one-digit day, no
day-name, a wrong day-name, no space after the comma, a zone without its space, two-digit years `49` and `50`, a
comment, a nested comment, an unmatched `(`, extra spaces, no zone with `tz`, `31 Feb`, `24:00`, an ISO string, a
number, `null`), and `published-at-cases.json` with four cases (`GMT`, `+0200`, no zone, no
zone with `tz: "UTC"`) and their `noTimezone` mark.

`"rfc2822"` is a named format, not Luxon tokens, so WordPress's token check (section 5) doesn't apply to it.

### 12.2 Attachment objects in `image` and `file`

Until this release an `image` or `file` mapping takes text only, and an object or a list fails `not_scalar`. From this
release:

- They take text (unchanged), an **attachment** (an object with a string `url` and a string `id` of 1 to 200
  characters; `filename`, `type` and `size` optional; other keys ignored), or a list whose first item is an attachment.
  The `id`'s length counts Unicode code points (PHP `mb_strlen`, not `strlen`; in JavaScript `[...id].length`, not
  `.length`), so 200 emoji are 200 characters. An optional key of the wrong type (a `filename` that isn't a string, a
  `size` that isn't a number, a `type` that isn't a string) is ignored as if absent; it doesn't refuse the attachment.
  A blank `filename` counts as unset.
  The rest of the list is ignored; an `expr` such as `Photos[1]` picks another item. An empty list is empty. Any other
  object or list still fails `not_scalar`, so records that failed before fail the same way unless their value is an
  attachment.
- `url` is checked and normalised as a media URL is today (`invalid_media_url`). A blank `url` (empty or only spaces)
  fails `invalid_media_url`: unlike blank text, it isn't empty, because the attachment says there is a file.
- **Identity.** With an attachment, the media map is keyed by its `id`: on EmDash `a` plus the SHA-256 of `id` in hex
  (URL keys are `u` plus the SHA-256 of the URL, so they can't collide); on WordPress the same string in the
  attachment's meta `_flux_importer_media_key`. A hit reuses the media item without downloading, even when `url` has
  changed since. A miss downloads `url`. `refresh: true` downloads again, as for a URL.
- The file name comes from `filename` when it is set, and otherwise from the URL as today. The type rules apply to the
  downloaded file as today.
- A download refused with `403`, `404` or `410` adds to its message: "The attachment link may have expired: fetch the
  source again."
- Portable Text images and `alt` don't change.

Airtable's attachment URLs expire two hours after the API returns them, and every fetch returns new ones; keyed by
`id`, a re-run reuses the media item instead of downloading a duplicate.

`media-cases.json` pins it: one mapping value each, with the media request it gives (`url`, `key`), empty, or the
error code. The cases: text; an attachment; a list of two attachments; an empty list; a list of strings; an object
without `id`; an `id` of 201 characters; an attachment with an `ftp:` URL; `null`; a number; an attachment with a
blank `url`; an `id` of 200 emoji; an attachment whose `filename`, `size` and `type` have the wrong types.

**Wave 3: expiring links and refresh** (design appendix
`docs/superpowers/specs/2026-12-22-pro-integrations-wave-3-design.md` §3.4). Notion's own file URLs are "valid for 1
hour", and the docs say not to cache them but to fetch the file object again for a working link
(<https://developers.notion.com/reference/file-object>). Keyed by `id`, a known file is never downloaded again; a new
file still has to be downloaded in the run, and a run can start more than an hour after its fetch (a real run made
from an older dry run, or a long run whose later batches start after the hour). So:

- **Attachment keys.** An attachment may also have `expiresAt` (a string, ISO 8601: when `url` stops working) and
  `refresh` (a string of 1 to 500 characters: an opaque reference that the source's provider can turn into a fresh
  URL; the core never reads it). A `refresh` that isn't a string of 1 to 500 characters fails `not_scalar`, as a bad
  `id` does; `"refresh": null` counts as absent. An `expiresAt` that isn't a string holding an ISO 8601 date and time
  with `Z` or an offset (`2026-12-01T13:00:00.000Z`) is ignored, as if absent: no early refresh, and the refresh after
  a refused download still applies. An attachment without them behaves as above.
- **Images inside HTML** (a `portableText` mapping with `format: "html"` on EmDash; the same mapping on WordPress,
  which writes HTML) may carry the same data as attributes on `<img>`: `data-flux-attachment-id` (required for the
  rest to count, 1 to 200 characters), `data-flux-attachment-ref` and `data-flux-attachment-expires`. With
  `data-flux-attachment-id`, the image's media identity is the attachment's, as above (EmDash `a` plus the SHA-256 of
  the id; WordPress `_flux_importer_media_key`), not its URL. The three attributes are removed from what is stored:
  EmDash's Portable Text doesn't keep `<img>` attributes, and WordPress strips them before saving post content.
- **Refresh.** Before downloading an attachment, or an image with an attachment id, that isn't in the media map:
  1. If `expiresAt` is less than 300 s away, or has passed, and `refresh` is set, the core asks for a fresh URL first.
  2. If the download answers `400`, `401`, `403`, `404` or `410`, `refresh` is set, and no refresh was made for this
     attachment in this job, the core asks once, then downloads the fresh URL.
  3. "Asks" means it calls the provider of the job's source: on EmDash `SourceProvider.refreshAttachment?(input: {
     config; secrets; context: ProviderContext; refresh: string; now: () => number }): Promise<{ url: string;
     expiresAt?: string } | null>`; on WordPress the interface `RefreshesAttachments` with `refreshAttachment(array
     $config, array $secrets, string $refresh): ?array{url: string, expiresAt?: string}`. A job without a source (an
     upload), or whose provider doesn't implement it, skips the refresh. `null`, a thrown error or a URL the media
     guard refuses all fall back to the message above: "The attachment link may have expired: fetch the source
     again." Once a refresh was tried, the message follows any of the five statuses; without one, only `403`, `404`
     and `410`, as above.
  4. Refreshes are cached by `refresh` for the job, and capped at 1,000 per job, counted over all its batches
     (steps). Past the cap, the fallback message applies. They count against the batch's time like downloads (EmDash
     `MEDIA_MIN_LEFT_MS`; WordPress's step budget). A refresh that would start past the budget defers the record as a
     download does (`MediaDeferred`).

  The Pro providers check the licence in `refreshAttachment`, as in `fetch`. The fresh URL goes through the media URL
  checks as any `url` does.

`media-cases.json` adds three cases for this, generated with the engine code that produces them: an attachment with
`expiresAt` and `refresh`, giving a request that carries both; one with a 501-character `refresh` (`not_scalar`); and
an HTML `<img>` with `data-flux-attachment-id`, giving the attachment's key and HTML with no `data-flux-*` attribute
left.

### 12.3 Wave 7: attachments that need the source's credentials

Some sources serve their files only to a signed-in client: Akeneo's media files, Drupal's private files, and later
Business Central's pictures and Salesforce's files. Their download URL is known at fetch time and doesn't change; what
they need is an `Authorization` header for one host, valid for about an hour. So a source's provider may supply that
header, once per origin per import batch, through a new optional hook, `downloadHeaders` (`docs/shared/connectors.md`
§3.6). Wave 3's `refreshAttachment` keeps its meaning (a new URL for an expiring link) and its cap; an attachment may
use both: a fresh URL first, then the header for that URL's origin. The rules below are the design appendix's
(`docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` §3.2, §3.4 and §3.5, as amended by the contract's
first review), word for word where they give exact rules.

**The attachment key and the HTML attribute.**

| Where | Name | Type | Rule |
| --- | --- | --- | --- |
| Attachment object | `auth` | the string `"source"` | The file's URL needs the source's credentials. Any other value, or another type, is ignored as if absent (as a bad `expiresAt` is): the download runs without a header and fails on its own if the server refuses it. |
| `<img>` in HTML | `data-flux-attachment-auth` | `source` | The same, for an image that also has `data-flux-attachment-id` (without the id it counts for nothing, as `data-flux-attachment-ref` doesn't). Removed from what is stored, as the other `data-flux-*` attributes are. |

- `auth` doesn't change the media identity (`a` plus the SHA-256 of `id`), so a file already in the media map is reused
  without any request, as today.
- Connectors write `auth` after `refresh`, so the key order is `id`, `url`, `filename`, `type`, `size`, `width`,
  `height`, connector extras, `expiresAt`, `refresh`, `auth` (`connectors.md` §3.3). Each connector section names its
  exact order. No free source writes `auth`.

**Which source is asked.** The hook belongs to the source the job's data comes from: the job's feed source when it has
one, else its source (`feedSourceId ?? sourceId`), exactly as Wave 3's refresher picks it (`batchRefresher`,
`engine/refresh.ts`).

**When the core asks, and how long it keeps the answer.** For each media download in a real run (never a dry run,
which downloads nothing, and never a rollback):

1. The request must be a miss (not in the media map, or a hit with `refresh: true`) and carry `auth: "source"`.
   Anything else downloads as today, with no header.
2. If Wave 3's refresh applies before the download (`expiresAt` close, `refresh` set), the fresh URL comes first.
3. The core takes the URL's origin and asks the job's authoriser for it:
   - the authoriser belongs to the batch (EmDash) or the step (WordPress), like the job's refresher;
   - it answers from its cache when it has a header for that origin whose `expiresAt` is absent or more than 60 s
     away (`HEADER_REUSE_LEAD_MS = 60_000`, `DownloadAuthoriser::REUSE_LEAD_SECONDS = 60`; exactly 60 s asks again).
     A header is used once for the download it was asked for whatever its `expiresAt`; only a reuse checks it. 60 s is
     the token sources' own refresh lead (`OAUTH_TOKEN_SKEW_MS`, `OAuthTokenSource::SKEW_SECONDS`), and a download
     takes at most 30 s;
   - otherwise it calls the provider once, with `fresh: false`, and caches the outcome for the batch, `null` included.
     A thrown error and a malformed answer are both cached as `null`: only the outcome is kept, never the error or its
     message (which could quote a secret). So a provider that keeps failing costs one call per origin per batch, not
     one per file (as Wave 3's `cachedRefresher` caches a thrown error as `null`).
   - **The exceptions: a token source that can't answer now.** The record is deferred (`MediaDeferred`, as a refresh
     that runs out of time defers it), nothing is cached, nothing is downloaded, and the next batch or step asks again,
     when the provider's token source:
     - finds its refresh lock held by another request. It yields at once on both cores: on WordPress
       `OAuthTokenSource::get()` throws `ProviderError::waiting(retryAt)`; on EmDash the authoriser builds its token
       sources with `wait: false`, so `get()` throws at once instead of waiting up to 90 s on the lock;
     - or refuses to start a refresh because its deadline leaves too little time for a token request (EmDash's
       `refreshTooLate`, WordPress's `OAuthTokenSource::checkTimeLeft()`). That error is never cached as `null`.

     Pro connectors let these errors pass through unchanged, and each core tells them apart from the provider's other
     failures by a marker its token source sets (Tasks 6 and 7). A deferral keeps nothing of the error: not its message,
     which may quote a token, in the field, the log or the record.
   - **The token sources' allowance and deadline.** The token sources a header call uses have a shorter token-request
     allowance than a fetch's: a 15 s token request and a 5 s write margin, 20 s in all (`HEADER_TOKEN_ALLOWANCE_MS =
     20_000` on EmDash, `DownloadAuthoriser::TOKEN_ALLOWANCE_SECONDS = 20` on WordPress), so they refuse a refresh only
     with less than 20 s to their deadline, not 40 s, and the token request itself is cut off after 15 s (on WordPress
     by a Flux Importer Pro whose protocol implements `TimeLimitedOAuthProtocol`, `connectors.md` §3.6). They are built
     for each header call, with that call's deadline. The first header call of a batch (step) gets the deadline
     `max(media deadline, now + 20 s + 2 s)`: the 2 s (`HEADER_TOKEN_MARGIN_MS = 2_000` on EmDash,
     `DownloadAuthoriser::TOKEN_MARGIN_SECONDS = 2` on WordPress) cover what the call does before its token source
     checks the threshold (taking the lock, reading the stored credential), so the check still finds 20 s. Later calls
     get the media deadline. Either is capped at the batch's lease deadline, on the wall clock: on EmDash
     `cache.leaseDeadline` (the lease's end less `LEASE_MARGIN_MS`, 10 s), on WordPress the step's stop point (its
     lease's end less `LEASE_MARGIN_SECONDS`, 10 s). So with the default schedule budget (4 s: media deadline 24 s and
     lease end 34 s after the batch starts, so the lease deadline at 24 s too) an expired token is refreshed on the
     batch's first header call; a batch whose lease deadline is less than 20 s away even then defers the record, and a
     later batch tries again. On EmDash the media deadline is on the steady clock, so the first call's wall-clock
     deadline is `min(now() + max(mediaDeadline - monotonic(), HEADER_TOKEN_ALLOWANCE_MS + HEADER_TOKEN_MARGIN_MS),
     cache.leaseDeadline)`; WordPress takes the same from its step clock.
4. A header is well formed when `authorization` is a string of 1 to 8,192 characters, each a visible ASCII character,
   a space or a tab (`^[\x20-\x7E\t]{1,8192}$`), with no space or tab at either end, and `expiresAt`, when present, is
   a string (one that isn't ISO 8601 with `Z` or an offset is ignored, as if absent). Anything else, a CR, LF or NUL
   included, is `null`. So both cores send the same bytes: Node's `Headers` refuses characters above U+00FF and trims
   spaces, and curl sends what it is given.
5. With a header, the download sends it (below, "Sending the header"). Without one (`null`, no hook, a job without a
   source, a URL source), the download runs without a header.
6. **After a `401`** to a download whose final request still carried the header (the final hop's origin equals the
   header's origin):
   - the first time for that origin in this batch, the core asks the provider once more for that origin with `fresh:
     true`, bypassing the cache, and downloads again with the new header. That is the only fresh call an origin gets
     per batch;
   - if the fresh header also gets a `401`, or the fresh call answers `null`, throws, is malformed, or is past the cap
     of step 7, the origin is marked refused for the batch (a `null` fresh answer makes no second download). A refused
     origin counts as a `401` received without a request: this download and every later one to that origin go without
     asking, make no request, and fail `media_http_error` with the credentials sentence of step 8;
   - only then, and only when the attachment also has a `refresh` reference, does Wave 3's refresh-after-a-status run
     (`REFRESH_STATUSES` includes `401`), once per attachment as before, for this download and for a later one that
     fails on the refused origin. The refreshed URL is downloaded once, without a header if it is on a refused origin,
     and asked for as any URL if it isn't. So the order after a `401` is: the fresh header, then the refresh, never the
     refresh first.

   A `401` from a hop on another origin than the header's (the header was dropped on the way) isn't the header's: the
   field fails with the credentials sentence, with no call and no refusal, and Wave 3's refresh-after-a-status runs as
   before. A `401` to a download sent without a header (the hook answered `null` or threw, or there is no hook) is
   never re-asked. A `403` is never re-asked and never refuses the origin: it fails the field with the permission
   sentence of step 8, after Wave 3's refresh-after-a-status when the attachment has a `refresh` reference.
7. **Caps.** At most 50 provider calls per batch (EmDash) or step (WordPress), over all origins, fresh re-asks
   included: `MAX_HEADER_CALLS = 50`. Past it, the authoriser answers `null` without calling. The calls count against
   the batch's time as downloads do: a header call, first or fresh, that would start with less than the minimum media
   time left (`MEDIA_MIN_LEFT_MS`, `MediaImporter::MIN_LEFT_SECONDS`: 5 s), other than for the batch's first download,
   defers the record (`MediaDeferred`) without calling, as a refresh does. They aren't charged to the batch's lookup
   budget (`COST_MEDIA`): a Workers batch holds at most about 10 downloads (`WORKERS_LOOKUP_BUDGET` 600 / `COST_MEDIA`
   60), and the header adds at most one token request and two DNS lookups to them, well inside the 50 subrequests a
   Workers Free invocation allows.
8. **Messages.** A download refused for a request with `auth: "source"` adds one sentence to its message, picked by the
   final failing status (when a Wave 3 refresh was tried, the refreshed URL's status):
   - `401`, and a refused origin: "This file needs the source's credentials: check the source's sign-in, and that Flux
     Importer Pro is active." (the credentials sentence);
   - `403`: "The source doesn't allow this file: check that the source's account can read it, and that Flux Importer
     Pro is active." (the permission sentence);
   - `404` and `410`, and `400` after a Wave 3 refresh: Wave 3's `ATTACHMENT_EXPIRED` sentence ("The attachment link
     may have expired: fetch the source again."), as today.

   Only one sentence is added: the credentials and permission sentences replace `ATTACHMENT_EXPIRED` for that request,
   whose `403` today adds it.

Per-batch caching means one token request per batch for Akeneo. EmDash keeps nothing between batches: a token kept in
the job would be a secret at rest, and batches are seconds long. A batch on Workers spends the token request and its
two DNS lookups from its own subrequest budget, as its downloads do.

**Sending the header.**

- **EmDash.** `MediaFetchOptions` gains `authorization?: string`. The fetcher passes it to `guardedFetch` as the
  `authorization` header with `credentialHeader: "authorization"`, which already deletes it from the first hop to
  another origin and from every hop after (`sources/net.ts`). A redirect back to the first origin doesn't add it again.
- **WordPress.** `Media\MediaFetcher::fetch()` gains `?string $authorization = null`. It sends `Authorization` while the
  hop's origin equals the first URL's, and drops it for good at the first hop to another origin, as `UrlProvider` does
  for a URL source's credential header. The transport (`WpHttpTransport`) doesn't change: it already takes headers, pins
  the address the guard checked, and follows no redirect itself.
- **Unchanged:** the guard on every hop, at most 5 redirects, the 10 s headers deadline and 30 s total, the size limit
  checked on `Content-Length` and while streaming, the conditional `If-None-Match`/`If-Modified-Since` of a `refresh: true`
  hit, the type sniffing, and the media map row (which stores the URL, never a header).
- **Origins compare** as `new URL(url).origin` does: scheme, lower-cased ASCII host, and the port when it isn't the
  scheme's default. `http://pim.example.com` and `https://pim.example.com` are different origins, so a redirect from
  `https` to `http` on the same host drops the header; `https://PIM.example.com:443` is `https://pim.example.com`.
- **The final hop.** Each fetcher tells the caller the origin of the request that got the final status (EmDash's
  `MediaError` and WordPress's `MediaError` gain it beside `status`), so step 6 can tell the header's `401` from
  another origin's.

The header value never reaches a log, an error message, a route answer, the journal, the media map, the run record or
the browser; the sentences of step 8 are fixed text, and the provider's own failures reach the core only as `null`
(`connectors.md` §3.6).

**Fixtures.** `media-cases.json` gains three cases, generated with the engine code that produces them: an attachment
with `auth: "source"`, giving a request that carries `auth: "source"`; an attachment with `auth: true`, giving a
request without `auth`; and an HTML `<img>` with `data-flux-attachment-id` and `data-flux-attachment-auth="source"`,
giving the attachment's key and `auth`, and stored HTML with no `data-flux-*` attribute. The hand-written
`docs/shared/fixtures/download-auth/cases.json` pins the rules above on both cores: each case names the attachments of
one batch, the hook's answers in order (each with the `fresh` it must be asked with), the downloads' responses and,
where time matters, the batch's clock, and expects every request made (URL and the `authorization` sent, or `null`),
the number of hook calls and each field's result with the sentence its message has and the one it must not have (its
`README.md` gives the format and the readings the cases settle).

## 13. Child records (`children`)

An optional top-level key, the same on both platforms. It writes the items of an array inside each record as entries
of their own, linked to the record's entry: the sessions of a course, the variants of a product, the rooms of a hotel.
The record is the **parent**; each item is a **child**. A child map says where the array is, how each item is keyed and
mapped, where it is written and through which field it links to its parent.

`children` is an object of at most 2 **child maps**, keyed by a name: 1 to 63 characters, a lowercase letter then
lowercase letters, digits and `_` (`^[a-z][a-z0-9_]{0,62}$`, the rule of an EmDash field slug). The name labels the
map's children in a job's rows, counts and log, as the collection labels its records.

| Key | Required | What it holds |
| --- | --- | --- |
| `from` or `expr` | exactly one | Where the parent record holds the children, read from the parent record as any value is: a path (`sessions`, in XML `session`) or an expression. |
| `collection` | EmDash | The collection the children are written to. WordPress ignores and keeps it (section 5). |
| `locale` | no | The children's locale on EmDash; the template's `locale` when absent. WordPress ignores and keeps it. |
| `target` | WordPress | The children's target (section 2). Only `{ "entity": "post", "postType": … }`: users and terms can't be children. EmDash checks its shape and ignores it, as at the top level. |
| `key` | yes | The child's import key, a `key` mapping read from the child item (below). |
| `slug` | no | The child's slug, a `slug` mapping read from the child item, as the top-level `slug`. |
| `fields` | yes | The child's field mappings, with the keys and mapping types the top-level `fields` takes on each platform (sections 3 and 5), read from the child item. |
| `parent` | yes | The field of the child that links to its parent, in the platform's own form (below). |
| `missing` | no | What happens to a child that leaves its parent (section 13.4): `"leave"` (the default: nothing), `"unpublish"` or `"trash"`. |
| `maxPercent` | no | With `"unpublish"` or `"trash"` only: the most of the map's children of the parents read that one job may remove, 0 to 100, 25 when absent (section 13.4). |

Any other key is refused, `children` and `taxonomies` included: children have no children of their own, and their
terms, bylines, `publishAt`, `publishedAt`, `translationOf` and `rules` aren't mapped in v1. Child `fields` take every
mapping type, so section 12's `"rfc2822"` dates and attachment objects work in a child as in a record.

**Publishing.** A child is written with the job option `publish` like its parent. In v1 a child of a parent that
`publishAt` schedules is still published at once, so its sessions can be live before the course is.

**Owner.** A child carries no `rules.owner`. Writing a child clears an owner stamp its entry had, as a record of a
template without an owner does (EmDash's link `owner`, WordPress's `_flux_importer_id`), so no template's
`rules.missing` ever acts on a child: only section 13.4 removes children.

**Translations.** Children of a translated parent aren't linked as translations of each other in v1, since
`translationOf` isn't mapped; each child is an entry of its own locale.

A complete EmDash template for courses with their sessions:

```json
{
  "version": 1,
  "source": { "format": "json", "records": "courses" },
  "collection": "courses",
  "locale": "en",
  "key": { "from": "id" },
  "slug": { "from": "title" },
  "fields": {
    "title": { "type": "text", "from": "title" },
    "summary": { "type": "text", "from": "summary" }
  },
  "children": {
    "sessions": {
      "from": "sessions",
      "collection": "sessions",
      "key": { "expr": "$parent.id & '-' & id" },
      "fields": {
        "title": { "type": "text", "expr": "$parent.title & ', ' & starts" },
        "starts_at": { "type": "date", "from": "starts" },
        "seats": { "type": "number", "from": "seats" }
      },
      "parent": "course",
      "missing": "trash"
    }
  },
  "rules": { "mode": "upsert", "owner": "course-feed", "missing": { "action": "unpublish" } }
}
```

with a feed like:

```json
{
  "courses": [
    {
      "id": "C-101",
      "title": "First aid",
      "summary": "A one-day course.",
      "sessions": [
        { "id": "1", "starts": "2027-02-01T09:00:00Z", "seats": 12 },
        { "id": "2", "starts": "2027-03-01T09:00:00Z", "seats": 12 }
      ]
    }
  ]
}
```

The first run creates the course `C-101` and the sessions `C-101-1` and `C-101-2`, each with its `course` field linking
to the course. When a later feed lists session `1` with 8 seats and drops session `2`, the run updates `C-101-1` only
and moves `C-101-2` to the Trash, because the map says `"missing": "trash"`; without it, `C-101-2` would be left as it
is. The `sessions` collection has a reference field `course` that links to `courses`.

On WordPress the same children map takes `"target": { "entity": "post", "postType": "session" }` in place of
`collection`, WordPress field targets in `fields` (`"post_title"`, `"meta:starts_at"`, …) and, for example, `"parent":
"meta:_course_id"`.

The Shopify and WooCommerce sources (`connectors.md` §2.19 and §2.20) write each product's variants or variations as
such an array, and their presets leave the children map to the admin (`connectors.md` D40). On EmDash, a `variants`
collection with a reference field `product` to `products` takes:

```json
{
  "children": {
    "variants": {
      "from": "variants",
      "collection": "variants",
      "key": { "from": "_id" },
      "fields": {
        "title": { "type": "text", "expr": "$parent.title & ', ' & title" },
        "sku": { "type": "text", "from": "sku" },
        "price": { "type": "number", "from": "price" },
        "image": { "type": "image", "from": "image" }
      },
      "parent": "product",
      "missing": "trash"
    }
  }
}
```

Shopify's variant `_id` is a GID, unique in the store, so it keys a child alone. A WooCommerce map reads
`"from": "variations"`, and keys a child by `_id` too (a variation's ID is a post ID, unique on the site); its items
have no `title`, so its title is `$parent.name` joined with the `option` values of `attributes`, and a variation's
price can be `""`, so its `price` is `{ "type": "number", "expr": "price = '' ? null : price" }`, as the preset's. A product with more
than 1,000 variants fails with `too_many_children` (section 13.1).

### 13.1 Reading the children

- **The array.** `from` or `expr` is read from the parent record. A list gives one child per item, in its order. An
  object gives one child: in XML a single repeated element reads as an object, not a list (the Source formats page),
  and a JSONata filter that selects one item gives that item, not a list of one. A missing path, and an expression
  that gives nothing, mean the record says nothing about this map's children: none are read, and the map's children of
  this parent are left as they are (section 13.4). `null` and `[]` mean the parent has no children. Any other value
  (text, a number, a boolean), or a list with an item that isn't an object, fails the parent record with
  `invalid_children`, and nothing of it is written. The message is `Children "<map>" must be a list of objects, not
  <type>` for the value, or `Child <index> of "<map>" is <type>, not an object` for an item, where `<type>` is `text`,
  `a number`, `a boolean`, `null` or `a list` and `<index>` counts from 0.
- **Formats.** `children` is valid for `json`, `jsonl` and `xml` sources. CSV and XLSX records are flat, so a template
  with `children` and `source.format` `csv` or `xlsx` is a template problem at `children`.
- **Paths.** A child's `from` paths read the child item, in the source format's path syntax: `starts` reads the
  item's `starts`, in XML `starts/@tz` an attribute. `source.filter` selects parent records only.
- **Leaving some children out.** A JSONata filter gives nothing when nothing matches, which would read as "says
  nothing" and leave every child in place. Write it so a missing array stays distinct from an empty selection:
  `"expr": "$exists(sessions) ? [sessions[status = 'open']] : sessions"` gives nothing for a missing `sessions`, `[]`
  when it is `null`, empty or has no open session, and the open ones as a list otherwise. A child the expression leaves
  out is not in the feed (section 13.4).
- **Expressions.** Every expression of a child map (the map's own `expr`, and the `expr` of its `key`, `slug` and
  `fields`) has the variable `$parent` bound to the parent record as read from the source, before any mapping. The
  map's own `expr` reads the parent record, so there `$parent` is the same as the input; every other expression reads
  the child item. The expression language and its limits are the template's (each evaluation has its own limits).
  `$parent` anywhere else (the template's own `key`, `slug`, `fields`, dates and `source.filter`) is a template problem
  at that expression's path: "$parent is only available in a child map".
- **Keys.** A child's key is read and checked as a record's key (`missing_key`, `key_too_long`, `not_scalar`). It is
  the child's import key in its collection and locale (EmDash) or post type (WordPress), as a record's key is in the
  template's: one key, one entry, whichever parent lists it. When a feed's child IDs repeat across parents, as session
  numbers often do, build the key with the parent's, as the example does: `"expr": "$parent.id & '-' & id"`. A key
  without the parent's can move an entry from one parent to another across runs (session `1` of a course that dropped
  off, and later session `1` of another course): such a write gets the warning `child_moved` ("Moved from parent
  <old parent key> to <new parent key>").
- **A key repeated in one job.** A child fails with `child_key_repeated` when its key, in its map, was already written
  or claimed by another child of this job: under another parent, or earlier under this one. A parent's own earlier run
  in the same job (a retry or a resume, section 13.3) doesn't count. The message: "Another child in this import has
  the key "<key>"; make child keys unique, for example with $parent". The entry keeps what the other child wrote.
- **Limit.** A parent record lists at most 1,000 children, all its maps together, counted after each map's `from` or
  `expr` (an object counts as 1). More fail the parent record with `too_many_children` before anything of it is
  written: "The record has <n> children; the limit is 1,000".

### 13.2 The parent link

`parent` names the child's field that holds its parent, in the platform's own form, so the re-map step re-maps it as it
re-maps the keys of `fields` (section 6):

- **EmDash.** A reference field of the child collection, bound to a relation, that links to the template's
  `collection`. The child's selection in that field is set to exactly its parent entry, as a `reference` mapping
  replaces a selection. A field that isn't a reference field, isn't bound to a relation (see the reference mapping's
  rule on the EmDash page), or links to another collection is a problem at `children.<name>.parent` when a job is
  created. EmDash keys the link by translation group, as every reference.
- **WordPress.** `post_parent`, `meta:<key>`, `acf:<field>` or a registered `<prefix>:<name>` of the child's target,
  with section 3's rules for that key form's name and storage. It is written the parent post's ID as `int`: one ID,
  not the list a `reference` mapping writes to meta, so a meta query matches it. The value is the ID of the parent the
  job wrote or matched, so section 3's lookups (a `post_parent` of the same post type, `parent_not_found`, a
  `reference` limited to the template's own post type) and its hierarchy rule (`parent_loop`) don't apply to it.
  `post_parent` across post types is what WooCommerce variations use.

The child's `fields` can't also map the `parent` field (a problem at `children.<name>.parent`). The link is one more
mapping of the child for the diff, the fingerprint and `protectEdited` (section 13.3), named by its field.

A child is written only when its parent record wrote or matched its entry: created, updated or unchanged (in a dry run,
planned). When the parent record fails, is locked, is a conflict or is filtered out, its children are not read or
written and get no rows, and the map's children of that parent are left as they are. A child of a parent a dry run
would create links to that new entry; the dry run shows the link without an ID.

### 13.3 Writing, status and counts

- **Order.** A parent's children are written after the parent, map by map in the template's order, each map's children
  in their order in the record.
- **Each child on its own.** A child is created, updated or left unchanged as a record is: it has its own import link,
  fingerprints and journal entry. A changed child updates only that child; an unchanged parent with a changed child
  stays `unchanged`, and the child is `updated`. A child follows the template's `rules.mode` and
  `rules.protectEdited` as a record does (`mode: "update"` never creates a child, and `mode: "create"` never updates
  one). `rules.updateFields` names the parent's mappings only: a child updates every field its map maps.
- **Rows.** Each child has its own row in the job's records, after its parent's, naming its parent and its map, with
  its own status (`created`, `updated`, `unchanged`, `locked`, `conflict`, `failed`, or `planned` in a dry run), its
  changes, warnings and errors. The run log CSV ends with two columns for them, `map` and `parent_key`, empty on a
  record's row (EmDash Task 42; after `warnings`, so a reader of the earlier columns by position is unaffected). A
  child's `record` cell is its parent's record number, and empty on a row of section 13.4's step. A child's errors are its own: a failed child fails only its row, and its parent and
  siblings are written as they would be without it.
- **Counts.** The job counts created, updated and removed children apart from records: `childrenCreated`,
  `childrenUpdated` and `childrenRemoved` (shared names, on both platforms; a dry run counts what it would do). An
  unchanged child counts nowhere. A failed, locked or conflicting child counts in the job's `failed`, `locked` or
  `conflict`, so a run summary "only when something went wrong" and the problems a notification reports include it.
  `minRecords`, and the missing phase's threshold and guards, count parent records only: a child without a readable
  key adds nothing to the count of records without one, and never stops the missing phase (it affects only its own
  parent's step in section 13.4).
- **Resuming.** A parent's children may span several batches (EmDash) or steps (WordPress). A batch or step ends
  between two children, or defers one child for its media (section 12.2), and the next one resumes at the first child
  of that parent not yet written (the deferred one first), in the order above, with the same `$parent` and the same
  parent entry, re-reading the parent record from the staged file. The parent and the children already written are
  not written again and keep their rows, statuses and counts, and their hooks don't fire again. A parent's step in
  section 13.4 runs only after all its children have been processed. A job cancelled, paused or failed in the middle
  of a parent keeps the children written so far, as it keeps records.
- **Retry.** "Retry failed records" re-reads a failed child's parent record, to rebuild `$parent` and find the parent's
  entry, and re-writes only the rows being retried: the failed, locked or conflicting children, or the parent's row
  when the parent itself was the one that failed (then with all its children, which have no rows yet). The parent's
  row and the rows of the children that succeeded keep their status, changes and counts, so a rollback still undoes
  what the job created. The job option `onlyKey` names a parent's key and runs that parent with its children.

The record errors and warnings children add:

| Code | Kind | Row | When |
| --- | --- | --- | --- |
| `invalid_children` | error | parent | The value at the map's `from` or `expr` isn't a list, an object, `null` or nothing, or a list item isn't an object (section 13.1). |
| `too_many_children` | error | parent | The record lists more than 1,000 children, all maps together. |
| `child_key_repeated` | error | child | Another child of the job, in the same map, already had the key (section 13.1). |
| `child_moved` | warning | child | The write links the child's entry to another parent than before. |

### 13.4 Children that leave the feed

Children follow "Missing entries": a child that leaves its parent's array is left as it is, unless its map says
`"missing": "unpublish"` or `"trash"`. Then it is unpublished or moved to the Trash, scoped to that parent:

- **Which children.** The entries the map's children wrote and that are still linked to the parent through the map: the
  import link of each child the map writes names the parent entry and the map. Another write of the entry by anything
  but that map under that parent (another parent through the map, another map, a record of any template) replaces or
  clears that, so an entry an editor created, or another import wrote since, is never the map's.
- **Which parents.** Every parent whose record wrote or matched its entry in this job and read this map's children: not
  for a missing path or an expression that gave nothing (section 13.1), and not when any of this map's children of that
  parent had no readable key (that parent's children are then left as they are, with the job warning "Children of some
  records were left as they are because a child had no key").
- **Which are missing.** A child of such a parent whose key no child of the map had in this job. A child whose key was
  read is in the feed even when it failed, was locked or was a conflict, as a keyed failed record is for the missing
  phase.
- **When.** At the end of the job, with the missing phase, after every record has been read, so a child that moved to
  another parent in the same feed is linked to its new parent first and isn't removed. It runs whenever a real import's
  first pass completes, `rules.missing` or not. It runs on retries and on `onlyKey` runs for the parents they read: a
  deliberate exception to section 10's rule that an `onlyKey` job never runs the missing phase, because each parent's
  array is read whole, so "re-import this record" also removes that parent's departed children. It never runs for
  agent or MCP imports, which never trash or unpublish, or for a rollback. A dry run plans it.
- **An empty map.** When no parent read in the job listed any child of the map, the map's step is skipped, as the
  missing phase skips an empty feed, with the job warning "No record listed any <map>, so none were removed".
- **The threshold.** Before it changes anything, the step counts, for each map, the map's children linked to the
  parents read and how many of them are missing. When more than the map's `maxPercent` (25 by default) are missing, it
  changes none of them: the job completes with a warning that gives the numbers ("12 of the 40 sessions of the records
  read are not in the feed (30%), more than the limit of 25%"), and a schedule pauses itself, as when the missing
  phase's threshold stops it. To accept the removal, raise the map's `maxPercent` and run again (with `force: true` for
  an unchanged URL source, as for the missing phase). A paged fetch of part of a feed (section 10) removes no child of
  a parent it didn't read.
- **Left alone.** A child the step would remove is left as it is, with the code the missing phase gives, when the
  missing phase would leave a record's entry alone: `missing_edited`, `missing_pending`, `missing_not_live` (unpublish),
  `missing_has_translations` (trash), `missing_gone`, or locked.
- **Coming back.** A removed child whose key returns under its parent follows the missing phase's rule for a record:
  an unpublished child is published again by the next run that publishes, and a trashed child is the conflict
  `missing_trashed` until it is restored.
- **With its parent.** When the missing phase trashes or unpublishes a parent (`rules.missing`), the map's children of
  that parent get the milder of the parent's action and the map's `missing`, in the order `"leave"` < `"unpublish"` <
  `"trash"`: an unpublished parent unpublishes children whose map says `"unpublish"` or `"trash"`, and a trashed parent
  gives them the map's own action. With the default `"leave"` the cascade does nothing. A cascaded child whose parent
  comes back and lists it again is published again by the "coming back" rule. Cascaded children follow the same
  leave-alone rules, and the parent's threshold governs them: they don't count toward it or toward the map's.

Every removed child counts in `childrenRemoved` and has its own row, action `trash` or `unpublish`, naming its parent.

### 13.5 Rollback

A rollback undoes each child's change as it undoes a record's, in the same job: a child the job created is removed
as a created entry is, an updated child is restored (its parent link included), and a trashed or unpublished child is
restored or republished. A rollback plan lists children as their own rows, naming their parent, and counts them with
the entries it brings back or removes. Children are undone before the parent they link to when the job created it, and
after it when the job trashed it, so no restored child links to an entry that isn't there. One case remains: a child
the rollback leaves as it is because it was changed since (as it leaves any such entry), whose parent the job created
and the rollback removes, keeps its link to the removed parent, and its row says so.

### 13.6 On each platform

- **EmDash** writes children as entries of their collection, and the parent link through EmDash's relations
  (<https://docs.emdashcms.com/guides/relations/>). The import link of a child is the plugin's link row of its
  collection, locale and key, with the parent entry and the map. Job creation checks the child collection and fields as
  it checks the template's, and the `parent` field (section 13.2).
- **WordPress** writes children as posts of their target's post type. Children fire `record_written` and
  `record_removed` (generic gaps item 5) like records, with `context.parent_id`, the parent post's ID. Job creation
  checks that the post type exists.
- **Attachment refreshes.** Section 12.2's cap of 1,000 refreshes a job applies to records and children together, so
  one parent's children can use it up. That is expected.

**Template problems.** Each is a template problem with the code the platform uses for a malformed template
(`INVALID_TEMPLATE` on EmDash):

- At `children`: not an object, more than 2 maps, or `source.format` `csv` or `xlsx`; on WordPress, a `target.entity`
  other than `"post"` ("children applies only to a post target"), since the link holds a post ID.
- At `children.<name>`: a name outside the rule; both `from` and `expr`, or neither; another key, with
  `Unrecognized key: "<key>"` (as a strict object reports it).
- At `children.<name>.collection`, `children.<name>.locale` or `children.<name>.target`: missing where the platform
  requires it, an invalid value, or the same collection and locale (EmDash) or post type (WordPress) as the template's
  or another map's, so keys never share an import link namespace with another map's or the parent's.
- At `children.<name>.key`, `.slug` and `.fields.<key>`: as at the top level.
- At `children.<name>.parent`: missing, not a valid target on the platform (section 13.2), or also mapped in `fields`.
- At `children.<name>.missing`: not one of `"leave"`, `"unpublish"` and `"trash"`.
- At `children.<name>.maxPercent`: not an integer from 0 to 100, or set when `missing` is absent or `"leave"`
  ("maxPercent needs missing unpublish or trash").
- At any expression outside a child map that uses `$parent` (section 13.1).

### 13.7 Shared cases

`docs/shared/fixtures/children-cases.json` pins section 13 for both platforms. EmDash Task 41 generates it from the
engine, as the other fixtures are; WordPress Task 34 runs the same cases. It covers at least:

- the array: a list, an object, a missing path, `null`, `[]`, and an expression that gives nothing (the filter recipe
  of section 13.1 included: missing, `null`, none open, one open, two open);
- `invalid_children`: text, a number, and a list with a non-object item, with each message;
- 1,000 and 1,001 children across two maps (`too_many_children`);
- a key built with `$parent`, and `$parent` outside a child map (the template problem);
- a key repeated within one parent and across parents (`child_key_repeated`), and a child moved to another parent
  across two runs (`child_moved`);
- the order of rows across two maps;
- the counters for created, updated, unchanged, failed, locked and removed children;
- removal with each `missing` value, the empty-map skip, and the threshold at and past `maxPercent`;
- the cascade for each pair of parent action and map `missing`;
- a retry of a failed child, and a resume in the middle of a parent's children (the rows and counts kept).

## 14. Credential references

Wave 5 (`docs/shared/connectors.md` §10; design appendix `docs/superpowers/specs/2026-12-23-pro-integrations-wave-5-design.md`
§4.4) adds two credential kinds, `oauth2-client` and `oauth2-code`. These rules hold for every kind, and Wave 5 makes
them explicit because an OAuth credential holds tokens as well as a secret:

- **Templates hold no credential.** A template, a template file and a preset never hold a credential's value, fields,
  secret or tokens, nor its name. Credentials belong to a source: on EmDash a source names each one in
  `config.credentials.<field>` (`connectors.md` §2.5), on WordPress in its source settings.
- **A credential travels by name only.** Wherever a source's configuration is carried (a site export and import, a
  source copied to another site, and any later file format that carries sources), its credential names are carried
  unchanged. A name of an `oauth2-client` or `oauth2-code` credential is kept exactly like a `header` or `secret`
  name. Nothing else about the credential goes with it: not its kind, profile or fields, not its `clientSecret`, and
  not its token state, state records or locks.
- **On import**, a name with no credential of that name on the site is kept, and the source fails with
  `CREDENTIAL_MISSING` until one is added. An OAuth credential added under that name starts without tokens: an
  `oauth2-code` credential is connected again on the new site, with that site's own redirect URL
  (`connectors.md` §10.3), and an `oauth2-client` credential fetches its first token at its first use.
- **Without Pro**, a free core imports, keeps and exports a source naming an OAuth credential unchanged, and refuses
  to fetch it with `PRO_REQUIRED` (`connectors.md` §7). Its pickers are Pro routes, which don't exist without Pro.

Section 5's "First release" gives the release from which each platform knows the two kinds.
