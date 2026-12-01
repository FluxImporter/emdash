/**
 * EmDash Task 29 (generic gaps spec, item 5 on EmDash): another plugin sees what an import writes
 * through EmDash's own `content:afterSave` and `content:afterDelete` hooks, because Flux writes
 * through the runtime's content handlers. A listener plugin (`fixtures/hook-listener`) logs each
 * event to a file. Its own server: the shared one runs without the listener.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Job } from "../../src/engine/types.js";
import { Client, devBypass } from "./client.js";
import { template } from "./fixtures.js";
import { type DevServer, freePort, hookListenerEnv, startServer, stopServer } from "./server.js";

interface SaveEvent {
	collection: string;
	isNew: boolean;
	content: { id: string; data: Record<string, unknown> };
	locale?: string;
}
interface DeleteEvent {
	collection: string;
	id: string;
	permanent: boolean;
}
type Logged =
	| { hook: "content:afterSave"; event: SaveEvent }
	| { hook: "content:afterDelete"; event: DeleteEvent };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let server: DevServer;
let client: Client;
let logFile: string;

async function readLog(): Promise<Logged[]> {
	const text = await readFile(logFile, "utf8").catch(() => "");
	return text
		.split("\n")
		.filter((line) => line !== "")
		.map((line) => JSON.parse(line) as Logged);
}

/**
 * The listener's events for one collection, after the log stops growing: EmDash runs the after
 * hooks past the response (`after()`), so the last ones can land just after the job returns.
 */
async function listen(collection: string, since = 0) {
	let seen = -1;
	let all = await readLog();
	while (all.length !== seen) {
		seen = all.length;
		await sleep(750);
		all = await readLog();
	}
	const events = all.filter((e) => e.event.collection === collection).slice(since);
	return {
		events,
		saves: events.flatMap((e) => (e.hook === "content:afterSave" ? [e.event] : [])),
		deletes: events.flatMap((e) => (e.hook === "content:afterDelete" ? [e.event] : [])),
	};
}

/** Rows keyed `a`, `b`…; `price` changes a row's price, so a re-run updates it. */
function csv(keys: string[], price: (key: string) => number = () => 1): string {
	const lines = keys.map((k) => `${k},Item ${k},${price(k)},01/03/2026,item-${k}`);
	return ["sku,Name,Price,Released,Handle", ...lines, ""].join("\n");
}

const owned = (collection: string) => ({
	...template(collection),
	rules: { owner: "hooks", missing: { action: "trash", maxPercent: 100 } },
});

async function importCsv(body: string, jobTemplate: object, dryRun = false): Promise<Job> {
	const { uploadId } = await client.upload(body);
	const created = await client.plugin("jobs/create", {
		uploadId,
		template: jobTemplate,
		dryRun,
		batchSize: 10,
	});
	return client.runToEnd(created.id);
}

async function idsByKey(collection: string): Promise<Map<string, string>> {
	return new Map(
		(await client.listAll(collection)).map((e) => [e.data.flux_source_id as string, e.id]),
	);
}

beforeAll(async () => {
	const dir = await mkdtemp(join(tmpdir(), "fluximporter-it-hooks-"));
	logFile = join(dir, "hooks.jsonl");
	server = await startServer(
		await freePort(),
		dir,
		undefined,
		false,
		undefined,
		hookListenerEnv(logFile),
	);
	client = new Client(server.baseUrl, await devBypass(server.baseUrl));
}, 180_000);

afterAll(async () => {
	await stopServer(server);
	await rm(server.dir, { recursive: true, force: true });
});

describe("content hooks see an import's writes", () => {
	it("content:afterSave sees each entry an import creates and updates", async () => {
		const collection = "it_hooks_save";
		await client.createProducts(collection);
		await importCsv(csv(["a", "b"]), template(collection));
		await importCsv(
			csv(["a", "b"], (k) => (k === "a" ? 2 : 1)),
			template(collection),
		);
		const listener = await listen(collection);
		expect(listener.saves.map((s) => [s.isNew, s.content.data.flux_source_id])).toEqual([
			[true, "a"],
			[true, "b"],
			[false, "a"],
		]);
		const ids = await idsByKey(collection);
		expect(listener.saves.map((s) => s.content.id)).toEqual([
			ids.get("a"),
			ids.get("b"),
			ids.get("a"),
		]);
		expect(listener.saves.every((s) => s.collection === collection && s.locale === "en")).toBe(
			true,
		);
	});

	it("content:afterDelete sees an entry the missing phase trashes, with permanent false", async () => {
		const collection = "it_hooks_trash";
		await client.createProducts(collection);
		await importCsv(csv(["a", "b"]), owned(collection));
		const trashedId = (await idsByKey(collection)).get("b");
		const job = await importCsv(csv(["a"]), owned(collection));
		expect(job.counters.removed).toBe(1);
		const listener = await listen(collection);
		expect(listener.deletes).toEqual([{ collection, id: trashedId, permanent: false }]);
	});

	it("a dry run fires no content hook", async () => {
		const collection = "it_hooks_dry";
		await client.createProducts(collection);
		const job = await importCsv(csv(["a", "b"]), template(collection), true);
		expect(job.counters.created).toBe(2);
		const listener = await listen(collection);
		expect(listener.saves).toHaveLength(0);
		expect(listener.events).toHaveLength(0);
	});

	it("a rollback's restores and deletes reach the hooks", async () => {
		const collection = "it_hooks_rollback";
		await client.createProducts(collection);
		await importCsv(csv(["a"]), template(collection));
		// The second job updates `a` and creates `b`; rolling it back restores `a` and deletes `b`.
		const second = await importCsv(
			csv(["a", "b"], () => 2),
			template(collection),
		);
		const ids = await idsByKey(collection);
		const before = (await listen(collection)).events.length;
		// A dry rollback, as the admin's Roll back dialog runs first, fires nothing.
		const dry = await client.plugin("jobs/rollback", { id: second.id, dryRun: true });
		await client.runToEnd(dry.id);
		expect((await listen(collection, before)).events).toEqual([]);
		const created = await client.plugin("jobs/rollback", { id: second.id, batchSize: 10 });
		const rolled = await client.runToEnd(created.id);
		expect(rolled.counters).toMatchObject({ reverted: 2, failed: 0, conflict: 0 });
		const listener = await listen(collection, before);
		// Newest write first: `b` goes to the trash and is then deleted for good, then `a` is
		// restored.
		expect(listener.events.map((e) => e.hook)).toEqual([
			"content:afterDelete",
			"content:afterDelete",
			"content:afterSave",
		]);
		expect(listener.deletes).toEqual([
			{ collection, id: ids.get("b"), permanent: false },
			{ collection, id: ids.get("b"), permanent: true },
		]);
		expect(listener.saves.map((s) => [s.isNew, s.content.id, s.content.data.price])).toEqual([
			[false, ids.get("a"), 1],
		]);
	});
});
