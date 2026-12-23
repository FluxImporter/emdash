import { describe, expect, it } from "vitest";
import { runBatch } from "../../src/engine/batch.js";
import { createJob, JobError, transitionJob } from "../../src/engine/jobs.js";
import { ContentWriteError } from "../../src/engine/ports.js";
import { createRollback } from "../../src/engine/rollback.js";
import { templateShapeProblems } from "../../src/engine/shape.js";
import type { SchemaField } from "../../src/engine/template.js";
import { cascadeSeq, type Job, type LinkRow, type RecordRow } from "../../src/engine/types.js";
import { startJob } from "../../src/plugin/service.js";
import { makeDeps } from "./fakes.js";

type Deps = ReturnType<typeof makeDeps>["deps"];

const courseFields: SchemaField[] = [
	{ slug: "title", type: "string" },
	{ slug: "summary", type: "string" },
];
const sessionFields: SchemaField[] = [
	{ slug: "title", type: "string" },
	{ slug: "starts_at", type: "datetime" },
	{ slug: "seats", type: "number" },
	{
		slug: "course",
		type: "reference",
		storageless: true,
		relationSide: "parent",
		targetCollection: "courses",
	},
];
const tutorFields: SchemaField[] = [
	{ slug: "name", type: "string" },
	{
		slug: "course",
		type: "reference",
		storageless: true,
		relationSide: "parent",
		targetCollection: "courses",
	},
];

type Session = { id: string; starts?: string; seats?: number };
type Course = {
	id: string;
	title: string;
	summary?: string;
	sessions?: unknown;
	tutors?: unknown;
};

const sessionsMap = (extra: Record<string, unknown> = {}) => ({
	from: "sessions",
	collection: "sessions",
	key: { expr: "$parent.id & '-' & id" },
	fields: {
		title: { type: "text", expr: "$parent.title & ', ' & starts" },
		starts_at: { type: "date", from: "starts" },
		seats: { type: "number", from: "seats" },
	},
	parent: "course",
	...extra,
});

const tutorsMap = (extra: Record<string, unknown> = {}) => ({
	from: "tutors",
	collection: "tutors",
	key: { from: "id" },
	fields: { name: { type: "text", from: "name" } },
	parent: "course",
	...extra,
});

function template(
	opts: { sessions?: Record<string, unknown>; tutors?: boolean; extra?: object } = {},
) {
	return {
		version: 1,
		source: { format: "json", records: "courses" },
		collection: "courses",
		locale: "en",
		key: { from: "id" },
		fields: {
			title: { type: "text", from: "title" },
			summary: { type: "text", from: "summary" },
		},
		children: {
			sessions: sessionsMap(opts.sessions),
			...(opts.tutors ? { tutors: tutorsMap() } : {}),
		},
		...opts.extra,
	};
}

const feed = (courses: Course[]) => JSON.stringify({ courses });
const session = (id: string, seats = 12): Session => ({
	id,
	starts: `2027-0${id.length > 1 ? 1 : Number(id)}-01T09:00:00Z`,
	seats,
});

async function start(
	deps: Deps,
	courses: Course[],
	opts: {
		template?: object;
		dryRun?: boolean;
		batchSize?: number;
		onlyKey?: string;
		missing?: false | { maxPercent: number };
	} = {},
): Promise<Job> {
	const upload = `u${deps.source.uploads.size + 1}`;
	deps.source.add(upload, feed(courses));
	return createJob(deps, {
		uploadId: upload,
		template: opts.template ?? template(),
		schemaFields: courseFields,
		childSchemas: {
			sessions: { fields: sessionFields, links: { targets: { courses: courseFields } } },
			tutors: { fields: tutorFields, links: { targets: { courses: courseFields } } },
		},
		...(opts.dryRun ? { dryRun: true } : {}),
		...(opts.batchSize ? { batchSize: opts.batchSize } : {}),
		...(opts.onlyKey ? { onlyKey: opts.onlyKey } : {}),
		...(opts.missing === undefined ? {} : { missing: opts.missing }),
	});
}

async function runToEnd(deps: Deps, id: string, max = 1000): Promise<Job> {
	for (let i = 0; i < max; i++) {
		const job = await runBatch(deps, id, "driver");
		if (job.status !== "running") return job;
	}
	throw new Error("did not finish");
}

async function run(deps: Deps, courses: Course[], opts: Parameters<typeof start>[2] = {}) {
	const job = await start(deps, courses, opts);
	return runToEnd(deps, job.id);
}

async function rowsOf(deps: Deps, jobId: string): Promise<RecordRow[]> {
	const all: RecordRow[] = [];
	let cursor: string | undefined;
	for (;;) {
		const page = await deps.records.query({
			where: { jobId },
			orderBy: { seq: "asc" },
			limit: 100,
			...(cursor ? { cursor } : {}),
		});
		all.push(...page.items.map((i) => i.data));
		if (!page.hasMore || !page.cursor) return all;
		cursor = page.cursor;
	}
}

const entries = (deps: Deps, collection: string) =>
	[...deps.content.entries.values()].filter((e) => e.collection === collection && !e.trashed);
const entryByKey = (deps: Deps, collection: string, key: string) =>
	[...deps.content.entries.values()].find(
		(e) => e.collection === collection && e.data.flux_source_id === key,
	);
const codes = (row: RecordRow | undefined) =>
	[...(row?.warnings ?? []), ...(row?.errors ?? [])].map((w) => w.code);

const C101: Course = {
	id: "C-101",
	title: "First aid",
	summary: "A one-day course.",
	sessions: [session("1"), session("2")],
};

describe("child records", () => {
	it("writes children as entries of their collection, linked to the parent", async () => {
		const { deps } = makeDeps();
		const job = await run(deps, [C101]);
		expect(job.status).toBe("completed");
		const parentId = entryByKey(deps, "courses", "C-101")?.id;
		const sessions = entries(deps, "sessions");
		expect(sessions.map((s) => s.data.flux_source_id)).toEqual(["C-101-1", "C-101-2"]);
		expect(sessions.map((s) => s.references.course)).toEqual([[parentId], [parentId]]);
		expect(sessions[0]?.data.title).toBe("First aid, 2027-01-01T09:00:00Z");
		expect(job.counters).toMatchObject({ created: 1, childrenCreated: 2 });
		const rows = await rowsOf(deps, job.id);
		expect(rows.map((r) => [r.sourceKey, r.status, r.childMap, r.parentSeq])).toEqual([
			["C-101", "created", undefined, undefined],
			["C-101-1", "created", "sessions", 0],
			["C-101-2", "created", "sessions", 0],
		]);
		const link = (await deps.links.get("sessions:en:C-101-1")) as LinkRow;
		expect(link.parent).toBe(`sessions:en:sessions:${parentId}`);
		expect(link.parentKey).toBe("C-101");
	});

	it("a changed child updates only that child", async () => {
		const { deps } = makeDeps();
		await run(deps, [C101]);
		const job = await run(deps, [{ ...C101, sessions: [session("1", 8), session("2")] }]);
		const { counters } = job;
		expect(counters).toMatchObject({
			unchanged: 1,
			childrenUpdated: 1,
			childrenCreated: 0,
		});
		const rows = await rowsOf(deps, job.id);
		expect(rows.map((r) => r.status)).toEqual(["unchanged", "updated", "unchanged"]);
		expect(rows[1]?.changes).toEqual([{ field: "seats", before: 12, after: 8 }]);
	});

	it("a child that leaves the feed is trashed, scoped to its parent, when its map says trash", async () => {
		const { deps } = makeDeps();
		const other: Course = { id: "C-102", title: "CPR", sessions: [session("1")] };
		const t = template({ sessions: { missing: "trash", maxPercent: 100 } });
		await run(deps, [C101, other], { template: t });
		const oldSessionId = entryByKey(deps, "sessions", "C-101-2")?.id;
		// C-102 is not in the feed: its session stays, since the step is scoped to the parents read.
		const job = await run(deps, [{ ...C101, sessions: [session("1")] }], { template: t });
		const trashed = [...deps.content.entries.values()]
			.filter((e) => e.collection === "sessions" && e.trashed)
			.map((e) => e.id);
		expect(trashed).toEqual([oldSessionId]);
		expect(job.counters.childrenRemoved).toBe(1);
		const removed = (await rowsOf(deps, job.id)).find((r) => r.status === "removed");
		expect(removed).toMatchObject({
			sourceKey: "C-101-2",
			action: "trash",
			childMap: "sessions",
			parentKey: "C-101",
		});
	});

	it("applies the parent's filter to parent records only, not to child items", async () => {
		const { deps } = makeDeps();
		const t = template({
			sessions: { missing: "trash", maxPercent: 100 },
			extra: { source: { format: "json", records: "courses", filter: "status = 'open'" } },
		});
		const open = { ...C101, status: "open" } as Course;
		const closed = {
			id: "C-102",
			title: "CPR",
			status: "full",
			sessions: [session("1")],
		} as Course;
		const first = await run(deps, [open, closed], { template: t });
		expect(first.counters).toMatchObject({ created: 1, filtered: 1, childrenCreated: 2 });
		const job = await run(deps, [open, closed], { template: t });
		expect(job.counters.childrenRemoved ?? 0).toBe(0);
		expect(entries(deps, "sessions").map((s) => s.data.flux_source_id)).toEqual([
			"C-101-1",
			"C-101-2",
		]);
		const rows = await rowsOf(deps, job.id);
		expect(rows.map((r) => [r.sourceKey, r.status])).toEqual([
			["C-101", "unchanged"],
			["C-101-1", "unchanged"],
			["C-101-2", "unchanged"],
			[null, "filtered"],
		]);
	});

	it("a child that leaves the feed is left alone by default", async () => {
		const { deps } = makeDeps();
		await run(deps, [C101]);
		const job = await run(deps, [{ ...C101, sessions: [session("1")] }]);
		const trashed = [...deps.content.entries.values()].filter((e) => e.trashed).map((e) => e.id);
		expect(trashed).toEqual([]);
		expect(job.counters.childrenRemoved ?? 0).toBe(0);
	});

	it("rollback restores and deletes children with their parent", async () => {
		const { deps } = makeDeps();
		await run(deps, [C101]);
		const sessionsAfterRollback = () =>
			entries(deps, "sessions").map((s) => [s.data.flux_source_id, s.data.seats]);
		const before = sessionsAfterRollback();
		const job = await run(deps, [
			{ ...C101, sessions: [session("1", 8), session("2"), session("3")] },
		]);
		expect(job.counters).toMatchObject({ childrenUpdated: 1, childrenCreated: 1 });
		const { rollback } = await createRollback(deps, { id: job.id });
		const done = await runToEnd(deps, rollback.id);
		expect(done.status).toBe("completed");
		expect(await sessionsAfterRollback()).toEqual(before);
		const rows = await rowsOf(deps, rollback.id);
		expect(rows.map((r) => [r.sourceKey, r.status, r.childMap])).toEqual([
			["C-101-1", "reverted", "sessions"],
			["C-101-3", "reverted", "sessions"],
		]);
	});

	it("rollback deletes created children before their created parent", async () => {
		const { deps } = makeDeps();
		const job = await run(deps, [C101]);
		const { rollback } = await createRollback(deps, { id: job.id });
		await runToEnd(deps, rollback.id);
		const order = deps.content.calls.filter((c) => c.startsWith("trash"));
		expect(order.length).toBe(3);
		expect(entries(deps, "courses")).toEqual([]);
		expect(entries(deps, "sessions")).toEqual([]);
		const rows = await rowsOf(deps, rollback.id);
		expect(rows.map((r) => r.sourceKey)).toEqual(["C-101", "C-101-1", "C-101-2"]);
		// Newest first: the children's rows were decided before the parent's.
		const times = rows.map((r) => r.seq);
		expect(times).toEqual([...times].sort((a, b) => a - b));
	});

	it("more than 1,000 children fails the record", async () => {
		const { deps } = makeDeps();
		const many = Array.from({ length: 600 }, (_, i) => ({ id: `s${i}` }));
		const tutors = Array.from({ length: 401 }, (_, i) => ({ id: `t${i}`, name: `T${i}` }));
		const job = await run(deps, [{ id: "C-1", title: "Big", sessions: many, tutors }], {
			template: template({ tutors: true }),
		});
		const [row] = await rowsOf(deps, job.id);
		expect(row?.status).toBe("failed");
		expect(row?.errors?.[0]?.code).toBe("too_many_children");
		expect(row?.errors?.[0]?.message).toBe("The record has 1001 children; the limit is 1,000");
		expect(entries(deps, "courses")).toEqual([]);
	});

	it("1,000 children across two maps are written, across batches", async () => {
		const { deps } = makeDeps();
		const many = Array.from({ length: 600 }, (_, i) => ({ id: `s${i}` }));
		const tutors = Array.from({ length: 400 }, (_, i) => ({ id: `t${i}`, name: `T${i}` }));
		const job = await run(deps, [{ id: "C-1", title: "Big", sessions: many, tutors }], {
			template: template({ tutors: true }),
		});
		expect(job.counters).toMatchObject({ created: 1, childrenCreated: 1000, failed: 0 });
		const rows = await rowsOf(deps, job.id);
		expect(rows).toHaveLength(1001);
		expect(rows[600]?.childMap).toBe("sessions");
		expect(rows[601]?.childMap).toBe("tutors");
		// A thousand writes on the in-memory fakes, each scanning the job's rows: slow on CI runners.
	}, 60_000);

	it("a dry run plans children without writing", async () => {
		const { deps } = makeDeps();
		const job = await run(deps, [C101], { dryRun: true });
		const entryCount = async (collection: string) => entries(deps, collection).length;
		expect(await entryCount("sessions")).toBe(0);
		expect(job.counters).toMatchObject({ created: 1, childrenCreated: 2 });
		const rows = await rowsOf(deps, job.id);
		expect(rows.map((r) => [r.status, r.action])).toEqual([
			["planned", "create"],
			["planned", "create"],
			["planned", "create"],
		]);
		// The link to a parent the dry run would create has no ID.
		expect(rows[1]?.changes).toContainEqual({ field: "course", before: null, after: ["C-101"] });
	});

	it("resumes in the middle of a parent's children, keeping rows and counts", async () => {
		const { deps } = makeDeps();
		const sessions = Array.from({ length: 7 }, (_, i) => session(String(i + 1)));
		const job = await start(
			deps,
			[
				{ ...C101, sessions },
				{ id: "C-102", title: "CPR" },
			],
			{
				batchSize: 3,
			},
		);
		let stored = await runBatch(deps, job.id, "driver");
		expect(stored.childCursor).toEqual({ seq: 0, next: 2 });
		expect(stored.cursor.seq).toBe(0);
		stored = await runToEnd(deps, job.id);
		expect(stored.counters).toMatchObject({ created: 2, childrenCreated: 7 });
		expect(stored.childCursor).toBeUndefined();
		const rows = await rowsOf(deps, job.id);
		expect(rows.map((r) => r.sourceKey)).toEqual([
			"C-101",
			...sessions.map((s) => `C-101-${s.id}`),
			"C-102",
		]);
		expect(entries(deps, "courses")).toHaveLength(2);
		// Each parent was written once.
		const courses = new Set(entries(deps, "courses").map((e) => `create:${e.id}`));
		expect(deps.content.calls.filter((c) => courses.has(c))).toHaveLength(2);
	});

	it("a failed child fails only its row, and a retry re-writes only it", async () => {
		const { deps } = makeDeps();
		let fail = true;
		deps.content.failWrite = (data) =>
			fail && data.seats === 99 ? new ContentWriteError("emdash_validation", "boom") : null;
		const job = await run(deps, [{ ...C101, sessions: [session("1"), session("2", 99)] }]);
		expect(job.counters).toMatchObject({ created: 1, childrenCreated: 1, failed: 1 });
		fail = false;
		await transitionJob(deps, job.id, "retry");
		const retried = await runToEnd(deps, job.id);
		expect(retried.counters).toMatchObject({ created: 1, childrenCreated: 2, failed: 0 });
		const rows = await rowsOf(deps, retried.id);
		expect(rows.map((r) => r.status)).toEqual(["created", "created", "created"]);
	});

	it("ends a retry that ran the child step as a finished retry, without planned terms", async () => {
		const { deps } = makeDeps();
		let fail = true;
		deps.content.failWrite = (data) =>
			fail && data.seats === 99 ? new ContentWriteError("emdash_validation", "boom") : null;
		const t = template({ sessions: { missing: "trash", maxPercent: 100 } });
		const job = await run(deps, [{ ...C101, sessions: [session("1"), session("2", 99)] }], {
			template: t,
		});
		expect(job.phase).toBe("missing");
		fail = false;
		await transitionJob(deps, job.id, "retry");
		const retried = await runToEnd(deps, job.id);
		expect(retried.status).toBe("completed");
		expect(retried.childMissing).toMatchObject({ pass: 1, stage: "done", retry: true });
		expect(retried.phase).toBe("import");
		expect(retried.counters).toMatchObject({ childrenCreated: 2, failed: 0 });
	});

	it("fails a child whose key repeats, within a parent and across parents", async () => {
		const { deps } = makeDeps();
		const t = template({ sessions: { key: { from: "id" } } });
		const job = await run(
			deps,
			[
				{ ...C101, sessions: [session("1"), session("1")] },
				{ id: "C-102", title: "CPR", sessions: [session("2"), session("1")] },
			],
			{ template: t },
		);
		const rows = await rowsOf(deps, job.id);
		expect(rows.map((r) => [r.sourceKey, r.status, codes(r)[0]])).toEqual([
			["C-101", "created", undefined],
			["1", "created", undefined],
			["1", "failed", "child_key_repeated"],
			["C-102", "created", undefined],
			["2", "created", undefined],
			["1", "failed", "child_key_repeated"],
		]);
		expect(rows[2]?.errors?.[0]?.message).toBe(
			'Another child in this import has the key "1"; make child keys unique, for example with $parent',
		);
	});

	it("warns when a child moves to another parent across runs", async () => {
		const { deps } = makeDeps();
		const t = template({ sessions: { key: { from: "id" } } });
		await run(deps, [{ ...C101, sessions: [session("1")] }], { template: t });
		const job = await run(deps, [{ id: "C-102", title: "CPR", sessions: [session("1")] }], {
			template: t,
		});
		const child = (await rowsOf(deps, job.id)).find((r) => r.childMap === "sessions");
		expect(child?.status).toBe("updated");
		expect(child?.warnings).toContainEqual({
			code: "child_moved",
			message: "Moved from parent C-101 to C-102",
		});
	});

	it("reads the array as a list, an object, nothing, null or []", async () => {
		const { deps } = makeDeps();
		const t = template({ sessions: { missing: "trash", maxPercent: 100 } });
		await run(deps, [C101], { template: t });
		// A missing array says nothing: the sessions stay.
		let job = await run(deps, [{ id: "C-101", title: "First aid", summary: "A one-day course." }], {
			template: t,
		});
		expect(job.counters.childrenRemoved ?? 0).toBe(0);
		expect(job.warnings).toContain("No record listed any sessions, so none were removed");
		// One object is one child.
		job = await run(deps, [{ ...C101, sessions: session("1") }], { template: t });
		expect(job.counters.childrenRemoved).toBe(1);
		// null: no children; no record listed one, so the map's step is skipped.
		job = await run(deps, [{ ...C101, sessions: null }], { template: t });
		expect(job.counters.childrenRemoved ?? 0).toBe(0);
		expect(job.warnings).toContain("No record listed any sessions, so none were removed");
	});

	it("fails the parent with invalid_children", async () => {
		const { deps } = makeDeps();
		const job = await run(deps, [
			{ id: "A", title: "a", sessions: "text" },
			{ id: "B", title: "b", sessions: [session("1"), 3] },
		]);
		const rows = await rowsOf(deps, job.id);
		expect(rows.map((r) => [r.status, r.errors?.[0]?.code, r.errors?.[0]?.message])).toEqual([
			["failed", "invalid_children", 'Children "sessions" must be a list of objects, not text'],
			["failed", "invalid_children", 'Child 1 of "sessions" is a number, not an object'],
		]);
		expect(entries(deps, "courses")).toEqual([]);
	});

	it("skips the step past maxPercent, with a warning", async () => {
		const { deps } = makeDeps();
		const t = template({ sessions: { missing: "trash" } });
		const four = [session("1"), session("2"), session("3"), session("4")];
		await run(deps, [{ ...C101, sessions: four }], { template: t });
		// 1 of 4 is 25%: at the limit, removed.
		let job = await run(deps, [{ ...C101, sessions: four.slice(0, 3) }], { template: t });
		expect(job.counters.childrenRemoved).toBe(1);
		// 2 of 3 is 67%: past it.
		job = await run(deps, [{ ...C101, sessions: four.slice(0, 1) }], { template: t });
		expect(job.counters.childrenRemoved ?? 0).toBe(0);
		expect(job.childMissing?.refused).toEqual(["sessions"]);
		expect(job.warnings).toContain(
			"2 of the 3 sessions of the records read are not in the feed (67%), more than the limit of 25%",
		);
	});

	it("still plans a refused map's rows in a dry run, as the missing phase does", async () => {
		const { deps } = makeDeps();
		const t = template({ sessions: { missing: "trash" } });
		const four = [session("1"), session("2"), session("3"), session("4")];
		await run(deps, [{ ...C101, sessions: four }], { template: t });
		const job = await run(deps, [{ ...C101, sessions: four.slice(0, 1) }], {
			template: t,
			dryRun: true,
		});
		expect(job.childMissing?.refused).toEqual(["sessions"]);
		expect(job.warnings).toContain(
			"3 of the 4 sessions of the records read are not in the feed (75%), more than the limit of 25%, so a real run would leave them alone",
		);
		const planned = (await rowsOf(deps, job.id)).filter((r) => r.action === "trash");
		expect(planned.map((r) => r.sourceKey)).toEqual(["C-101-2", "C-101-3", "C-101-4"]);
		expect(entries(deps, "sessions")).toHaveLength(4);
	});

	it("cascades the milder action when the missing phase removes a parent", async () => {
		const { deps } = makeDeps();
		const t = template({
			sessions: { missing: "trash" },
			extra: { rules: { owner: "courses", missing: { action: "unpublish", maxPercent: 100 } } },
		});
		await run(deps, [C101, { id: "C-102", title: "CPR", sessions: [session("1")] }], {
			template: t,
		});
		const job = await run(deps, [{ id: "C-102", title: "CPR", sessions: [session("1")] }], {
			template: t,
		});
		const rows = await rowsOf(deps, job.id);
		const removed = rows.filter((r) => r.status === "removed");
		expect(removed.map((r) => [r.sourceKey, r.action, r.childMap])).toEqual([
			["C-101-1", "unpublish", "sessions"],
			["C-101-2", "unpublish", "sessions"],
			["C-101", "unpublish", undefined],
		]);
		expect(job.counters).toMatchObject({ removed: 1, childrenRemoved: 2 });
		expect(entryByKey(deps, "sessions", "C-101-1")?.status).toBe("draft");
	});

	it("leaves a parent's children alone when a plugin blocks the parent's trash", async () => {
		const { deps } = makeDeps();
		const t = template({
			sessions: { missing: "trash" },
			extra: { rules: { owner: "courses", missing: { action: "trash", maxPercent: 100 } } },
		});
		const c102: Course = { id: "C-102", title: "CPR", sessions: [session("1")] };
		await run(deps, [C101, c102], { template: t });
		const parentId = entryByKey(deps, "courses", "C-101")?.id;
		deps.content.blockDelete = (id) => (id === parentId ? "The course has enrolments" : null);
		const job = await run(deps, [c102], { template: t });
		const from = job.missing?.fromSeq ?? 0;
		const rows = (await rowsOf(deps, job.id)).filter((r) => r.seq > from - 0.5);
		expect(rows.map((r) => [r.sourceKey, r.status, r.childMap])).toEqual([
			["C-101", "failed", undefined],
		]);
		expect(codes(rows[0])).toEqual(["missing_blocked"]);
		expect(entries(deps, "sessions").map((s) => s.data.flux_source_id)).toEqual([
			"C-101-1",
			"C-101-2",
			"C-102-1",
		]);
		expect(job.counters.childrenRemoved ?? 0).toBe(0);
	});

	it("finishes a removed parent's cascade in the next batch, below the parent's row", async () => {
		const { deps } = makeDeps();
		const t = template({
			sessions: { missing: "trash" },
			extra: { rules: { owner: "courses", missing: { action: "trash", maxPercent: 100 } } },
		});
		const three = [session("1"), session("2"), session("3")];
		const c102: Course = { id: "C-102", title: "CPR", sessions: [session("1")] };
		await run(deps, [{ ...C101, sessions: three }, c102], { template: t });
		const job = await start(deps, [c102], { template: t });
		let stored = job;
		// Two a batch: the act batch removes the parent and one child, then stops.
		while (stored.missing?.stage !== "act") stored = await runBatch(deps, job.id, "h", 2);
		stored = await runBatch(deps, job.id, "h", 2);
		const from = stored.missing?.fromSeq ?? 0;
		expect(stored.missing?.cascade).toMatchObject({ seq: from, sourceKey: "C-101", next: 1 });
		expect(entries(deps, "sessions")).toHaveLength(3);
		const done = await runToEnd(deps, job.id);
		expect(done.missing?.cascade).toBeUndefined();
		expect(done.counters).toMatchObject({ removed: 1, childrenRemoved: 3 });
		const rows = (await rowsOf(deps, job.id)).filter((r) => r.seq > from - 0.5);
		expect(rows.map((r) => [r.seq, r.sourceKey, r.status])).toEqual([
			[cascadeSeq(from, 0), "C-101-1", "removed"],
			[cascadeSeq(from, 1), "C-101-2", "removed"],
			[cascadeSeq(from, 2), "C-101-3", "removed"],
			[from, "C-101", "removed"],
		]);
		expect(entries(deps, "sessions").map((s) => s.data.flux_source_id)).toEqual(["C-102-1"]);
		// A rollback, newest first, restores the parent, then its children.
		const restored: string[] = [];
		const step = deps.content.revertStep.bind(deps.content);
		deps.content.revertStep = async (input) => {
			if (input.step === "restore") restored.push(input.collection);
			return step(input);
		};
		const { rollback } = await createRollback(deps, { id: job.id });
		expect((await runToEnd(deps, rollback.id)).status).toBe("completed");
		expect(restored).toEqual(["courses", "sessions", "sessions", "sessions"]);
		expect(entries(deps, "sessions")).toHaveLength(4);
	});

	it("resumes a cascade after a lost release at the next free index, keeping every row", async () => {
		const { deps } = makeDeps();
		const t = template({
			sessions: { missing: "trash" },
			extra: { rules: { owner: "courses", missing: { action: "trash", maxPercent: 100 } } },
		});
		const five = ["1", "2", "3", "4", "5"].map((id) => session(id));
		const c102: Course = { id: "C-102", title: "CPR", sessions: [session("1")] };
		await run(deps, [{ ...C101, sessions: five }, c102], { template: t });
		const job = await start(deps, [c102], { template: t });
		let stored = job;
		while (stored.missing?.stage !== "act") stored = await runBatch(deps, job.id, "h", 2);
		// Batch A removes the parent and child 0, then stops.
		stored = await runBatch(deps, job.id, "h", 2);
		const from = stored.missing?.fromSeq ?? 0;
		expect(stored.missing?.cascade).toMatchObject({ seq: from, next: 1 });
		const saved = await deps.jobs.get(job.id);
		// Batch B removes children 1 and 2; its release is lost.
		await runBatch(deps, job.id, "h", 2);
		if (saved) await deps.jobs.put(job.id, saved);
		// Batch C repairs and finishes.
		const done = await runToEnd(deps, job.id);
		expect(done.counters).toMatchObject({ removed: 1, childrenRemoved: 5 });
		const rows = (await rowsOf(deps, job.id)).filter((r) => r.seq > from - 0.5);
		expect(rows.map((r) => [r.seq, r.sourceKey, r.status])).toEqual([
			[cascadeSeq(from, 0), "C-101-1", "removed"],
			[cascadeSeq(from, 1), "C-101-2", "removed"],
			[cascadeSeq(from, 2), "C-101-3", "removed"],
			[cascadeSeq(from, 3), "C-101-4", "removed"],
			[cascadeSeq(from, 4), "C-101-5", "removed"],
			[from, "C-101", "removed"],
		]);
		const { rollback } = await createRollback(deps, { id: job.id });
		expect((await runToEnd(deps, rollback.id)).status).toBe("completed");
		expect(entries(deps, "courses")).toHaveLength(2);
		expect(entries(deps, "sessions")).toHaveLength(6);
	});

	it("leaves a child the feed lists under another parent when its old parent is removed", async () => {
		const { deps } = makeDeps();
		deps.content.failWrite = (data) =>
			data.seats === 99 ? new ContentWriteError("emdash_validation", "boom") : null;
		const t = template({
			sessions: { missing: "trash", key: { from: "id" } },
			extra: { rules: { owner: "courses", missing: { action: "trash", maxPercent: 100 } } },
		});
		await run(deps, [C101, { id: "C-102", title: "CPR", sessions: [] }], { template: t });
		// Session 1 moves to C-102 and its write fails; C-101 leaves the feed.
		const job = await run(deps, [{ id: "C-102", title: "CPR", sessions: [session("1", 99)] }], {
			template: t,
		});
		const removed = (await rowsOf(deps, job.id)).filter((r) => r.status === "removed");
		expect(removed.map((r) => r.sourceKey)).toEqual(["2", "C-101"]);
		expect(entryByKey(deps, "sessions", "1")?.trashed).toBe(false);
	});

	it("counts only departed children whose entry still exists, and unlinks a gone one", async () => {
		const { deps } = makeDeps();
		const t = template({ sessions: { missing: "trash" } });
		const four = [session("1"), session("2"), session("3"), session("4")];
		await run(deps, [{ ...C101, sessions: four }], { template: t });
		// An editor deletes session 4 by hand, and the feed drops it.
		const gone = entryByKey(deps, "sessions", "C-101-4");
		if (gone) gone.trashed = true;
		let job = await run(deps, [{ ...C101, sessions: four.slice(0, 3) }], { template: t });
		expect(job.childMissing?.refused).toBeUndefined();
		expect(job.counters.childrenRemoved ?? 0).toBe(0);
		// Session 3 leaves too: 1 of 4 is 25%, at the limit; the gone one is not counted.
		job = await run(deps, [{ ...C101, sessions: four.slice(0, 2) }], { template: t });
		expect(job.childMissing?.refused).toBeUndefined();
		expect(job.counters.childrenRemoved).toBe(1);
		const rows = (await rowsOf(deps, job.id)).filter((r) => r.parentSeq === undefined);
		expect(rows.map((r) => [r.sourceKey, r.status, codes(r)])).toEqual([
			["C-101", "unchanged", []],
			["C-101-3", "removed", []],
			["C-101-4", "unchanged", ["missing_gone"]],
		]);
		// The gone session is no longer the course's: a later run neither counts nor decides it.
		expect((await deps.links.get("sessions:en:C-101-4"))?.parent).toBeUndefined();
		job = await run(deps, [{ ...C101, sessions: four.slice(0, 2) }], { template: t });
		expect((await rowsOf(deps, job.id)).map((r) => r.sourceKey)).toEqual([
			"C-101",
			"C-101-1",
			"C-101-2",
		]);
	});

	it("keeps a child step batch within its limit and budget across stages and maps", async () => {
		const measure = (deps: Deps) => {
			let queries = 0;
			let trashes = 0;
			const wrap = (obj: object, name: string, cost: number) => {
				const target = obj as Record<string, unknown>;
				const f = target[name];
				if (typeof f !== "function") return;
				const bound = f.bind(obj) as (...a: unknown[]) => Promise<unknown>;
				target[name] = (...a: unknown[]) => {
					queries += cost;
					if (name === "trash") trashes++;
					return bound(...a);
				};
			};
			for (const store of [deps.links, deps.records, deps.journal]) {
				for (const name of ["get", "put", "query", "delete", "compareAndSet"]) wrap(store, name, 1);
			}
			// D1's figures (missing.ts, service.ts): a read about 14, a trash or unpublish up to 33.
			for (const name of ["get", "getIncludingTrashed"]) wrap(deps.content, name, 14);
			for (const name of ["trash", "revertStep"]) wrap(deps.content, name, 33);
			for (const name of ["isLocked", "translations"]) wrap(deps.content, name, 1);
			return () => {
				const n = { queries, trashes };
				queries = 0;
				trashes = 0;
				return n;
			};
		};
		// The job's own lease, row and counter bookkeeping a batch (missing.ts).
		const BOOKKEEPING = 60;
		const stepBatches = async (deps: Deps, id: string) => {
			const take = measure(deps);
			const most: number[] = [];
			const decided: number[] = [];
			let job: Job | null = await deps.jobs.get(id);
			for (let i = 0; i < 2000 && (job?.status === "running" || job?.status === "created"); i++) {
				const step = job.phase === "missing" && job.childMissing !== undefined;
				take();
				job = await runBatch(deps, id, "h", 10, 600);
				const spent = take();
				if (step) {
					most.push(spent.queries + BOOKKEEPING);
					decided.push(spent.trashes);
				}
			}
			return { job, most: Math.max(...most), decided: Math.max(...decided) };
		};
		// Workers' child step caps: 10 entries read or decided, a lookup budget of 600, and D1's
		// 900-query target. Two maps, 6 and 8 children gone, under one parent.
		{
			const { deps } = makeDeps();
			const t = template({ sessions: { missing: "trash", maxPercent: 100 }, tutors: true });
			t.children.tutors = { ...t.children.tutors, missing: "trash", maxPercent: 100 } as never;
			const sessions = Array.from({ length: 8 }, (_, i) => session(String(i + 1)));
			const tutors = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, name: `T${i}` }));
			await run(deps, [{ ...C101, sessions, tutors }], { template: t });
			const job = await start(
				deps,
				[{ ...C101, sessions: sessions.slice(0, 2), tutors: tutors.slice(0, 2) }],
				{
					template: t,
				},
			);
			const out = await stepBatches(deps, job.id);
			expect(out.job?.counters.childrenRemoved).toBe(14);
			expect(out.decided).toBeLessThanOrEqual(10);
			expect(out.most).toBeLessThan(900);
		}
		// 300 courses with a session each; the last ten lose theirs.
		{
			const { deps } = makeDeps();
			const t = template({ sessions: { missing: "trash" } });
			const courses = Array.from({ length: 300 }, (_, i) => ({
				id: `C-${i}`,
				title: `Course ${i}`,
				sessions: [session("1")],
			}));
			await run(deps, courses, { template: t, batchSize: 500 });
			const later = courses.map((c, i) => (i < 290 ? c : { ...c, sessions: [] }));
			const job = await start(deps, later, { template: t, batchSize: 500 });
			const out = await stepBatches(deps, job.id);
			expect(out.job?.counters.childrenRemoved).toBe(10);
			expect(out.decided).toBeLessThanOrEqual(10);
			expect(out.most).toBeLessThan(900);
		}
		// The worst mix: an unpublish map, 120 parents whose children are all in the feed, then
		// ten departures, each under its own parent.
		{
			const { deps } = makeDeps();
			const t = template({ sessions: { missing: "unpublish" } });
			const courses = Array.from({ length: 130 }, (_, i) => ({
				id: `C-${i}`,
				title: `Course ${i}`,
				sessions: [session("1")],
			}));
			await run(deps, courses, { template: t, batchSize: 500 });
			const later = courses.map((c, i) => (i < 120 ? c : { ...c, sessions: [] }));
			const job = await start(deps, later, { template: t, batchSize: 500 });
			const out = await stepBatches(deps, job.id);
			expect(out.job?.counters.childrenRemoved).toBe(10);
			expect(out.most).toBeLessThan(700);
		}
	}, 60_000);

	it("scans a large feed's parents at the act stage's full rate when few children left (Minor 15)", async () => {
		const { deps } = makeDeps();
		let queries = 0;
		const wrap = (obj: object, name: string, cost: number) => {
			const target = obj as Record<string, unknown>;
			const f = target[name];
			if (typeof f !== "function") return;
			const bound = f.bind(obj) as (...a: unknown[]) => Promise<unknown>;
			target[name] = (...a: unknown[]) => {
				queries += cost;
				return bound(...a);
			};
		};
		for (const store of [deps.links, deps.records, deps.journal]) {
			for (const name of ["get", "put", "query", "delete", "compareAndSet"]) wrap(store, name, 1);
		}
		for (const name of ["get", "getIncludingTrashed"]) wrap(deps.content, name, 14);
		for (const name of ["trash", "revertStep"]) wrap(deps.content, name, 33);
		for (const name of ["isLocked", "translations"]) wrap(deps.content, name, 1);
		const t = template({ sessions: { missing: "trash" } });
		const PARENTS = 400;
		const courses = Array.from({ length: PARENTS }, (_, i) => ({
			id: `C-${i}`,
			title: `Course ${i}`,
			sessions: [session("1")],
		}));
		await run(deps, courses, { template: t, batchSize: 500 });
		const later = courses.map((c, i) => (i < PARENTS - 2 ? c : { ...c, sessions: [] }));
		let job: Job | null = await start(deps, later, { template: t, batchSize: 500 });
		const batches = { count: 0, act: 0 };
		let most = 0;
		for (let i = 0; i < 5000 && (job?.status === "running" || job?.status === "created"); i++) {
			const stage = job.phase === "missing" ? job.childMissing?.stage : undefined;
			queries = 0;
			job = await runBatch(deps, job.id, "h", 10, 600);
			if (stage === "count") batches.count++;
			if (stage === "act") batches.act++;
			if (stage !== undefined) most = Math.max(most, queries + 60);
		}
		expect(job?.counters.childrenRemoved).toBe(2);
		// Workers' caps: 10 entries a batch, a budget of 600, and D1's 900-query target.
		expect(most).toBeLessThan(900);
		// Measured: 2 count and 2 act batches here, at most 648 queries (600 parents: 3 and 2). With a
		// cap of 10 parents a count batch and the act stage reserving for 10 decides, 600 parents
		// took 60 and 22 batches, and 1,500 took 150 and 58, at most 226 queries (Minor 15).
		expect(batches.count).toBeLessThanOrEqual(5);
		expect(batches.act).toBeLessThanOrEqual(4);
	}, 120_000);

	it("resumes a child step saved before 0.12.0, mid-count and mid-act, within the budget (review Minor 6)", async () => {
		// A Task 41 step has no `unseen` or `decided`. Resumed mid-count, `unseen` tallies only the
		// parents left, so it can undercount; the act stage's check before each decide still keeps
		// the batch in its budget. Resumed mid-act, the reserve is the full one, as before 0.12.0.
		const strip = (value: unknown): unknown => {
			if (Array.isArray(value)) return value.map(strip);
			if (typeof value !== "object" || value === null) return value;
			return Object.fromEntries(
				Object.entries(value)
					.filter(([k]) => k !== "unseen" && k !== "decided")
					.map(([k, v]) => [k, strip(v)]),
			);
		};
		for (const at of ["count", "act"] as const) {
			const { deps } = makeDeps();
			let queries = 0;
			const wrap = (obj: object, name: string, cost: number) => {
				const target = obj as Record<string, unknown>;
				const f = target[name];
				if (typeof f !== "function") return;
				const bound = f.bind(obj) as (...a: unknown[]) => Promise<unknown>;
				target[name] = (...a: unknown[]) => {
					queries += cost;
					return bound(...a);
				};
			};
			for (const store of [deps.links, deps.records, deps.journal]) {
				for (const name of ["get", "put", "query", "delete", "compareAndSet"]) wrap(store, name, 1);
			}
			for (const name of ["get", "getIncludingTrashed"]) wrap(deps.content, name, 14);
			for (const name of ["trash", "revertStep"]) wrap(deps.content, name, 33);
			for (const name of ["isLocked", "translations"]) wrap(deps.content, name, 1);
			const t = template({ sessions: { missing: "trash", maxPercent: 100 } });
			const PARENTS = 500;
			const GONE = 25;
			const courses = Array.from({ length: PARENTS }, (_, i) => ({
				id: `C-${i}`,
				title: `Course ${i}`,
				sessions: [session("1")],
			}));
			await run(deps, courses, { template: t, batchSize: 500 });
			const later = courses.map((c, i) => (i < PARENTS - GONE ? c : { ...c, sessions: [] }));
			let job: Job | null = await start(deps, later, { template: t, batchSize: 500 });
			let seen = 0;
			let stripped = false;
			let most = 0;
			for (let i = 0; i < 5000 && (job?.status === "running" || job?.status === "created"); i++) {
				const stage = job.phase === "missing" ? job.childMissing?.stage : undefined;
				if (stage === at && seen > 0 && !stripped) {
					job = {
						...job,
						childMissing: strip(job.childMissing) as NonNullable<Job["childMissing"]>,
					};
					await deps.jobs.put(job.id, job);
					stripped = true;
				}
				if (stage === at) seen++;
				queries = 0;
				job = await runBatch(deps, job.id, "h", 10, 600);
				if (stage !== undefined) most = Math.max(most, queries + 60);
			}
			expect(stripped, at).toBe(true);
			expect(job?.status).toBe("completed");
			expect(job?.counters.childrenRemoved, at).toBe(GONE);
			expect(most, at).toBeLessThan(900);
		}
	}, 240_000);

	it("leaves the children of a parent with a keyless child, with a warning", async () => {
		const { deps } = makeDeps();
		const t = template({ sessions: { missing: "trash", maxPercent: 100, key: { from: "id" } } });
		await run(deps, [{ ...C101, sessions: [{ id: "1" }, { id: "2" }] }], { template: t });
		const job = await run(deps, [{ ...C101, sessions: [{ id: "1" }, { seats: 3 }] }], {
			template: t,
		});
		expect(job.counters.childrenRemoved ?? 0).toBe(0);
		expect(job.warnings).toContain(
			"Children of some records were left as they are because a child had no key",
		);
	});

	it("runs the step for an onlyKey run's parent", async () => {
		const { deps } = makeDeps();
		const t = template({ sessions: { missing: "trash", maxPercent: 100 } });
		await run(deps, [C101], { template: t });
		const job = await run(deps, [{ ...C101, sessions: [session("1")] }], {
			template: t,
			onlyKey: "C-101",
		});
		expect(job.counters.childrenRemoved).toBe(1);
	});
});

describe("child map templates", () => {
	const problems = (t: unknown) => {
		const shape = templateShapeProblems(t);
		return shape.ok ? [...shape.fit, ...shape.expressions] : shape.problems;
	};

	it("refuses $parent outside a child map", () => {
		expect(problems({ ...template(), key: { expr: "$parent.id" } })).toContain(
			"key.expr: $parent is only available in a child map",
		);
	});

	it("refuses children for CSV, more than 2 maps, bad names and unknown keys", () => {
		expect(problems({ ...template(), source: { format: "csv" } })).toContain(
			"children: children needs a json, jsonl or xml source; CSV and XLSX records are flat",
		);
		const three = { a: tutorsMap(), b: tutorsMap(), c: tutorsMap() };
		expect(problems({ ...template(), children: three })).toContain(
			"children: Map at most 2 child maps",
		);
		expect(problems({ ...template(), children: { Bad: tutorsMap() } })).toContain(
			'children.Bad: Invalid child map name "Bad"',
		);
		expect(problems({ ...template(), children: { t: tutorsMap({ rules: {} }) } })).toContain(
			'children.t: Unrecognized key: "rules"',
		);
	});

	it("refuses a parent field also mapped, and maxPercent without missing", () => {
		const both = tutorsMap({ fields: { course: { type: "text", from: "x" } } });
		expect(problems({ ...template(), children: { t: both } })).toContain(
			"children.t.parent: the parent field is also mapped in fields",
		);
		expect(problems({ ...template(), children: { t: tutorsMap({ maxPercent: 10 }) } })).toContain(
			"children.t.maxPercent: maxPercent needs missing unpublish or trash",
		);
	});

	it("refuses a child collection equal to the template's", () => {
		expect(
			problems({ ...template(), children: { t: tutorsMap({ collection: "courses" }) } }),
		).toContain(
			"children.t.collection: a child map can't write to the template's collection and locale",
		);
	});

	it("checks the parent field against the child collection", async () => {
		const { deps } = makeDeps();
		deps.source.add("u1", feed([C101]));
		const err = await createJob(deps, {
			uploadId: "u1",
			template: template(),
			schemaFields: courseFields,
			childSchemas: {
				sessions: {
					fields: sessionFields.map((f) =>
						f.slug === "course" ? { ...f, targetCollection: "people" } : f,
					),
					links: { targets: { people: [] } },
				},
			},
		}).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(JobError);
		expect((err as JobError).details).toContain(
			'children.sessions.parent: Field "course" links to collection "people", not "courses"',
		);
	});

	it("reads each child map's collection and parent target when a job starts", async () => {
		const { deps } = makeDeps();
		deps.source.add("u1", feed([C101]));
		const read: string[] = [];
		const schemas: Record<string, SchemaField[]> = {
			courses: courseFields,
			sessions: sessionFields,
		};
		const job = await startJob(deps, { uploadId: "u1", template: template() }, async (c) => {
			read.push(c);
			return schemas[c] ?? null;
		});
		expect(read).toContain("sessions");
		expect(job.children?.sessions?.targetFields.course?.targetCollection).toBe("courses");
		expect(job.childPass).toBe(0);
	});

	it("needs the journal when a child map removes children", async () => {
		const { deps } = makeDeps();
		deps.source.add("u1", feed([C101]));
		const err = await createJob(deps, {
			uploadId: "u1",
			template: template({ sessions: { missing: "trash" } }),
			schemaFields: courseFields,
			childSchemas: {
				sessions: { fields: sessionFields, links: { targets: { courses: courseFields } } },
			},
			journal: false,
		}).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(JobError);
		expect((err as JobError).message).toBe(
			"children.sessions.missing needs the journal, so its changes can be rolled back",
		);
	});
});
