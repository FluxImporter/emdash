import type { SourceFormat } from "./reader.js";
import { XML_NAME } from "./xml-record.js";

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

/**
 * Why `path` is not a valid field path for `format`, or null. CSV and XLSX: a column name.
 * JSON: dot-separated keys, none empty. XML: `/`-separated element names, optionally ending in
 * `@attribute` or `#text`.
 */
export function pathProblem(path: string, format: SourceFormat): string | null {
	if (isFlat(format)) return path === "" ? "The column name is empty" : null;
	const parts = segments(path, format);
	if (format !== "xml") {
		return parts.some((p) => p === "") ? `"${path}" has an empty key` : null;
	}
	for (const [i, part] of parts.entries()) {
		const last = i === parts.length - 1;
		const name = last && part.startsWith("@") ? part.slice(1) : part;
		if (last && part === "#text") continue;
		if (!XML_NAME.test(name)) return `"${path}" has an invalid element or attribute name "${part}"`;
	}
	return null;
}

/** Why `records` is not a valid records path for `format`, or null. */
export function recordsPathProblem(records: string, format: "json" | "xml"): string | null {
	const parts = segments(records, format);
	if (format === "json") {
		return parts.some((p) => p === "") ? `"${records}" has an empty key` : null;
	}
	if (parts.length < 2) {
		return `"${records}" must name the root element and the record element, as in "feed/item"`;
	}
	const bad = parts.find((p) => !XML_NAME.test(p));
	return bad === undefined ? null : `"${records}" has an invalid element name "${bad}"`;
}

/** An XML element object without child elements: only `@attributes` and `#text`. */
function isTextElement(v: Record<string, unknown>): boolean {
	return Object.keys(v).every((k) => k === "#text" || k.startsWith("@"));
}

/**
 * Reads a field value from a record. CSV and XLSX: the column's cell. JSON: walks own object keys. XML:
 * walks child elements and `@attributes`; an element without child elements reads as its text.
 * Walking stops at an array, which is the result (M3a has no array indexes). Returns
 * `undefined` when the path does not exist; JSON `null` stays `null`.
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

/** A key JSONata reads unquoted: a plain name that isn't an operator or a literal (§7.1). */
const PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const JSONATA_WORDS = new Set(["and", "or", "in", "true", "false", "null"]);

/**
 * A JSON key path as `collectPaths` offers it (the Source formats page): the keys joined by dots
 * while none holds a dot, a `from` path; else a JSONata path, which a mapping reads with `expr`,
 * with every key that isn't a plain name in backticks (``meta.`a.b` ``,
 * `` `product-info`.`No. of units` ``). Null when a key holds a backtick, which no path can name.
 */
function offeredPath(keys: readonly string[]): string | null {
	if (keys.some((k) => k.includes("`"))) return null;
	if (!keys.some((k) => k.includes("."))) return keys.join(".");
	return keys.map((k) => (PLAIN_NAME.test(k) && !JSONATA_WORDS.has(k) ? k : `\`${k}\``)).join(".");
}

/**
 * Whether an offered path quotes a key: a JSON or JSON Lines path holding a backtick, which a
 * mapping reads with `expr`. A CSV or XLSX header is a column name as typed, backticks and all.
 */
export function isQuotedPath(path: string, format: SourceFormat): boolean {
	return (format === "json" || format === "jsonl") && path.includes("`");
}

/**
 * The keys of a quoted path, record first: each one in backticks or without a dot or backtick,
 * joined by dots (``meta.`a.b` `` is `meta`, then `a.b`). Null for any other text.
 */
export function quotedPathKeys(path: string): string[] | null {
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
 * Reads a path the mapper offers (`collectPaths`): a quoted JSON path key by key, stopping at an
 * array as `resolvePath` does, and any other path with `resolvePath`. `undefined` when it isn't
 * there or isn't a path.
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

/** Deepest segment count `collectPaths` descends to; a path at this depth is a leaf. */
export const PATHS_MAX_DEPTH = 32;
/** Most distinct paths `collectPaths` returns. */
export const PATHS_MAX_COUNT = 1000;

/**
 * The distinct field paths in sampled records, in first-seen order, for the mapper. Nested
 * objects are walked; arrays and scalars are leaves. A JSON path with a key containing "." is
 * a JSONata path (`offeredPath`), and a key containing a backtick is left out with what it holds. XML
 * lists `@attributes`, text elements, and `#text` is implied.
 * The walk stops descending at `PATHS_MAX_DEPTH` segments and stops at `PATHS_MAX_COUNT` paths.
 */
export function collectPaths(records: unknown[], format: "json" | "xml"): string[] {
	const found = new Set<string>();
	const walk = (obj: Record<string, unknown>, keys: readonly string[], depth: number) => {
		for (const [key, v] of Object.entries(obj)) {
			if (found.size >= PATHS_MAX_COUNT) return;
			if (key === "#text") continue;
			const below = [...keys, key];
			const path = format === "xml" ? below.join("/") : offeredPath(below);
			if (path === null) continue;
			if (!isPlainObject(v) || depth + 1 >= PATHS_MAX_DEPTH) {
				found.add(path);
				continue;
			}
			if (format === "xml" && isTextElement(v)) found.add(path);
			walk(v, below, depth + 1);
		}
	};
	for (const record of records) {
		if (found.size >= PATHS_MAX_COUNT) break;
		if (isPlainObject(record)) walk(record, [], 0);
	}
	return [...found];
}
