import {
	EmDashUploads,
	type StagedUpload,
	stageUpload,
	type UploadStorage,
	UploadTooLargeError,
} from "../emdash/uploads.js";
import {
	fetchError,
	guardedFetch,
	type NetOptions,
	parseSourceUrl,
	type RemoteError,
	UrlSourceError,
	whenAborted,
} from "./net.js";
import { type PagedSource, type PageReply, pagedKey, readPages } from "./paging.js";
import type { TokenSource } from "./provider.js";

export const MIB = 1024 * 1024;
/**
 * Workers: the most one page of a paged fetch may be. A page is parsed whole (its text and its
 * object graph, often several times its size), so this keeps one page well inside the isolate's
 * memory (Ruling 34 I1).
 */
export const PAGED_PAGE_MAX_BYTES_WORKERS = 8 * MIB;

export interface FetchLimits {
	/** `maxSourceBytes`, the upload limit. */
	maxBytes: number;
	/** Until the final response's headers arrive, DNS and redirects included. */
	headersMs: number;
	/** For the whole download. */
	totalMs: number;
	/** Workers only: the most a body of unknown length may be buffered to learn its length. */
	bufferBytes: number;
}

export const FETCH_LIMITS = {
	headersMs: 15_000,
	totalMs: 120_000,
	bufferBytes: 32 * MIB,
} as const satisfies Omit<FetchLimits, "maxBytes">;

/** What a successful fetch saves on the source. */
export interface LastFetch {
	at: string;
	/** HTTP status of the final response. */
	status: number;
	etag?: string;
	lastModified?: string;
	sha256: string;
	bytes: number;
	uploadId: string;
	/**
	 * The records a completed job read from this content (`noteFetchRecords`). Absent until one
	 * has, and kept while a fetch finds the same content.
	 */
	records?: number;
	/**
	 * A source provider's change-detection state (the FTP and SFTP connectors: the chosen file's
	 * path, size and modification time). The core stores it and hands it back as `previous.state`;
	 * no tool or overview ever shows it. URL sources have none.
	 */
	state?: Record<string, string | number>;
	/**
	 * The page requests a URL source's fetch made: 1 without `source.paging` (a fetch without a
	 * template, such as `sources/fetch`, reads page 1 only). Absent on fetches saved before 0.10.0
	 * and on a source provider's.
	 */
	pages?: number;
	/**
	 * A paged fetch's `pagedKey` (sources/paging.ts): the format, records path and paging it was
	 * fetched with. Absent on a fetch of page 1 only, so a job whose template pages can tell its
	 * file is page 1 (Ruling 34 I6).
	 */
	paged?: string;
	/**
	 * The response's media type (its `Content-Type`, lowercased, without parameters), when it sent
	 * one; a 304 without one keeps the previous fetch's. The wizard proposes a format from it when
	 * the URL's path has no extension. Absent on a paged fetch, on a source provider's and on
	 * fetches saved before 0.11.2.
	 */
	contentType?: string;
	/**
	 * A source provider's fetch warnings (connectors.md D49): at most `FETCH_WARNINGS_MAX`, each at
	 * most `FETCH_WARNING_MAX_CHARS` characters, in the provider's order. Every job made from this
	 * fetch's file carries them. Absent when the fetch gave none; a provider never sees them in
	 * `previous`, and they never decide whether a fetch is unchanged.
	 */
	warnings?: string[];
}

/** The most warnings a fetch keeps (connectors.md D49). */
export const FETCH_WARNINGS_MAX = 20;
/** The longest fetch warning kept, in code points, as WordPress counts (connectors.md D49). */
export const FETCH_WARNING_MAX_CHARS = 500;

/**
 * A provider result's `warnings` as the core keeps them (connectors.md D49): the non-empty text
 * entries, the first `FETCH_WARNINGS_MAX`, each cut to `FETCH_WARNING_MAX_CHARS`; none for
 * anything that isn't a list. Never a failure: a warning only informs.
 */
export function fetchWarningsOf(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value
		.filter((w): w is string => typeof w === "string" && w.trim() !== "")
		.slice(0, FETCH_WARNINGS_MAX)
		.map((w) =>
			w.length <= FETCH_WARNING_MAX_CHARS ? w : [...w].slice(0, FETCH_WARNING_MAX_CHARS).join(""),
		);
}

/** A `Content-Type`'s media type, lowercased and without parameters; undefined when blank. */
export function mediaTypeOf(header: string | null): string | undefined {
	const type = header?.split(";")[0]?.trim().toLowerCase();
	return type ? type : undefined;
}

export interface Credential {
	header: string;
	value: string;
}

export interface DownloadInput {
	url: string;
	credential?: Credential;
	/**
	 * An OAuth credential's token source (connectors.md §10.5): every request sends
	 * `Authorization: Bearer <token>`, dropped on a redirect to another origin. After the fetch's
	 * first 401 the token is invalidated and that request sent once more; a 401 then is
	 * `AUTH_FAILED`.
	 */
	bearer?: TokenSource;
	/** The source's last successful fetch. */
	previous?: LastFetch;
	/** Skip the conditional headers and the hash comparison. */
	force: boolean;
	/**
	 * The template's `source.paging` with its format and records path: every page is fetched and
	 * merged into one staged file, and change detection uses only its SHA-256.
	 */
	paged?: PagedSource | undefined;
}

export interface DownloadResult {
	changed: boolean;
	fetch: LastFetch;
}

export interface FetcherDeps {
	storage: UploadStorage;
	net: NetOptions;
	limits: FetchLimits;
	/** Workers: storage needs the body's length up front (R2 through `FixedLengthStream`). */
	workers: boolean;
	now: () => number;
}

/** The declared length, or `undefined` when there is none or it does not describe the body. */
export function bodyLength(headers: Headers): number | undefined {
	const encoding = headers.get("content-encoding");
	// fetch() decodes a compressed body, so its Content-Length no longer matches (Fact W1).
	if (encoding !== null && encoding.trim().toLowerCase() !== "identity") return undefined;
	const text = headers.get("content-length");
	if (text === null || !/^\d+$/.test(text.trim())) return undefined;
	const length = Number(text.trim());
	return Number.isSafeInteger(length) ? length : undefined;
}

/**
 * Passes `body` through until `signal` aborts. Any failure while reading becomes a
 * `UrlSourceError` (`FETCH_FAILED`, or the timeout that aborted the signal), recorded in
 * `failure.error` because storage adapters wrap stream errors in their own
 * (`EmDashStorageError` "UPLOAD_FAILED" from LocalStorage and R2), so the caller can still tell
 * a broken download from a storage error.
 */
function guardBody(
	body: ReadableStream<Uint8Array>,
	signal: AbortSignal,
	failure: { error?: UrlSourceError },
): ReadableStream<Uint8Array> {
	const reader = body.getReader();
	const aborted = whenAborted(signal);
	return new ReadableStream<Uint8Array>(
		{
			async pull(controller) {
				try {
					const { done, value } = await Promise.race([reader.read(), aborted]);
					if (done) controller.close();
					else controller.enqueue(value);
				} catch (e) {
					reader.cancel().catch(() => {});
					failure.error = fetchError(e, signal, "The download failed");
					controller.error(failure.error);
				}
			},
			cancel(reason) {
				return reader.cancel(reason);
			},
		},
		{ highWaterMark: 0 },
	);
}

const tooLarge = (limit: number) =>
	new UrlSourceError("TOO_LARGE", `The response is larger than the limit of ${limit} bytes`);
const pagesTooLarge = (limit: number) =>
	new UrlSourceError("TOO_LARGE", `The pages are larger than the limit of ${limit} bytes in all`);
const pageTooLarge = (limit: number) =>
	new UrlSourceError(
		"TOO_LARGE",
		`A page is larger than ${limit} bytes, the most one page may be on Workers`,
	);

/**
 * Workers, unknown length: reads the body into memory (at most `bufferBytes`), then stages it
 * with its length. Larger bodies fail with `LENGTH_REQUIRED`, or `TOO_LARGE` past `maxBytes`.
 * Chunks are handed to storage as they are, and dropped as storage reads them, so the body is
 * held once.
 */
async function stageBuffered(
	storage: UploadStorage,
	body: ReadableStream<Uint8Array>,
	limits: FetchLimits,
): Promise<StagedUpload> {
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > limits.maxBytes || total > limits.bufferBytes) {
			await reader.cancel().catch(() => {});
			if (total > limits.maxBytes) throw tooLarge(limits.maxBytes);
			throw new UrlSourceError(
				"LENGTH_REQUIRED",
				`The response has no usable Content-Length and is larger than ${limits.bufferBytes} bytes, the most Workers can buffer`,
			);
		}
		chunks.push(value);
	}
	const buffered = new ReadableStream<Uint8Array>(
		{
			pull(controller) {
				const chunk = chunks.shift();
				if (chunk) controller.enqueue(chunk);
				else controller.close();
			},
			cancel() {
				chunks.length = 0;
			},
		},
		{ highWaterMark: 0 },
	);
	return stageUpload(storage, buffered, limits.maxBytes, total);
}

/**
 * Stages `body` under a new upload ID within `limits`: more than `maxBytes` is `TOO_LARGE`. On
 * Workers a body of unknown `length` is buffered first (`stageBuffered`). URL sources and source
 * providers stage through this.
 */
export async function stageWithinLimits(
	deps: Pick<FetcherDeps, "storage" | "limits" | "workers">,
	body: ReadableStream<Uint8Array>,
	length: number | undefined,
): Promise<StagedUpload> {
	try {
		return deps.workers && length === undefined
			? await stageBuffered(deps.storage, body, deps.limits)
			: await stageUpload(deps.storage, body, deps.limits.maxBytes, length);
	} catch (e) {
		if (e instanceof UploadTooLargeError) throw tooLarge(deps.limits.maxBytes);
		throw e;
	}
}

function validators(
	headers: Headers,
	previous?: LastFetch,
): Pick<LastFetch, "etag" | "lastModified"> {
	const etag = headers.get("etag") ?? previous?.etag;
	const lastModified = headers.get("last-modified") ?? previous?.lastModified;
	return {
		...(etag === null || etag === undefined ? {} : { etag }),
		...(lastModified === null || lastModified === undefined ? {} : { lastModified }),
	};
}

/**
 * Downloads `input.url` into a new staged upload, or reports it unchanged: a `304` to the
 * conditional request, or a body with the previous SHA-256. Either needs the previous staged
 * upload to still exist; without it (or with `force`) the fetch is unconditional and always
 * changed.
 */
export async function downloadSource(
	deps: FetcherDeps,
	input: DownloadInput,
): Promise<DownloadResult> {
	const { limits } = deps;
	const uploads = new EmDashUploads(deps.storage);
	const previous =
		input.previous && !input.force && (await uploads.exists(input.previous.uploadId))
			? input.previous
			: undefined;

	if (input.paged) return downloadPaged(deps, input, input.paged, previous, uploads);

	const headers = credentialHeaders(input.credential);
	if (previous?.etag !== undefined) headers.set("if-none-match", previous.etag);
	if (previous?.lastModified !== undefined) headers.set("if-modified-since", previous.lastModified);
	const conditional = headers.has("if-none-match") || headers.has("if-modified-since");

	const total = totalTimeout(limits);
	const send = sender(deps, input, total.controller.signal);
	try {
		const response = await send(input.url, headers);
		const at = new Date(deps.now()).toISOString();

		const contentType = mediaTypeOf(response.headers.get("content-type"));
		if (response.status === 304 && previous && conditional) {
			await response.body?.cancel().catch(() => {});
			return {
				changed: false,
				fetch: {
					...previous,
					at,
					status: 304,
					...validators(response.headers, previous),
					pages: 1,
					...(contentType === undefined ? {} : { contentType }),
				},
			};
		}
		await refuseFailure(response);

		const length = bodyLength(response.headers);
		if (length !== undefined && length > limits.maxBytes) {
			await response.body?.cancel().catch(() => {});
			throw tooLarge(limits.maxBytes);
		}
		const failure: { error?: UrlSourceError } = {};
		const body = guardBody(
			response.body ?? new Blob([]).stream(),
			total.controller.signal,
			failure,
		);
		let staged: StagedUpload;
		try {
			staged = await stageWithinLimits(deps, body, length);
		} catch (e) {
			if (failure.error) throw failure.error;
			if (e instanceof Error && e.cause instanceof UrlSourceError) throw e.cause;
			throw e;
		}

		const fetched: LastFetch = {
			at,
			status: response.status,
			...validators(response.headers),
			sha256: staged.sha256,
			bytes: staged.bytes,
			uploadId: staged.uploadId,
			pages: 1,
			...(contentType === undefined ? {} : { contentType }),
		};
		return await sameAsPrevious(uploads, fetched, previous);
	} finally {
		clearTimeout(total.timer);
	}
}

const AUTH_REFUSED = () =>
	new UrlSourceError(
		"AUTH_FAILED",
		"The server refused a fresh OAuth token; reconnect the credential, or check its scope",
	);

/**
 * One request of a fetch, through `guardedFetch` with its own 15 s until the headers, and the
 * fetch's credential: a header credential's header, or an OAuth Bearer token from `input.bearer`.
 * The token is got before the request's clock starts; the fetch's total still covers it.
 */
function sender(
	deps: FetcherDeps,
	input: DownloadInput,
	total: AbortSignal,
): (url: string, headers: Headers) => Promise<Response> {
	const once = async (url: string, headers: Headers, credentialHeader: string | undefined) => {
		const untilHeaders = new AbortController();
		const timer = headersTimeout(untilHeaders, deps.limits);
		try {
			return await guardedFetch(
				url,
				{
					headers,
					signal: AbortSignal.any([total, untilHeaders.signal]),
					...(credentialHeader === undefined ? {} : { credentialHeader }),
				},
				deps.net,
			);
		} finally {
			clearTimeout(timer);
		}
	};
	const bearer = input.bearer;
	if (!bearer) return (url, headers) => once(url, headers, input.credential?.header);
	const aborted = whenAborted(total);
	let invalidated = false;
	const withToken = async (headers: Headers, token: Promise<string>) => {
		const value = await Promise.race([token, aborted]);
		const sent = new Headers(headers);
		try {
			sent.set("authorization", `Bearer ${value}`);
		} catch {
			// The runtime's message may quote the token.
			throw new UrlSourceError("FETCH_FAILED", "The OAuth token could not be sent");
		}
		return sent;
	};
	return async (url, headers) => {
		const first = await once(url, await withToken(headers, bearer.get()), "authorization");
		if (first.status !== 401) return first;
		await first.body?.cancel().catch(() => {});
		if (invalidated) throw AUTH_REFUSED();
		invalidated = true;
		const again = await once(url, await withToken(headers, bearer.invalidate()), "authorization");
		if (again.status === 401) {
			await again.body?.cancel().catch(() => {});
			throw AUTH_REFUSED();
		}
		return again;
	};
}

/** The request headers with the source's credential, if any. */
function credentialHeaders(credential: Credential | undefined): Headers {
	const headers = new Headers();
	if (credential) {
		try {
			headers.set(credential.header, credential.value);
		} catch {
			// The runtime's message may quote the value.
			throw new UrlSourceError("FETCH_FAILED", "The credential header could not be sent");
		}
	}
	return headers;
}

/** Aborts after `totalMs`, the limit for the whole fetch (every page of a paged one). */
function totalTimeout(limits: FetchLimits) {
	const controller = new AbortController();
	const timer = setTimeout(
		() =>
			controller.abort(
				new UrlSourceError(
					"FETCH_FAILED",
					`The download did not finish within ${limits.totalMs / 1000} s`,
				),
			),
		limits.totalMs,
	);
	return { controller, timer };
}

/** Aborts `controller` after `headersMs`, the limit until a response's headers arrive. */
function headersTimeout(controller: AbortController, limits: FetchLimits) {
	return setTimeout(
		() =>
			controller.abort(
				new UrlSourceError("FETCH_FAILED", `No response within ${limits.headersMs / 1000} s`),
			),
		limits.headersMs,
	);
}

/** `HTTP_ERROR` for a status outside 2xx, with the error a JSON reply names. */
async function refuseFailure(response: Response): Promise<void> {
	if (response.status >= 200 && response.status <= 299) return;
	const remote = await readRemoteError(response);
	throw new UrlSourceError(
		"HTTP_ERROR",
		`The server answered HTTP ${response.status}${remote ? `: ${remote.code}: ${remote.message}` : ""}`,
		response.status,
		remote,
	);
}

/**
 * The fetch's result: unchanged, on the previous fetch's file (whose `records` it keeps), when
 * the new file has the same SHA-256 and the previous one still exists; the new copy is deleted.
 */
async function sameAsPrevious(
	uploads: EmDashUploads,
	fetched: LastFetch,
	previous: LastFetch | undefined,
): Promise<DownloadResult> {
	if (previous && fetched.sha256 === previous.sha256 && (await uploads.exists(previous.uploadId))) {
		await uploads.delete(fetched.uploadId);
		const records = previous.records === undefined ? {} : { records: previous.records };
		return { changed: false, fetch: { ...fetched, uploadId: previous.uploadId, ...records } };
	}
	return { changed: true, fetch: fetched };
}

/**
 * Reads a page's body whole, refusing it with `tooBig` once it passes `max` bytes. `aborted` is
 * the fetch's one promise for its total signal, so no page adds a listener to it.
 */
async function readPageBody(
	body: ReadableStream<Uint8Array>,
	signal: AbortSignal,
	aborted: Promise<never>,
	max: number,
	tooBig: () => UrlSourceError,
): Promise<Uint8Array> {
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		for (;;) {
			const { done, value } = await Promise.race([reader.read(), aborted]);
			if (done) break;
			size += value.byteLength;
			if (size > max) throw tooBig();
			chunks.push(value);
		}
	} catch (e) {
		reader.cancel().catch(() => {});
		throw fetchError(e, signal, "The download failed");
	}
	if (chunks.length === 1) return chunks[0] as Uint8Array;
	const bytes = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}
	return bytes;
}

/** The merged file's chunks as a stream, each handed over once and then dropped. */
function chunkStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
	return new ReadableStream<Uint8Array>(
		{
			pull(controller) {
				const chunk = chunks.shift();
				if (chunk) controller.enqueue(chunk);
				else controller.close();
			},
			cancel() {
				chunks.length = 0;
			},
		},
		{ highWaterMark: 0 },
	);
}

/**
 * A paged fetch (`source.paging`, docs/shared/template-format.md §10 and connectors.md §4-§6):
 * every page goes through `guardedFetch` (its address checks and redirect rules) with the
 * credential, and none sends a validator. The 120 s total and `maxBytes` cover all pages
 * together; each page has its own 15 s until its headers. The pages are merged in memory, at
 * most `maxBytes` received in all, and staged as one file with its length; any failure stages
 * nothing. Unchanged only when the merged SHA-256 equals the previous fetch's.
 *
 * On Workers everything is held in the isolate's memory, so the pages together may be at most
 * `bufferBytes` when that is below `maxBytes` (as an XLSX conversion is), and each page at most
 * `PAGED_PAGE_MAX_BYTES_WORKERS` (Ruling 34 I1). Either is `TOO_LARGE`, saved as `lastError`.
 */
async function downloadPaged(
	deps: FetcherDeps,
	input: DownloadInput,
	paged: PagedSource,
	previous: LastFetch | undefined,
	uploads: EmDashUploads,
): Promise<DownloadResult> {
	const { limits } = deps;
	const source = parseSourceUrl(input.url);
	const headers = credentialHeaders(input.credential);
	const total = totalTimeout(limits);
	const aborted = whenAborted(total.controller.signal);
	const allowed = deps.workers ? Math.min(limits.maxBytes, limits.bufferBytes) : limits.maxBytes;
	const perPage = deps.workers ? PAGED_PAGE_MAX_BYTES_WORKERS : Number.POSITIVE_INFINITY;
	let received = 0;
	const send = sender(deps, input, total.controller.signal);
	const get = async (url: URL): Promise<PageReply> => {
		const response = await send(url.href, headers);
		await refuseFailure(response);
		const left = allowed - received;
		// The smaller limit names the failure: one page, or the pages in all.
		const tooBig = () => (perPage < left ? pageTooLarge(perPage) : pagesTooLarge(allowed));
		const length = bodyLength(response.headers);
		if (length !== undefined && length > Math.min(left, perPage)) {
			await response.body?.cancel().catch(() => {});
			throw tooBig();
		}
		const body = response.body ?? new Blob([]).stream();
		const signal = total.controller.signal;
		const bytes = await readPageBody(body, signal, aborted, Math.min(left, perPage), tooBig);
		received += bytes.length;
		return { status: response.status, headers: response.headers, bytes };
	};
	try {
		const read = await readPages(paged, source, get);
		// The merged file can be larger than the bytes received (`1e3` is written `1000`): the
		// limit is on what was received (connectors.md §5).
		const staged = await stageUpload(
			deps.storage,
			chunkStream(read.chunks),
			read.bytes,
			read.bytes,
		);
		const fetched: LastFetch = {
			at: new Date(deps.now()).toISOString(),
			status: read.status,
			sha256: staged.sha256,
			bytes: staged.bytes,
			uploadId: staged.uploadId,
			pages: read.pages,
			paged: pagedKey(paged),
		};
		return await sameAsPrevious(uploads, fetched, previous);
	} finally {
		clearTimeout(total.timer);
	}
}

/** The most of a failed reply's body that is read for the error it names. */
export const REMOTE_ERROR_MAX_BYTES = 8192;
const REMOTE_MESSAGE_MAX_CHARS = 500;
/** Control, bidi and other format characters (Unicode Cc and Cf), which can reorder or hide text. */
const UNSAFE_CHAR = /^[\p{Cc}\p{Cf}]$/u;
const REMOTE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * The `{ error: { code, message } }` a JSON error reply carries, or undefined for any other
 * reply. Reads at most `REMOTE_ERROR_MAX_BYTES` and cancels the rest; the body is released either way.
 */
async function readRemoteError(response: Response): Promise<RemoteError | undefined> {
	const body = response.body;
	if (!body) return undefined;
	if (!(response.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
		await body.cancel().catch(() => {});
		return undefined;
	}
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > REMOTE_ERROR_MAX_BYTES) return undefined;
			chunks.push(value);
		}
	} catch {
		return undefined;
	} finally {
		await reader.cancel().catch(() => {});
	}
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	try {
		const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
		const error = (parsed as { error?: { code?: unknown; message?: unknown } } | null)?.error;
		if (typeof error?.code !== "string" || !REMOTE_CODE.test(error.code)) return undefined;
		if (typeof error.message !== "string") return undefined;
		const message = [...error.message]
			.filter((c) => !UNSAFE_CHAR.test(c))
			.slice(0, REMOTE_MESSAGE_MAX_CHARS)
			.join("");
		if (message === "") return undefined;
		return { code: error.code, message };
	} catch {
		return undefined;
	}
}
