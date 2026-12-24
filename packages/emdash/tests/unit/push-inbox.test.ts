import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	beginRead,
	checkHint,
	drainInbox,
	INBOX_MAX_AGE_MS,
	inboxMarkOf,
	isReplay,
	needsRemark,
	pageRows,
	pages,
	pushOff,
	pushPlan,
	type Reservation,
	readMeta,
	recordHint,
	recordHints,
	reserveHint,
	SweepBudgetSpent,
	type SweepProgress,
	settleHint,
	sweepCounters,
	sweepInbox,
	wasFull,
	writeHint,
} from "../../src/plugin/push-inbox.js";
import {
	type FixtureMeta,
	fixtureMarkers,
	markersOf,
	metaFromFixture,
	metaToFixture,
	pushFixtures,
	readPushFixture,
	seedInbox,
	testInbox,
} from "./push-fixtures.js";

type Row = { seq: number; recordId: string | number; receivedAt: string };
type State = { inboxMark?: number; startedAt?: string; fullAt?: string } | null;
// biome-ignore lint/suspicious/noExplicitAny: fixture steps are read as data.
type Step = any;

const INBOX_CASES = readdirSync(join(pushFixtures, "inbox"))
	.map((f) => f.replace(/\.json$/, ""))
	.sort();

/** Replays one inbox case through the EmDash inbox (connectors.md §11.7, fixtures README). */
async function replay(name: string) {
	const c = readPushFixture(`inbox/${name}.json`);
	const inbox = testInbox(c.now);
	const { deps, kv, hints, clock } = inbox;
	const id: string = c.sourceId;
	await seedInbox(inbox, id, c.before);
	let committed: State = c.before.committed;
	let read = { readMark: 0, count: 0, overflow: false };
	let rowsRead = 0;
	const deliveries = new Map<
		string,
		{ recordId: string | number; reservation?: Reservation; written?: boolean; dead?: boolean }
	>();
	for (const [i, step] of (c.steps as Step[]).entries()) {
		const where = `${name} step ${i} (${step.op})`;
		if (step.now) clock.set(step.now);
		switch (step.op) {
			case "record": {
				const got = await recordHint(deps, id, step.recordId, step.deliveryKey);
				expect(got, where).toEqual(step.expect);
				break;
			}
			case "check": {
				deliveries.set(step.delivery, { recordId: step.recordId });
				expect(await checkHint(deps, id, step.recordId), where).toBe(step.expect.decision);
				break;
			}
			case "reserve": {
				const d = deliveries.get(step.delivery)!;
				d.reservation = await reserveHint(deps, id);
				expect(d.reservation.seq, where).toBe(step.expect.seq);
				break;
			}
			case "write": {
				const d = deliveries.get(step.delivery)!;
				d.written = await writeHint(deps, id, d.recordId, d.reservation!);
				expect(d.written, where).toBe(step.expect.written);
				break;
			}
			case "settle": {
				const d = deliveries.get(step.delivery)!;
				const took = await settleHint(
					deps,
					id,
					d.reservation!.seq,
					step.deliveryKey,
					d.written !== true,
				);
				expect(took, where).toBe(step.expect.overflow);
				break;
			}
			case "crash":
				deliveries.get(step.delivery)!.dead = true;
				break;
			case "replayCheck":
				expect(isReplay(await readMeta(deps, id), step.deliveryKey), where).toBe(
					step.expect.replay,
				);
				break;
			case "beginRead": {
				read = await beginRead(deps, id);
				expect({ count: read.count, overflow: read.overflow, seq: read.readMark }, where).toEqual(
					step.expect,
				);
				break;
			}
			case "pages": {
				rowsRead = 0;
				for await (const rows of pageRows(deps, id, read.readMark)) rowsRead += rows.length;
				const ids: (string | number)[] = [];
				for await (const page of pages(deps, id, read.readMark)) ids.push(...page);
				expect({ rows: rowsRead, ids }, where).toEqual(step.expect);
				break;
			}
			case "plan":
				expect(
					pushPlan({ overflow: read.overflow, rows: rowsRead, fullDue: step.fullDue }),
					where,
				).toBe(step.expect.kind);
				break;
			case "commit":
				committed = step.state;
				break;
			case "fail":
				break;
			case "drain": {
				const mark = inboxMarkOf(committed ?? undefined);
				const got =
					mark === null
						? { deleted: 0, count: (await readMeta(deps, id)).count, overflow: false }
						: await drainInbox(deps, id, mark, wasFull(committed ?? undefined));
				expect(got, where).toEqual(step.expect);
				break;
			}
			case "sweep": {
				const got = await sweepInbox(deps, id, inboxMarkOf(committed ?? undefined) ?? 0);
				expect(got, where).toEqual(step.expect);
				break;
			}
			case "pushOff":
				expect({ deleted: await pushOff(deps, id) }, where).toEqual(step.expect);
				break;
			case "runEnd": {
				const meta = await readMeta(deps, id);
				const remark =
					step.outcome === "committed" &&
					step.licence === "active" &&
					needsRemark(meta, inboxMarkOf(committed ?? undefined));
				expect(remark, where).toBe(step.expect.remark);
				break;
			}
			default:
				throw new Error(`${where}: unknown op`);
		}
	}
	const { after } = c;
	clock.set(c.now);
	expect(metaToFixture(await readMeta(deps, id)), `${name}: meta`).toEqual(
		after.meta as FixtureMeta,
	);
	if (after.rows !== null) {
		const rows = hints.rowsOf(id).map(({ seq, recordId, receivedAt }) => ({
			seq,
			recordId,
			receivedAt,
		}));
		expect(rows, `${name}: rows`).toEqual(after.rows as Row[]);
	}
	expect(await markersOf(kv, id), `${name}: markers`).toEqual(await fixtureMarkers(after.markers));
	const rate = (await kv.get<number>(`push:rate:${id}:${Math.floor(clock.now() / 60_000)}`)) ?? 0;
	expect(rate, `${name}: rate`).toBe(after.rate);
}

describe("push inbox (connectors.md §11.4)", () => {
	it("replays every shared inbox case", () => {
		expect(INBOX_CASES.length).toBe(25);
	});

	for (const name of INBOX_CASES) {
		it(`applies push/inbox/${name}`, async () => {
			await replay(name);
		});
	}

	it("a drain never deletes a hint delivered after the read", async () => {
		const { deps, hints } = testInbox();
		await recordHint(deps, "s", 1, "d1");
		const { readMark } = await beginRead(deps, "s");
		await recordHint(deps, "s", 1, "later"); // the same ID, after the read: not pending
		await drainInbox(deps, "s", readMark, false);
		expect(hints.rowsOf("s").map((r) => [r.seq, r.recordId])).toEqual([[2, 1]]);
	});

	it("a row landing after beginRead isn't drained", async () => {
		const { deps, hints } = testInbox();
		await recordHint(deps, "s", 9, "d0");
		const reservation = await reserveHint(deps, "s"); // reserved, row not yet written
		const { readMark } = await beginRead(deps, "s");
		expect(readMark).toBe((await readMeta(deps, "s")).seq - 1);
		await writeHint(deps, "s", 1, reservation);
		await settleHint(deps, "s", reservation.seq, "d1", false);
		await drainInbox(deps, "s", readMark, false);
		expect(hints.rowsOf("s").map((r) => r.recordId)).toEqual([1]);
	});

	it("a crashed delivery's retry isn't swallowed by the replay ring", async () => {
		const { deps, hints } = testInbox();
		await reserveHint(deps, "s"); // crashed after reserving
		expect((await readMeta(deps, "s")).recent).not.toContain("d1");
		expect(await recordHint(deps, "s", 1, "d1")).toEqual({ result: "stored", seq: 2 });
		expect(hints.rowsOf("s")).toHaveLength(1);
	});

	it("beginRead drops in-flight entries older than 60 s as crashes", async () => {
		const { deps, kv, clock } = testInbox();
		await kv.set("push:meta:s", {
			...metaFromFixture({
				count: 1,
				seq: 9,
				readMark: 0,
				inflight: [],
				overflow: false,
				overflowSeq: 0,
				lastDeliveryAt: null,
				lastFailedVerificationAt: null,
				recent: [],
			}),
			inflight: [{ seq: 7, at: clock.now() - 60_001 }],
		});
		expect((await beginRead(deps, "s")).readMark).toBe(9);
	});

	it("a row write more than 30 s after its reservation is skipped and sets overflow", async () => {
		const { deps, hints, clock } = testInbox();
		const reservation = await reserveHint(deps, "s");
		clock.advance(30_001);
		expect(await writeHint(deps, "s", 1, reservation)).toBe(false);
		await settleHint(deps, "s", reservation.seq, null, true);
		expect(hints.rowsOf("s")).toEqual([]);
		expect((await readMeta(deps, "s")).overflow).toBe(true);
	});

	it("count is recomputed from storage after a drain, so a crash gap doesn't drift", async () => {
		const { deps, kv } = testInbox();
		await recordHint(deps, "s", 1, null);
		await kv.set("push:meta:s", { ...(await readMeta(deps, "s")), count: 9_999 });
		await drainInbox(deps, "s", 0, false);
		expect((await readMeta(deps, "s")).count).toBe(1);
	});

	it("the sweep sets overflow when it deletes rows above the committed inboxMark, and recomputes count", async () => {
		const { deps, clock } = testInbox();
		await recordHint(deps, "s", 1, "d1");
		await beginRead(deps, "s"); // readMark advanced; the fetch failed, nothing committed
		clock.advance(INBOX_MAX_AGE_MS + 1);
		await sweepInbox(deps, "s", 0);
		expect(await readMeta(deps, "s")).toMatchObject({ overflow: true, count: 0 });
	});

	it("a recount the budget cut short is redone when the sweep resumes (re-review Minor 2)", async () => {
		const { deps, clock, hints } = testInbox();
		await recordHint(deps, "s", 1, "d1");
		await recordHint(deps, "s", 2, "d2");
		await beginRead(deps, "s");
		clock.advance(INBOX_MAX_AGE_MS + 1);
		const count = hints.count.bind(hints);
		hints.count = async () => {
			throw new SweepBudgetSpent();
		};
		const progress: SweepProgress = { step: "rows", slice: 0 };
		await expect(sweepInbox(deps, "s", 2, progress)).rejects.toBeInstanceOf(SweepBudgetSpent);
		expect((await readMeta(deps, "s")).count).toBe(2);
		hints.count = count;
		// The next run resumes where the cursor stopped: the rows are gone, the count is redone.
		await sweepInbox(deps, "s", 2, progress);
		expect((await readMeta(deps, "s")).count).toBe(0);
	});

	it("pages() yields 100 IDs at a time in seq order, up to the seq it started at", async () => {
		const { deps } = testInbox();
		for (let i = 1; i <= 260; i++) await recordHint(deps, "s", i, null);
		const sizes: number[] = [];
		const all: (string | number)[] = [];
		for await (const page of pages(deps, "s", 250)) {
			sizes.push(page.length);
			all.push(...page);
		}
		expect(sizes).toEqual([100, 100, 50]);
		expect(all).toEqual(Array.from({ length: 250 }, (_, i) => i + 1));
	});

	it("records a delivery with several IDs, keeping each ID's type and the key once", async () => {
		const { deps, hints } = testInbox();
		expect(await recordHints(deps, "s", [7, "7"], { deliveryId: "k" })).toBe("stored");
		expect(hints.rowsOf("s").map((r) => r.recordId)).toEqual([7, "7"]);
		expect((await readMeta(deps, "s")).recent).toEqual(["k"]);
		expect(await recordHints(deps, "s", [7], { deliveryId: "k2" })).toBe("pending");
	});

	it("the ring keeps the last 64 keys", async () => {
		const { deps } = testInbox();
		for (let i = 0; i < 70; i++) await recordHint(deps, "s", i, `k${i}`);
		const { recent } = await readMeta(deps, "s");
		expect(recent).toHaveLength(64);
		expect(recent[0]).toBe("k6");
	});

	it("deletes per-minute counters older than 120 s", async () => {
		const { deps, kv, clock } = testInbox();
		const minute = Math.floor(clock.now() / 60_000);
		await kv.set(`push:rate:s:${minute}`, 1);
		await kv.set(`push:rate:s:${minute - 2}`, 1); // ended 60 s ago: kept
		await kv.set(`push:rate:s:${minute - 3}`, 1);
		await kv.set(`push:unverified:s:${minute - 4}`, 1);
		expect(await sweepCounters(deps)).toBe(2);
		expect((await kv.list("push:")).map((i) => i.key)).toEqual([
			`push:rate:s:${minute}`,
			`push:rate:s:${minute - 2}`,
		]);
	});

	it("a delivery makes no KV list and no storage query or count", async () => {
		const { deps, kv, hints } = testInbox();
		await recordHint(deps, "s", 1, "k1");
		await recordHint(deps, "s", 1, "k2");
		expect(kv.count("list")).toBe(0);
		expect(hints.calls).toEqual([]);
	});
});
