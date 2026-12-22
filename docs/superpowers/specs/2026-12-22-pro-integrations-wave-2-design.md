# Pro integrations, Wave 2: MySQL/MariaDB and PostgreSQL (design appendix)

Status: written 2026-12-22 for the owner's review. It is an appendix to
`docs/superpowers/specs/2026-12-22-pro-integrations-design.md` (the programme design), and it follows that design's
"Calls made for the builder", call 6 above all:

- the MySQL and PostgreSQL drivers join the existing Relay service and image, with no new service and no hosting
  change;
- the engine abstraction is a refactor of the released SQL Server code, done as its own task with SQL Server
  regression tests and a review before any new engine lands.

Where this appendix differs from the programme design or from the brief it was written from, the difference is in
"Deviations" at the end, with a recommendation.

The plan that implements it is `docs/superpowers/plans/2026-12-22-pro-integrations-wave-2.md`.

## 1. What Wave 2 ships

Two new connector kinds, on both platforms, under the shared contract (`docs/shared/connectors.md`):

| Connector | `kind` | EmDash on Node | EmDash on Workers, sandboxed sites | WordPress |
| --- | --- | --- | --- | --- |
| MySQL and MariaDB | `mysql` | direct (mysql2) | Relay | direct (`mysqli`) |
| PostgreSQL | `postgres` | direct (pg) | Relay | direct (`pgsql`, else `pdo_pgsql`), else Relay |
| SQL Server (unchanged) | `sqlserver` | direct (tedious) | Relay | Relay |

Each kind runs a query and writes its rows as JSON Lines, exactly like SQL Server (connectors.md §3.2). The free
readers and import engines don't change. A template used with these connectors sets `source.format: "jsonl"`, which
the wizards already write for SQL Server.

Every kind also gets an optional **watermark column**, SQL Server included (section 7). It lets a schedule skip a
query whose rows haven't changed without reading them.

Not in Wave 2:

- table or column pickers;
- a "test connection" button;
- client certificates (mutual TLS);
- SSH tunnels;
- IAM or Kerberos logins;
- a direct SQL Server connection on WordPress.

Each of these can follow later without changing this contract.

## 2. Facts checked (2026-12-22)

### 2.1 Node drivers

Relay is a Node 22 program bundled by esbuild into one CommonJS file (`packages/relay/build.mjs`), with native addons
left out (`external: ["cpu-features", "*.node"]`). It runs in `node:22-bookworm-slim`. So a Relay driver must be
pure JavaScript and bundle cleanly. EmDash on Node loads the drivers from `node_modules` through
`@fluximporter/emdash-pro/drivers/<name>` (`packages/emdash-pro/scripts/build.mjs`). EmDash on Workers loads none: its
entry (`index.workerd.ts`) registers no connector.

| Engine | Driver | Version (npm, 2026-12-22) | Why |
| --- | --- | --- | --- |
| MySQL, MariaDB | `mysql2` | 3.27.0, MIT | Pure JavaScript. Speaks the MySQL protocol to MySQL and MariaDB alike. Streams a result with `connection.pause()`/`resume()`. A per-column `typeCast` returns the server's text. Options for TLS (`ssl.ca`, `rejectUnauthorized`, `verifyIdentity`), `connectTimeout`, `multipleStatements: false` (the default) and a per-query `timeout`. |
| PostgreSQL | `pg` (node-postgres) | 8.23.1, MIT | Pure JavaScript client. `pg-native` is an optional peer that's never installed: Relay's build marks it external. `ssl` is passed to `tls.connect`. A named query always uses the extended protocol, which refuses more than one statement. Per-query `types` returns raw text, and `rowMode: "array"` returns rows as arrays. |

Rejected:

- **`mariadb` (MariaDB Connector/Node.js, 3.5.6):** LGPL-2.1, a poor fit for bundling into the proprietary Relay image,
  and it isn't needed, since mysql2 reads both MySQL and MariaDB.
- **`postgres` (porsager, 4.3.0):** fine, but pg's extended-protocol and raw-text behaviour are what this design
  relies on, and pg is the more widely used client.
- **`pg-cursor`:** the connector uses a server-side `DECLARE … CURSOR` instead (section 5.2), the same statement the
  WordPress build uses, so both platforms accept the same queries.

Doc pages:

- mysql2, all options (`ssl`, `typeCast`, `dateStrings`, `supportBigNumbers`, `jsonStrings`, `multipleStatements`,
  `allowPublicKeyRetrieval`): https://sidorares.github.io/node-mysql2/docs, with TLS at
  https://sidorares.github.io/node-mysql2/docs/documentation/ssl. Typings checked: `typings/mysql/lib/Connection.d.ts`
  in mysql2 3.27.0. `ssl.verifyIdentity` defaults to `false`, and mysql2 sends no server name for an IP address
  (`lib/base/connection.js`, `startTLS`).
- node-postgres client config and query config: https://node-postgres.com/apis/client
- node-postgres TLS: https://node-postgres.com/features/ssl
- node-postgres types: https://node-postgres.com/features/types
- node-postgres prepared (named) queries: https://node-postgres.com/features/queries

pg reads `PG*` environment variables and `~/.pgpass` for any setting it isn't given (`lib/connection-parameters.js`).
So the connector always passes `host`, `port`, `database`, `user`, `password` and `ssl` explicitly: a Relay host's
environment never changes a connection.

### 2.2 WordPress

WordPress itself connects through `mysqli`. The hosting handbook lists it as a required extension:
https://make.wordpress.org/hosting/handbook/server-environment/#php-extensions. So MySQL on WordPress uses `mysqli`.
`pdo_mysql` is common but not guaranteed, and is not used.

PostgreSQL has no extension WordPress needs, and many hosts ship neither `pgsql` nor `pdo_pgsql`. The add-on uses:

1. `pgsql`, when loaded. It gives the server's text for every value and each column's type OID
   (`pg_field_type_oid`), and `pg_query_params` runs exactly one statement.
2. Else `pdo_pgsql`, with `PDO::ATTR_EMULATE_PREPARES` off (a server-side prepared statement, one statement),
   `PDO::ATTR_STRINGIFY_FETCHES` on, and the type OID from `getColumnMeta()`.
3. Else none. Section 10.3 says what the admin sees.

Doc pages:

- `mysqli::real_connect` (flags `MYSQLI_CLIENT_SSL`, `MYSQLI_CLIENT_SSL_DONT_VERIFY_SERVER_CERT`):
  https://www.php.net/manual/en/mysqli.real-connect.php
- `mysqli::options` (`MYSQLI_OPT_CONNECT_TIMEOUT`, `MYSQLI_OPT_READ_TIMEOUT`):
  https://www.php.net/manual/en/mysqli.options.php
- `mysqli::ssl_set`: https://www.php.net/manual/en/mysqli.ssl-set.php
- `mysqli::query` with `MYSQLI_USE_RESULT` (unbuffered): https://www.php.net/manual/en/mysqli.query.php
- `mysqli_result::fetch_fields`: https://www.php.net/manual/en/mysqli-result.fetch-fields.php
- `pg_connect`: https://www.php.net/manual/en/function.pg-connect.php
- `pg_query_params`: https://www.php.net/manual/en/function.pg-query-params.php
- `pg_field_type_oid`: https://www.php.net/manual/en/function.pg-field-type-oid.php
- PDO_PGSQL DSN: https://www.php.net/manual/en/ref.pdo-pgsql.connection.php
- `PDOStatement::getColumnMeta`: https://www.php.net/manual/en/pdostatement.getcolumnmeta.php

The php.net user notes report that `MYSQLI_OPT_SSL_VERIFY_SERVER_CERT` can't be set through `options()` under mysqlnd.
So certificate checking is chosen with the `real_connect` flags only (section 4.2). Whether mysqlnd also checks the
host name is confirmed by a test (plan Task 7), not assumed.

### 2.3 Databases

- MySQL `max_execution_time` (milliseconds, read-only `SELECT` only):
  https://dev.mysql.com/doc/refman/8.4/en/server-system-variables.html#sysvar_max_execution_time
- MariaDB `max_statement_time` (seconds, decimal):
  https://mariadb.com/docs/server/ha-and-performance/optimization-and-tuning/query-optimizations/aborting-statements
- MySQL `START TRANSACTION READ ONLY, WITH CONSISTENT SNAPSHOT`:
  https://dev.mysql.com/doc/refman/8.4/en/commit.html
- PostgreSQL:
  - `BEGIN` / `SET TRANSACTION` (`READ ONLY`, `REPEATABLE READ`): https://www.postgresql.org/docs/16/sql-set-transaction.html
  - `DECLARE` (its query is a `SELECT` or `VALUES`): https://www.postgresql.org/docs/16/sql-declare.html
  - `FETCH`: https://www.postgresql.org/docs/16/sql-fetch.html
  - `statement_timeout`, `idle_in_transaction_session_timeout`, `TimeZone`, `IntervalStyle`, `bytea_output`,
    `extra_float_digits`: https://www.postgresql.org/docs/16/runtime-config-client.html
  - `sslmode`, `sslrootcert` (and `sslrootcert=system`, libpq 16 or later):
    https://www.postgresql.org/docs/16/libpq-connect.html and https://www.postgresql.org/docs/16/libpq-ssl.html
  - types: https://www.postgresql.org/docs/16/datatype.html (numeric, date/time, JSON, binary)

Tested versions: MySQL 8.4 (LTS), MariaDB 11.4 (LTS) and PostgreSQL 16, in Docker. The docs name these as the tested
versions and promise nothing for older ones.

## 3. Configuration (new connectors.md §2.6 and §2.7; §2.4 gains `watermark`)

Both kinds use the shared field rules of connectors.md §2. Their TLS fields have SQL Server's names, so the three
engines read alike.

### 3.1 MySQL and MariaDB (`mysql`)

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

### 3.2 PostgreSQL (`postgres`)

As MySQL, with `kind: "postgres"` and `port` defaulting to `5432`.

### 3.3 Shared rules

- `database` is 1 to 128 characters without control characters. Logins use a user name and a password.
- `query` is 1 to 65,536 characters, run as written (section 5).
- `pageSize`, 1 to 10,000, is how many rows are read from the server at a time. It bounds memory and doesn't change
  the output.
- `ca` is one or more PEM certificates, at most 65,536 characters, trusted in addition to the system's CAs (on
  WordPress, WordPress's bundle), as for FTPS (§2.2). It has no effect without `encrypt`.
- `watermark`, on all three SQL kinds, is the name of one of the query's columns, 1 to 128 characters without control
  characters (section 7). SQL Server gains it as an optional field: a stored SQL Server source without it behaves
  exactly as before.
- The only secret is `password`. `secretProblem` requires exactly `password`, as for SQL Server.

Example, as EmDash stores it:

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

## 4. TLS

### 4.1 Meaning (both engines, both platforms)

| `encrypt` | `trustServerCertificate` | Behaviour |
| --- | --- | --- |
| `true` | `false` (default) | TLS is required. The certificate's chain must lead to a trusted CA (the system's or WordPress's, plus `ca`) and must name `host`. No TLS, or a failed check, is `CONNECT_FAILED`. |
| `true` | `true` | TLS is required, but the certificate isn't checked (self-signed). The admin's help text says this protects against eavesdropping but not against impersonation. |
| `false` | any | No TLS: the login, the password included, and the rows travel in clear text. The admin says so, as for SQL Server. |

Known limits, written into the docs:

- **mysql2 with an IP address as `host`.** mysql2 sends no server name and skips the name check for an IP address,
  so it checks only the chain. The admin help says to use a host name for a full check.
- **MySQL without TLS** (`encrypt: false`) and a `caching_sha2_password` login (MySQL 8's default). The client must
  fetch the server's RSA key to send the password. The connector allows this (mysql2 `allowPublicKeyRetrieval: true`;
  mysqlnd does it by default) only when `encrypt` is `false`, a choice the admin has already made for clear text.

### 4.2 How each driver is set

| | `encrypt: true`, verified | `encrypt: true`, trusted | `encrypt: false` |
| --- | --- | --- | --- |
| mysql2 | `ssl: { ca: [system CAs…, ca], rejectUnauthorized: true, verifyIdentity: true }` | `ssl: { rejectUnauthorized: false }` | no `ssl`, `allowPublicKeyRetrieval: true` |
| pg | `ssl: { ca: [system CAs…, ca], rejectUnauthorized: true }` (Node checks the name against `servername`, or against the IP address) | `ssl: { rejectUnauthorized: false }` | `ssl: false` |
| `mysqli` | `ssl_set(null, null, <CA file>, null, null)` and the flag `MYSQLI_CLIENT_SSL` | the flag `MYSQLI_CLIENT_SSL_DONT_VERIFY_SERVER_CERT` | no flag |
| `pgsql` / `pdo_pgsql` | `sslmode=verify-full sslrootcert=<CA file>` | `sslmode=require` | `sslmode=disable` |

- **System CAs on Node.** When `ca` is set, Node's `tls.rootCertificates` plus `ca` are passed, so `ca` adds to the
  system's CAs and doesn't replace them. Without `ca`, `ca` isn't passed and Node's defaults apply.
- **The CA file on WordPress.** The FTPS connector's `CaBundle`: WordPress's `wp-includes/certificates/ca-bundle.crt`,
  plus `ca` in a private temporary file in uploads, deleted when the step ends. libpq needs a file: without one,
  `verify-full` looks for `~/.postgresql/root.crt`, and `sslrootcert=system` needs libpq 16, which many hosts lack.
- **WordPress mysqlnd name check.** If plan Task 7's test finds that mysqlnd checks only the chain, the WordPress
  admin help and docs say so, as for mysql2 with an IP address. The contract's rule stays.

## 5. Running the query

### 5.1 MySQL and MariaDB

After the login, on one connection:

1. `SET NAMES utf8mb4`, then `SET SESSION time_zone = '+00:00'`.
2. The server's time limit for the remaining total time (section 8). MariaDB is recognised by `SELECT VERSION()`
   containing `MariaDB`, and gets `SET SESSION max_statement_time = <seconds>`. MySQL gets
   `SET SESSION max_execution_time = <milliseconds>`.
3. `SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ`, then
   `START TRANSACTION READ ONLY, WITH CONSISTENT SNAPSHOT`.
4. The watermark check, when `watermark` is set (section 7).
5. The query, as written, unbuffered:
   - mysql2 streams with `connection.pause()` once `pageSize` rows wait, and `resume()` when they're read;
   - `mysqli` uses `MYSQLI_USE_RESULT`.

   One statement only: mysql2 runs with `multipleStatements: false`, and `mysqli::query` runs one statement.
6. `ROLLBACK`, then close.

The query must return exactly one result set. A statement that returns none (an `UPDATE`) is `QUERY_FAILED`, "The
query returned no result set". A `CALL`, which adds a status result after its rows, is `QUERY_FAILED`, "returned more
than one result set". Use a `SELECT` or a view.

### 5.2 PostgreSQL

After the login, on one connection:

1. `BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY`.
2. `SET LOCAL` for each of:
   - `TimeZone = 'UTC'`;
   - `DateStyle = 'ISO, YMD'`;
   - `IntervalStyle = 'iso_8601'`;
   - `bytea_output = 'hex'`;
   - `extra_float_digits = 1`;
   - `statement_timeout = <remaining ms>`;
   - `idle_in_transaction_session_timeout = 120000`.
3. The watermark check, when `watermark` is set (section 7).
4. `DECLARE flux_rows NO SCROLL CURSOR FOR <query>`, sent with the extended protocol (pg: a named query;
   `pg_query_params`; a PDO prepared statement with emulation off). The extended protocol refuses a second statement,
   so the query can't end the read-only transaction.
5. `FETCH FORWARD <pageSize> FROM flux_rows`, repeated until a fetch returns fewer rows.
6. `ROLLBACK`, then close.

`DECLARE` takes a `SELECT`, `VALUES`, `TABLE …` or `WITH … SELECT`. Any other statement is `QUERY_FAILED` with the
server's message. The docs say the query is a `SELECT`.

### 5.3 What the read-only transaction is for

It's defence in depth. A write fails inside it: MySQL error 1792, PostgreSQL "cannot execute … in a read-only
transaction". Both repeatable-read snapshots also make the watermark check and the rows agree (section 7). The docs
still recommend a login that can only `SELECT`, as for SQL Server.

### 5.4 Output

As connectors.md §3.2:

- one JSON object per row, keys in column order, each line followed by `\n`;
- an unnamed or duplicated column is `QUERY_FAILED`;
- no rows is an empty file;
- the file is named `query.jsonl`, of type `application/jsonl`.

Numbers and strings are written as JavaScript's `JSON.stringify` writes them, on both platforms. WordPress uses the
free plugin's `FluxImporter\Expressions\JsonValue::encode`, which already writes numbers as JavaScript does. So the
same rows give the same bytes, and the same SHA-256, on EmDash, Relay and WordPress.

## 6. Type mapping (connectors.md §3.2, new tables)

The connectors read every value as the server's text (binary values as bytes), never as a driver's converted value:

- mysql2 through a `typeCast` that returns `field.string()`, or `field.buffer()` for binary columns;
- pg through per-query `types` that return the text;
- `mysqli` and `pgsql` return text anyway;
- PDO with `ATTR_STRINGIFY_FETCHES`.

Each column's type comes from the result's metadata:

- MySQL: the column type, its flags (unsigned, binary), its character set (63 is binary) and its length (for `BIT`);
- PostgreSQL: the type OID.

The rules below then map text to JSON. No float ever stands in for a decimal. Reading text also avoids the float
recovery the SQL Server connector needs ("Fact V8" in `jsonl.ts`).

Each column type has a canonical name (the first column of the tables below). The shared value fixtures use these
names (section 11), so both platforms are tested with the same inputs.

### 6.1 MySQL and MariaDB

| Type | JSON value |
| --- | --- |
| `NULL` (any type) | `null` |
| `TINYINT`, `SMALLINT`, `MEDIUMINT`, `INT` (signed or unsigned), `YEAR` | number |
| `BIGINT`, `BIGINT UNSIGNED` | number between -(2^53 - 1) and 2^53 - 1, else a string of its digits |
| `BIT(1)` | `true` or `false` |
| `BIT(2)` to `BIT(64)` | the bits as an unsigned integer, with the `BIGINT` rule |
| `FLOAT`, `DOUBLE` | number, from the server's text |
| `DECIMAL` | string, exactly as the server writes it, so with the column's scale (`"9.50"`) |
| `CHAR`, `VARCHAR`, `TINYTEXT` … `LONGTEXT`, `ENUM`, `SET` | string (`SET` as the server writes it, `"a,b"`) |
| `JSON` | the JSON value itself, embedded (section 6.3) |
| `DATE` | `"2026-03-01"` |
| `DATETIME` | `"2026-03-01T09:30:00.000"`, without offset, as SQL Server's `datetime2`; the template's `date` mapping `tz` says which timezone it is in |
| `TIMESTAMP` | UTC with `Z`: `"2026-03-01T08:30:00.000Z"` (the session is in UTC) |
| `TIME` | `"09:30:00.000"`; a value outside one day keeps MySQL's form with milliseconds (`"-12:00:00.000"`, `"100:00:00.000"`) |
| zero dates (`0000-00-00`, `2026-00-00`, `0000-00-00 00:00:00`) | `null`: MySQL's conventional "no date" |
| `BINARY`, `VARBINARY`, `TINYBLOB` … `LONGBLOB` (character set 63) | string, base64 with padding |
| `GEOMETRY` and its subtypes, `VECTOR`, any other type | `QUERY_FAILED` naming the column and the type; the message suggests a cast such as `ST_AsText(col)` |

`TINYINT(1)`, MySQL's usual "boolean", is a number (`0` or `1`). Its display width isn't reliable metadata (MySQL 8.0.17
deprecated it). The template's `boolean` mapping reads `0` and `1`.

### 6.2 PostgreSQL

| Type | JSON value |
| --- | --- |
| `NULL` (any type) | `null` |
| `bool` | `true` or `false` |
| `int2`, `int4`, `oid` | number |
| `int8` | number between -(2^53 - 1) and 2^53 - 1, else a string of its digits |
| `float4`, `float8` | number, from the server's text (shortest exact form); `NaN` and `±Infinity` are `QUERY_FAILED`, as SQL Server refuses non-finite values |
| `numeric` | string, exactly as the server writes it (`"9.50"`); `NaN` and `±Infinity` are `QUERY_FAILED` |
| `money` | `QUERY_FAILED`: its text depends on `lc_monetary` (`"$1,234.50"`); the message says to cast to `numeric` |
| `text`, `varchar`, `bpchar` (padded as PostgreSQL returns it), `name`, `char`, `xml`, `inet`, `cidr`, `macaddr`, `macaddr8` | string |
| `uuid` | string, lowercase, as PostgreSQL writes it |
| an enum type, or any type in category `S` (string; for example `citext`) | string |
| a domain | its base type's rule |
| `json`, `jsonb` | the JSON value itself, embedded (section 6.3) |
| `date` | `"2026-03-01"` |
| `time` | `"09:30:00.000"` (`"24:00:00.000"` as written) |
| `timetz` | `"09:30:00.000+01:00"` |
| `timestamp` | `"2026-03-01T09:30:00.000"`, without offset |
| `timestamptz` | UTC with `Z`: `"2026-03-01T08:30:00.000Z"` |
| `interval` | string, ISO 8601 as the server writes it with `IntervalStyle = iso_8601` (`"P1DT2H"`) |
| `bytea` | string, base64 with padding (decoded from the server's hex form) |
| dates and timestamps with a year before 1 or after 9999, `BC`, `infinity`, `-infinity` | `QUERY_FAILED` naming the column; the message suggests a `CASE` |
| arrays, composite and range types, `bit`, `varbit`, geometric types, `tsvector`, any other type | `QUERY_FAILED` naming the column and the type; the message suggests `to_jsonb(col)`, which embeds as JSON |

Types without a fixed OID (enums, domains, extension types) are looked up once per fetch: `SELECT oid, typname,
typtype, typcategory, typbasetype FROM pg_catalog.pg_type WHERE oid = ANY($1)`, for the OIDs not in the table above.

### 6.3 Shared rules

- **Times.** Finer than a millisecond is truncated; no fraction is written as `.000`.
- **Embedded JSON.** A JSON value is embedded as JSON, not as a string. Its text is copied with the whitespace
  outside strings removed, so a line never breaks. It isn't parsed and written again, so numbers keep their exact
  digits (`12345678901234567890` stays as it is), and key order and duplicate keys stay as the server sent them
  (PostgreSQL's `json` keeps both). Text that isn't valid JSON (impossible from the server, but checked) is
  `QUERY_FAILED`.
- **Strings.** Every string is the server's UTF-8 text. The session's character set is UTF-8: `utf8mb4` on MySQL,
  pg's and libpq's `client_encoding` on PostgreSQL.

## 7. Change detection: the watermark (connectors.md §4)

Today SQL Server runs the query on every fetch and compares the SHA-256 of the JSON Lines with the last fetch's
(connectors.md §4). That rule stays for every SQL kind. A `watermark` adds a cheap check before the query.

**The check.** With `watermark` set, before the query, the connector runs one aggregate over the query:

| Engine | Check |
| --- | --- |
| MySQL, MariaDB | ``SELECT COUNT(*), MAX(`<watermark>`) FROM (\n<query>\n) AS flux_watermark`` |
| PostgreSQL | `SELECT count(*), max("<watermark>") FROM (\n<query>\n) AS flux_watermark` (extended protocol) |
| SQL Server | `SELECT COUNT_BIG(*), MAX([<watermark>]) FROM (\n<query>\n) AS flux_watermark` |

- The name is quoted the engine's way, a quote character in it doubled (`` ` `` to ` `` `` `, `"` to `""`, `]` to
  `]]`).
- The query is wrapped between line breaks, so a trailing `--` comment can't swallow the closing bracket.

**The state.** The check gives `rows` (the count) and `watermark`: the maximum, mapped by section 6 or §3.2, written
as its JSON text (for example `"\"2026-03-01T09:30:00.000\""`), and absent when the maximum is `NULL`. Both go into
the fetch's `state` with `configHash`, the SHA-256 (lowercase hex) of the parsed configuration without
`credentials`, as compact JSON in the field order of section 3:

```json
{ "configHash": "<64 hex>", "rows": 1342, "watermark": "\"2026-11-29T18:02:11.000\"" }
```

**The decision.**

- When `previous.state` has the same `configHash`, the same `rows` and the same `watermark` (both absent counts as
  the same), the fetch is unchanged: the query doesn't run, nothing is staged, and the last staged file stays.
- Otherwise the query runs, and the SHA-256 rule decides as before. A changed fetch, or a same-bytes one, stores the
  new `state`.
- A forced fetch never skips: the check still runs, so the new `state` can be stored, but the query always runs.
  On EmDash and Relay a forced fetch has no `previous`. On WordPress `force` is explicit.
- Without `watermark` there is no check and no `state`, as today.

**What it catches.**

- An insert or an update that raises the watermark changes the maximum.
- A delete changes the count.
- A delete plus an update raises the maximum.

It misses an update that doesn't touch the watermark column, and a delete plus an insert that leaves both values
equal. The docs say to use a column that every write sets, such as an `updated_at` with `ON UPDATE
CURRENT_TIMESTAMP` or a trigger, or an increasing version number. A forced run reads everything.

**Consistency.**

- MySQL and PostgreSQL run the check and the query in one repeatable-read snapshot, so they describe the same rows.
- SQL Server has no such transaction here, so the check runs first. A write between the check and the query can only
  make the next fetch run the query again, never skip a change.

**Cost and limits.**

- The check runs the query inside an aggregate. Both engines can usually skip reading the selected columns, but a
  complex query still costs about one run of itself. It never transfers rows.
- The check counts against the same 120 s total.
- The watermark column's type must have `MAX`: a number, a date or time, or a string. Not `json`, `bool` or `uuid` on
  PostgreSQL.
- On SQL Server, a query with `ORDER BY` and no `TOP`/`OFFSET` can't be wrapped. The server's error comes back as
  `QUERY_FAILED`, with a hint naming the cause: a final `ORDER BY`, or a final `;`.

**Why not an incremental fetch** (only rows above the watermark)? The staged file would then hold only some rows, and
a source whose "Missing entries" setting trashes or deletes missing entries would remove every row not in it. A full
file with a cheap skip keeps the existing import, missing-entries and rollback rules exactly as they are.

**State on each platform.**

- EmDash: `LastFetch.state` (connectors.md §4.1 gains a SQL row).
- WordPress: `LastFetch::$state`, a flat array of strings and finite numbers, which `LastFetch::validState` already
  accepts.
- Relay: `meta.state`, which Relay already keeps per connection and drops when the connection's settings change.

## 8. Limits and timeouts (connectors.md §5 and §6, unchanged)

- The size limit counts the JSON Lines bytes as they're written. Past it is `TOO_LARGE`: the query is cancelled and
  the connection closed.
- **Connect: 15 s** (DNS, TCP, TLS, login and session setup).
- **Total: 120 s** from the start of the fetch.
- The server's own limit is set to the time left before the query, so a query the client gave up on doesn't keep
  running on the server:
  - MySQL `max_execution_time` (milliseconds);
  - MariaDB `max_statement_time` (seconds, rounded up);
  - PostgreSQL `statement_timeout` (milliseconds).
- `idle_in_transaction_session_timeout` (PostgreSQL) closes a session whose reader stalls.
- Driver settings:
  - mysql2: `connectTimeout: 15000`, and the query's `timeout` set to the time left;
  - pg: `connectionTimeoutMillis: 15000`;
  - `mysqli`: `MYSQLI_OPT_CONNECT_TIMEOUT` and `MYSQLI_OPT_READ_TIMEOUT`, each the smaller of its limit and the step's
    time left, rounded up to whole seconds;
  - libpq: `connect_timeout` (whole seconds, at least 2).

## 9. Errors (connectors.md §7)

The codes are the same. How each engine's failures map:

| Code | MySQL, MariaDB | PostgreSQL |
| --- | --- | --- |
| `CONNECT_FAILED` | DNS, TCP or TLS failure; the server requires TLS and `encrypt` is `false`; `encrypt` is `true` and the server offers none | DNS, TCP or TLS failure; `encrypt` is `true` and the server refuses TLS (`sslmode` refused, or `S` not answered) |
| `AUTH_FAILED` | error 1045 (access denied), 1044 (database denied), 1049 (unknown database) | SQLSTATE `28P01`, `28000` (login refused), `3D000` (unknown database) |
| `QUERY_FAILED` | any other server error for the query, or the result rules of sections 5 and 6 | any other SQLSTATE for the check, `DECLARE` or `FETCH`, or the result rules of sections 5 and 6 |
| `TIMEOUT` | the connect or total limit ran out, or the server's limit stopped the query (MySQL 3024, MariaDB 1969) | the connect or total limit ran out, or `statement_timeout` (SQLSTATE `57014`) |

Messages name `host:port` and "the query", and quote the server's text masked by `quoteSafely` (EmDash, Relay) or the
WordPress connectors' equivalent. A password never appears.

**New, WordPress only: `DRIVER_MISSING`** (status 503). This site's PHP has no extension for the engine: PostgreSQL
with neither `pgsql` nor `pdo_pgsql`. It can't happen for MySQL, which WordPress requires. Section 10.3 says what the
admin sees.

## 10. Platforms

### 10.1 EmDash Pro

- New connectors in `@fluximporter/connectors`: `src/mysql.ts` and `src/postgres.ts`, on the shared SQL connector
  that the refactor of `src/sqlserver.ts` produces (plan Tasks 2 and 3).
- `@fluximporter/emdash-pro`:
  - its `dependencies` gain `mysql2` and `pg`, pinned;
  - its `exports` and its build gain `./drivers/mysql2` and `./drivers/pg`, which `fluxImporterProRoutes()` leaves to
    Node, as for tedious;
  - the connectors import `pg`'s default export (it's CommonJS), not named exports.
- Forms (`src/forms.ts`), labels "MySQL or MariaDB" and "PostgreSQL":
  - host;
  - port;
  - database;
  - user, with help "Use one that can only read";
  - password;
  - "Encrypt (TLS)", with the clear-text warning;
  - "Trust the server certificate";
  - "Extra CA certificates" (`textarea`);
  - query (`textarea`, "A SELECT that returns one result set…");
  - rows per read;
  - "Watermark column" (`text`, "A column every change updates, such as updated_at…").

  No new field type is needed: the core's form types are `text`, `number`, `boolean`, `textarea`, `secret` and
  `secret-textarea`. SQL Server's form gains the same watermark field.
- The Workers entry is unchanged: no driver reaches it, and Workers sites use Relay.
- No new admin routes: Wave 2 has no pickers.

### 10.2 WordPress Pro

- `src/Connectors/Sql/`: one provider class for every engine (`SqlProvider`, `SourceProviderInterface` and
  `DescribesForm`), driven by an engine (`MysqlEngine`, `PostgresEngine`), with shared config parsing, the JSON Lines
  writer, the watermark state and the CA file. WordPress Pro has no SQL code today (SQL Server is Relay-only there),
  so this is new code that mirrors the TypeScript shape, not a refactor.
- **One step.** A WordPress fetch runs in steps that fit the host's time limit (D8). A query can't resume in a new PHP
  request: its connection is gone, and a row offset is unreliable without a stable order. So a SQL fetch runs whole in
  one step:
  - its budget is `FetchLimits::stepBudget()` (20 s by default, `StepBudget::DEFAULT_SECONDS`);
  - the watermark check, the query and the write all fit in it;
  - when the step runs out, the fetch is `TIMEOUT` with the message "The query on host:port didn't finish within this
    site's N s step. Narrow the query, add a watermark column, or run it through Flux Relay, which has no step
    limit."
  - A part file left by a failed step is deleted, as for the other connectors.
- **Forms** as EmDash's, in the same words (as the SFTP provider mirrors `forms.ts`).
- **The Relay setup** (`RelaySetup`) is relabelled from "SQL Server (through Flux Relay)" to "Database through Flux
  Relay (SQL Server, MySQL, PostgreSQL)". Its ID `relay-sqlserver` and its behaviour stay. Relay serves every SQL kind
  as JSON Lines from the same URL shape.

### 10.3 PostgreSQL on WordPress without a driver

- The kind is still listed, so the admin learns why it can't be used and what to do. Its form carries a `notice`:
  "This site's PHP has no PostgreSQL extension (pgsql or pdo_pgsql). Ask your host to enable one, or read PostgreSQL
  through Flux Relay (Sources → Add → Database through Flux Relay)."
- Saving the source still works, so a host that adds the extension later needs no new setup.
- A fetch fails before any connection with `DRIVER_MISSING` and the same text. The run's error shows it, as every
  provider error is shown.
- The real-WordPress suite (wp-env's PHP image has neither extension) asserts both the notice and the error.

## 11. Relay (connectors.md §8)

- **Kinds.** Relay takes its kinds from `@fluximporter/connectors`' `connectors`, so `mysql` and `postgres`
  connections work once the connectors exist. `password` is already a secret field (`{ "env": "NAME" }` or a value).
  `ca` is inline PEM text in the configuration, like FTPS's.
- **Example** (`relay.example.json` gains):

  ```json
  "catalogue": {
    "kind": "mysql",
    "host": "mysql.internal",
    "database": "shop",
    "user": "flux_reader",
    "password": { "env": "SHOP_MYSQL_PASSWORD" },
    "query": "SELECT sku, name, price, updated_at FROM products WHERE active = 1",
    "watermark": "updated_at"
  },
  "articles": {
    "kind": "postgres",
    "host": "pg.internal",
    "database": "cms",
    "user": "flux_reader",
    "password": { "env": "CMS_PG_PASSWORD" },
    "query": "SELECT id, title, body, updated_at FROM articles WHERE published",
    "refreshMinutes": 15
  }
  ```
- **Serving.**
  - `Content-Type: application/jsonl` and `Content-Disposition: attachment; filename="query.jsonl"` for every SQL
    kind. §8.4 says "for SQL Server"; it changes to "for a SQL kind".
  - `Last-Modified` stays absent.
  - An unchanged watermark keeps the staged file and moves `Flux-Fetched-At`, as an unchanged file does.
- **Image.**
  - The same image, `ghcr.io/fluximporter/relay`, gets a new minor version (1.1.0).
  - The bundle adds mysql2 and pg; `build.mjs` adds `pg-native` to `external`. Nothing native is added, and the
    `Dockerfile` doesn't change.
  - `relay.yml` builds and publishes as before, on the owner's go.
- **Errors.** No new code. The SQL kinds' failures map as SQL Server's do (`CONNECT_FAILED`, `AUTH_FAILED`,
  `QUERY_FAILED`, `TIMEOUT` → 503; `TOO_LARGE` → 413).
- **README.**
  - "MySQL and MariaDB" and "PostgreSQL" sections with the fields, TLS and the read-only login;
  - a note that Relay is how Workers and sandboxed EmDash sites read these databases, and how a WordPress site reads
    PostgreSQL without a PHP extension, or a database it can't reach.

## 12. Shared fixtures

The SQL engines are private code (flux-pro, fluximporter-pro), so `packages/emdash/scripts/shared-fixtures.mjs` can't
generate their fixtures. That script also treats any file it didn't write under `docs/shared/fixtures/` as stale. So
the SQL fixtures are written by hand as part of the contract, in their own directory:

| File | Holds |
| --- | --- |
| `docs/shared/sql-fixtures/README.md` | What each file holds; that a changed fixture is a contract change; where the pinned copies live. |
| `docs/shared/sql-fixtures/mysql.sql` | Seed for MySQL 8.4 and MariaDB 11.4: database `flux`, a reader login `flux_reader` with `SELECT` only, table `type_cases` (one column per type of section 6.1, rows with edge values and `NULL`s), table `products` (watermark scenarios). Made-up credentials only. |
| `docs/shared/sql-fixtures/postgres.sql` | The same for PostgreSQL 16, with section 6.2's types, an enum, a domain and a `citext`-like string type (a domain over `text`, so no extension is needed). |
| `docs/shared/sql-fixtures/cases.json` | `[{ engine, name, query, expected }]`. `expected` is `{ jsonl }`, the exact bytes, or `{ error, messageIncludes }`. Every row of section 6's tables, the TLS-free result rules (unnamed or duplicate column, no result set, two statements, a write in the read-only transaction), and Unicode strings (`/`, `é`, U+2028, an emoji, quotes, backslashes, control characters). |
| `docs/shared/sql-fixtures/values.json` | `[{ engine, column: { name, type, scale?, length? }, text \| base64 \| null, expected: { json } \| { error } }]`. Offline cases for unit tests, by canonical type name (section 6). |
| `docs/shared/sql-fixtures/watermark.json` | Scenarios: an ordered list of steps, each a statement per engine (`mysql`, `postgres`, `sqlserver`) and the expected outcome of the next fetch: `changed`, `unchanged` (skipped by the check), or `same-bytes` (the query ran and the hash matched). |

- Pinned copies: `packages/connectors/test/fixtures/sql/` in flux-pro and `tests/Fixtures/sql/` in fluximporter-pro.
  Each holds a `SOURCE` file with the emdash commit, and a test compares each copy with the files its `SOURCE` names.
- Docker test servers, made-up credentials only, never on the ports this machine reserves:

  | Server | Image | Port |
  | --- | --- | --- |
  | MySQL 8.4 | `mysql:8.4`, pinned by digest | `127.0.0.1:13306` |
  | MariaDB 11.4 | `mariadb:11.4`, pinned by digest | `127.0.0.1:13307` |
  | PostgreSQL 16 | `postgres:16`, pinned by digest | `127.0.0.1:15432` |

- Each server uses the test CA's certificate:
  - flux-pro's `gen-certs.sh` `server.pem` names `localhost`;
  - fluximporter-pro's `servers.sh` makes one naming `localhost`, `mysql`, `mariadb` and `postgres`, for its PHP
    container.
- No owner account is needed for any test.

## 13. Contract changes (`docs/shared/connectors.md`, plan Task 1)

1. §1:
   - the "Where each connector runs" table gains `mysql` and `postgres` (section 1 above);
   - the format paragraph says "a SQL kind" where it says SQL Server;
   - Relay's address is proposed as JSON Lines for every SQL kind.
2. §2.4 gains `watermark`. New §2.6 (MySQL and MariaDB) and §2.7 (PostgreSQL) hold sections 3 and 4 above. §2.5's
   secret list is unchanged (`password`).
3. §3.2 becomes "Query results (SQL kinds)", with the SQL Server table, then sections 5.4 and 6.
4. §4:
   - the "SQL Server" bullet becomes "SQL kinds", with the watermark check (section 7);
   - §4.1's `state` row gains the SQL state.
5. §5 and §6: the server-side time limits and the WordPress one-step rule (sections 8 and 10.2).
6. §7: the engine mapping (section 9) and `DRIVER_MISSING` (WordPress only).
7. §8.4: "for SQL Server" becomes "for a SQL kind".
8. §8.6: unchanged codes; one sentence that the SQL kinds map as SQL Server's.
9. §8.7: WordPress reads PostgreSQL through Relay when it has no driver; the Relay setup's new label.
10. §9 Decisions gains D13 (watermark), D14 (WordPress SQL fetch in one step) and D15 (`DRIVER_MISSING`).

## 14. Docs, site and articles

- **Release prep:**
  - the Pro docs pages on www.fluximporter.com (`emdash/pro/connectors.md`, `wordpress/pro/connectors.md`, both
    `relay.md` pages);
  - the integrations data (`src/data/integrations.ts`: `mysql-mariadb` and `postgresql` from Planned to Available);
  - the product copy that lists the sources (EmDash Pro's licence gate and admin messages, package descriptions, the
    WordPress plugin header and readme, Relay's README).
- **Shipped copy that becomes wrong.** The SQL Server guides say:
  - "Flux Importer never opens a database connection from the WordPress site";
  - MySQL and PostgreSQL are "planned".

  Release prep rewrites both answers.
- **Four articles, after the release is live**, one per engine per platform, under the programme design's article
  rules:
  - "Import a MySQL or MariaDB database into EmDash";
  - "… into WordPress";
  - "Import a PostgreSQL database into EmDash";
  - "… into WordPress".

  Each is captured from a real import against the Docker databases and the local demo sites, with Wave 1's CTA
  component and animation pipeline. Each title is settled by its keyword check.

## 15. Deviations

1. **SQL Server has no watermark today.** The brief asked for "a watermark column, as SQL Server has". The released
   contract (connectors.md §4) and code (`sqlserver.ts`) only hash the result: the query runs on every fetch.
   **Recommendation:** add the optional `watermark` of section 7 to all three SQL kinds, SQL Server included, as a
   check that skips an unchanged query, never as an incremental fetch. It's built once in the shared SQL connector,
   as its own task after the refactor's review (plan Task 3), so the refactor stays a pure, behaviour-preserving
   change that the regression tests can judge.
2. **Two tasks the brief's order doesn't name.**
   - The watermark task (Task 3) runs after the refactor and before the parallel group.
   - The WordPress SQL base (Task 4) runs beside Tasks 2 and 3, in another repository. WordPress has no SQL code to
     refactor, and both WordPress engine tasks need the same base.

   **Recommendation:** accept. Without them, the five parallel tasks would each build the same shared pieces and
   conflict.
3. **WordPress connects directly; SQL Server on WordPress stays on Relay.** The programme design says database
   integrations "follow the SQL Server rule: direct on EmDash on Node and on WordPress". But SQL Server is Relay-only
   on WordPress (connectors.md §1). **Recommendation:** connect directly for MySQL (`mysqli` is always there) and
   PostgreSQL (when an extension is loaded, else Relay), as the programme design intends, and leave SQL Server on
   Relay: `sqlsrv` is rare on PHP hosts and out of scope.
4. **The WordPress SQL fetch runs in one step,** not in resumable steps as D8 describes for files. **Recommendation:**
   accept. Section 10.2 explains why. The message points large queries to a watermark or Relay.
5. **A new error code, `DRIVER_MISSING`** (WordPress only). **Recommendation:** accept. `BAD_CONFIG` would wrongly
   tell the admin their settings are wrong, and the admin's fix (ask the host, or use Relay) is different.
6. **The Relay drivers task is parallel, but its Docker test waits** for the two EmDash engine tasks, since Relay runs
   their code. **Recommendation:** start it with the group and merge it last in the group.
7. **The articles depend on Wave 1's CTA component and animation pipeline** (programme call 10). **Recommendation:**
   if Wave 1's site task hasn't merged by Wave 2's release, the Wave 2 articles wait for it, and none hand-writes a
   CTA.

## 16. Risks

- **The watermark check doubles the database work** for a query that changes on every run. The docs say to set it
  only when most runs find nothing new.
- **Direct WordPress connections** need the database reachable from the web host, usually across the internet. The
  docs push TLS (on by default), a read-only login, and an allow-list for the web host's address, and offer Relay as
  the alternative.
- **mysqlnd's name check** is unconfirmed (section 4.2). If it checks only the chain, WordPress MySQL TLS protects
  less than EmDash's, and the docs say so.
- **The PostgreSQL `DECLARE` rule** refuses `SHOW` and `INSERT … RETURNING` queries that a plain client would run.
  That's intended (read-only, and the same on both platforms), and the docs say so.
