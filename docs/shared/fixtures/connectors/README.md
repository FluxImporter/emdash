# Connector fixtures

Recorded API exchanges for the HTTPS API connectors (`docs/shared/connectors.md` §2.6, §2.7, §3.3 and §4), and what
each fetch must give. **They are hand-written and normative**, like the preset files: nothing generates them, and
`shared-fixtures.mjs` neither checks nor removes them. Both Pro plugins replay every case from pinned copies
(EmDash Pro: `packages/connectors/test/fixtures/shared/`; WordPress Pro: its own pinned copy), each with the emdash
commit it came from in a `SOURCE` file. **A changed fixture is a contract change** (`../README.md`).

Automated tests use these recordings, never live accounts. The responses follow the APIs' documented shapes
(Sheets `spreadsheets.get` and cells, Drive `files.get`, Google's token endpoint and error bodies; Airtable list
records, base schema, field model and errors; the design appendix's §12 lists the pages).

## Layout

```
google-auth/                      the test key and the signed JWT (below)
google-sheets/<case>/exchange.json, expected.*
airtable/<case>/exchange.json, expected.*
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

Request headers aren't compared. Each suite checks its own: `Authorization: Bearer <token>` on Airtable requests and
on Google requests made with a service account; on Google requests made with an API key, the key only as `key=` and
in no header.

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

## Cases

Google Sheets (`connectors.md` §2.6), 16 cases: `typed-cells` (numbers, booleans, text, `DATE`, `DATE_TIME`, `TIME`, a
percent, an error cell, an empty cell; an empty row and a row with only an error cell are skipped), `header-row-3`,
`header-names` (blank, repeated and padded headers, a header named `_row`, a numeric header, a cell right of the
header), `blocks` (18,278 columns: blocks of 2 rows), `renamed-tab` (found by `sheetId`; its title holds a `'`),
`missing-tab`, `not-shared`, `excel-in-drive`, `api-not-enabled`, `rate-limited` (`429`, then `200`), `unchanged`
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
