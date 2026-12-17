import { readdir, readFile } from "node:fs/promises";
import { ulid } from "emdash";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runBatch } from "../../src/engine/batch.js";
import { createJob } from "../../src/engine/jobs.js";
import { laterJob } from "../../src/engine/missing.js";
import { monotonicIds, newId, steadyClock } from "../../src/plugin/clock.js";
import { makeDeps } from "./fakes.js";
import { importRows, type Row, seed } from "./rollback-fixture.js";

// The wall clock (`deps.now`) can step back or forward, as NTP or a resumed VM steps it; batch
// budgets read the steady clock (`deps.monotonic`), and job IDs never go back (follow-up after
// 0.10.0: a backward step skipped missing-entry removals, a forward step cut the batch budget).

const template = {
	version: 1,
	collection: "products",
	locale: "en",
	key: { from: "sku" },
	slug: { from: "Name" },
	fields: { title: { from: "Name", type: "text" }, price: { from: "Price", type: "number" } },
};
const schemaFields = [
	{ slug: "title", type: "string" },
	{ slug: "price", type: "number" },
];

function csv(n: number): string {
	let out = "sku,Name,Price\n";
	for (let i = 0; i < n; i++) out += `S${i},Item ${i},${i}\n`;
	return out;
}

async function tenRecords() {
	const steady = { t: 1_000 };
	const { deps, clock } = makeDeps({ steady });
	deps.source.add("u1", csv(10));
	const job = await createJob(deps, { uploadId: "u1", template, schemaFields, budgetMs: 4_000 });
	return { deps, clock, steady, job };
}

describe("batch budgets when the wall clock steps", () => {
	it("a forward step doesn't end the batch early", async () => {
		const { deps, clock, steady, job } = await tenRecords();
		deps.content.afterWrite = () => {
			clock.t += 60 * 60_000;
			steady.t += 100;
		};
		const after = await runBatch(deps, job.id, "driver");
		expect(after.cursor.seq).toBe(10);
	});

	it("a backward step doesn't stretch the batch past its budget", async () => {
		const { deps, clock, steady, job } = await tenRecords();
		deps.content.afterWrite = () => {
			clock.t -= 60_000;
			steady.t += 1_500;
		};
		const after = await runBatch(deps, job.id, "driver");
		expect(after.cursor.seq).toBe(3); // 1500, 3000, 4500 >= 4000
	});
});

describe("steadyClock", () => {
	it("never reads less than it read before", () => {
		const readings = [10, 20, 5, 25, 25, 24, 30];
		const clock = steadyClock(() => readings.shift() ?? 0);
		expect(Array.from({ length: 7 }, () => clock())).toEqual([10, 20, 20, 25, 25, 25, 30]);
	});
});

describe("monotonicIds", () => {
	it("gives each ID a later millisecond than the one before, whatever the clock does", () => {
		const times = [5_000, 5_000, 1_000, 9_000];
		const make = monotonicIds(
			() => times.shift() ?? 0,
			(t) => String(t).padStart(8, "0"),
		);
		expect([make(), make(), make(), make()]).toEqual([
			"00005000",
			"00005001",
			"00005002",
			"00009000",
		]);
	});
});

describe("the plugin's job IDs", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("sort after the previous ID, in a later millisecond, after the clock steps back", () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(Date.parse("2026-12-17T10:00:05Z"));
		const first = newId();
		vi.setSystemTime(Date.parse("2026-12-17T10:00:00Z"));
		const second = newId();
		expect(second > first).toBe(true);
		expect(second.slice(0, 10)).not.toBe(first.slice(0, 10));
		// The second job judges the first job's links; the first doesn't judge the second's.
		expect(laterJob(first, second)).toBe(false);
		expect(laterJob(second, first)).toBe(true);
	});

	it("come from the monotonic factory wherever the plugin wires newId", async () => {
		const dir = new URL("../../src/plugin/", import.meta.url);
		const wired: string[] = [];
		for (const name of await readdir(dir)) {
			if (!name.endsWith(".ts")) continue;
			const text = await readFile(new URL(name, dir), "utf8");
			for (const line of text.split("\n")) {
				// A deps object's newId property; type members (`newId: () => string;`) aside.
				if (/^\s*newId\b\s*(,|:.*,$)/.test(line)) wired.push(`${name}: ${line.trim()}`);
			}
		}
		expect(wired.length).toBeGreaterThan(0);
		expect(wired.filter((line) => !line.endsWith(": newId,"))).toEqual([]);
	});
});

describe("the missing phase after the clock steps back", () => {
	const items = (n: number): Row[] =>
		Array.from({ length: n }, (_, i) => ({ sku: `K${i}`, name: `Item ${i}`, price: i }));
	const missing = { extra: { rules: { owner: "shop", missing: { action: "trash" } } } };

	it("removes the entries an earlier job wrote", async () => {
		const { deps, clock } = makeDeps();
		seed(deps);
		deps.newId = monotonicIds(
			() => clock.t,
			(t) => ulid(t),
		);
		await importRows(deps, items(8), missing);
		clock.t -= 5_000;
		const job = await importRows(deps, items(6), missing);
		expect(job.missing).toMatchObject({ owned: 8, found: 2, removed: 2, verdict: "act" });
		expect(job.counters).toMatchObject({ unchanged: 6, removed: 2 });
	});
});
