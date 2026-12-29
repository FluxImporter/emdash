# Connector fixtures

Recorded API exchanges for the HTTPS connectors (`docs/shared/connectors.md` §2.6, §2.7, §2.9 to §2.11, §2.14 to
§2.18, §2.23 to §2.25, §2.27 to §2.29, §3.3 to §3.6 and §4), and what each fetch must give, plus the rich-text cases in `../rich-text/` (below).
**They are hand-written and normative**, like the preset files: nothing generates them, and `shared-fixtures.mjs`
neither compares nor removes them. Its `--check` checks their shape only: every `exchange.json` is valid JSON; every
`notion-blocks/<case>.json` has its `<case>.html` (and the other way round); every `../rich-text/<kind>/<case>.json`
is valid JSON and has its `<case>.html` (and the other way round); every `wxr/<case>.xml` has its `<case>.jsonl`,
unless its `<case>.config.json` expects an error or is a picker case, and then has none; and every `mirror/<case>/` has
`previous.jsonl`, `listing.json`, `fetched.jsonl` and `expected.jsonl`. Both Pro plugins replay every case from pinned copies
(EmDash Pro: `packages/connectors/test/fixtures/shared/`; WordPress Pro: its own pinned copy), each with the emdash
commit it came from in a `SOURCE` file. **A changed fixture is a contract change** (`../README.md`).

Automated tests use these recordings, never live accounts. The responses follow the APIs' documented shapes
(Sheets `spreadsheets.get` and cells, Drive `files.get`, Google's token endpoint and error bodies; Airtable list
records, base schema, field model and errors; the design appendix's §12 lists the pages). The Wave 3 recordings follow
S3's ListObjectsV2, GetObject, ListBuckets and error XML, the GraphQL response format, and Notion's `2026-12-01`
data source, query, page, block, property item, search and error shapes (the Wave 3 design appendix's §14 lists the
pages). The Wave 6 recordings follow the Contentful Content Delivery API, Sanity's HTTP query API, Strapi 5's REST API
and Ghost's Content and Admin APIs as their reference pages document them; they are doc-derived: the Contentful
and Sanity ones are re-recorded from real responses at the live check, and the Strapi and Ghost ones against the local
Docker emulators at Task 17, before the release ("Wave 6", below).

## Layout

```
google-auth/                      the test key and the signed JWT (below)
google-sheets/<case>/exchange.json, expected.*
airtable/<case>/exchange.json, expected.*
s3/<case>/exchange.json, expected.json, object.bin    (Wave 3, below)
s3-sigv4/cases.json
graphql/<case>/exchange.json, expected.*
graphql-documents.json
notion/<case>/exchange.json, expected.*, previous.jsonl
notion-blocks/<case>.json, <case>.html
notion-properties.json
contentful/<case>/exchange.json, expected.*            (Wave 6, below)
sanity/<case>/exchange.json, expected.*
strapi/<case>/exchange.json, expected.*
ghost/<case>/exchange.json, expected.*
akeneo/<case>/exchange.json, expected.*                (Wave 7, below)
hubspot/<case>/exchange.json, expected.*              (Wave 7, below)
ghost-jwt.json                                         the Ghost Admin token vector
odoo/<case>/exchange.json, expected.*                 (Wave 7, below)
html-attributes.json                                   data-flux-* neutralising (Wave 7, below)
webflow/<case>/exchange.json, expected.*               (Wave 7, below)
drupal/<case>/exchange.json, expected.*                (Wave 7, below)
../rich-text/contentful/<case>.json, <case>.html       Wave 6 rich text (below)
../rich-text/sanity/<case>.json, <case>.html
../rich-text/strapi/<case>.json, <case>.html
google-drive/<case>/exchange.json, expected.json, object.bin    (Wave 7, below)
dropbox/<case>/exchange.json, expected.json, object.bin
onedrive/<case>/exchange.json, expected.json, object.bin
wordpress/<case>/exchange.json, expected.*, previous.jsonl    (Wave 5, below)
wxr/<case>.xml, <case>.jsonl, <case>.config.json
mirror/<case>/previous.jsonl, listing.json, fetched.jsonl, expected.jsonl, hints.json
html-entities.json
```

### `exchange.json`

```json
{
	"config": { "base": "appFluxImporter01", "table": "tblProducts000001" },
	"secrets": { "token": "test-airtable-token-not-real" },
	"previous": { "at": "…", "sha256": "…", "state": { … } },
	"now": "2027-01-01T00:00:00.000Z",
	"requests": [
		{
			"method": "GET",
			"host": "api.airtable.com",
			"path": "/v0/meta/bases/appFluxImporter01/tables",
			"query": [],
			"response": { "status": 200, "headers": { … }, "body": { … } }
		}
	]
}
```

- `config`: the connector's configuration without its secrets, as `connectors.md` §2.6 and §2.7 define it.
- `secrets`: each secret by its name, with a test value. A value `{ "fixture": "google-auth/service-account.json" }`
  stands for the service-account JSON key built from `google-auth/` (below), as text.
- `previous` (optional): the last successful fetch the connector gets back, as `LastFetch` on EmDash
  (`connectors.md` §4.1): `at`, `sha256` (of that fetch's output) and `state`. Absent: no previous fetch, which is
  also what a fetch with `force` sees.
- `now`: the clock, a UTC instant. Every Sheets case uses the Google auth clock (2027-01-01T00:00:00Z, below), so its
  token request carries `google-auth/expected.jwt`.
- `requests`: every request the connector must make, in order, each with the response to give it. A request is
  compared by `method`, `host`, `path` and `query`, the decoded query parameters as `[name, value]` pairs in any
  order (a repeated name counts each time). A request the list doesn't have, in that place, fails the case, and so
  does a request left over at the end. Optional keys:
  - `form`: the decoded `application/x-www-form-urlencoded` body of a POST, as pairs, compared like `query`;
  - `wait`: `{ "min", "max" }` in milliseconds, the back-off the connector must wait before sending this request
    because of the answer before it (a `429`, `5xx` or a rate limit). Airtable's own pacing (4 requests a second)
    comes on top and isn't pinned.
- `response`: `status`, `headers` (lowercase names) and `body`. A JSON `body` is sent as JSON text; a string body is
  sent as it is.

Request headers aren't compared, unless a request has `headers` (Wave 3, below). Each suite checks its own:
`Authorization: Bearer <token>` on Airtable requests and on Google requests made with a service account; on Google
requests made with an API key, the key only as `key=` and in no header.

#### Wave 3 additions

Wave 3 adds optional keys (`connectors.md` §2.9 to §2.11; the Wave 3 design appendix's §9.1), which the replay
helpers on both platforms learn. A Wave 1 case has none of them and replays as before.

- `requests[].headers`: lower-case names, each compared exactly with the header the connector sent. Headers it
  doesn't list aren't compared. This pins SigV4's `authorization`, `x-amz-date`, `x-amz-content-sha256` and
  `x-amz-security-token`, Notion's `authorization` and `notion-version`, and GraphQL's `content-type`, `accept` and
  auth header.
- `requests[].body`: the request body, compared as parsed JSON (key order and spacing don't matter). GraphQL and
  Notion `POST`s have it.
- `requests[].rawQuery` (S3): the query string as sent, byte for byte, without the `?` (`""` for none). It is the
  SigV4 canonical query string (`connectors.md` §2.9, "Signing"), so a space is `%20` and the names are sorted. `query`
  still lists the same pairs decoded.
- `requests[].host` includes the port when the URL has a non-default one (`flux-fixtures.minio.example.com:9443`).
- `requests[].path` is the path as sent, percent-encoding included (`/flux-fixtures/exports/%C3%9Cn%C3%AFcode%20price…`,
  `/v1/pages/…/properties/fl%5Ds`). `query` stays decoded, so Notion's `filter_properties=%3AUPp` is
  `["filter_properties", ":UPp"]`, and an ID encoded twice (`%253AUPp`) fails the case.
- `response.bodyFile`: a file in the case folder whose bytes are the body, instead of `body` (S3 objects:
  `object.bin`).
- `response.delayMs`: how long the answer takes on the replay's clock. The clock moves on by that much before the
  response arrives, so a fetch's total (`connectors.md` §6) can run out during it (`notion/timeout-budget`).
- The replay's clock starts at `now` and moves on by each `wait` the connector makes and each `delayMs`, so a
  retried S3 request is signed at the later time (`s3/slow-down-retry`). Pacing (Notion's 350 ms) moves it too, and
  isn't pinned.
- `maxBytes`: the site's size limit for the case (`connectors.md` §5), in bytes. Absent: the platform's own.
- `previousFile`: a previous staged output in the case folder (`previous.jsonl`), which `readPrevious` (EmDash) or
  `previousFile()` (WordPress) answers. Absent: they answer `null`.
- `picker`: a picker route (`pro/s3/buckets`, `pro/notion/data-sources`). The case calls that picker with `config`
  and `secrets` instead of fetching, and `expected.json` is its answer: `{ "items": [...], "notice"?: "..." }`
  (`connectors.md` §2.8).
- `refresh`: `{ "ref": "<refresh>", "expected": { "url", "expiresAt" } | null }`. The case calls
  `refreshAttachment` with `ref` instead of fetching, and must make the case's requests and answer `expected`. Such
  a case has no `expected.*` file.

#### Wave 5 additions

Wave 5 adds an optional key (`connectors.md` §2.8 and §10; the Wave 5 design appendix's §11), which the replay helpers
on both platforms learn. A case without it replays as before. (The `push` key of that section comes with train 5D.
Train 5B needs no `fileField` key: the WXR cases have their own layout, below, whose `<case>.xml` is the file
`readFile` / `file()` serves.)

- `tokens`: scripted token-source answers, for a connector or picker whose configuration names an OAuth credential
  (`auth: "oauth"`). An object keyed by the `credential` field's name (`ProviderFetchInput.tokens.<field>` on EmDash,
  `FetchStepInput::tokens()` on WordPress, `ProviderContext.tokenSource(<credential name>)` for a picker), each a
  non-empty list of answers in order: `{ "token": "<access token>" }`, or `{ "error": "<code>", "message"?: "<text>" }`
  for a token source that fails (a refresh refused with `invalid_grant`, say). `get()` gives the current answer,
  starting with the first, as often as it is called; `invalidate()` moves to the next one. A case fails when the
  connector calls `invalidate()` with no answer left, so a case with one answer pins that the connector never
  invalidates. Token requests themselves aren't replayed here: they are the core's and the protocol's, pinned by
  `docs/shared/fixtures/oauth/token/`. Tokens are fake: `test-…-not-real`.

  Train 5C adds a second form (`connectors.md` §2.8, D51): `{ "kind", "profile", "shop"?, "answers": [ … ] }`, the
  token source's `kind`, `profile` and, for the `shopify` profile, `shop`, with the answers as above. The replay's
  token source carries them, so a case can pin a connector's refusal of a credential made for another provider or
  another store. A plain list gives the field's first kind and its profile (or `generic`), and no `shop`. Every
  Shopify case with a token source uses the second form.

#### Wave 6

Wave 6 (`connectors.md` §2.14 to §2.17; the Wave 6 design appendix,
`docs/superpowers/specs/2026-12-23-pro-integrations-wave-6-design.md`) adds no key: its cases use the Wave 1 and Wave 3
layout above as it is. Their conventions:

- **Doc-derived.** No Contentful, Sanity, Strapi or Ghost account existed when they were written, so every Wave 6
  recording is built from the providers' public API reference pages (the design appendix's §15 lists them), not
  captured from a live service. The owner accepted the one manual live check before the go (design appendix §12,
  question 1): once the capture accounts exist, the Contentful and Sanity exchanges are re-recorded from real
  responses, by hand, with the secrets replaced by these test values, and any fact that fails (F3, F3a, F4, F6, F8,
  F10) is fixed on both platforms before release. The Strapi and Ghost exchanges are re-recorded the same way against
  the local Docker Strapi 5 and Ghost of the release checks (Task 17), which settles F8, F10 and F12 in the fixtures
  themselves. Until then, treat a response body here as the documented shape, not as
  proof of it.
- **Clock and credentials.** Every case uses the clock `2026-12-01T12:00:00.000Z`. The tokens are
  `test-contentful-token-not-real`, `test-contentful-preview-token-not-real`, `test-sanity-token-not-real` and
  `test-strapi-token-not-real`. Ghost's keys must have Ghost's shape for the connector to accept them, so they are
  plainly made-up hex: the Content key `abcdef0123456789abcdef0123` and the Admin key of `ghost-jwt.json`. No service
  accepts any of them.
- **The Ghost token.** Every Admin API request carries `Authorization: Ghost <token>` with the token of
  `ghost-jwt.json`, which is the token for the cases' clock: `requests[].headers` pins it.
- **Guarded hosts.** Strapi and Ghost send every request through the core's guarded fetch (`connectors.md` §4.2, D15),
  as S3 and GraphQL do, and Contentful and Sanity through the plain one. A `guard-refused` case configures a URL the
  guard refuses in production (`http://127.0.0.1:1337`, `http://169.254.169.254`), has no request, and expects
  `CONNECT_FAILED`: the replay's guarded fetch refuses a literal loopback, private or link-local address, or a blocked
  name, as the core's guard does in production, so no recorded request is reached. That private addresses are allowed
  in development is each platform's own unit test.
- **What a case can't say.** A header a connector must not send isn't expressible (`requests[].headers` compares only
  the headers it lists), and nor is text a message must not contain. So each suite also checks: no `authorization`
  header in `sanity/public-no-token` and `strapi/public-no-token`; no Ghost token in the message of
  `ghost/jwt-echo-withheld`; no Content key in the message of `ghost/redirect-key-withheld` or `ghost/guard-refused`
  (EmDash's guard names only the host; WordPress's `HostGuard` message is held to the same rule); no e-mail address in any
  Ghost output.

#### Wave 7: Akeneo and Drupal

Wave 7 (`connectors.md` §2.22, §2.24 and §3.6) adds two things, for both:

- `allowPrivateNetwork: true`: the case runs as on a site whose guard allows private networks (development), so the
  connector accepts an `http` address with a secret (`ConnectorFetchInput.allowPrivateNetwork`). Absent: `false`.
- **`downloadHeaders` cases** (`download-headers-*`): `{ config, secrets, tokens?, now, origin, fresh?, requests,
  expected }`. `fresh: true` is passed on as `DownloadHeadersInput.fresh` (absent: `false`).
  The case calls the source's `downloadHeaders` with `origin` instead of fetching, must make the case's requests, and
  must answer `expected`, `{ "authorization", "expiresAt"? }` or `null`. Such a case has no `expected.*` file.

**Akeneo's recordings.** The exchanges were recorded from Akeneo PIM Community Edition v2026.5 with its `icecat_demo_dev` catalogue, the PIM's
time zone `Asia/Kolkata`, plus one disabled product, HTML with forged `data-flux-*` attributes, one PDF value and a
category without labels. They are trimmed to the records each case needs (so `attributes` and `categories` hold only
those used, and item properties the connector never reads, such as `associations`, are left out), with the host
`akeneo.example.com` and test credentials. Cases that need an answer the recording couldn't give are edited by hand:
the `429` (no rate limit on Community Edition), a download link or a `next` link on another origin, media codes
without or with several `_`, the `301`, the text (with a forged attribute in a non-WYSIWYG area) added to one product
for `wysiwyg-textarea`, and the collection added to one for `select-labels-linked-data`. `expected.*` are
written by the recording scripts' own reading of §2.22, not by a connector. A `rate-limited` request waits at least
`Retry-After`; `guard-refused` uses `https://169.254.169.254`, and `http-refused` expects `BAD_CONFIG` before any
request.

#### Wave 7: HubSpot

HubSpot's cases (`hubspot/`, `connectors.md` §2.25) add no key. `plain-text-data-flux-stripped` is a post whose plain
`name` holds a forged attribute.

- **Doc-derived.** No HubSpot account existed when they were written: every recording is built from HubSpot's public API
  reference and guide pages (`connectors.md` §2.25.1), not captured from the service. They are re-recorded from a
  developer test account at the article capture, with the token replaced by the test value. Until then treat a response
  body as the documented shape, not as proof of it. The `403` and `404` bodies follow the references' error schema with
  made-up messages, and the `FILE` value's shape isn't documented (`connectors.md` §2.25.4).
- **Clock and credentials.** The clock is `2026-12-01T12:00:00.000Z` and the token `test-hubspot-token`, which
  `requests[].headers` pins on every request but the public table's.
- **Pacing is pinned in `paced-100-ms`.** Every request after the first has `wait` `{ "min": 100, "max": 100 }`: the
  100 ms the connector keeps between requests (`connectors.md` §2.25.3).
- **What a case can't say.** Each suite also checks: no `authorization` header in `hubdb-public-portal`, and no e-mail
  address in any blog output, and no post's password in any output or message.

### `expected.*`

A case has exactly one of:

- `expected.jsonl` and `expected.state.json`: the fetch succeeded with a changed output. `expected.jsonl` is the staged
  file **byte for byte** (`connectors.md` §3.3): one JSON object per line, each followed by `\n`, keys in the
  connector's order, even a name that is an array index (`2026`), which a JavaScript object would move first; JSON as
  `JSON.stringify` writes it (no spaces, `/`, non-ASCII, U+2028 and U+2029 not escaped, numbers as JavaScript writes
  them; WordPress: `JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_LINE_TERMINATORS`). An empty sheet
  or table is a 0-byte file. `expected.state.json` is the `state` the fetch records.
- `expected.json` with `{ "error": "<code>" }`: the fetch failed with that code and staged nothing. With `message`,
  the error's message contains that text (the remedy the design asks for); other wording is each platform's own.
- `expected.json` with `{ "unchanged": true, "state": { … } }`: the fetch was unchanged, by the early check or because
  its output's SHA-256 equals `previous.sha256`, and records that `state`.

Wave 3 adds:

- A connector that records no `state` (GraphQL) has `expected.jsonl` without `expected.state.json`, and
  `{ "unchanged": true }` without `state`.
- `expected.json` with `{ "file": "<name>", "sha256": "<hex>", "state": { … } }` (S3): the fetch staged a changed
  file under that name, whose bytes are `object.bin` (`sha256` is theirs), and records that `state`.
- Notion's "unchanged" is decided by `state.stableHash` (`connectors.md` §4), not by `previous.sha256`: in
  `notion/unchanged-signed-urls` the plain hashes differ and the case is still unchanged.
- A picker case's `expected.json` is the picker's answer; a refresh case has none (above).

## Cases

Google Sheets (`connectors.md` §2.6), 17 cases: `typed-cells` (numbers, booleans, text, `DATE`, `DATE_TIME`, `TIME`, a
percent, an error cell, an empty cell; an empty row and a row with only an error cell are skipped), `header-row-3`,
`header-names` (blank, repeated and padded headers, a header named `_row`, a numeric header, a cell right of the
header), `blocks` (18,278 columns: blocks of 2 rows), `renamed-tab` (found by `sheetId`; its title holds a `'`),
`missing-tab`, `not-shared`, `excel-in-drive`, `api-not-enabled`, `api-key-restricted` (an API key whose API
restrictions leave out the Sheets API: `403 API_KEY_SERVICE_BLOCKED`, `AUTH_FAILED` naming the restriction),
`rate-limited` (`429`, then `200`), `unchanged`
(Drive's `modifiedTime` equal: no Sheets request), `api-key` (no token request, `key=` on each request),
`drive-unavailable` (Drive `403`: no early skip, the hash decides), `empty-sheet`, `dotted-header`,
`token-invalid-grant` (the token request carries `expected.jwt`; the endpoint answers `400 invalid_grant`:
`AUTH_FAILED`).

Airtable (`connectors.md` §2.7), 16 cases: `field-types` (every type of §2.7's table, a formula error, a select given as
an object, a button without a URL, an AI text in error), `empty-fields` (omitted fields are `null`, a checkbox `false`;
`""`, `0` and `[]` stay), `paging` (three pages), `view`, `iterator-expired` (`422 LIST_RECORDS_ITERATOR_NOT_AVAILABLE`,
restarted once), `rate-limited` (`429`, a 30 s wait, then `200`), `rate-limited-twice` (three `429`s: `RATE_LIMITED`),
`auth-failed` (`401`), `no-permission` (`403`), `table-gone`, `view-gone`, `check-unchanged` (one request),
`check-changed` (a full fetch follows), `full-due` (24 hours since the last full fetch: no check), `name-collision`
(fields named `_id` and `_createdTime`), `dotted-name`.

Every Wave 3 case uses the clock `2026-12-01T12:00:00.000Z` and obviously fake credentials: the S3 key ID
`AKIDEXAMPLE` with the secret `wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY` (AWS's SigV4 test-suite example, which
matches no provider's key pattern), the session token `test-session-token-not-real`, and the tokens
`test-graphql-token-not-real` and `test-notion-token-not-real`. No store, server or workspace accepts them.

S3 (`connectors.md` §2.9), 25 cases. Most use a generic S3-compatible endpoint, `https://storage.example.com`, in path
style: `single-key` (a plain key, listed with the key as `prefix`), `glob-newest` (the newest wins over the greatest
name; a `.txt` and a "folder" don't match), `glob-tie` (equal times: the greatest key in code-point order, `a` after
`B`), `list-paging` (two pages, a continuation token holding `/`, `+` and `=`), `no-match` (`NOT_FOUND`),
`too-large-listed` (`Size` 1,001 over `maxBytes` 1,000: no download), `unchanged` (path, size, time and ETag equal: no
download), `changed-etag` (only the ETag differs: downloaded), `access-denied`, `signature-mismatch`, `clock-skew`,
`no-such-bucket`, `wrong-region` (AWS `301 PermanentRedirect` with `x-amz-bucket-region`: `BAD_CONFIG` naming
`eu-west-1`), `authorization-header-malformed` (AWS `400` with only the body's `<Region>`: `BAD_CONFIG` naming
`eu-west-1`), `aws-virtual-host` (no endpoint: `flux-fixtures.s3.eu-central-1.amazonaws.com`),
`dotted-bucket-path-style` (no endpoint, a dotted bucket: path style on `s3.us-east-1.amazonaws.com`),
`r2-path-style` (an R2 account endpoint, region `auto`), `virtual-host-endpoint` (an endpoint with a port and a
trailing `/`, and `addressing: "virtual"`: `flux-fixtures.minio.example.com:9443`, `GET /`), `session-token` (`x-amz-security-token` sent and signed),
`special-chars-key` (a key with spaces, `+`, `%` and non-ASCII characters: listed as `encoding-type=url` writes it,
signed and fetched once-encoded), `folder-markers-ignored` (`exports/*` matches the newest key `exports/`, a folder
marker, which is never a file), `slow-down-retry` (`503 SlowDown`, 1 s, `500`, 2 s, then the listing, each request
signed at the replay's clock), `redirect-refused` (`307`: `CONNECT_FAILED`), `buckets-picker`,
`buckets-picker-denied` (`403`: no items and the notice).

GraphQL (`connectors.md` §2.10), 24 cases, all on `https://shop.example.com/graphql`: `no-paging`,
`cursor-relay-edges`, `cursor-nodes` (a named cursor variable beside the user's own `variables`), `offset` (stops on an
empty page), `offset-size-variable`, `union-keys` (keys in order of first appearance, `null` where missing),
`errors-array`, `partial-data-errors` (`errors` beside `data`: nothing imported), `data-null`, `request-error-400`,
`auth-401`, `bearer-auth`, `header-auth`, `throttled-extension` (`THROTTLED`: 2 s, then the page),
`rate-limited-429` (`Retry-After` waited 3 times, then `RATE_LIMITED`), `server-error-retry` (`502`, 2 s, then the
page), `records-missing`, `records-not-objects`, `has-next-without-cursor`, `repeat-cursor` (no third request),
`too-many-pages` (`maxPages` 2: the third page has records), `not-graphql-body` (HTML: no body text quoted),
`redirect-refused`, `unchanged-hash`.

Notion (`connectors.md` §2.11, §3.4 and §4), 33 cases, data source `11111111-1111-4111-8111-111111111111`:
`query-basic` (content read for each page, one empty), `query-paging`, `filter-properties-ids` (IDs holding `%XX`
sequences, sent once-encoded), `all-property-types`, `people-null-name`, `relation-has-more` (read in full from the
page property endpoint, two pages), `files-property`, `cover-and-icon` (a file cover with an encoded name, an emoji
icon, an external cover, a file icon, a native icon and a custom emoji: `null`), `content-blocks`, `content-nested`
(depth first), `content-paging`, `synced-block` (the original's children read), `synced-original-not-shared` (`404`
there: empty), `content-off`, `archived-included`, `name-collision` (properties named `_id` and `_cover`),
`dotted-name` (a property named `2026`, last in the schema Notion returns and first among the properties in the output),
`result-limit` (`request_status` `incomplete`: `TOO_LARGE`), `content-reuse` (a `previous.jsonl` with
four pages: one changed, one new since, and one whose time is unchanged but within 60 s of the previous start; block
requests for those three only, and the other two pages' content copied as it was),
`content-full-due` (25 hours since `fullAt`: every page's content read, and a block edited without moving its page's
time reaches the output), `unchanged-signed-urls` (a full refresh reads the same pages with new signed URLs in a
`files` property, a cover and an image: `{ "unchanged": true }` with the same `stableHash`), `rate-limited-retry-after`
(`429`, `Retry-After: 2`, then `200`), `rate-limited-blocked` (`public_api_request_blocked`: no retry),
`server-error-retry` (`502`, 1 s, `503`, 2 s, then `200`), `unauthorized`, `no-read-capability`, `not-shared`,
`validation-error`, `timeout-budget` (20 pages whose content takes 14.5 s each on the replay's clock: `TIMEOUT` with the
content of 16 of 20 pages read, under either reading of the 350 ms pacing), `picker-data-sources` (two pages, the
second `incomplete`: the notice), `refresh-block-file`, `refresh-property-file` (item 2 of a `files` property),
`refresh-gone` (the cover was removed: `null`).

Contentful (`connectors.md` §2.14 and §4), 32 cases, space `fluxspace001`, environment `master`. A fetch makes the two
checks first, then the schema, tags and entries requests: `entries-basic` (the default locale, unset, so no `locale`
parameter; a resolved hero image, an author link, an empty trailing paragraph in the rich text, a `Date` with an offset
written with `Z`), `paging-cursor` (`pages.next` in the documented form, without the environment; the next page on the
configured path with `pageNext` and `limit`), `paging-cursor-environment` (the same on environment `staging`: every
request stays on `/environments/staging/`, and the attachment IDs hash `staging`), `paging-cursor-limit-halved`
(page 2 refused as too big at 100, repeated at 50, and the rest of the fetch at 50), `all-field-types` (each type of
§2.14's table, and a `disabled` field left out), `field-types-key` (a Markdown `Text` body beside a `RichText` one, as
`_fieldTypes` shows), `rich-text-field`, `assets-resolved` (an image and a PDF without dimensions), `asset-not-resolvable`
(`notResolvable`: `null` in a link, left out of a list, nothing in rich text), `entry-link-unresolved` (entry links stay
IDs), `assets-stable` (one asset in two entries and in rich text: one ID), `asset-replaced` (the asset check moved and
the asset's `file.url` changed: a new ID for the same asset ID), `locale-fr`, `locale-fallback` (`fr-CA` falling back
to `fr`, as the CDA answers; a field neither has is `null`), `tags` (a tag the listing lacks gives its ID),
`preview-api`, `eu-region` (assets on `images.eu.ctfassets.net`), `eu-preview` (`preview.eu.contentful.com`, D32), `response-too-big` (refused at 100, 50, 25,
12 and 10: `TOO_LARGE` naming entries 1 to 10), `check-unchanged` (two requests), `check-changed-asset` (only the asset
check moved: a full fetch), `check-changed-same-output` (the same, with `previous.sha256` the output's own: unchanged,
with the new state), `full-due` (25 hours since `fullAt`: a full fetch though the checks are equal),
`rate-limited-reset` (`429`, `X-Contentful-RateLimit-Reset: 2`, then `200`), `rate-limited-thrice` (`429` waited 3
times, then `RATE_LIMITED`), `token-invalid`, `content-type-missing` (the check's `400 InvalidQuery` with
`unknownContentType`: `NOT_FOUND`), `bad-content-type-id` (`BAD_CONFIG`, no request), `name-collision` (Contentful
field IDs start with a letter, so none can take a metadata key's name: fields named `id`, `type`, `locale`, `tags`,
`createdAt` and `fieldTypes` stay as they are, with no `_2`), `picker-content-types`, `picker-locales`, `picker-content-types-eu-preview` (EU preview
on environment `staging`: the pickers use the fetch's host and environment).

Sanity (`connectors.md` §2.15 and §4), 23 cases, project `flux0proj`, dataset `production`: `documents-basic`,
`paging-by-id` (a full page of 500, then 2, the second page from `post-0500`), `portable-text-field`, `images-and-files`
(an image with `alt` and `caption`, a gallery, a PDF), `asset-missing` (an asset the assets query doesn't return:
`null`, and nothing in Portable Text), `references` (strong, weak, and a `drafts.` reference, which loses its prefix),
`slug-objects` (at the top level and nested), `nested-arrays` (object arrays with `_key`, Portable Text, images and
references inside them, and an array of arrays), `drafts-perspective` (`perspective=drafts`; a draft overlay's
`_originalId` left out), `drafts-no-token` (`BAD_CONFIG`, no request, D38), `language-filter` (no `baseLanguage`: a
document without the language field is read, with `_locale` `fr`), `field-level-i18n-v5` and `field-level-i18n-v4` (`language` picks the `fr`
value in the plugin's `language` and `_key` shapes; a list without `fr` is `null`; documents without a language field
pass the filter), `translation-of` (`baseLanguage` `en`: the strict filter, D35; the metadata in both shapes, a `drafts.` reference, and a
document with none: `null`), `public-no-token`, `union-keys` (keys in order of first appearance, `null` where missing;
`_originalId` and `_system` left out), `check-unchanged`, `check-changed`, `rate-limited` (`429`, `Retry-After: 2`,
then `200`), `token-invalid`, `dataset-missing`, `query-error` (a `languageField` of `in`, a GROQ keyword:
`BAD_CONFIG` with Sanity's description), `picker-types` (sorted; `sanity.*`, `system.*` and `translation.metadata`
left out).

Strapi (`connectors.md` §2.16 and §4), 31 cases on `https://cms.example.com`, collection `articles`: `v5-basic`,
`v4-refused` (the check answers in Strapi 4's `attributes` shape: `BAD_CONFIG`), `paging` (101 entries: pages of 100
and 1), `max-limit-lower` (the server answers pages of 2: three entries over `pageCount` 2), `blocks-field`,
`markdown-field` (a string, kept as it is), `media-relative-url` (`/uploads/…` made absolute; KB × 1,000; a PDF
without dimensions), `media-absolute-url` (an S3 URL kept, and the ID from it), `media-signed-url` (a private bucket's signed URL: `url`
kept with its query for the download, the ID from the URL without it, the same as `media-absolute-url`'s),
`media-protocol-relative` (`//cdn.example.com/…`, in a media field and in a Blocks image, takes the base URL's `https`, D34),
`media-field-wins-blocks` (one `hash` in a media field and in a Blocks image under another path: the
image takes the field's `url` and ID), `missing-values` (omitted or wrongly typed media fields and metadata are
`null`), `empty-page` (an empty page ends the read before `pageCount`),
`media-has-document-id` (media objects carry `documentId` and stay files), `same-file-cover-and-blocks` (one ID),
`relations` (a single relation, a list, `null` and `[]`), `components-and-dynamic-zone` (a component with its `id`
and a media field, a repeatable component, dynamic-zone items with `__component`), `locale` (`localizations` left
out), `draft-status` (`status=draft`; `_publishedAt` `null`), `populate-fragment` (its pairs on the entries request,
not on the check), `populate-refused` (`BAD_CONFIG`, no request), `base-path-prefix` (`https://example.com/cms`:
`/cms/api/…`, and `/uploads/…` made absolute as `https://example.com/cms/uploads/…`, D34), `public-no-token`, `check-unchanged`,
`check-changed`, `forbidden` (`403`: `AUTH_FAILED` with the remedy), `collection-missing` (`404`: `NOT_FOUND` with the
remedy), `guard-refused`, `redirect-refused` (`http` to `https`: the target cut to `https://cms.example.com`),
`picker-locales`, `picker-locales-forbidden` (`403`: no items and the notice).

Ghost (`connectors.md` §2.17 and §4), 26 cases on `https://blog.example.com`: `content-key-posts` (Ghost card markup
and a feature-image caption in HTML, kept as given), `content-key-pages`, `members-only-hidden` (the Content API's
empty `html` for a members-only post, written as given), `admin-key-posts`, `admin-email-only-sent` (status `sent`,
`email_only` `true`), `admin-status-all` (no status filter: a draft and a scheduled post), `paging` (101 posts:
`meta.pagination.next` 2, then `null`), `tags-and-authors` (an internal tag kept with its `visibility`; two authors,
whose Admin API e-mail addresses are dropped), `dates-with-offset` (`+02:00`, `-05:00` and `+01:00` written with
`Z`), `subdirectory-install` (`https://example.com/blog`: `/blog/ghost/api/…`), `jwt-reused` (the check answers `429` with
`Retry-After: 50` twice, so the page request comes 100 s into the fetch on the replay's clock, with no answer near the
15 s request limit, and every request carries the token of `ghost-jwt.json`: a connector that made a new token for
each request fails the case; renewal itself is each platform's unit test, `connectors.md` §2.17), `jwt-echo-withheld` (a `401` whose
message echoes the token: `AUTH_FAILED`, the token never quoted), `check-unchanged`, `check-changed`, `bad-key`,
`not-ghost` (`404` with an HTML page: `NOT_FOUND` with the remedy), `guard-refused`, `redirect-refused` (a custom
domain's Admin API redirected to `*.ghost.io`, which the message names), `redirect-key-withheld` (a Content API
redirect whose `Location` carries `?key=`: the message names `https://www.example.com` only), `rate-limited`
(`429`, `Retry-After: 2`, then `200`), `not-ghost-200` (a `200` HTML page from the public domain: `NOT_FOUND` with the
remedy), `rate-limit-no-retry-after` (`429` without `Retry-After`: a 2 s wait, then `200`), `bad-request-masked` (a
`400` naming an e-mail address: `CONNECT_FAILED`, the address as `***`), `primary-tag-internal` (an internal tag listed
first is never `primary_tag`; a post with only an internal tag has `null`), `content-key-status-null` (a Content API
answer that carries `status` and `email_only`: both written `null`), `malformed-post` (a post without an `id`:
`NOT_FOUND` with the remedy).

Akeneo (`connectors.md` §2.22), 43 cases: `token-then-products`, `simple-products`, `models-with-variants`,
`two-level-models`, `variants-out-of-order` (variants of two root models over three product pages),
`variant-model-filtered-out` (a warning), `search-after-paging`, `family-filter`, `enabled-only`,
`disabled-included`, `values-locale-and-scope`, `values-null-fallback`, `select-labels-linked-data` (a model takes its
labels from any listed product; an option no product has keeps its code), `price-and-metric`, `wysiwyg-textarea`,
`html-data-flux-stripped`, `plain-text-data-flux-stripped` (a text value that holds a forged attribute), `media-attachments`, `media-href-other-origin`, `media-filename-from-code` (under a path
prefix), `categories`, `categories-labels`, `check-unchanged`, `check-changed-model`, `check-changed-product`,
`check-timezone` (the filter's value is the PIM's own wall clock), `full-due`, `token-refused` (`422`),
`channel-locale-invalid`, `forbidden-resource`, `unprocessable`, `rate-limited`, `next-other-origin-refused`, `next-outside-path-refused`,
`http-refused`, `http-allowed-in-development`, `guard-refused`, `redirect-refused`, `picker-channels`,
`picker-locales`, `picker-families`, `download-headers-own-origin`, `download-headers-other-origin`.

## Wave 5, train 5B: WordPress, WXR and list and reuse

`connectors.md` §2.18 (the `wordpress` source) and §4.3 (list and reuse).

**Where the recordings come from.** The REST answers and the WXR 1.2 export were recorded on 2026-12-23 from a
throwaway local WordPress 7.1.5 container (the official `wordpress` image with MariaDB 11.4,
`WP_ENVIRONMENT_TYPE=local`), seeded with posts, pages, a `book` type with a `genre` taxonomy (registered on posts
too), an `event` type
registered under another namespace, a featured image, drafts, comments and an application password. They were then
trimmed (`_links`, `avatar_urls`, `media_details` and `class_list` removed), the container's address
`http://127.0.0.1:9471` replaced by `https://blog.example.com`, and the dates of the seeded draft and pending posts
moved before the clock. The container is gone; nothing in these files came from a live site. These parts are
**doc-derived**, written by hand from the REST API handbook and WordPress core's shapes rather than recorded:

- the generated posts of `paging-total-pages`, `total-changed-restart`, `total-changed-twice` and
  `page-past-last-restart` (100 to 201 posts, each cut to the fields the connector reads);
- the error items of `author-embed` (`rest_user_cannot_view`) and `no-featured-image` (`rest_post_invalid_id`);
- the reordered `wp:term` lists of `terms-by-taxonomy-not-index`, and the taxonomy named `featured_image` of
  `name-collision`;
- the third and fourth posts of the incremental cases, and the edits between their two fetches;
- the protected post of `protected-post`, built from the recorded second post as WordPress answers a protected post
  without its password (`content` and `excerpt` `""`, `protected: true`; the REST posts controller drops the
  "Protected: " prefix from `title.rendered`);
- the 3xx, 404 HTML, 400, 401 and 503 answers and the indexes of the discovery and error cases, among them
  `auth-401-wrong-password`'s `incorrect_password`, which follows core's `rest_application_password_check_errors`
  (the container answered a wrong password with `rest_forbidden_context` on the `context=edit` page instead, which
  `auth-401-header-dropped` records);
- **the taxonomies answer of most post cases.** The container registered `genre` on posts too, so its recorded
  `taxonomies?type=post` has `category`, `post_tag` and `genre`. Only `custom-taxonomy`, `terms-by-taxonomy-not-index`,
  `with-app-password-raw-title`, `without-password-entities`, `date-gmt-null-for-draft` and `status-param-refused`
  keep that answer; every other post case has it cut to `category` and `post_tag`, with the posts' third `wp:term`
  list and `genres` field removed to match. Each case is consistent with itself;
- the WXR 1.0 and 1.1 files, written from those versions' namespaces and element sets, and every WXR case but
  `wxr-1.2-posts`, built from the recorded export's items in WordPress's export format.

The owner's live WordPress site checks them at article capture, as Shopify's recordings are checked against a dev
store.

**Credentials.** The user is `editor` and the application password `test-wordpress-app-password-not-real`, so
`authorization` is `Basic ZWRpdG9yOnRlc3Qtd29yZHByZXNzLWFwcC1wYXNzd29yZC1ub3QtcmVhbA==`. Nothing looks like a real
application password (WordPress's are six groups of four characters); the unit test checks it, and decodes every
recorded `authorization` to check it is exactly that pair.

### `wordpress/<case>/`

`exchange.json`, `expected.jsonl` with `expected.state.json`, or `expected.json`, and `previous.jsonl` where the
exchange names it, as above. No key is new. In each:

- `config` is the source's configuration without `appPassword`, which is in `secrets`;
- the clock is `2026-12-01T12:00:00.000Z`;
- the site is `https://blog.example.com`, except in `redirect-to-www` (`https://example.com`), `password-over-http`
  (`http://blog.example.com`) and `guard-refusal` (`https://metadata.google.internal`, a name the guard blocks, so
  the case makes no request: the replay's guarded fetch refuses it as the core's guard does, section 4.2);
- an exchange records `host`, `path` and `query`, not the scheme, so `root-other-origin` pins the scheme rule by its
  error and by having no request after the discovery;
- the first request is always the discovery `GET /`, whose body the connector doesn't read;
- requests with a password list `headers.authorization`, and the discovery and probe requests never send one (the
  replay checks there is none, though `headers` can't say so);
- `expected.state.json` is the list-and-reuse state (`connectors.md` §4.3), so a full fetch's has `fullAt` equal to
  `startedAt`, and an incremental one keeps the previous `fullAt`;
- `previous.sha256` is the SHA-256 of `previous.jsonl`, and `previous.state.configHash` is the case's own
  configuration's hash, so only `full-refresh-due` is a full refresh.

Cases, 40:

- **Finding the API**: `discover-link-header` (three links in one `Link` header, the root's second, and a quoted
  `title="JSON, v2"` holding a comma), `discover-fallback-wp-json` (no
  link; the index lists `wp/v2`), `discover-rest-route` (`?rest_route=/`: every route in that parameter),
  `no-rest-api` (no link, and `/wp-json/` is an HTML 404: `NOT_FOUND`), `discover-same-host-redirect` (`/` redirects
  to `/en/` on the same host: not followed, and the `/wp-json/` probe decides), `root-other-origin` (a password, and
  a `Link` root on `http://`: `CONNECT_FAILED` "WordPress doesn't see this site as https…" before any authenticated
  request).
- **Reading**: `posts-basic`, `pages` (a child page with `parent` and `menu_order`; the taxonomies answer `{}`),
  `custom-type` (`book`, with the `genre` taxonomy and the `isbn` meta key), `paging-total-pages` (three pages of
  100, 100 and 1), `total-changed-restart` (`X-WP-Total` moves on page 2: page 1 again, and the second pass is the
  output), `total-changed-twice` (`CONNECT_FAILED`), `page-past-last-restart` (a post deleted between pages: page 2
  answers `400 rest_post_invalid_page_number`, so page 1 again, now the only page), `protected-post` (a protected
  post without the application password: empty content, `protected: true`).
- **Passwords and statuses**: `with-app-password-raw-title` (`context=edit`: the raw title, and the rendered
  content and excerpt, D42), `without-password-entities` (`title.rendered` and the term names decoded),
  `drafts-need-password` (`BAD_CONFIG`, no request), `status-param-refused` (a password whose user can't read
  drafts, or a host that drops the header: `400 rest_invalid_param` naming `status`, `AUTH_FAILED` naming both
  causes), `password-over-http` (`BAD_CONFIG`, no request).
- **Terms, images and meta**: `terms-by-taxonomy-not-index` (`wp:term[0]` is the custom `genre`), `custom-taxonomy`,
  `featured-image`, `no-featured-image` (`featured_media` 0, and an embed that is an error), `meta-show-in-rest` (a
  missing key is `null`; `footnotes`, which WordPress adds, is left out).
- **Values**: `author-embed` (an author WordPress won't embed: `name` and `slug` `null`), `date-gmt-null-for-draft`
  (a draft and a pending post whose `date_gmt` WordPress filled in: `null`), `name-collision` (a taxonomy named
  `featured_image`: `featured_image_2` and `featured_image_slugs`).
- **List and reuse**: `incremental-reuse` (one post edited: one `include` request, two lines reused byte for byte),
  `incremental-new-and-gone` (6 left out of the listing, and an `include=6` request after the changed posts' that
  answers none: gone), `incremental-skipped-confirmed` (the listing leaves out 6, which a post deleted and another
  published between its pages can do; `include=6` returns it as it was: kept, and unchanged by the bytes rule),
  `incremental-within-minute` (an unchanged `modified_gmt` 30 s before the previous start: read again), `full-refresh-due` (`fullAt` exactly 24 hours ago: a full read, no listing), `unchanged` (no
  `include` request: `{ "unchanged": true }`).
- **Errors**: `auth-401-header-dropped` (`401 rest_forbidden_context` on the `context=edit` page),
  `auth-401-wrong-password` (`401 incorrect_password` on the first request, `types/post`), `rest-no-route` (`event`,
  whose type answer names `tribe/v1`: `NOT_FOUND` with no page request), `redirect-to-www`, `server-error-retry`
  (`503`, 2 s, then the page), `guard-refusal`.
- **The picker**: `picker-post-types` (`post`, `page` and `book`; `attachment`, `nav_menu_item`, the `wp_` types and
  `event` left out).

### `wxr/`

One case per `<case>.xml`: the uploaded file, which `readFile` / `file()` serves for the `file` field (as often as the
reader opens it). The others:

- `<case>.config.json` (optional): `{ "config": { … } }`, the configuration without `file`; without it the
  configuration is `{ "mode": "wxr" }` with its defaults. With `"error"` (and `"message"`, text the message contains)
  the fetch fails with that code, and the case has no `.jsonl`. With `"picker": "pro/wordpress/post-types"` and
  `"items"`, the case is the picker's: the picker reader (`connectors.md` §2.8) serves the `.xml`, the picker answers
  exactly `items`, and the case has no `.jsonl`.
- `<case>.jsonl`: the staged output, byte for byte, as `expected.jsonl` above (0 bytes for no records).

The cases, 35: `wxr-1.2-posts` (the container's own export, whole), `wxr-1.1`, `wxr-1.0` (no `wp:author`, each term
twice), `pages-and-custom-type` (`page`, from a file with posts and books), `statuses-filter` (a pending post left out),
`featured-from-thumbnail-id` (the attachment after the post), `thumbnail-id-missing-attachment`, `terms-domains`
(keys in order of first appearance, `post_format` included, empty lists where a post has none), `custom-domain`
(`book` with `genre`), `meta-named-only`, `meta-serialised-array` (a list, an object, nesting, a serialised integer,
plain text, `d:1;`, `d:1.0;`, `d:-0;`, `d:1.0E+25;` and `d:1.5E-7;` as JavaScript writes them, and kept as strings: a broken value, `d:INF;`,
`d:NAN;`, an `i:` past 2^53, an `R:` reference and an `S:` string), `meta-serialised-object-kept-as-string`, `comments-approved-only` (pending and
trashed comments left out, a pingback kept), `comments-no-email-or-ip`, `zero-dates-null`, `entities-and-cdata` (a
title in entities, a title in CDATA kept as written, `]]>` split across CDATA sections, term names decoded),
`not-wxr`, `external-entity-refused` (an external entity in an internal subset: `BAD_CONFIG`, and nothing read),
`doctype-internal-entities-only` (nested entities, no external identifier), `doctype-external-dtd` (an external DTD,
no subset), `encoding-not-utf8` (`encoding="ISO-8859-1"`: `not-wxr`'s error), `utf8-bom` (a UTF-8 byte order mark and
`encoding="utf-8"`: read), `protected-post` (a non-empty `wp:post_password`: `protected: true`, and the password not
output), `no-items-of-type`, `undeclared-prefix` (`wxr-1.2-posts` with a channel-level `<atom:link rel="hub">`, two
`<itunes:…>` elements in an item and an `itunes:order` attribute on one of its terms, none declared: read, and
`wxr-1.2-posts`'s output), `leading-whitespace` (`wxr-1.2-posts` after a blank line and a line of spaces, before
`<?xml`: read, and its output), `control-characters` (`comments-approved-only` with a U+000B in the post's content
and a U+0008 in a comment, both written as themselves: dropped, and `comments-approved-only`'s output),
`control-characters-anywhere` (`wxr-1.2-posts` with a U+000B before the XML declaration and after the root,
`\r` U+000B `\n` in a post's content, a U+000C in a `wp:post_name` and in a `nicename`, and a U+0001 in a
`wp:post_type`'s start and end tags: all dropped before parsing, so its output with one `\n` in the content),
`nbsp-in-tag` (an NBSP between `category` and `domain`: `BAD_CONFIG`), `nbsp-in-name` (`<title` NBSP `>` and
`</title` NBSP `>`: `BAD_CONFIG`), `numbers-and-lone-cr` (`wxr-1.2-posts` with a lone `\r` in a post's content, that
post's `wp:menu_order` as `\r 3\t\r`, and the next post's as NBSP `7` and its `wp:post_parent` as `6abc`: `3`, `0` and
`0`, and `\n` in the content), `crlf-line-ends` (the whole of `wxr-1.2-posts` with `\r\n` line ends: its output, with
`\n` in the content),
`depth-64` (`wxr-1.2-posts` with 61 nested `<x>` elements in its first post, so the deepest element is 64 deep counting
`rss` as 1: read, and its output), `depth-over-64` (62 of them, one deeper: `BAD_CONFIG`, "nest more than 64 deep"),
and the picker's `picker-post-types` (`post`, `page` and `book`; the attachment, a `wp_navigation`, a `nav_menu_item`
and a hand-edited `Book Type` left out). A WXR case's state isn't pinned: `{ upload, configHash }` needs no fixture.

### `mirror/<case>/`

The list-and-reuse helper (`connectors.md` §4.3) on its own, with no API and no connector. Records are
`{ "_id", "modified", "title" }`. Each case has:

- `previous.jsonl`: the previous output (empty when there is none);
- `listing.json`: the inputs and what the helper must decide:
  - `keys`: `{ "id": "_id", "modified": "modified" }`, the record keys the helper is given;
  - `now`, `configHash` (this fetch's), `force`, and `previous`: `{ "state" }` or `null` (no previous output);
  - `listing`: what the listing answers, in the API's order, each `{ id, modified }`, or `null` when the plan makes
    no listing (a case fails if the helper asks for one then);
  - `plan`: `{ "kind": "full" | "list" | "hint-only", "fetch": "all" | [<IDs in order>], "confirm": [<IDs in
    order>], "unchanged" }`; `confirm` is the previous IDs the listing doesn't have, requested after `fetch`
    (`connectors.md` §4.3, "Confirming"), and `[]` without a listing;
  - `state`: the state the fetch records;
- `fetched.jsonl`: what the fetch of `plan.fetch` and `plan.confirm` returns, in any order, so the helper sorts
  (`connectors.md` §4.3; a hinted ID gone upstream is missing, and so is a confirmed ID that is really gone);
- `expected.jsonl`: the output, byte for byte;
- `hints.json` (train 5D): `{ "seq", "overflow", "rows": [{ "seq", "recordId" }] }`, the inbox the fetch read up to
  `seq` (design appendix §9.4).

Every case uses the clock `2026-12-01T12:00:00.000Z` and a previous start of `11:00:00.000Z`. The cases, 19:
`first-fetch`, `nothing-changed`, `one-changed` (the reused line for 3 keeps its escaped `"Caf\u00e9"`, which
parse-and-stringify would rewrite), `one-new`, `one-gone` (2 confirmed and not returned: gone),
`gone-confirmed-kept` (a post deleted and another published between the listing's pages: the listing leaves out 2
and has the new 4; 2 is confirmed and returned renamed, which the output writes instead of the previous
line), `within-minute-refetched` (an unchanged time 30 s before
the previous start), `within-minute-boundary` (exactly 60 s before the start counts, 61 s doesn't, a time after the
start counts), `refetched-identical` (the re-read line is byte for byte the previous one: unchanged by the bytes
rule), `full-due-24h` (exactly 24 hours), `config-changed`, `state-malformed-full` (a previous state without
`inboxMark`: a full refresh, unchanged by its bytes), `force` (equal bytes, and still not unchanged; neither platform
passes a previous file with `force`, so this input can't happen, and the case pins that the rule holds whatever the
helper is given), `order-by-id`
(9 before 10 before 100, and an ID listed twice), and for train 5D `hints-merge` (251 rows, so the fetch lists; a
hinted ID the listing doesn't have is gone), `hint-only-250` (exactly 250 rows: still hint-only),
`hint-gone-upstream`, `hint-only-skips-listing` (2 rows: no listing, a new ID added) and `overflow-full` (the
inbox's `seq` recorded after a full fetch).

### `html-entities.json`

`{ "cases": [{ "name", "input", "output" }] }`: a WordPress title or term name and what the entity decoder gives
(`connectors.md` §2.18.6): `wptexturize`'s and `esc_html`'s references, the six named entities, hexadecimal and
decimal references, one pass only, and what stays as written (other named entities, a missing `;`, invalid code
points, tags).

## Wave 5, train 5C: Shopify and WooCommerce

`connectors.md` §2.19 (the `shopify` source) and §2.20 (the `woocommerce` source). Both use the layout above and
the Wave 5 `tokens` key; products use list and reuse, so `expected.state.json` and `previous` follow the WordPress
cases' rules (`previous.sha256` is the SHA-256 of `previous.jsonl`, and `previous.state.configHash` the case's own
configuration's hash).

**`expected.warnings.json`** (new, optional): a JSON array of strings, one per warning the fetch must give, in order,
each contained in that warning's text (`connectors.md` D49). A case without it gives no warning. Both cores have the
warnings channel (the 5C core releases), so every replay helper checks it: the warnings in order, each containing its
entry. The cores' own tests check that each file's warnings pass their channel unchanged.

### `shopify/<case>/`

**Where they come from.** No Shopify store exists for the fixtures, so every Shopify answer is **doc-derived**: built
on 2026-12-24 from the `2026-10` GraphQL Admin reference (the objects and queries `connectors.md` §2.19.9 lists),
the rate-limit, response-code and access-scope pages, and the access-token pages. The `extensions.cost` values follow
the bound of §2.19.8 (`requestedQueryCost` as that section's table gives it, `actualQueryCost` an estimate), and the
error bodies of `401`, `402`, `404` and `423` the response-code page's descriptions. They are re-recorded by hand
against the owner's dev store at article capture, as the Wave 6 recordings are, and any fact that fails is fixed on
both platforms before 5C ships.

- The shop is `flux-fixture-shop.myshopify.com` (the custom domain `shop.example.com` in `custom-domain-refused`);
  every request is `POST /admin/api/2026-10/graphql.json`, whose `body` pins the document and variables byte for byte
  and whose `headers` pin `x-shopify-access-token`.
- **Credentials.** The token `test-shopify-access-token-1-not-real` (the secret `token`, or the first `tokens` answer),
  and `test-shopify-access-token-2-not-real`, the answer after `invalidate()` in `code-auth`. Nothing looks like a
  Shopify token (`shpat_…`, `shpca_…`). A token source names its kind, the `shopify` profile and the shop
  `flux-fixture-shop.myshopify.com`, except in the three refusal cases.
- Every answer carries `x-shopify-api-version: 2026-10`, except `version-fallforward-warning` (`2027-01`).
- Every `requests[].response.body` of a `200` carries `extensions.cost`.
- IDs are GIDs; CDN URLs carry a `?v=` query, which `media-identity` shows doesn't enter the media ID.

Cases, 40:

- **Auth**: `token-auth`, `client-credentials-auth` (`auth: "client-credentials"`, one `tokens` answer, never
  invalidated), `code-auth` (`auth: "authorization-code"`: a `401`, `invalidate()`, the same request with the second
  token), `credential-wrong-profile` (an `oauth2-client` token source of the `generic` profile: `BAD_CONFIG`, no
  request), `credential-other-shop` (a token source for `other-fixture-shop.myshopify.com`: `BAD_CONFIG` naming both
  shops, no request), `credential-no-shop` (a token source of the right kind and profile that names no shop:
  `BAD_CONFIG`, no request), `version-fallforward-warning` (the answer names `2027-01`: the records as usual and one warning).
- **Products**: `products-basic` (three products: three variants, two media and two collections; one each; two
  variants and no media), `products-paging` (seven products over two pages, the second with `after`),
  `variants-over-50-followup` (55 variants: one `FluxProductVariants` request after the page, `after` the page's
  `endCursor`), `images-over-10-followup` (12 media and 12 collections: one `FluxProductMedia` and one
  `FluxProductCollections` request), `variants-over-1000-refused` (1,050 variants: ten follow-ups, stopping once more
  than 1,000 are held, and the record written with 1,010, which the import fails with `too_many_children`),
  `metafields` (two keys; a product without the second has `null`), `inventory-forces-full` (a previous output with
  the same configuration, and still no listing; variants carry `inventoryQuantity`), `status-filter` (`["DRAFT",
  "ACTIVE"]`: `status:active,draft`, and the `configHash` of the ordered list), `media-identity` (one `MediaImage` as
  `featuredImage`, in `images` and as a variant's `image`: one ID; a file name with `%20` decoded),
  `products-mixed-id-lengths` (an older store's 9-digit ID beside 13-digit ones: Shopify answers in numeric order,
  and the output is in code-unit order, `…/8000000000001` before `…/932910392`), `status-lag-dropped`
  (`products-basic` with its second product a `DRAFT` on the `status:active` page, as a lagging search gives it: two
  records), `cursor-shared-by-followups` (`products-basic` with two products whose 10th collection is the same, so
  both collections connections end on one `endCursor`: two `FluxProductCollections` requests with it, both answered).
- **Collections, articles, pages**: `collections` (a manual collection with an image, a smart one with a `ruleSet`
  and no image), `collections-products-over-250` (260 products: one `FluxCollectionProducts` request after the page,
  250 handles, and a warning naming the collection), `articles` (a published article and a hidden one with `null`
  `publishedAt`, `author`, `summary` and `image`), `pages`.
- **List and reuse**: `incremental-reuse` (one product's `updatedAt` moved: one `FluxProductNodes` request, two lines
  reused), `incremental-nodes-batches` (seven changed products in batches of 5 and 2; one of them is `null` in its
  batch, deleted since the listing, so it is gone), `incremental-mixed-id-lengths` (the same mixed IDs: the listing in
  numeric order, the changed 9-digit and 13-digit products in one batch in code-unit order, the reused line placed by
  the same order), `unchanged` (the listing only).
- **Throttling**: `cost-wait` (page 1 leaves `currentlyAvailable` 400 under the 727 of the next page: a 3,270 ms wait),
  `throttled-then-ok` (`THROTTLED` with 227 available: a 5,000 ms wait, then the page), `throttled-exhausted` (four
  `THROTTLED` answers: `RATE_LIMITED`), `cost-wait-timeout` (`cost-wait` whose page 1 leaves 0 points at 1 a second:
  the 727 s wait doesn't fit in the 240 s total, so `TIMEOUT` with no second request).
- **Errors**: `access-denied-scope` (articles without `read_content`: `AUTH_FAILED` naming the scope),
  `unauthorized` (`401` with a token: no retry), `frozen-402`, `locked-423`, `shop-404`, `errors-beside-data`
  (`QUERY_FAILED`), `repeat-cursor` (page 2 gives page 1's `endCursor` again: `QUERY_FAILED`, no third request),
  `page-node-without-id` (`collections` whose second collection has no `id`: `NOT_FOUND`),
  `custom-domain-refused` (`BAD_CONFIG`, no request).

### `woocommerce/<case>/`

**Where the recordings come from.** The product, variation and category answers and every error body were recorded
on 2026-12-24 from a throwaway local WooCommerce 11.3.2 (the wordpress.org zip, sha256
`fc14c4f29b37ce23074bddd243784dcffdd4f991cfe87c24c2a5ff3278881455`) on the official `wordpress` image with MariaDB
11.4 (`WP_ENVIRONMENT_TYPE=local`), seeded with a simple product with a gallery, sale dates, stock, dimensions, tags
and meta; a variable product with three variations; a draft and a private product; categories, one a child with
`&` in its name; and API keys with Read, with Read for a subscriber, and with Write only. They were then trimmed
(`_links` and `price_html` removed), the container's address `https://127.0.0.1:9472` replaced by
`https://shop.example.com`, and the capture day's dates moved to 2026-11-20. The container is gone. The same
capture recorded that saving a variation, and an order-style stock change, move the parent's `date_modified_gmt`
(`connectors.md` §2.20.7, F8). These parts are **doc-derived**, written to the recorded shapes rather than recorded:

- the generated products of `paging`, `total-changed-restart`, `variations-paging` and `timeout-progress` (each cut
  to the fields the connector reads), and their variations;
- the edits between the two fetches of the incremental cases;
- the `429` answer of `rate-limited-429` (WooCommerce has no rate limit of its own; a host or plugin gives it);
- the discovery answer's HTML body.

- **Credentials.** The connector refuses a key that isn't WooCommerce's shape, so the keys are plainly made-up hex,
  as Ghost's are: the consumer key `ck_0123456789abcdef0123456789abcdef01234567` (in `config`) and the secret
  `cs_abcdef0123456789abcdef0123456789abcdef01` (in `secrets`). No store accepts them. Every authenticated request
  pins `authorization: Basic …` of that pair, except in `key-in-query`, whose requests carry `consumer_key` and
  `consumer_secret` last in `query`.
- The store is `https://shop.example.com` (`http://shop.example.com` in `http-refused`). The first request is always
  the discovery `GET /`, with no key, whose `Link` names the root `https://shop.example.com/wp-json/`.

Cases, 21:

- **Reading**: `products-basic` (the simple and the variable product), `paging` (101 products over two pages),
  `variable-with-variations`, `variations-paging` (101 variations over two pages), `variations-off` (`variations`
  `null`, and no variations request), `categories` (an escaped name decoded, a category image),
  `status-filter` (`["private", "publish"]`: `include_status=publish,private`; the answer also holds a draft, which
  is dropped), `meta-named` (three keys, the third on neither product: `null`), `images-and-featured` (the product
  image first, then the gallery).
- **List and reuse**: `incremental-reuse` (one product changed: one `include` request), `incremental-variations-refetched`
  (the variable product changed: its `include` request, then its variations), `unchanged`, `total-changed-restart`
  (page 2 answers `200 []` with `X-WP-Total` 100: page 1 again, now the only page).
- **Errors and limits**: `key-in-query`, `cannot-view-401` (no key arrived: `AUTH_FAILED` suggesting the key in the
  address), `cannot-view-403` (a subscriber's key), `auth-error-401` (a wrong secret: WooCommerce's message quoted),
  `no-route-404`, `rate-limited-429` (`Retry-After: 2`, then the page), `http-refused` (`BAD_CONFIG`, no request),
  `timeout-progress` (`delayMs` 14,500 on every answer after the discovery: the 240 s total runs out during the 16th product's
  variations, `TIMEOUT` naming 15 of 20).

## Wave 7: Odoo

`odoo/plain-text-data-flux-stripped` is a product whose `char` name holds a forged attribute.

## Wave 7: Webflow

### `webflow/<case>/`

The layout above, with no new key. **Doc-derived:** no Webflow account existed, so every recording is built from the
reference pages `connectors.md` §2.23 lists, not captured from the service; the error messages but the `429`'s are
made up in the documented shape. They are re-recorded from real responses when the Webflow article is captured. Every
case uses the clock `2026-12-01T12:00:00.000Z` and the token `test-webflow-token`, pinned in each request's
`authorization` header.

Webflow (`connectors.md` §2.23 and §4), 26 cases: `live-items`, `live-draft-changes` (a live item with `isDraft`
`true` is written `false`; an archived one is kept with `isArchived` `true`), `paging-offset` (101 items: `offset` 0
and 100), `paging-exact-hundred` (100 items: a second, empty page), `all-field-types` (every field type, and an item with
only a name and a slug; a `fieldData` key the schema lacks is left out), `option-names` (an ID not among the options is
kept, a missing value is `null`), `references`, `multi-image` (an empty and a `null` `alt`, an empty list, a missing
value), `rich-text`, `html-data-flux-stripped`, `plain-text-data-flux-stripped` (a `PlainText` value and an image's
`alt` that hold a forged attribute are neutralised too), `locale-id` (`cmsLocaleId` on the check and the items), `eu-region`,
`us-token-on-eu` (`401`), `total-absent-check`, `check-unchanged`, `check-changed`, `full-due` (the
check sees no change, but 24 hours have passed), `token-refused`, `collection-missing`, `bad-request`, `rate-limited`
(`429`, `Retry-After: 2`, then `200`), `paced-one-per-second` (each request's `wait` of 1,000 ms is the pacing, so the
replay's clock must count it), `picker-sites` (a site without a `displayName` is labelled with its `shortName`),
`picker-collections`, `picker-locales` (the primary locale first, a disabled one kept).

## Wave 7: Drupal

`drupal/`, 48 cases on `https://cms.example.com` (`connectors.md` §2.24), clock `2026-12-01T12:00:00.000Z`. Recorded
from the official `drupal:11` image (11.5.1) with `drush` 13.8.1, `simple_oauth` 6.1.5 and `paragraphs` 1.23.0, the
standard install with the article, tags, page and image-media recipes, and made-up content, then trimmed: resource
links, most revision attributes, `meta` other than a file's, and included resources no kept record reaches. The sign-ins
are `editor` with `test-drupal-password`, and the token `test-drupal-token-not-real` (`tokens`, field `credential`).

**Not as recorded**, each composed or edited from recorded answers, or written from the reference:

- `short-pages`: the middle page, empty with a next link. `include-derived-empty-field-missed`: the next link
  and the page after it.
- `formatted-text-processed`: a `<script>` added to one `value`, and `processed` removed from the other resource.
- `next-other-origin-refused`: the next link's host. `redirect-refused` and `forbidden`: the whole answer.
- `jsonapi-off` and `http-allowed-in-development`: the `404` is what the fresh install gave before JSON:API was
  enabled, its HTML cut to a line; the development case uses the `https` recording's answers.

The `id` of an attachment is over the base URL of the case (`connectors.md` §2.24), so `subdirectory-install`'s differ.

- **Reading**: `nodes-basic`, `paging-next`, `short-pages`, `next-other-origin-refused`, `language-prefix`,
  `subdirectory-install`, `taxonomy-terms`, `media-entities`.
- **Values**: `formatted-text-processed`, `formatted-text-summary`, `html-data-flux-stripped`, `plain-text-data-flux-stripped` (a
  title that holds a forged attribute), `path-alias-absolute`,
  `relationship-names`, `relationship-not-included`, `paragraphs-objects`, `paragraphs-partly-included` (one paragraph the visitor cannot see), `media-image`.
- **`include`**: `images-included-by-default` (page 1 twice), `include-derived-empty-field-missed`,
  `media-needs-typed-include`, `include-given`.
- **Published only**: `unpublished-left-out` (a draft page, and an unpublished paragraph and a draft article behind a
  published page).
- **Sign-in and files**: `basic-wrong-password` (the entry point without `meta.links.me`), `basic-auth`, `oauth-client-credentials`, `private-file-auth-oauth` (`auth: "source"`),
  `private-file-auth-basic` and `private-file-auth-none` (no `auth`: F15).
- **Change detection**: `check-unchanged`, `check-changed`, `full-due`.
- **Errors**: `jsonapi-off`, `bundle-missing`, `bad-include`, `forbidden`, `http-refused`, `http-allowed-without-auth`,
  `http-allowed-in-development`, `guard-refused`, `redirect-refused`.
- **Picker and downloads**: `picker-bundles`, `picker-bundles-wrong-password`, `download-headers-basic`,
  `download-headers-oauth`, `download-headers-oauth-fresh`,
  `download-headers-none`, `download-headers-other-origin`.

Each suite also checks: no `authorization` header in a case without `auth`.

## Wave 7: the drives

`connectors.md` §2.21. One key joins `exchange.json`:

- `allowPrivateNetwork`: `true` runs the case as a development site: the replay hands the connector
  `allowPrivateNetwork: true` (EmDash) or a `local` environment (WordPress), which alone lets an `http` base URL
  through. Absent: production. Only `odoo/http-allowed-in-development` has it.

Odoo sends every request through the core's guarded fetch.

### `odoo/<case>/`

`exchange.json`, `expected.jsonl` with `expected.state.json`, or `expected.json`.

**Where the recordings come from.** Recorded on 2026-12-29 from the official Docker images with PostgreSQL 16:
`odoo:17.0-20260908`, `odoo:18.0-20261203` and `odoo:19.0-20261203`, each with `website_sale`, `website_blog` and
`website_event`, their demo data, and a few seeded records (a category, a variant image, a gallery image, editor HTML
with relative addresses and forged `data-flux-*` attributes, a French name, a second website, a product without an
image). Then trimmed: the address is `https://odoo.example.com`, the key `test-odoo-key`, the capture day's dates
moved to 2026-11-20, `fields_get` cut to the fields each case reads, tracebacks and the `404` page cut, and each
resource model's rows cut to the case's records (`count` and the newest `write_date` with them). The related reads are
real answers for those records.

These parts are **made by hand** to the recorded shapes, not recorded:

- `version-15-refused` and `version-saas-string` (the version answer), `redirect-refused`, `rate-limited` and `server-error-once` (the failure);
- `key-refused-json2` and `module-missing` (the `401` and `404` bodies are the shapes Odoo 19 gave);
- `access-denied-jsonrpc`: a portal user reads every field of §2.21 on the demo data, so the `AccessError` is the one
  Odoo 17 gave that user for another model, with the model's name changed;
- the records and counts of `paging-keyset`, `deleted-mid-fetch-not-skipped`, `check-unchanged`, `check-changed`,
  `full-due`, `rate-limited` and `server-error-once`;
- `fields-missing-skipped` and `is-published-fallback-field`: fields taken out of a recorded `fields_get`.

- **Credentials.** The key is `test-odoo-key`; the database is `flux` and the login `admin`.
- **Clock.** `2026-12-01T12:00:00.000Z`.

Cases, 38:

- **Protocols**: `json2-products`, `json2-database-header`, `jsonrpc-18-products`, `jsonrpc-17-products`,
  `version-15-refused`, `version-saas-string` (`saas~18` reads as 18: JSON-RPC), `database-missing-jsonrpc`.
- **Reading**: `paging-keyset` (102 records, the second page after ID 100), `deleted-mid-fetch-not-skipped` (ID 5 gone
  between the pages: page 2 still starts after 100), `fields-missing-skipped` (no `compare_list_price`),
  `variants-child-array`, `public-categories-names`, `product-image-public`, `variant-image-access`,
  `gallery-image-access`, `no-image`, `html-relative-urls` and `website-url-absolute` (a path prefix),
  `html-data-flux-stripped`, `blog-posts`, `events-venue`, `lang-fr`, `website-filter`, `is-published-fallback-field`.
- **Changes**: `check-unchanged`, `check-changed`, `full-due`.
- **Errors and limits**: `key-refused-json2`, `access-denied-jsonrpc`, `module-missing`, `rate-limited`
  (`Retry-After: 2`), `server-error-once`, `http-refused`, `http-allowed-in-development`, `guard-refused`,
  `redirect-refused`.
- **Pickers**: `picker-languages`, `picker-websites`.

## `html-attributes.json`

`[{ "name", "html", "expected" }]`: what the rule of `connectors.md` §3.3 ("No forged Flux attributes") gives for
each `html`, byte for byte. Each platform runs every case, and also checks that its HTML parser finds no attribute
starting `data-flux-` in the result; every Wave 7 connector that writes HTML uses the rule.

## `s3-sigv4/cases.json`

Signing vectors (`connectors.md` §2.9, "Signing"): `{ "keys": { … }, "cases": [ … ] }`. Each case has `name`,
`source` (for AWS's examples, the page and example it comes from), `keys` (a name in `keys`), `region`, `amzDate`,
`method`, `host`, `path` (decoded, with its leading `/`; the signer encodes it), `query` (decoded pairs), `headers`
(every signed header but `host`, lower-case, with its value), `payloadHash`, and `expected`: `canonicalRequest`,
`stringToSign`, `signature` and `authorization`. In `authorization`, `<accessKeyId>` stands for the case's access key
ID.

The first four are AWS's published examples (GET Object with a range, PUT Object, GET Bucket Lifecycle, List Objects)
from <https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html>, read on 2026-12-22 through the
Internet Archive's copy, because the live page now redirects to the guide's start. Their signatures are AWS's, byte for
byte. AWS prints the header with no space after each comma; `authorization` here is in Flux's form, with `, `, which S3
accepts too. Their keys are AWS's documented example keys, stored as `keys["aws-docs"].reversed`: the access key ID
and the secret, in that order, each with its characters in reverse order. They have the shape secret scanners look
for, and GitHub's push protection refuses them as they are and in base64 too.

The others are Flux's own (path-style and virtual-host requests, a session token, keys with spaces, non-ASCII and
reserved characters, R2's `auto` region, WordPress's resume headers, ListBuckets), with `keys["fixture"]`. They were
computed once with a throwaway Node script (`node:crypto` HMAC and SHA-256), which also reproduced AWS's four
signatures exactly, and then deleted.

## `graphql-documents.json`

`{ "documents": [ … ] }`: GraphQL documents as the connector's lexer reads them (`connectors.md` §2.10, "The
document"). Each has `name`, `document`, `operationName` when the configuration sets one, `accepted`, `operations`
(each top-level operation's `kind` and `name`, `null` for an unnamed one, in order; fragments aren't operations) and,
for some refused ones, `message`, text the `BAD_CONFIG` message contains.

## `notion-blocks/`

One file pair per case: `<case>.json` holds `{ "pageId", "blocks" }`, a page's blocks as Notion returns them, each
block with `has_children` also given a `children` array: the tree the connector assembles from its block requests (a
duplicate `synced_block`'s children are its original's). `<case>.html` holds the exact HTML the block mapping writes
for it (`connectors.md` §3.4): the file's bytes, with no trailing newline (`empty-page.html` is empty). `paragraph`
holds a `'`, which is written as it is. One case per row
of the block table (`paragraph` … `ignored`), then `rich-text-annotations`, `rich-text-links-schemes`,
`list-grouping`, `numbered-start` and `empty-page`.

## `notion-properties.json`

`{ "pageId", "cases": [ … ] }`: one Notion property value each (`property`, as a page's `properties` holds it), with
the output value it gives (`connectors.md` §2.11, "Property values" and "Files"), for a page with that ID.
`rollup-files` pins files inside a rollup: their names only.

## `ghost-jwt.json`

**TEST ONLY — never trusted anywhere.** A made-up Ghost Admin API key, `<id>:<secret>` (24 hex, `:`, 64 hex), that
no Ghost site accepts, with a fixed clock and the exact token `connectors.md` §2.17 makes for it: `adminKey`, `now`
(`2026-12-01T12:00:00Z`), `iat` and `exp` (`now` and `now + 300`, in seconds), `header` and `payload` (the JSON texts,
in their key order and without spaces) and `token`. HMAC-SHA-256 is deterministic, so any correct signer gives exactly
these bytes: WebCrypto `HMAC` with `SHA-256` on EmDash (Node and workerd), `hash_hmac('sha256', …, true)` on
WordPress, the secret hex-decoded first in both. On WordPress, encode the header and payload with
`JSON_UNESCAPED_SLASHES`: PHP's `json_encode` writes `"\/admin\/"` otherwise, and the token no longer matches. The token was computed once with a throwaway Node script
(`node:crypto` HMAC), then the script was deleted; the unit test recomputes it.

## `../rich-text/`

Wave 6 (`connectors.md` §3.5). One file pair per case, under `contentful/`, `sanity/` and `strapi/`: `<case>.json`
holds the converter's input, and `<case>.html` the exact HTML the mapping writes for it: the file's bytes, with no
trailing newline (`contentful/empty-document.html` is empty).

- `contentful/<case>.json`: `{ "document", "assets" }`, a Rich Text document as the CDA gives it, and the asset map:
  each resolvable asset ID to its attachment object (`connectors.md` §2.14, "Assets"). An asset the map lacks can't be
  resolved.
- `sanity/<case>.json`: `{ "blocks", "assets" }`, a Portable Text array, and each asset `_id` to its attachment object
  (§2.15, without `alt` and `caption`).
- `strapi/<case>.json`: `{ "blocks", "assets" }`, a Blocks array, and each media `hash` to its attachment object
  (§2.16, its `id` from its absolute `url`).

Each mapping has one case per row of its node table, named after the row, then these: Contentful
`embedded-asset-other-unsafe-url`, `marks-all`,
`marks-nesting`, `unsafe-links`, `unsafe-image-src`, `empty-trailing-paragraph`, `paragraph-only-embedded-entry`,
`list-item-paragraphs`, `list-item-nested-list`, `table-header-row`, `table-cell-paragraphs`,
`apostrophe-not-escaped`, `empty-document`, `list-item-heading-paragraph`, `list-item-paragraph-hr-paragraph`,
`list-item-image-paragraph`, `list-item-text-around-list`, `table-cell-paragraph-hr-paragraph`, `empty-marked-text`,
`empty-link`,
`list-item-text-then-paragraph`, `list-item-unknown-node-with-list`, `list-item-embedded-entry-between-paragraphs`,
`embedded-asset-other-unnamed`, `depth-cap-blockquotes`, `depth-cap-table`, `depth-cap-lists`; Sanity `list-levels`, `list-level-jump`, `list-level-shallower`, `list-mixed`, `inline-object`,
`code-block-empty-language`,
`unsafe-links`, `unsafe-image-src`, `newlines`, `custom-blocks-dropped`, `empty-marked-span`, `empty-link`,
`list-non-object-entry`; Strapi `depth-cap-lists`, `nested-list-first`, `unsafe-links`,
`unsafe-image-src`, `modifiers-all`, `empty-paragraph`, `empty-marked-text`, `empty-link`. The rows' cases are Contentful `document`, `paragraph`,
`headings`, `lists`, `blockquote`, `hr`, `table`, `embedded-asset-image`, `embedded-asset-other`, `hyperlink`,
`asset-hyperlink`, `entry-hyperlink`, `embedded-entries`, `text-marks`, `unknown-node`; Sanity `block-normal`,
`block-headings`, `block-blockquote`, `list-items`, `decorators`, `link-annotation`, `other-annotation`,
`inline-node`, `image-block`, `code-block`, `custom-block`; Strapi `paragraph`, `headings`, `lists`, `quote`, `code`,
`image`, `link`, `text-modifiers`, `unknown-node`. Each `unsafe-links` case holds `javascript:`, `data:`, `vbscript:`, `JaVaScRiPt:`, and `javascript:`
after a space and after a tab, none of which may become a link. `connectors.md` §3.5, "What the fixtures settle", gives the
readings they pin where the tables leave a choice.

The attachment IDs in the asset maps and in the Contentful and Strapi exchanges' outputs were computed once with a
throwaway Node script (`node:crypto` SHA-256), then the script was deleted; the unit test recomputes the exchanges'.

## `google-auth/`

**TEST ONLY — never trusted anywhere.** The key is a published throwaway RSA key made for these fixtures. No Google
project, service account or system accepts it; `flux-importer-test` and `fixture-reader@…` don't exist.

GitHub's secret scanning refuses a push that holds a service-account JSON key or a PEM private key, even a test one,
and this repository doesn't use the bypass. So neither is committed: each suite builds both at test time from these
files.

| File | What it is |
| --- | --- |
| `test-key.b64` | The RSA 2048 key (PKCS#8, made once with `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048`) as the base64 lines of its PEM, without the `BEGIN` and `END` lines: 64 characters a line, each ending in LF. |
| `service-account.fields.json` | Every field of the service-account JSON key, in the order Google Cloud writes them, with `private_key` empty. |
| `clock.json` | `{ "now": 1798761600 }`: 2027-01-01T00:00:00Z in seconds, the JWT's `iat`. `exp` is `now + 3600`. |
| `expected.jwt` | The JWT `connectors.md` §2.6 describes, for that clock, signed with Node's `crypto.sign("RSA-SHA256", …)`. The file's bytes are the JWT: no trailing newline. |
| `expected-drive.jwt` | The same JWT with `scope` `https://www.googleapis.com/auth/drive.readonly` (Google Drive, Wave 7). No trailing newline. |

To build them:

- **The PEM** is `-----BEGIN PRIVATE KEY-----\n`, then the bytes of `test-key.b64`, then
  `-----END PRIVATE KEY-----\n`.
- **The service-account JSON key** is `service-account.fields.json` with `private_key` set to the PEM, written as
  `JSON.stringify(key, null, 2)` plus `\n` (2,376 characters). The connectors read it as JSON, so only a test that
  compares the key's bytes or hash needs this exact text.

The JWT: header `{"alg":"RS256","typ":"JWT","kid":"66da4f2f8d6697923aa4612c3ed1243560c3ceb5"}`, claims
`{"iss":"fixture-reader@flux-importer-test.iam.gserviceaccount.com","scope":"https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.metadata.readonly","aud":"https://oauth2.googleapis.com/token","iat":1798761600,"exp":1798765200}`,
in that key order, JSON without spaces, each part base64url without padding. RS256 (PKCS#1 v1.5) is deterministic, so
any correct signer gives exactly these bytes: WebCrypto `RSASSA-PKCS1-v1_5` with `SHA-256` on EmDash (Node and
workerd), `openssl_sign()` or phpseclib on WordPress.

These are the key and JWT of the service-account spike (Pro repo, `spikes/google-service-account/`), unchanged.
