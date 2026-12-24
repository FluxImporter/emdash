import { allowPrivateNetwork } from "../astro/config.js";
import { onWorkers } from "../emdash/workers.js";

/**
 * The SSRF guard for URL sources, modelled on EmDash core's internal `ssrfSafeFetch`
 * (`emdash` src/security/ssrf.ts), which is not exported. Sources are fetched with the runtime's
 * own `fetch()`, not `ctx.http.fetch()` (8 MiB buffered limit), so this module is the only check.
 *
 * Known gap, as in EmDash core: DNS can change between the check and the connection. On Workers,
 * Cloudflare's network refuses private ranges itself. The Workers resolver keeps an answer for its
 * TTL within one route call or cron task (`dohResolver`), as `cloudflare-dns.com` itself does, and
 * the kept addresses are checked again on every request.
 */

export const MAX_REDIRECTS = 5;
export const URL_MAX_LENGTH = 2048;
const DOH_URL = "https://cloudflare-dns.com/dns-query";
const DOH_TIMEOUT_MS = 5000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type UrlSourceErrorCode =
	| "URL_BLOCKED"
	| "FETCH_FAILED"
	| "HTTP_ERROR"
	| "TOO_MANY_REDIRECTS"
	| "TOO_LARGE"
	| "LENGTH_REQUIRED"
	// A paged source (`source.paging`, sources/paging.ts).
	| "TOO_MANY_PAGES"
	| "PAGING_OTHER_HOST"
	// A paged source's page that can't be read as the template says (Ruling 33): the code an
	// unreadable source has without paging.
	| "INVALID_SOURCE"
	// Wave 5: an OAuth source's server refused a fresh token too (connectors.md §10.5).
	| "AUTH_FAILED";

/** The error a server named in the body of a failed reply. */
export interface RemoteError {
	code: string;
	message: string;
}

/**
 * A fetch failure with its route error code, and for `HTTP_ERROR` the status the server answered.
 * Messages never contain header values.
 */
export class UrlSourceError extends Error {
	constructor(
		readonly code: UrlSourceErrorCode,
		message: string,
		readonly httpStatus?: number,
		/** The `{ error: { code, message } }` a server (Flux Relay) answered a failure with. */
		readonly remote?: RemoteError,
	) {
		super(message);
		this.name = "UrlSourceError";
	}
}

/**
 * The runtime said the request failed before any byte was sent: the name didn't resolve or the
 * connection was refused (Node's `ENOTFOUND`, `EAI_AGAIN`, `ECONNREFUSED`). A token refresh may be
 * retried only after this (connectors.md §10.5). Workers' `fetch()` never says so, so it is never
 * thrown there. Its message and `cause` are the runtime's.
 */
export class RequestNotSentError extends Error {
	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "RequestNotSentError";
	}
}

const NOT_SENT_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED"]);

/** The guard's refusals in `extensionFetch` (URL, DNS, address checks), raised before sending. */
const refusedBeforeSending = new WeakSet<object>();

/**
 * Whether `e`, or an error it names as its `cause`, says the request was never sent: a
 * `RequestNotSentError`, or the extension fetch's guard refusing it before any byte left. Only the
 * wording of an error depends on this; the retry rules use `RequestNotSentError` alone.
 */
export function neverSent(e: unknown): boolean {
	for (let at = e, depth = 0; at instanceof Error && depth < 5; depth++) {
		if (at instanceof RequestNotSentError || refusedBeforeSending.has(at)) return true;
		at = at.cause;
	}
	return false;
}

/** Whether a rejected `fetch()` says no byte was sent: every cause it names has a connect code. */
export function notSent(e: unknown): boolean {
	const cause = e instanceof Error ? e.cause : undefined;
	const codeOf = (c: unknown) => (c as { code?: unknown } | null)?.code;
	if (NOT_SENT_CODES.has(codeOf(cause) as string)) return true;
	// Node tries each address in turn and reports them together.
	const errors = (cause as { errors?: unknown } | null)?.errors;
	return (
		Array.isArray(errors) &&
		errors.length > 0 &&
		errors.every((c) => NOT_SENT_CODES.has(codeOf(c) as string))
	);
}

/** Maps a hostname to its IPv4 and IPv6 addresses. */
export type Resolver = (hostname: string) => Promise<string[]>;

export interface NetOptions {
	resolver: Resolver;
	/** Skips the hostname and address checks (development only; see `allowPrivateNetwork()`). */
	allowPrivateNetwork: boolean;
	fetch: typeof globalThis.fetch;
}

const blocked = (message: string) => new UrlSourceError("URL_BLOCKED", message);

/** Parses a source URL: `http:` or `https:`, no user name or password, at most 2,048 characters. */
export function parseSourceUrl(text: string): URL {
	if (text.length > URL_MAX_LENGTH) {
		throw blocked(`URLs are limited to ${URL_MAX_LENGTH} characters`);
	}
	let url: URL;
	try {
		url = new URL(text);
	} catch {
		throw blocked("The URL is not valid");
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw blocked(`The URL scheme "${url.protocol}" is not allowed; use http or https`);
	}
	if (url.username !== "" || url.password !== "") {
		throw blocked("URLs cannot contain a user name or password; use a credential");
	}
	if (url.href.length > URL_MAX_LENGTH) {
		throw blocked(`URLs are limited to ${URL_MAX_LENGTH} characters`);
	}
	return url;
}

const BLOCKED_NAMES = new Set([
	"localhost",
	"metadata",
	"metadata.google",
	"metadata.google.internal",
	"instance-data",
]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

/** The URL's host without IPv6 brackets or trailing dots, lower-cased. */
export function hostOf(url: URL): string {
	return url.hostname
		.replace(/^\[|\]$/g, "")
		.replace(/\.+$/, "")
		.toLowerCase();
}

export function isBlockedHostname(host: string): boolean {
	return BLOCKED_NAMES.has(host) || BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/** Dotted-decimal IPv4 as an unsigned number; other forms are not addresses here. */
function parseIpv4(text: string): number | null {
	const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
	if (!match) return null;
	let value = 0;
	for (const part of match.slice(1) as string[]) {
		const n = Number(part);
		if (n > 255 || (part.length > 1 && part.startsWith("0"))) return null;
		value = value * 256 + n;
	}
	return value;
}

/** IPv6 as eight 16-bit groups, with an optional dotted IPv4 tail; zone IDs are not accepted. */
function parseIpv6(text: string): number[] | null {
	let rest = text;
	const tail: number[] = [];
	if (rest.includes(".")) {
		const colon = rest.lastIndexOf(":");
		const v4 = colon < 0 ? null : parseIpv4(rest.slice(colon + 1));
		if (v4 === null) return null;
		tail.push(Math.floor(v4 / 65536), v4 % 65536);
		rest = rest.slice(0, colon + 1);
		if (!rest.endsWith("::")) rest = rest.slice(0, -1);
	}
	const halves = rest.split("::");
	if (halves.length > 2) return null;
	const groups = (part: string) => (part === "" ? [] : part.split(":"));
	const head = groups(halves[0] ?? "");
	const after = halves.length === 2 ? groups(halves[1] ?? "") : [];
	if (![...head, ...after].every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
	const count = head.length + after.length + tail.length;
	if (halves.length === 2 ? count > 7 : count !== 8) return null;
	const hex = (g: string) => Number.parseInt(g, 16);
	const zeros = new Array<number>(halves.length === 2 ? 8 - count : 0).fill(0);
	return [...head.map(hex), ...zeros, ...after.map(hex), ...tail];
}

/** [first address, prefix length] */
const BLOCKED_V4: Array<[number, number]> = [
	[0x00000000, 8], // 0.0.0.0/8
	[0x0a000000, 8], // 10/8
	[0x64400000, 10], // 100.64/10
	[0x7f000000, 8], // 127/8
	[0xa9fe0000, 16], // 169.254/16
	[0xac100000, 12], // 172.16/12
	[0xc0000000, 24], // 192.0.0/24
	[0xc0a80000, 16], // 192.168/16
	[0xc6120000, 15], // 198.18/15
	[0xe0000000, 3], // 224/4 and everything above it
];

function isPublicV4(address: number): boolean {
	return !BLOCKED_V4.some(([base, bits]) => {
		const size = 2 ** (32 - bits);
		return Math.floor(address / size) === Math.floor(base / size);
	});
}

/** The IPv4 address inside `::a.b.c.d`, `::ffff:a.b.c.d` and NAT64 `64:ff9b::a.b.c.d`. */
function embeddedV4(g: number[]): number | null {
	const zeroHead = g.slice(0, 5).every((x) => x === 0);
	const mapped = zeroHead && (g[5] === 0xffff || g[5] === 0);
	const nat64 = g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0);
	return mapped || nat64 ? (g[6] ?? 0) * 65536 + (g[7] ?? 0) : null;
}

function isPublicV6(g: number[]): boolean {
	// `::` and `::1` embed 0.0.0.0 and 0.0.0.1, both in 0.0.0.0/8.
	const v4 = embeddedV4(g);
	if (v4 !== null) return isPublicV4(v4);
	const first = g[0] ?? 0;
	// Only global unicast (2000::/3) is public: this excludes fc00::/7, fe80::/10 and ff00::/8.
	if ((first & 0xe000) !== 0x2000) return false;
	// Teredo (2001::/32) and 6to4 (2002::/16) carry IPv4 addresses; 2001:db8::/32 is documentation.
	if (first === 0x2001 && (g[1] === 0 || g[1] === 0x0db8)) return false;
	return first !== 0x2002;
}

/** Whether `text` is an IP address (`null` when it is not one). */
export function isPublicAddress(text: string): boolean | null {
	const v4 = parseIpv4(text);
	if (v4 !== null) return isPublicV4(v4);
	const v6 = parseIpv6(text);
	return v6 === null ? null : isPublicV6(v6);
}

/**
 * The checks that need no DNS: hostname rules and IP literals. `URL` has already normalised
 * decimal, octal and hex IPv4 forms (`http://2130706433/` has the host `127.0.0.1`).
 */
export function checkHost(url: URL, allowPrivateNetwork: boolean): void {
	if (allowPrivateNetwork) return;
	const host = hostOf(url);
	if (isBlockedHostname(host)) throw blocked(`The host ${host} is not allowed`);
	if (isPublicAddress(host) === false) throw blocked(`The address ${host} is not public`);
}

async function checkAddresses(url: URL, net: NetOptions): Promise<void> {
	checkHost(url, net.allowPrivateNetwork);
	const host = hostOf(url);
	if (net.allowPrivateNetwork || isPublicAddress(host) !== null) return;
	let addresses: string[];
	try {
		addresses = await net.resolver(host);
	} catch (e) {
		throw new UrlSourceError("FETCH_FAILED", `Could not resolve ${host}: ${errorText(e)}`);
	}
	if (addresses.length === 0) {
		throw new UrlSourceError("FETCH_FAILED", `${host} has no addresses`);
	}
	if (!addresses.every((a) => isPublicAddress(a) === true)) {
		throw blocked(`${host} resolves to an address that is not public`);
	}
}

function errorText(e: unknown): string {
	const cause = e instanceof Error && e.cause instanceof Error ? `: ${e.cause.message}` : "";
	return `${e instanceof Error ? e.message : String(e)}${cause}`;
}

/** Rejects with the abort reason when `signal` aborts; never resolves. */
export function whenAborted(signal: AbortSignal): Promise<never> {
	const aborted = new Promise<never>((_, reject) => {
		if (signal.aborted) reject(signal.reason);
		else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
	});
	aborted.catch(() => {});
	return aborted;
}

/** The abort reason when it is one of ours (a timeout), else a `FETCH_FAILED` for `e`. */
export function fetchError(e: unknown, signal: AbortSignal, context: string): UrlSourceError {
	if (e instanceof UrlSourceError) return e;
	if (signal.aborted && signal.reason instanceof UrlSourceError) return signal.reason;
	return new UrlSourceError("FETCH_FAILED", `${context}: ${errorText(e)}`);
}

export interface GuardedRequest {
	headers: Headers;
	/** Removed from the request once a redirect leaves the original origin. */
	credentialHeader?: string;
	signal: AbortSignal;
	/** Told each URL before it is fetched, so the caller knows the URL that answered. */
	onRequest?: (url: URL) => void;
}

/**
 * GETs `start`, following at most five redirects by hand and checking every URL, its host and
 * every address it resolves to before connecting. Returns the first response that is not a
 * redirect with a `Location`.
 */
export async function guardedFetch(
	start: string,
	request: GuardedRequest,
	net: NetOptions,
): Promise<Response> {
	const headers = new Headers(request.headers);
	const aborted = whenAborted(request.signal);
	let url = parseSourceUrl(start);
	for (let hop = 0; ; hop++) {
		const host = hostOf(url);
		try {
			await Promise.race([checkAddresses(url, net), aborted]);
		} catch (e) {
			throw fetchError(e, request.signal, `Could not resolve ${host}`);
		}
		let response: Response;
		request.onRequest?.(new URL(url.href));
		try {
			response = await net.fetch(url.href, {
				method: "GET",
				headers,
				redirect: "manual",
				signal: request.signal,
			});
		} catch (e) {
			throw fetchError(e, request.signal, `Could not fetch from ${host}`);
		}
		const location = REDIRECT_STATUSES.has(response.status)
			? response.headers.get("location")
			: null;
		if (location === null) return response;
		await response.body?.cancel().catch(() => {});
		if (hop === MAX_REDIRECTS) {
			throw new UrlSourceError("TOO_MANY_REDIRECTS", `More than ${MAX_REDIRECTS} redirects`);
		}
		let next: URL;
		try {
			next = parseSourceUrl(new URL(location, url).href);
		} catch (e) {
			throw e instanceof UrlSourceError ? e : blocked("A redirect points to an invalid URL");
		}
		if (request.credentialHeader !== undefined && next.origin !== url.origin) {
			headers.delete(request.credentialHeader);
		}
		url = next;
	}
}

/** What a provider call sends (M6d): always a POST with a string body. */
export interface PostInit {
	method: "POST";
	headers: Record<string, string>;
	body: string;
	signal?: AbortSignal | undefined;
}

/**
 * Statuses whose `Response` must have a null body. 101 is left out: `new Response` refuses it
 * outright, and a provider never switches protocols on a POST.
 */
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

/** Headers that describe the bytes on the wire, not the decoded bytes `readCapped` returns. */
const WIRE_HEADERS = ["content-encoding", "content-length"];

/** Reads a reply whole, refusing it as soon as more than `max` bytes have arrived. */
async function readCapped(response: Response, max: number): Promise<Uint8Array<ArrayBuffer>> {
	const reader = response.body?.getReader();
	if (!reader) return new Uint8Array(0);
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > max) {
			await reader.cancel().catch(() => {});
			throw new UrlSourceError("TOO_LARGE", `The reply is over ${max} bytes`);
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(total);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}
	return bytes;
}

/**
 * One POST to a model provider (M6d spec Ruling 48). The URL, its host and every address it
 * resolves to are checked once, as `guardedFetch` checks a source (skipped only under
 * `allowPrivateNetwork`); then the runtime's fetch is called once with `redirect: "manual"`,
 * whatever the caller passed, so a credential header never follows a redirect (spec Ruling 9). A
 * 3xx is returned, not followed; an opaque redirect or a status 0 reply is `FETCH_FAILED`. The
 * reply is read to its end inside this call, refused once it passes `maxResponseBytes`, and
 * returned as a new `Response` over its bytes, without the `content-encoding` and
 * `content-length` of the wire body: a caller's timer that stops when the fetch resolves (the
 * Anthropic SDK's) then covers the whole reply (plan Ruling 1, Fact V1c). Rejections of the fetch and of the body read, aborts and timeouts
 * included, and the signal's reason during DNS, are re-thrown as raised, never wrapped, so the
 * caller classifies them (Fact D8).
 */
export async function guardedRequest(
	url: string,
	init: PostInit,
	net: NetOptions,
	opts: { maxResponseBytes: number },
): Promise<Response> {
	const target = parseSourceUrl(url);
	const checked = checkAddresses(target, net);
	// The race reports a refusal; this keeps one that arrives after an abort from going unhandled.
	checked.catch(() => {});
	await (init.signal === undefined ? checked : Promise.race([checked, whenAborted(init.signal)]));
	const response = await net.fetch(target.href, {
		method: "POST",
		headers: init.headers,
		body: init.body,
		redirect: "manual",
		...(init.signal === undefined ? {} : { signal: init.signal }),
	});
	// A runtime that hides a manual redirect (`opaqueredirect`, status 0), or a network error
	// reply, cannot be rebuilt as a `Response`; refuse it by name, with no host in the message.
	if (response.type === "opaqueredirect" || response.status === 0) {
		await response.body?.cancel().catch(() => {});
		throw new UrlSourceError("FETCH_FAILED", "The provider's reply was a hidden redirect or empty");
	}
	const bytes = await readCapped(response, opts.maxResponseBytes);
	const headers = new Headers(response.headers);
	for (const name of WIRE_HEADERS) headers.delete(name);
	return new Response(NULL_BODY_STATUSES.has(response.status) ? null : bytes, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

/** What an extension's guarded fetch sends (connectors.md section 4.2): GET, or POST with a body. */
export interface ExtensionFetchInit {
	method: "GET" | "POST";
	headers: Record<string, string>;
	/** Only with POST. */
	body?: string | Uint8Array;
	signal?: AbortSignal;
}

/** `ProviderContext.fetch` and `createExtensionFetch()`: one guarded request, never redirected. */
export type ExtensionFetch = (url: string, init: ExtensionFetchInit) => Promise<Response>;

/**
 * The guarded fetch for hosts a user types into a provider's form (S3's endpoint, a GraphQL URL;
 * connectors.md section 4.2, D15). The URL, its host and every address it resolves to are checked
 * as a URL source's are (`parseSourceUrl`, `checkAddresses`; skipped only under
 * `allowPrivateNetwork`), then the runtime's fetch is called once with `redirect: "manual"`,
 * whatever the caller passed. The response is returned as it is, unbuffered (S3 downloads stream),
 * a 3xx included, never followed. An opaque redirect or a status 0 reply is `URL_BLOCKED`: the
 * runtime hid where it points, so it can't be checked. A refusal is a `UrlSourceError`
 * (`URL_BLOCKED`, or `FETCH_FAILED` for a name that doesn't resolve); the runtime's own rejections,
 * aborts and timeouts included, and the signal's reason during DNS, are re-thrown as raised, except
 * one that says nothing was sent, which is a `RequestNotSentError` with the same message and cause.
 */
export function extensionFetch(net: NetOptions): ExtensionFetch {
	return async (url, init) => {
		if (init.method !== "GET" && init.method !== "POST") {
			throw new Error("fluximporter: the extension fetch sends only GET or POST");
		}
		if (init.method === "GET" && init.body !== undefined) {
			throw new Error("fluximporter: the extension fetch sends a body only with POST");
		}
		let target: URL;
		try {
			target = parseSourceUrl(url);
			const checked = checkAddresses(target, net);
			// The race reports a refusal; this keeps one that arrives after an abort from going
			// unhandled.
			checked.catch(() => {});
			await (init.signal === undefined
				? checked
				: Promise.race([checked, whenAborted(init.signal)]));
		} catch (e) {
			if (e instanceof UrlSourceError) refusedBeforeSending.add(e);
			throw e;
		}
		let response: Response;
		try {
			response = await net.fetch(target.href, {
				method: init.method,
				headers: init.headers,
				// TypeScript's BodyInit takes only an ArrayBuffer-backed Uint8Array; fetch reads any.
				...(init.body === undefined ? {} : { body: init.body as BodyInit }),
				redirect: "manual",
				...(init.signal === undefined ? {} : { signal: init.signal }),
			});
		} catch (e) {
			// Connectors.md §10.5: a refresh may be retried only when nothing was sent.
			if (notSent(e)) {
				throw new RequestNotSentError((e as Error).message, { cause: (e as Error).cause });
			}
			throw e;
		}
		if (response.type === "opaqueredirect" || response.status === 0) {
			await response.body?.cancel().catch(() => {});
			throw blocked("The reply was a redirect the runtime hid, or empty; it can't be checked");
		}
		return response;
	};
}

/**
 * `extensionFetch` for an extension's own routes (pickers): the default resolver, and private
 * networks only as the site allows them (`allowPrivateNetwork()`, in development). Each call has
 * its own DNS cache on Workers (`dohResolver`): call it once per route call, not once per module.
 */
export function createExtensionFetch(): ExtensionFetch {
	return extensionFetch({
		resolver: defaultResolver(),
		allowPrivateNetwork: allowPrivateNetwork(),
		// A plain call: workerd rejects fetch() called as a method of another object.
		fetch: (input, init) => fetch(input, init),
	});
}

/** Node: the system resolver, every address (`node:dns` `lookup(…, { all: true })`). */
export const nodeResolver: Resolver = async (hostname) => {
	const { lookup } = await import("node:dns/promises");
	const answers = await lookup(hostname, { all: true, verbatim: true });
	return answers.map((a) => a.address);
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

/** One DoH query's addresses, and how many seconds the answer holds (0: don't keep it). */
interface DohAnswer {
	addresses: string[];
	ttl: number;
}

/**
 * The seconds a DoH answer holds: the lowest TTL of every record in its Answer and Authority
 * sections (a CNAME chain's, and for a name with no records of the type, the SOA that bounds that
 * negative answer). An answer with no record at all, or with a record without a positive TTL, is
 * not kept.
 */
function answerTtl(body: Record<string, unknown>): number {
	const records = [body.Answer, body.Authority].flatMap((section) =>
		Array.isArray(section) ? section : [],
	);
	if (records.length === 0) return 0;
	let ttl = Number.POSITIVE_INFINITY;
	for (const record of records) {
		const value = isRecord(record) ? record.TTL : undefined;
		if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
		ttl = Math.min(ttl, value);
	}
	return ttl;
}

/**
 * Workers: DNS over HTTPS (`cloudflare-dns.com`, A and AAAA in parallel); `node:dns` lookups fail
 * under workerd. NXDOMAIN gives no addresses; any other failure rejects.
 *
 * Each call makes a resolver with its own cache, so make one per route call or cron task
 * (`buildServices`), never one per module: a Worker on the Free plan has 50 subrequests per
 * invocation, and each lookup costs two. A host's addresses are kept for the answer's TTL, counted
 * from when they were asked for, and never longer than the resolver lives; concurrent lookups of
 * one host share one pair of queries. Only answers with addresses are kept, never a failure.
 * `checkAddresses` checks the addresses on every request, cached or not: the cache saves the
 * queries, not the check. AAAA can't be skipped: the runtime may connect to either family.
 */
export function dohResolver(
	fetchFn: typeof globalThis.fetch = (input, init) => globalThis.fetch(input, init),
	now: () => number = Date.now,
): Resolver {
	const query = async (name: string, type: "A" | "AAAA"): Promise<DohAnswer> => {
		const response = await fetchFn(`${DOH_URL}?${new URLSearchParams({ name, type })}`, {
			headers: { accept: "application/dns-json" },
			signal: AbortSignal.timeout(DOH_TIMEOUT_MS),
		});
		if (!response.ok) throw new Error(`DNS over HTTPS answered ${response.status}`);
		const body: unknown = await response.json();
		if (!isRecord(body)) throw new Error("DNS over HTTPS gave an invalid answer");
		if (body.Status === 3) return { addresses: [], ttl: 0 };
		if (body.Status !== 0) {
			throw new Error(`DNS over HTTPS failed with status ${String(body.Status)}`);
		}
		const want = type === "A" ? 1 : 28;
		const answers = Array.isArray(body.Answer) ? body.Answer : [];
		const addresses = answers.flatMap((a: unknown) =>
			isRecord(a) && a.type === want && typeof a.data === "string" ? [a.data] : [],
		);
		return { addresses, ttl: answerTtl(body) };
	};
	const cache = new Map<string, { addresses: string[]; expires: number }>();
	const pending = new Map<string, Promise<string[]>>();
	const lookup = async (hostname: string): Promise<string[]> => {
		const asked = now();
		const [a, aaaa] = await Promise.all([query(hostname, "A"), query(hostname, "AAAA")]);
		const addresses = [...a.addresses, ...aaaa.addresses];
		const ttl = Math.min(a.ttl, aaaa.ttl);
		if (addresses.length > 0 && ttl > 0) {
			cache.set(hostname, { addresses, expires: asked + ttl * 1000 });
		}
		return addresses;
	};
	return async (hostname) => {
		const hit = cache.get(hostname);
		if (hit !== undefined && now() < hit.expires) return [...hit.addresses];
		cache.delete(hostname);
		let answer = pending.get(hostname);
		if (answer === undefined) {
			answer = lookup(hostname).finally(() => pending.delete(hostname));
			pending.set(hostname, answer);
		}
		return [...(await answer)];
	};
}

export function defaultResolver(): Resolver {
	return onWorkers() ? dohResolver() : nodeResolver;
}
