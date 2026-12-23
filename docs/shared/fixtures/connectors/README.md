# Connector fixtures

Recorded API exchanges for the HTTPS connectors (`docs/shared/connectors.md` §2.6, §2.7, §2.9 to §2.11, §3.3, §3.4
and §4), and what each fetch must give. **They are hand-written and normative**, like the preset files: nothing
generates them, and `shared-fixtures.mjs` neither compares nor removes them. Its `--check` makes two checks only:
every `exchange.json` is valid JSON, and every `notion-blocks/<case>.json` has its `<case>.html` (and the other way
round). Both Pro plugins replay every case from pinned copies
(EmDash Pro: `packages/connectors/test/fixtures/shared/`; WordPress Pro: its own pinned copy), each with the emdash
commit it came from in a `SOURCE` file. **A changed fixture is a contract change** (`../README.md`).

Automated tests use these recordings, never live accounts. The responses follow the APIs' documented shapes
(Sheets `spreadsheets.get` and cells, Drive `files.get`, Google's token endpoint and error bodies; Airtable list
records, base schema, field model and errors; the design appendix's §12 lists the pages). The Wave 3 recordings follow
S3's ListObjectsV2, GetObject, ListBuckets and error XML, the GraphQL response format, and Notion's `2026-12-01`
data source, query, page, block, property item, search and error shapes (the Wave 3 design appendix's §14 lists the
pages).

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
on both platforms learn. A case without it replays as before. (The `push` and `fileField` keys of that section come
with their trains.)

- `tokens`: scripted token-source answers, for a connector or picker whose configuration names an OAuth credential
  (`auth: "oauth"`). An object keyed by the `credential` field's name (`ProviderFetchInput.tokens.<field>` on EmDash,
  `FetchStepInput::tokens()` on WordPress, `ProviderContext.tokenSource(<credential name>)` for a picker), each a
  non-empty list of answers in order: `{ "token": "<access token>" }`, or `{ "error": "<code>", "message"?: "<text>" }`
  for a token source that fails (a refresh refused with `invalid_grant`, say). `get()` gives the current answer,
  starting with the first, as often as it is called; `invalidate()` moves to the next one. A case fails when the
  connector calls `invalidate()` with no answer left, so a case with one answer pins that the connector never
  invalidates. Token requests themselves aren't replayed here: they are the core's and the protocol's, pinned by
  `docs/shared/fixtures/oauth/token/`. Tokens are fake: `test-…-not-real`.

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
