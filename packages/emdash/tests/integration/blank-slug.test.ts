/**
 * A blank top-level `slug` against real EmDash (template-format.md §1, ruling 12-24): the record
 * writes no slug, so a create leaves EmDash to make one from the title field, and an update keeps
 * the entry's slug. Non-blank text with nothing left after slugify still fails `empty_slug`.
 */
import { beforeAll, describe, expect, inject, it } from "vitest";
import type { Job, RecordRow } from "../../src/engine/types.js";
import { Client } from "./client.js";

const client = new Client(inject("baseUrl"), inject("token"));
const COLLECTION = "it_blank_slug";

type Row = { id: string; handle: string; title: string };

const csv = (rows: Row[]) =>
	["id,Handle,Title", ...rows.map((r) => [r.id, r.handle, r.title].join(",")), ""].join("\n");

async function importCsv(rows: Row[], publish?: boolean): Promise<{ job: Job; rows: RecordRow[] }> {
	const { uploadId } = await client.upload(csv(rows));
	const created = await client.plugin("jobs/create", {
		uploadId,
		template: {
			version: 1,
			collection: COLLECTION,
			locale: "en",
			key: { from: "id" },
			slug: { from: "Handle" },
			fields: { title: { from: "Title", type: "text" } },
		},
		dryRun: false,
		...(publish === undefined ? {} : { publish }),
		batchSize: 10,
	});
	const job = await client.runToEnd(created.id);
	return { job, rows: await client.records(job.id) };
}

async function entryOf(key: string) {
	const entry = (await client.listAll(COLLECTION)).find((e) => e.data.flux_source_id === key);
	if (!entry) throw new Error(`No entry for ${key}`);
	return entry;
}

beforeAll(async () => {
	await client.createCollection(COLLECTION);
	await client.api("POST", `/_emdash/api/schema/collections/${COLLECTION}/fields`, {
		slug: "title",
		label: "Title",
		type: "string",
	});
});

describe("a blank top-level slug (ruling 12-24)", () => {
	it("creates without a slug, so EmDash makes one from the title, as a draft and published", async () => {
		const { job } = await importCsv(
			[
				{ id: "B1", handle: "", title: "Never Slugged Draft" },
				{ id: "B2", handle: "Given Slug", title: "Given" },
			],
			false,
		);
		expect(job.counters).toMatchObject({ created: 2, failed: 0 });
		expect(await entryOf("B1")).toMatchObject({ status: "draft", slug: "never-slugged-draft" });
		expect(await entryOf("B2")).toMatchObject({ status: "draft", slug: "given-slug" });

		const published = await importCsv([{ id: "B3", handle: "   ", title: "Blank Published" }]);
		expect(published.job.counters).toMatchObject({ created: 1, failed: 0 });
		expect(await entryOf("B3")).toMatchObject({ status: "published", slug: "blank-published" });
	});

	it("keeps the entry's slug on an update with a blank value", async () => {
		const { job, rows } = await importCsv([
			{ id: "B2", handle: "", title: "Given Renamed" },
			{ id: "B3", handle: "", title: "Blank Published" },
		]);
		expect(job.counters).toMatchObject({ updated: 1, unchanged: 1, failed: 0 });
		const updated = rows.find((r) => r.sourceKey === "B2");
		expect(updated?.changes?.map((c) => c.field)).toEqual(["title"]);
		expect(await entryOf("B2")).toMatchObject({
			slug: "given-slug",
			data: expect.objectContaining({ title: "Given Renamed" }),
		});
		expect(await entryOf("B3")).toMatchObject({ slug: "blank-published" });
	});

	it("still fails a value with nothing left after slugify", async () => {
		const { job, rows } = await importCsv([{ id: "B4", handle: "---", title: "Dashes" }]);
		expect(job.counters).toMatchObject({ created: 0, failed: 1 });
		expect(rows[0]?.errors?.map((e) => [e.field, e.code])).toEqual([["slug", "empty_slug"]]);
	});
});
