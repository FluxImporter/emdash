import { beforeEach, describe, expect, it } from "vitest";
import type { Job, LinkRow, RecordRow, RecordStatus } from "../../src/engine/types.js";
import { createPlugin, STORAGE } from "../../src/plugin/definition.js";
import type { EntryInfo } from "../../src/plugin/entry-info.js";
import type { ScheduleRow } from "../../src/plugin/schedules.js";
import type { SavedTemplate } from "../../src/plugin/templates.js";
import { MemoryKv } from "./fakes.js";
import { jobRow } from "./schedule-fakes.js";

/**
 * Task 35: `entries/info`, the latest import of each entry an editor panel or a list column
 * shows. Plugin storage is the in-memory fake with the plugin's own indexes, so a query on a field
 * no index declares throws as EmDash's does.
 */

const plugin = createPlugin();
const route = plugin.routes["entries/info"]!;

const BOOKS = { version: 1, collection: "books", locale: "en", key: { from: "isbn" }, fields: {} };

let store: {
	jobs: MemoryKv<Job>;
	records: MemoryKv<RecordRow>;
	links: MemoryKv<LinkRow>;
	templates: MemoryKv<SavedTemplate>;
	schedules: MemoryKv<ScheduleRow>;
};

beforeEach(() => {
	store = {
		jobs: new MemoryKv<Job>(STORAGE.jobs.indexes),
		records: new MemoryKv<RecordRow>(STORAGE.records.indexes),
		links: new MemoryKv<LinkRow>(STORAGE.links.indexes),
		templates: new MemoryKv<SavedTemplate>(STORAGE.templates.indexes),
		schedules: new MemoryKv<ScheduleRow>(STORAGE.schedules.indexes),
	};
});

/** The route as EmDash calls it: a refused input never reaches the handler (VALIDATION_ERROR). */
async function call(input: unknown): Promise<Record<string, EntryInfo>> {
	const parsed = route.input!.safeParse(input);
	if (!parsed.success) throw { code: "VALIDATION_ERROR", status: 400 };
	return (await route.handler({
		input: parsed.data,
		user: { id: "admin", role: 50 },
		storage: {
			...store,
			media: new MemoryKv(),
			journal: new MemoryKv(),
			journalMedia: new MemoryKv(),
		},
	} as never)) as Record<string, EntryInfo>;
}

const info = (ids: string[], over: { collection?: string; locale?: string } = {}) =>
	call({ collection: "books", locale: "en", ids, ...over });
const infoError = (ids: string[]) =>
	info(ids).then(
		() => null,
		(e: unknown) => e,
	);

const ids = (n: number, prefix = "E") => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
const ids50 = ids(50);
const ids101 = ids(101);
const manual = "MANUAL1";

async function putJob(id: string, extra: Partial<Job> = {}) {
	await store.jobs.put(
		id,
		jobRow(id, {
			status: "completed",
			template: BOOKS as unknown as Job["template"],
			...extra,
		}),
	);
}

async function putRow(
	jobId: string,
	seq: number,
	entryId: string,
	status: RecordStatus,
	updatedAt: string,
	key = `isbn-${entryId}`,
) {
	await store.records.put(`${jobId}:${String(seq).padStart(10, "0")}`, {
		jobId,
		seq,
		start: seq,
		end: seq,
		status,
		sourceKey: key,
		entryId,
		updatedAt,
	});
}

async function putLink(entryId: string, extra: Partial<LinkRow> = {}) {
	const row: LinkRow = {
		collection: "books",
		locale: "en",
		sourceKey: `isbn-${entryId}`,
		entryId,
		jobId: "J1",
		...extra,
	};
	await store.links.put(`${row.collection}:${row.locale}:${row.sourceKey}`, row);
}

async function putTemplate(id: string, name: string) {
	await store.templates.put(id, {
		id,
		name,
		template: BOOKS as unknown as SavedTemplate["template"],
		revision: 1,
		collection: "books",
		locale: "en",
		format: "csv",
		createdAt: "2026-11-01T00:00:00.000Z",
		updatedAt: "2026-11-01T00:00:00.000Z",
		createdBy: "admin",
		updatedBy: "admin",
	});
}

describe("entries/info (Task 35)", () => {
	it("answers the latest import of each entry for up to 100 ids in one call", async () => {
		await putTemplate("T1", "Books feed");
		await putJob("J1", { templateId: "T1", templateRevision: 1, feedSourceId: "S1" });
		for (const [i, id] of ids50.entries()) {
			await putLink(id);
			await putRow("J1", i, id, "created", "2026-11-20T10:00:00.000Z");
		}
		expect(Object.keys(await info(ids50))).toHaveLength(50);
		expect((await info(["E7"])).E7).toEqual({
			template: "Books feed",
			templateId: "T1",
			sourceId: "S1",
			jobId: "J1",
			status: "created",
			at: "2026-11-20T10:00:00.000Z",
			key: "isbn-E7",
		});
	});

	it("leaves out entries Flux never wrote", async () => {
		await putJob("J1");
		await putLink("E1");
		await putRow("J1", 0, "E1", "created", "2026-11-20T10:00:00.000Z");
		expect(await info([manual])).toEqual({});
		// A failed record that never reached an entry names none.
		await putRow("J1", 1, manual, "failed", "2026-11-20T10:00:00.000Z");
		expect(await info([manual])).toEqual({});
	});

	it("refuses 101 ids", async () => {
		expect(await infoError(ids101)).toMatchObject({ code: "VALIDATION_ERROR" });
		expect(await infoError([])).toMatchObject({ code: "VALIDATION_ERROR" });
		expect(await infoError(ids(100))).toBeNull();
	});

	it("answers the newest real run, past newer dry runs, with its schedule's name", async () => {
		await putTemplate("T1", "Books feed");
		await store.schedules.put("SC1", { id: "SC1", name: "Hourly books" } as ScheduleRow);
		await putJob("J1", { templateId: "T1", createdAt: "2026-11-20T09:00:00.000Z" });
		await putJob("J2", {
			templateId: "T1",
			origin: "schedule",
			scheduleId: "SC1",
			createdAt: "2026-11-21T09:00:00.000Z",
		});
		await putJob("D1", { templateId: "T1", dryRun: true, onlyKey: "isbn-E1" });
		await putLink("E1", { jobId: "J1" });
		await putRow("J1", 0, "E1", "created", "2026-11-20T09:00:01.000Z");
		await putRow("J2", 0, "E1", "unchanged", "2026-11-21T09:00:01.000Z");
		await putRow("D1", 0, "E1", "planned", "2026-11-22T09:00:01.000Z");
		expect((await info(["E1"])).E1).toEqual({
			template: "Books feed",
			templateId: "T1",
			schedule: "Hourly books",
			jobId: "J2",
			status: "unchanged",
			at: "2026-11-21T09:00:01.000Z",
			key: "isbn-E1",
		});
	});

	it("names no template for a one-off import, and an empty name for a deleted one", async () => {
		await putJob("J1");
		await putJob("J2", { templateId: "GONE" });
		await putLink("E1");
		await putLink("E2");
		await putRow("J1", 0, "E1", "updated", "2026-11-20T10:00:00.000Z");
		await putRow("J2", 0, "E2", "updated", "2026-11-20T10:00:00.000Z");
		const both = await info(["E1", "E2"]);
		expect(both.E1).toMatchObject({ template: "" });
		expect(both.E1).not.toHaveProperty("templateId");
		expect(both.E2).toMatchObject({ template: "", templateId: "GONE" });
	});

	it("never answers another collection's or locale's entry, nor a job of another collection", async () => {
		await putJob("J1");
		await putJob("JP", {
			template: { ...BOOKS, collection: "pages" } as unknown as Job["template"],
		});
		await putJob("JF", { template: { ...BOOKS, locale: "fr" } as unknown as Job["template"] });
		// E1 is a books entry in English; P1 a page; F1 a French book.
		await putLink("E1");
		await putLink("P1", { collection: "pages" });
		await putLink("F1", { locale: "fr" });
		await putRow("J1", 0, "E1", "created", "2026-11-20T10:00:00.000Z");
		await putRow("JP", 0, "P1", "created", "2026-11-20T10:00:00.000Z");
		await putRow("JF", 0, "F1", "created", "2026-11-20T10:00:00.000Z");
		expect(Object.keys(await info(["E1", "P1", "F1"]))).toEqual(["E1"]);
		expect(Object.keys(await info(["E1", "P1", "F1"], { collection: "pages" }))).toEqual(["P1"]);
		expect(Object.keys(await info(["E1", "P1", "F1"], { locale: "fr" }))).toEqual(["F1"]);
		// A link in this collection whose rows are all another collection's jobs answers nothing.
		await putLink("X1");
		await putRow("JP", 1, "X1", "created", "2026-11-20T10:00:00.000Z");
		expect(await info(["X1"])).toEqual({});
	});

	it("falls back to the link's job when every newer row is a dry run", async () => {
		await putJob("J1");
		await putLink("E1", { jobId: "J1" });
		await putRow("J1", 0, "E1", "updated", "2026-11-01T10:00:00.000Z");
		for (let i = 0; i < 60; i++) {
			await putJob(`D${i}`, { dryRun: true });
			await putRow(
				`D${i}`,
				0,
				"E1",
				"planned",
				`2026-11-02T10:00:${String(i).padStart(2, "0")}.000Z`,
			);
		}
		expect((await info(["E1"])).E1).toMatchObject({ jobId: "J1", status: "updated" });
	});

	it("skips a job that is being deleted, and a row whose job is gone", async () => {
		await putJob("J1");
		await putJob("J2", { purging: true });
		await putLink("E1", { jobId: "J1" });
		await putRow("J1", 0, "E1", "created", "2026-11-20T10:00:00.000Z");
		await putRow("J2", 0, "E1", "updated", "2026-11-21T10:00:00.000Z");
		await putRow("GONE", 0, "E1", "updated", "2026-11-22T10:00:00.000Z");
		expect((await info(["E1"])).E1).toMatchObject({ jobId: "J1" });
	});

	it("queries the records by an index on the entry ID", () => {
		expect(STORAGE.records.indexes).toContainEqual(["entryId", "updatedAt"]);
	});

	it("requires import:execute, as every admin route does", () => {
		expect(route.permission).toBe("import:execute");
		expect(route.public).toBeUndefined();
	});
});
