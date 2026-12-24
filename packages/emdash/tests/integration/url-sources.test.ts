import { createHash } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { UPLOAD_PREFIX } from "../../src/emdash/uploads.js";
import type { Job } from "../../src/engine/types.js";
import type { SourceRow } from "../../src/plugin/sources.js";
import { productsXlsx, xlsxTemplate } from "../fixtures/xlsx.js";
import { ApiError, Client, devBypass } from "./client.js";
import { withDb } from "./db.js";
import { FeedServer } from "./feed-server.js";
import { productsCsv, template } from "./fixtures.js";
import { type DevServer, startServer, stopServer } from "./server.js";

const PORT = 4395;
const TOKEN = "Bearer feed-token-7f3a";

type Skipped = { skipped: "unchanged"; sourceId: string; uploadId: string };

let server: DevServer;
let client: Client;
const feeds = new FeedServer();

beforeAll(async () => {
	await feeds.start();
	// Its own server: URL sources here fetch from 127.0.0.1, which needs allowPrivateNetwork.
	server = await startServer(PORT, undefined, undefined, true);
	client = new Client(server.baseUrl, await devBypass(server.baseUrl));
	await client.createProducts("it_url");
});

afterAll(async () => {
	await stopServer(server);
	await rm(server.dir, { recursive: true, force: true });
	await feeds.stop();
});

const createJob = (sourceId: string, extra: Record<string, unknown> = {}) =>
	client.plugin<Job | Skipped>("jobs/create", {
		sourceId,
		template: template("it_url"),
		dryRun: false,
		...extra,
	});

async function runJob(sourceId: string): Promise<Job> {
	const job = await createJob(sourceId);
	if ("skipped" in job) throw new Error(`Expected a job, got ${JSON.stringify(job)}`);
	return client.runToEnd(job.id);
}

const failure = (promise: Promise<unknown>) => promise.catch((e: unknown) => e);

const stagedFilesFor = async (uploadId: string) =>
	(await readdir(server.uploadsDir).catch(() => [] as string[])).filter(
		(f) => f.startsWith(UPLOAD_PREFIX) && f.includes(uploadId),
	);

describe("URL sources on Node", () => {
	let bearer: SourceRow;
	let plain: SourceRow;

	it("imports a feed through a bearer credential that no route returns", async () => {
		feeds.feeds.set("/bearer.csv", { body: productsCsv(5), etag: true, authorization: TOKEN });
		expect(
			await client.plugin("credentials/set", {
				name: "feed-token",
				header: "Authorization",
				value: TOKEN,
			}),
		).toEqual({ name: "feed-token", kind: "header", header: "Authorization" });
		const listed = await client.plugin("credentials/list", {});
		expect(listed).toEqual([{ name: "feed-token", kind: "header", header: "Authorization" }]);
		// EmDash stored the setting as an AES-GCM envelope, not as the JSON text.
		const raw = withDb(server.dbPath, (db) =>
			db
				.prepare("SELECT value FROM options WHERE name = ?")
				.get("plugin:fluximporter:settings:credentials"),
		) as { value: string };
		expect(JSON.parse(raw.value)).toMatchObject({ $emdash: "plugin-setting", v: 1 });
		expect(raw.value).not.toContain("feed-token-7f3a");

		bearer = await client.plugin<SourceRow>("sources/create", {
			name: "Bearer feed",
			url: feeds.url("/bearer.csv"),
			credential: "feed-token",
		});
		expect(JSON.stringify(bearer)).not.toContain("feed-token-7f3a");
		const done = await runJob(bearer.id);
		expect(done).toMatchObject({ status: "completed", counters: { created: 5, failed: 0 } });
		expect(feeds.log("/bearer.csv").map((r) => [r.status, r.headers.authorization])).toEqual([
			[200, TOKEN],
		]);
		const stored = await client.plugin<SourceRow>("sources/get", { id: bearer.id });
		// The completed job's records are saved on the fetch it read.
		expect(stored.lastFetch).toMatchObject({ status: 200, uploadId: done.uploadId, records: 5 });
		expect(JSON.stringify(stored)).not.toContain("feed-token-7f3a");
	});

	it("skips a re-run when the server answers 304, keeping the staged file", async () => {
		const first = await client.plugin<SourceRow>("sources/get", { id: bearer.id });
		expect(await createJob(bearer.id)).toEqual({
			skipped: "unchanged",
			sourceId: bearer.id,
			uploadId: first.lastFetch?.uploadId,
		});
		const second = feeds.log("/bearer.csv")[1];
		expect(second?.status).toBe(304);
		expect(second?.headers["if-none-match"]).toMatch(/^"[0-9a-f]{16}"$/);
		expect(
			(await client.plugin<SourceRow>("sources/get", { id: bearer.id })).lastFetch,
		).toMatchObject({ status: 304, uploadId: first.lastFetch?.uploadId, records: 5 });
	});

	it("skips a re-run when a server without validators sends the same body", async () => {
		feeds.feeds.set("/plain.csv", { body: productsCsv(5) });
		plain = await client.plugin<SourceRow>("sources/create", {
			name: "Plain feed",
			url: feeds.url("/plain.csv"),
		});
		expect((await runJob(plain.id)).counters).toMatchObject({ unchanged: 5, created: 0 });
		const skipped = await createJob(plain.id);
		expect(skipped).toMatchObject({ skipped: "unchanged", sourceId: plain.id });
		expect(feeds.log("/plain.csv").map((r) => [r.status, r.headers["if-none-match"]])).toEqual([
			[200, undefined],
			[200, undefined],
		]);
	});

	it("creates a new job when the body changes, and with force when it does not", async () => {
		feeds.feeds.set("/plain.csv", { body: productsCsv(6) });
		expect((await runJob(plain.id)).counters).toMatchObject({ created: 1, unchanged: 5 });
		const forced = await createJob(plain.id, { force: true });
		expect(forced).toMatchObject({ status: "created" });
		// Finish it, so no job may still read the source's file when the source is deleted.
		await client.runToEnd((forced as Job).id);
	});

	it("never skips a dry run, and runs the real import after it without force", async () => {
		feeds.feeds.set("/dry.csv", { body: productsCsv(3), etag: true });
		const dry = await client.plugin<SourceRow>("sources/create", {
			name: "Dry-run feed",
			url: feeds.url("/dry.csv"),
		});
		const preview = await createJob(dry.id, { dryRun: true });
		expect(preview).toMatchObject({ status: "created", dryRun: true });
		await client.runToEnd((preview as Job).id);
		// The second fetch is a 304, but nothing from this feed has been imported yet.
		const real = await createJob(dry.id);
		expect(real).toMatchObject({ status: "created", dryRun: false });
		await client.runToEnd((real as Job).id);
		expect(await createJob(dry.id)).toMatchObject({ skipped: "unchanged", sourceId: dry.id });
		expect(feeds.log("/dry.csv").map((r) => r.status)).toEqual([200, 304, 304]);
	});

	it("runs again on the latest staged file without a fetch, and re-imports one record (Task 34)", async () => {
		feeds.feeds.set("/rerun.csv", { body: productsCsv(3), etag: true });
		const source = await client.plugin<SourceRow>("sources/create", {
			name: "Re-run feed",
			url: feeds.url("/rerun.csv"),
		});
		const reuse = { reuseStaged: true };
		// Never fetched: no file to run again.
		expect(await failure(createJob(source.id, { ...reuse, dryRun: true }))).toMatchObject({
			status: 409,
			code: "NO_STAGED_FILE",
		});
		expect(await failure(createJob(source.id, { ...reuse, force: true }))).toMatchObject({
			status: 400,
			code: "VALIDATION_ERROR",
		});
		const first = await runJob(source.id);
		const fetches = feeds.log("/rerun.csv").length;

		// The same content and template: a plain re-run is skipped, the staged re-run is not.
		expect(await createJob(source.id)).toMatchObject({ skipped: "unchanged" });
		// A real run of the staged file goes through its dry run (Ruling 38).
		expect(await failure(createJob(source.id, reuse))).toMatchObject({
			status: 400,
			code: "VALIDATION_ERROR",
		});
		const dry = (await createJob(source.id, { ...reuse, dryRun: true })) as Job;
		expect(dry).toMatchObject({ status: "created", uploadId: first.uploadId });
		await client.runToEnd(dry.id);
		const again = await client.plugin<Job>("jobs/create", { dryRunOf: dry.id, dryRun: false });
		expect(again).toMatchObject({
			uploadId: first.uploadId,
			dryRunOf: dry.id,
			sourceId: source.id,
		});
		expect(await client.runToEnd(again.id)).toMatchObject({
			status: "completed",
			counters: { unchanged: 3 },
		});

		const one = await createJob(source.id, { ...reuse, dryRun: true, onlyKey: "SKU-1" });
		const planned = await client.runToEnd((one as Job).id);
		expect(planned).toMatchObject({ status: "completed", onlyKey: "SKU-1" });
		expect((await client.records(planned.id)).map((r) => r.sourceKey)).toEqual(["SKU-1"]);

		const none = await createJob(source.id, { ...reuse, dryRun: true, onlyKey: "nope" });
		expect(await client.runToEnd((none as Job).id)).toMatchObject({
			status: "failed",
			error: { code: "KEY_NOT_FOUND" },
		});
		// One plain re-run asked the server; the staged re-runs never did.
		expect(feeds.log("/rerun.csv")).toHaveLength(fetches + 1);

		// The Jobs tab offers the re-run on the newest import, whose file is the latest.
		const rows = await client.plugin<{ items: { id: string; staged?: true }[] }>(
			"jobs/summaries",
			{},
		);
		expect(rows.items.find((r) => r.id === (again as Job).id)).toMatchObject({ staged: true });
	});

	it("imports exactly the file its dry run read, once, whatever was fetched since (Task 34 fix 1)", async () => {
		await client.createProducts("it_url_pin");
		feeds.feeds.set("/pinned.csv", { body: productsCsv(3, () => "1.5"), etag: true });
		const source = await client.plugin<SourceRow>("sources/create", {
			name: "Pinned feed",
			url: feeds.url("/pinned.csv"),
		});
		const pinned = (collection: string, extra: Record<string, unknown> = {}) =>
			client.plugin<Job | Skipped>("jobs/create", {
				sourceId: source.id,
				template: template(collection),
				...extra,
			});
		const first = (await pinned("it_url_pin", { dryRun: false })) as Job;
		await client.runToEnd(first.id);
		const dry = (await pinned("it_url_pin", { dryRun: true, reuseStaged: true })) as Job;
		expect(await client.runToEnd(dry.id)).toMatchObject({
			status: "completed",
			counters: { unchanged: 3 },
		});

		// A schedule's fetch stages other content before the click: one product, other prices.
		feeds.feeds.set("/pinned.csv", { body: productsCsv(1, () => "9.5"), etag: true });
		const fetched = await client.plugin<{ uploadId: string }>("sources/fetch", { id: source.id });
		expect(fetched.uploadId).not.toBe(dry.uploadId);

		const real = await client.plugin<Job>("jobs/create", { dryRunOf: dry.id, dryRun: false });
		expect(real).toMatchObject({ uploadId: dry.uploadId, dryRunOf: dry.id, sourceId: source.id });
		expect(await client.runToEnd(real.id)).toMatchObject({
			status: "completed",
			counters: { unchanged: 3, created: 0, updated: 0 },
		});
		const prices = (await client.listAll("it_url_pin")).map((p) => p.data.price);
		expect(prices).toEqual([1.5, 1.5, 1.5]);
		expect(await client.plugin("jobs/get", { id: dry.id })).toMatchObject({ startedAs: real.id });

		// Imported once: a second click, and a job that is no dry run, are refused.
		expect(
			await failure(client.plugin("jobs/create", { dryRunOf: dry.id, dryRun: false })),
		).toMatchObject({ status: 409, code: "DRY_RUN_USED" });
		expect(
			await failure(client.plugin("jobs/create", { dryRunOf: real.id, dryRun: false })),
		).toMatchObject({ status: 409, code: "NOT_A_DRY_RUN" });
		// The import was of an older file than the latest, so it names no content to skip.
		const stored = await client.plugin<SourceRow>("sources/get", { id: source.id });
		expect(stored.lastImport).toBeUndefined();
	});

	it("links the wizard's import of a fetched file to its source, so the next run skips on a 304", async () => {
		await client.createProducts("it_url_wizard");
		feeds.feeds.set("/wizard.csv", { body: productsCsv(3), etag: true });
		const source = await client.plugin<SourceRow>("sources/create", {
			name: "Wizard feed",
			url: feeds.url("/wizard.csv"),
		});
		// The wizard's From a URL: a fetch, a dry run and its real run of the fetched file.
		const { uploadId } = await client.plugin<{ uploadId: string }>("sources/fetch", {
			id: source.id,
		});
		const wizard = (dryRun: boolean, file: string) =>
			client.plugin<Job>("jobs/create", {
				uploadId: file,
				linkSourceId: source.id,
				template: template("it_url_wizard"),
				dryRun,
				origin: "wizard",
			});
		const dry = await wizard(true, uploadId);
		expect(dry).toMatchObject({ sourceId: source.id, feedSourceId: source.id });
		await client.runToEnd(dry.id);
		const real = await wizard(false, dry.uploadId);
		expect(real).toMatchObject({ sourceId: source.id, feedSourceId: source.id, origin: "wizard" });
		await client.runToEnd(real.id);

		// The entry's Import panel names the source, so it offers Re-import.
		const ids = (await client.records(real.id)).flatMap((r) => (r.entryId ? [r.entryId] : []));
		const info = await client.plugin<Record<string, { sourceId?: string }>>("entries/info", {
			collection: "it_url_wizard",
			locale: "en",
			ids,
		});
		expect(ids.map((id) => info[id]?.sourceId)).toEqual([source.id, source.id, source.id]);

		// The import is the source's last, with the format it was read in.
		const stored = await client.plugin<SourceRow>("sources/get", { id: source.id });
		expect(stored.lastImport).toMatchObject({ jobId: real.id, uploadId });
		expect(stored.format).toBe("csv");

		// The next run of the same template: the server answers 304, and nothing is imported.
		expect(await createJob(source.id, { template: template("it_url_wizard") })).toEqual({
			skipped: "unchanged",
			sourceId: source.id,
			uploadId,
		});
		expect(feeds.log("/wizard.csv").map((r) => r.status)).toEqual([200, 304]);

		// A link takes an uploaded file only, and names a source that exists.
		expect(
			await failure(
				client.plugin("jobs/create", {
					sourceId: source.id,
					linkSourceId: source.id,
					template: template("it_url_wizard"),
					dryRun: true,
				}),
			),
		).toMatchObject({ status: 400 });
		expect(
			await failure(
				client.plugin("jobs/create", {
					uploadId,
					linkSourceId: "01JZNOSUCHSOURCE0000000000",
					template: template("it_url_wizard"),
					dryRun: true,
				}),
			),
		).toMatchObject({ status: 404 });
	});

	it("imports an XLSX feed through a converted copy, keeping the fetched workbook", async () => {
		await client.createProducts("it_url_xlsx");
		feeds.feeds.set("/products.xlsx", { body: await productsXlsx(4), etag: true });
		const source = await client.plugin<SourceRow>("sources/create", {
			name: "XLSX feed",
			url: feeds.url("/products.xlsx"),
		});
		const create = () =>
			client.plugin<Job | Skipped>("jobs/create", {
				sourceId: source.id,
				template: xlsxTemplate("it_url_xlsx"),
				dryRun: false,
			});
		const job = await create();
		if ("skipped" in job) throw new Error(`Expected a job, got ${JSON.stringify(job)}`);
		const { lastFetch } = await client.plugin<SourceRow>("sources/get", { id: source.id });
		expect(job.sourceUploadId).toBe(lastFetch?.uploadId);
		expect(job.uploadId).not.toBe(job.sourceUploadId);
		expect(await client.runToEnd(job.id)).toMatchObject({
			status: "completed",
			counters: { created: 4, failed: 0 },
		});
		// The finished job deleted its converted copy; the workbook stays as the source's latest file.
		expect(await stagedFilesFor(job.uploadId)).toEqual([]);
		expect(await stagedFilesFor(job.sourceUploadId ?? "")).toHaveLength(1);
		expect(await create()).toEqual({
			skipped: "unchanged",
			sourceId: source.id,
			uploadId: job.sourceUploadId,
		});
		expect(feeds.log("/products.xlsx").map((r) => r.status)).toEqual([200, 304]);
	});

	describe("paged API sources (template-format.md §10)", () => {
		const PAGED_TOKEN = "Bearer paged-token-51c2";
		/** Products 0 to `total - 1` keyed `<prefix>-<i>`, `size` a page at `?page=` from 1, as JSON. */
		const productPages =
			(prefix: string, total: number, size: number) => (query: URLSearchParams) => {
				const page = Number(query.get("page"));
				const items = [];
				for (let i = (page - 1) * size; i < Math.min(page * size, total); i++) {
					items.push({
						sku: `${prefix}-${i}`,
						Name: `Paged ${i}`,
						Price: `${i}.25`,
						Released: "01/03/2026",
						Handle: `${prefix.toLowerCase()}-${i}`,
					});
				}
				return { body: JSON.stringify({ meta: { page }, data: { items } }) };
			};
		const pagedTemplate = (
			paging: Record<string, unknown>,
			extra: Record<string, unknown> = {},
		) => ({
			...template("it_url"),
			source: { format: "json", records: "data.items", paging },
			...extra,
		});
		const PAGE = { kind: "page", param: "page" };

		/** A paged API of 7 products, 3 a page, at its own path, behind its own credential. */
		async function pagedApi(name: string): Promise<{ source: SourceRow; path: string }> {
			const path = `/api/${name}`;
			feeds.feeds.set(path, {
				body: "",
				authorization: PAGED_TOKEN,
				pages: productPages(name, 7, 3),
			});
			const source = await client.plugin<SourceRow>("sources/create", {
				name: `Paged ${name}`,
				url: feeds.url(`${path}?sort=sku`),
				credential: "paged-token",
			});
			return { source, path };
		}

		async function run(sourceId: string, paging: Record<string, unknown> = PAGE): Promise<Job> {
			const job = await createJob(sourceId, { template: pagedTemplate(paging) });
			if ("skipped" in job) throw new Error("expected a job");
			return client.runToEnd(job.id);
		}

		beforeAll(async () => {
			await client.plugin("credentials/set", {
				name: "paged-token",
				header: "Authorization",
				value: PAGED_TOKEN,
			});
		});

		it("imports every page through the credential, one merged file", async () => {
			const { source, path } = await pagedApi("PGA");
			const done = await run(source.id);
			expect(done).toMatchObject({ status: "completed", counters: { created: 7, failed: 0 } });
			expect(feeds.log(path).map((r) => [r.url, r.headers.authorization])).toEqual([
				[`${path}?sort=sku&page=1`, PAGED_TOKEN],
				[`${path}?sort=sku&page=2`, PAGED_TOKEN],
				[`${path}?sort=sku&page=3`, PAGED_TOKEN],
				[`${path}?sort=sku&page=4`, PAGED_TOKEN],
			]);
			const stored = await client.plugin<SourceRow>("sources/get", { id: source.id });
			expect(stored.lastFetch).toMatchObject({ status: 200, pages: 4, records: 7 });
			expect(stored.lastFetch?.etag).toBeUndefined();
		});

		it("skips a re-run when the merged file is unchanged, sending no validator", async () => {
			const { source, path } = await pagedApi("PGB");
			await run(source.id);
			const before = feeds.log(path).length;
			const skipped = await createJob(source.id, { template: pagedTemplate(PAGE) });
			expect(skipped).toMatchObject({ skipped: "unchanged", sourceId: source.id });
			const again = feeds.log(path).slice(before);
			expect(again).toHaveLength(4);
			expect(again.every((r) => r.headers["if-none-match"] === undefined)).toBe(true);
		});

		it("follows relative Link headers", async () => {
			feeds.feeds.set("/api/linked", {
				body: "",
				pages: (query) => {
					const page = Number(query.get("page") ?? "1");
					const items = productPages("PGL", 4, 2)(new URLSearchParams({ page: String(page) }));
					return {
						...items,
						headers: page < 2 ? { link: `</api/linked?page=${page + 1}>; rel="next"` } : {},
					};
				},
			});
			const linked = await client.plugin<SourceRow>("sources/create", {
				name: "Linked API",
				url: feeds.url("/api/linked"),
			});
			expect(await run(linked.id, { kind: "link" })).toMatchObject({
				status: "completed",
				counters: { created: 4, failed: 0 },
			});
			expect(feeds.log("/api/linked").map((r) => r.url)).toEqual([
				"/api/linked",
				"/api/linked?page=2",
			]);
		});

		it("fails with TOO_MANY_PAGES (413) past maxPages, staging nothing, saved as lastError", async () => {
			const { source } = await pagedApi("PGC");
			const error = await failure(
				createJob(source.id, { template: pagedTemplate({ ...PAGE, maxPages: 2 }) }),
			);
			expect(error).toMatchObject({ status: 413, code: "TOO_MANY_PAGES" });
			const stored = await client.plugin<SourceRow>("sources/get", { id: source.id });
			expect(stored.lastError).toMatchObject({ code: "TOO_MANY_PAGES" });
			expect(stored.lastFetch).toBeUndefined();
		});

		it("a fetch without a template reads page 1; with the wizard's source block, every page", async () => {
			const { source, path } = await pagedApi("PGD");
			const first = await client.plugin<{ pagesRead: number }>("sources/fetch", { id: source.id });
			expect(first.pagesRead).toBe(1);
			expect(feeds.log(path).at(-1)?.url).toBe(`${path}?sort=sku`);
			const fetched = await client.plugin<{ pagesRead: number }>("sources/fetch", {
				id: source.id,
				source: { format: "json", records: "data.items", paging: PAGE },
			});
			expect(fetched.pagesRead).toBe(4);
			const error = await failure(
				client.plugin("sources/fetch", {
					id: source.id,
					source: { format: "csv", paging: { kind: "link" } },
				}),
			);
			expect(error).toMatchObject({ status: 400 });
		});

		it("refuses a missing-entries phase on a page-1 fetch with PARTIAL_FEED (409) (Ruling 34 I6)", async () => {
			const { source } = await pagedApi("PGE");
			const { uploadId } = await client.plugin<{ uploadId: string }>("sources/fetch", {
				id: source.id,
			});
			const withMissing = pagedTemplate(PAGE, {
				rules: { owner: "paged-pge", missing: { action: "trash" } },
			});
			const error = await failure(
				client.plugin("jobs/create", { uploadId, template: withMissing, dryRun: true }),
			);
			expect(error).toMatchObject({ status: 409, code: "PARTIAL_FEED" });
			// Fetched with the template's paging, the same file kind is accepted.
			const whole = await client.plugin<{ uploadId: string }>("sources/fetch", {
				id: source.id,
				source: withMissing.source,
			});
			const job = await client.plugin<Job>("jobs/create", {
				uploadId: whole.uploadId,
				template: withMissing,
				dryRun: true,
			});
			expect(job.status).not.toBe("failed");
		});
	});

	it("fails with HTTP_ERROR for a 404 and saves it as the source's lastError", async () => {
		const missing = await client.plugin<SourceRow>("sources/create", {
			name: "Missing feed",
			url: feeds.url("/missing.csv"),
		});
		const error = await failure(client.plugin("sources/fetch", { id: missing.id }));
		expect(error).toBeInstanceOf(ApiError);
		expect(error).toMatchObject({ status: 503, code: "HTTP_ERROR" });
		expect(
			(await client.plugin<SourceRow>("sources/get", { id: missing.id })).lastError,
		).toMatchObject({ code: "HTTP_ERROR", message: "The server answered HTTP 404", status: 404 });
	});

	it("fails with CREDENTIAL_MISSING after the credential is deleted", async () => {
		expect(await client.plugin("credentials/delete", { name: "feed-token" })).toEqual({
			deleted: true,
		});
		const error = await failure(client.plugin("sources/fetch", { id: bearer.id }));
		expect(error).toMatchObject({ status: 409, code: "CREDENTIAL_MISSING" });
	});

	it("deletes a source and its latest staged file", async () => {
		const { lastFetch } = await client.plugin<SourceRow>("sources/get", { id: plain.id });
		const uploadId = lastFetch?.uploadId ?? "";
		expect(uploadId).not.toBe("");
		expect(await stagedFilesFor(uploadId)).toHaveLength(1);

		expect(await client.plugin("sources/delete", { id: plain.id })).toEqual({ deleted: true });
		const error = await failure(client.plugin("sources/get", { id: plain.id }));
		expect(error).toMatchObject({ status: 404, code: "NOT_FOUND" });
		expect(await stagedFilesFor(uploadId)).toEqual([]);
	});
});

describe("a provider form's file field's upload (connectors.md §2.8, Wave 5)", () => {
	const uploadField = (body: string, filename: string, accept: string) =>
		fetch(
			`${server.baseUrl}/_emdash/api/fluximporter/uploads?filename=${encodeURIComponent(filename)}&accept=${encodeURIComponent(accept)}`,
			{
				method: "POST",
				headers: { Authorization: `Bearer ${client.token}`, "Content-Type": "text/xml" },
				body,
			},
		);

	it("stages the file with its staged record and answers its id, name, bytes and sha256", async () => {
		const text = '<?xml version="1.0"?><rss version="2.0"></rss>';
		const res = await uploadField(text, "blog.WordPress.2026-12-01.xml", ".xml");
		expect(res.status).toBe(201);
		const { data } = (await res.json()) as {
			data: { uploadId: string; name: string; bytes: number; sha256: string };
		};
		expect(data).toEqual({
			uploadId: expect.stringMatching(/^[0-9A-HJKMNP-TV-Z]{26}[0-9a-f]{32}$/),
			name: "blog.WordPress.2026-12-01.xml",
			bytes: text.length,
			sha256: createHash("sha256").update(text).digest("hex"),
		});
		const files = (await readdir(server.uploadsDir)).filter((f) => f.includes(data.uploadId));
		expect(files.sort()).toEqual([
			`fluximporter-file-${data.uploadId}.json`,
			`${UPLOAD_PREFIX}${data.uploadId}.csv`,
		]);
	});

	it("refuses a name its accept doesn't take with BAD_CONFIG, and stages nothing", async () => {
		const before = await readdir(server.uploadsDir).catch(() => [] as string[]);
		const res = await uploadField("a,b\n1,2\n", "export.csv", ".xml");
		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({ success: false, error: { code: "BAD_CONFIG" } });
		expect(await readdir(server.uploadsDir).catch(() => [] as string[])).toEqual(before);
	});
});

describe("URL sources without allowPrivateNetwork", () => {
	it("refuses a loopback URL with URL_BLOCKED", async () => {
		const shared = new Client(inject("baseUrl"), inject("token"));
		for (const url of [feeds.url("/plain.csv"), "http://localhost/feed.csv"]) {
			const error = await failure(shared.plugin("sources/create", { name: url, url }));
			expect(error).toMatchObject({ status: 400, code: "URL_BLOCKED" });
		}
	});
});
