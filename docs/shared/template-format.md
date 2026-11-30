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

What this document adds:

| Addition | Where | Section |
| --- | --- | --- |
| `target` | top level | [2](#2-the-target-block) |
| WordPress field targets (`post_title`, `meta:<key>`, `acf:<field>`, …) | keys of `fields` | [3](#3-field-targets-on-wordpress) |
| Mapping type `blocks` | a value in `fields` | [4](#4-the-blocks-mapping-type) |
| Filter operators of the WordPress rewrite as `source.filter` | `source.filter` | [7](#7-filter-operators-from-the-wordpress-rewrite) |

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
- **EmDash** accepts `target`, checks its shape with the rules above, and otherwise ignores it. (Today's
  `templateSchema` is strict and refuses `target`; EmDash needs this change before WordPress-made templates import.)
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

- A missing path, `null` or blank text inserts nothing: the placeholder disappears and the block stays, empty if the
  placeholder was all it held. A placeholder is never left in the saved post.
- Numbers and booleans insert their text, as the `text` mapping converts them. An object or array fails the record with
  `not_scalar`.
- There is no escape for a literal `{{`: every `{{…}}` in the layout is a placeholder.

### Contexts

Replacement happens in the parsed block tree (`parse_blocks()`), in block attributes and in the blocks' HTML, never in
the serialized text. The post is then written with `serialize_blocks()`.

| Where the placeholder is | What is inserted |
| --- | --- |
| Rich text: the text of a block (paragraph, heading, list item, quote, table cell, button label, image caption) | The value as text, HTML-escaped (`&`, `<`, `>`, `"`, `'`). HTML in a value shows as text. |
| A link: `href` in a block's HTML, or the `url` attribute of a button | The value when it is an absolute `http`, `https` or `mailto` URL, escaped as WordPress escapes URLs (`esc_url`). Any other value inserts nothing, with a warning. |
| `alt` of an image | The value as text, trimmed, attribute-escaped, at most 1,000 characters (`alt_too_long`), as an `image` mapping's `alt`. |
| `src` or the `url` attribute of an image block (`core/image`; `core/cover` `url`; `core/media-text` `mediaUrl`) | The value is an image URL. It goes through the media pipeline (download, dedupe by hash, reuse) under the rules of an `image` mapping. The block gets the attachment's ID (`id`, or `mediaId`) and URL, and the `<img>` its `src` and `wp-image-<id>` class. An image that can't be imported leaves the block without an image, with a warning. |
| Anywhere else (other attributes, `className`, block comments) | Nothing is replaced. The placeholder is left as written and the dry run warns about it. |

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
| `"type": "portableText"` | Supported. | Open point (section 8). |

"Ignored and kept" means the key is validated as the EmDash page defines it, has no effect, and is written back
unchanged on save and export.

## 6. Moving a template between platforms

A template exported on one platform and imported on the other keeps everything both platforms have: `source`
(including `filter`), `key`, `slug`, each mapping's `type`, `from` or `expr` and options, `taxonomies`, `publishAt` and
`rules`. The field targets (the keys of `fields`) don't carry over, so the importing wizard asks to re-map each one:

- **EmDash to WordPress:** the wizard asks for `target` and a WordPress target for each field. `collection` and
  `locale` stay in the template, unused.
- **WordPress to EmDash:** the wizard asks for `collection`, `locale` and a collection field for each mapping. A
  `blocks` mapping has no EmDash target yet (a Portable Text layout comes later); the wizard asks to re-map it as another
  type or drop it. `target` stays in the template, ignored.

Taxonomy names, `rules.updateFields` entries and `rules.owner` carry over as written and are checked against the site
when a job is created.

## 7. Filter operators from the WordPress rewrite

The rewrite stores filters in `field_mapping` (`RECREATE_PROMPT.md` §10 and §11; `src/Api/Services/RecordFilter.php`):
a list of `{ "field", "operator", "value" }` rules and `filter_logic`, `"AND"` (the default, and the value for anything
that isn't `"OR"`) or `"OR"`. The migration to this format turns them into one `source.filter` expression. The
expression gives the same result as `RecordFilter` for text and number values; section 7.3 lists where it differs.

### 7.1 Building the expression

- **Path `P`.** The rule's `field` is split on `.`. A segment of digits only, after the first, becomes an index (`[0]`).
  A segment matching `^[A-Za-z_][A-Za-z0-9_]*$` that isn't `and`, `or`, `in`, `true`, `false` or `null` is written as
  it is; any other segment is wrapped in backticks. Segments are joined with `.`. A segment containing a backtick
  can't be written, so the migration drops that rule and reports it. An empty `field` reads no value in
  `RecordFilter`, so the migration runs the rule on `null` with `RecordFilter`'s own operator and writes the result as
  `true` or `false`.
- **Text `S`.** `(P & "")`: the value as text. JSONata's `&` turns a missing value into `""` and a number into its
  text.
- **String literal `"v"`.** The rule's `value` as text, written as a JSON string (`JSON.stringify` in TypeScript,
  `json_encode` with `JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE` in PHP). JSONata reads JSON string escapes.
- **Number literal `N`.** For the comparison operators: when `value` is a JSON number, or a string that is a JSON number
  literal (`^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$`), written as that number. Otherwise the comparison uses
  the string form.
- **Combining.** Each converted rule is wrapped in parentheses and the rules are joined with ` and ` (`"AND"`) or
  ` or ` (`"OR"`). Rules with an unknown operator are dropped, as `RecordFilter` drops them. With no rule left there is
  no `source.filter`. If the template already has a `source.filter`, the two are joined as `(old) and (new)`.

### 7.2 Operator table

| Operator | `source.filter` expression | Notes |
| --- | --- | --- |
| `equals` | `S = "v"` | |
| `not_equals` | `S != "v"` | |
| `contains` | `$contains(S, "v")` | An empty `v` matches every record, as in PHP. |
| `not_contains` | `$not($contains(S, "v"))` | |
| `starts_with` | `$substring(S, 0, $length("v")) = "v"` | |
| `ends_with` | `$substring(S, $length(S) - $length("v")) = "v"` | |
| `greater_than` | number: `$type(P) = "number" ? P > N : ($type(P) = "string" and P != "" ? $number(P) > N : false)`; otherwise `S > "v"` | |
| `less_than` | as `greater_than` with `<` | |
| `greater_or_equal` | as `greater_than` with `>=` | |
| `less_or_equal` | as `greater_than` with `<=` | |
| `is_empty` | `$not($exists(P) and $boolean(P)) or P = "0"` | True for missing, `null`, `""`, `"0"`, `0`, `false`, `[]` and `{}`, as PHP's `empty()`. |
| `is_not_empty` | `$exists(P) and $boolean(P) and P != "0"` | |
| `in_list` | `S in ["a", "b"]` | Each list item as a string literal. A `value` that isn't an array becomes `false`. |
| `not_in_list` | `$not(S in ["a", "b"])` | A `value` that isn't an array becomes `true`. |
| `regex` | No equivalent yet. | Open point (section 8). Until it is decided, the migration converts nothing from an importer that has a `regex` rule: it keeps the old rules and asks the user to rewrite the filter. Dropping the rule would import records it used to filter out. |

Every expression above uses only functions and operators the EmDash expression subset allows; each was compiled and run
with `packages/emdash/src/engine/expressions.ts` on 2026-11-30.

Example. The rewrite's

```json
{
  "filters": [
    { "field": "status", "operator": "equals", "value": "published" },
    { "field": "price.amount", "operator": "greater_than", "value": "10" },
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
    "filter": "((status & \"\") = \"published\") and ($type(price.amount) = \"number\" ? price.amount > 10 : ($type(price.amount) = \"string\" and price.amount != \"\" ? $number(price.amount) > 10 : false)) and ($exists(tags) and $boolean(tags) and tags != \"0\")"
  }
}
```

### 7.3 Where the result differs from `RecordFilter`

- **Text of non-text values.** PHP's `(string)` gives `""` for `null`, `"1"` and `""` for `true` and `false`, and
  `"Array"` for an array. JSONata's `&` gives `"null"`, `"true"`, `"false"` and the array's JSON. A JSONata path
  through an array also maps over its items, where `RecordFilter` reads nothing. Only JSON and XML sources carry such
  values; CSV and XLSX values are text or numbers.
- **A number comparison on text that isn't a number.** PHP compares such values as text. The expression fails the
  record with `filter_error` (JSONata `D3030`), so the problem shows in the run log instead of passing silently.
- **Character counts.** `$length` and `$substring` count characters; PHP's `str_starts_with` and `str_ends_with`
  compare bytes. The results are the same for valid UTF-8.

## 8. Open points

- **`regex`.** Template v1 refuses regular expressions ("Regular expressions are not supported in templates"), because
  a JavaScript regular expression can backtrack for minutes inside one call and the step budget can't stop it. The owner
  picks one: (a) both subsets accept a regular-expression literal as the second argument of `$contains` in
  `source.filter` only, with a length cap and a time limit both platforms can enforce, and `regex` becomes
  `$contains(S, /pattern/flags)`; or (b) `regex` stays unconvertible and the migration keeps asking the user to rewrite
  it. Until then, (b).
- **`portableText` on WordPress.** It converts to Portable Text, which WordPress doesn't store. Proposed: WordPress
  reads the same options and writes HTML (sanitised with `wp_kses_post`) for `"html"`, converted HTML for
  `"markdown"`, and paragraphs for `"text"`. Needs the owner's call before slice 1 ships.
- **Missing entries on WordPress.** The spec's parity slice 8 lists trash, unpublish and delete; template v1's
  `rules.missing.action` has only `"trash"` and `"unpublish"`. Adding `"delete"` needs EmDash to accept it (it would
  otherwise refuse such a template).
- **A page as a layout.** The "Gutenberg block layouts" decision also allows "an existing page" as a layout; the format
  in the same decision names only `pattern`. A page needs its own key (such as `layout.page`), to be added when the
  WordPress slice reaches it.
- **HTML in block placeholders.** Every placeholder is escaped. A value holding HTML (a product description) shows its
  markup as text; a later context (such as a paragraph whose only content is the placeholder, filled with sanitised
  HTML) can be added without breaking this format.
