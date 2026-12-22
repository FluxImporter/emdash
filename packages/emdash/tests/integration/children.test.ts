/**
 * Task 41 (template-format.md §13): child records on the Node dev site. A `courses` collection
 * of parents and a `sessions` collection whose `course` reference field (created from
 * `targetCollection`, so EmDash binds it to a new relation, sessions on its parent end) links
 * each session to its course.
 */
import { beforeAll, describe, expect, inject, it } from "vitest";
import type { Job, RecordRow } from "../../src/engine/types.js";
import { Client, type Product } from "./client.js";

const client = new Client(inject("baseUrl"), inject("token"));
const courses = "ch_courses";
const sessions = "ch_sessions";

function template(missing?: "trash") {
	return {
		version: 1,
		source: { format: "json", records: "courses" },
		collection: courses,
		locale: "en",
		key: { from: "id" },
		fields: { title: { type: "text", from: "title" } },
		children: {
			sessions: {
				from: "sessions",
				collection: sessions,
				key: { expr: "$parent.id & '-' & id" },
				fields: {
					title: { type: "text", expr: "$parent.title & ', session ' & id" },
					seats: { type: "number", from: "seats" },
				},
				parent: "course",
				...(missing === undefined ? {} : { missing, maxPercent: 100 }),
			},
		},
	};
}

type Course = { id: string; title: string; sessions: { id: string; seats: number }[] };

async function importCourses(
	list: Course[],
	t: object = template(),
	opts: { dryRun?: boolean } = {},
): Promise<Job> {
	const { uploadId } = await client.upload(JSON.stringify({ courses: list }), "courses.json");
	const job = await client.plugin("jobs/create", {
		uploadId,
		template: t,
		dryRun: opts.dryRun ?? false,
		batchSize: 10,
	});
	return client.runToEnd(job.id);
}

const byKey = async (collection: string) =>
	new Map((await client.listAll(collection)).map((e) => [e.data.flux_source_id as string, e]));

const parentOf = async (id: string) => {
	const { item } = await client.api<{ item: Product }>(
		"GET",
		`/_emdash/api/content/${sessions}/${id}?locale=en`,
	);
	return (item.references?.course?.children ?? []).map((c) => c.id);
};

const FIRST_AID: Course = {
	id: "C-101",
	title: "First aid",
	sessions: [
		{ id: "1", seats: 12 },
		{ id: "2", seats: 10 },
	],
};
const CPR: Course = { id: "C-102", title: "CPR", sessions: [{ id: "1", seats: 8 }] };

describe("child records end to end", () => {
	beforeAll(async () => {
		for (const collection of [courses, sessions]) {
			await client.createCollection(collection);
			await client.api("POST", `/_emdash/api/schema/collections/${collection}/fields`, {
				slug: "title",
				label: "Title",
				type: "string",
			});
		}
		await client.api("POST", `/_emdash/api/schema/collections/${sessions}/fields`, {
			slug: "seats",
			label: "Seats",
			type: "number",
		});
		await client.api("POST", `/_emdash/api/schema/collections/${sessions}/fields`, {
			slug: "course",
			label: "Course",
			type: "reference",
			validation: { targetCollection: courses },
		});
	});

	it("plans children in a dry run without writing", async () => {
		const job = await importCourses([FIRST_AID], template(), { dryRun: true });
		expect(job.counters).toMatchObject({ created: 1, childrenCreated: 2, failed: 0 });
		const rows: RecordRow[] = await client.records(job.id);
		expect(rows.map((r) => [r.sourceKey, r.status, r.childMap])).toEqual([
			["C-101", "planned", undefined],
			["C-101-1", "planned", "sessions"],
			["C-101-2", "planned", "sessions"],
		]);
		expect(await client.listAll(sessions)).toEqual([]);
	});

	it("writes children as entries of their collection, linked to the parent", async () => {
		const job = await importCourses([FIRST_AID, CPR]);
		expect(job.counters).toMatchObject({ created: 2, childrenCreated: 3, failed: 0 });
		const parents = await byKey(courses);
		const children = await byKey(sessions);
		expect([...children.keys()].sort()).toEqual(["C-101-1", "C-101-2", "C-102-1"]);
		const session = children.get("C-101-2");
		expect(session?.data.title).toBe("First aid, session 2");
		expect(await parentOf(session?.id ?? "")).toEqual([parents.get("C-101")?.id]);
		expect(await parentOf(children.get("C-102-1")?.id ?? "")).toEqual([parents.get("C-102")?.id]);
	});

	it("updates only a changed child, and re-runs as unchanged", async () => {
		const changed = {
			...FIRST_AID,
			sessions: [
				{ id: "1", seats: 12 },
				{ id: "2", seats: 4 },
			],
		};
		const job = await importCourses([changed, CPR]);
		expect(job.counters).toMatchObject({
			unchanged: 2,
			childrenUpdated: 1,
			childrenCreated: 0,
			failed: 0,
		});
		expect((await byKey(sessions)).get("C-101-2")?.data.seats).toBe(4);
		const again = await importCourses([changed, CPR]);
		expect(again.counters).toMatchObject({ unchanged: 2, childrenUpdated: 0, childrenCreated: 0 });
	});

	it("trashes a child that left its parent's array when its map says trash", async () => {
		const job = await importCourses(
			[{ ...FIRST_AID, sessions: [{ id: "1", seats: 12 }] }, CPR],
			template("trash"),
		);
		expect(job.counters).toMatchObject({ childrenRemoved: 1, failed: 0 });
		const removed = (await client.records(job.id)).filter((r) => r.status === "removed");
		expect(removed.map((r) => [r.sourceKey, r.action, r.childMap, r.parentKey])).toEqual([
			["C-101-2", "trash", "sessions", "C-101"],
		]);
		expect([...(await byKey(sessions)).keys()].sort()).toEqual(["C-101-1", "C-102-1"]);
	});

	it("rolls back children with their parent", async () => {
		const course: Course = { id: "C-200", title: "Hiking", sessions: [{ id: "1", seats: 6 }] };
		const job = await importCourses([course]);
		expect(job.counters).toMatchObject({ created: 1, childrenCreated: 1 });
		const created = await client.plugin("jobs/rollback", { id: job.id, batchSize: 10 });
		const rollback = await client.runToEnd(created.id);
		expect(rollback.status).toBe("completed");
		const rows: RecordRow[] = await client.records(rollback.id);
		expect(rows.map((r) => [r.sourceKey, r.status, r.childMap])).toEqual([
			["C-200", "reverted", undefined],
			["C-200-1", "reverted", "sessions"],
		]);
		expect((await byKey(sessions)).has("C-200-1")).toBe(false);
		expect((await byKey(courses)).has("C-200")).toBe(false);
	});
});
