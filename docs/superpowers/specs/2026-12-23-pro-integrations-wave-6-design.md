# Pro integrations, Wave 6: design appendix

Date: 2026-12-23. Appendix to `docs/superpowers/specs/2026-12-22-pro-integrations-design.md` (the programme design,
emdash PR #165), whose "Calls made for the builder" bind this document. Wave 6 covers four Flux Importer Pro migration
integrations, each on EmDash and WordPress: **Contentful**, **Sanity**, **Strapi** and **Ghost**. They help people move a
site from those CMSs into EmDash or WordPress. The programme design says the wave "builds on presets, OAuth and child
records".

Plan: `docs/superpowers/plans/2026-12-23-pro-integrations-wave-6.md`.

Wave 6 builds on Wave 1 (presets, API records, attachment objects), Wave 3 (guarded HTTP for typed hosts, HTML image
identity, the Notion block-to-HTML precedent) and Wave 4 (child records). Wave 5 (OAuth) is being planned in parallel;
section 7 shows that none of the four needs it. Where this document disagrees with the programme design, it says so in
section 11, "Deviations", with a recommendation. Nothing is changed silently.

## 1. Summary of the decisions

| Topic | Decision | Section |
| --- | --- | --- |
| Shape of each integration | A **thin dedicated connector per CMS** (`contentful`, `sanity`, `strapi`, `ghost`) that writes Wave 1's API records, **plus one preset per CMS** that maps those records onto a collection or post type. No CMS works well as a preset over the URL source or the GraphQL connector: each needs link resolution, asset resolution or rich-text conversion that a template can't express. | 4, 11 (D1) |
| Rich text | Converted **to HTML inside the connector**, by one normative mapping per format, pinned byte for byte by shared fixtures, as Notion's blocks are (Wave 3 §5.3, D7). EmDash turns the HTML into Portable Text with the core's existing converter; WordPress stores it through `wp_kses_post`. Ghost needs no converter: its APIs already render Lexical and mobiledoc to `html`. **No new converter in either free core.** | 5, 11 (D3) |
| Where the converters run | In Flux Importer Pro, at fetch time: `@fluximporter/connectors/api/rich-text/` (Node-free, so Workers too) and WordPress Pro `src/Connectors/RichText/`. The staged file already holds HTML, so templates stay ordinary and keep working without the licence. | 5.1 |
| Presets | Four preset files (`contentful`, `sanity`, `strapi`, `ghost`). Ghost's schema is fixed, so its preset maps every useful field exactly. The other three have user-defined models, so their roles read the usual field names (`title`/`name`/`headline`, `body`/`content`, …) by expression, and the wizard lists unmatched roles as Wave 1 already does. | 6 |
| Free-core change | One additive, dormant key in the preset format: `sources`, the source kinds a preset is offered for, so the Contentful preset isn't offered on an RSS feed. On EmDash only, the Map step also proposes the provider's `suggest.key` for the `translationOf` row. Free imports behave the same with or without Pro. | 3, 11 (D2) |
| Auth | API keys and tokens only: Contentful delivery or preview token, Sanity robot token (or none for a public dataset), Strapi API token (or none for public permissions), Ghost Content API key or Admin API key (a JWT signed with HS256). **No OAuth needed**; section 7 says where it would fit later. | 7, 11 (D4) |
| Hosts | Contentful and Sanity are pinned hosts, like Wave 1's connectors. Strapi and Ghost are self-hosted or on their own domains, so their base URL goes through the core's guard, as S3 and GraphQL do (`connectors.md` D15). | 8 |
| Locales | One source per locale. Each record's key is the same across locales (Contentful entry ID, Strapi `documentId`), so a template for a second locale sets `translationOf` from `_id`. Sanity's document-level translations get `_translationOf` from the translation metadata; its field-level translations are picked by language. Ghost has no locales. | 4, 9 |
| Child records | No preset writes `children`: a child map needs a second collection, which a preset can't name. The connectors keep embedded arrays of objects (Sanity object arrays, Strapi components and dynamic zones, Contentful JSON objects) as lists of objects, so a user can map them as children by hand. | 10, 11 (D5) |
| Change detection | One cheap check per fetch: the record count and the newest update time. Equal to the previous fetch means unchanged. A full fetch runs at least every 24 hours and with every `force`, because a change that only reaches a linked asset or entry moves neither. | 4.5, 11 (D8) |

## 2. What Wave 6 takes from earlier waves

| Piece | Used for | Where defined |
| --- | --- | --- |
| Presets: files, variants, roles, `presets/apply`, the wizard group, the licence check | The four presets | Wave 1 §2; `docs/shared/presets/README.md` |
| API records: JSON Lines, every key on every record, typed values, attachment objects, linked records as IDs | All four connectors' output | Wave 1 §3; `connectors.md` §3.3 |
| Attachment objects in `image` and `file`, keyed by `id` | Contentful assets, Sanity images and files, Strapi media | Wave 1 §4.1 B; `template-format.md` §12.2 |
| Choice fields, static options, `allowOther`, the provider form's `format` and `suggest` (with `html`) | The source forms and pickers | `connectors.md` §2.8 |
| `ProviderContext.fetch` / `GuardedHttp` and Pro's `openClient` / `OpenHttp` | Strapi and Ghost base URLs | Wave 3 §3.1; W3 Tasks 2, 4, 9, 11 |
| `data-flux-attachment-id` on `<img>` in HTML | Images inside converted rich text keep a stable media identity | Wave 3 §3.4; W3 Tasks 3, 10 |
| Notion's HTML writer: escaping, the link-scheme rule, the fixed mark order | Shared by the three converters | Wave 3 §5.3; Pro `api/notion/blocks.ts` |
| Pinned-host `apiClient`, `ApiDeadline`, `jsonlRecords`, `replay`, WordPress `HostGuard`, `ApiHttp`, `JsonlWriter`, `Backoff` | All four connectors | Wave 1 Tasks 8 and 15 |
| Child records (`children`) | Hand-made child maps over the connectors' embedded arrays | `template-format.md` §13 |

Nothing in Wave 6 needs Wave 5. If Wave 5 lands first and changes a shared piece above, Wave 6's Task 1 adapts.

## 3. Free-core changes (both platforms)

### 3.1 The preset key `sources`

`docs/shared/presets/README.md` gains one optional key:

| Key | Type | Rule |
| --- | --- | --- |
| `sources` | array of 1 to 16 strings | Optional. The source kinds the preset is offered for: `"url"` (the built-in URL source), `"upload"` (a file the user uploaded), or a provider kind (`"contentful"`). Absent means `["url", "upload"]`, which is what Wave 1's two presets mean today. Each item is `url`, `upload` or matches the provider kind rule (`^[a-z0-9-]{1,64}$`). |

- `presets/list` gains an optional input, `sourceKind`. With it, only presets whose `sources` include that kind are
  listed. Without it, every preset is listed, as today.
- The wizard sends the source's kind: `url` for a URL source, `upload` for an upload, the provider's kind for a provider
  source.
- `presets/apply` doesn't check `sources`: a user can still apply any preset to any staged file, and the variant rules
  (§2.3 of Wave 1) decide. The filter is a convenience, not a guard.
- `rss.json` and `google-merchant.json` don't change: absent means URL and upload.
- A core older than this release refuses a preset file with `sources` ("unknown key"), and leaves it out with a
  warning. So the Pro release that ships the four presets requires the core release that has `sources`, by its
  dependency range (EmDash) or its feature check (WordPress).

### 3.2 `translationOf` proposal (EmDash only)

The Map step already has a `translationOf` row when the Target step names a translation locale (`FieldsPane.tsx`).
When the source's provider form has `suggest.key` and the sample has that key, the row is proposed with it
(`{ "from": "_id" }`), as the key row is. WordPress ignores `translationOf` (`template-format.md` §5), so nothing changes
there.

That is the whole free-core change. Rich text, links, assets and locales are handled in the Pro connectors.

## 4. The connectors

All four write API records (`connectors.md` §3.3) and name `format: "jsonl"` on their form. Every record starts with
the same metadata keys, so the presets and the docs can rely on them:

| Key | Meaning |
| --- | --- |
| `_id` | The record's stable ID in the CMS, the same in every locale where the CMS has one. The import key. |
| `_type` | The content type (Contentful content type ID, Sanity `_type`, Strapi collection, Ghost `post` or `page`). |
| `_locale` | The locale read, or `null` (Ghost, or a Sanity source without a language). |
| `_createdAt`, `_updatedAt`, `_publishedAt` | ISO 8601 instants with `Z`, or `null` when the CMS has no such time. |

The CMS's own fields follow, as each section says. A field named like a metadata key gets `_2` added, as repeated
headers do (Wave 1 §5.4).

### 4.1 Contentful (`contentful`)

**API.** The Content Delivery API (CDA), `https://cdn.contentful.com`, or `https://cdn.eu.contentful.com` for EU data
residency; the Content Preview API (`preview.contentful.com`) for drafts
(<https://www.contentful.com/developers/docs/references/content-delivery-api/>).

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `space` | string | yes | `^[A-Za-z0-9_-]{1,64}$`. |
| `environment` | string | no, default `master` | `^[A-Za-z0-9_.-]{1,64}$`. The CDA can't list environments, so it is typed. |
| `region` | `"us"` \| `"eu"` | no, default `"us"` | A static choice. |
| `api` | `"delivery"` \| `"preview"` | no, default `"delivery"` | A static choice. `preview` reads drafts with a preview token. |
| `contentType` | string | yes | A choice from `pro/contentful/content-types` (`GET …/content_types`), labelled with each type's name, `allowOther`. |
| `locale` | string | no, default the space's default locale | A choice from `pro/contentful/locales` (`GET …/locales`). |
| `token` | string, secret | yes | A delivery or preview access token. |

**Auth.** `Authorization: Bearer <token>` (the CDA also takes `access_token=`, which is never used, so the token never
lands in a URL a log might keep). Tokens are created per space under Settings → API keys. A delivery token reads only
published content.

**Reading.**

1. Schema: `GET /spaces/{space}/environments/{env}/content_types/{contentType}`: the fields in order, with their IDs,
   types, `items` and `linkType`. Fields marked `disabled` or `omitted` are left out.
2. Tags: `GET …/tags` (every page), for the names of `metadata.tags`.
3. Entries: `GET …/entries?content_type=<id>&locale=<code>&include=1&limit=100&order=sys.createdAt,sys.id` with
   cursor pagination (`cursor=true`, then `pages.next`), which the CDA recommends over `skip` for a whole collection
   (same page, "Pagination"). Linked assets come in `includes.Asset`; links that can't be resolved (an unpublished
   asset) are listed in `errors` as `notResolvable` and become `null`
   (<https://www.contentful.com/developers/docs/concepts/links/>).
4. A response over Contentful's 7 MB limit (<https://www.contentful.com/developers/docs/technical-limits/>) answers
   `400`. The connector halves `limit` and repeats the request, down to 10, then fails with `TOO_LARGE` naming the
   entry range.

**Output keys.** The metadata keys (`_type` the content type ID, `_createdAt` the CDA's `sys.createdAt`, which is the
first publication, `_updatedAt` and `_publishedAt` both `sys.updatedAt`, the last publication: the CDA renames the
management API's times, same page, "sys"), then `_tags` (the names of `metadata.tags`), then each field by its ID in
schema order.

**Values.**

| Contentful type | Output |
| --- | --- |
| `Symbol`, `Text` | string (`Text` may be Markdown: the template decides) |
| `Integer`, `Number` | number |
| `Boolean` | boolean |
| `Date` | `YYYY-MM-DD` for a date only; an instant with an offset as ISO 8601 with `Z`; a time without an offset kept without a zone |
| `Location` | `{ "lat", "lon" }` |
| `Object` | the JSON as given (a child map can read it) |
| `RichText` | HTML, by the mapping of section 5.3 |
| `Link` to an `Asset` | an attachment object (below), or `null` |
| `Link` to an `Entry` | the entry ID |
| `Array` of `Symbol` | list of strings |
| `Array` of `Link` to `Asset` / `Entry` | list of attachment objects / list of entry IDs, unresolvable ones left out |
| `ResourceLink`, `Array` of `ResourceLink` | the `urn` / list of `urn`s |

**Assets** (<https://www.contentful.com/developers/docs/concepts/images/>). `file.url` is protocol-relative; the output
prefixes `https:`. The attachment object is `{ id, url, filename, type, size, width?, height?, title, description }`:
`id` is `contentful:` plus the SHA-256 hex of the space, the environment, the asset ID and `file.url`, each followed by
LF. Contentful asset URLs change when the file is replaced, so a replaced file gets a new identity and is downloaded
once; an unchanged one is never downloaded twice. `title` and `description` are extra keys the `image` mapping ignores;
the preset reads `description` as alt text. URLs don't expire, so there is no `refresh`.

**Rate limits.** 55 uncached requests a second, 78 on paid plans (technical limits page). The connector paces itself to
10 a second. A `429` waits `X-Contentful-RateLimit-Reset` seconds, at most 3 times a fetch while the total allows, then
`RATE_LIMITED`.

**Errors.** `401 AccessTokenInvalid` is `AUTH_FAILED`; `404 NotFound` (space, environment or content type) is
`NOT_FOUND` naming which; other `400`s are `BAD_CONFIG` with Contentful's `message`
(<https://www.contentful.com/developers/docs/references/errors/>); `5xx` retried once after 2 s, then `CONNECT_FAILED`.

### 4.2 Sanity (`sanity`)

**API.** The HTTP query API with GROQ: `POST https://<projectId>.api.sanity.io/v2025-02-19/data/query/<dataset>`, body
`{ "query", "params" }`, `perspective` as a URL parameter (<https://www.sanity.io/docs/http-reference/query>). From
`v2025-02-19` the default perspective is `published`. The live API, not the API CDN, so a re-run never reads a stale
cache.

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `projectId` | string | yes | `^[a-z0-9]{1,32}$`. |
| `dataset` | string | yes | `^[a-z0-9][a-z0-9_-]{0,63}$`. |
| `type` | string | yes | A choice from `pro/sanity/types` (GROQ `array::unique(*[!(_id in path("_.**"))]._type)`, system types left out), `allowOther`. |
| `perspective` | `"published"` \| `"drafts"` | no, default `"published"` | `drafts` needs a token. |
| `language` | string | no | Read only documents whose `languageField` equals it, and pick this language from field-level translations. |
| `languageField` | string | no, default `language` | `^[A-Za-z_][A-Za-z0-9_]{0,63}$`. |
| `baseLanguage` | string | no | With `language`: write `_translationOf`, the ID of the document's base-language version (below). |
| `token` | string, secret | no | A robot token (Viewer is enough). Public datasets need none for published documents. |

**Auth.** `Authorization: Bearer <token>` (<https://www.sanity.io/docs/content-lake/http-auth>). Robot tokens are made
at sanity.io/manage → API → Tokens. Asset files are public on Sanity's CDN even for a private dataset
(<https://www.sanity.io/docs/apis-and-sdks/image-urls>), so downloads need no token.

**Reading** (paging by `_id`, as Sanity recommends over large offsets,
<https://www.sanity.io/docs/content-lake/paginating-with-groq>):

1. Documents: `*[_type == $type && _id > $lastId (&& <languageField> == $language)] | order(_id) [0...500]`, repeated
   with the last `_id` until a page has fewer than 500. Under `drafts` a draft's `_id` is written without its
   `drafts.` prefix, so keys don't change when a draft is published.
2. Assets: every `asset._ref` of the page is collected, and one query reads them:
   `*[_id in $ids]{ _id, url, originalFilename, mimeType, size, "dimensions": metadata.dimensions }`.
3. Translations, with `baseLanguage`: one query per page reads the translation metadata documents of the
   document-internationalization plugin (`translation.metadata`, whose `translations[].value` references each language
   version, <https://www.sanity.io/docs/studio/localization>) that reference the page's documents, and gives each
   document the ID of its `baseLanguage` version, or `null`.

**Output keys.** The metadata keys (`_type`, `_createdAt`, `_updatedAt`; `_publishedAt` is `null`: Sanity has no
system publication time), `_rev`, `_translationOf` (only with `baseLanguage`), then every other top-level key, in order
of first appearance over the whole fetch, `null` where a document lacks it (GraphQL's `unionRecords` rule). Other
top-level keys starting with `_` are left out.

**Values.** Sanity's API has no schema (the schema lives in the Studio's code), so values are normalised by shape,
recursively, everywhere in the document:

| Shape | Output |
| --- | --- |
| An array whose items have `_type: "block"` (Portable Text) | HTML, by the mapping of section 5.4 |
| `{ "_type": "slug", "current" }` | the `current` string |
| An object with `asset._ref` starting `image-` or `file-` | an attachment object: `id` `sanity:` + the asset `_id`, `url`, `filename` (`originalFilename`), `type`, `size`, `width`/`height` for images; plus `alt` and `caption` when the object has them as strings. A missing asset gives `null`. |
| `{ "_type": "reference", "_ref" }` (weak references too) | the referenced ID, without a `drafts.` prefix |
| An internationalized-array value list (items with `_type` starting `internationalizedArray` and a `language`, or, for the plugin's v4 data, a `_key`, holding `value`) | with `language` set, that language's `value`; otherwise the list as given |
| Any other object or array | kept, with its items normalised (so a child map can read it); `_key` is kept |

### 4.3 Strapi (`strapi`)

**API.** The REST API of Strapi 5 (<https://docs.strapi.io/cms/api/rest>): `GET <url>/api/<pluralApiId>`. Strapi 4's
`data.attributes` shape is read too (section 11 D9).

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `url` | string | yes | The Strapi base URL (`https://cms.example.com`, or a Strapi Cloud `*.strapiapp.com`), checked by the guard. |
| `collection` | string | yes | The plural API ID (`articles`): `^[a-z0-9][a-z0-9-]{0,99}$`. Typed: an API token can't read the schema (below). |
| `locale` | string | no | A choice from `pro/strapi/locales` (`GET /api/i18n/locales`), `allowOther`, because a read-only token may not reach it. |
| `status` | `"published"` \| `"draft"` | no, default `"published"` | Strapi 5 only. |
| `populate` | string | no, default `*` | `*`, or a query-string fragment of `populate…=…` parameters only (`populate[cover]=true&populate[blocks][populate]=*`), at most 4,096 characters. Anything else is `BAD_CONFIG`. |
| `token` | string, secret | no | An API token, Read-only being enough (<https://docs.strapi.io/cms/features/api-tokens>). Without it, the collection needs public `find` permission. |

**Auth.** `Authorization: Bearer <token>`. Read-only tokens "can only access the `find` and `findOne` actions", so they
can't list content types; the collection is typed, and the form's help says where to find its plural API ID.

**Reading.** `GET <url>/api/<collection>?pagination[page]=<n>&pagination[pageSize]=100&sort[0]=id:asc&populate=…`
plus `locale` and `status` when set, until `n` passes `meta.pagination.pageCount`
(<https://docs.strapi.io/cms/api/rest/sort-pagination>). A server whose `api.rest.maxLimit` is lower answers a smaller
`pageSize`; the connector follows `pageCount` either way. Relations, media, components and dynamic zones are not
populated by default (<https://docs.strapi.io/cms/api/rest/populate-select>); `populate=*` reaches one level, which
reaches cover images, authors and categories. Deeper components need the `populate` fragment, which the docs explain.

**Output keys.** `_id` (Strapi 5 `documentId`, shared by a document's locales; Strapi 4's numeric `id` as text),
`_type` (the collection), `_locale`, `_createdAt`, `_updatedAt`, `_publishedAt`, then every other top-level field in
order of first appearance (`id`, `documentId`, `locale`, `localizations` and the three times left out).

**Values**, by shape, recursively:

| Shape | Output |
| --- | --- |
| An array of Blocks nodes (objects with a `type` in `paragraph`, `heading`, `list`, `quote`, `code`, `image` and a `children` array) | HTML, by the mapping of section 5.5 |
| A media object (`url`, `mime` and `hash`) | an attachment object: `id` `strapi:` + SHA-256 hex of the base URL's origin, the media `id` and `hash`, each followed by LF; `url` made absolute against the base URL when it starts with `/` (the local upload provider's form); `filename` `name`; `type` `mime`; `size` (Strapi gives KB: × 1,000, rounded); `width`, `height`; plus `alt` (`alternativeText`) and `caption` |
| A list of media objects | list of attachment objects |
| A related document (Strapi 5: an object with `documentId`) | its `documentId` |
| A list of related documents | list of `documentId`s |
| Strapi 4 wrappers `{ "data": … }` around relations and media | unwrapped first, `attributes` flattened |
| A component, a repeatable component, a dynamic-zone item (`__component`) | kept as objects, values normalised, so a child map can read them |
| A string (Markdown rich text, text, UID) | kept as it is |

Markdown and plain text are both strings, and a read-only token can't read which a field is. Section 11 D7 says how
the preset handles that.

**Errors.** `401` and `403` are `AUTH_FAILED` ("The token can't read <collection>: give it find, or make find public");
`404` is `NOT_FOUND` ("No collection with the plural API ID <collection>"); `400` is `BAD_CONFIG` with Strapi's
`error.message`; `429` waits `Retry-After` at most 3 times, then `RATE_LIMITED`; `5xx` retried once after 2 s, then
`CONNECT_FAILED`.

### 4.4 Ghost (`ghost`)

**API.** The Content API (`<url>/ghost/api/content/`, a Content API key as `?key=`) or the Admin API
(`<url>/ghost/api/admin/`, a JWT), both with `Accept-Version: v5.0` (<https://docs.ghost.org/content-api>,
<https://docs.ghost.org/admin-api>). `url` is the admin domain, which can differ from the site's; Ghost(Pro) sites use
their `*.ghost.io` domain.

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `url` | string | yes | The admin domain, checked by the guard. |
| `resource` | `"posts"` \| `"pages"` | no, default `"posts"` | A static choice. |
| `status` | `"published"` \| `"all"` | no, default `"published"` | Admin API only: `all` adds drafts and scheduled posts. |
| `contentKey` | string, secret | one of the two | A Content API key (26 hex characters). |
| `adminKey` | string, secret | one of the two | An Admin API key, `<id>:<secret>` (24 hex, `:`, 64 hex). |

**Why two keys.** The Content API serves only public data. A members-only or paid post comes back with an empty `html`
through it (Ghost forum answers from the Ghost team: <https://forum.ghost.org/t/content-api-hides-html-for-members-only-posts/21386>,
<https://forum.ghost.org/t/html-of-post-is-blank-when-querying-for-members-only-paid-posts/31556>). A newsletter site
moving away needs those posts, so the Admin key is the recommended path for a migration, and the Content key is for
public sites. Both come from a Custom Integration in Ghost Admin → Integrations.

**Admin token** (Admin API page, "Token authentication"): the key is split at `:`; the secret is hex-decoded; a JWT
with header `{ "alg": "HS256", "typ": "JWT", "kid": "<id>" }` and payload `{ "iat": now, "exp": now + 300, "aud":
"/admin/" }` is signed with HMAC-SHA-256 and sent as `Authorization: Ghost <token>`. A new token is made when less than
60 s is left. HMAC with SHA-256 is deterministic, so a shared vector pins the exact token for a fixed clock on both
platforms.

**Reading.** `GET …/<resource>/?limit=100&page=<n>&include=tags,authors&formats=html&order=created_at%20asc`, plus
`filter=status:published` on the Admin API unless `status` is `all`, until `meta.pagination.next` is `null`
(<https://docs.ghost.org/content-api/pagination>, <https://docs.ghost.org/content-api/parameters>: 100 is the maximum
`limit`). `formats=html` matters on the Admin API, whose default is Lexical.

**Output keys.** The metadata keys (`_id` Ghost's `id`, `_type` `post` or `page`, `_locale` `null`, the three times from
`created_at`, `updated_at`, `published_at`), then Ghost's own fields under their own names, in this order: `uuid`,
`title`, `slug`, `html`, `excerpt`, `custom_excerpt`, `feature_image`, `feature_image_alt`, `feature_image_caption`,
`featured`, `visibility`, `access`, `status` (Admin) or `null`, `url`, `canonical_url`, `meta_title`,
`meta_description`, `og_image`, `og_title`, `og_description`, `twitter_image`, `twitter_title`, `twitter_description`,
`tags` and `authors` (lists of `{ id, name, slug, visibility }` for tags and `{ id, name, slug }` for authors, in Ghost's
order; no e-mail address is written), `primary_tag` and `primary_author` (the first item's `name`, or `null`). Ghost's
dates carry an offset; the output writes them with `Z`.

**HTML.** `html` is written as Ghost gives it. Ghost renders it from Lexical or mobiledoc on its side, so neither editor
format is read. Ghost's card markup (`kg-card` figures, galleries, bookmarks, embeds) goes through the core's HTML
handling like any HTML: images are imported (`images: "import"`), unknown markup keeps its text, and active content
such as an embed's `<iframe>` is removed on both platforms (section 11 D10).

**Errors.** `401` and `403` are `AUTH_FAILED` (with the Admin key: "check the key and the server's clock", as the JWT
lives 5 minutes); `404` is `NOT_FOUND` ("No Ghost API at <url>: use the admin domain"); `429` waits `Retry-After` at
most 3 times, then `RATE_LIMITED`; `5xx` retried once after 2 s, then `CONNECT_FAILED`.

### 4.5 Change detection (all four)

`state` holds the configuration fields that shape the output, plus `count`, `updated` and `fullAt`. Unless `force` is
set, there is no previous fetch, a shaping field changed, or 24 hours have passed since `fullAt`, one check runs first:

| CMS | Check (one request) |
| --- | --- |
| Contentful | `entries?content_type=…&locale=…&limit=1&order=-sys.updatedAt&select=sys.updatedAt`: `total` and the first item's time; and the same for `assets`, whose changes reach entries only through links. Two requests. |
| Sanity | `{ "n": count(*[<filter>]), "u": *[<filter>] \| order(_updatedAt desc)[0]._updatedAt }` |
| Strapi | `…?pagination[pageSize]=1&sort[0]=updatedAt:desc&fields[0]=updatedAt` (with `locale` and `status`): `meta.pagination.total` and the first item's time |
| Ghost | `…?limit=1&order=updated_at%20desc&fields=updated_at` (with the status filter): `meta.pagination.total` and the time |

Equal `count` and `updated` mean unchanged: nothing is staged and the state stays. Otherwise a full fetch runs, and its
output's SHA-256 against the last fetch's decides, as for SQL Server. The count catches deletions; the newest time
catches edits and additions. What the check misses (an asset replaced under the same entry, a renamed tag, a Sanity
referenced document) the 24-hour full fetch and every `force` catch. With the default "Missing entries" setting,
deletions change nothing anyway (programme call 8).

### 4.6 Limits

The site's size limit applies to the output; 15 s per request, 120 s per fetch, as for every API connector. At the
page sizes above, 120 s reads tens of thousands of records on every CMS. A converted rich-text field over EmDash's
512 KiB HTML limit per field (`MAX_PORTABLE_TEXT_SOURCE_BYTES`) fails that record, not the fetch, as any oversized HTML
does today.

## 5. Rich text

### 5.1 Where it runs, and why not in core

The question was whether the core needs a converter for each format (Contentful Rich Text, Sanity Portable Text, Strapi
Blocks, Ghost Lexical or mobiledoc), and where it would run. It doesn't:

- **One intermediate form already exists on both platforms: HTML.** EmDash converts HTML to Portable Text with its tested
  converter (`engine/portable-text.ts`), images included; WordPress stores HTML through `wp_kses_post`
  (`template-format.md` D2). Wave 3 settled this route for Notion (D7).
- **The conversion runs in the connector, at fetch time**, in `@fluximporter/connectors/api/rich-text/` and WordPress Pro
  `src/Connectors/RichText/`. The staged JSON Lines already hold HTML, so a saved template is an ordinary `portableText`
  mapping with `format: "html"`, which still imports after the licence lapses or on a site without Pro.
- **A core converter would cost more for less.** It would add four formats to both free engines, each with its own
  version churn, for content only Pro connectors produce; and a template naming `format: "contentful"` would fail on a
  core older than the release.
- **Ghost needs none**: both its APIs return `html` rendered from Lexical or mobiledoc by Ghost itself.
- **Sanity's Portable Text is not passed through to EmDash as is.** Sanity's image blocks name assets by reference, its
  custom block types and annotations are site-specific, and WordPress needs HTML anyway. One HTML mapping keeps both
  platforms the same (section 11 D3).

### 5.2 Shared writing rules

All three converters share the rules Wave 3 fixed for Notion (`connectors.md` §3.4), from one shared writer:

- Text is HTML-escaped (`&`, `<`, `>`, `"`); each LF becomes `<br>`.
- Marks nest in one fixed order, outermost first: `<a>`, `<code>`, `<strong>`, `<em>`, `<s>`, `<u>`, `<sup>`, `<sub>`.
- A link becomes `<a href>` only for `http`, `https` and `mailto`; any other scheme keeps the text.
- Raw HTML from the source is never passed through.
- An image is `<figure><img src="…" alt="…" data-flux-attachment-id="…"><figcaption>…</figcaption></figure>`, the
  `figcaption` only with a caption, so its media identity is the attachment's (Wave 3 §3.4). These URLs don't expire,
  so no `ref` or `expires` attribute is written.
- Empty paragraphs are skipped. Consecutive list items share one list.

### 5.3 Contentful Rich Text

Node types from `@contentful/rich-text-types`
(<https://github.com/contentful/rich-text/tree/master/packages/rich-text-types/src>; model:
<https://www.contentful.com/developers/docs/concepts/rich-text/>):

| Node | HTML |
| --- | --- |
| `document` | its children |
| `paragraph` | `<p>…</p>` |
| `heading-1` … `heading-6` | `<h1>` … `<h6>` |
| `unordered-list`, `ordered-list`, `list-item` | `<ul>`, `<ol>`, `<li>`; a list item's paragraphs are unwrapped when it has one |
| `blockquote` | `<blockquote>` with its children |
| `hr` | `<hr>` |
| `table`, `table-row`, `table-header-cell`, `table-cell` | `<table>`, `<tr>`, `<th>`, `<td>`; a first row of header cells goes in `<thead>` |
| `embedded-asset-block`, image asset | the figure of 5.2: `alt` the asset's `description`, caption its `title` |
| `embedded-asset-block`, other asset | `<p><a href="url">title, else file name</a></p>` |
| `hyperlink` | `<a href="data.uri">` |
| `asset-hyperlink` | `<a href="asset url">` |
| `entry-hyperlink`, `resource-hyperlink` | the text, no link (the entry's new URL isn't known) |
| `embedded-entry-block`, `embedded-entry-inline`, `embedded-resource-block`, `embedded-resource-inline` | nothing |
| `text` | the value with its marks: `bold` `<strong>`, `italic` `<em>`, `underline` `<u>`, `code` `<code>`, `superscript` `<sup>`, `subscript` `<sub>`, `strikethrough` `<s>` (`marks.ts`) |
| any other node | its children's text |

The asset links are resolved from the page's `includes.Asset`. An unresolvable asset writes nothing.

### 5.4 Sanity Portable Text

The Portable Text spec (<https://github.com/portabletext/portabletext>) and Sanity's default schema:

| Node | HTML |
| --- | --- |
| `block`, `style` `normal` or unknown | `<p>` |
| `block`, `style` `h1` … `h6` | `<h1>` … `<h6>` |
| `block`, `style` `blockquote` | `<blockquote><p>…</p></blockquote>` |
| `block` with `listItem` (`bullet`, `number`, anything else as `bullet`) and `level` | items in `<ul>` / `<ol>`, deeper `level`s nested inside the previous `<li>` |
| span decorators `strong`, `em`, `code`, `underline`, `strike-through` | `<strong>`, `<em>`, `<code>`, `<u>`, `<s>` |
| a `markDefs` annotation of `_type` `link` with `href` | `<a href>` |
| any other annotation (internal links, custom marks) | the text |
| `image` block (`asset._ref`) | the figure of 5.2: `alt` the block's `alt`, caption its `caption`, both when strings |
| `code` block (`@sanity/code-input`: `code`, `language`) | `<pre><code class="language-<language>">…</code></pre>` |
| any other custom block | nothing |

### 5.5 Strapi Blocks

The node types of Strapi's Blocks editor, as `@strapi/blocks-react-renderer` types them
(<https://github.com/strapi/blocks-react-renderer/blob/main/src/BlocksRenderer.tsx>):

| Node | HTML |
| --- | --- |
| `paragraph` | `<p>` |
| `heading` with `level` 1-6 | `<h1>` … `<h6>` |
| `list` with `format` `unordered` / `ordered`, `list-item` | `<ul>` / `<ol>`, `<li>`; a nested `list` goes inside the previous `<li>` (or a new one when it comes first) |
| `quote` | `<blockquote><p>…</p></blockquote>` |
| `code` | `<pre><code>…</code></pre>` (Blocks code has no language) |
| `image` | the figure of 5.2: `alt` `alternativeText`, caption `caption`, identity as Strapi media (4.3) |
| `link` with `url` | `<a href>` |
| `text` with `bold`, `italic`, `underline`, `strikethrough`, `code` | `<strong>`, `<em>`, `<u>`, `<s>`, `<code>` |
| any other node | its children's text |

### 5.6 What EmDash and WordPress make of it

| HTML | EmDash Portable Text (core converter) | WordPress |
| --- | --- | --- |
| `<p>`, `<h1>`-`<h6>`, `<blockquote>`, lists | the matching blocks (the core's own heading rule applies) | as written |
| `<pre><code class>` | a code block with its language | as written |
| `<figure><img data-flux-attachment-id>` | an image block, the image imported once by its identity | `<img>` rewritten to the imported attachment, `data-flux-*` removed |
| `<table>` | rows flattened to `a \| b` lines (no table block) | a table |
| `<sup>`, `<sub>` | superscript and subscript marks | as written |
| Ghost's card markup, `<iframe>` | known tags kept, active content removed and reported | `wp_kses_post` rules |

## 6. The presets

Each preset sets `sources` to its connector's kind and has one variant, which requires `_id` and `_type`. `key` is
`_id`; `rules` is `{ "mode": "upsert" }`. EmDash match names are listed per role in the files; WordPress targets are
below.

### 6.1 Ghost (`ghost`): exact

| Role | Mapping | Reads | WordPress |
| --- | --- | --- | --- |
| slug | `slug` | `slug` | (`post_name`) |
| `publishedAt` | top level | `published_at` (ISO) | (`post_date_gmt`) |
| `title` | `text` | `title` | `post_title` |
| `content` | `portableText`, `html`, `images: "import"`, `imageErrors: "drop"` | `html` | `post_content` |
| `summary` | `text` | `custom_excerpt`, else `excerpt` | `post_excerpt` |
| `image` | `image`, `alt` from `feature_image_alt` | `feature_image` | `post_thumbnail` |
| `image_caption` | `text` | `feature_image_caption` | `meta:feature_image_caption` |
| `author` | `text` | `primary_author` | none |
| `source_url` | `text` | `url` (the old address, for redirects) | `meta:source_url` |
| `canonical_url` | `text` | `canonical_url` | `meta:canonical_url` |
| `seo_title`, `seo_description` | `text` | `meta_title`, `meta_description` | `meta:seo_title`, `meta:seo_description` |
| `featured` | `boolean` | `featured` | `meta:featured` |
| `updated` | `date` | `_updatedAt` | `meta:updated` |
| `tags` (taxonomy) | `create: true` | the names of `tags` whose `visibility` is `public` (Ghost's `#internal` tags left out) | `post_tag` |

### 6.2 Contentful, Sanity and Strapi: common names

These three models are the user's own. Each role reads the first non-empty of the usual field names, by expression
(`title ? title : name ? name : headline`), so a typical blog model maps in one step and anything else is listed as
unmatched with its expression ready to edit (Wave 1 §2.4).

| Role | Mapping | Contentful reads | Sanity reads | Strapi reads | WordPress |
| --- | --- | --- | --- | --- | --- |
| slug | `slug` | `slug`, else `title` | `slug` (already the `current` string), else `title` | `slug`, else `title` | (`post_name`) |
| `publishedAt` | top level | `publishDate`, `publishedAt`, `date`, else `_createdAt` | `publishedAt`, else `_createdAt` | `_publishedAt` | (`post_date_gmt`) |
| `title` | `text` | `title`, `name`, `headline` | same | same | `post_title` |
| `content` | `portableText`, `html`, images imported | `body`, `content`, `richText`, `text` | `body`, `content`, `text` | `content`, `body`, `blocks` when a string | `post_content` |
| `summary` | `text` | `description`, `excerpt`, `summary` | `excerpt`, `description`, `summary` | `description`, `excerpt`, `summary` | `post_excerpt` |
| `image` | `image`, `alt` from the attachment's `description` or `alt` | `heroImage`, `featuredImage`, `image`, `coverImage` | `mainImage`, `image`, `coverImage` | `cover`, `image`, `featuredImage` | `post_thumbnail` |
| `author` | `reference`, `match: "key"` | `author` | `author` | `author` | none |
| `updated` | `date` | `_updatedAt` | `_updatedAt` | `_updatedAt` | `meta:updated` |
| `tags` (taxonomy) | `create: true` | `tags` (strings), else `_tags` | `tags` (strings) | `tags` (strings) | `post_tag` |

`author` links to entries imported from the author type with key `_id`; the docs say to import authors first. Linked
categories stored as entries are references, not taxonomy terms (section 11 D6).

### 6.3 Fixtures

Sample connector outputs (`docs/shared/fixtures/presets/<case>.jsonl`) and what each preset gives
(`<case>.expected.json`, generated from the EmDash engine, Wave 1's layout), plus `preset-cases.json` cases applying
each preset to the Wave 1 blog collection and to a collection with only `title`.

## 7. Auth and OAuth

| CMS | Wave 6 auth | Where OAuth would fit |
| --- | --- | --- |
| Contentful | Delivery or preview token (Bearer) | Contentful's OAuth issues Content Management API tokens on a user's behalf (implicit flow, `https://be.contentful.com/oauth/authorize`, scopes `content_management_read`/`_manage`, <https://www.contentful.com/developers/docs/extensibility/oauth/>). A later "Connect Contentful" button could use it to list spaces and environments and create a delivery key, so the user pastes nothing. It needs Wave 5's redirect handling and a registered OAuth app. Not needed to read content. |
| Sanity | Robot token, or none for a public dataset | Sanity documents no OAuth for third-party apps on the content API; robot tokens are the documented route. None. |
| Strapi | API token, or public permissions | None: Strapi's OAuth providers sign in end users, not API clients. |
| Ghost | Content API key or Admin API key (HS256 JWT) | None: integrations use keys or staff access tokens. |

So Wave 6 doesn't wait for Wave 5. Secrets (`token`, `contentKey`, `adminKey`) are stored in each platform's credential
store and never written to `config` (the secret names join `connectors.md` §2's list).

## 8. Outbound hosts

| Host | Used by | Rule |
| --- | --- | --- |
| `cdn.contentful.com`, `cdn.eu.contentful.com`, `preview.contentful.com`, `preview.eu.contentful.com` | Contentful | Pinned, chosen by `region` and `api`. |
| `<projectId>.api.sanity.io` | Sanity | Pinned pattern: `projectId` checked against its rule before the host is built. |
| The Strapi base URL, the Ghost admin domain | Strapi, Ghost | The core's guard (Wave 3 §3.1, `connectors.md` D15): public addresses only, private ones in development, no redirect followed. |
| `images.ctfassets.net`, `assets.ctfassets.net` and the like, `cdn.sanity.io`, the Strapi upload host, Ghost's image host | The core's media download | Not the connector: the core's media fetch and its guard. |

The Pro README's "Outbound hosts" table gains these rows.

## 9. Locales

- **Contentful** and **Strapi**: `locale` picks one locale per source; `_id` is the same in every locale. A second
  template for another locale sets `translationOf: { "from": "_id", "locale": "<default>" }`, which the EmDash Map step
  proposes (section 3.2). Contentful applies its fallback chain, so an empty field in a locale reads its fallback's
  value (<https://www.contentful.com/developers/docs/tutorials/general/setting-locales/>).
- **Sanity**: document-level translations have one document per language with its own `_id`; `language` filters them,
  and `baseLanguage` writes `_translationOf`, which `translationOf` reads. Field-level translations (the internationalized
  array plugin) are picked by `language`, in both the plugin's v5 shape (`language`) and its v4 shape (`_key`)
  (localization page).
- **Ghost** has no locales.
- **WordPress** ignores `translationOf` and keeps it (`template-format.md` §5). Each locale imports as its own posts.

## 10. Child records

- No preset writes `children` (D5).
- The connectors keep embedded arrays of objects, normalised but not flattened: Sanity object arrays (FAQ items,
  steps), Strapi repeatable components and dynamic-zone items (with `__component`), Contentful `Object` fields. A child
  map reads them as `template-format.md` §13 describes, `$parent._id` building child keys.
- Contentful references to other entries are IDs, not embedded objects: such "children" are imported as their own
  content type and linked by `reference`.
- The Strapi and Sanity docs pages each show one child map (Strapi FAQ components, Sanity steps).

## 11. Deviations

- **D1. Dedicated connectors, not presets over existing connectors.** The programme table says the wave "builds on
  presets". The URL source and the GraphQL connector were checked first:
  - *Contentful* over the URL source (offset paging with `skip`/`limit`) loses `includes` after page 1 (the merged file
    keeps only page 1's keys outside the records, `template-format.md` §10), so assets can't be resolved; rich text is
    JSON. Its GraphQL API returns rich text as `json` plus `links`, unresolved.
  - *Sanity* GROQ paging by `_id` isn't one of the URL source's paging kinds; its GraphQL API exists only when the
    project deploys one, and gives Portable Text as raw JSON.
  - *Strapi* nearly works over the URL source (`page` paging, a Bearer header, `populate=*`), but Blocks are JSON,
    media URLs are relative, and Strapi 4 and 5 differ in shape.
  - *Ghost* works over the URL source for public posts with a Content key, but members-only posts need the Admin key's
    JWT, which a URL source can't mint.
  *Recommendation:* a thin connector per CMS writing API records, and a preset per CMS over it. The presets still carry
  the field mapping, as the programme intended.
- **D2. A free-core change to the preset format** (`sources`). Without it every preset is offered on every source, and
  most choices answer `PRESET_NO_MATCH`. *Recommendation:* accept; it is optional, additive and dormant without Pro.
- **D3. Rich text goes through HTML, Sanity included.** EmDash stores Portable Text, so Sanity's could be passed
  through, but its images reference assets, its custom types are site-specific, and WordPress needs HTML.
  *Recommendation:* one HTML mapping per format in Pro (section 5); direct Portable Text for Sanity can follow if users
  ask for custom blocks.
- **D4. No OAuth.** The programme table lists OAuth among Wave 6's foundations; none of the four needs it to read
  content (section 7). *Recommendation:* ship on keys and tokens; a "Connect Contentful" flow can follow Wave 5.
- **D5. No `children` in presets.** A child map needs a child collection the preset can't name, and the shapes differ
  per site. *Recommendation:* connectors keep embedded arrays mappable as children; the docs show how.
- **D6. Linked categories are references, not terms.** Turning a linked entry into a term name would need its display
  field, which the CDA's link resolution, Sanity and Strapi read-only tokens don't give reliably. *Recommendation:*
  taxonomies from string lists, Contentful tags and Ghost tags; linked category entries import as their own type and
  link by `reference`.
- **D7. Strapi Markdown or Blocks.** Both become strings in the output (Blocks as HTML), and a read-only token can't
  read the field type. *Recommendation:* the preset maps `content` as HTML (Strapi 5's default rich-text editor is
  Blocks); for a Markdown field the user switches the mapping's format to Markdown. The form's help and the docs say so.
- **D8. Change detection is a count and a newest time, not exact.** *Recommendation:* the check of section 4.5, a full
  fetch at least every 24 hours and with every `force`, as Airtable does (`connectors.md` D14).
- **D9. Strapi 4 is read too.** It costs one flattening step and two fixtures, and many sites still run it.
  *Recommendation:* read both; owner question 4 can drop it.
- **D10. Ghost embeds are lost.** Ghost's embed cards hold `<iframe>`s, which both platforms remove as active content.
  *Recommendation:* accept for Wave 6 and say so in the docs; turning embed cards into links would need an HTML parser
  in both Pro plugins.

## 12. Facts this design relies on

| # | Fact | Status |
| --- | --- | --- |
| F1 | Contentful CDA: Bearer token, `cdn.eu.contentful.com` for EU, 55 req/s uncached (78 paid), cursor pagination, `include` up to 10, `notResolvable` errors, 7 MB responses. | CDA reference, links and technical limits pages (2026-12-23). |
| F2 | `preview.eu.contentful.com` exists for EU preview. | **Not found in the docs read.** Confirmed at capture or by the owner; without it, `api: "preview"` with `region: "eu"` is refused as `BAD_CONFIG`. |
| F3 | Cursor pagination works with `content_type`, `locale` and `include`. | **Not stated.** If not, the connector uses `skip`/`limit` ordered by `sys.createdAt,sys.id` (the fixtures cover both). |
| F4 | The CDA answers `400` for a response over 7 MB. | **Status not documented.** The halving rule triggers on any `400` whose message mentions the size. |
| F5 | Sanity `v2025-02-19` defaults to `published`; 500 req/s per IP; `_id` paging. | Query, limits and pagination pages. |
| F6 | The shape of `translation.metadata` items (language key and `value` reference). | **Partly documented.** Pinned by fixtures from the plugin's README; confirmed in the owner's test project. |
| F7 | Strapi read-only tokens can't read content types. | API tokens page ("only `find` and `findOne`"). |
| F8 | Strapi media `size` is in KB. | Common knowledge from Strapi's upload plugin; **confirmed at capture**. |
| F9 | Ghost Content API hides members-only `html`. | Ghost forum answers, not an official doc page. The Admin path doesn't depend on it. |
| F10 | Ghost Admin `formats=html` returns `html`. | Forum answer and the Content API parameters page; pinned by fixtures, confirmed at capture. |

## 13. Articles

Eight guides, after the release is live, under `src/content/docs/guides/`, each following the programme design and the
guides design: the keyword check first (it may prefer "migrate … to …" over "import … into …"), real screenshots and
animations only, a top and an end `GuideCTA`, links to the docs page, `/pricing/` and the other platform's article.

| Slug (the keyword check may change it) | Angle | Free first |
| --- | --- | --- |
| `migrate-contentful-to-emdash` | Content types to collections, Rich Text to Portable Text, assets to the Media Library, locales as translations | Contentful's CLI export JSON can be read as JSON by the free plugin, without rich text, assets or links |
| `migrate-contentful-to-wordpress` | The same into posts and pages | As above |
| `migrate-sanity-to-emdash` | Portable Text and images, references, document translations | A GROQ query URL works as a free JSON source for flat fields |
| `migrate-sanity-to-wordpress` | The same into posts | As above |
| `migrate-strapi-to-emdash` | Blocks and media from a Strapi 5 API, dynamic zones as child records | The free URL source pages the REST API with a token; Blocks and relative media need Pro |
| `migrate-strapi-to-wordpress` | The same into posts | As above |
| `migrate-ghost-to-emdash` | Posts, pages, tags and members-only content, old URLs kept for redirects | Ghost's RSS feed and Content API work as free sources for public posts |
| `migrate-ghost-to-wordpress` | The same into WordPress | As above |

## 14. Owner actions

- **Accounts for article capture** (no automated test uses them): see the plan's open questions 1 and 2.
- **Releases.** The go for each publish: the next minor of `@fluximporter/emdash` and Flux Importer for WordPress (the
  `sources` key), `@fluximporter/emdash-pro`, and Flux Importer Pro for WordPress. The licence service doesn't change.
- **Search Console.** Request indexing of the eight articles after they publish.
- **D1-D10.** Accept or overrule.

## 15. References

- Programme design: `docs/superpowers/specs/2026-12-22-pro-integrations-design.md`; Wave 1 and Wave 3 appendices.
- Contentful: CDA <https://www.contentful.com/developers/docs/references/content-delivery-api/>; links
  <https://www.contentful.com/developers/docs/concepts/links/>; rich text
  <https://www.contentful.com/developers/docs/concepts/rich-text/>; rich-text types
  <https://github.com/contentful/rich-text/tree/master/packages/rich-text-types/src>; locales
  <https://www.contentful.com/developers/docs/tutorials/general/setting-locales/>; images
  <https://www.contentful.com/developers/docs/concepts/images/>; technical limits
  <https://www.contentful.com/developers/docs/technical-limits/>; errors
  <https://www.contentful.com/developers/docs/references/errors/>; OAuth
  <https://www.contentful.com/developers/docs/extensibility/oauth/>.
- Sanity: query API <https://www.sanity.io/docs/http-reference/query>; auth
  <https://www.sanity.io/docs/content-lake/http-auth>; paging <https://www.sanity.io/docs/content-lake/paginating-with-groq>;
  limits <https://www.sanity.io/docs/content-lake/technical-limits>; image URLs
  <https://www.sanity.io/docs/apis-and-sdks/image-urls>; localization <https://www.sanity.io/docs/studio/localization>;
  Portable Text <https://github.com/portabletext/portabletext>.
- Strapi: REST <https://docs.strapi.io/cms/api/rest>; paging <https://docs.strapi.io/cms/api/rest/sort-pagination>;
  populate <https://docs.strapi.io/cms/api/rest/populate-select>; API tokens
  <https://docs.strapi.io/cms/features/api-tokens>; content types
  <https://docs.strapi.io/cms/features/content-type-builder>; Blocks types
  <https://github.com/strapi/blocks-react-renderer/blob/main/src/BlocksRenderer.tsx>.
- Ghost: Content API <https://docs.ghost.org/content-api>; posts <https://docs.ghost.org/content-api/posts>; pagination
  <https://docs.ghost.org/content-api/pagination>; parameters <https://docs.ghost.org/content-api/parameters>; Admin API
  <https://docs.ghost.org/admin-api>; members-only HTML (forum)
  <https://forum.ghost.org/t/content-api-hides-html-for-members-only-posts/21386>.
