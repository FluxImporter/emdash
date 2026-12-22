/**
 * The top-level `publishedAt` (template-format.md section 11, D12-D18): the template key, its
 * reading, the plan, the writes on EmDash's create, update and publish calls, the record rules,
 * rollback and crash repair, over the fakes.
 */
import { describe, expect, it } from "vitest";
import { runBatch } from "../../src/engine/batch.js";
import { createJob } from "../../src/engine/jobs.js";
import { readPublishedAt } from "../../src/engine/published-at.js";
import { createRollback } from "../../src/engine/rollback.js";
import { templateShapeProblems } from "../../src/engine/shape.js";
import {
	checkTemplate,
	mappingNames,
	rulesProblems,
	type SchemaField,
	templateSchema,
} from "../../src/engine/template.js";
import type { Job, JournalEntry, LinkRow, RecordRow } from "../../src/engine/types.js";
import { makeDeps } from "./fakes.js";

type Deps = ReturnType<typeof makeDeps>["deps"];

const T0 = Date.parse("2026-10-07T10:00:00Z");
const NO_TIMEZONE =
	"Some publishedAt values had no timezone and were read as UTC. Set publishedAt.tz to the source's timezone, or to UTC if that is right.";

const fields: SchemaField[] = [
	{ slug: "title", type: "string" },
	{ slug: "flux_source_id", type: "string" },
];

const base = {
	version: 1,
	collection: "posts",
	locale: "en",
	key: { from: "id" },
	slug: { from: "title" },
	fields: { title: { from: "title", type: "text" } },
};

type Row = { id: string; title: string; date?: string; at?: string };

const csv = (rows: Row[]) =>
	[
		"id,title,date,at",
		...rows.map((r) => [r.id, r.title, r.date ?? "", r.at ?? ""].join(",")),
		"",
	].join("\n");

type Options = {
	publishedAt?: Record<string, unknown> | null;
	extra?: Record<string, unknown>;
	publish?: boolean;
	dryRun?: boolean;
	journal?: boolean;
};

async function start(deps: Deps, rows: Row[], o: Options = {}): Promise<Job> {
	const upload = `u${deps.source.uploads.size + 1}`;
	deps.source.add(upload, csv(rows));
	const publishedAt =
		o.publishedAt === null ? {} : { publishedAt: o.publishedAt ?? { from: "date", tz: "UTC" } };
	return createJob(deps, {
		uploadId: upload,
		template: { ...base, ...publishedAt, ...o.extra },
		schemaFields: fields,
		linkSchema: {
			targets: { posts: [{ slug: "flux_source_id", type: "string" }] },
			taxonomies: [],
		},
		...(o.publish === undefined ? {} : { publish: o.publish }),
		...(o.dryRun === undefined ? {} : { dryRun: o.dryRun }),
		...(o.journal === undefined ? {} : { journal: o.journal }),
	});
}

async function runToEnd(deps: Deps, id: string): Promise<Job> {
	for (let i = 0; i < 100; i++) {
		const job = await runBatch(deps, id, "driver");
		if (job.status !== "running" && job.status !== "created") return job;
	}
	throw new Error("did not finish");
}

const run = async (deps: Deps, rows: Row[], o: Options = {}) =>
	runToEnd(deps, (await start(deps, rows, o)).id);

async function rowsOf(deps: Deps, jobId: string): Promise<RecordRow[]> {
	const page = await deps.records.query({ where: { jobId }, orderBy: { seq: "asc" }, limit: 100 });
	return page.items.map((i) => i.data);
}

function entryOf(deps: Deps, key: string) {
	const entry = [...deps.content.entries.values()].find((e) => e.data.flux_source_id === key);
	if (!entry) throw new Error(`No entry for ${key}`);
	return entry;
}

const rollBack = async (deps: Deps, id: string, dryRun = false) =>
	runToEnd(deps, (await createRollback(deps, { id, dryRun })).rollback.id);

/** An editor's save of the entry's date (EmDash's update with `publishedAt`). */
async function editDate(deps: Deps, key: string, publishedAt: string) {
	const e = entryOf(deps, key);
	const r = await deps.content.update({
		id: e.id,
		rev: deps.content.revOf(e.id),
		publishedAt,
	});
	expect(r.ok).toBe(true);
}

describe("the publishedAt key (section 11.2)", () => {
	const parse = (publishedAt: unknown, extra: Record<string, unknown> = {}) =>
		templateShapeProblems({ ...base, publishedAt, ...extra });

	it("takes from or expr, format and tz, and keeps an absent tz absent", () => {
		for (const key of [
			{ from: "date" },
			{ expr: "status = 'publish' ? date_gmt : null" },
			{ from: "date", format: "yyyy-MM-dd HH:mm:ss" },
			{ from: "date", tz: "Europe/Bucharest" },
			{ from: "date", tz: "site" },
			{ from: "date", tz: "UTC" },
		]) {
			const shape = parse(key);
			expect(shape.ok, JSON.stringify(key)).toBe(true);
			if (shape.ok) expect(shape.template.publishedAt).toEqual(key);
		}
		expect(templateSchema.parse({ ...base, publishedAt: { from: "d" } }).publishedAt).toEqual({
			from: "d",
		});
	});

	it("refuses both sources or neither, an unknown key and an unknown timezone", () => {
		const problems = (key: unknown) => {
			const shape = parse(key);
			return shape.ok ? [] : shape.problems;
		};
		expect(problems({ from: "a", expr: "b" })).toEqual([
			'publishedAt: Set exactly one of "from" and "expr"',
		]);
		expect(problems({ tz: "UTC" })).toEqual(['publishedAt: Set exactly one of "from" and "expr"']);
		// As zod's strict objects report it, and as for publishAt (section 11.2).
		expect(problems({ from: "a", output: "x" })).toEqual([
			'publishedAt: Unrecognized key: "output"',
		]);
		expect(problems({ from: "a", tz: "Nope/Zone" })).toEqual(["publishedAt.tz: Unknown timezone"]);
	});

	it("is allowed with publishAt (D15) and is a mapping name for updateFields", () => {
		const both = parse(
			{ from: "date" },
			{ publishAt: { from: "date" }, rules: { updateFields: ["publishedAt"] } },
		);
		expect(both.ok && both.fit).toEqual([]);
		const t = templateSchema.parse({ ...base, publishedAt: { from: "date" } });
		expect(mappingNames(t)).toEqual(["title", "slug", "publishedAt"]);
		expect(rulesProblems({ ...t, rules: { updateFields: ["publishedAt"] } })).toEqual([]);
		const without = templateSchema.parse(base);
		expect(rulesProblems({ ...without, rules: { updateFields: ["publishedAt"] } })).toEqual([
			'rules.updateFields lists "publishedAt", which the template does not map',
		]);
	});

	it("refuses tz site when the site's timezone is not valid", () => {
		const t = templateSchema.parse({ ...base, publishedAt: { from: "date", tz: "site" } });
		expect(checkTemplate(t, fields, ["id", "title", "date"], "Mars/Base")).toEqual([
			'publishedAt reads dates in the site timezone, but "Mars/Base" is not a valid IANA timezone',
		]);
		expect(checkTemplate(t, fields, ["id", "title"], "UTC")).toEqual([
			'Column "date" not found in the source',
		]);
	});

	it("is valid with publish: false", async () => {
		const { deps } = makeDeps();
		const job = await start(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }], {
			publish: false,
		});
		expect(job.publish).toBe(false);
	});
});

describe("readPublishedAt (section 11.1)", () => {
	const now = Date.parse("2026-11-30T12:00:00.000Z");
	it("reads zero dates as empty, truncates, floors and refuses the future", () => {
		expect(readPublishedAt(" 0000-00-00 00:00:00 ", { format: "dd/MM/yyyy" }, "UTC", now)).toEqual({
			ok: true,
			value: null,
			noTimezone: false,
		});
		expect(readPublishedAt("2024-03-01T09:30:00.250Z", {}, "UTC", now)).toEqual({
			ok: true,
			value: "2024-03-01T09:30:00.000Z",
			noTimezone: false,
		});
		expect(readPublishedAt("0999-12-31T23:59:59.999Z", {}, "UTC", now)).toMatchObject({
			ok: false,
			code: "invalid_date",
			message: "The published date is before the year 1000",
		});
		expect(readPublishedAt("2026-11-30T12:01:00Z", {}, "UTC", now)).toMatchObject({
			ok: false,
			code: "published_in_future",
		});
		// Without a time, the future rule is left to the caller (a scheduled record skips it).
		expect(readPublishedAt("2026-11-30T12:01:00Z", {}, "UTC")).toMatchObject({ ok: true });
		expect(readPublishedAt("2024-03-01T09:30:00", {}, "UTC", now)).toMatchObject({
			noTimezone: true,
		});
		expect(readPublishedAt("2024-03-01T09:30:00", { tz: "UTC" }, "UTC", now)).toMatchObject({
			noTimezone: false,
		});
	});

	it("reads RFC 2822 dates and marks a text without a zone as naming no timezone", () => {
		const rfc = { format: "rfc2822" };
		expect(readPublishedAt("Tue, 10 Jun 2003 04:00:00 GMT", rfc, "UTC", now)).toEqual({
			ok: true,
			value: "2003-06-10T04:00:00.000Z",
			noTimezone: false,
		});
		expect(readPublishedAt("Tue, 10 Jun 2003 04:00:00 +0200", rfc, "UTC", now)).toMatchObject({
			value: "2003-06-10T02:00:00.000Z",
			noTimezone: false,
		});
		expect(readPublishedAt("10 Jun 2003 04:00 (EST)", rfc, "UTC", now)).toMatchObject({
			value: "2003-06-10T04:00:00.000Z",
			noTimezone: true,
		});
		expect(readPublishedAt("10 Jun 2003 04:00", { ...rfc, tz: "UTC" }, "UTC", now)).toMatchObject({
			noTimezone: false,
		});
		// Parsed, then refused by the floor or the future rule: the mark stays.
		expect(readPublishedAt("1 Jan 0999 00:00", rfc, "UTC", now)).toMatchObject({
			ok: false,
			code: "invalid_date",
			noTimezone: true,
		});
		expect(readPublishedAt("1 Jan 2030 00:00", rfc, "UTC", now)).toMatchObject({
			ok: false,
			code: "published_in_future",
			noTimezone: true,
		});
		// Unreadable text carries no mark.
		const bad = readPublishedAt("31 Feb 2003 04:00", rfc, "UTC", now);
		expect(bad).toMatchObject({ ok: false, code: "invalid_date" });
		expect(bad).not.toHaveProperty("noTimezone");
		expect(readPublishedAt("2003-06-10T04:00:00Z", rfc, "UTC", now)).toMatchObject({
			ok: false,
			code: "invalid_date",
		});
	});
});

describe("importing the published date (sections 11.3, 11.4, 11.6)", () => {
	it("creates and publishes with the date on the publish call", async () => {
		const { deps } = makeDeps();
		const job = await run(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }]);
		const e = entryOf(deps, "1");
		expect(e.status).toBe("published");
		expect(e.publishedAt).toBe("2024-03-01T09:30:00.000Z");
		expect(deps.content.datedCalls).toEqual([
			{ call: "publish", id: e.id, publishedAt: "2024-03-01T09:30:00.000Z" },
		]);
		const [row] = await rowsOf(deps, job.id);
		expect(row?.changes).toContainEqual({
			field: "publishedAt",
			before: null,
			after: "2024-03-01T09:30:00.000Z",
		});
	});

	it("creates a draft with the date on the one create call", async () => {
		const { deps } = makeDeps();
		await run(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }], { publish: false });
		const e = entryOf(deps, "1");
		expect(e.status).toBe("draft");
		expect(e.publishedAt).toBe("2024-03-01T09:30:00.000Z");
		expect(deps.content.calls.filter((c) => c.startsWith("update:"))).toEqual([]);
		expect(deps.content.datedCalls).toEqual([
			{ call: "create", id: e.id, publishedAt: "2024-03-01T09:30:00.000Z" },
		]);
	});

	it("dates an existing draft with the update call", async () => {
		const { deps } = makeDeps();
		await run(deps, [{ id: "1", title: "A" }], { publish: false });
		deps.content.datedCalls.length = 0;
		const job = await run(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }], {
			publish: false,
		});
		const e = entryOf(deps, "1");
		expect(e.status).toBe("draft");
		expect(e.publishedAt).toBe("2024-03-01T09:30:00.000Z");
		expect(deps.content.datedCalls).toEqual([
			{ call: "update", id: e.id, publishedAt: "2024-03-01T09:30:00.000Z" },
		]);
		expect((await rowsOf(deps, job.id))[0]).toMatchObject({ status: "updated" });
	});

	it("re-dates a published entry on the publish call alone, and the same second is no change", async () => {
		const { deps } = makeDeps();
		await run(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }]);
		const id = entryOf(deps, "1").id;
		deps.content.calls.length = 0;
		deps.content.datedCalls.length = 0;
		const job = await run(deps, [{ id: "1", title: "A", date: "2023-01-01T00:00:00Z" }]);
		expect((await rowsOf(deps, job.id))[0]).toMatchObject({
			status: "updated",
			changes: [
				{
					field: "publishedAt",
					before: "2024-03-01T09:30:00.000Z",
					after: "2023-01-01T00:00:00.000Z",
				},
			],
		});
		// Only the date changed: nothing to update before the publish that sends it.
		expect(deps.content.calls.filter((c) => c.endsWith(id))).toEqual([`publish:${id}`]);
		expect(entryOf(deps, "1").publishedAt).toBe("2023-01-01T00:00:00.000Z");
		for (const date of ["2023-01-01T02:00:00+02:00", "2023-01-01T00:00:00.250Z"]) {
			const same = await run(deps, [{ id: "1", title: "A", date }]);
			expect((await rowsOf(deps, same.id))[0], date).toMatchObject({ status: "unchanged" });
		}
	});

	it("leaves the date alone for an empty value or a zero date, and a new entry gets the publish time", async () => {
		const { deps } = makeDeps();
		const job = await run(deps, [
			{ id: "1", title: "A" },
			{ id: "2", title: "B", date: "0000-00-00 00:00:00" },
		]);
		expect(job.counters).toMatchObject({ created: 2, failed: 0 });
		expect(entryOf(deps, "1").publishedAt).toBe(new Date(T0).toISOString());
		expect(entryOf(deps, "2").publishedAt).toBe(new Date(T0).toISOString());
		await editDate(deps, "1", "2020-05-05T00:00:00.000Z");
		const again = await run(deps, [{ id: "1", title: "A", date: "" }]);
		expect((await rowsOf(deps, again.id))[0]).toMatchObject({ status: "unchanged" });
		expect(entryOf(deps, "1").publishedAt).toBe("2020-05-05T00:00:00.000Z");
	});

	it("fails a record with a future or too early date, and goes on", async () => {
		const { deps } = makeDeps();
		const job = await run(deps, [
			{ id: "1", title: "A", date: "2026-12-01T00:00:00Z" },
			{ id: "2", title: "B", date: "0001-01-01T00:00:00Z" },
			{ id: "3", title: "C", date: "2024-03-01T09:30:00Z" },
		]);
		expect(job.counters).toMatchObject({ created: 1, failed: 2 });
		const [future, early] = await rowsOf(deps, job.id);
		expect(future).toMatchObject({
			status: "failed",
			sourceKey: "1",
			errors: [
				{
					field: "publishedAt",
					code: "published_in_future",
					message: "The published date is in the future; use publishAt to schedule",
				},
			],
		});
		expect(early).toMatchObject({
			status: "failed",
			errors: [{ field: "publishedAt", code: "invalid_date" }],
		});
	});

	it("schedules a future publishAt without the date, and dates a past one by publishedAt (D15)", async () => {
		const { deps } = makeDeps();
		const both = { publishAt: { from: "at", tz: "UTC" } };
		const job = await run(
			deps,
			[
				{ id: "1", title: "A", date: "2026-12-24T10:00:00Z", at: "2026-12-24T10:00:00Z" },
				{ id: "2", title: "B", date: "2024-03-01T09:30:00Z", at: "2024-03-01T09:30:00Z" },
			],
			{ extra: both },
		);
		expect(job.counters).toMatchObject({ created: 2, failed: 0 });
		const scheduled = entryOf(deps, "1");
		expect(scheduled).toMatchObject({ status: "scheduled", publishedAt: null });
		expect(scheduled.scheduledAt).toBe("2026-12-24T10:00:00.000Z");
		expect(entryOf(deps, "2")).toMatchObject({
			status: "published",
			publishedAt: "2024-03-01T09:30:00.000Z",
		});
		expect(deps.content.datedCalls.map((c) => c.id)).toEqual([entryOf(deps, "2").id]);
		const [row] = await rowsOf(deps, job.id);
		expect(row?.changes?.map((c) => c.field)).not.toContain("publishedAt");
		// The scheduler dates it with the scheduled time (EmDash's scheduled-publish).
		deps.content.now = () => Date.parse("2026-12-24T10:00:01Z");
		deps.content.runScheduled();
		expect(entryOf(deps, "1").publishedAt).toBe("2026-12-24T10:00:00.000Z");
	});

	it("keeps a scheduled entry's date when the record leaves it scheduled", async () => {
		const { deps } = makeDeps();
		await run(deps, [{ id: "1", title: "A", at: "2026-12-24T10:00:00Z" }], {
			publishedAt: null,
			extra: { publishAt: { from: "at" } },
		});
		expect(entryOf(deps, "1").status).toBe("scheduled");
		const job = await run(deps, [{ id: "1", title: "A2", date: "2024-03-01T09:30:00Z" }], {
			publish: false,
		});
		const [row] = await rowsOf(deps, job.id);
		expect(row).toMatchObject({
			status: "updated",
			warnings: [
				{
					field: "publishedAt",
					code: "published_date_scheduled",
					message: "The entry is scheduled, so its date was left as it is",
				},
			],
		});
		expect(row?.changes?.map((c) => c.field)).toEqual(["slug", "title"]);
		expect(entryOf(deps, "1")).toMatchObject({ status: "scheduled", publishedAt: null });
		expect(entryOf(deps, "1").data.title).toBe("A2");
	});

	it("warns once when dates name no timezone, and not with tz UTC (D17)", async () => {
		const { deps } = makeDeps();
		const rows = [
			{ id: "1", title: "A", date: "2024-03-01T09:30:00" },
			{ id: "2", title: "B", date: "2024-03-02" },
		];
		const zoneless = await run(deps, rows, { publishedAt: { from: "date" } });
		expect(zoneless.warnings).toEqual([NO_TIMEZONE]);
		const dry = await run(deps, rows, { publishedAt: { from: "date" }, dryRun: true });
		expect(dry.warnings).toEqual([NO_TIMEZONE]);
		const utc = await run(deps, rows, { publishedAt: { from: "date", tz: "UTC" } });
		expect(utc.warnings ?? []).toEqual([]);
		const zoned = await run(deps, [{ id: "3", title: "C", date: "2024-03-01T09:30:00Z" }], {
			publishedAt: { from: "date" },
		});
		expect(zoned.warnings ?? []).toEqual([]);
	});

	it("shows the change in a dry run and writes nothing", async () => {
		const { deps } = makeDeps();
		const job = await run(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }], {
			dryRun: true,
		});
		expect((await rowsOf(deps, job.id))[0]).toMatchObject({
			status: "planned",
			action: "create",
			changes: [
				{ field: "slug", before: null, after: "a" },
				{ field: "publishedAt", before: null, after: "2024-03-01T09:30:00.000Z" },
				{ field: "title", before: null, after: "A" },
			],
		});
		expect(deps.content.entries.size).toBe(0);
	});
});

describe("the record rules (section 11.4)", () => {
	it("leaves the date of an update out of updateFields, and dates a new entry", async () => {
		const { deps } = makeDeps();
		await run(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }]);
		const rules = { extra: { rules: { updateFields: ["title"] } } };
		const job = await run(
			deps,
			[
				{ id: "1", title: "A2", date: "2023-01-01T00:00:00Z" },
				{ id: "2", title: "B", date: "2023-01-01T00:00:00Z" },
			],
			rules,
		);
		const [updated, created] = await rowsOf(deps, job.id);
		expect(updated?.changes?.map((c) => c.field)).toEqual(["title"]);
		expect(entryOf(deps, "1").publishedAt).toBe("2024-03-01T09:30:00.000Z");
		expect(created).toMatchObject({ status: "created" });
		expect(entryOf(deps, "2").publishedAt).toBe("2023-01-01T00:00:00.000Z");
		const listed = await run(deps, [{ id: "1", title: "A2", date: "2023-01-01T00:00:00Z" }], {
			extra: { rules: { updateFields: ["publishedAt"] } },
		});
		expect((await rowsOf(deps, listed.id))[0]?.changes?.map((c) => c.field)).toEqual([
			"publishedAt",
		]);
	});

	it("keeps an editor's date under protectEdited, with field_edited", async () => {
		const { deps } = makeDeps();
		const protect = { extra: { rules: { protectEdited: true } } };
		await run(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }], protect);
		const link = (await deps.links.get("posts:en:1")) as LinkRow;
		expect(Object.keys(link.fields ?? {})).toContain("publishedAt");
		await editDate(deps, "1", "2022-02-02T00:00:00.000Z");
		const job = await run(deps, [{ id: "1", title: "A2", date: "2024-03-01T09:30:00Z" }], protect);
		const [row] = await rowsOf(deps, job.id);
		expect(row?.warnings).toContainEqual(
			expect.objectContaining({ field: "publishedAt", code: "field_edited" }),
		);
		expect(row?.changes?.map((c) => c.field)).toEqual(["slug", "title"]);
		expect(entryOf(deps, "1").publishedAt).toBe("2022-02-02T00:00:00.000Z");
	});
});

describe("rolling back the date (section 11.5)", () => {
	it("restores an updated date, and the rollback dry run names the change", async () => {
		const { deps } = makeDeps();
		await run(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }]);
		const job = await run(deps, [{ id: "1", title: "A", date: "2023-01-01T00:00:00Z" }]);
		const [journal] = (await deps.journal.query({ where: { jobId: job.id }, limit: 10 })).items.map(
			(i) => i.data as JournalEntry,
		);
		expect(journal?.before?.publishedAt).toBe("2024-03-01T09:30:00.000Z");
		const dry = await rollBack(deps, job.id, true);
		expect((await rowsOf(deps, dry.id))[0]?.changes).toContainEqual({
			field: "publishedAt",
			before: "2023-01-01T00:00:00.000Z",
			after: "2024-03-01T09:30:00.000Z",
		});
		const done = await rollBack(deps, job.id);
		expect(done.counters).toMatchObject({ failed: 0, conflict: 0 });
		expect(entryOf(deps, "1")).toMatchObject({
			status: "published",
			publishedAt: "2024-03-01T09:30:00.000Z",
		});
	});

	it("ends a first publish unpublished with no date", async () => {
		const { deps } = makeDeps();
		await run(deps, [{ id: "1", title: "A" }], { publish: false, publishedAt: null });
		expect(entryOf(deps, "1")).toMatchObject({ status: "draft", publishedAt: null });
		const job = await run(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }]);
		expect(entryOf(deps, "1")).toMatchObject({
			status: "published",
			publishedAt: "2024-03-01T09:30:00.000Z",
		});
		const done = await rollBack(deps, job.id);
		expect(done.counters).toMatchObject({ failed: 0, conflict: 0 });
		expect(entryOf(deps, "1")).toMatchObject({ status: "draft", publishedAt: null });
	});

	it("deletes an entry the job created, its date with it", async () => {
		const { deps } = makeDeps();
		const job = await run(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }]);
		await rollBack(deps, job.id);
		expect([...deps.content.entries.values()].filter((e) => !e.trashed)).toEqual([]);
	});
});

describe("counting and modes (review M4)", () => {
	it("warns of zoneless dates read on scheduled, future-failed and otherwise failing records (section 11.1)", async () => {
		const zoneless = { publishedAt: { from: "date" } };
		for (const [name, rows, extra] of [
			[
				"scheduled by publishAt",
				[{ id: "1", title: "A", date: "2026-12-24T10:00:00", at: "2026-12-24T10:00:00Z" }],
				{ publishAt: { from: "at" } },
			],
			["in the future", [{ id: "1", title: "A", date: "2026-12-24T10:00:00" }], {}],
			["failing its slug", [{ id: "1", title: "", date: "2024-03-01T09:30:00" }], {}],
		] as const) {
			const { deps } = makeDeps();
			const job = await run(deps, [...rows], { ...zoneless, extra: { ...extra } });
			expect(job.warnings, name).toEqual([NO_TIMEZONE]);
		}
	});

	it("marks a zoneless date that was parsed and then failed the floor or the future rule (section 11.1)", async () => {
		const now = Date.parse("2026-11-30T12:00:00.000Z");
		expect(readPublishedAt("2027-01-01T00:00:00", {}, "UTC", now)).toMatchObject({
			ok: false,
			code: "published_in_future",
			noTimezone: true,
		});
		expect(readPublishedAt("0999-12-31T00:00:00", {}, "UTC", now)).toMatchObject({
			ok: false,
			code: "invalid_date",
			noTimezone: true,
		});
		// Text that can't be read was never parsed as a date; a named zone is no mark.
		expect(readPublishedAt("not a date", {}, "UTC", now)).not.toHaveProperty("noTimezone");
		expect(readPublishedAt("2027-01-01T00:00:00Z", {}, "UTC", now)).toMatchObject({
			ok: false,
			noTimezone: false,
		});
		expect(readPublishedAt("2027-01-01T00:00:00", { tz: "UTC" }, "UTC", now)).toMatchObject({
			ok: false,
			noTimezone: false,
		});
	});

	it("warns once when zoneless dates fail the future rule or the year floor", async () => {
		for (const [code, dates] of [
			["published_in_future", ["2026-12-24T10:00:00", "2027-01-01"]],
			["invalid_date", ["0999-12-31T00:00:00", "0500-01-01"]],
		] as const) {
			const { deps } = makeDeps();
			const job = await run(
				deps,
				dates.map((date, i) => ({ id: String(i + 1), title: `T${i}`, date })),
				{ publishedAt: { from: "date" } },
			);
			expect(job.counters, code).toMatchObject({ failed: 2, created: 0 });
			for (const row of await rowsOf(deps, job.id)) {
				expect(row.errors, code).toEqual([expect.objectContaining({ field: "publishedAt", code })]);
			}
			expect(job.warnings, code).toEqual([NO_TIMEZONE]);
		}
	});

	it("dates only new entries in mode create, and only existing ones in mode update", async () => {
		const { deps } = makeDeps();
		await run(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }]);
		const create = await run(
			deps,
			[
				{ id: "1", title: "A", date: "2023-01-01T00:00:00Z" },
				{ id: "2", title: "B", date: "2023-01-01T00:00:00Z" },
			],
			{ extra: { rules: { mode: "create" } } },
		);
		expect(create.counters).toMatchObject({ created: 1, unchanged: 1 });
		expect(entryOf(deps, "1").publishedAt).toBe("2024-03-01T09:30:00.000Z");
		expect(entryOf(deps, "2").publishedAt).toBe("2023-01-01T00:00:00.000Z");
		const update = await run(
			deps,
			[
				{ id: "1", title: "A", date: "2022-01-01T00:00:00Z" },
				{ id: "3", title: "C", date: "2022-01-01T00:00:00Z" },
			],
			{ extra: { rules: { mode: "update" } } },
		);
		expect(update.counters).toMatchObject({ updated: 1, unchanged: 1, created: 0 });
		expect(entryOf(deps, "1").publishedAt).toBe("2022-01-01T00:00:00.000Z");
		expect(() => entryOf(deps, "3")).toThrow("No entry for 3");
	});
});

describe("rolling back a date EmDash stamped (section 11.5, review I1)", () => {
	/** An undated draft, made by a run whose template doesn't map publishedAt. */
	async function undatedDraft(deps: Deps) {
		await run(deps, [{ id: "1", title: "A" }], { publish: false, publishedAt: null });
		expect(entryOf(deps, "1")).toMatchObject({ status: "draft", publishedAt: null });
	}

	async function expectUndatedDraftAfterRollback(deps: Deps, job: Job) {
		const done = await rollBack(deps, job.id);
		expect(done.counters).toMatchObject({ failed: 0, conflict: 0 });
		expect(entryOf(deps, "1")).toMatchObject({ status: "draft", publishedAt: null });
	}

	it("restores no date after a publish with an empty value stamped the publish time", async () => {
		const { deps } = makeDeps();
		await undatedDraft(deps);
		const job = await run(deps, [{ id: "1", title: "A2" }]);
		expect(entryOf(deps, "1")).toMatchObject({
			status: "published",
			publishedAt: new Date(T0).toISOString(),
		});
		const dry = await rollBack(deps, job.id, true);
		expect((await rowsOf(deps, dry.id))[0]?.changes).toContainEqual({
			field: "publishedAt",
			before: new Date(T0).toISOString(),
			after: null,
		});
		await expectUndatedDraftAfterRollback(deps, job);
	});

	it("restores no date after a publish whose updateFields left the date out", async () => {
		const { deps } = makeDeps();
		await undatedDraft(deps);
		const job = await run(deps, [{ id: "1", title: "A2", date: "2024-03-01T09:30:00Z" }], {
			extra: { rules: { updateFields: ["title"] } },
		});
		expect(entryOf(deps, "1").publishedAt).toBe(new Date(T0).toISOString());
		await expectUndatedDraftAfterRollback(deps, job);
	});

	it("restores no date after the scheduler stamped the scheduled time (D15)", async () => {
		const { deps, clock } = makeDeps();
		await undatedDraft(deps);
		const at = "2026-10-07T12:00:00.000Z";
		const job = await run(deps, [{ id: "1", title: "A2", date: at, at }], {
			extra: { publishAt: { from: "at", tz: "UTC" } },
		});
		expect(entryOf(deps, "1")).toMatchObject({ status: "scheduled", scheduledAt: at });
		clock.t = Date.parse(at) + 1000;
		deps.content.runScheduled();
		expect(entryOf(deps, "1")).toMatchObject({ status: "published", publishedAt: at });
		await expectUndatedDraftAfterRollback(deps, job);
	});

	it("restores no date after publishing its own unchanged draft", async () => {
		const { deps } = makeDeps();
		await run(deps, [{ id: "1", title: "A" }], { publish: false });
		expect(entryOf(deps, "1")).toMatchObject({ status: "draft", publishedAt: null });
		const job = await run(deps, [{ id: "1", title: "A" }]);
		expect((await rowsOf(deps, job.id))[0]).toMatchObject({ status: "updated" });
		expect(entryOf(deps, "1").publishedAt).toBe(new Date(T0).toISOString());
		await expectUndatedDraftAfterRollback(deps, job);
	});

	it("leaves the date alone when the template doesn't map publishedAt", async () => {
		const { deps } = makeDeps();
		await undatedDraft(deps);
		const job = await run(deps, [{ id: "1", title: "A2" }], { publishedAt: null });
		const page = await deps.journal.query({ where: { jobId: job.id }, limit: 10 });
		const before = (page.items[0]?.data as JournalEntry | undefined)?.before;
		expect(before).toBeDefined();
		expect(before).not.toHaveProperty("publishedAt");
	});
});

describe("crash repair with the date (section 11.6)", () => {
	it("adopts a draft create that carried the date and stopped before its row save", async () => {
		const { deps } = makeDeps();
		const job = await start(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }], {
			publish: false,
		});
		deps.content.afterWrite = () => {
			throw new Error("stop");
		};
		await expect(runBatch(deps, job.id, "w1")).rejects.toThrow("stop");
		deps.content.afterWrite = () => {};
		const stored = (await deps.jobs.get(job.id)) as Job;
		await deps.jobs.put(job.id, { ...stored, lease: null });
		const done = await runToEnd(deps, job.id);
		expect(done.counters).toMatchObject({ created: 1, failed: 0, conflict: 0 });
		expect(deps.content.entries.size).toBe(1);
		const e = entryOf(deps, "1");
		expect(e.publishedAt).toBe("2024-03-01T09:30:00.000Z");
		expect(deps.content.datedCalls).toEqual([
			{ call: "create", id: e.id, publishedAt: "2024-03-01T09:30:00.000Z" },
		]);
	});

	it("adopts a publish that carried the date and stopped before its link save", async () => {
		const { deps } = makeDeps();
		const job = await start(deps, [{ id: "1", title: "A", date: "2024-03-01T09:30:00Z" }]);
		const put = deps.links.put.bind(deps.links);
		let armed = false;
		deps.content.beforePublish = () => {
			armed = true;
		};
		deps.links.put = async (k: string, v: LinkRow) => {
			if (armed) {
				armed = false;
				throw new Error("stop");
			}
			return put(k, v);
		};
		await expect(runBatch(deps, job.id, "w1")).rejects.toThrow("stop");
		deps.links.put = put;
		deps.content.beforePublish = () => {};
		const stored = (await deps.jobs.get(job.id)) as Job;
		await deps.jobs.put(job.id, { ...stored, lease: null });
		const done = await runToEnd(deps, job.id);
		expect(done.counters).toMatchObject({ created: 1, failed: 0, conflict: 0 });
		const e = entryOf(deps, "1");
		expect(e).toMatchObject({ status: "published", publishedAt: "2024-03-01T09:30:00.000Z" });
		expect(deps.content.datedCalls.filter((c) => c.call === "publish")).toHaveLength(1);
		const link = (await deps.links.get("posts:en:1")) as LinkRow;
		expect(link.writtenRev).toBe(deps.content.revOf(e.id));
	});
});
