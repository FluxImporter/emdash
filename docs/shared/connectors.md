# Connectors and Flux Relay

Date: 2026-11-30. Applies to `@fluximporter/connectors` (TypeScript, used by `@fluximporter/emdash-pro` and Flux
Relay) and to the WordPress Pro add-on (PHP). Implements "Connectors" and "Flux Relay" in
`docs/superpowers/specs/2026-11-30-flux-two-platforms-pro-design.md`; platform facts come from the connector spike
(`spikes/connectors/FEASIBILITY.md`, 2026-11-25).

## 1. What a connector does

A connector produces one staged file that the existing readers parse. The import engines don't change.

- **FTP, FTPS, SFTP** download the newest file matching a path or glob, byte for byte.
- **SQL Server, MySQL and MariaDB, PostgreSQL, Oracle** (the SQL kinds) run a query and write its rows as JSON Lines.
- **Google Sheets, Airtable** (HTTPS API connectors) read every record of a sheet or table through the service's API
  and write them as JSON Lines: the API records output (section 3.3).
- **S3 and R2** download the newest object matching a key or glob from a bucket, byte for byte, as FTP and SFTP do
  (section 3.1).
- **GraphQL, Notion** (HTTPS API connectors too) read every record of a query or a data source and write API records
  (section 3.3).
- **Contentful, Sanity, Strapi, Ghost** (HTTPS API connectors too, Wave 6) read every entry, document or post of one
  content type from a CMS and write API records (section 3.3), with rich text converted to HTML (section 3.5).
- **WordPress** (an HTTPS API connector, Wave 5) reads one post type from a live site's REST API, or from an uploaded
  WordPress export file (WXR), and writes API records (sections 2.18 and 3.3).
- **Shopify, WooCommerce** (HTTPS API connectors, Wave 5) read a store's products, with their variants or variations
  as child arrays, or its collections, articles, pages or product categories, and write API records (sections 2.19,
  2.20 and 3.3).
- **Akeneo** (an HTTPS API connector, Wave 7) reads a PIM's products, with their product models and variants as a
  child array, or its categories, and writes API records (sections 2.22 and 3.3).
- **Webflow** (an HTTPS API connector, Wave 7) reads the items of one CMS collection and writes API records (sections
  2.23 and 3.3), with rich text as the HTML Webflow gives.
- **Drupal** (an HTTPS API connector, Wave 7) reads the nodes, taxonomy terms or media of one bundle of a Drupal 9 to 12
  site over JSON:API and writes API records (sections 2.24 and 3.3).
- **HubSpot** (an HTTPS API connector, Wave 7) reads blog posts, a HubDB table's published rows or one CRM object
  type's records, and writes API records (sections 2.25 and 3.3).
- **Google Drive, Dropbox, OneDrive** (HTTPS connectors, Wave 7) download the newest file matching a path or glob from
  a drive, byte for byte, as S3 does (sections 2.27 to 2.29 and 3.1).

- **Odoo** (an HTTPS API connector, Wave 7) reads the published products, with their variants as a child array, the
  blog posts or the events of an Odoo website, and writes API records (sections 2.21 and 3.3).

The file is read in the format the template's `source.format` names, which defaults to `"csv"` as in template v1
(`docs/shared/template-format.md` §1). Neither platform reads the format from a file name or extension. So a template
used with a connector always sets `source.format` explicitly: the wizard writes `"jsonl"` for a SQL kind, whose
output is always JSON Lines (named `query.jsonl`), and for Google Sheets, Airtable, GraphQL, Notion, Contentful, Sanity,
Strapi, Ghost, Webflow and Odoo, whose provider forms name it (section 2.8), and for a file connector (S3 and the drives included) the format the admin confirms when setting up the source (the wizard proposes
it from the file's extension).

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

So a Relay address (`/v1/sources/<name>`, no extension) is proposed as JSON Lines for a SQL kind, from Relay's
`application/jsonl` (section 8.4). A proposal only fills the wizard's Format select; the template's `source.format`
still decides how the file is read.

Where each connector runs:

| Connector | `kind` | EmDash on Node | EmDash on Workers | WordPress |
| --- | --- | --- | --- | --- |
| FTP | `ftp` | direct | Relay | direct (cURL, one client for FTP and FTPS) |
| FTPS (explicit) | `ftps` | direct | Relay | direct (cURL, the same client as FTP, verifying certificates, section 2.2) |
| SFTP | `sftp` | direct | Relay | direct (phpseclib, bundled) |
| SQL Server | `sqlserver` | direct | Relay | Relay |
| Google Sheets | `google-sheets` | direct | direct | direct |
| Airtable | `airtable` | direct | direct | direct |
| S3 and R2 | `s3` | direct | direct | direct |
| GraphQL | `graphql` | direct | direct | direct |
| Notion | `notion` | direct | direct | direct |
| MySQL and MariaDB | `mysql` | direct (mysql2) | Relay | direct (`mysqli`), else Relay (section 8.7) |
| PostgreSQL | `postgres` | direct (pg) | Relay | direct (`pgsql`, else `pdo_pgsql`), else Relay (section 8.7) |
| Oracle | `oracle` | direct (node-oracledb Thin) | Relay | Relay |
| Contentful | `contentful` | direct | direct | direct |
| Sanity | `sanity` | direct | direct | direct |
| Strapi | `strapi` | direct | direct | direct |
| Ghost | `ghost` | direct | direct | direct |
| WordPress | `wordpress` | direct | direct | direct |
| Shopify | `shopify` | direct | direct | direct |
| WooCommerce | `woocommerce` | direct | direct | direct |
| Akeneo | `akeneo` | direct | direct | direct |
| Odoo | `odoo` | direct | direct | direct |
| Webflow | `webflow` | direct | direct | direct |
| Drupal | `drupal` | direct | direct | direct |
| HubSpot | `hubspot` | direct | direct | direct |
| Google Drive | `google-drive` | direct | direct | direct |
| Dropbox | `dropbox` | direct | direct | direct |
| OneDrive and SharePoint | `onedrive` | direct | direct | direct |

"Relay" means the site reads the connector's output from Flux Relay (section 8) over HTTPS: on EmDash as a URL source
with a credential, on WordPress as the staged-file URL source of parity slice 3 with a credential header (section 8.7).
The HTTPS API connectors never go through Relay: they need only `fetch()` and WebCrypto on EmDash, so they run on
Node and on Workers alike, from the Node-free entry `@fluximporter/connectors/api`. Flux Importer Pro is a native
plugin (`format: "native"`, with a Node and a workerd entry), as the free importer is, so neither runs on a site that
allows only sandboxed plugins. S3 is HTTPS as
well and runs the same way, though it produces a file (section 3.1) rather than API records, as do the three
drives.

The tested database versions are MySQL 8.4, MariaDB 11.4, PostgreSQL 16 and Oracle Database Free 23 (the 23.26 image),
in Docker (`docs/shared/sql-fixtures/`).
Nothing is promised for older ones. On WordPress, SQL Server stays on Relay: its PHP extension (`sqlsrv`) is rare on
hosts.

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
| `watermark` | string | no | none |

- `database` is 1 to 128 characters. Logins use SQL Server authentication.
- `encrypt: true` requires TLS for the whole session. `false` sends the login, password included, in clear text, and
  the admin says so. `trustServerCertificate: true` accepts a certificate the client can't verify (self-signed); it
  has no effect without `encrypt`.
- `query` is 1 to 65,536 characters of T-SQL, run as written, and must return exactly one result set. The connector
  doesn't parse or rewrite it; the docs recommend a login that can only `SELECT`.
- `pageSize`, 1 to 10,000, is how many rows the connector reads from the server before writing them out and reading
  more. It bounds memory; it doesn't change the output.
- `watermark` is the name of one of the query's columns, 1 to 128 characters without control characters: the
  watermark check of section 4, which skips a query whose rows haven't changed. It is optional on every SQL kind. A
  SQL Server source saved without it fetches exactly as before, with no check and no `state`.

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
- `config.credentials`, an object mapping each secret's name (`password`, `privateKey`, `passphrase`,
  `serviceAccountKey`, `apiKey`, `token`, `secretAccessKey`, `sessionToken`, `contentKey`, `adminKey`, Wave 5's
  `credential`, and Wave 7's `clientSecret`) to the name of a stored credential. The core checks that the map is well
  formed and that each credential exists (`BAD_CONFIG` otherwise). A secret value is never in `config`;
  `parseConfig` refuses one (`BAD_CONFIG`).

At fetch time the provider gets `config` and `secrets`, where `secrets[name]` is the stored credential's value for each
entry of `config.credentials` (`secrets.password`, `secrets.privateKey`, …). An entry naming an OAuth credential
(section 10) isn't in `secrets`: the provider gets a token source for it instead (`tokens.<field>`, section 2.8). A
credential deleted since is `CREDENTIAL_MISSING`. The "exactly one of `password` and `privateKey`" and "`passphrase` only with `privateKey`" rules
of section 2.3, the "exactly one of `serviceAccountKey`, `apiKey` and `credential`" rule of section 2.6, and the "exactly one of
`contentKey` and `adminKey`" rule of section 2.17, apply to the keys of `config.credentials`. `list_sources` and the other read tools show the kind and
whether a credential is set, never `config` or a credential's name.

### 2.6 Google Sheets

Reads one tab of a Google Sheets spreadsheet through the Sheets API and writes its rows as API records (section 3.3).

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"google-sheets"` | yes | |
| `spreadsheet` | string | yes | A spreadsheet ID (`^[A-Za-z0-9_-]{20,128}$`), or a Sheets URL, from which `parseConfig` keeps the ID (`/spreadsheets/d/<id>/`). |
| `sheetId` | integer, 0 to 2^31 - 1 | yes | The tab's `sheetId` (the URL's `gid`), which stays the same when the tab is renamed. |
| `headerRow` | integer, 1 to 1,000 | no, default `1` | The row that holds the column names. Rows above it are ignored. |
| `auth` | `"serviceAccount"` \| `"apiKey"` \| `"oauth"` | no | A static choice (Wave 5). Absent: the key that is set decides, as before, so a source saved before Wave 5 needs no change. |
| `serviceAccountKey` | string, secret | one of the three | A Google service account key, as the JSON file Google gives. |
| `apiKey` | string, secret | one of the three | An API key, for a sheet shared with "Anyone with the link". |
| `credential` | `credential` field (section 2.8), kinds `["oauth2-code"]`, profile `google` | one of the three | A sign-in credential (section 10) for a person's own Google account. Only with `auth: "oauth"`. |

Exactly one of `serviceAccountKey`, `apiKey` and `credential` is set, and it is the one `auth` names when `auth` is
set (`serviceAccount`: `serviceAccountKey`; `apiKey`: `apiKey`; `oauth`: `credential`). Anything else is `BAD_CONFIG`.
`credential` is set only with `auth: "oauth"`.

```json
{
  "kind": "google-sheets",
  "config": {
    "spreadsheet": "1FluxImporterFixtureSheet_0123456789abcdefg",
    "sheetId": 0,
    "headerRow": 1,
    "credentials": { "serviceAccountKey": "sheets-reader-key" }
  }
}
```

**Auth.**

- *Service account.* The key is a stored secret credential: a multi-line value up to 16,384 characters, as the core's
  credential store already takes for SFTP keys (`SECRET_VALUE`, `plugin/credentials.ts`). A key is about 2.4 KB. At
  fetch time the connector reads it as JSON. It must have `type: "service_account"`, a `client_email`, a
  `private_key` in PEM PKCS#8 and `token_uri` equal to `https://oauth2.googleapis.com/token`. Anything else is
  `BAD_CONFIG`, and in particular a `token_uri` naming another host, so a crafted key can't send a signed assertion
  elsewhere.
- Each connector that uses a service account asks for its own scope (Wave 7): Google Sheets for
  `https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.metadata.readonly`,
  Google Drive (section 2.27) for `https://www.googleapis.com/auth/drive.readonly`. The same key file serves both.
- The connector signs a JWT with RS256 (header `alg: "RS256"`, `typ: "JWT"`, `kid` set to `private_key_id`; claims
  `iss` the `client_email`, `scope` the connector's own (below), `aud` the token URI, `iat` now, `exp` now + 3,600 s; header
  and claims in that key order, JSON without spaces, each part base64url without padding). It posts it to the token
  URI with `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer` and `assertion=<the JWT>`. EmDash signs with
  WebCrypto (`RSASSA-PKCS1-v1_5`, `SHA-256`), which Node and workerd both have. WordPress uses `openssl_sign()`, or
  the bundled phpseclib when OpenSSL is missing. RS256 is deterministic, so both give the same bytes
  (`docs/shared/fixtures/connectors/google-auth/`). The access token is never stored in plain text: EmDash caches it
  in memory, WordPress in a non-autoloaded transient encrypted with `SecretBox`, until 60 s before `expires_in` runs
  out, keyed by the key and the scope (the SHA-256 of `client_email`, `private_key_id` and the scope), so a token
  made for Sheets is never sent to Drive, or the reverse. Forgetting a refused token forgets that scope's only.
- The user shares the sheet with the service account's email, as with a person
  (<https://developers.google.com/workspace/guides/create-credentials>). The form's notice says so and names the email
  once a key is stored (the `tabs` picker answers it as its `notice`).
- *API key.* Sent as `key=` on each Sheets and Drive request, never in a header the core might log. It reads only
  files shared with "Anyone on the Internet with this link" (same page).
- *Google account* (`auth: "oauth"`, Wave 5, section 10.6). The credential is an `oauth2-code` credential of profile
  `google`, signed in once with the scope `https://www.googleapis.com/auth/spreadsheets.readonly` only. The connector
  never sees the credential: it gets a token source from the core (`ProviderFetchInput.tokens`, section 2.8;
  `ProviderContext.tokenSource(name)` on the picker routes) and sends `Authorization: Bearer <token>` on each Sheets
  request. After a `401` it calls `invalidate()` once and repeats the request; a second `401` is `AUTH_FAILED`. A
  granted scope without `spreadsheets.readonly` is `AUTH_FAILED` naming it. This path has no Drive scope (the Drive
  scope `drive.metadata.readonly` is restricted, section 10.6), so:
  - the user pastes the spreadsheet URL, and there is no spreadsheet picker on this path (the `tabs` and `rows`
    pickers below use the Sheets API and work);
  - Drive's `files.get` isn't called, so the early skip of section 4 isn't available, and "unchanged" comes from the
    output's SHA-256, as for GraphQL.

  Without Flux Importer Pro a free core refuses this path with `PRO_REQUIRED` (section 7), and with Pro the licence
  gate's own refusal applies.

  ```json
  {
    "kind": "google-sheets",
    "config": {
      "spreadsheet": "1FluxImporterFixtureSheet_0123456789abcdefg",
      "sheetId": 0,
      "headerRow": 1,
      "auth": "oauth",
      "credentials": { "credential": "google-sheets-sign-in" }
    }
  }
  ```

**Hosts.** The connector sends requests to `oauth2.googleapis.com` (the token exchange, service account only; on the
Google account path the core's token source makes the token requests, section 10.5),
`sheets.googleapis.com` (the pickers, the metadata and the cells) and `www.googleapis.com` (Drive `files.get`, the
skip check), and refuses any other host before sending anything. Redirects are refused too (`redirect: "manual"` on
EmDash, redirects off on WordPress): a `3xx` is `CONNECT_FAILED`. IDs from the configuration are checked against
their patterns and percent-encoded before they go in a path.

**Pickers** (section 2.8).

| Field | Route (EmDash; WordPress adds `flux-importer-pro/v1/`) | `after` | Items |
| --- | --- | --- | --- |
| `spreadsheet` | (text) | | |
| `sheetId` | `pro/google-sheets/tabs` | `["spreadsheet", ["serviceAccountKey", "apiKey", "credential"]]` | Each grid tab: `sheetId`, labelled with its title. The `notice` names the service account's email, or the spreadsheet's title. |
| `headerRow` | `pro/google-sheets/rows` | `["spreadsheet", "sheetId", ["serviceAccountKey", "apiKey", "credential"]]` | Rows 1 to 10 of the tab, each labelled `Row <n>: <its first 6 non-empty cells, joined with ", ">`, with `valueType: "number"`. |

With `auth: "oauth"` a picker gets its token from `ProviderContext.tokenSource(<credential name>)`. While another
request refreshes that credential, the picker answers `503` "Signing in again; try in a moment" (section 10.5).

**Reading the sheet.**

1. Metadata: `GET https://sheets.googleapis.com/v4/spreadsheets/{id}` with
   `fields=properties.title,sheets.properties(sheetId,title,sheetType,gridProperties(rowCount,columnCount))`. The tab is
   found by `sheetId`: missing is `NOT_FOUND`, a non-`GRID` tab (a chart sheet) `BAD_CONFIG`. A `sheetId` or
   `startRow` the API leaves out is `0`.
2. Cells: blocks of rows from `headerRow` to `rowCount`, each `GET …/spreadsheets/{id}` with `ranges='<title>'!A<r1>:<last
   column><r2>` (the title quoted, `'` doubled; the last column is the letter of `columnCount`) and
   `fields=sheets.data(startRow,rowData.values(effectiveValue,effectiveFormat.numberFormat.type))`
   (<https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get>: a field mask returns grid
   data). A block holds at most 50,000 cells: `max(1, floor(50000 / columnCount))` rows. That keeps each answer far
   under the 2 MB payload Google recommends (<https://developers.google.com/workspace/sheets/api/limits>).
3. Records follow the XLSX reader's rules exactly (Source formats, "XLSX"), using the core's header and row rules:
   - header names are trimmed; an empty one becomes `column_<letter>` and a repeated one gets `_2`, `_3` and so on;
     the header ends at its last named column;
   - `_row` holds the sheet's row number, unless a header is named `_row`;
   - rows without values are skipped, and cells right of the last header are ignored.

   The renames aren't reported as warnings (a connector's output carries none). The sample shows them. A sheet whose
   header row is empty, or that has no rows, gives an empty output. A `headerRow` past the tab's `rowCount` gives an
   empty output without a cells request.
4. Cell values (<https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/cells>):
   `effectiveValue.stringValue` is text and `boolValue` a boolean. `numberValue` is a number, or a date when
   `effectiveFormat.numberFormat.type` is `DATE`, `TIME` or `DATE_TIME`. An `errorValue` or no value is `null`. Dates
   are serial numbers counted from 30 December 1899
   (<https://developers.google.com/workspace/sheets/api/reference/rest/v4/DateTimeRenderOption>). They are written as
   the XLSX reader writes dates: `YYYY-MM-DD` at midnight, else `YYYY-MM-DDTHH:mm:ss`, no zone, null outside the years
   0000 to 9999 (a `TIME` cell of 0.375 is `1899-12-30T09:00:00`). Percentages stay fractions (`0.125`), as in XLSX. A
   header cell is named by the text of its value, as the XLSX reader names it: a number as JavaScript writes it
   (`2026`), a boolean `true` or `false`, a date-formatted cell its date text (`2026-01-01`); an error cell counts as
   empty.

**Mapping defaults.** None beyond the deterministic suggester. A sheet without an identifier column is keyed by `_row`
at best, and inserting a row then re-keys every row below it. The source dialog's help and the docs say to add an ID
column.

**Incremental runs:** section 4.

**Errors.**

| Answer | Code and message |
| --- | --- |
| Token endpoint `400 invalid_grant` (OAuth's flat body, `{"error":"invalid_grant","error_description":…}`) | `AUTH_FAILED`: "Google refused the service account key: the key was deleted or disabled, or the server's clock is off". On the Google account path, token answers follow section 10.7 instead. |
| `401` | `AUTH_FAILED` (on the Google account path, after one `invalidate()` and a repeated request). |
| `403 PERMISSION_DENIED` | `AUTH_FAILED`: "The spreadsheet isn't shared with <client_email>", or with an API key, "isn't shared with Anyone with the link", or with a Google account, "The signed-in Google account can't open this spreadsheet". |
| `403` with reason `SERVICE_DISABLED` or `accessNotConfigured` | `BAD_CONFIG`: "Enable the Google Sheets API in the Google Cloud project of this key". |
| `403` with reason `API_KEY_SERVICE_BLOCKED`, `API_KEY_HTTP_REFERRER_BLOCKED`, `API_KEY_IP_ADDRESS_BLOCKED` or another `API_KEY_<restriction>_BLOCKED` (the API key's restrictions refuse the request) | `AUTH_FAILED`, naming the restriction rather than the sharing: "The API key's API restrictions don't allow the Google Sheets API" (`API_KEY_SERVICE_BLOCKED`), that the key only allows requests from certain websites (`API_KEY_HTTP_REFERRER_BLOCKED`), or that it doesn't allow this server's IP address (`API_KEY_IP_ADDRESS_BLOCKED`), each with what to change in the Google Cloud console. |
| `404` | `NOT_FOUND`. |
| `400 FAILED_PRECONDITION` ("This operation is not supported for this document") | `BAD_CONFIG`: "This is an Excel file stored in Google Drive, not a Google Sheet. Open it in Google Sheets and save it as a Google Sheet, or import the .xlsx file from a URL." |
| `429`, `500`, `503` | Retried after `min(2^n s + up to 1 s, 32 s)`, n from 0, while the fetch's 120 s allow (the backoff the limits page describes). Then `RATE_LIMITED` for `429` or `CONNECT_FAILED` for `5xx`. |

A `403` is matched by its reason first, then by its status: the reason is `reason` of the `error.details[]` item whose
`@type` is `type.googleapis.com/google.rpc.ErrorInfo`, or the legacy `error.errors[].reason`. `SERVICE_DISABLED` and
`accessNotConfigured` give the "Enable the Google Sheets API" row, and an `API_KEY_…_BLOCKED` reason the API key
restriction row, even though such bodies also carry `status: "PERMISSION_DENIED"`; any other `403` gives the
`PERMISSION_DENIED` row. Every `403` message also quotes Google's own message.

Drive's answers to the skip check are the exception: any answer but `200` only turns the early skip off (section 4).

**Limits.** The site's size limit applies to the output (section 5). Google's quotas are 300 read requests a minute per
project and 60 a minute per user per project (<https://developers.google.com/workspace/sheets/api/limits>); with a
service account the "user" is the account. A fetch makes 2 requests plus one per block (a 100,000-row, 10-column sheet
takes 22), so within the 120 s it reads several million cells. Past that it is `TIMEOUT`.

**Tests.** `docs/shared/fixtures/connectors/google-sheets/` holds recorded exchanges both platforms replay. The test
key in `google-auth/` is committed without its PEM header lines and without a service-account JSON around it, because
GitHub's secret scanning refuses either in a push to this repository and the bypass isn't used (controller ruling,
2026-12-22): each test suite (EmDash core, Pro, WordPress) builds the PEM and the JSON key at test time, as the
fixtures README says. The key is unchanged, so the expected JWT is byte for byte the same on every platform.

### 2.7 Airtable

Reads one table of an Airtable base, or one view of it, through the Web API and writes its records as API records
(section 3.3).

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"airtable"` | yes | |
| `base` | string | yes | `^app[A-Za-z0-9]{14}$`. |
| `table` | string | yes | `^tbl[A-Za-z0-9]{14}$`: the table ID, which stays the same when the table is renamed. |
| `view` | string | no | `^viw[A-Za-z0-9]{14}$`: only that view's records, in its order. |
| `token` | string, secret | yes | A personal access token with the scopes `data.records:read` and `schema.bases:read`, with the base added to it (<https://airtable.com/developers/web/api/scopes>). |

```json
{
  "kind": "airtable",
  "config": {
    "base": "appFluxImporter01",
    "table": "tblProducts000001",
    "view": "viwInStockOnly001",
    "credentials": { "token": "airtable-shop-token" }
  }
}
```

**Auth.** `Authorization: Bearer <token>` on each request. The docs and the form's help ask for a token limited to
the two read scopes and to the bases being imported.

**Hosts.** The connector sends requests to `api.airtable.com` only (bases, schema, records and the incremental check),
refuses any other host before sending anything, and refuses redirects (a `3xx` is `CONNECT_FAILED`). Attachment files
on `*.airtableusercontent.com` are downloaded by the core's media fetch, not by the connector, with its existing SSRF
guard. IDs from the configuration are checked against their patterns before they go in a path.

**Pickers** (section 2.8).

| Field | Route (EmDash; WordPress adds `flux-importer-pro/v1/`) | `after` | Items |
| --- | --- | --- | --- |
| `base` | `pro/airtable/bases` | `["token"]` | `GET /v0/meta/bases`, every page (up to 1,000 bases a page; <https://airtable.com/developers/web/api/list-bases>), labelled with each base's name. |
| `table` | `pro/airtable/tables` | `["token", "base"]` | `GET /v0/meta/bases/{base}/tables` (<https://airtable.com/developers/web/api/get-base-schema>), each table by name. |
| `view` | `pro/airtable/views` | `["token", "base", "table"]` | First `""` labelled "All records", then the table's views by name. |

**Reading the table** (<https://airtable.com/developers/web/api/list-records>):

1. Schema: `GET https://api.airtable.com/v0/meta/bases/{base}/tables`. The table must be there (`NOT_FOUND` otherwise),
   and so must the view when one is set. This gives the fields in order, with their IDs, names and types.
2. Records: `GET https://api.airtable.com/v0/{base}/{table}?pageSize=100&returnFieldsByFieldId=true` with `view` and
   `offset` as needed, until a page has no `offset`. Field IDs are mapped to names from the schema of step 1, so a
   field renamed during the fetch doesn't change keys half-way.
3. A `422 LIST_RECORDS_ITERATOR_NOT_AVAILABLE` restarts the listing from the first page, once, as the docs advise.
   The records of the abandoned listing are dropped. A second one is `CONNECT_FAILED`.

**Output keys.** `_id` (the record ID), `_createdTime` (ISO 8601 with `Z`), then every field of the table in schema
order, by name. A field named `_id` or `_createdTime` gets `_2` added, as repeated headers do. Airtable leaves empty
fields out of a record ("Returned records do not include any fields with 'empty' values"), so the connector writes
them as `null`, or `false` for a checkbox. A value the API does give (`""`, `0`, `[]`) is kept.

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
| `multipleAttachments` | list of attachment objects: `id`, `url`, `filename`, `type`, `size`, and `width` and `height` for images, in that order (thumbnails left out) |
| `singleCollaborator`, `createdBy`, `lastModifiedBy` | `{ "id", "email", "name" }`, always those three keys in that order, a missing one `null` (deactivated users, groups) and any other key dropped; list of those for `multipleCollaborators` |
| `barcode` | its `text` |
| `button` | its `url`, or `null` |
| `aiText` | its `value` |
| `formula`, `rollup`, `lookup` (`multipleLookupValues`) | the value as the API gives it (a scalar or a list); an error value (`{ "error": … }`, `{ "specialValue": … }`) is `null`, and in a list each error item is `null` while the list stays |
| any other type | the value as the API gives it |

**Mapping defaults.** The form's `suggest` is `{ "key": "_id", "referenceMatch": "key" }` (section 2.8). So the wizard
keys every Airtable table on its record ID, and a `reference` field reading a linked-record field links by those keys.
A linked-record field links only to entries imported from the linked table with key `_id`; the docs say to import the
linked table first. Attachment lists are suggested for `image` and `file` fields, multiple selects for `multiSelect`
fields, checkboxes for `boolean` fields and dates for `datetime` fields, by the core suggester's existing type rules
plus attachment objects (`docs/shared/template-format.md` §12.2).

**Attachments.** Airtable's URLs expire two hours after the API returns them (field model page). Each fetch returns new
ones. Because the media identity is the attachment's `id` (`template-format.md` §12.2), a re-run reuses the media item
and never downloads or duplicates it. A real run made long after its dry run, whose new attachments' URLs have
expired, fails those downloads with the "fetch the source again" message.

**Incremental runs:** section 4.

**Rate limits** (<https://airtable.com/developers/web/api/rate-limits>): 5 requests a second per base, and 50 a second
per user across their tokens. A `429` asks the caller to wait 30 seconds.

- The connector paces its own requests to at most 4 a second per base, within one fetch.
- On `429` it waits 30 s and retries the same request, at most twice in a fetch while the 120 s allow. Then it is
  `RATE_LIMITED`, with Airtable's message.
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
table needs a view that filters it. The docs say so (section 9, D14 and the Wave 1 design appendix's D6).

**Tests.** `docs/shared/fixtures/connectors/airtable/` holds recorded exchanges both platforms replay.

### 2.8 Provider forms

A provider describes its source dialog with a form (EmDash `ProviderForm`; WordPress `ProviderForm::of()`). These
additions apply on both platforms:

- **Choice fields.** `type: "choice"` with `choices: { "route": "<route>", "after": [<entry>, …],
  "valueType": "text" | "number" }`. Each `after` entry is a field name, or a non-empty list of field names of which
  any one will do (`["spreadsheet", ["serviceAccountKey", "apiKey"]]`: the spreadsheet, and either key). Every name
  is another field of the same form; a form with any other `after` is refused when it is registered. The source
  dialog asks `route` for the items once every entry has a value: a name has one when its field does, a typed or
  stored secret counts, and a list has one when any of its names does. It shows the items in a select. `route` is an
  extension route: on EmDash one of the extension's plugin route names (`pro/airtable/bases`), on WordPress a REST
  route (`flux-importer-pro/v1/airtable/bases`, matching `^[a-z0-9-]+/v[0-9]+(/[a-z0-9-]+)+$`). `valueType` (default
  `"text"`) is how the value is stored in `config`.
- **Waiting text.** Until every entry has a value, the select is disabled and described as
  `Fill in <fields> first.`, where `<fields>` lists the entries that have no value yet, in `after` order, by their
  fields' labels: a list's labels joined with `", "` and with `" or "` before the last, and the entries joined with
  `", "` and with `" and "` before the last. So `["spreadsheet", ["serviceAccountKey", "apiKey"]]` with nothing filled
  in reads "Fill in Spreadsheet and Service account key or API key first.", and `["token", "base", "table"]` reads
  "Fill in Token, Base and Table first." Both platforms use these words in English.
- **The picker request** (a POST): `{ "config": { …the non-secret fields… }, "credentials": { "<secret>":
  "<credential name>" }, "secrets": { "<secret>": "<typed value>" } }`. `config` holds the non-secret fields listed
  before the choice field and every non-secret field `after` names, each that has a value; `credentials` and
  `secrets` hold every secret of the form that has a value. A typed value wins over a stored credential. The route
  resolves names with the core's credential store (`CREDENTIAL_MISSING` for a deleted one) and never returns a
  secret. The answer: `{ "items": [{ "value": "<text or number>", "label": "<text>" }], "notice": "<text>" }`, at
  most 1,000 items, `notice` optional. Failures use the connector's codes (section 7) with its message. **A picker
  route answers only 400 or 503**: 400 for a problem the admin can fix in the form (`BAD_CONFIG`, `AUTH_FAILED`,
  `NOT_FOUND`, a malformed request `BAD_REQUEST`, a deleted credential `CREDENTIAL_MISSING`), 503 for everything
  else (`RATE_LIMITED`, an upstream `5xx`, `TIMEOUT`, `CONNECT_FAILED`), whatever status the upstream API gave. So it
  never answers 401 or 403, which the admin reads as its own sign-in and permission errors, nor 502 or 504, which
  Cloudflare replaces with its own page. On EmDash the route is a state-changing request (`X-EmDash-Request: 1`),
  `readPickerInput` and `providerRouteError` give these statuses; on WordPress it needs `manage_options` and the REST
  nonce. A picker has 25 s in all on both platforms (one admin request; on WordPress one web request), so it doesn't
  wait out a rate limit that doesn't fit: Airtable's 30 s wait after a `429` doesn't, so a picker's `429` is
  `RATE_LIMITED` at once.
- **`format`** on the form: the format the provider's output always has (`"jsonl"` for API records and for the SQL
  kinds). The wizard proposes it before every other rule of section 1. The core's `row.kind === "sqlserver"` rule
  stays for a Pro plugin older than this release.
- **`suggest`** on the form: `{ "key": "<path>", "referenceMatch": "id" | "slug" | "key" }`. The deterministic
  suggester proposes `key` as the import key when the sample has it, and writes `referenceMatch` into each
  `reference` mapping it suggests.

Wave 3 adds (design appendix `docs/superpowers/specs/2026-12-22-pro-integrations-wave-3-design.md` §3.5 and §3.6):

- **Static choice options.** `choices` takes exactly one of `route` (above) and `options`: `[{ "value": "<text or
  number>", "label": "<text>" }]`, 1 to 50 items. GraphQL's `paging` and `auth` and S3's `addressing` are fixed
  lists. `choices` also takes `allowOther: boolean` (default `false`). With `allowOther`, the select offers "Other…",
  which opens a text box, and a stored value that isn't in the list shows as typed, not as "(not found)". The S3
  bucket picker uses it, because many keys can't list buckets (section 2.9), and so does the Notion picker, so an ID
  can be pasted.
- **`suggest.html`**: `html?: string[]`, keys whose values are HTML. When the deterministic suggester maps one of them
  to a `portableText` field (EmDash) or to `post_content` or a `portableText` mapping (WordPress), it writes
  `"format": "html", "images": "import", "imageErrors": "drop"`. Notion sets `html: ["_content"]`.

Wave 5 adds (design appendix `docs/superpowers/specs/2026-12-23-pro-integrations-wave-5-design.md` §10.2):

- **Credential fields.** `type: "credential"`, with `kinds: string[]` (one or more of `"oauth2-client"` and
  `"oauth2-code"`, section 10.2) and `profile?: string` (`"generic"`, `"google"` or `"shopify"`). The source dialog
  shows a select of the existing credentials of those kinds and, when `profile` is set, that profile, with a way to
  add one: an "Add a credential" button beside it (EmDash, while the OAuth kinds can be offered), or a hint naming the
  Credentials section (WordPress; EmDash when no credential matches). The config stores the name in `credentials` like
  any secret (`config.credentials.<field>`), so it counts as a stored secret for `after` (above) and goes in the
  picker request's `credentials`, never in `secrets`. A field without `profile` accepts every profile of its kinds;
  the connector refuses a profile it can't use with `BAD_CONFIG` (GraphQL and a `shopify` credential, section 2.10). A
  free core lists the field and keeps the name, and refuses to use it with `PRO_REQUIRED` (section 7).
- **Token sources.** The connector never reads an OAuth credential's fields or tokens.
  - EmDash: `ProviderFetchInput.tokens: Record<string, TokenSource>`, one per `credential` field whose credential is
    an OAuth kind, keyed by the field's name. `ProviderContext.tokenSource(name)` serves picker routes; it answers a
    promise, because it reads the credential's kind and profile first (`PRO_REQUIRED` without the protocol,
    `CREDENTIAL_MISSING` or `BAD_CONFIG` for a name that isn't an OAuth credential). `ProviderContext` gains nothing
    else for credentials; Wave 5's file fields add the picker reader (below).
  - A `TokenSource` carries the credential's `kind` (`"oauth2-client"` or `"oauth2-code"`) and `profile`
    (`"generic"`, `"google"` or `"shopify"`), read-only, so a connector can refuse a credential it can't use before
    sending anything: GraphQL refuses a `shopify` one, whose token is the shop's admin token, with `BAD_CONFIG`
    (section 2.10). It has `get()`, which answers an access token (refreshing it first when needed, section 10.5),
    and `invalidate()`, which a source calls once after a `401`.
  - For the `shopify` profile only, it also carries `shop?: string`: the credential's shop as section 10.2 stores it
    (lower-cased), so the Shopify connector can refuse a credential made for another store (section 2.19.8, D51).
    On WordPress it is `TokenSource::shop(): ?string`, `null` for the other profiles and for a `shopify` credential
    saved without one.
  - The URL source's fetcher sends `Authorization: Bearer <token>` on every page, and after a `401` calls
    `invalidate()` once.
  - WordPress: `FetchStepInput::tokens()`, and `UrlProvider` does the same as EmDash's fetcher.

Wave 6 adds (design appendix `docs/superpowers/specs/2026-12-23-pro-integrations-wave-6-design.md` §3.2):

- **`suggest.translationOf`**: `translationOf?: string`, the record key a translation's source is read from.

  | Connector | `suggest.translationOf` | Why |
  | --- | --- | --- |
  | Contentful | `_id` | Entry IDs are the same in every locale. |
  | Strapi | `_id` | Strapi 5 `documentId`s are shared by a document's locales. |
  | Sanity | `_translationOf` | Document-level translations have one `_id` per language; `_translationOf` names the base-language version (section 2.15). |
  | Ghost | absent | Ghost has no locales. |
  | Drupal (Wave 7) | `_id` | A node's translations share its UUID. |

  - **EmDash.** When the Target step names a translation locale, the Map step's `translationOf` row
    (`admin/wizard/map/FieldsPane.tsx`) is proposed as `{ "from": "<hint>" }`, **only when the sample has that key**.
    A Sanity source without `baseLanguage` has no `_translationOf` key, so nothing is proposed. Proposing
    `suggest.key` instead would point each Sanity translation at its own `_id`, which doesn't exist in the default
    locale, and every record would fail.
  - **WordPress.** `ProviderForm` accepts the key and ignores it: WordPress ignores `translationOf`
    (`template-format.md` §5).

Wave 5 train 5B adds (design appendix §10.3, whose text the first three items keep):

- **File fields.** `ProviderFormField.type` gains `"file"`, with `accept` (1 to 10 extensions) and the site's upload
  limit. The dialog uploads through the core's staged-upload path. The config stores
  `{ uploadId, name, bytes, sha256 }`.
- **Retention.** A staged file a source names is kept while the source names it, and is deleted when it is replaced or
  the source is deleted. An upload made in a dialog that is never saved is deleted 24 hours after it was staged.
- **Fetch input.**
  - EmDash: `ProviderFetchInput.readFile(field)`, which can be called more than once.
  - WordPress: `FetchStepInput::file($field)`, a path in the plugin's protected uploads folder.
- **The exact form.** `accept` is a list of 1 to 10 extensions, each `.` and 1 to 10 of `a-z` and `0-9` (`[".xml"]`
  for WXR); a form with another `accept` is refused when it is registered. The dialog's file input takes those
  extensions, and the core refuses an upload whose name ends in none of them (case-insensitive) with `BAD_CONFIG`.
  The upload limit is the site's, as for uploads (section 5): `maxSourceBytes` on EmDash, `wp_max_upload_size()` on
  WordPress; past it is `TOO_LARGE`, and nothing is staged. `uploadId` is the core's identifier for the staged file
  (on WordPress the staged ID), `name` the file's name as uploaded, `bytes` its size, and `sha256` its SHA-256 in
  lowercase hex, computed by the core as it stages. The config stores that object under the field's name, like any
  non-secret field; a template, a template file and a preset never hold it. A file field has a value for `after`
  (above) once it has an upload, and a picker request carries the object in `config`. Without Flux Importer Pro the
  field is never shown, because only a Pro form uses it. WXR (section 2.18) is its only user in Wave 5.
- **Not required by the core.** A form has no field shown only in one mode, so a file field may have no upload (the
  `wordpress` form's `file` in `rest` mode). The core never refuses a source or a fetch for that: the provider's own
  configuration check decides (`wordpress` requires `file` in `wxr` mode, section 2.18.6), and `readFile` /
  `file()` raise the error when called (section 4.2).
- **Lists in text fields** (Task 11 review I3, WordPress Task 13 M7). A form has no list field type, so a provider
  whose config holds a list of strings asks it in a `text` field (the `wordpress` form's `statuses` and `meta`). On
  an edit, the dialog shows a stored list of strings as its items joined with `, ` (`["publish", "private"]` shows
  `publish, private`). An unchanged field keeps the stored list as it is. A changed field is saved as a list: the text
  split on commas, each piece trimmed, empty pieces dropped (`publish, private, draft` saves all three). A blank
  field (nothing left once split) removes the key from the config, so the provider's default applies: `statuses`
  falls back to `["publish"]`, and no `meta` means no meta keys (ruling 12-24). An untouched field whose stored list
  is empty stays as stored, since providers store `meta: []` by default; typing a blank (`" , "`) into it still
  removes the key. Items are separated by commas, so an item that contains a comma can't be edited in the dialog;
  an unchanged field keeps it exactly. A required field that shows a stored list counts as filled only when
  something is left once split. A new source, and a field whose stored value isn't a list of strings (`[1, 2]`), keep
  the rules for text: the dialog sends the text, and the provider splits it (as `wordpress` does).
- **The picker reader.** Pickers read an upload with `ProviderContext.readFile(value)` on EmDash, given the object
  from the picker request's `config`, and `FileFields::pickerPath($value)` on WordPress (a core class the 5B free
  release, 1.1.0, adds for Pro's picker routes; the 5B free task fixes its namespace), which give the same read-only
  stream or path as the fetch input. They open only a file staged through a file field on this site, whose `uploadId`,
  `bytes` and `sha256` match the staged record, including an unsaved upload within its 24 hours. Any other
  `uploadId` (another source's staged output, a previous fetch, an upload staged on another site of a multisite
  network), and a file that is gone, is `BAD_CONFIG` ("Upload the file again"): on EmDash a `ServiceError`, on
  WordPress a `ProviderError`, as `file()`'s is, which the picker route answers with `400` (above). This is the only
  other thing `ProviderContext` gains.

### 2.9 S3 and R2

Downloads the newest object matching a key or a glob from a bucket, byte for byte, with the rules of the file
connectors (section 3.1). AWS S3, Cloudflare R2, MinIO and other S3-compatible stores use the same connector. It
signs its requests with AWS Signature Version 4 itself, with WebCrypto on EmDash and `hash_hmac` on WordPress, and
uses no SDK.

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"s3"` | yes | |
| `endpoint` | string | no | An `http` or `https` URL whose path is empty or `/`, with no query, fragment or user info; a port is kept. Absent means AWS: `https://s3.<region>.amazonaws.com`. R2 is `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, or `https://<ACCOUNT_ID>.eu.r2.cloudflarestorage.com` for an EU-jurisdiction bucket (<https://developers.cloudflare.com/r2/api/tokens/>). |
| `region` | string | no, default `us-east-1` | `^[a-z0-9-]{1,32}$`. R2 uses `auto`, and treats an empty value or `us-east-1` as `auto` (<https://developers.cloudflare.com/r2/api/s3/api/>). |
| `bucket` | string | yes | `^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$` (the general-purpose bucket naming rules). A static choice with `allowOther`, fed by the bucket picker. |
| `path` | string | yes | 1 to 1,024 characters: an object key, or a glob in its last segment (section 3.1), with no leading `/`. |
| `addressing` | `"auto"` \| `"path"` \| `"virtual"` | no, default `"auto"` | A static choice. `auto` means virtual-host style for AWS (no `endpoint`) when the bucket name has no `.`, and path style otherwise, so always path style with an `endpoint`. |
| `accessKeyId` | string | yes | 1 to 128 printable ASCII characters. Not a secret: AWS and R2 show it as an identifier. |
| `secretAccessKey` | string, secret | yes | 1 to 1,024 characters. |
| `sessionToken` | string, secret | no | Up to 8,192 characters, for temporary credentials. |

```json
{
  "kind": "s3",
  "config": {
    "endpoint": "https://0f1e2d3c4b5a69788796a5b4c3d2e1f0.r2.cloudflarestorage.com",
    "region": "auto",
    "bucket": "shop-exports",
    "path": "exports/products-*.csv",
    "accessKeyId": "AKIDEXAMPLE",
    "credentials": { "secretAccessKey": "r2-exports-secret" }
  }
}
```

**Hosts.** The endpoint the user enters, and the AWS host made from `region` and `bucket`, go through the core's
guarded fetch (section 4.2): the checks the free URL source makes, public addresses only, private ones in development,
and no redirect followed (D15). A guard refusal is `CONNECT_FAILED`, with the guard's message.

**Addressing** (<https://docs.aws.amazon.com/AmazonS3/latest/userguide/VirtualHosting.html>). Without an `endpoint`,
virtual-host style is `https://<bucket>.s3.<region>.amazonaws.com/<key>` and path style
`https://s3.<region>.amazonaws.com/<bucket>/<key>`. With an `endpoint` (R2, MinIO and the rest), virtual-host style is
`<scheme>://<bucket>.<endpoint host>[:<port>]/<key>`: the bucket and a `.` go before the endpoint's host, and the
scheme and port stay. Path style is `<scheme>://<endpoint host>[:<port>]/<bucket>/<key>`. Both go through the same
guard (D15), which checks the host actually requested. The signed `host` header is that URL's host, with its port
when the URL has one that isn't the scheme's default (`flux-fixtures.minio.example.com:9443`). AWS still supports path
style and has postponed its deprecation. Virtual-host style over HTTPS fails for bucket names that contain dots,
because the wildcard certificate doesn't match them, so `auto` uses path style for those. R2's documentation gives only
the account endpoint and doesn't state an addressing style. Flux uses path style there (`auto` with an `endpoint`),
which is what R2 clients are told to configure; if R2 refuses it, `addressing: "virtual"` is the fallback. MinIO
serves path style by default. A bucket-level request (the listing) is `GET /` in virtual-host style and
`GET /<bucket>` in path style, with no trailing `/`.

**Listing** (<https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html>):

1. Split `path` as section 3.1 does. The directory part becomes the prefix, with a trailing `/` unless it is empty. A
   plain key (no glob) is listed too, with the key as `prefix`, so its size and time come from the listing.
2. `GET` the bucket with `list-type=2`, `prefix=<prefix + the glob's literal start>`, `delimiter=/`, `max-keys=1000`
   and `encoding-type=url`, then again with `continuation-token=<NextContinuationToken>` while `IsTruncated` is
   `true`. At most 100 pages (100,000 keys), past which it is `TOO_LARGE`: "More than 100,000 objects under
   <prefix>; narrow the path". "The glob's literal start" is the last segment's text up to its first `*`, `?`, `[` or
   `\`. It narrows the listing without changing the match.
3. Keys are decoded as `encoding-type=url` writes them: form encoding, so a `+` is a space and each `%XX` a byte of
   UTF-8. They are matched by the glob against the part after the prefix. Keys ending in `/` (console "folders") and
   `CommonPrefixes` are never files.
4. The connector takes the newest `LastModified`. A tie goes to the greatest key in code-point order. No match is
   `NOT_FOUND`, naming the bucket, the prefix and the pattern.
5. `Size` over the site's limit is `TOO_LARGE` before downloading.

The listing XML is parsed without DTDs or external entities.

**Downloading.** `GET /<key>` (virtual host) or `GET /<bucket>/<key>` (path style), streamed to the staged file with
`Content-Length` as the byte count, under the file's own name (the key's last segment). A body that ends at another
length than the listed `Size` is `CONNECT_FAILED`, as for FTP. WordPress resumes across steps with
`Range: bytes=<offset>-` and `If-Match: <ETag>`, which R2 supports (<https://developers.cloudflare.com/r2/api/s3/api/>).
A `412` restarts the download from 0, once.

**Signing** (<https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html>,
<https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-authenticating-requests.html>):

1. **Canonical request.** The method, the canonical URI, the canonical query string, the canonical headers, the signed
   headers and the hashed payload, joined with LF.
   - The URI encodes every byte except `A-Z a-z 0-9 - . _ ~`, as uppercase `%XX`, with a space as `%20`, and keeps
     `/` inside the object key. S3 paths are encoded once and not normalised. The request is sent with this same path.
   - Query names and values are encoded the same way (a `/` is encoded there too), then sorted by name.
     **The request is sent with this same query string**, byte for byte and in this order:
     `delimiter=%2F&encoding-type=url&list-type=2&max-keys=1000&prefix=exports%2F%C3%9Cn%C3%AFcode%20price…`. A space
     is `%20`, never `+`: S3 doesn't read `+` as a space when it rebuilds the canonical query, so the form encoding that
     `URLSearchParams` and PHP's `http_build_query` write by default gives `SignatureDoesNotMatch` for any prefix
     with a space, `+` or `*`.
   - The headers are `host`, `x-amz-content-sha256`, `x-amz-date`, and `x-amz-security-token` with a session token,
     plus `range` and `if-match` when WordPress resumes. Names are lower-case, sorted, with trimmed values.
   - The payload hash is the SHA-256 of the empty body,
     `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`, for every request Flux makes (all are
     `GET`s). The same value goes in `x-amz-content-sha256`, which S3 requires.
2. **String to sign.** `AWS4-HMAC-SHA256`, the `x-amz-date` (`YYYYMMDDTHHMMSSZ`, the request's time in UTC), the
   scope `YYYYMMDD/<region>/s3/aws4_request`, and the hex SHA-256 of the canonical request, joined with LF.
3. **Key.** `HMAC("AWS4" + secret, date)`, then the region, `s3` and `aws4_request`.
4. **Header.** `Authorization: AWS4-HMAC-SHA256 Credential=<id>/<scope>, SignedHeaders=<list>, Signature=<hex>`.

`docs/shared/fixtures/connectors/s3-sigv4/` pins the signer on both platforms, starting with AWS's own examples.

**Bucket picker** (section 2.8).

| Field | Route (EmDash; WordPress adds `flux-importer-pro/v1/`) | `after` | Items |
| --- | --- | --- | --- |
| `bucket` | `pro/s3/buckets` | `accessKeyId`, `secretAccessKey`, plus `endpoint` and `region` when set | ListBuckets (`GET /` on the endpoint, path style; <https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListBuckets.html>): each bucket's name, labelled with it. A `403 AccessDenied` answers no items, with the notice "This key can't list buckets. Type the bucket name." |

R2's object-scoped tokens ("Object Read only … in specific buckets") are the least-privilege choice, and they can't
list buckets, so typing stays the normal path for them (design appendix D4).

**Incremental runs:** section 4.

**Errors.**

| Answer | Code and message |
| --- | --- |
| `403 InvalidAccessKeyId`, `403 SignatureDoesNotMatch` | `AUTH_FAILED`: "Check the access key ID, the secret access key and the region". |
| `403 AccessDenied` | `AUTH_FAILED`: "The key can't list or read <bucket>/<prefix>: it needs `s3:ListBucket` and `s3:GetObject` (R2: Object Read)". |
| `403 RequestTimeTooSkewed` | `AUTH_FAILED`: "The server's clock is more than 15 minutes off". |
| `404 NoSuchBucket` | `NOT_FOUND`. |
| `404 NoSuchKey` on download (deleted since the listing) | `NOT_FOUND`. |
| `301 PermanentRedirect`, `400 AuthorizationHeaderMalformed` naming a region | `BAD_CONFIG`: "The bucket is in <region>; set the region". The region is the `x-amz-bucket-region` header's, else the body's `<Region>`. |
| `500`, `503 SlowDown` | Retried after 1 s, then after 2 s, while the 120 s allow. Then `CONNECT_FAILED`. |
| Any other `3xx` | `CONNECT_FAILED`. Redirects are never followed. |

Messages quote the XML `<Code>` and `<Message>` through `quoteSafely`.

**Tests.** `docs/shared/fixtures/connectors/s3/` and `s3-sigv4/` hold recorded exchanges and signing vectors both
platforms replay. MinIO in Docker runs the real connector in the Pro test suites.

### 2.10 GraphQL

Reads one GraphQL query, page by page, and writes its records as API records (section 3.3).

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"graphql"` | yes | |
| `url` | string | yes | As a URL source's URL (`parseSourceUrl`). |
| `query` | string | yes | 1 to 65,536 characters: a GraphQL document whose operations are all `query` operations (below). |
| `operationName` | string | no | `^[_A-Za-z][_0-9A-Za-z]*$`, naming a query operation in `query`. Required when the document has more than one operation. |
| `variables` | string | no, default `{}` | A JSON object as text, at most 65,536 characters. It may not set the variables paging sets. |
| `records` | string | yes | A dot path inside `data`, 1 to 256 characters, for example `products.edges`. |
| `paging` | `"none"` \| `"cursor"` \| `"offset"` | no, default `"none"` | A static choice. |
| `cursorVariable` | string | no, default `after` | A variable name. Cursor paging only. |
| `pageInfo` | string | no | A dot path inside `data`. Default: `records` without a final `.edges` or `.nodes`, plus `.pageInfo`. Cursor paging only. |
| `offsetVariable` | string | no, default `offset` | Offset paging only. |
| `sizeVariable` | string | no | When set, sent as `pageSize` on every request. Offset paging only. |
| `pageSize` | integer | no, default `100` | 1 to 10,000. |
| `maxPages` | integer | no, default `100` | 1 to 1,000, with `template-format.md` §10's rule 3 (one more request; records on it is `TOO_MANY_PAGES`). |
| `auth` | `"none"` \| `"bearer"` \| `"header"` \| `"oauth"` | no, default `"none"` | A static choice. `"oauth"` is Wave 5's (section 10). |
| `authHeader` | string | with `header` | A header name, by the credential store's rules (`HEADER_NAME`, and not a forbidden header). |
| `token` | string, secret | with `bearer` or `header` | 1 to 4,096 printable characters. `bearer` sends `Authorization: Bearer <token>`; `header` sends `<authHeader>: <token>`. |
| `credential` | `credential` field (section 2.8), kinds `["oauth2-client", "oauth2-code"]`, no `profile` | with `oauth` | An OAuth credential (section 10.1): `oauth2-client` of profile `generic`, or `oauth2-code` of profile `generic` or `google`. A `shopify` credential is `BAD_CONFIG`: "Use the shopify source for a Shopify store". |

`token` is set only with `bearer` or `header`, and `credential` only with `oauth`.

**OAuth** (`auth: "oauth"`). The connector gets a token source from the core (`ProviderFetchInput.tokens.credential`,
section 2.8) and sends `Authorization: Bearer <token>` on every request, the token read once per request with
`get()`. After a `401` it calls `invalidate()` once and repeats that request; a second `401` is `AUTH_FAILED`. Token
requests are the core's and the protocol's (section 10.5), not the connector's, and their failures are section 10.7's.
Without Flux Importer Pro a free core refuses `auth: "oauth"` with `PRO_REQUIRED` (section 7).

```json
{
  "kind": "graphql",
  "config": {
    "url": "https://api.example.com/graphql",
    "query": "query Items($after: String) { items(first: 100, after: $after) { nodes { id name } pageInfo { hasNextPage endCursor } } }",
    "records": "items",
    "paging": "cursor",
    "auth": "oauth",
    "credentials": { "credential": "example-api-client" }
  }
}
```

```json
{
  "kind": "graphql",
  "config": {
    "url": "https://shop.example.com/graphql",
    "query": "query Products($after: String) { products(first: 100, after: $after) { edges { node { id title } } pageInfo { hasNextPage endCursor } } }",
    "records": "products.edges",
    "paging": "cursor",
    "auth": "bearer",
    "credentials": { "token": "shop-graphql-token" }
  }
}
```

**Hosts.** The URL goes through the core's guarded fetch (section 4.2), as for S3 (D15). A guard refusal is
`CONNECT_FAILED`, with the guard's message.

**The document.** A small lexer (strings, block strings and comments skipped) reads the top-level definitions. Each
starts with `query`, `mutation`, `subscription`, `fragment` or `{` (a shorthand query). Any `mutation` or `subscription`
is `BAD_CONFIG`: "Flux only reads: the document has a <kind> operation". So is a document with no operation. A GraphQL
GET may only carry queries; POST may carry mutations (<https://graphql.org/learn/serving-over-http/>), so the connector
checks before it sends anything. `docs/shared/fixtures/connectors/graphql-documents.json` pins the lexer.

**Request** (<https://graphql.org/learn/serving-over-http/>, which follows the GraphQL over HTTP draft,
<https://graphql.github.io/graphql-over-http/draft/>): `POST <url>` with `Content-Type: application/json`,
`Accept: application/graphql-response+json, application/json;q=0.9`, the auth header, and the body
`{"query": …, "variables": {…}, "operationName"?: …}`. `variables` is always sent, `{}` when empty.

**Paging.**

- `none`: one request.
- `cursor` (the Relay connection spec, <https://relay.dev/graphql/connections.htm>: `pageInfo` has non-null
  `hasNextPage` and a nullable `endCursor`): the first request leaves `cursorVariable` out. Each next request sets it to
  the previous page's `endCursor`. The fetch stops when `hasNextPage` is `false`. A `pageInfo` without a boolean
  `hasNextPage` is `QUERY_FAILED`: "<path>.hasNextPage not found: add pageInfo { hasNextPage endCursor } to the query".
  `hasNextPage: true` with a null or empty `endCursor`, or an `endCursor` already used in this fetch, is
  `QUERY_FAILED`.
- `offset`: `offsetVariable` starts at 0 and grows by the number of records each page returned. The fetch stops on an
  empty page.
- Every page counts toward `maxPages`, the size limit (bytes received over all pages) and the 120 s total.

**Records.** The value at `data.<records>`:

- an array at a path whose last segment is `edges`: each item's `node` (an item without an object `node` is
  `QUERY_FAILED`);
- any other array: each item is a record, and must be an object;
- an object with an `edges` array: each edge's `node` (an edge without an object `node` is `QUERY_FAILED`);
- an object with a `nodes` array: the nodes;
- anything else, or missing: `QUERY_FAILED`, naming the path.

So `records: "products.edges"` and `records: "products"` read the same records from a Relay connection. A list field
that is really named `edges` and holds records can be read through a GraphQL alias (`items: edges { … }`).

The output has every key that appears at the top level of any record, in order of first appearance, on every record,
with `null` where a record lacks it (section 3.3, "every record has every key"). Nested values stay as the server gave
them.

**Responses** (GraphQL spec §7.1: `errors` is "a non-empty list"; a field error gives "a partial result",
<https://spec.graphql.org/October2021/#sec-Response-Format>):

| Answer | Result |
| --- | --- |
| `2xx` with no `errors` and an object `data` | The page. |
| `2xx` with `errors` (even alongside `data`) | `QUERY_FAILED` with the first error's `message` and `path`, and the count of the others. Flux never imports a partial result. Exception: an error whose `extensions.code` is `THROTTLED` is waited out (2 s, 4 s, 8 s while the total allows), then `RATE_LIMITED`. |
| `2xx` with `data` null or missing | `QUERY_FAILED`. |
| `401`, `403` | `AUTH_FAILED`, with the first error message when the body has one. With `auth: "oauth"`, a `401` is first answered by one `invalidate()` and a repeated request (above). |
| `429` | Wait `Retry-After` (seconds or an HTTP date) when it fits in the total, at most 3 times. Then `RATE_LIMITED`. |
| Another `4xx` with GraphQL `errors` (`application/graphql-response+json` uses `400` for validation errors) | `QUERY_FAILED` with the first message. |
| Another `4xx` without them | `CONNECT_FAILED`: "<host> answered HTTP <status>". |
| `5xx` | One retry after 2 s, then `CONNECT_FAILED`. |
| `3xx` | `CONNECT_FAILED`: redirects aren't followed for a POST. |
| A body that isn't a JSON object | `QUERY_FAILED`: "<host> didn't answer with a GraphQL response (HTTP <status>)". No body text is quoted. |

Quoted messages go through `quoteSafely` and are cut to 500 characters.

**Mapping defaults.** The form names `format: "jsonl"`. Nothing else: GraphQL schemas have no common key.

**Incremental runs:** section 4. There is no `since` variable: a generic one would produce partial feeds, which the
missing-entries rules refuse for paged sources (`template-format.md` §10). A schema that supports it can filter in the
query itself.

**Tests.** `docs/shared/fixtures/connectors/graphql/` holds recorded exchanges both platforms replay. A local
reference server (`graphql` and `graphql-http`) runs the real connector in the Pro test suites.

### 2.11 Notion

Reads one Notion data source on API version `2026-12-01` and writes each page as an API record (section 3.3): its
typed properties, its files as attachment objects, and optionally its content as HTML (section 3.4).

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"notion"` | yes | |
| `dataSource` | string | yes | A UUID, with or without dashes, stored dashed and lower-case. A choice from `pro/notion/data-sources`, with `allowOther` so an ID can be pasted. |
| `content` | boolean | no, default `true` | Fetch each page's content into `_content`. |
| `archived` | boolean | no, default `false` | Include archived pages (`archive_status: "all"`). Pages in the trash are never included. `true` is a draft mode (section 2.18.5, D72): on EmDash its jobs start with publish off, and both cores warn when they publish. |
| `token` | string, secret | yes | 1 to 1,024 characters. |

```json
{
  "kind": "notion",
  "config": {
    "dataSource": "11111111-1111-4111-8111-111111111111",
    "content": true,
    "credentials": { "token": "notion-products-token" }
  }
}
```

**API version.** Every request sends `Notion-Version: 2026-12-01` (<https://developers.notion.com/reference/versioning>;
upgrade guide <https://developers.notion.com/guides/get-started/upgrade-guide-2026-12-01>). Since `2025-09-03` a
database is "a container for one or more data sources", and rows are queried per data source
(<https://developers.notion.com/reference/retrieve-a-database>). On `2026-12-01`, a query returns only the title unless
`filter_properties` lists every property wanted, and a person's `name` may be `null`.

**Auth and sharing** (<https://developers.notion.com/docs/authorization>). The user creates an internal connection in
Notion's developer portal and copies its API token. Creating one needs a workspace owner. The token gives read access
to nothing until a page or database is shared with the connection: "•••" menu → "Add connections". Each request sends
`Authorization: Bearer <token>`. The form's help says this, and asks for a connection with only "Read content"
(<https://developers.notion.com/reference/capabilities>).

**Hosts.** `api.notion.com` only, pinned like the Wave 1 connectors' hosts; a redirect is `CONNECT_FAILED`. Notion's
file downloads go through the core's media fetch, with its own guard.

**Picker** (section 2.8).

| Field | Route (EmDash; WordPress adds `flux-importer-pro/v1/`) | `after` | Items |
| --- | --- | --- | --- |
| `dataSource` | `pro/notion/data-sources` | `token` | `POST /v1/search` with `{"filter": {"property": "object", "value": "data_source"}, "page_size": 100}`, every page (`start_cursor`; <https://developers.notion.com/reference/post-search>). Each item is the data source ID, labelled with its title's plain text. An `incomplete` `request_status` adds the notice "Notion listed only part of your data sources; paste an ID if yours is missing". |

**Reading the data source.**

1. Schema: `GET /v1/data_sources/{id}` (<https://developers.notion.com/reference/retrieve-a-data-source>). Its
   `properties` give each property's `id`, `name` and `type`, in the order Notion returns them. `404` is `NOT_FOUND`:
   "The data source isn't shared with this connection: open its database in Notion, ••• → Add connections".
2. Pages: `POST /v1/data_sources/{id}/query` (<https://developers.notion.com/reference/query-a-data-source>), with one
   `filter_properties` query parameter per property ID and the body
   `{"page_size": 100, "archive_status": "active" | "all", "sorts": [{"timestamp": "created_time", "direction": "ascending"}], "start_cursor"?: …}`,
   until `has_more` is `false`. Property IDs are sent as the schema gives them, which may already contain `%XX`
   sequences, and are never encoded twice. A `request_status.type` of `incomplete` (Notion's 10,000-results cap) is
   `TOO_LARGE`: "Notion returns at most 10,000 pages per query; split the database or filter it in a view-specific
   data source". A sort by `created_time` keeps the order stable between fetches.
3. Long values: a `relation` with `has_more: true`, or a `people` value with 25 entries, is read in full from
   `GET /v1/pages/{page_id}/properties/{property_id}` with `page_size=100`, every page (`start_cursor`;
   <https://developers.notion.com/reference/page-property-values>). Rich-text mentions past 25 aren't fetched: they
   only shorten the plain text of a very long mention list.
4. Content (when `content` is `true`): `GET /v1/blocks/{page_id}/children?page_size=100`, every page (`start_cursor`),
   then the same for each block with `has_children`, depth first, in order
   (<https://developers.notion.com/reference/get-block-children>: "Returns only the first level of children").
   `child_page` and `child_database` blocks aren't descended, and nor is a block of section 3.4's last row (the types
   that write nothing: `child_database` … an HTML `embed.file_upload`). A `synced_block` whose `synced_from` names another block reads that block's children instead. A `404`
   there (the original isn't shared) leaves it empty. More than 10,000 blocks in one page is `TOO_LARGE`, naming the
   page.

**Output keys.** In this order:

1. `_id` (the page ID, dashed), `_url`, `_createdTime`, `_lastEditedTime` (ISO 8601 with `Z`, as Notion gives them);
2. `_icon` (an emoji string, an attachment object, or `null`), `_cover` (an attachment object or `null`);
3. every property, by name, in schema order: names that are array indexes (`0` to `4294967294`, written without
   leading zeros) first, in ascending numeric order, then the others in the order Notion returns them. That is the
   order JavaScript's `JSON.parse` gives the schema's `properties` object; WordPress sorts to match;
4. `_content` (HTML, `""` for an empty page), only when `content` is `true`.

A property named like one of these `_` keys gets `_2` added, as repeated headers do. An icon of type `emoji` is the
emoji; of type `file` or `external` an attachment object (below); of any other type (`custom_emoji`, `icon`) `null`.

**Property values** (<https://developers.notion.com/reference/page-property-values>):

| Type | Output |
| --- | --- |
| `title`, `rich_text` | The `plain_text` of every item, joined (`""` for none). |
| `number` | number or `null` |
| `select`, `status` | the option's `name`, or `null` |
| `multi_select` | list of option names |
| `date` | `start` only. Date only: `YYYY-MM-DD`. With a time: ISO 8601 in UTC with `Z` (`2026-12-01T07:30:00.000Z`). With no offset but a `time_zone`, it is read in that zone; a time that occurs twice (a fold) is the earlier instant, and one that doesn't occur (a gap) moves forward by the gap's length, as Temporal's `"compatible"` disambiguation and PHP's `DateTime` do. With neither, it is kept without a zone. `end` isn't written; the docs say a range imports its start. |
| `people`, `created_by`, `last_edited_by` | `{ "id", "name", "email" }`, `name` and `email` `null` when Notion gives none (2026-12-01); a list for `people`. Groups and bots give `"email": null`. |
| `files` | list of attachment objects (below) |
| `checkbox` | `true` or `false` |
| `url`, `email`, `phone_number` | string or `null` |
| `formula` | the inner value: string, number, boolean, or a `date` as above; `null` for `unsupported` |
| `relation` | list of page IDs (dashed) |
| `rollup` | `number` or `date` as above; `array`: each item converted by its own type, except that a `files` item gives the list of its files' `name`s (below); `null` for `unsupported` or `incomplete` |
| `created_time`, `last_edited_time` | ISO 8601 with `Z` |
| `unique_id` | `"<prefix>-<number>"`, or the number when there is no prefix |
| `verification` | its `state` |
| `place` | `{ "lat", "lon", "name", "address" }` or `null` |
| `button` | `null` |
| any other type | the value as the API gives it (the value under the key its `type` names) |

Files inside a rollup aren't attachments. A rollup item carries no source page or property, and its index is the
position in the relation, so no identity built from it is stable across entries (two related pages' `photo.jpg` at
index 0 would merge, and one page's photo would be downloaded again under every entry that relates to it), and no
endpoint refreshes it. So a `files` item in a rollup `array` writes only the files' `name`s, Notion-hosted and
external alike: `[["photo.jpg"], ["photo.jpg", "back.png"]]`. Nothing in it expires, so `stableHash` (section 4) needs
no rule for it. To import those files, import the related data source with its `files` property and reference it.
The docs say so.

`docs/shared/fixtures/connectors/notion-properties.json` pins one value of each type, and `rollup-files`.

**Files.** Each file object (<https://developers.notion.com/reference/file-object>) becomes an attachment object with
the keys `id`, `url`, `filename`, then `expiresAt` and `refresh` for Notion-hosted files (section 3.3), in that order:

| Source | `id` | `url` | `filename` | `expiresAt` | `refresh` |
| --- | --- | --- | --- | --- | --- |
| `files` property, `type: "file"` | `notion:f:` + SHA-256 hex of `page_id`, `property_id`, index and `name`, each followed by LF | `file.url` | `name` | `file.expiry_time` | `property:<page_id>:<property_id>:<index>` |
| `files` property, `type: "external"` | `notion:x:` + SHA-256 hex of the URL | `external.url` | `name` | none | none |
| file block (`image`, `file`, `pdf`, `video`, `audio`) | `notion:b:` + SHA-256 hex of `block_id` and the block's `last_edited_time`, each followed by LF | the file's URL | `name`, else the URL's last segment | `expiry_time` for `file` | `block:<block_id>` for `file` |
| cover and icon, `type: "file"` | `notion:c:` + SHA-256 hex of `page_id`, `cover` or `icon`, and the URL's last path segment, each followed by LF | `file.url` | the URL's last segment | `expiry_time` | `page:<page_id>:cover` or `page:<page_id>:icon` |
| cover and icon, `type: "external"` | `notion:x:` + SHA-256 hex of the URL | `external.url` | the URL's last segment | none | none |

IDs are written as Notion gives them (dashed; a property ID with its `%XX` sequences), the index counts from 0, and
"the URL's last segment" is the last segment of its path, percent-decoded. Identity follows what the user can change.
A property file keeps its media item until its name or position changes. A replaced file with the same name in the
same position isn't downloaded again: the docs say to set `refresh: true` on the mapping for that case. A block file
gets a new identity whenever its block is edited.

**Refresh** (section 3.3 and `template-format.md` §12.2). `refreshAttachment` reads the reference:

- `block:<id>` → `GET /v1/blocks/{id}`;
- `property:<page>:<prop>:<index>` → `GET /v1/pages/{page}/properties/{prop}`, item `index`;
- `page:<id>:cover|icon` → `GET /v1/pages/{id}`.

Each answers the new `url` and `expiry_time` as `{ url, expiresAt }`. A missing item, or a file that is now external,
answers `null`. The connector checks the licence in `refreshAttachment`, as in `fetch`.

**Mapping defaults.** The form's `format` is `"jsonl"`, and its `suggest` is
`{ "key": "_id", "referenceMatch": "key", "html": ["_content"] }`. Every Notion data source is keyed by page ID, a
relation links to entries imported from the related data source, and a content field is mapped as HTML with images
imported. Relations to a data source not shared with the connection don't appear in the schema at all, and the docs
say so.

**Incremental runs:** section 4.

**Rate limits** (<https://developers.notion.com/reference/request-limits>): 180 requests a minute (about 3 a second) on
most plans and 600 a minute on Business and Enterprise. A data source query has its own limit of about 3 a second per
connection, and the workspace limit is shared by all its connections.

- The connector paces itself to at least 350 ms between requests (about 2.9 a second) on every plan.
- On `429` it waits `Retry-After` ("an integer number of seconds", at most 60 for the connection limit), or
  `additional_data.retry_after`, when the wait fits in the total. It does this at most 5 times in a fetch, then gives
  `RATE_LIMITED`.
- A `429` with `public_api_request_blocked` isn't retried: `RATE_LIMITED` with Notion's message.
- `500`, `502`, `503`, `504` and `529` are retried after 1 s, then after 2 s. Then they are `CONNECT_FAILED`.

**Limits.** Notion declares a total of 240 s (section 6). In 240 s at 350 ms a request, a fetch makes at most about
680 requests. A first fetch with content reads about 600 short pages. Later fetches read the listing and the changed
pages only. A data source past that needs `content: false` for its first import, or a narrower data source. The docs
give this arithmetic. A fetch that runs out of time is `TIMEOUT` and says how far it got: "Timed out after 240 s, with
the content of 412 of 950 pages read". On Workers, a first fetch with content needs the Paid plan's subrequest limit.

**Errors.**

| Answer | Code and message |
| --- | --- |
| `401 unauthorized` | `AUTH_FAILED`: "Notion refused the token". |
| `403 restricted_resource` | `AUTH_FAILED`: "The connection lacks the Read content capability". |
| `404 object_not_found` | `NOT_FOUND`, with the sharing message of step 1. |
| `400 validation_error` | `BAD_CONFIG`, with Notion's message. |
| `409 conflict_error` | Retried once after 1 s, then `CONNECT_FAILED`. |

Notion's messages go through `quoteSafely`, cut to 500 characters.

**Tests.** `docs/shared/fixtures/connectors/notion/`, `notion-blocks/` and `notion-properties.json` hold recorded
exchanges, block trees with their HTML, and property values, written from the API reference pages cited above
(`2026-12-01` shapes). There is no Notion emulator.

### 2.12 MySQL and MariaDB

One kind reads both: MySQL and MariaDB speak the same protocol. Its fields have SQL Server's names, as PostgreSQL's and
Oracle's do, so the SQL kinds read alike.

| Field | Type | Required | Default |
| --- | --- | --- | --- |
| `kind` | `"mysql"` | yes | |
| `host` | string | yes | |
| `port` | integer | no | `3306` |
| `database` | string | yes | |
| `user` | string | yes | |
| `password` | string, secret | yes | |
| `encrypt` | boolean | no | `true` |
| `trustServerCertificate` | boolean | no | `false` |
| `ca` | string | no | none |
| `query` | string | yes | |
| `pageSize` | integer | no | `1000` |
| `watermark` | string | no | none |

These rules apply to `mysql` and `postgres` (section 2.13):

- `database` is 1 to 128 characters without control characters. Logins use a user name and a password.
- `query` is 1 to 65,536 characters, run as written, and must return exactly one result set (section 3.2). The
  connector doesn't parse or rewrite it; the docs recommend a login that can only `SELECT`.
- `pageSize`, 1 to 10,000, is how many rows are read from the server at a time. It bounds memory; it doesn't change
  the output.
- `ca` is one or more PEM certificates, at most 65,536 characters, trusted in addition to the system's CAs (on
  WordPress, WordPress's bundle), as for FTPS (section 2.2). It has no effect without `encrypt`.
- `watermark` is as for SQL Server (section 2.4): a column of the query, 1 to 128 characters without control
  characters, for the watermark check of section 4.
- The only secret is `password`.

**TLS**, the same on both kinds and both platforms:

| `encrypt` | `trustServerCertificate` | Behaviour |
| --- | --- | --- |
| `true` | `false` (default) | TLS is required. The certificate's chain must lead to a trusted CA (the system's or WordPress's, plus `ca`) and must name `host`. No TLS, or a failed check, is `CONNECT_FAILED`. |
| `true` | `true` | TLS is required, but the certificate isn't checked (self-signed). The admin's help text says this protects against eavesdropping but not against impersonation. |
| `false` | any | No TLS: the login, the password included, and the rows travel in clear text. The admin says so, as for SQL Server. |

Known limits, which the docs state:

- **mysql2 with an IP address as `host`.** mysql2 sends no server name and skips the name check for an IP address, so
  it checks only the chain. The admin help says to use a host name for a full check. If WordPress's `mysqli`
  (mysqlnd) turns out to check only the chain too, the WordPress help and docs say so; the rule above stays.
- **MySQL without TLS and a `caching_sha2_password` login** (MySQL 8's default). The client must fetch the server's
  RSA key to send the password. The connector allows this (mysql2 `allowPublicKeyRetrieval: true`; mysqlnd does it by
  default) only when `encrypt` is `false`, a choice the admin has already made for clear text.

How each driver is set:

| | `encrypt: true`, verified | `encrypt: true`, trusted | `encrypt: false` |
| --- | --- | --- | --- |
| mysql2 | `ssl: { ca: [system CAs…, ca], rejectUnauthorized: true, verifyIdentity: true }` | `ssl: { rejectUnauthorized: false }` | no `ssl`, `allowPublicKeyRetrieval: true` |
| pg | `ssl: { ca: [system CAs…, ca], rejectUnauthorized: true }` (Node checks the name against `servername`, or against the IP address) | `ssl: { rejectUnauthorized: false }` | `ssl: false` |
| `mysqli` | `ssl_set(null, null, <CA file>, null, null)` and the flag `MYSQLI_CLIENT_SSL` | the flags `MYSQLI_CLIENT_SSL \| MYSQLI_CLIENT_SSL_DONT_VERIFY_SERVER_CERT` (the second flag alone connects without TLS) | no flag |
| `pgsql` / `pdo_pgsql` | `sslmode=verify-full sslrootcert=<CA file>` | `sslmode=require sslrootcert=<a path that doesn't exist>` | `sslmode=disable` |

- **System CAs on Node.** When `ca` is set, Node's `tls.rootCertificates` plus `ca` are passed, so `ca` adds to the
  system's CAs and doesn't replace them. Without `ca`, no `ca` is passed and Node's defaults apply.
- **The CA file on WordPress** is the FTPS connector's: WordPress's `wp-includes/certificates/ca-bundle.crt`, plus `ca`,
  in a private temporary file in uploads, deleted when the step ends. libpq needs a file: without one, `verify-full`
  looks for `~/.postgresql/root.crt`, and `sslrootcert=system` needs libpq 16, which many hosts lack.
- **Explicit settings.** pg reads `PG*` environment variables and `~/.pgpass` for any setting it isn't given, so the
  connector always passes `host`, `port`, `database`, `user`, `password` and `ssl`: a host's environment never changes
  a connection. pg also falls back to `PGSSLNEGOTIATION` and `PGOPTIONS`, so it always passes `sslnegotiation:
  "postgres"` (pg's default; `direct` would fail every source without TLS and every server before PostgreSQL 17), and,
  only when `PGOPTIONS` is set, `options: "-c client_encoding=UTF8"`, which repeats what pg sends anyway, so `-c
  search_path=…` or `-c role=…` can't change what the query reads. Without `PGOPTIONS` no `options` are sent, because
  older PgBouncer refuses a startup packet that has them. libpq on WordPress reads more: `PG*` variables, `~/.pgpass`,
  `pg_service.conf` (through `PGSERVICE`), and `~/.postgresql/root.crt`, which turns `sslmode=require` into
  `verify-ca` when it exists. So the conninfo (or the PDO DSN) always sets `host`, `port`, `dbname`, `user`,
  `password`, `sslmode`, `sslrootcert` (a path that doesn't exist for the trusted row, so `require` checks nothing, as
  the admin chose), `connect_timeout` and `client_encoding=UTF8`. Task 8 tests with `PGSSLMODE`, `PGCLIENTENCODING`
  and a `root.crt` set in the environment.

```json
{
  "kind": "mysql",
  "config": {
    "host": "db.example.com",
    "port": 3306,
    "database": "shop",
    "user": "flux_reader",
    "encrypt": true,
    "trustServerCertificate": false,
    "query": "SELECT sku, name, price, updated_at FROM products WHERE active = 1",
    "pageSize": 1000,
    "watermark": "updated_at",
    "credentials": { "password": "shop-db-reader" }
  }
}
```

### 2.13 PostgreSQL

As MySQL and MariaDB (section 2.12), fields, rules and TLS, with `kind: "postgres"` and `port` defaulting to `5432`.
On WordPress the connector uses the `pgsql` extension when it is loaded, else `pdo_pgsql` (`PDO::ATTR_EMULATE_PREPARES`
off, `PDO::ATTR_STRINGIFY_FETCHES` off, section 3.2), else neither: section 7, `DRIVER_MISSING`.

```json
{
  "kind": "postgres",
  "config": {
    "host": "db.example.com",
    "port": 5432,
    "database": "shop",
    "user": "flux_reader",
    "encrypt": true,
    "trustServerCertificate": false,
    "query": "SELECT sku, name, price, updated_at FROM products WHERE active",
    "pageSize": 1000,
    "watermark": "updated_at",
    "credentials": { "password": "shop-db-reader" }
  }
}
```

### 2.14 Contentful

Wave 6 (design appendix `docs/superpowers/specs/2026-12-23-pro-integrations-wave-6-design.md` §4.1). Reads every
entry of one content type through the Content Delivery API (CDA), or the Content Preview API for drafts, and writes
each entry as an API record (section 3.3), with rich text as HTML (section 3.5)
(<https://www.contentful.com/developers/docs/references/content-delivery-api/>).

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"contentful"` | yes | |
| `space` | string | yes | `^[A-Za-z0-9_-]{1,64}$`. |
| `environment` | string | no, default `master` | `^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}$`, and not containing `..`. The CDA can't list environments, so it is typed. |
| `region` | `"us"` \| `"eu"` | no, default `"us"` | A static choice. |
| `api` | `"delivery"` \| `"preview"` | no, default `"delivery"` | A static choice. `preview` reads drafts with a preview token. It is a draft mode (section 2.18.5, D72): on EmDash its jobs start with publish off, and both cores warn when they publish. |
| `contentType` | string | yes | `^[A-Za-z0-9_-]{1,64}$`. A choice from `pro/contentful/content-types`, labelled with each type's name, `allowOther`. Percent-encoded in paths. |
| `locale` | string | no, default the space's default locale | `^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,3}$`. A choice from `pro/contentful/locales`, `allowOther`. |
| `token` | string, secret | yes | A delivery or preview access token, 1 to 1,024 characters. |

```json
{
  "kind": "contentful",
  "config": {
    "space": "fluxspace001",
    "environment": "master",
    "contentType": "blogPost",
    "locale": "en-US",
    "credentials": { "token": "contentful-blog-token" }
  }
}
```

**Auth.** `Authorization: Bearer <token>`. The CDA also takes `access_token=`, which is never used, so the token never
lands in a URL a log might keep. Tokens are created per space under Settings → API keys. A delivery token reads only
published content.

**Hosts.** Pinned, chosen by `region` and `api`, for the fetch and the pickers alike: `cdn.contentful.com` (`us`,
`delivery`), `cdn.eu.contentful.com` (`eu`, `delivery`), `preview.contentful.com` (`us`, `preview`),
`preview.eu.contentful.com` (`eu`, `preview`; Content Preview API reference, D32). A preview token fails on a `cdn`
host, and an EU space on a US host. A redirect is `CONNECT_FAILED`. Asset downloads (`images.ctfassets.net`,
`assets.ctfassets.net`, for EU spaces `images.eu.ctfassets.net`, `assets.eu.ctfassets.net`, and the like) go through
the core's media fetch, with its own guard.

**Picker** (section 2.8). Both use the fetch's host and the configured `environment`, and answer the items in
Contentful's order.

| Field | Route (EmDash; WordPress adds `flux-importer-pro/v1/`) | `after` | Items |
| --- | --- | --- | --- |
| `contentType` | `pro/contentful/content-types` | `space`, `environment`, `region`, `api`, `token` | `GET /spaces/{space}/environments/{environment}/content_types?limit=1000`: each type's `sys.id`, labelled with its `name`. |
| `locale` | `pro/contentful/locales` | `space`, `environment`, `region`, `api`, `token` | `GET /spaces/{space}/environments/{environment}/locales?limit=1000`: each locale's `code`, labelled with its `name`. |

**Reading.** Every path starts with `/spaces/{space}/environments/{environment}`:

1. The check of section 4 (two requests).
2. Schema: `GET …/content_types/{contentType}`: the fields in order, with their IDs, types, `items` and `linkType`.
   Fields marked `disabled` or `omitted` are left out.
3. Tags: `GET …/tags?skip=0&limit=1000`, then the next `skip` while fewer than `total` tags have been read, for the
   names of `metadata.tags`.
4. Entries: `GET …/entries?content_type=<id>&locale=<code>&include=1&limit=100&order=sys.createdAt,sys.id&cursor=true`
   (`locale` only when set), with cursor pagination, which the CDA recommends over `skip` for a whole collection. The
   response's `pages.next` is a path with a `pageNext` token, documented without the environment
   (`/spaces/{space}/entries?pageNext=<token>`). Only the `pageNext` value is read from it: each later page is
   `GET …/entries?pageNext=<token>&limit=<the current limit>` on the configured environment's path and the same host
   (D33), and the fetch stops when `pages.next` is absent.
   The CDA locks every parameter but `limit` into the cursor token (same page, "Pagination"), so a later page keeps
   `content_type`, `locale` and `include` and may change `limit`. Linked assets come in `includes.Asset`; links that
   can't be resolved (an unpublished asset) are listed in `errors` as `notResolvable`
   (<https://www.contentful.com/developers/docs/concepts/links/>).
5. A response over Contentful's 7 MB limit (<https://www.contentful.com/developers/docs/technical-limits/>) is refused.
   The CDA doesn't document how, so any `400` whose `message` matches `response size` (case-insensitive) counts. The
   connector halves `limit` (rounding down, never below 10: 100, 50, 25, 12, 10) and repeats the same page, and keeps
   the smaller `limit` for the rest of the fetch. A refusal at 10 is `TOO_LARGE` naming the entry range: "Contentful
   refused entries <from> to <to> as over its 7 MB response limit, even 10 at a time", counting from 1 over the fetch.

**Output keys.** The metadata keys (section 3.3): `_id` the entry's `sys.id`, `_type` the content type ID, `_locale`
the entry's `sys.locale`, `_createdAt` the CDA's `sys.createdAt`, which is the first publication, `_updatedAt` and
`_publishedAt` both `sys.updatedAt`, the last publication (the CDA renames the management API's times, same page,
"sys"). Then `_tags` (the names of `metadata.tags`, in Contentful's order; a tag the tags listing doesn't have gives
its ID), `_fieldTypes` (an object of each field ID to its Contentful `type`, `Text`, `RichText` and so on, the same on
every record, so the sample shows which fields are Markdown), then each field by its ID in schema order, `null` when
the entry has no value for it. Contentful field IDs start with a letter, so none can collide with a metadata key.

**Values.**

| Contentful type | Output |
| --- | --- |
| `Symbol`, `Text` | string (`Text` may be Markdown: see `_fieldTypes` and the design appendix's D7) |
| `Integer`, `Number` | number |
| `Boolean` | boolean |
| `Date` | `YYYY-MM-DD` for a date only; an instant with an offset as ISO 8601 with `Z`, as JavaScript's `toISOString` writes it (`2026-11-20T08:30:00.000Z`); a time without an offset kept as given, without a zone |
| `Location` | `{ "lat", "lon" }` |
| `Object` | the JSON as given (a child map can read it) |
| `RichText` | HTML, by the mapping of section 3.5 |
| `Link` to an `Asset` | an attachment object (below), or `null` when it can't be resolved |
| `Link` to an `Entry` | the entry ID, always: a reference needs only the ID, and an unpublished target fails at the reference as it would anyway |
| `Array` of `Symbol` | list of strings |
| `Array` of `Link` to `Asset` | list of attachment objects, unresolvable ones left out |
| `Array` of `Link` to `Entry` | list of entry IDs, all of them (as the single link) |
| `ResourceLink`, `Array` of `ResourceLink` | the `urn` / list of `urn`s |

**Assets** (<https://www.contentful.com/developers/docs/concepts/images/>). `file.url` is protocol-relative; the output
prefixes `https:`. The attachment object is `{ id, url, filename, type, size, width?, height?, title, description }`:
`filename` is `file.fileName`, `type` `file.contentType`, `size` `file.details.size`, `width` and `height` from
`file.details.image` when it is there, `title` and `description` the asset's (`null` when absent). `id` is
`contentful:` plus the SHA-256 hex of the space, the environment, the asset ID and `file.url` as the CDA gives it
(protocol-relative), each followed by LF. Contentful asset URLs change when the file is replaced, so a replaced file
gets a new identity and is downloaded once; an unchanged one is never downloaded twice. `title` and `description` are
extra keys the `image` mapping ignores; the preset reads `description` as alt text. URLs don't expire, so there is no
`refresh`.

**Mapping defaults.** The form's `format` is `"jsonl"`, and its `suggest` is
`{ "key": "_id", "referenceMatch": "key", "translationOf": "_id" }`.

**Rate limits.** 55 uncached requests a second, 78 on paid plans (technical limits page). The connector paces itself to
10 a second (at least 100 ms between requests), which the fixtures don't pin. A `429` waits
`X-Contentful-RateLimit-Reset` seconds, at most 3 times a fetch while the total allows, then `RATE_LIMITED`.

**Errors** (<https://www.contentful.com/developers/docs/references/errors/>; the body is
`{ "sys": { "type": "Error", "id": "<error ID>" }, "message", "details"? }`):

| Answer | Code and message |
| --- | --- |
| `401 AccessTokenInvalid` | `AUTH_FAILED`: "Contentful refused the token". |
| `404 NotFound` | `NOT_FOUND`, naming the space, environment or content type, from `details.type` and `details.id`. |
| `400 InvalidQuery` with a `details.errors[]` item named `unknownContentType` | `NOT_FOUND`: "No content type <contentType> in environment <environment>" (the check's `entries` request answers this before the schema request would answer `404`). |
| another `400` | `BAD_CONFIG`, with Contentful's `message`, except the size refusal above. |
| `429` | The waits above, then `RATE_LIMITED`. |
| `5xx` | One retry after 2 s, then `CONNECT_FAILED`. |

Contentful's messages go through `quoteSafely`, cut to 500 characters.

**Tests.** `docs/shared/fixtures/connectors/contentful/` holds recorded exchanges and
`docs/shared/fixtures/rich-text/contentful/` the rich-text cases. There is no Contentful emulator.

### 2.15 Sanity

Wave 6 (design appendix §4.2). Reads every document of one type through the HTTP query API with GROQ and writes each
as an API record (section 3.3), with Portable Text as HTML (section 3.5).

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"sanity"` | yes | |
| `projectId` | string | yes | `^[a-z0-9]{1,32}$`. |
| `dataset` | string | yes | `^[a-z0-9][a-z0-9_-]{0,63}$`. |
| `type` | string | yes | 1 to 256 characters. A choice from `pro/sanity/types`, `allowOther`. Sent as a GROQ parameter, never interpolated. |
| `perspective` | `"published"` \| `"drafts"` | no, default `"published"` | A static choice. `drafts` needs a token: without one it is `BAD_CONFIG`, "Reading drafts needs a token", before any request (D38). `drafts` is a draft mode (section 2.18.5, D72): on EmDash its jobs start with publish off, and both cores warn when they publish. |
| `language` | string | no | Read only documents whose `languageField` equals it (without `baseLanguage`, also those that have no `languageField`; below), and pick this language from field-level translations. |
| `languageField` | string | no, default `language` | `^[A-Za-z_][A-Za-z0-9_]{0,63}$`. |
| `baseLanguage` | string | no | With `language`: write `_translationOf`, the ID of the document's base-language version (below). |
| `token` | string, secret | no | A robot token (Viewer is enough), 1 to 1,024 characters. Public datasets need none for published documents. |

```json
{
  "kind": "sanity",
  "config": {
    "projectId": "flux0proj",
    "dataset": "production",
    "type": "post",
    "language": "fr",
    "baseLanguage": "en",
    "credentials": { "token": "sanity-blog-token" }
  }
}
```

**API.** `POST https://<projectId>.api.sanity.io/v2025-02-19/data/query/<dataset>?perspective=<perspective>` with
`Content-Type: application/json` and the body `{ "query", "params" }` (<https://www.sanity.io/docs/http-reference/query>).
From `v2025-02-19` the default perspective is `published`; the connector always sends it. The live API, not the API
CDN, so a re-run never reads a stale cache. The answer is `{ "query", "result", "ms", … }`; the connector reads
`result`.

**Auth.** `Authorization: Bearer <token>` when a token is set (<https://www.sanity.io/docs/content-lake/http-auth>).
Robot tokens are made at sanity.io/manage → API → Tokens. Asset files are public on Sanity's CDN even for a private
dataset (<https://www.sanity.io/docs/apis-and-sdks/image-urls>), so downloads need no token.

**Hosts.** The pinned pattern `<projectId>.api.sanity.io`, with `projectId` checked against its rule before the host is
built. A redirect is `CONNECT_FAILED`. Asset downloads (`cdn.sanity.io`) go through the core's media fetch.

**Picker** (section 2.8).

| Field | Route | `after` | Items |
| --- | --- | --- | --- |
| `type` | `pro/sanity/types` | `projectId`, `dataset` | The query `array::unique(*[!(_id in path("_.**"))]._type)` with `params` `{}`, on the `published` perspective (with the token when one is set): each type, labelled with itself, sorted in code-point order. Types starting with `sanity.` or `system.`, and `translation.metadata`, are left out. |

**Reading** (paging by `_id`, as Sanity recommends over large offsets,
<https://www.sanity.io/docs/content-lake/paginating-with-groq>). `<filter>` is `_type == $type`; with `language` and no
`baseLanguage`, `_type == $type && (!defined(<languageField>) || <languageField> == $language)`; with `language` and
`baseLanguage`, `_type == $type && <languageField> == $language` (D35). `languageField` is checked against its pattern
before it goes into the query. Without `baseLanguage` a document without the language field is read whatever
`language` says: a dataset that translates field by field has none, and `language` then only picks the values (below),
and a base-language source keeps documents written before the translation plugin was added. A translation source
(`baseLanguage` set) reads only documents labelled with its language.

1. The check of section 4 (one request).
2. Documents: the query `*[<filter> && _id > $lastId] | order(_id) [0...500]` with `params`
   `{ "type", "lastId" }` (plus `language`), `lastId` `""` for the first page, then the last `_id` of the page before
   (as Sanity returned it), until a page has fewer than 500 documents. Under `drafts` a draft's `_id` is written
   without its `drafts.` prefix, so keys don't change when a draft is published.
3. Assets, when the page has any `asset._ref`: one query,
   `*[_id in $ids]{ _id, url, originalFilename, mimeType, size, "dimensions": metadata.dimensions }` with `params`
   `{ "ids" }`, every distinct `asset._ref` of the page in order of first appearance (documents in order, each
   depth first).
4. Translations, with `language` and `baseLanguage`: one query per page,
   `*[_type == "translation.metadata" && references($ids)]{ translations }` with `params` `{ "ids" }`, the page's
   document IDs as Sanity returned them. These are the translation metadata documents of the
   document-internationalization plugin (<https://www.sanity.io/docs/studio/localization>), whose `translations[]`
   items reference each language version in `value._ref` and name the language in `language`, or in `_key` for older
   versions of the plugin. Each document gets the `_ref` of the item for `baseLanguage` in the metadata document that
   references it, without a `drafts.` prefix, or `null` when there is none.

**Output keys.** The metadata keys (section 3.3): `_id`, `_type`, `_locale` (`language`, or `null` without it),
`_createdAt`, `_updatedAt` as Sanity gives them, `_publishedAt` `null` (Sanity has no system publication time). Then
`_rev`, `_translationOf` (only with `language` and `baseLanguage`), then every other top-level key, in order of first
appearance over the whole fetch, `null` where a document lacks it (as GraphQL's records, section 2.10). Other
top-level keys starting with `_` (`_originalId`, `_system` and so on) are left out. The union needs the whole fetch
before the first line is written, so the output is held in memory, and its bytes count against the size limit as they
are held (section 5).

**Values.** Sanity's API has no schema (the schema lives in the Studio's code), so values are normalised by shape,
recursively, everywhere in the document, in this order of precedence:

| Shape | Output |
| --- | --- |
| An array whose items have `_type: "block"` (Portable Text) | HTML, by the mapping of section 3.5 |
| `{ "_type": "slug", "current" }` | the `current` string |
| An object with `asset._ref` starting `image-` or `file-` | an attachment object: `id` `sanity:` + the asset `_id`, `url`, `filename` (`originalFilename`), `type` (`mimeType`), `size`, `width`/`height` for images (`dimensions`); plus `alt` and `caption` when the object has them as strings, in that order. A missing asset gives `null`. |
| `{ "_type": "reference", "_ref" }` (weak references too) | the referenced ID, without a `drafts.` prefix |
| An internationalized-array value list: items with `_type` starting `internationalizedArray` and a `value`, keyed by `language` (the plugin's v5 shape) or by `_key` (its v4 shape), as the localization page shows | with `language` set, that language's `value` (normalised), or `null` when the list has none; otherwise the list as given |
| Any other object or array | kept, with its items normalised (so a child map can read it); `_key` is kept |

"Items have `_type: "block"`" means a non-empty array whose every item is an object, at least one of them a `block`:
Portable Text may hold custom blocks beside the `block`s.

**Mapping defaults.** The form's `format` is `"jsonl"`, and its `suggest` is
`{ "key": "_id", "referenceMatch": "key", "translationOf": "_translationOf" }`.

**Rate limits and errors.** Sanity allows 500 requests a second per IP
(<https://www.sanity.io/docs/content-lake/technical-limits>).

| Answer | Code and message |
| --- | --- |
| `401`, `403` | `AUTH_FAILED`: "Sanity refused the token". |
| `404` | `NOT_FOUND`, with Sanity's `message` (an unknown dataset or project). |
| `400` | `BAD_CONFIG`, with the error's `description` (a GROQ error, such as a `languageField` that is a GROQ keyword). |
| `429` | Wait `Retry-After` when it fits in the total, at most 3 times, then `RATE_LIMITED`. |
| `5xx` | One retry after 2 s, then `CONNECT_FAILED`. |

Sanity's messages go through `quoteSafely`, cut to 500 characters.

**Tests.** `docs/shared/fixtures/connectors/sanity/` and `docs/shared/fixtures/rich-text/sanity/`. There is no Sanity
emulator.

### 2.16 Strapi

Wave 6 (design appendix §4.3). Reads every entry of one collection through the REST API of Strapi 5
(<https://docs.strapi.io/cms/api/rest>) and writes each as an API record (section 3.3), with Blocks as HTML
(section 3.5). Strapi 4 is not supported (the design appendix's D9; owner question 8): a response in its
`data[].attributes` shape is `BAD_CONFIG`, "This is Strapi 4: upgrade to Strapi 5, or read its REST API as a URL
source".

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"strapi"` | yes | |
| `url` | string | yes | The Strapi base URL (`https://cms.example.com`, `https://example.com/cms`, or a Strapi Cloud `*.strapiapp.com`): as a URL source's URL (`parseSourceUrl`, as for GraphQL, section 2.10), with no user info, query or fragment. A path is kept as a prefix: `/api/…` is appended after it, with one `/` between. |
| `collection` | string | yes | The plural API ID (`articles`): `^[a-z0-9][a-z0-9-]{0,99}$`. Typed: an API token can't read the schema (below). |
| `locale` | string | no | `^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,3}$`. A choice from `pro/strapi/locales`, `allowOther`, because a read-only token may not reach it. |
| `status` | `"published"` \| `"draft"` | no, default `"published"` | A static choice. `draft` is a draft mode (section 2.18.5, D72): on EmDash its jobs start with publish off, and both cores warn when they publish. |
| `populate` | string | no, default `*` | `*`, or a query-string fragment of `populate…=…` parameters only (`populate[cover]=true&populate[blocks][populate]=*`), at most 4,096 characters: split on `&`, each part a name and a value joined by `=`, the name percent-decoded `populate` or `populate[…`. Names and values are percent-decoded as `decodeURIComponent` decodes (a `+` stays a `+`; a bad escape is refused). Anything else is `BAD_CONFIG`, before any request. |
| `token` | string, secret | no | An API token, Read-only being enough (<https://docs.strapi.io/cms/features/api-tokens>), 1 to 1,024 characters. Without it, the collection needs public `find` permission. |

```json
{
  "kind": "strapi",
  "config": {
    "url": "https://cms.example.com",
    "collection": "articles",
    "locale": "en",
    "credentials": { "token": "strapi-articles-token" }
  }
}
```

**Auth.** `Authorization: Bearer <token>` when a token is set. Read-only tokens "can only access the `find` and
`findOne` actions", so they can't list content types; the collection is typed, and the form's help says where to find
its plural API ID.

**Hosts.** The URL goes through the core's guarded fetch (section 4.2), as for S3 and GraphQL (D15): public addresses
only, private ones in development. A guard refusal is `CONNECT_FAILED`, with the guard's message, before any request.

**Redirects.** None is followed (D15). A `3xx` is `CONNECT_FAILED`: "<url> redirects to <target>: enter that URL
instead" (common for `http` to `https`, or a missing or extra path prefix). The target is the `Location` resolved
against the request, cut to the base URL a user would type (its origin and the path before `/api/`, or the origin
alone), with no query or fragment, and quoted through `quoteSafely`. Where
the path holds `/api/` more than once, the last one counts.

**Picker** (section 2.8).

| Field | Route | `after` | Items |
| --- | --- | --- | --- |
| `locale` | `pro/strapi/locales` | `url` | `GET <url>/api/i18n/locales` (through the guarded fetch, with the token when one is set): each locale's `code`, labelled with its `name`, in Strapi's order. A `401` or `403` answers no items, with the notice "This token can't list locales. Type the locale code." |

**Reading.** Each request adds `locale=<locale>` and `status=<status>` when they are set.

1. The check of section 4 (one request).
2. Entries: `GET <url>/api/<collection>?pagination[page]=<n>&pagination[pageSize]=100&sort[0]=id:asc` plus the
   `populate` parameters (`populate=*` by default, or each pair of the fragment), from `n` = 1 until `n` passes
   `meta.pagination.pageCount` or a page's `data` is empty
   (<https://docs.strapi.io/cms/api/rest/sort-pagination>). A server whose    `api.rest.maxLimit` is lower answers a smaller `pageSize`; the connector follows `pageCount` either way. Relations,
   media, components and dynamic zones are not populated by default
   (<https://docs.strapi.io/cms/api/rest/populate-select>); `populate=*` reaches one level, which reaches cover images,
   authors and categories. Deeper components need the `populate` fragment, which the docs explain.
3. A response whose `data` items have an `attributes` object and no `documentId` is Strapi 4: `BAD_CONFIG` as above.
   An empty Strapi 4 collection (`data: []`) can't be told apart, so it stages an empty file; its first entry then
   fails the fetch as Strapi 4.

**Output keys.** The metadata keys (section 3.3): `_id` (the `documentId`, shared by a document's locales), `_type`
(the collection), `_locale` (the entry's `locale`, or `null`), `_createdAt`, `_updatedAt`, `_publishedAt` (`createdAt`,
`updatedAt`, `publishedAt` as Strapi gives them, `null` when absent; `_locale` and the three times are also `null` when
they aren't strings), then every other top-level field in order of
first appearance over the whole fetch, `null` where an entry lacks it (`id`, `documentId`, `locale`, `localizations`
and the three times left out).

**Values**, by shape, recursively, tested in this order (a Strapi 5 media object carries a `documentId` too, so media is
tested before related documents):

| Shape | Output |
| --- | --- |
| An array of Blocks nodes (a non-empty array whose every item is an object with a `type` in `paragraph`, `heading`, `list`, `quote`, `code`, `image` and a `children` array) | HTML, by the mapping of section 3.5 |
| A media object (`url`, `mime` and `hash`) | an attachment object: `url` made absolute when it starts with `/` (the local upload provider's form) by string concatenation, not URL resolution: the base URL without a trailing `/`, then the path (`https://example.com/cms` or `https://example.com/cms/` and `/uploads/a.jpg` give `https://example.com/cms/uploads/a.jpg`, D34). A `url` starting with `//` followed by neither `/` nor `\` is protocol-relative: it takes the base URL's scheme (`//cdn.example.com/a.jpg` gives `https://cdn.example.com/a.jpg` under an `https` base) and is never appended to the base URL. Any other `url` is kept as given. The resulting URL keeps its query for the download; `id` `strapi:` + SHA-256 hex of that absolute URL without its query and fragment, followed by LF, so a private bucket's signed URL (`…?X-Amz-Signature=…`, new on every fetch) keeps one ID; `filename` `name`; `type` `mime`; `size` (Strapi gives KB: × 1,000, rounded); `width`, `height` when they are numbers; then `alt` (`alternativeText`) and `caption`. A `name`, `size`, `alternativeText` or `caption` that Strapi omits or sends with another type gives `null` in `filename`, `size`, `alt` or `caption`, never `""` or a missing key |
| A list of media objects | list of attachment objects |
| A related document (an object with `documentId`) | its `documentId` |
| A list of related documents | list of `documentId`s |
| A component, a repeatable component, a dynamic-zone item (`__component`) | kept as objects, values normalised, so a child map can read them; a component's `id` is kept |
| A string (Markdown rich text, text, UID) | kept as it is |

The identity uses the absolute `url`, not the media `id`, because a Blocks `image` node's image object has `url` and
`hash` but no `id` (`@strapi/blocks-react-renderer` types). So one file is one media item whether it appears in a
media field, in Blocks, or both, and a replaced file (a new `hash`, so a new `url`) is a new one. A Blocks image whose `hash` a media field of the same page also holds takes that field's `url` and `id` (a private bucket signs only the field's URL). Markdown and plain text are both strings, and a read-only token can't read which a field is; the preset maps
a body as HTML (the design appendix's D7; owner question 6).

**Mapping defaults.** The form's `format` is `"jsonl"`, and its `suggest` is
`{ "key": "_id", "referenceMatch": "key", "translationOf": "_id" }`.

**Errors** (the body is `{ "data": null, "error": { "status", "name", "message", "details" } }`):

| Answer | Code and message |
| --- | --- |
| `401`, `403` | `AUTH_FAILED`: "The token can't read <collection>: give it find, or make find public". |
| `404` | `NOT_FOUND`: "No collection with the plural API ID <collection>". |
| `400` | `BAD_CONFIG`, with Strapi's `error.message`. |
| `429` | Wait `Retry-After` at most 3 times while the total allows, then `RATE_LIMITED`. |
| `5xx` | One retry after 2 s, then `CONNECT_FAILED`. |
| `3xx` | `CONNECT_FAILED`, as "Redirects" says. |

Strapi's messages go through `quoteSafely`, cut to 500 characters.

**Tests.** `docs/shared/fixtures/connectors/strapi/` and `docs/shared/fixtures/rich-text/strapi/`. A local Docker
Strapi 5 is an emulator for the docs and the release checks, not for automated tests.

### 2.17 Ghost

Wave 6 (design appendix §4.4). Reads every post or page through the Content API (a Content API key) or the Admin API
(an Admin API key, as a JWT), and writes each as an API record (section 3.3). Both send `Accept-Version: v5.0`
(<https://docs.ghost.org/content-api>, <https://docs.ghost.org/admin-api>).

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"ghost"` | yes | |
| `url` | string | yes | The admin domain, which can differ from the site's (Ghost(Pro) sites use their `*.ghost.io` domain): as a URL source's URL (`parseSourceUrl`), with no user info, query or fragment. A path is kept as a prefix, for Ghost installed in a subdirectory: `https://example.com/blog` gives `https://example.com/blog/ghost/api/…`. |
| `resource` | `"posts"` \| `"pages"` | no, default `"posts"` | A static choice. |
| `status` | `"published"` \| `"all"` | no, default `"published"` | A static choice, Admin API only. `published` reads published posts and email-only newsletters (status `sent`); `all` adds drafts and scheduled posts. `all` is a draft mode (section 2.18.5, D72): on EmDash its jobs start with publish off, and both cores warn when they publish. |
| `contentKey` | string, secret | one of the two | A Content API key: `^[0-9a-f]{26}$`. |
| `adminKey` | string, secret | one of the two | An Admin API key, `<id>:<secret>`: `^[0-9a-f]{24}:[0-9a-f]{64}$`. |

Exactly one of `contentKey` and `adminKey` is set, else `BAD_CONFIG`.

```json
{
  "kind": "ghost",
  "config": {
    "url": "https://blog.example.com",
    "resource": "posts",
    "credentials": { "adminKey": "ghost-migration-admin-key" }
  }
}
```

**Why two keys.** The Content API serves only public data. A members-only or paid post comes back with an empty `html`
through it (Ghost forum answers from the Ghost team:
<https://forum.ghost.org/t/content-api-hides-html-for-members-only-posts/21386>,
<https://forum.ghost.org/t/html-of-post-is-blank-when-querying-for-members-only-paid-posts/31556>), and email-only
newsletters aren't served at all. A newsletter site moving away needs those posts, so the Admin key is the recommended
path for a migration, and the Content key is for public sites. Both come from a Custom Integration in Ghost Admin →
Integrations; the form and docs recommend a dedicated one for the move, deleted afterwards.

**Publishing with the Admin key.** With the Admin key, members-only and paid posts and email-only newsletters are
imported in full, even with `status` `published`, so a job that publishes them makes paywalled posts and newsletters
that were never on the website free public pages. Keep Publish off, or filter on `visibility` (and `email_only`):
`visibility = 'public' and email_only != true` keeps the posts the website shows to everyone. With `status` `all` the
source also reads drafts and scheduled posts, a draft mode (section 2.18.5, D72): on EmDash its jobs start with
Publish off ("Reading drafts? Publish starts off; turning it on publishes drafts on your live site.", the EmDash
source dialog's words), and on WordPress Publish stays on and the publish warning shows. `status` `all` is guarded
whichever key is set, although with the Content key, which sends no status, it reads only published posts: the
warning is then needless but safe.

**Content API.** `<url>/ghost/api/content/<resource>/` with the key as `key=<contentKey>`, which the Content API
requires. It is the one secret allowed in a URL: it is never logged and never quoted (below).

**Admin API and its token** (Admin API page, "Token authentication"). `<url>/ghost/api/admin/<resource>/` with
`Authorization: Ghost <token>`. The key is split at `:`; the secret is hex-decoded; the token is a JWT with the header
`{"alg":"HS256","typ":"JWT","kid":"<id>"}` and the payload `{"iat":<now>,"exp":<now + 300>,"aud":"/admin/"}`, in that
key order, JSON without spaces, `now` in whole seconds (rounded down), each part base64url without padding, signed with
HMAC-SHA-256. A token is made at the start of a fetch or picker call and reused for each of its requests; a new one
is made when less than 60 s of it is left. A fetch's 120 s total never runs past that, so in practice a token lives
for one fetch or one picker call: the renewal is defensive, and each platform's unit test covers it
(`ghost/jwt-reused` pins the reuse). HMAC with SHA-256 is deterministic, so
`docs/shared/fixtures/connectors/ghost-jwt.json` pins the exact token for a fixed clock on both platforms. The current
token joins the stored secrets in the map `quoteSafely` withholds, so an upstream message that echoes it is never
quoted.

**Hosts.** The URL goes through the core's guarded fetch (section 4.2), as for Strapi: a guard refusal is
`CONNECT_FAILED` with the guard's message, before any request. Ghost's image host is the core's media fetch's.

**Redirects.** None is followed. A `3xx` is `CONNECT_FAILED`: "<url> redirects to <target>: enter that URL instead".
The target is the `Location` resolved against the request, cut to the base URL a user would type (its origin and the
path before `/ghost/api/`, or the origin alone), with no query or fragment, and quoted through `quoteSafely`. So a
Content API redirect whose `Location` carries `?key=` never shows the key. A Ghost(Pro) custom domain redirects the
Admin API to its `*.ghost.io` domain, and the message names it.

**Reading.**

1. The check of section 4 (one request).
2. `GET …/<resource>/?limit=100&page=<n>&include=tags,authors&formats=html&order=created_at%20asc`, plus, on the
   Admin API, `filter=status:[published,sent]` unless `status` is `all`, and on the Content API `key`, from `n` = 1
   until `meta.pagination.next` is `null` (<https://docs.ghost.org/content-api/pagination>,
   <https://docs.ghost.org/content-api/parameters>: 100 is the maximum `limit`). `formats=html` matters on the Admin
   API, whose default is Lexical (<https://docs.ghost.org/admin-api/posts/overview>).

**Output keys.** The metadata keys (section 3.3): `_id` Ghost's `id`, `_type` `post` or `page`, `_locale` `null`,
`_createdAt`, `_updatedAt` and `_publishedAt` from `created_at`, `updated_at` and `published_at`. Ghost's dates carry
an offset; the output writes them with `Z`, as JavaScript's `toISOString` does (`2026-11-20T08:30:00.000Z`), `null`
for none. Then Ghost's own fields under their own names, in this order, each `null` when the answer lacks it: `uuid`,
`title`, `slug`, `html`, `excerpt`, `custom_excerpt`, `feature_image`, `feature_image_alt`, `feature_image_caption`
(HTML), `featured`, `visibility`, `access`, `status` (Admin) or `null`, `email_only` (Admin) or `null`, `url`,
`canonical_url`, `meta_title`, `meta_description`, `og_image`, `og_title`, `og_description`, `twitter_image`,
`twitter_title`, `twitter_description`, `tags` and `authors` (lists of `{ id, name, slug, visibility }` for tags and
`{ id, name, slug }` for authors, in Ghost's order), `primary_tag` and `primary_author` (the first public tag's and the
first author's `name`, or `null`). **No e-mail address is written**: the Admin API's authors carry one, and it is dropped.
Ghost's own `published_at` is not repeated: it is `_publishedAt`.

**HTML.** `html` is written as Ghost gives it. Ghost renders it from Lexical or mobiledoc on its side, so neither editor
format is read. Ghost's card markup (`kg-card` figures, galleries, bookmarks, embeds) goes through the core's HTML
handling like any HTML: images are imported (`images: "import"`), unknown markup keeps its text, and active content
such as an embed's `<iframe>` is removed on both platforms. Ghost-hosted video, audio and file cards keep their links
to the old site, which break once it is shut down; the docs say to move those files first.

**Mapping defaults.** The form's `format` is `"jsonl"`, and its `suggest` is
`{ "key": "_id", "referenceMatch": "key", "html": ["html"] }`.

**Open cases** (pinned by `ghost/not-ghost-200`, `rate-limit-no-retry-after`, `bad-request-masked`, `primary-tag-internal`,
`content-key-status-null` and `malformed-post`):

- A `200` that isn't the Ghost API's JSON is `NOT_FOUND` with the `404` message: the usual cause is the public domain.
  So is a page item that isn't an object, or a post without a string `id`.
- A `429` without a `Retry-After` that parses waits 2 s, under the same limit of 3 waits.
- Any other `4xx`, such as `400`, is `CONNECT_FAILED`, quoting Ghost's message, with each e-mail address in it as `***`.
- `primary_tag` is the first public tag's `name`: an internal tag, one whose name starts with `#`, never is.
- With the Content key, `status` and `email_only` are `null`, even when the answer holds them.
- One response is read up to the larger of 8 MiB and the site's size limit, which applies to the bytes written.

**Errors** (the body is `{ "errors": [{ "message", "type", … }] }`):

| Answer | Code and message |
| --- | --- |
| `401`, `403` | `AUTH_FAILED`: "Ghost refused the key", and with the Admin key "check the key and the server's clock", as the JWT lives 5 minutes. |
| `404` | `NOT_FOUND`: "No Ghost API at <url>: use the admin domain". |
| `429` | Wait `Retry-After` at most 3 times while the total allows, then `RATE_LIMITED`. |
| `5xx` | One retry after 2 s, then `CONNECT_FAILED`. |
| `3xx` | `CONNECT_FAILED`, as "Redirects" says. |

Ghost's messages go through `quoteSafely`, cut to 500 characters, with the Content key and the current JWT withheld.

**Tests.** `docs/shared/fixtures/connectors/ghost/` and `docs/shared/fixtures/connectors/ghost-jwt.json`. A local
Docker Ghost is an emulator for the docs and the release checks, not for automated tests.

### 2.18 WordPress

Wave 5, train 5B (design appendix `docs/superpowers/specs/2026-12-23-pro-integrations-wave-5-design.md` §5). Sections
2.18.1 to 2.18.5 are that appendix's §5.1 to §5.5 word for word, with its cross-references pointed at this document
(its W3 §3.1 is section 4.2 here, its section 8 is section 4.3, its section 10.3 is section 2.8's file fields, W1
§5.4 is the repeated-header rule of section 2.6, and its section 18 stays the appendix's), except where D41 to D43
amend them: each amended row or sentence names its decision. Section 2.18.6 fixes the exact rules the shared fixtures
pin (`docs/shared/fixtures/connectors/wordpress/`, `wxr/` and `html-entities.json`),
and section 2.18.7 lists what re-reading the REST API handbook and a real WordPress 7.1.5 changed.

#### 2.18.1 Configuration

| Field | Type | Mode | Rule |
| --- | --- | --- | --- |
| `mode` | `"rest"` \| `"wxr"` | both | static choice, default `rest` |
| `site` | string | rest | The site's address, as WordPress's **Settings → General** gives it, checked by the guard of section 4.2. The REST root is discovered from the `Link: <…>; rel="https://api.w.org/"` header of `GET <site>/`, else `<site>/wp-json/`. |
| `postType` | string | both | The type's slug. A choice from `pro/wordpress/post-types` (rest: `GET /wp/v2/types`, types with `rest_base`; wxr: the types found in the uploaded file), with `allowOther`. Default `post`. |
| `statuses` | list of `publish`, `future`, `draft`, `pending`, `private` | both | Default `["publish"]`. In rest mode, anything but `publish` needs the application password. |
| `user` | string | rest | optional: the WordPress user name |
| `appPassword` | secret | rest | optional, with `user`: sent as `Authorization: Basic base64(user:password)`. Application passwords work over `https`, or on a site whose environment type is `local`. The docs note that a host ending TLS at a proxy must pass `HTTPS` through to WordPress. |
| `meta` | list of strings | both | Meta keys to output, at most 50. rest: keys registered with `show_in_rest`; wxr: any key in the file. |
| `comments` | boolean | wxr | default `false` (section 2.18.4) |
| `file` | file field | wxr | an uploaded export (section 2.8), required in wxr mode |

```json
{
  "kind": "wordpress",
  "config": {
    "mode": "rest",
    "site": "https://blog.example.com",
    "postType": "post",
    "statuses": ["publish", "draft"],
    "user": "editor",
    "meta": ["subtitle"],
    "credentials": { "appPassword": "blog-editor-app-password" }
  }
}
```

```json
{
  "kind": "wordpress",
  "config": {
    "mode": "wxr",
    "postType": "page",
    "comments": true,
    "file": {
      "uploadId": "01JFXR3W2Q4M8N6P7R9S0T1V2W",
      "name": "flux-fixture-blog.WordPress.2026-12-01.xml",
      "bytes": 48213,
      "sha256": "<64 hex>"
    }
  }
}
```

#### 2.18.2 Output (both modes)

One API record per post. The keys always appear, in this order:

| Key | Value |
| --- | --- |
| `_id` | the post ID (number) |
| `type`, `status`, `slug`, `link` | strings (`link` is `null` in wxr when the item has none) |
| `title` | rest with a password: `title.raw`. rest without one: `title.rendered` with HTML entities decoded (the named entities WordPress emits through `wptexturize` and `esc_html`, and numeric references), so "Tea &#038; cake" arrives as "Tea & cake". wxr: the `<title>` text. |
| `content`, `excerpt` | HTML: rest `content.rendered` and `excerpt.rendered`, with or without a password (D42 amends the appendix's "`raw` with a password"); wxr `content:encoded` and `excerpt:encoded`, which are the stored form, not the rendered one (below) |
| `protected` | `true` when the post has a password, else `false`: rest `content.protected`; wxr a non-empty `wp:post_password` (D43 adds this key) |
| `date_gmt` | ISO 8601 with `Z`, or `null` unless the status is `publish`, `private` or `future` |
| `modified_gmt` | ISO 8601 with `Z`; in wxr, `wp:post_modified_gmt` when the file has it, else `null` |
| `author` | `{ "id", "name", "slug" }` (rest from `_embed=author`; wxr from the channel's `wp:author`) |
| `parent`, `menu_order` | numbers (`0` when none) |
| `featured_image` | an attachment object or `null`: `id` `wordpress:<site host>:media:<attachment id>`, `url`, `alt`, `filename` |
| `<taxonomy>` | one key per taxonomy on the type, by the taxonomy's name in both modes: rest the key and `slug` of its `/wp/v2/taxonomies` entry, wxr the `domain` (D41 amends the appendix's "by REST base"). `category` and `post_tag` become `categories` and `tags`. The value is the term **names**. |
| `<taxonomy>_slugs` | the same terms' slugs |
| `meta` | an object of the named meta keys |
| `comments` | wxr with `comments: true` only (section 2.18.4) |

Keys from taxonomies or meta that clash with a fixed key get `_2` added (as repeated headers do, section 2.6). ACF's
REST output is later (design appendix section 18). Meanwhile ACF fields registered with `show_in_rest` arrive through
`meta`.

**Where the two modes differ.** The same post gives the same record in both modes except here, and the 5B docs say so:

- **Content.** REST gives the rendered HTML: blocks rendered, shortcodes expanded, `wpautop`'s paragraphs added,
  `wptexturize`'s typography. WXR gives what the database stores: block comments (`<!-- wp:paragraph -->`),
  unexpanded shortcodes (`[gallery]`, `[caption]`, plugin shortcodes), and in a classic-editor post line breaks where
  REST has `<p>`, so paragraphs merge into one when imported as HTML. A WXR excerpt is empty for every post with an
  automatic excerpt. A site that wants rendered content uses `rest` mode.
- **Titles.** REST without a password gives the rendered title, decoded (`Tea & “cake” — Ada’s choice…`); REST with
  one and WXR give the stored title (`Tea & "cake" -- Ada's choice...`).
- **Taxonomies.** WXR has `post_format` when a post has a format; REST exposes no `post_format` taxonomy.
- **`author.slug`** is REST's `user_nicename` and WXR's `wp:author_login`, which differ for a login with characters
  `sanitize_title` changes (capitals, `@`, `.`).
- **`modified_gmt`** is `null` in a WXR file without modified times (section 2.18.7).

**Content WordPress doesn't show publicly.** `status` other than `publish`, and `protected`, mark posts WordPress keeps
from visitors: private posts, drafts, pending and scheduled posts, and password-protected posts. Without an
application password, REST gives a protected post's `content` and `excerpt` as `""`; with one, and in WXR always, they
are the whole post. The output never drops these posts, so the template decides: the preset (section 2.18.5) keeps
them unpublished on both platforms, and a template made by hand should map or filter `status` and `protected` too.

The platforms differ in what a later run can do (D43). On WordPress a mapped `post_status` is written on every
update, so the status of each post the feed still holds follows the source: a post made protected (its status stays
`publish`, so it stays in the feed) becomes a draft, and with `statuses` that list the status a post moved to, a
post made private or a draft follows too. A post that leaves the feed (made private, pending or a draft, or
scheduled again, when `statuses` is `["publish"]`, the default) gets no record, so it is left as it is unless the
template has `rules.missing`. On EmDash a record never carries a status: a job only drafts new entries
(`publish: false`) or, through `rules.missing`, unpublishes entries that left the feed. Section 2.18.5 gives each
platform's default, the alternative its wizard offers, and the warning both show.

#### 2.18.3 REST mode

- **Requests.** `GET <root>wp/v2/<rest_base>?status=<statuses>&per_page=100&page=<n>&orderby=id&order=asc&_embed=author,wp:featuredmedia,wp:term`,
  with `context=edit` when a password is set. Paging is by `X-WP-TotalPages`.
- **A moving total.** An `X-WP-Total` that changes between pages restarts once, then fails with `CONNECT_FAILED`:
  "Posts changed while reading; try again".
- **Taxonomies** come from `GET <root>wp/v2/taxonomies?type=<postType>`. Embedded `wp:term` lists are matched by each
  term's `taxonomy`, never by position.
- **Incremental** (section 4.3). The listing is `?_fields=id,modified_gmt&per_page=100`, and changed posts are fetched
  with `include=<up to 100 IDs>`.
- **Errors.**

  | Answer | Code and message |
  | --- | --- |
  | `401` with a password | `AUTH_FAILED`: "WordPress refused the application password. Some hosts drop the Authorization header; ask the host to pass it through". |
  | `400 rest_invalid_param` naming `status` | `AUTH_FAILED`: "Reading drafts and other statuses needs the application password". With a password set, section 2.18.6 amends the message to name the host too. |
  | `404 rest_no_route` | `NOT_FOUND`: "<postType> isn't available in the REST API (show_in_rest is off)". |
  | `401`/`403` without a password | `AUTH_FAILED`: "The REST API is restricted on this site; add an application password". |
  | No REST link and no `/wp-json/` | `NOT_FOUND`: "No WordPress REST API at <site>". |
  | `3xx` | `CONNECT_FAILED`: "WordPress redirects to <host>; use the address in Settings → General". Section 2.18.6 names the scheme too, and lets a redirect on the site's own origin go on to the `/wp-json/` probe. |

#### 2.18.4 WXR mode

WXR is WordPress's export format (Tools → Export): RSS 2.0 with the `wp:` namespace `http://wordpress.org/export/1.2/`.
Versions 1.0 and 1.1 are read too.

- **The reader.** It streams the uploaded file, with no DOM. A DOCTYPE with an internal subset or an external entity is
  refused before anything is read. It makes two passes over the upload, which `readFile` / `file()` can re-open: first
  attachments, then items.
- **Items.** Each `<item>` whose `wp:post_type` is `postType` and whose `wp:status` is in `statuses` is one record.
  Attachment items map `wp:post_id` to `wp:attachment_url` and `_wp_attachment_image_alt`.
- **The featured image** is `_thumbnail_id` resolved through that map, or `null`.
- **Terms.** `<category domain nicename>` adds its text to `<domain>` and its nicename to `<domain>_slugs`.
- **Comments** (`comments: true`). Each approved `wp:comment` becomes `{ "_id", "author", "date_gmt", "content",
  "parent" }`, with no e-mail, URL or IP.
  - EmDash can map them with `children` into a comments collection.
  - On WordPress, children are posts only (`template-format.md` §13), so comments can become posts of a chosen type,
    not WordPress comments.
- **Dates.** `0000-00-00 00:00:00` is `null`.
- **Content** is the stored form, as section 2.18.2 says: block markup, shortcodes, and line breaks instead of `<p>`
  in classic posts. The 5B `file` field's help text says so and points at `rest` mode for rendered content.
- **`protected`** is `true` for an item whose `wp:post_password` isn't empty (D43). The password itself is never output.
- **Change detection.** The upload's SHA-256 equal to the previous fetch's means unchanged.
- **Errors.** Not WXR gives `BAD_CONFIG`: "This isn't a WordPress export file (WXR)". No items of `postType` succeeds
  with no records.

WXR from a URL is later (design appendix section 18).

#### 2.18.5 Preset

The shared file is `docs/shared/presets/wordpress.json`, with one variant, `post`, which fits any post type (posts
and pages have the same record shape). Its `requires` is `["modified_gmt", "link"]`, so it doesn't match other JSON
Lines feeds in the wizard. It maps:

- title, slug, content (as HTML, images imported), excerpt and the featured image;
- terms by name (create missing);
- `date_gmt` as the published date (D43: empty for a scheduled post, below);
- the key `_id`.

Per the presets README it sets no `rules.missing`. Each Pro package ships a byte-for-byte copy.

**Status (D43 adds this).** Content WordPress doesn't show publicly (section 2.18.2) stays unpublished:

- **On WordPress** the preset's `wp_post_status` role (WordPress target `post_status`) maps
  `"expr": "protected = true or status = 'future' ? 'draft' : status"`. A private post stays private, a draft stays a
  draft, a protected post becomes a draft (a template has no `post_password` target), and a scheduled post becomes a
  draft (below). A mapped `post_status` overrides the job option `publish` for each record (`template-format.md` §3).
  Like every mapping, it is written on each update of a post the feed still holds whenever the post's status differs
  from the mapped one, unless `rules.protectEdited` protects it (`template-format.md` §1: the record rules mean the
  same on both platforms). So a status an editor sets on the site goes back to the mapped status at the next run, even
  when the source's status didn't change. A job whose posts editors change on the site turns `protectEdited` on: the
  editor's status then stays, with the warning `field_edited`, until the source's status is the post's again. A post
  that leaves the feed is left unless the template has `rules.missing` (section 2.18.2).
- **On EmDash** the role is normally left unmatched. EmDash matches a role to a field by name (`applyPreset`, which
  scores the role's name and `match`, not its label): `wp_post_status` gives the tokens `wp`, `post` and `status`,
  and a field takes the role when it shares two of them (`post_status`, "Post status", "Post state", "WP status"),
  not when it shares one (`status`, `state`). That match is wanted: a field named for the post's status is where the
  WordPress status belongs, and a select whose options aren't WordPress statuses fails each record with
  `invalid_option`, which the dry run shows, so the user can unmap it. EmDash has no per-record status
  (`template-format.md` §11.3: only the job option `publish` decides), so:
  - **The default.** On EmDash every place that starts or saves a job for a source of kind `wordpress` defaults
    `publish` to `false`: the wizard, the schedule form, the import-now form, and agent and CLI jobs (the MCP tools
    and `em` commands that start an import). Nothing new is stored in the template. So every run writes new entries
    as drafts and publishes none unless the user turns `publish` on, which shows the warning below; the editor
    publishes the drafts. The 5B EmDash core task (wizard, schedule and import forms, agent and CLI job defaults)
    builds it.
  - **The alternative, the user's choice in the wizard:** the wizard inserts the filter
    `status = 'publish' and protected = false` and `rules.missing: { "action": "unpublish" }` (with the
    `rules.owner` that `rules.missing` needs), and the user turns `publish` on. The public posts are published, and a post that later turns private, protected or a draft leaves
    the feed and is unpublished rather than left, within the missing phase's safety nets (the missing-entries
    design, `docs/superpowers/specs/2026-11-12-flux-import-m5c-missing-entries-design.md`): an entry an editor changed since the import last wrote it is left
    (`missing_edited`), and when more than `maxPercent` (25 by default) of the entries leave in one run, none is
    removed and the job warns. D40's "no `rules.missing`" is about the preset file; this is the saved template.
- **The warning, the same on both platforms.** It shows whenever a job for a `wordpress` source publishes (on
  EmDash `publish: true`; on WordPress the job option, or a mapped `post_status` that can give `publish`), unless the
  template carries both the filter the wizard inserted and `rules.missing: { "action": "unpublish" }`, or the admin
  dismissed the warning for that template. "Inserted by the wizard" is recorded when the wizard inserts it, never
  found by matching the expression's text, and lapses when `source.filter` is edited; a stricter filter the user
  writes doesn't count, and the user dismisses the warning instead. The record and the dismissal are stored with the
  template (beside it, not in the template format, so a template file and an export don't carry them). The text
  says: "This job publishes WordPress posts. Posts that are private, protected or drafts at the source, now or later,
  can be published here. Use the wizard's filter and unpublish rule, or keep publish off (on WordPress, map the status to draft)."
- **The WordPress wizard** offers the same alternative: the filter `status = 'publish' and protected = false` and
  `rules.missing: { "action": "unpublish" }` (unpublishing is a draft on WordPress, `template-format.md` §3), and
  shows the same warning when they're absent, as above. Its job option `publish` keeps its default (`true`), since
  the role sets each post's status. The 5B WordPress free task builds it.
- **Shopify and WooCommerce (D50 adds this).** Sources of kind `shopify` and `woocommerce` get the same: on EmDash
  the default, the alternative and the warning above; on WordPress the wizard's alternative and warning, with the job
  option `publish` keeping its default (`true`), as for `wordpress`. The connector's own filter takes the WordPress
  one's place, each inserted with `rules.missing: { "action": "unpublish" }` as above: `status = 'ACTIVE'` for
  Shopify products, `isPublished = true` for Shopify articles and for Shopify pages, and `status = 'publish'` for
  WooCommerce products. The warning names what the job publishes: "This job publishes Shopify products. Products
  that aren't active at the source, now or later, can be published here.", "This job publishes Shopify articles.
  Articles that are hidden at the source, now or later, can be published here.", "This job publishes Shopify pages.
  Pages that are hidden at the source, now or later, can be published here." or "This job publishes WooCommerce
  products. Products that are private, drafts or pending at the source, now or later, can be published here.", each
  followed by "Use the wizard's filter and unpublish rule, or keep publish off (on WordPress, map the status to draft)." Shopify collections and WooCommerce
  categories have no status at the source, so they get no filter and no warning (the EmDash default still starts
  them unpublished). On WordPress the presets' status roles set each product's or article's status, as for posts. The
  5C EmDash core task and the 5C WordPress free task build it.
- **Sources that read drafts (D72 adds this).** A source of another kind gets the same default and warning when
  its configuration reads unpublished content. The modes, per kind, are: Sanity `perspective: "drafts"`
  (section 2.15), Strapi `status: "draft"` (section 2.16), Ghost `status: "all"` (section 2.17), Contentful
  `api: "preview"` (section 2.14) and Notion `archived: true` (section 2.11). Both cores keep this as a table of the
  config key and the values that read drafts, per kind, and look a source's guard up by a guard key: `mode:drafts`
  for a source in one of these modes, else its resource, as above. On EmDash such a source's jobs start with
  `publish: false`, everywhere the default above applies. On WordPress the job option `publish` keeps its default
  (`true`), as for `wordpress`, and the warning shows. **There is no alternative:** three of the five modes write no
  per-record marker, and reading unpublished versions is the mode's point, so neither wizard offers a filter, and the
  warning goes away only when publish is off or the warning is dismissed for the template. A template is never
  "guarded" by the absence of a filter: an inline template with no filter and `rules.missing` unpublish still warns.
  The warning names the mode: "This job publishes Sanity documents read with drafts. Drafts and unpublished changes at
  the source can be published here. Keep publish off, or read published documents only.", "This job publishes Strapi
  entries read as drafts. Drafts and unpublished changes at the source can be published here. Keep publish off, or
  read published entries only.", "This job publishes Ghost posts read with drafts and scheduled posts. Drafts and
  scheduled posts at the source can be published here. Keep publish off, or read published posts only.", "This job
  publishes Contentful entries read through the Preview API. Drafts and unpublished changes at the source can be
  published here. Keep publish off, or read entries through the Delivery API." or "This job publishes Notion pages
  read with archived pages. Archived pages at the source can be published here. Keep publish off, or leave archived
  pages out." `docs/shared/fixtures/publish-guard-cases.json` pins, for each kind and configuration, the guard key,
  the filter, the EmDash default and the warning, so both cores replay one table.
  **Saving a source into a draft mode drafts its schedules.** A source's config can change after its schedules were
  made, which a kind never could. So when a source is saved with a change of guard key into a draft mode (the guard
  key of the row the save replaced, as it was at the write, was not `mode:drafts`, and the saved row's is), every
  schedule of that source whose `publish` is on is set to `publish: false`, as a new schedule for it would start. It
  happens in the same request, right after the source's write, not atomically with it. Each is a schedule edit (a new
  revision, by the user who saved the source). The save's answer names them (on EmDash `draftedSchedules`, each
  `{ id, name, revision }` with the schedule's new revision, which a client re-pinning those schedules after the save
  must send), and the source dialog says so: "2 schedules of this source now save drafts. Turn Publish on in a
  schedule if you want drafts published." (one schedule: "1 schedule of this source now saves drafts. Turn Publish on
  in the schedule if you want drafts published."). A schedule that couldn't be written is answered as a warning,
  "Schedule <name> (<id>) still publishes: turn Publish off in it, so it saves drafts", and schedules that couldn't be
  read as "The schedules of this source couldn't be checked: turn Publish off in each one that publishes, so it saves
  drafts"; the source is saved. On EmDash these are in `warnings` and again in `draftWarnings`, and the source dialog
  stays open on each, beside the drafted count. A save that keeps the guard key touches no schedule, so a schedule the
  user turned Publish on in after the change keeps it; leaving a draft mode turns nothing back on. A job already
  running keeps the `publish` it was created with.
- **Scheduled posts** (`future`) import as drafts on both platforms. Their `date_gmt` is in the future, which
  `publishedAt` refuses (`published_in_future`, `template-format.md` §11.1), and a mapped `post_status` of `future`
  with an empty date would publish them at once (§11.3). So the preset's `publishedAt` is
  `"expr": "status = 'future' ? null : date_gmt"`, and the status role makes them drafts. On WordPress the role
  writes `draft` on every update while the source post is still `future`, so a post an editor schedules on the site
  goes back to a draft at the next run unless the job protects edited fields (`rules.protectEdited`), which keeps the
  schedule with the warning `field_edited`. Without it, the editor should wait for the source to publish the post,
  after which the next run publishes it with its date. A hand-made template can schedule with `publishAt` instead
  (which can't also map `post_status`, `template-format.md` §3).
- `publishedAt` is otherwise `date_gmt`, which is already `null` for a draft or pending post (section 2.18.2), as
  `template-format.md` §11.3 asks.

#### 2.18.6 Exact rules the fixtures pin

**Configuration.** Strict, as every connector's (section 2). After parsing:

- `mode` is `rest` or `wxr`. `site`, `user` and `appPassword` belong to `rest`; `comments` and `file` to `wxr`; a
  field of the other mode is `BAD_CONFIG`. `site` is required in `rest` mode and `file` in `wxr` mode.
- `site` is an `http` or `https` URL without query or fragment, at most 2,048 characters, and its trailing `/` is
  removed. The guard of section 4.2 checks it when the source is saved and at each use, and checks every address the
  connector derives from it, the REST root included. A refusal is `CONNECT_FAILED` with the guard's message, and no
  request is sent (`guard-refusal`).
- `postType` is 1 to 20 characters of `a-z`, `0-9`, `_` and `-` (WordPress's own limit for a post type key).
- `statuses` is a non-empty subset of the five statuses, kept in the order `publish`, `future`, `draft`, `pending`,
  `private` without repeats, whatever order the configuration lists them in.
- `user` is 1 to 60 characters, and `appPassword` 1 to 1,024 (section 2's `password` rule); each needs the other.
- An `appPassword` needs an `https` site: with an `http` site it is `BAD_CONFIG`: "Application passwords need the
  site's https address", before any request (`password-over-http`), unless the guard allows private networks
  (`allowPrivateNetwork()` on EmDash, a `local` or `development` site on WordPress, section 4.2), where a development
  site may use `http`.
- The application password, and the `Authorization` header built from it, are withheld from every message, log line
  and error, as every connector's secrets are (section 7).
- `meta` holds at most 50 keys of 1 to 255 characters, without repeats.
- In `rest` mode, a status other than `publish` without `appPassword` is `BAD_CONFIG`: "Reading drafts and other
  statuses needs the application password", before any request (`drafts-need-password`).
- `configHash` is the SHA-256 (lowercase hex) of the parsed configuration as compact JSON in this order, without
  `credentials` and without `file` (the upload has its own hash): `rest` `{ mode, site, postType, statuses, user?,
  meta }` (`user` only when set); `wxr` `{ mode, postType, statuses, meta, comments }`.

**Finding the REST root.**

1. `GET <site>/` through the guarded fetch, with no `Authorization` header. Its body isn't read. A `3xx` whose
   `Location`, resolved against `<site>/`, has another scheme, host or port is `CONNECT_FAILED`: "WordPress redirects
   to <scheme>://<host>; use the address in Settings → General", with its `Location`'s scheme and host (and its port
   when it isn't the scheme's default), so an `http` to `https` redirect on the same host reads as a change
   (`redirect-to-www`: "WordPress redirects to https://www.example.com; …"). A `3xx`
   that stays on `site`'s origin (a language plugin sending `/` to `/en/`) isn't followed either, and goes on to step
   3 as an answer with no link (`discover-same-host-redirect`). A `5xx` is retried as below.
2. The root is the URI reference of the first link of the `Link` header (RFC 8288: links separated by `,`, parameters
   by `;`, `rel` quoted or not, and a `,` or `;` inside a quoted string or inside `<…>` separating nothing) whose
   `rel` is `https://api.w.org/`, resolved against `<site>/` (`discover-link-header`, where the header has three
   links, the root's second and one with `title="JSON, v2"`). Several `Link` headers are one list, in order.
   **The root must have `site`'s scheme, host and port.** Otherwise it is `CONNECT_FAILED`, and no further request is
   sent, so the application password never goes over `http` or to a host the admin didn't enter:
   - with a password, when only the scheme differs (an `https` site whose root is `http`: WordPress doesn't see the
     site as https, a Home URL on `http` or `is_ssl()` false behind a proxy): "WordPress doesn't see this site as
     https; application passwords need it to (pass HTTPS through the proxy)" (`root-other-origin`). Pointing the user
     at Settings → General would send them to the `http` address, which `password-over-http` refuses;
   - otherwise: "WordPress gives its REST API at <scheme>://<host>; use the address in Settings → General", with the
     root's scheme and host (and its port when it isn't the scheme's default).
3. Without such a link, `GET <site>/wp-json/` (no `Authorization`). A `2xx` whose body is a JSON object with a
   `namespaces` list holding `"wp/v2"` makes `<site>/wp-json/` the root (`discover-fallback-wp-json`). Anything else
   is `NOT_FOUND`: "No WordPress REST API at <site>" (`no-rest-api`), except a `3xx` (step 1's rules) and a `5xx`
   (retried). A plain-permalink site whose `Link` header a host or plugin strips ends here too; the 5B docs say to
   turn on pretty permalinks or stop stripping the header.
4. **A route** is joined to the root this way: when the root's query has `rest_route` (plain permalinks,
   `<site>/?rest_route=/`), the route is appended to that parameter's value, and the request's other parameters join
   the query (`/?rest_route=/wp/v2/posts&status=publish&…`, `discover-rest-route`); otherwise the route is appended to
   the root's path, which ends with `/`.

**Requests**, each through the guarded fetch, in this order. With a password, every request to a route of the root
sends `Authorization: Basic base64(<user>:<appPassword>)` (the UTF-8 bytes); the requests that find the root never
do.

1. `GET wp/v2/types/<postType>`: its `rest_base`. A `404` (WordPress answers `rest_type_invalid`) is `NOT_FOUND`:
   "<postType> isn't available in the REST API (show_in_rest is off)". When the answer's `rest_namespace` is present
   and isn't `wp/v2` (a type that other code registered under its own namespace, whose `wp/v2` route doesn't exist),
   it is `NOT_FOUND`: "<postType> is in the REST API under <rest_namespace>, which Flux doesn't read; it reads wp/v2",
   with no further request (`rest-no-route`).
2. `GET wp/v2/taxonomies?type=<postType>`: an object keyed by taxonomy slug, each with `slug` and `rest_base`; `{}`
   (and `[]`) means none (`pages`). Its key order is the order of the taxonomy keys in the output.
3. The records, by one of three requests, each with `status=<statuses joined with ",">`, `per_page=100`,
   `orderby=id`, `order=asc`, and `context=edit` with a password:
   - a page of a full fetch: `page=<n>` and `_embed=author,wp:featuredmedia,wp:term`;
   - a page of the listing (section 4.3): `page=<n>` and `_fields=id,modified_gmt`;
   - a batch of changed posts: `include=<up to 100 IDs, ascending, joined with ",">` and the same `_embed`, with no
     `page`. The batches of the changed posts come first, then those of the posts the listing left out (section 4.3,
     "Confirming"): `ceil(n/100)` more requests for `n` such posts, the same request, and none when `n` is 0.

   The `X-WP-TotalPages` of page 1 is the number of pages (`0` and `1` both mean page 1 is the last). Every later
   page's `X-WP-Total` is compared with page 1's of the same pass; a difference starts the pass again from page 1,
   once (`total-changed-restart`, whose output is the second pass's), and a second difference is `CONNECT_FAILED`:
   "Posts changed while reading; try again" (`total-changed-twice`). A `400` whose `code` is
   `rest_post_invalid_page_number` on a page after the first counts as a moving total too: a post deleted or
   unpublished between pages can leave fewer pages than page 1 said, and WordPress then answers that with no
   `X-WP-Total` (`page-past-last-restart`). A missing or non-numeric header on a `2xx` page is `CONNECT_FAILED`.

**Answers.**

- A `5xx` is retried once after 2 s, then `CONNECT_FAILED` (`server-error-retry`). A `429` waits `Retry-After`
  (seconds or an HTTP date) when it fits in the total, at most 3 times, then `RATE_LIMITED`. This is GraphQL's rule
  (section 2.10).
- With a password, a `401` or `403` from a route is section 2.18.3's first row, whatever its `code`: a wrong password
  can come back as `401 incorrect_password` (or `invalid_username`) on the first request, `types/<postType>`, from
  core's `rest_application_password_check_errors` (`auth-401-wrong-password`), and a dropped header as
  `401 rest_forbidden_context` on the first `context=edit` request (`auth-401-header-dropped`). Without a password,
  it is the fourth row.
- A `400` whose `code` is `rest_invalid_param` and whose `data.params` has `status` is the second row when no
  password is set. WordPress checks parameters before permissions, so it answers this, not `401`, both for a
  password whose user can't read those statuses and for a host that drops the `Authorization` header (the request
  then arrives anonymous with a draft status). The two can't be told apart without another request, so with a
  password set the message names both: `AUTH_FAILED`: "The application password's user can't read <statuses>; or
  the host drops the Authorization header (ask the host to pass it through)", with the configured statuses joined
  by ", " (`status-param-refused`).
- A `404` whose `code` is `rest_no_route` is the third row, for a route that doesn't exist although the type's answer
  named `wp/v2`.
- Any other `4xx` is `CONNECT_FAILED`: "<host> answered HTTP <status>", with WordPress's `code` when the body has
  one. A body that isn't the JSON the route answers is `CONNECT_FAILED`. Quoted text goes through `quoteSafely`, cut
  to 500 characters, as everywhere.
- The connector declares a 240 s total (section 6). The bytes received count against the site's limit, as GraphQL's
  do (section 5), and so do the bytes written.

**Records** (section 2.18.2, REST):

- `title` without a password, and every term name in both modes, go through the entity decoder: `&amp;`, `&lt;`,
  `&gt;`, `&quot;`, `&apos;` and `&nbsp;` (U+00A0), and decimal and hexadecimal references (`&#038;`, `&#x2019;`,
  `&#X2019;`), each with its `;`, in one pass, so `&amp;lt;` gives `&lt;`. Any other named entity, a reference without
  `;`, and a reference to 0, a surrogate or a number past U+10FFFF stay as written. Tags stay as written.
  `docs/shared/fixtures/connectors/html-entities.json` pins it. Term names need it because WordPress stores them
  escaped (`Recipes &amp; Tips`), and both the REST API and WXR give that stored form.
- `title` with a password is `title.raw`, unchanged. `content` and `excerpt` are `content.rendered` and
  `excerpt.rendered`, unchanged, with or without a password: `context=edit` gives `rendered` beside `raw`, so a
  password changes only the title and which posts are read (D42, `with-app-password-raw-title`).
- `protected` is `content.protected` as a boolean, `false` when absent (D43, `protected-post`).
- `date_gmt` and `modified_gmt` are WordPress's `YYYY-MM-DDTHH:MM:SS` with `Z` added. For a `draft` or `pending` post
  WordPress fills `date_gmt` with a date computed from the local date, never `null`, so the status rule decides
  (`date-gmt-null-for-draft`).
- `author` is the first `_embedded.author` item's `id`, `name` and `slug`. When that item is an error (it has a
  `code`; WordPress refuses to embed a user with no published posts to an anonymous reader) or is missing, `author` is
  `{ "id": <the post's author>, "name": null, "slug": null }` (`author-embed`).
- `parent` and `menu_order` are the post's when it has them (hierarchical types, and types with page attributes),
  else `0`.
- `featured_image` is `null` unless `featured_media` is above 0 and the first `_embedded["wp:featuredmedia"]` item has
  no `code` (`no-featured-image`). Then it is `{ "id", "url", "alt", "filename" }`: `id` is
  `wordpress:<host>:media:<its id>`, where `<host>` is `site`'s host, lower-cased, with its port when it isn't the
  scheme's default; `url` its `source_url`; `alt` its `alt_text` (`""` when it has none); and `filename` the last
  segment of the URL's path, percent-decoded.
- The taxonomy keys come in pairs, the names key and then its `_slugs` key, one pair per taxonomy in the order of
  step 2. The names key is the taxonomy's name (its key in step 2's answer), with `category` as `categories` and
  `post_tag` as `tags` (D41); `rest_base` is used only for routes. Each key is checked on its own against the fixed
  keys of section 2.18.2 and the keys before it, and gets `_2`, `_3` and so on when it is taken (`name-collision`: a
  taxonomy named `featured_image` gives `featured_image_2` and `featured_image_slugs`). The names and slugs are those of the embedded terms whose
  `taxonomy` is the taxonomy's `slug`, in WordPress's order (`terms-by-taxonomy-not-index`). A taxonomy with no
  terms on the post gives two empty lists.
- `meta` holds each configured key, in the configuration's order, with the value of the post's `meta.<key>`, or
  `null` when it has none (`meta-show-in-rest`).
- A full fetch writes the records in the API's order, ascending IDs, which is section 4.3's order.

**State and change detection.** `rest`: section 4.3, with `inboxMark` 0 (WordPress has no push). `wxr`:
`{ upload, configHash }`, with `upload` the file field's `sha256`. Both equal to `previous.state` is unchanged, with
no read. Otherwise the file is read, and an output whose SHA-256 equals `previous.sha256` is unchanged too.

**The picker** `pro/wordpress/post-types` (section 2.8): `after` names `site` in `rest` mode and `file` in `wxr` mode.

- `rest`: the root (above), then `GET wp/v2/types`, with `Authorization` when a password is given. The items are the
  types with a `rest_base` whose `rest_namespace` is `wp/v2` or absent, leaving out `attachment`, `nav_menu_item` and
  every slug that starts with `wp_` (WordPress's own blocks, templates, navigation, styles and fonts), in the
  answer's order, each `{ "value": <slug>, "label": "<name> (<slug>)" }` (`picker-post-types`).
- `wxr`: every distinct `wp:post_type` of the upload's items, leaving out the same types as `rest` (`attachment`,
  `nav_menu_item` and every slug that starts with `wp_`, which a full export holds) and every one that doesn't match
  `^[a-z0-9_-]{1,20}$`, which `postType` can't hold (a hand-edited `Book Type`, which `wxr/picker-post-types` holds;
  every key WordPress registers matches), in order of first appearance, each `{ "value": <slug>, "label": <slug> }`
  (`wxr/picker-post-types`). At
  most the first 10,000 distinct types are collected, before the filter. The picker reads the upload through the picker
  reader of section 2.8, with the reader's prolog and namespace rules: a file they refuse answers their error.

**The WXR reader.**

- **The encoding.** The file is UTF-8, with or without a byte order mark (`utf8-bom`). An XML declaration naming
  another `encoding` (compared case-insensitively with `UTF-8`), a UTF-16 or UTF-32 byte order mark, and bytes that
  aren't UTF-8 are `BAD_CONFIG`: "This isn't a WordPress export file (WXR)" (`encoding-not-utf8`). So the prolog is
  always read as UTF-8 bytes, and a DOCTYPE can't hide from it in another encoding. WordPress writes its exports in
  the site's charset, which is UTF-8 on every site since 3.5's default. XML whitespace (space, tab, carriage return
  and line feed, nothing else: never NBSP or U+000B as such) after the byte order mark, if there is one, and before
  the XML declaration is skipped (`leading-whitespace`): a theme or plugin that prints a blank line before WordPress's output puts one
  there, and WordPress's importer reads such a file. Anything else before `<?xml` still makes the declaration a parse
  error.
- **Line ends.** As XML 1.0 says (section 2.11), `\r\n` and a lone `\r` become `\n` once the characters XML
  doesn't allow are dropped (below) and before anything else is read, in text, CDATA and attribute values alike, so a post's content never has a `\r` from a line end (`crlf-line-ends`: the
  whole of `wxr-1.2-posts` with `\r\n` line ends gives its output; `numbers-and-lone-cr`: a lone `\r` in a post's
  content and around a number). A `&#13;` reference still gives `\r`. Attribute
  values then have their tabs and line feeds as spaces, as XML says.
- **The prolog.** Before parsing, the bytes before the root element are read: a `<!DOCTYPE` with an internal subset
  (`[`), an external identifier (`SYSTEM` or `PUBLIC`), or both is `BAD_CONFIG`: "This export file declares a DOCTYPE
  with entities; Flux doesn't read it". Each refusal is pinned on its own: an internal subset with nested entities
  and no external identifier (`doctype-internal-entities-only`), an external DTD with no subset
  (`doctype-external-dtd`), and both (`external-entity-refused`). No entity is resolved and no other file or URL is
  opened. Only XML's five predefined entities and character references are read; any other entity reference is a
  parse error. A DOCTYPE with neither is read as if absent.
- **Characters XML doesn't allow.** The C0 controls other than tab, line feed and carriage return (U+0000 to U+0008,
  U+000B, U+000C and U+000E to U+001F), and U+FFFE and U+FFFF, written as themselves, are dropped wherever they are
  in the file, as a filter over the decoded characters before parsing would drop them: in text, CDATA and attribute
  values, and in names, inside tags, in comments and outside the root alike. They go before line ends are
  normalised, so `A\r\v\nB` is `A\nB`, one line end. The output never has them, and the rest is read as if they
  weren't there (`control-characters`: a U+000B in a post's content and a U+0008 in a comment;
  `control-characters-anywhere`: a U+000B before the XML declaration and after the root, `\r` U+000B `\n` in a
  post's content, a U+000C in a `wp:post_name` and in a `nicename`, and a U+0001 in a `wp:post_type`'s start and end
  tags). A post pasted from a word processor can hold them, WordPress's `wxr_cdata()` doesn't strip them, and its
  importer reads such a file; libxml refuses them anywhere, so WordPress Pro filters them out of the bytes before
  XMLReader sees them. A character reference to one (`&#11;`) is still a parse error, as references are read after
  the filter.
- **Whitespace in markup** (between a tag's name and its attributes, around `=`, before `>` or `/>`, after an end
  tag's name) is XML's only: space, tab, carriage return and line feed. **Names** (an element's, in its start and end
  tags, and an attribute's) hold only XML 1.0's name characters (`NameChar`, section 2.3: letters, digits, `.`,
  `-`, `_`, `:`, U+00B7 and the ranges it lists). Any other character in a tag, NBSP or U+3000 say, is a parse error,
  `BAD_CONFIG`, "This isn't a WordPress export file (WXR)", as libxml has it (`nbsp-in-tag`: an NBSP between
  `category` and `domain`; `nbsp-in-name`: `<title` NBSP `>` … `</title` NBSP `>`).
- **Is it WXR.** The root element is `rss` and the document binds a namespace to `http://wordpress.org/export/1.0/`,
  `1.1/` or `1.2/`, which is how elements are matched (by namespace, not by prefix). Anything else, and any XML parse
  error, is `BAD_CONFIG`: "This isn't a WordPress export file (WXR)" (`not-wxr`).
- **An undeclared prefix isn't a parse error.** An element whose prefix no declaration in scope binds is in no known
  namespace and matches nothing, and an attribute with such a prefix is ignored (`undeclared-prefix`: a channel-level
  `<atom:link>` and an item's `<itunes:…>` elements and `itunes:` attribute). WordPress's exporter fires
  `rss2_head` inside `<channel>` but never `rss2_ns`, so a plugin that prints namespaced elements there (a WebSub
  `<atom:link rel="hub">`, a podcast plugin's `<itunes:…>`) leaves their prefixes undeclared, and WordPress's importer
  reads the file. libxml reports such a prefix as a namespace error (`XML_NS_ERR_UNDEFINED_NAMESPACE`), which the
  WordPress reader doesn't treat as a parse error.
- **Pass 1** reads the attachments: each item whose `wp:post_type` is `attachment` maps its `wp:post_id` to its
  `wp:attachment_url` and its first `_wp_attachment_image_alt` meta value (`""` without one). It also collects the
  term domains of the selected items, in order of first appearance, which the taxonomy keys need before the first
  record is written. **Pass 2** writes the records, in the file's order. So an attachment after the post that uses it still resolves
  (`featured-from-thumbnail-id`).
- **A field's text** is the element's own text and CDATA, not its children's: `<title>a<b>c</b>d</title>` is `ad`
  (XMLReader's `readString()` would give `acd`). A repeated field is read once, the first.
- **Values**: `_id`, `parent` and `menu_order` from `wp:post_id`, `wp:post_parent` and `wp:menu_order` as numbers.
  Every number the reader takes from text (these, a comment's `_id` and `parent`, an author's `id`, a `_thumbnail_id`)
  is read one way: trim XML whitespace (space, tab, carriage return, line feed; not NBSP) from both ends, then an
  optional `-` and digits only, within ±(2^53 − 1), is that number (`-0` is `0`); anything else, empty included, is
  `0`, or `null` for an author's `id` and a `_thumbnail_id`. So `" 6\n"` is `6`, and `6abc` and NBSP `6` are `0`
  (`numbers-and-lone-cr`); `type`, `status` and `slug` from `wp:post_type`, `wp:status` and `wp:post_name` (`""` when
  empty); `link` from `<link>`, `null` when absent or empty; `title`, `content` and `excerpt` from `<title>`,
  `content:encoded` and `excerpt:encoded` as their text, CDATA included, with no HTML decoding
  (`entities-and-cdata`); `date_gmt` from `wp:post_date_gmt` and `modified_gmt` from `wp:post_modified_gmt`,
  `YYYY-MM-DD HH:MM:SS` as `YYYY-MM-DDTHH:MM:SSZ`, and `null` when empty, absent (1.0 and 1.1 have no modified
  time) or `0000-00-00 00:00:00`. A draft's `wp:post_modified_gmt` is `0000-00-00 00:00:00` too
  (`zero-dates-null`).
- **`author`**: the channel's `wp:author` whose `wp:author_login` is the item's `dc:creator` gives
  `{ "id": <wp:author_id>, "name": <wp:author_display_name>, "slug": <the login> }`. Without one (WXR 1.0 has no
  `wp:author`), it is `{ "id": null, "name": null, "slug": <dc:creator, or null when empty> }`.
- **`featured_image`**: the item's first `_thumbnail_id` meta value, resolved through pass 1's map, as REST's, with
  `<host>` the host of the channel's `wp:base_blog_url` (else its `<link>`). An ID with no attachment is `null`
  (`thumbnail-id-missing-attachment`).
- **Terms.** Only a `<category>` with both `domain` and `nicename` counts: WXR 1.0 writes each term twice, once
  without them (`wxr-1.0`). The domain `tag` (1.0) is `post_tag`. The keys are `categories` for `category`, `tags`
  for `post_tag`, and the domain itself otherwise (`genre`, `post_format`), in order of first appearance over the
  selected items in the file's order; every record has every key (`terms-domains`). A name is the element's text
  through the entity decoder above; a slug is its `nicename`. The clash rule is REST's.
- **`meta`**: for each configured key, the item's `wp:postmeta` values with that `wp:meta_key`: none is `null`, one is
  its value, several are a list in the file's order (`meta-named-only`). A value in PHP's serialised form is decoded,
  as WordPress itself reads meta, by this grammar and nothing else, read to the value's end:
  - `N;` is `null`; `b:0;` and `b:1;` are `false` and `true`;
  - `i:<integer>;` is a number when it is within ±(2^53 − 1), so both platforms write it alike;
  - `d:<decimal>;` (an optional `-`, digits, an optional fraction, an optional exponent) is a number, written as
    JavaScript's `JSON.stringify` writes it: `d:1;` and `d:1.0;` give `1`, `d:-0;` gives `0`, `d:1.0E+25;` gives
    `1e+25` and `d:1.5E-7;` gives `1.5e-7`. WordPress formats these numbers itself to match, not with `json_encode`,
    which writes `1.0e+25`;
  - `s:<length>:"<bytes>";` is a string, its length counting UTF-8 bytes;
  - `a:<count>:{…}` is a list when its keys are the integers 0 to n-1 in order, else an object with its keys as
    strings (`meta-serialised-array`).

  Anything else keeps the whole value as the string it is: an object anywhere (`O:` or `C:`,
  `meta-serialised-object-kept-as-string`), a reference (`r:` or `R:`), an escaped string (`S:`), `d:INF;`,
  `d:-INF;` and `d:NAN;`, an `i:` past ±(2^53 − 1), and anything malformed. Nothing is ever instantiated: both
  platforms parse the grammar themselves, and WordPress never calls `unserialize()` on an export's values, whatever
  its options (PHP's manual says not to pass untrusted input to it).
- **`comments`** (`comments: true`): every `wp:comment` whose `wp:comment_approved` is `1`, whatever its
  `wp:comment_type` (pingbacks included), in the file's order, as `{ "_id": <wp:comment_id>, "author":
  <wp:comment_author>, "date_gmt": <wp:comment_date_gmt as above>, "content": <wp:comment_content>, "parent":
  <wp:comment_parent> }` (`comments-approved-only`, `comments-no-email-or-ip`). An item with none gives `[]`.
- **No items** of `postType` with those statuses write an empty file (0 bytes), a success (`no-items-of-type`).
- **Limits.** Both platforms refuse the same files:
  - **Depth.** Elements nest at most 64 deep, the root `rss` counting as 1. An element deeper than that is
    `BAD_CONFIG`, with a message that names the depth: "This isn't a WordPress export file (WXR): its elements nest
    more than 64 deep" (`depth-64` is read; `depth-over-64`, one element deeper, is refused). WXR itself nests 6
    deep; libxml allows 256 by default, so the WordPress reader checks the depth itself.
  - **A tag.** A start or end tag over 65,536 characters, from `<` to `>`, or with more than 256 attributes is
    `TOO_LARGE`: "An element of the export file is over 65,536 characters or 256 attributes".
  - **A reference.** A character or entity reference with more than 32 characters between `&` and `;` (or with no
    `;`) is a parse error, `BAD_CONFIG`, "This isn't a WordPress export file (WXR)", even where libxml would read it
    (`&#` and forty zeros then `65;`).
  - **Taxonomies.** More than 1,000 distinct term domains among the selected items is `TOO_LARGE`: "The export
    file's posts use more than 1,000 taxonomies".
  - **An item's kept text.** What the reader keeps of one item counts against 8,388,608 units. The unit is the
    UTF-16 code unit: one per character, two for a character above U+FFFF (JavaScript's `length`; in PHP,
    `mb_strlen($text, 'UTF-8') + preg_match_all('/[\x{10000}-\x{10FFFF}]/u', $text)`), counted on an element's own
    text and CDATA (above) after XML references are decoded, before any HTML entity decoding. These count:
    - **Pass 1, every item**, selected or not, attachments included: its `wp:post_id`, `wp:status`, `wp:post_type`
      and `wp:attachment_url`, each `wp:meta_key`, and each `wp:meta_value` whose key is `_wp_attachment_image_alt`.
    - **Pass 2, a selected item:** its `title`, `link`, `dc:creator`, `content:encoded`, `excerpt:encoded`,
      `wp:post_id`, `wp:post_date_gmt`, `wp:post_modified_gmt`, `wp:post_name`, `wp:status`, `wp:post_parent`,
      `wp:menu_order`, `wp:post_type`, `wp:post_password` and `wp:attachment_url`; each counted `<category>`'s text
      (the term name); each `wp:meta_key`; each `wp:meta_value` whose key is `_thumbnail_id` or a configured key;
      and, when `comments` is on, each `wp:comment`'s `wp:comment_id`, `wp:comment_author`, `wp:comment_date_gmt`,
      `wp:comment_content`, `wp:comment_approved` and `wp:comment_parent`, approved or not.
    - **The picker's read**, every item: its `wp:post_type`.
    - **Entries, `32` each on top of their text:**
      - a term: each `<category>` with both `domain` and `nicename`, of every item in pass 1 and of a selected one in
        pass 2, counts `32` plus the lengths of its `domain` and `nicename` attribute values, after XML decoding and
        before `tag` becomes `post_tag`;
      - a kept meta entry, one whose value is kept (a `_wp_attachment_image_alt` in pass 1; a `_thumbnail_id` or a
        configured key's in pass 2, every one of them), counts `32` plus its key's and its value's lengths. Any
        other meta entry counts its key's length only;
      - a comment: with `comments` on, each `wp:comment` of a selected item counts `32` plus its six fields above,
        approved or not.

      So no number of terms, meta entries or comments passes it, however short.

    Only the first of a repeated field (or comment field) counts, as only it is kept. A `wp:meta_value` written
    before its `wp:meta_key` is kept until the key is known, so it counts (WordPress writes the key first). The count
    starts again at each item and in each pass. Each `wp:author`'s `wp:author_id`, `wp:author_login` and
    `wp:author_display_name`, the channel's first `<link>` and its first `wp:base_blog_url` each count against a cap
    of their own, the same way. Past the limit is `TOO_LARGE`, "An item of the export file has more than 8,388,608
    characters of text to read", and the whole fetch fails, not only that record. Text the reader doesn't keep (an
    unselected item's content, an unconfigured meta value, a comment's e-mail) never counts.
  - **Known differences, not pinned:** the EmDash reader reads a few things libxml refuses, so such a file reads on
    EmDash and is `BAD_CONFIG` on WordPress: a name that starts with a character only `NameChar` allows (`<1b>`),
    `]]>` in text outside CDATA, and `--` inside a comment. WordPress's exporter writes none of them.
- The connector declares a 240 s total, and the bytes written count against the site's limit; the upload's own limit
  is section 2.8's.

#### 2.18.7 What re-reading WordPress changed

The REST API handbook (posts, post types, taxonomies, pagination, linking and embedding, global parameters,
authentication and discovery) was re-read on 2026-12-23, and the fixtures' recordings come from a local WordPress
7.1.5 container (the connector fixtures' README). Implementers follow section 2.18.6 where it adds to the appendix:

- **Term names are escaped.** WordPress stores `Recipes & Tips` as `Recipes &amp; Tips`, and the REST API and WXR
  both give that, so term names go through the title's entity decoder in both modes.
- **A draft's `date_gmt` is never `null` in REST.** The posts controller fills it from the local date, so the
  output's status rule is what makes it `null`. In WXR a draft's dates are `0000-00-00 00:00:00`, its modified time
  included.
- **A wrong application password may not say `incorrect_password`.** The recorded container answered a wrong
  password as it answers a dropped header, `401 rest_forbidden_context` on the `context=edit` page, while core's
  `rest_application_password_check_errors` gives `401 incorrect_password` on the first request where the failure is
  reported. Section 2.18.3's first row covers any `401` with a password, as its message already says, and both are
  pinned.
- **`rest_invalid_param` comes before permissions**, so a password whose user can't read the statuses gets that
  answer, not `401`; section 2.18.6 gives it its own message.
- **The type's `rest_base` needs its own request** (`GET wp/v2/types/<postType>`), and a type registered under
  another namespace has no `wp/v2` route; its `rest_namespace` says so before any page is requested.
- **`rest_base` isn't a stable key.** It is a presentation setting a plugin update can change, two taxonomies can
  share one, and WXR doesn't have it, so the output keys taxonomies by name (D41).
- **`content.raw` isn't the content readers see.** It has block comments, unexpanded shortcodes, no `wpautop`
  paragraphs in classic posts, and an empty excerpt for automatic excerpts, so REST keeps `rendered` with a password
  (D42). WXR has only that stored form, and section 2.18.2 says so: a classic post's paragraphs are line breaks, not
  `<p>`, so they merge into one when imported as HTML.
- **A page past the last** answers `400 rest_post_invalid_page_number` with no `X-WP-Total`, so it counts as a moving
  total.
- **`post_format`** is a taxonomy in WXR only, and **`author.slug`** is `user_nicename` in REST but the login in WXR.
- **`_embed` takes a list of relations** since WordPress 5.4, as section 2.18.3 uses it. `_embedded["wp:term"]` is a
  list of lists in the order of the post's `wp:term` links, one list per taxonomy.
- **WXR has `wp:post_modified_gmt` only since WordPress 5.7** (March 2021, wordpress-develop `505e08e`), still as
  version 1.2. Files from older sites, and every 1.0 and 1.1 file, have no modified times, so their `modified_gmt` is
  `null`, and the preset's `requires` doesn't match such a file (D40 notes it). A draft's `wp:post_modified_gmt` is
  `0000-00-00 00:00:00`, also `null`.

### 2.19 Shopify

Wave 5, train 5C (design appendix `docs/superpowers/specs/2026-12-23-pro-integrations-wave-5-design.md` §6). Sections
2.19.1 to 2.19.7 are that appendix's §6.1 to §6.7 word for word, with its cross-references pointed at this document
(its section 4.3 is section 10.3 here, its section 8 is section 4.3, its section 9 stays the appendix's, W3 §5.2 is
section 2.10's responses, its D7 is D45 and its D11 is D40, and "Task 14 confirms" gives what Task 14 confirmed),
except where D47 and D49 amend them: each amended row or sentence names its decision. Each section adds a
configuration example and the preset section a paragraph on the shipped file. Section 2.19.8 fixes the exact rules the shared fixtures pin
(`docs/shared/fixtures/connectors/shopify/`), and section 2.19.9 lists what re-reading Shopify's reference changed.

#### 2.19.1 API

The GraphQL Admin API, at `https://<shop>/admin/api/<version>/graphql.json`.

- The version is pinned as `SHOPIFY_API_VERSION`: `2026-10`, the latest stable version on 2026-12-24 (Shopify's
  versioning page; the appendix planned `2026-10` and left it to be confirmed, F12).
- Each version is supported for at least 12 months, so Flux Importer Pro moves the pin at least every six months
  (the appendix's section 15, question 14).
- A response whose `X-Shopify-API-Version` differs adds a run warning (D49), not a failure.

#### 2.19.2 Auth

| `auth` | How | Who it suits |
| --- | --- | --- |
| `token` | `X-Shopify-Access-Token: <token>`, a secret. | A legacy custom app made in the Shopify admin before 2026-01-01. Shopify stopped new ones from that date. |
| `client-credentials` | `oauth2-client`, profile `shopify`: `POST https://<shop>/admin/oauth/access_token` with `grant_type=client_credentials`, `client_id` and `client_secret`. Tokens last 24 hours. | A Dev Dashboard app installed on a store in the **same Shopify organisation**. |
| `authorization-code` | `oauth2-code`, profile `shopify`: section 10.3 with `expiring=1`. The access token lasts 1 hour; the refresh token lasts 90 days and rotates. | Any other store, with a Dev Dashboard app on custom distribution. Custom distribution allows one store per app, so an agency needs one app per client store (the appendix's section 15, question 7). |

**Scopes** (fixed): `read_products`, and `read_content` for articles and pages. Both names are confirmed for
`2026-10`: the `Product`, `ProductVariant` and `Collection` objects require `read_products`, and `Article`, `Blog` and
`Page` require `read_content` or `read_online_store_pages` (section 2.19.9).

#### 2.19.3 Configuration

| Field | Type | Rule |
| --- | --- | --- |
| `shop` | string | `^[a-z0-9][a-z0-9-]*\.myshopify\.com$`. A custom domain is refused with "Use the store's myshopify.com address (Settings → Domains)". |
| `auth` | static choice | as above |
| `token` / `credential` | secret / `credential` field (kinds per `auth`, profile `shopify`) | per `auth` |
| `webhookSecret` | secret | only with `auth: "token"` and push on: the legacy app's API secret key, which signs its webhooks |
| `resource` | `"products"` \| `"collections"` \| `"articles"` \| `"pages"` | default `products` |
| `status` | list of `ACTIVE`, `DRAFT`, `ARCHIVED`, `UNLISTED` | products, default `["ACTIVE"]` (D47 adds `UNLISTED`) |
| `metafields` | list of `namespace.key` | at most 20 |
| `inventory` | boolean | products, default `false`. With it, every fetch is full (the appendix's F7). |
| `push` | boolean | products and collections, default `false` (the appendix's section 9) |

```json
{
  "kind": "shopify",
  "config": {
    "shop": "flux-fixture-shop.myshopify.com",
    "auth": "authorization-code",
    "resource": "products",
    "status": ["ACTIVE"],
    "metafields": ["custom.material"],
    "credentials": { "credential": "shop-sign-in" }
  }
}
```

#### 2.19.4 Output

**Products.** `_id` (GID), `legacyId`, `handle`, `title`, `descriptionHtml`, `vendor`, `productType`, `status`, `tags`,
`createdAt`, `updatedAt`, `publishedAt`, `onlineStoreUrl`, `seoTitle`, `seoDescription`, `featuredImage`, `images`
(at most 50), `options`, `collections` (handles, at most 25), one key per metafield, and `variants`.

`variants` is a list of `{ _id, legacyId, title, sku, barcode, price, compareAtPrice, position, selectedOptions, image, inventoryQuantity? }`.
Shopify allows up to 2,048 variants per product, and child records allow at most 1,000 per record
(`too_many_children`, `template-format.md` §13). A product past that fails as that rule says, and the docs say so.

**Collections.** `_id`, `handle`, `title`, `descriptionHtml`, `image`, `updatedAt`, `sortOrder`, `ruleSet`, and
`products` (handles, at most 250, with a warning past that, D49).

**Articles.** `_id`, `handle`, `title`, `body`, `summary`, `author`, `tags`, `image`, `publishedAt`, `updatedAt`,
`blog`, `isPublished`.

**Pages.** `_id`, `handle`, `title`, `body`, `bodySummary`, `publishedAt`, `updatedAt`, `isPublished`.

**Media identity.** `shopify:<shop>:media:<GID>`, because CDN URLs carry a version query.

#### 2.19.5 Reading, throttling and capacity

- **Paging.** By `pageInfo`, with the GraphQL connector's cursor rules.
  - Products use `first: 5`, `variants(first: 10)`, `media(first: 10)` and `collections(first: 10)`, with follow-up
    queries per product past those (D47 amends the appendix's `first: 25`, `variants(first: 50)` and
    `images(first: 10)`: by Shopify's cost rules that page would ask for far more than the 1,000 points a single
    query may cost).
  - Section 2.19.8 fixes the sizes so each recorded `requestedQueryCost` is at most 1,000 points.
- **Throttling.** The connector reads `extensions.cost.throttleStatus`. Before a query whose last cost exceeds
  `currentlyAvailable`, it waits `(cost - available) / restoreRate` seconds. `THROTTLED` is waited out, then
  `RATE_LIMITED`.
- **Incremental.** The listing is `products(first: 250, sortKey: ID) { nodes { id updatedAt } }`. Changed products are
  read with `nodes(ids:)`, 5 at a time (D47 amends the appendix's 25, for the same reason).
- **Capacity.** The connector declares `totalMs` 240,000. Shopify's buckets are:

  | Plan | Points | Restored per second |
  | --- | --- | --- |
  | Standard | 2,000 | 100 |
  | Advanced | 4,000 | 200 |
  | Plus | 20,000 | 1,000 |

  Shopify checks a query's requested cost against the bucket before running it and refunds the difference after, so
  a fetch's pace is set by the actual cost of what it reads: about 20 points per product plus 6 per variant read, by
  section 2.19.8's bound. A Standard store restores 100 points a second, about 4 simple products a second before
  network time, so a first fetch reads roughly 900 such products within the 240 s total (D47 amends the appendix's
  "about 700 points per full product page … 85 products a second", which assumed a page Shopify refuses). Task 15
  records the real first-fetch time for 1,000 products from the fixtures' costs, and the docs give it with the
  Workers subrequest note. Shopify also lists 40,000 / 2,000 for Shopify for enterprise.
- **Bulk operations** are left out (D45).

#### 2.19.6 Errors

| Answer | Code and message |
| --- | --- |
| `401`; GraphQL `ACCESS_DENIED` | `AUTH_FAILED`: "Shopify refused the token" / "The app lacks <scope>". |
| `402` | `AUTH_FAILED`: "The store is frozen or unpaid". |
| `403` | `AUTH_FAILED`: "Shopify refused access to <shop> (HTTP 403)": for the GraphQL Admin API Shopify gives `403` to a store marked as fraudulent (D47 adds the message). |
| `404` | `NOT_FOUND`: "No Shopify store at <shop>". |
| `423` | `AUTH_FAILED`: "The store is locked". |
| `429`, `THROTTLED` | Waited out, then `RATE_LIMITED`. |
| `5xx` | One retry after 2 s, then `CONNECT_FAILED`. |
| `errors` beside `data` | `QUERY_FAILED` (section 2.10's responses). |

#### 2.19.7 Preset

The shared file is `docs/shared/presets/shopify.json`, with variants `products` (`requires: ["variants"]`) and
`articles` (`requires: ["blog"]`). It carries no `children`: the preset format has no roles for a child collection or
a parent field. The docs give the children map for variants as a step to add by hand (D40).

Each variant keys records by `_id` and takes the slug from `handle`. `products` maps the title, `descriptionHtml` as
HTML with its images imported, `seoDescription` as the excerpt, `featuredImage`, `vendor`, `productType`, the tags
(create missing), `publishedAt` only while the product is `ACTIVE`, and a `wp_post_status` role (WordPress target
`post_status`, normally unmatched on EmDash, as in section 2.18.5) that makes every product but an `ACTIVE` one a
draft. `articles` maps the title, `body` as HTML, `summary` as the excerpt, `image`, `author`, the tags,
`publishedAt` only while the article is published, and `wp_post_status` from `isPublished`. Per the presets README it
sets no `rules.missing` and no `sources` (like `wordpress.json`, so it needs no Wave 6 core release; `requires` keeps
it from matching other feeds). Each Pro package ships a byte-for-byte copy. On EmDash, where the status role is
normally unmatched, section 2.18.5's `publish: false` default, wizard alternative and warning apply to `shopify`
sources too (D50).

#### 2.19.8 Exact rules the fixtures pin

**Configuration.** Strict, as every connector's (section 2). After parsing:

- `shop` is trimmed and lower-cased, as section 10.2 stores a credential's `shop`, and must then match its pattern (no
  scheme, no path), so `Flux-Shop.myshopify.com` is accepted as `flux-shop.myshopify.com`. Anything else, a custom
  domain included, is `BAD_CONFIG`: "Use the store's myshopify.com address (Settings → Domains)", before any request
  (`custom-domain-refused`).
- `auth` is `token` (default), `client-credentials` or `authorization-code`. `token` needs the secret `token` (1 to
  4,096 printable characters) and no `credential`; the others need `credential`, a `credential` field (section 2.8)
  with `kinds: ["oauth2-client"]` for `client-credentials` and `["oauth2-code"]` for `authorization-code`, and
  `profile: "shopify"`, and no `token`. Before any request, a token source whose kind isn't that kind or whose profile
  isn't `shopify` is `BAD_CONFIG`: "Use a Shopify credential of the kind <kind>" (`credential-wrong-profile`); and one
  whose `shop` isn't the configured `shop` (both lower-cased) is `BAD_CONFIG`: "This credential signs in to <its
  shop>, not <shop>" (`credential-other-shop`, D51). `TokenSource` carries all three (section 2.8). A token source
  that carries no kind or profile is refused with the first message, and one that carries no `shop` with "This
  credential doesn't say which store it signs in to, so it can't be used for <shop>: update Flux Importer"
  (`credential-no-shop`), both `BAD_CONFIG`: a core too old to carry them can't be used for Shopify. No token is
  requested or sent in any of these cases, so a wrong pick never refreshes or rotates the other store's tokens.
- `push` (train 5D, section 11) is a boolean, default `false`, for `products` and `collections` only: `push: true` on
  `articles` or `pages` is `BAD_CONFIG`: "Push covers products and collections only". `webhookSecret` is a secret
  (1 to 4,096 printable characters) that belongs to `auth: "token"` with `push: true`, and is required there:
  without it the source is `BAD_CONFIG`: "Push with an access token needs the app's API secret key"; given with
  another `auth` or with push off, it is `BAD_CONFIG`: "webhookSecret is only used for push with an access token".
  With a credential, deliveries are verified with its `clientSecret` (section 11.7). Neither field shapes the output,
  so neither is in `configHash`, and a fetch never reads `webhookSecret`.
- `resource` is one of the four. `status`, `metafields` and `inventory` belong to `products`; on another resource they
  are `BAD_CONFIG`.
- `status` is a non-empty subset of `ACTIVE`, `DRAFT`, `ARCHIVED`, `UNLISTED`, kept in that order without repeats.
- `metafields` holds at most 20 distinct `namespace.key` values, each `^[A-Za-z0-9_-]{3,255}\.[A-Za-z0-9_-]{2,64}$`
  (Shopify's namespace and key lengths), in the configuration's order.
- `configHash` is the SHA-256 (lowercase hex) of `{ shop, resource, status, metafields, inventory }` as compact JSON
  in that order, with the defaults filled in (`["ACTIVE"]`, `[]`, `false`) whatever the resource; `auth` and the
  credentials don't shape the output, so they aren't in it.

**Requests.** Every request is `POST https://<shop>/admin/api/2026-10/graphql.json` with
`Content-Type: application/json`, `Accept: application/json`, `X-Shopify-Access-Token: <token>` and the body
`{ "query", "variables" }`. The host is built only from a valid `shop`, so the connector uses the plain fetch, not
the guard (as Contentful and Sanity do); a redirect is never followed and is `CONNECT_FAILED`. With `token` the token
is the secret; otherwise it is the token source's `get()`, read once per request, and after a `401` the connector calls
`invalidate()` once and repeats that request, as GraphQL does (section 2.10, `code-auth`). OAuth tokens go in the
same header (section 10.3). The documents are fixed text, each on one line with single spaces, sent byte for byte;
only `variables` change. The fragments come after the operation, separated by one space, in the order shown:

- `FluxImage`: `fragment FluxImage on MediaImage { id alt image { url width height } }`
- `FluxVariant`: `fragment FluxVariant on ProductVariant { id legacyResourceId title sku barcode price compareAtPrice position selectedOptions { name value } media(first: 1) { nodes { ...FluxImage } } inventoryQuantity @include(if: $inventory) }`
- `FluxProduct`: `fragment FluxProduct on Product { id legacyResourceId handle title descriptionHtml vendor productType status tags createdAt updatedAt publishedAt onlineStoreUrl seo { title description } featuredMedia { ...FluxImage } media(first: 10) { nodes { ...FluxImage } pageInfo { hasNextPage endCursor } } options(first: 3) { name values } collections(first: 10) { nodes { handle } pageInfo { hasNextPage endCursor } } metafields(first: 20, keys: $metafields) @include(if: $withMetafields) { nodes { namespace key value } } variants(first: 10) { nodes { ...FluxVariant } pageInfo { hasNextPage endCursor } } }`

| Operation | Document (then the fragments named) | `requestedQueryCost` |
| --- | --- | --- |
| A products page | `query FluxProducts($after: String, $query: String!, $metafields: [String!]!, $withMetafields: Boolean!, $inventory: Boolean!) { products(first: 5, after: $after, sortKey: ID, query: $query) { nodes { ...FluxProduct } pageInfo { hasNextPage endCursor } } }` + `FluxProduct`, `FluxVariant`, `FluxImage` | 727 |
| Changed products | `query FluxProductNodes($ids: [ID!]!, $metafields: [String!]!, $withMetafields: Boolean!, $inventory: Boolean!) { nodes(ids: $ids) { ...FluxProduct } }` + the same three | 145 per ID, at most 725 |
| The listing | `query FluxProductList($after: String, $query: String!) { products(first: 250, after: $after, sortKey: ID, query: $query) { nodes { id updatedAt } pageInfo { hasNextPage endCursor } } }` | 252 |
| More variants | `query FluxProductVariants($id: ID!, $after: String!, $inventory: Boolean!) { product(id: $id) { variants(first: 100, after: $after) { nodes { ...FluxVariant } pageInfo { hasNextPage endCursor } } } }` + `FluxVariant`, `FluxImage` | 803 |
| More media | `query FluxProductMedia($id: ID!, $after: String!) { product(id: $id) { media(first: 40, after: $after) { nodes { ...FluxImage } } } }` + `FluxImage` | 83 |
| More collections | `query FluxProductCollections($id: ID!, $after: String!) { product(id: $id) { collections(first: 15, after: $after) { nodes { handle } } } }` | 18 |
| A collections page | `query FluxCollections($after: String) { collections(first: 10, after: $after, sortKey: ID) { nodes { id handle title descriptionHtml image { id url altText width height } updatedAt sortOrder ruleSet { appliedDisjunctively rules { column relation condition } } products(first: 25) { nodes { handle } pageInfo { hasNextPage endCursor } } } pageInfo { hasNextPage endCursor } } }` | 902 |
| More collection products | `query FluxCollectionProducts($id: ID!, $after: String!) { collection(id: $id) { products(first: 225, after: $after) { nodes { handle } pageInfo { hasNextPage } } } }` | 228 |
| An articles page | `query FluxArticles($after: String) { articles(first: 100, after: $after, sortKey: ID) { nodes { id handle title body summary author { name } tags image { id url altText width height } publishedAt updatedAt blog { id handle title } isPublished } pageInfo { hasNextPage endCursor } } }` | 402 |
| A pages page | `query FluxPages($after: String) { pages(first: 250, after: $after, sortKey: ID) { nodes { id handle title body bodySummary publishedAt updatedAt isPublished } pageInfo { hasNextPage endCursor } } }` | 252 |

**Costs.** Shopify documents an object as 1 point, a scalar or enum as 0, a connection as sized by `first`, and a
single query's maximum as 1,000 points, checked before it runs; it gives no formula. The sizes above keep each
operation within 1,000 points under this upper bound, which the recorded `requestedQueryCost` values follow: a
connection costs 2 plus `first` times its node's cost; a list with `first` costs `first` times its item; an
interface costs its largest selection; `selectedOptions` counts 3 (a product has at most three options); and the
metafield connection counts whether or not `@include` keeps it. So `FluxImage` is 2, `FluxVariant` 8 and
`FluxProduct` 145 (65 plus 10 variants). The owner's dev store checks the numbers at article capture; a query Shopify
refuses as too costly answers `MAX_COST_EXCEEDED` in `errors`, which is `QUERY_FAILED` like any other error.

**Variables.** A first page leaves `after` out (section 2.10's cursor rule); a later page sets it to the page before's
`endCursor`. Product documents always send `query` (`status:` and the configured statuses in lower case joined with
`,`, as the `products` query's search syntax takes several: `status:active`, `status:active,draft`), `metafields`
(the configured keys, or `[]`), `withMetafields` (`true` exactly when there are keys) and `inventory`, in that order
after `after`. `ids` holds up to 5 GIDs in ascending order. A follow-up sends the product's or collection's `id` and
the `endCursor` of the connection it continues, then `inventory` for variants. The collections, articles and pages
documents send `{}` on their first page.

**The order of requests.** For products, each page is followed, before the next page, by the follow-ups of its
products in the page's order; for one product: its variants (repeated while `hasNextPage` and until more than 1,000
variants have been read), then its media (once, the items up to 50 in all), then its collections (once, up to 25
handles in all). A collection with more products than its page gives is followed by one `FluxCollectionProducts`
request, for up to 250 handles in all. `variants-over-50-followup`, `images-over-10-followup` and
`collections-products-over-250` pin these (the case names keep the plan's sizes).

**Throttling and waits.**

- **Cost.** Before each request, `cost` is the `requestedQueryCost` of the last answer to the same operation in this
  fetch, and `available` and `restoreRate` are the `throttleStatus` of the latest answer that had one. When `cost` is
  above `available`, the connector waits `(cost - available) / restoreRate` seconds, rounded up to the millisecond
  (`cost-wait`: 727 against 400 at 100 a second is 3.27 s). An operation's first request never waits for cost.
  `FluxProductNodes` is the exception: its `cost` is always 145 times the IDs of the next batch, since its batches
  differ in size, and its first batch waits too when `available` (from the listing's answers) is below that.
- **`THROTTLED`** (Shopify answers it with HTTP `200` and the code in `errors[0].extensions.code`): the connector waits
  `(requestedQueryCost - currentlyAvailable) / restoreRate` seconds from that answer's `extensions.cost`, or 2 s when
  the answer has none or the result is under 1 s, and repeats the request; that wait replaces the cost wait before
  the repeat. The fourth `THROTTLED` answer in a row to one request is `RATE_LIMITED` (`throttled-then-ok`,
  `throttled-exhausted`).
- **`429`**: wait `Retry-After` (whole seconds, or an HTTP date, which has a day or month name), or 2 s when it has
  none or is neither (`2.5` is neither), at most 3 times, then `RATE_LIMITED`. Shopify documents that the GraphQL Admin API answers its rate limit with `THROTTLED`,
  not `429`, so this only covers a proxy.
- **`5xx`**: one retry after 2 s, then `CONNECT_FAILED`. A `200` whose `errors` carry `INTERNAL_SERVER_ERROR` (how
  Shopify reports a GraphQL-side failure) isn't retried: it is `QUERY_FAILED`, as below.
- Every wait counts against the 240 s total (section 6). A wait that doesn't fit in what is left of it isn't slept,
  and no further request is sent: a cost wait is `TIMEOUT` (`cost-wait-timeout`), a `THROTTLED` or `429` wait
  `RATE_LIMITED`, and a `5xx` retry's wait `CONNECT_FAILED`, the codes each would give when its tries run out.
- The cost wait comes before every request, the repeat after a `429` or a `5xx` included; only the repeat after
  `THROTTLED` has that wait instead.

**Answers**, checked in the table's order, so a `200` whose first error is `THROTTLED` is waited out (above) before
`ACCESS_DENIED` or any other error is considered.

| Answer | Result |
| --- | --- |
| `200`, no `errors`, the expected object at `data.<field>` | The page. |
| `200` with `errors` whose first `extensions.code` is `THROTTLED` | Throttling, above. |
| `200` with `errors` whose first `extensions.code` is `ACCESS_DENIED` | `AUTH_FAILED`: "The app lacks <scope>", with `read_products` for products and collections and `read_content` for articles and pages (`access-denied-scope`). Shopify's own text is quoted after it. |
| `200` with `errors` (even beside `data`) | `QUERY_FAILED` with the first error's `message` and `path`, and the count of the others (`errors-beside-data`). |
| `200` that isn't a JSON object with the expected `data.<field>` (a connection with `nodes` and `pageInfo`, a list for `nodes(ids:)`, an object for `product` and `collection`), or a products, listing, collections, articles or pages page whose node has no string `id` (`page-node-without-id`; the follow-ups' handle and media nodes aren't checked for one, and a `nodes(ids:)` entry that is `null` or `{}` is a gone product instead, below) | `NOT_FOUND`: "<shop> didn't answer as the Shopify Admin API does; check the store's address". No body text is quoted. |
| `401` | With `token`: `AUTH_FAILED`: "Shopify refused the token" (`unauthorized`). With a credential: `invalidate()` once and the same request again; a second `401` is that error. |
| `402`, `403`, `404`, `423` | Section 2.19.6 (`frozen-402`, `shop-404`, `locked-423`). |
| Another `4xx` | `CONNECT_FAILED`: "<shop> answered HTTP <status>". |
| `3xx` | `CONNECT_FAILED`: redirects aren't followed. |
| A cursor the same connection already used in this fetch, or `hasNextPage: true` with no `endCursor` | `QUERY_FAILED`, with no further request (`repeat-cursor`). |

A connection is one run of pages: the products pages, the listing, the collections, articles or pages pages, or the
variants, media or collections of one product, or the products of one collection. Cursors repeat only within one:
Shopify's cursor encodes the last node's ID and sort value, so two products whose 10th collection is the same give
the same collections `endCursor`, and each gets its follow-up (`cursor-shared-by-followups`). So section 2.10's "a
cursor already used in this fetch" means, for Shopify, one the same connection used.

`X-Shopify-API-Version` (any case) other than `2026-10` adds one warning to the fetch (D49), the first time it is
seen: "Shopify answered with API version <version>, not 2026-10: update Flux Importer Pro"
(`version-fallforward-warning`). Shopify serves a retired version's requests with the oldest version still
accessible, so the answer may be a newer one. One answer is at most `max(8 MiB, maxBytes)` bytes, past which the fetch
is `TOO_LARGE`, naming the shop, with no further request. Quoted text goes through `quoteSafely`, cut to 500
characters, and the token never appears in a message.

**Records.** Keys in section 2.19.4's order. Every record has every key (section 3.3).

- **Products.** `_id` is `id`; `legacyId` is `legacyResourceId` as Shopify gives it (a string); `seoTitle` and
  `seoDescription` are `seo.title` and `seo.description`; the other scalars are as given. `featuredImage` is
  `featuredMedia` as an image (below), or `null` when it isn't a `MediaImage` (a video) or has no `image` yet.
  `images` is every `MediaImage` with an `image` among the first 50 media items read, in Shopify's order; other media
  types are skipped and still count toward the 50. `options` is `options` as given (`[{ "name", "values" }]`).
  `collections` is the first 25 handles. Then one key per configured metafield, in the configuration's order, named
  `<namespace>.<key>`, holding the metafield's `value` (always a string, as Shopify stores it), or `null` when the
  product has none (`metafields`); a fixed key has no `.`, so none can clash. Then `variants`.
- **Images.** `{ "id", "url", "filename", "width", "height", "alt" }`: `id` is `shopify:<shop>:media:<the
  MediaImage GID>`; `url` is `image.url` as given, its `?v=` query kept for the download; `filename` is the last
  segment of the URL's path, percent-decoded, without the query; `width` and `height` as given; `alt` the
  `MediaImage`'s `alt`. The same media in `featuredImage`, `images` and a variant's `image` is one ID
  (`media-identity`). A collection's or article's `image` is an `Image`: its `id` is
  `shopify:<shop>:media:<Image GID>`, or `shopify:<shop>:url:<url without its query>` when Shopify gives no ID, and
  `alt` is `altText`.
- **Variants**, in Shopify's order: `{ "_id", "legacyId", "title", "sku", "barcode", "price", "compareAtPrice",
  "position", "selectedOptions", "image" }`, with `inventoryQuantity` last only when `inventory` is set. `price` and
  `compareAtPrice` are Shopify's `Money` strings (`"25.00"`, no currency). `image` is the variant's first media item
  as an image, or `null`. Past 1,000, the connector stops reading follow-ups once it holds more than 1,000 and writes
  the product with those it read; the import then fails that record with `too_many_children`
  (`template-format.md` §13; `variants-over-1000-refused`, whose product has 1,050 and is written with 1,010). Those
  ten follow-ups ask for about 8,000 points, some 80 s of a Standard store's bucket, for a record the import then
  refuses; the docs say so beside the limit.
- **Collections.** `image` as above; `ruleSet` as given (`{ "appliedDisjunctively", "rules": [{ "column", "relation",
  "condition" }] }`, or `null` for a manual collection); `products` the first 250 handles. A collection with more adds
  the warning "Collection <handle> has more than 250 products; only the first 250 are listed" (D49).
- **Articles.** `author` is `author.name`, or `null`; `blog` is `{ "_id", "handle", "title" }` from `blog`. An article
  that isn't visible has `isPublished` `false` and is still written; its `publishedAt` is `null`, or a future time for
  a scheduled article (Shopify gives when it "became or will become visible"), so the preset reads it only while
  `isPublished` is `true`.
- **Pages.** As given.

**Change detection and state** (section 4.3). Products use list and reuse: the record ID key is `_id`, a GID string,
compared by UTF-16 code units as section 4.3 says, and the modified key is `updatedAt` as written. Shopify's
`sortKey: ID` order is numeric, which differs from code-unit order when IDs differ in length (an older store's
`…/Product/932910392` sorts after `…/Product/8000000000001` by code units, before it by number), so the Shopify
connector always buffers and sorts its records by section 4.3's comparator, on full and list fetches alike, and never
streams (`products-mixed-id-lengths`, `incremental-mixed-id-lengths`). The listing is `FluxProductList` with the same
`query`; changed products are read with `FluxProductNodes`, 5 IDs a request, in ascending order by that comparator,
each followed by its follow-ups. A `nodes` entry that is `null`, or whose `status` isn't configured, is gone
(`incremental-nodes-batches`). A product whose `status` isn't configured is dropped on a products page too, which
Shopify's search can still give for a moment after a status change (`status-lag-dropped`), so a full fetch and a
list fetch write the same bytes. A dropped product, on a page or in a `nodes` batch, gets no follow-up request. Shopify is exempt from section 4.3's "Confirming" rule: its listing pages by cursor,
so a product deleted or added between pages can't make it skip another, and an ID the previous output has and a
complete listing (every page read, up to `hasNextPage: false`) doesn't is gone, with no confirming request. With `inventory` every plan
is `full` (`inventory-forces-full`), since an inventory change may not move `updatedAt`. A product added to or removed
from a collection may not move `updatedAt` either, so its `collections` can be stale until the next full refresh
(D39's bound).
Collections, articles and pages read everything on every fetch (plan `full`), and their output's bytes equal to the
previous output's are unchanged. The state is section 4.3's `{ startedAt, fullAt, configHash, count, inboxMark }` for
every resource, with `inboxMark` 0 for a source without push. With push (section 11), products and collections
get the fetch input's `push` and record `inboxMark` as section 4.3 says; a collections fetch is always `full`, so its
hints only make it run sooner. The daily full refresh of a push source also checks its subscriptions (section 11.7,
"Shopify subscriptions").

#### 2.19.9 What re-reading Shopify changed

Shopify's versioning page, the `2026-10` GraphQL Admin reference (the `products`, `nodes`, `collections`, `articles`
and `pages` queries and the `Product`, `ProductVariant`, `MediaImage`, `Image`, `Collection`, `CollectionRule`,
`Article`, `Blog`, `Page`, `Metafield` and `Count` objects), the rate-limit, limits, response-code and access-scope
pages, and the client-credentials and access-token pages were re-read on 2026-12-24. Implementers follow section
2.19.8 where it adds to the appendix:

- **The version.** `2026-10` is the latest stable version (released 2026-10-01, accessible until 2027-10-16);
  `2027-01` is the release candidate and becomes stable on 2027-01-01.
- **The appendix's page would be refused.** A single query may cost at most 1,000 points, and 25 products with 50
  variants each come to several thousand by Shopify's cost rules, so the sizes shrink (D47).
- **`Product.images`, `Product.featuredImage` and `ProductVariant.image` are deprecated**, so images come from `media`
  and `featuredMedia` (`MediaImage`), whose GID is the media identity. `ProductVariant.barcode` and
  `Collection.ruleSet` are deprecated too, with no replacement for reading (`barcodes` holds up to 20, and collection
  `sources` replace rule sets on the write side); both still answer in `2026-10` and are read as they are. The next
  pin move must re-check all five.
- **`UNLISTED`** is a product status from `2025-10` (D47).
- **Rate limits.** The GraphQL Admin API answers its limit with HTTP `200` and `THROTTLED`, never `429`; a `403` means a
  store marked as fraudulent; `402` a frozen store and `423` a locked one. Shopify documents the buckets of section
  2.19.5 (and 40,000 / 2,000 for enterprise) and that input arrays hold at most 250 items.
- **Scopes.** `read_content` and `read_online_store_pages` each grant articles, blogs and pages; Flux asks for
  `read_content`, as the appendix fixed.
- **Client credentials** answer `{ access_token, scope, expires_in: 86399 }` and ignore a `scope` parameter; expiring
  offline tokens last 3,600 s with a 7,776,000 s refresh token, and apps created from 2026-12-01 must use them.
- **Doc-derived answers.** No Shopify store exists for the fixtures: the bodies of the `401`, `402`, `404` and `423`
  answers, the `ACCESS_DENIED` error's `path` and `requiredAccess`, and the `requestedQueryCost` values follow the
  reference and the bound above, and are checked against the owner's dev store at article capture (the connector
  fixtures' README).

### 2.20 WooCommerce

Wave 5, train 5C (design appendix §7). Sections 2.20.1 to 2.20.5 are that appendix's §7.1 to §7.5 word for word, with
its cross-references pointed at this document (its section 5.3 is sections 2.18.3 and 2.18.6, its section 8 is
section 4.3, its section 9 stays the appendix's, its D5 is D39, its D8 is D46 and its D11 is D40), except where D48
amends them: each amended row or sentence names it. The configuration section adds an example and the preset section
a paragraph on the shipped file. Section 2.20.6 fixes the exact rules the shared fixtures pin
(`docs/shared/fixtures/connectors/woocommerce/`), and section 2.20.7 lists what reading WooCommerce 11.3.2 changed.

#### 2.20.1 API and auth

The WooCommerce REST API v3 at `<store>/wp-json/wc/v3/`, found through REST-root discovery (section 2.18.6).

- **Keys.** A consumer key and secret with **Read** permission, sent as HTTP Basic over HTTPS. `http` is refused outside
  development.
- **`keyInQuery`** (default `false`) sends the key as query parameters, for hosts that drop `Authorization`. The form
  warns that the secret then appears in the store's access logs.
- **Store URL.** User-typed, checked by the guard.

WooCommerce's key-generation flow is left out (D46).

#### 2.20.2 Configuration

| Field | Type | Rule |
| --- | --- | --- |
| `store` | string | the store's address |
| `consumerKey` | string | `^ck_[0-9a-f]{40}$` |
| `consumerSecret` | secret | `^cs_[0-9a-f]{40}$` |
| `keyInQuery` | boolean | above |
| `resource` | `"products"` \| `"categories"` | default `products` |
| `status` | list of `publish`, `draft`, `pending`, `private` | products, default `["publish"]` |
| `variations` | boolean | default `true` |
| `meta` | list of strings | `meta_data` keys to output, at most 50 |
| `push` | boolean | products, default `false` (the appendix's section 9) |

```json
{
  "kind": "woocommerce",
  "config": {
    "store": "https://shop.example.com",
    "consumerKey": "ck_0123456789abcdef0123456789abcdef01234567",
    "resource": "products",
    "status": ["publish"],
    "meta": ["material"],
    "credentials": { "consumerSecret": "shop-read-key" }
  }
}
```

#### 2.20.3 Output

**Products.** `_id`, `name`, `slug`, `permalink`, `type`, `status`, `featured`, `description`, `short_description`,
`sku`, `price`, `regular_price`, `sale_price`, `date_on_sale_from_gmt`, `date_on_sale_to_gmt`, `stock_status`,
`stock_quantity`, `manage_stock`, `weight`, `dimensions`, `categories`, `categories_slugs`, `tags`, `tags_slugs`,
`images` (attachments `woocommerce:<store host>:media:<id>`), `featured_image`, `attributes`, `date_created_gmt`,
`date_modified_gmt`, the named `meta.<key>` keys, and `variations`.

`variations` is a list of `{ _id, sku, price, regular_price, sale_price, stock_status, stock_quantity, attributes, image }`,
with at most 1,000 per product (the child-record limit).

**Categories.** `_id`, `name`, `slug`, `parent`, `description`, `image`, `count`.

#### 2.20.4 Reading

- **Paging.** `per_page=100&page=<n>&orderby=id&order=asc` by `X-WP-TotalPages`, with the moving-total check of section
  2.18.3.
- **Variations.** `GET products/<id>/variations?per_page=100`, every page, for each variable product fetched in full.
- **Incremental.** The listing is `?_fields=id,date_modified_gmt,type,status` (D48 adds `status`), and changed products
  are fetched with `include=`. A variation saved through WooCommerce moves its parent's `date_modified` (recorded on
  WooCommerce 11.3.2, D48, which settles the appendix's F8 for those saves); a direct database write by other code
  doesn't, so the 24-hour full refresh bounds it (D39).
- **Time.** The connector declares `totalMs` 240,000. At 400 ms a request, a fetch reads the variations of about 600
  variable products. A fetch that runs out says how far it got.
- **Errors.**

  | Answer | Code and message |
  | --- | --- |
  | `401 woocommerce_rest_cannot_view` | `AUTH_FAILED`: "WooCommerce received no key: the host may drop the Authorization header; turn on Send the key in the address. Behind a proxy that ends TLS, the proxy must also pass HTTPS through to WordPress" (D48 amends the appendix: WooCommerce answers this to a request that arrived without a key). |
  | `403 woocommerce_rest_cannot_view` | `AUTH_FAILED`: "The key's user can't read products: create the key for a shop manager or administrator" (D48 adds this row). |
  | `401 woocommerce_rest_authentication_error` | `AUTH_FAILED`: "WooCommerce refused the key: <WooCommerce's message>", which names a wrong key or secret or a key without Read permission (D48 amends the appendix's suggestion). |
  | `404 rest_no_route` | `NOT_FOUND`: "WooCommerce isn't active at <store>". |
  | `429` | Wait `Retry-After` (at most 3 times), then `RATE_LIMITED`. |
  | Redirects | Refused, as in section 2.18.6. |

#### 2.20.5 Preset

The shared file is `docs/shared/presets/woocommerce.json`, with the variant `products` (`requires: ["permalink",
"stock_status"]`). Like Shopify's, it carries no children (D40).

It keys records by `_id`, takes the slug from `slug`, and maps the name, `description` as HTML with its images
imported, `short_description` as the excerpt, `featured_image`, `sku`, `price` as a number (empty for a variable
product without one), the categories and tags (create missing), `publishedAt` from `date_created_gmt` only while the
product is published, and a `wp_post_status` role from `status` (WooCommerce's statuses are WordPress's). No
`rules.missing` and no `sources`, as for Shopify. On EmDash, section 2.18.5's `publish: false` default, wizard
alternative and warning apply to `woocommerce` sources too (D50).

#### 2.20.6 Exact rules the fixtures pin

**Configuration.** Strict, as every connector's (section 2). After parsing:

- `store` is an `http` or `https` URL without query or fragment, at most 2,048 characters, its trailing `/` removed.
  An `http` store is `BAD_CONFIG`: "WooCommerce keys need the store's https address", before any request
  (`http-refused`), unless the guard allows private networks (section 4.2), as for WordPress's application
  passwords (section 2.18.6). The guard checks `store` when the source is saved and at each use, and every address
  derived from it.
- `consumerKey` and `consumerSecret` match their patterns. The key is stored in the configuration: WooCommerce shows
  it in full only once, when the key is made (afterwards only its last 7 characters), but it is useless without the
  secret; the secret is a secret, withheld from every message, log line and error with
  the `Authorization` header and any URL that carries it.
- `keyInQuery`, `variations` and `meta` (at most 50 keys of 1 to 255 characters, without repeats, in the
  configuration's order). `status` and `meta` belong to `products`; on `categories` they are `BAD_CONFIG`.
- `status` is a non-empty subset of the four, kept in the order `publish`, `draft`, `pending`, `private`.
- `push` (train 5D, section 11) is a boolean, default `false`, for `products` only: `push: true` on `categories` is
  `BAD_CONFIG`: "Push covers products only". WooCommerce has no `webhookSecret` field: the core generates the
  webhook secret and keeps it apart from the configuration (section 11.2). `push` doesn't shape the output, so it
  isn't in `configHash`.
- `configHash` is the SHA-256 of `{ store, resource, status, variations, meta }` as compact JSON in that order, with
  the defaults filled in; the key, the secret and `keyInQuery` don't shape the output.

**Finding the API.** Section 2.18.6's "Finding the REST root" and its route rule, with `store` as `site`: the
discovery `GET <store>/` and the `/wp-json/` probe carry no key, and the root must have the store's scheme, host and
port, so the key only ever goes over https to the host the admin typed. Routes are `wc/v3/<path>` under the root.

**Requests**, each through the guarded fetch, in this order, each with the key: `Authorization: Basic
base64(<consumerKey>:<consumerSecret>)`, or, with `keyInQuery`, `consumer_key` and `consumer_secret` added at the end
of the query and no `Authorization` header (`key-in-query`).

1. A products page: `products` with the status parameter, `per_page=100`, `page=<n>`, `orderby=id`, `order=asc`. The
   status parameter is `status=<status>` for one status, and `include_status=<statuses joined with ",">` for several
   (WooCommerce's v3 controller takes `status` as one value and `include_status` as a list). A record whose `status`
   isn't configured is dropped, so a store whose WooCommerce ignores `include_status` (answering every status) still
   gives only the configured ones (`status-filter`).
2. After each page and before the next, for each `variable` product on it, in ID order, with `variations` on:
   `products/<id>/variations` with `per_page=100`, `page=<n>`, `orderby=id`, `order=asc`, every page by its
   `X-WP-TotalPages` (`variations-paging`), until more than 1,000 variations have been read (the import then fails the
   record, as for Shopify). With `variations` off, nothing (`variations-off`). A variable product moved to the trash
   or deleted between its page and its variations request answers `200 []` with `X-WP-Total: 0` and
   `X-WP-TotalPages: 0`, as a product that never existed does (recorded on WooCommerce 11.0.2 for train 5D's
   contract task): that is a complete, valid answer, so the product is written with `variations: []` and no error,
   and the next fetch's listing leaves it out, so it is confirmed gone (step 3).
3. The listing (section 4.3): products pages with `_fields=id,date_modified_gmt,type,status` added. Changed products:
   `products` with the status parameter, `per_page=100`, `orderby=id`, `order=asc` and `include=<up to 100 IDs,
   ascending, joined with ",">`, no `page`, each batch followed by step 2 for its variable products
   (`incremental-variations-refetched`). The batches of the changed products come first, then those of the products
   the listing left out (section 4.3, "Confirming"; the listing pages by offset, so it can skip a product):
   `ceil(n / 100)` more requests for `n` such products, the same request, each followed by step 2 for its variable
   products, and none when `n` is 0. A product such a batch returns is kept, with its new line; only one it doesn't
   return is gone.
4. Categories: `products/categories` with `per_page=100`, `page=<n>`, `orderby=id`, `order=asc`.

Paging is section 2.18.6's: page 1's `X-WP-TotalPages` is the number of pages, and a later page whose `X-WP-Total`
differs from page 1's restarts the pass once, then `CONNECT_FAILED`: "Products changed while reading; try again". A
page past the last answers `200` with `[]` and the new total (recorded), which the comparison catches
(`total-changed-restart`). The variations of one product follow the same rule within that product. A missing or
non-numeric header on a `2xx` page is `CONNECT_FAILED`.

**Answers.** Section 2.20.4's table, plus:

- A `5xx` is retried once after 2 s, then `CONNECT_FAILED`. A `429` waits `Retry-After` when it fits in the total, or
  2 s without one, at most 3 times, then `RATE_LIMITED` (`rate-limited-429`).
- `401 woocommerce_rest_cannot_view` with `keyInQuery` on says "WooCommerce received no key" with only the proxy
  hint, since the key was already in the address.
  A `401` or `403` with another code is `AUTH_FAILED` with WooCommerce's message.
- Any other `4xx` is `CONNECT_FAILED`: "<host> answered HTTP <status>", with WooCommerce's `code` when the body has
  one. A `2xx` whose body isn't a JSON array is `NOT_FOUND`: "<store> didn't answer as the WooCommerce REST API does;
  check the store's address". A `3xx` follows section 2.18.6.
- One answer is at most `max(8 MiB, maxBytes)` bytes, past which the fetch is `TOO_LARGE`, naming the host.
- **Time.** The connector declares a 240 s total (section 6). When it runs out, the fetch is `TIMEOUT` with a message
  that says how far it got: "WooCommerce took longer than 240 s: <n> of <total> products read", where `<n>` counts
  the products whose record was complete (their variations read) and `<total>` is page 1's `X-WP-Total`
  (`timeout-progress`: 15 of 20).
- Quoted text goes through `quoteSafely`, cut to 500 characters, as everywhere.

**Records** (section 2.20.3), keys in that order:

- The scalars are WooCommerce's as given (prices are strings, `""` when unset). The `_gmt` dates get `Z`, or are
  `null` when WooCommerce gives `null` or `""`.
- `categories` and `tags` are the term names through section 2.18.6's entity decoder (WooCommerce gives them escaped:
  `Hoodies &amp; Sweats`), and `categories_slugs` and `tags_slugs` their slugs, in WooCommerce's order.
- `images` are attachment objects `{ "id", "url", "alt", "filename" }`, as WordPress's `featured_image` (section
  2.18.6): `id` is `woocommerce:<host>:media:<image id>`, with `<host>` the store's host, lower-cased, with its port
  when it isn't the scheme's default; `url` is `src`; `filename` the last segment of its path, percent-decoded.
  `featured_image` is the first of them, or `null`: WooCommerce lists the product image first, then the gallery, so a
  product with a gallery and no product image gets its first gallery image (`images-and-featured`).
- `attributes` is `[{ "name", "options", "variation" }]` from the product's attributes.
- Each `meta.<key>` is the value of the first `meta_data` entry with that key, as given, or `null` (`meta-named`). A
  fixed key has no `.`, so none can clash.
- `variations` is the list for a `variable` product with `variations` on, `[]` for any other type, and `null` with
  `variations` off. Each item: `_id` (`id`), `sku`, the prices, `stock_status`, `stock_quantity`, `attributes` as
  `[{ "name", "option" }]`, and `image` as an attachment object or `null`, in WooCommerce's order.
- Categories: `name` decoded, `image` as an attachment object or `null`, the rest as given.

**Change detection and state** (section 4.3). Products use list and reuse with the ID key `_id` (a number) and the
modified key `date_modified_gmt` as written (with `Z`); a reused line keeps its variations byte for byte, so a
variation changed without moving its parent is stale until the next full refresh (D39). Changed products are
fetched in ascending ID order, and an ID the listing leaves out is confirmed as section 4.3's "Confirming" rule says
(step 3). Categories read
everything on
every fetch, and equal bytes are unchanged. The state is section 4.3's, with `inboxMark` 0 for a source without push;
with push, products get the fetch input's `push` (section 11).

#### 2.20.7 What reading WooCommerce 11.3.2 changed

The REST API docs were re-read, and the fixtures' recordings come from a throwaway local WooCommerce 11.3.2 on
WordPress (the connector fixtures' README), whose source was read for each answer. Implementers follow section 2.20.6
where it adds to the appendix:

- **The two `401`s are the other way round.** `woocommerce_rest_cannot_view` (`401`) is the permission check's answer
  to a request that arrived with no user: the key was dropped (a host stripping `Authorization`), or WooCommerce
  didn't read it because it saw no HTTPS (`is_ssl()` false: plain `http`, or a proxy ending TLS without passing HTTPS
  through), in which case it reads no Basic key from the header or the query. With a key whose user lacks the capability the same code comes as
  `403`. `woocommerce_rest_authentication_error` (`401`) is a key WooCommerce read and refused: "Consumer key is
  invalid.", "Consumer secret is invalid." or "The API key provided does not have read permissions." So the
  suggestion to send the key in the address belongs to `cannot_view` (D48).
- **Several statuses** go in `include_status`; `status` takes one.
- **A page past the last** is `200 []` with the new total, not WordPress's `400`.
- **A variation saved through WooCommerce moves its parent's `date_modified_gmt`**: saving a variation through the CRUD
  layer and `wc_update_product_stock` (what an order does) both moved it in the recording. That settles the appendix's
  F8 for WooCommerce's own writes; D39's bound stays for direct writes by other code.
- **Term names are escaped**, as in WordPress, so they go through the entity decoder.
- **The listing needs `status`** to drop records of other statuses (step 1).

### 2.21 Odoo

Wave 7 (design appendix `docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` §4.1). Reads the
published products, blog posts or events of an Odoo website and writes each as an API record (section 3.3). Odoo 19
and later is read through the external JSON-2 API
(<https://www.odoo.com/documentation/19.0/developer/reference/external_api.html>), Odoo 16 to 18 through JSON-RPC
(<https://www.odoo.com/documentation/18.0/developer/reference/external_api.html>). XML-RPC is never used. Odoo plans
to remove JSON-RPC in Odoo 22 and Odoo Online 21.1, so JSON-2 is the main path. Tested with the official `odoo` 17, 18
and 19 Docker images; 16 uses the same JSON-RPC path but isn't tested, and the docs promise 17 and later.

#### 2.21.1 Configuration

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"odoo"` | yes | |
| `url` | string | yes | The Odoo address (`https://example.odoo.com`, an Odoo.sh or self-hosted URL): `parseSourceUrl`'s rules, with no user info, query or fragment, checked by the core's guard. A path is kept as a prefix. `http` only in development (section 3.3). |
| `database` | string | 16 to 18: yes; 19+: no | `^[A-Za-z0-9_.-]{1,63}$`. On JSON-2 it is sent as `X-Odoo-Database` only when set. |
| `login` | string | 16 to 18: yes; 19+: no | The user's login, often an e-mail address: 1 to 255 characters without control characters. Only `authenticate` uses it. |
| `resource` | `"products"` \| `"blog-posts"` \| `"events"` | no, default `"products"` | A static choice. |
| `lang` | string | no | `^[a-z]{2,3}(_[A-Za-z0-9]{2,8})?(@[a-z]+)?$`. Sent as `context.lang`. A choice from `pro/odoo/languages`, `allowOther`. |
| `websiteId` | integer | no | Only records of that website or of none. A choice from `pro/odoo/websites` (`valueType: "number"`). |
| `apiKey` | string, secret | yes | An Odoo user's API key (Preferences, Account Security, New API Key). |

**Published records only** (D58). Every read of the resource's model has `["is_published", "=", true]` in its domain,
or `["website_published", "=", true]` when `fields_get` has no `is_published`. When it has neither, the website module
isn't installed: `NOT_FOUND`, as for a missing model (2.21.6). With `websiteId`, the domain then has
`["website_id", "in", [websiteId, false]]`.

#### 2.21.2 Protocols

The base is the URL's origin and path prefix without a trailing `/`. Requests go to `<base><path>`.

1. **Version.** `GET /web/version`, without credentials. A `200` gives `version_info[0]` (Odoo 19:
   `{"version_info": [19, 0, 0, "final", 0, ""], "version": "19.0"}`). **Odoo 17 and 18 don't have this route: they
   answer `404`**, as 16 does (recorded); 19 defines it in its `rpc` module. On a `404` the connector sends JSON-RPC `common.version` and reads
   `result.server_version_info[0]`. A major given as a string matching `^saas~([0-9]+)$` (Odoo's `release.py` writes SaaS
   majors so) counts as that number; any other string is `BAD_CONFIG` as below, naming the string.
   Below 16 is `BAD_CONFIG`, "Odoo <major> isn't supported: Flux Importer reads Odoo 16 and later". 19 and later use
   JSON-2, 16 to 18 JSON-RPC.
2. **JSON-RPC** (16 to 18): `POST /jsonrpc`, header `content-type: application/json`, body
   `{"jsonrpc":"2.0","method":"call","params":{"service":…,"method":…,"args":[…]},"id":1}`. Without `database` or
   `login`, `BAD_CONFIG`: "Odoo <major> needs the database name" or "Odoo <major> needs the login". Then `common`,
   `authenticate`, args `[database, login, apiKey, {}]`; its `result` is the user ID, and **`false` means the login or
   key was refused** (`AUTH_FAILED`; no error object). Every model call is `object`, `execute_kw`, args
   `[database, uid, apiKey, model, method, [], params]`.
3. **JSON-2** (19 and later): every model call is `POST /json/2/<model>/<method>`, headers
   `authorization: bearer <apiKey>`, `content-type: application/json` and, with `database`, `x-odoo-database`; the body
   is `params`.

`params` is the same object in both protocols.

#### 2.21.3 Reading

The requests, in order, after the version (and, for JSON-RPC, `authenticate`):

| # | Model and method | `params` |
| --- | --- | --- |
| 1 | resource model, `fields_get` | `{"attributes": ["type", "relation"]}` |
| 2 | resource model, `search_count` | `{"domain": D}` |
| 3 | resource model, `search_read` | `{"domain": D, "fields": ["write_date"], "limit": 1, "order": "write_date desc"}` |
| 4 | resource model, `search_read`, one per page | `{"domain": D, "fields": F, "limit": 100, "order": "id asc", "context": C}`; from the second page `domain` ends with `["id", ">", <last ID read>]`. No `offset`. A page of fewer than 100 is the last. |
| 5 | each related model, `search_read` | `{"domain": [["id", "in", ids]], "fields": …, "context": C}` |

`D` is the domain of 2.21.1. `F` is the resource's field list below, in its order, without the fields `fields_get`
doesn't have. `C` is `{"lang": lang, "bin_size": true}`, or `{"bin_size": true}` without `lang`. Paging by key means a
record deleted or unpublished mid-fetch can't shift a page and skip another; on WordPress the last ID is kept across
steps. **`bin_size`** makes a binary field answer its size as text (`"14.56 Kb"`) or `false`, so an image is read as set
or not without its bytes (recorded on 17, 18 and 19; appendix F5).

| `resource` | Model | Fields |
| --- | --- | --- |
| `products` | `product.template` | `name`, `default_code`, `barcode`, `list_price`, `compare_list_price`, `currency_id`, `website_description`, `description_ecommerce`, `description_sale`, `public_categ_ids`, `product_template_image_ids`, `website_ribbon_id`, `website_url`, `image_1920`, `product_variant_ids`, `create_date`, `write_date` |
| `blog-posts` | `blog.post` | `name`, `subtitle`, `content`, `teaser`, `author_id`, `blog_id`, `tag_ids`, `post_date`, `published_date`, `website_url`, `create_date`, `write_date` |
| `events` | `event.event` | `name`, `subtitle`, `description`, `date_begin`, `date_end`, `date_tz`, `address_id`, `tag_ids`, `website_url`, `create_date`, `write_date` |

Related reads happen after all the pages, in this order, each only when its source field is in `F`. `ids` are the
distinct IDs the records hold, ascending, in chunks of 1,000; with no ID there is no request.

| Related model | IDs from | `fields` |
| --- | --- | --- |
| `product.public.category` | `public_categ_ids` | `["name"]` |
| `product.image` | `product_template_image_ids` | `["name", "image_1920", "write_date"]` |
| `product.product` | `product_variant_ids` | `["default_code", "barcode", "lst_price", "product_template_attribute_value_ids", "image_variant_1920", "write_date"]` |
| `product.template.attribute.value` | the variants' `product_template_attribute_value_ids` | `["name"]` |
| `blog.tag` (`blog-posts`), `event.tag` (`events`) | `tag_ids` | `["name"]` |
| `res.partner` | `address_id` | `["name", "street", "city", "zip", "country_id"]` |

**Check.** Requests 1 to 3 run on every fetch. Unchanged (section 4) when `previous.state` has the same shaping values,
`count` and `updated`, and its `fullAt` is less than 24 hours before now: nothing more is read. Otherwise requests 4 and
5 read everything. `state` is `{ "url", "database", "resource", "lang", "websiteId", "count", "updated", "fullAt" }`:
`url` as configured; `database`, `lang` and `websiteId` `""` when unset (`websiteId` otherwise its number); `count`
request 2's answer; `updated` request 3's `write_date` as ISO 8601 with `Z`, `""` when there is no record; `fullAt`
the full fetch's time. A product's `write_date` doesn't move when only a variant or a category name changes, so the
24-hour full fetch and `force` bound those (as WooCommerce, D39).

#### 2.21.4 Output

One record per line (section 3.3), in `id` order. Keys: `_id` (the integer ID, a number), `_type` (the model),
`_locale` (`lang`, or `null`), `_createdAt` (`create_date`), `_updatedAt` (`write_date`), `_publishedAt`
(`blog-posts`: `post_date`; else `null`), then the fields of `F` in order, without `create_date` and `write_date`. A
field `fields_get` doesn't have is left out. Odoo's datetimes are UTC `YYYY-MM-DD HH:MM:SS`, written `YYYY-MM-DDTHH:MM:SSZ`.

| Odoo value | Output |
| --- | --- |
| `false` for a field whose type isn't `boolean` | `null` |
| `char`, `text`, `selection`, `date` | string, as given |
| `integer`, `float`, `monetary` | number |
| `boolean` | boolean |
| `datetime` | ISO 8601 with `Z` |
| `html` | string: first with `data-flux-*` attribute names neutralised (section 3.3), then with relative addresses made absolute (below). No other change. Every other string value is neutralised too (section 3.3). |
| `many2one` (`[id, "name"]`) | `<field>`: the ID; then `<field>_name`: the name |
| `many2many`, `one2many` with names read (`public_categ_ids`, `tag_ids`) | `<field>`: the IDs; then `<field>_names`: the names in the same order. An ID the related read didn't answer is left out of both. |
| `image_1920` | an attachment object when set, else `null` |
| `product_template_image_ids` | `images`, in its place: an attachment object (of `image_1920`) for each `product.image` with one, in the field's order |
| `product_variant_ids` | `variants`, in its place: a child array in the field's order, one object per variant the related read answered: `_id`, `default_code`, `barcode`, `price` (`lst_price`), `attributes` (its attribute values' names, in its order), `image` (an attachment object of `image_variant_1920` when set, else `null`) |
| `address_id` (events) | `address_id`, `address_id_name`, then `venue`: `{ "name", "street", "city", "zip", "country" }` (`country` is `country_id`'s name; `false` is `null`), or `null` without an address |
| `website_url` | the base followed by the value when it starts with `/`; otherwise as given |

**Relative addresses in HTML.** Every occurrence of the bytes ` src="/` or ` href="/` (one space, the attribute in
lower case, `="`, then a `/` not followed by another `/`) has the base inserted before that `/`: with the base
`https://odoo.example.com/erp`, ` href="/shop"` becomes ` href="https://odoo.example.com/erp/shop"`. `//host/…`, single
quotes and everything else stay as they are.

**Images** are attachment objects `{ "id", "url" }`, without `auth`. `url` is `<base>/web/image/<model>/<record ID>/<field>?download=1`.
`id` is `odoo:` followed by the lower-case hex SHA-256 of these five values, each followed by LF, in this order (D59):

1. the base,
2. the model (`product.template`, `product.image` or `product.product`),
3. the record ID,
4. the field (`image_1920` or `image_variant_1920`),
5. that record's `write_date`, as Odoo gave it (`2026-11-20 09:53:37`).

**`?download=1`.** Without it, Odoo's `/web/image` answers an image it won't serve with `200` and a placeholder PNG,
so a product unpublished or deleted between the fetch and the media download would import the placeholder. With it, the
refusal is a `404` and the image fails as any missing file does. The query isn't part of the image's identity.

**Which images anonymous visitors get** (appendix F16; an anonymous `GET` of `<path>?download=1` on Odoo 17, 18 and
19, the same on all three):

| Path | Published product | Unpublished product | Missing record |
| --- | --- | --- | --- |
| `/web/image/product.template/<id>/image_1920` | `200`, the image | `404` | `404` |
| `/web/image/product.product/<id>/image_variant_1920` | `200`, the image | `404` | `404` |
| `/web/image/product.image/<id>/image_1920` | `200`, the image | `200`, the image | `404` |

All three kinds are therefore written. Gallery images (`product.image`) are public whether or not their product is
published; the connector reads only those of published products. `/web/content/<model>/<id>/<field>` answered the same
statuses. A published product of another website answered with its image too. Images inside editor HTML
(`/web/image/…` of an attachment) stay plain URLs, without the query.

#### 2.21.5 Pickers

`pro/odoo/languages` and `pro/odoo/websites` send the version request (and `authenticate`), then one call, without
`context`:

| Route | Call | Items |
| --- | --- | --- |
| `pro/odoo/languages` | `res.lang` `search_read` `{"domain": [["active", "=", true]], "fields": ["code", "name"], "order": "name asc"}` | `value` `code`, `label` `name` |
| `pro/odoo/websites` | `website` `search_read` `{"domain": [], "fields": ["name"], "order": "id asc"}` | `value` the ID (a number), `label` `name` |

#### 2.21.6 Errors

The rules of the Wave 7 connectors apply (appendix §4): a `429` waits `Retry-After` (at most 60 s) at most 3 times a
fetch while the total allows, then `RATE_LIMITED`; a `5xx` is retried once after 2 s, then `CONNECT_FAILED`; a `3xx` is
`CONNECT_FAILED` naming its target cut to a base URL, and isn't followed ("<base> redirects to <target>: enter that URL
instead"). Messages quote Odoo's `message` through `quoteSafely`, never its `debug` traceback.

| Answer | Code and message |
| --- | --- |
| `authenticate` answers `false`; JSON-RPC `odoo.exceptions.AccessDenied`; JSON-2 `401` | `AUTH_FAILED`: "The Odoo API key was refused or has expired (Odoo 18 and later limit keys to 90 days unless an administrator made them)" |
| JSON-RPC `odoo.exceptions.AccessError`; JSON-2 `403` | `AUTH_FAILED`, naming the model: "The Odoo user can't read <model>" |
| JSON-2 `404` on a model call; JSON-RPC `error.data.message` "Object <model> doesn't exist"; no published flag (2.21.1) | `NOT_FOUND`: "<model> isn't in this Odoo: install <Website Sale \| Blog \| Events>" |
| Any other JSON-RPC `error` (a database that doesn't exist is one) or JSON-2 `4xx` | `BAD_CONFIG` with Odoo's message |
| A guard refusal, or a `200` that isn't the JSON expected | `CONNECT_FAILED` |

JSON-RPC errors come with HTTP `200`: the error is `error.data.name`. The docs' FAQ adds Odoo Online's plan gate:
"Access to the external API is only available on Custom Odoo pricing plans".

#### 2.21.7 Form, preset and limits

**Form.** `format: "jsonl"`; `suggest`: `{ "key": "_id", "referenceMatch": "key", "html": ["website_description",
"description_ecommerce", "content", "description"], "translationOf": "_id" }`. A second source per language reads the
same records in another `lang`, so they share their keys.

**Preset.** `docs/shared/presets/odoo.json` (`sources: ["odoo"]`), variants `products` (`requires` `list_price` and
`variants`), `blog-posts` (`blog_id`, `content`) and `events` (`date_begin`, `date_end`). Only products have an image
field. `source_url` maps `website_url`, which is already absolute. Variants aren't mapped to children.

**Requests** for `n` products on JSON-2: 1 version + 1 `fields_get` + 2 check + `floor(n / 100) + 1` pages + the related
reads (the variants' read is always there: `ceil(n / 1000)` requests), plus 2 DNS and the licence check on Workers; JSON-RPC adds the second version request and `authenticate`.
Limits are the API connectors' (15 s per request, 120 s per fetch, the site's size limit).

**Tests.** `docs/shared/fixtures/connectors/odoo/` (the connectors README says how they were recorded).

### 2.22 Akeneo

Wave 7 (design appendix `docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` §4.2). Reads the
products, with their product models and variants, or the categories of an Akeneo PIM through its REST API
(<https://api.akeneo.com/api-reference-index.html>) and writes API records (section 3.3). Akeneo 7.0 or later, or SaaS
(`products-uuid` starts at 7.0). Image and file values are attachments that need the source's credentials to
download (`template-format.md` §12.3).

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"akeneo"` | yes | |
| `url` | string | yes | The PIM's address (`https://example.cloud.akeneo.com`, or a self-hosted URL): as a URL source's URL (`parseSourceUrl`, as for GraphQL, section 2.10), with no user info, query or fragment. A path is kept as a prefix: `/api/…` is appended after it, with one `/` between. `http` is refused outside development (below). |
| `clientId` | string | yes | The Connection's client ID: 1 to 255 characters without control characters. Not a secret: it is the half of a Basic pair that the secret completes. |
| `username` | string | yes | The Connection's username: 1 to 255 characters without control characters. |
| `resource` | `"products"` \| `"categories"` | no, default `"products"` | A static choice. |
| `channel` | string | products: yes | `^[A-Za-z0-9_]{1,100}$`. A choice from `pro/akeneo/channels`, `allowOther`. Ignored for categories. |
| `locale` | string | yes | `^[a-z]{2,3}_[A-Za-z0-9]{2,8}$` (`en_US`). A choice from `pro/akeneo/locales`, `allowOther`. Products: one of the channel's locales, else `BAD_CONFIG`. |
| `family` | string | no | `^[A-Za-z0-9_]{1,100}$`. Only the products and product models of that family. A choice from `pro/akeneo/families`. |
| `enabledOnly` | boolean | no, default `true` | Only enabled products. |
| `clientSecret` | string, secret | yes | The Connection's secret, 1 to 1,024 characters. |
| `password` | string, secret | yes | The Connection user's password, 1 to 1,024 characters. |

```json
{
  "kind": "akeneo",
  "config": {
    "url": "https://pim.example.com",
    "clientId": "1_exampleclientid",
    "username": "website_1234",
    "channel": "ecommerce",
    "locale": "en_US",
    "credentials": { "clientSecret": "akeneo-secret", "password": "akeneo-password" }
  }
}
```

**Auth** (<https://api.akeneo.com/documentation/authentication.html>). A Connection (Connect, Connections) gives the
client ID, the secret, the username and the password. The connector requests a token with
`POST <url>/api/oauth/v1/token`, `Authorization: Basic base64(clientId ":" clientSecret)`,
`Content-Type: application/json` and the body `{"grant_type":"password","username":…,"password":…}`, and sends
`Authorization: Bearer <access_token>` on every other request. One token per fetch, per picker call and per
`downloadHeaders` call, kept in memory for that call and never stored (D60). The `refresh_token` is never used. The
client secret, the password, the Basic value and the token are withheld from every quoted text (`quoteSafely`). App
connections (OAuth with Akeneo's code challenge) are not supported.

**Hosts.** Every request goes through the core's guarded fetch (section 4.2, D15): public addresses only, private
ones in development. A `url` with the `http` scheme is `BAD_CONFIG` outside development ("Akeneo needs https: the
password and token would travel in clear text"), before any request. A guard refusal is `CONNECT_FAILED`. No
redirect is followed: a `3xx` is `CONNECT_FAILED`, "<url> redirects to <target>: enter that URL instead", the target
cut as Strapi's is (section 2.16).

**Pickers** (section 2.8). Each requests a token, then:

| Field | Route | `after` | Items |
| --- | --- | --- | --- |
| `channel` | `pro/akeneo/channels` | `url`, `clientId`, `username`, the secrets | `GET /channels?limit=100`, every page: `code`, labelled with its `en_US` label, else its first label, else the code, in API order. |
| `locale` | `pro/akeneo/locales` | as above, and `channel` | `GET /channels/{channel}`: each of its `locales`, as value and label. Without a channel, no request and no items, with the notice "Choose a channel to list its locales, or type the locale code." |
| `family` | `pro/akeneo/families` | as `channel` | `GET /families?limit=100`, every page: as channels. |

**Paging.** `attributes`, `categories`, `channels` and `families` page with `limit=100`; `product-models` and
`products-uuid` also with `pagination_type=search_after`. The next page is `_links.next.href`, requested as Akeneo
writes it (it carries the page or `search_after` value, `with_count=false` and the filter). A page without
`_links.next`, or with no items, is the last. A `next` link that isn't on the `url`'s origin with a path starting with the `url`'s path and `/api/` is
`CONNECT_FAILED` naming the link's origin ("set the source's URL to the PIM's public address"), and is not requested.

**Reading products**, in this order:

1. The token.
2. The change check, when there is one (section 4).
3. `GET /api/rest/v1/channels/{channel}`: `locale` must be among its `locales`.
4. `GET …/attributes?limit=100`, every page: each attribute's `code`, `type` and `wysiwyg_enabled`, in API order.
5. `GET …/categories?limit=100`, every page: each category's `code` and its label in `locale`.
6. `GET …/product-models?limit=100&pagination_type=search_after`, every page, with `search` when `family` is set.
7. `GET …/products-uuid?limit=100&pagination_type=search_after&with_attribute_options=true`, every page, with
   `search` when `enabledOnly` or `family` asks for it. Only the product endpoints take `with_attribute_options`;
   without it a product has no `linked_data`.

`search` is Akeneo's JSON filter (<https://api.akeneo.com/documentation/filter.html>), one query parameter, written
compactly with its properties in this order, each only when it applies:

```json
{"updated":[{"operator":">","value":"2026-12-29 15:17:53"}],"enabled":[{"operator":"=","value":true}],"family":[{"operator":"IN","value":["clothing"]}]}
```

`enabled` is never sent for product models.

**Records.** Akeneo has one or two levels of product models above variant products. The output is:

- one record per **simple product** (a product whose `parent` is `null`), in the listing's order;
- then one record per **root product model** (`parent` `null`), in the listing's order, with every variant product
  below it, directly or through a sub-model, in its `variants` array, in the product listing's order. A root model
  with no variant read has `variants: []`.

A variant product whose model, or whose model's root, isn't in the listing (filtered out by `family`, or changed
mid-fetch) is left out, and the fetch warns (D49): "2 variant products skipped: their product model wasn't read"
(for one: "1 variant product skipped: its product model wasn't read"). A model keeps at most 1,001 variants; past
1,000 the import fails that record (`too_many_children`).

Because every record has every key (below), and products arrive in UUID order, the connector holds every record until
the listing ends: the shaped output values, never the API objects, counted in bytes against `maxBytes`
(`TOO_LARGE`). WordPress keeps them in the step's temporary store.

**Keys**, in this order:

| Key | Simple product | Product model |
| --- | --- | --- |
| `_id` | `uuid` | `code` |
| `_type` | `"product"` | `"product_model"` |
| `_locale` | `locale` | `locale` |
| `_createdAt` | `created` | `created` |
| `_updatedAt` | `updated` | the latest `updated` of the root model, its sub-models and its variants read |
| `_publishedAt` | `null` | `null` |
| `family` | `family` (may be `null`) | `family` |
| `categories` | its category codes | its category codes |
| `categories_labels` | each category's label in `locale`, else its code | the same |
| `enabled` | `enabled` | `null` |
| each attribute | by its `code`, in attribute order | the same |
| `variants` | `null` | list of variant objects |

`_createdAt` and `_updatedAt` are written in UTC, to the second (`2026-12-29T09:45:59Z`). The attribute keys are
those of every attribute that has a value (not `null`, for the chosen locale and channel) on any record or variant of
the fetch; every record and every variant object has all of them, `null` where it has none.

A variant object is `{ "_id": <uuid>, "identifier": …, "enabled": …, <attribute codes> }`. `identifier` is its value
of the `pim_catalog_identifier` attribute (`products-uuid` has no `identifier` property), `null` without one. Its
values include those it inherits from its models: Akeneo's product list carries them.

An attribute named like a metadata key, or `family`, `categories`, `categories_labels`, `enabled` or `variants`, gets
`_2` added in records; in variant objects, one named like a metadata key or `enabled` does. An identifier attribute
whose code is `identifier` is written once in a variant object, as `identifier`; any other attribute named
`identifier` is `identifier_2` there. The suffix is section 3.3's, with the real attribute codes reserved first; in
variant objects `identifier` is reserved too.

**Values.** An attribute's value is the entry of `values[<code>]` whose `locale` is `locale` or `null` and whose
`scope` is `channel` or `null`; of several, the one with most exact matches. None, or `data: null`, is `null`.

The attribute types are Akeneo's
(<https://api.akeneo.com/concepts/catalog-structure.html>, "Attribute"); the first twelve are the ones the Community
Edition demo catalogue has. Their `data` formats are Akeneo's (<https://api.akeneo.com/concepts/products.html>).

| Attribute type | Akeneo's `data` | Output |
| --- | --- | --- |
| `pim_catalog_identifier`, `pim_catalog_text` | "a string" | the string |
| `pim_catalog_textarea` | "a string" | the string, with `data-flux-` neutralised per section 3.3; HTML when the attribute's `wysiwyg_enabled` is `true` |
| `pim_catalog_number` | an integer, or "a string representing a number" when decimals are allowed | as given |
| `pim_catalog_boolean` | "either `true` or `false`" | boolean |
| `pim_catalog_date` | "in ISO-8601 format" (`2012-02-02T00:00:00+00:00`) | its first 10 characters (`YYYY-MM-DD`) |
| `pim_catalog_simpleselect` | "the code of an attribute option" | the option's label (below) |
| `pim_catalog_multiselect` | "an array of strings, each string being the code of an attribute option" | list of labels |
| `pim_catalog_price_collection` | "an array of price objects", each an `amount` and a `currency` | as given |
| `pim_catalog_metric` | an object with `amount` and `unit` (SaaS adds `symbol`) | as given |
| `pim_catalog_image`, `pim_catalog_file` | "the code of a product media file" | an attachment object (below) |
| any other (`pim_reference_data_*`, `akeneo_reference_entity*`, `pim_catalog_asset_collection`, `pim_catalog_table`, `pim_catalog_product_link`) | | `data` as given |

An option's label is `linked_data.labels[locale]` when it is a non-empty string, else the option's code. For a multi
select, `linked_data` is an object keyed by option code. Product models have no `linked_data` (the model endpoints
have no `with_attribute_options`), so a model's option takes its label from the `linked_data` of any product the
fetch lists (simple, or a variant of any model, left out or not) for the same attribute and code, else the code.

**Text areas.** Every `pim_catalog_textarea` value, with `wysiwyg_enabled` or not, has its `data-flux-` neutralised
per section 3.3: Akeneo stores whatever a client writes, and a preset may map any text area as HTML. Every other
string value is neutralised too (section 3.3).

**Media files.** The attachment object is `{ "id", "url", "filename", "auth": "source" }`:

- `url`: the value's `_links.download.href` when it is on the `url`'s origin; otherwise
  `<url>/api/rest/v1/media-files/<code>/download`, the code's segments kept as Akeneo writes them;
- `id`: `akeneo:` + SHA-256 hex of the `url`'s origin, LF, its path prefix without a trailing `/` (empty when none),
  LF, the code, LF. A replaced file has a new code, so a new identity;
- `filename`: the code's last segment after its first `_` (`…_myFile_v2.pdf` gives `myFile_v2.pdf`); the whole last
  segment when it has no `_`.

The download answers the file directly, with no redirect (checked on Community Edition; unconfirmed on SaaS). A
redirect to another origin would lose the header (`template-format.md` §12.3).

**`downloadHeaders`** (section 3.6). For the `url`'s origin only: the licence gate, a token request, and
`{ "authorization": "Bearer <token>", "expiresAt": <now + expires_in seconds> }`, `expiresAt` as
`Date.toISOString()` writes it. Any other origin is `null`, with no request. Every call requests a new token, so the
core's `fresh: true` re-ask after a `401` needs nothing else.

**Categories** (`resource: "categories"`): the token, then `GET …/categories?limit=100`, every page, with no channel
request. Records, in the listing's order: `_id` (`code`), `_type` (`"category"`), `_locale`, `_createdAt` (`null`:
Akeneo gives none), `_updatedAt` (`updated`, or `null`), `_publishedAt` (`null`), `parent`, `label` (the label in
`locale`, else `null`), `labels` (the object as given; `{}` when empty). No change check and no `state`: the output's
SHA-256 decides (section 4).

**Errors** (`{ "code": <status>, "message": … }`):

| Answer | Code and message |
| --- | --- |
| `400`, `401` or `422` from the token request (Community Edition answers `422`) | `AUTH_FAILED`: "Akeneo refused the connection's credentials" |
| `401` from any other request | `AUTH_FAILED`, the same message |
| `403` | `AUTH_FAILED`: "Akeneo refused access to the <resource>: check the Connection's permissions" (`channel`, `channels`, `attributes`, `categories`, `product models`, `products`, `families`) |
| `404` from `channels/{channel}` | `NOT_FOUND`: "Akeneo has no channel <channel>" |
| any other `404` | `NOT_FOUND`: "<url> doesn't answer Akeneo's API: check the address" |
| `422` from any other request | `BAD_CONFIG`, with Akeneo's `message` |
| `429` | Wait `Retry-After` (at most 60 s) at most 3 times while the total allows, then `RATE_LIMITED`. |
| `5xx` | One retry after 2 s, then `CONNECT_FAILED`. |

Akeneo's messages go through `quoteSafely`, cut to 500 characters. Limits and timeouts are the API connectors'
(sections 5 and 6): 15 s per request, 120 s per fetch.

**Mapping defaults.** The form's `format` is `"jsonl"`, and its `suggest` is
`{ "key": "_id", "referenceMatch": "key", "translationOf": "_id" }`: the UUID and the model code are the same in
every locale, so one source per locale works as Contentful's does.

**Tests.** `docs/shared/fixtures/connectors/akeneo/`, recorded from Community Edition v2026.5 with its demo
catalogue, trimmed, with test hosts and secrets. The `429` answer is written from
<https://api.akeneo.com/documentation/responses.html>: Community Edition has no rate limit. Automated tests replay
these; no Akeneo runs in CI.

### 2.23 Webflow

Wave 7 (design appendix `docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` §4.3). Reads every
published item of one CMS collection through the Data API v2 and writes each as an API record (section 3.3). The
reference pages (read 2026-12-29, under <https://developers.webflow.com/data/reference/>): `cms/collections/get`,
`cms/collection-items/live-items/list-items-live`, `cms/collection-items/staged-items/list-items`, `sites/list`,
`sites/get`, `cms/collections/list`, `field-types-item-values`, `rate-limits` and `eu-hosting`, and the guide
<https://developers.webflow.com/data/docs/working-with-the-cms/publishing>.

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"webflow"` | yes | |
| `region` | `"us"` \| `"eu"` | no, default `"us"` | A static choice. |
| `token` | string, secret | yes | A site token. |
| `site` | string | no | `^[A-Za-z0-9]{1,64}$`. Only feeds the collection and locale pickers. A choice from `pro/webflow/sites`, `allowOther`. |
| `collection` | string | yes | `^[A-Za-z0-9]{1,64}$`. A choice from `pro/webflow/collections`, `allowOther`. |
| `locale` | string | no | `^[A-Za-z0-9]{1,64}$`: a `cmsLocaleId`, sent as `cmsLocaleId`. A choice from `pro/webflow/locales`, `allowOther`. |

```json
{
	"kind": "webflow",
	"region": "us",
	"site": "6650a1f0c9e1dc700a857a01",
	"collection": "6650a1f0c9e1dc700a857c01",
	"credentials": { "token": "webflow-blog-token" }
}
```

The ID rule is wide on purpose: the reference's own examples aren't all 24 hex characters (a 32-character collection
ID, a 23-character site ID, a `cmsLocaleId` ending in `g`).

**Live items only.** The connector reads the live list, "List all published items in a collection". The staged list,
"List of all Items within a Collection", would also include never-published drafts, items queued for the next site
publish, archived items and the unpublished changes held on live items; neither list documents a filter on `isDraft` or
`isArchived`. A staged mode comes later, with a core guard that keeps those out of public view. Until then, an archived item that the live list still
returns is a draft on WordPress (the preset), but nothing holds it back on EmDash.

**Hosts.** `api.webflow.com`, or `api.eu.webflow.com` with `region` `eu`, both pinned. "Credentials from one region
don't work in the other": "The US API rejects EU tokens, and the EU API rejects US tokens" (`eu-hosting`).

**Auth.** `Authorization: Bearer <token>`, with a site token of the customer's own (no Marketplace app). The scopes
are `CMS:read` for the schema and the items, and `sites:read` for the site and locale pickers.

**Pickers** (section 2.8). `region` is in every `after`, so a EU token is asked at the EU host.

| Field | Route (EmDash; WordPress adds `flux-importer-pro/v1/`) | `after` | Items |
| --- | --- | --- | --- |
| `site` | `pro/webflow/sites` | `region`, `token` | `GET /v2/sites`: each site's `id`, labelled with its `displayName`, else `shortName`, else `id`. |
| `collection` | `pro/webflow/collections` | `region`, `site`, `token` | `GET /v2/sites/{site}/collections`: each collection's `id`, labelled with its `displayName`. |
| `locale` | `pro/webflow/locales` | `region`, `site`, `token` | `GET /v2/sites/{site}`: `locales.primary`, then each of `locales.secondary`: the `cmsLocaleId`, labelled with `displayName`, else `tag`, else the ID. Entries without a `cmsLocaleId` are left out; `enabled` isn't looked at. |

**Reading.**

1. The check of section 4 (one request).
2. Schema: `GET /v2/collections/{collection}`: `slug` and `fields`, each with its `slug`, `type`, `displayName` and, for
   `Option` fields, `validations.options` (`[{ "id", "name" }]`). A field without a `slug` is left out.
3. Items: `GET /v2/collections/{collection}/items/live`, with `limit=100&offset=<n>&sortBy=createdOn&sortOrder=asc`
   (plus `cmsLocaleId`), `offset` from 0 in steps of 100, until a page holds fewer than 100 items (so a collection of
   exactly 100, 200, … items ends with an empty page; `total` doesn't end it). The reference page gives `sortBy`
   (`createdOn`, `lastPublished`, `lastUpdated`, `name`, `slug`), `sortOrder` (`asc`, `desc`), `offset` and `limit`
   ("max limit: 100"), and `pagination` with `limit`, `offset` and an optional `total`.

**Known limit.** Webflow offers only offset paging, so an item deleted or unpublished mid-fetch shifts the later pages
and one item can be missed until the next fetch: the change check then sees the new `total`, and the 24-hour full fetch
reads it. With `rules.missing: unpublish`, the skipped item is unpublished until that fetch.

**Records.** `_id` (`id`), `_type` (the collection's `slug`), `_locale` (`cmsLocaleId`), `_createdAt` (`createdOn`),
`_updatedAt` (`lastUpdated`), `_publishedAt` (`lastPublished`), `isDraft` (always `false`), `isArchived`, then `name`,
`slug` and every other schema field in schema order, each under its `slug`, from the item's `fieldData`. A missing
`cmsLocaleId` or time is `null`; `isArchived` is `false` when absent. A field slug that equals one of the keys before it
gets `_2`. A `fieldData` key the schema doesn't list is left out. A field the item has no value for (absent or `null`)
is `null`.

`isDraft` is written `false` whatever the item says: a live item with draft changes has `isDraft: true` and "remains
published on your site" (the publishing guide), and the reference doesn't say what the live list returns for it.
`lastPublished` is the last publish, not the first, so an item published again in Webflow gets that later date on a
first import.

The field types are the `type` values of Get Collection Details: `Color`, `DateTime`, `Email`, `ExtFileRef`, `File`,
`Image`, `Link`, `MultiImage`, `MultiReference`, `Number`, `Option`, `Phone`, `PlainText`, `Reference`, `RichText`,
`Switch`, `VideoLink`.

| Webflow field type | Output |
| --- | --- |
| `PlainText`, `Link`, `Email`, `Phone`, `Color`, `VideoLink` | the string |
| `RichText` | the HTML string, with `data-flux-*` attribute names neutralised (below) |
| `Number` | the number |
| `Switch` | the boolean |
| `DateTime` | the ISO 8601 string as Webflow gives it |
| `Image`, `File` | an attachment object `{ "id", "url", "alt" }`, from the value's `fileId`, `url` and `alt`: `id` is `webflow:` + `fileId`; `alt` only when it is a non-empty string. A value without a `fileId` and a `url` is `null`. |
| `MultiImage` | a list of those attachment objects, in Webflow's order; `[]` stays `[]` |
| `Option` | the option's **name**: the value is the option's ID (`field-types-item-values`), looked up in the schema's `validations.options`; an ID that isn't there is written as given |
| `Reference` | the referenced item's ID |
| `MultiReference` | the list of IDs; `[]` stays `[]` |
| any other type (`ExtFileRef`) | as given |

**Rich text.** `data-flux-*` attribute names are neutralised, here as in every other string value, by the rule of
section 3.3 ("No forged Flux attributes", pinned by `docs/shared/fixtures/connectors/html-attributes.json`), since only
the core's own connectors may write them. Images in the HTML stay plain URLs. Component instances arrive as
`<wf-component>` markup and are written as given. Of code blocks the field-types page says: "The API doesn't currently
support code blocks in Rich Text fields. Passing code blocks will result in an empty string."

**Preset** (`docs/shared/presets/webflow.json`). Its `wp_post_status` role (WordPress target `post_status`, unmatched on
EmDash) is `isDraft or isArchived or _publishedAt = null ? 'draft' : 'publish'`.

**Change detection** is section 4's. **Mapping defaults.** The form's `format` is `"jsonl"`, and its `suggest` is
`{ "key": "_id", "referenceMatch": "key" }`. There is no `translationOf` hint: that an item keeps its `id` across
locales isn't confirmed.

**Rate limits.** 60 requests a minute on Starter and Basic site plans, 120 on CMS, eCommerce and Business, per API key
(`rate-limits`). The plan isn't known, so every request of a fetch starts at least 1,000 ms after the one before. A
`429` waits `Retry-After` (at most 60 s; 60 s without the header), at most 3 times a fetch while the total allows, then
`RATE_LIMITED`. The header's value is trimmed, and one that isn't a whole number of seconds is invalid and counts as no
header (RFC 9110's delay-seconds is an integer). The total is 240 s (`totalMs: 240000`); the connect limit is 15 s a
request.

**Errors.** The body is `{ "message", "code", "externalReference", "details" }`.

| Answer | Code and message |
| --- | --- |
| `401`, `403` | `AUTH_FAILED`: "The site token was refused: check it belongs to this site and region". |
| `404` | `NOT_FOUND`, naming the collection (in a picker, the site). |
| `400` | `BAD_CONFIG`, with Webflow's `message`. |
| `429` | The waits above, then `RATE_LIMITED`. |
| `5xx` | One retry after 2 s, then `CONNECT_FAILED`. |

Webflow's messages go through `quoteSafely`, cut to 500 characters.

**Tests.** `docs/shared/fixtures/connectors/webflow/`. There is no Webflow emulator: the recordings are doc-derived
until a live capture re-records them, which also settles what the reference doesn't say: that the Data API works with a
site token on a Starter site, and whether an item keeps its `id` across locales.

### 2.24 Drupal

Wave 7 (design appendix `docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` §4.4). Reads every node,
taxonomy term or media item of one bundle from Drupal 9 to 12 through JSON:API, a core module since Drupal 8.7
(<https://www.drupal.org/docs/core-modules-and-themes/core-modules/jsonapi-module>), and writes each as an API record
(section 3.3). A new standard install has JSON:API off (recorded on Drupal 11.5.1: `/jsonapi` answers `404`), so the
docs say to enable it under Extend. JSON:API is read-only by default and respects entity access: a source reads what
its sign-in may view, and of that only what is **published**: drafts are never written. Drupal 7 has no JSON:API and no connector: the MySQL connector reads its database, with the two
queries of `docs/shared/sql-fixtures/cases.json` (`drupal7: articles`, `drupal7: terms`). The article query
reads published nodes only (`n.status = 1`; without that line it returns drafts too, which the MySQL source has no
preset to mark as drafts). Its tags come from the `field_tags` field's own table, so a term field of another name needs
its own column. `image` is Drupal's `uri` (`public://…`), which the docs turn into
`https://<old site>/sites/default/files/…` with an expression.

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"drupal"` | yes | |
| `url` | string | yes | The site's address, as a URL source's URL (`parseSourceUrl`), with no user info, query or fragment, checked by the guard. A path is kept as a prefix (a Drupal in a subdirectory). The **base URL** below is its origin and path, without a trailing `/`. |
| `entityType` | `"node"` \| `"taxonomy_term"` \| `"media"` | no, default `"node"` | A static choice. |
| `bundle` | string | yes | `^[a-z0-9_]{1,128}$` (`article`, `tags`, `image`). A choice from `pro/drupal/bundles`, `allowOther`. |
| `language` | string | no | `^[a-z]{2,3}(-[A-Za-z0-9]{1,8})?$`. Reads `<base>/<language>/jsonapi/…`. |
| `include` | string | no | Comma-separated dotted relationship paths, each `^[a-z0-9_]{1,128}(\.[a-z0-9_]{1,128}){0,4}$`, at most 2,048 characters in all. Sent as `include`. Anything else is `BAD_CONFIG`, before any request. |
| `auth` | `"none"` \| `"basic"` \| `"oauth"` | no, default `"none"` | `basic`: the core `basic_auth` module. `oauth`: client credentials through the contrib `simple_oauth` module. |
| `username` | string | with `basic` | 1 to 255 characters without control characters. |
| `password` | string, secret | with `basic` | |
| `credential` | credential | with `oauth` | An `oauth2-client` credential of the `generic` profile (section 2.8), token URL `<base>/oauth/token`. |

```json
{
  "kind": "drupal",
  "config": {
    "url": "https://cms.example.com",
    "bundle": "article",
    "include": "field_image,field_tags",
    "auth": "oauth",
    "credential": "drupal-migration"
  }
}
```

**No secrets over `http`.** With `auth` `basic` or `oauth`, an `http` base URL is `BAD_CONFIG` ("… needs an https
address") outside development, before any request. With `auth: "none"`, `http` is allowed.

**Auth.** `basic` sends `Authorization: Basic base64(username ":" password)`; `oauth` sends `Authorization: Bearer`
and `tokens.credential.get()`, asked before each request (a `simple_oauth` token lasts 300 s by default). Requests
send `Accept: application/vnd.api+json`.

**The Basic sign-in check.** A wrong Basic password is not refused (recorded): Drupal's `basic_auth` leaves the request
anonymous and answers `200`, and it counts each failure (by default 5 for a user in 6 hours, after which the right
password is ignored too). So with `auth: "basic"` the first request of a fetch is `GET <base>[/<language>]/jsonapi`,
before the check, and an answer without `meta.links.me`, which only a signed-in user gets, is `AUTH_FAILED`: "Drupal
did not sign in <username>: check the user name and password, that the account is active and not locked after failed
attempts, and that the Basic Auth module is on". Only the presence of `meta.links.me` is tested, not its `href`. The
picker applies the same test to the answer it reads. `oauth` needs none: a bad token is `401`.

**Hosts.** The URL goes through the core's guarded fetch (section 4.2), as for Strapi: public addresses only, private
ones in development; a refusal is `CONNECT_FAILED`, with the guard's message, before any request. No redirect is
followed: a `3xx` is `CONNECT_FAILED`, "<url> redirects to <target>: enter that URL instead", the target being the
`Location` resolved against the request and cut to the base URL a user would type (its origin and the path before
`/jsonapi`, without the language segment when `language` is set, or the origin alone), with no query or fragment,
through `quoteSafely`.

**Picker** (section 2.8).

| Field | Route | `after` | Items |
| --- | --- | --- | --- |
| `bundle` | `pro/drupal/bundles` | `url` | `GET <base>[/<language>]/jsonapi`, signed in as the source is: each key of `links` that starts with `<entityType>--`, the rest of it as `value` and `label`, in the answer's order. With `basic`, the sign-in check applies to this answer. Errors are the fetch's. |

**Reading.**

0. With `auth: "basic"`, the sign-in check above.
1. The check of section 4: `GET <base>[/<language>]/jsonapi/<entityType>/<bundle>?page[limit]=1&sort=-changed&fields[<entityType>--<bundle>]=changed`.
2. `GET <base>[/<language>]/jsonapi/<entityType>/<bundle>?page[limit]=50`, plus `include` when set, then each
   `links.next.href` as given until there is none. Pages hold at most 50 and may hold fewer, or none, when access
   removes items: only a missing `links.next` ends the fetch. A `links.next.href` whose origin differs from the base
   URL's is `CONNECT_FAILED`, naming its host, with no request to it.
3. **The derived `include`** (D64). Without a configured `include`, page 1 is first read without it, and the
   relationships are taken where any of its resources has, as the first identifier left after dropping the ids
   `virtual` and `missing`, one of `type` `file--file` or `taxonomy_term--*`, in the order of first appearance. When
   there are any, page 1 is requested again with them as `include` (joined with `,`), that answer's records are the ones
   written and its `links.next` is followed; the first answer's records are discarded. One extra request. Two limits,
   which the docs state: a file or term field that is empty on every page-1 item is not included, so its values are IDs
   (and it has no `_names`); and a media reference needs a nested path (`field_media.field_media_image`), which the
   derived `include` does not add. A configured `include` replaces the derived one whole.

**Published only.** A resource of the collection whose `status` attribute is `false` is not written. It adds no key and
no value anywhere in the output. An included `node`, `media`, `taxonomy_term` or `paragraph` resource with `status`
`false` is removed from every relationship that names it: no object, no name, no ID. `file--file` is left alone (its
`status` says permanent or temporary). The test reads each resource's own `status`, so no filter is sent, and the check
is **not** filtered: unpublishing any item moves the newest `changed` and is noticed at once. To remove from the target
what is later unpublished in Drupal, set Missing entries to Unpublish. An unpublished target that the sign-in cannot
read is not in `included`, so its status is unknown: its identifier stays, and the relationship is written as UUIDs.
Paragraphs are the exception, so that one hidden paragraph does not cost the text of the others: when at least one
paragraph of a relationship is in `included`, the value holds those that are (and are published), in order, and drops
the rest, `[]` or `null` when none is left (recorded, read anonymously). When none is in `included`, as without an
`include`, it is the UUIDs.

**Output keys.** `_id` (the resource `id`, a UUID that a node's translations share), `_type` (`node--article`),
`_locale` (`attributes.langcode`, or `null`), `_createdAt` (`created`), `_updatedAt` (`changed`), `_publishedAt`
(`null`: core keeps no publication time), `status`, then every other attribute, then every relationship. Attributes
whose name starts with `drupal_internal__`, and `langcode`, `created`, `changed` and `status`, are not repeated.
`_createdAt` and `_updatedAt` are written with `Z`, as JavaScript's `toISOString` does (Drupal gives
`2026-11-20T10:15:00+00:00`), `null` when absent (a term has no `created`). Attributes come in the order of first
appearance over the whole fetch, the first resource's first, and so do relationships. Every record has every key,
`null` where it lacks it. A derived key (`<field>_summary`, `<field>_names`) directly follows its field, and is a key
of every record when at least one record produces it. A field named like a metadata key or like a derived key gets
`_2`, or the next free suffix, with the real field names reserved first (section 3.3).

**Values.**

| JSON:API value | Output |
| --- | --- |
| A formatted text value: an object with a string `value` and a `format` key | `<field>`: `processed` (HTML the site's text format already filtered), else `value`; `<field>_summary`: `summary`, when the object has that key (`null` when it is not a string). A non-empty list of such objects gives a list of each |
| `path` (`{ alias, pid, langcode }`) | `path`: the base URL, then `/<language>` when `language` is set, then the alias; `null` when `alias` is `null` or empty. So the preset's `source_url` needs no expression |
| Any other attribute | as given |

A relationship's `data` is `null` (output `null`), one resource identifier (one output value) or a list (a list, `[]`
when empty). Identifiers whose `id` is `virtual` (a root term's `parent`, recorded) or `missing` are dropped first.
Unpublished included targets are dropped too ("Published only"). Then, by the targets' `type`, "included" meaning present in the `included` of any answer whose records are written:

| Targets | Output |
| --- | --- |
| `file--file`, all included | an attachment object each (below) |
| `media--*`, all included, each media item's own file included | the media item's file as an attachment, `alt` from the media's file relationship `meta`. The media item's own file is its first relationship other than `thumbnail` to a `file--file` |
| `paragraph--*`, at least one included | an object for each included one, in the relationship's order, the others dropped (below). Each is `_id`, `_type`, then every attribute but `drupal_internal__*`, then every relationship, by these same rules; no key union across objects, so a child map reads them (D63). |
| `taxonomy_term--*` or `node--*`, all included | `<field>`: the UUID or list; `<field>_names`: each term's `name` or node's `title`, in the same shape and order. A record whose list is empty has `[]` in `<field>_names`, and one whose targets are not all included has `null` |
| anything else, or not all included | the UUID or the list of UUIDs |

**Attachments** are `{ id, url, filename, type, size, width, height, alt, auth }`: `id` is `drupal:` + SHA-256 hex of
the base URL and the file's UUID, each followed by LF; `url` is `uri.url`, with the base URL's **origin** before it
when it starts with `/` (`uri.url` already holds a subdirectory's path); `filename`, `type` and `size` are `filename`,
`filemime` and `filesize`, `null` when absent; `width` and `height` come from the relationship's `meta` and are left
out when they are not numbers; `alt` is `meta.alt`, else `null`; `auth` is `"source"` only when `uri.value` starts with
`private://` and the source's `auth` is `oauth` (below), and is otherwise left out.

**No forged Flux attributes.** Every formatted text output, summaries included, and every other string value has forged
`data-flux-` attributes neutralised as section 3.3 says.

**Private files** (recorded on Drupal 11.5.1 with core `basic_auth` and `simple_oauth` 6.1.5, F15). `GET` of a private
file's `uri.url` (`/system/files/…`):

| File | Anonymous | Basic (an editor who reads it through JSON:API) | `simple_oauth` Bearer (the same user) |
| --- | --- | --- | --- |
| on a published article | `200` | `403` | `200` |
| on an unpublished article | `403` | `403` | `200` |

The private-file route ignores Basic, and sending it turns even a public `200` into a `403`. So `auth: "source"` is
written only with `oauth`, and `downloadHeaders` answers `null` for `basic`: with `basic` or `none`, a private file
downloads only where an anonymous visitor may read it, and fails otherwise. The docs say that private files need OAuth.

**`downloadHeaders`** (section 3.6). It answers `null` for any origin but the base URL's, and for `auth` `none` or
`basic`. With `oauth` it answers `{ "authorization": "Bearer <tokens.credential.get()>" }`; on `fresh: true`, the core's
one re-ask after a `401` (section 3.6), it calls `tokens.credential.invalidate()` first. It checks the licence first. The token joins the withheld
secrets, as the Basic value does.

**Change detection** (section 4). `state` is `{ url, entityType, bundle, language, include, auth, updated, fullAt }`:
`url` as configured, `language` and `include` as configured (`""` when unset, so a derived `include` is not stored),
`updated` the check's `data[0].attributes.changed` as Drupal writes it (`""` when `data` is empty). The check runs
on every fetch (after the sign-in check with `basic`); the fetch is unchanged, with no further request, when the whole `state` equals the previous one,
`fullAt` is less than 24 hours old and the run isn't forced. JSON:API gives no total, so deletions show at the 24-hour
full fetch. Drupal applies its published-status access to the sorted query (recorded), so an anonymous check gives the
newest published item.

**Errors.** Upstream text goes through `quoteSafely`, cut to 500 characters.

| Answer | Code and message |
| --- | --- |
| `401`, `403` | `AUTH_FAILED` |
| `basic`: an entry point without `meta.links.me` | `AUTH_FAILED`, as "The Basic sign-in check" says |
| `404` on the entry point | `NOT_FOUND`, "No JSON:API at <url>: enable the JSON:API module under Extend" |
| `404` on the collection | With `basic`, `NOT_FOUND` naming the entity type and bundle (the entry point already answered). Otherwise one more request, `GET <base>[/<language>]/jsonapi`. A `404` there too: `NOT_FOUND`, "No JSON:API at <url>: enable the JSON:API module under Extend". Otherwise `NOT_FOUND`, naming the entity type and bundle (Drupal's `404` page is the same for both). The same message answers the picker's `404` |
| `400` | `BAD_CONFIG`, with JSON:API's `errors[0].detail` (a bad `include` path) |
| `3xx` | `CONNECT_FAILED`, as "Hosts" says |
| `429`, `5xx` | As every Wave 7 API connector: wait `Retry-After` at most 3 times within the total, then `RATE_LIMITED`; one retry after 2 s, then `CONNECT_FAILED` |

**Mapping defaults.** The form's `format` is `"jsonl"`, and its `suggest` is
`{ "key": "_id", "referenceMatch": "key", "translationOf": "_id" }`.

**Preset.** `docs/shared/presets/drupal.json`, variant `nodes`, `requires` `status` and `path`, `sources: ["drupal"]`.
Its tags read `field_tags_names`, which the derived `include` gives; a configured `include` must name `field_tags` to
keep them. `wp_post_status` is `status ? 'publish' : 'draft'`.

**Tests.** `docs/shared/fixtures/connectors/drupal/`, recorded from the official `drupal:11` Docker image and trimmed.

### 2.25 HubSpot

Wave 7, train 7F (design appendix
`docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` §4.5). Kind `hubspot`. It reads HubSpot blog
posts, the published rows of one HubDB table, or the records of one CRM object type, and writes API records (section
3.3). `docs/shared/fixtures/connectors/hubspot/` pins the exact requests and bytes. Where this section differs from the
appendix, this section is the rule. The pages were read on 2026-12-29; `D` below is
`https://developers.hubspot.com/docs`.

Docs and articles say "publish", "sync" or "move your blog", never "replace HubSpot" (owner ruling; HubSpot Developer
Terms §4.B.5).

#### 2.25.1 API and auth

REST and JSON on `https://api.hubapi.com`, pinned, with the plain `fetch`. Only `GET`. All three modes use the v3
paths, which HubSpot files under "legacy" and still documents (D65).

| What | Request | Reference |
| --- | --- | --- |
| Blog posts | `GET /cms/v3/blogs/posts` | `D/api-reference/legacy/cms/blogs/posts/get-posts`, `…/posts/guide` |
| Blog authors | `GET /cms/v3/blogs/authors` | `D/api-reference/legacy/cms/blogs/authors/get-authors` |
| Blog tags | `GET /cms/v3/blogs/tags` | `D/api-reference/legacy/cms/blogs/tags/get-tags` |
| HubDB tables | `GET /cms/v3/hubdb/tables` | `D/api-reference/legacy/cms/hubdb/tables/get-tables` |
| One table, with its columns | `GET /cms/v3/hubdb/tables/{table}` | `D/api-reference/legacy/cms/hubdb/guide` |
| Published rows | `GET /cms/v3/hubdb/tables/{table}/rows` | `D/api-reference/legacy/cms/hubdb/rows/get-rows` |
| CRM records | `GET /crm/v3/objects/{objectType}` | `D/api-reference/legacy/crm/objects/objects/get-objects` |
| Custom object types | `GET /crm-object-schemas/v3/schemas` | `D/api-reference/legacy/crm/objects/schemas/get-schemas` |

- **Token.** A `token` secret: a service key (Development, Keys, Service keys) or a legacy private-app token, both sent
  as `Authorization: Bearer`. There is no OAuth.
- **Read scopes.** `cms.blogs.blog_posts.read` covers posts, authors and tags (the authors and tags references accept it
  or `cms.blogs.authors.read` / `cms.blogs.tags.read`); HubDB rows `hubdb.rows.read`, tables `hubdb.tables.read`. The
  older `hubdb` scope also reads both but allows writing too, so don't grant it. CRM records, by object type: `products`
  needs `crm.objects.products.read` (the list reference also accepts `e-commerce`), `companies`
  `crm.objects.companies.read`, and every custom object type `crm.objects.custom.read` (there is no scope per custom
  type); contacts, typed by hand, `crm.objects.contacts.read`. The list of custom object types needs
  `crm.schemas.custom.read`.
- **Public HubDB table.** In `hubdb` mode a table "allowed for public access" is read without a token, with `portalId`
  (the HubSpot account ID) as a query parameter on the table and every rows page (`D/api-reference/legacy/cms/hubdb/guide`).
  No `Authorization` header is sent then. With a token, the token is sent and `portalId` isn't.
- **Tiers** (the references' `x-hubspot-product-tier-requirements`): the blog needs Content Hub Starter or higher,
  HubDB Professional or higher, custom objects Enterprise.

#### 2.25.2 Configuration

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `mode` | `"blog"` \| `"hubdb"` \| `"crm"` | no, default `"blog"` | A static choice. |
| `table` | string | with `hubdb` | A table ID or name, `^[A-Za-z0-9_-]{1,128}$`. A choice from `pro/hubspot/tables`, `allowOther`. |
| `portalId` | string | `hubdb` without a token | `^[0-9]{1,20}$`. |
| `objectType` | string | with `crm` | `products`, `companies`, or a custom object type ID (`^[0-9]+-[0-9]+$`) or name (`^[A-Za-z][A-Za-z0-9_]{0,99}$`: the schemas guide allows letters, numbers and underscores). A choice from `pro/hubspot/object-types`, `allowOther`. |
| `properties` | string | no | `crm` only: comma-separated property names, each `^[A-Za-z0-9_]{1,100}$`, at most 100. |
| `token` | string, secret | `blog`, `crm`: yes; `hubdb`: unless `portalId` | |

`properties` is split on `,`, each name trimmed, empty names dropped and a repeated name kept once; absent or empty
means HubSpot's default properties. A missing token where one is needed is `BAD_CONFIG`, before any request.

Contacts aren't offered as an object type: they are personal data with no place on a public site. They can still be
typed, and the docs warn.

```json
{
  "kind": "hubspot",
  "config": {
    "mode": "crm",
    "objectType": "companies",
    "properties": "name,domain,city",
    "credentials": { "token": "hubspot-service-key" }
  }
}
```

#### 2.25.3 Requests and paging

Queries, in full (the order of parameters doesn't matter):

| Request | Query |
| --- | --- |
| Authors | `limit=100` |
| Tags | `limit=100` |
| Posts | `limit=20`, `state=PUBLISHED`, `archived=false` |
| Blog check | `limit=1`, `state=PUBLISHED`, `archived=false`, `updatedAfter=<updated>` |
| Table, rows | none, or `portalId` without a token |
| CRM records | `limit=10`, `archived=false`, and `properties=<names joined with ",">` when configured |
| Tables (picker), custom object types (picker) | none |

A further page adds `after=<paging.next.after>` to the same query. The cursor is sent as HubSpot gave it, encoded like
any value (the posts guide's example is `Mg%3D%3D`, which goes out as `after=Mg%253D%253D`). `paging.next.link` is
never followed. Paging ends at an answer without `paging.next.after`.

**Page sizes.** Only documented values are sent, never a guessed maximum (owner ruling on spike S2): posts `limit=20`,
authors and tags `limit=100`, CRM records `limit=10`, each the reference's documented default, and **no `limit`** for
HubDB rows or the tables list, whose references state neither a default nor a maximum. No reference states a maximum.
The authors guide also shows an `offset` parameter; the reference lists `after` and `limit`, and the connector follows
the reference.

**Order.** `blog`: every authors page, every tags page, then every posts page (before them the check, when one runs,
section 2.25.7). `hubdb`: the table, then every rows page. `crm`: every records page.

**Pacing.** Requests are at least 100 ms apart (`HUBSPOT_MIN_GAP_MS = 100`), which stays under both the burst limit and
the 10-a-second limit of public HubDB reads.

#### 2.25.4 Output

Every record has every key below, in this order. A value HubSpot leaves out is `null`. Times are written as HubSpot
gives them (ISO 8601 with `Z`); an empty string there is `null`.

**Protected posts are left out.** A post with a non-empty `password`, or with `publicAccessRulesEnabled` `true`
(members only), has no record: `state=PUBLISHED` doesn't filter them, and importing one would publish it openly. A
password is never written or logged. A post protected after it was imported leaves the output like a deleted one, so
the "Missing entries" setting applies, and the default leaves the entry, still public, on the site; the docs say so.

**Blog** (one record per published post that isn't protected, in the posts list's order):

| Key | Value |
| --- | --- |
| `_id` | the post's `id` |
| `_type` | `"blog-post"` |
| `_locale` | `language`, or `null` when empty |
| `_createdAt`, `_updatedAt` | `created`, `updated` (the reference's schema); else `createdAt`, `updatedAt` (the names in the guide's example) |
| `_publishedAt` | `publishDate` |
| `name`, `slug`, `url` | as given |
| `postBody`, `postSummary` | HTML, with `data-flux-*` attribute names neutralised (below) |
| `featuredImage` | `{ "id", "url", "alt" }`, or `null` when `featuredImage` is empty or `useFeaturedImage` is `false`. `id` is `hubspot:` and the SHA-256 hex of the URL; `alt` is `featuredImageAltText`, or `null` when empty |
| `metaDescription`, `htmlTitle` | as given |
| `blogAuthorId` | as given, or `null` when empty |
| `author`, `authorSlug` | that author's `fullName` and `slug`, or `null` when the authors list has no such ID |
| `tagIds` | as given (numbers), or `[]` |
| `tags` | the tags' `name`s in `tagIds` order, matched by ID as text; an ID the tags list doesn't have is left out |
| `translatedFromId` | the primary post's ID as a string, or `null` when empty or `0` |

No author e-mail is written, and `authorName` isn't: HubSpot says it names whoever last published the post, not its
author. Posts that use drag-and-drop layouts may hold content outside `postBody` (not confirmed either way); only
`postBody` is read. Every blog of the account is in the one source (the posts reference documents no blog filter).

**HubDB** (one record per published row):

| Key | Value |
| --- | --- |
| `_id` | the row's `id` |
| `_type`, `_locale`, `_publishedAt` | `"hubdb-row"`, `null`, `null` |
| `_createdAt`, `_updatedAt` | `createdAt`, `updatedAt` |
| `path`, `name` | as given |
| each column's `name` | the row's `values.<name>`, converted by the column's `type`, in the table's column order; a column with `deleted: true` is left out |

A column named like an earlier key of the record (`name`, `path`) gets `_2` added, as repeated headers do, or the next
free suffix. Columns and CRM properties are named in order, so a later name never changes an earlier one's key
(section 3.3).

The column `type` enum (the v3 tables reference) is `BOOLEAN`, `CODE`, `COMPOSITE`, `CTA`, `CURRENCY`, `DATE`,
`DATETIME`, `EMBED`, `FILE`, `FOREIGN_ID`, `HUBSPOT_VIDEO`, `IMAGE`, `JSON`, `LOCATION`, `MULTISELECT`, `NULL`,
`NUMBER`, `RICHTEXT`, `SELECT`, `TEXT`, `URL`, `VIDEO`:

| Type | Value written |
| --- | --- |
| `RICHTEXT` | the HTML string, with `data-flux-*` attribute names neutralised |
| `BOOLEAN` | `1` is `true`, `0` is `false` ("Use `0` for unchecked and `1` for checked") |
| `DATE` | `YYYY-MM-DD`, the UTC date of the number ("a millisecond timestamp set to midnight UTC") |
| `DATETIME` | the number of milliseconds as ISO 8601 with milliseconds and `Z` |
| `IMAGE` | a value with a `url` string: `{ "id", "url", "alt": null }` (`id` as above; no alt text is documented) |
| `FILE` | a value with a `url` string: `{ "id", "url" }` |
| `FOREIGN_ID` | the list of the items' `id`s, as strings |
| `SELECT` | the option's `name` |
| `MULTISELECT` | the list of the options' `name`s |
| every other | as given |

A value that hasn't the shape its row above needs is written as given, and a missing one is `null`.

The value shapes are the HubDB guide's, and most come from its examples of writing a row. **Unconfirmed:** the guide
shows no `FILE` value, so its `url` key is assumed to be `IMAGE`'s; and no reference shows a rows response with these
values. The article capture re-records them.

**CRM** (one record per object): `_id` (`id`), `_type` (the configured `objectType`), `_locale` `null`, `_createdAt`
(`createdAt`), `_updatedAt` (`updatedAt`), `_publishedAt` `null`, then the `properties` by name, each value as HubSpot
gives it. With `properties` configured: exactly those, in that order, whatever else HubSpot adds. Without: the first
record's property names in its order, then any a later record adds, as they first appear.

**HTML** (`postBody`, `postSummary`, `RICHTEXT`): `data-flux-*` attribute names are neutralised, as in every other
string value, by the rule of section 3.3 ("No forged Flux attributes"), which
`docs/shared/fixtures/connectors/html-attributes.json` pins. Images in the HTML stay plain URLs.

#### 2.25.5 Errors

| Answer | Code and message |
| --- | --- |
| `401` | `AUTH_FAILED`, with HubSpot's `message`. |
| `403` | `AUTH_FAILED`, with HubSpot's `message` (which names the missing scope when HubSpot does), and in `blog` and `hubdb` mode (the tables picker included) "The blog API needs Content Hub Starter or higher; HubDB, Professional or higher"; in `crm` mode, for a custom object type only (an ID that starts with a digit but not with `0-`, or a name that is no standard object's), "Custom objects need Enterprise". |
| `404` | `NOT_FOUND`, naming the table or object type, with HubSpot's `message`. |
| `429` with `policyName` `"DAILY"` | `RATE_LIMITED` at once: "HubSpot's daily API limit for this account is used up". |
| any other `429` | Wait `Retry-After` (at most 60 s), or 10 s without one, at most 3 times a fetch while the total allows, then `RATE_LIMITED` with HubSpot's `message`. |
| `5xx` | Retried once after 2 s, then `CONNECT_FAILED`. |

Quoted text goes through `quoteSafely`, cut to 500 characters.

#### 2.25.6 Limits

15 s per request, 120 s per fetch, the site's size limit (section 5).

**Rate limits** (`D/developer-tooling/platform/usage-guidelines`). Private apps and service keys: 100 requests per 10 s
per app on Free and Starter, 190 on Professional and Enterprise, and a daily limit shared by the account (250,000,
625,000 and 1,000,000). A `429`'s body names the limit in `policyName`; the page's example of the daily limit is
`"DAILY"`, and its name for the burst limit `TEN_SECONDLY_ROLLING`. Public HubDB reads without a token: "limited to 10
requests per second" (`D/api-reference/legacy/cms/hubdb/guide`). The 10 s wait is the burst window.

#### 2.25.7 Change detection

- **`blog`.** `state` is `{ "mode": "blog", "updated", "fullAt" }`. A full fetch is due with no previous fetch, with
  `force`, when `previous.state` isn't that shape, or 24 hours or more after `fullAt`. Otherwise the check asks for one
  post updated after `updated`: none means unchanged, with the same state and no other request; one means a full fetch.
  After a full fetch `updated` is the latest update time among every post read, protected ones included, so a
  skipped post doesn't make every check report a change (`null` when no post has one, and then the next fetch has no
  check) and `fullAt` is the fetch's start. Deleted or unpublished posts, and renamed authors and
  tags, wait for the next full fetch. **Unconfirmed:** whether HubSpot moves `updated` when a scheduled post goes
  live; if it doesn't, the post waits for the next full fetch, at most 24 hours (checked at the article capture).
- **`hubdb`, `crm`.** No check: every fetch reads everything, and the output's SHA-256 decides. `state` is
  `{ "mode": "hubdb", "table", "properties": "" }` or `{ "mode": "crm", "objectType", "properties" }`, with
  `properties` as normalised (section 2.25.2), `""` when none.

#### 2.25.8 Pickers, form and preset

- `pro/hubspot/tables`: every page of the tables list. `value` is the table's `name` (which HubSpot never changes),
  `label` its `label`, or the name when empty. The `table` field waits for the token or the portal ID. Without a token
  the picker makes no request: it answers no items, with the notice "Type the table's name or ID".
- `pro/hubspot/object-types`: `products` ("Products"), `companies` ("Companies"), then each custom schema in HubSpot's
  order, `value` its `objectTypeId`, `label` `labels.plural`, or the `name`. A `403` (no scope, or no Enterprise) gives
  the two standard types with the notice "This token can't list custom objects. Type the object type ID or name."
- **Another mode.** When the form's `mode` is one that doesn't use a picker, that picker makes no request and answers
  no items with a notice ("Only used to read a HubDB table." or "Only used to read CRM records.").
- **Form.** `suggest`: `{ "key": "_id", "referenceMatch": "key", "html": ["postBody", "postSummary"], "translationOf":
  "translatedFromId" }`. A translated post's `translatedFromId` is its primary post's ID; the EmDash Map step proposes
  it only when the sample has the key.
- **Preset.** `docs/shared/presets/hubspot.json`, with `sources` `["hubspot"]` and the variant `blog-posts` (`requires`
  `postBody`, `blogAuthorId`). HubDB and CRM have no preset. HubSpot's `slug` is the post's whole path
  (`blog/post-1`); the connector writes it as given, and the preset takes its last segment.

### 2.26 Oracle

Oracle Database through `oracledb` on npm in **Thin mode** (pure JavaScript, its default; "Apache-2.0 OR UPL-1.0"; no
Oracle Instant Client). It runs direct on EmDash on Node, and through Flux Relay on EmDash on Workers and on WordPress:
PHP's `oci8` left PHP's bundle in 8.4 and needs Instant Client. The package joins `@fluximporter/connectors`' Node
entry, EmDash Pro's runtime `dependencies` and Relay, never the Node-free `./api` entry, and the engine imports it
inside `open()`, so a site that never uses Oracle never loads it. The version pinned is the newest release at least 14
days old on the day it is pinned.

node-oracledb's Thin/Thick appendix (<https://node-oracledb.readthedocs.io/en/latest/user_guide/appendix_a.html>) says
Thin mode "Connects directly to database version 12.1 and later", and "Node-oracledb Thin mode does not support
connections using Oracle Database native network encryption or checksumming." Both are limits of this kind, which the
docs state (D67).

| Field | Type | Required | Default |
| --- | --- | --- | --- |
| `kind` | `"oracle"` | yes | |
| `host` | string | yes | |
| `port` | integer | no | `2484` when `encrypt` is `true`, `1521` when it is `false` |
| `database` | string | yes | |
| `user` | string | yes | |
| `password` | string, secret | yes | |
| `encrypt` | boolean | no | `true` |
| `query` | string | yes | |
| `pageSize` | integer | no | `1000` |
| `watermark` | string | no | none |

- `database` is the **service name** (the form labels it "Service name"), matching `^[A-Za-z0-9_.$#-]{1,128}$`.
- `host` is a host name or an IP address, matching `^[A-Za-z0-9_.:-]{1,253}$` (an IPv6 address is bracketed in the
  connect string). The engine builds the connect string `tcps://host:port/database` or `tcp://host:port/database` from
  these fields, and node-oracledb reads settings from such a string's `?` parameters, certificate checks included, so
  anything else is `BAD_CONFIG`.
- `encrypt: true` is TCPS (TLS). Oracle's TCPS isn't negotiated in-band like the other SQL kinds' TLS: it is a separate
  listener, by convention on port 2484. `false` is plain TCP: the login exchange is Oracle's own, but the rows travel
  in clear text, and the admin says so as for the other kinds.
- `query` is 1 to 65,536 characters, run as written, and must return exactly one result set. A query that, with
  trailing whitespace removed, ends in `;` is refused before any connection with `BAD_CONFIG`, "Remove the semicolon at
  the end of the query." (Oracle Database 23 accepts one, older versions don't, and the watermark check can't wrap one.)
- `pageSize` and `watermark` are as for SQL Server (section 2.4).
- The only secret is `password`.

**TLS.** The certificate's chain must lead to a CA that Node.js trusts, and must name `host`. There is no `ca` field and
no `trustServerCertificate` (D68). A private or self-signed CA is added to the process that connects (EmDash on Node,
or Relay) with Node.js's `NODE_EXTRA_CA_CERTS` environment variable, set before it starts; the docs say so, and that:

- the variable names a PEM file, so for Relay the file is mounted into its container read-only and the variable set on
  the container, for example `-v /etc/flux/oracle-ca.pem:/certs/oracle-ca.pem:ro -e
  NODE_EXTRA_CA_CERTS=/certs/oracle-ca.pem` on `docker run`;
- it adds the CA for **every** outbound TLS connection of that process, not for this source alone;
- an EmDash host that can't set its process's environment reaches a server with a private CA through Relay. On Workers
  and WordPress the Oracle TLS session ends in Relay, so the file and the variable go on Relay, and the site only has
  to trust Relay's HTTPS.

What the contract task found with node-oracledb 26.1.0 against Oracle Database Free:

- Without a wallet, Thin checks the server's certificate against Node.js's trusted CAs, `NODE_EXTRA_CA_CERTS` included.
- `walletContent` takes PEM text, but Thin passes it to Node.js as the certificate, the **private key** and the CA list
  at once, so CA certificates alone fail with `NJS-505`; and it would replace the trusted CAs, not add to them. So there
  is no way to offer `ca`.
- Thin does have switches that weaken the check (`sslServerDNMatch`, `sslAllowWeakDNMatch`, `useEzTLS`), all left at
  their defaults.

A connection that, with `encrypt` on, was refused (`NJS-503`), timed out (`NJS-510`) or was closed before the TLS
handshake finished (`NJS-506` whose cause doesn't mention a certificate) adds the hint: "Oracle serves TLS on its own
listener (often port 2484): check the port, or turn encryption off if the server has no TLS listener."

**Session.** After the login (`connectTimeout: 15`), on one connection, with `callTimeout` set to the time left:

1. `ALTER SESSION SET TIME_ZONE = 'UTC'`.
2. `SELECT TO_CHAR(SYS_EXTRACT_UTC(SYSTIMESTAMP), 'YYYY-MM-DD"T"HH24:MI:SS.FF6"Z"', 'NLS_CALENDAR=GREGORIAN') FROM DUAL`: the watermark check's
   `before` (section 4), the server's clock as text. It is read **before** the snapshot, so it is at or before the moment the query's rows are fixed.
3. `SET TRANSACTION READ ONLY`, so the watermark check and the query read the same data. Oracle's SET TRANSACTION
   reference (<https://docs.oracle.com/en/database/oracle/oracle-database/23/sqlrf/SET-TRANSACTION.html>): read-only
   transactions' queries "see only changes that were committed before the transaction began", and the statement "must
   be the first statement in your transaction". Oracle Database Free accepts it straight after step 2's query, so no
   `COMMIT` comes between them.
4. The watermark check, when `watermark` is set (section 4). It has no table alias `AS`: Oracle refuses one
   (`ORA-03048`; SELECT reference,
   <https://docs.oracle.com/en/database/oracle/oracle-database/23/sqlrf/SELECT.html>).
5. The query, as a result set read `pageSize` rows at a time (`getRows`), with a fetch type handler (section 3.2). A
   statement without a result set is `QUERY_FAILED`, "The query returned no result set."
6. `ROLLBACK`, then close.

**Column names** are Oracle's: it upper-cases unquoted names, so `SELECT sku FROM products` gives the key `SKU`. The
docs show `SELECT sku AS "sku"`, and `watermark` names the column as the output does.

**Limits the docs state:**

- Oracle Database 12.1 or later; TCPS or clear TCP; no native network encryption.
- `callTimeout` limits each round trip on the client only: Oracle has no per-session statement limit like MySQL's
  `max_execution_time`.
- A `DATE` or `TIMESTAMP` has no zone, and node-oracledb hands it over as a JavaScript `Date` built in the process's
  local time, which the connector reads back with the local getters. Two driver faults follow, and the connector can
  detect neither, as the wrong value looks like any other:
  - in a zone with daylight saving time, a wall-clock time that the zone skips reads an hour later. Running EmDash or
    Relay with `TZ=UTC` prevents this, and the docs say to;
  - a year from 0001 to 0099 reads as 1901 to 1999, **whatever `TZ` is**: an ERP's "no date" value `0001-01-01` is
    imported as `1901-01-01` without any error. A column that can hold years before 100 must be selected as text, for
    example `TO_CHAR(valid_from, 'YYYY-MM-DD"T"HH24:MI:SS') AS "valid_from"`.
- A `TIMESTAMP WITH LOCAL TIME ZONE` on a database whose time zone is a region name, not an offset, is refused by the
  driver (`QUERY_FAILED` with its message).
- The read-only transaction is defence in depth: Oracle commits before and after a DDL statement. The docs recommend a
  user with `SELECT` only.

### 2.27 Google Drive

Downloads one file from Google Drive, or the newest file matching a glob in a Drive folder, byte for byte, with the
rules of the file connectors (section 3.1). It reads files with their own bytes (CSV, XLSX, JSON, XML), not Google's
own documents.

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"google-drive"` | yes | |
| `file` | string | one of the two | A file ID (`^[A-Za-z0-9_-]{1,256}$`), or a URL containing `/file/d/<id>`, from which the ID is kept. |
| `folder` | string | one of the two | A folder ID (the same pattern), or a URL containing `/folders/<id>`. |
| `pattern` | string | no, default `*` | A glob (section 3.1) matched against the names of the folder's files. Only with `folder`. |
| `serviceAccountKey` | string, secret | yes | A Google service account key, as for Sheets (section 2.6). |

Exactly one of `file` and `folder` is set. Anything else, and an ID that doesn't match, is `BAD_CONFIG` before any
request.

```json
{
  "kind": "google-drive",
  "config": {
    "folder": "1FluxFixtureFolder_exports",
    "pattern": "stock-*.csv",
    "credentials": { "serviceAccountKey": "drive-reader-key" }
  }
}
```

**Auth.** A service account only: there is no API key, no Google sign-in and no Picker, so no token reaches the
browser. The user shares the file or folder with the service account's e-mail address, or adds it as a member of the
shared drive. Key rules, the JWT and the token cache are section 2.6's, with the scope
`https://www.googleapis.com/auth/drive.readonly`. Every Drive request sends `Authorization: Bearer <token>`. After a
`401` the connector forgets that token, gets a new one and repeats the request once; a second `401` is `AUTH_FAILED`.

**Finding the file** (<https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list>,
<https://developers.google.com/workspace/drive/api/reference/rest/v3/files>):

- A `file`: `GET https://www.googleapis.com/drive/v3/files/<id>` with
  `fields=id,name,mimeType,size,modifiedTime,md5Checksum,version` and `supportsAllDrives=true`.
- A `folder`: `GET https://www.googleapis.com/drive/v3/files` with `q='<folder>' in parents and trashed = false`,
  `fields=nextPageToken,files(id,name,mimeType,size,modifiedTime,md5Checksum,version)`, `pageSize=1000`,
  `supportsAllDrives=true` and `includeItemsFromAllDrives=true`, then again with `pageToken=<nextPageToken>` while
  there is one. At most 100 pages, past which it is `TOO_LARGE`. The ID matched its pattern, so it holds no quote.
- `size` and `version` are strings holding integers (`int64`), and `modifiedTime` an RFC 3339 time. `version` ("A
  monotonically increasing version number for the file") only guards a resumed download (below); the state's `etag`
  is `md5Checksum`. It moves with every change on the server, unseen ones included, so a share or a rename during a
  download restarts it too.
- A file whose `mimeType` starts with `application/vnd.google-apps.` never matches a glob, and neither does one whose
  name isn't a plain file name (it holds `/` or a control character). Named by `file`, a Google type is `BAD_CONFIG`:
  `application/vnd.google-apps.spreadsheet` "This is a Google Sheets file: use the Google Sheets source",
  `application/vnd.google-apps.shortcut` "This is a Drive shortcut: give the file it points to", any other
  "This is a Google Docs file, which can't be imported". Drive's export of them is limited to 10 MB, and Sheets has
  its own source.
- The newest match is taken as section 3.1 says. No match is `NOT_FOUND`, naming the folder ID and the pattern.

**Download** (<https://developers.google.com/workspace/drive/api/guides/manage-downloads>):
`GET https://www.googleapis.com/drive/v3/files/<id>?alt=media&supportsAllDrives=true` with the token. Google's page
doesn't say whether this answers directly or redirects (its `curl` sample follows redirects), so both are normal:

- a `2xx` is the file;
- a `3xx` with a `Location` (resolved against the request's URL): the connector fetches it once through the core's
  guarded fetch **without** the `Authorization` header. That answer's `2xx` is the file. A second `3xx` is
  `CONNECT_FAILED`, naming only its target's scheme, host and any port; so is a `3xx` without a `Location`, a guard
  refusal, and any other answer from the target once the common rules for `429` and `5xx` are done. The target never
  invalidates the token.

A redirect anywhere else is `CONNECT_FAILED`. The listed size is checked against whichever answer is the file (D69).

**Hosts.** `www.googleapis.com` and `oauth2.googleapis.com`, pinned, with the plain `fetch`. A redirect target only
through the core's guard (D15). Its URL may carry a signature, so a message about the redirect names only the scheme,
host and any port, and no log holds its path or query.

**Folder picker** (section 2.8). `folder` is a choice field from `pro/google-drive/folders` with `allowOther: true`, so
a URL or an ID can be typed and edited. The route (WordPress adds `flux-importer-pro/v1/`), after `serviceAccountKey`,
makes `files.list` with `q=mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
`fields=nextPageToken,files(id,name)`, `pageSize=1000` and the two shared-drive parameters, at most 1,000 folders.
Each item's value is the folder ID and its label the name.

**Errors.** As "Drive errors" below, and:

| Answer | Code and message |
| --- | --- |
| `403` with reason `userRateLimitExceeded` or `rateLimitExceeded` | Treated as a `429` (<https://developers.google.com/workspace/drive/api/guides/handle-errors>). Without a `Retry-After` it waits 2 s: our choice, in place of the exponential backoff Google suggests, with no more than the 3 retries of the common rule. |
| `403` with reason `dailyLimitExceeded` | `RATE_LIMITED` at once, quoting Google: no wait within a fetch helps. |
| `403` with reason `accessNotConfigured` or `SERVICE_DISABLED` | `BAD_CONFIG`: "Enable the Google Drive API in the Google Cloud project of this key". |
| `403` with reason `insufficientFilePermissions` | `AUTH_FAILED`: "Share the file or folder with <client_email>", with Google's message. |
| Any other `403` | `AUTH_FAILED`: "Google Drive refused the request", with Google's message. |
| `404` | `NOT_FOUND`: not there, or not shared with <client_email>. |
| Token endpoint errors | As section 2.6. |

A `403`'s reason is read where section 2.6 reads it: `reason` of the `error.details[]` item whose `@type` is
`type.googleapis.com/google.rpc.ErrorInfo` (`SERVICE_DISABLED`), or the legacy `error.errors[].reason` (the others).

**Drive errors** (all three drives). A `429` waits `Retry-After` (at most 60 s; 2 s without one), at most 3 times a
fetch while the total allows, then `RATE_LIMITED`. A `5xx` is retried once after 2 s, then `CONNECT_FAILED`. Any other
answer a section doesn't name is `CONNECT_FAILED` naming the host and the status. A download whose `Content-Length`
differs from the listed size, or whose body ends at another length, is `CONNECT_FAILED`: "the file changed since it
was listed". An answer with a `Content-Encoding` other than `identity` is the exception: its body is decoded as it
arrives, so its `Content-Length` is ignored and only the decoded bytes are counted. Upstream text goes through
`quoteSafely`, cut to 500 characters.

**Resuming a download** (all three drives, WordPress only: EmDash downloads in one fetch). WordPress downloads in
resumable steps, as S3 does (section 2.9): a step that ends mid-file keeps what it wrote.

- At the first step it records the file's version, from the listing or metadata that chose it: Drive's `version` (its
  `modifiedTime` when there is no `version`), Dropbox's `rev`, OneDrive's `eTag`.
- Each later step first reads that file again, without listing: Drive's metadata request by ID, Dropbox's
  `get_metadata` with `{ "path": <path_lower> }`, OneDrive's item by ID (which also gives a fresh download URL). A file
  that is gone is `NOT_FOUND`.
- With the same version it asks for the rest with `Range: bytes=<written>-`, on the request that returns the bytes:
  Drive's `files.get` and its redirect target, Dropbox's download, OneDrive's download URL. A `200` restarts the file
  from 0 with that answer. A `206` whose `Content-Range` is `bytes <written>-<size - 1>/<size>` is appended, its
  `Content-Length`, when present, being `size - written`; any other `206` is `CONNECT_FAILED`. So is a `206` with a
  `Content-Encoding` other than `identity`: its range counts the encoded bytes, which can't be appended.
- With another version it drops what it wrote and downloads from 0, without `Range`, with the size just read (refused
  with `TOO_LARGE` when over the limit), and records that file's state. A second change is `CONNECT_FAILED`: "the file
  changed again during the download". Bytes written under one version are never joined to another's.

**Tests.** `docs/shared/fixtures/connectors/google-drive/`.

### 2.28 Dropbox

Downloads one file from Dropbox, or the newest file matching a glob in a folder, byte for byte (section 3.1).

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"dropbox"` | yes | |
| `path` | string | yes | 1 to 1,024 characters starting with `/`, not ending with `/` or white space: a file path, or a folder path with a glob in its last segment (section 3.1). |
| `credential` | `credential` field (section 2.8), kinds `["oauth2-code"]`, profile `generic` | yes | A Dropbox sign-in (section 10). |

```json
{
  "kind": "dropbox",
  "config": {
    "path": "/Exports/stock-*.csv",
    "credentials": { "credential": "dropbox-sign-in" }
  }
}
```

**Auth** (<https://docs.dropboxapi.com/dropbox-api/docs/oauth>). The user registers their own Dropbox app and enters:

| Credential field | Value |
| --- | --- |
| Authorise URL | `https://www.dropbox.com/oauth2/authorize?token_access_type=offline` (for a refresh token; the core appends its parameters with `&`, section 10.9) |
| Token URL | `https://api.dropboxapi.com/oauth2/token` |
| Scope | `files.metadata.read files.content.read` |

PKCE is always sent. "App folder" access is the least privilege (paths are then relative to the app's folder); "Full
Dropbox" reaches an existing shared folder. Team spaces (`Dropbox-API-Path-Root`) are out of scope. After a `401` the
connector calls `invalidate()` once and repeats the request; a second `401` is `AUTH_FAILED`. A `401` for a missing
scope is the exception ("Errors" below).

**Naming folders.** Dropbox's rule for paths
(<https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/request-response-formats>; the `list_folder`
reference itself doesn't say how to name the top folder):

> Paths are relative to an application's root (either an app folder or the root of a user's Dropbox, depending on the
> app's access type). The empty string (`""`) represents the root folder. All other paths must start with a slash
> (e.g. `"/hello/world.txt"`). Paths may not end with a slash or whitespace.

So `/stock-*.csv` lists `""`, never `"/"`.

**Finding the file.** Both are `POST` to `https://api.dropboxapi.com` with `Content-Type: application/json`
(<https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/list-folder>):

- A path without glob characters: `/2/files/get_metadata` with `{ "path": <path> }`. A `.tag` other than `file` is
  `NOT_FOUND`.
- A glob: `/2/files/list_folder` with `{ "path": <folder>, "recursive": false, "include_deleted": false }`, then
  `/2/files/list_folder/continue` with `{ "cursor" }` (the latest answer's) while `has_more`, a page with no entries
  included. At most 100 pages, past which it is `TOO_LARGE`. An entry is a file when its `.tag` is `file` and
  `is_downloadable` isn't `false`. The glob matches its `name`, case-sensitively.
- A file entry gives `name`, `path_lower`, `size`, `server_modified` and `rev`. `server_modified` is used, not
  `client_modified`, which the uploading computer sets.
- No match is `NOT_FOUND`, naming the folder and the pattern.

**Download** (<https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/download>):
`POST https://content.dropboxapi.com/2/files/download` with the token, no body, and
`Dropbox-API-Arg: {"path":"<path_lower>"}`. Dropbox: "Non-ASCII characters and 0x7F must use JSON \uXXXX escape
sequences to be HTTP-header-safe." So the value is JSON without spaces in which every character above U+007E is
`\uXXXX` with four lower-case hex digits, a character outside the basic plane as its surrogate pair, and `/` isn't
escaped. Both platforms send the same bytes.

**Hosts.** `api.dropboxapi.com` and `content.dropboxapi.com`, pinned. Token requests are the core's (section 10.5).

**Folder picker.** `path` is a choice field from `pro/dropbox/folders` with `allowOther: true`, so the value can be
typed and edited. The route, after `credential`, lists the folders directly in the top folder (`list_folder` of `""`,
following `continue`), at most 1,000. Each item's label is the folder's name and its value `<path_display>/*`, a path
the user can narrow (`/Exports/*.csv`). A folder whose name holds `[`, `*` or `?` can't be used: section 3.1 reads those
characters as a glob and allows one in the last segment only, with no escape in a folder name. The value as picked is
`BAD_CONFIG`, and editing it can't fix that: rename the folder.

**Errors.** As "Drive errors" (section 2.27), and Dropbox's error format
(<https://docs.dropboxapi.com/dropbox-api/docs/error-handling>):

| Answer | Code and message |
| --- | --- |
| `401` whose `error_summary` starts `missing_scope` | `AUTH_FAILED`, with no `invalidate()` and no retry: "Tick files.metadata.read and files.content.read in the Dropbox app console, then sign in again". A new token would lack the scope too. |
| `403` | `AUTH_FAILED`: "This Dropbox account or team can't use this", quoting `error_summary`. |
| `409` whose `error_summary` starts `path/not_found` | `NOT_FOUND`, naming the path or folder. |
| Any other `409` | `BAD_CONFIG`, quoting `error_summary`. |

**Tests.** `docs/shared/fixtures/connectors/dropbox/`.

### 2.29 OneDrive

Downloads one file from OneDrive or a SharePoint document library, or the newest file matching a glob in a folder,
byte for byte (section 3.1), through Microsoft Graph.

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `kind` | `"onedrive"` | yes | |
| `drive` | string | with `oauth2-client` | `me` (default) or a drive ID (`^[A-Za-z0-9!_-]{1,128}$`). `me` only with `oauth2-code`, else `BAD_CONFIG` before any request: "Set drive to a drive ID: an app-only credential has no drive of its own". |
| `path` | string | yes | 1 to 1,024 characters starting with `/`: a file path, or a folder path with a glob in its last segment (section 3.1). An empty segment, `.` or `..` is `BAD_CONFIG`. |
| `credential` | `credential` field (section 2.8), kinds `["oauth2-code", "oauth2-client"]`, profile `generic` | yes | The connector reads the token source's `kind`. |

```json
{
  "kind": "onedrive",
  "config": {
    "drive": "me",
    "path": "/Exports/stock-*.csv",
    "credentials": { "credential": "microsoft-sign-in" }
  }
}
```

No drive picker is offered: the docs show where to find a drive ID.

**Auth.** The user registers their own app in Microsoft Entra and enters one of:

| Kind | Authorise URL | Token URL | Scope |
| --- | --- | --- | --- |
| `oauth2-code` (a person signs in) | `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/authorize` | `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token` | `offline_access Files.Read` |
| `oauth2-client` (app-only, unattended) | | `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token` | `https://graph.microsoft.com/.default` |

`<tenant>` is a tenant ID, or for `oauth2-code` also `common`, or `consumers` for personal accounts. After a `401` the
connector calls `invalidate()` once and repeats the request; a second `401` is `AUTH_FAILED`.

**Tenant administrator consent.** In a work or school tenant, some permissions can't be granted by the person signing
in:

- `Files.Read` reaches the signed-in user's own OneDrive, and is the least privileged delegated permission for reading
  it. It needs no administrator by default, but a tenant can turn user consent off, and then an administrator approves
  the app.
- Files in other people's drives or SharePoint libraries need `Files.Read.All` or `Sites.Read.All`. Microsoft's managed
  consent policy, the default for a new tenant, excludes both from what end users can consent to
  (<https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies>), so an
  administrator grants them.
- App-only access uses the application permission `Files.Read.All`, and application permissions "always require
  administrator consent" (<https://learn.microsoft.com/en-us/graph/auth-v2-service>).

An administrator consents in the Entra admin center (the app's API permissions), or at
`https://login.microsoftonline.com/<tenant>/adminconsent?client_id=<id>&redirect_uri=<a redirect URI of the app>`.

**Finding the file.** `<drive>` is `me/drive`, or `drives/<drive ID>`, the ID written as it is. Each path segment has
every byte but `A-Z a-z 0-9 - . _ ~` percent-encoded (upper-case hex), so `!`, `'`, `(` and `)` are encoded too
(<https://learn.microsoft.com/en-us/graph/onedrive-addressing-driveitems>).

- A file path: `GET https://graph.microsoft.com/v1.0/<drive>/root:/<path>`
  (<https://learn.microsoft.com/en-us/graph/api/driveitem-get>). An item without a `file` facet is `NOT_FOUND`.
- A glob: `GET …/<drive>/root:/<folder>:/children`, or `…/<drive>/root/children` for the top folder
  (<https://learn.microsoft.com/en-us/graph/api/driveitem-list-children>), then each `@odata.nextLink` as it is, at
  most 100 pages, past which it is `TOO_LARGE`. A `nextLink` whose host isn't `graph.microsoft.com` over `https` is
  `CONNECT_FAILED` and isn't requested. Only items with a `file` facet match, by `name`.
- A file gives `id`, `name`, `size`, `lastModifiedDateTime` and `eTag`. No match is `NOT_FOUND`, naming the folder and
  the pattern.

**Download.** The chosen item is read again by ID, `GET …/<drive>/items/<item ID>` (the ID written as it is when it
holds only `A-Z a-z 0-9 ! . _ -`, else percent-encoded as a segment), for its `@microsoft.graph.downloadUrl`. The file
is fetched from that URL through the core's guarded fetch **without** the token: its host varies by tenant.
Microsoft's Graph page for the property (<https://learn.microsoft.com/en-us/graph/api/resources/driveitem>):

> The `@microsoft.graph.downloadUrl` value is a short-lived URL and can't be cached. The URL is invalidated after for a
> short period of time (1 hour).

and the download page (<https://learn.microsoft.com/en-us/graph/api/driveitem-get-content>): "Preauthenticated download
URLs are valid for a limited time. Use them immediately, as they might expire within minutes. You don't need to include
an `Authorization` header when you access the download URL."

`/content` isn't used: it answers `302` to the same URL, and connectors follow no redirect. An item without the URL,
and any answer from the URL but the file (a `3xx` included, once the common rules for `429` and `5xx` are done), is
`CONNECT_FAILED`. It never invalidates the token. The URL is a secret for as long as it works: messages and logs name
its host only. On WordPress a download resumes as section 2.27 says, each step reading the item again.

**Hosts.** `graph.microsoft.com`, pinned; the download URL through the core's guard; token requests are the core's.

**Folder picker.** `path` is a choice field from `pro/onedrive/folders` with `allowOther: true`, so the value can be
typed and edited. The route, after `credential` (and `drive` when set), lists the items with a `folder` facet in
`…/<drive>/root/children`, following `nextLink`, at most 1,000. Each item's label is the folder's name and its value
`/<name>/*`. A folder whose name holds `[`, `*` or `?` can't be used: section 3.1 reads those
characters as a glob and allows one in the last segment only, with no escape in a folder name. The value as picked is
`BAD_CONFIG`, and editing it can't fix that: rename the folder.

**Errors.** As "Drive errors" (section 2.27), and:

| Answer | Code and message |
| --- | --- |
| `403` | `AUTH_FAILED`: "This sign-in can't read that drive: files outside your own OneDrive need Files.Read.All with an administrator's consent". |
| `404` | `NOT_FOUND`, naming the path, folder or drive. |

**Tests.** `docs/shared/fixtures/connectors/onedrive/`.

## 3. Output

### 3.1 Files (FTP, FTPS, SFTP, S3 and the drives)

For S3 (section 2.9), the "directory" is a key prefix ending in `/`, a "regular file" is an object whose key doesn't
end in `/`, and the modification time is the listing's `LastModified`.

- A `path` without glob characters names one file. It must be a regular file; anything else is `NOT_FOUND`.
- A glob may appear in the last segment only: `*` matches any run of characters, `?` one character, `[abc]` and
  `[a-z]` one character of a set; `\` makes the next character literal. Matching is case-sensitive. The directory
  part is a plain path.
- Among the regular files that match, the connector takes the one with the newest modification time; on a tie, the
  greatest name in code-point order. No match is `NOT_FOUND`, naming the directory and the pattern.
- The file is staged byte for byte, under its own name.
- The drives (sections 2.27 to 2.29) follow these rules. Google Drive names its folder by ID and matches the glob
  against file names. Folders, Google's own document types and Dropbox files that can't be downloaded are never files.

### 3.2 Query results (SQL kinds)

The rows become JSON Lines in UTF-8: one JSON object per row, in the order the server returns them, each followed by
`\n` (the last one too). Keys are the column names; their order is the column order, even for a name that looks like
an array index (`"2"`).

- A column without a name, or two columns with the same name, fail with `QUERY_FAILED` naming them. Use `AS`.
- A column of a type the connector can't read fails with `QUERY_FAILED` before any row is read, so also when it holds
  only `NULL`s or the query returns no rows.
- A query that returns no rows produces an empty file (0 bytes): a valid source with no records.
- The file is named `query.jsonl`, of type `application/jsonl`.
- Numbers and strings are written as JavaScript's `JSON.stringify` writes them, on every platform (WordPress: the free
  plugin's `FluxImporter\Expressions\JsonValue::encode`). So the same rows give the same bytes, and the same SHA-256, on
  EmDash, Relay and WordPress.

**SQL Server.**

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

**Running the query: MySQL and MariaDB.** After the login, on one connection:

1. `SET NAMES utf8mb4`, then `SET SESSION time_zone = '+00:00'`, then `SELECT VERSION(), UTC_TIMESTAMP(6)`: MariaDB
   is recognised by the version containing `MariaDB`, and the time is the watermark check's `before` (section 4).
2. `SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ`, then
   `START TRANSACTION READ ONLY, WITH CONSISTENT SNAPSHOT`.
3. The watermark check, when `watermark` is set (section 4).
4. The query, as written, unbuffered, through the text protocol: mysql2's `connection.query()`, never `execute()`,
   whose binary protocol hands over `FLOAT`, `DATETIME` and others as binary values; mysql2 streams with
   `connection.pause()` once `pageSize` rows wait and `resume()` when they're read; `mysqli` uses `MYSQLI_USE_RESULT`.
   One statement only: mysql2 runs with `multipleStatements: false`, and `mysqli::query` runs one statement, so a
   second one is the server's syntax error.
5. `ROLLBACK`, then close.

Right before each of steps 3 and 4, the server's time limit is set to the time left (section 6): MySQL
`SET SESSION max_execution_time = <milliseconds>`, MariaDB `SET SESSION max_statement_time = <seconds>`.

A statement that returns no result set (`DO 1`) is `QUERY_FAILED`, "The query returned no result set". A `CALL`, which
adds a status result after its rows, is `QUERY_FAILED`, "returned more than one result set". Use a `SELECT` or a view.

**Running the query: PostgreSQL.** After the login, on one connection:

1. `BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY`.
2. `SET LOCAL` for each of `client_encoding = 'UTF8'`, `TimeZone = 'UTC'`, `DateStyle = 'ISO, YMD'`,
   `IntervalStyle = 'iso_8601'`, `bytea_output = 'hex'`, `extra_float_digits = 1` and
   `idle_in_transaction_session_timeout = 120000`. pg sends `client_encoding=UTF8` at startup anyway; libpq sends
   none unless the conninfo names it (section 2.12, "Explicit settings"), and `client_encoding` here sets it on every
   platform.
3. The watermark check, when `watermark` is set (section 4).
4. `DECLARE flux_rows NO SCROLL CURSOR FOR <query>`, sent with the extended protocol (pg: a named query;
   `pg_query_params`; a PDO prepared statement with emulation off). The extended protocol refuses a second statement
   ("cannot insert multiple commands into a prepared statement"), so the query can't end the read-only transaction.
5. `FETCH FORWARD <pageSize> FROM flux_rows`, repeated until a fetch returns fewer rows.
6. `SHOW client_encoding`, which must still be `UTF8` ("Text that isn't UTF-8" below), then `ROLLBACK`, then close.

Right before the check, the `DECLARE` and each `FETCH`, `SET LOCAL statement_timeout = <milliseconds left>` sets the
server's limit to the time left (section 6). The rows are computed during the `FETCH`es, so each one gets only what is
left.

**`pdo_pgsql` and placeholders.** PDO scans the query for `?` and `:name` placeholders, even with emulation off,
outside quoted strings and comments, and sends `$1` in their place. So on a WordPress site that has only `pdo_pgsql`,
the `jsonb` operators `?`, `?|` and `?&` and a `:name` fail with `QUERY_FAILED` (the server's syntax or "bind message
supplies 0 parameters" error). The message adds: "This site reads PostgreSQL through pdo_pgsql, which takes ? and
:name in a query for placeholders. Use jsonb_exists(), jsonb_exists_any() or jsonb_exists_all() for the ? operators,
or ask the host for the pgsql extension." Those functions work on every platform. Before PHP 8.4, PDO also replaces a
`?` inside a dollar-quoted string (`$$a?b$$` reads as `a$1b`) without an error, so on `pdo_pgsql` before PHP 8.4 a
query that holds a dollar quote (`$$` or `$tag$`) and a `?` is refused with that message before it is sent. A slice
such as `arr[1:2]` works.

`DECLARE` takes a `SELECT`, `VALUES`, `TABLE …` or `WITH … SELECT`. Any other statement (`SHOW`, `UPDATE`,
`INSERT … RETURNING`) is `QUERY_FAILED` with the server's message. The docs say the query is a `SELECT`. A column
PostgreSQL names itself (`?column?` for `SELECT 1`, `column1` for `VALUES`) keeps that name.

**The read-only transaction** is defence in depth: a write fails inside it (MySQL error 1792, PostgreSQL "cannot
execute … in a read-only transaction"), even through a function or procedure that could write. Its repeatable-read
snapshot also makes the watermark check and the rows agree (section 4). The docs still recommend a login that can only
`SELECT`, as for SQL Server.

**Reading values: MySQL, MariaDB, PostgreSQL.** The tables below map the server's text (or bytes) of each value, which
is what `values.json` holds. Not every driver hands that over, so each platform starts from what its driver gives and
gets back to the same value:

| Driver | Set up with | Hands over |
| --- | --- | --- |
| mysql2 (EmDash, Relay) | `connection.query()` (the text protocol) and a `typeCast` that returns `field.buffer()` for every column; the connector decodes the types read as text with `new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })`, MySQL's `JSON` included, whose character set is binary (63) though its text is UTF-8 (`field.string()` garbles `"tête"` there, and elsewhere turns bytes that aren't UTF-8 into U+FFFD without a word) | the server's text; bytes for `bit`, `binary`, `varbinary`, `blob` and `geometry` |
| `mysqli` (WordPress, mysqlnd) | `MYSQLI_USE_RESULT`, without `MYSQLI_OPT_INT_AND_FLOAT_NATIVE` | the server's text, and bytes for `binary`, `varbinary`, `blob` and `geometry`, except `BIT`: mysqlnd hands it over as the unsigned integer's decimal digits (`BIT(1)` as `"0"` or `"1"`, `BIT(8)` holding 5 as `"5"`, `BIT(64)` all ones as `"18446744073709551615"`), not as bytes |
| pg (EmDash, Relay) | per-query `types` whose parsers return the text | the server's text (`bool` as `t` or `f`, `bytea` as `\x00ff`) |
| `pgsql` (WordPress) | `pg_query_params`, `pg_fetch_row` | the server's text, as pg |
| `pdo_pgsql` (WordPress) | `ATTR_EMULATE_PREPARES` off, `ATTR_STRINGIFY_FETCHES` off | PHP values for some types: `bool` as a PHP `bool`; `int2`, `int4`, `int8` and `oid` as PHP `int`; `bytea` as a stream of the raw bytes (not the hex text); from PHP 8.4, `float4` and `float8` as PHP `float` (`NaN` and `±Infinity` as `NAN` and `±INF`). Everything else as the server's text |

- **`pdo_pgsql` floats.** A PHP `float` is written as `JSON.stringify` writes the same double (shortest round-trip
  digits), never through `(string)` or `ATTR_STRINGIFY_FETCHES`, which use PHP's `precision` (14 digits) and turn
  `-1.7976931348623157e+308` into `-1.7976931348623E+308` on PHP 8.4. `NAN` and `±INF` are `QUERY_FAILED`, as their
  text is. Stringify would also turn a `bool` into `"1"` or `"0"`, which is why it is off.
- **Every WordPress path is tested.** The WordPress tests (Tasks 7 and 8) run every `cases.json` case through each
  driver: `mysqli` on MySQL and MariaDB, and `pgsql` and `pdo_pgsql` on PostgreSQL, on the oldest and newest PHP the
  plugin supports. The same rows give the same bytes on every path.

Each column's type comes from the result's metadata, and has a canonical name, which the tables below give and the
shared fixtures use (`docs/shared/sql-fixtures/`):

- **MySQL and MariaDB:** from the column's type, its flags and its character set (63 is binary), never from MariaDB's
  extended metadata, which mysql2 reads and mysqli doesn't. `TINY`, `SHORT`, `INT24`, `LONG` and `LONGLONG` are
  `tinyint`, `smallint`, `mediumint`, `int` and `bigint`, with ` unsigned` when the column has the `UNSIGNED` flag.
  `STRING` with the `ENUM` or `SET` flag is `enum` or `set`. `STRING`, `VAR_STRING` and the `BLOB` types are `binary`,
  `varbinary` and `blob` with character set 63, else `char`, `varchar` and `text`. `NEWDECIMAL` is `decimal`.
  `YEAR`, `BIT`, `FLOAT`, `DOUBLE`, `JSON`, `DATE`, `DATETIME`, `TIMESTAMP`, `TIME`, `GEOMETRY` and `NULL` (type 6,
  the type of an untyped `NULL`, such as `SELECT NULL AS parent_id`) are their own names in lowercase. `bit`,
  `binary`, `varbinary`, `blob` and `geometry` values are read as bytes. A `BIT` column's length is its number of
  bits.
- **PostgreSQL:** from the type OID. The types the table below names have fixed OIDs, and are their
  `pg_type.typname`. Any other OID is looked up once per fetch, with
  `SELECT oid, typname, typtype, typcategory, typbasetype FROM pg_catalog.pg_type WHERE oid = ANY($1)`. A domain
  (`typtype` `d`) takes its base type's name, looked up the same way, repeatedly for a domain over a domain. An
  untyped `NULL` (`SELECT NULL AS parent_id`) is `text` on PostgreSQL. Then an array (category `A`, such as `int4[]`) is
  `array`, an enum (`typtype` `e`) is `enum`, any other type in category `S` (string, such as `citext`) is `string`,
  and anything else keeps its `typname`.

**MySQL and MariaDB.**

| Type | Canonical name | JSON value |
| --- | --- | --- |
| `NULL` (any type) | | `null` |
| `NULL` (the column type of an untyped `NULL`) | `null` | `null`, always |
| `TINYINT`, `SMALLINT`, `MEDIUMINT`, `INT` (signed or unsigned), `YEAR` | `tinyint`, `smallint`, `mediumint`, `int`, each also with ` unsigned`; `year` | number |
| `BIGINT`, `BIGINT UNSIGNED` | `bigint`, `bigint unsigned` | number between -(2^53 - 1) and 2^53 - 1, else a string of its digits |
| `BIT(1)` | `bit` | `true` or `false` |
| `BIT(2)` to `BIT(64)` | `bit` | the bits as an unsigned integer, with the `BIGINT` rule |
| `FLOAT`, `DOUBLE` | `float`, `double` | number, from the server's text |
| `DECIMAL` | `decimal` | string, exactly as the server writes it, so with the column's scale (`"9.50"`) |
| `CHAR`, `VARCHAR`, `TINYTEXT` … `LONGTEXT`, `ENUM`, `SET` | `char`, `varchar`, `text`, `enum`, `set` | string (`SET` as the server writes it, `"a,b"`) |
| `JSON` (MySQL) | `json` | the JSON value itself, embedded (below) |
| `DATE` | `date` | `"2026-03-01"` |
| `DATETIME` | `datetime` | `"2026-03-01T09:30:00.000"`, without offset, as SQL Server's `datetime2`; the template's `date` mapping `tz` says which timezone it is in |
| `TIMESTAMP` | `timestamp` | UTC with `Z`: `"2026-03-01T08:30:00.000Z"` (the session is in UTC) |
| `TIME` | `time` | `"09:30:00.000"`; a value outside one day keeps MySQL's form with milliseconds (`"-12:00:00.000"`, `"100:00:00.000"`) |
| zero dates: a `DATE`, `DATETIME` or `TIMESTAMP` whose month or day is 0 (`0000-00-00`, `2026-00-00`, `0000-00-00 00:00:00`) | `date`, `datetime`, `timestamp` | `null`: MySQL's conventional "no date" |
| any other date with year 0 (`0000-01-01`) | `date`, `datetime`, `timestamp` | `QUERY_FAILED` naming the column, as PostgreSQL's years before 1; the message suggests a `CASE` |
| `BINARY`, `VARBINARY`, `TINYBLOB` … `LONGBLOB` (character set 63) | `binary`, `varbinary`, `blob` | string, base64 with padding |
| `GEOMETRY` and its subtypes, `VECTOR`, any other type | `geometry`, or none | `QUERY_FAILED` naming the column and the type; the message suggests a cast such as `ST_AsText(col)` |

A `YEAR` of 0 (`0000`) is the number `0`. `TINYINT(1)`, MySQL's usual "boolean", is a number (`0` or `1`). Its
display width isn't reliable metadata (MySQL 8.0.17 deprecated it). The template's `boolean` mapping reads `0` and
`1`.

MariaDB has no JSON type: its `JSON` is an alias for `LONGTEXT` with a validity check, so a MariaDB `JSON` column is
`text`, a string holding the JSON text as stored. `JSON_VALUE` and friends, or a template expression, read inside it.
So a template written against MySQL reads a JSON column's fields by path, and one against MariaDB parses the string
first; the docs say so.

**PostgreSQL.**

| Type | Canonical name | JSON value |
| --- | --- | --- |
| `NULL` (any type) | | `null` |
| `bool` | `bool` | `true` or `false` |
| `int2`, `int4`, `oid` | the same | number |
| `int8` | `int8` | number between -(2^53 - 1) and 2^53 - 1, else a string of its digits |
| `float4`, `float8` | the same | number, from the server's text (shortest exact form); `NaN` and `±Infinity` are `QUERY_FAILED`, as SQL Server refuses non-finite values |
| `numeric` | `numeric` | string, exactly as the server writes it (`"9.50"`); `NaN` and `±Infinity` are `QUERY_FAILED` |
| `money` | `money` | `QUERY_FAILED`: its text depends on `lc_monetary` (`"$1,234.50"`); the message says to cast to `numeric` |
| `text`, `varchar`, `bpchar` (padded as PostgreSQL returns it), `name`, `char`, `xml`, `inet`, `cidr`, `macaddr`, `macaddr8` | the same | string |
| `uuid` | `uuid` | string, lowercase, as PostgreSQL writes it |
| an enum type, or any type in category `S` (string; for example `citext`) | `enum`, `string` | string |
| a domain | its base type's | its base type's rule |
| `json`, `jsonb` | the same | the JSON value itself, embedded (below) |
| `date` | `date` | `"2026-03-01"` |
| `time` | `time` | `"09:30:00.000"` (`"24:00:00.000"` as written) |
| `timetz` | `timetz` | `"09:30:00.000+01:00"`; an offset with seconds keeps them (`"09:30:00.000-04:56:02"`) |
| `timestamp` | `timestamp` | `"2026-03-01T09:30:00.000"`, without offset |
| `timestamptz` | `timestamptz` | UTC with `Z`: `"2026-03-01T08:30:00.000Z"` |
| `interval` | `interval` | string, ISO 8601 as the server writes it with `IntervalStyle = iso_8601` (`"P1DT2H"`) |
| `bytea` | `bytea` | string, base64 with padding (decoded from the server's hex form) |
| dates and timestamps with a year before 1 or after 9999, `BC`, `infinity`, `-infinity` | `date`, `timestamp`, `timestamptz` | `QUERY_FAILED` naming the column; the message suggests a `CASE`. A `timestamptz` is checked in UTC, as the session writes it, so `0001-01-01 00:30:00+01` (`0001-12-31 23:30:00+00 BC`) and `9999-12-31 23:30:00-01` (`10000-01-01 00:30:00+00`) are refused |
| arrays, composite and range types, `bit`, `varbit`, geometric types, `tsvector`, any other type | `array`, or its `typname` | `QUERY_FAILED` naming the column and the type; the message suggests `to_jsonb(col)`, which embeds as JSON |

**Shared rules** (MySQL, MariaDB, PostgreSQL):

- **Times.** Finer than a millisecond is truncated; no fraction is written as `.000`.
- **Numbers from text.** A `number` value is the server's text read as a JavaScript number and written by
  `JSON.stringify` (`1e300` is `1e+300`, `-0` is `0`). No float ever stands in for a decimal.
- **Embedded JSON.** A JSON value is embedded as JSON, not as a string. Its text is copied with the whitespace outside
  strings removed (space, tab, line feed and carriage return, JSON's whitespace), so a line never breaks. It isn't
  parsed and written again, so numbers keep their exact digits (`12345678901234567890` and `100.0` stay as they are),
  and key order and duplicate keys stay as the server sent them (MySQL and `jsonb` sort keys; PostgreSQL's `json`
  keeps them as written, duplicates included). Text that isn't valid JSON by RFC 8259's grammar (impossible from the
  server, but checked) is `QUERY_FAILED`. The check is the grammar, not one parser's limits: PHP's `json_decode` depth
  of 512, or its object mode refusing a `"\u0000"` key, must not refuse what PostgreSQL's `json` accepts, so
  WordPress validates with `json_validate` (PHP 8.3) or `json_decode` in array mode, each given a depth larger than
  the text's length.
- **Strings.** Every string is the server's UTF-8 text. The session's character set is UTF-8: `utf8mb4` on MySQL and
  MariaDB, `client_encoding = 'UTF8'` on PostgreSQL (step 2). A real U+FFFD is ordinary text. Text that isn't UTF-8
  is never replaced with U+FFFD or passed through; below is how each driver makes sure of it.

**Text that isn't UTF-8.**

- **PostgreSQL (pg, `pgsql`, `pdo_pgsql`).** With `client_encoding = 'UTF8'` the server never sends text that isn't
  UTF-8: a `UTF8` database holds none, another encoding is converted, and a `SQL_ASCII` database, which stores bytes
  unchecked, has its text checked on the way out. Bytes that aren't UTF-8 fail the `FETCH` with SQLSTATE `22021`
  ("invalid byte sequence for encoding "UTF8""), which is `QUERY_FAILED` with the server's message on every platform
  (checked with pg, `pgsql` and `pdo_pgsql` against PostgreSQL 16, and with psql against PostgreSQL 12). So the
  connector needn't know `server_encoding`. pg couldn't check by itself: pg-protocol decodes every field with
  replacement before any type parser runs. That is also why this rests on `client_encoding` staying `UTF8`: a query
  can change it (`set_config('client_encoding', 'SQL_ASCII', true)`), and then the server sends raw bytes, which pg
  turns into U+FFFD and PHP passes through. So after the last `FETCH` the connector reads `SHOW client_encoding`, and
  anything but `UTF8` is `QUERY_FAILED`: "The query changed client_encoding. Remove the set_config call." (A query that
  changes it and back within one fetch isn't caught; it can only make its own output differ between platforms.)
- **MySQL and MariaDB (mysql2, `mysqli`).** With `SET NAMES utf8mb4` the server sends `utf8mb4`: it converts other
  character sets and refuses invalid `utf8mb4` literals (error 1300). Each driver still checks every string, because
  nothing in the protocol guarantees it: mysql2 through the fatal `TextDecoder` above, `mysqli` with
  `preg_match('//u', $value)`. A failure is `QUERY_FAILED` naming the column: "Column c isn't valid UTF-8." The two
  accept the same bytes, and both keep a leading U+FEFF (a byte order mark, which `LOAD DATA` from a spreadsheet's CSV
  puts in the first field): without `ignoreBOM: true`, `TextDecoder` would drop it, so EmDash and WordPress would write
  different strings. pg (`toString("utf-8")`) and PHP keep it too.
- **SQL Server (tedious, on EmDash and Relay).** tedious decodes text from the column's code page or UTF-16 itself;
  nothing changes.
- **Relay** runs the same connector code as EmDash (mysql2, pg, tedious), so the mysql2 and pg rules are Relay's too.

The unit tests feed it as `values.json` gives it: the MySQL `varchar` case with `base64` `/w==` (the byte `FF`) is
handed, on EmDash and Relay, as `Buffer.from("/w==", "base64")` to the code that decodes what `field.buffer()`
returns, and on WordPress as `base64_decode("/w==")` to the code that reads a `mysqli` string; both expect
`QUERY_FAILED` with "isn't valid UTF-8". The `varchar` case with `text` `"\uFEFFx"` is handed the same way, as
its UTF-8 bytes, and expects the string with its U+FEFF (`cases.json`'s "mysql: a leading U+FEFF is kept" reads it
from the server). PostgreSQL has no `base64` `values.json` case, because no driver can receive those
bytes: `cases.json`'s "postgres: a SQL_ASCII database: bytes that aren't UTF-8" runs against a `SQL_ASCII` database in
the fixture server, and expects the server's error.

**Oracle** (the session is section 2.26's).

| Oracle type | JSON value |
| --- | --- |
| `NULL` (any type) | `null` |
| `NUMBER` with scale 0 and precision 1 to 18 | number when between -(2^53 - 1) and 2^53 - 1, else a string of its digits |
| any other `NUMBER` (a scale, or no precision: `INTEGER`, `FLOAT`, `COUNT(*)` and most expressions) | string with the exact decimal value, as node-oracledb Thin's string fetch writes it: no trailing zeros (`"9.5"` for a `NUMBER(10,2)`), no leading zero (`".5"`, `"-.5"`), never an exponent |
| `BINARY_FLOAT`, `BINARY_DOUBLE` | number (a `BINARY_FLOAT` is its value as a double: 1.1 is `1.100000023841858`); `NaN` and infinities are `QUERY_FAILED` |
| `VARCHAR2`, `NVARCHAR2`, `CHAR`, `NCHAR`, `CLOB`, `NCLOB`, `LONG` | string (LOBs fetched as strings; `CHAR` and `NCHAR` keep their padding; an empty LOB is `null`, as Oracle's empty string is) |
| `DATE` | ISO 8601 date and time to seconds with `.000`, without offset: `"2026-03-01T09:30:00.000"` |
| `TIMESTAMP` | ISO 8601 to milliseconds, without offset (finer digits truncated) |
| `TIMESTAMP WITH TIME ZONE`, `TIMESTAMP WITH LOCAL TIME ZONE` | ISO 8601 in UTC with `Z` |
| `RAW`, `BLOB`, `LONG RAW` | string, base64 with padding |
| `ROWID`, `UROWID` | string |
| `BOOLEAN` (23ai) | `true` or `false` |
| any other type (`INTERVAL`, `JSON`, `XMLTYPE`, object types, `VECTOR`) | `QUERY_FAILED` naming the column; `CAST` or `TO_CHAR` it in the query |

- A date or timestamp with a year before 1 or after 9999 (`BC` dates included) is `QUERY_FAILED` naming the column,
  and the message suggests a `CASE`.
- The canonical type, which `values.json` uses, is node-oracledb's `dbTypeName` in lower case (`number`,
  `timestamp with time zone`, `long raw`, …).
- The fetch type handler reads `NUMBER`, `CLOB` and `NCLOB` as strings (`DB_TYPE_VARCHAR`) and `BLOB` as bytes
  (`DB_TYPE_RAW`); the other types arrive as they are.
- **Two columns with one name.** node-oracledb renames the second (`A` becomes `A_1`) instead of failing, so the engine
  takes the names the fetch type handler is given, which are the server's, and refuses a repeated one with
  `QUERY_FAILED`, "The query has two columns named "A": name them with AS."

### 3.3 API records (Google Sheets, Airtable, GraphQL, Notion, Contentful, Sanity, Strapi, Ghost, WordPress, Shopify, WooCommerce, Akeneo, Webflow, Drupal, HubSpot, Odoo)

Google Sheets and Airtable produce **API records**: one staged JSON Lines file, read with the template's
`source.format: "jsonl"`, which the provider form names (section 2.8), so the wizard proposes it.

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

The text above is the Wave 1 design appendix's section 3, word for word, so its references are the appendix's: its
sections 5.3 and 5.4 are this document's 2.6 and 2.7, its 4.1 is `docs/shared/template-format.md` §12.2, its 4.2 is
section 2.8 here, and its 4.3 is the Source formats rule for keys containing `.`. The bytes of each line are
`JSON.stringify`'s, keys in the connector's order, even for a name that is an array index (`2026`), and numbers as
JavaScript writes them (`1e+25`, not PHP's `1.0e+25`); WordPress writes them with `JSON_UNESCAPED_SLASHES |
JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_LINE_TERMINATORS` (U+2028 and U+2029 unescaped) and writes floats in exponent
form as JavaScript does. The connector fixtures compare the files byte for byte.

GraphQL (section 2.10) and Notion (section 2.11) write API records too. Wave 3 adds two optional keys to attachment
objects (design appendix §3.4), after the others:

| Key | Type | Meaning |
| --- | --- | --- |
| `expiresAt` | string, ISO 8601 | When `url` stops working. |
| `refresh` | string, 1 to 500 characters | An opaque reference that the source's provider can turn into a fresh URL. The core never reads it. |

An attachment without them behaves as above. With them, the core asks the provider for a fresh URL before a download
that would come too late, or after one that is refused (`template-format.md` §12.2). Notion's file URLs last an hour
(<https://developers.notion.com/reference/file-object>), and a real run can start long after its fetch.

Wave 7 adds one more optional key, after `refresh` (design appendix
`docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` §3.2), so the key order of an attachment object
is `id`, `url`, `filename`, `type`, `size`, `width`, `height`, connector extras, `expiresAt`, `refresh`, `auth`. Each
connector section names its exact order.

| Key | Type | Meaning |
| --- | --- | --- |
| `auth` | the string `"source"` | The file's URL needs the source's credentials: the core asks the source's provider for an `Authorization` header for the URL's origin (section 3.6, `template-format.md` §12.3). Any other value, or another type, is ignored as if absent. |

No free source writes `auth`, and an attachment without it downloads as before.

Wave 6's Contentful, Sanity, Strapi and Ghost (sections 2.14 to 2.17) write API records too (design appendix §4). Every
record starts with the same metadata keys, so the presets and the docs can rely on them:

| Key | Meaning |
| --- | --- |
| `_id` | The record's stable ID in the CMS (the same in every locale for Contentful and Strapi 5). The import key. |
| `_type` | The content type (Contentful content type ID, Sanity `_type`, Strapi collection, Ghost `post` or `page`). |
| `_locale` | The locale read, or `null` (Ghost, or a Sanity source without a language). |
| `_createdAt`, `_updatedAt`, `_publishedAt` | ISO 8601 instants with `Z`, or `null` when the CMS has no such time. |

The CMS's own fields follow, as each section says. A field named like a metadata key gets the first `_N` (N ≥ 2) that
isn't already a key of that record, as repeated headers do, and keys stay in source order. Akeneo and Drupal reserve the
record's real field names first, so with a real `_id_2` a field named `_id` is written `_id_3`. The other connectors
name the fields in source order, so there `_id` is `_id_2` and a later `_id_2` is `_id_2_2`. Rich text arrives as HTML
(section 3.5), and its images carry `data-flux-attachment-id`, the same `id` as the attachment object of the same file,
so a file used in a field and in rich text is one media item. None of these attachment objects has `expiresAt` or
`refresh`: their URLs don't expire.

Wave 5's Shopify and WooCommerce (sections 2.19 and 2.20) write a product's variants (`variants`) or variations
(`variations`) as a **child array** in the product's record: a list of objects, each with its own `_id`, which a
template's `children` map imports as child records (`template-format.md` §13). Child records allow at most 1,000 per
parent record (`too_many_children`), so the connector stops reading a product's children once it holds more than
1,000 and writes the record with those it read; the import fails that record, not the fetch, and the docs say so.
Their attachment objects are `{ id, url, filename, width, height, alt }` (Shopify) and `{ id, url, alt, filename }`
(WooCommerce), without `type` or `size`, which neither API gives; neither has `expiresAt` or `refresh`.

Wave 7's Akeneo (section 2.22) writes the same metadata keys. A product model's variant products are a child array
(`variants`), and its media files are attachment objects `{ id, url, filename, auth }`, without `type` or `size`.

Wave 7's Webflow (section 2.23) writes API records with the same metadata keys (`_id` is the item's `id`, `_type` the
collection's `slug`, `_locale` its `cmsLocaleId`), then `isDraft`, `isArchived` and the collection's fields. Its
attachment objects are `{ id, url, alt }`, without `filename`, `type` or `size`, and have no `expiresAt` or `refresh`.

Wave 7's Drupal (section 2.24) starts every record with the same metadata keys (`_id` the resource's UUID, `_type`
`<entity type>--<bundle>`, `_locale` its `langcode`, `_publishedAt` always `null`). Its attachment objects are
`{ id, url, filename, type, size, width, height, alt }`, plus `auth: "source"` for a private file read with OAuth; they
have no `expiresAt` or `refresh`.

Wave 7's HubSpot (section 2.25) starts every record with the metadata keys above. Its attachment objects are
`{ id, url, alt }` for an image and `{ id, url }` for a file, with `id` `hubspot:` and the SHA-256 hex of the URL, and
without `filename`, `type`, `size`, `expiresAt` or `refresh`.

### 3.4 Notion page content

The text from "The connector writes" to the end of the rich-text rules is the Wave 3 design appendix's section 5.3,
word for word; the rules under "Exact bytes" make it byte for byte.

**Page content: the block mapping.** The connector writes one HTML string per page. The table is normative on both
platforms, and `notion-blocks` fixtures pin it byte for byte. The HTML uses only tags the EmDash converter knows
(`engine/portable-text.ts`) and that `wp_kses_post` keeps. So EmDash's Portable Text comes from the core's existing
HTML conversion (`format: "html"`), and WordPress stores the sanitised HTML, as `template-format.md` D2 already
defines for `portableText`.

| Notion block | HTML written | EmDash Portable Text (core converter) | WordPress |
| --- | --- | --- | --- |
| `paragraph` | `<p>…</p>`; an empty one is skipped | `normal` block | as written |
| `heading_1` … `heading_4` | `<h2>` … `<h5>` (the entry's title is the page's h1); a toggleable heading's children follow it | `h2` … `h5` | as written |
| `bulleted_list_item` | consecutive items in one `<ul>`, children inside the `<li>` | `bullet` list items, nested by level | as written |
| `numbered_list_item` | consecutive items in one `<ol>`, `start` from `list_start_index` when it isn't 1 | `number` list items | as written |
| `to_do` | in a `<ul>`, text prefixed `☐ ` or `☑ ` | bullet items with the box character | as written |
| `toggle` | `<p>summary</p>`, then its children | paragraphs | as written |
| `quote` | `<blockquote>` holding its text and children | `blockquote` | as written |
| `callout` | `<blockquote><p>` + the emoji icon and a space, when the icon is an emoji + text `</p>` + children `</blockquote>` | `blockquote` | as written |
| `code` | `<pre><code class="language-<lang>">…</code></pre>`: `lang` lower-cased with spaces as `-`, and no class for `plain text`; a caption follows as `<p>` | `code` block with `language` | as written |
| `equation` | `<pre><code class="language-latex">expression</code></pre>` | `code`, language `latex` | as written |
| `divider` | `<hr>` | `break` | as written |
| `image` | `<figure><img src="…" alt="<caption text>" data-flux-attachment-id="…" data-flux-attachment-ref="…" data-flux-attachment-expires="…"><figcaption>caption</figcaption></figure>`; no `figcaption` without a caption; the `ref` and `expires` attributes only for Notion-hosted files | an image block, imported as media (`images: "import"`) with its caption | `<img>` rewritten to the imported attachment; `data-flux-*` removed |
| `video`, `audio`, `file`, `pdf`, external | `<p><a href="url">caption, else name, else url</a></p>` | a linked paragraph | as written |
| `video`, `audio`, `file`, `pdf`, Notion-hosted | `<p>caption, else name</p>`, no link: the link would expire within the hour. Map the `files` property to a `file` field to import files. | a paragraph | as written |
| `bookmark`, `embed`, `link_preview` | `<p><a href="url">caption, else url</a></p>` | a linked paragraph | as written |
| `table`, `table_row` | `<table>` with `<thead>` for a column header row and `<th>` for a row header cell; `merged_cells` ignored | rows flattened to `a \| b` lines (the converter has no table block) | a table |
| `column_list`, `column` | the columns' children in order, with no wrapper | their blocks | their blocks |
| `child_page` | `<p>title</p>` | a paragraph | as written |
| `synced_block` | its (or its original's) children | their blocks | their blocks |
| `tab` | for each tab: `<p><strong>label</strong></p>` + its content | paragraphs | as written |
| `child_database`, `link_to_page`, `breadcrumb`, `table_of_contents`, `template`, `meeting_notes`, `custom_block`, `unsupported`, an HTML `embed.file_upload` | nothing | | |

Rich text, in every block that has it:

- Text is HTML-escaped (`&`, `<`, `>`, `"`). Each LF becomes `<br>`.
- Annotations nest in the fixed order `<a>`, `<code>`, `<strong>`, `<em>`, `<s>`, `<u>`, outermost first. Colours are
  dropped.
- `href` becomes `<a href>` only for `http`, `https` and `mailto`; other schemes keep the text.
- Mentions write their `plain_text`. A `link_preview` mention is a link. An inline `equation` is `<code>`.
- Raw HTML is never passed through.

**Exact bytes.** Both platforms write exactly these bytes (`docs/shared/fixtures/connectors/notion-blocks/`):

- Blocks are written one after another with nothing between them: no newline, no space. An empty page is `""`.
- Escaping writes exactly `&amp;`, `&lt;`, `&gt;` and `&quot;`. Nothing else is escaped: a `'` is written as it is
  (PHP: `htmlspecialchars($text, ENT_COMPAT)`; the default flags would write `&#039;`).
- Void elements are written `<br>`, `<hr>` and `<img …>`, without a closing slash. Attribute values are in double
  quotes and escaped as text is. An attribute is written only where the table shows it, in the
  table's order: `<img src alt data-flux-attachment-id data-flux-attachment-ref data-flux-attachment-expires>`, then
  `<ol start>`, `<code class>`, `<a href>`.
- Each rich-text item is written on its own, annotations nested around its text; neighbouring items are never merged.
  An item's link is its `href` for a `text` item, and the `link_preview` mention's `url`; any other mention is its
  `plain_text` only, even when it has an `href`. A scheme is matched without regard to case.
- A list run is the consecutive siblings of the same type: `bulleted_list_item`, `numbered_list_item` and `to_do` each
  start their own `<ul>` or `<ol>`. `start` is the first item's `list_start_index`. An item is
  `<li>` + its text + its children's HTML + `</li>`, with no `<p>` around the text.
- Children that the table doesn't place (a `paragraph`'s, a heading's, a `toggle`'s) follow the block, even when the
  block itself is skipped as empty. A `quote` is `<blockquote><p>text</p>children</blockquote>`, without the `<p>`
  when its text is empty. A `tab`'s tabs are its `paragraph` children: the label is the paragraph's plain text, the
  content its children. A block of the table's last row (`child_database` … an HTML `embed.file_upload`) writes nothing
  for its children either; an empty `paragraph` or `toggle` still writes its children.
- Labels taken from captions, names, URLs and titles (`alt`, the file and link rows, `child_page`, a tab's label) are
  plain text: the `plain_text` joined, escaped, without annotations. In `alt` a caption's LF stays as it is; elsewhere
  it becomes `<br>`. A `figcaption` and a `code` caption are rich text. The text inside `code` and `equation` follows
  the rich-text rules, so an LF there is `<br>` too (the EmDash converter reads it back as a line break in the code).
- A URL that isn't `http`, `https` or `mailto` (a file, bookmark, embed or link preview) writes its label without a
  link.
- A table without a column header has no `<thead>`; the `<tbody>` holds the other rows, and is left out when there are
  none. With `has_row_header`, each row's first cell is a `<th>`, in the header row too.
- `data-flux-attachment-id` is the block file's attachment `id` (section 2.11, "Files"); `data-flux-attachment-ref` is
  `block:<block_id>` and `data-flux-attachment-expires` the file's `expiry_time`, as Notion gives it.

### 3.5 Rich text (Contentful, Sanity, Strapi)

Wave 6. The text under the four headings below is the Wave 6 design appendix's sections 5.2 to 5.5, word for word,
so its references are the appendix's: its 4.3 is section 2.16 here, and its "5.2" and "the figure of 5.2" are the first
heading below. The rules under "Shared writing rules and exact bytes" make the three mappings byte for byte. The
converters run in Flux Importer Pro at fetch time (`@fluximporter/connectors/api/rich-text/`, WordPress Pro
`src/Connectors/RichText/`), so the staged file already holds HTML and no free core gains a rich-text format. Ghost
needs none: its APIs render `html` themselves (section 2.17). `docs/shared/fixtures/rich-text/` pins each mapping.

#### Shared writing rules and exact bytes (appendix §5.2)

All three converters share one writer, which follows Notion's rules (`connectors.md` §3.4), including its "Exact bytes":

- Text is HTML-escaped as exactly `&amp;`, `&lt;`, `&gt;` and `&quot;`; nothing else (a `'` is written as it is; PHP
  `htmlspecialchars($text, ENT_COMPAT)`). Each LF becomes `<br>`.
- Blocks are written one after another with nothing between them. An empty document is `""`.
- Void elements are `<br>`, `<hr>` and `<img …>`, without a closing slash. Attribute values are in double quotes and
  escaped as text is. Attributes are written only where the tables show them, in this order:
  `<img src alt data-flux-attachment-id>`, `<code class>`, `<a href>`.
- Marks nest in one fixed order, outermost first: `<a>`, `<code>`, `<strong>`, `<em>`, `<s>`, `<u>`, `<sup>`, `<sub>`.
  Each text node is written on its own; neighbours are never merged.
- A link becomes `<a href>` only for `http`, `https` and `mailto` (scheme matched without regard to case); any other
  scheme keeps the text.
- An image is `<figure><img src="…" alt="…" data-flux-attachment-id="…"><figcaption>…</figcaption></figure>`, the
  `figcaption` only with a caption. `alt` is the alt text with each LF as a space, `""` when there is none. **An image
  whose `src` isn't `http` or `https` writes nothing**, as Notion's `isLoadable` rule does: a Strapi media URL comes from
  a server the user typed. These URLs don't expire, so no `ref` or `expires` attribute is written.
- **Empty blocks.** A paragraph, heading or quote whose content writes no characters (only empty text nodes, or only
  nodes that write nothing, such as an embedded entry) is skipped. Contentful documents usually end with such a
  paragraph.
- **List items.** An item is `<li>` + its inline HTML + its nested lists + `</li>`, with no `<p>`. When an item holds
  several paragraphs, their inline HTML is joined with `<br>`. Consecutive items share one list.
- **Table cells.** A cell is `<th>` or `<td>` + its paragraphs' inline HTML joined with `<br>`, with no `<p>`, so
  EmDash's converter keeps each row on one ` | ` line.
- **Headings keep the source's level** (`heading-1` and Sanity's `h1` are `<h1>`), unlike Notion, whose `heading_1` is
  written as `<h2>` because Notion's page title is its h1. These three editors offer an explicit h1 beside a separate
  title field, so a migration keeps what the author chose; each platform's own heading rules then apply.

#### Contentful Rich Text (appendix §5.3)

Node types from `@contentful/rich-text-types`
(<https://github.com/contentful/rich-text/tree/master/packages/rich-text-types/src>; model:
<https://www.contentful.com/developers/docs/concepts/rich-text/>):

| Node | HTML |
| --- | --- |
| `document` | its children |
| `paragraph` | `<p>…</p>` |
| `heading-1` … `heading-6` | `<h1>` … `<h6>` |
| `unordered-list`, `ordered-list`, `list-item` | `<ul>`, `<ol>`, `<li>` (section 5.2, "List items") |
| `blockquote` | `<blockquote>` with its children |
| `hr` | `<hr>` |
| `table`, `table-row`, `table-header-cell`, `table-cell` | `<table>`, `<tr>`, `<th>`, `<td>`; a first row made only of header cells goes in `<thead>`, the rest in `<tbody>`; without one, only `<tbody>` |
| `embedded-asset-block`, image asset | the figure of 5.2: `alt` the asset's `description`, caption its `title` |
| `embedded-asset-block`, other asset | `<p><a href="url">title, else file name</a></p>` |
| `hyperlink` | `<a href="data.uri">` |
| `asset-hyperlink` | `<a href="asset url">` |
| `entry-hyperlink`, `resource-hyperlink` | the text, no link (the entry's new URL isn't known) |
| `embedded-entry-block`, `embedded-entry-inline`, `embedded-resource-block`, `embedded-resource-inline` | nothing |
| `text` | the value with its marks: `bold` `<strong>`, `italic` `<em>`, `underline` `<u>`, `code` `<code>`, `superscript` `<sup>`, `subscript` `<sub>`, `strikethrough` `<s>` (`marks.ts`) |
| any other node | its children's text |

The asset links are resolved from the page's `includes.Asset`. An unresolvable asset writes nothing.

#### Sanity Portable Text (appendix §5.4)

The Portable Text spec (<https://github.com/portabletext/portabletext>) and Sanity's default schema:

| Node | HTML |
| --- | --- |
| `block`, `style` `normal` or unknown | `<p>` |
| `block`, `style` `h1` … `h6` | `<h1>` … `<h6>` |
| `block`, `style` `blockquote` | `<blockquote><p>…</p></blockquote>` |
| `block` with `listItem` (`bullet`, `number`, anything else as `bullet`) and `level` | items in `<ul>` / `<ol>`. A deeper `level` opens one list inside the previous `<li>`, whatever the jump (1 then 3 nests one level); a shallower one closes lists back to that level; a first item's level counts as the top. A change of `listItem` at the same level starts a new list. |
| span decorators `strong`, `em`, `code`, `underline`, `strike-through` | `<strong>`, `<em>`, `<code>`, `<u>`, `<s>` |
| a `markDefs` annotation of `_type` `link` with `href` | `<a href>` |
| any other annotation (internal links, custom marks) | the text |
| an inline object inside `children` (anything but a `span`) | nothing |
| `image` block (`asset._ref`) | the figure of 5.2: `alt` the block's `alt`, caption its `caption`, both when strings |
| `code` block (`@sanity/code-input`: `code`, `language`) | `<pre><code class="language-<language>">…</code></pre>`, no class without a language |
| any other custom block | nothing |

#### Strapi Blocks (appendix §5.5)

The node types of Strapi's Blocks editor, as `@strapi/blocks-react-renderer` types them
(<https://github.com/strapi/blocks-react-renderer/blob/main/src/BlocksRenderer.tsx>):

| Node | HTML |
| --- | --- |
| `paragraph` | `<p>` |
| `heading` with `level` 1-6 | `<h1>` … `<h6>` |
| `list` with `format` `unordered` / `ordered`, `list-item` | `<ul>` / `<ol>`, `<li>`; a nested `list` goes inside the previous `<li>`, or inside a new empty `<li>` when it comes first |
| `quote` | `<blockquote><p>…</p></blockquote>` |
| `code` | `<pre><code>…</code></pre>` (Blocks code has no language) |
| `image` | the figure of 5.2: `alt` `alternativeText`, caption `caption`, identity from `hash` as Strapi media (4.3) |
| `link` with `url` | `<a href>` |
| `text` with `bold`, `italic`, `underline`, `strikethrough`, `code` | `<strong>`, `<em>`, `<u>`, `<s>`, `<code>` |
| any other node | its children's text |

#### What the fixtures settle

Where the tables above leave a choice, `docs/shared/fixtures/rich-text/` pins this reading, on both platforms:

- **The asset map.** Each converter is given the document and a map of the attachment objects its connector built:
  Contentful's by asset ID (section 2.14), Sanity's by asset `_id` (section 2.15, without `alt` and `caption`),
  Strapi's by media `hash` (section 2.16). An image's `src` is its entry's `url` and its `data-flux-attachment-id` its
  entry's `id`, so a file in a field and in rich text is one media item. An image whose asset isn't in the map writes
  nothing, as does one whose entry's `url` isn't `http` or `https`. A Contentful embedded asset is an image when its
  entry's `type` starts with `image/`. Any other embedded asset is a link, so one whose `url` isn't `http` or `https`
  keeps its label as a paragraph without a link (`<p>title, else file name</p>`), as a refused scheme does.
- **Alt text and captions.** Contentful's come from the asset (its `description` and `title`, as the map entry has
  them); Sanity's and Strapi's from the node (`alt` and `caption`; `alternativeText` and `caption`), not from the map.
  A `null` or missing one is "none".
- **Links.** A Contentful `hyperlink` or `asset-hyperlink` and a Strapi `link` write one `<a>` around all their
  children, each child keeping its own marks inside it. A Sanity link annotation is a mark of each span, so each span
  gets its own `<a>`. A Contentful `asset-hyperlink` whose asset isn't in the map keeps its text, without a link, as a
  refused scheme does.
- **"Its children's text"** (Contentful's and Strapi's last row) is the text of every text node under the node, in
  order, escaped as text with each LF as `<br>`, without marks or links and with no element around it, at block level
  too: an unknown block between two paragraphs writes its bare text between them (`Note: bold<p>After.</p>`), as the
  tables say.
- **Code** follows the text rules: `<`, `&` and `"` are escaped, and each LF is `<br>`, as in Notion's code blocks. A
  Sanity code block whose `language` is `""` has no language: `<pre><code>`, without a class.
- **Sanity marks** that are neither a known decorator nor the key of a `markDefs` entry are ignored. A `listItem`
  other than `bullet` and `number` is a `bullet`. An item shallower than the first item's level joins the top list,
  and its level becomes the top from then on (levels 2, 1, 2: the third item nests inside the second).
- **Empty blocks.** A Contentful `blockquote`, a Sanity `blockquote` and a Strapi `quote` whose content writes no
  characters are skipped, as paragraphs and headings are. A table cell's empty paragraphs give an empty cell.
- **Table cells.** A Contentful `table-header-cell` outside a header row stays a `<th>`, inside `<tbody>`.
- **Order in list items and cells.** A Contentful list item or table cell writes its children in source order, except
  nested lists, which go after everything else. Only two paragraphs that end up next to each other are joined with
  `<br>`, and a node that writes nothing doesn't come between them. A heading, `<hr>`, figure or loose text is written
  as it is, with no `<br>` around it.
- **Empty text and links.** An empty text node writes nothing, even when marked or linked, and a link whose children
  write nothing writes nothing.
- **Nothing to label.** A non-image embedded asset with neither a title nor a file name writes nothing.
- **Sanity entries that aren't objects** are skipped, and don't end a list.
- **Depth.** Nesting past 200 node levels writes nothing: the whole element at the cap is omitted, not written empty.
  A document's own blocks are level 1, and a text node is a level. So a list, list item, table, row or cell that the cap
  leaves with nothing is left out, as is whatever that empties in turn; one that is empty in the source is written as
  usual.
- **Link schemes** are allowed, not denied: only a URL that starts with `http:`, `https:` or `mailto:` (in any case)
  is a link. So `vbscript:`, `JaVaScRiPt:`, and a `javascript:` URL with a space or tab before it keep their text, as
  a relative URL does.

Wave 7's Odoo (section 2.21) writes API records too, with the same metadata keys, and a product's variants as a
`variants` child array. Two rules hold for every Wave 7 API connector (design appendix §4):

- **No secrets over `http`.** A base URL with the `http` scheme is refused (`BAD_CONFIG`, naming the `https address`
  it needs) outside development for Odoo, Akeneo, and Drupal with `basic` or `oauth`, before any request, as
  WooCommerce refuses it for its keys (section 2.20.1). API keys, passwords, tokens and download headers would
  otherwise travel in clear text. Drupal with `auth: "none"` may use `http`.
- **No forged Flux attributes.** Each of these connectors (Odoo, Akeneo, Webflow, Drupal, HubSpot) **neutralises**
  `data-flux-*` attribute names in every string value it writes into a record, recursively through arrays and objects
  (attachment objects and child arrays included). Not only in rich text and HTML fields: a preset or the user may map
  any field as HTML. Object keys aren't values. Every ASCII case-insensitive occurrence of `data-flux-` that comes right
  after tab, LF, FF, CR, space, `/`, `"` or `'` has its final `-` replaced by `&#45;`. This is the whole rule: nothing is
  removed and the HTML isn't tokenised.
  - JavaScript: `value.replace(/(?<=[\t\n\f\r /"'])(data-flux)-/gi, "$1&#45;")`
  - PHP: `preg_replace('/(?<=[\t\n\f\r \/"\'])(data-flux)-/i', '$1&#45;', $value)`

  Why it is complete: in the HTML tokenizer an attribute name starts only after whitespace, `/` or a closing quote, so
  its first character always follows one of those eight, in every tokenizer state (raw text, script escapes, foreign
  content and CDATA included), and an attribute name never decodes a character reference. So no `data-flux-*` attribute
  reaches a converter. In HTML, text and attribute values decode `&#45;` back, so what is shown means what it did; only
  the literal bytes inside `script`, `style`, comments and CDATA differ, which both converters drop. The inert attribute
  stays in the HTML. A string that isn't read as HTML keeps the literal `&#45;`. A URL whose path contains `/data-flux-`
  is also rewritten (to `/data-flux&#45;`), as is any other string where `data-flux-` follows one of the eight
  characters. That's accepted as vanishingly rare. It isn't special-cased, because a template can splice any string into
  an attribute, so limiting the rule to strings containing `<` would reopen the hole. No Wave 7 connector writes a
  `data-flux-*` attribute itself. `docs/shared/fixtures/connectors/html-attributes.json` pins the bytes.

### 3.6 Authenticated downloads

Wave 7 (design appendix `docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` §3.3, §3.6 to §3.8; D55
to D57). An attachment object with `auth: "source"` (section 3.3), or an HTML image with
`data-flux-attachment-auth="source"`, is a file whose URL needs the source's credentials. The free cores ask the
source's provider for an `Authorization` header for the URL's origin, at most once per origin per import batch, send
it only to that origin, and never store, log or show it. When the core asks, what it caches, the re-ask after a `401`,
the caps, the redirects and the message are `template-format.md` §12.3; `docs/shared/fixtures/download-auth/` pins
them on both cores. This section is the provider's side.

**The hook.** On EmDash (`packages/emdash/src/sources/provider.ts`):

```ts
/** What `downloadHeaders` is given: the job's source's config, secrets and token sources, as `fetch` gets them. */
export interface DownloadHeadersInput {
	config: Readonly<Record<string, unknown>>;
	secrets: Record<string, string>;
	/** One token source per OAuth `credential` field, as `ProviderFetchInput.tokens`. */
	tokens: Readonly<Record<string, TokenSource>>;
	context: ProviderContext;
	/** The download URL's origin, as `new URL(url).origin` writes it: "https://pim.example.com". */
	origin: string;
	/** True only on the core's one re-ask after a `401`: drop any cached token (`invalidate()`) before answering. */
	fresh: boolean;
	now: () => number;
}
/** The header for one origin; `expiresAt` (ISO 8601) when the credential stops working. */
export interface DownloadHeaders {
	authorization: string;
	expiresAt?: string;
}
// SourceProvider gains:
downloadHeaders?(input: DownloadHeadersInput): Promise<DownloadHeaders | null>;
```

`registerProvider` refuses a `downloadHeaders` that isn't a function, as it does for `refreshAttachment`.

On WordPress (`src/Sources/Provider/SuppliesDownloadHeaders.php`, free):

```php
interface SuppliesDownloadHeaders
{
    /**
     * @param array<string, mixed>       $config  The source's config, as parseConfig returned it.
     * @param array<string, string>      $secrets Each credential config.credentials names, by its secret's name.
     * @param array<string, TokenSource> $tokens  One token source per OAuth credential field.
     * @param string                     $origin  The download URL's origin: scheme, lower-cased host, and port when not the default.
     * @param bool                       $fresh   True only on the core's one re-ask after a 401: drop any cached token first.
     * @return array{authorization: string, expiresAt?: string}|null
     */
    public function downloadHeaders(array $config, array $secrets, array $tokens, string $origin, bool $fresh = false): ?array;
}
```

Only `Authorization`: the hook answers one header, named in its type. A provider needing another header later widens
the type in a contract change.

**`fresh`.** The core calls with `fresh: true` (`$fresh = true`) only on its one re-ask per origin per batch, after a
download that carried the provider's header got a `401` from that origin (`template-format.md` §12.3 step 6). The
provider then drops whatever it would otherwise reuse before answering: a token source's `invalidate()`, which forces a
new token, or a token it cached itself. Without it the re-ask would answer the same rejected token, and the origin would
be refused for the batch. A provider that requests a new token on every call (Akeneo) may ignore it.

**The provider's duty.** It answers `null` for any origin that isn't the source's own (the base URL the user typed, or
the API host it pins). It checks the licence first, as `fetch` and `refreshAttachment` do. It may make requests (Akeneo's
token request) through the same guarded fetch its `fetch` uses. Its own failures (a refused token request) stay inside
it: it may throw, and the core keeps only `null` for that origin for the batch, never the error or its message. A busy
token source and a token source with too little time are the exceptions: Pro connectors let their errors pass through
unchanged (the token source's busy error, `ProviderError::waiting(retryAt)` on WordPress and the `wait: false` error on
EmDash, and its too-little-time error, from `checkTimeLeft()` and `refreshTooLate`), and the core defers the record
instead of caching anything.

**Which source.** The hook belongs to the source the job's data comes from: the job's feed source when it has one,
else its source (`feedSourceId ?? sourceId`), exactly as Wave 3's refresher picks it (`batchRefresher`,
`engine/refresh.ts`). A job without a source (an upload), a dry run, a rollback and a provider without the hook get no
call.

**Tokens for later providers.** `downloadHeaders` gets the source's OAuth token sources, which `refreshAttachment`
doesn't (`plugin/sources.ts`: "refreshing a link gets no token in Wave 5"). That is what Business Central
(`oauth2-client`) and Salesforce (`oauth2-client` or `oauth2-code`) need in Wave 8: `Bearer` plus the token source's
`get()`, and `invalidate()` after a `401`. Wave 7 builds the token sources for the job the same way the fetch does, on
each platform:

- **EmDash:** `tokenSourceOf(deps, name, stored, deadline)` with `wait: false` (a held lock throws at once, as on
  WordPress) and the header calls' allowance, `HEADER_TOKEN_ALLOWANCE_MS = 20_000` (a 15 s token request and a 5 s
  write margin, where a fetch has 30 s and 10 s; the 15 s also cuts off the token request). They are built for each
  header call. The first header call of a batch gets the wall-clock deadline `now() + max(mediaDeadline - monotonic(),
  HEADER_TOKEN_ALLOWANCE_MS + HEADER_TOKEN_MARGIN_MS)`, with `HEADER_TOKEN_MARGIN_MS = 2_000` for the time the call
  spends before the threshold check; later calls get the media deadline. Each is capped at the batch's lease deadline,
  `cache.leaseDeadline` (the lease's end less `LEASE_MARGIN_MS`). So with the default 4 s budget (lease deadline 24 s
  after the batch starts) an expired token is refreshed on the batch's first header call, and a refresh never outlasts
  the lease. A provider whose fetch would throw
  `proRequired()` because the source has tokens but `context.oauth` is missing (Pro inactive) gets no call: the
  authoriser answers `null` for it.
- **WordPress:** the token sources `FetchRunner::inputs()` builds for a fetch, built the same way for the step, with
  `DownloadAuthoriser::TOKEN_ALLOWANCE_SECONDS = 20` (15 s request, 5 s margin) and, from the step clock, the deadline
  `max(step's media deadline, now + 20 s + 2 s)` (`TOKEN_MARGIN_SECONDS = 2`) for the step's first header call and the
  media deadline for later ones, each capped at the step's stop point (its lease's end less `LEASE_MARGIN_SECONDS`).
  `OAuthTokenSource`'s deadline is a constructor argument, so they are built for each header call. `OAuthTokenSource`
  already yields on a held lock (`ProviderError::waiting`). Its `TOKEN_REQUEST_SECONDS` only feeds the threshold: the
  token request's own 30 s is Flux Importer Pro's (`TokenRequests::TOKEN_REQUEST_SECONDS`). `OAuthProtocol`'s
  signatures don't change (an older Pro's `Protocol` implements them and would fail to load against a new parameter).
  Instead the free plugin adds a separate optional interface, `TimeLimitedOAuthProtocol`, with `refreshWithin(...,
  int $timeoutSeconds)` and `clientCredentialsWithin(..., int $timeoutSeconds)`. A header call's token source uses
  them, passing 15, when its protocol is an `instanceof` that interface, which a newer Pro's is; otherwise it calls
  `refresh()` and `clientCredentials()` as a fetch does. With an older Pro a header call's token request can then run
  30 s, past the 20 s allowance; at worst that costs a deferral, which is accepted.

**Secrets.**

- The header value never reaches a log, an error message, a route answer, the journal, the media map, the run record or
  the browser. `MediaError` messages already never contain header values (`sources/media-fetch.ts`); the new sentences
  are fixed text. Every `downloadHeaders` answer joins the withheld secrets. Only visible ASCII, space and tab are sent
  (`template-format.md` §12.3 step 4), so no core's header API fails or rewrites a value, and no runtime error can
  quote it.
- The provider's own failures (a refused token request) stay inside the provider: the core sees only `null`. The
  provider's message would go nowhere anyway, since the field's error is the download's.
- The authoriser lives in memory for one batch or step only.
- `allowPrivateNetwork` doesn't change what the header can reach: the header follows the guard's decision about the
  URL, and the provider answers only for its own origin.
- **Known limit on WordPress.** WordPress's own HTTP hooks (`http_api_debug`, `pre_http_request`, `http_request_args`)
  and debugging plugins such as Query Monitor see the arguments of `wp_remote_request`, headers included, as they
  already see a URL source's credential header. Flux Importer can't hide a request's headers from code running in the
  same WordPress; the docs say so.
- **Forged attributes.** Every connector here that reads upstream values (Odoo, Drupal, HubSpot, Webflow, Akeneo)
  neutralises incoming `data-flux-*` attribute names in every string (section 3.3), so a source editor can't forge an
  attachment `id` (and reuse another record's media) or an `auth` marker. Even a forged marker could only send the
  source's own header to the source's own origin.

**Older cores, older plugins.** A core without this release ignores `auth` (attachments ignore unknown keys) and never
calls `downloadHeaders`: an import on such a core downloads without a header, and each such file fails with the old
message. So a Pro release whose connectors need the hook requires the core release that has it: on EmDash by its
dependency range (`@fluximporter/emdash-pro` depends on `~<that core minor>`), on WordPress by a feature check
(WordPress Pro registers those providers only when `interface_exists(SuppliesDownloadHeaders::class)`, and shows the
existing "update the free plugin" notice otherwise). Free imports don't change: no free source writes `auth`, and no
free provider has the hook.

**Who uses it.**

| Integration | Wave | URL | Header |
| --- | --- | --- | --- |
| Akeneo media files | 7 | `<base>/api/rest/v1/media-files/<code>/download` | `Bearer <password-grant token>` |
| Drupal private files (`private://`), with OAuth (and with basic auth only if F15 confirms it) | 7 | `<base>/system/files/…` (the file's `uri.url`) | `Bearer <token>` from the `credential` token source, or `Basic …` (F15) |
| Business Central pictures | 8 | `…/items(<id>)/picture/pictureContent` | `Bearer` from the `oauth2-client` token source |
| Salesforce rich-text images and Files | 8 | `…/richTextImageFields/<field>/<ref>`, `ContentVersion/VersionData` | `Bearer` from the token source |

Odoo's unpublished records don't fit: `/web/image/…` serves session cookies, not bearer tokens, so the Odoo connector
imports published records only (appendix D6).

## 4. Change detection

A schedule skips an unchanged source, as URL sources do with `ETag`. A run with `force` skips the checks and always
fetches (a SQL kind's watermark check and the Wave 6 check still run, only to store the new `state`; below).

- **Drives** (Wave 7). The state is `{ "path", "size", "mtime", "etag" }` from the listing: the file's ID (Google
  Drive, OneDrive) or its `path_lower` (Dropbox), its listed size, its modification time in whole Unix seconds
  (rounded down), and Drive's `md5Checksum` (`""` when there is none), Dropbox's `rev` or OneDrive's `eTag`. All four
  equal to the last fetch's means unchanged, and nothing is downloaded. After a download, an equal SHA-256 and size is
  unchanged too.
- **Files.** The connector records the chosen file's path, size and modification time. Before downloading, it compares
  them with the last successful fetch: all three equal means unchanged, and nothing is downloaded. After a download,
  the SHA-256 of the bytes is compared with the last fetch's; equal means unchanged too. A server that reports no
  modification time always downloads and relies on the hash. FTP and FTPS take the modification time from the `MLSD`
  listing when the server supports it, else from `MDTM` for each matching file, else the server reports none.
- **Odoo** (section 2.21.3). Every fetch asks the count and the newest `write_date`; unchanged when both, and the
  shaping settings, equal `previous.state`'s and the last full fetch is less than 24 hours old.
- **SQL kinds** (SQL Server, MySQL and MariaDB, PostgreSQL, Oracle). The query runs on every fetch, unless the watermark check
  below finds nothing changed. The connector computes the SHA-256 of the JSON Lines bytes (lowercase hex) and compares
  it with the last fetch's: equal means unchanged.
- **Paged URL sources.** A source with `source.paging` (`docs/shared/template-format.md` §10) is unchanged when the
  SHA-256 of the merged staged file equals the last fetch's. Every run fetches all pages, with no early skip.
  `ETag` and `Last-Modified` aren't used for a paged fetch: no validator is sent and none is stored. Switching a
  source to or from `paging` is a changed fetch, since no stored validator is compared.
- **Google Sheets.** Before reading, unless `force` is set or there is no previous fetch:
  `GET https://www.googleapis.com/drive/v3/files/{id}?fields=modifiedTime&supportsAllDrives=true`
  (<https://developers.google.com/workspace/drive/api/reference/rest/v3/files/get>). The fetch is unchanged, with no
  Sheets request, when `previous.state` equals `{ spreadsheet, sheetId, headerRow, modifiedTime }`. Drive defines
  `modifiedTime` as "the last time the file was modified by anyone"
  (<https://developers.google.com/workspace/drive/api/reference/rest/v3/files>). Formula results that change without
  an edit (`NOW()`, `IMPORTRANGE`, `GOOGLEFINANCE`) don't move it. The docs say so, and `force` reads the sheet
  anyway. When Drive answers `403` or `404` (the Drive API isn't enabled for the key's project, or an API key can't
  read the file's metadata), there is no early skip: the sheet is read, and the output's SHA-256 decides. Any other
  answer but `200` (a `401`, `429` or `5xx`) does the same: it isn't retried and doesn't fail the fetch. A fetch
  that read the sheet records `{ spreadsheet, sheetId, headerRow, modifiedTime }` with the `modifiedTime` Drive gave
  it, or without `modifiedTime` when it didn't ask Drive (the first fetch, `force`) or Drive refused, so the next
  fetch reads the sheet and the hash decides.
- **Airtable.** `state` is `{ base, table, view, since, fullAt }`, with `view` `""` when none is set. Unless `force`
  is set or there is no previous fetch:

  1. A full fetch is due when `base`, `table` or `view` differ from `previous.state`, or when 24 hours or more have
     passed since `fullAt`.
  2. Otherwise one request,
     `GET /v0/{base}/{table}?pageSize=1&filterByFormula=IS_AFTER(LAST_MODIFIED_TIME(),'<since>')` (with `view`),
     decides. No record means unchanged, and the state stays as it was. A record means a full fetch.
  3. A full fetch records `since` as the `Date` header of its first records page answered `200` (the first one of
     the fetch, even when the listing restarts) minus 60 s, using Airtable's clock rather than the site's, and
     `fullAt` as the site's `now()`. Both are ISO 8601 UTC instants with milliseconds
     (`2026-12-31T23:59:01.000Z`). `fullAt` is the site's clock when the fetch started (on WordPress, at its first
     step), read once, and a page without a `Date` header that parses (RFC 9110's date) falls back to that time minus
     60 s.

  The check asks for no field and makes no schema call, so it costs exactly one request; it returns at most one
  record. (The design appendix also names the primary field with `fields[]`; that needs the field's ID, which only the
  schema call gives, so the check leaves it out.) `LAST_MODIFIED_TIME()` "returns the date and time of the most
  recent modification made by a user in a non-computed field in the table"
  (<https://support.airtable.com/docs/formula-field-reference>). So a deleted record, a change that reaches a record
  only through a lookup or rollup, and a renamed field don't trigger a full fetch. The 24-hour full fetch catches
  them, and so does any run with `force`. The docs say so. With the default "Missing entries" setting (leave them
  alone) a deletion changes nothing anyway.

- **S3.** As for files, with the ETag too. `state` is `{ path, size, mtime, etag }`: the joined key, `Size`,
  `LastModified` in Unix seconds, and the `ETag` without its quotes. All four equal to `previous.state` means
  unchanged, with no download. Otherwise the connector downloads and compares the SHA-256, as for files (section 4.1).
- **GraphQL.** Every fetch reads every page, with no early skip, and records no `state`.
- **Notion.** `state` is `{ dataSource, content, archived, startedAt, fullAt, stableHash }`, with `content` and
  `archived` as 0 or 1, and `startedAt` and `fullAt` ISO 8601 UTC instants with milliseconds.

  1. Every fetch reads the schema and lists every page. That costs `ceil(pages / 100) + 1` requests, plus long
     relations. Property changes, computed ones included, so always reach the output.
  2. **Content reuse.** Unless a full content refresh is due, the content of a page whose `_lastEditedTime` equals the
     previous output's is copied from the previous output (`readPrevious`, section 4.2). The condition is that its
     `_lastEditedTime` is more than 60 s before the previous fetch's `startedAt`, because Notion's timestamps can be
     minute-rounded. Other pages' content is fetched. The copy is the previous record's `_content`, unchanged.
  3. **A full content refresh** is due when there is no previous output, `force` is set, `dataSource`, `content` or
     `archived` changed, or 24 hours have passed since `fullAt`. Notion doesn't document whether editing a block moves
     its page's `last_edited_time` (only the page's own "when this page was updated" is defined,
     <https://developers.notion.com/reference/page>). The 24-hour refresh bounds how stale content can get if it
     doesn't, and a run with `force` always fetches everything (D17). A full refresh records `fullAt` as the fetch's
     start; otherwise `fullAt` stays as it was. `startedAt` is always the fetch's start.
  4. **Unchanged.** `stableHash` is the SHA-256 (lowercase hex) of the output's JSON Lines written with, in every
     record, each attachment object that has a `refresh` key (at the top level of a value, or as an item of a list
     value) without its `url` and `expiresAt` keys, and `_content` without every ` src="…"` and
     ` data-flux-attachment-expires="…"` attribute (the leading space included). Signed URLs change on every read, so
     the plain SHA-256 would never match. Equal `stableHash` (with the same `dataSource`, `content` and `archived`)
     means unchanged: the previous file is kept, and only `state.startedAt` moves, with `fullAt` as step 3 says. The links in the kept
     file have expired by the next run, and refresh (section 3.3) covers any new media.
- **WordPress** (Wave 5, section 2.18). In `rest` mode, list and reuse (section 4.3): `state` is
  `{ startedAt, fullAt, configHash, count, inboxMark }`, every fetch lists every post's ID and `modified_gmt`, reads only
  the changed ones, and reuses the rest of the previous output; nothing changed and nothing gone is unchanged. In `wxr`
  mode, `state` is `{ upload, configHash }`: the uploaded file's SHA-256 and the configuration's hash both equal to
  `previous.state` is unchanged, with no read.
- **Shopify, WooCommerce** (Wave 5, sections 2.19 and 2.20). Products use list and reuse (section 4.3), with the same
  `state`, except Shopify with `inventory`, which reads in full on every fetch. Shopify's collections, articles and
  pages and WooCommerce's categories read in full on every fetch, record the same `state`, and are unchanged when the
  output's bytes equal the previous output's.

- **Contentful, Sanity, Strapi, Ghost** (Wave 6, design appendix §4.5, D31, D36). `state` holds the configuration fields
  that shape the output, then the check's answer, then `fullAt`:

  | Connector | `state` |
  | --- | --- |
  | Contentful | `{ space, environment, region, api, contentType, locale, count, updated, assetCount, assetUpdated, fullAt }` |
  | Sanity | `{ projectId, dataset, type, perspective, language, languageField, baseLanguage, count, updated, fullAt }` |
  | Strapi | `{ url, collection, locale, status, populate, count, updated, fullAt }` |
  | Ghost | `{ url, resource, status, key, count, updated, fullAt }` |

  Configuration fields are written with their defaults, and as `""` when unset and without a default (`locale`,
  `language`, `baseLanguage`); Ghost's `key` is `"content"` or `"admin"`, the kind of key set, and its `status` is
  `""` with the Content key. `count` is the number the check gives, `updated` the newest update time as the CMS
  writes it (`""` when there is no record), and `fullAt` the start of the last fetch that read everything, an ISO
  8601 UTC instant with milliseconds.

  1. **The check** runs first on every fetch, with `force` too (D36), and its answer is the new `state`'s `count` and
     `updated`:

     | CMS | Check |
     | --- | --- |
     | Contentful | `GET …/entries?content_type=<id>&locale=<code>&limit=1&order=-sys.updatedAt&select=sys.updatedAt`: `total` and the first item's `sys.updatedAt` (`count`, `updated`); then the same request on `…/assets`, without `content_type` (`assetCount`, `assetUpdated`), whose changes reach entries only through links. `locale` only when set. Two requests. |
     | Sanity | The query `{"n": count(*[<filter>]), "u": *[<filter>] \| order(_updatedAt desc)[0]._updatedAt}`, with `<filter>` and `params` as for the documents (section 2.15, without `lastId`): `n` and `u`. One request. |
     | Strapi | `GET <url>/api/<collection>?pagination[pageSize]=1&sort[0]=updatedAt:desc&fields[0]=updatedAt` (with `locale` and `status` when set): `meta.pagination.total` and the first item's `updatedAt`. One request. |
     | Ghost | `GET …/<resource>/?limit=1&order=updated_at%20desc&fields=updated_at` (with the status filter on the Admin API, and `key` on the Content API): `meta.pagination.total` and the first item's `updated_at` as Ghost writes it. One request. |

  2. **Unchanged.** Unless `force` is set, there is no previous fetch, a configuration field of `state` changed, or 24
     hours or more have passed since `fullAt`, the check alone decides: `count` and `updated` (and for Contentful
     `assetCount` and `assetUpdated`) equal to `previous.state`'s mean unchanged. Nothing is read or staged, and the
     state stays as it was.
  3. **Otherwise a full fetch runs**, records `fullAt` as the fetch's start, and its output's SHA-256 against
     `previous.sha256` decides, as for SQL Server: equal is unchanged, with the new `state`.

  The count catches deletions; the newest time catches edits and additions. What the check misses (an asset replaced
  under the same entry, a renamed tag, a Sanity referenced document) the 24-hour full fetch and every `force` catch.
  With the default "Missing entries" setting, deletions change nothing anyway. The check runs before the read, so a
  write between the two can only make the next fetch read again, never skip a change. It runs on every fetch, even when
  a full fetch is due, because a full fetch alone can't give Contentful's asset count.
- **HubSpot** (Wave 7, section 2.25.7). `blog`: `state` is `{ mode, updated, fullAt }`; the check is one request,
  `posts?limit=1&state=PUBLISHED&archived=false&updatedAfter=<updated>`, and no result means unchanged. `hubdb` and
  `crm` have no check: every fetch reads everything, and the output's SHA-256 decides, as for the SQL kinds without
  a watermark. The 24-hour full fetch catches what the blog check can't see.

- **Akeneo** (Wave 7, section 2.22). For products, `state` is `{ url, resource, channel, locale, family, enabledOnly,
  updated, fullAt }`: the configuration fields that shape the output (`enabledOnly` as `"true"` or `"false"`, `family`
  `""` when unset), `updated`, the newest `updated` of every product model and product the last full fetch listed, as
  Akeneo wrote it (`""` when it listed none), and `fullAt`. Unless there is no previous fetch, `force` is set, a
  configuration field of `state` changed, `updated` is `""`, or 24 hours or more have passed since `fullAt`, the fetch
  first asks `GET …/product-models?limit=1&search=…` with `updated` and the family filter, and, when that answers no
  item, `GET …/products-uuid?limit=1&search=…` with `updated`, `enabled` and `family` as configured. Neither answering
  an item means unchanged, with the state as it was; otherwise a full fetch follows, with the same token. The filter's
  value is the stored `updated`'s own date and time, `YYYY-MM-DD HH:MM:SS`, its offset dropped: Akeneo reads it in the
  PIM's time zone, which is the offset it writes `updated` with (checked on Community Edition with the PIM in
  `Asia/Kolkata`; on SaaS both are UTC). Akeneo's filter also answers a variant whose product model changed. The
  check doesn't see deletions, or a product that was disabled or moved out of the family while `enabledOnly` or
  `family` filters it away: the 24-hour full fetch and `force` do. It can also miss an edit made while a full fetch
  was reading: `updated` is the newest value listed, so a record edited after its page was read (product models are
  listed before products), then passed by a later page's newer edit, falls below it, as does an edit in the same
  second as `updated`. Those too wait for the full fetch. Categories have no check and no `state`.

- **Webflow** (Wave 7, section 2.23) follows the four steps above, with `state`
  `{ region, collection, locale, count, updated, fullAt }` (`locale` `""` when unset). The check is one request on
  the live list, `…/items/live`:
  `?limit=1&sortBy=lastUpdated&sortOrder=desc` (plus `cmsLocaleId`). `count` is `pagination.total`, or `null` when the
  answer has none, and `updated` the first item's `lastUpdated` (`""` when there is no item). When the answer has no
  `total`, only `updated` is compared. A referenced item's changes are left to the 24-hour full fetch and `force`.

Then, for Google Sheets, Airtable and GraphQL as for SQL Server, a fetch that read the data compares the SHA-256 of its
output with the last fetch's: equal is unchanged, with the new `state`. Notion compares `stableHash` instead.

**The watermark check (SQL kinds).** With `watermark` set, before the query, the connector runs one aggregate over the
query, which also reads the server's clock:

| Engine | Check |
| --- | --- |
| MySQL, MariaDB | ``SELECT COUNT(*), MAX(`<watermark>`), UTC_TIMESTAMP(6) FROM (\n<query>\n) AS flux_watermark`` |
| PostgreSQL | `SELECT count(*), max("<watermark>"), now(), clock_timestamp() FROM (\n<query>\n) AS flux_watermark` (extended protocol) |
| SQL Server | `SELECT COUNT_BIG(*), MAX([<watermark>]), SYSUTCDATETIME() FROM (\n<query>\n) AS flux_watermark`, then `SELECT SYSUTCDATETIME()` |
| Oracle | `SELECT COUNT(*), MAX("<watermark>"), TO_CHAR(SYS_EXTRACT_UTC(SYSTIMESTAMP), 'YYYY-MM-DD"T"HH24:MI:SS.FF6"Z"', 'NLS_CALENDAR=GREGORIAN'), RAWTOHEX(STANDARD_HASH(MAX("<watermark>"), 'SHA256')) FROM (\n<query>\n) flux_watermark` |

- The name is quoted the engine's way, a quote character in it doubled (`` ` `` to ` `` `` `, `"` to `""`, `]` to
  `]]`).
- The query is wrapped between line breaks (`\n`), so a trailing `--` comment can't swallow the closing bracket.

The check gives `rows` (the count) and `watermark`: the maximum at its full precision, absent when it is `NULL`. It
is never truncated to the millisecond as section 3.2's times are: two updates in one millisecond, or a `DATETIME(6)`
or `timestamptz` that moves by microseconds, must still change it. It is a string:

- **MySQL, MariaDB, PostgreSQL:** the maximum as the driver hands it over (the table under "Reading values" in section
  3.2), so the server's text for a time (`"2026-03-01 09:30:00.123456"`, or `"2026-03-01 08:30:00.123456+00"` for a
  `timestamptz`); bytes as base64; a `pdo_pgsql` `float` in its shortest round-trip digits and an `int` as its digits;
  a `mysqli` `BIT` as its digits.
- **SQL Server:** the value section 3.2 writes, except that `datetime2`, `datetimeoffset` and `time` keep seven
  fractional digits: tedious gives a `Date` (milliseconds) plus `nanosecondsDelta`, the seconds below the millisecond
  (`0.0001234`), so `2026-03-01T09:00:00.000` with `0.0001234` is `"2026-03-01T09:00:00.0001234"`.
- **Oracle:** the fourth column, the SHA-256 of the maximum's stored value as 64 hexadecimal digits
  (`STANDARD_HASH`, <https://docs.oracle.com/en/database/oracle/oracle-database/23/sqlrf/STANDARD_HASH.html>), absent
  when the second column is `NULL`. The second column must decide that: `STANDARD_HASH(NULL, 'SHA256')` isn't `NULL`.
  node-oracledb Thin hands a `TIMESTAMP` over as a JavaScript `Date`, which keeps only milliseconds, so the second
  column gives the type and nothing else. A hash, unlike `DUMP`'s text, which Oracle cuts at about 4,000 characters,
  covers every byte of a long character value. A `JSON` watermark, which `STANDARD_HASH` can't take, fails the check
  with the server's error.

The form is internal: each platform compares only the `state` it stored, so it needn't match across platforms.

**The server's clock.** A write can land in the same tick of the column as the maximum the last fetch saw: with a
`DATETIME` (whole seconds), a write at 12:00:00.2 and a fetch at 12:00:00.5 store `12:00:00`, and an update to another
row at 12:00:00.8 stores `12:00:00` too. The count and the maximum stay equal, so a skip on those values alone would
miss that update until a write lands in a later second. So each check reads the server's clock in UTC twice:

| Engine | `before`: at or before the moment the query's rows are fixed | `after`: at or after the moment the check's rows are fixed |
| --- | --- | --- |
| MySQL, MariaDB | `UTC_TIMESTAMP(6)` from step 1 of section 3.2, before the snapshot | the check's `UTC_TIMESTAMP(6)`, after it |
| PostgreSQL | the check's `now()`, the transaction's start | the check's `clock_timestamp()` |
| SQL Server | the check's `SYSUTCDATETIME()`, read as the check starts, before the query runs | `SELECT SYSUTCDATETIME()` right after the check |
| Oracle | `SELECT TO_CHAR(SYS_EXTRACT_UTC(SYSTIMESTAMP), …) FROM DUAL`, read before `SET TRANSACTION READ ONLY` (section 2.26) | the check's third column, after the snapshot; there is no separate statement |

The `state` keeps, besides `rows` and `watermark`, `seenAt`: the `after` of the fetch that first saw this `rows` and
`watermark`; and `queriedAt`: the `before` of the last fetch that ran the query while they held. Both are ISO 8601 in
UTC with six fractional digits (`"2026-11-29T18:02:11.123456Z"`): `after` rounded up to the microsecond and `before`
rounded down, which changes only SQL Server's seventh digit, so `"…:14.2045111Z"` gives a `seenAt` of
`"…:14.204512Z"` and a `queriedAt` of `"…:14.204511Z"`. They are compared as whole microseconds since the epoch.
JavaScript's `Date` keeps only milliseconds, so EmDash and Relay keep the microseconds beside it; PHP's
`DateTimeImmutable` keeps them.

Oracle's two clocks are read as the server's text,
`TO_CHAR(SYS_EXTRACT_UTC(SYSTIMESTAMP), 'YYYY-MM-DD"T"HH24:MI:SS.FF6"Z"', 'NLS_CALENDAR=GREGORIAN')`, so no `Date`, and no process time zone,
is involved. Both have six digits (`"2026-03-01T09:00:05.004567Z"`) and need no rounding.
`TO_CHAR`'s third argument keeps the year Gregorian where the server or a logon trigger sets another `NLS_CALENDAR`
(with `Thai Buddha` the year would read 543 higher).

**The tick** comes from the canonical type (section 3.2; SQL Server's type names in its table there) of the check's
second column, the maximum, as the check's result metadata gives it. The maximum has the type of the column, after any
`CAST` in the query, so a query that selects `CAST(updated_at AS DATE) AS updated_on` has a `date` watermark:

| Canonical type of the maximum | Tick |
| --- | --- |
| `date` (every engine) | 25 hours: the writes that give one date span a day of whatever zone they were made in, and a local day lasts up to 25 hours when the clocks go back |
| `smalldatetime` (SQL Server) | 1 minute |
| `time` (every engine), `timetz` (PostgreSQL), `year` (MySQL, MariaDB) | none: refused |
| any other type, numbers and strings included | 1 second |

Oracle's `DATE` holds a time to the second but has the canonical type `date`, so its tick is 25 hours too: a column
filled with `TRUNC(SYSDATE)` can't be told from one with times. The docs say to use a `TIMESTAMP` column.

A refused type fails every fetch with `QUERY_FAILED`, after the check and before the query, whatever the check
returned: "The watermark column <name> is a <type> column: use a date-and-time column." A time of day starts again
at midnight, so its maximum can fall while rows change, and a year would skip a whole year's changes. A `date`
watermark works, but fetches skip only once the query has run 25 hours after the last change; the docs say a
date-and-time column skips sooner.

- **Unchanged** when `previous.state` has the same `configHash`, `rows` and `watermark` (both absent counts as the
  same) and `queriedAt` is at least `seenAt` plus one tick (equal skips: `"…:15.204512Z"` against a `seenAt` of
  `"…:14.204512Z"` and a one-second tick): the query doesn't run, nothing is staged, the last staged file and the
  `state` stay.
- **Otherwise the query runs**, and the SHA-256 rule decides as before (changed, or same bytes). The new `state` has
  the check's `rows` and `watermark`; `seenAt` is this fetch's `after` when `configHash`, `rows` or `watermark`
  differs from `previous.state`'s, or there is none (so a changed configuration stores a fresh `state`, as a first
  fetch does), else `previous.state`'s; `queriedAt` is this fetch's `before`.
- **A forced fetch** never skips, and stores its `state` as a first fetch does (`seenAt` its own `after`), on every
  platform: on EmDash and Relay it has no `previous`, and WordPress, where `force` is explicit, does the same.
- Without `watermark` there is no check and no `state`, as before.

Why this is enough: the writes that give a column one value (one second, one minute, or one date) happen within one
tick of each other, whether the column truncates (`CURRENT_TIMESTAMP`) or rounds (a `DATETIME(0)` given `12:00:00.7`
stores `12:00:01`; `smalldatetime` rounds to the minute). `seenAt` comes after one of them, so by `seenAt` plus one
tick all of them have happened, and a fetch whose rows were fixed after that (`queriedAt`) has read them. The clock is
compared only with itself, never with the maximum: a `DATETIME` or `timestamp` column holds whatever zone the
application writes (WordPress's `post_modified` is the site's local time), so the maximum can't be compared with the
server's clock. The cost is one more run of the query after each change, at least a tick later, before fetches skip
again. `docs/shared/sql-fixtures/clock.json` pins this decision offline, the rounding and the boundary included.

```json
{
  "configHash": "<64 hex>",
  "rows": 1342,
  "watermark": "2026-11-29 18:02:11.123456",
  "seenAt": "2026-11-29T18:02:14.204511Z",
  "queriedAt": "2026-11-29T18:17:14.004398Z"
}
```

`configHash` is the SHA-256 (lowercase hex) of the parsed configuration with its defaults filled in and without
`credentials`, as compact JSON in the field order of section 2.

It catches an insert or an update that raises the watermark (the maximum changes), a delete (the count changes), a
delete plus an update (the maximum rises), and, through the clock, a write in the same tick of the column as the last
fetch's maximum. It misses:

- an update that doesn't touch the watermark column;
- a delete plus an insert that leaves both values equal;
- a write that commits late: the watermark is the time (or number) a write *set*, not the time it committed, so a
  transaction that sets `updated_at = now()` and commits after a fetch that already ran the query a tick later raises
  nothing, and long write transactions make this likelier;
- writes that don't set the column in the order they reach the server: writers whose clocks differ from each other
  (the application on two hosts, or the application and the database), or a value computed well before its write
  reaches the server. A clock that is ahead of or behind the server's by a constant amount is harmless;
- an offset that changes: a clock that steps (an NTP correction) by more than a tick between two fetches, and
  daylight saving time: a column in local time misses updates in the hour after the clocks go back, because the
  values fall below the stored maximum (WordPress's `post_modified` is such a column).

The docs say to use a column that every write sets from the database's clock, at a fine precision: MySQL
`DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)` (plain `ON UPDATE CURRENT_TIMESTAMP` keeps
whole seconds), a PostgreSQL `timestamptz` set by a trigger to `clock_timestamp()`, a SQL Server `datetime2(7)` set to
`SYSUTCDATETIME()`; or a version number taken from a sequence. They say what it misses, next to that advice, and that
a regular forced run reads everything.

- **Consistency.** MySQL and PostgreSQL run the check and the query in one repeatable-read snapshot, and Oracle in one
  read-only transaction, so they describe
  the same rows. SQL Server has no such transaction here, so the check runs first: a write between the check and the
  query can only make the next fetch run the query again, never skip a change.
- **Cost.** The check runs the query inside an aggregate. The engines can usually skip reading the selected columns,
  but a complex query still costs about one run of itself. It never transfers rows, and it counts against the same
  120 s total (section 6). The docs say to set a watermark only when most runs find nothing new.
- **Limits.** The watermark column's type must have `MAX`: a number, a date, a date and time, or a string; not `json`,
  `bool` or `uuid` on PostgreSQL. A time of day and a `YEAR` are refused (the tick, above). A failed check is
  `QUERY_FAILED` with the server's message, and the connector adds a hint when it can name the cause:
  - **A final `;`** can't be wrapped on any engine: the hint names the semicolon when the query, with trailing
    whitespace removed, ends in `;`. A `;` followed by a comment (`SELECT 1; -- note`) gets the server's message only.
  - **SQL Server** can't put these inside `FROM ( … ) AS flux_watermark`, though it runs them as a query, and the
    hint names the cause:
    - a final `ORDER BY` without `TOP` or `OFFSET` (error 1033): "remove the ORDER BY, or end it with OFFSET 0 ROWS";
    - a CTE, a query starting with `WITH` or `;WITH` (after whitespace and comments): "put the query in a view and
      read the view";
    - a final `OPTION (…)`: "remove the OPTION hint";
    - `EXEC`, or a batch (`SET NOCOUNT ON; SELECT …`): "rewrite it as one SELECT, or remove the watermark";
    - `FOR JSON` or `FOR XML`, whose result column has no name (error 8155): "a watermark doesn't apply to a FOR JSON
      or FOR XML query; remove the watermark".

    Only the CTE can move into a view: SQL Server refuses the others in a view too. The hint is chosen from the
    query's text (its first keyword, a final `ORDER BY`, `OPTION` or `FOR`) and the error number; otherwise the
    message is the server's alone. Task 3 tests each of these. MySQL 8 and later, MariaDB 10.2 and later, and
    PostgreSQL accept a CTE in a derived table, so only SQL Server is affected.
  - **Two columns with one name** fail in the check, before section 3.2's own rule, with the server's message: MySQL
    and MariaDB error 1060 ("Duplicate column name"), SQL Server error 8156. PostgreSQL wraps them, and fails the
    check ("column reference … is ambiguous") only when the watermark is the duplicated name; otherwise the query
    fails as section 3.2 says. The hint names the duplicated column and says to use `AS`. Oracle's check succeeds when
    the duplicated name isn't the watermark, and section 3.2's rule then refuses the columns.
- **Not an incremental fetch.** Only rows above the watermark would make the staged file hold some rows, and a source
  whose "Missing entries" setting trashes or deletes missing entries would remove every row not in it. A full file
  with a cheap skip keeps the import, missing-entries and rollback rules exactly as they are.
- **State on each platform.** EmDash: `LastFetch.state` (section 4.1). WordPress: `LastFetch::$state`, a flat array
  of strings and finite numbers, which `LastFetch::validState` already accepts. Relay: `meta.state`, which Relay keeps
  per connection and drops when the connection's settings change.

- **Drupal** (Wave 7, section 2.24). `state` is `{ url, entityType, bundle, language, include, auth, updated, fullAt }`.
  The check, the newest `changed` (one request, unfiltered), runs on every fetch, after the sign-in check with `basic`; an equal `state` with `fullAt` under 24
  hours old is unchanged, unless forced. No count: deletions, and edits of related entities, wait for the 24-hour full
  fetch.

### 4.1 On EmDash

The last successful fetch is the source's `lastFetch` (`LastFetch`, `packages/emdash/src/sources/fetcher.ts`), which
the provider gets back as `previous` (absent with `force`, or once its staged file is gone):

| `LastFetch` field | Connectors set |
| --- | --- |
| `at` | the fetch time (`now()`) |
| `status` | `200`, always (it is the HTTP status for URL sources) |
| `sha256`, `bytes`, `uploadId` | from `stage`'s result for a changed fetch; `previous`'s for an unchanged one |
| `state` | FTP, FTPS, SFTP: `{ "path": "<the configured directory joined with the file's name>", "size": <bytes>, "mtime": <modification time, Unix seconds> }`, without `mtime` when the server reports none. `path` is the directory part of the configured `path` joined with the chosen file's name, as configured (a relative path stays relative, not resolved against the login directory), so it is the same on every fetch and on both platforms. SQL kinds: `{ "configHash", "rows", "watermark"?, "seenAt", "queriedAt" }` with `watermark` set (section 4), none without it. GraphQL: none. Google Sheets: `{ "spreadsheet", "sheetId", "headerRow", "modifiedTime"? }`; Airtable: `{ "base", "table", "view", "since", "fullAt" }`; S3, Google Drive, Dropbox and OneDrive: `{ "path", "size", "mtime", "etag" }`; Notion: `{ "dataSource", "content", "archived", "startedAt", "fullAt", "stableHash" }` (section 4). Contentful, Sanity, Strapi and Ghost: the configuration fields, `count`, `updated` and `fullAt` (Contentful also `assetCount` and `assetUpdated`; section 4).WordPress: `{ "startedAt", "fullAt", "configHash", "count", "inboxMark" }` in `rest` mode (section 4.3), `{ "upload", "configHash" }` in `wxr` mode (section 2.18). Shopify and WooCommerce: `{ "startedAt", "fullAt", "configHash", "count", "inboxMark" }` (section 4.3). Odoo: `{ "url", "database", "resource", "lang", "websiteId", "count", "updated", "fullAt" }` (section 2.21.3). |
| `etag`, `lastModified`, `records` | not set by connectors (`records` is the core's, kept from `previous`) |

`state` is an optional object of strings and finite numbers; the core stores it, hands it back as `previous.state`,
refuses any other shape (`PROVIDER_BAD_RESULT`), and never shows it in a tool or overview. A file connector compares
`previous.state` with the file it would choose now: path, size and `mtime` all equal is unchanged, and it returns
`{ changed: false, fetch: { ...previous, at } }` without downloading. Otherwise it downloads, stages, and compares the
SHA-256 with `previous.sha256`: equal returns `changed: false` with `previous`'s file and the new `state`; different
returns `changed: true` with the new file and `state`.

A SQL kind with `watermark` compares `previous.state` with its check's result the same way: equal (the same
`configHash`, `rows` and `watermark`, with `queriedAt` at least a tick after `seenAt`, section 4) is unchanged,
`{ changed: false, fetch: { ...previous, at } }`, without running the query. Otherwise it
runs the query, stages, and compares the SHA-256 with `previous.sha256` as a file connector does, with the new `state`
either way.

### 4.2 Extension inputs

Wave 3 gives providers two inputs on both platforms (design appendix §3.1 and §3.2). Both are dormant until Flux
Importer Pro uses them; a site without Pro behaves as before.

- **Guarded HTTP.** On EmDash, `ProviderContext` gains `fetch(url, { method: "GET" | "POST", headers, body?, signal? })`
  and the core exports `createExtensionFetch()`, which builds the same function for an extension's routes (pickers).
  It makes the free URL source's checks (`sources/net.ts`): `http`/`https` only, no user name or password, at most
  2,048 characters, blocked names (`localhost`, `metadata.google.internal`, `*.internal` and the rest), and every
  resolved address public unless the site allows private networks (`allowPrivateNetwork()`, in development). It
  always sends `redirect: "manual"`, returns a `3xx` as it is, refuses an opaque redirect with `URL_BLOCKED`, and
  doesn't buffer the body. On WordPress, `FluxImporter\Sources\Url\GuardedHttp::request()` does the same with
  `UrlGuard::forSite()` (private networks on `local` and `development` sites), pinning the checked address with
  `CURLOPT_RESOLVE` and streaming the body. S3 and GraphQL send every request through it (D15).
- **The previous output.** On EmDash, `ProviderFetchInput` gains `readPrevious(): Promise<ReadableStream<Uint8Array> |
  null>`, which opens `previous.uploadId`'s staged file, read-only; on WordPress, `FetchStepInput::previousFile()` gives
  the absolute path of `previous->stagedId`'s staged file, which providers only read. Both answer `null` without
  `previous` (so always with `force`) or when the file is gone. Notion reads it to reuse page content (section 4).

Wave 5 adds a third (design appendix `docs/superpowers/specs/2026-12-23-pro-integrations-wave-5-design.md` §10.3),
dormant until Flux Importer Pro uses it too:

- **A file field's upload.** On EmDash, `ProviderFetchInput` gains `readFile(field): Promise<ReadableStream<Uint8Array>>`,
  which opens the staged upload a `file` field (section 2.8) names, read-only, and can be called more than once (the
  WXR reader makes two passes, section 2.18). On WordPress, `FetchStepInput::file($field)` gives the absolute path of
  that upload in the plugin's protected uploads folder, which providers only read. A field with no upload, or an
  upload that is gone, is `BAD_CONFIG` ("Upload the file again"), raised by the core when the provider calls
  `readFile(field)` / `file($field)` for it, never before the provider runs: a provider that doesn't need the field
  (`wordpress` in `rest` mode) never calls it. The provider never learns where the core keeps the file on EmDash, and
  never writes to it on either platform. Pickers have the same reader (section 2.8).

### 4.3 List and reuse

Wave 5 (design appendix `docs/superpowers/specs/2026-12-23-pro-integrations-wave-5-design.md` §8). Every Wave 5
connector that reads an API incrementally cites this section: `wordpress` in `rest` mode (section 2.18) in train 5B,
and `shopify` and `woocommerce` in train 5C. Push hints (train 5D) join it as sections 11.4 and 11.5 say. The
numbered list is the appendix's §8 word for word, with its section references pointed at the appendix:

One shared helper gives WordPress REST, Shopify and WooCommerce the same rules: `packages/connectors/src/api/mirror.ts`
on EmDash and `Connectors/Api/Mirror.php` in WordPress Pro.

1. **List** every ID with its modified time.
2. **Decide which records changed.** A record is changed when:
   - its ID is new;
   - its modified time differs;
   - its modified time is within 60 s before the previous fetch's `startedAt`;
   - or push hinted it (appendix §9).

   Records gone from the listing are gone from the output.
3. **Fetch** changed records in batches.
4. **Reuse** every other line from the previous output, byte for byte.
5. **Order** the output by ID, so equal content gives an equal file.
6. **Full refresh** is due with no previous output, with `force`, on a changed configuration (`configHash`), 24 hours
   after `fullAt`, or with the inbox's `overflow` set (appendix §9.4).
7. **Unchanged.** Nothing changed and nothing gone keeps the previous file.
8. **State:** `{ startedAt, fullAt, configHash, count, inboxMark }`. `inboxMark` is the inbox sequence number the fetch
   read up to (appendix §9.4), or 0.

**Exact rules**, which `docs/shared/fixtures/connectors/mirror/` pins without any API (each connector's own fixtures
pin its listing and batch requests):

- **The plan**, decided before any listing, in this order:
  1. `full` when there is no previous output (`readPrevious` / `previousFile()` answers `null`, which is always the
     case with `force`), when `force` is set, when `previous.state` lacks one of the five keys or has one of the wrong
     type (a full refresh, not an error), when `previous.state.configHash` differs from this fetch's,
     when the fetch starts 24 hours or more after `previous.state.fullAt` (exactly 24 hours is due), or when the
     inbox's `overflow` is set. A full fetch reads every record the connector's own way, with no listing.
  2. `hint-only` when the inbox gave 1 to 250 rows (rows, not distinct IDs) and none of the above holds (appendix
     §9.4). There is no listing: the hinted IDs are read again and every other previous line is reused.
  3. Otherwise `list`: the listing, then the changed records.
- **IDs and times.** The helper is given each record's ID key and modified-time key (WordPress: `_id` and
  `modified_gmt`). IDs are JSON numbers, compared as numbers, or strings, compared by UTF-16 code units, so `9` comes
  before `10` but `"10"` comes before `"9"`; a connector whose API has numeric IDs gives numbers. The listing's
  modified time is written exactly as the connector writes it in a record (WordPress: `modified_gmt` with `Z`), and
  "differs" is a comparison of those strings. "Within 60 s before `startedAt`" is the modified time, read as an
  instant, at or after `previous.state.startedAt` minus 60 s, so times after the start count too.
- **The listing** may give an ID more than once (a post published while the pages were read moves the others by one):
  it counts once, with its first modified time. An ID the previous output has and the listing doesn't is confirmed
  before it counts as gone (below).
- **Confirming.** A listing read in pages can leave out a post that is still there: a post deleted between two pages
  moves the rest back by one, so the first post of the next page is never read, and a post published meanwhile keeps
  the page total as it was (section 2.18.6). So the IDs the previous output has and the listing doesn't
  (`plan.confirm`, ascending) are requested after the changed records' batches, in batches of the same request, never
  mixed into them (WordPress: `ceil(n/100)` requests for `n` IDs). An ID the batch returns is kept, with the line the
  batch gives, as a changed record's; only an ID it doesn't return is gone.
- **Changed records** are fetched in ascending ID order, in batches the connector sets (WordPress: 100 IDs a request).
  A changed or hinted ID that the batch doesn't return (deleted or unpublished since the listing) is gone too. A
  hinted ID that the listing doesn't have isn't fetched as a changed record: it is confirmed when the previous output
  has it (above), and is gone otherwise.
- **The records the helper is given** may come in any order (a fixture's `fetched.jsonl` is in any order), and the
  helper orders the output itself. An implementation may stream instead when its input is already ascending, as
  WordPress's full fetches and batches are (`orderby=id&order=asc`), and must buffer and sort when it isn't.
- **The output** is every remaining ID in ascending order: a fetched record's new line, or the previous line byte for
  byte. A full fetch's records are ordered the same way, so a full fetch and a reuse give the same bytes whenever
  nothing changed in between.
- **Unchanged.** The plan fetched nothing and confirmed nothing, or the output's bytes equal the previous output's: the
  fetch is unchanged (`{ changed: false, fetch: { ...previous, at } }` on EmDash), with the new `state`. A fetch with
  `force` is never unchanged, on either platform, even when its bytes equal the previous output's (`force`), since
  `force` is how an admin re-imports after fixing a template.
- **State.** `startedAt` is this fetch's start; `fullAt` is this fetch's start after a full fetch, else
  `previous.state.fullAt`; `configHash` is this fetch's; `count` is the number of output records; `inboxMark` is the
  inbox's `seq` that the fetch read up to, or 0 for a source without push. A full plan with hints, overflow
  included, still records the inbox's `seq`, since the full fetch covered every hinted row (`overflow-full`). Times
  are ISO 8601 UTC instants with milliseconds.
- **Not a partial feed.** The output is always the whole feed, so the missing-entries and rollback rules apply as for
  any full fetch (`template-format.md` §10). Records gone from it follow `rules.missing`, which by default leaves them.

D39 records why this can't be exact between full refreshes for WordPress term renames and WooCommerce variations.

## 5. Limits

- The limit is the site's upload limit: on EmDash `maxSourceBytes` (default 50 MiB), and `maxXlsxBytes` for an `.xlsx`
  file, as for uploads; on WordPress `wp_max_upload_size()`. Relay has its own limit (section 8.6), and the site still
  applies its own to what Relay returns.
- A file whose listed size is over the limit is refused with `TOO_LARGE` before downloading. A download or a JSON Lines
  result that grows past the limit is stopped and refused with `TOO_LARGE`. A SQL kind counts the JSON Lines bytes as
  it writes them; past the limit it stops reading and closes the connection without reading the rest: mysql2
  `connection.destroy()`; `mysqli::close()` without freeing the result first, since `mysqli_free_result` on an
  unbuffered (`MYSQLI_USE_RESULT`) result reads every remaining row (`KILL QUERY <thread id>` from a second connection
  also works, error 1317); PostgreSQL stops fetching and closes. The server then stops the query, or its own time
  limit does (section 6).
- A paged URL source (`source.paging`) applies the limit to the total of the bytes received over all pages, not to
  each page and not to the merged file, whose size can differ. Over it is `TOO_LARGE` for the whole fetch.
- A failed fetch leaves no staged file and doesn't change the last successful fetch, so nothing is imported from a
  partial file.
- **API connectors** (Google Sheets, Airtable, Notion) count the bytes they write against the site's limit and stop
  with `TOO_LARGE` past it (section 3.3). Their other budgets: Sheets reads blocks of at most 50,000 cells
  (section 2.6), Airtable pages of 100 records at most 4 requests a second (section 2.7), Notion pages of 100 at least
  350 ms apart (section 2.11). Waits for rate limits count against the total of section 6.
- **GraphQL** applies the limit to the bytes received over all pages, as a paged URL source does, and **S3** to the
  object's listed `Size` and the bytes downloaded, as for files.
- **Google Drive, Dropbox, OneDrive** (Wave 7) refuse a listed size over the limit before any download. The output
  streams with the listed size as its length, and the three declare `streamsWithKnownLength`, so EmDash on Workers
  keeps the site's full limit, as for S3. A download's `Content-Length`, when there is one, must equal the listed size,
  except on a compressed answer (a `Content-Encoding` other than `identity`), where it is ignored and the decoded bytes
  are counted (D69).
- **Contentful, Sanity, Strapi, Ghost** (Wave 6, design appendix §4.6) count the bytes they write, as the other API
  connectors do, and Sanity counts the bytes of the records it holds for its key union (section 2.15) against the same
  limit. 15 s per request and 120 s per fetch apply as for every API connector (section 6). A converted rich-text field
  over EmDash's 512 KiB HTML limit per field (`MAX_PORTABLE_TEXT_SOURCE_BYTES`) fails that record, not the fetch, as any
  oversized HTML does today.
- **Odoo** (section 2.21) counts the bytes it writes as the Wave 6 connectors do, with their cap on one answer and,
  on Workers, `min(maxBytes, bufferBytes)`.
- **One answer** of a Wave 6 connector (Contentful, Sanity, Strapi, Ghost), and of Shopify and WooCommerce (Wave 5),
  is at most `max(8 MiB, maxBytes)` bytes, and one of its picker requests at most 8 MiB. Past the cap the fetch or the picker is `TOO_LARGE`, naming the host, with
  no further request.
- **Akeneo** (Wave 7) counts the bytes of the records it holds until the product listing ends (section 2.22).
- **Webflow** (Wave 7) counts the bytes it writes, as the other API connectors do. One answer is at most
  `max(8 MiB, maxBytes)` bytes and a picker's at most 8 MiB, else `TOO_LARGE` naming the host.
- **On Workers** every API connector but S3 builds its output in memory, or streams it without a known length, which
  the core then buffers, within 128 MB per isolate. So from Wave 6, Pro's `providerFor` passes each of them
  `min(limits.maxBytes, limits.bufferBytes)` as `maxBytes` on Workers (`limits.bufferBytes` is the core's 32 MiB
  Workers cap), and `limits.maxBytes` on Node as before; each, Wave 1's and Wave 3's included, stops with `TOO_LARGE`
  past `maxBytes` instead of running out of memory. S3 and the drives stream the file with its length known
  (`streamsWithKnownLength`), which the core writes to storage without buffering, so it keeps `limits.maxBytes` on
  Workers too. WordPress export files are buffered like the rest.
- **Requests per fetch** on Workers, which allow 50 external subrequests per invocation on the Free plan and 10,000 on
  Paid (<https://developers.cloudflare.com/workers/platform/limits/>; calls to Cloudflare services such as R2 and D1
  have their own limit). Media downloads happen later, in the import job, not in the fetch. A scheduled tick launches
  at most one fetch, so a fetch has the invocation's 50 to itself.
  - **DNS.** The guard resolves each host by DNS over HTTPS, one subrequest for A and one for AAAA, and keeps the
    answer for its TTL within the route call or cron task (`dohResolver` in the core's `sources/net.ts`). Only the
    sources that send their requests through the guard pay for it (S3, GraphQL, Strapi, Ghost, WordPress,
    WooCommerce, Akeneo, Drupal): 2 subrequests for the one host, and 2 more each time its TTL runs out during the fetch. The
    sources pinned to their own hosts (Google Sheets, Airtable, Notion, Contentful, Sanity, Shopify) use the plain
    `fetch`, whose DNS costs no subrequest (`providers.ts` in Pro).
  - **The licence check.** Every Pro fetch passes the licence gate first; when the cached answer is older than
    `checkAgainAfter` (7 days, `licence-api.md` §5) it asks the licence service, one subrequest (two when the site's
    host moved and is activated first). The counts below include one.
  - **OAuth.** A fetch whose credential's token must be refreshed spends one more subrequest on the token request,
    and 2 on DNS when the token host isn't resolved yet (the core's token source uses the guarded fetch, section
    10.5). The counts below leave this out; the GraphQL row names it.
  - Retries (a `429` waited out, a `5xx` tried again) add one request each. The counts below assume none.

  | Source | Requests for `n` records | Within 50 (Workers Free) | Within 10,000 (Workers Paid) |
  | --- | --- | --- | --- |
  | Airtable | 1 licence + 1 schema + `ceil(n / 100)`, + 1 check on a run that isn't full (section 4) | about 4,700 records (1 + 1 + 1 + 47 = 50) | the 120 s total and the size limit bind first |
  | GraphQL | 1 licence + 2 DNS + one per page; offset paging adds the empty page that stops it | about 45 pages, whatever their size: 47 by cursor (1 + 2 + 47), 46 by offset (1 + 2 + 46 + 1), 3 fewer when an OAuth token is refreshed during the fetch | the 120 s total and the size limit bind first |
  | Notion | 1 licence + 1 schema + `ceil(n / 100)` + one per relation cut short or people list of 25 or more; with content, + at least one per page, one more for each further 100 blocks and for each block with children | without content, about 4,800 pages (1 + 1 + 48 = 50) when no relation or people list is cut short; with content, at most 47 pages (1 + 1 + 1 + 47 = 50), fewer when pages have nested blocks | 240 s binds first (section 2.11) |
  | Contentful | 1 licence + 2 checks + 1 schema + tag pages (usually 1) + `ceil(n / 100)` (more after halving) | about 4,500 entries (1 + 2 + 1 + 1 + 45 = 50) | about 1,000,000, so the 120 s total and the size limit bind first |
  | Sanity | 1 licence + 1 check + `floor(n / 500) + 1` document queries + one assets query per page with assets (`ceil(n / 500)` at most), + `ceil(n / 500)` translation queries with `baseLanguage` | about 11,500 documents: 11,999 fit (1 + 1 + 24 + 24 = 50), 12,000 don't; with translations about 7,500: 7,999 fit (1 + 1 + 16 + 32 = 50) | the time and size limits bind first |
  | Strapi | 1 licence + 2 DNS + 1 check + `ceil(n / 100)` (more if `maxLimit` is lower) | about 4,600 entries (1 + 2 + 1 + 46 = 50) | the time and size limits bind first |
  | Ghost | 1 licence + 2 DNS + 1 check + `ceil(n / 100)` | about 4,600 posts (1 + 2 + 1 + 46 = 50) | the time and size limits bind first |
  | WordPress (`rest`) | full: 1 licence + 2 DNS + 1 or 2 discovery + 2 + `ceil(n / 100)`; list: the same + `ceil(changed / 100)` + `ceil(confirm / 100)`, the listing taking `ceil(n / 100)` and `confirm` being the previous posts the listing left out (section 4.3, "Confirming"; usually 0) | about 4,200 posts, every run (1 + 2 + 2 + 2 + 42 + 1 = 50 with one batch of changes), since the listing alone needs `ceil(n / 100)`; near that, a run with a post gone needs one more and fails until the next full refresh | the 240 s total and the size limit bind first |
  | WordPress (`wxr`) | 1 licence: the upload is read from the site's storage | any size within the upload limit | the same |
  | Shopify (products) | full: 1 licence + `ceil(n / 5)` + the follow-ups (one per 100 variants past 10, one each for media past 10 and collections past 10); list: 1 licence + `ceil(n / 250)` + `ceil(changed / 5)` + their follow-ups; no DNS, since Shopify uses the plain fetch (section 2.19.8) | about 240 simple products on a full fetch (1 + 49 = 50 allows 245 with no follow-up); a list fetch with few changes, about 10,000 | the 240 s total and Shopify's bucket bind first (section 2.19.5) |
  | Odoo (products, JSON-2) | 1 licence + 2 DNS + 1 version + 1 `fields_get` + 2 check + `floor(n / 100) + 1` pages + the related reads (section 2.21.3); JSON-RPC 2 more | about 3,800 products without categories, gallery images or variant attributes (the variants' read is one request per 1,000 IDs, and so is each other related read) | the 120 s total and the size limit bind first |
  | WooCommerce (products) | full: 1 licence + 2 DNS + 1 or 2 discovery + `ceil(n / 100)` + one per page of each variable product's variations; list: the same discovery + `ceil(n / 100)` + `ceil(changed / 100)` + `ceil(left out / 100)` (section 4.3, "Confirming") + the variation pages of the changed and confirmed variable products | about 4,500 simple products (1 + 2 + 2 + 45 = 50), or about 45 variable ones of up to 100 variations each (1 + 2 + 1 + 1 + 45 = 50 with one discovery request, 44 with two) | the 240 s total binds first (section 2.20.4) |
  | Webflow | 1 licence + 1 check + 1 schema + `floor(n / 100) + 1` item pages, at least 1 s apart | 4,699 items (1 + 1 + 1 + 47 = 50) | about 23,000 items: the 240 s total binds first |
  | Drupal | 1 licence + 2 DNS + 1 sign-in check (`basic` only) + 1 check + 1 (page 1 again with the derived `include`) + `ceil(n / 50)` | about 2,200 entities (`basic`: 1 + 2 + 1 + 1 + 1 + 44 = 50), fewer when access thins pages | the time and size limits bind first |
  | HubSpot (`blog`) | 1 licence + 1 check + `ceil(authors / 100)` + `ceil(tags / 100)` + `ceil(n / 20)` (at least 1 each) | about 900 posts | the 120 s total and the size limit bind first |
  | HubSpot (`hubdb`) | 1 licence + 1 table + one per page of HubSpot's own size (no `limit` sent) | 48 pages of rows | the same |
  | HubSpot (`crm`) | 1 licence + `ceil(n / 10)` | about 490 objects (1 + 49 = 50) | the same |

  The drives (Wave 7) add these rows. A listing page holds 1,000 entries on Google Drive (Dropbox and OneDrive choose
  their own page size), so a fetch stays far inside 50.

  | Source | Requests for one fetch |
  | --- | --- |
  | Google Drive | 1 licence + 1 token (when not cached) + 1 metadata request or the listing pages + 1 download; + 1 request and 2 DNS for a redirect hop |
  | Dropbox | 1 licence + 1 metadata request or the listing pages + 1 download; + 3 when the OAuth token refreshes (the token request and 2 DNS) |
  | OneDrive | 1 licence + 1 metadata request or the listing pages + 1 item read + 2 DNS + 1 download; + 3 when the OAuth token refreshes |

  A fetch past 50 on Workers Free fails with `CONNECT_FAILED` naming the subrequest limit, and the docs say large
  migrations on Workers need the Paid plan (owner question 5). CPU time counts as well: the converters are linear in
  the input. A WordPress export past EmDash's default 50 MiB `maxSourceBytes` is refused with `TOO_LARGE`; the docs
  say Tools → Export can split it by post type or by date, and each part can be its own source.

## 6. Timeouts

The same as URL sources (`packages/emdash/src/sources/fetcher.ts`):

- **Connect: 15 s**, covering DNS, TCP, TLS and login, until the connector can list or query.
- **Total: 120 s** for the whole fetch, the transfer or the query included.

Either one running out is `TIMEOUT`, and the connection is closed.

A paged URL source (`source.paging`) applies the 15 s connect timeout to each page request, and the 120 s total to all
of its requests together. Any failure on any page fails the whole fetch, and nothing is staged.

The API connectors (Google Sheets, Airtable, GraphQL, Notion, WordPress, Shopify, WooCommerce, Webflow), S3 and the drives apply both per request and per fetch: 15 s to
connect to each request, until its response headers arrive, and 120 s for the whole fetch, every request and every wait
for a rate limit included. On WordPress the 120 s are summed over the fetch's steps (D8).

A provider may declare a total of up to 270 s (`totalMs` on EmDash's `SourceProvider`, 120,000 to 270,000; WordPress's
`DeclaresLimits::totalSeconds()`, 120 to 270). A larger value is refused when the provider registers. 270 s stays under
Node's default `server.requestTimeout` of 300 s (<https://nodejs.org/api/http.html#serverrequesttimeout>), and EmDash
fetches inside the admin's request. Notion declares 240 s (D17), and so does WordPress (section 2.18), whose first
fetch of a large site and WXR reading at the size limit need it, and so do Shopify and WooCommerce (sections 2.19.5
and 2.20.4), whose first fetch of a large store, waits for Shopify's bucket included, needs it, and Webflow (section
2.23), paced at one request a second. Per-request limits don't change.

**SQL kinds.** The connect limit covers session setup too (section 3.2). The watermark check counts against the total.
MySQL, MariaDB and PostgreSQL also set the server's own limit, so a statement the client gave up on doesn't keep
running on the server. These limits apply to each statement, so the connector sets them again right before every
statement that can run long: the watermark check, the query (MySQL, MariaDB) or `DECLARE` (PostgreSQL), and each
`FETCH`. Each time the limit is the time left of the total (on WordPress, of the step), so the check and the query
together never run past it:

- MySQL `max_execution_time` (milliseconds, at least 1);
- MariaDB `max_statement_time` (seconds, rounded up, at least 1);
- PostgreSQL `statement_timeout` (milliseconds, at least 1), with `idle_in_transaction_session_timeout` at 120 s to
  close a session whose reader stalls.

Oracle has no such server setting: node-oracledb's `connection.callTimeout` (milliseconds, the time left of the total)
limits each round trip on the client, and its `NJS-123` is `TIMEOUT`. The connect limit is `connectTimeout: 15`.

A limit of 0 means "no limit" on all three, so when no time is left the fetch fails with `TIMEOUT` without sending the
statement.

Driver settings: mysql2 `connectTimeout: 15000` and the query's `timeout` set to the time left; pg
`connectionTimeoutMillis: 15000`; `mysqli` `MYSQLI_OPT_CONNECT_TIMEOUT` and `MYSQLI_OPT_READ_TIMEOUT`, each the smaller
of its limit and the step's time left, rounded up to whole seconds; libpq `connect_timeout` (whole seconds, at least 2).

**WordPress, SQL kinds: one step.** A query can't resume in a new PHP request: its connection is gone, and a row offset
is unreliable without a stable order. So a MySQL or PostgreSQL fetch on WordPress runs whole in one step, not in the
resumable steps D8 describes for files (D19):

- its budget is `FetchLimits::stepBudget()` (20 s by default, `StepBudget::DEFAULT_SECONDS`), which the watermark
  check, the query and the write all fit in;
- when the step runs out, the fetch is `TIMEOUT` with the message "The query on host:port didn't finish within this
  site's N s step. Narrow the query, add a watermark column, or run it through Flux Relay, which has no step limit.";
- a part file left by a failed step is deleted, as for the other connectors.

## 7. Errors

Every failure has one of these codes and a message for the admin: what was tried (`host:port`, the path or "the
query") and the server's own message where there is one. Messages never contain a secret.

| Code | When |
| --- | --- |
| `CONNECT_FAILED` | The host can't be resolved or reached, refuses the connection, or the TLS or SSH handshake fails (certificate, a host key that doesn't match `hostKey` (section 2.3), no common cipher). |
| `AUTH_FAILED` | The server refuses the login: wrong user, password or key, or (SQL kinds) a database the login can't open or that doesn't exist; Oracle's unknown service name is `CONNECT_FAILED` instead. |
| `NOT_FOUND` | The file or directory doesn't exist, isn't readable, or nothing matches the glob. |
| `TOO_LARGE` | The file or result is over the limit (section 5). |
| `QUERY_FAILED` | The database reports an error for the query or the watermark check, the query returns no result set or more than one, a column is unnamed, duplicated or of an unsupported type, or a value can't be written (section 3.2). For GraphQL: an `errors` entry, a `data` that is null or missing, records that aren't there or aren't objects, a broken `pageInfo`, or a body that isn't a GraphQL response (section 2.10). |
| `TIMEOUT` | A timeout in section 6 ran out. |
| `RATE_LIMITED` | (API connectors) The API kept refusing for its rate limit, or the account's monthly allowance is used up, past the waits section 2.6, 2.7, 2.10 or 2.11 allows. The message quotes the API's own. |
| `TOO_MANY_PAGES` | (GraphQL) `maxPages` pages with records were fetched and the next page also has records, as `template-format.md` §10 defines it for URL paging. |
| `DRIVER_MISSING` | (WordPress only, status 503) This site's PHP has no extension for the engine: PostgreSQL with neither `pgsql` nor `pdo_pgsql`, or MySQL without `mysqli`. WordPress itself needs `mysqli`, but a site on another database (the SQLite integration, as on Playground) may lack it. |
| `PRO_REQUIRED` | (Wave 5, status 403, both platforms) A free core with no OAuth protocol registered (no Pro, or a Pro older than Wave 5) was asked to use an OAuth credential: a fetch of a source that names one, an OAuth route (section 10.2), or `ProviderContext.tokenSource` (WordPress: `FetchStepInput::tokens()`). The message says it "needs Flux Importer Pro". On EmDash a `ServiceError`, on WordPress a `ProviderError`, each with status 403. Without Pro there are no picker routes; a picker route of a Pro that registers no protocol answers it with `400`, as section 2.8 maps a problem the admin can fix, never `403`. With Pro installed, the licence gate's own `403` refusals (`LICENCE_*`) apply instead. |

For the API connectors, `CONNECT_FAILED` also covers a `5xx` answer that a retry didn't cure, a redirect (refused,
sections 2.6 and 2.7), and a second `LIST_RECORDS_ITERATOR_NOT_AVAILABLE` from Airtable; `AUTH_FAILED` a token or key
the service refuses, or a sheet or base the credential can't read; `NOT_FOUND` a tab, table or view that isn't there.
Sections 2.6, 2.7, 2.9, 2.10 and 2.11 map each answer, and their messages say what to do. Upstream text in a message goes through
`quoteSafely`, and no message holds a secret.

The Wave 7 drives add no code either: sections 2.27 to 2.29 map their answers.

Wave 6 adds no code. Contentful, Sanity, Strapi and Ghost (sections 2.14 to 2.17) use `BAD_CONFIG`, `CONNECT_FAILED`,
`AUTH_FAILED`, `NOT_FOUND`, `TOO_LARGE`, `TIMEOUT` and `RATE_LIMITED` as those sections map them. `BAD_CONFIG` also
covers a refused Strapi `populate` fragment, a Strapi 4 server, Sanity drafts without a token, a Sanity GROQ error and
a Ghost source with both keys or neither. `CONNECT_FAILED` also covers a guard refusal or a redirect of a
Strapi or Ghost URL. Ghost withholds its Content key and its current JWT from every quoted message, as stored secrets
are.

Wave 5's Shopify and WooCommerce (sections 2.19 and 2.20) add no code either. `QUERY_FAILED` also covers Shopify's
GraphQL errors, as for the GraphQL connector, and `AUTH_FAILED` a frozen, locked or refused Shopify store. A
WooCommerce key over `http` and a Shopify custom domain are `BAD_CONFIG`; the WooCommerce consumer secret is withheld
from every message as stored secrets are.

Wave 7's Odoo adds no code either: section 2.21.6 maps its answers.

How each engine's failures map:

| Code | MySQL, MariaDB | PostgreSQL |
| --- | --- | --- |
| `CONNECT_FAILED` | DNS, TCP or TLS failure; the server requires TLS and `encrypt` is `false`; `encrypt` is `true` and the server offers none | DNS, TCP or TLS failure; `encrypt` is `true` and the server refuses TLS (`sslmode` refused, or `S` not answered) |
| `AUTH_FAILED` | error 1045 (access denied), 1044 (database denied), 1049 (unknown database) | SQLSTATE `28P01`, `28000` (login refused), `3D000` (unknown database) |
| `QUERY_FAILED` | any other server error for the query or the check, or the result rules of section 3.2 | any other SQLSTATE for the check, `DECLARE` or `FETCH`, or the result rules of section 3.2 |
| `TIMEOUT` | the connect or total limit ran out, or the server's limit stopped the query (MySQL 3024, MariaDB 1969) | the connect or total limit ran out, or `statement_timeout` (SQLSTATE `57014`) |

An error before the session is ready (the login, or a step of section 3.2 before the check or the query) that the
table doesn't list is `CONNECT_FAILED`, with the server's text: for example MySQL 1130 (host not allowed), 1040 (too
many connections) and 3159 (insecure transport refused), and PostgreSQL `53300` (too many connections) and `42501` at
connect. PostgreSQL's refusal of a login that `pg_hba.conf` allows only over TLS is `28000`, so it is `AUTH_FAILED`;
its message adds, when `encrypt` is `false`, that the server may require TLS. MySQL's equivalent (3159, or a server
that requires TLS) stays `CONNECT_FAILED`, as the table says.

Oracle's failures map as follows (the codes are node-oracledb 26.1.0's against Oracle Database Free):

| Code | Oracle |
| --- | --- |
| `AUTH_FAILED` | `ORA-01017` (wrong password or unknown user) |
| `CONNECT_FAILED` | `NJS-533` (the server requires native network encryption, `ORA-12660`), with "This server requires Oracle native network encryption, which Flux Importer doesn't support: connect over TCPS (encrypt on)"; any other connect or session-setup failure (`NJS-503` refused, `NJS-506` TLS handshake, `NJS-518` unknown service, …), with section 2.26's TLS-listener hint where it says |
| `QUERY_FAILED` | an `ORA-` error for the check or the query (`ORA-01456` is a write in the read-only transaction), or the result rules of section 3.2 |
| `TIMEOUT` | `NJS-510` (the connect limit) or `NJS-123` (`callTimeout`), or the total limit ran out |

A server set to require native network encryption refuses a TCPS connection from Thin mode too, so there the hint's
advice needs the server to allow TCPS without it.

The SQL kinds' messages name `host:port` and "the query", and quote the server's text masked by `quoteSafely` (EmDash,
Relay) or `RemoteFiles::quote` (WordPress). A password never appears.

**`DRIVER_MISSING` on WordPress** (D20). The PostgreSQL kind is still listed, so the admin learns why it can't be used
and what to do: its form carries the notice "This site's PHP has no PostgreSQL extension (pgsql or pdo_pgsql). Ask
your host to enable one, or read PostgreSQL through Flux Relay (Sources → Add → Database through Flux Relay)." Saving
the source still works, so a host that adds the extension later needs no new setup. A fetch fails before any
connection with `DRIVER_MISSING` and the same text, which the run's error shows. The MySQL kind does the same on a
site without `mysqli`, with "This site's PHP has no mysqli extension. Ask your host to enable it, or read MySQL
through Flux Relay (Sources → Add → Database through Flux Relay)."

On EmDash these are the source's `lastError` codes (`ProviderError` codes). Configuration problems are refused before
any connection with `BAD_CONFIG`, an SFTP private key that can't be read or decrypted included (section 2.3), and so
is a Google service-account key that isn't one (section 2.6), a Google API that isn't enabled, an Excel file
stored in Drive, a GraphQL document with a mutation or subscription (section 2.10), an S3 bucket in another region
(section 2.9) and a Notion `validation_error` (section 2.11). Relay doesn't serve the API connectors, so section 8 doesn't change for them.

## 8. Flux Relay

Relay is a Node service, published as `ghcr.io/fluximporter/relay`, that runs the connectors next to the customer's
servers and serves their output over HTTPS. Its configuration file names each connection; a connection is a connector
configuration from section 2. Credentials stay in that file, on the customer's server. The rest of the file (tokens,
licence key, TLS) is described in Relay's own documentation.

Relay's configuration accepts `kind: "oracle"` (section 2.26) and serves it as the other SQL kinds, as JSON Lines; its
image carries `oracledb`, and no Oracle client. WordPress Pro's Relay setup names Oracle: "Database through Flux Relay
(SQL Server, MySQL, PostgreSQL, Oracle)".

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
- **Staged file.** A successful fetch replaces the staged file; an unchanged one (section 4, a SQL kind's watermark
  check included) keeps it and moves `Flux-Fetched-At`. A failed fetch keeps the last staged file and records the
  failure's code.

`GET` and `HEAD` read only the staged file, so they answer within milliseconds. That keeps every Relay response well
inside EmDash's 15 s limit for response headers (`FETCH_LIMITS.headersMs`, `packages/emdash/src/sources/fetcher.ts:24`),
which a fetch done during the request (up to 120 s, section 6) would break.

### 8.4 `GET /v1/sources/<name>`

`<name>` is a connection name: 1 to 64 characters of `a-z`, `0-9`, `_` and `-`, starting with a letter or digit.
Relay answers at once with the last staged file: `200` and its bytes.

| Header | Value |
| --- | --- |
| `Content-Type` | `application/jsonl` for a SQL kind; for a file, by its extension (`text/csv`, `application/json`, `application/jsonl`, `application/xml`, `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`), else `application/octet-stream`. Informational: the template's `source.format` decides how it is read. |
| `Content-Length` | The byte count. |
| `Content-Disposition` | `attachment; filename="<file name>"` (`query.jsonl` for a SQL kind). |
| `ETag` | `"<sha256>"`: the SHA-256 of the body, lowercase hex, in quotes (a strong ETag). |
| `Last-Modified` | The file's modification time, for file connectors that know it. Absent for a SQL kind. |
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

The SQL kinds (`sqlserver`, `mysql`, `postgres`, `oracle`) all map their failures this way: `CONNECT_FAILED`, `AUTH_FAILED`,
`QUERY_FAILED` and `TIMEOUT` are `503`, `TOO_LARGE` is `413`.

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
- **WordPress and the SQL kinds:** WordPress reads SQL Server through Relay, and PostgreSQL through Relay when its PHP
  has neither `pgsql` nor `pdo_pgsql`, and MySQL through Relay when it has no `mysqli` (section 7, `DRIVER_MISSING`).
  Relay also serves a database the web host can't reach. Its Relay setup (`RelaySetup`, ID `relay-sqlserver`, behaviour
  unchanged) is labelled "Database through Flux Relay (SQL Server, MySQL, PostgreSQL, Oracle)". Relay serves every SQL kind as
  JSON Lines from the same URL shape.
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
  still needs a public address (section 8.7). S3 and GraphQL follow the URL source's guard instead (D15).
- **D8 WordPress time limits (owner, 2026-11-30).** Handled per platform. WordPress runs a fetch in steps that fit the
  host's time limit and resumes downloads by offset (FTP and FTPS `REST`, an SFTP offset read, Relay's `Range` with
  `If-Range`, section 8.4), with the 120 s total summed over the steps (WordPress track plan, Decision P5). EmDash on
  Node runs a fetch within the limits of section 6; Workers sites read from Relay, whose requests never
  wait on a fetch (section 8.3).
- **D9 (controller call, accepted as written).** Implicit FTPS isn't supported (section 2.2); Relay's `GET /health` is
  unauthenticated and returns the version (section 8.2); Relay's `maxBytes` defaults to 50 MiB (section 8.6).
- **D12 (settled).** FTPS always verifies the server certificate, on both platforms. WordPress needs a verifying
  client instead of `ftp_ssl_connect`: cURL, one client for FTP and FTPS (section 2.2).
- **D13 (Wave 1, settled).** Presets are shared files (`docs/shared/presets/`) of ordinary templates keyed by roles,
  plus each role's match names and WordPress target; applying one gives an ordinary template, and no template key
  records the preset. The HTTPS API connectors write one new output kind, API records (section 3.3), which the import
  engines read with the existing JSON Lines reader. (Wave 1 design appendix §2 and §3.)
- **D14 (Wave 1, settled).** Airtable's incremental check can't be exact: `LAST_MODIFIED_TIME()` ignores deletions and
  computed fields, and Airtable has no cheap "table changed" call. So a one-request check skips an unchanged table,
  and a full fetch runs at least every 24 hours and with every `force` (section 4).
- **D15 Hosts the user types (Wave 3, owner, 2026-12-22).** The S3 endpoint and the GraphQL URL follow the free URL
  source's guard, not D7: public addresses only, private ones in development (`allowPrivateNetwork()` on EmDash, a
  `local` or `development` environment on WordPress), and no redirect followed (section 4.2). D7 was written for FTP,
  SFTP and SQL Server over raw TCP; S3 and GraphQL are HTTP to a URL the user types, the case the guard exists for,
  where cloud metadata endpoints are the classic target. EmDash's own meaning for `network:request:unrestricted` is
  "any public host". A MinIO on a customer's LAN would need an operator-side allowlist, set by whoever deploys the
  site, never in the admin; none exists yet. (Design appendix §6 and D1.)
- **D16 Attachment refresh (Wave 3, owner, 2026-12-22).** Attachment objects may carry `expiresAt` and `refresh`
  (section 3.3), and HTML images the same as `data-flux-attachment-*` attributes. Before a download that would come
  too late, or after one refused with `400`, `401`, `403`, `404` or `410`, the core asks the source's provider for a
  fresh URL once, then downloads it in the same run (`template-format.md` §12.2). A provider without
  `refreshAttachment`, or an upload, keeps Wave 1's "fetch the source again" message. (Design appendix §3.4.)
- **D17 Notion's total time and content reuse (Wave 3, owner, 2026-12-22).** Notion declares a 240 s total
  (section 6), because its rate limit makes 120 s too short for a first fetch with content. Later fetches reuse the
  content of pages whose `last_edited_time` didn't move and is more than 60 s older than the previous fetch, refresh
  all content every 24 hours and with every `force`, and decide "unchanged" by a hash that ignores signed URLs
  (section 4). Property changes are never stale. (Design appendix D2 and D5.)
- **D18 Watermark (Wave 2, owner, 2026-12-22).** Every SQL kind, SQL Server included, has an optional `watermark`
  column. It is a check that skips an unchanged query, never an incremental fetch, so the staged file always holds
  every row and the missing-entries and rollback rules don't change (section 4). A SQL Server source without it fetches
  exactly as before. A fetch skips only once the query has run a tick after the change was first seen, by the
  server's clock; the tick comes from the maximum's type, and a time of day or a year is refused (Wave 2 review).
- **D19 WordPress SQL fetch in one step (Wave 2, owner, 2026-12-22).** A MySQL or PostgreSQL fetch on WordPress runs
  whole in one step of the host's time budget, not in resumable steps as D8 describes for files: a query can't resume
  in a new request. Running out is `TIMEOUT`, with a message that offers a watermark or Relay (section 6).
- **D20 `DRIVER_MISSING` (Wave 2, owner, 2026-12-22).** A new error code, on WordPress only (status 503), for a PHP
  without the engine's extension (PostgreSQL without `pgsql` or `pdo_pgsql`, MySQL without `mysqli`). `BAD_CONFIG` would
  wrongly tell the admin their settings are wrong, and the fix (ask the host, or use Relay) is different (section 7).
- **D21 The free cores own the OAuth routes (Wave 5 D1, owner, 2026-12-23).** Extensions still get no public route of
  their own. The core owns both public routes, the OAuth callback and push, and their checks, in open code;
  extensions supply pure functions (section 10). Both public routes ship in the 5A core release (0.12.0, which
  also ships 5D), push dormant until 5D, so each EmDash site is asked for consent once. (Design appendix §16 D1.)
- **D22 On EmDash the OAuth callback is public (Wave 5 D3, owner, 2026-12-23).** A provider's redirect can't land on
  a private route. The binding to the admin's session moves to the private `oauth/complete`, which checks the
  record's `userId` and the tab secret (section 10.3). It meets RFC 9700's browser-binding aim with EmDash's route
  rules. (Design appendix §16 D3.)
- **D23 Tokens in the encrypted credential store (Wave 5 D6, owner, 2026-12-23).** Tokens live in the encrypted
  credential store on EmDash, not the KV cache Wave 4's EmDash Pro Task 40 planned, and in per-credential sealed
  options on WordPress (section 10.4). (Design appendix §16 D6.)
- **D24 Free-core additions for OAuth (Wave 5 D9, owner, 2026-12-23).** The free cores gain more than "only where the
  contract needs it": the credential kinds and their refusal, the `credential` field, token storage, the token source,
  the refresh lock and the refresh order, the state records and the routes. All of it is dormant without Pro; the only
  visible free change is that the two OAuth kinds are named and refused with `PRO_REQUIRED` (sections 7 and 10).
  (Design appendix §16 D9 and §10.)
- **D25 Wave 5 in one design, four release trains (Wave 5 D10, owner, 2026-12-23).** Wave 5 is designed in one
  document, so OAuth, list and reuse, and push are designed once, and it ships as four trains: 5A OAuth, 5B WordPress
  sync, 5C Shopify and WooCommerce, 5D push. (Design appendix §16 D10 and §1.1.)
- **D26 No hosted OAuth service (Wave 5 question 2, owner, 2026-12-23).** Flux runs no OAuth broker, token store or
  relay. Every sign-in, token and refresh stays on the customer's own site, and each customer brings their own OAuth
  client (section 10). (Design appendix §15, question 2.)
- **D27 Google sign-in for Sheets, with the Sheets scope only (Wave 5 question 3, owner, 2026-12-23).** The
  `google` profile asks for `spreadsheets.readonly`, which Google classes as sensitive, and never the restricted
  `drive.metadata.readonly`. So the OAuth path has no spreadsheet picker and no Drive `modifiedTime` skip
  (sections 2.6 and 10.6). (Design appendix §15, question 3.)
- **D28 The callback's `iss` follows RFC 9207 §2.4 (coordinator, 2026-12-23).** When the provider says it supports
  `iss` (in its metadata, `authorization_response_iss_parameter_supported: true`), a callback without `iss` is refused with `mixup`; when it doesn't say so, an absent `iss` is accepted; a
  present `iss` that isn't the profile's issuer is always refused. The protocol owns each profile's issuer and its
  `required` flag (`issuer(profile)`, section 10.3), and the core hard-codes none. Google says it supports `iss`, so
  Flux Importer Pro marks `google` `required`, and a `google` callback without `iss` is refused. The design appendix
  (§4.3) said to accept an absent `iss`. The cost: if Google ever omits `iss`, every Google sign-in fails with `mixup`;
  the remedy is to flip the `google` profile's flag in a Pro release, with no free-core release.
Where the Wave 6 design appendix (`docs/superpowers/specs/2026-12-23-pro-integrations-wave-6-design.md`) and this
contract differ, implementers follow this contract: D32 to D38 below record each departure, and sections 2.14 to 2.17,
3.5 and 4 state the rules as they stand.

- **D29 Dedicated CMS connectors (Wave 6, owner, 2026-12-23).** Contentful, Sanity, Strapi and Ghost each get a thin
  connector that writes API records (sections 2.14 to 2.17), plus one preset per CMS over it, rather than a preset over
  the URL source or the GraphQL connector. Over the URL source Contentful loses `includes` after the first page, so
  assets can't be resolved, and its rich text stays JSON; Sanity's `_id` paging isn't a URL paging kind; Strapi's
  Blocks are JSON and its media URLs relative; Ghost's members-only posts and newsletters need the Admin key's JWT,
  which a URL source can't mint. The presets still carry the field mapping. (Design appendix D1.)
- **D30 Rich text through HTML (Wave 6, owner, 2026-12-23).** Contentful Rich Text, Sanity Portable Text (not passed
  through to EmDash as Portable Text) and Strapi Blocks are converted to HTML in the Pro connectors, at fetch time, by
  one normative mapping each with exact-byte rules (section 3.5), pinned by shared fixtures as Notion's blocks are.
  EmDash turns the HTML into Portable Text with the core's existing converter; WordPress stores it through
  `wp_kses_post`. No free core gains a rich-text format, no vendor renderer is used, and Ghost needs no converter.
  Embedded entries, custom blocks other than images and code, and Ghost embed cards are dropped and documented.
  (Design appendix D3 and D10.)
- **D31 Change detection by count and newest time (Wave 6, owner, 2026-12-23).** The four CMS connectors can't tell
  exactly whether anything changed: a check of the record count and the newest update time (and Contentful's assets)
  skips an unchanged source, and a full fetch runs at least every 24 hours and with every `force`, as Airtable does
  (D14; section 4). (Design appendix D8.)
- **D32 Contentful preview in the EU (Wave 6, coordinator ruling on review I2, 2026-12-23).** `region` `eu` with `api`
  `preview` reads from `preview.eu.contentful.com`, which the Content Preview API reference gives as the EU base URL
  and the EU data residency page lists. This replaces the design appendix's F2 refusal (`BAD_CONFIG` "Preview isn't
  available for EU spaces yet"), which rested on the host not being documented.
- **D33 Contentful later pages on the configured environment (Wave 6, coordinator ruling on review I3, 2026-12-23).**
  The CDA documents `pages.next` without the environment segment (`/spaces/:space_id/entries?pageNext=…`). The
  connector reads only its `pageNext` value and requests `/spaces/{space}/environments/{environment}/entries` with
  `pageNext` and `limit`, so a source on an environment other than `master` never drifts to the space's default.
  The live check confirms the form (design appendix F3a).
- **D34 Strapi relative media under a path prefix (Wave 6, coordinator ruling on review I4, 2026-12-23).** A media
  `url` starting with `/` is made absolute against the whole base URL, path prefix included, by string concatenation:
  the base URL without a trailing `/`, then the path (`https://example.com/cms` + `/uploads/a.jpg` is
  `https://example.com/cms/uploads/a.jpg`). URL resolution (`new URL(path, base)`) would drop the prefix. Strapi served
  under a subpath behind a proxy stores `/uploads/…` relative to its own root, and its admin prefixes the backend URL
  the same way. The attachment ID is the SHA-256 of that absolute URL without its query and fragment (fix round 2 of
  the review, 2026-12-23): Strapi's S3 provider with a private ACL serves signed URLs that change on every fetch, and
  the ID must not. The download uses the URL as given. This replaces the design appendix §4.3's origin-only rule. A protocol-relative `url` (`//host/…`) is not such a path: it takes the base URL's scheme, and its ID is the SHA-256 of the resolved URL in the same way (ruling on the WordPress Pro Strapi review, 2026-12-23).
- **D35 The Sanity language filter (Wave 6, coordinator ruling on review I5, 2026-12-23).** Without `baseLanguage`, a
  document that has no language field passes the filter (`!defined(<languageField>) || <languageField> == $language`):
  a dataset that translates field by field has none, and the base-language source keeps documents written before the
  translation plugin was added. With `baseLanguage` (a translation source, document-level by definition) the filter is
  strict (`<languageField> == $language`), so an unlabelled document is never imported as a translation. The design
  appendix §4.2's strict filter alone would read nothing from a field-level dataset.
- **D36 The Wave 6 check runs on every fetch (Wave 6, implementer, confirmed by review, 2026-12-23).** The check of
  section 4 runs first on every fetch, with `force` and when a full fetch is due too, and its answer is always the new
  state's `count` and `updated`. Values from the full read could disagree with the check's (Strapi's `total`, Ghost's
  date format), and a full fetch can't give Contentful's asset count. It costs one request (two for Contentful), which
  section 5 counts. This refines the design appendix §4.5's "unless force … one check runs first".
- **D37 Contentful's refusals (Wave 6, implementer, confirmed by review, 2026-12-23).** A response over 7 MB halves
  `limit` 100, 50, 25, 12, 10, keeps the smaller `limit` for the rest of the fetch, and is `TOO_LARGE` at 10; the CDA
  lets `limit` change on a later cursor page. A `400 InvalidQuery` naming `unknownContentType` is `NOT_FOUND`, since
  the check's `entries` request answers it before the schema request could answer `404` (section 2.14).
- **D38 Sanity drafts need a token (Wave 6, review minor 6, 2026-12-23).** `perspective` `drafts` without a token is
  `BAD_CONFIG` before any request: "Reading drafts needs a token". Sanity may answer an anonymous drafts query with
  published documents only, and the user would believe drafts had been imported.

The Wave 6 owner questions (design appendix §14, questions 1 to 15) were all answered with their defaults on
2026-12-23: among them, one manual live check before the go that re-records the Contentful and Sanity exchanges (1),
both Ghost keys (3), email-only newsletters with the Admin key (4), large Workers migrations on the Paid plan (5),
Markdown bodies mapped as HTML by default (6), Strapi 5 only (8), drafts opt-in (10), dropped rich-text parts
documented (11), no OAuth in Wave 6 (14), and the appendix's D1 to D11 as recommended (15).
- **D39 List and reuse isn't exact between full refreshes (Wave 5 D5, owner, 2026-12-23).** A WordPress term
  renamed or a WooCommerce variation edited doesn't move its post's or product's modified time, so a reuse keeps the
  old name or variation until the next full refresh. Full refreshes run every 24 hours and with every `force`, and push
  hints map a variation to its parent (section 4.3; design appendix §8 and §9). (Design appendix §16 D5.)
  A full fetch has its own race (Wave 5 review I2, coordinator, 2026-12-24): a post deleted and another published
  between two of its pages leave the page total as it was, so a post that is still there can be left out of that
  output, with no error (section 4.3, "Confirming"). The next fetch lists it as new and reads it, and until then the
  missing-entries rules apply (`rules.missing` leaves it by default). A list fetch doesn't have this race for posts it
  had before, since it confirms every ID the listing leaves out (section 4.3, "Confirming"); a post new since the
  previous fetch, published before this one or during it, may wait for the next one either way.
- **D40 Presets carry no children (Wave 5 D11, owner, 2026-12-23).** The preset format has no roles for a child
  collection or a parent field, so the `wordpress`, `shopify` and `woocommerce` presets map the parent records only,
  and the docs give the children map (WXR comments, Shopify variants, WooCommerce variations) as a manual step. The
  preset format is extended later, with Wave 6's `sources` key. The `wordpress` preset's `requires` of `modified_gmt`
  and `link` also means it doesn't match a WXR file without modified times (every 1.0 and 1.1 file, and 1.2 files
  from WordPress before 5.7): the wizard offers no preset, and such a file is mapped by hand (section 2.18.7).
  (Design appendix §16 D11 and §5.5.)
- **D41 WordPress taxonomy keys are the taxonomy's name (Wave 5 review I1, coordinator, 2026-12-23).** Supersedes the
  design appendix §5.2's "by REST base" for `rest` mode. Both modes key a taxonomy by its name (REST's
  `/wp/v2/taxonomies` key and `slug`, WXR's `domain`), keeping `category` → `categories` and `post_tag` → `tags`.
  Reason: a site moved by WXR and then kept in sync by REST (or the reverse) would otherwise find its template reading
  `genre` from records that carry `genres`, and import every record with no terms and no warning. The name is unique
  on a site; `rest_base` is a presentation setting a plugin can change, and two taxonomies can share it.
- **D42 REST content is the rendered form with or without a password (Wave 5 review I3, coordinator, 2026-12-23).**
  Supersedes the design appendix §5.2's "`raw` with a password" for `content` and `excerpt`; `title` stays
  `title.raw` with a password. Reason: adding a password to read drafts would otherwise change every post's content
  at the next full refresh, to block comments, unexpanded shortcodes, classic posts with no `<p>`, and empty automatic
  excerpts, with nothing telling the user why. `context=edit` returns `rendered` beside `raw`, so it costs nothing.
  WXR stays the stored form, and section 2.18.2 says so.
- **D43 `protected`, and the preset keeps non-public posts unpublished (Wave 5 review I4, coordinator, 2026-12-23).**
  Adds the `protected` key to the design appendix §5.2 (REST `content.protected`, WXR a non-empty
  `wp:post_password`), and to §5.5 a `wp_post_status` role (WordPress target `post_status`,
  `protected = true or status = 'future' ? 'draft' : status`) and `publishedAt` as
  `status = 'future' ? null : date_gmt`, so scheduled posts import as drafts on both platforms. On EmDash, where a
  record carries no status and the role is normally unmatched, every place that starts or saves a job for a
  `wordpress` source defaults `publish` to `false` (the wizard, the schedule and import-now forms, agent and CLI
  jobs; the 5B EmDash core task), with nothing new stored in the template. Both wizards offer the filter
  `status = 'publish' and protected = false` with `rules.missing: { "action": "unpublish" }` (a draft on WordPress;
  the 5B WordPress free task builds the WordPress side). Both cores show one warning whenever a job for a
  `wordpress` source publishes, unless the template carries both the wizard-inserted filter and that rule, or the
  admin dismissed it for that template (stored with the template). WordPress updates the status of the posts the
  feed still holds, and a post that leaves the feed is left unless the template has `rules.missing`; EmDash only
  drafts or unpublishes (section 2.18.2). Reason: the job option `publish` defaults to `true`, so private posts,
  drafts and password-protected posts would otherwise become public entries, password-protected posts have the
  status `publish`, and a post can turn private or protected after the first run.
- **D44 Shopify and WooCommerce are dedicated connectors (Wave 5 D4, owner, 2026-12-23).** Each is its own `kind`
  with a shared preset (sections 2.19 and 2.20), not a GraphQL or URL source with a template: each needs its own auth,
  throttling, child reads and list and reuse, which a generic source can't express. (Design appendix §16 D4.)
- **D45 No Shopify bulk operations (Wave 5 D7, owner, 2026-12-23).** The connector reads with paged queries only.
  A bulk operation runs asynchronously for minutes and answers with a JSONL file to download, which a fetch inside
  the admin's request or a cron task can't wait for. The docs give the first-fetch capacity instead (section
  2.19.5). (Design appendix §16 D7.)
- **D46 No WooCommerce key-generation flow (Wave 5 D8, owner, 2026-12-23).** The admin pastes a Read key made in
  WooCommerce → Settings → Advanced → REST API. WooCommerce's `/wc-auth/v1/authorize` flow posts the key to a public
  callback, which would need another public route in both cores. (Design appendix §16 D8.)
- **D47 Shopify's amendments (Wave 5 Task 14, implementer, 2026-12-24).** Amends the design appendix §6 from
  Shopify's `2026-10` reference, so the connector can run at all (section 2.19.9):
  - **Smaller pages.** Products `first: 5` with `variants(first: 10)`, `media(first: 10)` and
    `collections(first: 10)`, and `nodes(ids:)` 5 at a time, replace `first: 25`, `variants(first: 50)`,
    `images(first: 10)` and 25 IDs. A single query may cost at most 1,000 points, checked before it runs on its
    requested cost, and the appendix's page asks for several thousand. The capacity sentence of section 2.19.5
    changes with it.
  - **Media, not images.** `Product.images`, `Product.featuredImage` and `ProductVariant.image` are deprecated, so
    `featuredImage`, `images` and a variant's `image` come from `featuredMedia` and `media` (`MediaImage`), whose GID is
    the media identity the appendix already names.
  - **`UNLISTED`** joins the product statuses (Shopify added it in `2025-10`).
  - **`403`** names the store: the GraphQL Admin API gives it to a store marked as fraudulent.
  - **No `429`.** Shopify answers its own rate limit with HTTP `200` and `THROTTLED`; the `429` rule stays for a proxy.
- **D48 WooCommerce's amendments (Wave 5 Task 14, implementer, 2026-12-24).** Amends the design appendix §7 from
  WooCommerce 11.3.2's source and answers (section 2.20.7):
  - **The errors.** `401 woocommerce_rest_cannot_view` means no key was read (the header dropped, or WooCommerce saw
    no HTTPS: plain `http`, or a TLS proxy that doesn't pass HTTPS through), so it suggests **Send the key in the
    address** and the proxy passthrough; `403 woocommerce_rest_cannot_view` is a key whose user lacks the
    capability; `401 woocommerce_rest_authentication_error` is a key WooCommerce read and refused, and quotes
    WooCommerce's message. The appendix had the first and third the other way round.
  - **`featured_image`** is the first of `images`, since WooCommerce lists the product image first.
  - **Statuses.** Several statuses go in `include_status`, and a record of another status is dropped, so the listing
    adds `status` to `_fields`.
  - **Pages.** A page past the last answers `200 []` with the new total; the moving-total check catches it.
  - **F8.** A variation saved through WooCommerce moves its parent's `date_modified`, so D39's bound remains only for
    direct database writes by other code.
- **D49 Fetch warnings (Wave 5 Task 14, implementer, 2026-12-24; accepted by review).** The appendix's
  Shopify section adds run warnings (an answered API version that differs, a collection past 250 products), and
  neither core has a channel for a provider's warning today: EmDash's `ProviderFetchResult` and WordPress's fetch
  result carry none. Train 5C's core tasks add one: an optional `warnings` list of strings on the fetch result (at
  most 20, each at most 500 characters, quoted text through `quoteSafely`), which the core shows on the run like an
  import warning and doesn't store in `state`. A fetch's warnings never change whether it is unchanged. Until that
  ships, a connector drops them, and the fixtures' `expected.warnings.json` (the connector fixtures' README) is
  checked only where the channel exists. As built: EmDash's `ProviderFetchResult.warnings` (kept as
  `LastFetch.warnings` and added to every job made from that fetch's file) and WordPress's
  `FetchStepResult::$warnings` (kept on the source's last fetch and added to the job's warnings).
- **D50 Commerce sources start unpublished on EmDash (Wave 5 Task 14 review I1, coordinator, 2026-12-24).** Extends
  section 2.18.5's EmDash `publish: false` default, its wizard alternative and its publish warning (D43) to sources
  of kind `shopify` and `woocommerce`, and the WordPress wizard's alternative and warning with them; the WordPress
  job option `publish` keeps its default (`true`). The alternatives are the filters `status = 'ACTIVE'` (Shopify
  products), `isPublished = true` (Shopify articles and pages) and `status = 'publish'` (WooCommerce products), each
  with `rules.missing: { "action": "unpublish" }`. Shopify collections and WooCommerce categories have no status at the
  source, so they get no filter and no warning. Reason: the Shopify connector writes every
  article, visible or not, and products of every configured status, and the presets' `wp_post_status` role is
  normally unmatched on EmDash, so with the job option's default `publish: true` hidden articles and draft, archived,
  unlisted, private or pending products would become public entries. The 5C EmDash core task and the 5C WordPress
  free task build it, as the 5B tasks build D43's.
- **D72 Sources that read drafts start unpublished on EmDash (draft-modes report, owner ruling, 2026-12-29).**
  Extends section 2.18.5's EmDash `publish: false` default and its publish warning (D43, D50) to sources whose
  configuration reads unpublished content: Sanity `perspective: "drafts"`, Strapi `status: "draft"`, Ghost
  `status: "all"`, Contentful `api: "preview"` and Notion `archived: true`. On WordPress the job option `publish`
  keeps its default (`true`) and the warning shows. Both cores hold a per-kind table of the draft-reading config key
  and values, and look a source's guard up by `guardKeyOf(kind, config)`: `mode:drafts` for a draft mode, else the
  source's resource (`resourceOf`, D50). These guards have no filter, so the wizards offer no alternative, and a
  template without a filter is never guarded by it (each core tests that explicitly). A source saved with a change
  of guard key into a draft mode sets every schedule of it that publishes to `publish: false` in the same request,
  right after the source's write, and the source dialog names how many, and any it couldn't change; a save that
  keeps the guard key touches nothing, and leaving a draft mode flips nothing back (section 2.18.5). A crash between
  the source's write and the schedules' flip leaves those schedules publishing, and no later save with the same mode
  repairs it; this is accepted for 0.12.0 (coordinator, 2026-12-29), since every job they make still carries the
  publish warning. `docs/shared/fixtures/publish-guard-cases.json` is the shared table of cases. Webflow reads live
  items only (section 2.23); a later staged mode joins the table. Reason: with the job option's default
  `publish: true`, every draft, scheduled post, unpublished edit and archived page these modes read became a live
  entry, with no warning; three of the modes write no per-record status a filter could read. Decision numbers D55 to
  D71 are Wave 7's, so this one is D72.
- **D51 A Shopify credential is checked against the shop (Wave 5 Task 14 review I2, coordinator, 2026-12-24).**
  `TokenSource` carries `shop?: string` for the `shopify` profile (section 2.8), on both cores, and the Shopify
  connector refuses, before any request, a token source of the wrong kind or profile or for another shop
  (`BAD_CONFIG`, section 2.19.8). The configured `shop` is trimmed and lower-cased before its pattern check, as the
  credential's is (section 10.2), so the two compare equal. Reason: custom distribution makes an agency keep one app
  per store, and a credential picked for the wrong store would send its token to another shop, get a `401`, and
  refresh or rotate the right store's tokens on every run, with an error that blames the token. The EmDash core adds
  the field with #193; a WordPress free follow-up adds it before the WordPress Shopify connector
  (`TokenSource::shop()`, the 5C WordPress free task).
- **D52 Push doesn't import deliveries as they come (Wave 5 D2, owner, 2026-12-23).** A Shopify or WooCommerce
  delivery is a hint, "re-read this ID", which the core keeps in the source's inbox (IDs only, no payload) and the next
  fetch merges into the mirrored whole feed by re-reading each hinted record from the API (sections 4.3 and 11).
  Payloads never reach the import. Importing them as partial feeds was rejected: a partial feed can't run missing
  entries (`PARTIAL_FEED`); deliveries arrive out of order and can be replayed, so an old body could overwrite newer
  data; Shopify's bodies are REST-shaped, not the connector's GraphQL shape; and an import inside the request would
  break Shopify's 5-second answer and the Workers limits. (Design appendix §16 D2 and §3.4.)
- **D53 What re-reading the providers changed for push (Wave 5 Task 20, implementer, 2026-12-24).** Amends the
  design appendix §9 from Shopify's webhook pages and WooCommerce 11.0.2's source and deliveries (section 11.8):
  - **WooCommerce's delivery ID isn't unique.** `X-WC-Webhook-Delivery-ID` is `wp_hash(<webhook id> . <current
    second>)`, so every delivery one webhook sends within a second has the same ID: the recording gave product 22's
    and variation 24's deliveries one ID. A ring keyed by it alone would drop the second as a replay and lose the
    change until the daily refresh. The WooCommerce delivery key is that ID, `:`, and the lowercase hex SHA-256 of the
    raw body. The core hashes the body once and passes `bodySha256` to `deliveryId`, which stays synchronous
    (section 11.6).
  - **WooCommerce disables a webhook at the 7th consecutive failure**, not the 5th: it counts a failure, and disables
    the webhook when more than 5 were already counted (`woocommerce_max_webhook_delivery_failures`, default 5). A
    `2xx`, `301` or `302` answer resets the count. WooCommerce's REST API page still says 5; its webhook page and the
    code say the 7th.
  - **The ping** is a form body `webhook_id=<n>` with `Content-Type: application/x-www-form-urlencoded` and no
    `X-WC-Webhook-*` header, sent when an active webhook is saved. Anything but exactly `200` makes WooCommerce's admin
    show "Delivery URL returned response code", so the route answers it `200`.
  - **WooCommerce builds the payload when it delivers**, not when the product changes (by default in Action
    Scheduler, with at most one queued delivery per webhook and product every 10 minutes). So a product deleted in
    between is delivered as a REST error object with no `id`, and a deleted variation with `parent_id` 0. Neither can
    name the record to re-read, so both are bodies the receiver can't read (`overflow`, section 11.7). A permanent
    deletion fires no `product.deleted` (only a move to the trash does), so that error body may be the only sign of
    it. A topic outside a receiver's topics names no record of the feed: no hint, and nothing marked.
  - **A variation is named by `type`.** The hint takes `parent_id` only when `type` is `"variation"`, as the
    appendix's "for a variation" says: a product upgraded from WooCommerce 2.x can be `simple` and still carry an old
    grouped parent's `parent_id`, and re-reading that parent would miss the product itself.
  - **Shopify** publishes no worked HMAC vector, so `signatures.json` starts with one Flux built by Shopify's
    documented recipe. Shopify's product IDs can pass 2^53 (its own sample, 788032119674292922, does), so a GID built
    from `id` takes the number's digits as written. Its 2026-10 `collections/delete` sample carries
    `admin_graphql_api_id`; `products/delete` carries only `id`.
- **D54 The push route and inbox, pinned (Wave 5 Task 20, implementer, 2026-12-24).** Amends the design appendix
  §9.3, §9.4 and §10.4 where the appendix left a gap or contradicted Review Focus 3 of the Wave 5 plan:
  - **Replays come before the receiver's cap and readability check**, so a replayed delivery never sets `overflow`
    (the appendix checked the cap first, so a replayed body over the cap set it again).
  - **Every `2xx` after verification but a replay, a stale Shopify delivery or a ping continues to the licence and the
    marks**: a pending hint, an `overflow` from the cap, the rate or a full inbox, and an unreadable body all mark the
    source's schedules, so the full refresh an `overflow` asks for runs at the next allowed moment.
  - **An `overflow` takes a sequence number** (`seq + 1`, with no row, recorded as `overflowSeq`), and a committed
    full refresh clears it only when its `inboxMark` is at or above `overflowSeq`: only a fetch whose `beginRead`
    came after the `overflow` can have read the change it stands for.
  - **WordPress numbers a source's rows as EmDash does**: a row's `seq` is the meta row's `seq` plus one, taken
    inside the meta row lock, with an auto-increment `id` as the table's primary key and a unique index on
    `(source_id, seq)`. The appendix's auto-increment `seq` is shared by every source, which would make the fixtures'
    numbers impossible to replay and an `overflow`'s number collide with the next row.
  - **`verify` answers `"valid"`, `"invalid"` or `"ping"`**, so the WooCommerce ping is told apart from a failed
    verification without the core knowing its shape.
  - **The end-of-run re-mark** (coordinator ruling, 2026-12-24) runs only after a committed run, only while the cached
    licence is active, and only when the meta record's `seq` is above that run's `inboxMark` (rows and overflows
    alike). The appendix's "hints newer than the committed `inboxMark`" re-marked after every failed run, so a failing
    source ran every minute for up to 7 days, and it missed an `overflow` taken during a busy run, which has a `seq`
    but no row.
  - **Turning push off** (coordinator ruling, 2026-12-24) deletes the rows and keeps the meta record with
    `readMark = seq`, so every marker left behind is stale and `seq` never decreases. The appendix said "the inbox is
    deleted", and markers outlive the rows: a marker above a reset `readMark` would make that ID's next hint look
    pending and drop it.
  - **An `overflow` while one is already waiting takes no number.** While `overflow` is set and `overflowSeq` is above
    `readMark`, no fetch has started since, so the next one covers the new change too. This bounds a replayed
    overflow-making body (fresh delivery IDs, so the ring misses it) to one full refresh per run.
  - **A Shopify delivery for another shop names no record**: its `x-shopify-shop-domain` must be the configured
    `shop`, as D51 holds a credential to its shop.
  - **`lastFailedVerificationAt`** joins the meta record, so the push section can show a wrong secret (a WooCommerce
    ping passes without one). Step 4's `401` stamps it at most once a minute, which bounds the writes an
    unauthenticated sender causes.
  - **Any throw from `hints`** is a body the receiver can't read: the receiver ships in Pro and the catch is in the
    core, so neither side depends on the other's error class.
  - **The answers' bodies, the marks' results and the exact limits** are section 11.7's.
- **D55 A `downloadHeaders` hook, not headers on `refreshAttachment` (Wave 7 D1, owner, 2026-12-29).** The brief
  allowed "`refreshAttachment` (or an equivalent hook)". Headers per attachment would hit the 1,000-refresh cap on any
  catalogue and cost a token request per image: an Akeneo import of 5,000 products with one image each needs 5,000
  references, and each call would be a token request. What actually varies is a bearer token for one host, valid for
  about an hour: one answer per origin, not one per file. And an `expiresAt` in the past, to make the core always ask,
  would be a lie in the staged file. So the per-origin hook of section 3.6, asked once per origin per batch;
  `refreshAttachment` keeps its meaning and its cap. (Design appendix §3.1, §3.3.)
- **D56 WordPress keeps its own guarded transport (Wave 7 D2, owner, 2026-12-29).** The brief said "On WordPress the
  download moves to `wp_safe_remote_get`", and the research described a `download_url()` path. WordPress free no longer
  has one: since parity slice 3, media go through `Media\MediaFetcher` over `WpHttpTransport` (`wp_remote_request` with
  `CURLOPT_RESOLVE` pinning, a headers deadline, streaming to a temporary file with the size cap, and the guard on every
  hop). That transport already takes headers. `wp_safe_remote_get` would lose the pin and the private-network rule of
  development sites (`WpHttpTransport`'s docblock says why it isn't used). So the header is added to `MediaFetcher`,
  with no transport change. (Design appendix §3.5.)
- **D57 Redirects keep the media fetcher's rule, and the header never crosses origins (Wave 7 D3, owner,
  2026-12-29).** The brief said to keep the "no-redirect rules". Connectors never follow redirects (D15), but the core's
  media download has always followed up to 5 guarded hops, which CDN-hosted files need. So that stays, and the header
  is dropped at the first hop to another origin for good, as the URL source does with its credential header; a
  redirect back to the first origin doesn't add it again. Refusing every redirect on authenticated downloads would
  break a provider that hands files to signed storage URLs. (Design appendix §3.5.)
- **D58 Odoo: published records only (Wave 7 D6, 2026-12-29).** Unpublished records' images need Odoo's session cookie,
  not a header the core can send, so the connector reads only published records. Their image URLs are public and need
  no core change (section 2.21.4, with the anonymous answers recorded for each image kind).
- **D59 An Odoo image's identity includes `write_date` (Wave 7 D7, 2026-12-29).** The image URL doesn't change when the
  image does, and reading `ir.attachment` checksums may be refused to an integration user. So an edit to a record
  downloads its images once more, and the docs say so.
- **D60 Akeneo's token (Wave 7, design appendix D5).** Akeneo's Connections use the OAuth password grant, which
  neither credential kind of section 10 has. The connector does it itself, one token per fetch, picker call and
  `downloadHeaders` call, as Ghost signs its token, and stores nothing.
- **D61 Akeneo's records (Wave 7).** A record is a simple product or a root product model, whose variant products,
  through any sub-model, are one child array: the import has one level of children, and a sub-model adds only values
  its variants already carry. What the Community Edition recording showed, and the contract pins: variant products
  include inherited values; only the product endpoints give option labels, so models borrow the products';
  `products-uuid` has no `identifier`; refused credentials are `422`; a media download answers directly; the
  `updated` filter is read in the PIM's time zone. The design appendix had records written as products arrive, but
  every record carries every attribute key, so all are held to the end.
- **D62 Webflow (Wave 7 Task 16, 2026-12-29).** Section 2.23, from the design appendix §4.3:
  - **One request a second on every plan.** Starter and Basic allow 60 a minute, the other plans 120, and no request
    says which plan a site is on.
  - **IDs are `^[A-Za-z0-9]{1,64}$`**, not the appendix's 24 hex characters, which the reference's own examples break.
  - **A locale picker.** Get Site lists `locales` with each `cmsLocaleId`, so the appendix's F9 is settled.
  - **`site` takes a typed ID** (`allowOther`), so a token without `sites:read` can still pick a collection.
  - **Live items only, and `isDraft` written `false`** (coordinator ruling on review I1). The appendix's `items: "staged"`
    would publish drafts, queued and archived items and unpublished changes, since nothing holds them back on EmDash. It
    comes later with a core guard. The preset gains `wp_post_status`.
- **D63 Drupal paragraphs stay objects (Wave 7, design appendix D8).** A relationship to included paragraphs is a list
  of objects for a child map. No `_paragraphsHtml` is written: which fields of which paragraph types are text, and in
  what order they join, differs from site to site, and a wrong guess loses content without a sign.
- **D64 Drupal image, file and term relationships are included by default (Wave 7, design appendix §4.4).** Without an
  `include`, the connector derives the `file--file` and `taxonomy_term--*` relationships from page 1 and reads page 1 again with them: one
  request more, and images and tags arrive without the user knowing JSON:API's `include`. A configured `include` replaces it.
- **D65 HubSpot on the v3 paths (Wave 7 D9).** The date-versioned paths are the newer ones, and HubSpot files the v3
  references under "legacy", still documented. The connector uses v3 for all three modes, one version for the whole
  connector, and moves with HubSpot's deprecation notices. The custom object types are listed from
  `/crm-object-schemas/v3/schemas`, the path the v3 schemas reference gives (the appendix names `/crm/v3/schemas`), and
  authors page by `after`, as their reference says (the appendix says `offset`, which only the authors guide shows).
- **D66 HubSpot CRM without list and reuse (Wave 7 D11).** Section 4.3 needs a cheap "changed since" listing, which for
  CRM means the stricter Search API. CRM sources read every record on every fetch and the output's SHA-256 decides;
  list and reuse comes later if large catalogues need it.

- **D67 Oracle through node-oracledb Thin only (Wave 7, owner, 2026-12-29).** No Thick mode and no Instant Client, so
  Relay's image carries no Oracle binaries. The limits are accepted and documented: Oracle Database 12.1 or later, TCPS
  or clear TCP, no native network encryption or checksumming.
- **D68 No `trustServerCertificate` and no `ca` for Oracle (Wave 7, 2026-12-29; D12 of the design appendix).** TCPS
  with a checked certificate, or plain TCP with the clear-text warning; nothing in between that pretends to be secure.
  The appendix offered `ca` if Thin accepted CA certificates as PEM text; it doesn't (section 2.26), so a private CA
  goes in `NODE_EXTRA_CA_CERTS`.

Wave 7 adds (design appendix `docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` §4.7):

- **D69 A drive's listed size is the known length.** Google Drive, Dropbox and OneDrive stream with the size their
  listing gave. A `Content-Length` must equal it, and without one the bytes are counted and must end at exactly that
  size, so nothing depends on whether a provider sends the header. A compressed answer's `Content-Length` counts
  other bytes than the decoded ones, so it is ignored.
- **D70 Drive's download redirect is followed once, without the token.** Google's pages don't say whether
  `files.get?alt=media` answers directly or redirects, so both are handled. A `3xx`'s `Location` is fetched once
  through the core's guarded fetch with no `Authorization` header, and a second `3xx` is `CONNECT_FAILED`. This is the
  one redirect a connector follows (D15 stands for every other).
- **D71 OneDrive allows app-only access.** Besides `oauth2-code`, an `oauth2-client` credential reads a named drive
  (never `me`, which needs a signed-in user), for unattended imports. It needs the application permission
  `Files.Read.All` with an administrator's consent.

## 10. OAuth 2.0 credentials

Wave 5, train 5A (design appendix `docs/superpowers/specs/2026-12-23-pro-integrations-wave-5-design.md` §4 and §10.1).
Sections 10.1 to 10.7 are that appendix's §4.1 to §4.7, with its cross-references pointed at this document and the
corrections listed below, made after re-reading the RFCs and the providers' pages. Section 10.8 fixes the completion results and section 10.9 the exact rules the shared fixtures
pin (`docs/shared/fixtures/oauth/`, fixtures README).

**Changes from the design appendix's §4.** Implementers follow this section where the two differ:

- the callback's `iss` follows RFC 9207 §2.4, and the protocol says which profiles have an issuer and require `iss`
  (section 10.3, D28); the appendix accepted an absent `iss`. The callback needs the protocol for every profile;
- for a `4xx` answer the body's `error` decides before the status; `429` and `5xx` go by their status (section 10.7);
- an answer without `scope` means the requested scope, and a refresh carries over `refreshToken`,
  `refreshExpiresAt` and `scope` by fixed rules (sections 10.3 and 10.5);
- `refresh_token_expires_in` is kept for Google too (section 10.3);
- Google revocation sends the refresh token, or else the access token, in the form body (section 10.5);
- section 10.7 has rows for a JSON answer without `access_token` and a non-Bearer `token_type`;
- the WordPress redirect URL's acceptance by Shopify, and whether Shopify's `hmac` covers its `action`, are open
  (section 10.3).

The free cores own everything stateful: credential storage, the token source, the refresh lock, the order of refresh
steps, the OAuth state records and the routes. Flux Importer Pro supplies the protocol only, as pure functions: the
authorisation URL, each profile's issuer and whether it requires `iss` (`issuer(profile)`, section 10.3), the
callback check, `exchange`, `refresh`, `clientCredentials` and Google's `revoke`. Without Pro
the cores know both kinds, keep them, and refuse to use them with `PRO_REQUIRED` (D24).

### 10.1 Where OAuth applies

| Source | Field | Credential kinds and profiles |
| --- | --- | --- |
| The free URL source (the core's fetcher) | the source's credential | `oauth2-client` (`generic`); `oauth2-code` (`generic`, `google`) |
| `graphql` | `auth: "oauth"`, `credential` | `oauth2-client` (`generic`); `oauth2-code` (`generic`, `google`) |
| `google-sheets` | `auth: "oauth"`, `credential` | `oauth2-code` (`google`) |
| `dropbox` | `credential` | `oauth2-code` (`generic`) |
| `onedrive` | `credential` | `oauth2-client` (`generic`); `oauth2-code` (`generic`) |
| `shopify` | `auth: "client-credentials"` or `"authorization-code"`, `credential` | `oauth2-client` (`shopify`); `oauth2-code` (`shopify`) |

Notion's public connections and Airtable's OAuth integrations are left out (design appendix §13). The `shopify`
connector is section 2.19.

### 10.2 The credential kinds

Both kinds are stored in the credential store beside `header` and `secret`. Secret fields are write-only.

**`oauth2-client`** (client credentials):

| Field | Type | Rule |
| --- | --- | --- |
| `profile` | `"generic"` \| `"shopify"` | default `generic` |
| `tokenUrl` | string | `generic`: an `https` URL, checked by the guard of section 4.2 when saved and at each use (`http` and private hosts in development only). `shopify`: absent; the URL is `https://<shop>/admin/oauth/access_token`. |
| `shop` | string | `shopify` only: `^[a-z0-9][a-z0-9-]*\.myshopify\.com$`, lower-cased |
| `clientId` | string | 1 to 512 printable characters |
| `clientSecret` | secret | 1 to 4,096 characters |
| `scope` | string | `generic` only, optional, space-separated, up to 2,048 characters |
| `audience` | string | `generic` only, optional, up to 512 characters |
| `clientAuth` | `"basic"` \| `"post"` | `generic`: default `basic` (`client_secret_basic`, RFC 6749 §2.3.1: the ID and secret are form-encoded before base64). `shopify`: always `post`. |

**`oauth2-code`** (authorisation code):

| Field | Type | Rule |
| --- | --- | --- |
| `profile` | `"generic"` \| `"google"` \| `"shopify"` | default `generic` |
| `authorizeUrl`, `tokenUrl` | string | `generic` only. `authorizeUrl` is `https` (`http://localhost` and `127.0.0.1` in development) and is opened in the browser, never fetched. `tokenUrl` is as for `oauth2-client`. |
| `shop` | string | `shopify` only, as above |
| `clientId` | string | as above |
| `clientSecret` | secret | optional for `generic` (a public client with PKCE only); required for `google` and `shopify` |
| `scope` | string | `generic`: optional. `google` and `shopify`: fixed by the source that uses the credential (section 10.6, and for `shopify` the design appendix §6.2), not typed. |
| `clientAuth` | `"basic"` \| `"post"` \| `"none"` | `generic`: `basic` by default with a secret, `none` without. `google`: `post`. `shopify`: `post`. |

**Token state**, stored apart from the fields above (section 10.4):

`{ accessToken, refreshToken?, expiresAt?, refreshExpiresAt?, scope?, connectedAt, connectedBy, needsReconnect? }`.
It is written only by the core's completion step and its refresh.

**What the admin sees.** A listing never includes `clientSecret` or tokens. It shows:

- the name, the kind and the profile;
- for `oauth2-code`: whether it is connected, `connectedAt`, `expiresAt`, the granted `scope` and `needsReconnect`.

The Credentials dialog offers "OAuth 2.0 (client credentials)" and "OAuth 2.0 (sign in)" when the extension registers
the protocol. The second has **Connect**, **Reconnect** and **Disconnect**, and shows the redirect URL to register,
with a copy button.

**Editing.** Changing `profile`, `shop`, `tokenUrl`, `authorizeUrl`, `clientId` or `scope` drops the stored tokens: the
user connects again. Changing only `clientSecret` keeps them. The core compares an **identity**, a SHA-256 of those
fields, before writing tokens.

**Refusals, with their codes:**

| Situation | Code and status |
| --- | --- |
| A free core with no OAuth protocol registered (no Pro, or an older Pro) | `PRO_REQUIRED`: "needs Flux Importer Pro". On EmDash a `ServiceError` with status 403. On WordPress a `ProviderError` with the same code and status. |
| Pro installed but its licence refuses | The gate's own refusal: `403` with `LICENCE_REQUIRED`, `LICENCE_LAPSED`, `LICENCE_REVOKED`, `LICENCE_NOT_FOUND` or `LICENCE_UNREACHABLE` (EmDash Pro `licence/gate.ts`; WordPress Pro `Licence/Gate.php`) |

### 10.3 The authorisation-code flow

The flow follows RFC 6749 §4.1, RFC 7636 and RFC 9700: exact redirect URLs, PKCE S256 for every client, a one-time
`state` bound to the signed-in user, and no tokens in the browser.

1. **Start.** EmDash: the private route `oauth/start`. WordPress: `POST flux-importer/v1/oauth/start` with the REST
   nonce and `manage_options`. The input is `{ credential: "<name>" }`, and the licence gate is asked first.
   - The core makes a `state` (32 random bytes, base64url) and a PKCE `verifier` (32 random bytes, base64url), and
     `challenge = base64url(SHA-256(verifier))`.
   - It also makes a **tab secret** (32 random bytes, base64url), which binds the flow to the browser tab that started
     it.
   - It stores the **state record** `{ credential, identity, verifier, tabSecretHash, redirectUri, userId, createdAt,
     profile, shop? }`
     for 600 s under `oauth:state:<hex SHA-256 of state>`. On EmDash that is the core's KV; on WordPress, an option
     with direct-SQL reads, like the tokens.
   - A site holds at most 20 open records; the oldest is dropped past that. The retention sweep deletes expired ones,
     because EmDash's KV has no TTL.
   - The extension's `authorizeUrl` builds the address (step 2), and the start route answers `{ authorizeUrl, state,
     tabSecret }`.
   - On both platforms the admin page keeps `{ state, tabSecret }` in `sessionStorage` (`fluximporter.oauth.<state>`),
     then navigates the whole window to `authorizeUrl`. `sessionStorage` belongs to one tab, so a link opened in
     another tab, even in the admin's own browser, has neither. A cookie or a session nonce wouldn't do: the admin's
     browser carries both into any tab a link opens.
2. **The authorisation URL** (`docs/shared/fixtures/oauth/authorize-urls.json` pins each byte for byte; section 10.9
   gives the serialisation):
   - `generic`: `authorizeUrl` + `response_type=code&client_id&redirect_uri&state&code_challenge&code_challenge_method=S256`
     (+ `scope`).
   - `google`: `https://accounts.google.com/o/oauth2/v2/auth` with the above and
     `access_type=offline&prompt=consent&include_granted_scopes=true`.
   - `shopify`: `https://<shop>/admin/oauth/authorize?client_id&scope&redirect_uri&state`, with the PKCE parameters.
     Shopify's docs don't mention PKCE, so it is sent but not relied on. Offline access is Shopify's default, so no
     `grant_options[]` is sent.
3. **Callback.**
   - **EmDash**: the core's public route `oauth/callback`, which takes `GET` only and doesn't exchange anything. The
     callback is **single-use**: any outcome other than storing the first code deletes the record.
     - It reads the state record. A missing or expired record redirects with `oauth=expired`.
     - A record that already holds a code means a second callback for the same state. The callback deletes the record,
       so neither side can complete, and redirects with `oauth=expired`.
     - A provider `error` redirects with `oauth=denied`. Only the completion results of section 10.8 ever reach the
       `Location`, never provider text.
     - The callback needs the protocol for every profile: with none registered it deletes the record and redirects
       with `oauth=pro_required`, so no code is stored that nobody can redeem.
     - `iss` (RFC 9207 §2.4, D28). The protocol owns each profile's issuer and whether it requires `iss`:
       `issuer(profile)` answers `{ issuer, required }` or nothing. A present `iss` that isn't the profile's issuer
       redirects with `oauth=mixup`. With `required`, an absent `iss` redirects with `oauth=mixup` too; without it, an
       absent `iss` is accepted. `required` means the provider says it supports `iss`
       (`authorization_response_iss_parameter_supported: true` in its metadata). Flux Importer Pro answers
       `{ issuer: "https://accounts.google.com", required: true }` for `google` (Google's discovery document says it
       supports `iss`), and nothing for `shopify` and `generic`. A profile with no issuer accepts an absent `iss` and
       doesn't compare a present one; `generic`'s `issuer` and metadata are later (design appendix §18). The core
       never hard-codes an issuer, so changing one is a Pro release.
     - For `shopify`, `shop`, lower-cased, must equal the record's, and the extension checks `hmac` against the **raw**
       query string of `request.url`, with the client secret the core resolves (section 10.9).
     - Every failure above deletes the record before redirecting.
     - On success it stores `code` and `codeAt` by compare-and-set on the record version it read, which held no code.
       If the compare-and-set loses, another callback got there first: it deletes the record and redirects with
       `oauth=expired`. Otherwise it answers `303` to
       `/_emdash/admin/plugins/fluximporter/imports?tab=sources&oauth=complete&state=<state>`. Completion must follow
       within 120 s.
     - The admin page completes only a state it finds in its own `sessionStorage`, so a link someone else sends
       completes nothing. It posts `{ state, tabSecret }` to the private `oauth/complete`, removes the `sessionStorage`
       entry, and strips the query with `history.replaceState`.
   - **EmDash `oauth/complete`** (private, CSRF header, `import:execute`), a JSON `POST` that answers `{ result }`:
     - it checks that `routeCtx.user.id` is the record's `userId`, else answers `{ result: "other_user" }`;
     - it checks that SHA-256 of `tabSecret` equals `tabSecretHash` (constant time), else answers
       `{ result: "expired" }` and deletes the record;
     - it waits for the credential's lock as a refresh waiter does (re-reading every 500 ms, up to 90 s). If the lock
       doesn't come free, it answers `{ result: "error" }` and leaves the record to expire. Holding the lock, it
       deletes the record with compare-and-delete, so a second use fails;
     - it calls the extension's `exchange`, writes the tokens, and releases the lock, so a refresh of the old tokens
       can't overwrite them.
   - **WordPress**: the same pattern. The callback alone never exchanges.
     - Each state record is its own option, `flux_importer_oauth_state_<sha256(state)>`, read by direct SQL.
     - The callback, `admin-post.php?action=flux_importer_oauth` (`admin_post_` only, so a signed-in user), checks the
       record's `userId` against `get_current_user_id()` and `manage_options`, `iss` (as on EmDash), and `shop` and
       `hmac` for Shopify. It stores `code` and `codeAt` with a direct SQL `UPDATE … WHERE` the stored value still has no code.
       A second callback, an update that affects no row, and every failed check delete the record. On success it
       redirects to the Sources tab with `oauth=complete&state=<state>`.
     - The Sources tab completes only a state it finds in its own `sessionStorage`, posting `{ state, tabSecret }` to
       REST `POST flux-importer/v1/oauth/complete` with the REST nonce and `manage_options`.
     - `oauth/complete` checks the user and the tab secret as EmDash does. It takes the credential's `OptionLock`,
       trying every 500 ms for up to 30 s, else answers `error`. Single use comes from a direct SQL `DELETE` of the
       record option: only the request whose `DELETE` affects one row goes on, as `OptionLock` does. Then it exchanges
       and writes under the lock.
4. **Exchange.** `grant_type=authorization_code`, `code`, `redirect_uri`, `code_verifier` and the client
   authentication. Shopify also gets `expiring=1` (design appendix §6.2).
5. **The token answer** (RFC 6749 §5.1). `access_token` is required.
   - `token_type` must be `Bearer` (case-insensitive) for `generic` and `google`. `shopify` ignores it: Shopify's
     answers have none, and its tokens go in `X-Shopify-Access-Token`.
   - `expires_in` sets `expiresAt`. Without it the token is used until a `401`.
   - `refresh_token`, and `refresh_token_expires_in` (Shopify's, and Google's for time-based access), are kept.
   - A narrower `scope` is stored and shown. A source needing a missing scope fails with `AUTH_FAILED` naming it. An
     answer without `scope` was granted the scope requested (RFC 6749 §5.1), which is stored; with none requested
     either, no scope is stored. A refresh answer without `scope` keeps the stored scope (RFC 6749 §6).

**The redirect URL is per site.**
- **EmDash**: `<siteUrl>/_emdash/api/plugins/fluximporter/oauth/callback`, from `siteUrl` or `EMDASH_SITE_URL`, which
  EmDash also uses to check a public route's `Location`.
- **WordPress**: `admin_url('admin-post.php?action=flux_importer_oauth')`. Google's redirect-URI rules allow a query
  string (they refuse fragments, user info, wildcards, path traversal and open redirects; checked 2026-12-23).
  Shopify's docs say only that the URL must exactly match one of the app's allowed redirection URLs, and say nothing
  either way about a query string, nor whether the callback's `hmac` covers a parameter already in the registered URL.
  The raw query of a WordPress callback always holds `action=flux_importer_oauth`, which section 10.9's rule signs
  with Shopify's own parameters. So a Shopify dev store must confirm both, before the WordPress Shopify sign-in ships:
  that Shopify accepts the URL, and that a real callback's `hmac` verifies with `action` in the message. If either
  fails, WordPress registers the rewrite path `<site>/flux-importer-oauth/`, whose query holds only Shopify's
  parameters, and which hands over to the same handler with the same cookie and user checks; section 10.9 stays as it
  is (design appendix §14 F13).

The URL must be `https`, or `http` on `localhost` or `127.0.0.1` in development. Otherwise **Connect** answers
`BAD_CONFIG`: "Set the site's public URL to an https address to sign in with OAuth". The browser follows the redirect, so
a local development site can connect to a provider that accepts a `localhost` redirect.

### 10.4 Token storage

- **EmDash.** The token state is part of the credential entry inside the `credentials` setting. That setting is
  `type: "secret"`, encrypted by EmDash with AES-GCM and `EMDASH_ENCRYPTION_KEY` (`plugin/credentials.ts`).
  - `setOAuthTokens(settings, name, tokens, expectedIdentity, deadline)` writes through the store's compare-and-set
    loop. It writes only while the identity matches.
  - It keeps retrying the compare-and-set until it lands, until the identity no longer matches (which drops the
    tokens), or until `deadline`: 10 s before the lock expires. The first attempt is always made. Past the deadline it
    logs and fails with `CONNECT_FAILED`: "Couldn't save the new sign-in; reconnect if the next run fails". The lock is
    still held then, so no second refresh can start with the old token.
  - The fetch's deadline stops a refresh from starting (none starts with less than 40 s left: the 30 s token request
    plus the 10 s write margin, `CONNECT_FAILED` before sending); it never discards a refresh that was answered.
    Then `get()` answers the stored token if it hasn't expired yet (the 60 s skew aside), since it may outlast the
    fetch; `invalidate()` never does.
- **WordPress.** The free `CredentialStore` reads and writes the whole credential list without a lock (`update_option`),
  so a concurrent edit could write back stale tokens. Tokens therefore live apart, in one option per credential:
  - the option is `flux_importer_oauth_<sha256(name)>`, holding `SecretBox::seal(json)`, autoload off;
  - it is written only while holding that credential's `OptionLock` (`flux_importer_oauth_lock_<sha256(name)>`,
    constructed as `new OptionLock($wpdb, null, 90)`), by direct SQL (`INSERT … ON DUPLICATE KEY UPDATE` on the options
    table) followed by `wp_cache_delete`;
  - it is read with direct SQL, as `OptionLock` reads, so a persistent object cache can't serve a stale copy. The
    identity compared at write time is read past the cache in the same way;
  - editing or deleting the credential deletes the option, under the same lock. A save while a refresh holds the lock
    waits up to 30 s for it, then answers "A sign-in is being refreshed; try again in a moment".
- **Nowhere else.**
  - The state record holds the verifier and, for at most 120 s, the code. It holds no token.
  - Locks hold a holder ID and a time.
  - Messages quote the provider's `error` and `error_description` through `quoteSafely`, never a token, code, verifier
    or secret.
  - Templates and site exports carry the credential's name only (`template-format.md` §14).

### 10.5 Using and refreshing tokens

The core owns the token source. Providers and the URL source get a `TokenSource` (`kind`, `profile`, `get()`,
`invalidate()`, section 2.8); a picker route gets one from `ProviderContext.tokenSource(name)`. The extension never
touches storage.

**`get()`** first calls the protocol's `require(context)`, the licence gate, so the free URL source can't use or refresh
a token without an active licence. It then answers the stored access token while `expiresAt` is more than 60 s away
(`OAUTH_TOKEN_SKEW_MS`), or, when the fetch has too little time left to refresh (under 40 s, section 10.4), while it
hasn't expired yet. Otherwise it runs these steps, in order:

1. Take the credential's lock.
   - EmDash: `oauth:lock:<name>` in the core's KV, by `compareAndSet`.
   - WordPress: `OptionLock`, constructed with a 90 s TTL.
   - The lock lasts 90 s with no renewal. A token request is capped at 30 s, and the write has until 10 s before the
     lock expires, so the holder always finishes or gives up first.
2. Re-read the token state. A sign-in marked `needsReconnect` stops here with Reconnect. If another holder refreshed
   while this one waited, use its token and stop.
3. Call the extension: `refresh({ credential, clientSecret, refreshToken, fetch })` for `oauth2-code`, or
   `clientCredentials({ credential, clientSecret, fetch })` for `oauth2-client`. `fetch` is the core's guarded fetch.
4. Write the answer (section 10.4). The write retries until it lands; only a changed identity drops it. The new state
   is built from the answer, never by laying it over the stored state:
   - `accessToken` is the answer's; `expiresAt` comes only from the answer's `expires_in`, and is absent without it
     (the token is then used until a `401`), so a stale `expiresAt` never survives a refresh;
   - `refreshToken` and `refreshExpiresAt` move together: with a `refresh_token` in the answer both are replaced, and
     `refreshExpiresAt` is absent when the answer has no `refresh_token_expires_in`; without one both are kept;
   - `scope` is the answer's, and is kept when the answer has none;
   - `connectedAt` and `connectedBy` are kept.
5. Release the lock.

Rules around those steps:

- **A refresh is never retried once its request was sent.** A provider may have processed it and rotated the token, so
  a retry with the old token gives `invalid_grant`, or on providers that detect reuse, revokes the whole family.
  - It is retried only after a connection failure before any byte was sent (DNS, TCP connect).
  - A `5xx`, a timeout after sending, or a lost answer gives `CONNECT_FAILED`: "The refresh may have succeeded; try
    again, and reconnect if it keeps failing". The next `get()` refreshes with the stored token. If the provider had
    rotated it, that gives `invalid_grant` and Reconnect, which is honest. The same holds when a holder times out at
    30 s: the next caller may get `invalid_grant`, and the credential shows Reconnect.
- **A client-credentials request** is idempotent, so it gets one retry after 2 s on `429` or `5xx`.
- **Waiters.**
  - On EmDash, a waiter re-reads every 500 ms for up to 90 s.
  - On WordPress, a waiter inside a fetch step yields with `retryAt` 2 s later instead of sleeping, so a 5-second step
    isn't spent waiting.
  - A waiter on a picker route answers `503` "Signing in again; try in a moment".
- **After a `401`**, the source calls `invalidate()` once. That runs the steps above even if `expiresAt` is in the
  future. If it fails again, the source fails with `AUTH_FAILED`.
- **`invalid_grant`** on refresh sets `needsReconnect`. Every source using the credential then fails with `AUTH_FAILED`:
  "Reconnect <name>: the provider no longer accepts the saved sign-in".
- **A sign-in with no refresh token** that expires, or gets a `401` (`invalidate()`, even before `expiresAt`), sets
  `needsReconnect` and keeps its tokens, so a later delete or Disconnect can still revoke the grant and show the
  remove-access notice.
- **Disconnect** deletes the tokens. For `google` it first posts the token to `https://oauth2.googleapis.com/revoke`
  (RFC 7009): the refresh token when one is stored, else the access token, in the form body (`token=<token>`), never
  in the URL. Revocation for `generic` is later (design appendix §18).
  - The protocol's `revoke` returns nothing when Google answers `200`, or `400` with `error=invalid_token` (the grant
    is already gone, so that counts as revoked). No answer, a timeout or any other status makes it throw a masked
    error, which the core reports as `failed`, with the remove-access notice below. The core deletes the tokens either
    way.
  - For a connected sign-in, Disconnect reports the revoke as delete does: `revoked`, `failed` or `unavailable`
    (EmDash: `revoke` on the `oauth/disconnect` answer). Whenever it isn't `revoked`, the admin shows the same visible
    remove-access notice as after a delete.
- **Deleting or re-identifying a connected sign-in.** Deleting a connected `oauth2-code` credential, or saving it with
  changed identity fields (or as another kind), first revokes the grant, as Disconnect does, where the profile has a
  revoke endpoint and the protocol is registered: today `google` only. `shopify` and `generic` have none. It is
  best-effort: a failed revoke never blocks the delete or the save. The result reports `revoked`, `failed` or
  `unavailable` (EmDash: `revoke` on the `credentials/delete` and `credentials/set` answers, for a connected sign-in
  only; `unavailable` when nothing could revoke it). Whenever the grant isn't revoked, the delete confirmation and the
  result tell the admin to remove its access in their provider account:
  - a profile with no revoke endpoint, always: for `shopify`, "Uninstall the app in your Shopify admin to remove its
    access"; for `generic`, "Remove its access in your provider account";
  - without the protocol (any profile): "Flux Importer can't revoke this sign-in without Pro. Remove its access in your
    <provider> account." (for `shopify`, "… without Pro. Uninstall the app in your Shopify admin to remove its access.");
  - after a failed revoke: the result says the sign-in wasn't revoked, with the same instruction.
  - The result's notice is visible (EmDash: the Credentials section's notice banner, or the source dialog's when the
    credential was saved from there), not only announced to screen readers.
- **Undecryptable tokens** (a changed `EMDASH_ENCRYPTION_KEY` or WordPress salts) are treated as none. A client
  credential fetches a new token; a sign-in credential shows Reconnect.

### 10.6 The `google` profile and Sheets with a Google account

- **Scope:** `https://www.googleapis.com/auth/spreadsheets.readonly`, which Google classes as sensitive. The Drive scope
  that the service-account path uses for `modifiedTime` (`drive.metadata.readonly`) is **restricted**. A published
  External app using it needs restricted-scope verification and a yearly security assessment. So the OAuth path leaves
  it out (D27):
  - the user pastes the spreadsheet URL, and there is no spreadsheet picker on this path;
  - the `modifiedTime` skip isn't available, so "unchanged" comes from the output's SHA-256, as for GraphQL.
- **Token URL:** `https://oauth2.googleapis.com/token`, already in `GOOGLE_HOSTS`. `accounts.google.com` opens in the
  browser only.
- **Sheets.** `auth` gains `"oauth"` beside `serviceAccount` and `apiKey`, with a `credential` field filtered to
  `oauth2-code`, profile `google` (section 2.6).
- **The user brings their own OAuth client** (a "Web application" client in their Google Cloud project). The docs say:
  - **Internal** (Google Workspace) apps need no verification;
  - **External** apps left in **Testing** issue refresh tokens that expire after 7 days;
  - a published External app with the sensitive Sheets scope goes through Google's verification, or shows the
    unverified-app screen with its user cap.

### 10.7 Errors

For a `4xx` answer the body's `error` decides before the status: a `401` whose body says `invalid_grant` (Shopify has
been reported to answer a dead refresh token that way) is an `invalid_grant`. `429` and `5xx` go by their status,
whatever the body says.

| Answer | Code and message |
| --- | --- |
| Token endpoint `invalid_client`, or a `401` whose body names no other error | `AUTH_FAILED`: "The provider refused the client ID or secret". |
| `400 invalid_grant` on code exchange | completion result `invalid_grant`: "The sign-in expired or was already used; connect again". |
| `400 invalid_grant` on refresh | `AUTH_FAILED` and `needsReconnect` (section 10.5). |
| `400 invalid_scope` | `AUTH_FAILED`, quoting the provider's description. |
| Any other `error` | `AUTH_FAILED: <error>`, as Wave 4 Task 39 says, with the description quoted safely. |
| A non-JSON or HTML body, or a JSON answer without a string `access_token` | `AUTH_FAILED`: "<host> didn't answer with an OAuth token (HTTP <status>)". No body text is quoted. |
| A `token_type` other than `Bearer` (`generic`, `google`) | `AUTH_FAILED`: "<host> answered a <token_type> token; Flux sends Bearer tokens only". |
| `429`, `5xx` | Client credentials: one retry after 2 s, then `CONNECT_FAILED`. Exchange and refresh: no retry (section 10.5), `CONNECT_FAILED`. |
| `3xx` | `CONNECT_FAILED`: redirects aren't followed. |
| The guard refuses `tokenUrl` | When saved: `BAD_CONFIG`, with the guard's `URL_BLOCKED` message. At use: `CONNECT_FAILED`. |

On code exchange every failure but `invalid_grant` is the completion result `error`, with the code and message above
(section 10.8).

### 10.8 Completion results

A fixed set of names. They are the only values from the flow that reach a URL (the `oauth` parameter of the callback's
redirect) or a completion answer (`{ "result": "<name>" }`), so no provider text, token, code, verifier or secret can.
The callback's success is not a result: it redirects with `oauth=complete&state=<state>`, and the admin page then
asks `oauth/complete`.

| Result | Answered by | When |
| --- | --- | --- |
| `connected` | completion | The code was exchanged and the tokens written. |
| `expired` | callback, completion | No state record, or an expired one (600 s, or 120 s from `codeAt` at completion); a second callback for the same state, or a lost compare-and-set; a tab secret that doesn't match; a credential edited or deleted since start, whose identity no longer matches when the tokens are written. |
| `denied` | callback | The provider answered with an `error` (the user refused, or the provider did). |
| `mixup` | callback | `iss` is present and isn't the profile's issuer, or is absent while the protocol's `issuer(profile)` says `required` (`google`) (section 10.3, D28). |
| `bad_signature` | callback | `shopify`: the `hmac` doesn't verify (section 10.9). |
| `shop_mismatch` | callback | `shopify`: `shop` isn't the record's. |
| `other_user` | completion, WordPress callback | The signed-in user isn't the one who started the flow, or (WordPress) lacks `manage_options`. |
| `invalid_grant` | completion | The token endpoint answered `invalid_grant` to the code (section 10.7). |
| `error` | callback, completion | Anything else: a callback with neither `code` nor `error`, the lock not coming free, or an exchange failure other than `invalid_grant`. A completion answer adds the failure's `code` and `message` (section 10.7). |
| `pro_required` | callback, completion | No OAuth protocol is registered any more (Pro removed, or downgraded to one without it, after start), for every profile: the callback deletes the record. |

Every result but `connected` leaves the credential's stored tokens as they were. Every callback result deletes the
state record. At completion, `expired` for a tab secret that doesn't match deletes it, while `other_user` and `error`
for a lock that didn't come free leave it to expire (section 10.3); every result after the record was claimed under
the lock has already deleted it. The admin page shows each result in words of its own, the same on both platforms in
English.

### 10.9 Exact rules the fixtures pin

`docs/shared/fixtures/oauth/` (fixtures README) holds the cases both platforms' cores and both Pro packages replay.

- **Random values.** `state`, the PKCE verifier and the tab secret are 32 random bytes each, base64url without
  padding (43 characters). `challenge` is base64url, without padding, of the SHA-256 of the verifier's ASCII bytes
  (RFC 7636 §4.2). `pkce.json` starts with RFC 7636 Appendix B's pair.
- **Form encoding.** The authorisation URL's query and every token request body use the
  `application/x-www-form-urlencoded` serialiser of the WHATWG URL standard (`URLSearchParams`): UTF-8, the
  characters `A-Z a-z 0-9 * - . _` as they are, a space as `+`, every other byte as `%XX` with upper-case hex. PHP's
  `urlencode` differs only for `*` (it writes `%2A`), so WordPress restores `*`. The authorisation URL appends its
  parameters to the base with `?`, or with `&` when the base already has a query, in the order of section 10.3
  step 2: `generic` `response_type, client_id, redirect_uri, state, code_challenge, code_challenge_method`, then
  `scope` when there is one; `google` the same six, then `scope, access_type, prompt, include_granted_scopes`;
  `shopify` `client_id, scope, redirect_uri, state, code_challenge, code_challenge_method`.
- **Client authentication** at the token endpoint (RFC 6749 §2.3.1):
  - `basic`: `Authorization: Basic <base64 of form-encoded clientId, ":", form-encoded clientSecret>`, and neither
    `client_id` nor `client_secret` in the body;
  - `post`: `client_id` and `client_secret` in the body, and no `Authorization` header;
  - `none`: `client_id` in the body only.

  Every token request is a `POST` with `Content-Type: application/x-www-form-urlencoded` and
  `Accept: application/json`, `redirect: "manual"` (WordPress: redirects off), within the 30 s token-request cap.
  `generic` adds `scope` and `audience` to a client-credentials body when the credential has them; `shopify` sends
  no `scope` there.
- **The Shopify callback `hmac`.** From the raw query string of the callback's URL (after `?`, before any `#`): split
  it on `&`, dropping empty pieces; drop every piece whose name (the text before its first `=`, still
  percent-encoded) is `hmac` or `signature`; sort the rest by name in byte order, keeping the received order of pieces
  with the same name; join them with `&`. The `hmac` is the lower-case hex HMAC-SHA256 of those bytes with the
  credential's client secret. The query must hold exactly one `hmac` piece, its value 64 lower-case hex digits,
  compared in constant time; an upper-case value doesn't verify. The raw query is used, not a parsed map, because a
  map loses repeated keys (`ids[]=1&ids[]=2`) and re-encodes values. `shopify-callback-hmac.json` starts with
  Shopify's own published example.
- **Times** in the fixtures are UTC instants in ISO 8601 with milliseconds (`2026-12-01T12:00:00.000Z`). `expiresAt` is
  the clock when the answer arrived plus `expires_in` seconds, and `refreshExpiresAt` plus `refresh_token_expires_in`;
  each platform stores its own form of the same instant.

## 11. Push

Wave 5, train 5D (design appendix `docs/superpowers/specs/2026-12-23-pro-integrations-wave-5-design.md` §9 and §10.4).
Sections 11.1 to 11.5 are that appendix's §9.1 to §9.5 word for word, and section 11.6 its §10.4, with its
cross-references pointed at this document (its section 8 is section 4.3, its sections 9.1 to 9.5 are sections 11.1 to
11.5, its section 10.4 is section 11.6, its programme call 8 is the default of `rules.missing`), except where D53 and
D54 amend them: each amended row or sentence names its decision. Section 11.7 fixes the exact rules the shared fixtures
pin (`docs/shared/fixtures/push/`, fixtures README), and section 11.8 lists what re-reading Shopify's and WooCommerce's
webhook pages, and WooCommerce 11.0.2's code and deliveries, changed. Push never imports a delivery (D52).

### 11.1 Receivers

| Receiver | Subscriptions | Verification | The hint |
| --- | --- | --- | --- |
| `shopify` | Created by Flux with `webhookSubscriptionCreate` when the source's **Push changes** is turned on, deleted when it's turned off or the source is deleted (`onSourceSaved` / `onSourceDeleted`, section 11.6). Topics: `PRODUCTS_CREATE`, `PRODUCTS_UPDATE` and `PRODUCTS_DELETE` for products; `COLLECTIONS_*` for collections. Each is created with `includeFields: ["id", "admin_graphql_api_id", "updated_at"]`, so bodies stay tiny. | `X-Shopify-Hmac-Sha256`: base64 HMAC-SHA256 of the raw body, keyed by the credential's client secret (or `webhookSecret` with `auth: "token"`). | The GID from `admin_graphql_api_id`. When it is missing (delete bodies carry only `id`), the GID is built as `gid://shopify/Product/<id>` or `gid://shopify/Collection/<id>` from the topic. |
| `woocommerce` | Made by the user under WooCommerce → Settings → Advanced → Webhooks, topics "Product created/updated/deleted/restored", with the delivery URL and the secret the source dialog shows (the key is read-only). | `X-WC-Webhook-Signature`: base64 HMAC-SHA256 of the raw body, keyed by the generated secret, or by the previous secret for 24 hours after **Rotate**, so deliveries keep verifying until the new secret is pasted into WooCommerce. WooCommerce's creation ping (a form body `webhook_id=<n>`, unsigned) is answered `200` and recorded nowhere. | The product `id`, or for a variation (`parent_id` not 0) its parent's ID, so the parent and all its variations are re-read. D53: a variation is one whose `type` is `"variation"`, and one whose `parent_id` is 0 (deleted before WooCommerce built the body) can't be read. |

Every hint means "re-read this ID". A deletion needs no flag: an ID the API no longer returns leaves the output.

**Keeping subscriptions alive.**
- **Shopify** retries a failed delivery 8 times over about 4 hours, then removes subscriptions created through the
  Admin API. So the Shopify connector's daily full refresh lists the source's subscriptions and recreates any that are
  missing, with a run warning: "Shopify had removed the push subscriptions; they were recreated".
- **WooCommerce** doesn't retry. It disables a webhook at the 7th consecutive failure
  (`woocommerce_max_webhook_delivery_failures`, default 5, is how many failures it counts before the next one
  disables it; D53 amends the appendix's "after 5") and doesn't replay what it missed.
  - The source shows **Last delivery** (the time of the last verified delivery).
  - The docs explain how to set the webhook back to Active.
  - The daily full refresh catches up whatever was missed.
- The site answers `2xx` to every verified delivery (section 11.3), so Flux itself never causes either. What remains is
  a site that is down, or a body over 8 MiB, which EmDash refuses before the route runs. The docs say both.

### 11.2 Turning push on

The source dialog shows **Push changes** for kinds with a receiver. Turning it on makes the core (WordPress Pro, on
WordPress) generate:

- a `pushId` (16 random bytes, base64url), stored on the source row. On EmDash the core also writes the KV key
  `push:to:<pushId>` → `sourceId`, and clears it with the `pushId`, so a delivery finds its source with one key read;
- for WooCommerce, the webhook secret (32 random bytes, hex), stored as a `secret` credential named by the source,
  shown with the URL and copy buttons, and rotatable.
  - **Rotate** keeps the previous secret, accepted for 24 hours, and the dialog says to paste the new one into
    WooCommerce. On EmDash the previous secret is a second `secret` credential, `<name>-previous`, and the rotation
    time is `pushRotatedAt` on the source row. The retention sweep deletes the previous credential after 24 hours.
  - **Revoke the old secret now** sits next to Rotate, for a leaked secret: it deletes the previous secret at once.

On WordPress, Pro keeps the `pushId`, the secret and the previous secret in its own table keyed by source ID
(section 11.6), never through the free plugin's source store, so saving them doesn't fire
`flux_importer_source_saved` again.

The push URL is `<site>/_emdash/api/plugins/fluximporter/push?to=<pushId>` on EmDash, and
`<site>/wp-json/flux-importer-pro/v1/push/<pushId>` on WordPress. Turning push off clears the `pushId`, and the inbox is
deleted (D54: its rows; the meta record is kept, section 11.7, "Turning push off").

### 11.3 Receiving a delivery

The core's public push route runs these steps, in order. It makes no outbound request and answers within Shopify's 5
seconds.

1. **Size and method.** `POST` only. The route accepts up to 8 MiB (EmDash's maximum). `Content-Length` is checked
   first on WordPress, where PHP has already read the body.
2. **Lookup.** `to=<pushId>` names the source through one key read (`push:to:<pushId>` on EmDash; the meta table's
   `push_id` column, indexed, on WordPress). An unknown `pushId`, a source with push off, or
   a kind with no receiver answers `401 {"error":"unauthorized"}`, the same body as a bad signature.
3. **Unverified limit.** A body of 1 MiB or less is always verified (an HMAC over 1 MiB costs a few milliseconds,
   and the body is already read), so a flood can't stop a genuine delivery of that size. Shopify's bodies with
   `includeFields`, and almost all WooCommerce product bodies, are far under it. Past 120 failed verifications a
   minute per source, a body over 1 MiB answers `401` without computing an HMAC. A genuine WooCommerce body that
   large, sent during a flood, can therefore be refused; the daily full refresh catches up, and the docs say so.
4. **Verify.** The core resolves the receiver's secrets (the source's credential `clientSecret`, `webhookSecret`, or
   the generated secret and, for 24 hours after a rotation, the previous one). It passes only those secrets, the raw
   body and the declared headers to the receiver's `verify`, which compares in constant time. On failure it answers
   `401` and counts toward step 3's limit. A WooCommerce ping (`verify` answers `"ping"`, D54) answers `200` here and
   does nothing else.
5. **From here on, every answer is `2xx`. Replays** (D54 moves this step before the receiver's cap, the appendix's
   step 5, so a replayed delivery never sets `overflow`). The headers aren't signed, so these stop naive replays only.
   Step 7 bounds a crafted one.
   - The meta record keeps a ring of the last 64 delivery IDs (`x-shopify-webhook-id`, else `x-shopify-event-id`;
     `x-wc-webhook-delivery-id` with the body's SHA-256, D53). A delivery whose ID is in the ring answers `200` and
     does nothing, not even a mark.
   - A Shopify delivery whose `x-shopify-triggered-at` is more than 5 hours old (Shopify's 4-hour retry window plus a
     margin) answers `200` and does nothing.
   - A crafted replay of a body that sets `overflow` (step 6, or one of WooCommerce's REST error bodies) adds no new
     `overflow` while one is waiting (D54), so it costs at most one full refresh per run, about one a minute; rotating
     the secret stops it.
6. **The receiver's cap.**
   - A body over the receiver's own cap (Shopify 1 MiB, WooCommerce 8 MiB) sets `overflow` and answers `202`.
   - A body the receiver can't read sets `overflow`, logs a warning, and answers `202`.
   - Either way steps 8 to 10 still run (D54), so the full refresh `overflow` asks for is marked.
7. **Record the hint** in the inbox (section 11.4).
   - A hint whose record ID is already pending (unread by any fetch) adds nothing and never sets `overflow`, even past
     the rate. So a replayed body, whatever its headers, costs at most one re-read of that ID a minute.
   - A new hint past 600 a minute per source sets `overflow` instead of being stored, and answers `202`. The counter
     `push:rate:<sourceId>:<minute>` is read before storing and incremented only when a hint is stored, so it counts
     new hints only.
   - A delivery that names no record of the feed (a topic outside the receiver's, D53) records nothing, marks nothing,
     and answers `202`.
8. **Licence.** The core asks the extension for the **cached** licence state only (`await licenceCached(context)`),
   never the network. A cached "ok but lapsed" answer, and no cached answer at all, count as inactive. While inactive,
   the hint stays in the inbox, the schedule isn't marked, and the answer is `202`. The next run after renewal reads
   the held hints.
9. **Mark due.** Every active schedule on the source is marked due at the earliest moment the trigger's rules allow
   (`markDueSoon`). This changes the first draft:
   - a mark within 60 s of the last, or while a run is busy, is **deferred**, not refused;
   - a paused schedule isn't marked.

   A pending hint (step 7) and an `overflow` (steps 6 and 7) mark too (D54).
10. **Answer** `202 { accepted: 1 }` (a ping or a replay: `200`).

At the end of every run of a push source, the core checks the inbox for hints newer than the committed `inboxMark`, and
marks the schedule due again if there are any. So a delivery that lands during a run is never stranded until the next
cron time. (D54 pins it: only after a committed run, only while the cached licence is active, and when the meta
record's `seq`, which an `overflow` also moves, is above the run's `inboxMark`; section 11.7, "The end-of-run
re-mark".)

On Workers, the import runs at the next Cron Trigger, as every schedule does there. The docs say so.

### 11.4 The inbox

Rows are **append-only**, so a drain can never delete a hint that arrived after the fetch that read it.

- **EmDash rows.** A core storage collection, `pushHints`, indexed by `sourceId` and `["sourceId", "seq"]`. Each row is
  keyed `<sourceId>:<seq>` and holds `{ sourceId, recordId, seq, receivedAt }`. There are no payloads.
- **Pending markers.** Core KV `push:pending:<sourceId>:<hex SHA-256 of the record ID>` holds the `seq` of that ID's
  latest row. A marker whose `seq` is at or below the meta record's `readMark` is stale and counts as absent.
- **The meta record per source** (core KV `push:meta:<sourceId>`, updated by compare-and-set):
  `{ count, seq, readMark, inflight, overflow, overflowSeq, lastDeliveryAt, lastFailedVerificationAt, recent }`
  (D54 adds `lastFailedVerificationAt`, section 11.7). `recent` is the ring of step 5, and `inflight` lists the `seq` values reserved but not yet written, each with its time. A delivery does its
  inbox checks with single-key reads and writes, and no list or query (marking the source's schedules afterwards, step
  9, is an indexed lookup of its schedules, outside the inbox):
  1. read the meta record and the record ID's marker;
  2. if the marker's `seq` is above `readMark`, the hint is pending: compare-and-set only `recent` and
     `lastDeliveryAt`, and store nothing;
  3. otherwise, if `count` is 10,000 or the rate is exceeded, set `overflow` (and `overflowSeq`, which takes the next
     sequence number, D54, unless an overflow is already waiting: section 11.7) instead of storing;
  4. otherwise **reserve**: compare-and-set `seq + 1`, `count + 1`, and add `{ seq, at }` to `inflight`;
  5. write the row and the marker. If more than 30 s have passed since the reservation, skip them and set `overflow`
     in the next step instead, so a late row can't land under a read;
  6. **settle**: compare-and-set to remove the `seq` from `inflight`, and only then add the delivery ID to `recent`.
     A delivery that crashes before settling leaves its ID out of `recent`, so the sender's retry is processed.

  A fetch starts with `beginRead`, which sets `readMark` by compare-and-set on the same meta record, so a delivery and
  a fetch start are serialised. It drops `inflight` entries older than 60 s as crashes, then sets `readMark` to
  `min(inflight) - 1` if any remain, else to `seq`. A row still being written therefore stays above the mark, and the
  next fetch reads it. A delivery after the fetch started sees its marker as stale and appends a new row.
- **WordPress Pro.**
  - `{prefix}flux_importer_push` has an auto-increment `id` as the primary key and the source's `seq`, the meta row's
    `seq` plus one taken inside the lock below (D54 amends the appendix's auto-increment `seq`), with a unique index on
    `(source_id, seq)` and an index on `(source_id, key_hash, seq)`.
  - `{prefix}flux_importer_push_meta` has one row per source: `count`, `seq`, `read_mark`, `overflow`,
    `overflow_seq`, `last_delivery_at`, `last_failed_verification_at`, `recent`, and the push settings (`push_id`, the sealed secret and previous
    secret, `rotated_at`).
  - A delivery and a fetch start each take a row lock on the source's meta row (`SELECT … FOR UPDATE` in a
    transaction), so the pending check, the insert and the `read_mark` update are serialised. The insert happens
    inside that lock, so WordPress needs no `inflight` list.
  - **Revoke the old secret now** clears `previous_secret` at once.
- **Reading, in pages.** The fetch gets `push: { count, overflow, seq, pages() }`, where `seq` is the `readMark` that
  `beginRead` set, and `pages()` yields record IDs 100 rows at a time in `seq` order, up to it (EmDash storage cursors;
  SQL `LIMIT` on WordPress).
  - It reads up to the `readMark` it set at the start, and records that as `state.inboxMark`.
  - The same ID in several rows is read once (a set of the IDs seen, at most 10,000).
  - With 1 to 250 rows, no overflow and no full refresh due, the fetch is **hint-only**: it skips the listing,
    re-reads the hinted IDs, and reuses everything else. A run with no hints lists and reuses as usual, so a webhook
    the sender disabled can't leave the mirror stale.
- **Draining** happens at the start of the next fetch, never inside the one that read the hints.
  - The core deletes, in pages, the rows with `seq` up to the committed `previous.state.inboxMark`. Rows never change,
    so a hint delivered later has a higher `seq` and survives.
  - It then **recomputes** `count` from storage (an indexed count of the source's rows), so no crash, duplicate or
    sweep can make it drift.
  - It clears `overflow` when the committed fetch was a full refresh started after `overflowSeq` (one whose
    `inboxMark` is at or above `overflowSeq`, D54).
  - A fetch the core refused, or one that failed, committed nothing, so nothing is drained.
- **Bounds.**
  - At most 10,000 rows per source, about 1 MB, since there are no payloads. Reading a full inbox holds at most 10,000
    IDs in memory, well inside a Worker's 128 MB; Task 23 measures it on `test:cf`.
  - The retention sweep deletes rows older than 7 days and stale markers. If it deletes rows that no committed fetch
    read (a `seq` above the committed `state.inboxMark`, not above `readMark`, which a failed fetch also advances), it
    sets `overflow`, so the next fetch is a full refresh. It then recomputes `count`.

### 11.5 The mirror

Hints join list and reuse (section 4.3). Hinted IDs are re-read, and an ID the API no longer returns leaves the output.
Records gone from the mirror follow `rules.missing`, which defaults to leaving them alone.

### 11.6 Free-core additions: the route, the inbox and source hooks

Each addition is dormant until Flux Importer Pro uses it.

- **EmDash.**
  - The route `push`: `public: true`, `methods: ["POST"]`,
    `request: { body: "bytes", maxBytes: 8_388_608, headers: PUSH_HEADERS }`, `response: "raw"`. It is **registered
    in the 5A core release** (0.12.0) with this final declaration and a handler that answers
    `401 {"error":"unauthorized"}`, so sites are asked for consent once (D21). Train 5D's core release gives it its
    handler, which answers an unknown target and a bad signature with that same body.
  - `PUSH_HEADERS` is fixed: `content-type`, `content-length`, `x-shopify-hmac-sha256`, `x-shopify-topic`,
    `x-shopify-shop-domain`, `x-shopify-webhook-id`, `x-shopify-event-id`, `x-shopify-triggered-at`,
    `x-shopify-api-version`, `x-wc-webhook-signature`, `x-wc-webhook-topic`, `x-wc-webhook-resource`,
    `x-wc-webhook-event`, `x-wc-webhook-id`, `x-wc-webhook-delivery-id`, `x-wc-webhook-source`.
  - `FluxImporterExtensions` gains:
    - `pushReceivers?: Record<kind, PushReceiver>`, where `PushReceiver` is `{ toggleField; maxBytes;
      secretOf(config); deliveryId({ headers, bodySha256 }); verify({ body, headers, secrets }); hints({ body, headers,
      config }) }`, pure functions again (D53 gives `deliveryId` the body's hash; D54 makes `verify` answer
      `"valid"`, `"invalid"` or `"ping"`).
      `secretOf` names where the secret lives (a credential's `clientSecret`, a secret field, or the generated
      secret), and the core resolves it;
      **The source pin** (the fingerprint that pauses a source's schedules when its config changes) leaves out the
      keys push owns: the receiver's `toggleField`, its optional `pushOnlyFields`, and the secret field `secretOf`
      names (`{ from: "secret", field }`, Shopify's `webhookSecret`; each left out as a config key and as a name in the
      config's `credentials` map), so turning push on or off, or setting or rotating a push-only secret, neither
      pauses a schedule nor asks to update one, while every other config change pins as before. The set is bounded
      by the kind's form: `toggleField` is a `boolean` field, and every other key is an optional `secret` or
      `secret-textarea` field (never `credentials`), so a text, choice or other field that says what is fetched
      (`store`, `shop`, `resource`, `status`, `auth`) always pins; EmDash refuses a receiver outside these at start-up
      and ignores a `secretOf` answer outside them, and WordPress (whose add-on names the toggle, then the secrets,
      through the `flux_importer/push_keys` filter) drops the names outside them with a notice. A fetch token is a
      secret field too: a receiver that declared one would only skip the pause for a rotated token, which isn't
      another source. A config holding none of these keys pins as before on both cores. On EmDash a schedule pinned by an
      older core keeps running, its pin rewritten at its next launch or after a source save; WordPress rewrites no
      pin, so a schedule whose source already held a push key when its add-on began naming the keys pauses once;
    - `licenceCached(context): Promise<"active" | "inactive">`, which reads the gate's cached state from KV and never
      calls the licence service;
    - `onSourceSaved?(input: { source, previous, pushUrl | null, tokens, context })` and `onSourceDeleted?(input)`
      (Shopify subscriptions). A hook's error saves the source anyway and shows as a warning on it.
  - **Changed interfaces** (from the Wave 5 plan's Tasks 21, 22, 23 and 25, which their briefs carry):
    - `deliveryId({ headers, bodySha256 }): string | null`, synchronous, where `bodySha256` is the lowercase hex
      SHA-256 of the raw body, computed once by the core (the plan had `deliveryId(headers)`; D53);
    - `secretOf(config)` answers `{ from: "credential", field, key } | { from: "secret", field } | { from: "generated" }
      | null` (the plan had `{ credentialField; part } | { secretField } | { generated: true } | null`); `null`, like a
      secret that can't be resolved, makes the route answer as step 2 does;
    - `verify` gets `secrets: { current: string; previous: string | null }` (the plan had `secrets: readonly string[]`)
      and answers `"valid" | "invalid" | "ping"`;
    - `hints` answers `readonly (string | number)[]`, record IDs typed as the connector's ID key, `[]` for a delivery
      that names no record, and throws for one it can't read; the core treats any throw so (the plan had
      `readonly string[] | "unreadable"`; section 11.7);
    - `recordHints(deps, sourceId, ids: readonly (string | number)[], opts)` keeps each ID's type, since the marker
      hash is over the ID's JSON (`7` and `"7"` differ) and a row's `recordId` is what `pages()` yields (the plan had
      `readonly string[]`); `ProviderFetchInput.push.pages()` yields `readonly (string | number)[]` likewise;
    - `PushMeta` gains `lastFailedVerificationAt: number | null`, epoch milliseconds like `lastDeliveryAt` (WordPress
      `last_failed_verification_at`);
    - unchanged: the plan's optional `triggeredAt?(headers): number | null` (Shopify's only) stays, with section 11.7's
      "Stale Shopify deliveries" as its rule;
    - the end-of-run re-mark and turning push off follow section 11.7, not the plan's wording;
    - `ProviderFetchInput.push` carries `url?: string`, the source's current push URL, which Shopify's full refresh
      needs to recreate missing subscriptions; `push` is absent while push is off, and `url` is absent when the site
      has no configured address to build it from (Task 22's ruling 1, 12-24);
    - `onSourceSaved`'s input gains `previousUrl: string | null`: the push URL before the save when the save turned
      push off or changed the URL (a new `pushId`), else `null`; `onSourceDeleted`'s input gains `previousUrl`, the
      push URL the source had when it was deleted (`null` with push off). Shopify lists subscriptions by URL only, so
      without it the old subscriptions can't be found (Task 22's ruling 2);
    - both source hooks get `secrets: Record<string, string>`, each stored value that `config.credentials` names,
      decrypted and keyed by the secret's name as `fetch` gets them, beside `tokens` (one per OAuth credential),
      `pushUrl`, `previousUrl` and `source: { id, kind, config }`, where `config` is the stored configuration as
      `parseConfig` answered it, `credentials` map (secret name → credential name) included. With Shopify's default
      `auth: "token"` the admin token is in `secrets`, so the hook can make and delete subscriptions. For a delete the
      core reads them before it removes anything of the source (ruling of 12-24);
    - the Pro connectors' `secretProblem(names, config?)` gets the parsed configuration as its second argument, so
      Shopify's `webhookSecret` rule can read `auth` and `push`. The core already passes `parseConfig` the whole
      configuration, `credentials` included, and Pro's provider wrapper passes it on (Task 22's ruling 3).
  - The core generates or clears `pushId` itself when the receiver's `toggleField` changes, so the extension never
    sets one.
  - The core owns `pushId`, the generated secret, the `pushHints` collection, the meta record, the rate counters,
    draining, `markDueSoon` and the end-of-run re-mark. `ProviderFetchInput` gains `push?`.
- **WordPress.**
  - The free plugin gains:
    - `Scheduler::markDueSoon(int $sourceId): int`;
    - the end-of-run re-mark hook (`flux_importer_run_finished`);
    - the actions `flux_importer_source_saved` and `flux_importer_source_deleted`.
  - Pro owns the route, the tables (rows, and a meta row per source that also keeps `pushId` and the secrets), the
    receivers and the admin push section. The WordPress add-on model lets Pro register its own public REST route.
    `Licence/Gate.php` gains `cachedState()`, read from its cached option with no request.

### 11.7 Exact rules the fixtures pin

`docs/shared/fixtures/push/` (fixtures README) holds the cases both cores and both Pro packages replay:
`signatures.json` (the receivers' `verify`), `hints/` (their `hints`), `receive/` (the route, steps 1 to 10) and
`inbox/` (recording, reading, draining and the sweep).

**Values.**

| Name | Value |
| --- | --- |
| `pushId` | 16 random bytes, base64url without padding: 22 characters of `A-Z a-z 0-9 - _` |
| WooCommerce webhook secret | 32 random bytes as 64 lowercase hex digits |
| `PUSH_MAX_BYTES` | 8,388,608 (8 MiB) |
| `PUSH_ALWAYS_VERIFY_BYTES` | 1,048,576 (1 MiB); also Shopify's `maxBytes`. WooCommerce's is 8,388,608. |
| `PUSH_UNVERIFIED_PER_MINUTE` | 120 |
| `PUSH_RATE_PER_MINUTE` | 600 |
| `PUSH_RECENT_IDS` | 64 |
| `SHOPIFY_PUSH_MAX_AGE_MS` | 18,000,000 (5 hours) |
| `PUSH_PREVIOUS_SECRET_MS` | 86,400,000 (24 hours) |
| `INBOX_MAX_ROWS` | 10,000 |
| `INBOX_PAGE` | 100 |
| `HINT_ONLY_MAX` | 250 |
| `PUSH_INFLIGHT_MAX_AGE_MS` | 60,000 |
| `PUSH_ROW_WRITE_LIMIT_MS` | 30,000 |
| `INBOX_MAX_AGE_MS` | 604,800,000 (7 days) |

A minute is `floor(<epoch milliseconds> / 60000)`, in UTC: `push:rate:<sourceId>:<minute>` counts the hints stored in
it, and `push:unverified:<sourceId>:<minute>` the failed verifications. Both are KV counters on EmDash (options or
transients on WordPress) that may expire after 120 s.

**Answers.** Every answer has `Content-Type: application/json` and one of these bodies, byte for byte:

| Answer | When |
| --- | --- |
| `401 {"error":"unauthorized"}` | Step 2 (a `to` that isn't 22 base64url characters is unknown without a key read), step 3, step 4. |
| `200 {"accepted":0}` | A ping (step 4), a replay or a stale Shopify delivery (step 5). |
| `202 {"accepted":1}` | Everything else after step 4, whether it stored a row, found the hint pending, set `overflow`, or named no record. |

On WordPress a missing `Content-Length`, or one over 8 MiB, answers `413 {"error":"too_large"}` at step 1, and so does
a body that turns out longer than 8 MiB when read; on EmDash, EmDash itself refuses the body before the route runs.

**Headers.** Names are case-insensitive: the core lower-cases them before calling the receiver, so
`X-Shopify-Hmac-SHA256` is `x-shopify-hmac-sha256` (Shopify's page says HTTP/2 often lower-cases them anyway). Only
`PUSH_HEADERS` reach the receiver on EmDash, and WordPress passes the same ones, under the same lower-case hyphenated
names (`WP_REST_Request` stores them with underscores, which the core turns back into hyphens). A header that doesn't
have exactly one well-formed value (given twice, or with a value its rule below refuses) is read as absent.

**Secrets** (`secretOf(config)` answers one of these; the core resolves it and passes `secrets: { current, previous }`,
`previous` being `null` unless stated):

- `shopify` with `auth: "client-credentials"` or `"authorization-code"`: `{ "from": "credential", "field": "credential",
  "key": "clientSecret" }`, the OAuth credential's `clientSecret` (section 10.2);
- `shopify` with `auth: "token"`: `{ "from": "secret", "field": "webhookSecret" }`;
- `woocommerce`: `{ "from": "generated" }`, the generated secret, and `previous` the previous secret while
  `now < pushRotatedAt + 86,400,000` and the previous secret hasn't been revoked or swept (so exactly 24 hours after
  the rotation it is no longer passed).

A secret that can't be resolved (a deleted credential, an empty value) makes the route answer as step 2 does, before
any HMAC: Shopify's page says never to verify with a missing or empty key.

**Verification** (`verify`). The secret's UTF-8 bytes are the HMAC key; the message is the raw body, byte for byte,
before any parsing. The digest is base64 (RFC 4648 §4, with padding: 44 characters), and the receiver compares that
string with the header's value in constant time (`crypto.subtle.verify` over the same strings' bytes, or PHP's
`hash_equals`). It doesn't decode the header: a non-canonical encoding of the right bytes is `"invalid"`
(`shopify-non-canonical-base64`). A header that isn't exactly one such value, an empty secret and an empty header are
`"invalid"`, with no exception.

- `shopify`: the header `x-shopify-hmac-sha256`, against `current`. A hex digest is `"invalid"`.
- `woocommerce`: the header `x-wc-webhook-signature`, against `current`, then `previous` when it is given; `"valid"`
  when either matches. WooCommerce keys the HMAC with `wp_specialchars_decode(<secret>, ENT_QUOTES)`, which leaves a hex
  secret as it is.
- **The ping.** `woocommerce` answers `"ping"`, computing no HMAC, for a request with no `x-wc-webhook-signature` and no
  `x-wc-webhook-topic` header whose whole body is `webhook_id=` and 1 to 20 digits (at most 31 bytes; in PHP anchor
  with `\z` or the `D` modifier, since `$` also matches before a final newline). Any other unsigned request is
  `"invalid"`. A ping counts toward nothing and writes nothing. It proves only that the push URL reaches the site, not
  that the secret matches (WooCommerce makes up its own secret when the field is left empty), so the push section says
  so and shows the meta record's `lastFailedVerificationAt` (below) next to **Last delivery**.

**Delivery keys** (`deliveryId({ headers, bodySha256 })`, synchronous), for the ring. The core computes `bodySha256`
once, the lowercase hex SHA-256 of the raw body, after verification. `shopify` gives `x-shopify-webhook-id`, else
`x-shopify-event-id` (Shopify keeps the webhook ID across retries); `woocommerce` gives `x-wc-webhook-delivery-id`,
`:`, and `bodySha256` (D53). The header's value must be 1 to 200 characters from `!` to `~` (printable ASCII with no
space) other than `,`: both platforms join a header given twice as `a, b`, so a joined value is refused and the header
is absent (`joined-delivery-id-not-a-ring-key`). The limit is the header's, so a WooCommerce key is up to 265. Without
a key (`null`) the ring is neither checked nor written. The ring keeps the
last 64 keys in arrival order, dropping the oldest, so it can reach about 17 KB: WordPress keeps `recent` in a `TEXT`
column (or larger), not a `VARCHAR`.

**Stale Shopify deliveries.** `x-shopify-triggered-at` is read as an RFC 3339 date-time (any number of fractional
digits, `Z` or an offset). A delivery whose time is more than 18,000,000 ms before `now` is stale (`200`); exactly 5
hours is not. A missing or unreadable header, and a time in the future, aren't stale.

**Hints** (`hints`): a list of record IDs, typed as the connector's ID key (sections 2.19.8 and 2.20.6): GID strings
for Shopify, JSON numbers for WooCommerce. An empty list is "names no record" (step 7); a body that should name one
and doesn't makes `hints` throw. The core treats **any** throw from `hints`, whatever its class or message, as a body
it can't read (step 6: `overflow`, a warning, `202`), so no class crosses the Pro/core boundary, and the warning
doesn't include the error's message (it may quote the body). The fixtures write it `{ "error": "unreadable" }`.

- `shopify`: the topic is `x-shopify-topic`. `products/create`, `products/update` and `products/delete` name a
  `Product`, `collections/create`, `collections/update` and `collections/delete` a `Collection`; any other topic, and a
  topic of the other resource than the source's `resource`, names no record. So does a delivery whose
  `x-shopify-shop-domain`, lower-cased, isn't the config's `shop` as section 2.19.8 parses it (trimmed, lower-cased),
  not the stored text (D54, `shopify-shop-compared-as-parsed`); a missing header is not checked. The body must be
  a JSON object. Its `admin_graphql_api_id`, when it is a string `gid://shopify/<Product|Collection>/<digits>` of the
  topic's type, is the ID. Otherwise its `id`, a positive integer whose source text matches `^[1-9][0-9]*$` (so not
  `1e3`, `7.0` or `-1`), gives `gid://shopify/<type>/<digits>`, with the digits as written in the body: an ID past 2^53 (Shopify's own sample, 788032119674292922) loses digits through a parser that reads
  numbers as doubles, so the receiver takes the number's source text (JavaScript's `JSON.parse` reviver `context.source`;
  PHP's `JSON_BIGINT_AS_STRING`). A body that isn't a JSON object, or has neither, can't be read.
- `woocommerce`: the topic is `x-wc-webhook-topic`. `product.created`, `product.updated`, `product.deleted` and
  `product.restored` name a product; any other topic names no record. The body must be a JSON object with an integer
  `id` above 0. With `type` `"variation"`, the ID is `parent_id` when it is an integer above 0, and otherwise the body
  can't be read (D53); without that `type` it is `id`, whatever `parent_id` holds. `product.deleted` carries only `id`.
  A REST error object (`code`, `message`, `data`, no `id`) can't be read.

**Recording** (section 11.4's delivery steps). The meta record that doesn't exist yet is `{ "count": 0, "seq": 0,
"readMark": 0, "inflight": [], "overflow": false, "overflowSeq": 0, "lastDeliveryAt": null,
"lastFailedVerificationAt": null, "recent": [] }`. The fixtures write its times (`inflight[].at`, `lastDeliveryAt`,
`lastFailedVerificationAt`, a row's `receivedAt`) as ISO 8601 UTC strings with milliseconds; the plan's `PushMeta`
keeps epoch milliseconds, and a harness converts before comparing. The marker
of a record ID is keyed by the lowercase hex SHA-256 of the ID's compact JSON text (`7`, or `"gid://shopify/Product/1"`
with its quotes, and no escaped `/`: PHP needs `JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE` should it ever key
one), so the number 7 and the string `"7"` differ. Each ID of a delivery is recorded in turn:

- **pending** when its marker's `seq` is above `readMark`: `recent` gains the key and `lastDeliveryAt` is `now`;
- else **overflow** when `count` is 10,000 or more, or this minute's rate counter is 600 or more: in one
  compare-and-set, `seq` becomes `seq + 1`, `overflowSeq` that new `seq`, `overflow` `true`, `recent` gains the key
  and `lastDeliveryAt` is `now`. The rate counter doesn't move. While `overflow` is set and `overflowSeq` is above
  `readMark` (no fetch has started since), `seq` and `overflowSeq` stay as they are and only `recent` and
  `lastDeliveryAt` change (D54, `overflow-pending-takes-no-seq`);
- else **stored**: reserve (`seq + 1`, `count + 1`, `inflight` gains `{ "seq", "at": now }`), write the row
  `{ sourceId, recordId, seq, receivedAt: now }` and the marker (`seq`), increment the rate counter, and settle
  (`inflight` loses the `seq`; `recent` gains the key; `lastDeliveryAt` is the settle's `now`). A write more than
  30,000 ms after the reservation writes nothing, and the settle also takes an `overflow` as above.

**The last failed verification.** Each `401` of step 4 (not step 2's or step 3's) sets `lastFailedVerificationAt` to
`now` when it is `null` or at least 60,000 ms before `now`, so an unauthenticated flood writes the meta record at most
once a minute (`bad-signature-401`; `woo-previous-secret-revoked-401` keeps a time 59,999 ms old). Nothing else
changes it, turning push off keeps it, and the push section shows it with **Last delivery**.

Overflow from step 6 is the same compare-and-set. Step 3's counter is incremented by each `401` of step 4 only (not by
step 2's, nor by step 3's own `401`), and a body over 1,048,576 bytes is refused without an HMAC once the counter is
120 or more. WordPress runs pending, overflow and stored as one transaction under the meta row lock, so it has no
`inflight`; its pending check is "a row with this ID's key hash and a `seq` above `read_mark` exists", so it has no
markers either. The fixtures' `inflight` and markers are EmDash's, and the cases that split a delivery into phases
are EmDash's only. On WordPress the meta row always exists, since it holds `push_id`: a fixture's `meta: null` means
the default counters above, and in `expected` it means "unchanged from `before`".

**Reading.** At the start of a fetch the core drains, then calls `beginRead`; `pages()` yields the IDs of the rows
with `seq` up to `readMark`, in `seq` order, 100 rows at a time, and the fetch reads each distinct ID once. `beginRead`
drops each `inflight` entry more than 60,000 ms old (exactly 60 s is kept). The plan (section 4.3) is `full` with
`overflow` or a full refresh due, else `hint-only` with 1 to 250 rows, else `list`.

**Draining** uses the committed fetch's `state`: it deletes the rows with `seq` up to `state.inboxMark`, then sets
`count` to the number of the source's rows left, and clears `overflow` (and sets `overflowSeq` to 0) when the committed
fetch was full (`state.fullAt` equals `state.startedAt`) and `state.inboxMark` is at or above `overflowSeq`. A drain
leaves markers alone. A failed or refused fetch commits nothing, so the next drain uses the same `state`.

**The sweep** deletes the rows whose `receivedAt` is more than 604,800,000 ms before `now` (exactly 7 days stays), the
markers whose `seq` is at or below `readMark`, and the marker of each row it deletes when it still holds that row's
`seq`. When a deleted row's `seq` is above the committed `state.inboxMark`, it takes an `overflow` as above. Then it
recomputes `count`. The sweep is bounded per run: EmDash gives each part (the inboxes, the push keys, the counters and the
previous secrets) a fixed budget of storage operations, reads a source's markers a sixteenth of the listing at a time
(by the hash's first hex digit), keeps where the inbox part stopped in KV (`push:sweep`) so the next run continues there,
and sweeps each source and each part on its own, so one failure is logged and the rest still run. Cut short, it leaves
the inbox consistent: an overflow is taken before unread rows are deleted, and a recount cut short is redone when the
sweep resumes. WordPress sweeps with SQL and needs no budget.

**Turning push off** (D54) deletes the source's rows and keeps the meta record: `readMark` becomes `seq`, `count` 0,
`overflow` `false`, `overflowSeq` 0, `inflight` and `recent` empty, and `lastDeliveryAt` and
`lastFailedVerificationAt` stay. `seq` never decreases,
so every marker left behind is at or below `readMark`, stale until the sweep deletes it, and turned on again the
source's first hint for any ID is stored (`push-off-keeps-seq`).

**The end-of-run re-mark** (D54). When a run of a push source ends, the core marks its schedules again (as in
"Marks", below) if and only if the run committed, the cached licence is active, and the meta record's `seq` is above
the `inboxMark` that run committed. That covers a row stored during the run and an `overflow` taken during it, which
has a `seq` but no row (`overflow-during-busy-run-remarked`); a committed run with `seq` equal to its `inboxMark` re-marks
nothing (`remark-only-when-seq-above-mark`). A failed or refused run re-marks nothing, whatever the
inbox holds, so a failing source waits for its next cron time or delivery (`failed-run-remarks-nothing`).
"A run" is any committed job that reads the source, whatever started it: a schedule, an Admin, an agent or a re-run.
A real job of any origin makes every schedule of its source busy, so a delivery during a manual run waits for this
re-mark.

**Marks.** For each schedule of the source, in the source's order: a paused one is `paused` (not marked); a busy one is
`busy` (deferred to the end-of-run re-mark); one whose `lastTriggerAt` is less than 60 s before `now` is `deferred`,
due at `lastTriggerAt` + 60 s; any other is `marked`, due at `now`. With an inactive licence, none is marked. The
fixtures list each schedule's result and due time; `markDueSoon` keeps returning a count on both cores, so an
implementation asserts them through each schedule's stored state and next due time (paused and busy unchanged,
deferred due at `lastTriggerAt` + 60 s, marked due at `now`). A push mark that falls due while the source is busy
stays: the launch records `busy` and moves the mark to `now` + 60 s, so a deferred mark survives a manual run started
before it was due and launches within a minute of that run ending. The pump then goes on to the next due schedule in
the same tick (EmDash tries up to 5), so a source held by a paused or abandoned job never stops the other schedules. "Run now" and the trigger URL bring a mark
waiting in the future back to `now`. While only future marks wait, EmDash sets one one-shot wake at the earliest
instead of re-arming its pump every tick.

**Configuration.** Shopify's `push` and `webhookSecret` are section 2.19.8's, WooCommerce's `push` section 2.20.6's.
The receiver's `toggleField` is `push`.

**Shopify subscriptions.** `onSourceSaved` creates, for a `products` source, `PRODUCTS_CREATE`, `PRODUCTS_UPDATE` and
`PRODUCTS_DELETE`, and for `collections`, `COLLECTIONS_CREATE`, `COLLECTIONS_UPDATE` and `COLLECTIONS_DELETE`, each
with `webhookSubscriptionCreate(topic, webhookSubscription: { uri: <push URL>, includeFields: ["id",
"admin_graphql_api_id", "updated_at"] })` (2026-10: `uri` replaces the deprecated `callbackUrl`), and deletes the
source's subscriptions with `webhookSubscriptionDelete(id)` when push is turned off, the push URL changes, or the source
is deleted, finding them by the hook's `previousUrl` and calling the Admin API with the hook's `secrets` (the admin
token with `auth: "token"`) or `tokens` (section 11.6). `webhookSubscriptions(first: 100, uri: <push URL>)`
lists them (Shopify answers only the subscriptions this
app made through the API on this shop); the daily full refresh recreates any topic missing from that list, with
section 11.1's warning. `updated_at` also keeps Shopify from dropping a delivery as a duplicate: Shopify debounces
identical payloads that arrive close together. The documents and their recorded answers are pinned with the receivers
(the Pro connectors' push task) and checked on the owner's dev store at article capture.

**Logs and secrets.** No secret, signature header value, generated `pushId` or body text appears in an answer, a log
line, an error or a warning. The warning for a body that can't be read names the source, the receiver and the topic
only, the topic passed through `quoteSafely` (it is the sender's text). The fixtures list in `expected.absent` the texts that must appear nowhere.

### 11.8 What re-reading the providers changed

Shopify's HTTPS delivery, delivery structure, verification, payload customisation and troubleshooting pages, the
2026-10 `webhookSubscriptionCreate`, `webhookSubscriptions` and `WebhookSubscriptionTopic` reference and the 2026-10
webhook payload reference, WooCommerce's webhook page and REST API webhook section, and the code of WooCommerce 11.0.2
(`WC_Webhook`, `wc-webhook-functions.php`), were read on 2026-12-24. Deliveries were recorded from a throwaway
WooCommerce 11.0.2 (the pinned test zip of WordPress Pro) on WordPress 6.9.12 (the fixtures README). Implementers follow
section 11.7 where it adds to the appendix:

- **WooCommerce's delivery ID** is unique per webhook per second only (D53).
- **WooCommerce disables at the 7th consecutive failure**; `2xx`, `301` and `302` count as success (D53).
- **The ping** is recorded: form-encoded, unsigned, and it must get exactly `200` (D53).
- **Variations.** Saving a variation, through the CRUD layer or the REST API, delivers `product.updated` with the
  variation's `id`, `type: "variation"` and its `parent_id` (the appendix's F6, now recorded). WooCommerce builds the
  body at delivery time, so a variation or product deleted before then comes as `parent_id` 0 or a REST error (D53).
- **`product.deleted`** fires on a move to the trash with `{"id":<n>}`; a permanent deletion fires none. So a product
  deleted outright (or emptied from the trash) stays until the next full refresh, at most a day later.
- **Shopify's verification**: the client secret, the raw body before any parser, base64, constant time; never an empty
  key. Retries keep `X-Shopify-Webhook-Id`; deliveries of other subscriptions for one action share
  `X-Shopify-Event-Id`. After a client-secret rotation Shopify may sign with the old secret for up to an hour; the
  core has only the credential's current secret, so those deliveries get `401` and Shopify's retries (re-signed, same
  webhook ID) carry them once it switches. That retries are re-signed isn't documented: the owner's dev-store check at
  article capture rotates the secret once and records it, and if they aren't, the receiver gets a previous
  `clientSecret` for an hour as WooCommerce's previous secret works. The other way round, deliveries signed with the
  new secret get `401` until the credential holds it; once a delivery's retries run out Shopify removes the
  subscription (section 11.1), and the daily full refresh recreates it (section 11.7, "Shopify subscriptions").
- **Shopify's webhook API version** is the app's, not set per subscription, so `x-shopify-api-version` may differ from
  `2026-10`; the receiver reads only `id` and `admin_graphql_api_id`, which every version has.
- **`X-Shopify-Triggered-At`** has no documented format for these deliveries; the Events example gives
  `2026-11-26T12:34:56Z`, so section 11.7 reads any RFC 3339 time and skips the check when it can't.
