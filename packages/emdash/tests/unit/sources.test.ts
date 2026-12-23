import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { EmDashUploads, uploadKey } from "../../src/emdash/uploads.js";
import { JobError } from "../../src/engine/jobs.js";
import { SourceMissingError } from "../../src/engine/ports.js";
import type { Job } from "../../src/engine/types.js";
import { setCredential } from "../../src/plugin/credentials.js";
import { createPlugin } from "../../src/plugin/definition.js";
import { ServiceError } from "../../src/plugin/service.js";
import {
	assertWholeFeed,
	clearLastImport,
	createSource,
	deleteSource,
	fetchSource,
	getSource,
	type ImportTemplate,
	jobFromSource,
	type LastImport,
	latestSourceUploads,
	listSources,
	noteFetchRecords,
	recordPinnedImport,
	type SourceDeps,
	type SourceRow,
	sameTemplate,
	stagedFileOf,
	updateSource,
} from "../../src/plugin/sources.js";
import {
	FakeStorage,
	fakeProviderContext,
	MemoryKv,
	MemorySettings,
	WrappingStorage,
} from "./fakes.js";

import {
	CLIENT_CREDENTIAL,
	CODE_CREDENTIAL,
	fixtureTokens,
	SHOPIFY_CREDENTIAL,
	saveOAuth,
	stubProtocol,
} from "./oauth-fakes.js";

const FEED = "https://feeds.example.com/products.csv";
const BODY = "sku,Name\nA,One\n";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

type Handler = (headers: Headers) => Response;

function setup(opts: { allowPrivateNetwork?: boolean } = {}) {
	const clock = { t: Date.parse("2026-10-26T09:00:00Z") };
	let next = 0;
	const routes = new Map<string, Handler>();
	const sent: Array<{ url: string; headers: Record<string, string> }> = [];
	const storage = new FakeStorage();
	const deps: SourceDeps = {
		sources: new MemoryKv<SourceRow>(),
		jobs: new MemoryKv<Job>(),
		settings: new MemorySettings(),
		storage,
		net: {
			allowPrivateNetwork: opts.allowPrivateNetwork ?? false,
			resolver: async () => ["93.184.215.14"],
			fetch: async (input, init) => {
				const url = String(input);
				const headers = new Headers(init?.headers);
				sent.push({ url, headers: Object.fromEntries(headers.entries()) });
				const handler = routes.get(url);
				return handler ? handler(headers) : new Response("missing", { status: 404 });
			},
		},
		limits: { maxBytes: 10_000, headersMs: 15_000, totalMs: 120_000, bufferBytes: 5_000 },
		workers: false,
		now: () => clock.t,
		newId: () => `S${++next}`,
		context: fakeProviderContext(),
	};
	const files = () => [...storage.files.keys()].sort();
	return { deps, routes, sent, clock, storage, files };
}

/** Serves `body` with an ETag and answers a matching If-None-Match with 304. */
function etagged(body: () => string): Handler {
	return (headers) => {
		const tag = `"${sha(body()).slice(0, 8)}"`;
		if (headers.get("if-none-match") === tag) return new Response(null, { status: 304 });
		return new Response(body(), { headers: { etag: tag } });
	};
}

function jobUsing(uploadId: string, status: Job["status"] = "running"): Job {
	return { id: `J-${uploadId.slice(0, 4)}`, uploadId, status, dryRun: false } as unknown as Job;
}

describe("source records", () => {
	it("creates a source with a normalised URL and timestamps", async () => {
		const { deps } = setup();
		const row = await createSource(deps, {
			name: "Supplier",
			url: "HTTPS://Feeds.Example.com/p.csv",
		});
		expect(row).toEqual({
			id: "S1",
			name: "Supplier",
			url: "https://feeds.example.com/p.csv",
			createdAt: "2026-10-26T09:00:00.000Z",
			updatedAt: "2026-10-26T09:00:00.000Z",
		});
		expect(await getSource(deps, "S1")).toEqual(row);
	});

	it("a URL source refuses a secret credential, at create, update and fetch", async () => {
		const { deps } = setup();
		await setCredential(deps.settings, "sftp-key", { kind: "secret", value: "line1\nline2" });
		const refused = { code: "VALIDATION_ERROR", status: 400 };
		await expect(
			createSource(deps, { name: "x", url: FEED, credential: "sftp-key" }),
		).rejects.toMatchObject(refused);
		await createSource(deps, { name: "y", url: FEED });
		await expect(updateSource(deps, { id: "S1", credential: "sftp-key" })).rejects.toMatchObject(
			refused,
		);
		// A header credential later overwritten by a secret fails the fetch without quoting it.
		await setCredential(deps.settings, "supplier", { kind: "header", header: "X-Key", value: "k" });
		await updateSource(deps, { id: "S1", credential: "supplier" });
		await setCredential(deps.settings, "supplier", { kind: "secret", value: "line1\nline2" });
		const error = await fetchSource(deps, "S1").catch((e: unknown) => e);
		// CREDENTIAL_MISSING is the code a schedule pauses on at once.
		expect(error).toMatchObject({ code: "CREDENTIAL_MISSING", status: 409 });
		expect((error as Error).message).not.toContain("line1");
	});

	it("refuses a duplicate name, an unknown credential and a blocked URL", async () => {
		const { deps } = setup();
		await createSource(deps, { name: "Supplier", url: FEED });
		await expect(createSource(deps, { name: "Supplier", url: FEED })).rejects.toEqual(
			new ServiceError("CONFLICT", 'A source named "Supplier" already exists', 409),
		);
		await expect(createSource(deps, { name: "B", url: FEED, credential: "nope" })).rejects.toEqual(
			new ServiceError("NOT_FOUND", 'Credential "nope" not found', 404),
		);
		for (const url of ["http://localhost:8080/feed", "http://10.1.2.3/x", "ftp://example.com/x"]) {
			await expect(createSource(deps, { name: url, url })).rejects.toMatchObject({
				code: "URL_BLOCKED",
				status: 400,
			});
		}
		await expect(
			createSource(deps, { name: "u", url: "https://user:pw@example.com/" }),
		).rejects.toMatchObject({ code: "URL_BLOCKED" });
	});

	it("accepts private hosts when private networks are allowed, but not other schemes", async () => {
		const { deps } = setup({ allowPrivateNetwork: true });
		expect((await createSource(deps, { name: "local", url: "http://127.0.0.1:4500/f" })).url).toBe(
			"http://127.0.0.1:4500/f",
		);
		await expect(
			createSource(deps, { name: "f", url: "file:///etc/passwd" }),
		).rejects.toMatchObject({ code: "URL_BLOCKED" });
	});

	it("updates the name, URL and credential, clearing lastFetch only when URL or credential change", async () => {
		const { deps, routes, clock } = setup();
		routes.set(FEED, () => new Response(BODY));
		await setCredential(deps.settings, "supplier", { kind: "header", header: "X-Key", value: "k" });
		await createSource(deps, { name: "A", url: FEED });
		await createSource(deps, { name: "B", url: "https://b.example.com/" });
		await fetchSource(deps, "S1");
		clock.t += 1000;

		const renamed = await updateSource(deps, { id: "S1", name: "A2" });
		expect(renamed).toMatchObject({ name: "A2", url: FEED, updatedAt: "2026-10-26T09:00:01.000Z" });
		expect(renamed.lastFetch).toBeDefined();
		expect((await updateSource(deps, { id: "S1", url: FEED })).lastFetch).toBeDefined();
		await expect(updateSource(deps, { id: "S1", name: "B" })).rejects.toMatchObject({
			code: "CONFLICT",
		});
		await expect(updateSource(deps, { id: "S1", credential: "nope" })).rejects.toMatchObject({
			code: "NOT_FOUND",
		});

		const withCredential = await updateSource(deps, { id: "S1", credential: "supplier" });
		expect(withCredential.credential).toBe("supplier");
		expect(withCredential.lastFetch).toBeUndefined();

		await fetchSource(deps, "S1");
		const moved = await updateSource(deps, { id: "S1", url: "https://feeds.example.com/v2.csv" });
		expect(moved.lastFetch).toBeUndefined();
		const cleared = await updateSource(deps, { id: "S1", credential: null });
		expect(cleared).not.toHaveProperty("credential");
		await expect(updateSource(deps, { id: "nope" })).rejects.toMatchObject({
			code: "NOT_FOUND",
			status: 404,
		});
	});

	it("lists sources newest first, a page at a time", async () => {
		const { deps, clock } = setup();
		for (let i = 0; i < 52; i++) {
			clock.t += 1000;
			await createSource(deps, { name: `S${i}`, url: FEED });
		}
		const first = await listSources(deps);
		expect(first.items).toHaveLength(50);
		expect(first.items[0]?.name).toBe("S51");
		expect(first.hasMore).toBe(true);
		const second = await listSources(deps, first.cursor);
		expect(second.items.map((s) => s.name)).toEqual(["S1", "S0"]);
	});

	it("deletes a source with its latest staged file unless a job still reads it", async () => {
		const { deps, routes, files } = setup();
		routes.set(FEED, () => new Response(BODY));
		await createSource(deps, { name: "A", url: FEED });
		await createSource(deps, { name: "B", url: FEED });
		const a = await fetchSource(deps, "S1");
		const b = await fetchSource(deps, "S2");
		await deps.jobs.put("J1", jobUsing(b.uploadId));

		expect(await deleteSource(deps, "S1")).toEqual({ deleted: true });
		expect(await deleteSource(deps, "S2")).toEqual({ deleted: true });
		expect(files()).toEqual([uploadKey(b.uploadId)]);
		expect(a.uploadId).not.toBe(b.uploadId);
		await expect(getSource(deps, "S1")).rejects.toMatchObject({ code: "NOT_FOUND" });
		await expect(deleteSource(deps, "S1")).rejects.toMatchObject({ code: "NOT_FOUND" });
	});
});

describe("fetchSource", () => {
	it("stages the feed with the credential and saves lastFetch", async () => {
		const { deps, routes, sent, files } = setup();
		routes.set(FEED, () => new Response(BODY, { headers: { etag: '"1"' } }));
		await setCredential(deps.settings, "supplier", {
			kind: "header",
			header: "Authorization",
			value: "Bearer t",
		});
		await createSource(deps, { name: "A", url: FEED, credential: "supplier" });
		const result = await fetchSource(deps, "S1");
		expect(result).toEqual({
			changed: true,
			uploadId: expect.any(String),
			bytes: BODY.length,
			sha256: sha(BODY),
			pagesRead: 1,
			// A string body's default type.
			contentType: "text/plain",
		});
		expect(sent[0]?.headers).toEqual({ authorization: "Bearer t" });
		expect((await getSource(deps, "S1")).lastFetch).toEqual({
			at: "2026-10-26T09:00:00.000Z",
			status: 200,
			etag: '"1"',
			sha256: sha(BODY),
			bytes: BODY.length,
			uploadId: result.uploadId,
			pages: 1,
			contentType: "text/plain",
		});
		expect(files()).toEqual([uploadKey(result.uploadId)]);
	});

	it("reports unchanged through a 304 and through the hash, reusing the staged file", async () => {
		const { deps, routes, sent, files } = setup();
		let body = BODY;
		routes.set(
			FEED,
			etagged(() => body),
		);
		routes.set("https://plain.example.com/f.csv", () => new Response(body));
		await createSource(deps, { name: "etag", url: FEED });
		await createSource(deps, { name: "plain", url: "https://plain.example.com/f.csv" });

		const first = await fetchSource(deps, "S1");
		const again = await fetchSource(deps, "S1");
		expect(again).toEqual({ ...first, changed: false });
		expect(sent[1]?.headers["if-none-match"]).toBeDefined();
		expect((await getSource(deps, "S1")).lastFetch?.status).toBe(304);

		const plain = await fetchSource(deps, "S2");
		expect(await fetchSource(deps, "S2")).toEqual({ ...plain, changed: false });
		expect(files()).toEqual([uploadKey(first.uploadId), uploadKey(plain.uploadId)].sort());

		body = `${BODY}B,Two\n`;
		const changed = await fetchSource(deps, "S1");
		expect(changed.changed).toBe(true);
		// The replaced file is deleted: no job reads it.
		expect(await new EmDashUploads(deps.storage).exists(first.uploadId)).toBe(false);
	});

	it("answers with the response's media type, also when unchanged through a 304", async () => {
		const { deps, routes } = setup();
		const api = "https://relay.example.com/sources/stock";
		routes.set(api, (headers) =>
			headers.get("if-none-match") === '"1"'
				? new Response(null, { status: 304 })
				: new Response('{"sku":"A"}\n', {
						headers: { etag: '"1"', "content-type": "application/jsonl" },
					}),
		);
		await createSource(deps, { name: "A", url: api });
		expect((await fetchSource(deps, "S1")).contentType).toBe("application/jsonl");
		const again = await fetchSource(deps, "S1");
		expect(again).toMatchObject({ changed: false, contentType: "application/jsonl" });
		expect((await getSource(deps, "S1")).lastFetch?.contentType).toBe("application/jsonl");
	});

	it("keeps the replaced file while a job still reads it", async () => {
		const { deps, routes } = setup();
		let body = BODY;
		routes.set(FEED, () => new Response(body));
		await createSource(deps, { name: "A", url: FEED });
		const first = await fetchSource(deps, "S1");
		await deps.jobs.put("J1", jobUsing(first.uploadId, "paused"));
		body = `${BODY}B,Two\n`;
		await fetchSource(deps, "S1");
		expect(await new EmDashUploads(deps.storage).exists(first.uploadId)).toBe(true);
	});

	it("with force fetches again and reports changed", async () => {
		const { deps, routes, sent } = setup();
		routes.set(
			FEED,
			etagged(() => BODY),
		);
		await createSource(deps, { name: "A", url: FEED });
		const first = await fetchSource(deps, "S1");
		const forced = await fetchSource(deps, "S1", true);
		expect(sent[1]?.headers).toEqual({});
		expect(forced.changed).toBe(true);
		expect(forced.uploadId).not.toBe(first.uploadId);
	});

	it("saves a failure as lastError, keeps lastFetch, and clears the error on the next success", async () => {
		const { deps, routes, clock } = setup();
		routes.set(FEED, () => new Response(BODY));
		await createSource(deps, { name: "A", url: FEED });
		const first = await fetchSource(deps, "S1");
		routes.set(FEED, () => new Response("gone", { status: 404 }));
		clock.t += 60_000;
		await expect(fetchSource(deps, "S1")).rejects.toEqual(
			new ServiceError("HTTP_ERROR", "The server answered HTTP 404", 503),
		);
		const failed = await getSource(deps, "S1");
		expect(failed.lastError).toEqual({
			at: "2026-10-26T09:01:00.000Z",
			code: "HTTP_ERROR",
			message: "The server answered HTTP 404",
			status: 404,
		});
		expect(failed.lastFetch?.uploadId).toBe(first.uploadId);

		routes.set(FEED, () => new Response(BODY));
		await fetchSource(deps, "S1");
		expect(await getSource(deps, "S1")).not.toHaveProperty("lastError");
	});

	it("saves a download broken mid-body as FETCH_FAILED when storage wraps the stream error", async () => {
		const { deps, routes } = setup();
		deps.storage = new WrappingStorage();
		let sent = false;
		routes.set(
			FEED,
			() =>
				new Response(
					new ReadableStream<Uint8Array>({
						pull(controller) {
							if (sent) controller.error(new TypeError("terminated"));
							else controller.enqueue(new TextEncoder().encode("sku,Name\n"));
							sent = true;
						},
					}),
				),
		);
		await createSource(deps, { name: "A", url: FEED });
		await expect(fetchSource(deps, "S1")).rejects.toEqual(
			new ServiceError("FETCH_FAILED", "The download failed: terminated", 503),
		);
		expect((await getSource(deps, "S1")).lastError).toMatchObject({
			code: "FETCH_FAILED",
			message: "The download failed: terminated",
		});
		expect((deps.storage as WrappingStorage).files.size).toBe(0);
	});

	it("fails with CREDENTIAL_MISSING, never quoting the value, when the stored credential is invalid", async () => {
		const { deps, routes, sent } = setup();
		routes.set(FEED, () => new Response(BODY));
		await setCredential(deps.settings, "supplier", { kind: "header", header: "X-Key", value: "k" });
		await createSource(deps, { name: "A", url: FEED, credential: "supplier" });
		(deps.settings as MemorySettings).put(
			"credentials",
			JSON.stringify({ supplier: { header: "X-Key", value: "s3cret\r\nX-Evil: 1" } }),
		);
		const error = await fetchSource(deps, "S1").catch((e: unknown) => e);
		expect(error).toEqual(
			new ServiceError("CREDENTIAL_MISSING", 'Credential "supplier" does not exist', 409),
		);
		expect(JSON.stringify(await getSource(deps, "S1"))).not.toContain("s3cret");
		expect(sent).toEqual([]);
	});

	it("fails with CREDENTIAL_MISSING once the named credential is deleted", async () => {
		const { deps, routes, sent } = setup();
		routes.set(FEED, () => new Response(BODY));
		await setCredential(deps.settings, "supplier", { kind: "header", header: "X-Key", value: "k" });
		await createSource(deps, { name: "A", url: FEED, credential: "supplier" });
		deps.settings = new MemorySettings();
		await expect(fetchSource(deps, "S1")).rejects.toEqual(
			new ServiceError("CREDENTIAL_MISSING", 'Credential "supplier" does not exist', 409),
		);
		expect((await getSource(deps, "S1")).lastError?.code).toBe("CREDENTIAL_MISSING");
		expect(sent).toEqual([]);
	});

	it("maps each fetch failure to its code and status", async () => {
		const { deps, routes } = setup();
		await createSource(deps, { name: "A", url: FEED });
		routes.set(FEED, () => new Response("x".repeat(10_001)));
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({ code: "TOO_LARGE", status: 413 });
		deps.net.resolver = async () => ["192.168.0.10"];
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({
			code: "URL_BLOCKED",
			status: 400,
		});
		deps.net.resolver = async () => {
			throw new Error("ENOTFOUND");
		};
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({
			code: "FETCH_FAILED",
			status: 503,
		});
		await expect(fetchSource(deps, "nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	it("does not resurrect a source deleted during the fetch, and drops the new file", async () => {
		const { deps, routes, files } = setup();
		await createSource(deps, { name: "A", url: FEED });
		routes.set(FEED, () => {
			void deps.sources.delete("S1");
			return new Response(BODY);
		});
		await expect(fetchSource(deps, "S1")).rejects.toEqual(
			new ServiceError("CONFLICT", "The source was deleted or reconfigured during the fetch", 409),
		);
		expect(await deps.sources.get("S1")).toBeNull();
		expect(files()).toEqual([]);
	});

	it("keeps a concurrent rename made during the fetch", async () => {
		const { deps, routes } = setup();
		await createSource(deps, { name: "A", url: FEED });
		routes.set(FEED, () => {
			void updateSource(deps, { id: "S1", name: "Renamed" });
			return new Response(BODY);
		});
		await fetchSource(deps, "S1");
		expect(await getSource(deps, "S1")).toMatchObject({
			name: "Renamed",
			lastFetch: { sha256: sha(BODY) },
		});
	});

	it("keeps the lastFetch of a fetch that ran during an update, and drops the replaced file", async () => {
		const { deps, routes, files } = setup();
		let body = BODY;
		routes.set(FEED, () => new Response(body));
		await createSource(deps, { name: "A", url: FEED });
		const first = await fetchSource(deps, "S1");
		body = "sku,Name\nB,Two\n";
		routes.set(FEED, () => {
			void updateSource(deps, { id: "S1", name: "Renamed" });
			return new Response(body);
		});
		const second = await fetchSource(deps, "S1");
		const row = await getSource(deps, "S1");
		expect(row.name).toBe("Renamed");
		expect(row.lastFetch).toMatchObject({ uploadId: second.uploadId, sha256: sha(body) });
		expect(files()).toEqual([uploadKey(second.uploadId)]);
		expect(first.uploadId).not.toBe(second.uploadId);
	});

	it("drops the fetched file with CONFLICT when the URL changes during the fetch", async () => {
		const { deps, routes, files } = setup();
		await createSource(deps, { name: "A", url: FEED });
		routes.set(FEED, () => {
			void updateSource(deps, { id: "S1", url: "https://mirror.example.com/p.csv" });
			return new Response(BODY);
		});
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
		expect(await getSource(deps, "S1")).toMatchObject({ url: "https://mirror.example.com/p.csv" });
		expect(await getSource(deps, "S1")).not.toHaveProperty("lastFetch");
		expect(files()).toEqual([]);
	});

	it("resolves two concurrent fetches by retrying the save, leaving one file", async () => {
		const { deps, routes, files } = setup();
		let n = 0;
		routes.set(FEED, () => new Response(`sku,Name\nA,${++n}\n`));
		await createSource(deps, { name: "A", url: FEED });
		const [a, b] = await Promise.all([fetchSource(deps, "S1"), fetchSource(deps, "S1")]);
		expect(a.uploadId).not.toBe(b.uploadId);
		const row = await getSource(deps, "S1");
		expect(files()).toEqual([uploadKey(row.lastFetch?.uploadId ?? "")]);
		expect([a.uploadId, b.uploadId]).toContain(row.lastFetch?.uploadId);
	});
});

describe("update and delete races", () => {
	it("keeps a fetch result saved between the read and the write of an update", async () => {
		const { deps, routes } = setup();
		routes.set(FEED, () => new Response(BODY));
		await createSource(deps, { name: "A", url: FEED });
		const sources = deps.sources;
		let injected = false;
		const original = sources.compareAndSet.bind(sources);
		sources.compareAndSet = async (id, expected, data) => {
			if (!injected) {
				injected = true;
				await fetchSource(deps, "S1");
			}
			return original(id, expected, data);
		};
		const updated = await updateSource(deps, { id: "S1", name: "B" });
		expect(updated.lastFetch).toBeDefined();
		expect(await getSource(deps, "S1")).toMatchObject({ name: "B", lastFetch: updated.lastFetch });
	});

	it("does not resurrect a source deleted during an update", async () => {
		const { deps } = setup();
		await createSource(deps, { name: "A", url: FEED });
		const sources = deps.sources;
		const original = sources.compareAndSet.bind(sources);
		sources.compareAndSet = async (id, expected, data) => {
			await sources.delete(id);
			return original(id, expected, data);
		};
		await expect(updateSource(deps, { id: "S1", name: "B" })).rejects.toMatchObject({
			code: "NOT_FOUND",
		});
		expect(await deps.sources.get("S1")).toBeNull();
	});

	it("clears lastFetch, lastError and lastImport when only the credential is set to null", async () => {
		const { deps, routes } = setup();
		routes.set(FEED, () => new Response(BODY));
		await setCredential(deps.settings, "supplier", { kind: "header", header: "X-Key", value: "k" });
		await createSource(deps, { name: "A", url: FEED, credential: "supplier" });
		await jobFromSource(
			deps,
			"S1",
			{ force: false, dryRun: false, template: { fingerprint: "inline-T" } },
			async (uploadId) => jobUsing(uploadId, "created"),
		);
		const row = await getSource(deps, "S1");
		await deps.sources.put("S1", {
			...row,
			lastError: { at: "2026-10-26T09:00:00.000Z", code: "HTTP_ERROR", message: "x" },
		});
		expect(await getSource(deps, "S1")).toMatchObject({
			lastFetch: expect.anything(),
			lastImport: expect.anything(),
			lastError: expect.anything(),
		});
		const cleared = await updateSource(deps, { id: "S1", credential: null });
		for (const key of ["credential", "lastFetch", "lastError", "lastImport"]) {
			expect(cleared).not.toHaveProperty(key);
		}
	});
});

describe("fetchSource with paging", () => {
	const API = "https://api.example.com/c";
	const pages = (url: string) => {
		const p = Number(new URL(url).searchParams.get("page"));
		return Response.json({ items: p <= 2 ? [p] : [] });
	};

	it("a fetch without a template reads page 1 and says so", async () => {
		const { deps, routes, sent } = setup();
		routes.set(API, () =>
			Response.json({ items: [1] }, { headers: { link: `<${API}?p=2>; rel=next` } }),
		);
		await createSource(deps, { name: "A", url: API });
		expect((await fetchSource(deps, "S1")).pagesRead).toBe(1);
		expect(sent).toHaveLength(1);
		expect((await getSource(deps, "S1")).lastFetch?.pages).toBe(1);
	});

	it("reads every page with the template's paging", async () => {
		const { deps, routes } = setup();
		for (const p of [1, 2, 3]) routes.set(`${API}?page=${p}`, () => pages(`${API}?page=${p}`));
		await createSource(deps, { name: "A", url: API });
		const paged = {
			paging: { kind: "page", param: "page" },
			format: "json",
			records: "items",
		} as const;
		const result = await fetchSource(deps, "S1", false, paged);
		expect(result).toMatchObject({ changed: true, pagesRead: 3 });
		expect((await getSource(deps, "S1")).lastFetch).toMatchObject({ pages: 3 });
		expect(result.bytes).toBe('{"items":[1,2]}'.length);
	});

	it("answers TOO_MANY_PAGES with 413 and PAGING_OTHER_HOST with 400, saved as lastError", async () => {
		const { deps, routes } = setup();
		for (const p of [1, 2, 3]) routes.set(`${API}?page=${p}`, () => pages(`${API}?page=${p}`));
		await createSource(deps, { name: "A", url: API });
		const tooMany = {
			paging: { kind: "page", param: "page", maxPages: 1 },
			format: "json",
			records: "items",
		} as const;
		await expect(fetchSource(deps, "S1", false, tooMany)).rejects.toMatchObject({
			code: "TOO_MANY_PAGES",
			status: 413,
		});
		expect((await getSource(deps, "S1")).lastError?.code).toBe("TOO_MANY_PAGES");

		routes.set(API, () =>
			Response.json(
				{ items: [1] },
				{ headers: { link: "<https://evil.example.com/c>; rel=next" } },
			),
		);
		const link = { paging: { kind: "link" }, format: "json", records: "items" } as const;
		await expect(fetchSource(deps, "S1", false, link)).rejects.toMatchObject({
			code: "PAGING_OTHER_HOST",
			status: 400,
		});
	});

	it("answers upstream failures with 503, which Cloudflare passes through (Ruling 28)", async () => {
		const { deps, routes } = setup();
		await createSource(deps, { name: "A", url: FEED });
		const cases: Array<[string, () => Response]> = [
			["HTTP_ERROR", () => new Response("down", { status: 500 })],
			[
				"TOO_MANY_REDIRECTS",
				() => new Response(null, { status: 302, headers: { location: FEED } }),
			],
		];
		for (const [code, reply] of cases) {
			routes.set(FEED, reply);
			await expect(fetchSource(deps, "S1", true)).rejects.toMatchObject({ code, status: 503 });
		}
	});

	describe("assertWholeFeed (Ruling 34 I6: no missing phase on a partial feed)", () => {
		const paging = { kind: "page", param: "page" } as const;
		const template = (extra: Record<string, unknown> = {}) => ({
			version: 1,
			source: { format: "json", records: "items", paging },
			rules: { owner: "feed", missing: { action: "trash" } },
			...extra,
		});

		async function fetched(paged?: boolean) {
			const { deps, routes } = setup();
			for (const p of [1, 2, 3]) routes.set(`${API}?page=${p}`, () => pages(`${API}?page=${p}`));
			routes.set(API, () => Response.json({ items: [1] }));
			await createSource(deps, { name: "A", url: API });
			const result = paged
				? await fetchSource(deps, "S1", false, { paging, format: "json", records: "items" })
				: await fetchSource(deps, "S1");
			return { deps, uploadId: result.uploadId };
		}

		it("refuses a paged template with rules.missing on a page-1 fetch", async () => {
			const { deps, uploadId } = await fetched();
			const error = await assertWholeFeed(deps.sources, uploadId, template(), undefined).catch(
				(e: unknown) => e,
			);
			expect(error).toBeInstanceOf(ServiceError);
			expect(error).toMatchObject({ code: "PARTIAL_FEED", status: 409 });
			expect((error as Error).message).toContain("page 1");
		});

		it("refuses a fetch made with other paging, or another records path", async () => {
			const { deps, uploadId } = await fetched(true);
			const other = template({ source: { format: "json", records: "data", paging } });
			await expect(assertWholeFeed(deps.sources, uploadId, other, undefined)).rejects.toMatchObject(
				{
					code: "PARTIAL_FEED",
				},
			);
		});

		it("skips a connector source's row, whose fetch never pages (Ruling 35)", async () => {
			const { deps, uploadId } = await fetched();
			const row = await getSource(deps, "S1");
			// The same upload, as a connector source's latest fetch (no `paged`, as a provider gives).
			await deps.sources.put("S1", {
				...row,
				kind: "ftp",
				config: { host: "files.example.com" },
				url: undefined,
			} as never);
			await expect(
				assertWholeFeed(deps.sources, uploadId, template(), undefined),
			).resolves.toBeUndefined();
		});

		it("allows the same paging, no missing phase, or an upload no source fetched", async () => {
			const paged = await fetched(true);
			await expect(
				assertWholeFeed(paged.deps.sources, paged.uploadId, template(), undefined),
			).resolves.toBeUndefined();
			const page1 = await fetched();
			for (const [t, missing] of [
				[template(), false],
				[template({ rules: { owner: "feed" } }), undefined],
				[{ ...template(), source: { format: "json", records: "items" } }, undefined],
			] as const) {
				await expect(
					assertWholeFeed(page1.deps.sources, page1.uploadId, t, missing),
				).resolves.toBeUndefined();
			}
			await expect(
				assertWholeFeed(page1.deps.sources, "not-a-fetch", template(), undefined),
			).resolves.toBeUndefined();
		});
	});

	it("jobFromSource fetches with the paging it is given", async () => {
		const { deps, routes } = setup();
		for (const p of [1, 2, 3]) routes.set(`${API}?page=${p}`, () => pages(`${API}?page=${p}`));
		await createSource(deps, { name: "A", url: API });
		const paged = {
			paging: { kind: "page", param: "page" },
			format: "json",
			records: "items",
		} as const;
		await jobFromSource(
			deps,
			"S1",
			{ force: false, dryRun: false, template: { fingerprint: "inline-T" }, paged },
			async (uploadId) => jobUsing(uploadId, "created"),
		);
		expect((await getSource(deps, "S1")).lastFetch).toMatchObject({ pages: 3 });
	});
});

describe("jobFromSource", () => {
	const T = { fingerprint: "inline-T" } as const;
	const REAL = { force: false, dryRun: false, template: T };
	const DRY = { force: false, dryRun: true, template: T };

	function creator() {
		const created: string[] = [];
		let failNext = false;
		const create = async (uploadId: string) => {
			if (failNext) {
				failNext = false;
				throw new Error("invalid template");
			}
			created.push(uploadId);
			return { ...jobUsing(uploadId, "created"), id: `J${created.length}` };
		};
		return { created, create, failOnce: () => (failNext = true) };
	}

	it("passes the source ID to the job creator", async () => {
		const { deps, routes } = setup();
		routes.set(
			FEED,
			etagged(() => BODY),
		);
		await createSource(deps, { name: "A", url: FEED });
		const seen: [string, string][] = [];
		await jobFromSource(deps, "S1", REAL, async (uploadId, sourceId) => {
			seen.push([uploadId, sourceId]);
			return jobUsing(uploadId, "created");
		});
		expect(seen).toHaveLength(1);
		expect(seen[0]?.[1]).toBe("S1");
	});

	it("skips a real run of content already imported, and forces one", async () => {
		const { deps, routes } = setup();
		routes.set(
			FEED,
			etagged(() => BODY),
		);
		await createSource(deps, { name: "A", url: FEED });
		const { created, create } = creator();

		expect(await jobFromSource(deps, "S1", REAL, create)).toMatchObject({ id: "J1" });
		expect((await getSource(deps, "S1")).lastImport).toEqual({
			sha256: sha(BODY),
			uploadId: created[0],
			jobId: "J1",
			at: "2026-10-26T09:00:00.000Z",
			template: T,
		});
		expect(await jobFromSource(deps, "S1", REAL, create)).toEqual({
			skipped: "unchanged",
			sourceId: "S1",
			uploadId: created[0],
		});
		const forced = await jobFromSource(
			deps,
			"S1",
			{ force: true, dryRun: false, template: T },
			create,
		);
		expect(forced).toMatchObject({ id: "J2" });
		expect(created[1]).not.toBe(created[0]);
		expect((await getSource(deps, "S1")).lastImport?.jobId).toBe("J2");
	});

	it("remembers the format a real run read the source in, which a dry run leaves alone", async () => {
		const { deps, routes } = setup();
		let body = BODY;
		routes.set(
			FEED,
			etagged(() => body),
		);
		await createSource(deps, { name: "A", url: FEED });
		const { create } = creator();
		await jobFromSource(deps, "S1", { ...DRY, format: "csv" }, create);
		expect(await getSource(deps, "S1")).not.toHaveProperty("format");
		await jobFromSource(deps, "S1", { ...REAL, format: "json" }, create);
		expect((await getSource(deps, "S1")).format).toBe("json");
		// Kept when a run is skipped as unchanged, and when the import it names is cleared.
		await jobFromSource(deps, "S1", { ...REAL, format: "json" }, create);
		await clearLastImport(deps, "S1", "J2");
		expect(await getSource(deps, "S1")).toMatchObject({ format: "json" });
		body = "sku\nB\n";
		await jobFromSource(deps, "S1", { ...REAL, format: "jsonl" }, create);
		expect((await getSource(deps, "S1")).format).toBe("jsonl");
	});

	it("never skips a dry run, and a dry run does not count as an import", async () => {
		const { deps, routes } = setup();
		routes.set(
			FEED,
			etagged(() => BODY),
		);
		await createSource(deps, { name: "A", url: FEED });
		const { created, create } = creator();

		expect(await jobFromSource(deps, "S1", DRY, create)).toMatchObject({ id: "J1" });
		expect(await getSource(deps, "S1")).not.toHaveProperty("lastImport");
		// The fetch answers 304 now, yet the first real run is created without force.
		expect(await jobFromSource(deps, "S1", REAL, create)).toMatchObject({ id: "J2" });
		expect(await jobFromSource(deps, "S1", DRY, create)).toMatchObject({ id: "J3" });
		expect(await jobFromSource(deps, "S1", REAL, create)).toMatchObject({ skipped: "unchanged" });
		expect(created).toHaveLength(3);
	});

	it("records nothing when job creation fails, so the retry creates the job", async () => {
		const { deps, routes } = setup();
		routes.set(FEED, () => new Response(BODY));
		await createSource(deps, { name: "A", url: FEED });
		const { create, failOnce } = creator();
		failOnce();
		await expect(jobFromSource(deps, "S1", REAL, create)).rejects.toThrow("invalid template");
		expect(await getSource(deps, "S1")).not.toHaveProperty("lastImport");
		expect(await jobFromSource(deps, "S1", REAL, create)).toMatchObject({ id: "J1" });
	});

	it("forgets the last import when the URL changes", async () => {
		const { deps, routes } = setup();
		routes.set(FEED, () => new Response(BODY));
		routes.set("https://mirror.example.com/p.csv", () => new Response(BODY));
		await createSource(deps, { name: "A", url: FEED });
		const { create } = creator();
		await jobFromSource(deps, "S1", REAL, create);
		expect((await updateSource(deps, { id: "S1", name: "B" })).lastImport).toBeDefined();
		const moved = await updateSource(deps, { id: "S1", url: "https://mirror.example.com/p.csv" });
		expect(moved).not.toHaveProperty("lastImport");
		expect(await jobFromSource(deps, "S1", REAL, create)).toMatchObject({ id: "J2" });
	});

	it("declines to record an import over a deleted or reconfigured source", async () => {
		const { deps, routes } = setup();
		routes.set(FEED, () => new Response(BODY));
		routes.set("https://mirror.example.com/p.csv", () => new Response(BODY));
		await createSource(deps, { name: "A", url: FEED });
		await createSource(deps, { name: "B", url: FEED });

		await jobFromSource(deps, "S1", REAL, async (uploadId) => {
			await updateSource(deps, { id: "S1", url: "https://mirror.example.com/p.csv" });
			return jobUsing(uploadId, "created");
		});
		expect(await getSource(deps, "S1")).not.toHaveProperty("lastImport");

		await jobFromSource(deps, "S2", REAL, async (uploadId) => {
			await deps.sources.delete("S2");
			return jobUsing(uploadId, "created");
		});
		expect(await deps.sources.get("S2")).toBeNull();
	});

	it("still returns the job when recording the import fails", async () => {
		const { deps, routes } = setup();
		routes.set(FEED, () => new Response(BODY));
		await createSource(deps, { name: "A", url: FEED });
		const sources = deps.sources;
		const original = sources.getVersioned.bind(sources);
		let broken = false;
		sources.getVersioned = async (id) => {
			if (broken) throw new Error("storage down");
			return original(id);
		};
		const job = await jobFromSource(deps, "S1", REAL, async (uploadId) => {
			broken = true;
			return jobUsing(uploadId, "created");
		});
		expect(job).toMatchObject({ status: "created" });
		broken = false;
		expect(await getSource(deps, "S1")).not.toHaveProperty("lastImport");
	});

	it("skips unchanged content only for the same template (spec Ruling 29)", async () => {
		const { deps, routes } = setup();
		routes.set(
			FEED,
			etagged(() => BODY),
		);
		await createSource(deps, { name: "A", url: FEED });
		const { created, create } = creator();
		const run = (template: ImportTemplate | null, force = false) =>
			jobFromSource(deps, "S1", { force, dryRun: false, template }, create);
		const A = { id: "TA", revision: 1 };
		const B = { id: "TB", revision: 1 };
		expect(await run(A)).toMatchObject({ id: "J1" });
		expect(await run(B)).toMatchObject({ id: "J2" });
		expect(await run(A)).toMatchObject({ id: "J3" });
		expect(await run(A)).toMatchObject({ skipped: "unchanged" });
		expect((await getSource(deps, "S1")).lastImport).toMatchObject({ jobId: "J3", template: A });
		// The same saved template at revision 2.
		expect(await run({ id: "TA", revision: 2 })).toMatchObject({ id: "J4" });
		expect(await run({ id: "TA", revision: 2 })).toMatchObject({ skipped: "unchanged" });
		// Inline: the same fingerprint skips, another runs, and an unparsed template never skips.
		expect(await run({ fingerprint: "f1" })).toMatchObject({ id: "J5" });
		expect(await run({ fingerprint: "f1" })).toMatchObject({ skipped: "unchanged" });
		expect(await run({ fingerprint: "f2" })).toMatchObject({ id: "J6" });
		expect(await run(null)).toMatchObject({ id: "J7" });
		expect(await run(null)).toMatchObject({ id: "J8" });
		expect(created).toHaveLength(8);
		// force still runs; a dry run is never skipped nor recorded.
		expect(await run({ fingerprint: "f2" }, true)).toMatchObject({ id: "J9" });
		const dry = { force: false, dryRun: true, template: { fingerprint: "f2" } };
		expect(await jobFromSource(deps, "S1", dry, create)).toMatchObject({ id: "J10" });
		expect((await getSource(deps, "S1")).lastImport).toMatchObject({
			jobId: "J9",
			template: { fingerprint: "f2" },
		});
	});

	it("runs once after the upgrade: a lastImport without template never matches", async () => {
		const { deps, routes } = setup();
		routes.set(
			FEED,
			etagged(() => BODY),
		);
		await createSource(deps, { name: "A", url: FEED });
		const { create } = creator();
		await jobFromSource(deps, "S1", REAL, create);
		const row = await getSource(deps, "S1");
		const { template: _t, ...before } = row.lastImport as LastImport;
		await deps.sources.put("S1", { ...row, lastImport: before });
		expect(await jobFromSource(deps, "S1", REAL, create)).toMatchObject({ id: "J2" });
		expect(await jobFromSource(deps, "S1", REAL, create)).toMatchObject({ skipped: "unchanged" });
	});

	it("runs, without throwing, when the stored lastImport template is malformed", async () => {
		const { deps, routes } = setup();
		routes.set(
			FEED,
			etagged(() => BODY),
		);
		await createSource(deps, { name: "A", url: FEED });
		const { create } = creator();
		await jobFromSource(deps, "S1", REAL, create);
		let n = 1;
		for (const bad of [null, "inline-T", 7]) {
			const row = await getSource(deps, "S1");
			const lastImport = { ...row.lastImport, template: bad } as unknown as LastImport;
			await deps.sources.put("S1", { ...row, lastImport });
			n++;
			expect(await jobFromSource(deps, "S1", REAL, create)).toMatchObject({ id: `J${n}` });
		}
	});

	it("compares templates by kind, ID, revision and fingerprint", () => {
		expect(sameTemplate({ id: "T", revision: 1 }, { id: "T", revision: 1 })).toBe(true);
		expect(sameTemplate({ id: "T", revision: 1 }, { id: "T", revision: 2 })).toBe(false);
		expect(sameTemplate({ id: "T", revision: 1 }, { id: "U", revision: 1 })).toBe(false);
		expect(sameTemplate({ fingerprint: "f" }, { fingerprint: "f" })).toBe(true);
		expect(sameTemplate({ fingerprint: "f" }, { id: "f", revision: 1 })).toBe(false);
		expect(sameTemplate(undefined, { fingerprint: "f" })).toBe(false);
		expect(sameTemplate({ fingerprint: "f" }, null)).toBe(false);
		expect(sameTemplate(undefined, null)).toBe(false);
	});
});

describe("jobFromSource: a re-run on the staged file, and one record (Task 34)", () => {
	const T = { fingerprint: "inline-T" } as const;
	const paging = { kind: "page", param: "page" } as const;
	const API = "https://api.example.com/c";

	/** A source S1 fetched once (`sent` emptied after), and a job creator that records its files. */
	async function staged(body = BODY) {
		const t = setup();
		t.routes.set(
			FEED,
			etagged(() => body),
		);
		await createSource(t.deps, { name: "A", url: FEED });
		const fetched = await fetchSource(t.deps, "S1");
		t.sent.length = 0;
		const created: [string, string][] = [];
		const create = async (uploadId: string, sourceId: string) => {
			created.push([uploadId, sourceId]);
			return { ...jobUsing(uploadId, "created"), id: `J${created.length}` };
		};
		return { ...t, fetched, created, create };
	}

	it("reuseStaged creates the job from the latest staged file without a fetch", async () => {
		const { deps, sent, fetched, created, create } = await staged();
		const job = await jobFromSource(
			deps,
			"S1",
			{ force: false, dryRun: true, template: T, reuseStaged: true },
			create,
		);
		expect(job).toMatchObject({ id: "J1", uploadId: fetched.uploadId });
		expect(sent).toHaveLength(0);
		expect(created).toEqual([[fetched.uploadId, "S1"]]);
	});

	it("reuseStaged answers NO_STAGED_FILE when the file is gone", async () => {
		const { deps, fetched, create } = await staged();
		const reuse = { force: false, dryRun: true, template: T, reuseStaged: true };
		// Never fetched.
		await createSource(deps, { name: "B", url: FEED });
		const never = await jobFromSource(deps, "S2", reuse, create).catch((e: unknown) => e);
		expect(never).toBeInstanceOf(ServiceError);
		expect(never).toMatchObject({ code: "NO_STAGED_FILE", status: 409 });
		// Fetched, then the file was cleaned up.
		await new EmDashUploads(deps.storage).delete(fetched.uploadId);
		await expect(jobFromSource(deps, "S1", reuse, create)).rejects.toMatchObject({
			code: "NO_STAGED_FILE",
			status: 409,
		});
		await expect(jobFromSource(deps, "nope", reuse, create)).rejects.toMatchObject({
			code: "NOT_FOUND",
			status: 404,
		});
	});

	it("answers NO_STAGED_FILE when the file goes between the check and the job (M4)", async () => {
		const { deps, fetched } = await staged();
		const reuse = { force: false, dryRun: true, template: T, reuseStaged: true };
		const gone = async (): Promise<Job> => {
			throw new JobError("invalid_source", "gone", [], undefined, {
				cause: new SourceMissingError(fetched.uploadId),
			});
		};
		await expect(jobFromSource(deps, "S1", reuse, gone)).rejects.toMatchObject({
			code: "NO_STAGED_FILE",
			status: 409,
		});
		// Any other refusal is the job's own.
		const refused = async (): Promise<Job> => {
			throw new JobError("invalid_source", "bad CSV");
		};
		await expect(jobFromSource(deps, "S1", reuse, refused)).rejects.toBeInstanceOf(JobError);
	});

	it("a re-run on the same file is never skipped as unchanged, and counts as the import", async () => {
		const { deps, sent, fetched, create } = await staged();
		const real = { force: false, dryRun: false, template: T };
		expect(await jobFromSource(deps, "S1", real, create)).toMatchObject({ id: "J1" });
		expect(await jobFromSource(deps, "S1", real, create)).toMatchObject({ skipped: "unchanged" });
		sent.length = 0;
		const again = await jobFromSource(deps, "S1", { ...real, reuseStaged: true }, create);
		expect(again).not.toHaveProperty("skipped");
		expect(again).toMatchObject({ id: "J2", uploadId: fetched.uploadId });
		expect(sent).toHaveLength(0);
		expect((await getSource(deps, "S1")).lastImport).toMatchObject({ jobId: "J2", template: T });
	});

	it("an onlyKey run is never skipped and never recorded as the source's import", async () => {
		const { deps, create } = await staged();
		const real = { force: false, dryRun: false, template: T };
		await jobFromSource(deps, "S1", real, create);
		for (const reuseStaged of [false, true]) {
			const one = await jobFromSource(deps, "S1", { ...real, reuseStaged, onlyKey: true }, create);
			expect(one).not.toHaveProperty("skipped");
		}
		expect((await getSource(deps, "S1")).lastImport?.jobId).toBe("J1");
	});

	it("refuses a re-run that would run the missing phase on page 1 of a paged feed (PARTIAL_FEED)", async () => {
		const { deps, routes, sent } = setup();
		for (const p of [1, 2, 3]) {
			routes.set(`${API}?page=${p}`, () => Response.json({ items: p <= 2 ? [p] : [] }));
		}
		routes.set(API, () => Response.json({ items: [1] }));
		await createSource(deps, { name: "A", url: API });
		const page1 = await fetchSource(deps, "S1");
		sent.length = 0;
		const paged = { paging, format: "json", records: "items" } as const;
		const reuse = { force: false, dryRun: true, template: T, reuseStaged: true, paged };
		const create = async (uploadId: string) => jobUsing(uploadId, "created");
		const partial = await jobFromSource(deps, "S1", { ...reuse, missingPhase: true }, create).catch(
			(e: unknown) => e,
		);
		// M1: the advice fits a re-run, which has no preview and already names the source.
		expect(partial).toMatchObject({ code: "PARTIAL_FEED", status: 409, details: { staged: true } });
		expect((partial as Error).message).toBe(
			'The staged file is page 1 of the source "A" only, so rules.missing would treat the entries it lacks as missing. Fetch the source again with the template\'s paging, or run without the missing-entries phase',
		);
		// No missing phase (none in the template, missing: false, or onlyKey): page 1 is enough.
		expect(await jobFromSource(deps, "S1", reuse, create)).toMatchObject({
			uploadId: page1.uploadId,
		});
		// A staged file fetched with the template's paging is a whole feed.
		const whole = await fetchSource(deps, "S1", false, paged);
		sent.length = 0;
		expect(await jobFromSource(deps, "S1", { ...reuse, missingPhase: true }, create)).toMatchObject(
			{ uploadId: whole.uploadId },
		);
		expect(sent).toHaveLength(0);
	});
});

describe("recordPinnedImport: a dry run imported for real (Task 34 fix 1)", () => {
	const T = { id: "T1", revision: 2 } as const;

	it("records the import when its file is still the source's latest, and clears it otherwise", async () => {
		const { deps, routes } = setup();
		let body = "a\n1\n";
		routes.set(
			FEED,
			etagged(() => body),
		);
		await createSource(deps, { name: "A", url: FEED });
		const first = await fetchSource(deps, "S1");
		await recordPinnedImport(deps, "S1", first.uploadId, "J1", T);
		expect((await getSource(deps, "S1")).lastImport).toMatchObject({
			jobId: "J1",
			uploadId: first.uploadId,
			sha256: (await getSource(deps, "S1")).lastFetch?.sha256,
			template: T,
		});
		// A fetch since staged another file: the older file's import says nothing of it.
		body = "a\n2\n";
		await fetchSource(deps, "S1");
		await recordPinnedImport(deps, "S1", first.uploadId, "J2", T);
		expect((await getSource(deps, "S1")).lastImport).toBeUndefined();
		// A source deleted meanwhile is left alone.
		await expect(
			recordPinnedImport(deps, "nope", first.uploadId, "J3", T),
		).resolves.toBeUndefined();
	});

	it("remembers the format the import read the file in, whether or not it is the latest", async () => {
		const { deps, routes } = setup();
		let body = "a\n1\n";
		routes.set(
			FEED,
			etagged(() => body),
		);
		await createSource(deps, { name: "A", url: FEED });
		const first = await fetchSource(deps, "S1");
		await recordPinnedImport(deps, "S1", first.uploadId, "J1", T, "json");
		expect(await getSource(deps, "S1")).toMatchObject({
			format: "json",
			lastImport: { jobId: "J1" },
		});
		body = "a\n2\n";
		await fetchSource(deps, "S1");
		await recordPinnedImport(deps, "S1", first.uploadId, "J2", T, "xml");
		const row = await getSource(deps, "S1");
		expect(row.format).toBe("xml");
		expect(row.lastImport).toBeUndefined();
	});
});

describe("jobs/create input: reuseStaged and onlyKey (Task 34)", () => {
	const input = createPlugin().routes["jobs/create"]!.input!;
	const template = { version: 1 };
	const UP = `01ARZ3NDEKTSV4RRFFQ69G5FAV${"0".repeat(32)}`;
	const parse = (body: Record<string, unknown>) =>
		input.safeParse({ template, dryRun: true, ...body });

	it("takes reuseStaged for a dry run only: a real run imports its dry run (Ruling 38)", () => {
		expect(parse({ sourceId: "S1", reuseStaged: true, dryRun: false }).success).toBe(false);
		expect(parse({ sourceId: "S1", reuseStaged: false, dryRun: false }).success).toBe(true);
	});

	it("takes linkSourceId with an uploaded file only (the wizard's From a URL)", () => {
		expect(parse({ uploadId: UP, linkSourceId: "S1" }).success).toBe(true);
		expect(parse({ uploadId: UP, linkSourceId: "S1", dryRun: false }).success).toBe(true);
		expect(parse({ sourceId: "S1", linkSourceId: "S1" }).success).toBe(false);
		expect(parse({ uploadId: UP, linkSourceId: "bad id" }).success).toBe(false);
		expect(input.safeParse({ dryRunOf: "D1", dryRun: false, linkSourceId: "S1" }).success).toBe(
			false,
		);
	});

	it("takes dryRunOf alone, for a real run, with the pace at most", () => {
		const real = { dryRunOf: "D1", dryRun: false };
		expect(input.safeParse(real).success).toBe(true);
		expect(input.safeParse({ ...real, batchSize: 5, budgetMs: 1000 }).success).toBe(true);
		expect(input.safeParse({ ...real, dryRun: true }).success).toBe(false);
		expect(input.safeParse({ ...real, dryRunOf: "bad id" }).success).toBe(false);
		for (const extra of [
			{ sourceId: "S1" },
			{ uploadId: UP },
			{ template },
			{ templateId: "T1" },
			{ templateId: "T1", templateRevision: 2 },
			{ force: true },
			{ publish: true },
			{ journal: false },
			{ missing: false },
			{ minRecords: 2 },
			{ onlyKey: "k" },
			{ reuseStaged: true },
		]) {
			expect(input.safeParse({ ...real, ...extra }).success, JSON.stringify(extra)).toBe(false);
		}
	});

	it("takes reuseStaged with sourceId only, never with force", () => {
		expect(parse({ sourceId: "S1", reuseStaged: true }).success).toBe(true);
		expect(parse({ uploadId: UP, reuseStaged: true }).success).toBe(false);
		expect(parse({ sourceId: "S1", reuseStaged: true, force: true }).success).toBe(false);
		expect(parse({ sourceId: "S1", reuseStaged: false, force: true }).success).toBe(true);
	});

	it("takes an onlyKey of 1-256 characters, the key maximum, trimmed (Ruling 39)", () => {
		expect(parse({ sourceId: "S1", onlyKey: "isbn-2" }).success).toBe(true);
		expect(parse({ uploadId: UP, onlyKey: "k".repeat(256) }).success).toBe(true);
		for (const onlyKey of ["", "   ", "k".repeat(257), 7]) {
			expect(parse({ uploadId: UP, onlyKey }).success).toBe(false);
		}
		const parsed = parse({ uploadId: UP, onlyKey: " isbn-2 " });
		expect(parsed.data).toMatchObject({ onlyKey: "isbn-2" });
	});
});

describe("stagedFileOf: whether a job's file is still its source's latest (Task 34)", () => {
	it("is true for a job of the source's latest staged file, once per source read", async () => {
		const { deps, routes, storage } = setup();
		routes.set(FEED, () => new Response(BODY));
		await createSource(deps, { name: "A", url: FEED });
		const first = await fetchSource(deps, "S1");
		const uploads = new EmDashUploads(storage);
		const job = (over: Record<string, unknown>) =>
			({ ...jobUsing(first.uploadId, "completed"), feedSourceId: "S1", ...over }) as Job;
		const staged = stagedFileOf(deps.sources, uploads);
		expect(await staged(job({}))).toBe(true);
		// XLSX: the workbook is the staged file.
		expect(await staged(job({ uploadId: "sheet", sourceUploadId: first.uploadId }))).toBe(true);
		// Before M6b a job named its source only as sourceId.
		expect(await staged(job({ feedSourceId: undefined, sourceId: "S1" }))).toBe(true);
		expect(await staged(job({ uploadId: "older" }))).toBe(false);
		expect(await staged(job({ feedSourceId: undefined }))).toBe(false);
		expect(await staged(job({ feedSourceId: "gone" }))).toBe(false);
		expect(await staged(job({ kind: "rollback" }))).toBe(false);
		// The file cleaned up.
		await uploads.delete(first.uploadId);
		expect(await stagedFileOf(deps.sources, uploads)(job({}))).toBe(false);
	});
});

describe("latestSourceUploads", () => {
	it("lists the latest staged file of every source that has one", async () => {
		const { deps, routes } = setup();
		routes.set(FEED, () => new Response(BODY));
		for (let i = 0; i < 3; i++) await createSource(deps, { name: `S${i}`, url: FEED });
		const a = await fetchSource(deps, "S1");
		const b = await fetchSource(deps, "S3");
		expect(await latestSourceUploads(deps.sources)).toEqual(new Set([a.uploadId, b.uploadId]));
	});
});

describe("noteFetchRecords", () => {
	/** A completed job of source S1 that read `uploadId`, with `seq` records read. */
	const done = (uploadId: string, seq: number, extra: Record<string, unknown> = {}): Job =>
		({
			id: "J1",
			kind: "import",
			status: "completed",
			feedSourceId: "S1",
			uploadId,
			cursor: { offset: 0, seq },
			...extra,
		}) as unknown as Job;

	async function fetched() {
		const t = setup();
		t.routes.set(FEED, () => new Response(BODY));
		await createSource(t.deps, { name: "A", url: FEED });
		const first = await fetchSource(t.deps, "S1");
		return { ...t, first };
	}

	it("saves the records a completed job read from the source's latest fetch", async () => {
		const { deps, first } = await fetched();
		await noteFetchRecords(deps, done(first.uploadId, 12));
		expect((await getSource(deps, "S1")).lastFetch?.records).toBe(12);
		// The missing phase's rows follow the records: its first seq is their count.
		await noteFetchRecords(deps, done(first.uploadId, 15, { missing: { fromSeq: 13 } }));
		expect((await getSource(deps, "S1")).lastFetch?.records).toBe(13);
	});

	it("matches an XLSX job by the workbook it was converted from", async () => {
		const { deps, first } = await fetched();
		await noteFetchRecords(deps, done("converted", 4, { sourceUploadId: first.uploadId }));
		expect((await getSource(deps, "S1")).lastFetch?.records).toBe(4);
	});

	it("leaves the source alone for another fetch, an unfinished job or a rollback", async () => {
		const { deps, first } = await fetched();
		const before = await getSource(deps, "S1");
		await noteFetchRecords(deps, done("older-upload", 3));
		await noteFetchRecords(deps, done(first.uploadId, 3, { status: "running" }));
		await noteFetchRecords(deps, done(first.uploadId, 3, { kind: "rollback" }));
		await noteFetchRecords(deps, done(first.uploadId, 3, { feedSourceId: undefined }));
		await noteFetchRecords(deps, done(first.uploadId, 3, { feedSourceId: "gone" }));
		expect(await getSource(deps, "S1")).toEqual(before);
	});

	it("keeps the count through a fetch of the same content, and drops it for new content", async () => {
		const { deps, routes, first } = await fetched();
		await noteFetchRecords(deps, done(first.uploadId, 1));
		expect((await fetchSource(deps, "S1")).changed).toBe(false);
		expect((await getSource(deps, "S1")).lastFetch?.records).toBe(1);
		routes.set(FEED, () => new Response(`${BODY}B,Two\n`));
		expect((await fetchSource(deps, "S1")).changed).toBe(true);
		expect((await getSource(deps, "S1")).lastFetch).not.toHaveProperty("records");
	});
});

describe("a URL source with an OAuth credential (connectors.md §10.1, §10.5)", () => {
	it("refuses a source with an oauth2-client credential with PRO_REQUIRED and makes no request", async () => {
		const { deps, routes, sent } = setup();
		await saveOAuth(deps.settings as MemorySettings, "api", CLIENT_CREDENTIAL);
		const fetchSpy = vi.fn(() => new Response(BODY));
		routes.set(FEED, fetchSpy);
		await createSource(deps, { name: "Feed", url: FEED, credential: "api" });
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({
			code: "PRO_REQUIRED",
			status: 403,
		});
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(sent).toEqual([]);
	});

	it("sends the core's token as Bearer, and stores no token on the source", async () => {
		const { deps, routes, sent } = setup();
		const protocol = stubProtocol();
		deps.context = { ...deps.context, oauth: protocol };
		await saveOAuth(deps.settings as MemorySettings, "api", CODE_CREDENTIAL, fixtureTokens());
		routes.set(FEED, () => new Response(BODY));
		await createSource(deps, { name: "Feed", url: FEED, credential: "api" });
		await fetchSource(deps, "S1");
		expect(sent.map((r) => r.headers.authorization)).toEqual(["Bearer fixture-access"]);
		expect(protocol.require).toHaveBeenCalledOnce();
		expect(JSON.stringify(await getSource(deps, "S1"))).not.toContain("fixture-access");
	});

	it("refreshes once after a 401, then answers AUTH_FAILED (400) on a second", async () => {
		const { deps, routes, sent } = setup();
		const protocol = stubProtocol();
		deps.context = { ...deps.context, oauth: protocol };
		await saveOAuth(deps.settings as MemorySettings, "api", CODE_CREDENTIAL, fixtureTokens());
		routes.set(FEED, () => new Response("no", { status: 401 }));
		await createSource(deps, { name: "Feed", url: FEED, credential: "api" });
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({
			code: "AUTH_FAILED",
			status: 400,
		});
		expect(sent.map((r) => r.headers.authorization)).toEqual([
			"Bearer fixture-access",
			"Bearer new-access",
		]);
		expect(protocol.refresh).toHaveBeenCalledOnce();
	});

	it("refuses a Shopify sign-in on a URL source", async () => {
		const { deps } = setup();
		await saveOAuth(deps.settings as MemorySettings, "store", SHOPIFY_CREDENTIAL);
		await expect(
			createSource(deps, { name: "Feed", url: FEED, credential: "store" }),
		).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 400 });
	});
});
