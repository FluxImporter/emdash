/**
 * The cases of docs/shared/fixtures/children-cases.json (template-format.md §13.7, Task 41), run
 * on the engine with the unit tests' fakes. `scripts/shared-fixtures.mjs` bundles this module and
 * writes what `childrenCases()` returns. Every result leaves out entry IDs, job IDs and times, so
 * a second run gives the same file and WordPress Task 34 can compare its own results.
 */
import { runBatch } from "../../src/engine/batch.js";
import { readChildren } from "../../src/engine/children.js";
import { createJob, JobError, transitionJob } from "../../src/engine/jobs.js";
import { ContentWriteError } from "../../src/engine/ports.js";
import { createRollback } from "../../src/engine/rollback.js";
import { templateShapeProblems } from "../../src/engine/shape.js";
import {
	compileTemplate,
	recordKeyOf,
	type SchemaField,
	type Template,
	templateSchema,
} from "../../src/engine/template.js";
import type { Job, RecordRow } from "../../src/engine/types.js";
import { makeDeps } from "../unit/fakes.js";

type Deps = ReturnType<typeof makeDeps>["deps"];
type Json = Record<string, unknown>;

const parentField = (slug: string): SchemaField => ({
	slug,
	type: "reference",
	storageless: true,
	relationSide: "parent",
	targetCollection: "courses",
});

const SCHEMAS: Record<string, SchemaField[]> = {
	courses: [
		{ slug: "title", type: "string" },
		{ slug: "summary", type: "string" },
	],
	sessions: [
		{ slug: "title", type: "string" },
		{ slug: "starts_at", type: "datetime" },
		{ slug: "seats", type: "number" },
		parentField("course"),
	],
	tutors: [{ slug: "name", type: "string" }, parentField("course")],
};

const SESSIONS = {
	from: "sessions",
	collection: "sessions",
	key: { expr: "$parent.id & '-' & id" },
	fields: {
		title: { type: "text", expr: "$parent.title & ', ' & starts" },
		starts_at: { type: "date", from: "starts" },
		seats: { type: "number", from: "seats" },
	},
	parent: "course",
};

const TUTORS = {
	from: "tutors",
	collection: "tutors",
	key: { from: "id" },
	fields: { name: { type: "text", from: "name" } },
	parent: "course",
};

/** The base template: courses from `courses`, with the sessions map (and tutors with `tutors`). */
function template(opts: { sessions?: Json; tutors?: boolean | Json; rules?: Json } = {}): Json {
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
			sessions: { ...SESSIONS, ...opts.sessions },
			...(opts.tutors
				? { tutors: { ...TUTORS, ...(opts.tutors === true ? {} : opts.tutors) } }
				: {}),
		},
		...(opts.rules === undefined ? {} : { rules: opts.rules }),
	};
}

const session = (id: string, seats = 12) => ({ id, starts: "2027-01-01T09:00:00Z", seats });
const sessions = (n: number) => Array.from({ length: n }, (_, i) => session(String(i + 1)));
const tutor = (id: string) => ({ id, name: `Tutor ${id}` });
const course = (id: string, extra: Json = {}) => ({
	id,
	title: `Course ${id}`,
	summary: `About ${id}`,
	...extra,
});

// ---------------------------------------------------------------------------------------------
// Reading the array (§13.1): what `readChildren` finds, without a job.
// ---------------------------------------------------------------------------------------------

function compiled(t: Json) {
	const parsed = templateSchema.parse(t) as Template;
	const result = compileTemplate(parsed);
	if (!result.ok) throw new Error(result.problems.join("; "));
	return result.compiled;
}

/** What a parent record's children read as: per map, a count or null (says nothing), or the error. */
async function readCase(t: Json, record: Json) {
	const read = await readChildren(compiled(t), record);
	if (!read.ok) return { ok: false, error: read.error };
	return {
		ok: true,
		maps: Object.fromEntries(read.lists.map((l) => [l.map.name, l.items?.length ?? null])),
		total: read.items.length,
	};
}

const OPEN_FILTER = "$exists(sessions) ? [sessions[status = 'open']] : sessions";

async function arrayCases() {
	const byPath = template();
	const byFilter = template({ sessions: { from: undefined, expr: OPEN_FILTER } });
	const nothing = template({ sessions: { from: undefined, expr: "sessions[status = 'none']" } });
	const open = (status: string, id: string) => ({ ...session(id), status });
	const cases: { name: string; template: Json; record: Json; generate?: Json }[] = [
		{ name: "a list", template: byPath, record: course("C-101", { sessions: sessions(2) }) },
		{ name: "an object", template: byPath, record: course("C-101", { sessions: session("1") }) },
		{ name: "a missing path", template: byPath, record: course("C-101") },
		{ name: "null", template: byPath, record: course("C-101", { sessions: null }) },
		{ name: "[]", template: byPath, record: course("C-101", { sessions: [] }) },
		{
			name: "an expression that gives nothing",
			template: nothing,
			record: course("C-101", { sessions: [open("open", "1")] }),
		},
		{ name: "the filter recipe: missing", template: byFilter, record: course("C-101") },
		{
			name: "the filter recipe: null",
			template: byFilter,
			record: course("C-101", { sessions: null }),
		},
		{
			name: "the filter recipe: none open",
			template: byFilter,
			record: course("C-101", { sessions: [open("full", "1"), open("full", "2")] }),
		},
		{
			name: "the filter recipe: one open",
			template: byFilter,
			record: course("C-101", { sessions: [open("open", "1"), open("full", "2")] }),
		},
		{
			name: "the filter recipe: two open",
			template: byFilter,
			record: course("C-101", { sessions: [open("open", "1"), open("open", "2")] }),
		},
		{
			name: "invalid_children: text",
			template: byPath,
			record: course("C-101", { sessions: "Monday" }),
		},
		{
			name: "invalid_children: a number",
			template: byPath,
			record: course("C-101", { sessions: 3 }),
		},
		{
			name: "invalid_children: a list with a non-object item",
			template: byPath,
			record: course("C-101", { sessions: [session("1"), "x"] }),
		},
		...[400, 401].map((tutors) => ({
			name:
				tutors === 400
					? "1,000 children across two maps"
					: "1,001 children across two maps (too_many_children)",
			template: template({ tutors: true }),
			record: course("C-101", {
				sessions: sessions(600),
				tutors: Array.from({ length: tutors }, (_, i) => tutor(`T${i + 1}`)),
			}),
			// The record as the fixture shows it: item n (from 1) of each list.
			generate: {
				record: course("C-101"),
				sessions: { count: 600, item: { id: "<n>", starts: "2027-01-01T09:00:00Z", seats: 12 } },
				tutors: { count: tutors, item: { id: "T<n>", name: "Tutor T<n>" } },
			},
		})),
	];
	const out = [];
	for (const { generate, record, ...c } of cases) {
		const result = await readCase(c.template, record);
		out.push({ ...c, ...(generate === undefined ? { record } : { generate }), result });
	}
	return out;
}

// ---------------------------------------------------------------------------------------------
// Keys and template problems (§13.1, §13.6).
// ---------------------------------------------------------------------------------------------

async function keyCases() {
	const c = compiled(template());
	const map = c.children[0];
	if (map === undefined) throw new Error("no child map");
	const parent = course("C-101", { sessions: [session("1")] });
	return [
		{
			name: "a key built with $parent",
			key: SESSIONS.key,
			parent,
			item: session("1"),
			result: await recordKeyOf(map.compiled, session("1"), { parent }),
		},
	];
}

function problemsOf(t: Json): string[] {
	const shape = templateShapeProblems(t);
	return "problems" in shape ? shape.problems : [...shape.fit, ...shape.expressions];
}

function problemCases() {
	const cases: { name: string; template: Json }[] = [
		{
			name: "$parent outside a child map",
			template: { ...template(), key: { expr: "$parent.id" } },
		},
		{
			name: "children with a CSV source",
			template: { ...template(), source: { format: "csv" } },
		},
		{
			name: "more than 2 maps",
			template: {
				...template(),
				children: {
					a: TUTORS,
					b: { ...TUTORS, collection: "b" },
					c: { ...TUTORS, collection: "c" },
				},
			},
		},
		{ name: "a map name outside the rule", template: { ...template(), children: { Bad: TUTORS } } },
		{
			name: "both from and expr",
			template: { ...template(), children: { t: { ...TUTORS, expr: "tutors" } } },
		},
		{
			name: "another key",
			template: { ...template(), children: { t: { ...TUTORS, rules: {} } } },
		},
		{
			name: "the template's collection and locale",
			template: { ...template(), children: { t: { ...TUTORS, collection: "courses" } } },
		},
		{
			name: "two maps with one collection and locale",
			template: {
				...template(),
				children: { t: TUTORS, u: { ...TUTORS, from: "teachers" } },
			},
		},
		{
			name: "parent also mapped in fields",
			template: {
				...template(),
				children: {
					t: { ...TUTORS, fields: { ...TUTORS.fields, course: { type: "text", from: "c" } } },
				},
			},
		},
		{
			name: "missing outside the list",
			template: { ...template(), children: { t: { ...TUTORS, missing: "delete" } } },
		},
		{
			name: "maxPercent without missing unpublish or trash",
			template: { ...template(), children: { t: { ...TUTORS, maxPercent: 50 } } },
		},
	];
	return cases.map((c) => ({ ...c, problems: problemsOf(c.template) }));
}

/** Job creation's check of the parent field (§13.2), against another collection. */
async function parentFieldCase() {
	const { deps } = makeDeps();
	deps.source.add("u1", JSON.stringify({ courses: [] }));
	const fields = (SCHEMAS.sessions ?? []).map((f) =>
		f.slug === "course" ? { ...f, targetCollection: "people" } : f,
	);
	const err = await createJob(deps, {
		uploadId: "u1",
		template: template(),
		schemaFields: SCHEMAS.courses ?? [],
		childSchemas: { sessions: { fields, links: { targets: { people: [] } } } },
	}).catch((e: unknown) => e);
	return {
		name: "a parent field that links to another collection",
		sessionsFields: fields,
		problems: err instanceof JobError ? err.details : [],
	};
}

// ---------------------------------------------------------------------------------------------
// Runs (§13.3-13.5): each a list of steps on one site, with the last step's rows and counters.
// ---------------------------------------------------------------------------------------------

type Step =
	| {
			run: Json[];
			template?: Json;
			options?: { dryRun?: boolean; batchSize?: number; onlyKey?: string; missing?: Json };
			/** Stop after this many batches (a resume case); absent runs to the end. */
			batches?: number;
	  }
	| { retry: true }
	| { lock: { collection: string; key: string } }
	| { refuse: { seats: number } | null }
	/** A `content:beforeDelete` plugin refuses to trash the entry of that collection and key. */
	| { block: { collection: string; key: string } }
	/** An editor saves and publishes the entry of that collection and key with these field values. */
	| { edit: { collection: string; key: string; data: Json } }
	| { rollback: true };

type RunCase = { name: string; template: Json; steps: Step[] };

/** A row as the fixture shows it: no IDs, revisions or times. */
function shown(row: RecordRow): Json {
	return {
		key: row.sourceKey,
		status: row.status,
		...(row.action === undefined ? {} : { action: row.action }),
		...(row.childMap === undefined ? {} : { map: row.childMap }),
		...(row.parentKey === undefined ? {} : { parent: row.parentKey }),
		...(row.changes?.length ? { changes: row.changes } : {}),
		...(row.errors?.length ? { errors: row.errors } : {}),
		...(row.warnings?.length ? { warnings: row.warnings } : {}),
	};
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

async function drive(deps: Deps, id: string, batches = Number.POSITIVE_INFINITY): Promise<Job> {
	let job: Job | null = null;
	for (let i = 0; i < Math.min(batches, 10_000); i++) {
		job = await runBatch(deps, id, "driver");
		if (job.status !== "running") return job;
	}
	if (job === null) throw new Error("no batch ran");
	return job;
}

/** Each entry's status in the site, by collection and key, for the last step's result. */
async function site(deps: Deps): Promise<Json> {
	const out: Record<string, Record<string, string>> = {};
	for (const e of deps.content.entries.values()) {
		const link = [...(await deps.links.query({ where: { entryId: e.id }, limit: 10 })).items][0];
		const key = link?.data.sourceKey ?? e.id;
		out[e.collection] ??= {};
		(out[e.collection] as Record<string, string>)[key] = e.trashed ? "trashed" : e.status;
	}
	return Object.fromEntries(
		Object.entries(out)
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([c, keys]) => [c, Object.fromEntries(Object.entries(keys).sort())]),
	);
}

async function runCase(c: RunCase) {
	const { deps } = makeDeps();
	let refused: number | null = null;
	deps.content.failWrite = (data) =>
		refused !== null && data.seats === refused
			? new ContentWriteError("emdash_validation", "The site refused the entry")
			: null;
	let job: Job | null = null;
	let uploads = 0;
	for (const step of c.steps) {
		if ("run" in step) {
			const upload = `u${++uploads}`;
			deps.source.add(upload, JSON.stringify({ courses: step.run }));
			const created = await createJob(deps, {
				uploadId: upload,
				template: step.template ?? c.template,
				schemaFields: SCHEMAS.courses ?? [],
				childSchemas: {
					sessions: {
						fields: SCHEMAS.sessions ?? [],
						links: { targets: { courses: SCHEMAS.courses ?? [] } },
					},
					tutors: {
						fields: SCHEMAS.tutors ?? [],
						links: { targets: { courses: SCHEMAS.courses ?? [] } },
					},
				},
				...(step.options?.dryRun ? { dryRun: true } : {}),
				...(step.options?.batchSize ? { batchSize: step.options.batchSize } : {}),
				...(step.options?.onlyKey ? { onlyKey: step.options.onlyKey } : {}),
				...(step.options?.missing
					? { missing: step.options.missing as { maxPercent: number } }
					: {}),
			});
			job = await drive(deps, created.id, step.batches);
		} else if ("retry" in step) {
			if (job === null) throw new Error("retry before a run");
			await transitionJob(deps, job.id, "retry");
			job = await drive(deps, job.id);
		} else if ("lock" in step) {
			const link = await deps.links.get(`${step.lock.collection}:en:${step.lock.key}`);
			if (link !== null) deps.content.locked.add(link.entryId);
		} else if ("refuse" in step) {
			refused = step.refuse?.seats ?? null;
		} else if ("block" in step) {
			const link = await deps.links.get(`${step.block.collection}:en:${step.block.key}`);
			const blocked = link?.entryId;
			deps.content.blockDelete = (id) => (id === blocked ? "The course has enrolments" : null);
		} else if ("edit" in step) {
			const link = await deps.links.get(`${step.edit.collection}:en:${step.edit.key}`);
			if (link === null) throw new Error(`no entry to edit: ${step.edit.key}`);
			const id = link.entryId;
			const saved = await deps.content.update({
				id,
				rev: deps.content.revOf(id),
				data: step.edit.data,
			});
			if (!saved.ok) throw new Error(`the edit was refused: ${saved.reason}`);
			const published = await deps.content.publish({ id, rev: deps.content.revOf(id) });
			if (!published.ok) throw new Error(`the edit's publish was refused: ${published.reason}`);
		}
	}
	if (job === null) throw new Error("no run");
	const rows = await rowsOf(deps, job.id);
	return {
		...c,
		result: {
			status: job.status,
			rows: rows.map(shown),
			counters: job.counters,
			warnings: job.warnings ?? [],
			...(job.childCursor === undefined ? {} : { childCursor: job.childCursor }),
			...(job.childMissing?.refused ? { refused: job.childMissing.refused } : {}),
			site: await site(deps),
		},
	};
}

/** A rollback of the last run, its rows and the site after it (§13.5). */
async function rollbackCase(c: RunCase) {
	const { deps } = makeDeps();
	let last: Job | null = null;
	let uploads = 0;
	for (const step of c.steps) {
		if (!("run" in step)) continue;
		const upload = `u${++uploads}`;
		deps.source.add(upload, JSON.stringify({ courses: step.run }));
		const created = await createJob(deps, {
			uploadId: upload,
			template: step.template ?? c.template,
			schemaFields: SCHEMAS.courses ?? [],
			childSchemas: {
				sessions: {
					fields: SCHEMAS.sessions ?? [],
					links: { targets: { courses: SCHEMAS.courses ?? [] } },
				},
			},
		});
		last = await drive(deps, created.id);
	}
	if (last === null) throw new Error("no run");
	const { rollback } = await createRollback(deps, { id: last.id });
	const done = await drive(deps, rollback.id);
	const rows = await rowsOf(deps, done.id);
	return {
		...c,
		result: { status: done.status, rows: rows.map(shown), site: await site(deps) },
	};
}

const C101 = course("C-101", { sessions: sessions(2) });
const C102 = course("C-102", { sessions: [session("1")] });
const byId = { key: { from: "id" } };
const owned = (action: string) => ({ owner: "courses", missing: { action, maxPercent: 100 } });

function runCases(): RunCase[] {
	const cases: RunCase[] = [
		{
			name: "rows across two maps, children after their parent",
			template: template({ tutors: true }),
			steps: [
				{
					run: [
						course("C-101", { sessions: sessions(2), tutors: [tutor("T1")] }),
						course("C-102", { sessions: [session("1")], tutors: [tutor("T2")] }),
					],
				},
			],
		},
		{
			name: "a changed child updates only that child; unchanged children count nowhere",
			template: template(),
			steps: [
				{ run: [course("C-101", { sessions: sessions(3) })] },
				{
					run: [course("C-101", { sessions: [session("1"), session("2", 8), session("3")] })],
				},
			],
		},
		{
			name: "a failed child fails only its row",
			template: template(),
			steps: [
				{ refuse: { seats: 99 } },
				{ run: [course("C-101", { sessions: [session("1"), session("2", 99)] })] },
			],
		},
		{
			name: "a retry re-writes only the failed child",
			template: template(),
			steps: [
				{ refuse: { seats: 99 } },
				{ run: [course("C-101", { sessions: [session("1"), session("2", 99)] })] },
				{ refuse: null },
				{ retry: true },
			],
		},
		{
			name: "a locked child",
			template: template(),
			steps: [
				{ run: [C101] },
				{ lock: { collection: "sessions", key: "C-101-1" } },
				{ run: [course("C-101", { sessions: [session("1", 5), session("2")] })] },
			],
		},
		{
			name: "a key repeated within one parent and across parents",
			template: template({ sessions: byId }),
			steps: [
				{
					run: [
						course("C-101", { sessions: [session("1"), session("1")] }),
						course("C-102", { sessions: [session("2"), session("1")] }),
					],
				},
			],
		},
		{
			name: "a child moved to another parent across two runs",
			template: template({ sessions: byId }),
			steps: [{ run: [course("C-101", { sessions: [session("1")] })] }, { run: [C102] }],
		},
		...(["leave", "unpublish", "trash"] as const).map((missing) => ({
			name: `a child that leaves the feed, missing ${missing}`,
			template: template({ sessions: missing === "leave" ? {} : { missing } }),
			steps: [
				{ run: [course("C-101", { sessions: sessions(4) }), C102] },
				{ run: [course("C-101", { sessions: sessions(3) })] },
			],
		})),
		{
			name: "the empty-map skip",
			template: template({ sessions: { missing: "trash", maxPercent: 100 } }),
			steps: [{ run: [C101] }, { run: [course("C-101", { sessions: [] })] }],
		},
		{
			name: "the threshold at maxPercent (1 of 4, 25%)",
			template: template({ sessions: { missing: "trash" } }),
			steps: [
				{ run: [course("C-101", { sessions: sessions(4) })] },
				{ run: [course("C-101", { sessions: sessions(3) })] },
			],
		},
		{
			name: "the threshold past maxPercent (2 of 3, 67%)",
			template: template({ sessions: { missing: "trash" } }),
			steps: [
				{ run: [course("C-101", { sessions: sessions(3) })] },
				{ run: [course("C-101", { sessions: sessions(1) })] },
			],
		},
		{
			name: "a keyless child leaves its parent's children",
			template: template({ sessions: { missing: "trash", maxPercent: 100, ...byId } }),
			steps: [
				{ run: [course("C-101", { sessions: [{ id: "1" }, { id: "2" }] })] },
				{ run: [course("C-101", { sessions: [{ id: "1" }, { seats: 3 }] })] },
			],
		},
		{
			name: "an onlyKey run removes that parent's departed children",
			template: template({ sessions: { missing: "trash", maxPercent: 100 } }),
			steps: [
				{ run: [C101, C102] },
				{
					run: [course("C-101", { sessions: [session("1")] }), C102],
					options: { onlyKey: "C-101" },
				},
			],
		},
		...(["unpublish", "trash"] as const).flatMap((parent) =>
			(["leave", "unpublish", "trash"] as const).map((missing) => ({
				name: `the cascade: parent ${parent}, map ${missing}`,
				template: template({
					sessions: missing === "leave" ? {} : { missing },
					rules: owned(parent),
				}),
				steps: [{ run: [C101, C102] }, { run: [C102] }],
			})),
		),
		{
			name: "the parent's filter selects parent records only, not child items",
			template: {
				...template({ sessions: { missing: "trash", maxPercent: 100 } }),
				source: { format: "json", records: "courses", filter: "status = 'open'" },
			},
			steps: [
				{
					run: [
						{ ...C101, status: "open" },
						{ ...C102, status: "full" },
					],
				},
				{
					run: [
						{ ...C101, status: "open" },
						{ ...C102, status: "full" },
					],
				},
			],
		},
		{
			name: "the cascade: a plugin blocks the parent's trash, so its children are left",
			template: template({ sessions: { missing: "trash" }, rules: owned("trash") }),
			steps: [
				{ run: [C101, C102] },
				{ block: { collection: "courses", key: "C-101" } },
				{ run: [C102] },
			],
		},
		{
			name: "the cascade: a batch stops between the parent and its children, the next finishes them",
			template: template({ sessions: { missing: "trash" }, rules: owned("trash") }),
			steps: [
				{ run: [course("C-101", { sessions: sessions(3) }), C102] },
				{ run: [C102], options: { batchSize: 2 } },
			],
		},
		{
			name: "the cascade leaves a child the feed lists under another parent, whose write failed",
			template: template({ sessions: { ...byId, missing: "trash" }, rules: owned("trash") }),
			steps: [
				{ run: [C101, course("C-102", { sessions: [] })] },
				{ refuse: { seats: 99 } },
				{ run: [course("C-102", { sessions: [session("1", 99)] })] },
			],
		},
		{
			name: "a resume in the middle of a parent's children (after the first batch)",
			template: template(),
			steps: [
				{
					run: [course("C-101", { sessions: sessions(7) }), C102],
					options: { batchSize: 3 },
					batches: 1,
				},
			],
		},
		{
			name: "a resume in the middle of a parent's children (to the end)",
			template: template(),
			steps: [
				{ run: [course("C-101", { sessions: sessions(7) }), C102], options: { batchSize: 3 } },
			],
		},
		{
			name: "a dry run plans children, linked to a parent without an ID",
			template: template(),
			steps: [{ run: [C101], options: { dryRun: true } }],
		},
		// An editor's change and the next run of an unchanged feed (template-format.md §1: `rules`
		// mean the same on both platforms): written over without `protectEdited`, kept with it.
		...[false, true].map((protect) => ({
			name: protect
				? "protectEdited keeps an editor's change to a parent and a child"
				: "the next run writes over an editor's change to a parent and a child",
			template: template(protect ? { rules: { protectEdited: true } } : {}),
			steps: [
				{ run: [C101] },
				{ edit: { collection: "courses", key: "C-101", data: { summary: "Edited" } } },
				{ edit: { collection: "sessions", key: "C-101-1", data: { seats: 30 } } },
				{ run: [C101] },
			],
		})),
	];
	return cases;
}

const ROLLBACKS: RunCase[] = [
	{
		name: "a rollback deletes the children the job created, before their parent",
		template: template(),
		steps: [{ run: [C101] }],
	},
	{
		name: "a rollback restores updated children",
		template: template(),
		steps: [
			{ run: [course("C-101", { sessions: sessions(3) })] },
			{ run: [course("C-101", { sessions: [session("1", 5), session("2"), session("3", 7)] })] },
		],
	},
];

export async function childrenCases(): Promise<Json> {
	const runs = [];
	for (const c of runCases()) runs.push(await runCase(c));
	const rollbacks = [];
	for (const c of ROLLBACKS) rollbacks.push(await rollbackCase(c));
	return {
		schemas: SCHEMAS,
		template: template({ tutors: true }),
		arrays: await arrayCases(),
		keys: await keyCases(),
		templateProblems: problemCases(),
		jobProblems: [await parentFieldCase()],
		runs,
		rollbacks,
	};
}
