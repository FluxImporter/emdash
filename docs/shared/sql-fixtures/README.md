# Shared SQL fixtures

Test inputs and expected outputs for the MySQL and MariaDB (`mysql`), PostgreSQL (`postgres`) and Oracle (`oracle`)
connectors, and for the watermark check of every SQL kind, SQL Server included (`docs/shared/connectors.md` §3.2 and
§4). Both platforms
test against these files: EmDash Pro and Flux Relay (`@fluximporter/connectors`) and WordPress Pro.

The SQL engines are private code, so `packages/emdash/scripts/shared-fixtures.mjs` can't generate these files, and it
calls any file it didn't write under `docs/shared/fixtures/` stale. So they are written by hand, as part of the
contract, here.

**A changed fixture is a contract change.** A pull request that changes a file here changes what both platforms must
do: it needs the matching change in connectors.md, and in each repository that keeps a pinned copy (below), the new
copy and the behaviour it asks for.

## Files

| File | Holds |
| --- | --- |
| `README.md` | This file. |
| `mysql.sql` | Seed for MySQL 8.4 and MariaDB 11.4: database `flux`, a reader login `flux_reader` with `SELECT` only (and `EXECUTE` on the two fixture procedures), table `type_cases` (one column per type of connectors.md §3.2, rows with edge values and `NULL`s), tables `strings` (Unicode text and control characters) and `numbers` (doubles that JavaScript writes in its own form), and table `products` for the watermark scenarios. |
| `drupal7.sql` | Seed for the Drupal 7 recipe (connectors.md §2.24), loaded on the MySQL and MariaDB servers after `mysql.sql`: database `drupal7`, the tables and columns of Drupal 7 the two `drupal7:` cases read (its header cites the schema files), three articles (one unpublished, which the article query leaves out), a page, two tags and an image, and `SELECT` on it for `flux_reader`. |
| `postgres.sql` | The same for PostgreSQL 16, with an enum, two domains, `citext` (a type in category `S`) and the types the connector refuses, plus table `bad_values` (values it refuses: `NaN`, infinities, dates outside years 1 to 9999). `citext` is a contrib extension: the official `postgres` images (Debian and Alpine) ship it, and a server for the pinned copies must too. |
| `oracle.sql` | The same for Oracle Database Free 23, in the pluggable database `FREEPDB1`: owner `flux`, reader `flux_reader` with `SELECT` only (and `EXECUTE` on one procedure), tables `type_cases` (one column per type of connectors.md §3.2), `strings`, `numbers` and `products`. |
| `cases.json` | Queries run on the seeded servers, each with its exact JSON Lines output or its error. |
| `values.json` | One value of one column type, offline, for unit tests: the server's text or bytes, and its JSON value or its error. |
| `watermark.json` | Watermark scenarios: steps that change the `products` table, each followed by a fetch whose outcome is given. |
| `clock.json` | The watermark decision offline: a last `state`, a check's result and clocks, and the skip or the new `state`. |
| `compose.yaml` | The four servers, to check the fixtures here. Not used by the platforms. |
| `check.mjs` | The checks below. |

### `cases.json`

```ts
Array<{
  engine: "mysql" | "postgres" | "oracle";
  name: string; // unique
  database?: "drupal7" | "flux_ascii"; // drupal7: mysql; flux_ascii: postgres; default flux
  connect?: { // oracle only: how the source differs from "the reader, encrypt false"
    encrypt?: true; // TCPS, on the TLS listener
    listener?: "tcp"; // with encrypt: the port is the plain listener's
    password?: string; // a wrong one
    untrusted?: true; // the server's CA is not trusted by the connecting process
    nativeEncryption?: true; // the server requires native network encryption for the case
  };
  query: string;
  expected: { jsonl: string } | { error: ConnectorErrorCode; messageIncludes: string };
}>
```

- `query` is run as the `query` of a source, with the reader login, on the seeded database (`flux`, or `database`
  when given: `drupal7` is the Drupal 7 seed, whose two cases are the sample queries for reading a Drupal 7 site;
  `flux_ascii` is a `SQL_ASCII` PostgreSQL database for the "Text that isn't UTF-8" rules of connectors.md
  §3.2). On WordPress, through every driver: `mysqli`, `pgsql` and `pdo_pgsql` (connectors.md §3.2).
- `jsonl` is the staged file's exact content: an empty string for no rows, else lines that each end with `\n`.
- `error` is the fetch's code (connectors.md §7), and the message includes `messageIncludes`. Where the server
  refuses the query, `messageIncludes` is part of the server's own message; where the connector refuses it, part of
  the connector's (a column's hint, such as `to_jsonb` or `CASE`, or a result rule's words).
- A `mysql` case runs on MySQL 8.4 and on MariaDB 11.4, and gives the same result on both, except a case whose name
  starts with `MySQL 8.4 only: ` or `MariaDB 11.4 only: `, which runs on that server alone. The only such pair is a
  `JSON` column: MySQL's is embedded JSON, MariaDB's is `LONGTEXT`, a string (connectors.md §3.2).
- An `oracle` case runs through node-oracledb Thin, in the session of connectors.md §2.26, on the fixtures' server.
  Its `messageIncludes` is part of the `ORA-` message or of the connector's own. A TCPS case needs the process to trust
  the server's certificate (`NODE_EXTRA_CA_CERTS`, below) unless `untrusted` is set. `nativeEncryption` means adding
  `SQLNET.ENCRYPTION_SERVER = REQUIRED` to the server's `sqlnet.ora` for that case and removing it after.

### `values.json`

```ts
Array<{
  engine: "mysql" | "postgres" | "oracle";
  column: { name: string; type: string; precision?: number; scale?: number; length?: number };
  text?: string;   // the server's text
  base64?: string; // the server's bytes, for the MySQL types read as bytes: bit, binary, varbinary, blob, geometry;
                   // for a MySQL type read as text, bytes that aren't valid UTF-8 (always an error);
                   // PostgreSQL never sends such bytes to a UTF8 client, so it has no such case;
                   // Oracle's RAW, BLOB and LONG RAW
  null?: true;     // SQL NULL
  expected: { json: string } | { error: "QUERY_FAILED"; messageIncludes: string };
}>
```

- Each case has exactly one of `text`, `base64` and `null`.
- `text` and `base64` are the server's form, as mysql2 and pg hand it over. `mysqli` and `pdo_pgsql` hand some types
  over differently (a `BIT` as decimal digits, a `bool` as a PHP `bool`, a `bytea` as a stream of bytes, a PHP
  `float`): connectors.md §3.2, "Reading values", says how, and a WordPress unit test turns its driver's form into
  this one, or runs `cases.json` through the driver, which the WordPress tests do for every driver anyway.
- `type` is the column's canonical name (connectors.md §3.2, "Reading values"): for MySQL and MariaDB `tinyint`,
  `smallint`, `mediumint`, `int`, `bigint` (each also with ` unsigned`), `year`, `bit`, `float`, `double`, `decimal`,
  `char`, `varchar`, `text`, `enum`, `set`, `json`, `date`, `datetime`, `timestamp`, `time`, `binary`, `varbinary`,
  `blob`, `geometry`, `null` (an untyped `NULL`'s column, whose cases are all `null`); for PostgreSQL the
  `pg_type.typname` (`bool`, `int2`, `int4`, `int8`, `oid`, `float4`, `float8`, `numeric`, `money`, `text`, `varchar`,
  `bpchar`, `name`, `char`, `xml`, `inet`, `cidr`, `macaddr`, `macaddr8`, `uuid`, `json`, `jsonb`, `date`, `time`,
  `timetz`, `timestamp`, `timestamptz`, `interval`, `bytea`), `enum` and `string` (category `S`) after resolution,
  `array` for any array type, and a few other `typname`s as examples of types the connector refuses (`bit`, `varbit`,
  `point`, `int4range`, `tsvector`).
- `length` is a `bit` column's number of bits, and `scale` a `decimal` column's scale.
- For Oracle, `type` is node-oracledb's `dbTypeName` in lower case, `precision` and `scale` are its column metadata for
  a `number` (a `scale` of -127 means none), and `text` is the value the driver hands over with section 3.2's fetch
  types, written as text: a `number`'s string; a binary float's JavaScript number (`NaN`, `-Infinity`); `true` or
  `false`; for a `date` or `timestamp`, the wall-clock fields of the `Date` (`2026-03-01T09:30:00.123`, which a test
  builds as local time; a negative year is `-000043`); for a zoned timestamp, the instant
  (`2026-03-01T07:30:00.123Z`).
- `json` is the value's JSON text as it appears in the line: `"null"`, `"5"`, `"\"9.50\""`. The files write U+FEFF
  as `\ufeff` so it can be seen; the string holds the character itself, as `JSON.stringify` writes it.
- A type the connector refuses is refused for the column, so a `NULL` of that type is an error too.

### `watermark.json`

```ts
type Engines<T> = { mysql?: T; postgres?: T; sqlserver?: T; oracle?: T }; // the same keys throughout a scenario

Array<{
  name: string; // unique; also the scenario's key in products.scenario
  watermark: string;
  type: Engines<string>; // the canonical type of the check's maximum (connectors.md §4)
  query: Engines<string>;
  steps: Array<{
    sql: Engines<string> | null;
    force?: true;
    wait?: number; // seconds to wait before this fetch
    expect:
      | "changed"
      | "unchanged"
      | "same-bytes"
      | { error: "QUERY_FAILED"; messageIncludes: "use a date-and-time column" };
  }>;
}>
```

A scenario is for the engines its `query` names: all four, unless its type exists on some only (`smalldatetime` on
SQL Server; MySQL's `year` and PostgreSQL's `timetz`; a time of day, which Oracle has no type for) or its column name
does (`quoted-name`'s `"`, which no Oracle identifier can hold). An Oracle query quotes each column's alias in lower
case, so the keys and `watermark` match the other engines'. `type` is what the server's metadata gives for the check's
maximum, which sets the tick, or refuses the watermark (connectors.md §4): `--servers` checks it.

A scenario is run on a freshly seeded server, as the source `{ query, watermark }` with the reader login. For each
step, in order, the admin login runs the step's statement (`sql: null` changes nothing), the test waits `wait`
seconds when given (at least that long, measured on the **server's** clock, which the clock rule reads and which can
step back during a timer's wait, as Docker on WSL has done), then the source is
fetched, forced when `force` is set. Each fetch's `previous` is the last fetch's result, as the platform keeps it. The
outcome:

- `unchanged`: the watermark check matched the last fetch's `state` (count, maximum, and a query run at least a tick
  after they were first seen, connectors.md §4), and the query didn't run;
- `same-bytes`: the query ran, and its file has the same SHA-256 as the last fetch's file;
- `changed`: the query ran, and its file differs from the last fetch's (or there was no last fetch);
- the error: the maximum's type is refused, so the fetch fails after the check, whatever it returned.

A fetch less than a tick after a change runs the query again, so each `unchanged` step follows a step that waits 2.5 s
and expects `same-bytes`. The wait is more than the 1 s tick because a server's clock can lag: SQL Server 2022 in
Docker on WSL advanced only 0.75 s across a 1.5 s wait. The `same-tick` scenario writes, right after a fetch, a row
whose watermark equals the maximum that fetch saw, and expects `changed`: only the clock rule catches it. The `date`
and `smalldatetime` scenarios have longer ticks (25 hours, a minute), so the fetch after the 2.5 s wait still runs the
query, and a later write the same day (or minute) is read. `time-of-day` and `year-and-timetz` are refused.

These describe what happened, not the flag a platform returns: on EmDash and Relay a forced fetch has no `previous`,
so the connector itself calls it changed, and the test compares its SHA-256 with the last file's.

Each scenario writes only rows whose `scenario` is its `name`, so all of them run, in order, on one freshly seeded
server. The seeds create `products` empty, with `updated_at` holding microseconds (`DATETIME(6)`, `timestamp(6)`),
so the `sub-millisecond` scenario checks that the stored watermark keeps its full precision (connectors.md §4). On SQL
Server the tests create it as below. The `year-and-timetz` scenario reads `type_cases` and changes nothing.

```sql
CREATE TABLE products (
  scenario varchar(32) NOT NULL,
  sku varchar(32) NOT NULL,
  name varchar(100) NOT NULL,
  updated_at datetime2(7) NULL,
  version int NULL,
  PRIMARY KEY (scenario, sku)
);
```

### `clock.json`

```ts
type State = { configHash: string; rows: number; watermark?: string; seenAt: string; queriedAt: string };

Array<{
  name: string; // unique
  engine: "mysql" | "postgres" | "sqlserver" | "oracle";
  type: string; // the canonical type of the check's maximum
  previous: State | null; // the last fetch's state
  check: { configHash: string; rows: number; watermark?: string; before: string; after: string };
  force?: true;
  expected:
    | { skip: true }
    | { skip: false; state: State }
    | { error: "QUERY_FAILED"; messageIncludes: string };
}>
```

Each case is one fetch's decision (connectors.md §4), offline: given the last `state`, this fetch's configuration hash
and check result, and the server's clock read `before` and `after`, does the fetch skip the query, and what `state`
does it store when it runs it? `before` and `after` are ISO 8601 in UTC with every digit the server gives (six, or
seven on SQL Server); `seenAt` and
`queriedAt` have six. The cases pin what the timing of a replay can't: a skip at
exactly a tick and a run a microsecond short of it, for a second, a minute (`smalldatetime`) and 25 hours (`date`);
SQL Server's seventh digit rounded up for `after` and down for `before`; a changed configuration and a forced fetch
storing a fresh `state`; and each refused type. A unit test hands each case to the platform's decision code.

## Logins and servers

Made-up credentials only:

| Server | Image (pinned by digest in `compose.yaml`) | Address | Admin | Reader |
| --- | --- | --- | --- | --- |
| MySQL 8.4 | `mysql:8.4` | `127.0.0.1:13306` | `root` / `flux-root-pass` | `flux_reader` / `flux-reader-pass` |
| MariaDB 11.4 | `mariadb:11.4` | `127.0.0.1:13307` | `root` / `flux-root-pass` | `flux_reader` / `flux-reader-pass` |
| PostgreSQL 16 | `postgres:16` | `127.0.0.1:15432` | `postgres` / `flux-root-pass` | `flux_reader` / `flux-reader-pass` |
| Oracle Database Free 23 | `gvenzl/oracle-free:23-full` | `127.0.0.1:11521` (TCP), `127.0.0.1:12484` (TCPS) | `flux` / `flux-root-pass` (the tables' owner; `system` has the same) | `flux_reader` / `flux-reader-pass` |

The database is `flux` everywhere, but for the `drupal7:` cases and on Oracle, whose service is `FREEPDB1` and whose
schema is `flux` (the reader has a synonym for each table). `mysql.sql` creates it; for PostgreSQL the image creates it
from `POSTGRES_DB=flux` and runs `postgres.sql` in it, which also creates `flux_ascii` (encoding `SQL_ASCII`, one
`strings` table). The seeds run once, from `/docker-entrypoint-initdb.d/`, on an empty server; `drupal7.sql` must run
after `mysql.sql`, which creates `flux_reader`.

Oracle's image documents no TCPS setup, so `compose.yaml` does it in a second start-up script: `orapki` makes an
auto-login wallet holding a new self-signed certificate for `localhost` and `127.0.0.1`, and a `TCPS` endpoint joins
the listener on port 2484. That needs the image's `full` variant, the one that ships Java. No certificate or key is
committed: a test copies the server's and trusts it before its process starts. The `tcps with an untrusted
certificate` case needs a process that doesn't trust it, with `NODE_EXTRA_CA_CERTS` unset.

```sh
docker compose -f docs/shared/sql-fixtures/compose.yaml cp oracle:/opt/oracle/wallet/ca.pem ca.pem
NODE_EXTRA_CA_CERTS=$PWD/ca.pem <test command>
```

## Checking the fixtures

From the repository root:

```sh
node docs/shared/sql-fixtures/check.mjs
```

checks the four JSON files: each entry's shape; unique case and scenario names; every row of connectors.md §3.2's
MySQL, PostgreSQL and Oracle tables, and every canonical type, with a `values.json` case holding a value and one holding
`null` (a domain, which `values.json` can't express, has its `cases.json` case); expected JSON that is compact and
writes strings as `JSON.stringify` does; `base64` for a text type only for bytes that aren't UTF-8, with an error;
a `same-bytes` step in each scenario, and an `unchanged` one where the tick is a second; no `unchanged` step before
a fetch ran the query a tick after the last change, by the longest tick of the scenario's types; a refused type's
error at every step; a scenario for a `date`, a `smalldatetime` and each refused type; and each `clock.json` case's
`expected` equal to what `check.mjs`'s own copy of the rule decides, with the boundary cases above present.

```sh
docker compose -f docs/shared/sql-fixtures/compose.yaml up -d --wait
node docs/shared/sql-fixtures/check.mjs --servers --oracledb <path to node_modules/oracledb>
docker compose -f docs/shared/sql-fixtures/compose.yaml down -v
```

also runs, on the MySQL, MariaDB and PostgreSQL servers:

- every watermark scenario's MySQL or PostgreSQL statements, waits, check and query, in one admin transaction it
  rolls back, and decides each fetch from the servers' text and clocks, as connectors.md §4 says: the outcomes must
  be the expected ones. First it reads the type of the check's maximum from the server's metadata (the MySQL
  client's column type information, PostgreSQL's `\gdesc`), which must be the scenario's `type`;
- every case's query, with the reader login, in the session the connector sets up (connectors.md §3.2), through the
  server's command-line client, started in `latin1` (so the session's own `SET NAMES` and `client_encoding` are what
  make it UTF-8). A `jsonl` case must run and have as many rows as lines. An error case the server
  refuses must fail with a message that includes `messageIncludes`; one the connector refuses must run
  (`SERVER_RUNS` in `check.mjs` lists them).

The command-line clients print text, not JSON, so the exact bytes are checked by the platforms' tests, against these
files.

Oracle is different. Its command-line client shows nothing of what a driver hands over, so `check.mjs` holds the
connector's rules itself (connectors.md §2.26, §3.2 and §4) and runs them with node-oracledb Thin, which this
repository doesn't depend on: install `oracledb` in a folder outside it and name the package with `--oracledb`. It
checks each `values.json` case offline, and with `--oracledb` compares every `oracle` case's exact bytes or error,
replays every watermark scenario with real waits and a new session for each fetch, and checks that a write between the
clock and `SET TRANSACTION` is read and one after it isn't. Without the flag, `--servers` says it skipped Oracle.

## Pinned copies

- `packages/connectors/test/fixtures/sql/` in FluxImporter/pro (EmDash Pro and Relay);
- `tests/Fixtures/sql/` in FluxImporter/wordpress-pro (WordPress Pro).

Each copy holds these files, unchanged, and a `SOURCE` file with the emdash commit they come from (the merge commit
of the pull request that last changed them). A test in each repository compares its copy with the files its `SOURCE`
names, so a fixture change here can't go unnoticed there.
