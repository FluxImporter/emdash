/**
 * CPU of a worst-case paged fetch (Task 32): 1,000 pages with records plus the empty page that
 * ends the feed, together just under the 50 MiB `maxSourceBytes` default, merged into one staged
 * file. The clock is fixed, as on Workers, where it doesn't move during CPU work; nothing here
 * waits on the network. By hand from packages/emdash, not part of the test suites:
 *   npx vitest run --config vitest.bench.config.ts tests/bench/paging-cpu.bench.ts --disableConsoleIntercept
 */
import { it } from "vitest";
import { downloadSource, type FetcherDeps, MIB } from "../../src/sources/fetcher.js";
import type { PagedSource } from "../../src/sources/paging.js";
import { FakeStorage } from "../unit/fakes.js";

const PAGES = 1000;
const LIMIT = 50 * MIB;
/** Each page's share of the limit, leaving room for the empty last page. */
const PAGE_BYTES = Math.floor((LIMIT - 64) / PAGES);

const cpu = () => {
	const u = process.cpuUsage();
	return (u.user + u.system) / 1000;
};

/** `{"items":[...]}` of `record(i)` until the next record would pass `PAGE_BYTES`. */
function jsonPage(record: (i: number) => string): string {
	const parts: string[] = [];
	let size = '{"items":[]}'.length;
	for (let i = 0; ; i++) {
		const r = record(i);
		if (size + r.length + 1 > PAGE_BYTES) break;
		parts.push(r);
		size += r.length + 1;
	}
	return `{"items":[${parts.join(",")}]}`;
}

function jsonlPage(record: (i: number) => string): string {
	let out = "";
	for (let i = 0; ; i++) {
		const line = `${record(i)}\n`;
		if (out.length + line.length > PAGE_BYTES) break;
		out += line;
	}
	return out;
}

const product = (i: number) => `{"id":${i},"sku":"SKU-${i}","name":"Product ${i}","price":${i}.5}`;

async function measure(name: string, format: "json" | "jsonl", page: string, empty: string) {
	const body = new TextEncoder().encode(page);
	const last = new TextEncoder().encode(empty);
	const paged: PagedSource = {
		paging: { kind: "page", param: "p", maxPages: PAGES },
		format,
		...(format === "json" ? { records: "items" } : {}),
	};
	const deps: FetcherDeps = {
		storage: new FakeStorage(),
		net: {
			allowPrivateNetwork: false,
			resolver: async () => ["93.184.215.14"],
			fetch: async (input) =>
				new Response(Number(new URL(String(input)).searchParams.get("p")) <= PAGES ? body : last),
		},
		limits: { maxBytes: LIMIT, headersMs: 15_000, totalMs: 120_000, bufferBytes: 32 * MIB },
		workers: false,
		now: () => Date.parse("2026-12-01T00:00:00Z"),
	};
	const perPage =
		format === "json"
			? (JSON.parse(page) as { items: unknown[] }).items.length
			: page.split("\n").length - 1;
	const start = cpu();
	const wall = performance.now();
	const result = await downloadSource(deps, {
		url: "https://api.example.com/items",
		force: false,
		paged,
	});
	const ms = cpu() - start;
	console.log(
		`${name}: ${PAGES} pages of ${body.length} bytes (${(body.length * PAGES) / MIB} MiB received), ` +
			`${perPage * PAGES} records; merged ${result.fetch.bytes} bytes; ` +
			`CPU ${ms.toFixed(0)} ms, wall ${(performance.now() - wall).toFixed(0)} ms, ` +
			`heap ${(process.memoryUsage().heapUsed / MIB).toFixed(0)} MiB, rss ${(process.memoryUsage().rss / MIB).toFixed(0)} MiB`,
	);
}

it("merges 1,000 pages up to the size limit", { timeout: 600_000 }, async () => {
	await measure("json, product records", "json", jsonPage(product), '{"items":[]}');
	await measure(
		"json, one-byte records",
		"json",
		jsonPage(() => "0"),
		'{"items":[]}',
	);
	await measure("jsonl, product lines", "jsonl", jsonlPage(product), "");
});
