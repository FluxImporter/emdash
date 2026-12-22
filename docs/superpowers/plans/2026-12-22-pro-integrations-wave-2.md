# Pro integrations Wave 2 (MySQL/MariaDB and PostgreSQL) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `mysql` and `postgres` connector kinds in Flux Importer Pro, on EmDash (direct on Node, through Flux
Relay on Workers) and WordPress (direct, with Relay as PostgreSQL's fallback). Add an optional watermark check to every
SQL kind, SQL Server included, then publish one article per engine per platform.

**Architecture:**

- First, the released SQL Server connector is refactored, with no change in behaviour, into a shared SQL connector
  driven by an engine. The refactor is gated by byte-for-byte regression tests and a review.
- The watermark check is then added once, in the shared connector.
- In parallel, WordPress Pro gets a matching PHP SQL base.
- Five independent tasks then add the two engines on each platform, and the Relay wiring.
- Every engine reads values as the server's text and maps them by the shared tables, so the same rows give the same
  JSON Lines bytes everywhere.

**Tech Stack:**

- TypeScript (Node 22, ESM, vitest, esbuild, biome) in `flux-pro`, with mysql2 3.27.0 and pg 8.23.1.
- PHP 8.1+ (PHPUnit 10, PHPStan, phpcs, wp-env) in `fluximporter-pro`, with `mysqli`, `pgsql` and `pdo_pgsql`.
- Docker: MySQL 8.4, MariaDB 11.4, PostgreSQL 16 and SQL Server 2022.
- Astro/Starlight for the site (`fluximporter-site`).

**Spec:** `docs/superpowers/specs/2026-12-22-pro-integrations-wave-2-design.md`, an appendix to
`docs/superpowers/specs/2026-12-22-pro-integrations-design.md`. Executors read both. Section numbers below
("design §N") are the appendix's.

## Repositories and worktrees

| Repo | Local path | Default branch | CI |
| --- | --- | --- | --- |
| `FluxImporter/emdash` (public; holds `docs/shared/`) | `/home/dan/Code/misc/emdash-fluximporter` | `main` | runs on pull requests |
| `FluxImporter/pro` (private; `flux-pro`) | `/home/dan/Code/misc/flux-pro` | `main` | Actions off: run the DoD locally and save its log |
| `FluxImporter/wordpress-pro` (private; `fluximporter-pro`) | `/home/dan/Code/misc/fluximporter-pro` | `main` | Actions off: run the DoD locally and save its log |
| `FluxImporter/fluximporter-site` (public) | `/home/dan/Code/misc/fluximporter-site` | `main` | auto-deploys on merge |

- Each task works in its own worktree under `/home/dan/Code/misc/emdash-fluximporter/.superpowers/wt/<branch>`, on a
  branch named for the work.
- Save each DoD log as `.superpowers/wt/<branch>-dod.txt` and quote its last lines in the pull request.

## Order and parallel groups

```
Task 1  shared contract + SQL fixtures (emdash)
   │
   ├── Lane A (flux-pro): Task 2 SQL Server refactor ── REVIEW GATE ── Task 3 watermark + DB test servers + driver deps
   └── Lane B (fluximporter-pro): Task 4 WordPress SQL base          (Lane A and Lane B run in parallel)
   │
   ▼  PARALLEL GROUP P (start when Tasks 1, 3 and 4 are merged)
   Task 5 EmDash Pro MySQL │ Task 6 EmDash Pro PostgreSQL │ Task 7 WordPress Pro MySQL │ Task 8 WordPress Pro PostgreSQL │ Task 9 Relay drivers*
   │
   ▼
Task 10 release prep (owner's go for each publish)
   │
   ▼  PARALLEL GROUP R (after the release is live, and after Wave 1's CTA + animation site task has merged)
   Task 11 MySQL→EmDash │ Task 12 MySQL→WordPress │ Task 13 PostgreSQL→EmDash │ Task 14 PostgreSQL→WordPress
```

\* Task 9 starts with the group, but its Docker step runs once Tasks 5 and 6 have merged (design §15, deviation 6). It
merges last in the group.

**Conflict note for group P:** Tasks 5 and 6 each add one line to:

- `packages/connectors/src/config.ts` (`ConnectorKind`);
- `src/index.ts` (`connectors`);
- `packages/emdash-pro/src/forms.ts` (`FORMS`).

Tasks 7 and 8 each add one line to `src/Plugin.php` (`sourceProviders`). The second task to merge rebases and keeps
both lines. Nothing else in the group shares a file.

## Global Constraints

- **Contract:** `docs/shared/connectors.md` as Task 1 amends it. No platform implements a behaviour that isn't in it.
- **Pinned versions:**
  - `mysql2` 3.27.0 and `pg` 8.23.1, exact, in `packages/connectors` and `packages/emdash-pro` `dependencies`;
  - `@types/pg` exact, in `packages/connectors` `devDependencies`.

  No `pg-native` and no `pg-cursor`.
- **Relay runtime:** Node 22, esbuild CommonJS bundle, no native addons. `build.mjs` `external` is `["cpu-features",
  "*.node", "pg-native"]`. The Relay `Dockerfile` doesn't change.
- **EmDash entries:**
  - the drivers are imported through `@fluximporter/emdash-pro/drivers/mysql2` and `/drivers/pg`;
  - `index.workerd.ts` imports no driver;
  - `pg` is imported by its default export (`import pg from "pg"`).
- **WordPress extensions:**
  - MySQL uses `mysqli` only;
  - PostgreSQL uses `pgsql`, else `pdo_pgsql` (`ATTR_EMULATE_PREPARES` false, `ATTR_STRINGIFY_FETCHES` true), else
    `DRIVER_MISSING` (status 503);
  - PHP floor: 8.1.
- **Field names and defaults:**
  - `mysql`: `host`, `port` 3306, `database`, `user`, `password` (secret), `encrypt` true, `trustServerCertificate`
    false, `ca`, `query`, `pageSize` 1000 (1 to 10,000), `watermark`;
  - `postgres`: the same with `port` 5432;
  - `sqlserver` gains `watermark` only.
- **Limits:**
  - `database` 1 to 128 characters;
  - `query` 1 to 65,536;
  - `ca` at most 65,536;
  - `watermark` 1 to 128, with no control characters.
- **Timeouts:** connect 15 s, total 120 s (`CONNECT_MS`, `TOTAL_MS`). The server's own limit is set to the time left:
  MySQL `max_execution_time` in ms, MariaDB `max_statement_time` in s rounded up, PostgreSQL `statement_timeout` in ms.
- **Session setup (design §5):**
  - MySQL: `SET NAMES utf8mb4`; `time_zone '+00:00'`; `REPEATABLE READ`; `START TRANSACTION READ ONLY, WITH
    CONSISTENT SNAPSHOT`.
  - PostgreSQL: `BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY`, then `SET LOCAL` for:
    - `TimeZone 'UTC'`;
    - `DateStyle 'ISO, YMD'`;
    - `IntervalStyle 'iso_8601'`;
    - `bytea_output 'hex'`;
    - `extra_float_digits 1`;
    - `statement_timeout`;
    - `idle_in_transaction_session_timeout 120000`.

    Then `DECLARE flux_rows NO SCROLL CURSOR FOR <query>` with the extended protocol, and `FETCH FORWARD <pageSize>`.
- **Output:** JSON Lines, file name `query.jsonl`, type `application/jsonl`. Numbers and strings are written as
  JavaScript's `JSON.stringify` writes them (WordPress: `FluxImporter\Expressions\JsonValue::encode`). Embedded JSON
  has the whitespace outside strings removed and is otherwise copied byte for byte.
- **Watermark state:** `{ configHash, rows, watermark? }`. `configHash` is the lowercase hex SHA-256 of the compact
  JSON of the parsed config without `credentials`, in field order. The check SQL is exactly design §7's table.
- **Secrets:** `password` only. It never appears in config, logs, messages or tests' snapshots. Server text is quoted
  through `quoteSafely` (TS) or `RemoteFiles::quote` (PHP).
- **Test servers:** made-up credentials only, never real accounts. MySQL 8.4 on `127.0.0.1:13306`, MariaDB 11.4 on
  `127.0.0.1:13307`, PostgreSQL 16 on `127.0.0.1:15432`, images pinned by digest. Never use ports 4392, 4396, 4397 or
  8890-8898.
- **Fixtures:** the hand-written SQL fixtures live in `docs/shared/sql-fixtures/`, never in `docs/shared/fixtures/`
  (whose generator calls any file it didn't write stale). Pinned copies carry a `SOURCE` commit.
- **Git:**
  - stage files by name (never `git commit -a`; `emdash-env.d.ts` is tracked and dirty);
  - no AI attribution in commits, PRs or code;
  - branch names describe the work;
  - git runs over Windows `ssh.exe`;
  - `cat` is aliased to `cat -n`: never write files with a `cat` heredoc.
- **Releases:** every npm publish, tag, image push and licence-service change waits for the owner's go.
- **Licence:** every connector refuses to run without an active licence, as today. There are no per-connector
  entitlements.

## Review Focus

1. **A SQL Server source saved before Wave 2 must fetch byte-for-byte as before,** with no `state` and no extra
   query. Pinned by Task 2's golden test and Task 3's `keeps a source without watermark exactly as 1.0.2 fetched it`.
2. **A watermark column that every write doesn't touch.** The admin expects a forced run to fix a stale import, and
   the docs to say which columns are safe. Pinned by Task 3's `never skips on a forced fetch` and the docs check in
   Task 10.
3. **A query ending in `;` or a `-- comment`, with a watermark.** Expected: a trailing comment still works (the wrap
   breaks lines). A trailing `;` fails with `QUERY_FAILED` and a message that names the semicolon. Pinned in Task 3
   (SQL Server), Task 5 and Task 6: `wraps a query that ends in a line comment` and `names a final semicolon in the
   watermark error`.
4. **A WordPress host with a short `max_execution_time` and a large table.** Expected: `TIMEOUT` with the message that
   offers a watermark or Relay, and no partial file staged. Pinned by Task 4's
   `fails with TIMEOUT naming Relay when the step runs out` and `deletes the part file after a failed step`.
5. **PostgreSQL on a WordPress host without `pgsql`/`pdo_pgsql`.** Expected: the kind is listed with the notice,
   saving works, and a fetch fails with `DRIVER_MISSING` before any connection. Pinned by Task 8's unit test and the
   real-WordPress test `lists PostgreSQL with the missing-driver notice`.

---

### Task 1: Shared contract and SQL fixtures

**Repo:** `FluxImporter/emdash`, branch `wave-2-contract`.

**Files:**
- Modify: `docs/shared/connectors.md`, every section design §13 lists (§1, §2.4, new §2.6, new §2.7, §3.2, §4, §4.1,
  §5, §6, §7, §8.4, §8.6, §8.7, §9).
- Create:
  - `docs/shared/sql-fixtures/README.md`
  - `docs/shared/sql-fixtures/mysql.sql`
  - `docs/shared/sql-fixtures/postgres.sql`
  - `docs/shared/sql-fixtures/cases.json`
  - `docs/shared/sql-fixtures/values.json`
  - `docs/shared/sql-fixtures/watermark.json`
  - `docs/shared/sql-fixtures/compose.yaml` (a throwaway check, not used by the platforms)
  - `docs/shared/sql-fixtures/check.mjs`

**Interfaces:**
- Produces, for Tasks 3 to 9:
  - **File shapes** (exactly design §12):
    - `cases.json`: `Array<{ engine: "mysql" | "postgres"; name: string; query: string; expected: { jsonl: string } |
      { error: ConnectorErrorCode; messageIncludes: string } }>`.
    - `values.json`: `Array<{ engine: "mysql" | "postgres"; column: { name: string; type: string; scale?: number;
      length?: number }; text?: string; base64?: string; null?: true; expected: { json: string } | { error:
      "QUERY_FAILED"; messageIncludes: string } }>`.
    - `watermark.json`: `Array<{ name: string; watermark: string; query: { mysql: string; postgres: string;
      sqlserver: string }; steps: Array<{ sql: { mysql: string; postgres: string; sqlserver: string } | null; force?:
      true; expect: "changed" | "unchanged" | "same-bytes" }> }>`. A step with `sql: null` changes nothing.
  - **Canonical type names** (the `type` strings, lowercase):
    - MySQL: `tinyint`, `smallint`, `mediumint`, `int`, `bigint`, each with an ` unsigned` variant; `year`, `bit`,
      `float`, `double`, `decimal`, `char`, `varchar`, `text`, `enum`, `set`, `json`, `date`, `datetime`,
      `timestamp`, `time`, `binary`, `varbinary`, `blob`, `geometry`.
    - PostgreSQL: `pg_type.typname` (`bool`, `int2`, `int4`, `int8`, `oid`, `float4`, `float8`, `numeric`, `money`,
      `text`, `varchar`, `bpchar`, `name`, `char`, `xml`, `inet`, `cidr`, `macaddr`, `macaddr8`, `uuid`, `json`,
      `jsonb`, `date`, `time`, `timetz`, `timestamp`, `timestamptz`, `interval`, `bytea`), plus `enum` and `string`
      (category S) after resolution, and `array` for any array type.
  - **Seed users:** `flux_reader` / `flux-reader-pass` (SELECT only) and admin `root` / `flux-root-pass` (MySQL,
    MariaDB) or `postgres` / `flux-root-pass`; database `flux`. All made up.

- [ ] **Step 1: Write `check.mjs`, failing first.** It parses the three JSON files and checks each against the shapes
  above, exiting 1 on the first problem with its path. It checks:
  - every design §6.1 and §6.2 table row has at least one `values.json` case per engine, both a value and `null`
    (list the rows as a constant in the script);
  - every `cases.json` name is unique;
  - every `watermark.json` scenario has at least one `unchanged` and one `same-bytes` step.

  Run: `node docs/shared/sql-fixtures/check.mjs`. Expected: FAIL, "values.json is missing".

- [ ] **Step 2: Write `values.json`, `cases.json` and `watermark.json` from design §6 and §7.**
  - Include the edge values the design names:
    - `bigint` ±(2^53-1) and 2^53;
    - `bigint unsigned` 18446744073709551615;
    - `BIT(1)`, `BIT(64)`;
    - `decimal(10,2)` "9.50";
    - zero dates;
    - `TIME` "-12:00:00", "100:00:00", "09:30:00.1234567";
    - `float8` NaN and Infinity (errors);
    - `numeric` NaN (error);
    - `money` (error);
    - `timestamptz` "2026-03-01 09:30:00+01" → `"2026-03-01T08:30:00.000Z"`;
    - `date` "infinity" and "0044-03-15 BC" (errors);
    - `jsonb` `{"b": 12345678901234567890, "a": "x\ny"}` → `{"a":"x\ny","b":12345678901234567890}` as jsonb orders
      keys;
    - `json` with newlines and spaces kept inside strings only;
    - `bytea` `\x00ff` → `"AP8="`;
    - `int4[]` (error, message includes `to_jsonb`).
  - `cases.json` adds the result rules:
    - unnamed column;
    - duplicate column;
    - `UPDATE` with no result set;
    - `SELECT 1; SELECT 2`;
    - `CALL` (MySQL);
    - `INSERT … RETURNING` (PostgreSQL);
    - a write inside the read-only transaction;
    - the Unicode line `{"s":"a/b é \u2028 😀 \"q\" \\ \u0001"}` written exactly as `JSON.stringify` writes it.

  Run: `node docs/shared/sql-fixtures/check.mjs`. Expected: PASS.

- [ ] **Step 3: Write `mysql.sql` and `postgres.sql`, and `compose.yaml`** with the three pinned images on design §12's
  ports, each seed mounted into `/docker-entrypoint-initdb.d/`. Extend `check.mjs --servers`: it runs every query of
  `cases.json` with the reader login through `docker compose exec … mysql -e` or `psql -c`, and checks it runs (or
  fails, for error cases).

  Run: `docker compose -f docs/shared/sql-fixtures/compose.yaml up -d --wait && node docs/shared/sql-fixtures/check.mjs --servers; docker compose -f docs/shared/sql-fixtures/compose.yaml down -v`.
  Expected: `ok: 3 servers, <n> cases ran as expected`.

- [ ] **Step 4: Amend `connectors.md`** with design §13's changes, the type tables copied from design §6, and
  decisions D13-D15. Write `README.md` (design §12 table, "a changed fixture is a contract change", the pinned-copy
  locations and `SOURCE`).

- [ ] **Step 5: DoD**

  Run: `node docs/shared/sql-fixtures/check.mjs && node packages/emdash/scripts/shared-fixtures.mjs --check && pnpm lint`.
  Expected: all exit 0. The shared-fixtures check is unaffected, because nothing was added under
  `docs/shared/fixtures/`.

- [ ] **Step 6: Commit and PR.** `git add docs/shared/connectors.md docs/shared/sql-fixtures/README.md …` (each file
  by name). Message: "Add the MySQL and PostgreSQL connector contract and SQL fixtures". Open the PR "Add the MySQL and
  PostgreSQL connector contract", wait for CI, merge with `--merge`. Record the merge commit: it is every pinned copy's
  `SOURCE`.

---

### Task 2: Refactor the SQL Server connector into a shared SQL connector (REVIEW GATE)

**Repo:** `flux-pro`, branch `sql-engine-refactor`. **No behaviour change.** No task in Lane A or group P starts
before this task's review approves.

**Files:**
- Create:
  - `packages/connectors/src/sql/engine.ts`: types only.
  - `packages/connectors/src/sql/connector.ts`: `createSqlConnector`.
  - `packages/connectors/src/sql/lines.ts`: the shared line builder.
  - `packages/connectors/src/sql/sqlserver-types.ts`: SQL Server's mapping, moved from `jsonl.ts` with its "Fact V8"
    comment.
- Modify:
  - `packages/connectors/src/sqlserver.ts`: becomes the SQL Server engine plus `createSqlServerConnector`.
  - `packages/connectors/src/jsonl.ts`: becomes a re-export of `checkColumns`, `jsonLine`, `toJsonValue` and
    `JsonColumn` with unchanged signatures, so `test/unit/sqlserver.test.ts` compiles untouched.
- Test:
  - Create `packages/connectors/test/docker/sqlserver-golden.test.ts`.
  - Create `packages/connectors/test/fixtures/sqlserver-golden.jsonl`.
  - Create `packages/connectors/test/unit/sql-connector.test.ts`.
  - **Must not change:**
    - `test/unit/sqlserver.test.ts`
    - `test/docker/sqlserver.test.ts`
    - `packages/emdash-pro/test/providers.test.ts`
    - `packages/relay/test/**`

**Interfaces:**
- Consumes: `Deadline`, `CONNECT_MS`, `TOTAL_MS`, `FIELD_MAX`, `seconds` (`limits.ts`); `parseFields`, `FieldSpec`,
  `HOST`, `USER`, `port`, `requireSecret`, `exactSecrets` (`config.ts`); `ConnectorError`, `quoteSafely`,
  `messageOf` (`errors.ts`); `tooLarge` (`files.ts`).
- Produces (later tasks rely on these exact names):

```ts
// src/sql/engine.ts
export type SqlKind = "sqlserver" | "mysql" | "postgres";
export interface SqlConfig { host: string; port: number; database: string; user: string; query: string; pageSize: number; [field: string]: unknown }
export interface SqlOpenInput { config: SqlConfig; password: string; where: string; deadline: Deadline; secrets: Readonly<Record<string, string>>; totalMs: number }
export interface SqlRows {
  readonly columns: readonly JsonColumn[];
  /** At most pageSize rows of raw values, or null after the last; rejects with a ConnectorError. */
  next(): Promise<readonly (readonly unknown[])[] | null>;
}
export interface SqlSession {
  /** Starts `sql`; resolves once its one result set's columns are known. QUERY_FAILED for none or more than one. */
  rows(sql: string, pageSize: number): Promise<SqlRows>;
  /** Cancels any running statement and closes the connection; safe to call twice. */
  close(): void;
}
export interface SqlEngine {
  readonly kind: SqlKind;
  readonly label: string;                                   // "SQL Server", "MySQL or MariaDB", "PostgreSQL"
  readonly fields: Readonly<Record<string, FieldSpec>>;     // the engine's whole FIELDS table
  /** Connects, logs in and prepares the session; CONNECT_FAILED, AUTH_FAILED or TIMEOUT. */
  open(input: SqlOpenInput): Promise<SqlSession>;
  /** One value as the contract maps it; may return a RawJson. QUERY_FAILED for a type it can't read. */
  toJsonValue(column: JsonColumn, value: unknown): unknown;
}
// src/sql/lines.ts
export class RawJson { constructor(readonly text: string) }
export function checkColumns(columns: readonly JsonColumn[], known: (column: JsonColumn) => void): void;
export function jsonLine(columns: readonly JsonColumn[], values: readonly unknown[], toJson: (c: JsonColumn, v: unknown) => unknown): string;
// src/sql/connector.ts
export interface SqlConnectorOptions { totalMs?: number }
export function createSqlConnector(engine: SqlEngine, options?: SqlConnectorOptions): Connector;
// src/sqlserver.ts (signatures unchanged)
export function createSqlServerConnector(options?: SqlServerOptions): Connector;
export const sqlserver: Connector;
```

`JsonColumn` (in `src/jsonl.ts`'s re-export and `src/sql/lines.ts`) gains one optional field, `length?: number`. It's
additive, and `BIT` uses it in Task 5.

- [ ] **Step 1: Record the golden file from the released code, before any change.** Write
  `test/docker/sqlserver-golden.test.ts`:
  - it seeds the existing SQL Server container (port 14330) with a table holding one column per type of connectors.md
    §3.2, with edge rows and `NULL`s (reuse the seeding helpers of `test/docker/sqlserver.test.ts`, copied, not
    imported, so that file stays untouched);
  - with `RECORD_GOLDEN=1` it writes the fetched bytes to `test/fixtures/sqlserver-golden.jsonl`;
  - without it, it asserts equality.

```ts
it("fetches the type table byte for byte as 1.0.2 did", async () => {
  const bytes = await fetchAll(connectors.sqlserver, GOLDEN_CONFIG);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(createHash("sha256").update(golden).digest("hex"));
  expect(bytes.toString("utf8")).toBe(golden.toString("utf8"));
});
it("fetches page by page with pageSize 1 to the same bytes", async () => { /* pageSize: 1, same assertion */ });
```

  Run: `RECORD_GOLDEN=1 pnpm --filter @fluximporter/connectors test:docker -- sqlserver-golden`, then
  `pnpm --filter @fluximporter/connectors test:docker -- sqlserver-golden`. Expected: PASS. Commit the golden file and
  the test alone: "Record SQL Server output before the engine refactor".

- [ ] **Step 2: Write `test/unit/sql-connector.test.ts` against a fake `SqlEngine`** (an in-memory session yielding
  given column metadata and row batches). It fails, because `src/sql/connector.ts` doesn't exist.

```ts
it("writes one line per row in column order, the last followed by \\n");
it("writes an empty file for a result with no rows");
it("fails the body with TOO_LARGE once the written bytes pass maxBytes, and closes the session", () => { expect(session.closed).toBe(true) });
it("fails with TIMEOUT after totalMs and closes the session");
it("fails with TIMEOUT naming 15 s when open() doesn't settle within CONNECT_MS");
it("rejects with QUERY_FAILED for an unnamed or duplicated column before any byte is written");
it("reads at most pageSize rows ahead of the reader", () => { expect(maxBuffered).toBeLessThanOrEqual(2) });
it("closes the session when the body is cancelled");
it("splices a RawJson value verbatim");
it("refuses a negative or fractional maxBytes with BAD_CONFIG");
```

  Run: `pnpm --filter @fluximporter/connectors test -- sql-connector`. Expected: FAIL, "Cannot find module
  '../../src/sql/connector.js'".

- [ ] **Step 3: Implement `createSqlConnector(engine, options)`, the `SqlServer` engine and `lines.ts`.** Move
  `sqlserver.ts`'s fetch body into `createSqlConnector`:
  - parse;
  - `requireSecret("password")`;
  - the `maxBytes` check;
  - `where`, with brackets for IPv6;
  - the `Deadline` started before connecting;
  - `open` raced against `CONNECT_MS`;
  - `rows(config.query, config.pageSize)`;
  - the `ReadableStream` with `highWaterMark: 0`;
  - byte counting and `tooLarge`.

  The tedious specifics stay in `sqlserver.ts`'s engine: the push-to-pull adapter that pauses the request at
  `pageSize` buffered rows and resumes on `next()`, `connectError`, `queryError`, `jsonColumn`, the login-message
  capture, and the `onBuffered` hook. `createSqlServerConnector(options)` keeps `newConnection`, `onBuffered` and
  `totalMs`.

  Run: `pnpm --filter @fluximporter/connectors test`. Expected: PASS, the untouched `test/unit/sqlserver.test.ts`
  included.

- [ ] **Step 4: Prove nothing else moved.**

  Run: `pnpm --filter @fluximporter/connectors test:docker && pnpm --filter @fluximporter/emdash-pro test && pnpm --filter @fluximporter/relay test && git diff --stat origin/main -- packages/connectors/test/unit/sqlserver.test.ts packages/connectors/test/docker/sqlserver.test.ts packages/emdash-pro/test packages/relay/test`.
  Expected: every suite passes, the golden test included. The `git diff --stat` prints nothing.

- [ ] **Step 5: DoD**

  Run: `pnpm typecheck && pnpm lint && pnpm test && pnpm test:docker 2>&1 | tee ../emdash-fluximporter/.superpowers/wt/sql-engine-refactor-dod.txt`.
  Expected: exit 0.

- [ ] **Step 6: Commit and PR.** Stage the new and changed `src/` files by name. Message: "Split the SQL Server
  connector into a shared SQL connector and its engine". Open the PR "Prepare the SQL Server connector for more
  database engines".

- [ ] **Step 7: REVIEW GATE.** Request a code review (superpowers:requesting-code-review) of the PR with this brief:
  "behaviour-preserving refactor; check that the SQL Server fetch path, error codes, messages, timeouts, pause/resume
  and close-on-every-path are unchanged; the golden and untouched tests are the evidence". Fix every finding, re-run
  Step 5, and merge with `--merge` only when the review approves. Record "Task 2 review approved, merge <sha>" in the
  ledger. Task 3 starts after this line.

---

### Task 3: Watermark check, DB test servers and driver dependencies

**Repo:** `flux-pro`, branch `sql-watermark`. Starts after Task 2's gate.

**Files:**
- Create:
  - `packages/connectors/src/sql/state.ts`
  - `packages/connectors/test/unit/watermark.test.ts`
  - `packages/connectors/test/docker/sqlserver-watermark.test.ts`
  - `packages/connectors/test/docker/sql-servers.test.ts`
  - `packages/connectors/test/fixtures/sql/` (a pinned copy of every `docs/shared/sql-fixtures/` file except
    `compose.yaml` and `check.mjs`, plus `SOURCE`)
  - `packages/connectors/scripts/check-sql-fixtures.mjs`
- Modify:
  - `packages/connectors/src/sql/engine.ts`: adds `quoteIdentifier` and `watermarkSql` to `SqlEngine`.
  - `src/sql/connector.ts`: the check.
  - `src/sqlserver.ts`: `watermark` field, `quoteIdentifier`, `watermarkSql`.
  - `src/config.ts`: `ConnectorFetchResult.state?: FileState | SqlState`; `FIELD_MAX.watermark = 128`.
  - `packages/connectors/package.json`: `mysql2` 3.27.0, `pg` 8.23.1, devDependency `@types/pg`.
  - `packages/connectors/test/servers/compose.yaml`: services `mysql`, `mariadb`, `postgres`.
  - `test/servers/gen-certs.sh`: unchanged names; the DB servers reuse `server.pem`.
  - `packages/emdash-pro/package.json`: `dependencies` and `exports` `./drivers/mysql2`, `./drivers/pg`.
  - `packages/emdash-pro/scripts/build.mjs`: `DRIVERS`.
  - `packages/emdash-pro/src/descriptor.ts`: `DRIVER_ENTRIES`.
  - `packages/emdash-pro/src/forms.ts`: SQL Server's watermark field.
  - `packages/emdash-pro/test/package.test.ts`
  - `packages/emdash-pro/test/forms.test.ts`
  - `packages/relay/build.mjs`: `external` gains `"pg-native"`.
  - `pnpm-lock.yaml`

**Interfaces:**
- Consumes: Task 2's `SqlEngine`, `SqlSession`, `createSqlConnector`, `RawJson`.
- Produces:

```ts
// src/sql/state.ts
export interface SqlState { configHash: string; rows: number; watermark?: string }
export function configHash(config: Readonly<Record<string, unknown>>): string;      // sha256 hex of JSON.stringify(config without credentials)
export function sameState(previous: Readonly<Record<string, string | number>> | undefined, next: SqlState): boolean;
// SqlEngine gains:
quoteIdentifier(name: string): string;                       // sqlserver: [a]]b]  mysql: `a``b`  postgres: "a""b"
watermarkSql(query: string, column: string): string;          // exactly design §7's table, "\n" around the query
```

  The SQL Server form gains `{ name: "watermark", label: "Watermark column", type: "text", help: "Optional. A column
  every change updates, such as updated_at. When its highest value and the row count haven't changed, a scheduled run
  skips the query. A forced run always reads everything." }`. Tasks 5 and 6 reuse the same field object, exported as
  `WATERMARK` from `forms.ts`.

- [ ] **Step 1: Write `test/unit/watermark.test.ts` and `test/docker/sqlserver-watermark.test.ts`.** Both fail.

```ts
it("builds SQL Server's check exactly", () => expect(sqlServerEngine.watermarkSql("SELECT 1 AS a -- note", "a]b"))
  .toBe("SELECT COUNT_BIG(*), MAX([a]]b]) FROM (\nSELECT 1 AS a -- note\n) AS flux_watermark"));
it("hashes the config without credentials, in field order", () => { expect(configHash({ ...c, credentials: { password: "x" } })).toBe(configHash(c)); expect(configHash(c)).toMatch(/^[0-9a-f]{64}$/) });
it("is unchanged only when configHash, rows and watermark all match", () => { /* four cases */ });
it("treats an absent watermark on both sides as the same");
it("returns { unchanged: true, state } without running the query when the check matches", () => { expect(session.statements).toEqual([check]) });
it("runs the query and returns the new state when rows differ");
it("never skips on a forced fetch (no previous): runs the check for the state, then the query", () => { expect(session.statements).toEqual([check, query]); expect(result.state).toMatchObject({ rows: 3 }) });
it("keeps a source without watermark exactly as 1.0.2 fetched it", () => { expect(result.state).toBeUndefined(); expect(session.statements).toEqual([query]) });
it("refuses a watermark longer than 128 characters or with a control character (BAD_CONFIG)");
// docker
it.each(scenarios("sqlserver"))("follows %s", async (scenario) => { /* run steps against port 14330, assert changed / unchanged / same-bytes */ });
it("names a final semicolon in the watermark error", async () => { await expect(fetch({ query: "SELECT a FROM t;" , watermark: "a" })).rejects.toMatchObject({ code: "QUERY_FAILED", message: expect.stringContaining("final ;") }) });
it("wraps a query that ends in a line comment");
```

  Run: `pnpm --filter @fluximporter/connectors test -- watermark`. Expected: FAIL, "Cannot find module
  '../../src/sql/state.js'".

- [ ] **Step 2: Implement `state.ts`, the check in `createSqlConnector`, and SQL Server's `quoteIdentifier` and
  `watermarkSql`.** In the connector, with `config.watermark` set:
  - run `engine.watermarkSql` through `session.rows(sql, 1)`;
  - map the two values (count as an integer; max through `engine.toJsonValue`, then `JSON.stringify`, or a `RawJson`'s
    text);
  - compare with `previous.state`:
    - equal: close the session and return `{ unchanged: true, state }`;
    - different: run the query and attach `state` to the result.

  A `QUERY_FAILED` from the check adds the hint "With a watermark the query runs inside SELECT COUNT(*), MAX(…) FROM
  (…): remove a final ; or (SQL Server) a final ORDER BY".

  Run: `pnpm --filter @fluximporter/connectors test`. Expected: PASS.

- [ ] **Step 3: Add the DB test servers.**
  - Services in `test/servers/compose.yaml`:
    - `mysql` (`mysql:8.4@sha256:<digest>`, `127.0.0.1:13306:3306`);
    - `mariadb` (`mariadb:11.4@sha256:<digest>`, `127.0.0.1:13307:3306`);
    - `postgres` (`postgres:16@sha256:<digest>`, `127.0.0.1:15432:5432`, started with `-c ssl=on`).
  - Each mounts `certs/server.pem` and `server-key.pem` as its TLS certificate, and its pinned seed from
    `test/fixtures/sql/`.
  - Each has a healthcheck.
  - Look up the digests with `docker buildx imagetools inspect <image>` and write them in.
  - Write `test/docker/sql-servers.test.ts`: `flux_reader` logs in to each over TLS to `localhost`, verified with
    `certs/ca.pem` (mysql2 `verifyIdentity: true`; pg `ssl.ca`). A write as `flux_reader` is refused. This only checks
    the servers.
  - Write `scripts/check-sql-fixtures.mjs`. It reads `test/fixtures/sql/SOURCE` and fetches each file from
    `https://raw.githubusercontent.com/FluxImporter/emdash/<SOURCE>/docs/shared/sql-fixtures/<file>`. It exits 1 on
    any difference.

  Run: `pnpm --filter @fluximporter/connectors test:docker && node packages/connectors/scripts/check-sql-fixtures.mjs`.
  Expected: PASS and `sql fixtures match <SOURCE>`.

- [ ] **Step 4: Add the driver dependencies and entries.**
  - `pnpm --filter @fluximporter/connectors add mysql2@3.27.0 pg@8.23.1 --save-exact`
  - `pnpm --filter @fluximporter/connectors add -D @types/pg --save-exact`
  - the same two runtime dependencies in `emdash-pro`
  - `exports` `./drivers/mysql2` and `./drivers/pg`
  - `DRIVERS` and `DRIVER_ENTRIES`
  - Relay `external`

  Extend `packages/emdash-pro/test/package.test.ts`:

```ts
it("exports a driver entry for mysql2 and pg, each re-exporting the driver", () => { expect(pkg.exports["./drivers/pg"]).toBe("./dist/drivers/pg.js") });
it("leaves mysql2 and pg to Node in fluxImporterProRoutes()", () => { expect(external).toEqual(expect.arrayContaining(["@fluximporter/emdash-pro/drivers/mysql2", "@fluximporter/emdash-pro/drivers/pg"])) });
it("keeps every driver out of the workerd bundle", () => { expect(workerd).not.toMatch(/mysql2|from "pg"/) });
```

  Run: `pnpm --filter @fluximporter/emdash-pro build && pnpm --filter @fluximporter/emdash-pro test && pnpm --filter @fluximporter/relay test`.
  Expected: PASS.

- [ ] **Step 5: DoD**

  Run: `pnpm typecheck && pnpm lint && pnpm test && pnpm test:docker && node packages/connectors/scripts/check-sql-fixtures.mjs 2>&1 | tee ../emdash-fluximporter/.superpowers/wt/sql-watermark-dod.txt`.
  Expected: exit 0. The Task 2 golden test still passes.

- [ ] **Step 6: Commit, PR "Add a watermark check to SQL sources", review, merge with `--merge`.** Stage each file by
  name.

---

### Task 4: WordPress Pro SQL base

**Repo:** `fluximporter-pro`, branch `sql-base`. It runs in parallel with Tasks 2 and 3.

**Files:**
- Create:
  - `src/Connectors/Sql/SqlEngine.php`
  - `src/Connectors/Sql/SqlClient.php`
  - `src/Connectors/Sql/SqlResult.php`
  - `src/Connectors/Sql/SqlColumn.php`
  - `src/Connectors/Sql/SqlConfig.php`
  - `src/Connectors/Sql/JsonLines.php`
  - `src/Connectors/Sql/SqlState.php`
  - `src/Connectors/Sql/SqlProvider.php`
  - `tests/Support/FakeSqlEngine.php`
  - `tests/Unit/Connectors/Sql/SqlConfigTest.php`
  - `tests/Unit/Connectors/Sql/JsonLinesTest.php`
  - `tests/Unit/Connectors/Sql/SqlStateTest.php`
  - `tests/Unit/Connectors/Sql/SqlProviderTest.php`
  - `tests/Unit/Connectors/Sql/SharedFixturesTest.php`
  - `tests/Fixtures/sql/` (the pinned copy and `SOURCE`, as in Task 3)
  - `bin/check-sql-fixtures.php`
  - `tests/docker/php/Dockerfile` (`php:8.1-cli` plus `mysqli`, `pgsql`, `pdo_pgsql` and composer, pinned by digest)
- Modify:
  - `tests/docker/compose.yaml`: `mysql`, `mariadb`, `postgres` on design §12's ports, plus service `php` built from
    `tests/docker/php/Dockerfile`, with the repository mounted.
  - `tests/docker/servers.sh`: the DB certificate naming `localhost`, `mysql`, `mariadb` and `postgres`;
    `servers.sh php <cmd>` runs `<cmd>` in the `php` service.
  - `composer.json`: `"suggest": { "ext-pgsql": "…", "ext-pdo_pgsql": "…" }`.
  - `.github/workflows/ci.yml`: setup-php `extensions: mysqli, pgsql, pdo_pgsql` (for when Actions is back on).

**Interfaces:**
- Consumes: the free plugin's:
  - `SourceProviderInterface`, `DescribesForm`, `FetchStepInput`, `FetchStepResult`, `LastFetch`, `ProviderError`,
    `FetchLimits::stepBudget()`;
  - `FluxImporter\Expressions\JsonValue::encode`.

  And Pro's own:
  - `FluxImporterPro\Connectors\Ftp\CaBundle::for(?string $ca, ?string $bundle)`, `->path()`, `->delete()`;
  - `RemoteFiles::quote(string $text, array $secrets)`.
- Produces:

```php
interface SqlEngine {
    public function kind(): string;                 // 'mysql' | 'postgres'
    public function label(): string;                // 'MySQL or MariaDB' | 'PostgreSQL'
    public function defaultPort(): int;
    /** Null when this PHP can run the engine, else the admin's notice (DRIVER_MISSING text). */
    public function unavailable(): ?string;
    /** @param array<string, mixed> $config parsed */
    public function client(array $config, string $password, ?string $caFile, float $connectDeadline, float $stepDeadline, \Closure $now): SqlClient;
    /** The value as JSON text, or throws ProviderError QUERY_FAILED. */
    public function jsonText(SqlColumn $column, ?string $raw): string;
    public function quoteIdentifier(string $name): string;
    public function watermarkSql(string $query, string $column): string;
}
interface SqlClient {
    /** Connects, logs in and prepares the session (design §5); ProviderError CONNECT_FAILED, AUTH_FAILED or TIMEOUT. */
    public function connect(): void;
    /** Starts $sql; QUERY_FAILED for no result set or more than one. */
    public function run(string $sql, int $pageSize): SqlResult;
    public function close(): void;
}
interface SqlResult {
    /** @return list<SqlColumn> */
    public function columns(): array;
    /** @return list<list<?string>>|null  At most pageSize rows of raw text (bytes for binary), null after the last. */
    public function next(): ?array;
}
final class SqlColumn { public function __construct(public readonly string $name, public readonly string $type, public readonly ?int $scale = null, public readonly ?int $length = null) {} }
final class SqlConfig { /** @return array<string, mixed> */ public static function parse(string $label, int $defaultPort, array $config): array; }
final class JsonLines {
    /** @param list<SqlColumn> $columns @param list<string> $jsonTexts */
    public static function line(array $columns, array $jsonTexts): string;
    /** @param list<SqlColumn> $columns */ public static function checkColumns(array $columns): void;
    public static function compactJson(string $json): string;          // whitespace outside strings removed; QUERY_FAILED if not JSON
    public static function string(string $value): string;             // as JSON.stringify writes a string
}
final class SqlState { public static function configHash(array $config): string; public static function same(?array $previous, array $next): bool; }
final class SqlProvider implements SourceProviderInterface, DescribesForm {
    public function __construct(SqlEngine $engine, \Closure $licence);
}
```

- [ ] **Step 1: Write the unit tests, all failing.**

```php
// SqlConfigTest
public function testAppliesDefaults(): void { self::assertSame(['host'=>'db','port'=>3306,'database'=>'flux','user'=>'r','encrypt'=>true,'trustServerCertificate'=>false,'query'=>'SELECT 1','pageSize'=>1000,'credentials'=>['password'=>'c']], SqlConfig::parse('MySQL or MariaDB', 3306, [...])); }
public function testRefusesAPasswordInTheConfig(): void { /* BAD_CONFIG, 'it is a secret' */ }
public function testRefusesUnknownKeysAndBadLimits(): void { /* pageSize 0 and 10001, query 65537 chars, watermark 129 chars or "\x01", ca 65537 chars */ }
public function testRequiresExactlyThePasswordCredential(): void {}
// JsonLinesTest
public function testWritesStringsAsJavaScriptDoes(): void { self::assertSame('"a/b é \u{2028} 😀 \"q\" \\\\ \u0001"', JsonLines::string("a/b é \u{2028} 😀 \"q\" \\ \x01")); }
public function testCompactsJsonOutsideStringsOnly(): void { self::assertSame('{"a":"x y\n","b":[1,2]}', JsonLines::compactJson("{ \"a\" : \"x y\\n\",\n \"b\": [1, 2] }")); }
public function testKeepsBigNumbersExactly(): void { self::assertSame('{"n":12345678901234567890}', JsonLines::compactJson('{"n": 12345678901234567890}')); }
public function testRefusesUnnamedAndDuplicateColumns(): void {}
// SqlStateTest
public function testHashIgnoresCredentials(): void {}
public function testSameOnlyWhenHashRowsAndWatermarkMatch(): void {}
// SqlProviderTest (FakeSqlEngine)
public function testAsksTheLicenceFirst(): void { /* LICENCE_INACTIVE 403, the client never built */ }
public function testWritesTheRowsAndReportsChanged(): void { /* part file bytes, sha256, state absent without watermark */ }
public function testUnchangedWhenTheHashMatches(): void {}
public function testSkipsTheQueryWhenTheWatermarkMatches(): void { /* statements === [check] */ }
public function testForceRunsTheCheckButNeverSkipsTheQuery(): void { /* statements === [check, query], state stored */ }
public function testFailsWithTooLargePastMaxBytes(): void {}
public function testFailsWithTimeoutNamingRelayWhenTheStepRunsOut(): void { /* message contains "Flux Relay" and the step's seconds */ }
public function testDeletesThePartFileAfterAFailedStep(): void {}
public function testDeletesTheCaFileOnEveryPath(): void {}
public function testFailsWithDriverMissingBeforeConnecting(): void { /* engine->unavailable() !== null → DRIVER_MISSING 503, client never built */ }
public function testFormCarriesTheUnavailableNotice(): void {}
public function testQuotesServerTextWithThePasswordMasked(): void {}
// SharedFixturesTest
public function testPinnedCopyHasEveryFileAndASource(): void {}
```

  Run: `composer test -- --filter Sql`. Expected: FAIL, class not found.

- [ ] **Step 2: Implement.** `SqlProvider::fetchStep` follows design §7 and §10.2. Its order:
  1. licence;
  2. `unavailable()`;
  3. parse;
  4. password;
  5. `CaBundle` when `encrypt` and not trusted;
  6. client;
  7. connect;
  8. the check, when `watermark` is set. With `$in->force`, or with no previous fetch, it still runs (for the new
     `state`) but never skips the query (design §7);
  9. run;
  10. write lines to `$in->partPath`, counting bytes against `maxBytes`;
  11. SHA-256, compared with `previous`;
  12. `FetchStepResult::changed` or `unchanged`, with `state`.

  Stop when `now()` passes the step's deadline (`start + stepBudget()`): delete the part file and throw `TIMEOUT` with
  design §10.2's message. `form()` uses the field list of design §10.1, in the EmDash words, plus `notice` from
  `unavailable()`.

  Run: `composer test -- --filter Sql`. Expected: PASS.

- [ ] **Step 3: Add the servers, the PHP test container and the fixture check.**

  Run: `tests/docker/servers.sh up && tests/docker/servers.sh php php -m | grep -E '^(mysqli|pgsql|pdo_pgsql)$' && php bin/check-sql-fixtures.php; tests/docker/servers.sh down`.
  Expected: three extension lines and `sql fixtures match <SOURCE>`.

- [ ] **Step 4: DoD**

  Run: `composer style:check && composer phpstan && composer test && npm run lint:js && npm test && npm run build && bin/build-zip.sh && bin/check-zip.sh && tests/docker/servers.sh up && composer test -- --group docker; tests/docker/servers.sh down; npm run test:wp`.
  Save the output to `.superpowers/wt/sql-base-dod.txt`. Expected: exit 0.

- [ ] **Step 5: Commit, PR "Add the shared base for database sources", review, merge with `--merge`.** Stage each file
  by name.

---

### Task 5 (group P): EmDash Pro MySQL and MariaDB

**Repo:** `flux-pro`, branch `mysql-connector`.

**Files:**
- Create:
  - `packages/connectors/src/mysql.ts`: the engine and `createMysqlConnector`.
  - `packages/connectors/src/sql/mysql-types.ts`
  - `packages/connectors/test/unit/mysql.test.ts`
  - `packages/connectors/test/unit/mysql-types.test.ts`
  - `packages/connectors/test/docker/mysql.test.ts`
- Modify:
  - `packages/connectors/src/config.ts`: `ConnectorKind` adds `"mysql"`.
  - `src/index.ts`: `connectors.mysql`.
  - `packages/emdash-pro/src/forms.ts`: `FORMS.mysql`.
  - `packages/emdash-pro/test/forms.test.ts`
  - `packages/emdash-pro/test/index.test.ts`

**Interfaces:**
- Consumes: `SqlEngine`, `createSqlConnector`, `RawJson`, `WATERMARK`, `configHash` (Tasks 2 and 3).
- Produces:

```ts
export interface MysqlConnection { query(options: QueryOptions): Query; pause(): void; resume(): void; destroy(): void; end(cb?: (e?: Error) => void): void; on(event: "error", l: (e: Error) => void): unknown }
export interface MysqlOptions { newConnection?: (options: ConnectionOptions) => Promise<MysqlConnection>; totalMs?: number }
export function createMysqlConnector(options?: MysqlOptions): Connector;
export const mysql: Connector;
export function mysqlColumn(field: FieldPacket): JsonColumn;            // canonical type name (Task 1), scale, length
export function mysqlJsonValue(column: JsonColumn, raw: string | Buffer | null): unknown;
```

- [ ] **Step 1: Write the failing tests.**

```ts
// mysql-types.test.ts
it.each(valueCases("mysql"))("maps %s as the shared fixtures say", (c) => expectJson(mysqlJsonValue(c.column, raw(c)), c.expected));
it("maps every canonical type of the fixtures from a FieldPacket", () => { /* columnType + flags + characterSet 63 + columnLength → name */ });
// mysql.test.ts (fake connection)
it("passes verified TLS as ssl { ca: [...tls.rootCertificates, ca], rejectUnauthorized: true, verifyIdentity: true }");
it("passes ssl { rejectUnauthorized: false } when trustServerCertificate");
it("passes no ssl and allowPublicKeyRetrieval: true when encrypt is false");
it("sets connectTimeout 15000, multipleStatements false, and a typeCast returning the server's text");
it("runs SET NAMES, time_zone, the server limit, REPEATABLE READ and START TRANSACTION READ ONLY, WITH CONSISTENT SNAPSHOT in order");
it("uses max_statement_time in seconds on MariaDB and max_execution_time in ms on MySQL");
it("maps 1045, 1044 and 1049 to AUTH_FAILED, 3024 and 1969 to TIMEOUT, other server errors to QUERY_FAILED");
it("builds the check as SELECT COUNT(*), MAX(`a``b`) FROM (\\n…\\n) AS flux_watermark");
it("pauses the connection once pageSize rows wait and resumes when they are read");
// docker/mysql.test.ts: describe.each([["MySQL 8.4", 13306], ["MariaDB 11.4", 13307]])
it.each(cases("mysql"))("%s gives the fixture's bytes or error");
it("verifies the certificate for localhost with ca.pem, and refuses it without ca (CONNECT_FAILED)");
it("connects with trustServerCertificate when the certificate isn't trusted");
it("refuses a write inside the read-only transaction (QUERY_FAILED)");
it("stops a SELECT SLEEP(5) at a 2 s total with TIMEOUT and leaves no running query on the server");
it.each(scenarios("mysql"))("follows the watermark scenario %s");
it("wraps a query that ends in a line comment");
it("names a final semicolon in the watermark error");
// emdash-pro
it("offers MySQL or MariaDB with the watermark, CA and TLS fields", () => { expect(FORMS.mysql.fields.map((f) => f.name)).toEqual(["host","port","database","user","password","encrypt","trustServerCertificate","ca","query","pageSize","watermark"]) });
```

  Run: `pnpm --filter @fluximporter/connectors test -- mysql`. Expected: FAIL, module not found.

- [ ] **Step 2: Implement `mysql.ts` and `mysql-types.ts`** with design §4.2, §5.1, §6.1, §8 and §9.
  - `open()` builds the options above. It runs `SELECT VERSION()` for the MariaDB test, then the session statements.
  - `rows()` uses `connection.query({ sql, rowsAsArray: true, timeout: <left> })` with its `fields`, `result`, `end`
    and `error` events. A second `fields` event is `QUERY_FAILED`, "more than one result set".
  - `close()` sends `ROLLBACK` when idle, then `end()`. While a query runs, it uses `destroy()`.
  - Add `mysql` to `ConnectorKind`, to `connectors`, and to `FORMS`, with labels and help from design §10.1.

  Run: `pnpm --filter @fluximporter/connectors test && pnpm --filter @fluximporter/emdash-pro test`. Expected: PASS.

- [ ] **Step 3: Run the Docker tests.**

  Run: `pnpm --filter @fluximporter/connectors test:docker -- mysql`. Expected: PASS on both servers.

- [ ] **Step 4: DoD**

  Run: `pnpm typecheck && pnpm lint && pnpm test && pnpm test:docker && pnpm --filter @fluximporter/emdash-pro build 2>&1 | tee ../emdash-fluximporter/.superpowers/wt/mysql-connector-dod.txt`.
  Expected: exit 0.

- [ ] **Step 5: Commit, PR "Add MySQL and MariaDB sources to EmDash Pro", review, merge with `--merge`.**

---

### Task 6 (group P): EmDash Pro PostgreSQL

**Repo:** `flux-pro`, branch `postgres-connector`.

**Files:**
- Create:
  - `packages/connectors/src/postgres.ts`
  - `packages/connectors/src/sql/postgres-types.ts`
  - `packages/connectors/test/unit/postgres.test.ts`
  - `packages/connectors/test/unit/postgres-types.test.ts`
  - `packages/connectors/test/docker/postgres.test.ts`
- Modify:
  - `packages/connectors/src/config.ts`: `ConnectorKind` adds `"postgres"`.
  - `src/index.ts`: `connectors.postgres`.
  - `packages/emdash-pro/src/forms.ts`: `FORMS.postgres`.
  - `packages/emdash-pro/test/forms.test.ts`
  - `packages/emdash-pro/test/index.test.ts`

**Interfaces:**
- Consumes: as Task 5.
- Produces:

```ts
export interface PgClient { connect(): Promise<void>; query(config: QueryConfig): Promise<QueryResult<unknown[]>>; end(): Promise<void>; on(event: "error", l: (e: Error) => void): unknown }
export interface PostgresOptions { newClient?: (config: ClientConfig) => PgClient; totalMs?: number }
export function createPostgresConnector(options?: PostgresOptions): Connector;
export const postgres: Connector;
/** Canonical type of an OID: a fixed table, else the pg_type lookup's row; "array" for typcategory A. */
export function pgColumn(field: { name: string; dataTypeID: number }, lookup: ReadonlyMap<number, PgTypeRow>): JsonColumn;
export interface PgTypeRow { oid: number; typname: string; typtype: string; typcategory: string; typbasetype: number }
export function postgresJsonValue(column: JsonColumn, raw: string | null): unknown;
```

- [ ] **Step 1: Write the failing tests.**

```ts
it.each(valueCases("postgres"))("maps %s as the shared fixtures say");
it("resolves an enum to string, a domain to its base type, category S to string, an array to QUERY_FAILED naming to_jsonb");
it("passes host, port, database, user, password and ssl explicitly, so PG* variables and .pgpass change nothing", () => { /* process.env.PGSSLMODE = "disable"; ssl still { ca, rejectUnauthorized: true } */ });
it("passes ssl { rejectUnauthorized: false } when trusted and ssl: false when not encrypted");
it("sets connectionTimeoutMillis 15000");
it("sends BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY, then the SET LOCAL list in order");
it("sends DECLARE as a named query, so a second statement is refused", () => { expect(declare.name).toBe("flux_declare") });
it("FETCHes pageSize rows at a time until a short page");
it("maps 28P01, 28000 and 3D000 to AUTH_FAILED, 57014 to TIMEOUT, other SQLSTATEs to QUERY_FAILED");
it('builds the check as SELECT count(*), max("a""b") FROM (\\n…\\n) AS flux_watermark');
// docker/postgres.test.ts (port 15432)
it.each(cases("postgres"))("%s gives the fixture's bytes or error");
it("verifies the certificate for localhost with ca.pem; refuses 127.0.0.1 (name) and a missing ca (chain) with CONNECT_FAILED");
it("refuses INSERT … RETURNING and a write inside the read-only transaction (QUERY_FAILED)");
it("stops SELECT pg_sleep(5) at a 2 s total with TIMEOUT, and pg_stat_activity shows no flux query afterwards");
it.each(scenarios("postgres"))("follows the watermark scenario %s");
it("wraps a query that ends in a line comment");
it("names a final semicolon in the watermark error");
it("offers PostgreSQL with the watermark, CA and TLS fields");
```

  Run: `pnpm --filter @fluximporter/connectors test -- postgres`. Expected: FAIL.

- [ ] **Step 2: Implement** with design §4.2, §5.2, §6.2, §8 and §9.
  - Every query passes `types: { getTypeParser: () => (v: string) => v }` and `rowMode: "array"`.
  - Learn the columns from the first `FETCH FORWARD <pageSize>`'s `fields` (`dataTypeID`). Look up the OIDs not in
    the fixed table once, with the `pg_type` query, before mapping any row.
  - `close()` sends `ROLLBACK`, then `end()`. On a timeout, it destroys the socket.
  - Add `postgres` to `ConnectorKind`, to `connectors`, and to `FORMS`.

  Run: `pnpm --filter @fluximporter/connectors test && pnpm --filter @fluximporter/emdash-pro test`. Expected: PASS.

- [ ] **Step 3: Run the Docker tests.**

  Run: `pnpm --filter @fluximporter/connectors test:docker -- postgres`. Expected: PASS.

- [ ] **Step 4: DoD**, as Task 5's, saved to `postgres-connector-dod.txt`.

- [ ] **Step 5: Commit, PR "Add PostgreSQL sources to EmDash Pro", review, merge with `--merge`.**

---

### Task 7 (group P): WordPress Pro MySQL and MariaDB

**Repo:** `fluximporter-pro`, branch `mysql-source`.

**Files:**
- Create:
  - `src/Connectors/Sql/Mysql/MysqlEngine.php`
  - `src/Connectors/Sql/Mysql/MysqliClient.php`
  - `src/Connectors/Sql/Mysql/MysqlTypes.php`
  - `tests/Unit/Connectors/Sql/Mysql/MysqlTypesTest.php`
  - `tests/Unit/Connectors/Sql/Mysql/MysqlEngineTest.php`
  - `tests/Integration/MysqlTest.php` (group `docker`)
  - `tests/WordPress/MysqlSourceTest.php`
- Modify: `src/Plugin.php` (`sourceProviders` adds `new SqlProvider(new MysqlEngine(), $licence)`).

**Interfaces:**
- Consumes: Task 4's `SqlEngine`, `SqlClient`, `SqlResult`, `SqlColumn`, `JsonLines`, `SqlProvider`.
- Produces:
  - `MysqlTypes::column(object $field): SqlColumn`, from a `fetch_fields()` entry: `type`, `flags`, `charsetnr`,
    `length`, `decimals`;
  - `MysqlTypes::jsonText(SqlColumn $c, ?string $raw): string`;
  - `MysqliClient implements SqlClient`, wrapping `mysqli_init()`.

- [ ] **Step 1: Confirm mysqlnd's name check.** Write `tests/Integration/MysqlTest.php::testTlsNameCheck`. It connects
  to `127.0.0.1:13306` with `MYSQLI_CLIENT_SSL` and the test CA, whose certificate names only `localhost`, `mysql`,
  `mariadb` and `postgres`.
  - **If the connection is refused:** keep the test asserting `CONNECT_FAILED`.
  - **If it succeeds:** change the test to assert success, and add to the form's Encrypt help and to
    `docs/shared/connectors.md` §2.6 (a follow-up docs PR in the emdash repo): "On WordPress, the server's certificate
    chain is checked but not its name."

  Record which branch was taken in the PR body.

- [ ] **Step 2: Write the failing tests.**

```php
/** @dataProvider mysqlValueCases */ public function testMapsAsTheSharedFixturesSay(array $case): void {}
public function testCanonicalTypeFromFetchFields(): void { /* MYSQLI_TYPE_* + UNSIGNED_FLAG + charsetnr 63 + length → name */ }
public function testVerifiedTlsUsesTheCaFileAndMysqliClientSsl(): void { /* fake mysqli records ssl_set(null,null,$caFile,null,null) and the flag */ }
public function testTrustedTlsUsesDontVerifyServerCert(): void {}
public function testConnectAndReadTimeoutsAreTheSmallerOfTheLimitAndTheStepLeftRoundedUp(): void {}
public function testSessionStatementsInOrderWithTheMariaDbLimitInSeconds(): void {}
public function testErrorNumbersMapToTheContractCodes(): void { /* 1045 1044 1049 → AUTH_FAILED; 3024 1969 → TIMEOUT */ }
public function testWatermarkSqlQuotesWithBackticks(): void { self::assertSame("SELECT COUNT(*), MAX(`a``b`) FROM (\nSELECT 1\n) AS flux_watermark", (new MysqlEngine())->watermarkSql('SELECT 1', 'a`b')); }
// Integration (both servers via a data provider: 13306, 13307)
/** @dataProvider mysqlCases */ public function testGivesTheFixtureBytesOrError(array $case): void {}
public function testWritesTheSameBytesAsEmDash(): void { /* the cases' jsonl equals the part file byte for byte; this is the cross-platform check */ }
/** @dataProvider mysqlScenarios */ public function testFollowsTheWatermarkScenario(array $scenario): void {}
public function testRefusesAWriteInTheReadOnlyTransaction(): void {}
public function testStopsASlowQueryWithTimeoutAtTheStepDeadline(): void {}
// WordPress
public function testListsMySqlInTheSourcesDialog(): void {}
public function testImportsTheProductsTableThroughTheFreeRunner(): void { /* FetchRunner end to end, the jsonl staged, records counted */ }
```

  Run: `composer test -- --filter Mysql`. Expected: FAIL.

- [ ] **Step 3: Implement** with design §4.2, §5.1, §6.1 and §9.
  - `mysqli_report(MYSQLI_REPORT_OFF)` around each call; the client checks `errno` itself.
  - `real_connect` with the flags.
  - `set_charset('utf8mb4')`.
  - `query($sql, MYSQLI_USE_RESULT)`.
  - `fetch_row()` in batches of `pageSize`.
  - `more_results()` after the rows means more than one result set.

  Run: `composer test -- --filter Mysql && tests/docker/servers.sh up && composer test -- --group docker --filter Mysql; tests/docker/servers.sh down`.
  Expected: PASS.

- [ ] **Step 4: DoD**, Task 4's command, saved to `mysql-source-dod.txt`.

- [ ] **Step 5: Commit, PR "Add MySQL and MariaDB sources to the WordPress add-on", review, merge with `--merge`.**

---

### Task 8 (group P): WordPress Pro PostgreSQL, with the Relay fallback

**Repo:** `fluximporter-pro`, branch `postgres-source`.

**Files:**
- Create:
  - `src/Connectors/Sql/Postgres/PostgresEngine.php`
  - `src/Connectors/Sql/Postgres/PgsqlClient.php`
  - `src/Connectors/Sql/Postgres/PdoPgsqlClient.php`
  - `src/Connectors/Sql/Postgres/PostgresTypes.php`
  - `tests/Unit/Connectors/Sql/Postgres/PostgresTypesTest.php`
  - `tests/Unit/Connectors/Sql/Postgres/PostgresEngineTest.php`
  - `tests/Integration/PostgresTest.php` (group `docker-pgsql`, run in the `php` container)
  - `tests/WordPress/PostgresSourceTest.php`
- Modify:
  - `src/Plugin.php`: adds `new SqlProvider(new PostgresEngine(), $licence)`.
  - `src/Relay/RelaySetup.php`: the label only.
  - `tests/Unit/Relay/RelaySetupTest.php`

**Interfaces:**
- Consumes: as Task 7.
- Produces:
  - `PostgresEngine::__construct(?\Closure $loaded = null)`. `$loaded(string $ext): bool` defaults to
    `extension_loaded`. `unavailable()` returns the notice of design §10.3 when neither `pgsql` nor `pdo_pgsql` is
    loaded.
  - `PostgresTypes::column(string $name, int $oid, array $lookup): SqlColumn`.
  - `PostgresTypes::jsonText(SqlColumn $c, ?string $raw): string`.
  - `RelaySetup` label: "Database through Flux Relay (SQL Server, MySQL, PostgreSQL)". The ID `relay-sqlserver` stays.

- [ ] **Step 1: Write the failing tests.**

```php
/** @dataProvider postgresValueCases */ public function testMapsAsTheSharedFixturesSay(array $case): void {}
public function testPrefersPgsqlThenPdoPgsql(): void { /* $loaded fakes: both → PgsqlClient; pdo only → PdoPgsqlClient */ }
public function testUnavailableWithoutEitherExtension(): void { self::assertStringContainsString('Flux Relay', (new PostgresEngine(static fn () => false))->unavailable()); }
public function testConninfoForEachTlsChoice(): void { /* sslmode=verify-full sslrootcert=<file> | require | disable; connect_timeout >= 2 */ }
public function testConninfoQuotesValuesWithSpacesAndQuotes(): void { /* user "a b'c" → user='a b\'c' */ }
public function testDeclareGoesThroughTheExtendedProtocol(): void { /* pgsql: pg_query_params($c, $sql, []); PDO: prepare+execute with ATTR_EMULATE_PREPARES false */ }
public function testSqlstatesMapToTheContractCodes(): void {}
public function testWatermarkSqlQuotesWithDoubleQuotes(): void {}
public function testRelaySetupHasTheDatabaseLabelAndKeepsItsId(): void {}
// Integration, group docker-pgsql, in the php container, once per client (pgsql, pdo_pgsql)
/** @dataProvider postgresCases */ public function testGivesTheFixtureBytesOrError(array $case): void {}
public function testVerifiesTheCertificateForPostgresByName(): void {}
/** @dataProvider postgresScenarios */ public function testFollowsTheWatermarkScenario(array $scenario): void {}
public function testRefusesInsertReturningAndWrites(): void {}
// WordPress (wp-env's PHP has neither extension)
public function testListsPostgreSqlWithTheMissingDriverNotice(): void {}
public function testSavesTheSourceAndFailsTheFetchWithDriverMissing(): void { /* run error code DRIVER_MISSING, message names Flux Relay, nothing staged */ }
```

  Run: `composer test -- --filter 'Postgres|RelaySetup'`. Expected: FAIL.

- [ ] **Step 2: Implement** with design §4.2, §5.2, §6.2, §9 and §10.3.
  - **libpq.** Build the conninfo with each value single-quoted and `\` or `'` escaped.
  - **The CA.** `sslrootcert` is the `CaBundle` path.
  - **Errors.** `pg_connect(..., PGSQL_CONNECT_FORCE_NEW)` with warnings captured into the error message.
  - **Bytes.** `bytea` arrives as hex text (`bytea_output`), decoded in `PostgresTypes`.
  - **PDO.** `PDO::ATTR_ERRMODE` is `ERRMODE_EXCEPTION`, and `errorInfo[0]` is the SQLSTATE.

  Run: `composer test -- --filter 'Postgres|RelaySetup' && tests/docker/servers.sh up && tests/docker/servers.sh php vendor/bin/phpunit --group docker-pgsql; tests/docker/servers.sh down`.
  Expected: PASS for both clients.

- [ ] **Step 3: DoD**: Task 4's command plus
  `tests/docker/servers.sh up && tests/docker/servers.sh php vendor/bin/phpunit --group docker-pgsql; tests/docker/servers.sh down`.
  Save it to `postgres-source-dod.txt`.

- [ ] **Step 4: Commit, PR "Add PostgreSQL sources to the WordPress add-on", review, merge with `--merge`.**

---

### Task 9 (group P, merges last): Relay drivers

**Repo:** `flux-pro`, branch `relay-sql-engines`.

**Files:**
- Modify:
  - `packages/relay/relay.example.json`: the `catalogue` and `articles` connections of design §11.
  - `packages/relay/README.md`: "MySQL and MariaDB" and "PostgreSQL" sections; the kinds list; the Workers, sandboxed
    and WordPress-without-a-driver note.
  - `packages/relay/test/config.test.ts`
  - `packages/relay/test/build.test.ts`
  - `packages/relay/test/server.test.ts`
  - `packages/relay/test/docker/relay.test.ts`

**Interfaces:**
- Consumes:
  - `connectors.mysql` and `connectors.postgres` (Tasks 5 and 6);
  - the `pg-native` external and the driver dependencies (Task 3);
  - Relay's existing `loadConfig`, `Scheduler` and `serve`.
- Produces: no new code API. Relay's behaviour for the SQL kinds, as design §11 and connectors.md §8 say.

- [ ] **Step 1: Write the unit tests**, which need only Tasks 1 and 3.

```ts
// config.test.ts
it("accepts mysql and postgres connections with an env password, ca and watermark");
it("refuses a postgres connection with a password in config.credentials or an unknown key");
it("loads relay.example.json with the env it names");
// build.test.ts
it("bundles mysql2 and pg without native parts, and the bundle starts", () => {
  const run = build("2026-12-22T00:00:00Z"); expect(run.status, run.stderr).toBe(0);
  const start = spawnSync(process.execPath, [run.outfile, "healthcheck"], { env: { RELAY_CONFIG: missing } , encoding: "utf8" });
  expect(start.stderr).not.toContain("Cannot find module"); expect(readFileSync(run.outfile, "utf8")).toContain('require("pg-native")'); // left external, inside pg's try/catch
});
// server.test.ts
it("serves a SQL kind's staged file as application/jsonl named query.jsonl without Last-Modified");
it("moves Flux-Fetched-At and keeps the ETag when the watermark says unchanged");
```

  Until Tasks 5 and 6 merge, the `mysql`/`postgres` kinds come from a fake `connectors` map, which `loadConfig` and
  `Scheduler` already accept.

  Run: `pnpm --filter @fluximporter/relay test`. Expected: FAIL on the new tests, then PASS after the example and
  README edits and any fake wiring.

- [ ] **Step 2: Once Tasks 5 and 6 have merged, rebase on main and write the Docker tests.**

```ts
it("serves MySQL rows as JSON Lines", async () => { /* connection host "mysql" on the servers' network (as "mssql" today), body equals the fixture's products jsonl */ });
it("serves PostgreSQL rows as JSON Lines");
it("keeps the staged file when the watermark check finds nothing new, and refetches after an UPDATE");
it("answers 503 QUERY_FAILED with the server's message for a broken query, keeping the last staged file");
```

  Run: `pnpm --filter @fluximporter/relay test:docker`. Expected: PASS. The image builds from an unchanged
  `Dockerfile`.

- [ ] **Step 3: DoD**

  Run: `pnpm typecheck && pnpm lint && pnpm test && pnpm test:docker 2>&1 | tee ../emdash-fluximporter/.superpowers/wt/relay-sql-engines-dod.txt`.
  Expected: exit 0.

- [ ] **Step 4: Commit, PR "Run MySQL and PostgreSQL connections in Flux Relay", review, merge with `--merge`.**

---

### Task 10: Release prep

**Repos:** all four. Branches named `release-<product>-<version>`. Every publish, tag and image push waits for the
owner's go: ask once per product, with the DoD logs attached.

**Files:**
- `flux-pro`:
  - `packages/emdash-pro/package.json`: version `1.1.0`, description, keywords `mysql`, `mariadb`, `postgresql`.
  - `packages/emdash-pro/CHANGELOG.md`
  - `packages/emdash-pro/README.md`
  - `packages/emdash-pro/src/licence/gate.ts`: `SOURCES = "FTP, FTPS, SFTP, SQL Server, MySQL, MariaDB and PostgreSQL
    sources"`.
  - `packages/emdash-pro/src/admin/messages.ts`: the two source lists.
  - `packages/emdash-pro/test/licence.test.ts`
  - `packages/emdash-pro/test/admin/licence.test.tsx`
  - `packages/relay/package.json`: version `1.1.0`.
  - `packages/relay/README.md`: the version.
- `fluximporter-pro`:
  - the plugin header and `FLUX_IMPORTER_PRO_VERSION`: `1.1.0`;
  - `readme.txt`;
  - `composer.json`: the description;
  - the changelog.
- `fluximporter-site`:
  - `src/content/docs/emdash/pro/connectors.md`
  - `src/content/docs/wordpress/pro/connectors.md`
  - `src/content/docs/emdash/pro/relay.md`
  - `src/content/docs/wordpress/pro/relay.md`
  - `src/data/integrations.ts`: `mysql-mariadb` and `postgresql` become `status: "Available"`.
  - `src/content/docs/guides/import-sql-server-into-wordpress.mdx`: rewrite the FAQ answers "Can WordPress connect to
    SQL Server directly?" (WordPress now connects directly to MySQL and PostgreSQL; SQL Server still goes through
    Relay) and "Can I import from MySQL or PostgreSQL the same way?" (yes; link the connector docs).
  - `src/content/docs/guides/import-sql-server-into-emdash.mdx`: the matching answers.
- `emdash` (this repo): none, unless Task 7 Step 1 took the "chain only" branch (that docs PR lands here).

- [ ] **Step 1: Write the failing copy tests** (`licence.test.ts` expects the new `SOURCES`; the admin test expects the
  new list). Run `pnpm --filter @fluximporter/emdash-pro test`. Expected: FAIL, then PASS after the copy change.

- [ ] **Step 2: Docs pages.** For each engine:
  - fields;
  - TLS (design §4.1, including the mysql2 IP-address limit and Task 7's finding);
  - the read-only login (with example `CREATE USER … GRANT SELECT` for each engine);
  - the watermark (which columns are safe, and that a forced run reads everything);
  - the WordPress one-step limit with its Relay advice;
  - the PostgreSQL extension fallback;
  - the tested versions.

  Run the site's DoD: `npm run build && npm run check` (or the scripts in its `package.json`). Expected: exit 0, no
  broken links.

- [ ] **Step 3: Full DoD on each repo** (Tasks 3, 4 and 9's commands; `bin/build-zip.sh && bin/check-zip.sh`; the
  emdash-pro npm smoke `node scripts/npm-install-smoke.mjs` from the emdash repo against the packed tarball). Save the
  logs.

- [ ] **Step 4: Owner's go, then release, one product at a time:**
  - emdash-pro 1.1.0: tag, and its OIDC `release.yml`;
  - Relay 1.1.0: `relay.yml`, the image `ghcr.io/fluximporter/relay:1.1.0`;
  - WordPress Pro 1.1.0: tag, and its `release.yml` zip.

  Then merge the site PR, run the site's `sync-version.yml`, and check www.fluximporter.com/integrations/ shows both
  cards as Available.

---

### Tasks 11-14 (group R): The four articles

**Repo:** `fluximporter-site`. Each task has its own branch:

| Task | Article | Branch | File |
| --- | --- | --- | --- |
| 11 | MySQL/MariaDB → EmDash | `guide-mysql-emdash` | `src/content/docs/guides/import-mysql-into-emdash.mdx` |
| 12 | MySQL/MariaDB → WordPress | `guide-mysql-wordpress` | `…/import-mysql-into-wordpress.mdx` |
| 13 | PostgreSQL → EmDash | `guide-postgresql-emdash` | `…/import-postgresql-into-emdash.mdx` |
| 14 | PostgreSQL → WordPress | `guide-postgresql-wordpress` | `…/import-postgresql-into-wordpress.mdx` |

Each file name is final only after its keyword check (Step 1).

**Preconditions:**
- Task 10's releases are live.
- Wave 1's CTA component and animation pipeline (programme call 10) have merged. Until then these tasks wait, and no
  article hand-writes a CTA.

**Files (per article):**
- Create:
  - the `.mdx` file;
  - its screenshots under `src/assets/guides/<slug>/` at 1280 wide;
  - two or three animations from Wave 1's pipeline, each with a poster frame and alt text.
- Modify:
  - `src/data/integrations.ts`: the card links its two articles;
  - `src/content/docs/guides/index.mdx`;
  - the other platform's article: a link back.

**Interfaces:**
- Consumes:
  - Wave 1's CTA component and animation pipeline;
  - the guides design (`.superpowers/sdd/articles/2026-12-09-site-articles-design.md`);
  - the SQL Server guides' frontmatter shape (`platform`, `plan: pro`, `published`, `faq`).

- [ ] **Step 1: Keyword check** as the guides design says. Record the chosen title, angle and the one search need in
  the PR body.

- [ ] **Step 2: Capture from a real import.**
  - Databases: the Docker MySQL 8.4 or PostgreSQL 16 test server from Task 3's compose, seeded with the `products`
    demo rows.
  - Sites: the local EmDash demo (Node) or wp-env.
  - EmDash on Workers: Relay 1.1.0 for the Workers section.
  - Record with Playwright in WSL: connecting, mapping, the run result.

  No mock-ups and no owner accounts.

- [ ] **Step 3: Write the article.**
  - The top CTA after the fit is clear, and the end CTA with the founder code while it's valid.
  - What the free plugin can already do: a CSV export.
  - TLS and the read-only login.
  - The watermark.
  - For WordPress: the direct connection, its one-step limit, and Relay.
  - For PostgreSQL on WordPress: the extension check and the Relay fallback.
  - The FAQ.
  - Links to the connector docs, pricing and the other platform's article.

- [ ] **Step 4: Site DoD and page-weight check.**

  Run the site's build and link checks. Compare the page's transferred bytes before lazy media with an existing guide.
  Expected: no broken links, and no regression beyond lazy-loaded media.

- [ ] **Step 5: PR "Add the <engine> into <platform> guide", merge** (it auto-deploys). The owner requests indexing in
  Search Console.

---

## Self-review notes

- **Spec coverage:**
  - design §3 and §4: Tasks 1, 5-8;
  - §5 and §6: Tasks 1, 5-8 (fixtures shared);
  - §7: Task 3 (shared and SQL Server), Tasks 5-8 (engine checks), Task 9 (Relay);
  - §8 and §9: Tasks 5-8;
  - §10: Tasks 3-8;
  - §11: Tasks 3 and 9;
  - §12: Tasks 1, 3 and 4;
  - §13: Task 1;
  - §14: Tasks 10-14.
- **Names used across tasks:**
  - `SqlEngine`, `SqlSession`, `SqlRows`, `createSqlConnector`, `RawJson`, `SqlState`, `configHash`, `WATERMARK`
    (TS);
  - `SqlEngine`, `SqlClient`, `SqlResult`, `SqlColumn`, `SqlProvider`, `JsonLines`, `SqlState` (PHP);
  - `flux_watermark` and `flux_rows` (SQL).
