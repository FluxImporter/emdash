/**
 * The missing phase (spec M5c "The missing phase"). After a completed first pass, the owner's
 * entries that no record of the job had are first counted against the threshold, then moved to
 * Trash or unpublished. Each change is journalled before it is made, so `jobs/rollback` undoes
 * it. A dry run plans the same rows and changes nothing.
 */
import { outOfTime } from "./budget.js";
import {
	childView,
	emptyMapWarning,
	KEYLESS_CHILD_WARNING,
	milder,
	parentRef,
	removingMaps,
} from "./children.js";
import { counterFor, storedRow, warnedRow } from "./counters.js";
import { linkBefore } from "./journal.js";
import { ownerOf } from "./owner.js";
import { ContentWriteError, type EntrySnapshot, JOB_LEVEL_WRITE_ERRORS } from "./ports.js";
import { COST_CALL, COST_READ, LookupCache } from "./resolve.js";
import { decodeRev } from "./revs.js";
import { holdsScheduled, sweptSince } from "./rules.js";
import { type ChildMap, childLocaleOf, childTemplateOf } from "./template.js";
import {
	bump,
	CASCADE_SLOTS,
	CASCADE_SPAN,
	type ChildMissingState,
	cascadeSeq,
	type EngineDeps,
	fromMissing,
	iso,
	type Job,
	type JournalEntry,
	journalKey,
	type LinkRow,
	linkKey,
	type MissingAction,
	type MissingState,
	type RecordError,
	type RecordRow,
	type RowFields,
	recordKey,
} from "./types.js";

type Outcome = { done: boolean };

/** Keys per seen query: D1 binds at most 100 parameters a query (spec F13). */
export const MISSING_PAGE = 50;
/** Links per query: the plugin storage maximum (spec F10). */
const LINK_PAGE = 100;
/**
 * What the phase charges for one content read (`content.get`, `getIncludingTrashed`), in place of
 * `COST_READ`: on D1 a get runs about 12 queries, 14 with references (spec Ruling 32), and the
 * phase's budget must stay faithful to D1, since a batch that finds every link seen pages on
 * until the budget stops it.
 */
export const COST_MISSING_READ = 12;
/** A trash and an unpublish cost what a rollback's do (`COST_DELETE`, `STEP_COST.unpublish`). */
const COST_TRASH = COST_READ * 5;
const COST_UNPUBLISH = 15;
/** What one decided entry may cost the act stage: two reads, six storage calls and a trash. */
const ACT_RESERVE = COST_MISSING_READ * 2 + COST_CALL * 6 + COST_TRASH;
/** What the child step's count stage keeps for one more parent: its two queries and a read. */
const COUNT_RESERVE = COST_CALL * 2 + COST_MISSING_READ;
/**
 * Link pages one batch takes, in either stage (spec Ruling 32). On Workers a page holds at most
 * the batch's cap of links (40 counted, 10 decided), and a page whose links are all seen costs
 * about two D1 queries (the links query and one seen query). Worst cases on D1, with about 60
 * queries for the batch's own job, lease and row bookkeeping:
 * - count: 20 pages × 2 + 40 reads × 14 (a get with references) + 60 = 660 queries;
 * - act: 20 pages × 2 + 10 entries × 70 (the spec's upper figure for an unpublish with its read,
 *   lock check, journal row, row saves and link put) + 60 = 800 queries;
 * both under the 900 the caps keep (spec F13). The lookup budget binds earlier on the act stage
 * (an act page fits only at 48 spent or less of `WORKERS_LOOKUP_BUDGET`'s 600, so about 24 all-seen
 * pages), the page cap on the count stage and wherever the budget is unlimited (Node).
 */
export const MISSING_PAGES_PER_BATCH = 20;

/** The messages of the `unchanged` missing rows (spec "Verdicts", "Act stage"), by code. */
export const MISSING_MESSAGES = {
	missing_gone: "Nothing to do: the entry no longer exists or is in Trash",
	missing_edited:
		"Left alone: the entry changed after the import last wrote it (an editor or another process)",
	missing_pending: "Left alone: the entry has a draft or a schedule that is not live",
	missing_not_live: "Nothing to do: the entry is not published",
	missing_has_translations: "Left alone: the entry has translations that are still active",
	missing_over_count:
		"Left alone: more entries were missing than when the import counted them; run the import again",
} as const;
export type MissingCode = keyof typeof MISSING_MESSAGES;

const LOCKED_MESSAGE = "Not changed: the entry is being edited (locked)";
const CHANGED_MESSAGE = "Not changed: the entry changed since it was read";
export const UNVERIFIED_MESSAGE =
	"Maybe changed: the import stopped while changing this entry and cannot tell whether someone changed it since";
const blockedMessage = (message: string) => `Not changed: a plugin refused: ${message}`;

/** The ULID form (`ulidx`): 10 characters of milliseconds, then 16 of randomness. */
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Whether a link's job was created after this one (spec Ruling 11, plan Ruling 1): its ID sorts
 * after this job's, or both are ULIDs of the same millisecond, which `ulid()` does not order
 * (plan Fact V6). Such a link is not this job's to judge.
 */
export function laterJob(linkJob: string | undefined, jobId: string): boolean {
	if (linkJob === undefined || linkJob === jobId) return false;
	if (linkJob > jobId) return true;
	return ULID.test(linkJob) && ULID.test(jobId) && linkJob.slice(0, 10) === jobId.slice(0, 10);
}

/** A link the phase counts and may act on: not marked, and not written by a later job. */
export function isCandidate(link: LinkRow, job: Job): boolean {
	return link.missing === undefined && !laterJob(link.jobId, job.id);
}

function skip(job: Job, fromSeq: number, warning: string): Outcome {
	job.missing = {
		stage: "done",
		fromSeq,
		owned: 0,
		found: 0,
		rows: 0,
		removed: 0,
		verdict: "skipped",
	};
	job.warnings = [...(job.warnings ?? []), warning];
	return { done: true };
}

/**
 * After a completed first pass (spec "When it runs"): enters the phase when the job has a
 * threshold, every first-pass record had a readable key, and at least one had a key. Otherwise
 * the job completes now, with a warning when the phase was skipped.
 */
export function enterMissing(job: Job): Outcome {
	if (job.missingLimit === undefined || job.missingLimit === false) return { done: true };
	const fromSeq = job.cursor.seq;
	const unkeyed = job.unkeyed ?? 0;
	if (unkeyed > 0) {
		return skip(
			job,
			fromSeq,
			unkeyed === 1
				? "Missing entries were not checked: 1 record had no readable key (or was skipped by the reader), so its entry may be in the feed"
				: `Missing entries were not checked: ${unkeyed} records had no readable key (or were skipped by the reader), so their entries may be in the feed`,
		);
	}
	const c = job.counters;
	if (c.created + c.updated + c.unchanged + c.locked + c.conflict + c.failed <= unkeyed) {
		return skip(
			job,
			fromSeq,
			"Missing entries were not checked: the import read no record with a key",
		);
	}
	job.phase = "missing";
	job.missing = { stage: "count", fromSeq, owned: 0, found: 0, rows: 0, removed: 0 };
	return { done: false };
}

/** One batch of the phase: a count batch or an act batch. */
export async function missingPass(
	deps: EngineDeps,
	job: Job,
	started: number,
	limit: number,
	cache: LookupCache,
): Promise<Outcome> {
	const m = job.missing;
	if (m === undefined || m.stage === "done") return { done: true };
	return m.stage === "count"
		? countStage(deps, job, m, started, limit, cache)
		: actStage(deps, job, m, started, limit, cache);
}

/** One page of the owner's links in the template's collection and locale (spec "Candidates"). */
function linkPage(
	deps: EngineDeps,
	job: Job,
	cursor: string | undefined,
	limit: number,
	cache: LookupCache,
) {
	const { collection, locale } = job.template;
	cache.spend(COST_CALL);
	return deps.links.query({
		where: { owner: ownerOf(job), collection, locale },
		limit,
		...(cursor === undefined ? {} : { cursor }),
	});
}

/**
 * Whether the batch takes another page of `size` links after its first `pages` (spec "Bounded
 * work"): fewer than `MISSING_PAGES_PER_BATCH` were taken, the batch's limit leaves room for one,
 * and the budget covers the page's links query and seen queries plus `each` for every link on
 * it. A batch always takes its first page, whatever it finds, so the phase moves on; a seen
 * candidate costs no read, so without the queries' cost a spent budget would not stop the paging.
 */
function fits(cache: LookupCache, pages: number, size: number, each: number): boolean {
	if (pages >= MISSING_PAGES_PER_BATCH || size <= 0) return false;
	const queries = COST_CALL * (1 + Math.ceil(size / MISSING_PAGE));
	return cache.budget - cache.spent >= queries + each * size;
}

type Seen = {
	/** A first-pass row of the job has the key: the entry is in the feed. */
	imported: boolean;
	/** This phase's latest row for the key (crash repair, Task 5); null when none. */
	own: RecordRow | null;
};

/** The job's rows with the candidates' keys, `MISSING_PAGE` keys a query (spec "Candidates"). */
async function seenOf(
	deps: EngineDeps,
	job: Job,
	fromSeq: number,
	keys: readonly string[],
	cache: LookupCache,
): Promise<Map<string, Seen>> {
	const out = new Map<string, Seen>();
	for (let i = 0; i < keys.length; i += MISSING_PAGE) {
		const chunk = keys.slice(i, i + MISSING_PAGE);
		let cursor: string | undefined;
		do {
			cache.spend(COST_CALL);
			const page = await deps.records.query({
				where: { jobId: job.id, sourceKey: { in: chunk } },
				limit: LINK_PAGE,
				...(cursor === undefined ? {} : { cursor }),
			});
			for (const { data } of page.items) {
				// Task 41: a child's key is in its own collection, not the template's.
				if (data.sourceKey === null || data.childMap !== undefined) continue;
				const seen = out.get(data.sourceKey) ?? { imported: false, own: null };
				if (data.seq < fromSeq) seen.imported = true;
				else if (seen.own === null || data.seq > seen.own.seq) seen.own = data;
				out.set(data.sourceKey, seen);
			}
			cursor = page.hasMore ? page.cursor : undefined;
		} while (cursor !== undefined);
	}
	return out;
}

/**
 * The count stage (spec "Count stage"): pages the owner's links, tallies the candidates
 * (`owned`) and the unseen ones whose entry exists (`found`), one `content.get` each (plan
 * Ruling 3), whole pages only (plan Ruling 4). Refuses as a whole on a candidate from another
 * URL source (Ruling 27); at the end, applies the threshold.
 */
async function countStage(
	deps: EngineDeps,
	job: Job,
	m: MissingState,
	started: number,
	limit: number,
	cache: LookupCache,
): Promise<Outcome> {
	const { collection, locale } = job.template;
	let reads = 0;
	let pages = 0;
	for (;;) {
		const size = Math.min(LINK_PAGE, limit - reads);
		if (pages > 0 && !fits(cache, pages, size, COST_MISSING_READ)) return { done: false };
		const page = await linkPage(deps, job, m.cursor, Math.max(1, size), cache);
		pages++;
		const candidates = page.items.map((i) => i.data).filter((link) => isCandidate(link, job));
		const foreign = candidates.find(
			(link) => link.ownerSource !== undefined && link.ownerSource !== job.sourceId,
		);
		if (foreign?.ownerSource !== undefined) {
			delete m.cursor;
			m.stage = "done";
			m.verdict = "refused";
			job.warnings = [
				...(job.warnings ?? []),
				`Missing entries were left alone: owner ${ownerOf(job)} also has entries created from another saved source (${foreign.ownerSource}); give each feed its own owner`,
			];
			return { done: true };
		}
		const seen = await seenOf(
			deps,
			job,
			m.fromSeq,
			candidates.map((l) => l.sourceKey),
			cache,
		);
		// The page's tallies reach the job only with its cursor (spec "Crash repair"): an error
		// part way saves neither, so the page is counted again, once.
		let found = 0;
		for (const link of candidates) {
			if (seen.get(link.sourceKey)?.imported) continue;
			cache.spend(COST_MISSING_READ);
			reads++;
			if ((await deps.content.get(collection, locale, link.entryId)) !== null) found++;
		}
		m.owned += candidates.length;
		m.found += found;
		if (!page.hasMore || page.cursor === undefined) return { done: finishCount(job, m) };
		m.cursor = page.cursor;
		if (outOfTime(deps, job, started)) return { done: false };
	}
}

/**
 * The threshold (spec "Count stage", Rulings 22, 23, 29 M4): refused when `found × 100 >
 * maxPercent × base`, `base` the candidates less this job's creates (a dry run's creates made no
 * links). A real refusal ends the phase; a dry run still plans the rows (Ruling 16). Returns
 * whether the job is done.
 */
function finishCount(job: Job, m: MissingState): boolean {
	delete m.cursor;
	if (m.found === 0) {
		m.stage = "done";
		m.verdict = "act";
		return true;
	}
	const maxPercent =
		job.missingLimit === false || job.missingLimit === undefined ? 0 : job.missingLimit.maxPercent;
	const base = job.dryRun ? m.owned : m.owned - job.counters.created;
	if (m.found * 100 > maxPercent * base) {
		const p = base > 0 ? Math.ceil((m.found * 100) / base) : 100;
		const owner = ownerOf(job);
		const what = `${m.found} of the ${base} entries owner ${owner} created before this import are not in the feed (${p}%), more than the limit of ${maxPercent}%`;
		const how = `Check the feed, then import it again with the job option missing: { maxPercent: ${p} } to apply it (with force: true for an unchanged URL source).`;
		job.warnings = [
			...(job.warnings ?? []),
			job.dryRun
				? `Missing entries: ${what}, so a real run would leave them alone. ${how}`
				: `Missing entries were left alone: ${what}. ${how}`,
		];
		m.verdict = "refused";
		if (!job.dryRun) {
			m.stage = "done";
			return true;
		}
	} else {
		m.verdict = "act";
	}
	m.stage = "act";
	return false;
}

/** What the act stage needs about the job and the link it decides. */
type ActCtx = {
	deps: EngineDeps;
	job: Job;
	/** The removals counted against (`removed` never past `found`). */
	m: Tally;
	link: LinkRow;
	action: MissingAction;
	cache: LookupCache;
	/** Task 41: a child's map, parent key and parent link, which its rows name; `job` is its view. */
	child?: ChildNames;
};

type ChildNames = { map: string; parentKey: string; parentLinkId: string };

/** What a decided row counts toward besides the job's counters. */
type Tally = { found: number; removed: number };

/**
 * The act stage (spec "Act stage"): pages the candidates again and decides each unseen one
 * again, one row each after the import's rows, at most `limit` a batch, whole pages only.
 */
async function actStage(
	deps: EngineDeps,
	job: Job,
	m: MissingState,
	started: number,
	limit: number,
	cache: LookupCache,
): Promise<Outcome> {
	const action = actionOf(job);
	const work: Work = { units: await repair(deps, job, m, cache, true) };
	// Task 41: a parent removed in an earlier batch whose children are not all decided yet.
	if (!(await cascade(deps, job, m, action, cache, limit, work))) return { done: false };
	let pages = 0;
	for (;;) {
		const size = Math.min(LINK_PAGE, limit - work.units);
		// `repair` may have settled the batch's whole limit: no page then, so no entry past it.
		if (size <= 0) return { done: false };
		if (pages > 0 && !fits(cache, pages, size, ACT_RESERVE)) return { done: false };
		const page = await linkPage(deps, job, m.cursor, size, cache);
		pages++;
		const candidates = page.items.map((i) => i.data).filter((link) => isCandidate(link, job));
		const seen = await seenOf(
			deps,
			job,
			m.fromSeq,
			candidates.map((l) => l.sourceKey),
			cache,
		);
		for (const link of candidates) {
			const s = seen.get(link.sourceKey);
			if (s?.imported) continue;
			// A row this phase already decided; `repair` settled a `writing` one.
			if (s?.own) continue;
			// Task 41: cascaded children may have taken the batch's room; the page is read again.
			if (work.units >= limit || (work.units > 0 && cache.budget - cache.spent < ACT_RESERVE)) {
				return { done: false };
			}
			const seq = m.fromSeq + m.rows;
			const row = await decideNew({ deps, job, m, link, action, cache }, seq);
			m.rows++;
			work.units++;
			// Task 41 (§13.4 "With its parent"): the children go only once the parent went.
			if (row.status === "removed" || row.status === "planned") {
				m.cascade = { seq, sourceKey: link.sourceKey, entryId: link.entryId, next: 0 };
				if (!(await cascade(deps, job, m, action, cache, limit, work))) return { done: false };
			}
		}
		if (!page.hasMore || page.cursor === undefined) {
			delete m.cursor;
			m.stage = "done";
			return { done: true };
		}
		m.cursor = page.cursor;
		if (outOfTime(deps, job, started)) return { done: false };
	}
}

function actionOf(job: Job): MissingAction {
	const action = job.template.rules?.missing?.action;
	if (action === undefined) throw new Error(`Job ${job.id} has no rules.missing`);
	return action;
}

/**
 * The rows a stopped batch saved past the saved `rows` (spec "Crash repair", Ruling 29 M1): its
 * release was lost, so they are counted here, on the job's counters and on `removed`, and the
 * next seq follows the last of them, so none is overwritten. A `writing` row among them is
 * settled (`settleWriting`); with `restart`, one whose call did not land is decided again at its
 * seq. Returns how many `writing` rows it settled.
 */
async function repair(
	deps: EngineDeps,
	job: Job,
	m: MissingState | ChildMissingState,
	cache: LookupCache,
	restart: boolean,
): Promise<number> {
	let settled = 0;
	// Rows at whole seqs below `counted` are counted. Task 41: a parent's cascaded children sit
	// just below its row, so the rows a lost release left start at the pending cascade's next
	// child, or just below the next parent's seq.
	const counted = m.fromSeq + m.rows;
	const phase = "owned" in m ? m : null;
	const pending = phase?.cascade;
	const from =
		pending === undefined ? counted - CASCADE_SPAN : cascadeSeq(pending.seq, pending.next);
	let children = pending === undefined ? null : { seq: pending.seq, next: pending.next };
	let cursor: string | undefined;
	do {
		cache.spend(COST_CALL);
		const page = await deps.records.query({
			where: { jobId: job.id, seq: { gte: from } },
			orderBy: { seq: "asc" },
			limit: LINK_PAGE,
			...(cursor === undefined ? {} : { cursor }),
		});
		for (const { data: row } of page.items) {
			if (Number.isInteger(row.seq) && row.seq < counted) continue;
			let status = row.status;
			if (row.status === "writing") {
				const fields = await settleWriting(deps, job, m, row, cache, restart);
				// Without `restart`, a row left `writing` stays past `rows`, for a resume to settle.
				if (fields === null && !restart) return settled;
				if (fields !== null) status = fields.status;
				settled++;
			} else tally(job, tallyOf(job, m, row), row);
			if (phase !== null && row.childMap !== undefined) {
				// A cascaded child: its parent's row follows it, at the next whole seq.
				const parentSeq = Math.ceil(row.seq);
				const index =
					Math.round((row.seq - parentSeq + CASCADE_SPAN) * (CASCADE_SLOTS / CASCADE_SPAN)) - 1;
				if (children?.seq !== parentSeq) children = { seq: parentSeq, next: 0 };
				children.next = Math.max(children.next, index + 1);
			} else if (phase !== null && row.sourceKey !== null && row.entryId !== null) {
				if (status === "removed" || status === "planned") {
					const next = children?.seq === row.seq ? children.next : 0;
					phase.cascade = { seq: row.seq, sourceKey: row.sourceKey, entryId: row.entryId, next };
				}
			}
			m.rows = Math.max(m.rows, Math.ceil(row.seq + 1 - m.fromSeq));
		}
		cursor = page.hasMore ? page.cursor : undefined;
	} while (cursor !== undefined);
	// The pending cascade's parent is counted already, so its row above was passed over: the
	// cascaded rows a lost release left still move its next index past them.
	const cascade = phase?.cascade;
	if (cascade !== undefined && children?.seq === cascade.seq) {
		cascade.next = Math.max(cascade.next, children.next);
	}
	return settled;
}

/**
 * A `writing` row a stopped batch left (spec "Crash repair"). Every write below is made only
 * while the key's link still names the row's entry, so a link a later import moved to another
 * entry is never stamped with this job's mark:
 * - the link names the entry and carries this job's mark: a stop after step 5's link put, before
 *   the row save; the row becomes `removed`;
 * - the link names the entry and is still a candidate: `landed` decides. Landed, it is finished
 *   at step 5, once; moved since, `missing_unverified` with its journal row kept. Not landed:
 *   with `restart`, the journal row is deleted and the entry decided again at the same seq (plan
 *   Ruling 14); without, the row is left for a resume;
 * - any other link, or none: the call may have landed on an entry the job can no longer prove,
 *   so `missing_unverified`, no link put, and the journal row stays for a rollback.
 * Returns the row it settled as, null when it was not settled.
 */
async function settleWriting(
	deps: EngineDeps,
	parentJob: Job,
	parentM: Tally,
	row: RecordRow,
	cache: LookupCache,
	restart: boolean,
): Promise<RowFields | null> {
	// Task 41: a child's row is settled in its map's view, with the action it was decided with.
	const child = childOfRow(parentJob, row);
	const job = child?.view ?? parentJob;
	const m = tallyOf(parentJob, parentM, row);
	const { collection, locale } = job.template;
	if (row.sourceKey === null) return null;
	const key = linkKey(collection, locale, row.sourceKey);
	const action = child?.action ?? actionOf(job);
	cache.spend(COST_CALL);
	const link = await deps.links.get(key);
	const sameEntry = link !== null && link.entryId === row.entryId;
	const marked = sameEntry && link.missing?.jobId === job.id;
	if (link === null || !(marked || (sameEntry && isCandidate(link, job)))) {
		const fields: RowFields = {
			status: "conflict",
			sourceKey: row.sourceKey,
			entryId: row.entryId,
			action,
			errors: [issue("missing_unverified", UNVERIFIED_MESSAGE)],
			...(child === null ? {} : child.named),
		};
		await saver({ deps, job }, row.seq)(fields);
		tally(job, m, fields);
		return fields;
	}
	const ctx: ActCtx = {
		deps,
		job,
		m,
		link,
		action,
		cache,
		...(child === null ? {} : { child: child.ctx }),
	};
	const save = saver(ctx, row.seq);
	let fields: RowFields | null;
	if (marked) {
		fields = rowOf(
			ctx,
			"removed",
			row.entryId,
			link.writtenRev === undefined ? {} : { writtenRev: link.writtenRev },
		);
	} else {
		try {
			fields =
				row.entryId === null || row.writtenRev === undefined
					? null
					: await landed(ctx, row.entryId, row.writtenRev);
		} catch (e) {
			if (!(e instanceof ContentWriteError) || JOB_LEVEL_WRITE_ERRORS.has(e.code)) throw e;
			fields = unverified(ctx, row.entryId);
		}
	}
	if (fields !== null) {
		await save(fields);
		tally(ctx.job, ctx.m, fields);
		return fields;
	}
	if (!restart) return null;
	cache.spend(COST_CALL);
	await deps.journal.delete(journalKey(job.id, key));
	return decideNew(ctx, row.seq);
}

/**
 * Whether a stopped call landed (spec "Crash repair"): its finished row, null when it did not
 * (the entry is active at the row's `writtenRev`), or a `missing_unverified` row for any other
 * state. For a trash that includes an entry active at another revision: an editor may have
 * restored it from Trash after the trash landed, so it is not decided again.
 */
async function landed(ctx: ActCtx, id: string, rev: string): Promise<RowFields | null> {
	const { deps, job, action, cache } = ctx;
	const { collection, locale } = job.template;
	cache.spend(COST_MISSING_READ);
	const active = await deps.content.get(collection, locale, id);
	if (action === "trash") {
		if (active !== null) return active.rev === rev ? null : unverified(ctx, id);
		// Plan Ruling 3: only here does the act stage look in Trash. Trash keeps `_rev` (spec F1).
		cache.spend(COST_MISSING_READ);
		const trashed = await deps.content.getIncludingTrashed(collection, locale, id);
		return trashed?.trashed === true && trashed.rev === rev
			? finish(ctx, id, rev)
			: unverified(ctx, id);
	}
	if (active === null) return unverified(ctx, id);
	if (active.rev === rev) return null;
	// An unpublish moves the version on by one and leaves a draft without a schedule (spec V2, F7).
	const now = decodeRev(active.rev);
	const was = decodeRev(rev);
	const unpublished =
		now !== null &&
		was !== null &&
		now.version === was.version + 1 &&
		active.status !== "published" &&
		active.scheduledAt === null;
	return unpublished ? finish(ctx, id, active.rev) : unverified(ctx, id);
}

function unverified(ctx: ActCtx, id: string | null): RowFields {
	return rowOf(ctx, "conflict", id, {
		errors: [issue("missing_unverified", UNVERIFIED_MESSAGE)],
	});
}

/**
 * Before a stopped job ends, cancelled or failed, or is rolled back (spec "Crash repair",
 * Ruling 29 M3): counts the rows a lost release left out and settles their `writing` rows, so a
 * trash that landed always carries its marked link (the rollback's ownership test needs the
 * mark). Nothing is decided anew. Returns whether the job's counters or phase moved.
 */
export async function settleStopped(deps: EngineDeps, job: Job): Promise<boolean> {
	if (!settles(job)) return false;
	// Task 41: the child step's rows follow the missing phase's.
	const m = job.childMissing?.stage === "act" ? job.childMissing : job.missing;
	if (m === undefined) return false;
	const rows = m.rows;
	await repair(deps, job, m, new LookupCache(), false);
	return m.rows !== rows;
}

/** Whether `settleStopped` has anything to do: a real import job in an act stage. */
export function settles(job: Job): boolean {
	return (
		job.kind !== "rollback" &&
		!job.dryRun &&
		job.phase === "missing" &&
		(job.childMissing === undefined || job.childMissing.stage === "done"
			? job.missing?.stage === "act"
			: job.childMissing.stage === "act")
	);
}

/**
 * The job warning of a cancel that left a running batch's calls to it (spec "Open issues"): a
 * trash that batch made without its mark can no longer be told apart by a later import.
 */
export const CANCEL_LIVE_WARNING =
	"Missing entries: the job was cancelled while one of its batches was running, so an entry that batch moved to Trash may not be marked; roll the job back, or restore such entries from Trash, before a feed that holds their keys is imported again, which would create them anew";

const SETTLE_FAILED_PREFIX =
	"Missing entries: the changes a stopped batch made could not be finished before the job failed";

/** The job warning of a failed job whose stopped changes could not be finished. */
const settleFailedWarning = (message: string) =>
	`${SETTLE_FAILED_PREFIX} (${message}); resume the job or roll it back`;

/**
 * The job's warnings with the settle-failed warning for `e`, in place of an earlier one: a job
 * that fails, is resumed and fails again keeps one, the latest.
 */
export function withSettleFailed(warnings: readonly string[] | undefined, e: unknown): string[] {
	const message = e instanceof Error ? e.message : String(e);
	return [
		...(warnings ?? []).filter((w) => !w.startsWith(`${SETTLE_FAILED_PREFIX} (`)),
		settleFailedWarning(message),
	];
}

/** Saves a missing row at `seq` (start and end 0: it reads no record). */
function saver(ctx: Pick<ActCtx, "deps" | "job">, seq: number) {
	const { deps, job } = ctx;
	return (fields: RowFields) =>
		deps.records.put(recordKey(job.id, seq), {
			jobId: job.id,
			seq,
			start: 0,
			end: 0,
			...storedRow(fields, deps),
		});
}

function rowOf(
	ctx: ActCtx,
	status: RowFields["status"],
	entryId: string | null,
	extra: Partial<RowFields> = {},
): RowFields {
	const named =
		ctx.child === undefined ? {} : { childMap: ctx.child.map, parentKey: ctx.child.parentKey };
	return { status, sourceKey: ctx.link.sourceKey, entryId, action: ctx.action, ...named, ...extra };
}

function unchanged(ctx: ActCtx, entryId: string | null, code: MissingCode): RowFields {
	const { action: _action, ...row } = rowOf(ctx, "unchanged", entryId);
	return { ...row, warnings: [{ code, message: MISSING_MESSAGES[code] }] };
}

const issue = (code: string, message: string): RecordError => ({ code, message });

/**
 * Counts a decided row on the job, and `removed` on the phase. A `missing_unverified` row is a
 * `conflict`, so it never counts toward `removed`: Ruling 20's bound (`removed` never past `found`) holds for the removals the phase can prove. A call that
 * threw or a stop it cannot tell apart from an editor's change may still have removed its entry.
 */
function tally(
	job: Job,
	m: Tally,
	row: Pick<RecordRow, "status" | "action" | "warnings" | "childMap">,
): void {
	const counter = counterFor(row);
	if (counter) bump(job.counters, counter);
	if (counter === "removed" || counter === "childrenRemoved") m.removed++;
	if (warnedRow(row)) job.warned = (job.warned ?? 0) + 1;
}

/** The tally a stopped row counts toward: a child's (Task 41) never counts toward the parents'. */
function tallyOf(job: Job, m: Tally, row: Pick<RecordRow, "childMap">): Tally {
	if (row.childMap === undefined) return m;
	const step = job.childMissing;
	return step !== undefined && step.stage !== "done" && m === step ? m : CHILD_TALLY();
}

/** A child decided with its parent (Task 41): the parent's threshold governs it, not a count. */
const CHILD_TALLY = (): Tally => ({ found: Number.POSITIVE_INFINITY, removed: 0 });

/**
 * Whether the entry is as the importer left it (spec "Editor safety", Ruling 8): at the link's
 * `writtenRev`, or published by EmDash's scheduler from the importer's schedule since (M5b),
 * which the scheduling job's journal row must still show (spec F16).
 */
async function importerLeft(ctx: ActCtx, entry: EntrySnapshot): Promise<boolean> {
	const { deps, job, link, cache } = ctx;
	if (entry.rev === link.writtenRev) return true;
	if (link.scheduledAt === undefined || link.jobId === undefined || !sweptSince(link, entry)) {
		return false;
	}
	cache.spend(COST_READ);
	const { collection, locale } = job.template;
	const journal = await deps.journal.get(
		journalKey(link.jobId, linkKey(collection, locale, link.sourceKey)),
	);
	return holdsScheduled(job, journal?.wrote, link.scheduledAt, entry);
}

/** The verdict table of spec "Verdicts", in its order; `null` acts. */
async function verdictOf(ctx: ActCtx, entry: EntrySnapshot | null): Promise<MissingCode | null> {
	const { deps, job, action, cache } = ctx;
	if (entry === null) return "missing_gone";
	if (!(await importerLeft(ctx, entry))) return "missing_edited";
	if (entry.hasDraft || entry.scheduledAt !== null) return "missing_pending";
	if (action === "unpublish" && entry.status !== "published") return "missing_not_live";
	if (action === "trash" && (entry.group ?? entry.id) === entry.id) {
		cache.spend(COST_CALL);
		const group = await deps.content.translations(job.template.collection, entry.id);
		if (group.some((t) => t.id !== entry.id)) return "missing_has_translations";
	}
	return null;
}

/**
 * Decides a candidate the phase has no row for yet (or a stopped one starts over), and saves its
 * row at `seq`. A left-alone row of a real run deletes the journal row under its key (plan
 * Ruling 14): a batch that stopped between the journal put and the `writing` row left one, and
 * sent no call. Returns the row.
 */
async function decideNew(ctx: ActCtx, seq: number): Promise<RowFields> {
	const { deps, job, m, link, action, cache } = ctx;
	const { collection, locale } = job.template;
	const save = saver(ctx, seq);
	let row: RowFields;
	try {
		cache.spend(COST_MISSING_READ);
		const entry = await deps.content.get(collection, locale, link.entryId);
		const code = await verdictOf(ctx, entry);
		let left: RowFields | null = null;
		if (entry === null || code !== null) {
			left = unchanged(ctx, entry?.id ?? null, code ?? "missing_gone");
		} else if (m.removed >= m.found) left = unchanged(ctx, entry.id, "missing_over_count");
		if (left !== null) {
			if (!job.dryRun) await dropJournal(ctx);
			// Task 41: a gone child is no longer its parent's, so later steps stop counting it.
			if (!job.dryRun && entry === null) await unlinkChild(ctx);
			row = left;
		} else if (entry === null) {
			throw new Error("unreachable: an act verdict without an entry");
		} else if (job.dryRun) {
			// Ruling 67: an entry the real run's `act` finds locked is reported locked here too, so
			// the dry run plans only the removals the real run makes.
			cache.spend(COST_CALL);
			row = (await deps.content.isLocked(collection, locale, entry.id))
				? rowOf(ctx, "locked", entry.id, { errors: [issue("locked", LOCKED_MESSAGE)] })
				: rowOf(ctx, "planned", entry.id, {
						changes: [
							{
								field: "status",
								before: entry.status,
								after: action === "trash" ? "trashed" : "draft",
							},
						],
					});
		} else row = await act(ctx, entry, seq, save);
	} catch (e) {
		// A read or lock check failed (a failed call is `send`'s): EmDash's code, as an import row.
		if (!(e instanceof ContentWriteError) || JOB_LEVEL_WRITE_ERRORS.has(e.code)) throw e;
		row = rowOf(ctx, "failed", link.entryId, { errors: [issue(e.code, e.message)] });
	}
	await save(row);
	tally(ctx.job, ctx.m, row);
	return row;
}

/** Task 41: drops a gone child's link from its parent (`parent`, `parentKey`); the rest stays. */
async function unlinkChild(ctx: ActCtx): Promise<void> {
	if (ctx.child === undefined || ctx.link.parent === undefined) return;
	const { parent: _parent, parentKey: _parentKey, ...link } = ctx.link;
	const { collection, locale } = ctx.job.template;
	ctx.cache.spend(COST_CALL);
	await ctx.deps.links.put(linkKey(collection, locale, link.sourceKey), link);
}

/**
 * A real run's act (spec "Act stage", steps 1-6): the lock, the journal row put if absent, the
 * `writing` row, the call, then the link with its mark.
 */
async function act(
	ctx: ActCtx,
	entry: EntrySnapshot,
	seq: number,
	save: (fields: RowFields) => Promise<void>,
): Promise<RowFields> {
	const { deps, job, link, action, cache } = ctx;
	const { collection, locale } = job.template;
	cache.spend(COST_CALL);
	if (await deps.content.isLocked(collection, locale, entry.id)) {
		await dropJournal(ctx);
		return rowOf(ctx, "locked", entry.id, { errors: [issue("locked", LOCKED_MESSAGE)] });
	}
	const key = journalKey(job.id, linkKey(collection, locale, link.sourceKey));
	const journal: JournalEntry = {
		jobId: job.id,
		seq,
		collection,
		locale,
		sourceKey: link.sourceKey,
		...(ctx.child === undefined
			? {}
			: {
					childMap: ctx.child.map,
					parent: { key: ctx.child.parentKey, linkId: ctx.child.parentLinkId },
				}),
		kind: action === "trash" ? "trash" : "update",
		entryId: entry.id,
		before: {
			link: linkBefore(link),
			rev: entry.rev,
			status: entry.status,
			scheduledAt: null,
			live: {},
		},
		at: iso(deps),
	};
	cache.spend(COST_CALL * 2);
	// A row an earlier, stopped attempt stored is this phase's own and is kept.
	await deps.journal.compareAndSet(key, null, journal);
	await save(rowOf(ctx, "writing", entry.id, { writtenRev: entry.rev }));
	return send(ctx, entry.id, entry.rev, key);
}

/** Deletes the journal row under the link's key: no call of this job's went out for it. */
async function dropJournal(ctx: ActCtx): Promise<void> {
	const { collection, locale } = ctx.job.template;
	ctx.cache.spend(COST_CALL);
	await ctx.deps.journal.delete(
		journalKey(ctx.job.id, linkKey(collection, locale, ctx.link.sourceKey)),
	);
}

/**
 * The call (step 4) and, when it landed, the link (step 5). A call that did not land deletes the
 * write-ahead journal row (Ruling 29 M2). A call that threw may have landed: `missing_unverified`,
 * and the journal row stays for a rollback; a job-level error fails the job, the row `writing`.
 */
async function send(ctx: ActCtx, id: string, rev: string, key: string): Promise<RowFields> {
	try {
		return await call(ctx, id, rev, key);
	} catch (e) {
		if (!(e instanceof ContentWriteError) || JOB_LEVEL_WRITE_ERRORS.has(e.code)) throw e;
		return unverified(ctx, id);
	}
}

async function call(ctx: ActCtx, id: string, rev: string, key: string): Promise<RowFields> {
	const { deps, job, action, cache } = ctx;
	const { collection, locale } = job.template;
	if (action === "trash") {
		cache.spend(COST_TRASH);
		const trashed = await deps.content.trash(collection, id);
		if (trashed.ok) return finish(ctx, id, rev);
		await deps.journal.delete(key);
		return trashed.reason === "blocked"
			? rowOf(ctx, "failed", id, {
					errors: [issue("missing_blocked", blockedMessage(trashed.message))],
				})
			: unchanged(ctx, id, "missing_gone");
	}
	cache.spend(COST_UNPUBLISH);
	const result = await deps.content.revertStep({ collection, locale, id, rev, step: "unpublish" });
	if (result.ok) return finish(ctx, id, result.state.rev);
	await deps.journal.delete(key);
	switch (result.reason) {
		case "blocked":
			return rowOf(ctx, "failed", id, {
				errors: [issue("missing_blocked", blockedMessage(result.message))],
			});
		case "locked":
			return rowOf(ctx, "locked", id, { errors: [issue("locked", LOCKED_MESSAGE)] });
		case "conflict":
			return rowOf(ctx, "conflict", id, { errors: [issue("missing_changed", CHANGED_MESSAGE)] });
	}
}

/**
 * Step 5: the link at the revision the entry now has (Trash keeps it, spec F1), naming this job,
 * with the mark; owner, fields, unconfirmed names and schedule as they were.
 */
async function finish(ctx: ActCtx, id: string, rev: string): Promise<RowFields> {
	const { deps, job, link, action } = ctx;
	const { collection, locale } = job.template;
	ctx.cache.spend(COST_CALL);
	await deps.links.put(linkKey(collection, locale, link.sourceKey), {
		...link,
		writtenRev: rev,
		jobId: job.id,
		missing: { jobId: job.id, action, at: iso(deps) },
	});
	return rowOf(ctx, "removed", id, { writtenRev: rev });
}

/**
 * Task 41: a stopped row of a child (the cascade's or the child step's), as `settleWriting`
 * settles it: its map's view of the job, the action it was decided with, and its names. Null for
 * a record's row.
 */
function childOfRow(
	job: Job,
	row: RecordRow,
): {
	view: Job;
	action: MissingAction;
	named: Pick<RowFields, "childMap" | "parentKey">;
	ctx: ChildNames;
} | null {
	const name = row.childMap;
	const map = name === undefined ? undefined : job.template.children?.[name];
	if (name === undefined || map === undefined) return null;
	const parentKey = row.parentKey ?? "";
	const { collection, locale } = job.template;
	return {
		view: childView(job, { name, template: childTemplateOf(job.template, map) }),
		action: row.action === "unpublish" ? "unpublish" : "trash",
		named: { childMap: name, parentKey },
		ctx: { map: name, parentKey, parentLinkId: linkKey(collection, locale, parentKey) },
	};
}

/** Task 41: a child map's view of the job, and the names its rows carry under `parent`. */
function childCtx(
	ctx: Pick<ActCtx, "deps" | "cache">,
	job: Job,
	name: string,
	map: ChildMap,
	parent: { sourceKey: string },
	link: LinkRow,
	action: MissingAction,
	m: Tally,
): ActCtx {
	const { collection, locale } = job.template;
	return {
		deps: ctx.deps,
		cache: ctx.cache,
		job: childView(job, { name, template: childTemplateOf(job.template, map) }),
		m,
		link,
		action,
		child: {
			map: name,
			parentKey: parent.sourceKey,
			parentLinkId: linkKey(collection, locale, parent.sourceKey),
		},
	};
}

/** One page of the links of the children a map wrote under a parent entry (§13.4). */
function childLinks(
	deps: EngineDeps,
	cache: LookupCache,
	ref: string,
	cursor: string | undefined,
	limit = LINK_PAGE,
): ReturnType<EngineDeps["links"]["query"]> {
	cache.spend(COST_CALL);
	return deps.links.query({
		where: { parent: ref },
		limit,
		...(cursor === undefined ? {} : { cursor }),
	});
}

/**
 * Task 41: for each of a map's child keys, whether a child of the map had it in this job (a row
 * a parent's processing wrote, in any pass), and whether a row of the step or the cascade that
 * began at `fromSeq` decided it already (`fromMissing`: the first parent's cascade sits below it).
 */
async function childSeen(
	deps: EngineDeps,
	job: Job,
	fromSeq: number,
	map: string,
	keys: readonly string[],
	cache: LookupCache,
): Promise<{ imported: Set<string>; decided: Set<string> }> {
	const imported = new Set<string>();
	const decided = new Set<string>();
	for (let i = 0; i < keys.length; i += MISSING_PAGE) {
		const chunk = keys.slice(i, i + MISSING_PAGE);
		let cursor: string | undefined;
		do {
			cache.spend(COST_CALL);
			const page = await deps.records.query({
				where: { jobId: job.id, sourceKey: { in: chunk } },
				limit: LINK_PAGE,
				...(cursor === undefined ? {} : { cursor }),
			});
			for (const { data } of page.items) {
				if (data.sourceKey === null || data.childMap !== map) continue;
				if (data.parentSeq !== undefined) imported.add(data.sourceKey);
				else if (fromMissing(data.seq, fromSeq)) decided.add(data.sourceKey);
			}
			cursor = page.hasMore ? page.cursor : undefined;
		} while (cursor !== undefined);
	}
	return { imported, decided };
}

/** What a batch of the act stage or the child step has decided (or, counting, read) so far. */
type Work = { units: number };

/**
 * Task 41 (§13.4 "With its parent"): once the act stage removed (or, in a dry run, planned) the
 * parent `m.cascade` names, each map's children linked to it get the milder of the parent's
 * action and the map's `missing`, one row each under the parent's threshold (they count toward
 * neither it nor the map's). Their rows sit just below the parent's (`cascadeSeq`), so a
 * rollback, newest first, restores the parent before them. A batch may stop among them, at its
 * limit or without room in its budget for one more: `m.cascade` keeps the parent for the next
 * batch, which passes over the children decided already. Returns whether the cascade finished.
 */
async function cascade(
	deps: EngineDeps,
	job: Job,
	m: MissingState,
	action: MissingAction,
	cache: LookupCache,
	limit: number,
	work: Work,
): Promise<boolean> {
	const pending = m.cascade;
	if (pending === undefined) return true;
	const maps = Object.entries(job.template.children ?? {}).flatMap(([name, map]) => {
		const childAction = milder(action, map.missing);
		return childAction === null ? [] : [{ name, map, childAction }];
	});
	for (const { name, map, childAction } of maps) {
		const ref = parentRef(job.template, name, map, pending.entryId);
		let cursor: string | undefined;
		do {
			const page = await childLinks(deps, cache, ref, cursor);
			const candidates = page.items.map((i) => i.data).filter((l) => isCandidate(l, job));
			const { imported, decided } = await childSeen(
				deps,
				job,
				m.fromSeq,
				name,
				candidates.map((l) => l.sourceKey),
				cache,
			);
			for (const child of candidates) {
				// A child this feed lists (under another parent, its write failed or locked) stays.
				if (imported.has(child.sourceKey) || decided.has(child.sourceKey)) continue;
				if (work.units >= limit || cache.budget - cache.spent < ACT_RESERVE) return false;
				if (pending.next + 1 >= CASCADE_SLOTS) {
					throw new Error(`Entry ${pending.entryId} has more children than one cascade can take`);
				}
				const c = childCtx(
					{ deps, cache },
					job,
					name,
					map,
					pending,
					child,
					childAction,
					CHILD_TALLY(),
				);
				await decideNew(c, cascadeSeq(pending.seq, pending.next));
				pending.next++;
				work.units++;
			}
			cursor = page.hasMore ? page.cursor : undefined;
		} while (cursor !== undefined);
	}
	delete m.cascade;
	return true;
}

/** The `maxPercent` of a child map without one (§13.4). */
export const CHILD_MAX_PERCENT = 25;

/**
 * Task 41 (§13.4 "When"): after the missing phase, or a first pass or retry that skipped it,
 * enters the child step for the pass's parents when a map removes children. Not for an agent's
 * job (which never trashes or unpublishes) or a rollback. Returns whether the job is done.
 */
export function enterChildStep(job: Job): Outcome {
	if (job.kind === "rollback" || job.origin === "agent") return { done: true };
	if (removingMaps(job.template).length === 0) return { done: true };
	const pass = job.childPass ?? 0;
	const prev = job.childMissing;
	if (prev?.pass === pass) return { done: prev.stage === "done" };
	const missingEnd = job.missing === undefined ? 0 : job.missing.fromSeq + job.missing.rows;
	const prevEnd = prev === undefined ? 0 : prev.fromSeq + prev.rows;
	const retry = job.phase === "retry";
	job.phase = "missing";
	job.childMissing = {
		pass,
		map: 0,
		stage: "count",
		fromSeq: Math.max(job.cursor.seq, missingEnd, prevEnd),
		rows: 0,
		nextSeq: 0,
		linked: 0,
		found: 0,
		removed: 0,
		...(retry ? { retry: true as const } : {}),
	};
	return { done: false };
}

/**
 * A batch of the child step: each removing map's count stage, then its act stage. The stages
 * share the batch's limit (entries read or decided, `Work`), and the batch moves to another stage
 * only with room for one more decided entry, as the act stage does, so one batch stays within
 * the Workers caps whatever stages it spans.
 */
export async function childStepPass(
	deps: EngineDeps,
	job: Job,
	started: number,
	limit: number,
	cache: LookupCache,
): Promise<Outcome> {
	const step = job.childMissing;
	if (step === undefined) return { done: true };
	const maps = removingMaps(job.template);
	const work: Work = { units: 0 };
	for (;;) {
		if (step.stage === "done") return { done: true };
		const entry = maps[step.map];
		if (entry === undefined) {
			step.stage = "done";
			return { done: true };
		}
		const [name, map] = entry;
		if (step.stage === "count" && step.nextSeq === 0 && !job.childListed?.includes(name)) {
			addWarning(job, emptyMapWarning(name));
			nextMap(step);
			continue;
		}
		const out =
			step.stage === "count"
				? await childCount(deps, job, step, name, map, limit, cache, work)
				: await childAct(deps, job, step, name, map, limit, cache, work);
		if (!out.done || outOfTime(deps, job, started)) return { done: false };
		const more = !stepDone(step) && maps[step.map] !== undefined;
		if (more && (work.units >= limit || cache.budget - cache.spent < ACT_RESERVE)) {
			return { done: false };
		}
	}
}

/** Whether the step is done; a function, so a stage the calls above moved is read afresh. */
function stepDone(step: ChildMissingState): boolean {
	return step.stage === "done";
}

function addWarning(job: Job, warning: string): void {
	if (!job.warnings?.includes(warning)) job.warnings = [...(job.warnings ?? []), warning];
}

function nextMap(step: ChildMissingState): void {
	step.map++;
	step.stage = "count";
	step.nextSeq = 0;
	delete step.linkCursor;
	step.linked = 0;
	step.found = 0;
	step.removed = 0;
	delete step.unseen;
	delete step.decided;
}

/** A parent row whose children the step judges for the map: read in the step's pass. */
function stepParent(
	row: RecordRow,
	step: ChildMissingState,
	name: string,
): (RecordRow & { sourceKey: string; entryId: string }) | null {
	if (row.childMap !== undefined || row.children?.pass !== step.pass) return null;
	if (row.children.maps[name] === undefined) return null;
	if (row.sourceKey === null || row.entryId === null) return null;
	return row as RecordRow & { sourceKey: string; entryId: string };
}

/**
 * Pages the job's first-pass rows from `step.nextSeq` and hands each parent the step judges to
 * `each`; a parent with a keyless child gets the job warning instead (§13.4 "Which parents").
 * `each` returns false to stop the batch at that parent, which the next batch reads again; so
 * does a budget below `reserve()` before any parent but the call's first.
 */
async function eachParent(
	deps: EngineDeps,
	job: Job,
	step: ChildMissingState,
	name: string,
	cache: LookupCache,
	each: (row: RecordRow & { sourceKey: string; entryId: string }) => Promise<boolean>,
	reserve: () => number = () => 0,
): Promise<Outcome> {
	let taken = 0;
	const room = () => taken === 0 || (!cache.exhausted && cache.budget - cache.spent >= reserve());
	for (let pages = 0; pages < MISSING_PAGES_PER_BATCH; pages++) {
		cache.spend(COST_CALL);
		const page = await deps.records.query({
			where: { jobId: job.id, seq: { gte: step.nextSeq, lt: job.cursor.seq } },
			orderBy: { seq: "asc" },
			limit: LINK_PAGE,
		});
		for (const { data: row } of page.items) {
			const parent = stepParent(row, step, name);
			if (parent?.children?.maps[name] === "keyless") addWarning(job, KEYLESS_CHILD_WARNING);
			else if (parent !== null) {
				if (!room() || !(await each(parent))) return { done: false };
				taken++;
			}
			step.nextSeq = Math.floor(row.seq) + 1;
		}
		if (!page.hasMore) return { done: true };
		if (cache.exhausted) return { done: false };
	}
	return { done: false };
}

/**
 * The count stage of a map (§13.4 "The threshold"), as the missing phase counts: the candidate
 * children of the parents read (`linked`), and the unseen ones whose entry exists (`found`), one
 * `content.get` each, and every unseen one read (`unseen`), which bounds the act stage's decides.
 * Reads stay within the batch's shared limit, and another parent is taken only with budget left
 * for its links and seen queries and a read (Task 42, Minor 15: a parent whose children are all
 * in the feed costs two queries, so a cap of `limit` parents slowed the scan tenfold). A parent's
 * child links are paged, and a stopped batch keeps the page it stopped at (`linkCursor`), so a
 * parent emptied of 1,000 children is counted across batches.
 */
async function childCount(
	deps: EngineDeps,
	job: Job,
	step: ChildMissingState,
	name: string,
	map: ChildMap,
	limit: number,
	cache: LookupCache,
	work: Work,
): Promise<Outcome> {
	const collection = map.collection;
	const locale = childLocaleOf(job.template, map);
	const out = await eachParent(
		deps,
		job,
		step,
		name,
		cache,
		async (row) => {
			const ref = parentRef(job.template, name, map, row.entryId);
			let cursor = step.linkCursor;
			do {
				const size = Math.min(LINK_PAGE, limit - work.units);
				if (size <= 0) return false;
				const page = await childLinks(deps, cache, ref, cursor, size);
				const candidates = page.items.map((i) => i.data).filter((l) => isCandidate(l, job));
				const keys = candidates.map((l) => l.sourceKey);
				const { imported } = await childSeen(deps, job, step.fromSeq, name, keys, cache);
				let found = 0;
				let read = 0;
				for (const link of candidates) {
					if (imported.has(link.sourceKey)) continue;
					cache.spend(COST_MISSING_READ);
					work.units++;
					read++;
					if ((await deps.content.get(collection, locale, link.entryId)) !== null) found++;
				}
				// A page's tallies reach the step with its cursor, so a stopped batch counts it once.
				step.linked += candidates.length;
				step.found += found;
				step.unseen = (step.unseen ?? 0) + read;
				cursor = page.hasMore ? page.cursor : undefined;
				if (cursor === undefined) delete step.linkCursor;
				else {
					step.linkCursor = cursor;
					if (cache.exhausted) return false;
				}
			} while (cursor !== undefined);
			return true;
		},
		() => COUNT_RESERVE,
	);
	if (!out.done) return out;
	const maxPercent = map.maxPercent ?? CHILD_MAX_PERCENT;
	if (step.found === 0) nextMap(step);
	else if (step.found * 100 > maxPercent * step.linked) {
		const p = Math.ceil((step.found * 100) / step.linked);
		const what = `${step.found} of the ${step.linked} ${name} of the records read are not in the feed (${p}%), more than the limit of ${maxPercent}%`;
		addWarning(job, job.dryRun ? `${what}, so a real run would leave them alone` : what);
		step.refused = [...(step.refused ?? []), name];
		// A dry run still plans the rows, as the missing phase's does (Ruling 16).
		if (job.dryRun) {
			step.stage = "act";
			step.nextSeq = 0;
		} else nextMap(step);
	} else {
		step.stage = "act";
		step.nextSeq = 0;
	}
	return { done: true };
}

/**
 * The act stage of a map (§13.4): each candidate child of a parent read that no child of the map
 * had the key of is decided as the missing phase decides an entry, with the map's action, one
 * row each after the step's earlier rows, within the batch's shared limit, and only with room in
 * the budget for one more (`ACT_RESERVE`); it takes another parent only with room for the
 * batch's remaining decides: the fewer of what the batch's limit leaves and the candidates the
 * count stage read that are not decided yet (Task 42, Minor 15), so a large feed with few
 * departures is scanned at the budget's rate, not about 24 parents a batch.
 */
async function childAct(
	deps: EngineDeps,
	job: Job,
	step: ChildMissingState,
	name: string,
	map: ChildMap,
	limit: number,
	cache: LookupCache,
	work: Work,
): Promise<Outcome> {
	const action: MissingAction = map.missing === "unpublish" ? "unpublish" : "trash";
	work.units += await repair(deps, job, step, cache, true);
	// As the missing phase's act stage reserves a page of decides (`fits`): another parent only
	// with room for the batch's remaining decides, so parents whose children are all in the feed
	// can't spend the budget the decides after them need.
	const reserve = () => {
		const left =
			step.unseen === undefined ? Number.POSITIVE_INFINITY : step.unseen - (step.decided ?? 0);
		return ACT_RESERVE * Math.max(1, Math.min(limit - work.units, left));
	};
	const out = await eachParent(
		deps,
		job,
		step,
		name,
		cache,
		async (row) => {
			const ref = parentRef(job.template, name, map, row.entryId);
			let cursor: string | undefined;
			do {
				const page = await childLinks(deps, cache, ref, cursor);
				const candidates = page.items.map((i) => i.data).filter((l) => isCandidate(l, job));
				const keys = candidates.map((l) => l.sourceKey);
				const seen = await childSeen(deps, job, step.fromSeq, name, keys, cache);
				for (const link of candidates) {
					if (seen.imported.has(link.sourceKey) || seen.decided.has(link.sourceKey)) continue;
					if (work.units >= limit || cache.budget - cache.spent < ACT_RESERVE) return false;
					const ctx = childCtx({ deps, cache }, job, name, map, row, link, action, step);
					await decideNew(ctx, step.fromSeq + step.rows);
					step.rows++;
					step.decided = (step.decided ?? 0) + 1;
					work.units++;
				}
				cursor = page.hasMore ? page.cursor : undefined;
			} while (cursor !== undefined);
			return true;
		},
		reserve,
	);
	if (out.done) nextMap(step);
	return out;
}
