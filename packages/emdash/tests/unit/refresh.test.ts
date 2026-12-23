import { describe, expect, it } from "vitest";
import { runBatch } from "../../src/engine/batch.js";
import { createJob } from "../../src/engine/jobs.js";
import { attachmentMapKey } from "../../src/engine/media.js";
import {
	batchRefresher,
	cachedRefresher,
	MAX_REFRESHES_PER_JOB,
	type RefreshCall,
} from "../../src/engine/refresh.js";
import type { Job, RecordRow } from "../../src/engine/types.js";
import type { RefreshedLink } from "../../src/sources/provider.js";
import { makeDeps } from "./fakes.js";

type Deps = ReturnType<typeof makeDeps>["deps"];

/** A refresh call that answers `answer(ref)` and records each ref it was asked. */
function recording(answer: (ref: string) => RefreshedLink | null | Promise<RefreshedLink | null>) {
	const asked: string[] = [];
	const call: RefreshCall = async (ref) => {
		asked.push(ref);
		return answer(ref);
	};
	return { asked, call };
}

describe("cachedRefresher", () => {
	it("asks once per ref and answers the same link again", async () => {
		const { asked, call } = recording((ref) => ({ url: `https://fresh.test/${ref}.png` }));
		const refresher = cachedRefresher(call);
		expect(await refresher.refresh("block:b1")).toEqual({ url: "https://fresh.test/block:b1.png" });
		expect(await refresher.refresh("block:b1")).toEqual({ url: "https://fresh.test/block:b1.png" });
		expect(await refresher.refresh("block:b2")).toEqual({ url: "https://fresh.test/block:b2.png" });
		expect(asked).toEqual(["block:b1", "block:b2"]);
	});

	it("shares one call between refreshes of a ref asked at the same time", async () => {
		const { asked, call } = recording(() => ({ url: "https://fresh.test/a.png" }));
		const refresher = cachedRefresher(call);
		await Promise.all([refresher.refresh("r"), refresher.refresh("r")]);
		expect(asked).toEqual(["r"]);
	});

	it("caches null, a thrown error and a malformed answer as null", async () => {
		const answers: Record<string, unknown> = {
			none: null,
			blank: { url: "" },
			number: { url: 7 },
			text: "https://fresh.test/a.png",
		};
		const asked: string[] = [];
		const refresher = cachedRefresher(async (ref) => {
			asked.push(ref);
			if (ref === "throws") throw new Error("secret token abc");
			return answers[ref] as RefreshedLink | null;
		});
		for (const ref of ["none", "blank", "number", "text", "throws"]) {
			expect(await refresher.refresh(ref)).toBeNull();
			expect(await refresher.refresh(ref)).toBeNull();
		}
		expect(asked).toEqual(["none", "blank", "number", "text", "throws"]);
	});

	it("keeps only url and a string expiresAt from the answer", async () => {
		const refresher = cachedRefresher(
			async (ref) =>
				({
					url: "https://fresh.test/a.png",
					expiresAt: ref === "a" ? "2026-12-01T13:00:00.000Z" : 5,
					extra: true,
				}) as unknown as RefreshedLink,
		);
		expect(await refresher.refresh("a")).toEqual({
			url: "https://fresh.test/a.png",
			expiresAt: "2026-12-01T13:00:00.000Z",
		});
		expect(await refresher.refresh("b")).toEqual({ url: "https://fresh.test/a.png" });
	});

	it("caches refreshes by ref and stops after MAX_REFRESHES_PER_JOB", async () => {
		const { asked, call } = recording((ref) => ({ url: `https://fresh.test/${ref}` }));
		const refresher = cachedRefresher(call);
		for (let i = 0; i < MAX_REFRESHES_PER_JOB; i++) await refresher.refresh(`r${i}`);
		expect(asked).toHaveLength(1000);
		expect(await refresher.refresh("r1000")).toBeNull();
		expect(asked).toHaveLength(1000);
		// A ref asked before the cap still has its answer.
		expect(await refresher.refresh("r7")).toEqual({ url: "https://fresh.test/r7" });
		expect(asked).toHaveLength(1000);
	});

	it("takes a smaller cap", async () => {
		const { asked, call } = recording(() => ({ url: "https://fresh.test/a.png" }));
		const refresher = cachedRefresher(call, 1);
		expect(await refresher.refresh("a")).not.toBeNull();
		expect(await refresher.refresh("b")).toBeNull();
		expect(cachedRefresher(call, 0)).toBeDefined();
		expect(await cachedRefresher(call, 0).refresh("c")).toBeNull();
		expect(asked).toEqual(["a"]);
	});
});

const job = (over: Partial<Record<keyof Job, unknown>> = {}) =>
	({ id: "j1", dryRun: false, feedSourceId: "s1", ...over }) as Job;

describe("batchRefresher", () => {
	it("asks the job's source provider through deps.attachmentRefresh", async () => {
		const { asked, call } = recording(() => ({ url: "https://fresh.test/a.png" }));
		const sources: string[] = [];
		const deps = {
			attachmentRefresh: async (sourceId: string) => {
				sources.push(sourceId);
				return call;
			},
		};
		const batch = await batchRefresher(deps, job({ sourceId: "s0" }));
		expect(await batch?.refresher.refresh("r")).toEqual({ url: "https://fresh.test/a.png" });
		expect(sources).toEqual(["s1"]);
		expect(asked).toEqual(["r"]);
		expect(batch?.total()).toBe(1);
		// A job with a source but no feed source (M5a) uses its source.
		await batchRefresher(deps, job({ feedSourceId: undefined, sourceId: "s0" }));
		expect(sources).toEqual(["s1", "s0"]);
	});

	it("gives none to an upload job, a dry run, a rollback or a site without refresh", async () => {
		const { call } = recording(() => ({ url: "https://fresh.test/a.png" }));
		const deps = { attachmentRefresh: async () => call };
		expect(await batchRefresher(deps, job({ feedSourceId: undefined }))).toBeNull();
		expect(await batchRefresher(deps, job({ dryRun: true }))).toBeNull();
		expect(await batchRefresher(deps, job({ kind: "rollback" }))).toBeNull();
		expect(await batchRefresher({}, job())).toBeNull();
		expect(await batchRefresher({ attachmentRefresh: async () => null }, job())).toBeNull();
		const failing = { attachmentRefresh: () => Promise.reject(new Error("KV down")) };
		expect(await batchRefresher(failing, job())).toBeNull();
	});

	it("carries the job's count, so the cap holds over its batches", async () => {
		const { asked, call } = recording(() => ({ url: "https://fresh.test/a.png" }));
		const deps = { attachmentRefresh: async () => call };
		const batch = await batchRefresher(deps, job({ refreshes: MAX_REFRESHES_PER_JOB - 1 }));
		expect(await batch?.refresher.refresh("a")).not.toBeNull();
		expect(await batch?.refresher.refresh("b")).toBeNull();
		expect(asked).toEqual(["a"]);
		expect(batch?.total()).toBe(MAX_REFRESHES_PER_JOB);
	});
});

describe("refreshing attachments during a job", () => {
	const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
	const PNG2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 2]);
	const EXPIRED = "The attachment link may have expired: fetch the source again.";
	const template = {
		version: 1,
		collection: "products",
		locale: "en",
		key: { from: "sku" },
		source: { format: "json" },
		fields: { photo: { from: "Photo", type: "image" } },
	};
	/** Two records whose Notion links expired an hour before the test clock. */
	const records = JSON.stringify(
		["b1", "b2"].map((block, i) => ({
			sku: `A${i + 1}`,
			Photo: {
				id: `notion:b:${block}`,
				url: `https://prod-files.test/${block}.png?sig=old`,
				expiresAt: "2026-10-07T09:00:00.000Z",
				refresh: `block:${block}`,
			},
		})),
	);

	async function start(deps: Deps, over: { refreshes?: number } = {}) {
		deps.source.add("u1", records);
		const created = await createJob(deps, {
			uploadId: "u1",
			template,
			schemaFields: [
				{ slug: "photo", type: "image" },
				{ slug: "flux_source_id", type: "string" },
			],
			mediaMaxBytes: 1000,
			batchSize: 1,
			sourceId: "s1",
			feedSourceId: "s1",
		});
		if (over.refreshes !== undefined) {
			await deps.jobs.put(created.id, { ...created, refreshes: over.refreshes });
		}
		return created.id;
	}

	async function runToEnd(deps: Deps, id: string): Promise<Job> {
		for (let i = 0; i < 20; i++) {
			const ran = await runBatch(deps, id, "driver");
			if (ran.status !== "running") return ran;
		}
		throw new Error("did not finish");
	}

	async function rows(deps: Deps, jobId: string): Promise<RecordRow[]> {
		const page = await deps.records.query({ where: { jobId }, orderBy: { seq: "asc" }, limit: 10 });
		return page.items.map((i) => i.data);
	}

	function serve(deps: Deps) {
		deps.mediaFetcher.files.set("https://fresh.test/b1.png", {
			body: PNG,
			contentType: "image/png",
		});
		deps.mediaFetcher.files.set("https://fresh.test/b2.png", {
			body: PNG2,
			contentType: "image/png",
		});
	}

	it("refreshes each expired link once and keeps the count on the job over its batches", async () => {
		const { deps } = makeDeps();
		serve(deps);
		const { asked, call } = recording((ref) => ({
			url: `https://fresh.test/${ref.slice("block:".length)}.png`,
		}));
		const sources: string[] = [];
		const withRefresh = {
			...deps,
			attachmentRefresh: async (sourceId: string) => {
				sources.push(sourceId);
				return call;
			},
		};
		const done = await runToEnd(withRefresh, await start(deps));
		expect(done).toMatchObject({ status: "completed", counters: { created: 2 }, refreshes: 2 });
		expect(asked).toEqual(["block:b1", "block:b2"]);
		expect(new Set(sources)).toEqual(new Set(["s1"]));
		expect(deps.mediaFetcher.urls()).toEqual([
			"https://fresh.test/b1.png",
			"https://fresh.test/b2.png",
		]);
		expect(await deps.mediaMap.get(attachmentMapKey("notion:b:b1"))).toMatchObject({
			url: "https://fresh.test/b1.png",
		});
	});

	it("stops refreshing at the job's cap, counted over earlier batches", async () => {
		const { deps } = makeDeps();
		serve(deps);
		const { asked, call } = recording((ref) => ({
			url: `https://fresh.test/${ref.slice("block:".length)}.png`,
		}));
		const withRefresh = { ...deps, attachmentRefresh: async () => call };
		const id = await start(deps, { refreshes: MAX_REFRESHES_PER_JOB - 1 });
		const done = await runToEnd(withRefresh, id);
		expect(done).toMatchObject({ counters: { created: 1, failed: 1 } });
		expect(done.refreshes).toBe(MAX_REFRESHES_PER_JOB);
		expect(asked).toEqual(["block:b1"]);
		const [, second] = await rows(deps, id);
		expect(second?.errors).toEqual([
			{
				field: "photo",
				code: "media_http_error",
				message: `The server answered HTTP 404. ${EXPIRED}`,
			},
		]);
	});

	it("an upload job without a source refreshes nothing", async () => {
		const { deps } = makeDeps();
		serve(deps);
		const { asked, call } = recording(() => ({ url: "https://fresh.test/b1.png" }));
		const withRefresh = { ...deps, attachmentRefresh: async () => call };
		deps.source.add("u1", records);
		const created = await createJob(deps, {
			uploadId: "u1",
			template,
			schemaFields: [
				{ slug: "photo", type: "image" },
				{ slug: "flux_source_id", type: "string" },
			],
			mediaMaxBytes: 1000,
		});
		const done = await runToEnd(withRefresh, created.id);
		expect(done).toMatchObject({ counters: { failed: 2 } });
		expect(done).not.toHaveProperty("refreshes");
		expect(asked).toEqual([]);
	});
});
