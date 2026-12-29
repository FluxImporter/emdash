// Checks the hand-written SQL fixtures (README.md in this directory). From the repository root:
//
//   node docs/shared/sql-fixtures/check.mjs            # the four JSON files' shapes and coverage
//   node docs/shared/sql-fixtures/check.mjs --servers  # also runs every case on the Docker servers
//
// It exits 1 on the first problem, naming its path. `--servers` needs the servers of compose.yaml
// running (README.md, "Checking the fixtures").
import { isUtf8 } from "node:buffer";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

/** The codes of connectors.md §7, with BAD_CONFIG and WordPress's DRIVER_MISSING. */
const ERROR_CODES = [
	"BAD_CONFIG",
	"CONNECT_FAILED",
	"AUTH_FAILED",
	"NOT_FOUND",
	"TOO_LARGE",
	"QUERY_FAILED",
	"TIMEOUT",
	"DRIVER_MISSING",
];

const ENGINES = ["mysql", "postgres"];

/**
 * The databases a case can name (`database`, default `flux`), by engine: `drupal7` is the Drupal 7
 * recipe's, `flux_ascii` PostgreSQL's SQL_ASCII one.
 */
const DATABASES = { mysql: ["drupal7"], postgres: ["flux_ascii"] };

/** The engines a watermark scenario or a clock case can be for. */
const WATERMARK_ENGINES = ["mysql", "postgres", "sqlserver"];

/** SQL Server type names (connectors.md §3.2, its table), as the watermark's type. */
const SQLSERVER_TYPES = [
	"bit",
	"tinyint",
	"smallint",
	"int",
	"bigint",
	"real",
	"float",
	"decimal",
	"numeric",
	"money",
	"smallmoney",
	"char",
	"varchar",
	"nchar",
	"nvarchar",
	"text",
	"ntext",
	"xml",
	"uniqueidentifier",
	"date",
	"time",
	"datetime",
	"datetime2",
	"smalldatetime",
	"datetimeoffset",
	"binary",
	"varbinary",
	"image",
	"timestamp",
];

/** The watermark's tick in seconds by the maximum's canonical type (connectors.md §4); 1 s otherwise. */
const TICKS = { date: 25 * 3600, smalldatetime: 60 };
const tickOf = (type) => TICKS[type] ?? 1;

/** Types refused as a watermark (connectors.md §4), and what the refusal says. */
const REFUSED = ["time", "timetz", "year"];
const REFUSAL = { error: "QUERY_FAILED", messageIncludes: "use a date-and-time column" };

/** MySQL and MariaDB canonical type names (connectors.md §3.2). */
const MYSQL_TYPES = [
	"tinyint",
	"tinyint unsigned",
	"smallint",
	"smallint unsigned",
	"mediumint",
	"mediumint unsigned",
	"int",
	"int unsigned",
	"bigint",
	"bigint unsigned",
	"year",
	"bit",
	"float",
	"double",
	"decimal",
	"char",
	"varchar",
	"text",
	"enum",
	"set",
	"json",
	"date",
	"datetime",
	"timestamp",
	"time",
	"binary",
	"varbinary",
	"blob",
	"geometry",
	"null",
];

/** MySQL's NULL column type (an untyped `NULL`): it holds only NULLs, so it needs no case with a value. */
const NULL_ONLY = ["null"];

/** MySQL types whose values arrive as bytes (`base64` in values.json); the others arrive as text. */
const MYSQL_BYTES = ["bit", "binary", "varbinary", "blob", "geometry"];

/** PostgreSQL canonical type names that map to a value: `pg_type.typname`, `enum` and `string`. */
const POSTGRES_TYPES = [
	"bool",
	"int2",
	"int4",
	"int8",
	"oid",
	"float4",
	"float8",
	"numeric",
	"money",
	"text",
	"varchar",
	"bpchar",
	"name",
	"char",
	"xml",
	"inet",
	"cidr",
	"macaddr",
	"macaddr8",
	"uuid",
	"json",
	"jsonb",
	"date",
	"time",
	"timetz",
	"timestamp",
	"timestamptz",
	"interval",
	"bytea",
	"enum",
	"string",
	"array",
];

/**
 * PostgreSQL types the fixtures use as examples of "any other type" (`pg_type.typname`). Listed so
 * that a misspelt name above isn't taken for one.
 */
const POSTGRES_OTHER_TYPES = ["bit", "varbit", "point", "int4range", "tsvector"];

const TYPES = {
	mysql: MYSQL_TYPES,
	postgres: [...POSTGRES_TYPES, ...POSTGRES_OTHER_TYPES],
};

/** The canonical types a watermark's maximum can have, by engine. */
const WATERMARK_TYPES = { ...TYPES, sqlserver: SQLSERVER_TYPES };

/** MySQL zero dates: a month or a day of 0 (connectors.md §3.2). */
const ZERO_DATE = /^\d{4}-(00-\d{2}|\d{2}-00)/;

/**
 * Every row of the type tables in connectors.md §3.2 (design §6.1 and §6.2). Each needs at least
 * one values.json case with a value and one with `null`: of one of `types`, with `column` true of
 * its column when given, and `value` true of the case when given (value cases only). A row that
 * values.json can't express names the cases.json case that covers it instead (`inCases`). A row
 * whose type holds only NULLs needs only the case with `null` (`nullOnly`).
 */
const ROWS = [
	{ engine: "mysql", row: "NULL (any type)", types: TYPES.mysql },
	{
		engine: "mysql",
		row: "TINYINT, SMALLINT, MEDIUMINT, INT (signed or unsigned), YEAR",
		types: [
			"tinyint",
			"tinyint unsigned",
			"smallint",
			"smallint unsigned",
			"mediumint",
			"mediumint unsigned",
			"int",
			"int unsigned",
			"year",
		],
	},
	{ engine: "mysql", row: "BIGINT, BIGINT UNSIGNED", types: ["bigint", "bigint unsigned"] },
	{ engine: "mysql", row: "BIT(1)", types: ["bit"], column: (c) => c.length === 1 },
	{ engine: "mysql", row: "BIT(2) to BIT(64)", types: ["bit"], column: (c) => c.length >= 2 },
	{ engine: "mysql", row: "FLOAT, DOUBLE", types: ["float", "double"] },
	{ engine: "mysql", row: "DECIMAL", types: ["decimal"] },
	{
		engine: "mysql",
		row: "CHAR, VARCHAR, TINYTEXT … LONGTEXT, ENUM, SET",
		types: ["char", "varchar", "text", "enum", "set"],
	},
	{ engine: "mysql", row: "JSON", types: ["json"] },
	{ engine: "mysql", row: "DATE", types: ["date"] },
	{ engine: "mysql", row: "DATETIME", types: ["datetime"] },
	{ engine: "mysql", row: "TIMESTAMP", types: ["timestamp"] },
	{ engine: "mysql", row: "TIME", types: ["time"] },
	{
		engine: "mysql",
		row: "zero dates",
		types: ["date", "datetime", "timestamp"],
		value: (c) => ZERO_DATE.test(c.text ?? ""),
	},
	{
		engine: "mysql",
		row: "BINARY, VARBINARY, TINYBLOB … LONGBLOB",
		types: ["binary", "varbinary", "blob"],
	},
	{
		engine: "mysql",
		row: "GEOMETRY and its subtypes, VECTOR, any other type",
		types: ["geometry"],
	},
	{ engine: "mysql", row: "NULL (the column type)", types: ["null"], nullOnly: true },
	{ engine: "postgres", row: "NULL (any type)", types: TYPES.postgres },
	{ engine: "postgres", row: "bool", types: ["bool"] },
	{ engine: "postgres", row: "int2, int4, oid", types: ["int2", "int4", "oid"] },
	{ engine: "postgres", row: "int8", types: ["int8"] },
	{ engine: "postgres", row: "float4, float8", types: ["float4", "float8"] },
	{ engine: "postgres", row: "numeric", types: ["numeric"] },
	{ engine: "postgres", row: "money", types: ["money"] },
	{
		engine: "postgres",
		row: "text, varchar, bpchar, name, char, xml, inet, cidr, macaddr, macaddr8",
		types: [
			"text",
			"varchar",
			"bpchar",
			"name",
			"char",
			"xml",
			"inet",
			"cidr",
			"macaddr",
			"macaddr8",
		],
	},
	{ engine: "postgres", row: "uuid", types: ["uuid"] },
	{ engine: "postgres", row: "an enum type, or any type in category S", types: ["enum", "string"] },
	{ engine: "postgres", row: "a domain", inCases: "postgres: a domain reads as its base type" },
	{ engine: "postgres", row: "json, jsonb", types: ["json", "jsonb"] },
	{ engine: "postgres", row: "date", types: ["date"] },
	{ engine: "postgres", row: "time", types: ["time"] },
	{ engine: "postgres", row: "timetz", types: ["timetz"] },
	{ engine: "postgres", row: "timestamp", types: ["timestamp"] },
	{ engine: "postgres", row: "timestamptz", types: ["timestamptz"] },
	{ engine: "postgres", row: "interval", types: ["interval"] },
	{ engine: "postgres", row: "bytea", types: ["bytea"] },
	{
		engine: "postgres",
		row: "dates and timestamps with a year before 1 or after 9999, BC, infinity, -infinity",
		types: ["date", "timestamp", "timestamptz"],
		value: (c) => "error" in c.expected,
	},
	{
		engine: "postgres",
		row: "arrays, composite and range types, bit, varbit, geometric types, tsvector, any other type",
		types: ["array", ...POSTGRES_OTHER_TYPES],
	},
];

/** A case that only one of the two `mysql` servers runs starts with one of these (README.md). */
const ONLY = { mysql: "MySQL 8.4 only: ", mariadb: "MariaDB 11.4 only: " };

/**
 * Error cases whose query the server runs without an error: the connector or its driver refuses
 * them (a result rule, a type or value it can't read, or a second statement, which mysql2, mysqli
 * and the extended protocol refuse but the command-line clients send). `--servers` expects these
 * to run; every other error case must fail on the server with a message that includes
 * `messageIncludes`.
 */
const SERVER_RUNS = new Set([
	"mysql: a column without a name",
	"mysql: two columns with the same name",
	"mysql: a statement with no result set",
	"mysql: two statements",
	"mysql: CALL returns more than one result set",
	"mysql: GEOMETRY",
	"postgres: two columns with the same name",
	"postgres: two statements",
	"postgres: money",
	"postgres: money holding only NULL",
	"postgres: an array",
	"postgres: bit",
	"postgres: varbit",
	"postgres: point",
	"postgres: int4range",
	"postgres: tsvector",
	"postgres: float8 NaN",
	"postgres: float8 Infinity",
	"postgres: float4 -Infinity",
	"postgres: numeric NaN",
	"postgres: numeric Infinity",
	"postgres: date infinity",
	"postgres: date BC",
	"postgres: date after 9999",
	"postgres: timestamp -infinity",
	"postgres: timestamp after 9999",
	"postgres: timestamptz infinity",
	"postgres: a query that changes client_encoding",
]);

function fail(path, message) {
	console.error(`FAIL ${path}: ${message}`);
	process.exit(1);
}

function load(file) {
	const path = join(HERE, file);
	if (!existsSync(path)) fail(file, `${file} is missing`);
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch (e) {
		fail(file, `not JSON: ${e.message}`);
	}
}

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

function keys(path, value, allowed, required = allowed) {
	if (!isObject(value)) fail(path, "must be an object");
	for (const k of Object.keys(value)) {
		if (!allowed.includes(k)) fail(`${path}.${k}`, "unknown key");
	}
	for (const k of required) {
		if (!(k in value)) fail(`${path}.${k}`, "missing");
	}
}

function string(path, value, { min = 1, max = Number.POSITIVE_INFINITY } = {}) {
	if (typeof value !== "string") fail(path, "must be a string");
	if (value.length < min || value.length > max) {
		fail(path, `must be ${min} to ${max} characters`);
	}
}

function oneOf(path, value, allowed) {
	if (!allowed.includes(value)) fail(path, `must be one of ${allowed.join(", ")}`);
}

/**
 * The problem with `text` as compact JSON, or undefined: it must parse, have no whitespace outside
 * strings (so a line never breaks), and write every string as JSON.stringify writes it.
 */
function compactProblem(text) {
	try {
		JSON.parse(text);
	} catch {
		return "isn't JSON";
	}
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (ch === '"') {
			let j = i + 1;
			while (text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
			const token = text.slice(i, j + 1);
			if (JSON.stringify(JSON.parse(token)) !== token) {
				return `writes the string ${token} other than as JSON.stringify writes it`;
			}
			i = j;
		} else if (" \t\n\r".includes(ch)) {
			return "has whitespace outside its strings";
		}
	}
	return undefined;
}

function expectedError(path, expected, codes = ERROR_CODES) {
	keys(path, expected, ["error", "messageIncludes"]);
	oneOf(`${path}.error`, expected.error, codes);
	string(`${path}.messageIncludes`, expected.messageIncludes);
}

function checkValues(values) {
	if (!Array.isArray(values) || values.length === 0)
		fail("values.json", "must be a non-empty array");
	values.forEach((v, i) => {
		const path = `values.json[${i}]`;
		keys(
			path,
			v,
			["engine", "column", "text", "base64", "null", "expected"],
			["engine", "column", "expected"],
		);
		oneOf(`${path}.engine`, v.engine, ENGINES);
		keys(`${path}.column`, v.column, ["name", "type", "scale", "length"], ["name", "type"]);
		string(`${path}.column.name`, v.column.name);
		oneOf(`${path}.column.type`, v.column.type, TYPES[v.engine]);
		for (const k of ["scale", "length"]) {
			if (k in v.column && !(Number.isInteger(v.column[k]) && v.column[k] >= 0)) {
				fail(`${path}.column.${k}`, "must be a non-negative integer");
			}
		}
		if (v.engine === "mysql" && v.column.type === "bit") {
			const { length } = v.column;
			if (!(Number.isInteger(length) && length >= 1 && length <= 64)) {
				fail(`${path}.column.length`, "a bit column needs its length, 1 to 64");
			}
		}
		const inputs = ["text", "base64", "null"].filter((k) => k in v);
		if (inputs.length !== 1) fail(path, "needs exactly one of text, base64 and null");
		if (NULL_ONLY.includes(v.column.type) && !("null" in v)) {
			fail(path, `a ${v.column.type} column holds only NULLs`);
		}
		const bytes = v.engine === "mysql" && MYSQL_BYTES.includes(v.column.type);
		if ("null" in v && v.null !== true) fail(`${path}.null`, "must be true");
		if ("text" in v) {
			if (bytes) fail(`${path}.text`, `a ${v.column.type} value arrives as bytes: use base64`);
			string(`${path}.text`, v.text, { min: 0 });
		}
		if ("base64" in v) {
			string(`${path}.base64`, v.base64, { min: 0 });
			if (!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(v.base64)) {
				fail(`${path}.base64`, "must be base64 with padding");
			}
			// A type read as text takes base64 only for bytes that aren't UTF-8, which it refuses.
			if (!bytes && (isUtf8(Buffer.from(v.base64, "base64")) || !("error" in v.expected))) {
				fail(
					`${path}.base64`,
					`a ${v.column.type} value arrives as text: use text (base64 only for invalid UTF-8, an error)`,
				);
			}
			// With client_encoding UTF8, PostgreSQL refuses such bytes itself (a cases.json case).
			if (!bytes && v.engine === "postgres") {
				fail(`${path}.base64`, "PostgreSQL never sends text that isn't UTF-8 to a UTF8 client");
			}
		}
		const e = v.expected;
		if (isObject(e) && "json" in e) {
			keys(`${path}.expected`, e, ["json"]);
			string(`${path}.expected.json`, e.json);
			const problem = compactProblem(e.json);
			if (problem) fail(`${path}.expected.json`, problem);
			if ("null" in v && e.json !== "null") fail(`${path}.expected.json`, "a NULL is null");
		} else {
			expectedError(`${path}.expected`, e, ["QUERY_FAILED"]);
		}
	});

	for (const engine of ENGINES) {
		for (const type of TYPES[engine]) {
			const of = values.filter((v) => v.engine === engine && v.column.type === type);
			if (!NULL_ONLY.includes(type) && !of.some((v) => !("null" in v)))
				fail("values.json", `no ${engine} ${type} case with a value`);
			if (!of.some((v) => "null" in v)) fail("values.json", `no ${engine} ${type} case with null`);
		}
	}
}

function checkRows(values, cases) {
	for (const row of ROWS) {
		const what = `${row.engine} row "${row.row}"`;
		if (row.inCases) {
			if (!cases.some((c) => c.engine === row.engine && c.name === row.inCases)) {
				fail("cases.json", `${what} needs the case "${row.inCases}"`);
			}
			continue;
		}
		const of = values.filter(
			(v) =>
				v.engine === row.engine &&
				row.types.includes(v.column.type) &&
				(row.column === undefined || row.column(v.column)),
		);
		const withValue = of.filter((v) => !("null" in v) && (row.value === undefined || row.value(v)));
		if (!row.nullOnly && withValue.length === 0)
			fail("values.json", `${what} has no case with a value`);
		if (!of.some((v) => "null" in v)) fail("values.json", `${what} has no case with null`);
	}
}

function checkCases(cases) {
	if (!Array.isArray(cases) || cases.length === 0) fail("cases.json", "must be a non-empty array");
	const names = new Set();
	cases.forEach((c, i) => {
		const path = `cases.json[${i}]`;
		keys(
			path,
			c,
			["engine", "name", "database", "query", "expected"],
			["engine", "name", "query", "expected"],
		);
		oneOf(`${path}.engine`, c.engine, ENGINES);
		if ("database" in c) {
			if (!(c.engine in DATABASES)) fail(`${path}.database`, `no ${c.engine} case names one`);
			oneOf(`${path}.database`, c.database, DATABASES[c.engine]);
		}
		string(`${path}.name`, c.name);
		if (names.has(c.name)) fail(`${path}.name`, `"${c.name}" is used twice`);
		names.add(c.name);
		if (Object.values(ONLY).some((p) => c.name.startsWith(p)) && c.engine !== "mysql") {
			fail(`${path}.name`, "only a mysql case can be for one server");
		}
		string(`${path}.query`, c.query, { max: 65536 });
		const e = c.expected;
		if (isObject(e) && "jsonl" in e) {
			keys(`${path}.expected`, e, ["jsonl"]);
			string(`${path}.expected.jsonl`, e.jsonl, { min: 0 });
			if (e.jsonl !== "" && !e.jsonl.endsWith("\n")) {
				fail(`${path}.expected.jsonl`, "every line ends with \\n, the last one too");
			}
			e.jsonl
				.split("\n")
				.slice(0, -1)
				.forEach((line, n) => {
					const problem = compactProblem(line);
					if (problem) fail(`${path}.expected.jsonl line ${n + 1}`, problem);
					if (!line.startsWith("{"))
						fail(`${path}.expected.jsonl line ${n + 1}`, "must be an object");
				});
			if (SERVER_RUNS.has(c.name))
				fail(`${path}.name`, "is listed in SERVER_RUNS but isn't an error");
		} else {
			expectedError(`${path}.expected`, e);
		}
	});
	for (const name of SERVER_RUNS) {
		if (!names.has(name)) fail("check.mjs SERVER_RUNS", `names no case: "${name}"`);
	}
}

function checkWatermark(scenarios) {
	if (!Array.isArray(scenarios) || scenarios.length === 0) {
		fail("watermark.json", "must be a non-empty array");
	}
	const names = new Set();
	scenarios.forEach((s, i) => {
		const path = `watermark.json[${i}]`;
		keys(path, s, ["name", "watermark", "type", "query", "steps"]);
		string(`${path}.name`, s.name);
		if (names.has(s.name)) fail(`${path}.name`, `"${s.name}" is used twice`);
		names.add(s.name);
		string(`${path}.watermark`, s.watermark, { max: 128 });
		// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
		if (/[\u0000-\u001f\u007f]/.test(s.watermark))
			fail(`${path}.watermark`, "has a control character");
		// The engines are the query's keys: all three, or those the scenario's types exist on.
		if (!isObject(s.query)) fail(`${path}.query`, "must be an object");
		const engines = WATERMARK_ENGINES.filter((k) => k in s.query);
		if (engines.length === 0) fail(`${path}.query`, "names no engine");
		const sql = (at, value) => {
			keys(at, value, engines);
			for (const k of engines) string(`${at}.${k}`, value[k]);
		};
		sql(`${path}.query`, s.query);
		keys(`${path}.type`, s.type, engines);
		for (const k of engines) oneOf(`${path}.type.${k}`, s.type[k], WATERMARK_TYPES[k]);
		const refused = engines.filter((k) => REFUSED.includes(s.type[k]));
		if (refused.length > 0 && refused.length < engines.length)
			fail(`${path}.type`, "refused on some engines and not others: split the scenario");
		if (!Array.isArray(s.steps) || s.steps.length === 0)
			fail(`${path}.steps`, "must be a non-empty array");
		s.steps.forEach((step, n) => {
			const at = `${path}.steps[${n}]`;
			keys(at, step, ["sql", "force", "wait", "expect"], ["sql", "expect"]);
			if ("wait" in step && !(typeof step.wait === "number" && step.wait > 0 && step.wait <= 10))
				fail(`${at}.wait`, "must be a number of seconds, above 0 and at most 10");
			if (step.sql !== null) sql(`${at}.sql`, step.sql);
			if ("force" in step && step.force !== true) fail(`${at}.force`, "must be true when present");
			if (refused.length > 0) {
				if (JSON.stringify(step.expect) !== JSON.stringify(REFUSAL))
					fail(
						`${at}.expect`,
						`a ${s.type[refused[0]]} watermark is refused: ${JSON.stringify(REFUSAL)}`,
					);
				return;
			}
			oneOf(`${at}.expect`, step.expect, ["changed", "unchanged", "same-bytes"]);
			if (step.force && step.expect === "unchanged")
				fail(at, "a forced fetch never skips the query");
		});
		if (refused.length > 0) return;
		if (s.steps[0].expect !== "changed")
			fail(`${path}.steps[0]`, "a first fetch has no last fetch: changed");
		// The clock rule (connectors.md §4): a fetch skips only once a fetch that ran the query started
		// at least a tick after its check result was first seen, the longest tick of the scenario's
		// types. Fetches take no time here; the replay on the servers uses their clocks. A changed
		// step, a forced one, or a statement whose fetch runs the query may change the check result,
		// so they start the wait again.
		const tick = Math.max(...engines.map((k) => tickOf(s.type[k])));
		let now = 0;
		let seen = 0;
		let settled = false;
		s.steps.forEach((step, n) => {
			now += step.wait ?? 0;
			if (step.expect === "unchanged") {
				if (!settled)
					fail(`${path}.steps[${n}]`, "can't skip: no fetch ran the query a tick after the change");
				return;
			}
			if (n === 0 || step.force || step.expect === "changed" || step.sql !== null) {
				seen = now;
				settled = false;
			} else if (now - seen >= tick) settled = true;
		});
		// A scenario whose tick the waits can pass needs a skip; every one needs a run with the same bytes.
		const expects = tick === 1 ? ["unchanged", "same-bytes"] : ["same-bytes"];
		for (const expect of expects) {
			if (!s.steps.some((step) => step.expect === expect))
				fail(`${path}.steps`, `no ${expect} step`);
		}
	});
	// The tick's cases: a date, a smalldatetime, and each refused type.
	const types = scenarios.flatMap((s) => Object.entries(s.type ?? {}));
	for (const [engine, type] of [
		["mysql", "date"],
		["postgres", "date"],
		["sqlserver", "date"],
		["sqlserver", "smalldatetime"],
		["mysql", "time"],
		["postgres", "time"],
		["sqlserver", "time"],
		["postgres", "timetz"],
		["mysql", "year"],
	]) {
		if (!types.some(([e, t]) => e === engine && t === type))
			fail("watermark.json", `no ${engine} scenario with a ${type} watermark`);
	}
}

/** A clock reading, ISO 8601 UTC with up to seven fractional digits, in microseconds: rounded up or down. */
function micros(text, up) {
	const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,7}))?Z$/.exec(text);
	const ms = m ? Date.parse(`${m[1]}Z`) : Number.NaN;
	if (Number.isNaN(ms)) return undefined;
	const digits = (m[2] ?? "").padEnd(7, "0");
	return ms * 1000 + Number(digits.slice(0, 6)) + (up && digits[6] !== "0" ? 1 : 0);
}

/** Microseconds since the epoch as `seenAt` and `queriedAt` are stored: six fractional digits. */
function iso(us) {
	const ms = Math.floor(us / 1000);
	return `${new Date(ms).toISOString().slice(0, 23)}${String(us - ms * 1000).padStart(3, "0")}Z`;
}

/**
 * The decision of connectors.md §4 for one fetch with a watermark: the refusal, `{ skip: true }`,
 * or `{ skip: false, state }` with the state the fetch stores.
 */
function decide({ type, previous, check, force }) {
	if (REFUSED.includes(type)) return REFUSAL;
	const same =
		previous !== null &&
		!force &&
		previous.configHash === check.configHash &&
		previous.rows === check.rows &&
		previous.watermark === check.watermark;
	if (same && micros(previous.queriedAt) >= micros(previous.seenAt) + tickOf(type) * 1e6) {
		return { skip: true };
	}
	const state = { configHash: check.configHash, rows: check.rows };
	if (check.watermark !== undefined) state.watermark = check.watermark;
	state.seenAt = same ? previous.seenAt : iso(micros(check.after, true));
	state.queriedAt = iso(micros(check.before, false));
	return { skip: false, state };
}

function checkClock(clockCases) {
	if (!Array.isArray(clockCases) || clockCases.length === 0)
		fail("clock.json", "must be a non-empty array");
	const names = new Set();
	const stored = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
	const common = (at, v) => {
		if (!/^[0-9a-f]{64}$/.test(v.configHash))
			fail(`${at}.configHash`, "must be 64 lowercase hex digits");
		if (!(Number.isInteger(v.rows) && v.rows >= 0))
			fail(`${at}.rows`, "must be a non-negative integer");
		if ("watermark" in v) string(`${at}.watermark`, v.watermark);
		if (v.rows === 0 && "watermark" in v) fail(`${at}.watermark`, "no rows have no maximum");
	};
	const state = (at, v) => {
		keys(
			at,
			v,
			["configHash", "rows", "watermark", "seenAt", "queriedAt"],
			["configHash", "rows", "seenAt", "queriedAt"],
		);
		common(at, v);
		for (const k of ["seenAt", "queriedAt"]) {
			if (!stored.test(v[k]) || micros(v[k]) === undefined)
				fail(`${at}.${k}`, "must be ISO 8601 in UTC with six fractional digits");
		}
	};
	clockCases.forEach((c, i) => {
		const path = `clock.json[${i}]`;
		keys(
			path,
			c,
			["name", "engine", "type", "previous", "check", "force", "expected"],
			["name", "engine", "type", "previous", "check", "expected"],
		);
		string(`${path}.name`, c.name);
		if (names.has(c.name)) fail(`${path}.name`, `"${c.name}" is used twice`);
		names.add(c.name);
		oneOf(`${path}.engine`, c.engine, WATERMARK_ENGINES);
		oneOf(`${path}.type`, c.type, WATERMARK_TYPES[c.engine]);
		if (c.previous !== null) state(`${path}.previous`, c.previous);
		keys(
			`${path}.check`,
			c.check,
			["configHash", "rows", "watermark", "before", "after"],
			["configHash", "rows", "before", "after"],
		);
		common(`${path}.check`, c.check);
		const digits = c.engine === "sqlserver" ? 7 : 6;
		for (const k of ["before", "after"]) {
			const re = new RegExp(`^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{${digits}}Z$`);
			if (!re.test(c.check[k]) || micros(c.check[k]) === undefined)
				fail(
					`${path}.check.${k}`,
					`must be ISO 8601 in UTC with ${digits} fractional digits, as the server gives it`,
				);
		}
		if ("force" in c && c.force !== true) fail(`${path}.force`, "must be true when present");
		const e = c.expected;
		if (isObject(e) && "error" in e) expectedError(`${path}.expected`, e, ["QUERY_FAILED"]);
		else if (isObject(e) && e.skip === true) keys(`${path}.expected`, e, ["skip"]);
		else {
			keys(`${path}.expected`, e, ["skip", "state"]);
			if (e.skip !== false) fail(`${path}.expected.skip`, "must be true or false");
			state(`${path}.expected.state`, e.state);
		}
		const got = decide({
			type: c.type,
			previous: c.previous,
			check: c.check,
			force: c.force === true,
		});
		if (JSON.stringify(got) !== JSON.stringify(e))
			fail(`${path}.expected`, `connectors.md §4 decides ${JSON.stringify(got)}`);
	});
	// The boundaries a timing-based replay can't pin.
	const has = (what, test) => {
		if (!clockCases.some(test)) fail("clock.json", `no case for ${what}`);
	};
	const gap = (c) => c.previous && micros(c.previous.queriedAt) - micros(c.previous.seenAt);
	for (const type of ["datetime", "smalldatetime", "date"]) {
		const tick = tickOf(type) * 1e6;
		has(
			`${type} at exactly a tick`,
			(c) => c.type === type && gap(c) === tick && c.expected.skip === true,
		);
	}
	has(
		"a microsecond short of a tick",
		(c) => gap(c) === tickOf(c.type) * 1e6 - 1 && c.expected.skip === false,
	);
	has(
		"SQL Server's seventh digit rounded",
		(c) =>
			c.engine === "sqlserver" && /[1-9]Z$/.test(c.check.after) && /[1-9]Z$/.test(c.check.before),
	);
	has("a changed configHash", (c) => c.previous && c.previous.configHash !== c.check.configHash);
	has("a forced fetch", (c) => c.force === true);
	for (const type of REFUSED)
		has(`a refused ${type}`, (c) => c.type === type && "error" in c.expected);
}

const values = load("values.json");
const cases = load("cases.json");
const watermark = load("watermark.json");
const clockCases = load("clock.json");
checkValues(values);
checkCases(cases);
checkRows(values, cases);
checkWatermark(watermark);
checkClock(clockCases);

if (!process.argv.includes("--servers")) {
	console.log(
		`ok: ${values.length} values, ${cases.length} cases, ${watermark.length} watermark scenarios, ${clockCases.length} clock cases`,
	);
	process.exit(0);
}

// --servers: each case's query, run with the reader login in the session the connector sets up
// (connectors.md §3.2), through the server's command-line client. The client prints the server's
// text rather than JSON, so this checks that each query runs or fails as expected, and that a
// jsonl case has as many lines as the query has rows; the platforms' tests check the bytes.

const COMPOSE = join(HERE, "compose.yaml");

const SERVERS = [
	{ service: "mysql", engine: "mysql", client: "mysql", skip: ONLY.mariadb },
	{ service: "mariadb", engine: "mysql", client: "mariadb", skip: ONLY.mysql },
	{ service: "postgres", engine: "postgres" },
];

function mysqlScript(query) {
	return [
		"SET NAMES utf8mb4;",
		"SET SESSION time_zone = '+00:00';",
		"SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ;",
		"START TRANSACTION READ ONLY, WITH CONSISTENT SNAPSHOT;",
		query,
		";",
		"ROLLBACK;",
	].join("\n");
}

function postgresScript(query) {
	return [
		"BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY;",
		"SET LOCAL client_encoding = 'UTF8';",
		"SET LOCAL TimeZone = 'UTC';",
		"SET LOCAL DateStyle = 'ISO, YMD';",
		"SET LOCAL IntervalStyle = 'iso_8601';",
		"SET LOCAL bytea_output = 'hex';",
		"SET LOCAL extra_float_digits = 1;",
		"DECLARE flux_rows NO SCROLL CURSOR FOR",
		query,
		";",
		"FETCH ALL FROM flux_rows;",
		"ROLLBACK;",
	].join("\n");
}

/** Made-up logins of the seeds: the reader, and the admin that writes the watermark scenarios. */
const LOGINS = {
	reader: {
		mysql: ["flux_reader", "flux-reader-pass"],
		postgres: ["flux_reader", "flux-reader-pass"],
	},
	admin: { mysql: ["root", "flux-root-pass"], postgres: ["postgres", "flux-root-pass"] },
};

/** Runs `sql` on `server` with `login`, in `database`: its exit status, stdout and stderr. */
function run(server, sql, login = "reader", database = "flux", extra = []) {
	const [user, password] = LOGINS[login][server.engine];
	const client =
		server.engine === "mysql"
			? [
					"-e",
					`MYSQL_PWD=${password}`,
					server.service,
					server.client,
					// The client starts in latin1, so the session's own SET NAMES is what makes it UTF-8.
					"--default-character-set=latin1",
					"--protocol=TCP",
					"-h",
					"127.0.0.1",
					"-u",
					user,
					"--batch",
					"--skip-column-names",
					...extra,
					database,
				]
			: [
					"-e",
					`PGPASSWORD=${password}`,
					// As a libpq whose environment names another encoding: the session must set UTF8.
					"-e",
					"PGCLIENTENCODING=LATIN1",
					server.service,
					"psql",
					"-X",
					"-q",
					"-A",
					"-t",
					"-v",
					"ON_ERROR_STOP=1",
					"-h",
					"127.0.0.1",
					"-U",
					user,
					"-d",
					database,
				];
	const r = spawnSync("docker", ["compose", "-f", COMPOSE, "exec", "-T", ...client], {
		input: sql,
		encoding: "utf8",
	});
	if (r.error) fail(server.service, `docker didn't run: ${r.error.message}`);
	return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/**
 * The watermark check of connectors.md §4, with the name quoted the engine's way. Its first two
 * columns are the count and the maximum; then MySQL's clock after the snapshot, or PostgreSQL's
 * transaction start and clock.
 */
function watermarkCheck(engine, query, name) {
	return engine === "mysql"
		? `SELECT COUNT(*), MAX(\`${name.replaceAll("`", "``")}\`), UTC_TIMESTAMP(6) FROM (\n${query}\n) AS flux_watermark`
		: `SELECT count(*), max("${name.replaceAll('"', '""')}"), now(), clock_timestamp() FROM (\n${query}\n) AS flux_watermark`;
}

/** A server's clock text, UTC (`2026-03-01 09:00:05.000310`, PostgreSQL with `+00`), as ISO 8601. */
function clock(text) {
	const iso = `${text.trim().replace(" ", "T").replace(/\+00$/, "")}Z`;
	if (micros(iso) === undefined) fail("check.mjs", `can't read the server's clock: "${text}"`);
	return iso;
}

/** MySQL result metadata types (the client's names) as section 3.2's canonical names. */
const MYSQL_META = {
	TINY: "tinyint",
	SHORT: "smallint",
	INT24: "mediumint",
	LONG: "int",
	LONGLONG: "bigint",
	YEAR: "year",
	NEWDECIMAL: "decimal",
	FLOAT: "float",
	DOUBLE: "double",
	DATE: "date",
	DATETIME: "datetime",
	TIMESTAMP: "timestamp",
	TIME: "time",
	JSON: "json",
	BIT: "bit",
};

/** PostgreSQL's format_type names (what \gdesc prints) as `pg_type.typname`, without a type modifier. */
const POSTGRES_META = {
	smallint: "int2",
	integer: "int4",
	bigint: "int8",
	real: "float4",
	"double precision": "float8",
	boolean: "bool",
	"character varying": "varchar",
	character: "bpchar",
	"time without time zone": "time",
	"time with time zone": "timetz",
	"timestamp without time zone": "timestamp",
	"timestamp with time zone": "timestamptz",
};

/**
 * The canonical type of the check's maximum on `server`, from the result's metadata as connectors.md
 * §4 takes it: MySQL's column type information, PostgreSQL's \gdesc.
 */
function maximumType(server, check) {
	const path = `${server.service}: the type of "${check.slice(0, 60)}…"`;
	if (server.engine === "mysql") {
		const r = run(server, `${check};`, "admin", "flux", ["--table", "--column-type-info"]);
		if (r.status !== 0) fail(path, `failed: ${r.stdout}${r.stderr}`.trim());
		const field = r.stdout.split(/^Field +\d+:/m)[2] ?? "";
		const type = /^Type: +(\w+)/m.exec(field)?.[1];
		const flags = /^Flags: *(.*)$/m.exec(field)?.[1] ?? "";
		const binary = /^Collation: .*\(63\)/m.test(field);
		const strings = { VAR_STRING: "varchar", STRING: "char", BLOB: "text" };
		if (type in strings) {
			return binary
				? { varchar: "varbinary", char: "binary", text: "blob" }[strings[type]]
				: strings[type];
		}
		const name = MYSQL_META[type];
		if (!name) fail(path, `no canonical name for the metadata type ${type}`);
		const integer = ["tinyint", "smallint", "mediumint", "int", "bigint"].includes(name);
		return integer && /\bUNSIGNED\b/.test(flags) ? `${name} unsigned` : name;
	}
	const r = run(server, `${check} \\gdesc\n`, "admin");
	if (r.status !== 0) fail(path, `failed: ${r.stdout}${r.stderr}`.trim());
	const shown = r.stdout
		.trim()
		.split("\n")[1]
		?.split("|")[1]
		?.replace(/\(\d+(,\d+)?\)/, "");
	return POSTGRES_META[shown] ?? shown;
}

/**
 * Replays a watermark scenario in one admin transaction, rolled back at the end: after each step's
 * statement and wait, the check and the query, with the server's clock read before and after the
 * check. Then decides each fetch with connectors.md §4's rule (`decide`), from the servers' text,
 * and the maximum's type the server reports: a skip is unchanged; otherwise the query's output
 * equal to the last fetch's is same-bytes, else changed; a refused type fails every fetch. One
 * transaction can't take a snapshot per fetch, so `before` is a clock read just before the check,
 * as the connector's is before its rows are fixed; PostgreSQL's now() is the transaction's start
 * here, so the replay reads clock_timestamp() instead.
 */
function replay(server, scenario) {
	const marker = "flux-step";
	const mysql = server.engine === "mysql";
	const query = scenario.query[server.engine];
	const path = `${server.service}: watermark.json "${scenario.name}"`;
	const check = watermarkCheck(server.engine, query, scenario.watermark);
	const type = maximumType(server, check);
	if (type !== scenario.type[server.engine])
		fail(
			`${path}.type`,
			`the server's maximum is ${type}, the scenario says ${scenario.type[server.engine]}`,
		);
	const lines = [mysql ? "SET SESSION time_zone = '+00:00';" : "SET TimeZone = 'UTC';", "BEGIN;"];
	for (const step of scenario.steps) {
		if (step.sql) lines.push(`${step.sql[server.engine]};`);
		if (step.wait) {
			lines.push(
				mysql ? `DO SLEEP(${step.wait});` : `DO $$ BEGIN PERFORM pg_sleep(${step.wait}); END $$;`,
			);
		}
		lines.push(`SELECT '${marker}';`);
		lines.push(mysql ? "SELECT UTC_TIMESTAMP(6);" : "SELECT clock_timestamp();");
		lines.push(`${check};`);
		lines.push(`${query}\n;`);
	}
	lines.push("ROLLBACK;");
	const { status, stdout, stderr } = run(server, lines.join("\n"), "admin");
	if (status !== 0) fail(path, `failed: ${stdout}${stderr}`.trim());
	const fetches = stdout.split(`${marker}\n`).slice(1);
	let previous = null;
	let lastBytes;
	scenario.steps.forEach((step, n) => {
		const [beforeText, checkLine, ...rows] = fetches[n].split("\n");
		const fields = checkLine.split(mysql ? "\t" : "|");
		const bytes = rows.join("\n");
		const result = decide({
			type,
			previous,
			// The configuration doesn't change within a scenario; a NULL maximum is the client's text for it.
			check: {
				configHash: "0".repeat(64),
				rows: Number(fields[0]),
				watermark: fields[1],
				before: clock(beforeText),
				after: clock(fields.at(-1)),
			},
			force: step.force === true,
		});
		let outcome;
		if ("error" in result) outcome = result;
		else if (result.skip) outcome = "unchanged";
		else {
			outcome = previous && bytes === lastBytes ? "same-bytes" : "changed";
			previous = result.state;
			lastBytes = bytes;
		}
		if (JSON.stringify(outcome) !== JSON.stringify(step.expect))
			fail(
				`${path} steps[${n}]`,
				`is ${JSON.stringify(outcome)}, expected ${JSON.stringify(step.expect)}`,
			);
	});
}

let replayed = 0;
for (const server of SERVERS) {
	for (const scenario of watermark) {
		if (!(server.engine in scenario.query)) continue;
		replay(server, scenario);
		replayed++;
	}
}
console.log(`ok: ${SERVERS.length} servers, ${replayed} watermark replays as expected`);

let ran = 0;
for (const server of SERVERS) {
	for (const c of cases) {
		if (c.engine !== server.engine || (server.skip && c.name.startsWith(server.skip))) continue;
		const path = `${server.service}: cases.json "${c.name}"`;
		const script = server.engine === "mysql" ? mysqlScript(c.query) : postgresScript(c.query);
		const count = `SELECT COUNT(*) FROM (\n${c.query}\n) AS flux_count;`;
		const serverFails = "error" in c.expected && !SERVER_RUNS.has(c.name);
		const jsonl = "jsonl" in c.expected;
		const { status, stdout, stderr } = run(
			server,
			jsonl ? `${script}\n${count}\n` : script,
			"reader",
			c.database,
		);
		const out = `${stdout}${stderr}`;
		if (serverFails) {
			if (status === 0) fail(path, "ran, but the server should refuse it");
			if (!out.includes(c.expected.messageIncludes)) {
				fail(
					path,
					`the server's message doesn't include "${c.expected.messageIncludes}": ${out.trim()}`,
				);
			}
		} else {
			if (status !== 0) fail(path, `failed: ${out.trim()}`);
			if (jsonl) {
				const rows = Number(stdout.trim().split("\n").at(-1));
				const lines = c.expected.jsonl.split("\n").length - 1;
				if (rows !== lines) fail(path, `the query has ${rows} rows, expected.jsonl ${lines} lines`);
			}
		}
		ran++;
	}
}
console.log(`ok: ${SERVERS.length} servers, ${ran} cases ran as expected`);
