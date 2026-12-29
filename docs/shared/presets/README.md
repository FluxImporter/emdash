# Shared presets

A preset is a Flux Importer Pro mapping for a well-known feed shape: the user picks a source and a preset, and gets a
template already mapped onto their collection (EmDash) or post type (WordPress). Once saved it is an ordinary
template. These files are normative for both platforms (Wave 1 design appendix,
`docs/superpowers/specs/2026-12-22-pro-integrations-wave-1-design.md` §2).

| File | Preset |
| --- | --- |
| `rss.json` | RSS 2.0, RSS 1.0 (RDF) and Atom 1.0 feeds (appendix §5.1). |
| `google-merchant.json` | Google Merchant product feeds in RSS 2.0 or Atom (appendix §5.2). |
| `contentful.json` | Entries read by the Contentful connector (`connectors.md` §2.14; Wave 6 appendix §6.2). |
| `sanity.json` | Documents read by the Sanity connector (`connectors.md` §2.15; Wave 6 appendix §6.2). |
| `strapi.json` | Entries read by the Strapi connector (`connectors.md` §2.16; Wave 6 appendix §6.2). |
| `ghost.json` | Posts and pages read by the Ghost connector (`connectors.md` §2.17; Wave 6 appendix §6.1). |
| `akeneo.json` | Products read by the Akeneo source (`connectors.md` §2.22; Wave 7 appendix §7). One variant, `products`, which `requires` `family` and `categories_labels`. The attribute codes are the PIM's own, so each role reads the usual ones: `name`, else `label`, else `_id` for the title and slug; `description`, else `long_description`, as HTML; `short_description`; `image`, `picture` or `main_image`; `sku`, else `identifier`; and the category labels as categories. `sources` is `akeneo`. No children. |
| `odoo.json` | Products, blog posts and events read by the Odoo connector (`connectors.md` §2.21; Wave 7 appendix §7). Three variants: `products`, which `requires` `list_price` and `variants`; `blog-posts` (`blog_id`, `content`); and `events` (`date_begin`, `date_end`). It sets `sources` to `odoo`. `shopify.json` has no `sources`, so it is offered on Odoo sources too, and its `products` variant (`requires` `variants`) matches Odoo's product records: a user who picks it gets Shopify's mapping. |
| `webflow.json` | Items of one collection read by the Webflow connector (`connectors.md` §2.23; Wave 7 appendix §7). One variant, `items`, which `requires` `isDraft` and `isArchived`. |
| `drupal.json` | Nodes read by the Drupal connector (`connectors.md` §2.24; Wave 7 appendix §7). One variant, `nodes`, which `requires` `status` and `path`; `sources` is `["drupal"]`. Each role reads a common field name: `title`, `body` as HTML, `body_summary`, `field_image` else `field_media_image`, `field_tags_names`, `path` (already absolute) into `source_url`, `uid` as the author reference and `_createdAt` as `publishedAt`, and `status` as `wp_post_status` (the connector reads published content only, so it is a second guard). Tags need no typed `include`: the connector includes term relationships by default. |
| `hubspot.json` | Blog posts read by the HubSpot connector (`connectors.md` §2.25; Wave 7 appendix §7). One variant, `blog-posts`, which `requires` `postBody` and `blogAuthorId`; `sources` is `["hubspot"]`. It maps `name`, `slug`, `postBody` and `postSummary` as HTML, `featuredImage` with its alt text, the author's name, `tags`, `metaDescription`, `url` into `source_url` and `_publishedAt`. HubSpot's `slug` is the post's whole path, so the preset's slug is its last segment (the title when it is empty). All of an account's blogs are one source, so `news/welcome` and `blog/welcome` in one locale collide and the second fails as a slug conflict; the expression can be edited in the Map step. `summary` is rich text, as `postSummary` is HTML, so it matches only a rich-text field: a plain-text excerpt isn't matched, and can be mapped by hand as a text mapping, which shows the tags as written. A protected post isn't read (`connectors.md` §2.25.4). HubDB rows and CRM records have no preset. |
| `wordpress.json` | Posts, pages and any other post type from the `wordpress` source, REST or WXR (`docs/shared/connectors.md` §2.18.5; Wave 5 design appendix §5.5). One variant, `post`, which `requires` `modified_gmt` and `link` so it doesn't match other JSON Lines feeds. Its `wp_post_status` role (WordPress target `post_status`, unmatched on EmDash) keeps posts WordPress doesn't show publicly unpublished, and scheduled posts import as drafts with no published date (`connectors.md` §2.18.5, D43). Its `excerpt` is a `text` mapping of the HTML excerpt, as the RSS preset's `description`: REST gives `<p>…</p>` with typographic entities, which a plain text field shows as written, so a collection whose excerpt is rich text should change the mapping to `portableText` with `format: "html"`. No children (`connectors.md` D40). |
| `shopify.json` | Products and blog articles from the `shopify` source (`docs/shared/connectors.md` §2.19.7; Wave 5 design appendix §6.7). Two variants: `products`, which `requires` `variants`, and `articles`, which `requires` `blog`; a feed from another source that has one of those keys matches it too. Both key by `_id` (Shopify's GID) and take the slug from `handle`. `products` maps `descriptionHtml` as HTML, `seoDescription` as the excerpt, `featuredImage`, `vendor` and `productType`; `articles` maps `body`, `summary`, `image` and `author`. Its `wp_post_status` role makes every product but an `ACTIVE` one, and every article that isn't published, a draft on WordPress, and a product that isn't `ACTIVE`, or an article that isn't published (a scheduled one carries a future `publishedAt`), has no published date. On EmDash, `shopify` sources start with `publish` off (`connectors.md` §2.18.5, D50). No `sources`, as `wordpress.json`. No children: the variants' children map is a manual step (`connectors.md` D40, `template-format.md` §13). |
| `woocommerce.json` | Products from the `woocommerce` source (`docs/shared/connectors.md` §2.20.5; Wave 5 design appendix §7.5). One variant, `products`, which `requires` `permalink` and `stock_status`. It keys by `_id`, takes the slug from `slug`, and maps `name`, `description` as HTML, `short_description` as the excerpt, `featured_image`, `sku`, `price` as a number (`null` when WooCommerce gives `""`), the categories and tags, and `wp_post_status` from `status` (WooCommerce's statuses are WordPress's). A product that isn't published has no published date. On EmDash, `woocommerce` sources start with `publish` off (`connectors.md` §2.18.5, D50). No `sources`. No children, as `shopify.json`. |

The files are written by hand. Each Pro plugin ships a byte-for-byte copy, pinned to the emdash commit it came from
(`packages/emdash-pro/src/presets/` in the Pro repo, `presets/` in WordPress Pro), and a test there compares the copy
with its pinned shared copy. **A changed preset is a contract change**, as a changed fixture is
(`docs/shared/fixtures/README.md`): it needs the matching WordPress and Pro pull requests.

`node packages/emdash/scripts/shared-fixtures.mjs --check` checks every file here against the rules below and against
EmDash's template validation, and exits 1 naming the file and the problem (`invalid preset: docs/shared/presets/rss.json:
variants[0].template.fields.teaser: "teaser" is not a role in roles`). CI runs it through
`packages/emdash/tests/unit/shared-fixtures.test.ts`.

The files are formatted as Biome formats JSON (tabs, lines up to 100 characters), so a copy in a package that Biome
formats stays byte for byte the same.

## The preset file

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
				"key": { "from": "guid" },
				"slug": { "from": "title" },
				"fields": { "title": { "type": "text", "from": "title" } },
				"taxonomies": { "categories": { "from": "category", "create": true } },
				"publishedAt": { "from": "pubDate", "format": "rfc2822" },
				"rules": { "mode": "upsert" }
			}
		}
	],
	"roles": {
		"title": { "label": "Title", "match": ["title", "name", "headline"], "wordpress": "post_title" }
	},
	"taxonomies": {
		"categories": {
			"label": "Categories",
			"match": ["category", "categories", "tags", "topics"],
			"wordpress": "category"
		}
	}
}
```

(Cut to one role; the files hold every role.)

| Key | Type | Rule |
| --- | --- | --- |
| `format`, `formatVersion` | `"fluximporter.preset"`, `1` | Required. |
| `id` | string | Required: 1 to 64 characters of `a-z`, `0-9` and `-`. Unique among the presets a plugin ships. The file is named `<id>.json`. |
| `label`, `description` | string | Required: 1 to 100 and 1 to 300 characters, plain text. |
| `sources` | array of 1 to 16 strings | Optional. The source kinds the preset is offered for: `"url"` (the built-in URL source), `"upload"` (a file the user uploaded), or a provider kind (`"contentful"`). **Absent means every source**, which is what every preset meant before this key. Each item is `url`, `upload` or matches the provider kind rule (`^[a-z0-9-]{1,64}$`). See "Offering a preset" below. |
| `variants` | array, 1 to 8 items | Required. Tried in order (below). |
| `variants[].id` | string | Required: as `id`, unique within the preset. |
| `variants[].label` | string | Required: 1 to 100 characters. |
| `variants[].requires` | array of paths | Optional, default `[]`: paths (as `from` reads them) of which each must have a value in at least one sampled record for the variant to match. |
| `variants[].template` | object | Required: a template v1 as `docs/shared/template-format.md` defines it, with no `collection`, `locale`, `target`, `bylines`, `translationOf` or `publishAt`. Each key of `fields` is a role named in `roles`; each key of `taxonomies` is a taxonomy role named in `taxonomies`. A variant may leave a role out. `rules.mode`, when set, is `upsert`, and `rules.missing` is never set. |
| `roles` | object | Required: each role's name (the syntax of an EmDash field slug, `^[a-z][a-z0-9_]{0,62}$`) to `{ label, match, wordpress? }`. Key order is priority order. |
| `roles.<role>.label` | string | Required: 1 to 100 characters. |
| `roles.<role>.match` | array of strings, 1 to 12 | Names, of 1 to 100 characters each, a field may have for the role to match it (EmDash only). |
| `roles.<role>.wordpress` | string | Optional: the WordPress field target the role maps to (`post_title`, `post_content`, `post_excerpt`, `post_thumbnail`, `post_status` or a `meta:<key>`). Without it the role isn't mapped on WordPress unless the user maps it. `post_status` is accepted from the Wave 5 5B core release on (for the `wordpress` preset, `connectors.md` D43); an older core leaves a preset that uses it out with a warning, as for any invalid preset. |
| `taxonomies` | object | Optional: at least one taxonomy role, each to `{ label, match, wordpress? }`, as for roles; `wordpress` names a taxonomy (1 to 32 characters of `a-z`, `0-9`, `_` and `-`). A taxonomy role never has the name of a role in `roles`. |

Any other key is refused. Both plugins check a preset file when they load it, against these rules and against their
template validation: every variant's template is a valid template once a collection (EmDash) or a target (WordPress)
is added, its expressions included. An invalid preset is a bug in the Pro plugin, so the Pro plugins' unit tests load
every shipped file. At runtime an invalid preset is left out of the list and logged, rather than failing the plugin.

## Offering a preset

Wave 6 (design appendix `docs/superpowers/specs/2026-12-23-pro-integrations-wave-6-design.md` §3.1). The wizard's
"Start from a preset" group appears for every source once its data is sampled, so the RSS and Merchant presets are
offered on S3, FTP, FTPS, SFTP and GraphQL sources too, and an XML feed picked up from SFTP or S3 is a real case. That
stays. The optional key `sources` narrows it:

- `presets/list` takes an optional input, `sourceKind`. With it, a preset is listed when it has no `sources`, or when
  its `sources` include that kind. Without it, every preset is listed, as before.
- The wizard sends the source's kind: `url` for a URL source, `upload` for an upload, the provider's kind for a
  provider source.
- `presets/apply` doesn't check `sources`: the filter is a convenience, not a guard, and the variant rules (below)
  still decide.
- `rss.json` and `google-merchant.json` have no `sources`, and stay offered everywhere. The Contentful, Sanity,
  Strapi and Ghost presets set `sources` to their connector's kind.
- A core older than the release that adds `sources` refuses a preset file with it ("unknown key") and leaves it out
  with a warning. So the Pro release that ships a preset with `sources` requires the core release that has the key,
  by its dependency range (EmDash) or its feature check (WordPress).

## Choosing the variant

Presets are applied to a source the wizard has already fetched and staged. Each variant's `source` block is tried, in
order, on the staged file's first 20 records, read as a job would read them. The first variant that reads at least one
record, and finds a value for each of its `requires` paths in at least one of them, wins. If none matches, the answer
is `PRESET_NO_MATCH` (HTTP 400, "This feed doesn't look like <preset label>: none of <variant labels> found records").

## Applying a preset

Appendix §2.4 gives the rules: on EmDash each role is matched to a field of the collection by name (`match` and the
role's own name, scored by the suggester's name score) and type, with one retype (a `text` mapping into a `select`
field becomes `{ "type": "select", "ignoreCase": true }`); on WordPress each role with a `wordpress` target valid for
the post type maps to it. `key`, `slug`, `publishedAt`, `source` and `rules` are copied from the variant. `rules` is
always `{ "mode": "upsert" }`: presets never set `rules.missing`, so items that leave a feed are left alone.

## How the shipped presets read their feeds

Namespaced names are read as written, so the presets use the conventional prefixes `content:`, `dc:`, `media:`,
`atom:` and `g:`; a feed that binds the namespaces to other prefixes leaves those roles empty. A few roles need an
expression rather than a `from` path, because of how the XML reader gives records (Source formats, "XML"):

- An element with attributes is an object with its text under `#text`, and a repeated element is a list. A `from` path
  stops at a list (a text mapping then fails `not_scalar`), and an expression sees the object: so the RSS `guid` (often
  `<guid isPermaLink="false">`), the RSS `category` (`<category domain="…">`) and the Atom Merchant `title` and
  `summary` take `#text` when they are objects.
- "The first one that …" is a filter and `[0]`: the Atom `link` whose `rel` is `alternate` or absent, the RSS
  `enclosure` whose `@type` is an image, and so on.
- Merchant prices (`15.00 USD`) are split by an expression that gives the `number` mapping the amount as written and
  the currency only when it is three letters. Google's Merchant spec writes the amount with `.` as its decimal point
  and no thousands separator, so an amount with a `,` (`1,299.00 USD`, `15,99 EUR`, `1.299,00 EUR`) fails the record
  with `invalid_number` instead of being misread.
- `product_categories` reads the first `g:product_type` as one term path split on `>` (`hierarchy: ">"`, with `|` as
  the separator between terms): in a hierarchical taxonomy `Home > Lighting > Lamps` is Lamps under Lighting under
  Home. A flat taxonomy ignores `hierarchy` and keeps the whole text as one term.
- The Merchant gallery is built as `<p><img src="…"></p>` per non-blank `g:additional_image_link`, at most 10, with
  `"` written as `%22` and `&` as `&amp;` in each URL, and imported as Portable Text images. A product with no
  additional image gets no gallery.

`docs/shared/fixtures/presets/` holds sample feeds for both presets, and `<feed>.expected.json` what each preset gives
for them on EmDash.

## How the shipped presets read their records

Wave 6 (design appendix `docs/superpowers/specs/2026-12-23-pro-integrations-wave-6-design.md` §6). The Contentful,
Sanity, Strapi and Ghost presets read the API records their connectors write (`connectors.md` §3.3, §2.14 to §2.17),
staged as JSON Lines. Each sets `sources` to its connector's kind and has one variant, which reads
`{ "format": "jsonl" }`, requires `_id` and `_type` (so any other JSON Lines file is `PRESET_NO_MATCH`), and keys
records by `_id` with `rules` `{ "mode": "upsert" }`.

- **Ghost** has a fixed schema, so every role reads one Ghost field by name: `title`, `html` as HTML with its images
  imported, `custom_excerpt` else `excerpt`, `feature_image` with `feature_image_alt` as its alt text,
  `feature_image_caption` as HTML keeping only `a`, `em` and `strong`, `primary_author`, `url` (the old address, for
  redirects) into `source_url`, `canonical_url`, `meta_title` and `meta_description` into `seo_title` and
  `seo_description`, `featured`, `_updatedAt` into `updated`, and `_publishedAt` as `publishedAt`. The slug is
  Ghost's `slug`.
- **Contentful, Sanity and Strapi** models are the user's own. Each role reads the first non-empty of the usual field
  names by expression (`title ? title : name ? name : headline`), so a typical blog model maps in one step and a role
  whose names a model doesn't use reads nothing; the wizard shows its expression, ready to edit (Wave 1 appendix
  §2.4). The names are those of the Wave 6 appendix §6.2: the slug is `slug`, else `title`; `publishedAt` is
  Contentful's `publishDate`, `publishedAt`, `date`, else `_createdAt`, Sanity's `publishedAt`, else `_createdAt`,
  and Strapi's `_publishedAt`. Strapi's `content`, `body` and `blocks` are read only when they are text, so a dynamic
  zone named `content` is passed over.
- An image role's alt text is the attachment's `description`, else its `alt` (Contentful assets carry a
  `description`, Sanity and Strapi images an `alt`), read from the same field as the image.
- `author` is a `reference` with `match: "key"`: it links to entries imported from the author type with key `_id`.
  References resolve within a locale, so authors are imported first, in each locale a translated site uses.
- Taxonomy expressions wrap their result in `[…]`, so a single match is still a list: a lone string would be split on
  `,` by the taxonomy mapping, and Ghost's one tag `Lamps, desks & shades` would become two terms. Ghost's tags are
  `[tags[visibility = "public"].name]`, which leaves out its `#internal` tags; Contentful's are `[tags]` when the entry
  has them, else `[_tags]` (its Contentful tags); Sanity's and Strapi's are `[tags]`, a list of strings. Linked
  category entries are references, not terms (Wave 6 appendix D6).
- `content` is mapped as HTML. A Contentful `Text` body or a Strapi Markdown body reads as one paragraph with
  literal Markdown until its format is switched to Markdown by hand; Contentful's `_fieldTypes` shows which fields are
  `Text` (Wave 6 appendix D7).

- **Webflow** (Wave 7, design appendix `docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` §7)
  requires `isDraft` and `isArchived`, which only the Webflow connector writes. Collections are the user's own, so
  each role reads the field slugs of Webflow's blog template: `name`, `slug`, `post-body` else `body` else `content`
  as HTML with its images imported, `post-summary` else `summary`, `main-image` else `thumbnail-image` else `image`
  with its `alt`, `author` as a `reference` with `match: "key"`, and `_publishedAt` as `publishedAt`. A hyphenated
  slug is written in backticks. Its `wp_post_status` role keeps an archived item, or one never published, a draft on
  WordPress. No taxonomies.

`docs/shared/fixtures/presets/` holds a sample connector output for each (`<case>.jsonl`) and what its preset gives
(`<case>.expected.json`). The `wordpress` preset reads the `wordpress` source's API records, so its samples are that
connector's outputs (`docs/shared/fixtures/connectors/wordpress/*/expected.jsonl` and `connectors/wxr/*.jsonl`). The
`shopify` and `woocommerce` presets do the same with `connectors/shopify/*/expected.jsonl` and
`connectors/woocommerce/*/expected.jsonl`.
