/**
 * The top-level `publishedAt` against real EmDash (template-format.md sections 11.3, 11.5, 11.6;
 * D15, D18). The first test pins what the import relies on in EmDash core: a create call that
 * carries `publishedAt` writes it (the runtime passes the whole body to `handleContentCreate`,
 * which no public type declares), so an EmDash release that drops it fails here.
 */
import { beforeAll, describe, expect, inject, it } from "vitest";
import type { Job, RecordRow } from "../../src/engine/types.js";
import { Client } from "./client.js";

const client = new Client(inject("baseUrl"), inject("token"));
const COLLECTION = "it_published_at";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Row = { id: string; title: string; date?: string; at?: string };

const csv = (rows: Row[]) =>
	[
		"id,Handle,Title,Date,At",
		...rows.map((r) =>
			[r.id, `post-${r.id.toLowerCase()}`, r.title, r.date ?? "", r.at ?? ""].join(","),
		),
		"",
	].join("\n");

const template = (extra: Record<string, unknown> = {}) => ({
	version: 1,
	collection: COLLECTION,
	locale: "en",
	key: { from: "id" },
	slug: { from: "Handle" },
	fields: { title: { from: "Title", type: "text" } },
	publishedAt: { from: "Date", tz: "UTC" },
	...extra,
});

async function importCsv(
	rows: Row[],
	opts: { publish?: boolean; extra?: Record<string, unknown> } = {},
): Promise<{ job: Job; rows: RecordRow[] }> {
	const { uploadId } = await client.upload(csv(rows));
	const created = await client.plugin("jobs/create", {
		uploadId,
		template: template(opts.extra),
		dryRun: false,
		...(opts.publish === undefined ? {} : { publish: opts.publish }),
		batchSize: 10,
	});
	const job = await client.runToEnd(created.id);
	return { job, rows: await client.records(job.id) };
}

async function rollBack(id: string): Promise<Job> {
	const created = await client.plugin("jobs/rollback", { id, batchSize: 10 });
	return client.runToEnd(created.id);
}

async function entryId(key: string): Promise<string> {
	const entry = (await client.listAll(COLLECTION)).find((e) => e.data.flux_source_id === key);
	if (!entry) throw new Error(`No entry for ${key}`);
	return entry.id;
}

/** The entry as EmDash's `handleContentGet` reads it (the content API's GET). */
async function stateOf(id: string) {
	const { item, _rev } = await client.api<{
		item: {
			status: string;
			publishedAt?: string | null;
			scheduledAt?: string | null;
			data: Record<string, unknown>;
		};
		_rev: string;
	}>("GET", `/_emdash/api/content/${COLLECTION}/${id}?locale=en`);
	return {
		status: item.status,
		publishedAt: item.publishedAt == null ? null : new Date(item.publishedAt).toISOString(),
		scheduledAt: item.scheduledAt == null ? null : new Date(item.scheduledAt).toISOString(),
		rev: _rev,
	};
}

/** Runs EmDash's scheduled maintenance through the dev site's test route until `id` is live. */
async function sweepUntilPublished(id: string, at: string): Promise<void> {
	const until = Date.parse(at) + 60_000;
	await sleep(Math.max(0, Date.parse(at) - Date.now()));
	for (;;) {
		const res = await fetch(`${client.baseUrl}/test/run-scheduled`, {
			method: "POST",
			headers: { "X-EmDash-Request": "1" },
		});
		if (!res.ok) throw new Error(`run-scheduled answered ${res.status}`);
		const state = await stateOf(id);
		if (state.status === "published" && state.scheduledAt === null) return;
		if (Date.now() > until) throw new Error("The scheduler did not publish the entry");
		await sleep(1_000);
	}
}

/** A time `ms` from now, on a whole second, as EmDash's schedule route takes it. */
const inFuture = (ms: number) => new Date(Math.ceil((Date.now() + ms) / 1000) * 1000).toISOString();

beforeAll(async () => {
	await client.api("POST", "/_emdash/api/schema/collections", {
		slug: COLLECTION,
		label: COLLECTION,
		supports: ["drafts", "revisions"],
	});
	await client.api("POST", `/_emdash/api/schema/collections/${COLLECTION}/fields`, {
		slug: "title",
		label: "Title",
		type: "string",
	});
});

describe("publishedAt against EmDash core (section 11)", () => {
	it("dates a draft on the create call, and a later publish without a date keeps it", async () => {
		const { job } = await importCsv([{ id: "D1", title: "Draft", date: "2019-05-04T03:02:01Z" }], {
			publish: false,
		});
		expect(job.counters).toMatchObject({ created: 1, failed: 0 });
		const id = await entryId("D1");
		// D18: EmDash 1.6 writes `publishedAt` from the create body. A core change that drops it fails
		// here, right after the create, not only once the entry is published.
		const created = await stateOf(id);
		expect(created).toMatchObject({ status: "draft", publishedAt: "2019-05-04T03:02:01.000Z" });
		await client.api("POST", `/_emdash/api/content/${COLLECTION}/${id}/publish?locale=en`, {
			_rev: created.rev,
		});
		expect(await stateOf(id)).toMatchObject({
			status: "published",
			publishedAt: "2019-05-04T03:02:01.000Z",
		});
	});

	it("keeps the imported date when an editor schedules the draft and the scheduler publishes it", async () => {
		await importCsv([{ id: "D2", title: "Scheduled", date: "2018-01-02T03:04:05Z" }], {
			publish: false,
		});
		const id = await entryId("D2");
		const { rev } = await stateOf(id);
		const at = inFuture(4_000);
		await client.api("POST", `/_emdash/api/content/${COLLECTION}/${id}/schedule?locale=en`, {
			scheduledAt: at,
			_rev: rev,
		});
		expect(await stateOf(id)).toMatchObject({ status: "scheduled", scheduledAt: at });
		await sweepUntilPublished(id, at);
		expect(await stateOf(id)).toMatchObject({
			status: "published",
			publishedAt: "2018-01-02T03:04:05.000Z",
		});
	});

	it("dates a published import, re-dates it on a re-run, and a rollback restores the date", async () => {
		const first = await importCsv([{ id: "P1", title: "Post", date: "2020-02-02T02:02:02Z" }]);
		expect(first.job.counters).toMatchObject({ created: 1, failed: 0 });
		const id = await entryId("P1");
		expect(await stateOf(id)).toMatchObject({
			status: "published",
			publishedAt: "2020-02-02T02:02:02.000Z",
		});
		const again = await importCsv([{ id: "P1", title: "Post", date: "2021-03-03T03:03:03Z" }]);
		expect(again.rows[0]).toMatchObject({
			status: "updated",
			changes: [
				{
					field: "publishedAt",
					before: expect.any(String),
					after: "2021-03-03T03:03:03.000Z",
				},
			],
		});
		expect(await stateOf(id)).toMatchObject({
			status: "published",
			publishedAt: "2021-03-03T03:03:03.000Z",
		});
		// The same second in another form is no change.
		const same = await importCsv([{ id: "P1", title: "Post", date: "2021-03-03T05:03:03+02:00" }]);
		expect(same.rows[0]).toMatchObject({ status: "unchanged" });
		const back = await rollBack(again.job.id);
		expect(back.counters).toMatchObject({ failed: 0, conflict: 0 });
		expect(await stateOf(id)).toMatchObject({
			status: "published",
			publishedAt: "2020-02-02T02:02:02.000Z",
		});
	});

	it("rolls a first publish back to a draft without a date", async () => {
		await importCsv([{ id: "P2", title: "Plain draft" }], { publish: false });
		const id = await entryId("P2");
		expect(await stateOf(id)).toMatchObject({ status: "draft", publishedAt: null });
		const published = await importCsv([
			{ id: "P2", title: "Plain draft", date: "2017-07-07T07:07:07Z" },
		]);
		expect(await stateOf(id)).toMatchObject({
			status: "published",
			publishedAt: "2017-07-07T07:07:07.000Z",
		});
		const back = await rollBack(published.job.id);
		expect(back.counters).toMatchObject({ failed: 0, conflict: 0 });
		expect(await stateOf(id)).toMatchObject({ status: "draft", publishedAt: null });
	});

	it("schedules a future publishAt without the date; the scheduler stamps the scheduled time (D15)", async () => {
		// Past the import's 60-second lead (rules.ts SCHEDULE_LEAD_MS), so it schedules.
		const at = inFuture(70_000);
		const { job, rows } = await importCsv([{ id: "S1", title: "Later", date: at, at }], {
			extra: { publishAt: { from: "At", tz: "UTC" } },
		});
		expect(job.counters).toMatchObject({ created: 1, failed: 0 });
		expect(rows[0]?.changes?.map((c) => c.field)).not.toContain("publishedAt");
		const id = await entryId("S1");
		expect(await stateOf(id)).toMatchObject({
			status: "scheduled",
			scheduledAt: at,
			publishedAt: null,
		});
		await sweepUntilPublished(id, at);
		expect(await stateOf(id)).toMatchObject({ status: "published", publishedAt: at });
	});
});
