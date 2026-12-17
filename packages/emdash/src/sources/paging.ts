import { UrlSourceError } from "./net.js";
import { resolvePath } from "./paths.js";

/**
 * API paging for URL sources (`source.paging`, docs/shared/template-format.md §10): the next
 * request of each kind, the stop rules and `maxPages`, and the merge of every page into one
 * staged file. The fetcher (fetcher.ts) makes each request; this module never touches the network.
 */

export const PAGING_MAX_PAGES = 1000;
export const PAGING_DEFAULT_PAGES = 100;
/** The largest `size` of an `offset` kind. */
export const PAGING_MAX_SIZE = 10_000;

export type Paging =
	| { kind: "link"; maxPages?: number | undefined }
	| { kind: "next"; path: string; maxPages?: number | undefined }
	| { kind: "page"; param: string; start?: number | undefined; maxPages?: number | undefined }
	| {
			kind: "offset";
			param: string;
			size: number;
			sizeParam?: string | undefined;
			maxPages?: number | undefined;
	  };

export type PagedFormat = "json" | "jsonl";

/** What a paged fetch needs from the template's `source` block. */
export interface PagedSource {
	paging: Paging;
	format: PagedFormat;
	records?: string | undefined;
}

/** A page as `nextPageUrl` reads it: `body` is the parsed document (none for JSON Lines). */
export interface PageInfo {
	headers: Headers;
	body: unknown;
	/** The records on this page. */
	records: number;
	/** The records on the pages before it. */
	read: number;
	/** The page's position in the fetch, from 0. */
	index: number;
}

/**
 * A page whose content can't be read as the template says (invalid JSON, no records array, a
 * next value that isn't a URL): the code an unreadable source has without paging, which a
 * schedule pauses on, not a transient `FETCH_FAILED` (Ruling 33).
 */
const invalid = (message: string) => new UrlSourceError("INVALID_SOURCE", message);

/**
 * What a paged fetch's file depends on, as one string: the format, the records path and the
 * paging, without `maxPages` (a fetch that succeeded read every page whatever it was) and with
 * `start` defaulted. Saved on `LastFetch.paged`, so a job can tell a whole feed from page 1.
 */
export function pagedKey(source: PagedSource): string {
	const { paging } = source;
	const fields: Record<string, unknown> = { kind: paging.kind };
	if (paging.kind === "next") fields.path = paging.path;
	if (paging.kind === "page") {
		fields.param = paging.param;
		fields.start = paging.start ?? 1;
	}
	if (paging.kind === "offset") {
		fields.param = paging.param;
		fields.size = paging.size;
		if (paging.sizeParam !== undefined) fields.sizeParam = paging.sizeParam;
	}
	return JSON.stringify([source.format, source.records ?? null, fields]);
}

/** `application/x-www-form-urlencoded`: alphanumerics and `*-._` stay, a space is `+`. */
function formEncode(text: string): string {
	return encodeURIComponent(text)
		.replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
		.replace(/%20/g, "+");
}

function formDecode(text: string): string {
	try {
		return decodeURIComponent(text.replace(/\+/g, " "));
	} catch {
		return text;
	}
}

/**
 * `url` with the query parameter `name` set to `value`: the first occurrence of the name keeps
 * its place and takes the value, later ones are removed, and it is appended when there is none.
 * Every other parameter keeps its exact text and order, and the fragment is kept.
 */
export function withParam(url: URL, name: string, value: number): URL {
	const out = new URL(url.href);
	const query = url.search.slice(1);
	const pair = `${formEncode(name)}=${value}`;
	const kept: string[] = [];
	let placed = false;
	for (const piece of query === "" ? [] : query.split("&")) {
		const eq = piece.indexOf("=");
		if (formDecode(eq < 0 ? piece : piece.slice(0, eq)) !== name) kept.push(piece);
		else if (!placed) {
			kept.push(pair);
			placed = true;
		}
	}
	if (!placed) kept.push(pair);
	out.search = kept.join("&");
	return out;
}

/**
 * The URL of the request at `index` (from 0) of a `page` or `offset` kind, after `read` records.
 * An offset is the records read so far, not `index * size`: an API that returns fewer than `size`
 * a page (its own maximum) skips none (Ruling 33).
 */
function numberedUrl(
	paging: Extract<Paging, { kind: "page" | "offset" }>,
	url: URL,
	index: number,
	read: number,
) {
	if (paging.kind === "page") return withParam(url, paging.param, (paging.start ?? 1) + index);
	const at = withParam(url, paging.param, read);
	return paging.sizeParam === undefined ? at : withParam(at, paging.sizeParam, paging.size);
}

/** The first request: the source URL, with the page or offset parameters set. */
export function firstPageUrl(paging: Paging, source: URL): URL {
	return paging.kind === "page" || paging.kind === "offset"
		? numberedUrl(paging, source, 0, 0)
		: new URL(source.href);
}

const isSpace = (c: string | undefined) => c === " " || c === "\t";

/**
 * The target of the first `Link` entry whose `rel` holds the token `next` (case-insensitive), or
 * null. `header` is every `Link` header joined with ", ", as `Headers.get` gives them.
 */
export function linkNext(header: string | null): string | null {
	if (header === null) return null;
	const s = header;
	let i = 0;
	while (i < s.length) {
		const open = s.indexOf("<", i);
		if (open < 0) return null;
		const close = s.indexOf(">", open + 1);
		if (close < 0) return null;
		const target = s.slice(open + 1, close);
		let rel: string | undefined;
		let j = close + 1;
		while (j < s.length) {
			const c = s[j];
			if (c === ",") {
				j++;
				break;
			}
			if (c !== ";") {
				j++;
				continue;
			}
			j++;
			while (isSpace(s[j])) j++;
			let name = "";
			while (j < s.length && !/[=;,\s]/.test(s[j] as string)) name += s[j++];
			while (isSpace(s[j])) j++;
			let value = "";
			if (s[j] === "=") {
				j++;
				while (isSpace(s[j])) j++;
				if (s[j] === '"') {
					j++;
					while (j < s.length && s[j] !== '"') {
						if (s[j] === "\\") j++;
						value += s[j++] ?? "";
					}
					j++;
				} else {
					while (j < s.length && !/[;,\s]/.test(s[j] as string)) value += s[j++];
				}
			}
			if (name.toLowerCase() === "rel" && rel === undefined) rel = value;
		}
		if (rel?.split(/[ \t]+/).some((token) => token.toLowerCase() === "next")) return target;
		i = j;
	}
	return null;
}

function kindOf(value: unknown): string {
	if (value === null) return "null";
	if (Array.isArray(value)) return "an array";
	return typeof value === "object" ? "an object" : `a ${typeof value}`;
}

/**
 * The next request after `page`, which was requested at `current`, or null when there is none.
 * `page` and `offset` always have one. A relative next URL is resolved against `current`. A next
 * URL whose origin isn't `origin` (the source URL's) is refused with `PAGING_OTHER_HOST` before
 * any request is made, so no credential goes there.
 */
export function nextPageUrl(
	paging: Paging,
	current: URL,
	page: PageInfo,
	origin: string,
): URL | null {
	const number = page.index + 1;
	let target: string | null;
	switch (paging.kind) {
		case "page":
		case "offset":
			return numberedUrl(paging, current, number, page.read + page.records);
		case "link":
			target = linkNext(page.headers.get("link"));
			break;
		case "next": {
			if (page.body === undefined) {
				throw invalid(
					`Page ${number} is JSON Lines, which has no document to read the next URL at "${paging.path}" from`,
				);
			}
			const value = resolvePath(page.body, paging.path, "json");
			if (value === undefined || value === null || value === "") return null;
			if (typeof value !== "string") {
				throw invalid(`Page ${number}'s "${paging.path}" is ${kindOf(value)}, not a URL`);
			}
			target = value;
			break;
		}
	}
	if (target === null) return null;
	let next: URL;
	try {
		next = new URL(target, current);
	} catch {
		throw invalid(`Page ${number}'s next URL is not a valid URL`);
	}
	if (next.origin !== origin) {
		const where = next.origin === "null" ? `a ${next.protocol} URL` : next.origin;
		throw new UrlSourceError(
			"PAGING_OTHER_HOST",
			`Page ${number}'s next page is on ${where}, not on the source's ${origin}`,
		);
	}
	return next;
}

/** A page parsed once: its document, its records, and what it adds to the merged file. */
export interface ParsedPage {
	/** The document (`json`), or undefined (`jsonl`). */
	body: unknown;
	records: number;
	/** `json`: the page's records. */
	items?: unknown[];
	/** `jsonl`: the page's non-blank lines, each ended by `\n`. */
	lines?: Uint8Array;
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The value at the records path (own keys of objects only), or the document without one. */
function recordsValue(doc: unknown, records: string | undefined): unknown {
	if (records === undefined) return doc;
	let current = doc;
	for (const key of records.split(".")) {
		if (!isPlainObject(current) || !Object.hasOwn(current, key)) return undefined;
		current = current[key];
	}
	return current;
}

function parseJsonPage(bytes: Uint8Array, records: string | undefined, index: number): ParsedPage {
	const number = index + 1;
	let body: unknown;
	try {
		// The decoder drops a byte order mark.
		body = JSON.parse(decoder.decode(bytes));
	} catch (e) {
		throw invalid(
			`Page ${number} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`,
		);
	}
	const value = recordsValue(body, records);
	if (Array.isArray(value)) return { body, records: value.length, items: value };
	const at = records === undefined ? "The document" : `"${records}"`;
	if (index === 0) {
		throw invalid(
			value === undefined
				? `Page 1 has no "${records}"`
				: `Page 1: ${at} is ${kindOf(value)}, not an array of records`,
		);
	}
	// A later page without records ends the feed like an empty page.
	if (value === undefined || value === null) return { body, records: 0, items: [] };
	throw invalid(`Page ${number}: ${at} is ${kindOf(value)}, not an array of records`);
}

const LF = 0x0a;
/** JSON whitespace other than LF: a line of only these is blank. */
const isBlankByte = (b: number) => b === 0x20 || b === 0x09 || b === 0x0d;

function parseJsonlPage(bytes: Uint8Array): ParsedPage {
	let from = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
	const out = new Uint8Array(bytes.length - from + 1);
	let used = 0;
	let records = 0;
	while (from < bytes.length) {
		let end = bytes.indexOf(LF, from);
		if (end < 0) end = bytes.length;
		let blank = true;
		for (let i = from; i < end && blank; i++) blank = isBlankByte(bytes[i] as number);
		if (!blank) {
			out.set(bytes.subarray(from, end), used);
			used += end - from;
			out[used++] = LF;
			records++;
		}
		from = end + 1;
	}
	return { body: undefined, records, lines: out.slice(0, used) };
}

/**
 * Parses a page once. JSON: the document and its records (at `records`, or the document itself);
 * page 1 must have an array there, and a later page with none, or `null`, has no records. JSON
 * Lines: its non-blank lines. Invalid JSON or a records value of another type is `INVALID_SOURCE`.
 */
export function parsePage(
	format: PagedFormat,
	records: string | undefined,
	bytes: Uint8Array,
	index: number,
): ParsedPage {
	return format === "jsonl" ? parseJsonlPage(bytes) : parseJsonPage(bytes, records, index);
}

/**
 * Builds the merged staged file a page at a time, keeping only its bytes: JSON is page 1's
 * document with the records array replaced by every page's records, written compactly; JSON
 * Lines is every page's non-blank lines. Each record is stringified once.
 */
export class PageMerger {
	private head: Uint8Array | undefined;
	private tail: Uint8Array | undefined;
	private readonly parts: Uint8Array[] = [];
	private size = 0;
	private items = 0;

	constructor(
		private readonly format: PagedFormat,
		private readonly records: string | undefined,
	) {}

	private push(bytes: Uint8Array): void {
		if (bytes.length === 0) return;
		this.parts.push(bytes);
		this.size += bytes.length;
	}

	/** Page 1 gives the document around the records; it may change `page.body`. */
	add(page: ParsedPage): void {
		if (this.format === "jsonl") {
			this.push(page.lines ?? new Uint8Array(0));
			return;
		}
		if (this.head === undefined) this.frame(page.body);
		const items = page.items ?? [];
		if (items.length === 0) return;
		const text = JSON.stringify(items);
		this.push(encoder.encode(`${this.items === 0 ? "" : ","}${text.slice(1, -1)}`));
		this.items += items.length;
	}

	/** Splits page 1's compact JSON around its records array. */
	private frame(body: unknown): void {
		if (this.records === undefined) {
			this.head = encoder.encode("[");
			this.tail = encoder.encode("]");
			return;
		}
		const keys = this.records.split(".");
		let parent = body as Record<string, unknown>;
		for (const key of keys.slice(0, -1)) parent = parent[key] as Record<string, unknown>;
		const marker = `flux-records-${crypto.randomUUID()}`;
		parent[keys.at(-1) as string] = marker;
		const text = JSON.stringify(body);
		const quoted = JSON.stringify(marker);
		const at = text.indexOf(quoted);
		this.head = encoder.encode(`${text.slice(0, at)}[`);
		this.tail = encoder.encode(`]${text.slice(at + quoted.length)}`);
	}

	/** The merged file's chunks, in order, and its length. */
	result(): { chunks: Uint8Array[]; bytes: number } {
		if (this.format === "jsonl" || this.head === undefined || this.tail === undefined) {
			return { chunks: [...this.parts], bytes: this.size };
		}
		return {
			chunks: [this.head, ...this.parts, this.tail],
			bytes: this.head.length + this.size + this.tail.length,
		};
	}
}

function concat(chunks: readonly Uint8Array[], length: number): Uint8Array {
	const out = new Uint8Array(length);
	let at = 0;
	for (const chunk of chunks) {
		out.set(chunk, at);
		at += chunk.length;
	}
	return out;
}

/**
 * Merges whole pages, each parsed once, in order. A raw merge with no stop rules (an empty page
 * doesn't end it): `readPages` is what a fetch uses.
 */
export function mergePages(
	format: PagedFormat,
	records: string | undefined,
	pages: readonly Uint8Array[],
): Uint8Array {
	const merger = new PageMerger(format, records);
	pages.forEach((bytes, index) => {
		merger.add(parsePage(format, records, bytes, index));
	});
	const { chunks, bytes } = merger.result();
	return concat(chunks, bytes);
}

/** A page's reply, read whole: the fetcher has checked its status, size and time. */
export interface PageReply {
	status: number;
	headers: Headers;
	bytes: Uint8Array;
}

export interface PagesRead {
	/** The merged file, in chunks. */
	chunks: Uint8Array[];
	bytes: number;
	/** The requests made. */
	pages: number;
	/** The last page's HTTP status. */
	status: number;
}

/**
 * Requests every page of `source` from `url` through `get`, applying the stop rules in order: an
 * empty page ends the fetch; so does no next request (`link`, `next`); once `maxPages` pages with
 * records were read, one more is requested, and records on it fail the fetch with
 * `TOO_MANY_PAGES`. A next URL already requested in this fetch (fragment aside) fails it with
 * `INVALID_SOURCE` before it is requested again. Each page is parsed once and dropped once merged.
 */
export async function readPages(
	source: PagedSource,
	url: URL,
	get: (url: URL) => Promise<PageReply>,
): Promise<PagesRead> {
	const { paging } = source;
	const maxPages = paging.maxPages ?? PAGING_DEFAULT_PAGES;
	const merger = new PageMerger(source.format, source.records);
	let current = firstPageUrl(paging, url);
	let index = 0;
	let withRecords = 0;
	let read = 0;
	let status: number;
	/** Each URL requested, without its fragment (never sent), and its page number. */
	const requested = new Map<string, number>();
	const key = (u: URL) => u.href.replace(/#.*$/s, "");
	for (;;) {
		requested.set(key(current), index + 1);
		const reply = await get(current);
		status = reply.status;
		const page = parsePage(source.format, source.records, reply.bytes, index);
		if (page.records === 0) {
			merger.add(page);
			index++;
			break;
		}
		if (withRecords === maxPages) {
			throw new UrlSourceError(
				"TOO_MANY_PAGES",
				`The feed has more than ${maxPages} ${maxPages === 1 ? "page" : "pages"} with records, the most source.paging.maxPages allows`,
			);
		}
		withRecords++;
		const info = { headers: reply.headers, body: page.body, records: page.records, read, index };
		const next = nextPageUrl(paging, current, info, url.origin);
		merger.add(page);
		read += page.records;
		index++;
		if (next === null) break;
		// Ruling 35: a next URL already requested would loop until maxPages; it is the feed's
		// content that is wrong, not maxPages.
		const earlier = requested.get(key(next));
		if (earlier !== undefined) {
			throw invalid(
				`Page ${index}'s next page is page ${earlier} again, so the feed would never end`,
			);
		}
		current = next;
	}
	return { ...merger.result(), pages: index, status };
}
