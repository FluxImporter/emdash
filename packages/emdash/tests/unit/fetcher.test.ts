import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { uploadKey } from "../../src/emdash/uploads.js";
import {
	type DownloadInput,
	downloadSource,
	type FetcherDeps,
	type FetchLimits,
	type LastFetch,
	MIB,
	PAGED_PAGE_MAX_BYTES_WORKERS,
	REMOTE_ERROR_MAX_BYTES,
} from "../../src/sources/fetcher.js";
import { UrlSourceError } from "../../src/sources/net.js";
import { pagedKey } from "../../src/sources/paging.js";
import { FakeStorage, WrappingStorage } from "./fakes.js";
import { streamOf } from "./helpers.js";

const URL_A = "https://feeds.example.com/products.csv";
const BODY = "sku,Name\nA,One\nB,Two\n";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const NOW = Date.parse("2026-10-26T09:00:00Z");

type Handler = (request: { headers: Headers; signal: AbortSignal }) => Response | Promise<Response>;

function setup(
	handler: Handler,
	opts: { workers?: boolean; limits?: Partial<FetchLimits>; storage?: FakeStorage } = {},
) {
	const storage = opts.storage ?? new FakeStorage();
	const requests: Headers[] = [];
	const deps: FetcherDeps = {
		storage,
		net: {
			allowPrivateNetwork: false,
			resolver: async () => ["93.184.215.14"],
			fetch: async (input, init) => {
				expect(String(input)).toBe(URL_A);
				const headers = new Headers(init?.headers);
				requests.push(headers);
				return handler({ headers, signal: init?.signal as AbortSignal });
			},
		},
		limits: {
			maxBytes: 1000,
			headersMs: 15_000,
			totalMs: 120_000,
			bufferBytes: 500,
			...opts.limits,
		},
		workers: opts.workers ?? false,
		now: () => NOW,
	};
	const staged = () =>
		[...storage.files.entries()].map(([key, file]) => [key, new TextDecoder().decode(file.bytes)]);
	return { deps, storage, requests, staged };
}

const csv = (body: string, headers: Record<string, string> = {}, status = 200) =>
	new Response(streamOf(body, 4), { status, headers });

/** Stages `text` as the previous fetch's upload, as an earlier fetch would have. */
async function previousFetch(
	deps: FetcherDeps,
	text: string,
	extra: Partial<LastFetch> = {},
): Promise<LastFetch> {
	const first = await downloadSource(
		{ ...deps, net: { ...deps.net, fetch: async () => csv(text) } },
		{ url: URL_A, force: false },
	);
	return { ...first.fetch, ...extra };
}

const run = (deps: FetcherDeps, input: Partial<DownloadInput> = {}) =>
	downloadSource(deps, { url: URL_A, force: false, ...input });

async function failure(promise: Promise<unknown>): Promise<UrlSourceError> {
	const error = await promise.then(
		() => {
			throw new Error("expected a rejection");
		},
		(e: unknown) => e,
	);
	expect(error).toBeInstanceOf(UrlSourceError);
	return error as UrlSourceError;
}

describe("downloadSource", () => {
	it("stages the body with its hash, validators and status, sending the credential", async () => {
		const { deps, requests, staged } = setup(() =>
			csv(BODY, { etag: '"v1"', "last-modified": "Mon, 26 Oct 2026 08:00:00 GMT" }),
		);
		const result = await run(deps, {
			credential: { header: "Authorization", value: "Bearer t0k" },
		});
		expect(result).toEqual({
			changed: true,
			fetch: {
				at: "2026-10-26T09:00:00.000Z",
				status: 200,
				etag: '"v1"',
				lastModified: "Mon, 26 Oct 2026 08:00:00 GMT",
				sha256: sha(BODY),
				bytes: BODY.length,
				uploadId: expect.any(String),
				pages: 1,
			},
		});
		expect(staged()).toEqual([[uploadKey(result.fetch.uploadId), BODY]]);
		expect(Object.fromEntries(requests[0]!.entries())).toEqual({ authorization: "Bearer t0k" });
	});

	it("fails with FETCH_FAILED, without the value, when the credential header cannot be set", async () => {
		const { deps, requests } = setup(() => csv(BODY));
		const error = await failure(
			run(deps, { credential: { header: "Authorization", value: "Bearer s3cret\nX: 1" } }),
		);
		expect(error).toEqual(
			new UrlSourceError("FETCH_FAILED", "The credential header could not be sent"),
		);
		expect(String(error.cause ?? "")).not.toContain("s3cret");
		expect(requests).toEqual([]);
	});

	it("sends the validators of the last fetch and reports a 304 as unchanged", async () => {
		const { deps, requests, staged } = setup(() => new Response(null, { status: 304 }));
		const previous = await previousFetch(deps, BODY, {
			etag: 'W/"v1"',
			lastModified: "Mon, 26 Oct 2026 08:00:00 GMT",
		});
		const result = await run(deps, { previous });
		expect(Object.fromEntries(requests[0]!.entries())).toEqual({
			"if-none-match": 'W/"v1"',
			"if-modified-since": "Mon, 26 Oct 2026 08:00:00 GMT",
		});
		expect(result).toEqual({ changed: false, fetch: { ...previous, status: 304 } });
		expect(staged()).toHaveLength(1);
	});

	it("keeps a new validator that comes with a 304", async () => {
		const { deps } = setup(() => new Response(null, { status: 304, headers: { etag: '"v2"' } }));
		const previous = await previousFetch(deps, BODY, { etag: '"v1"' });
		expect((await run(deps, { previous })).fetch.etag).toBe('"v2"');
	});

	it("saves the response's media type, lowercased and without parameters", async () => {
		const { deps } = setup(() =>
			csv('{"a":1}\n', { "content-type": "Application/JSONL ; charset=utf-8" }),
		);
		expect((await run(deps)).fetch.contentType).toBe("application/jsonl");
	});

	it("saves no media type when the server sends none, or a blank one", async () => {
		const { deps } = setup(() => csv(BODY));
		expect((await run(deps)).fetch).not.toHaveProperty("contentType");
		const blank = setup(() => csv(BODY, { "content-type": " ; charset=utf-8" }));
		expect((await run(blank.deps)).fetch).not.toHaveProperty("contentType");
	});

	it("keeps the previous media type through a 304, unless the 304 sends one", async () => {
		const { deps } = setup(() => new Response(null, { status: 304 }));
		const previous = await previousFetch(deps, BODY, {
			etag: '"v1"',
			contentType: "application/jsonl",
		});
		expect((await run(deps, { previous })).fetch.contentType).toBe("application/jsonl");
		const sent = setup(
			() => new Response(null, { status: 304, headers: { "content-type": "text/csv" } }),
		);
		const before = await previousFetch(sent.deps, BODY, {
			etag: '"v1"',
			contentType: "application/jsonl",
		});
		expect((await run(sent.deps, { previous: before })).fetch.contentType).toBe("text/csv");
	});

	it("has no media type after a 304 when the previous fetch saved none (fetched before 0.11.2)", async () => {
		const { deps } = setup(() => new Response(null, { status: 304 }));
		const previous = await previousFetch(deps, BODY, { etag: '"v1"' });
		expect(previous).not.toHaveProperty("contentType");
		expect((await run(deps, { previous })).fetch).not.toHaveProperty("contentType");
	});

	it("reports the same body as unchanged and deletes the new copy", async () => {
		const { deps, requests, staged } = setup(() => csv(BODY));
		const previous = await previousFetch(deps, BODY);
		const result = await run(deps, { previous });
		expect(Object.fromEntries(requests[0]!.entries())).toEqual({});
		expect(result).toEqual({ changed: false, fetch: { ...previous, status: 200 } });
		expect(staged()).toEqual([[uploadKey(previous.uploadId), BODY]]);
	});

	it("reports a different body as changed and keeps both files", async () => {
		const { deps, staged } = setup(() => csv(`${BODY}C,Three\n`));
		const previous = await previousFetch(deps, BODY);
		const result = await run(deps, { previous });
		expect(result.changed).toBe(true);
		expect(result.fetch.uploadId).not.toBe(previous.uploadId);
		expect(staged()).toHaveLength(2);
	});

	it("with force sends no validators and reports the same body as changed", async () => {
		const { deps, requests, staged } = setup(() => csv(BODY));
		const previous = await previousFetch(deps, BODY, { etag: '"v1"' });
		const result = await run(deps, { previous, force: true });
		expect(Object.fromEntries(requests[0]!.entries())).toEqual({});
		expect(result.changed).toBe(true);
		expect(staged()).toHaveLength(2);
	});

	it("fetches in full when the previous upload is gone, even if the body is the same", async () => {
		const { deps, storage, requests } = setup(() => csv(BODY));
		const previous = await previousFetch(deps, BODY, { etag: '"v1"' });
		await storage.delete(uploadKey(previous.uploadId));
		const result = await run(deps, { previous });
		expect(Object.fromEntries(requests[0]!.entries())).toEqual({});
		expect(result.changed).toBe(true);
		expect(result.fetch.uploadId).not.toBe(previous.uploadId);
	});

	it("treats a 304 as an HTTP error when the previous fetch had no validators to send", async () => {
		const { deps, requests } = setup(() => new Response(null, { status: 304 }));
		const previous = await previousFetch(deps, BODY);
		expect(await failure(run(deps, { previous }))).toEqual(
			new UrlSourceError("HTTP_ERROR", "The server answered HTTP 304", 304),
		);
		expect(Object.fromEntries(requests[0]!.entries())).toEqual({});
	});

	it("treats a 304 to an unconditional request as an HTTP error", async () => {
		const { deps } = setup(() => new Response(null, { status: 304 }));
		expect(await failure(run(deps))).toEqual(
			new UrlSourceError("HTTP_ERROR", "The server answered HTTP 304", 304),
		);
	});

	it.each([404, 401, 500])("fails with HTTP_ERROR on %i and stages nothing", async (status) => {
		let cancelled = false;
		const body = new ReadableStream({
			cancel() {
				cancelled = true;
			},
		});
		const { deps, staged } = setup(() => new Response(body, { status }));
		expect(await failure(run(deps))).toEqual(
			new UrlSourceError("HTTP_ERROR", `The server answered HTTP ${status}`, status),
		);
		expect(cancelled).toBe(true);
		expect(staged()).toEqual([]);
	});

	describe("a failed fetch with a Relay error body", () => {
		const json = { "content-type": "application/json" };
		const failWith = async (status: number, headers: Record<string, string>, body: string) => {
			const { deps } = setup(() => new Response(body, { status, headers }));
			return failure(run(deps));
		};
		const withMessage = (message: string) => JSON.stringify({ error: { code: "BAD", message } });

		it("shows Relay's code and message", async () => {
			const e = await failWith(
				502,
				json,
				'{"error":{"code":"CONNECT_FAILED","message":"Could not reach files.example.com:21"}}',
			);
			expect(e).toMatchObject({
				code: "HTTP_ERROR",
				httpStatus: 502,
				remote: { code: "CONNECT_FAILED", message: "Could not reach files.example.com:21" },
			});
			expect(e.message).toBe(
				"The server answered HTTP 502: CONNECT_FAILED: Could not reach files.example.com:21",
			);
		});

		it("ignores a body that isn't JSON", async () => {
			const e = await failWith(500, { "content-type": "text/html" }, "<h1>x</h1>");
			expect(e.remote).toBeUndefined();
			expect(e.message).toBe("The server answered HTTP 500");
		});

		it("reads at most 8 KiB of the body", async () => {
			let pulled = 0;
			const body = new ReadableStream<Uint8Array>({
				pull(controller) {
					pulled += 1024;
					controller.enqueue(new Uint8Array(1024).fill(32));
				},
			});
			const { deps } = setup(() => new Response(body, { status: 502, headers: json }));
			expect((await failure(run(deps))).remote).toBeUndefined();
			expect(pulled).toBeLessThanOrEqual(REMOTE_ERROR_MAX_BYTES + 2048);
			const big = await failWith(502, json, " ".repeat(1_000_000) + withMessage("late"));
			expect(big.remote).toBeUndefined();
		});

		it("strips control characters and cuts the message at 500 characters", async () => {
			const e = await failWith(502, json, withMessage("a\u0007".repeat(600)));
			expect(e.remote?.message).toHaveLength(500);
			expect(e.remote?.message).not.toContain("\u0007");
		});

		it("cuts by code point, so it never leaves half a surrogate pair", async () => {
			const e = await failWith(502, json, withMessage("\u{1F600}".repeat(600)));
			expect([...(e.remote?.message ?? "")]).toHaveLength(500);
			expect(e.remote?.message).toBe("\u{1F600}".repeat(500));
		});

		it("strips bidi and other format characters", async () => {
			const e = await failWith(502, json, withMessage("a\u200Eb\u202Ec\u2066d\u2069e\u200F"));
			expect(e.remote?.message).toBe("abcde");
		});

		it("drops remote, and the trailing separator, when the message is empty after stripping", async () => {
			const e = await failWith(502, json, withMessage("\u0007\u202E"));
			expect(e.remote).toBeUndefined();
			expect(e.message).toBe("The server answered HTTP 502");
		});

		it("ignores a message that isn't a string", async () => {
			const e = await failWith(502, json, '{"error":{"code":"BAD","message":42}}');
			expect(e.remote).toBeUndefined();
		});

		it("accepts application/json with a charset", async () => {
			const e = await failWith(
				502,
				{ "content-type": "application/json; charset=utf-8" },
				withMessage("m"),
			);
			expect(e.remote).toEqual({ code: "BAD", message: "m" });
		});

		it("refuses a code that isn't UPPER_SNAKE", async () => {
			const e = await failWith(502, json, '{"error":{"code":"x y","message":"m"}}');
			expect(e.remote).toBeUndefined();
		});
	});

	it("refuses a Content-Length over the limit before reading the body", async () => {
		let pulls = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulls++;
				controller.enqueue(new Uint8Array(10));
			},
		});
		const { deps, staged } = setup(
			() => new Response(body, { headers: { "content-length": "1001" } }),
		);
		expect(await failure(run(deps))).toEqual(
			new UrlSourceError("TOO_LARGE", "The response is larger than the limit of 1000 bytes"),
		);
		expect(pulls).toBeLessThanOrEqual(1);
		expect(staged()).toEqual([]);
	});

	it("cuts a body without a length at the limit and deletes the partial upload", async () => {
		const { deps, staged } = setup(() => csv("x".repeat(1001)));
		expect((await failure(run(deps))).code).toBe("TOO_LARGE");
		expect(staged()).toEqual([]);
	});

	it("ignores a Content-Length that comes with a Content-Encoding", async () => {
		// fetch() has already decoded the body, so the header gives the compressed size.
		const body = "y".repeat(900);
		const { deps, staged } = setup(() =>
			csv(body, { "content-encoding": "gzip", "content-length": "40" }),
		);
		const result = await run(deps);
		expect(result.fetch.bytes).toBe(900);
		expect(staged()).toEqual([[uploadKey(result.fetch.uploadId), body]]);
	});

	it("fails with FETCH_FAILED when no response arrives in time", async () => {
		const { deps, staged } = setup(
			({ signal }) =>
				new Promise<Response>((_, reject) =>
					signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
				),
			{ limits: { headersMs: 30 } },
		);
		expect(await failure(run(deps))).toEqual(
			new UrlSourceError("FETCH_FAILED", "No response within 0.03 s"),
		);
		expect(staged()).toEqual([]);
	});

	it("fails with FETCH_FAILED when the download takes too long, and deletes the partial upload", async () => {
		const stalled = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode("sku,Name\n"));
			},
			pull: () => new Promise(() => {}),
		});
		const { deps, staged } = setup(() => new Response(stalled), {
			limits: { headersMs: 20, totalMs: 60 },
		});
		expect(await failure(run(deps))).toEqual(
			new UrlSourceError("FETCH_FAILED", "The download did not finish within 0.06 s"),
		);
		expect(staged()).toEqual([]);
	});

	it("fails with FETCH_FAILED when the connection breaks mid-body", async () => {
		let sent = false;
		const broken = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (sent) controller.error(new TypeError("terminated"));
				else controller.enqueue(new TextEncoder().encode("sku,Name\n"));
				sent = true;
			},
		});
		const { deps, staged } = setup(() => new Response(broken));
		expect(await failure(run(deps))).toEqual(
			new UrlSourceError("FETCH_FAILED", "The download failed: terminated"),
		);
		expect(staged()).toEqual([]);
	});
});

describe("downloadSource with a storage adapter that wraps stream errors", () => {
	it("reports a download that times out mid-body as FETCH_FAILED and deletes the partial upload", async () => {
		const stalled = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode("sku,Name\n"));
			},
			pull: () => new Promise(() => {}),
		});
		const { deps, staged } = setup(() => new Response(stalled), {
			storage: new WrappingStorage(),
			limits: { headersMs: 20, totalMs: 60 },
		});
		expect(await failure(run(deps))).toEqual(
			new UrlSourceError("FETCH_FAILED", "The download did not finish within 0.06 s"),
		);
		expect(staged()).toEqual([]);
	});

	it("reports a connection reset mid-body as FETCH_FAILED and deletes the partial upload", async () => {
		let sent = false;
		const broken = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (sent) controller.error(new TypeError("terminated"));
				else controller.enqueue(new TextEncoder().encode("sku,Name\n"));
				sent = true;
			},
		});
		const { deps, staged } = setup(() => new Response(broken), { storage: new WrappingStorage() });
		expect(await failure(run(deps))).toEqual(
			new UrlSourceError("FETCH_FAILED", "The download failed: terminated"),
		);
		expect(staged()).toEqual([]);
	});

	it("still reports a body over the limit as TOO_LARGE", async () => {
		const { deps, staged } = setup(() => csv("x".repeat(1001)), { storage: new WrappingStorage() });
		expect((await failure(run(deps))).code).toBe("TOO_LARGE");
		expect(staged()).toEqual([]);
	});
});

describe("downloadSource on Workers", () => {
	/** Records how much of the body had been read when storage received it. */
	function counted(text: string, headers: Record<string, string> = {}) {
		const state = {
			pulls: 0,
			done: false,
			atUpload: [] as Array<{ pulls: number; done: boolean }>,
		};
		const bytes = new TextEncoder().encode(text);
		const response = () => {
			let at = 0;
			return new Response(
				new ReadableStream<Uint8Array>({
					pull(controller) {
						state.pulls++;
						if (at >= bytes.length) {
							state.done = true;
							controller.close();
							return;
						}
						controller.enqueue(bytes.slice(at, at + 50));
						at += 50;
					},
				}),
				{ headers },
			);
		};
		return { state, response };
	}

	function watch(
		storage: FakeStorage,
		state: { pulls: number; done: boolean; atUpload: Array<{ pulls: number; done: boolean }> },
	) {
		const upload = storage.upload.bind(storage);
		storage.upload = (options) => {
			state.atUpload.push({ pulls: state.pulls, done: state.done });
			return upload(options);
		};
	}

	it("buffers a body without a length, then stores it", async () => {
		const text = "z".repeat(420);
		const { state, response } = counted(text);
		const { deps, storage, staged } = setup(response, { workers: true });
		watch(storage, state);
		const result = await run(deps);
		expect(state.atUpload).toEqual([{ pulls: 10, done: true }]);
		expect(result.fetch.bytes).toBe(420);
		expect(staged()).toEqual([[uploadKey(result.fetch.uploadId), text]]);
	});

	it("buffers a compressed body, whose Content-Length is not its length", async () => {
		const { state, response } = counted("z".repeat(120), {
			"content-encoding": "gzip",
			"content-length": "30",
		});
		const { deps, storage } = setup(response, { workers: true });
		watch(storage, state);
		expect((await run(deps)).fetch.bytes).toBe(120);
		expect(state.atUpload[0]?.done).toBe(true);
	});

	it("streams a body with a usable Content-Length", async () => {
		const text = "z".repeat(420);
		const { state, response } = counted(text, { "content-length": "420" });
		const { deps, storage } = setup(response, { workers: true });
		watch(storage, state);
		expect((await run(deps)).fetch.bytes).toBe(420);
		// Storage got the stream before the body was read (Response pre-reads one chunk).
		expect(state.atUpload).toEqual([{ pulls: 1, done: false }]);
	});

	it("fails with LENGTH_REQUIRED past the buffer limit and stages nothing", async () => {
		const { response } = counted("z".repeat(501));
		const { deps, staged } = setup(response, { workers: true });
		expect(await failure(run(deps))).toEqual(
			new UrlSourceError(
				"LENGTH_REQUIRED",
				"The response has no usable Content-Length and is larger than 500 bytes, the most Workers can buffer",
			),
		);
		expect(staged()).toEqual([]);
	});

	it("fails with TOO_LARGE when the limit is below the buffer limit", async () => {
		const { response } = counted("z".repeat(301));
		const { deps } = setup(response, { workers: true, limits: { maxBytes: 300 } });
		expect((await failure(run(deps))).code).toBe("TOO_LARGE");
	});
});

describe("downloadSource with paging", () => {
	const API = "https://api.example.com";
	const CREDENTIAL = { header: "Authorization", value: "Bearer t0k" };

	type PageHandler = (url: URL, headers: Headers) => Response | Promise<Response>;

	/** A fake API: `pages` answers its host; `otherHost` answers every other host. */
	function paged(
		pages: PageHandler,
		opts: { limits?: Partial<FetchLimits>; workers?: boolean } = {},
	) {
		const storage = new FakeStorage();
		const requested: string[] = [];
		const headersSeen: Array<Record<string, string>> = [];
		const otherHost = { requests: [] as string[] };
		const deps: FetcherDeps = {
			storage,
			net: {
				allowPrivateNetwork: false,
				resolver: async (host) =>
					host === "private.example.com" ? ["10.0.0.1"] : ["93.184.215.14"],
				fetch: async (input, init) => {
					const url = new URL(String(input));
					const headers = new Headers(init?.headers);
					if (url.origin !== API) {
						otherHost.requests.push(url.href);
						return new Response("[]", { headers: { "content-type": "application/json" } });
					}
					requested.push(`${url.pathname}${url.search}`);
					headersSeen.push(Object.fromEntries(headers.entries()));
					return pages(url, headers);
				},
			},
			limits: {
				maxBytes: 10_000,
				headersMs: 15_000,
				totalMs: 120_000,
				bufferBytes: 5_000,
				...opts.limits,
			},
			workers: opts.workers ?? false,
			now: () => NOW,
		};
		const staged = () => [...storage.files.values()].map((f) => new TextDecoder().decode(f.bytes));
		return { deps, storage, requested, headersSeen, otherHost, staged };
	}

	const json = (body: unknown, headers: Record<string, string> = {}) =>
		new Response(JSON.stringify(body), {
			headers: { "content-type": "application/json", ...headers },
		});

	/** Pages 1 to `last` at `?p=`, each with two records and a Link to the next. */
	const linked = (last: number) => (url: URL) => {
		const p = Number(url.searchParams.get("p") ?? "1");
		const link = p < last ? { link: `</c?p=${p + 1}>; rel="next"` } : {};
		return json({ items: [`${p}a`, `${p}b`] }, link);
	};

	const download = (
		deps: FetcherDeps,
		input: Partial<DownloadInput> & Pick<DownloadInput, "paged">,
	) =>
		downloadSource(deps, { url: `${API}/c?p=1`, force: false, credential: CREDENTIAL, ...input });

	it("follows a Link rel=next header until there is none", async () => {
		const { deps, requested, headersSeen, staged } = paged(linked(3));
		const result = await download(deps, {
			paged: { paging: { kind: "link" }, format: "json", records: "items" },
		});
		expect(requested).toEqual(["/c?p=1", "/c?p=2", "/c?p=3"]);
		// The credential goes with every page; no page sends a validator.
		expect(headersSeen).toEqual([0, 1, 2].map(() => ({ authorization: "Bearer t0k" })));
		const merged = '{"items":["1a","1b","2a","2b","3a","3b"]}';
		expect(staged()).toEqual([merged]);
		expect(result).toEqual({
			changed: true,
			fetch: {
				at: "2026-10-26T09:00:00.000Z",
				status: 200,
				sha256: sha(merged),
				bytes: merged.length,
				uploadId: expect.any(String),
				pages: 3,
				// The paging it was fetched with (Ruling 34 I6).
				paged: pagedKey({ paging: { kind: "link" }, format: "json", records: "items" }),
			},
		});
	});

	it("fails INVALID_SOURCE when a next URL repeats one this fetch requested (Ruling 35)", async () => {
		const { deps, requested, staged } = paged((url) => {
			const p = Number(url.searchParams.get("p") ?? "1");
			// Page 3 points back at page 2, so the feed would never end.
			return json({ items: [p] }, { link: `</c?p=${p === 3 ? 2 : p + 1}>; rel=next` });
		});
		const error = await failure(
			download(deps, {
				url: `${API}/c`,
				paged: { paging: { kind: "link" }, format: "json", records: "items" },
			}),
		);
		expect(error).toEqual(
			new UrlSourceError(
				"INVALID_SOURCE",
				"Page 3's next page is page 2 again, so the feed would never end",
			),
		);
		expect(requested).toEqual(["/c", "/c?p=2", "/c?p=3"]);
		expect(staged()).toEqual([]);
		// A next URL that differs only in its fragment is the same request.
		const fragment = paged(() => json({ data: [1], next: "/c#again" }));
		const again = await failure(
			download(fragment.deps, {
				url: `${API}/c`,
				paged: { paging: { kind: "next", path: "next" }, format: "json", records: "data" },
			}),
		);
		expect(again).toMatchObject({ code: "INVALID_SOURCE" });
		expect(fragment.requested).toEqual(["/c"]);
	});

	it("follows a next URL from the body at path", async () => {
		const { deps, requested } = paged((url) => {
			const cursor = url.searchParams.get("cursor");
			if (cursor === null) return json({ data: [1], links: { next: "/c?cursor=x" } });
			if (cursor === "x") return json({ data: [2], links: { next: `${API}/c?cursor=y` } });
			return json({ data: [3], links: { next: null } });
		});
		await download(deps, {
			url: `${API}/c`,
			paged: { paging: { kind: "next", path: "links.next" }, format: "json", records: "data" },
		});
		expect(requested).toEqual(["/c", "/c?cursor=x", "/c?cursor=y"]);
	});

	it("stops a page or offset source on the first page with no records", async () => {
		const rows = (url: URL, param: string, per: number) => {
			const at = Number(url.searchParams.get(param));
			return json({ rows: at < 2 * per ? [at] : [] });
		};
		const byPage = paged((url) => rows(url, "page", 1));
		await download(byPage.deps, {
			url: `${API}/c`,
			paged: { paging: { kind: "page", param: "page", start: 0 }, format: "json", records: "rows" },
		});
		expect(byPage.requested).toHaveLength(3);
		expect(byPage.requested).toEqual(["/c?page=0", "/c?page=1", "/c?page=2"]);
		expect(byPage.staged()).toEqual(['{"rows":[0,1]}']);
	});

	it("moves an offset by the records each page returned, never skipping any (Ruling 33)", async () => {
		// 18 rows; the server returns at most 7 a page, whatever limit asks for.
		const byOffset = paged((url) => {
			const at = Number(url.searchParams.get("skip"));
			const rows = Array.from({ length: Math.max(0, Math.min(7, 18 - at)) }, (_, i) => at + i);
			return json({ rows });
		});
		await download(byOffset.deps, {
			url: `${API}/c?q=x`,
			paged: {
				paging: { kind: "offset", param: "skip", size: 10, sizeParam: "limit" },
				format: "json",
				records: "rows",
			},
		});
		expect(byOffset.requested).toEqual([
			"/c?q=x&skip=0&limit=10",
			"/c?q=x&skip=7&limit=10",
			"/c?q=x&skip=14&limit=10",
			"/c?q=x&skip=18&limit=10",
		]);
		expect(JSON.parse(byOffset.staged()[0] ?? "{}").rows).toEqual(
			Array.from({ length: 18 }, (_, i) => i),
		);
	});

	it("merges JSON Lines pages", async () => {
		const { deps, staged } = paged((url) => {
			const p = Number(url.searchParams.get("p"));
			return new Response(p <= 2 ? `{"n":${p}}\n\n{"n":${p}.5}` : "\n");
		});
		await download(deps, {
			paged: { paging: { kind: "page", param: "p" }, format: "jsonl" },
		});
		expect(staged()).toEqual(['{"n":1}\n{"n":1.5}\n{"n":2}\n{"n":2.5}\n']);
	});

	it("fails TOO_MANY_PAGES when maxPages is reached and the next page has records", async () => {
		const { deps, requested, staged } = paged(linked(3));
		const error = await failure(
			download(deps, {
				paged: { paging: { kind: "link", maxPages: 2 }, format: "json", records: "items" },
			}),
		);
		expect(error).toMatchObject({
			code: "TOO_MANY_PAGES",
			message:
				"The feed has more than 2 pages with records, the most source.paging.maxPages allows",
		});
		expect(requested).toHaveLength(3);
		expect(staged()).toEqual([]);
	});

	it("says page, not pages, when maxPages is 1", async () => {
		const { deps, requested } = paged(linked(2));
		const error = await failure(
			download(deps, {
				paged: { paging: { kind: "link", maxPages: 1 }, format: "json", records: "items" },
			}),
		);
		expect(error).toMatchObject({
			code: "TOO_MANY_PAGES",
			message: "The feed has more than 1 page with records, the most source.paging.maxPages allows",
		});
		expect(requested).toHaveLength(2);
	});

	it("succeeds with exactly maxPages pages and an empty extra page", async () => {
		const { deps, requested, staged } = paged((url) => {
			const p = Number(url.searchParams.get("p"));
			return json({ items: p <= 2 ? [p] : [] });
		});
		await download(deps, {
			paged: {
				paging: { kind: "page", param: "p", maxPages: 2 },
				format: "json",
				records: "items",
			},
		});
		expect(requested).toHaveLength(3);
		expect(staged()).toEqual(['{"items":[1,2]}']);
	});

	it("refuses a next URL on another origin and sends it no credential", async () => {
		const otherHostNext = paged(() =>
			json({ items: [1] }, { link: '<https://other.example.com/c?p=2>; rel="next"' }),
		);
		const error = await failure(
			download(otherHostNext.deps, {
				paged: { paging: { kind: "link" }, format: "json", records: "items" },
			}),
		);
		expect(error).toMatchObject({ code: "PAGING_OTHER_HOST" });
		expect(otherHostNext.otherHost.requests).toHaveLength(0);
		expect(otherHostNext.staged()).toEqual([]);
	});

	it("checks every page's redirects: no credential to another origin, no private address", async () => {
		const redirected = paged((url) => {
			if (url.searchParams.get("p") === "2") {
				return new Response(null, {
					status: 302,
					headers: { location: "https://cdn.example.com/p2" },
				});
			}
			return json({ items: [1] }, { link: "</c?p=2>; rel=next" });
		});
		const seen: Array<string | null> = [];
		const fetch = redirected.deps.net.fetch;
		redirected.deps.net.fetch = async (input, init) => {
			seen.push(new Headers(init?.headers).get("authorization"));
			return fetch(input, init);
		};
		await download(redirected.deps, {
			paged: { paging: { kind: "link" }, format: "json", records: "items" },
		});
		expect(redirected.otherHost.requests).toEqual(["https://cdn.example.com/p2"]);
		expect(seen).toEqual(["Bearer t0k", "Bearer t0k", null]);

		const blocked = paged((url) =>
			url.searchParams.get("p") === "2"
				? new Response(null, { status: 302, headers: { location: "https://private.example.com/" } })
				: json({ items: [1] }, { link: "</c?p=2>; rel=next" }),
		);
		const error = await failure(
			download(blocked.deps, {
				paged: { paging: { kind: "link" }, format: "json", records: "items" },
			}),
		);
		expect(error.code).toBe("URL_BLOCKED");
	});

	it("counts every page toward maxSourceBytes", async () => {
		// Each page is under the limit; together they are over it.
		const bigPages = paged(
			(url) => {
				const p = Number(url.searchParams.get("p"));
				return json({ items: p <= 5 ? ["x".repeat(300)] : [] });
			},
			{ limits: { maxBytes: 1000 } },
		);
		const error = await failure(
			download(bigPages.deps, {
				paged: { paging: { kind: "page", param: "p" }, format: "json", records: "items" },
			}),
		);
		expect(error).toMatchObject({ code: "TOO_LARGE" });
		expect(bigPages.requested).toHaveLength(4);
		expect(bigPages.staged()).toEqual([]);
	});

	it("counts every page toward the 120 s total", async () => {
		const slow = paged(
			async (url) => {
				await new Promise((r) => setTimeout(r, 25));
				return linked(10)(url);
			},
			{ limits: { totalMs: 60 } },
		);
		const error = await failure(
			download(slow.deps, {
				paged: { paging: { kind: "link" }, format: "json", records: "items" },
			}),
		);
		expect(error).toEqual(
			new UrlSourceError("FETCH_FAILED", "The download did not finish within 0.06 s"),
		);
		expect(slow.requested.length).toBeLessThan(10);
	});

	it("fails the whole fetch on any page's HTTP error or invalid JSON", async () => {
		const failing = paged((url) =>
			url.searchParams.get("p") === "2"
				? new Response("down", { status: 500 })
				: json({ items: [1] }, { link: "</c?p=2>; rel=next" }),
		);
		const error = await failure(
			download(failing.deps, {
				paged: { paging: { kind: "link" }, format: "json", records: "items" },
			}),
		);
		expect(error).toMatchObject({ code: "HTTP_ERROR", httpStatus: 500 });
		expect(failing.staged()).toEqual([]);

		const invalid = paged((url) =>
			url.searchParams.get("p") === "2"
				? new Response("{nope")
				: json({ items: [1] }, { link: "</c?p=2>; rel=next" }),
		);
		const parse = await failure(
			download(invalid.deps, {
				paged: { paging: { kind: "link" }, format: "json", records: "items" },
			}),
		);
		// Bad page content is the unpaged code for an unreadable source (Ruling 33).
		expect(parse.code).toBe("INVALID_SOURCE");
		expect(invalid.staged()).toEqual([]);
	});

	it("is unchanged when the merged hash is, and sends no If-None-Match", async () => {
		const { deps, headersSeen, staged } = paged((url) => {
			const p = Number(url.searchParams.get("p") ?? "1");
			return json(
				{ items: [p] },
				{ etag: '"v1"', ...(p < 2 ? { link: "</c?p=2>; rel=next" } : {}) },
			);
		});
		const input = {
			paged: { paging: { kind: "link" } as const, format: "json" as const, records: "items" },
		};
		const first = await download(deps, input);
		expect(first.fetch.etag).toBeUndefined();
		// A previous fetch with validators (one made without paging) sends none either.
		const previous = {
			...first.fetch,
			etag: '"v1"',
			lastModified: "Mon, 26 Oct 2026 08:00:00 GMT",
		};
		headersSeen.length = 0;
		const result = await download(deps, { ...input, previous });
		expect(result.changed).toBe(false);
		expect(headersSeen[0]?.["if-none-match"]).toBeUndefined();
		expect(headersSeen[0]?.["if-modified-since"]).toBeUndefined();
		expect(result.fetch).toEqual({ ...first.fetch, pages: 2 });
		expect(staged()).toHaveLength(1);
	});

	it("stages a merged file larger than the bytes received", async () => {
		// Exponent notation grows when JSON.stringify writes it out in full.
		const { deps, staged } = paged(
			(url) =>
				url.searchParams.get("p") === "1"
					? new Response(`{"items":[${Array(40).fill("1e20").join(",")}]}`)
					: json({ items: [] }),
			{ limits: { maxBytes: 300 } },
		);
		const result = await download(deps, {
			paged: { paging: { kind: "page", param: "p" }, format: "json", records: "items" },
		});
		expect(result.fetch.bytes).toBeGreaterThan(800);
		expect(staged()[0]).toContain("100000000000000000000");
	});

	it("stages the merged file on Workers with its length", async () => {
		const { deps, storage, staged } = paged(linked(2), { workers: true });
		await download(deps, { paged: { paging: { kind: "link" }, format: "json", records: "items" } });
		expect(staged()).toEqual(['{"items":["1a","1b","2a","2b"]}']);
		expect(storage.bodies).toEqual(["stream"]);
	});

	it("caps a paged fetch on Workers at the buffer limit when it is below maxBytes (Ruling 34 I1)", async () => {
		// Four 21-byte pages: under maxBytes (10,000), over bufferBytes (50) together.
		const capped = paged(linked(4), { workers: true, limits: { bufferBytes: 50 } });
		const error = await failure(
			download(capped.deps, {
				paged: { paging: { kind: "link" }, format: "json", records: "items" },
			}),
		);
		expect(error).toEqual(
			new UrlSourceError("TOO_LARGE", "The pages are larger than the limit of 50 bytes in all"),
		);
		expect(capped.staged()).toEqual([]);
		// Node has no such cap.
		const node = paged(linked(4), { limits: { bufferBytes: 50 } });
		await download(node.deps, {
			paged: { paging: { kind: "link" }, format: "json", records: "items" },
		});
		expect(node.staged()).toHaveLength(1);
	});

	it("caps each page on Workers, so one page is never parsed whole past the isolate's memory", async () => {
		const big = `{"items":["${"x".repeat(PAGED_PAGE_MAX_BYTES_WORKERS)}"]}`;
		for (const headers of [{}, { "content-length": String(big.length) }]) {
			const huge = paged(() => new Response(big, { headers }), {
				workers: true,
				limits: { maxBytes: 64 * MIB, bufferBytes: 64 * MIB },
			});
			const error = await failure(
				download(huge.deps, {
					paged: { paging: { kind: "page", param: "p" }, format: "json", records: "items" },
				}),
			);
			expect(error).toEqual(
				new UrlSourceError(
					"TOO_LARGE",
					`A page is larger than ${PAGED_PAGE_MAX_BYTES_WORKERS} bytes, the most one page may be on Workers`,
				),
			);
		}
	});

	it("adds no abort listener per page to the fetch's signals", async () => {
		const listeners = new Map<EventTarget, number>();
		const original = EventTarget.prototype.addEventListener;
		const counting = vi
			.spyOn(EventTarget.prototype, "addEventListener")
			.mockImplementation(function (this: EventTarget, type, listener, options) {
				if (type === "abort") listeners.set(this, (listeners.get(this) ?? 0) + 1);
				original.call(this, type, listener, options);
			});
		try {
			const { deps, requested } = paged(linked(30));
			await download(deps, {
				paged: { paging: { kind: "link" }, format: "json", records: "items" },
			});
			expect(requested).toHaveLength(30);
		} finally {
			counting.mockRestore();
		}
		expect(Math.max(...listeners.values())).toBeLessThan(5);
	});

	it("notes one page for a fetch without paging", async () => {
		const { deps } = paged(() => json({ items: [1] }, { link: "</c?p=2>; rel=next" }));
		const result = await downloadSource(deps, { url: `${API}/c?p=1`, force: false });
		expect(result.fetch.pages).toBe(1);
	});
});

describe("downloadSource with an OAuth token (connectors.md §10.5)", () => {
	const API = "https://api.example.com";
	const json = (body: unknown, headers: Record<string, string> = {}, status = 200) =>
		new Response(JSON.stringify(body), {
			status,
			headers: { "content-type": "application/json", ...headers },
		});

	/** A token source handing out t1, then t2, t3… on each invalidate(). */
	function tokens() {
		let n = 1;
		return {
			kind: "oauth2-code" as const,
			profile: "generic" as const,
			get: vi.fn(async () => `t${n}`),
			invalidate: vi.fn(async () => `t${++n}`),
		};
	}

	function api(pages: (url: URL, auth: string | null) => Response) {
		const storage = new FakeStorage();
		const auth: Array<string | null> = [];
		const deps: FetcherDeps = {
			storage,
			net: {
				allowPrivateNetwork: false,
				resolver: async () => ["93.184.215.14"],
				fetch: async (input, init) => {
					const url = new URL(String(input));
					const header = new Headers(init?.headers).get("authorization");
					auth.push(header);
					if (url.origin !== API) return json([]);
					return pages(url, header);
				},
			},
			limits: { maxBytes: 10_000, headersMs: 15_000, totalMs: 120_000, bufferBytes: 5_000 },
			workers: false,
			now: () => NOW,
		};
		return { deps, auth };
	}

	const PAGED = {
		paged: { paging: { kind: "link" as const }, format: "json" as const, records: "items" },
	};

	it("the URL source sends Bearer on every page and calls invalidate once after 401", async () => {
		let refused = false;
		const { deps, auth } = api((url, header) => {
			const p = Number(url.searchParams.get("p") ?? "1");
			if (header === "Bearer t1" && !refused) {
				refused = true;
				return json({ error: "expired" }, {}, 401);
			}
			return json({ items: [p] }, p < 2 ? { link: "</c?p=2>; rel=next" } : {});
		});
		const source = tokens();
		const result = await downloadSource(deps, {
			url: `${API}/c?p=1`,
			force: false,
			bearer: source,
			...PAGED,
		});
		expect(auth).toEqual(["Bearer t1", "Bearer t2", "Bearer t2"]);
		expect(source.invalidate).toHaveBeenCalledOnce();
		expect(result.fetch.pages).toBe(2);
	});

	it("a second 401 is AUTH_FAILED, quoting no token", async () => {
		const { deps, auth } = api(() => json({ error: "nope Bearer t2" }, {}, 401));
		const source = tokens();
		const error = await failure(
			downloadSource(deps, { url: `${API}/c`, force: false, bearer: source }),
		);
		expect(error.code).toBe("AUTH_FAILED");
		expect(error.message).not.toMatch(/t1|t2/);
		expect(auth).toEqual(["Bearer t1", "Bearer t2"]);
		expect(source.invalidate).toHaveBeenCalledOnce();
	});

	it("invalidates once per fetch: a later page's 401 after the retry fails", async () => {
		const { deps, auth } = api((url, header) => {
			const p = Number(url.searchParams.get("p") ?? "1");
			if (p === 1 && header === "Bearer t1") return json({}, {}, 401);
			if (p === 2) return json({}, {}, 401);
			return json({ items: [p] }, { link: "</c?p=2>; rel=next" });
		});
		const error = await failure(
			downloadSource(deps, { url: `${API}/c?p=1`, force: false, bearer: tokens(), ...PAGED }),
		);
		expect(error.code).toBe("AUTH_FAILED");
		expect(auth).toEqual(["Bearer t1", "Bearer t2", "Bearer t2"]);
	});

	it("drops the token on a redirect to another origin", async () => {
		const { deps, auth } = api(
			() => new Response(null, { status: 302, headers: { location: "https://cdn.example.com/x" } }),
		);
		await downloadSource(deps, { url: `${API}/c`, force: false, bearer: tokens() }).catch(() => {});
		expect(auth).toEqual(["Bearer t1", null]);
	});

	it("a token source's refusal is the fetch's, before any request", async () => {
		const { deps, auth } = api(() => json({ items: [] }));
		const refusal = Object.assign(new Error("needs Flux Importer Pro"), { code: "PRO_REQUIRED" });
		await expect(
			downloadSource(deps, {
				url: `${API}/c`,
				force: false,
				bearer: {
					kind: "oauth2-code",
					profile: "generic",
					get: async () => Promise.reject(refusal),
					invalidate: vi.fn(),
				},
			}),
		).rejects.toBe(refusal);
		expect(auth).toEqual([]);
	});

	it("an unpaged source sends the token and its validators together", async () => {
		const { deps, auth } = api(() => json({ items: [1] }));
		await downloadSource(deps, { url: `${API}/c`, force: false, bearer: tokens() });
		expect(auth).toEqual(["Bearer t1"]);
	});
});
