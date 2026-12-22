import { readdir, readFile } from "node:fs/promises";
import { ulid } from "emdash";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LEASE_GRACE_MS, MEDIA_GRACE_MS, runBatch } from "../../src/engine/batch.js";
import { LEASE_MARGIN_MS } from "../../src/engine/budget.js";
import { createJob } from "../../src/engine/jobs.js";
import {
	lookupRecordMedia,
	MEDIA_MIN_LEFT_MS,
	type MediaContext,
	MediaDeferred,
	type MediaRequest,
	mediaMapKey,
	obtainRecordMedia,
} from "../../src/engine/media.js";
import { laterJob } from "../../src/engine/missing.js";
import { LookupCache } from "../../src/engine/resolve.js";
import { monotonicIds, newId, steadyClock } from "../../src/plugin/clock.js";
import { makeDeps } from "./fakes.js";
import { importRows, type Row, seed } from "./rollback-fixture.js";

// The wall clock (`deps.now`) can step back or forward, as NTP or a resumed VM steps it; batch
// budgets read the steady clock (`deps.monotonic`), and job IDs never go back (follow-up after
// 0.10.0: a backward step skipped missing-entry removals, a forward step cut the batch budget).
// The lease stays on the wall clock, which other drivers compare it against, so a batch also
// stops when the wall clock nears its lease's end (fix round 1, I1).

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
	it("a small forward step doesn't end the batch early", async () => {
		const { deps, clock, steady, job } = await tenRecords();
		let first = true;
		deps.content.afterWrite = () => {
			// 15 s on: past the 4 s budget on the wall clock, 19 s before the lease ends.
			if (first) clock.t += 15_000;
			first = false;
			steady.t += 100;
		};
		const after = await runBatch(deps, job.id, "driver");
		expect(after.cursor.seq).toBe(10);
	});

	it("a forward step near the lease's end ends the batch before the lease expires", async () => {
		const { deps, clock, steady, job } = await tenRecords();
		const leaseEnd = clock.t + job.budgetMs + LEASE_GRACE_MS;
		let first = true;
		deps.content.afterWrite = () => {
			// The first record ends 28 s on, 6 s before the lease ends: too near for another.
			if (first) clock.t += 28_000;
			first = false;
			steady.t += 100;
		};
		const after = await runBatch(deps, job.id, "driver");
		expect(after.cursor.seq).toBe(1);
		expect(clock.t).toBeLessThan(leaseEnd);
	});

	it("a forward step past the lease ends the batch after the record in flight", async () => {
		const { deps, clock, steady, job } = await tenRecords();
		deps.content.afterWrite = () => {
			clock.t += 60 * 60_000;
			steady.t += 100;
		};
		const after = await runBatch(deps, job.id, "driver");
		expect(after.cursor.seq).toBe(1);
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

describe("the lease's margin", () => {
	it("is the room the lease keeps after media downloads must end: one record's write", () => {
		expect(LEASE_MARGIN_MS).toBe(LEASE_GRACE_MS - MEDIA_GRACE_MS);
		expect(LEASE_MARGIN_MS).toBeGreaterThan(0);
	});
});

describe("media downloads when the wall clock steps forward", () => {
	const A = "https://cdn.test/a.png";
	const B = "https://cdn.test/b.png";
	const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
	const image = (url: string): MediaRequest => ({
		kind: "image",
		url,
		key: mediaMapKey(url),
		alt: null,
		refresh: false,
	});
	const ctx: MediaContext = { jobId: "j1", dryRun: false, maxBytes: 1000, targets: {} };

	function media() {
		const steady = { t: 1_000 };
		const { deps, clock } = makeDeps({ steady });
		deps.mediaFetcher.files.set(A, { body: PNG, contentType: "image/png", ms: 1_000 });
		deps.mediaFetcher.files.set(B, { body: PNG, contentType: "image/png" });
		const cache = new LookupCache();
		// Plenty of budget left on the steady clock.
		cache.mediaDeadline = steady.t + 60_000;
		return { deps, clock, steady, cache };
	}

	it("end by the wall-clock lease when it comes before the budget", async () => {
		const { deps, clock, steady, cache } = media();
		cache.leaseDeadline = clock.t + 8_000;
		const { lookups } = await lookupRecordMedia(deps, cache, ctx, {
			photo: image(A),
			hero: image(B),
		});
		// The first download gets the 8 s left before the lease's margin, not the 60 s budget;
		// it takes 1 s, so 7 s is left, and the second gets its deadline from the lease too.
		expect(await obtainRecordMedia(deps, cache, ctx, lookups)).toMatchObject({ ok: true });
		expect(deps.mediaFetcher.calls.map((c) => c.options.deadline)).toEqual([
			1_000 + 8_000,
			1_000 + 8_000,
		]);
		expect(steady.t).toBe(2_000);
	});

	it("are deferred when the wall clock is too near the lease, never the batch's first", async () => {
		const { deps, clock, steady, cache } = media();
		cache.leaseDeadline = clock.t + 1_000 + MEDIA_MIN_LEFT_MS - 1;
		const { lookups } = await lookupRecordMedia(deps, cache, ctx, {
			photo: image(A),
			hero: image(B),
		});
		// The first download takes 1 s, which leaves less than MEDIA_MIN_LEFT_MS for the second.
		await expect(obtainRecordMedia(deps, cache, ctx, lookups)).rejects.toBeInstanceOf(
			MediaDeferred,
		);
		expect(deps.mediaFetcher.urls()).toEqual([A]);
		expect(deps.mediaFetcher.calls[0]?.options.deadline).toBe(
			1_000 + 1_000 + MEDIA_MIN_LEFT_MS - 1,
		);
		expect(steady.t).toBe(2_000);
	});

	it("keep the budget's deadline when the lease is further off", async () => {
		const { deps, clock, cache } = media();
		cache.leaseDeadline = clock.t + 600_000;
		const { lookups } = await lookupRecordMedia(deps, cache, ctx, { photo: image(A) });
		expect(await obtainRecordMedia(deps, cache, ctx, lookups)).toMatchObject({ ok: true });
		expect(deps.mediaFetcher.calls[0]?.options.deadline).toBe(1_000 + 60_000);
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
		const at = Date.parse("2026-12-17T10:00:05Z");
		vi.setSystemTime(at);
		const first = newId();
		vi.setSystemTime(Date.parse("2026-12-17T10:00:00Z"));
		const second = newId();
		// The IDs read the faked clock: the first is at 10:00:05, the second 1 ms after it.
		expect(ulidTime(first)).toBe(at);
		expect(ulidTime(second)).toBe(at + 1);
		expect(second > first).toBe(true);
		// The second job judges the first job's links; the first doesn't judge the second's.
		expect(laterJob(first, second)).toBe(false);
		expect(laterJob(second, first)).toBe(true);
	});

	it("come from the monotonic factory wherever the source wires newId", async () => {
		const wired: string[] = [];
		for (const [name, text] of await sources()) {
			for (const line of text.split("\n")) {
				// A deps object's newId property; type members (`newId: () => string;`) aside.
				if (/^\s*newId\b\s*(,|:.*,$)/.test(line)) wired.push(`${name}: ${line.trim()}`);
			}
		}
		expect(wired.length).toBeGreaterThan(0);
		expect(wired.filter((line) => !line.endsWith(": newId,"))).toEqual([]);
	});

	it("are the only ULIDs made in the source, apart from IDs whose order doesn't matter", async () => {
		const calls: string[] = [];
		for (const [name, text] of await sources()) {
			for (const line of text.split("\n")) {
				if (/\bulid\(/.test(line) && !/^\s*(\/\/|\*)/.test(line)) calls.push(name);
			}
		}
		// The factory itself; an upload's ID; two lock holders' names.
		expect(calls.sort()).toEqual([
			"emdash/uploads.ts",
			"plugin/clock.ts",
			"plugin/routes.ts",
			"plugin/routes.ts",
		]);
	});
});

const SRC = new URL("../../src/", import.meta.url);

/** Every TypeScript file under src, by path from src, with its text. */
async function sources(): Promise<Array<[string, string]>> {
	const out: Array<[string, string]> = [];
	for (const name of await readdir(SRC, { recursive: true })) {
		if (!/\.tsx?$/.test(name)) continue;
		out.push([name.replaceAll("\\", "/"), await readFile(new URL(name, SRC), "utf8")]);
	}
	return out;
}

/** The milliseconds a ULID's first 10 characters encode (Crockford base 32). */
function ulidTime(id: string): number {
	const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
	let t = 0;
	for (const c of id.slice(0, 10)) t = t * 32 + alphabet.indexOf(c);
	return t;
}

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
