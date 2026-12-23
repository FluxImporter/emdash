import type { SourceFormat } from "../../sources/reader.js";
import type { SampleColumn } from "../types.js";
import type { ValueSource } from "./state.js";

/*
 * `resolvePath`, `resolveOfferedPath` and their helpers, copied from `src/sources/paths.ts` (plan
 * Ruling 8, preflight F23): the admin module cannot import server code at runtime.
 * `tests/unit/admin-sample.test.ts` checks that both agree.
 */

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

function segments(path: string, format: SourceFormat): string[] {
	return format === "xml" ? path.split("/") : path.split(".");
}

/** CSV and XLSX records are flat: a path is a column (header) name, dots and all. */
function isFlat(format: SourceFormat): boolean {
	return format === "csv" || format === "xlsx";
}

/** An XML element object without child elements: only `@attributes` and `#text`. */
function isTextElement(v: Record<string, unknown>): boolean {
	return Object.keys(v).every((k) => k === "#text" || k.startsWith("@"));
}

/**
 * Reads a field value from a record. CSV and XLSX: the column's cell. JSON: walks own object keys. XML:
 * walks child elements and `@attributes`; an element without child elements reads as its text.
 * Walking stops at an array, which is the result. Returns `undefined` when the path does not
 * exist; JSON `null` stays `null`.
 */
export function resolvePath(value: unknown, path: string, format: SourceFormat): unknown {
	if (isFlat(format)) {
		return isPlainObject(value) && Object.hasOwn(value, path) ? value[path] : undefined;
	}
	let current: unknown = value;
	const parts = segments(path, format);
	for (const [i, part] of parts.entries()) {
		if (Array.isArray(current)) return current;
		// An element with only text collapses to a string; its `#text` is that string.
		if (format === "xml" && typeof current === "string" && part === "#text") {
			return i === parts.length - 1 ? current : undefined;
		}
		if (!isPlainObject(current) || !Object.hasOwn(current, part)) return undefined;
		current = current[part];
	}
	if (format === "xml" && isPlainObject(current) && isTextElement(current)) {
		return current["#text"] ?? "";
	}
	return current;
}

/** Whether an offered path quotes a key: a JSON or JSON Lines path holding a backtick. */
function isQuotedPath(path: string, format: SourceFormat): boolean {
	return (format === "json" || format === "jsonl") && path.includes("`");
}

/** The keys of a quoted path (``meta.`a.b` `` is `meta`, then `a.b`); null for any other text. */
function quotedPathKeys(path: string): string[] | null {
	const keys: string[] = [];
	let i = 0;
	for (;;) {
		let key: string;
		if (path[i] === "`") {
			const end = path.indexOf("`", i + 1);
			if (end <= i + 1) return null;
			key = path.slice(i + 1, end);
			i = end + 1;
		} else {
			const dot = path.indexOf(".", i);
			const end = dot < 0 ? path.length : dot;
			key = path.slice(i, end);
			if (key === "" || key.includes("`")) return null;
			i = end;
		}
		keys.push(key);
		if (i === path.length) return keys;
		if (path[i] !== "." || i + 1 === path.length) return null;
		i++;
	}
}

/**
 * Reads a path `sources/sample` offers: a quoted JSON path key by key, stopping at an array as
 * `resolvePath` does, and any other path with `resolvePath`.
 */
export function resolveOfferedPath(value: unknown, path: string, format: SourceFormat): unknown {
	if (!isQuotedPath(path, format)) return resolvePath(value, path, format);
	const keys = quotedPathKeys(path);
	if (keys === null) return undefined;
	let current: unknown = value;
	for (const key of keys) {
		if (Array.isArray(current)) return current;
		if (!isPlainObject(current) || !Object.hasOwn(current, key)) return undefined;
		current = current[key];
	}
	return current;
}

/** What `sources/sample` answers: CSV and XLSX headers and rows, or records and their paths. */
export type SampleReply =
	| { headers: string[]; rows: string[][] }
	| { records: unknown[]; paths: string[] };

/**
 * One column per sampled key, each holding one value per sampled record (`undefined` where a CSV
 * row is short or a path does not resolve). A JSON path quoting a key with a dot is flagged
 * `expr`; one holding a backtick that quotes nothing can't be read and is left out.
 */
export function sampleColumns(sample: SampleReply, format: SourceFormat): SampleColumn[] {
	if ("headers" in sample) {
		return sample.headers.map((key, i) => ({
			key,
			values: sample.rows.map((row) => (i < row.length ? row[i] : undefined)),
		}));
	}
	return sample.paths.flatMap((key): SampleColumn[] => {
		const quoted = isQuotedPath(key, format);
		if (quoted && quotedPathKeys(key) === null) return [];
		const values = sample.records.map((record) => resolveOfferedPath(record, key, format));
		return [quoted ? { key, values, expr: true } : { key, values }];
	});
}

/** How a mapping reads the sample key `key`: with `expr` for a quoted column, else with `from`. */
export function sourceOfKey(key: string, columns: readonly SampleColumn[]): ValueSource {
	return columns.some((c) => c.key === key && c.expr === true) ? { expr: key } : { from: key };
}

/**
 * The sample key a mapping reads: its `from`, or an `expr` that is a quoted column's key. Null for
 * none, and for a hand-written expression.
 */
export function keyOfSource(
	source: { from?: unknown; expr?: unknown } | null | undefined,
	columns: readonly SampleColumn[],
): string | null {
	if (typeof source?.from === "string") return source.from;
	const expr = source?.expr;
	if (typeof expr !== "string") return null;
	return columns.some((c) => c.key === expr && c.expr === true) ? expr : null;
}

/**
 * How a mapping reads the key `key` by the source format alone, for when the sample may not be
 * loaded: with `expr` for a quoted JSON path, else with `from` (as the server's `readingOf`).
 */
export function readingOfKey(key: string, format: SourceFormat): ValueSource {
	return isQuotedPath(key, format) ? { expr: key } : { from: key };
}

/**
 * The key a mapping reads by the source format alone: its `from`, or an `expr` that is a quoted
 * JSON path (as the server's `keyOf`). Null for none, and for a hand-written expression.
 */
export function keyOfReading(
	source: { from?: unknown; expr?: unknown } | null | undefined,
	format: SourceFormat,
): string | null {
	if (typeof source?.from === "string") return source.from;
	const expr = source?.expr;
	if (typeof expr !== "string" || !isQuotedPath(expr, format)) return null;
	return quotedPathKeys(expr) === null ? null : expr;
}
