/**
 * The push inbox (connectors.md §11.4, §11.7): append-only hint rows in the `pushHints` storage
 * collection, a meta record per source in core KV, pending markers and per-minute counters. A
 * delivery makes single-key reads and writes only (no KV list and no storage query or count); a
 * fetch starts with `beginRead`, reads `pages()` up to the mark it set, and the next fetch drains
 * up to the mark that fetch committed. Rows never change, so a drain can't delete a hint that
 * arrived after the read.
 */
import type { PluginContext, StorageCollection } from "emdash";
import { kvCollection } from "../emdash/storage.js";
import type { KvCollection } from "../engine/ports.js";

/** New hints stored per source per minute; past it a new hint sets `overflow`. */
export const PUSH_RATE_PER_MINUTE = 600;
/** Failed verifications per source per minute past which a body over 1 MiB isn't verified. */
export const PUSH_UNVERIFIED_PER_MINUTE = 120;
/** A body of this many bytes or fewer is always verified (also Shopify's receiver cap). */
export const PUSH_ALWAYS_VERIFY_BYTES = 1_048_576;
/** An `inflight` reservation older than this is a crashed delivery; `beginRead` drops it. */
export const PUSH_INFLIGHT_MAX_AGE_MS = 60_000;
/** A row written more than this after its reservation is skipped, and `overflow` set instead. */
export const PUSH_ROW_WRITE_LIMIT_MS = 30_000;
/** The replay ring's size. */
export const PUSH_RECENT_IDS = 64;
/** A Shopify delivery triggered more than this long ago is stale (Shopify's 4 h retries + margin). */
export const SHOPIFY_PUSH_MAX_AGE_MS = 18_000_000;
/** The previous WooCommerce secret verifies this long after Rotate. */
export const PUSH_PREVIOUS_SECRET_MS = 86_400_000;
/** The most rows a source's inbox holds; past it a new hint sets `overflow`. */
export const INBOX_MAX_ROWS = 10_000;
/** Rows a page of `pages()`, a drain or the sweep reads. */
export const INBOX_PAGE = 100;
/** The sweep deletes rows older than this. */
export const INBOX_MAX_AGE_MS = 604_800_000;
/** A fetch with 1 to this many rows, no overflow and no full refresh due is hint-only (§4.3). */
export const HINT_ONLY_MAX = 250;
/** A per-minute counter older than this may be deleted. */
const COUNTER_MAX_AGE_MS = 120_000;
/** Attempts of a compare-and-set on the meta record. */
const META_ATTEMPTS = 20;
const MINUTE_MS = 60_000;

/** The meta record of a source's inbox (core KV `push:meta:<sourceId>`). Times are epoch ms. */
export interface PushMeta {
	count: number;
	seq: number;
	readMark: number;
	/** Reserved `seq` values whose row isn't written yet, with when each was reserved. */
	inflight: readonly { seq: number; at: number }[];
	overflow: boolean;
	overflowSeq: number;
	lastDeliveryAt: number | null;
	lastFailedVerificationAt: number | null;
	/** The replay ring: the last `PUSH_RECENT_IDS` delivery keys, oldest first. */
	recent: readonly string[];
}

/** One hint row, keyed `<sourceId>:<seq>`; `receivedAt` is ISO 8601. */
export interface PushHintRow {
	sourceId: string;
	recordId: string | number;
	seq: number;
	receivedAt: string;
}

/** The core KV calls the inbox makes. */
export type InboxKv = Pick<
	PluginContext["kv"],
	"get" | "getVersioned" | "compareAndSet" | "compareAndDelete" | "set" | "delete" | "list"
>;

export interface InboxDeps {
	kv: InboxKv;
	hints: KvCollection<PushHintRow>;
	now: () => number;
}

/** The `pushHints` storage collection declared in the plugin definition. */
export function pushHintsCollection(
	storage: Record<string, StorageCollection | undefined>,
): KvCollection<PushHintRow> {
	if (!storage.pushHints) {
		throw new Error("fluximporter: the pushHints storage collection is missing");
	}
	return kvCollection<PushHintRow>(storage.pushHints);
}

export const PUSH_TO_PREFIX = "push:to:";
export const PUSH_META_PREFIX = "push:meta:";
export const PUSH_PENDING_PREFIX = "push:pending:";
export const PUSH_RATE_PREFIX = "push:rate:";
export const PUSH_UNVERIFIED_PREFIX = "push:unverified:";

export const pushToKey = (pushId: string) => `${PUSH_TO_PREFIX}${pushId}`;
export const metaKey = (sourceId: string) => `${PUSH_META_PREFIX}${sourceId}`;
const markerPrefix = (sourceId: string) => `${PUSH_PENDING_PREFIX}${sourceId}:`;
const markerKey = (sourceId: string, hash: string) => `${markerPrefix(sourceId)}${hash}`;
/** A minute is `floor(epoch ms / 60000)`, UTC. */
export const minuteOf = (ms: number) => Math.floor(ms / MINUTE_MS);
export const rateKey = (sourceId: string, ms: number) =>
	`${PUSH_RATE_PREFIX}${sourceId}:${minuteOf(ms)}`;
export const unverifiedKey = (sourceId: string, ms: number) =>
	`${PUSH_UNVERIFIED_PREFIX}${sourceId}:${minuteOf(ms)}`;
const rowId = (sourceId: string, seq: number) => `${sourceId}:${seq}`;
const iso = (ms: number) => new Date(ms).toISOString();

/** The meta record of a source that has none yet. */
export function defaultMeta(): PushMeta {
	return {
		count: 0,
		seq: 0,
		readMark: 0,
		inflight: [],
		overflow: false,
		overflowSeq: 0,
		lastDeliveryAt: null,
		lastFailedVerificationAt: null,
		recent: [],
	};
}

const HEX = (bytes: Uint8Array) =>
	Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** Lowercase hex SHA-256 of `bytes`. */
export async function sha256HexOf(bytes: Uint8Array): Promise<string> {
	return HEX(
		new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)),
	);
}

/** A record ID's marker hash: the SHA-256 of its compact JSON, so `7` and `"7"` differ. */
export function markerHash(recordId: string | number): Promise<string> {
	return sha256HexOf(new TextEncoder().encode(JSON.stringify(recordId)));
}

/** A stored meta record, read defensively: anything missing takes its default. */
function metaOf(value: unknown): PushMeta {
	const base = defaultMeta();
	if (typeof value !== "object" || value === null) return base;
	return { ...base, ...(value as Partial<PushMeta>) };
}

/** The source's meta record; the default when it has none. */
export async function readMeta(deps: Pick<InboxDeps, "kv">, sourceId: string): Promise<PushMeta> {
	return metaOf(await deps.kv.get(metaKey(sourceId)));
}

/**
 * Applies `change` to the newest meta record by compare-and-set, retrying a lost write. `change`
 * returns null to write nothing. A record that doesn't exist is created from the default unless
 * `create` is false, when nothing is written.
 */
async function changeMeta(
	deps: Pick<InboxDeps, "kv">,
	sourceId: string,
	change: (meta: PushMeta) => PushMeta | null,
	create = true,
): Promise<PushMeta | null> {
	const key = metaKey(sourceId);
	for (let attempt = 0; attempt < META_ATTEMPTS; attempt++) {
		const read = await deps.kv.getVersioned(key);
		if (!read && !create) return null;
		const next = change(metaOf(read?.value));
		if (next === null) return null;
		if ((await deps.kv.compareAndSet(key, read?.revision ?? null, next)).applied) return next;
	}
	throw new Error(`fluximporter: the push inbox of source ${sourceId} kept changing`);
}

/** Whether the delivery key is in the replay ring. */
export function isReplay(meta: PushMeta, key: string | null): boolean {
	return key !== null && meta.recent.includes(key);
}

/** `meta` with the delivery key added to the ring (oldest dropped past 64); unchanged for null. */
function withKey(meta: PushMeta, key: string | null): PushMeta {
	if (key === null || meta.recent.includes(key)) return meta;
	return { ...meta, recent: [...meta.recent, key].slice(-PUSH_RECENT_IDS) };
}

/**
 * `meta` with an overflow taken: `seq` moves and `overflowSeq` takes it, unless an overflow is
 * already waiting for a fetch that hasn't started (`overflowSeq` above `readMark`, D54).
 */
function withOverflow(meta: PushMeta): PushMeta {
	if (meta.overflow && meta.overflowSeq > meta.readMark) return meta;
	const seq = meta.seq + 1;
	return { ...meta, seq, overflow: true, overflowSeq: seq };
}

/** A delivery's decision for one record ID. */
export type HintDecision = "store" | "pending" | "overflow";

async function markerSeq(deps: Pick<InboxDeps, "kv">, sourceId: string, hash: string) {
	const marker = await deps.kv.get<{ seq?: unknown }>(markerKey(sourceId, hash));
	return typeof marker?.seq === "number" ? marker.seq : null;
}

async function rateOf(deps: InboxDeps, sourceId: string): Promise<number> {
	const value = await deps.kv.get<number>(rateKey(sourceId, deps.now()));
	return typeof value === "number" ? value : 0;
}

function decide(meta: PushMeta, marker: number | null, rate: number): HintDecision {
	if (marker !== null && marker > meta.readMark) return "pending";
	if (meta.count >= INBOX_MAX_ROWS || rate >= PUSH_RATE_PER_MINUTE) return "overflow";
	return "store";
}

/** Phase 1 of a delivery (§11.4 steps 1-3), with no write: what it would do with `recordId`. */
export async function checkHint(
	deps: InboxDeps,
	sourceId: string,
	recordId: string | number,
): Promise<HintDecision> {
	const marker = await markerSeq(deps, sourceId, await markerHash(recordId));
	return decide(await readMeta(deps, sourceId), marker, await rateOf(deps, sourceId));
}

/** A reservation: the `seq` taken and when. */
export interface Reservation {
	seq: number;
	at: number;
}

/** Phase 2 (step 4): reserves the next `seq` by compare-and-set (`count` + 1, `inflight` += it). */
export async function reserveHint(deps: InboxDeps, sourceId: string): Promise<Reservation> {
	const at = deps.now();
	const next = (await changeMeta(deps, sourceId, (meta) => {
		const seq = meta.seq + 1;
		return { ...meta, seq, count: meta.count + 1, inflight: [...meta.inflight, { seq, at }] };
	})) as PushMeta;
	return { seq: next.seq, at };
}

/** Adds one to a per-minute counter by compare-and-set. */
async function increment(kv: InboxKv, key: string): Promise<void> {
	for (let attempt = 0; attempt < META_ATTEMPTS; attempt++) {
		const read = await kv.getVersioned<number>(key);
		const value = typeof read?.value === "number" ? read.value : 0;
		if ((await kv.compareAndSet(key, read?.revision ?? null, value + 1)).applied) return;
	}
}

/**
 * Phase 3 (step 5): writes the row and the marker, and counts the hint toward the rate. Skipped,
 * answering false, when more than `PUSH_ROW_WRITE_LIMIT_MS` passed since the reservation: a late
 * row could land under a read.
 */
export async function writeHint(
	deps: InboxDeps,
	sourceId: string,
	recordId: string | number,
	reservation: Reservation,
): Promise<boolean> {
	const now = deps.now();
	if (now - reservation.at > PUSH_ROW_WRITE_LIMIT_MS) return false;
	const { seq } = reservation;
	await deps.hints.put(rowId(sourceId, seq), { sourceId, recordId, seq, receivedAt: iso(now) });
	// The marker keeps the newest row's seq: a slower writer of an older row doesn't lower it.
	const key = markerKey(sourceId, await markerHash(recordId));
	for (let attempt = 0; attempt < META_ATTEMPTS; attempt++) {
		const read = await deps.kv.getVersioned<{ seq?: unknown }>(key);
		const held = typeof read?.value?.seq === "number" ? read.value.seq : null;
		if (held !== null && held >= seq) break;
		if ((await deps.kv.compareAndSet(key, read?.revision ?? null, { seq })).applied) break;
	}
	await increment(deps.kv, rateKey(sourceId, now));
	return true;
}

/**
 * Phase 4 (step 6): removes the reservation from `inflight`, takes an overflow when the row was
 * skipped, and only then adds the delivery key to the ring, so a delivery that crashed before
 * settling is processed again when the sender retries. Answers whether it took an overflow.
 */
export async function settleHint(
	deps: InboxDeps,
	sourceId: string,
	seq: number,
	deliveryKey: string | null,
	overflow: boolean,
): Promise<boolean> {
	const now = deps.now();
	await changeMeta(deps, sourceId, (meta) => {
		const settled = { ...meta, inflight: meta.inflight.filter((e) => e.seq !== seq) };
		return {
			...withKey(overflow ? withOverflow(settled) : settled, deliveryKey),
			lastDeliveryAt: now,
		};
	});
	return overflow;
}

/**
 * Records `recordId` as one delivery does (§11.4, §11.7 "Recording"): pending, overflow, or
 * stored through the four phases. The decision is taken again on each compare-and-set attempt,
 * so a fetch that starts meanwhile can't leave a hint marked pending under its read.
 */
export async function recordHint(
	deps: InboxDeps,
	sourceId: string,
	recordId: string | number,
	deliveryKey: string | null,
): Promise<{ result: "stored" | "pending" | "overflow"; seq?: number }> {
	const marker = await markerSeq(deps, sourceId, await markerHash(recordId));
	const rate = await rateOf(deps, sourceId);
	const at = deps.now();
	let decision: HintDecision = "store";
	const reserved = await changeMeta(deps, sourceId, (meta) => {
		decision = decide(meta, marker, rate);
		if (decision === "pending") return { ...withKey(meta, deliveryKey), lastDeliveryAt: at };
		if (decision === "overflow") {
			return { ...withKey(withOverflow(meta), deliveryKey), lastDeliveryAt: at };
		}
		const seq = meta.seq + 1;
		return { ...meta, seq, count: meta.count + 1, inflight: [...meta.inflight, { seq, at }] };
	});
	if (decision !== "store") return { result: decision };
	const reservation = { seq: (reserved as PushMeta).seq, at };
	const written = await writeHint(deps, sourceId, recordId, reservation);
	await settleHint(deps, sourceId, reservation.seq, deliveryKey, !written);
	return written ? { result: "stored", seq: reservation.seq } : { result: "overflow" };
}

/**
 * Records each of a delivery's record IDs in turn. Answers `"stored"` when any was stored, else
 * `"overflow"` when any overflowed, else `"pending"`.
 */
export async function recordHints(
	deps: InboxDeps,
	sourceId: string,
	ids: readonly (string | number)[],
	opts: { deliveryId: string | null },
): Promise<"stored" | "pending" | "overflow"> {
	const results = new Set<string>();
	for (const id of ids) results.add((await recordHint(deps, sourceId, id, opts.deliveryId)).result);
	if (results.has("stored")) return "stored";
	return results.has("overflow") ? "overflow" : "pending";
}

/** An overflow for a whole delivery (a body over the receiver's cap, or one it can't read). */
export async function recordOverflow(
	deps: InboxDeps,
	sourceId: string,
	deliveryKey: string | null,
): Promise<void> {
	const at = deps.now();
	await changeMeta(deps, sourceId, (meta) => ({
		...withKey(withOverflow(meta), deliveryKey),
		lastDeliveryAt: at,
	}));
}

/**
 * Stamps `lastFailedVerificationAt` after a failed verification, at most once a minute, so a
 * flood writes the meta record at most once a minute; counts the failure toward the limit.
 */
export async function noteFailedVerification(deps: InboxDeps, sourceId: string): Promise<void> {
	const now = deps.now();
	await increment(deps.kv, unverifiedKey(sourceId, now));
	await changeMeta(deps, sourceId, (meta) => {
		const last = meta.lastFailedVerificationAt;
		return last === null || now - last >= MINUTE_MS
			? { ...meta, lastFailedVerificationAt: now }
			: null;
	});
}

/** This minute's failed verifications for the source. */
export async function failedVerifications(deps: InboxDeps, sourceId: string): Promise<number> {
	const value = await deps.kv.get<number>(unverifiedKey(sourceId, deps.now()));
	return typeof value === "number" ? value : 0;
}

/**
 * Starts a fetch's read (§11.4): drops `inflight` entries older than 60 s as crashes, then sets
 * `readMark` below the oldest reservation left, else to `seq`, by compare-and-set on the meta
 * record, so a delivery and a fetch start are serialised. A source with no meta record reads 0.
 */
export async function beginRead(
	deps: InboxDeps,
	sourceId: string,
): Promise<{ readMark: number; count: number; overflow: boolean }> {
	const now = deps.now();
	const next = await changeMeta(
		deps,
		sourceId,
		(meta) => {
			const inflight = meta.inflight.filter((e) => now - e.at <= PUSH_INFLIGHT_MAX_AGE_MS);
			const readMark = inflight.length > 0 ? Math.min(...inflight.map((e) => e.seq)) - 1 : meta.seq;
			return { ...meta, inflight, readMark };
		},
		false,
	);
	return next === null
		? { readMark: 0, count: 0, overflow: false }
		: { readMark: next.readMark, count: next.count, overflow: next.overflow };
}

/** The source's rows with `seq` up to `mark`, in `seq` order, `INBOX_PAGE` a page. */
export async function* pageRows(
	deps: Pick<InboxDeps, "hints">,
	sourceId: string,
	mark: number,
): AsyncGenerator<PushHintRow[]> {
	let after = 0;
	for (;;) {
		const page = await deps.hints.query({
			where: { sourceId, seq: { gt: after, lte: mark } },
			orderBy: { seq: "asc" },
			limit: INBOX_PAGE,
		});
		const rows = page.items.map((i) => i.data);
		if (rows.length === 0) return;
		yield rows;
		after = rows[rows.length - 1]?.seq ?? mark;
		if (rows.length < INBOX_PAGE) return;
	}
}

/**
 * What `ProviderFetchInput.push.pages()` yields: the record IDs of the rows up to `mark`, in
 * `seq` order, a page per 100 rows, each distinct ID once (an empty page is skipped).
 */
export async function* pages(
	deps: Pick<InboxDeps, "hints">,
	sourceId: string,
	mark: number,
): AsyncGenerator<readonly (string | number)[]> {
	const seen = new Set<string>();
	for await (const rows of pageRows(deps, sourceId, mark)) {
		const ids: (string | number)[] = [];
		for (const row of rows) {
			const key = JSON.stringify(row.recordId);
			if (seen.has(key)) continue;
			seen.add(key);
			ids.push(row.recordId);
		}
		if (ids.length > 0) yield ids;
	}
}

/** The fetch's plan (§4.3, §11.7 "Reading"): full, hint-only or list. */
export function pushPlan(input: {
	overflow: boolean;
	rows: number;
	fullDue: boolean;
}): "full" | "hint-only" | "list" {
	if (input.overflow || input.fullDue) return "full";
	return input.rows >= 1 && input.rows <= HINT_ONLY_MAX ? "hint-only" : "list";
}

/** Deletes the source's rows with `seq` up to `mark`, a page at a time; the rows deleted. */
async function deleteUpTo(deps: InboxDeps, sourceId: string, mark: number): Promise<number> {
	let deleted = 0;
	for (;;) {
		const page = await deps.hints.query({
			where: { sourceId, seq: { lte: mark } },
			orderBy: { seq: "asc" },
			limit: INBOX_PAGE,
		});
		if (page.items.length === 0) return deleted;
		const n = await deps.hints.deleteMany(page.items.map((i) => i.id));
		deleted += n;
		if (n === 0) return deleted;
	}
}

/** `count` from storage, written by compare-and-set with `change`; null without a meta record. */
async function recount(
	deps: InboxDeps,
	sourceId: string,
	change: (meta: PushMeta) => PushMeta = (meta) => meta,
): Promise<PushMeta | null> {
	const key = metaKey(sourceId);
	for (let attempt = 0; attempt < META_ATTEMPTS; attempt++) {
		const read = await deps.kv.getVersioned(key);
		if (!read) return null;
		const count = await deps.hints.count({ sourceId });
		const next = { ...change(metaOf(read.value)), count };
		if ((await deps.kv.compareAndSet(key, read.revision, next)).applied) return next;
	}
	throw new Error(`fluximporter: the push inbox of source ${sourceId} kept changing`);
}

/**
 * Drains at the start of a fetch (§11.4): deletes the rows with `seq` up to the committed
 * fetch's `inboxMark`, recomputes `count` by an indexed count, and clears `overflow` when the
 * committed fetch was full (`full`) and read up to `overflowSeq` or past it. Markers stay.
 */
export async function drainInbox(
	deps: InboxDeps,
	sourceId: string,
	mark: number,
	full: boolean,
): Promise<{ deleted: number; count: number; overflow: boolean }> {
	const deleted = await deleteUpTo(deps, sourceId, mark);
	const meta = await recount(deps, sourceId, (m) =>
		full && m.overflow && mark >= m.overflowSeq ? { ...m, overflow: false, overflowSeq: 0 } : m,
	);
	return { deleted, count: meta?.count ?? 0, overflow: meta?.overflow ?? false };
}

/** The committed fetch's `state` fields the inbox reads. */
export interface CommittedState {
	inboxMark?: unknown;
	startedAt?: unknown;
	fullAt?: unknown;
}

/** The committed fetch's `inboxMark`; null when it recorded none. */
export function inboxMarkOf(state: CommittedState | undefined): number | null {
	const mark = state?.inboxMark;
	return typeof mark === "number" && Number.isInteger(mark) && mark >= 0 ? mark : null;
}

/** Whether the committed fetch was full: `fullAt` equals `startedAt`. */
export function wasFull(state: CommittedState | undefined): boolean {
	return state?.fullAt !== undefined && state.fullAt === state.startedAt;
}

/** The hex digits a marker's hash starts with: the marker listing is read a digit at a time. */
const HEX_DIGITS = "0123456789abcdef";

/** The listing of a source's markers whose hash starts with `HEX_DIGITS[i]`: a sixteenth of them. */
const markerSlice = (sourceId: string, i: number) => `${markerPrefix(sourceId)}${HEX_DIGITS[i]}`;

/** Where a source's sweep got to, so a sweep cut short by its budget resumes there. */
export interface SweepProgress {
	step: "rows" | "markers";
	/** The next marker slice (0-15) in the "markers" step. */
	slice: number;
	/** The rows step deleted rows and `count` isn't recomputed yet (re-review Minor 2). */
	recount?: true;
}

/**
 * The retention sweep of one source (§11.4, §11.7 "The sweep"), in two steps that each leave a
 * consistent inbox when the sweep's budget cuts them short (`SweepBudgetSpent`), resuming from
 * `progress`:
 * 1. rows received more than 7 days ago, 100 at a time in `seq` order: an overflow is taken
 *    before a chunk holding a row above the committed `inboxMark` is deleted, then the markers
 *    still holding the chunk's `seq` values, then its rows; `count` is recomputed at the end;
 * 2. the markers at or below `readMark`, a sixteenth of the listing at a time.
 * The row scan stops at the first row received `PUSH_ROW_WRITE_LIMIT_MS` after the cutoff: no
 * later row can be older than the cutoff.
 */
export async function sweepInbox(
	deps: InboxDeps,
	sourceId: string,
	committedMark: number,
	progress: SweepProgress = { step: "rows", slice: 0 },
): Promise<{ deleted: number; count: number; overflow: boolean }> {
	let deleted = 0;
	if (progress.step === "rows") {
		const cutoff = deps.now() - INBOX_MAX_AGE_MS;
		const old: PushHintRow[] = [];
		let after = 0;
		scan: for (;;) {
			const page = await deps.hints.query({
				where: { sourceId, seq: { gt: after } },
				orderBy: { seq: "asc" },
				limit: INBOX_PAGE,
			});
			for (const { data } of page.items) {
				const received = Date.parse(data.receivedAt);
				if (received < cutoff) old.push(data);
				else if (received >= cutoff + PUSH_ROW_WRITE_LIMIT_MS) break scan;
			}
			if (page.items.length < INBOX_PAGE) break;
			after = page.items[page.items.length - 1]?.data.seq ?? after;
		}
		// Kept in the cursor before any row goes, so a run cut short recounts when it resumes.
		if (old.length > 0) progress.recount = true;
		for (let i = 0; i < old.length; i += INBOX_PAGE) {
			const chunk = old.slice(i, i + INBOX_PAGE);
			// Unread rows: the overflow first, so a sweep cut short never loses a hint silently.
			if (chunk.some((r) => r.seq > committedMark)) {
				await changeMeta(deps, sourceId, (m) => withOverflow(m), false);
			}
			// The markers before their rows: cut short between the two, a row without its marker is
			// at worst read twice, while a marker without its row would hold back a later hint.
			for (const row of chunk) {
				const key = markerKey(sourceId, await markerHash(row.recordId));
				const read = await deps.kv.getVersioned<{ seq?: unknown }>(key);
				if (read && read.value?.seq === row.seq) {
					await deps.kv.compareAndDelete(key, read.revision);
				}
			}
			deleted += await deps.hints.deleteMany(chunk.map((r) => rowId(sourceId, r.seq)));
		}
		if (progress.recount) {
			await recount(deps, sourceId);
			delete progress.recount;
		}
		progress.step = "markers";
		progress.slice = 0;
	}
	const { readMark } = await readMeta(deps, sourceId);
	for (; progress.slice < HEX_DIGITS.length; progress.slice++) {
		for (const item of await deps.kv.list(markerSlice(sourceId, progress.slice))) {
			const seq = (item.value as { seq?: unknown } | null)?.seq;
			if (typeof seq === "number" && seq > readMark) continue;
			const read = await deps.kv.getVersioned<{ seq?: unknown }>(item.key);
			const held = read?.value?.seq;
			if (read && !(typeof held === "number" && held > readMark)) {
				await deps.kv.compareAndDelete(item.key, read.revision);
			}
		}
	}
	const meta = await readMeta(deps, sourceId);
	return { deleted, count: meta.count, overflow: meta.overflow };
}

/**
 * Turning push off (§11.7, D54): deletes the source's rows and keeps the meta record with
 * `readMark` at `seq`, `count` 0, no overflow, `inflight` and `recent` empty; the times stay.
 * `seq` never goes back, so every marker left is stale. Answers the rows deleted.
 */
export async function pushOff(deps: InboxDeps, sourceId: string): Promise<number> {
	const deleted = await deleteUpTo(deps, sourceId, Number.MAX_SAFE_INTEGER);
	await changeMeta(
		deps,
		sourceId,
		(meta) => ({
			...meta,
			readMark: meta.seq,
			count: 0,
			overflow: false,
			overflowSeq: 0,
			inflight: [],
			recent: [],
		}),
		false,
	);
	return deleted;
}

/**
 * Forgets a deleted source's inbox: its rows, markers, counters and meta record. Best effort for
 * the caller; the sweep deletes what is left of a source that is gone.
 */
export async function forgetInbox(deps: InboxDeps, sourceId: string): Promise<void> {
	await deleteUpTo(deps, sourceId, Number.MAX_SAFE_INTEGER);
	// The markers a sixteenth at a time; the meta record last, so a forget cut short resumes.
	const prefixes = [
		...Array.from(HEX_DIGITS, (_, i) => markerSlice(sourceId, i)),
		`${PUSH_RATE_PREFIX}${sourceId}:`,
		`${PUSH_UNVERIFIED_PREFIX}${sourceId}:`,
	];
	for (const prefix of prefixes) {
		for (const item of await deps.kv.list(prefix)) await deps.kv.delete(item.key);
	}
	await deps.kv.delete(metaKey(sourceId));
}

/** Thrown by a metered port once its sweep's budget is spent. */
export class SweepBudgetSpent extends Error {
	constructor() {
		super("fluximporter: the push sweep's budget for this run is spent");
		this.name = "SweepBudgetSpent";
	}
}

/** A count of storage operations a sweep may still make. */
export interface SweepBudget {
	left: number;
}

/**
 * `port` with each method call counted against `budget`: a call past it throws
 * `SweepBudgetSpent` before it runs, so a sweep makes at most `budget.left` calls (§11.7).
 */
export function metered<T extends object>(port: T, budget: SweepBudget): T {
	return new Proxy(port, {
		get(target, name, receiver) {
			const value = Reflect.get(target, name, receiver);
			if (typeof value !== "function") return value;
			return (...args: unknown[]) => {
				if (budget.left <= 0) throw new SweepBudgetSpent();
				budget.left--;
				return value.apply(target, args);
			};
		},
	});
}

/** Deletes per-minute counters older than 120 s (EmDash's KV has no expiry); the count deleted. */
export async function sweepCounters(deps: Pick<InboxDeps, "kv" | "now">): Promise<number> {
	const oldest = minuteOf(deps.now() - COUNTER_MAX_AGE_MS);
	let deleted = 0;
	for (const prefix of [PUSH_RATE_PREFIX, PUSH_UNVERIFIED_PREFIX]) {
		for (const item of await deps.kv.list(prefix)) {
			const minute = Number(item.key.slice(item.key.lastIndexOf(":") + 1));
			if (Number.isInteger(minute) && minute < oldest) {
				await deps.kv.delete(item.key);
				deleted++;
			}
		}
	}
	return deleted;
}

/**
 * The end-of-run re-mark's inbox test (§11.7, D54): a hint or an overflow came after what the
 * committed run read, so the meta record's `seq` is above its `inboxMark`.
 */
export function needsRemark(meta: PushMeta | null, inboxMark: number | null): boolean {
	return meta !== null && meta.seq > (inboxMark ?? 0);
}
