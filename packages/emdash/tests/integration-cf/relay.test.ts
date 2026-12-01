// The Workers parity check through Flux Relay (connectors.md §8.7): the dev-cf site imports FTP
// and SQL Server data from a real Relay as URL sources. Skipped unless FLUX_RELAY_URL and
// FLUX_RELAY_TOKEN are set. FluxImporter/pro's `scripts/relay-parity.sh` sets them: it runs Relay
// next to its connectors' test servers, with the connections `products-ftp` (an FTP CSV of three
// rows), `products-sql` (three SQL Server rows) and `down-ftp` (an FTP server on 127.0.0.1:2199,
// a closed port), behind a public trycloudflare.com host, then runs `pnpm test:relay` here.
import { describe, expect, inject, it } from "vitest";
import type { Job } from "../../src/engine/types.js";
import type { SkippedJob, SourceRow } from "../../src/plugin/sources.js";
import { checkHost, parseSourceUrl } from "../../src/sources/net.js";
import { ApiError, Client } from "../integration/client.js";

const RELAY_URL = process.env.FLUX_RELAY_URL ?? "";
const RELAY_TOKEN = process.env.FLUX_RELAY_TOKEN ?? "";
const COLLECTION = "relay_products";
/** The credential that holds the run's Relay token. */
const TOKEN_CREDENTIAL = "relay-token";

const client = new Client(inject("cfBaseUrl"), inject("cfToken"));

/** The rows of `products-ftp` (CSV) and `products-sql` (JSON Lines): sku, title and price. */
const csvTemplate = {
	version: 1,
	collection: COLLECTION,
	locale: "en",
	key: { from: "sku" },
	fields: {
		title: { from: "title", type: "text" },
		price: { from: "price", type: "number" },
	},
};
const jsonlTemplate = { ...csvTemplate, collection: `${COLLECTION}_sql` };

/** A Relay connection read through a credential: the run's token unless `withToken` says else. */
interface Target {
	connection: string;
	credential: string;
}

const targetOf = (target: string | Target): Target =>
	typeof target === "string" ? { connection: target, credential: TOKEN_CREDENTIAL } : target;

async function setToken(credential: string, token: string): Promise<void> {
	await client.plugin("credentials/set", {
		name: credential,
		header: "Authorization",
		value: `Bearer ${token}`,
	});
}

/** `products-ftp` read with `token` instead of the run's. */
async function withToken(token: string): Promise<Target> {
	await setToken("relay-other-token", token);
	return { connection: "products-ftp", credential: "relay-other-token" };
}

const sources = new Map<string, SourceRow>();

/** The URL source of a connection and credential, created on first use. */
async function sourceOf(target: string | Target): Promise<SourceRow> {
	const { connection, credential } = targetOf(target);
	const name = `Relay ${connection} (${credential})`;
	let source = sources.get(name);
	if (!source) {
		source = await client.plugin<SourceRow>("sources/create", {
			name,
			url: `${RELAY_URL}/v1/sources/${connection}`,
			credential,
		});
		sources.set(name, source);
	}
	return source;
}

/** A real import from the connection: its counters and status, or the skip. */
async function importVia(target: string | Target, template: object) {
	const source = await sourceOf(target);
	const job = await client.plugin<Job | SkippedJob>("jobs/create", {
		sourceId: source.id,
		template,
		dryRun: false,
	});
	if ("skipped" in job) return job;
	const done = await client.runToEnd(job.id);
	return { status: done.status, ...done.counters };
}

/** Every job the site holds. */
async function jobsCount(): Promise<number> {
	let count = 0;
	let cursor: string | undefined;
	do {
		const page = await client.plugin<{ items: Job[]; cursor?: string; hasMore: boolean }>(
			"jobs/list",
			cursor ? { cursor } : {},
		);
		count += page.items.length;
		cursor = page.hasMore ? page.cursor : undefined;
	} while (cursor);
	return count;
}

let before = 0;

/**
 * An import from the connection that fails at its fetch: it creates no job, and the source's
 * `lastError` (with Relay's code and message as `remote`) is what the admin shows.
 */
async function fetchErr(target: string | Target): Promise<SourceRow["lastError"]> {
	const source = await sourceOf(target);
	before = await jobsCount();
	const failed = await client
		.plugin("jobs/create", { sourceId: source.id, template: csvTemplate, dryRun: false })
		.then(
			() => undefined,
			(e: unknown) => e,
		);
	expect(failed).toBeInstanceOf(ApiError);
	expect(await jobsCount()).toBe(before);
	return (await client.plugin<SourceRow>("sources/get", { id: source.id })).lastError;
}

describe.skipIf(!RELAY_URL || !RELAY_TOKEN)("EmDash on workerd through Flux Relay", () => {
	it("imports products.csv from FTP through Relay", async () => {
		// A public HTTPS host, which the URL source's private-address guard lets through as in
		// production (the dev-cf site itself allows private addresses for its local feeds).
		const url = parseSourceUrl(RELAY_URL);
		expect(url.protocol).toBe("https:");
		expect(() => checkHost(url, false)).not.toThrow();
		await client.createProducts(COLLECTION);
		await client.createProducts(jsonlTemplate.collection);
		await setToken(TOKEN_CREDENTIAL, RELAY_TOKEN);

		expect(await importVia("products-ftp", csvTemplate)).toMatchObject({
			status: "completed",
			created: 3,
		});
		const entries = await client.listAll(COLLECTION);
		expect(entries.map((e) => [e.data.flux_source_id, e.data.title, e.data.price]).sort()).toEqual([
			["SKU-001", "Blue Mug", 9.5],
			["SKU-002", "Red Kettle", 34],
			["SKU-003", "Green Teapot", 21.75],
		]);
	});

	it("imports SQL Server rows as JSON Lines through Relay", async () => {
		expect(
			await importVia("products-sql", { ...jsonlTemplate, source: { format: "jsonl" } }),
		).toMatchObject({ status: "completed", created: 3, failed: 0 });
		const entries = await client.listAll(jsonlTemplate.collection);
		expect(entries.map((e) => [e.data.flux_source_id, e.data.title, e.data.price]).sort()).toEqual([
			["SQL-1", "Desk lamp", 24.9],
			["SQL-2", "Oak shelf", 89],
			["SQL-3", "Wool rug", 149.5],
		]);
	});

	it("an unchanged source is skipped", async () => {
		expect(await importVia("products-ftp", csvTemplate)).toEqual(
			expect.objectContaining({ skipped: "unchanged" }),
		);
	});

	it("a wrong token imports nothing and shows UNAUTHORIZED", async () => {
		expect(await fetchErr(await withToken("x"))).toMatchObject({
			code: "HTTP_ERROR",
			status: 401,
			remote: { code: "UNAUTHORIZED" },
		});
		expect(await jobsCount()).toBe(before);
	});

	it("an upstream failure shows Relay's code and message and imports nothing", async () => {
		expect(await fetchErr("down-ftp")).toMatchObject({
			code: "HTTP_ERROR",
			status: 503,
			remote: { code: "CONNECT_FAILED", message: expect.stringContaining("127.0.0.1:2199") },
		});
	});
});
