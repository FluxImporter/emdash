/**
 * Wave 6 §4.6: a converted rich-text field over the 512 KiB HTML limit per field
 * (`MAX_PORTABLE_TEXT_SOURCE_BYTES`) fails that record, not the job, as any oversized HTML does.
 * The CMS connectors write API records as JSON Lines, so the source here is JSON Lines too.
 */
import { rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPortableTextSchema } from "../fixtures/portable-text.js";
import { Client, devBypass } from "./client.js";
import { type DevServer, freePort, startServer, stopServer } from "./server.js";

let server: DevServer;
let client: Client;

beforeAll(async () => {
	server = await startServer(await freePort());
	client = new Client(server.baseUrl, await devBypass(server.baseUrl));
});

afterAll(async () => {
	await stopServer(server);
	await rm(server.dir, { recursive: true, force: true });
});

describe("the Portable Text size limit on API records", () => {
	it("a jsonl record whose converted HTML is over 512 KiB fails that record only", async () => {
		await createPortableTextSchema(client, "it_pt_limit");
		// 600 KiB of HTML, as a CMS connector writes a converted rich-text field.
		const big = `<p>${"a".repeat(600 * 1024)}</p>`;
		const lines = [
			{ _id: "entry-1", title: "Too big", body: big },
			{ _id: "entry-2", title: "Fits", body: "<p>Hello <strong>there</strong></p>" },
		]
			.map((r) => JSON.stringify(r))
			.join("\n");
		const { uploadId } = await client.upload(`${lines}\n`, "entries.jsonl");
		const created = await client.plugin("jobs/create", {
			uploadId,
			template: {
				version: 1,
				source: { format: "jsonl" },
				collection: "it_pt_limit",
				locale: "en",
				key: { from: "_id" },
				fields: {
					title: { from: "title", type: "text" },
					body: { from: "body", type: "portableText", format: "html" },
				},
			},
			dryRun: false,
		});
		const job = await client.runToEnd(created.id);
		expect(job.status).toBe("completed");
		const rows = await client.records(job.id);
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatchObject({
			status: "failed",
			errors: [
				{
					field: "body",
					code: "portable_text_too_large",
					message: "The text is larger than 512 KiB",
				},
			],
		});
		expect(rows[1]).toMatchObject({ status: "created" });

		const entries = await client.listAll("it_pt_limit");
		expect(entries.map((e) => e.data.flux_source_id)).toEqual(["entry-2"]);
		expect(entries[0]?.data.body).toMatchObject([
			{ _type: "block", children: [{ text: "Hello " }, { text: "there", marks: ["strong"] }] },
		]);
	});
});
