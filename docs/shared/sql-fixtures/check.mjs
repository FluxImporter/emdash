// Checks the hand-written SQL fixtures (README.md in this directory). From the repository root:
//
//   node docs/shared/sql-fixtures/check.mjs            # the four JSON files' shapes and coverage
//   node docs/shared/sql-fixtures/check.mjs --servers  # also runs every case on the Docker servers
//
//   node docs/shared/sql-fixtures/check.mjs --servers --oracledb <path to the oracledb package>
//
// It exits 1 on the first problem, naming its path. `--servers` needs the servers of compose.yaml
// running (README.md, "Checking the fixtures"). Oracle has no command-line client here that shows a
// connector's bytes, so its cases run through node-oracledb Thin, which this repository doesn't
// depend on: `--oracledb` names an installed copy, and without it they are skipped, loudly.
import { isUtf8 } from "node:buffer";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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

const ENGINES = ["mysql", "postgres", "oracle"];

/**
 * The databases a case can name (`database`, default `flux`), by engine: `drupal7` is the Drupal 7
 * recipe's, `flux_ascii` PostgreSQL's SQL_ASCII one.
 */
const DATABASES = { mysql: ["drupal7"], postgres: ["flux_ascii"] };

/** The engines a watermark scenario or a clock case can be for. */
const WATERMARK_ENGINES = ["mysql", "postgres", "sqlserver", "oracle"];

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

/** Oracle canonical type names (connectors.md §3.2): node-oracledb's `dbTypeName`, lower-cased. */
const ORACLE_TYPES = [
	"number",
	"binary_float",
	"binary_double",
	"varchar2",
	"nvarchar2",
	"char",
	"nchar",
	"clob",
	"nclob",
	"long",
	"date",
	"timestamp",
	"timestamp with time zone",
	"timestamp with local time zone",
	"raw",
	"long raw",
	"blob",
	"rowid",
	"urowid",
	"boolean",
];

/** Oracle types the fixtures use as examples of "any other type". */
const ORACLE_OTHER_TYPES = [
	"interval day to second",
	"interval year to month",
	"json",
	"sys.xmltype",
	"vector",
];

/** Oracle types whose values arrive as bytes (`base64` in values.json). */
const ORACLE_BYTES = ["raw", "long raw", "blob"];

const TYPES = {
	mysql: MYSQL_TYPES,
	postgres: [...POSTGRES_TYPES, ...POSTGRES_OTHER_TYPES],
	oracle: [...ORACLE_TYPES, ...ORACLE_OTHER_TYPES],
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
	{ engine: "oracle", row: "NULL (any type)", types: TYPES.oracle },
	{
		engine: "oracle",
		row: "NUMBER with scale 0 and precision 1 to 18",
		types: ["number"],
		column: (c) => c.scale === 0 && c.precision >= 1 && c.precision <= 18,
	},
	{
		engine: "oracle",
		row: "any other NUMBER",
		types: ["number"],
		column: (c) => !(c.scale === 0 && c.precision >= 1 && c.precision <= 18),
	},
	{ engine: "oracle", row: "BINARY_FLOAT, BINARY_DOUBLE", types: ["binary_float", "binary_double"] },
	{
		engine: "oracle",
		row: "VARCHAR2, NVARCHAR2, CHAR, NCHAR, CLOB, NCLOB, LONG",
		types: ["varchar2", "nvarchar2", "char", "nchar", "clob", "nclob", "long"],
	},
	{ engine: "oracle", row: "DATE", types: ["date"] },
	{ engine: "oracle", row: "TIMESTAMP", types: ["timestamp"] },
	{
		engine: "oracle",
		row: "TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH LOCAL TIME ZONE",
		types: ["timestamp with time zone", "timestamp with local time zone"],
	},
	{ engine: "oracle", row: "RAW, BLOB, LONG RAW", types: ORACLE_BYTES },
	{ engine: "oracle", row: "ROWID, UROWID", types: ["rowid", "urowid"] },
	{ engine: "oracle", row: "BOOLEAN (23ai)", types: ["boolean"] },
	{ engine: "oracle", row: "any other type", types: ORACLE_OTHER_TYPES },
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
		keys(
			`${path}.column`,
			v.column,
			["name", "type", "precision", "scale", "length"],
			["name", "type"],
		);
		string(`${path}.column.name`, v.column.name);
		oneOf(`${path}.column.type`, v.column.type, TYPES[v.engine]);
		// An Oracle NUMBER's precision and scale are node-oracledb's: a scale can be negative (-127 is
		// none).
		const oracle = v.engine === "oracle";
		if ("precision" in v.column && !oracle) fail(`${path}.column.precision`, "only an oracle column");
		for (const k of ["precision", "scale", "length"]) {
			const least = oracle && k === "scale" ? -127 : 0;
			if (k in v.column && !(Number.isInteger(v.column[k]) && v.column[k] >= least)) {
				fail(`${path}.column.${k}`, `must be an integer of at least ${least}`);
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
		const bytes =
			(v.engine === "mysql" && MYSQL_BYTES.includes(v.column.type)) ||
			(oracle && ORACLE_BYTES.includes(v.column.type));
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
		if (oracle) checkOracleValue(path, v);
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
			["engine", "name", "database", "connect", "query", "expected"],
			["engine", "name", "query", "expected"],
		);
		oneOf(`${path}.engine`, c.engine, ENGINES);
		if ("database" in c) {
			if (!(c.engine in DATABASES)) fail(`${path}.database`, `no ${c.engine} case names one`);
			oneOf(`${path}.database`, c.database, DATABASES[c.engine]);
		}
		if ("connect" in c) {
			if (c.engine !== "oracle") fail(`${path}.connect`, "only an oracle case has one");
			keys(
				`${path}.connect`,
				c.connect,
				["encrypt", "listener", "password", "untrusted", "nativeEncryption"],
				[],
			);
			for (const k of ["encrypt", "untrusted", "nativeEncryption"]) {
				if (k in c.connect && c.connect[k] !== true) fail(`${path}.connect.${k}`, "must be true");
			}
			if ("listener" in c.connect) oneOf(`${path}.connect.listener`, c.connect.listener, ["tcp"]);
			if ("password" in c.connect) string(`${path}.connect.password`, c.connect.password);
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
		["oracle", "date"],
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

// Oracle: the connector's session, reading and writing rules (connectors.md §2.26, §3.2 and §4),
// written out so that `--oracledb` can produce each case's bytes from the server.

/** A failure the connector reports: its code and message. */
class Refusal extends Error {
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

const refuse = (message) => new Refusal("QUERY_FAILED", message);

/** The server's clock in UTC, as text: a `Date` would be built in the process's time zone. */
const ORACLE_CLOCK = `TO_CHAR(SYS_EXTRACT_UTC(SYSTIMESTAMP), 'YYYY-MM-DD"T"HH24:MI:SS.FF6"Z"', 'NLS_CALENDAR=GREGORIAN')`;

/**
 * A DATE, TIMESTAMP or zoned timestamp as ISO 8601 to milliseconds. node-oracledb builds a zoneless
 * value's `Date` from its wall-clock fields as local time, so those are read back with the local
 * getters; a zoned one is an instant, read in UTC.
 */
function oracleTime(column, date, zoned) {
	const get = (part) => date[`get${zoned ? "UTC" : ""}${part}`]();
	const year = get("FullYear");
	if (year < 1 || year > 9999) {
		throw refuse(`Column ${column} has a year outside 1 to 9999: use a CASE in the query.`);
	}
	const two = (n) => String(n).padStart(2, "0");
	const text = `${String(year).padStart(4, "0")}-${two(get("Month") + 1)}-${two(get("Date"))}T${two(get("Hours"))}:${two(get("Minutes"))}:${two(get("Seconds"))}.${String(get("Milliseconds")).padStart(3, "0")}`;
	return zoned ? `${text}Z` : text;
}

/** The column's canonical type, or the refusal of a type the connector can't read. */
function oracleType(column) {
	if (!ORACLE_TYPES.includes(column.type)) {
		throw refuse(
			`Column ${column.name} has the type ${column.type}: CAST or TO_CHAR it in the query.`,
		);
	}
	return column.type;
}

/** One value, as node-oracledb hands it over (a NUMBER as its string), as its JSON text. */
function oracleJson(column, value) {
	const type = oracleType(column);
	if (value === null) return "null";
	if (type === "number") {
		const integer = column.scale === 0 && column.precision >= 1 && column.precision <= 18;
		return integer && Number.isSafeInteger(Number(value)) ? value : JSON.stringify(value);
	}
	if (type === "binary_float" || type === "binary_double") {
		if (!Number.isFinite(value)) {
			throw refuse(`Column ${column.name} holds ${value}, which JSON can't write.`);
		}
		return JSON.stringify(value);
	}
	if (type === "date" || type === "timestamp") {
		return JSON.stringify(oracleTime(column.name, value, false));
	}
	if (type.startsWith("timestamp with")) {
		return JSON.stringify(oracleTime(column.name, value, true));
	}
	if (ORACLE_BYTES.includes(type)) return JSON.stringify(value.toString("base64"));
	return JSON.stringify(value);
}

/** values.json's form of a value as the value node-oracledb would hand over. */
function oracleDriverValue(path, v) {
	if ("null" in v) return null;
	if ("base64" in v) return Buffer.from(v.base64, "base64");
	const { type } = v.column;
	if (type === "binary_float" || type === "binary_double") return Number(v.text);
	if (type === "boolean") return v.text === "true";
	if (type !== "date" && !type.startsWith("timestamp")) return v.text;
	const m = /^(-?\d+)-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)\.(\d{3})(Z?)$/.exec(v.text);
	const zoned = type.startsWith("timestamp with");
	if (!m || (m[8] === "Z") !== zoned) fail(`${path}.text`, "not the driver's date and time");
	const [year, month, day, hour, minute, second, ms] = m.slice(1, 8).map(Number);
	const date = new Date(0);
	if (zoned) {
		date.setUTCFullYear(year, month - 1, day);
		date.setUTCHours(hour, minute, second, ms);
	} else {
		date.setFullYear(year, month - 1, day);
		date.setHours(hour, minute, second, ms);
	}
	return date;
}

/** A values.json case against the rules above. */
function checkOracleValue(path, v) {
	let got;
	try {
		got = { json: oracleJson(v.column, oracleDriverValue(path, v)) };
	} catch (e) {
		if (!(e instanceof Refusal)) throw e;
		got = { error: e.code, message: e.message };
	}
	const want = v.expected;
	const same =
		"json" in want
			? got.json === want.json
			: got.error === want.error && got.message.includes(want.messageIncludes);
	if (!same) fail(`${path}.expected`, `connectors.md §3.2 gives ${JSON.stringify(got)}`);
}

const TLS_HINT =
	"Oracle serves TLS on its own listener (often port 2484): check the port, or turn encryption off if the server has no TLS listener.";
const NATIVE_HINT =
	"This server requires Oracle native network encryption, which Flux Importer doesn't support: connect over TCPS (encrypt on)";

/** A failed connect as the connector reports it. */
function connectRefusal(error, encrypt) {
	const message = error.message;
	if (error.errorNum === 1017) return new Refusal("AUTH_FAILED", message);
	if (error.code === "NJS-533") return new Refusal("CONNECT_FAILED", `${NATIVE_HINT}. ${message}`);
	// Refused, timed out, or closed before the TLS handshake ended; not a refused certificate.
	const unreached =
		error.code === "NJS-503" ||
		error.code === "NJS-510" ||
		(error.code === "NJS-506" && !/certificate|altnames/i.test(message));
	const code = error.code === "NJS-510" ? "TIMEOUT" : "CONNECT_FAILED";
	return new Refusal(code, encrypt && unreached ? `${message} ${TLS_HINT}` : message);
}

/**
 * One fetch of a source: the session, the watermark check when `watermark` is set, and the query.
 * `previous` is the last fetch's `{ state, jsonl }`; `hooks` let the live checks write between two
 * statements. Returns `{ skip: true }`, or `{ skip: false, state, jsonl }`.
 */
async function oracleFetch(oracle, connect, source, previous = null, force = false, hooks = {}) {
	const { oracledb } = oracle;
	const query = source.query;
	if (query.trimEnd().endsWith(";")) {
		throw new Refusal("BAD_CONFIG", "Remove the semicolon at the end of the query.");
	}
	const encrypt = connect.encrypt === true;
	const port = encrypt && connect.listener !== "tcp" ? oracle.tlsPort : oracle.port;
	let connection;
	try {
		connection = await oracledb.getConnection({
			user: "flux_reader",
			password: connect.password ?? "flux-reader-pass",
			connectString: `${encrypt ? "tcps" : "tcp"}://127.0.0.1:${port}/FREEPDB1`,
			connectTimeout: 15,
		});
	} catch (error) {
		throw connectRefusal(error, encrypt);
	}
	try {
		connection.callTimeout = 120_000;
		await connection.execute("ALTER SESSION SET TIME_ZONE = 'UTC'");
		const clockRow = await connection.execute(`SELECT ${ORACLE_CLOCK} FROM DUAL`);
		const before = clockRow.rows[0][0];
		await hooks.afterClock?.();
		// Accepted straight after the clock query: no COMMIT is needed between them.
		await connection.execute("SET TRANSACTION READ ONLY");
		await hooks.afterReadOnly?.();
		let state;
		if (source.watermark !== undefined) {
			const name = `"${source.watermark.replaceAll('"', '""')}"`;
			const check = await connection.execute(
				`SELECT COUNT(*), MAX(${name}), ${ORACLE_CLOCK}, RAWTOHEX(STANDARD_HASH(MAX(${name}), 'SHA256')) FROM (\n${query}\n) flux_watermark`,
			);
			const [rows, maximum, after, hash] = check.rows[0];
			const type = check.metaData[1].dbTypeName.toLowerCase();
			if (source.type !== undefined && type !== source.type) {
				fail("watermark.json", `the server's maximum is ${type}, the scenario says ${source.type}`);
			}
			const decision = decide({
				type,
				previous: previous?.state ?? null,
				check: {
					configHash: source.query,
					rows,
					// STANDARD_HASH(NULL) is a hash too, so the maximum says whether there is one.
					...(maximum === null ? {} : { watermark: hash }),
					before,
					after,
				},
				force,
			});
			if (decision.skip) return { skip: true };
			state = decision.state;
		}
		const names = [];
		const result = await connection.execute(query, [], {
			resultSet: true,
			fetchArraySize: 1000,
			// Called once per column, with the server's name: node-oracledb renames a repeated one.
			fetchTypeHandler: (column) => {
				names.push(column.name);
				const type = column.dbTypeName;
				if (type === "NUMBER" || type === "CLOB" || type === "NCLOB") {
					return { type: oracledb.DB_TYPE_VARCHAR };
				}
				if (type === "BLOB") return { type: oracledb.DB_TYPE_RAW };
				return undefined;
			},
		});
		if (result.resultSet === undefined) throw refuse("The query returned no result set.");
		const twice = names.find((name, i) => names.indexOf(name) !== i);
		if (twice !== undefined) {
			throw refuse(`The query has two columns named "${twice}": name them with AS.`);
		}
		const columns = result.metaData.map((m) => ({
			name: m.name,
			type: m.dbTypeName.toLowerCase(),
			precision: m.precision,
			scale: m.scale,
		}));
		columns.forEach(oracleType);
		let jsonl = "";
		for (;;) {
			const page = await result.resultSet.getRows(1000);
			for (const row of page) {
				const fields = columns.map(
					(c, i) => `${JSON.stringify(c.name)}:${oracleJson(c, row[i])}`,
				);
				jsonl += `{${fields.join(",")}}\n`;
			}
			if (page.length < 1000) break;
		}
		await result.resultSet.close();
		return { skip: false, state, jsonl };
	} catch (error) {
		if (error instanceof Refusal) throw error;
		throw new Refusal(error.code === "NJS-123" ? "TIMEOUT" : "QUERY_FAILED", error.message);
	} finally {
		await connection.rollback().catch(() => {});
		await connection.close().catch(() => {});
	}
}

/** `docker compose` on the fixtures' servers: its output, or the end of the run. */
function compose(args, input) {
	const r = spawnSync("docker", ["compose", "-f", COMPOSE, ...args], { input, encoding: "utf8" });
	if (r.error || r.status !== 0) fail("oracle", `docker compose ${args[0]}: ${r.error ?? r.stderr}`);
	return r.stdout.trim();
}

/** The published port of the Oracle server's `port`, whatever an override file made it. */
const published = (port) => Number(compose(["port", "oracle", String(port)]).split(":").at(-1));

/**
 * Runs `body` with the server requiring native network encryption, which sqlnet.ora says for every
 * new connection, and puts the file back, however the run ends.
 */
async function withNativeEncryption(body) {
	const sqlnet = "/opt/oracle/oradata/dbconfig/FREE/sqlnet.ora";
	const shell = (script) => compose(["exec", "-T", "oracle", "bash", "-c", script]);
	const restore = () => shell(`cat /tmp/sqlnet.flux > ${sqlnet} && rm /tmp/sqlnet.flux`);
	shell(
		`cp ${sqlnet} /tmp/sqlnet.flux && printf 'SQLNET.ENCRYPTION_SERVER = REQUIRED\\n' >> ${sqlnet}`,
	);
	process.once("exit", restore);
	await body();
	process.off("exit", restore);
	restore();
}

async function oracleCase(oracle, c) {
	const path = `oracle: cases.json "${c.name}"`;
	const run = async () => {
		let got;
		try {
			got = { jsonl: (await oracleFetch(oracle, c.connect ?? {}, { query: c.query })).jsonl };
		} catch (e) {
			if (!(e instanceof Refusal)) throw e;
			got = { error: e.code, message: e.message };
		}
		const want = c.expected;
		if ("jsonl" in want) {
			if (got.jsonl !== want.jsonl) {
				fail(path, `gave ${JSON.stringify(got).slice(0, 2000)}`);
			}
		} else if (got.error !== want.error || !got.message.includes(want.messageIncludes)) {
			fail(path, `gave ${JSON.stringify(got).slice(0, 2000)}`);
		}
		const hinted = got.message?.includes(TLS_HINT) === true;
		if (hinted !== (want.messageIncludes !== undefined && TLS_HINT.includes(want.messageIncludes))) {
			fail(path, `the TLS-listener hint is ${hinted ? "there" : "missing"}: ${got.message}`);
		}
	};
	await (c.connect?.nativeEncryption ? withNativeEncryption(run) : run());
}

/** The owner's connection, committing each statement: the scenarios' writes. */
async function oracleOwner(oracle) {
	const connection = await oracle.oracledb.getConnection({
		user: "flux",
		password: "flux-root-pass",
		connectString: `tcp://127.0.0.1:${oracle.port}/FREEPDB1`,
	});
	const clock = async () =>
		Date.parse((await connection.execute(`SELECT ${ORACLE_CLOCK} FROM DUAL`)).rows[0][0]);
	return {
		/**
		 * Waits until the server's clock has moved on by `seconds`: the rule reads that clock, and
		 * Docker on WSL has stepped it back by more than a second during a timer's wait.
		 */
		wait: async (seconds) => {
			const until = (await clock()) + seconds * 1000;
			do {
				await new Promise((done) => setTimeout(done, 100));
			} while ((await clock()) < until);
		},
		run: (sql) => connection.execute(sql, [], { autoCommit: true }),
		close: () => connection.close(),
	};
}

/** A watermark scenario as the platform runs it: a session per fetch, real waits. */
async function oracleScenario(oracle, owner, scenario) {
	const source = {
		query: scenario.query.oracle,
		watermark: scenario.watermark,
		type: scenario.type.oracle,
	};
	await owner.run(`DELETE FROM products WHERE scenario = '${scenario.name}'`);
	let last = null;
	for (const [n, step] of scenario.steps.entries()) {
		const path = `oracle: watermark.json "${scenario.name}" step ${n}`;
		if (step.sql) await owner.run(step.sql.oracle);
		if (step.wait) await owner.wait(step.wait);
		const got = await oracleFetch(oracle, {}, source, last, step.force === true);
		const outcome = got.skip ? "unchanged" : got.jsonl === last?.jsonl ? "same-bytes" : "changed";
		if (outcome !== step.expect) fail(path, `expected ${step.expect}, gave ${outcome}`);
		if (!got.skip) last = got;
	}
}

/**
 * The two writes a fetch can meet: one committed between the clock and SET TRANSACTION is read,
 * and, sharing the maximum's tick, makes the next fetch run the query again; one committed after
 * SET TRANSACTION is seen by neither the check nor the query, and the next fetch reads it.
 */
async function oracleSnapshot(oracle, owner) {
	const path = "oracle: the read-only snapshot";
	const source = {
		query: 'SELECT sku AS "sku", updated_at AS "updated_at" FROM products WHERE scenario = \'snapshot\' ORDER BY sku',
		watermark: "updated_at",
	};
	const add = (sku) => () =>
		owner.run(
			`INSERT INTO products (scenario, sku, name, updated_at) VALUES ('snapshot', '${sku}', 'x', TIMESTAMP '2026-03-01 09:00:00')`,
		);
	await owner.run("DELETE FROM products WHERE scenario = 'snapshot'");
	await add("A")();
	const first = await oracleFetch(oracle, {}, source, null, false, { afterClock: add("B") });
	if (!first.jsonl.includes('"B"')) fail(path, "a write before SET TRANSACTION isn't read");
	const second = await oracleFetch(oracle, {}, source, first, false, { afterReadOnly: add("C") });
	if (second.skip) fail(path, "a fetch less than a tick after a write skipped");
	if (second.jsonl.includes('"C"')) fail(path, "a write after SET TRANSACTION is read");
	const third = await oracleFetch(oracle, {}, source, second);
	if (third.skip || !third.jsonl.includes('"C"')) fail(path, "the next fetch misses the write");
}

/**
 * Everything Oracle, in two child processes, as only a process's start can add a CA
 * (NODE_EXTRA_CA_CERTS): the untrusted-certificate case runs without one, the rest with it.
 */
async function runOracle(packagePath) {
	const oracle = {
		oracledb: createRequire(import.meta.url)(resolve(packagePath)),
		port: published(1521),
		tlsPort: published(2484),
	};
	const mine = cases.filter((c) => c.engine === "oracle");
	const role = process.env.FLUX_ORACLE_CHILD;
	if (role === undefined) {
		const folder = mkdtempSync(join(tmpdir(), "flux-oracle-ca-"));
		const ca = join(folder, "ca.pem");
		compose(["cp", "oracle:/opt/oracle/wallet/ca.pem", ca]);
		// The caller's own NODE_EXTRA_CA_CERTS, which may be this CA, reaches neither child.
		const { NODE_EXTRA_CA_CERTS: _, ...env } = process.env;
		let failed = false;
		for (const [child, extra] of [
			["untrusting", {}],
			["trusting", { NODE_EXTRA_CA_CERTS: ca }],
		]) {
			const ran = spawnSync(process.execPath, process.argv.slice(1), {
				env: { ...env, ...extra, FLUX_ORACLE_CHILD: child },
				stdio: "inherit",
			});
			failed ||= ran.status !== 0;
			if (failed) break;
		}
		rmSync(folder, { recursive: true, force: true });
		if (failed) process.exit(1);
		return;
	}
	const untrusted = role === "untrusting";
	for (const c of mine.filter((c) => (c.connect?.untrusted === true) === untrusted)) {
		await oracleCase(oracle, c);
	}
	if (untrusted) return;
	const scenarios = watermark.filter((s) => "oracle" in s.query);
	const owner = await oracleOwner(oracle);
	for (const scenario of scenarios) await oracleScenario(oracle, owner, scenario);
	await oracleSnapshot(oracle, owner);
	await owner.close();
	console.log(
		`ok: oracle (node-oracledb ${oracle.oracledb.versionString} Thin): ${mine.length} cases, ${scenarios.length} watermark scenarios, the snapshot writes`,
	);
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

const oracleAt = process.argv.indexOf("--oracledb");
const oraclePackage = oracleAt === -1 ? undefined : process.argv[oracleAt + 1];
if (oracleAt !== -1 && oraclePackage === undefined) fail("--oracledb", "needs the package's path");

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
/**
 * Waits until the server's clock has moved on by `seconds`, as the rule reads that clock and it
 * can step back during a sleep (Docker on WSL). MySQL has no loop outside a stored program, so it
 * sleeps what is left a few times over.
 */
function serverWait(mysql, seconds) {
	if (!mysql) {
		return [
			`DO $$ DECLARE done timestamptz := clock_timestamp() + interval '${seconds} seconds';`,
			"BEGIN WHILE clock_timestamp() < done LOOP PERFORM pg_sleep(0.1); END LOOP; END $$;",
		];
	}
	const left = "GREATEST(TIMESTAMPDIFF(MICROSECOND, UTC_TIMESTAMP(6), @done), 0) / 1000000";
	return [
		`SET @done = UTC_TIMESTAMP(6) + INTERVAL ${Math.round(seconds * 1e6)} MICROSECOND;`,
		...Array(5).fill(`DO SLEEP(${left});`),
	];
}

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
		if (step.wait) lines.push(...serverWait(mysql, step.wait));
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

// Oracle's children (runOracle) run Oracle only: the parent has run the other three.
if (process.env.FLUX_ORACLE_CHILD === undefined) {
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
}

if (oraclePackage === undefined) {
	console.log("SKIPPED: oracle's cases and watermark scenarios: pass --oracledb <path>");
} else {
	await runOracle(oraclePackage);
}
