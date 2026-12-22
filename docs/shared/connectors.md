# Connectors and Flux Relay

Date: 2026-11-30. Applies to `@fluximporter/connectors` (TypeScript, used by `@fluximporter/emdash-pro` and Flux
Relay) and to the WordPress Pro add-on (PHP). Implements "Connectors" and "Flux Relay" in
`docs/superpowers/specs/2026-11-30-flux-two-platforms-pro-design.md`; platform facts come from the connector spike
(`spikes/connectors/FEASIBILITY.md`, 2026-11-25).

## 1. What a connector does

A connector produces one staged file that the existing readers parse. The import engines don't change.

- **FTP, FTPS, SFTP** download the newest file matching a path or glob, byte for byte.
- **SQL Server** runs a query and writes its rows as JSON Lines.

The file is read in the format the template's `source.format` names, which defaults to `"csv"` as in template v1
(`docs/shared/template-format.md` §1). Neither platform reads the format from a file name or extension. So a template
used with a connector always sets `source.format` explicitly: the wizard writes `"jsonl"` for SQL Server, whose
output is always JSON Lines (named `query.jsonl`), and for a file connector the format the admin confirms when setting
up the source (the wizard proposes it from the file's extension).

Both wizards propose a new URL source's format the same way: from its path's extension when it has one (`.csv`,
`.json`, `.jsonl`, `.ndjson`, `.xml`, `.xlsx`), else from the media type of its fetch's response (its `Content-Type`,
lower-cased, without parameters), else CSV, which the wizard says it assumed. The extension wins over the media type.
The media types, the same on both platforms, are:

| Media type | Format |
| --- | --- |
| `application/jsonl`, `application/x-ndjson`, `application/jsonlines`, `application/x-jsonlines` | `jsonl` |
| `application/json`, any `+json` type | `json` |
| `text/csv`, `application/csv` | `csv` |
| `application/xml`, `text/xml`, any `+xml` type | `xml` |
| `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` | `xlsx` |

The `+json` and `+xml` rules are broad (they also match `application/problem+json` or `image/svg+xml`). That's
acceptable for a proposal: a non-2xx answer is refused before its type is used, and the sample shows what was read.
`application/json-seq` (RFC 7464) isn't mapped: each of its records starts with an RS byte (0x1E), which neither JSON
Lines reader strips.

The platforms differ for a saved source and for what they record:

- **EmDash** proposes a saved source's format from, in order, the format its last real import read it in (the source's
  `format`), its address, its last import's saved template, and then the media type, because a format an import used
  beats a server's often generic label. It records no media type for a paged fetch. A 304 keeps the previous fetch's
  type, so a source whose last fetch predates 0.11.2 has none until its content changes.
- **WordPress** proposes a saved URL source's format from its address, then the media type of the fetch just made (or
  its last fetch's), and records the type on stepped fetches too.

So a Relay address (`/v1/sources/<name>`, no extension) is proposed as JSON Lines for SQL Server, from Relay's
`application/jsonl` (section 8.4). A proposal only fills the wizard's Format select; the template's `source.format`
still decides how the file is read.

Where each connector runs:

| Connector | `kind` | EmDash on Node | EmDash on Workers, sandboxed sites | WordPress |
| --- | --- | --- | --- | --- |
| FTP | `ftp` | direct | Relay | direct (cURL, one client for FTP and FTPS) |
| FTPS (explicit) | `ftps` | direct | Relay | direct (cURL, the same client as FTP, verifying certificates, section 2.2) |
| SFTP | `sftp` | direct | Relay | direct (phpseclib, bundled) |
| SQL Server | `sqlserver` | direct | Relay | Relay |

"Relay" means the site reads the connector's output from Flux Relay (section 8) over HTTPS: on EmDash as a URL source
with a credential, on WordPress as the staged-file URL source of parity slice 3 with a credential header (section 8.7).

## 2. Configuration

A connector is chosen by its `kind` (section 1) and configured with the fields below. Every configuration is strict:
an unknown key or a value of the wrong type is refused (on EmDash, `BAD_CONFIG`). Fields marked **secret** are never
part of the stored configuration: they are stored like URL-source credentials (EmDash: named credentials in encrypted
plugin settings, which need `EMDASH_ENCRYPTION_KEY`; WordPress: encrypted options), and the configuration names them
(section 2.5). They are write-only: no API, export or log returns them, and error messages never include them.

The examples show what EmDash stores on the source row (section 2.5): `kind` on the row, the other fields in `config`,
and each secret as `config.credentials.<secret name>`, the name of a stored credential.

Shared rules for the fields that appear in several connectors:

| Field | Type | Rule |
| --- | --- | --- |
| `host` | string | A host name or IP address, 1 to 253 characters, without scheme, port or path. |
| `port` | integer | 1 to 65535. |
| `user` | string | 1 to 256 characters. |
| `password` | string, secret | 1 to 1,024 characters. |
| `path` | string | 1 to 1,024 characters: a file path, or a glob in its last segment (section 3.1). Relative paths start in the login directory. |

### 2.1 FTP

| Field | Type | Required | Default |
| --- | --- | --- | --- |
| `kind` | `"ftp"` | yes | |
| `host` | string | yes | |
| `port` | integer | no | `21` |
| `user` | string | yes | |
| `password` | string, secret | yes | |
| `path` | string | yes | |
| `passive` | boolean | no | `true` |

Plain FTP sends the password and the file in clear text. The admin says so next to the connector's settings.

`passive: false` (active mode) is supported on WordPress only. EmDash and Relay connect in passive mode only (their
FTP client, basic-ftp, has no active mode): they accept `passive: true` or no `passive`, and refuse `false` with
`BAD_CONFIG` before connecting. Their admin offers no active-mode setting. The same applies to FTPS.

```json
{
  "kind": "ftp",
  "config": {
    "host": "files.example.com",
    "port": 21,
    "user": "feeds",
    "path": "/exports/products-*.csv",
    "passive": true,
    "credentials": { "password": "ftp-feeds-password" }
  }
}
```

### 2.2 FTPS (explicit)

As FTP, over TLS started with `AUTH TLS` on the control connection; the data connection is protected too
(`PROT P`). Implicit FTPS (port 990) is not supported.

| Field | Type | Required | Default |
| --- | --- | --- | --- |
| `kind` | `"ftps"` | yes | |
| `host`, `port`, `user`, `password`, `path`, `passive` | as FTP | as FTP | as FTP |
| `ca` | string | no | none |

- FTPS always verifies the server's certificate: its chain must lead to a trusted CA and it must name `host`. There is
  no setting that turns verification off.
- `ca` is one or more PEM certificates, at most 65,536 characters, trusted in addition to the system's CAs, for a
  server with a private CA or a self-signed certificate.
- A TLS failure (handshake, certificate) is `CONNECT_FAILED`.
- **WordPress:** PHP's `ftp_ssl_connect(string $hostname, int $port = 21, int $timeout = 90)` takes no CA and no stream
  context, so it can't meet these rules. The WordPress build needs a library or approach that verifies the
  certificate and accepts `ca`: it uses cURL (`CURLOPT_CAINFO` for `ca`), one client for FTP and FTPS.

```json
{
  "kind": "ftps",
  "config": {
    "host": "files.example.com",
    "user": "feeds",
    "path": "/exports/products.xml",
    "credentials": { "password": "ftps-feeds-password" }
  }
}
```

### 2.3 SFTP

| Field | Type | Required | Default |
| --- | --- | --- | --- |
| `kind` | `"sftp"` | yes | |
| `host` | string | yes | |
| `port` | integer | no | `22` |
| `user` | string | yes | |
| `password` | string, secret | one of `password` and `privateKey` | |
| `privateKey` | string, secret | one of `password` and `privateKey` | |
| `passphrase` | string, secret | no; only with `privateKey` | |
| `path` | string | yes | |
| `hostKey` | string | no | none |

- Exactly one of `password` and `privateKey` is set.
- `privateKey` is an OpenSSH or PEM private key (RSA, ECDSA or Ed25519), at most 16,384 characters. `passphrase`
  decrypts it and is at most 1,024 characters. The key is read before connecting, so a key that can't be read, or a
  `passphrase` that is missing or doesn't decrypt it, is `BAD_CONFIG`, not `AUTH_FAILED`.
- `hostKey` is the server's host key fingerprint in OpenSSH's form: `SHA256:` followed by 43 base64 characters, the
  unpadded base64 of the SHA-256 of the raw public key (as `ssh-keygen -lf` prints it). It isn't a secret and is
  shown to the admin.
- **Host key pinning** (trust on first use, owner decision D6). Without `hostKey`, the first connection whose key
  exchange succeeds (the server proved it holds the key it offered) pins that key, whether the fetch then succeeds or
  fails: a file that doesn't exist yet, a refused login, a size or time limit. The connector returns the key with the
  result, or with the error when the fetch fails after the key exchange (on EmDash and Relay, `hostKey` on the result
  and on the `ConnectorError`). Either way it is stored with the source (on EmDash in `config.hostKey`; on Relay in
  `<dataDir>/pins.json`) and used as `hostKey` from then on. A failure before the key exchange completes pins
  nothing. A server that offers a different key than `hostKey` is refused with `CONNECT_FAILED`, naming the expected
  and the offered fingerprints, before any login: nothing is downloaded, the last successful fetch is unchanged, and
  the offered key is never stored. When a server was rekeyed, the admin clears the stored key and the next connection
  pins the new one. On EmDash the admin clears it in the source's settings. On Relay the command
  `forget-host-key <name>` removes the connection's entry from `pins.json`; Relay reads `pins.json` again before each
  SFTP fetch, so this works while Relay runs.
- The pinned key is the one of the type the client negotiates with the server, Ed25519 when the server has one, then
  ECDSA, then RSA. A server that later adds a key of a preferred type therefore looks changed until the admin clears
  the stored key. A fingerprint entered by hand must be of that key; the refusal names the one the server offered.
- Symbolic links are followed, for a plain `path` and in a glob listing alike: a link counts as the regular file it
  points to, with that file's size and modification time. A link to anything else, or a dangling one, is not a
  regular file (section 3.1). Whether an entry is a regular file comes from its mode bits, not from the listing's
  text.
- A server that doesn't report the chosen file's size fails with `CONNECT_FAILED`, for a plain `path` and a glob
  alike.

```json
{
  "kind": "sftp",
  "config": {
    "host": "sftp.example.com",
    "port": 22,
    "user": "feeds",
    "path": "outgoing/stock_*.jsonl",
    "hostKey": "SHA256:ht+qb8ckV14AvQbgJldN09NwZ23vdwTiRnXHtaFRcEY",
    "credentials": { "privateKey": "sftp-feeds-key", "passphrase": "sftp-feeds-key-passphrase" }
  }
}
```

### 2.4 SQL Server

| Field | Type | Required | Default |
| --- | --- | --- | --- |
| `kind` | `"sqlserver"` | yes | |
| `host` | string | yes | |
| `port` | integer | no | `1433` |
| `database` | string | yes | |
| `user` | string | yes | |
| `password` | string, secret | yes | |
| `encrypt` | boolean | no | `true` |
| `trustServerCertificate` | boolean | no | `false` |
| `query` | string | yes | |
| `pageSize` | integer | no | `1000` |

- `database` is 1 to 128 characters. Logins use SQL Server authentication.
- `encrypt: true` requires TLS for the whole session. `false` sends the login, password included, in clear text, and
  the admin says so. `trustServerCertificate: true` accepts a certificate the client can't verify (self-signed); it
  has no effect without `encrypt`.
- `query` is 1 to 65,536 characters of T-SQL, run as written, and must return exactly one result set. The connector
  doesn't parse or rewrite it; the docs recommend a login that can only `SELECT`.
- `pageSize`, 1 to 10,000, is how many rows the connector reads from the server before writing them out and reading
  more. It bounds memory; it doesn't change the output.

```json
{
  "kind": "sqlserver",
  "config": {
    "host": "db.example.com",
    "port": 1433,
    "database": "shop",
    "user": "flux_reader",
    "encrypt": true,
    "trustServerCertificate": false,
    "query": "SELECT sku, name, price, updated_at FROM dbo.products WHERE active = 1",
    "pageSize": 1000,
    "credentials": { "password": "shop-db-reader" }
  }
}
```

### 2.5 On EmDash

A connector is a source provider (`SourceProvider`, `packages/emdash/src/sources/provider.ts`) whose `kind` is the
connector's kind. A source row (`packages/emdash/src/plugin/sources.ts`) stores:

- `kind` on the row itself, not in `config`;
- `config`, the provider's `parseConfig` result: the non-secret fields of the tables above, with their defaults, plus
  `credentials`;
- `config.credentials`, an object mapping each secret's name (`password`, `privateKey`, `passphrase`) to the name of a
  stored credential. The core checks that the map is well formed and that each credential exists (`BAD_CONFIG`
  otherwise). A secret value is never in `config`; `parseConfig` refuses one (`BAD_CONFIG`).

At fetch time the provider gets `config` and `secrets`, where `secrets[name]` is the stored credential's value for each
entry of `config.credentials` (`secrets.password`, `secrets.privateKey`, …). A credential deleted since is
`CREDENTIAL_MISSING`. The "exactly one of `password` and `privateKey`" and "`passphrase` only with `privateKey`" rules
of section 2.3 apply to the keys of `config.credentials`. `list_sources` and the other read tools show the kind and
whether a credential is set, never `config` or a credential's name.

## 3. Output

### 3.1 Files (FTP, FTPS, SFTP)

- A `path` without glob characters names one file. It must be a regular file; anything else is `NOT_FOUND`.
- A glob may appear in the last segment only: `*` matches any run of characters, `?` one character, `[abc]` and
  `[a-z]` one character of a set; `\` makes the next character literal. Matching is case-sensitive. The directory
  part is a plain path.
- Among the regular files that match, the connector takes the one with the newest modification time; on a tie, the
  greatest name in code-point order. No match is `NOT_FOUND`, naming the directory and the pattern.
- The file is staged byte for byte, under its own name.

### 3.2 Query results (SQL Server)

The rows become JSON Lines in UTF-8: one JSON object per row, in the order the server returns them, each followed by
`\n` (the last one too). Keys are the column names; their order is the column order.

- A column without a name, or two columns with the same name, fail with `QUERY_FAILED` naming them. Use `AS`.
- A query that returns no rows produces an empty file (0 bytes): a valid source with no records.

| SQL Server type | JSON value |
| --- | --- |
| `NULL` (any type) | `null` |
| `bit` | `true` or `false` |
| `tinyint`, `smallint`, `int` | number |
| `bigint` | number when between -(2^53 - 1) and 2^53 - 1, else a string of its digits |
| `real`, `float` | number |
| `decimal`, `numeric`, `money`, `smallmoney` | string with the exact decimal value (`"1234.50"`), so no precision is lost; `number` mappings read it |
| `char`, `varchar`, `nchar`, `nvarchar`, `text`, `ntext`, `xml` | string |
| `uniqueidentifier` | string, uppercase, as SQL Server writes it |
| `date` | ISO 8601 date: `"2026-03-01"` |
| `time` | ISO 8601 time to milliseconds: `"09:30:00.000"` |
| `datetime`, `datetime2`, `smalldatetime` | ISO 8601 date and time to milliseconds, without offset: `"2026-03-01T09:30:00.000"`. The template's `date` mapping `tz` says which timezone it is in. |
| `datetimeoffset` | ISO 8601 in UTC: `"2026-03-01T08:30:00.000Z"` |
| `binary`, `varbinary`, `image`, `timestamp`/`rowversion` | string, base64 (RFC 4648, with padding) |
| any other type (`sql_variant`, `geography`, `geometry`, `hierarchyid`, CLR types) | `QUERY_FAILED` naming the column; `CAST` it in the query |

`decimal` and `numeric` are written with the column's scale (`decimal(10, 2)` holding 9.5 is `"9.50"`). `money` and
`smallmoney` are always written with 4 places, their exact value (`"9.5000"`), not the 2 that SQL Server's default
`CAST(money AS varchar)` shows.

Times finer than a millisecond are truncated. Example output:

```json
{"sku":"A-100","name":"Desk lamp","price":"24.90","updated_at":"2026-11-29T18:02:11.000"}
```

## 4. Change detection

A schedule skips an unchanged source, as URL sources do with `ETag`. A run with `force` skips the checks and always
fetches.

- **Files.** The connector records the chosen file's path, size and modification time. Before downloading, it compares
  them with the last successful fetch: all three equal means unchanged, and nothing is downloaded. After a download,
  the SHA-256 of the bytes is compared with the last fetch's; equal means unchanged too. A server that reports no
  modification time always downloads and relies on the hash. FTP and FTPS take the modification time from the `MLSD`
  listing when the server supports it, else from `MDTM` for each matching file, else the server reports none.
- **SQL Server.** The query runs every time. The connector computes the SHA-256 of the JSON Lines bytes (lowercase hex)
  and compares it with the last fetch's: equal means unchanged.
- **Paged URL sources.** A source with `source.paging` (`docs/shared/template-format.md` §10) is unchanged when the
  SHA-256 of the merged staged file equals the last fetch's. Every run fetches all pages, with no early skip.
  `ETag` and `Last-Modified` aren't used for a paged fetch: no validator is sent and none is stored. Switching a
  source to or from `paging` is a changed fetch, since no stored validator is compared.

### 4.1 On EmDash

The last successful fetch is the source's `lastFetch` (`LastFetch`, `packages/emdash/src/sources/fetcher.ts`), which
the provider gets back as `previous` (absent with `force`, or once its staged file is gone):

| `LastFetch` field | Connectors set |
| --- | --- |
| `at` | the fetch time (`now()`) |
| `status` | `200`, always (it is the HTTP status for URL sources) |
| `sha256`, `bytes`, `uploadId` | from `stage`'s result for a changed fetch; `previous`'s for an unchanged one |
| `state` | FTP, FTPS, SFTP: `{ "path": "<the configured directory joined with the file's name>", "size": <bytes>, "mtime": <modification time, Unix seconds> }`, without `mtime` when the server reports none. `path` is the directory part of the configured `path` joined with the chosen file's name, as configured (a relative path stays relative, not resolved against the login directory), so it is the same on every fetch and on both platforms. SQL Server: none. |
| `etag`, `lastModified`, `records` | not set by connectors (`records` is the core's, kept from `previous`) |

`state` is an optional object of strings and finite numbers; the core stores it, hands it back as `previous.state`,
refuses any other shape (`PROVIDER_BAD_RESULT`), and never shows it in a tool or overview. A file connector compares
`previous.state` with the file it would choose now: path, size and `mtime` all equal is unchanged, and it returns
`{ changed: false, fetch: { ...previous, at } }` without downloading. Otherwise it downloads, stages, and compares the
SHA-256 with `previous.sha256`: equal returns `changed: false` with `previous`'s file and the new `state`; different
returns `changed: true` with the new file and `state`.

## 5. Limits

- The limit is the site's upload limit: on EmDash `maxSourceBytes` (default 50 MiB), and `maxXlsxBytes` for an `.xlsx`
  file, as for uploads; on WordPress `wp_max_upload_size()`. Relay has its own limit (section 8.6), and the site still
  applies its own to what Relay returns.
- A file whose listed size is over the limit is refused with `TOO_LARGE` before downloading. A download or a JSON Lines
  result that grows past the limit is stopped and refused with `TOO_LARGE`.
- A paged URL source (`source.paging`) applies the limit to the total of the bytes received over all pages, not to
  each page and not to the merged file, whose size can differ. Over it is `TOO_LARGE` for the whole fetch.
- A failed fetch leaves no staged file and doesn't change the last successful fetch, so nothing is imported from a
  partial file.

## 6. Timeouts

The same as URL sources (`packages/emdash/src/sources/fetcher.ts`):

- **Connect: 15 s**, covering DNS, TCP, TLS and login, until the connector can list or query.
- **Total: 120 s** for the whole fetch, the transfer or the query included.

Either one running out is `TIMEOUT`, and the connection is closed.

A paged URL source (`source.paging`) applies the 15 s connect timeout to each page request, and the 120 s total to all
of its requests together. Any failure on any page fails the whole fetch, and nothing is staged.

## 7. Errors

Every failure has one of these codes and a message for the admin: what was tried (`host:port`, the path or "the
query") and the server's own message where there is one. Messages never contain a secret.

| Code | When |
| --- | --- |
| `CONNECT_FAILED` | The host can't be resolved or reached, refuses the connection, or the TLS or SSH handshake fails (certificate, a host key that doesn't match `hostKey` (section 2.3), no common cipher). |
| `AUTH_FAILED` | The server refuses the login: wrong user, password or key, or (SQL Server) a database the login can't open. |
| `NOT_FOUND` | The file or directory doesn't exist, isn't readable, or nothing matches the glob. |
| `TOO_LARGE` | The file or result is over the limit (section 5). |
| `QUERY_FAILED` | SQL Server reports an error for the query, the query returns no result set or more than one, or a column is unnamed, duplicated or of an unsupported type. |
| `TIMEOUT` | A timeout in section 6 ran out. |

On EmDash these are the source's `lastError` codes (`ProviderError` codes). Configuration problems are refused before
any connection with `BAD_CONFIG`, an SFTP private key that can't be read or decrypted included (section 2.3).

## 8. Flux Relay

Relay is a Node service, published as `ghcr.io/fluximporter/relay`, that runs the connectors next to the customer's
servers and serves their output over HTTPS. Its configuration file names each connection; a connection is a connector
configuration from section 2. Credentials stay in that file, on the customer's server. The rest of the file (tokens,
licence key, TLS) is described in Relay's own documentation.

### 8.1 Authentication and transport

- Every request except `GET /health` needs `Authorization: Bearer <token>`, with a token from Relay's configuration.
  Tokens are at least 32 random bytes, compared in constant time. A missing or wrong token gets `401` with
  `WWW-Authenticate: Bearer` and the code `UNAUTHORIZED`.
- Relay serves HTTPS, through its own certificate or the customer's reverse proxy. Plain HTTP is for `localhost` only.

### 8.2 `GET /health`

No authentication. `200` with:

```json
{ "status": "ok", "version": "1.0.0" }
```

While Relay's licence is inactive (section 8.6), `/health` answers `503` with the error body and the code
`LICENCE_INACTIVE`.

### 8.3 Staging

Relay never makes a request wait on an upstream fetch. It fetches each connection (sections 3 to 7) on its own and
keeps the result as a staged file, which the endpoints below serve.

- **Schedule.** Each connection is fetched when Relay starts and then every `refreshMinutes` minutes. `refreshMinutes`
  is a top-level setting in Relay's configuration, an integer from 1 to 1440, default 60; a connection may set its
  own `refreshMinutes`, which overrides it for that connection.
- **Refresh trigger.** `POST /v1/sources/<name>/refresh` (authenticated, no body) starts a fetch and answers `202` at
  once with `{ "status": "started" }`, or `{ "status": "running" }` when a fetch of that connection is already
  running. A connection runs at most one fetch at a time.
- **Staged file.** A successful fetch replaces the staged file; an unchanged one (section 4) keeps it. A failed fetch
  keeps the last staged file and records the failure's code.

`GET` and `HEAD` read only the staged file, so they answer within milliseconds. That keeps every Relay response well
inside EmDash's 15 s limit for response headers (`FETCH_LIMITS.headersMs`, `packages/emdash/src/sources/fetcher.ts:24`),
which a fetch done during the request (up to 120 s, section 6) would break.

### 8.4 `GET /v1/sources/<name>`

`<name>` is a connection name: 1 to 64 characters of `a-z`, `0-9`, `_` and `-`, starting with a letter or digit.
Relay answers at once with the last staged file: `200` and its bytes.

| Header | Value |
| --- | --- |
| `Content-Type` | `application/jsonl` for SQL Server; for a file, by its extension (`text/csv`, `application/json`, `application/jsonl`, `application/xml`, `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`), else `application/octet-stream`. Informational: the template's `source.format` decides how it is read. |
| `Content-Length` | The byte count. |
| `Content-Disposition` | `attachment; filename="<file name>"` (`query.jsonl` for SQL Server). |
| `ETag` | `"<sha256>"`: the SHA-256 of the body, lowercase hex, in quotes (a strong ETag). |
| `Last-Modified` | The file's modification time, for file connectors that know it. Absent for SQL Server. |
| `Flux-Fetched-At` | When the staged file was last fetched or confirmed unchanged, ISO 8601 in UTC. |
| `Flux-Last-Error` | The code of the latest fetch when it failed (the staged file is then older); absent when it succeeded. |
| `Accept-Ranges` | `bytes` |
| `Cache-Control` | `no-store` |

Conditional and range requests:

- **`If-None-Match`.** A request whose `If-None-Match` equals the staged file's `ETag` gets `304` with no body and
  the `ETag`. Relay checks it before `Range`.
- **`If-Modified-Since`** is ignored: the answer is as without it. The `ETag` is the validator.
- **`Range`.** A request for one byte range (`Range: bytes=<first>-<last>`, `bytes=<first>-` or `bytes=-<suffix>`)
  gets `206` with those bytes, `Content-Range: bytes <first>-<last>/<total>`, the part's `Content-Length`, and the
  other headers above, the same `ETag` included. A range that starts at or past the end of the file gets `416` with
  `Content-Range: bytes */<total>` and the code `RANGE_NOT_SATISFIABLE`. A `Range` with several ranges, or one Relay
  can't parse, is ignored: the whole file with `200`.
- **`If-Range`.** With `If-Range` equal to the staged file's `ETag`, `Range` applies; with any other value (an older
  `ETag`, or a date), `Range` is ignored and the answer is the whole file with `200`. A client resuming a download
  sends both, so a file that changed between its requests comes back whole.

Before the first successful fetch there is no staged file:

- while the first fetch is running or hasn't run, `503` with the code `NOT_STAGED` and `Retry-After: 30`;
- after the first fetch failed, the status and code of that failure (section 8.6).

### 8.5 `HEAD /v1/sources/<name>`

As `GET`, with the same status and headers and no body (`If-None-Match` applies; `Range` is ignored). Clients use it to
check for a change.

### 8.6 Errors

Errors are JSON (`Content-Type: application/json`), with the body:

```json
{ "error": { "code": "NOT_FOUND", "message": "No file matches /exports/products-*.csv on files.example.com:21" } }
```

| Code | Status |
| --- | --- |
| `UNAUTHORIZED` | `401` |
| `UNKNOWN_SOURCE` (no connection by that name) | `404` |
| `NOT_FOUND` | `404` |
| `TOO_LARGE` | `413` |
| `CONNECT_FAILED`, `AUTH_FAILED`, `QUERY_FAILED`, `TIMEOUT` | `503` |
| `RANGE_NOT_SATISFIABLE` | `416` |
| `NOT_STAGED` | `503` |
| `LICENCE_INACTIVE` | `503` |
| `ROUTE_NOT_FOUND` (a path Relay doesn't have; distinct from a connector's `NOT_FOUND`) | `404` |
| `METHOD_NOT_ALLOWED` (with an `Allow` header) | `405` |
| `INTERNAL` (Relay failed to answer) | `500` |

An upstream failure is `503`, never `502` or `504`: Cloudflare (a tunnel or a proxied host in front of Relay) replaces
an origin's `502`, `504` and `520` with its own HTML page, which would drop the body. Clients go by the body's `code`;
the status only says "try again later". Every other status here reaches clients through Cloudflare unchanged.

A connector's `BAD_CONFIG` at fetch time (an SFTP private key that can't be read or decrypted, section 2.3) has no
status of its own here: Relay serves it as `CONNECT_FAILED`, with the connector's message.

On `/health`, which needs no token, the `LICENCE_INACTIVE` message doesn't say why the licence is inactive; Relay's
log does.

A `HEAD` error has the status and no body. Relay's own size limit is `maxBytes` in its configuration (default
50 MiB); a fetch over it fails with `TOO_LARGE`.

**Licence.** Relay checks its licence key as `docs/shared/licence-api.md` §6.3 says. An inactive licence at start
makes Relay exit with a non-zero status, so it serves nothing. While Relay runs, a check that finds the licence
inactive stops it serving: `/health` and every `/v1/sources*` route (after the token check of section 8.1) answer
`503 LICENCE_INACTIVE`, nothing is fetched, and Relay checks the licence again every hour. A check that answers `ok`
resumes serving and the schedule.

### 8.7 Using Relay from the plugins

- **EmDash:** a URL source with the URL `https://<relay>/v1/sources/<name>` and the credential header `Authorization`,
  value `Bearer <token>`. The URL source's conditional requests, hash check, limits and timeouts apply unchanged.
  Relay needs a public address, because EmDash's URL source refuses private and loopback hosts in production. On a
  failed response EmDash today reports only the HTTP status (`HTTP_ERROR`, "The server answered HTTP <status>",
  `sources/fetcher.ts:248-255`); showing the body's `code` and `message` is required work
  (`docs/shared/template-format.md` §8).
- **WordPress:** the staged-file URL source of parity slice 3 (saved feed, credential header, ETag/Last-Modified,
  limits), with the same URL and header. It shows the body's `code` and `message` when the response has them, else
  the HTTP status. The rewrite's `api` source isn't used for Relay: it decodes only JSON, has its own 30 s timeout and
  returns no records on an error, which could start a missing-entries phase.
- Neither plugin imports anything from a failed or incomplete response (a body shorter than `Content-Length` is a
  failure).

## 9. Decisions

Open, for the owner: none (D6 to D8 decided 2026-11-30).

Settled:

- **D6 SFTP host keys (owner, 2026-11-30).** The host key is pinned on first connect (trust on first use), and a
  changed key is refused with `CONNECT_FAILED` naming both fingerprints. `hostKey` is optional in the configuration;
  the first connection whose key exchange succeeds stores the offered key, even when that fetch then fails
  (section 2.3).
- **D7 Private addresses (owner, 2026-11-30).** Connector hosts may be private or loopback addresses on both
  platforms: an admin enters them, they aren't taken from a feed. EmDash's URL-source guard is unchanged, so Relay
  still needs a public address (section 8.7).
- **D8 WordPress time limits (owner, 2026-11-30).** Handled per platform. WordPress runs a fetch in steps that fit the
  host's time limit and resumes downloads by offset (FTP and FTPS `REST`, an SFTP offset read, Relay's `Range` with
  `If-Range`, section 8.4), with the 120 s total summed over the steps (WordPress track plan, Decision P5). EmDash on
  Node runs a fetch within the limits of section 6; Workers and sandboxed sites read from Relay, whose requests never
  wait on a fetch (section 8.3).
- **D9 (controller call, accepted as written).** Implicit FTPS isn't supported (section 2.2); Relay's `GET /health` is
  unauthenticated and returns the version (section 8.2); Relay's `maxBytes` defaults to 50 MiB (section 8.6).
- **D12 (settled).** FTPS always verifies the server certificate, on both platforms. WordPress needs a verifying
  client instead of `ftp_ssl_connect`: cURL, one client for FTP and FTPS (section 2.2).
