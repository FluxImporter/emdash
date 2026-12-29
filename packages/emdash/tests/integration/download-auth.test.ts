import { readdir, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Job } from "../../src/engine/types.js";
import { BLUE_PNG, createMediaSchema, RED_PNG, type StoredMedia } from "../fixtures/media.js";
import { Client, devBypass } from "./client.js";
import { FeedServer } from "./feed-server.js";
import { type DevServer, startServer, stopServer } from "./server.js";

/**
 * Authenticated media downloads on Node (template-format.md §12.3, connectors.md §3.6), with a
 * fake connector in place of Pro's (`fixtures/download-auth-extension`): an attachment marked
 * `auth: "source"` is downloaded with the provider's `Authorization` header, one without the
 * marker goes without it, and the header is in no stored row, route answer or log line.
 */

const EXTENSION = resolve(import.meta.dirname, "fixtures/download-auth-extension/index.ts");
// The ports this suite may use (9645-9649).
const PORT = 9645;
const TOKEN = "test-download-token-it1";

let server: DevServer;
let client: Client;
const feeds = new FeedServer();

beforeAll(async () => {
	await feeds.start();
	// The media server is on 127.0.0.1, which needs allowPrivateNetwork.
	server = await startServer(PORT, undefined, undefined, true, undefined, {
		FLUX_DEV_OAUTH_PROTOCOL: EXTENSION,
		EMDASH_SITE_URL: `http://127.0.0.1:${PORT}`,
	});
	client = new Client(server.baseUrl, await devBypass(server.baseUrl));
});

afterAll(async () => {
	if (server) {
		await stopServer(server);
		await rm(server.dir, { recursive: true, force: true });
	}
	await feeds.stop();
});

/** Every byte the site keeps in its database files, as text. */
async function databaseText(): Promise<string> {
	const files = (await readdir(server.dir)).filter((f) => f.startsWith("test.db"));
	const parts = await Promise.all(files.map((f) => readFile(join(server.dir, f))));
	return parts.map((p) => p.toString("latin1")).join("\n");
}

describe("authenticated media downloads on Node", () => {
	it("sends the source's header only for auth: source, and keeps it nowhere", async () => {
		await createMediaSchema(client, "it_auth_media");
		await client.plugin("credentials/set", { name: "pim-token", kind: "secret", value: TOKEN });
		feeds.feeds.set("/pim/1.png", {
			body: RED_PNG,
			contentType: "image/png",
			authorization: `Bearer ${TOKEN}`,
		});
		feeds.feeds.set("/pim/2.png", {
			body: BLUE_PNG,
			contentType: "image/png",
			authorization: `Bearer ${TOKEN}`,
		});
		const records = JSON.stringify([
			{
				sku: "P1",
				Name: "One",
				Photo: { id: "pim:1", url: feeds.url("/pim/1.png"), auth: "source" },
			},
			// Without the marker the header isn't sent, so the server refuses it.
			{ sku: "P2", Name: "Two", Photo: { id: "pim:2", url: feeds.url("/pim/2.png") } },
		]);
		const source = await client.plugin<{ id: string }>("sources/create", {
			name: "PIM",
			kind: "fakepim",
			config: { base: feeds.url("/"), records, credentials: { token: "pim-token" } },
		});
		const created = await client.plugin<Job>("jobs/create", {
			sourceId: source.id,
			template: {
				version: 1,
				collection: "it_auth_media",
				locale: "en",
				key: { from: "sku" },
				source: { format: "json" },
				fields: {
					title: { from: "Name", type: "text" },
					photo: { from: "Photo", type: "image" },
				},
			},
			dryRun: false,
		});
		const job = await client.runToEnd(created.id);
		expect(job).toMatchObject({ status: "completed", counters: { created: 1, failed: 1 } });

		const sent = feeds.requests.filter((r) => r.path.startsWith("/pim/"));
		expect(sent.map((r) => [r.path, r.headers.authorization ?? null, r.status])).toEqual([
			["/pim/1.png", `Bearer ${TOKEN}`, 200],
			["/pim/2.png", null, 401],
		]);
		const entries = await client.listAll("it_auth_media");
		const one = entries.find((e) => e.data.flux_source_id === "P1");
		expect((one?.data.photo as StoredMedia | undefined)?.mimeType).toBe("image/png");
		const rows = await client.records(job.id);
		const failed = rows.find((r) => r.status === "failed");
		expect(failed?.errors).toEqual([
			expect.objectContaining({
				code: "media_http_error",
				message: "The server answered HTTP 401",
			}),
		]);

		// Nowhere: the route answers, the database files, the server's log.
		const answers = JSON.stringify([
			job,
			rows,
			entries,
			await client.plugin("jobs/get", { id: job.id }),
			await client.plugin("sources/get", { id: source.id }),
			await client.plugin("credentials/list", {}),
		]);
		expect(answers).not.toContain(TOKEN);
		expect(await databaseText()).not.toContain(TOKEN);
		expect(server.log.join("")).not.toContain(TOKEN);
	});
});
