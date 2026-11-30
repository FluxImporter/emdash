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

The EmDash changes these additions need are listed in [8](#8-required-work).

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
| A core field name | post | `post_title`, `post_content`, `post_excerpt`, `post_status`, `post_date`, `post_author`, `post_parent`, `menu_order` (`post_name` comes from the top-level `slug`) |
| A core field name | user | `user_login`, `user_email`, `user_pass`, `display_name`, `first_name`, `last_name`, `description`, `user_url`, `role` (`user_nicename` comes from the top-level `slug`) |
| A core field name | term | `name`, `description`, `parent` (`slug` comes from the top-level `slug`) |
| `meta:<key>` | all | The post's, user's or term's meta field `<key>`: 1 to 255 characters after `meta:`. |
| `acf:<field>` | all | An Advanced Custom Fields field, by ACF selector (field name or `field_…` key), written with ACF's `update_field()`. Valid only when ACF is active. |
| `<prefix>:<name>` | as registered | A field of another destination registered in the WordPress plugin's destination registry under that prefix (for example WooCommerce). The prefix is 1 to 32 characters of `a-z`, `0-9` and `_`. |

Rules:

- The core field lists are the WordPress rewrite's `CORE_POST_FIELDS`, `CORE_USER_FIELDS` and `CORE_TERM_FIELDS`
  (`RECREATE_PROMPT.md` §8), less the fields the top-level `slug` writes. A bare name that isn't a core field of the
  entity is invalid: meta keys always take the `meta:` prefix.
- `meta`, `acf` and every registered prefix are matched before the colon; the rest of the key is passed to the
  destination unchanged.
- The mapping types keep the conversions the EmDash page gives them (`text`, `number`, `date`, `boolean`, and so on).
  The converted value is what the destination receives.
- `publishAt` writes `post_date` (and the `future` status for a time in the future), so a template with `publishAt`
  can't also map `post_date`.
- `blocks` (section 4) is valid only for `post_content` with `"entity": "post"`.

A complete WordPress template writing core fields, meta and an ACF field:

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
  "publishAt": { "from": "go_live", "tz": "site" },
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
name and attribute as WordPress 6.7 defines them in each block's `block.json` (checked against WordPress 6.7.1):

| Context | Blocks and attributes | What is inserted |
| --- | --- | --- |
| Rich text | `core/paragraph` `content`; `core/heading` `content`; `core/list-item` `content`; `core/quote` `value` and `citation`; `core/pullquote` `value` and `citation`; `core/verse` `content`; `core/preformatted` `content`; `core/code` `content`; `core/details` `summary`; `core/table` `caption` and the `content` of each cell in `head`, `body` and `foot`; `core/button` `text`; `core/image` `caption` | The value as text, HTML-escaped (`&`, `<`, `>`, `"`, `'`). HTML in a value shows as text. |
| Link | `href` of an `<a>` inside the rich text above; `core/button` `url`; `core/image` `href`; `core/media-text` `href` | The value when it is an absolute `http`, `https` or `mailto` URL, escaped as WordPress escapes URLs (`esc_url`). Any other value inserts nothing, with a warning. |
| Alt text | `core/image` `alt`; `core/cover` `alt`; `core/media-text` `mediaAlt` | The value as text, trimmed, attribute-escaped, at most 1,000 characters (`alt_too_long`), as an `image` mapping's `alt`. |
| Image | `core/image` `url` (the `<img>` `src`); `core/cover` `url`; `core/media-text` `mediaUrl` | The value is an image URL. It goes through the media pipeline (download, dedupe by hash, reuse) under the rules of an `image` mapping. The block gets the attachment's ID (`id`, or `mediaId`) and URL, and the `<img>` its `src` and `wp-image-<id>` class. An image that can't be imported leaves the block without an image, with a warning. |

Any other block (including `core/html`, `core/freeform` and third-party blocks) and any other attribute, `className` and
block comment is an unsupported context.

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
| `"type": "portableText"` | Supported. | Open: D2 (section 9). |

"Ignored and kept" means the key is validated as the EmDash page defines it, has no effect, and is written back
unchanged on save and export.

## 6. Moving a template between platforms

A template exported on one platform and imported on the other keeps everything both platforms have: `source`
(including `filter`), `key`, `slug`, each mapping's `type`, `from` or `expr` and options, `taxonomies`, `publishAt` and
`rules`. The field targets (the keys of `fields`) don't carry over, so the importing platform's re-map step asks to
re-map each one:

- **EmDash to WordPress:** the wizard asks for `target` and a WordPress target for each field. `collection` and
  `locale` stay in the template, unused.
- **WordPress to EmDash:** the re-map step asks for `collection`, `locale` and a collection field for each mapping. A
  `blocks` mapping has no EmDash target yet (a Portable Text layout comes later); the step asks to re-map it as
  another type or drop it. `target` stays in the template, ignored. EmDash has no re-map step today; it is required
  work (section 8).

The re-map step rewrites `rules.updateFields` together with the field mappings:

- an entry naming a re-mapped field takes the field's new key;
- an entry naming a dropped mapping is removed; if no entry is left, the step asks which fields to update instead of
  removing `updateFields`, which would widen updates to every field;
- `slug`, `taxonomies.<name>` and `bylines` entries carry over as written.

Taxonomy names and `rules.owner` carry over as written and are checked against the site when a job is created.

## 7. Filter operators from the WordPress rewrite

The rewrite stores filters in `field_mapping` (`RECREATE_PROMPT.md` §10 and §11; `src/Api/Services/RecordFilter.php`):
a list of `{ "field", "operator", "value" }` rules and `filter_logic`, `"AND"` (the default, and the value for anything
that isn't `"OR"`) or `"OR"`. The migration to this format turns them into one `source.filter` expression. It runs
once, in the WordPress plugin (PHP), when the rewrite's columns are converted.

The expression reproduces `RecordFilter`'s result, PHP 8 semantics included, for missing, `null`, blank and padded
values and wherever else the expression language can express it. Section 7.3 lists the cases it can't, and the
migration warns on each rule they can affect.

### 7.1 Building the expression

- **Path `P`.** The rule's `field` is split on `.`. A segment of digits only, after the first, becomes an index (`[0]`).
  A segment matching `^[A-Za-z_][A-Za-z0-9_]*$` that isn't `and`, `or`, `in`, `true`, `false` or `null` is written as
  it is; any other segment is wrapped in backticks. Segments are joined with `.`. A segment containing a backtick
  can't be written, so the migration drops that rule and reports it. An empty `field` reads no value in
  `RecordFilter`, so the migration runs the rule on `null` with `RecordFilter`'s own operator and writes the result as
  `true` or `false`.
- **Text `S`.** The value as PHP's `(string)` gives it: missing and `null` are `""`, `true` is `"1"`, `false` is `""`,
  numbers are their text, and strings are unchanged, padding included:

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
| `is_empty` | `$not($exists(P) and $boolean(P)) or P = "0"` | True for missing, `null`, `""`, `"0"`, `0`, `false`, `[]` and `{}`, as PHP's `empty()`. |
| `is_not_empty` | `$exists(P) and $boolean(P) and P != "0"` | |
| `in_list` | `S in ["a", "b"]` | Each list item as a string literal. A `value` that isn't an array becomes `false`. |
| `not_in_list` | `$not(S in ["a", "b"])` | A `value` that isn't an array becomes `true`. |
| `regex` | No equivalent yet. | Open: D1 (section 9). Until it is decided, the migration converts nothing from an importer that has a `regex` rule: it keeps the old rules and asks the user to rewrite the filter. Dropping the rule would import records it used to filter out. |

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
4. **Floats as text.** PHP and JSONata write very large and very small floats differently (`1.0E+21` against
   `1e+21`), so `S` differs for them. Only JSON sources carry such numbers. Warned on: every rule using `S` (all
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

1. **Accept and ignore `target`.** `templateSchema` accepts an optional `target`, checks its shape (section 2) and
   ignores it.
2. **A re-map step at template import.** Today `templates/import` refuses with `INVALID_FILE` a file without
   `collection` or `locale`, or with WordPress field targets (`meta:` keys, core field names) or `blocks` mappings. It
   instead keeps such a file in a re-map state, where the wizard asks for `collection`, `locale` and a collection field
   for each mapping, re-maps or drops `blocks` mappings, and rewrites `rules.updateFields` (section 6).
3. **Show Relay's error body.** A URL source reports only the HTTP status of a failed response today
   (`sources/fetcher.ts:248-255`). For a response with a JSON body `{ "error": { "code", "message" } }`, it shows the
   `code` and `message` (`docs/shared/connectors.md` §8.7).

## 9. Decisions

Open, for the owner:

- **D1 `regex`.** Template v1 refuses regular expressions ("Regular expressions are not supported in templates"),
  because a JavaScript regular expression can backtrack for minutes inside one call and the step budget can't stop
  it. The owner picks one: (a) both subsets accept a regular-expression literal as the second argument of `$contains`
  in `source.filter` only, with a length cap and a time limit both platforms can enforce, and `regex` becomes
  `$contains(S, /pattern/flags)`; or (b) `regex` stays unconvertible and the migration keeps asking the user to rewrite
  it. Until then, (b).
- **D2 `portableText` on WordPress.** It converts to Portable Text, which WordPress doesn't store. Proposed: WordPress
  reads the same options and writes HTML (sanitised with `wp_kses_post`) for `"html"`, converted HTML for
  `"markdown"`, and paragraphs for `"text"`. Needs the owner's call before slice 1 ships.
- **D3 Missing entries on WordPress.** The spec's parity slice 8 lists trash, unpublish and delete; template v1's
  `rules.missing.action` has only `"trash"` and `"unpublish"`. Adding `"delete"` needs EmDash to accept it (it would
  otherwise refuse such a template).
- **D4 A page as a layout.** The "Gutenberg block layouts" decision also allows "an existing page" as a layout; the
  format in the same decision names only `pattern`. A page needs its own key (such as `layout.page`), to be added when
  the WordPress slice reaches it.
- **D5 HTML in block placeholders.** Every placeholder is escaped. A value holding HTML (a product description) shows
  its markup as text; a later context (such as a paragraph whose only content is the placeholder, filled with
  sanitised HTML) can be added without breaking this format.

Settled:

- **D9 (controller call, accepted as written).** WordPress ignores and keeps `bylines` and `translationOf`, with a
  warning when a job is created (section 5).
- **D10 (settled).** The EmDash import changes are listed in section 8, owned by the EmDash/Pro track plan.
- **D11 (settled).** The filter migration reproduces PHP's results for missing, `null`, blank and padded values where
  the expression language can express it, and warns on each rule a remaining difference can affect (section 7).
