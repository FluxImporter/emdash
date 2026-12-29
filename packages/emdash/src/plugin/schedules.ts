/** Schedules (M6b): rows, checks, the route services, scheduler writes and reconciliation. */
import type { PluginContext, StorageCollection } from "emdash";
import { kvCollection } from "../emdash/storage.js";
import { fingerprint } from "../engine/fingerprints.js";
import type { KvCollection } from "../engine/ports.js";
import type { Template } from "../engine/template.js";
import {
	type Job,
	type JobStatus,
	MISSING_MAX_PERCENT_DEFAULT,
	type MissingAction,
	type NotificationRecord,
	TOO_FEW_RECORDS,
} from "../engine/types.js";
import { FLUX_IMPORTER_ID } from "../meta.js";
import { isUrlKind } from "../sources/provider.js";
import { CRON_RULE, cronProblem } from "./cron-syntax.js";
import type { ScheduleNotify } from "./notify.js";
import { DRAFT_MODE, guardKeyOf, publishDefaultOf } from "./publish-guards.js";
import { type PushPins, pushUnpinnedKeys, withoutKeys } from "./push-pin.js";
import { syncRetentionTask } from "./retention.js";
import { type Page, page, ServiceError } from "./service.js";
import type { SourceRow } from "./sources.js";
import { type ChildCounts, redact } from "./summaries.js";
import { assertRevision, staleRevision, templateNotFound } from "./template-errors.js";
import {
	assertNameFreeIn,
	readSavedTemplate,
	type SavedTemplate,
	templateForSave,
} from "./templates.js";

/** One page holds every schedule for the pump and the list (spec Ruling 17). */
export const MAX_SCHEDULES = 20;
/** Run log entries kept per schedule, newest first (spec Ruling 42). */
export const RUN_LOG_SIZE = 20;
/** Attempts of a compare-and-set loop on a schedule row (spec "Writes"). */
export const WRITE_ATTEMPTS = 5;
/** A claim older than this with no job is a crashed launch (EmDash's stale-lock time, spec F6). */
export const LAUNCH_CLAIM_STALE_MS = 600_000;
export const PUMP_TASK = "pump";
export const PUMP_SCHEDULE = "*/10 * * * * *";
/**
 * A one-shot task at the earliest future due mark, set when only future marks wait (a deferred
 * push mark): it re-arms the pump then, so the pump isn't cancelled and re-armed every tick.
 */
export const PUMP_WAKE_TASK = "pump-wake";
export const SCHEDULE_DEFAULTS = { publish: true, batchSize: 50, budgetMs: 4_000 } as const;
/** Task 33: the random bytes of a push trigger's token (base64url, 43 characters). */
export const TRIGGER_TOKEN_BYTES = 32;
/** Task 33: after an accepted trigger, the next one for the schedule is refused this long. */
export const TRIGGER_INTERVAL_MS = 60_000;
/** Task 33: the header that carries the trigger's token (lowercase, as EmDash declares it). */
export const TRIGGER_HEADER = "x-flux-trigger-token";
/**
 * Ruling 36: the most bytes of a trigger's body EmDash reads; the body is ignored, so a CMS
 * webhook's JSON payload is accepted. A larger one is EmDash's own 413.
 */
export const TRIGGER_BODY_MAX_BYTES = 64 * 1024;
/** The trigger route's path on the site. */
export const TRIGGER_PATH = `/_emdash/api/plugins/${FLUX_IMPORTER_ID}/schedules/trigger`;

export type ScheduleMissing = false | "template" | { maxPercent: number };

export type PauseReason =
	| "template_gone"
	| "template_changed"
	| "source_gone"
	| "source_changed"
	| "creator_gone"
	| "invalid_template"
	| "credential_missing"
	| "url_blocked"
	| "too_large"
	| "too_many_pages"
	| "paging_other_host"
	| "fetch_failed"
	| "job_failed"
	| "cancelled"
	| "rolled_back"
	| "missing_refused"
	| "empty_feed"
	| "too_few_records";

export type { ScheduleNotify };

export interface RunEntry {
	jobId: string;
	/** When the job finished (its `updatedAt`). */
	at: string;
	outcome:
		| "completed"
		| "failed"
		| "cancelled"
		| "missing_refused"
		| "empty_feed"
		| "too_few_records";
	counters: {
		created: number;
		updated: number;
		unchanged: number;
		failed: number;
		conflict: number;
		locked: number;
		removed: number;
	};
	/**
	 * What the missing phase did to the `removed` entries: moved them to Trash or unpublished
	 * them (the template's `rules.missing.action`). Set when `removed` is not 0; absent on entries
	 * saved before 0.11.0.
	 */
	missingAction?: MissingAction;
	/**
	 * Task 42: a run of a template with children counts them apart, with the names of its child
	 * maps (template-format.md §13.3); absent otherwise and on entries saved before 0.12.0.
	 */
	children?: ChildCounts;
	/** The rollback job and when it was made (spec Ruling 42). */
	rolledBack?: { by: string; at: string };
	/** Task 31: who was emailed about the run, and whether it was sent; absent when no one. */
	notified?: { to: string; ok: boolean }[];
}

export interface ScheduleRow {
	id: string;
	name: string;
	templateId: string;
	templateRevision: number;
	sourceId: string;
	/** `sourcePinOf` the source when the schedule was armed (spec Ruling 40). */
	sourcePin: string;
	cron: string;
	publish: boolean;
	batchSize: number;
	/** Wall time per batch (spec Ruling 16). */
	budgetMs: number;
	/** Set exactly when the template has `rules.missing` (spec Ruling 12). */
	missing?: ScheduleMissing;
	/** Each job's `minRecords`: below it the run fails `TOO_FEW_RECORDS`. Absent: no count. */
	minRecords?: number;
	/** Task 31: who is emailed a run's summary and the alerts. Absent: no one. */
	notify?: ScheduleNotify;
	/**
	 * Task 31: the emails about launches that made no job (a job keeps its own), newest first,
	 * the last `NOTIFICATIONS_KEPT` alerts, each whole (all its recipients).
	 */
	notifications?: NotificationRecord[];
	enabled: boolean;
	pause?: { reason: PauseReason; at: string; jobId?: string };
	/**
	 * Set by `schedule-<id>`, `schedules/run` and a push delivery (`push`); consumed by a launch
	 * (spec Ruling 35). A busy launch drops a mark, except a push mark, which waits for the source
	 * to be free (connectors.md §11.7 "Marks").
	 */
	due?: { at: string; force?: true; push?: true };
	/** The launch claim only: set before the fetch, cleared once the launch ends (spec Ruling 38). */
	current?: { jobId: string; claimedAt: string };
	lastLaunch?: {
		at: string;
		outcome: "started" | "unchanged" | "busy" | "failed";
		jobId?: string;
		/** Codes only, never messages (spec Ruling 47). */
		errorCode?: string;
	};
	runs: RunEntry[];
	launchFailures: number;
	/**
	 * Task 33: the SHA-256 (hex) of the push trigger's token; absent, no trigger. The token itself
	 * is never stored, and the hash never leaves the row (`viewOf` leaves it out).
	 */
	triggerTokenHash?: string;
	/** Task 33: when the last trigger was accepted; the next comes `TRIGGER_INTERVAL_MS` later. */
	lastTriggerAt?: string;
	/** The user of the last create or update that enabled the schedule (spec Ruling 43). */
	armedBy: string;
	revision: number;
	createdAt: string;
	updatedAt: string;
	createdBy: string;
	updatedBy: string;
}

/**
 * What the routes return: the row without the trigger's hash, its task's next run (`null` while
 * disabled), and `trigger` while a push trigger is set (Task 33).
 */
export type ScheduleView = Omit<ScheduleRow, "triggerTokenHash"> & {
	nextRunAt: string | null;
	trigger?: true;
	/** With `trigger`: its URL on the site's configured address, when the site has one. */
	triggerUrl?: string;
};

/** `ctx.cron` (spec F1); always present in EmDash 1.2.0. */
export type CronPort = NonNullable<PluginContext["cron"]>;
type CronTask = Awaited<ReturnType<CronPort["list"]>>[number];

export interface ScheduleDeps {
	schedules: KvCollection<ScheduleRow>;
	jobs: KvCollection<Job>;
	templates: Pick<KvCollection<SavedTemplate>, "get">;
	sources: Pick<KvCollection<SourceRow>, "get">;
	cron: CronPort;
	/** The site problems of a template (M6a `siteCheck`), for the route's site. */
	templateProblems: (template: Template) => Promise<string[]>;
	now: () => number;
	newId: () => string;
	/** `ctx.log.warn`: a side effect that failed after a write applied (spec Ruling 89). */
	warn: (message: string) => void;
	/** `ctx.site.url`, the site's configured address, for the trigger URL (Task 33 fix 1). */
	siteUrl?: string | undefined;
	/** The push pins of the extension's receivers, which the source pin reads (connectors.md §11.6). */
	pushPins?: PushPins | undefined;
}

/**
 * The push trigger's URL on `siteUrl`'s origin; undefined when the site has no usable address,
 * so the admin falls back to its own origin.
 */
export function triggerUrlOf(siteUrl: string | undefined, id: string): string | undefined {
	if (!siteUrl) return undefined;
	try {
		const { origin } = new URL(siteUrl);
		if (origin === "null") return undefined;
		return `${origin}${TRIGGER_PATH}?id=${encodeURIComponent(id)}`;
	} catch {
		return undefined;
	}
}

export interface CreateScheduleInput {
	name: string;
	templateId: string;
	templateRevision: number;
	sourceId: string;
	cron: string;
	publish?: boolean | undefined;
	batchSize?: number | undefined;
	budgetMs?: number | undefined;
	missing?: ScheduleMissing | undefined;
	minRecords?: number | undefined;
	notify?: ScheduleNotify | undefined;
	enabled?: boolean | undefined;
}

export interface UpdateScheduleInput {
	id: string;
	revision: number;
	name?: string | undefined;
	templateId?: string | undefined;
	templateRevision?: number | undefined;
	sourceId?: string | undefined;
	cron?: string | undefined;
	publish?: boolean | undefined;
	batchSize?: number | undefined;
	budgetMs?: number | undefined;
	/** `null` removes it (only for a template without `rules.missing`). */
	missing?: ScheduleMissing | null | undefined;
	/** `null` removes it. */
	minRecords?: number | null | undefined;
	/** `null` removes it. */
	notify?: ScheduleNotify | null | undefined;
	enabled?: boolean | undefined;
}

const TASK_PREFIX = "schedule-";
const PAGE = 20;
/** Pages of unfinished jobs on a source `busyJob` reads before it fails closed (preflight F13). */
export const BUSY_SCAN_PAGES = 5;
/** The statuses of a job that has not finished (shared by the scheduler's modules, F17). */
export const UNFINISHED: readonly JobStatus[] = ["created", "running", "paused"];
export const iso = (ms: number): string => new Date(ms).toISOString();

export const scheduleTask = (id: string): string => `${TASK_PREFIX}${id}`;

export function scheduleIdOf(task: string): string | null {
	return task.startsWith(TASK_PREFIX) ? task.slice(TASK_PREFIX.length) : null;
}

/** The `schedules` storage collection declared in the plugin definition. */
export function schedulesCollection(
	storage: Record<string, StorageCollection | undefined>,
): KvCollection<ScheduleRow> {
	if (!storage.schedules)
		throw new Error("fluximporter: the schedules storage collection is missing");
	return kvCollection<ScheduleRow>(storage.schedules);
}

export function cronOf(ctx: Pick<PluginContext, "cron">): CronPort {
	if (!ctx.cron) throw new Error("fluximporter: EmDash's cron API is not available");
	return ctx.cron;
}

/** Schedules (or re-arms) the pump; an upsert (spec F3). */
export function armPump(cron: CronPort): Promise<void> {
	return cron.schedule(PUMP_TASK, { schedule: PUMP_SCHEDULE });
}

/**
 * The pin of a source: its URL and credential name (spec Ruling 40); a provider's source: its
 * kind and config, without the keys a fetch pinned (`pinnedKeys`), so a pin never pauses it, and
 * without the keys push owns when its kind has a push pin in `pins` (connectors.md §11.6), so
 * turning push on or off pauses nothing. Without `pins`, the pin older cores stored.
 */
export function sourcePinOf(
	source: Pick<SourceRow, "url" | "credential" | "kind" | "config" | "pinnedKeys">,
	pins: PushPins = {},
): Promise<string> {
	if (!isUrlKind(source.kind)) {
		const push = Object.hasOwn(pins, source.kind as string)
			? pins[source.kind as string]
			: undefined;
		const pinned = new Set(source.pinnedKeys ?? []);
		let config = Object.fromEntries(
			Object.entries(source.config ?? {}).filter(([key]) => !pinned.has(key)),
		);
		if (push) config = withoutKeys(config, new Set(pushUnpinnedKeys(push, config)));
		return fingerprint({ kind: source.kind, config });
	}
	return fingerprint({ url: source.url, credential: source.credential ?? null });
}

/**
 * Whether `pin` is `source`'s: "current" under the push rule (connectors.md §11.6), "older" as a
 * core before it stored it (every config key), false when the source changed.
 */
export async function pinOfSource(
	source: Pick<SourceRow, "url" | "credential" | "kind" | "config" | "pinnedKeys">,
	pin: string,
	pins: PushPins = {},
): Promise<"current" | "older" | false> {
	const current = await sourcePinOf(source, pins);
	if (current === pin) return "current";
	return (await sourcePinOf(source)) === pin ? "older" : false;
}

/**
 * Rewrites a schedule's older pin of its unchanged source to the push rule's (§11.6), while the
 * row still holds `from` and its claim is still `expected`, so a later push toggle pauses nothing.
 */
export async function keepPin(
	schedules: KvCollection<ScheduleRow>,
	id: string,
	expected: string | undefined,
	from: string,
	to: string,
): Promise<void> {
	await writeSchedule(schedules, id, expected, (r) =>
		r.sourcePin === from ? { ...r, sourcePin: to } : null,
	);
}

const notFound = (id: string) => new ServiceError("NOT_FOUND", `Schedule ${id} not found`, 404);

const busy = (id: string, jobId: string) =>
	new ServiceError(
		"SCHEDULE_BUSY",
		`Schedule ${id} is busy with job ${jobId}; wait for it to finish or cancel it`,
		409,
		{ jobId },
	);

const keptChanging = () =>
	new ServiceError("CONFLICT", "The schedule kept changing; try again", 409);

function disabled(row: ScheduleRow): ServiceError {
	const why = row.pause ? ` (paused: ${row.pause.reason})` : "";
	return new ServiceError(
		"SCHEDULE_DISABLED",
		`Schedule ${row.id} is disabled${why}; enable it first`,
		409,
	);
}

/** `SCHEDULE_CHANGED`, as templates answer `TEMPLATE_CHANGED` (M6a Ruling 6). */
function assertScheduleRevision(row: ScheduleRow, revision: number): void {
	if (row.revision !== revision) throw staleRevision("Schedule", row.id, row.revision, revision);
}

/**
 * The unfinished real import or rollback that reads `sourceId`'s data, if any (spec Ruling 33).
 * Dry runs never make a schedule busy; they are skipped here, not in the query (plan Ruling 2).
 * Bounded (preflight F13): past `BUSY_SCAN_PAGES` pages of unfinished dry runs the source counts
 * as busy, with the last dry run read standing in for the busy job.
 */
export async function busyJob(jobs: KvCollection<Job>, sourceId: string): Promise<Job | null> {
	let cursor: string | undefined;
	let last: Job | undefined;
	for (let pages = 0; pages < BUSY_SCAN_PAGES; pages++) {
		const result = await jobs.query({
			where: { feedSourceId: sourceId, status: { in: UNFINISHED } },
			limit: PAGE,
			...(cursor ? { cursor } : {}),
		});
		const real = result.items.find((i) => !i.data.dryRun);
		if (real) return real.data;
		last = result.items.at(-1)?.data ?? last;
		cursor = result.hasMore ? result.cursor : undefined;
		if (!cursor) return null;
	}
	return last ?? null;
}

/** A job the schedule launched that the pump has not finalized yet. */
export async function openJobOf(jobs: KvCollection<Job>, scheduleId: string): Promise<Job | null> {
	let cursor: string | undefined;
	do {
		const result = await jobs.query({
			where: { scheduled: "open" },
			limit: PAGE,
			...(cursor ? { cursor } : {}),
		});
		const mine = result.items.find((i) => i.data.scheduleId === scheduleId);
		if (mine) return mine.data;
		cursor = result.hasMore ? result.cursor : undefined;
	} while (cursor);
	return null;
}

export async function anyOpenJob(jobs: KvCollection<Job>): Promise<boolean> {
	return (await jobs.query({ where: { scheduled: "open" }, limit: 1 })).items.length > 0;
}

/** The job that keeps a route from changing the schedule: a launch in flight or an open job (plan Ruling 7). */
async function routeBusy(
	deps: Pick<ScheduleDeps, "jobs" | "now">,
	row: ScheduleRow,
): Promise<string | null> {
	const claim = row.current;
	if (claim && deps.now() - Date.parse(claim.claimedAt) < LAUNCH_CLAIM_STALE_MS) return claim.jobId;
	return (await openJobOf(deps.jobs, row.id))?.id ?? null;
}

async function assertNotBusy(
	deps: Pick<ScheduleDeps, "jobs" | "now">,
	row: ScheduleRow,
): Promise<void> {
	const jobId = await routeBusy(deps, row);
	if (jobId !== null) throw busy(row.id, jobId);
}

/**
 * A scheduler write (spec Rulings 34, 46): applies `change` to the newest row while
 * `current?.jobId` is still `expected`, retrying a lost compare-and-set. `revision` is left alone.
 * Null when the row is gone, `current` changed, `change` returned null or every attempt lost.
 */
export async function writeSchedule(
	schedules: KvCollection<ScheduleRow>,
	id: string,
	expected: string | undefined,
	change: (row: ScheduleRow) => ScheduleRow | null,
): Promise<ScheduleRow | null> {
	for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
		const read = await schedules.getVersioned(id);
		if (!read || read.value.current?.jobId !== expected) return null;
		const next = change(read.value);
		if (next === null) return null;
		if ((await schedules.compareAndSet(id, read.revision, next)).applied) return next;
	}
	return null;
}

/**
 * The row paused by a route (an Admin's cancel or rollback): disabled with this reason, which
 * replaces any pause already there (preflight F7: a route pause always wins); the claim and the
 * due mark go (plan Ruling 6).
 */
export function paused(
	row: ScheduleRow,
	reason: PauseReason,
	at: string,
	jobId?: string,
): ScheduleRow {
	const { current: _current, due: _due, ...rest } = row;
	return {
		...rest,
		enabled: false,
		pause: { reason, at, ...(jobId === undefined ? {} : { jobId }) },
	};
}

/**
 * The row paused by the scheduler itself (a launch's record, finalization and its repeat of a
 * route's pause): as `paused`, except that a pause already on the row is never overwritten
 * (coordinator rulings after Task 4 and on F7). Its reason, time and job stay, so an automatic
 * pause never hides an Admin's or an earlier cause.
 */
export function pausedKeeping(
	row: ScheduleRow,
	reason: PauseReason,
	at: string,
	jobId?: string,
): ScheduleRow {
	const next = paused(row, reason, at, jobId);
	return row.pause === undefined ? next : { ...next, pause: row.pause };
}

/** Marks a run log entry rolled back (spec Ruling 42). */
export function withRollback(row: ScheduleRow, jobId: string, by: string, at: string): ScheduleRow {
	return {
		...row,
		runs: row.runs.map((r) => (r.jobId === jobId ? { ...r, rolledBack: { by, at } } : r)),
	};
}

/**
 * Pauses a schedule from a route (spec Ruling 32: a cancel or rollback of its job), then cancels
 * its task; `mark` changes the row further. A route pause replaces any pause already there
 * (`paused`, preflight F7). False when the row is gone or every attempt lost.
 */
export async function pauseSchedule(
	deps: Pick<ScheduleDeps, "schedules" | "cron" | "now">,
	id: string,
	reason: PauseReason,
	jobId: string,
	mark: (row: ScheduleRow) => ScheduleRow = (row) => row,
): Promise<boolean> {
	const at = iso(deps.now());
	for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
		const read = await deps.schedules.getVersioned(id);
		if (!read) return false;
		const next = mark(paused(read.value, reason, at, jobId));
		if ((await deps.schedules.compareAndSet(id, read.revision, next)).applied) {
			await deps.cron.cancel(scheduleTask(id));
			return true;
		}
	}
	return false;
}

/**
 * The jobs the pump drives while they are `scheduled: "open"`: a schedule's (spec Ruling 80) and
 * a real rollback, which `jobs/rollback` opens so it finishes when no dialog drives it. Any other
 * open job is closed unrun.
 */
export function pumpDrives(job: Pick<Job, "origin" | "kind" | "dryRun">): boolean {
	return job.origin === "schedule" || (job.kind === "rollback" && !job.dryRun);
}

/**
 * Opens a new real rollback job to the pump (`scheduled: "open"`), after `createRollback` marked
 * its original: before that a pump batch could revert rows for a rollback that loses its race and
 * is deleted. Returns the opened row; null, changing nothing, for any other job or when every
 * attempt lost. A rollback that is not opened (one stored by 0.8 or earlier included) is driven
 * by `jobs/next` alone.
 */
export async function openRollback(jobs: KvCollection<Job>, id: string): Promise<Job | null> {
	for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
		const read = await jobs.getVersioned(id);
		if (!read) return null;
		const job = read.value;
		if (job.kind !== "rollback" || job.dryRun || job.scheduled !== undefined) return null;
		const opened: Job = { ...job, scheduled: "open" };
		if ((await jobs.compareAndSet(id, read.revision, opened)).applied) return opened;
	}
	return null;
}

/**
 * Reopens a finalized scheduled job or rollback that an Admin resumed or retried, and arms the
 * pump, so the pump drives it again (spec Ruling 38, plan Ruling 11). Returns the reopened row
 * (preflight F19); null, changing nothing, for any other job (a rollback never opened included)
 * or when every attempt lost.
 */
export async function reopenScheduled(
	jobs: KvCollection<Job>,
	cron: CronPort,
	id: string,
): Promise<Job | null> {
	for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
		const read = await jobs.getVersioned(id);
		if (!read || !pumpDrives(read.value) || read.value.scheduled !== "closed") return null;
		const reopened: Job = { ...read.value, scheduled: "open" };
		if ((await jobs.compareAndSet(id, read.revision, reopened)).applied) {
			await armPump(cron);
			return reopened;
		}
	}
	return null;
}

/**
 * The run log outcome of a finished scheduled job and the pause it causes (spec "Finalization",
 * plan Ruling 8). `TOO_FEW_RECORDS` (Task 30) is `too_few_records`, unless the count read no
 * record at all: that is an empty feed, as when no `minRecords` is set (Task 31).
 */
export function runVerdict(job: Job): { outcome: RunEntry["outcome"]; pause?: PauseReason } {
	if (job.status === "failed") {
		if (job.error?.code !== TOO_FEW_RECORDS) return { outcome: "failed", pause: "job_failed" };
		const read = (job.counted?.seq ?? job.cursor.seq) > 0;
		return read
			? { outcome: "too_few_records", pause: "too_few_records" }
			: { outcome: "empty_feed", pause: "empty_feed" };
	}
	if (job.status === "cancelled") return { outcome: "cancelled", pause: "cancelled" };
	// The first pass read no record: the engine skipped the missing phase (Fact E2).
	if ((job.missing?.fromSeq ?? job.cursor.seq) === 0) {
		return { outcome: "empty_feed", pause: "empty_feed" };
	}
	// Task 41 (§13.4): a child map's threshold pauses the schedule as the missing phase's does.
	if (job.missing?.verdict === "refused" || (job.childMissing?.refused?.length ?? 0) > 0) {
		return { outcome: "missing_refused", pause: "missing_refused" };
	}
	return { outcome: "completed" };
}

const triggerUrlField = (siteUrl: string | undefined, id: string) => {
	const triggerUrl = triggerUrlOf(siteUrl, id);
	return triggerUrl === undefined ? {} : { triggerUrl };
};

/** The view of a row: its known fields only, so nothing stored beside them is returned (spec Ruling 47). */
export function viewOf(
	row: ScheduleRow,
	tasks: readonly CronTask[],
	siteUrl?: string,
): ScheduleView {
	const task = row.enabled ? tasks.find((t) => t.name === scheduleTask(row.id)) : undefined;
	const { missing, minRecords, notify, notifications, pause, due, current, lastLaunch } = row;
	const { triggerTokenHash, lastTriggerAt } = row;
	return {
		id: row.id,
		name: row.name,
		templateId: row.templateId,
		templateRevision: row.templateRevision,
		sourceId: row.sourceId,
		sourcePin: row.sourcePin,
		cron: row.cron,
		publish: row.publish,
		batchSize: row.batchSize,
		budgetMs: row.budgetMs,
		...(missing === undefined ? {} : { missing }),
		...(minRecords === undefined ? {} : { minRecords }),
		...(notify === undefined ? {} : { notify }),
		...(notifications === undefined ? {} : { notifications }),
		enabled: row.enabled,
		...(pause === undefined ? {} : { pause }),
		...(due === undefined ? {} : { due }),
		...(current === undefined ? {} : { current }),
		...(lastLaunch === undefined ? {} : { lastLaunch }),
		...(triggerTokenHash === undefined ? {} : { trigger: true as const }),
		...(triggerTokenHash === undefined ? {} : triggerUrlField(siteUrl, row.id)),
		...(lastTriggerAt === undefined ? {} : { lastTriggerAt }),
		runs: row.runs,
		launchFailures: row.launchFailures,
		armedBy: row.armedBy,
		revision: row.revision,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		createdBy: row.createdBy,
		updatedBy: row.updatedBy,
		nextRunAt: task?.nextRunAt ?? null,
	};
}

/** The template at `revision`, its shape and its site checks (spec "Behaviour" step 3, plan Ruling 13). */
async function checkedTemplate(
	deps: ScheduleDeps,
	id: string,
	revision: number,
): Promise<Template> {
	const row = await deps.templates.get(id);
	if (!row) throw templateNotFound("TEMPLATE_NOT_FOUND", id);
	assertRevision(id, row.revision, revision);
	const template = templateForSave(readSavedTemplate(row));
	const problems = await deps.templateProblems(template);
	if (problems.length > 0) {
		throw new ServiceError(
			"TEMPLATE_PROBLEMS",
			`Template ${id} does not fit the site; fix it before scheduling it`,
			409,
			{ problems },
		);
	}
	return template;
}

async function checkedSource(deps: ScheduleDeps, id: string): Promise<SourceRow> {
	const row = await deps.sources.get(id);
	if (!row) throw new ServiceError("SOURCE_NOT_FOUND", `Source ${id} not found`, 404);
	return row;
}

function checkCron(cron: string): void {
	const problem = cronProblem(cron);
	if (problem !== null) throw new ServiceError("INVALID_CRON", `${problem}. ${CRON_RULE}`, 400);
}

/** Spec Rulings 12, 13: required with `rules.missing`, refused without, never above it. */
function checkMissing(template: Template, missing: ScheduleMissing | undefined): void {
	const rule = template.rules?.missing;
	if (rule === undefined) {
		if (missing !== undefined) {
			throw new ServiceError(
				"INVALID_OPTIONS",
				"The template has no rules.missing; leave missing out",
				400,
			);
		}
		return;
	}
	if (missing === undefined) {
		throw new ServiceError(
			"MISSING_REQUIRED",
			'The template removes missing entries (rules.missing); set missing to false, "template" or { maxPercent }',
			400,
		);
	}
	const max = rule.maxPercent ?? MISSING_MAX_PERCENT_DEFAULT;
	if (typeof missing === "object" && missing.maxPercent > max) {
		throw new ServiceError(
			"INVALID_OPTIONS",
			`missing.maxPercent ${missing.maxPercent} is over the template's ${max}; a schedule can lower the threshold, never raise it`,
			400,
		);
	}
}

/**
 * EmDash's refusal of an expression fluximporter accepted (Fact E1) is `INVALID_CRON`, with its
 * message as it is. A date that never comes is refused with "Invalid cron expression or no future
 * run"; for some, such as `0 0 31 4,6,9,11 *`, croner's search for the next run overflows the
 * stack instead (`RangeError`, measured on EmDash 1.2.0's `nextCronTime`).
 */
async function scheduleTaskOf(
	cron: CronPort,
	row: Pick<ScheduleRow, "id" | "cron">,
): Promise<void> {
	try {
		await cron.schedule(scheduleTask(row.id), { schedule: row.cron, data: { scheduleId: row.id } });
	} catch (e) {
		if (
			e instanceof RangeError ||
			(e instanceof Error && /^Invalid (schedule|cron expression)/.test(e.message))
		) {
			throw new ServiceError("INVALID_CRON", e.message, 400);
		}
		throw e;
	}
}

/**
 * Puts the task back as the newest row says (plan Ruling 5): its expression while the row is
 * enabled, no task once it is disabled or gone. Best effort; reconciliation repairs the rest.
 */
async function resyncTask(deps: ScheduleDeps, id: string): Promise<void> {
	try {
		const newest = await deps.schedules.get(id);
		if (newest?.enabled) await scheduleTaskOf(deps.cron, newest);
		else await deps.cron.cancel(scheduleTask(id));
	} catch {
		// The caller's own error is the answer.
	}
}

/**
 * A side effect after a schedule write that applied (spec Ruling 89): a failure is logged redacted
 * and `fallback` stands in, so the caller learns the write happened. Reconciliation repairs a task.
 */
async function afterWrite<T>(
	deps: Pick<ScheduleDeps, "warn">,
	what: string,
	run: () => Promise<T>,
	fallback: T,
): Promise<T> {
	try {
		return await run();
	} catch (e) {
		deps.warn(
			`fluximporter: ${what} failed: ${redact(e instanceof Error ? e.message : String(e))}`,
		);
		return fallback;
	}
}

/** The view of a row just written; `nextRunAt` is null when the task list cannot be read. */
async function writtenView(
	deps: Pick<ScheduleDeps, "cron" | "warn" | "siteUrl">,
	row: ScheduleRow,
): Promise<ScheduleView> {
	const tasks = await afterWrite(deps, "listing the cron tasks", () => deps.cron.list(), []);
	return viewOf(row, tasks, deps.siteUrl);
}

/** Cancels a schedule's task after a write that applied; a failure is logged, never thrown. */
function cancelAfterWrite(deps: Pick<ScheduleDeps, "cron" | "warn">, id: string): Promise<void> {
	const cancel = () => deps.cron.cancel(scheduleTask(id));
	return afterWrite(deps, "cancelling the schedule's task", cancel, undefined);
}

/** `schedules/create` (spec "Behaviour"): every check before any write, in the spec's order. */
export async function createSchedule(
	deps: ScheduleDeps,
	user: string,
	input: CreateScheduleInput,
): Promise<ScheduleView> {
	const name = input.name.normalize("NFC");
	await assertNameFreeIn(deps.schedules, "schedule", name);
	if ((await deps.schedules.query({ limit: MAX_SCHEDULES })).items.length >= MAX_SCHEDULES) {
		throw new ServiceError(
			"SCHEDULE_LIMIT",
			`A site has at most ${MAX_SCHEDULES} schedules; delete one first`,
			409,
		);
	}
	const template = await checkedTemplate(deps, input.templateId, input.templateRevision);
	const source = await checkedSource(deps, input.sourceId);
	checkCron(input.cron);
	checkMissing(template, input.missing);
	const now = iso(deps.now());
	const row: ScheduleRow = {
		id: deps.newId(),
		name,
		templateId: input.templateId,
		templateRevision: input.templateRevision,
		sourceId: input.sourceId,
		sourcePin: await sourcePinOf(source, deps.pushPins),
		cron: input.cron,
		// connectors.md §2.18.5 (D43, D50): a WordPress, Shopify or WooCommerce source's schedule
		// drafts unless told to publish.
		publish: input.publish ?? (SCHEDULE_DEFAULTS.publish && publishDefaultOf(source)),
		batchSize: input.batchSize ?? SCHEDULE_DEFAULTS.batchSize,
		budgetMs: input.budgetMs ?? SCHEDULE_DEFAULTS.budgetMs,
		...(input.missing === undefined ? {} : { missing: input.missing }),
		...(input.minRecords === undefined ? {} : { minRecords: input.minRecords }),
		...(input.notify === undefined ? {} : { notify: input.notify }),
		enabled: input.enabled ?? true,
		runs: [],
		launchFailures: 0,
		armedBy: user,
		revision: 1,
		createdAt: now,
		updatedAt: now,
		createdBy: user,
		updatedBy: user,
	};
	if (!(await deps.schedules.compareAndSet(row.id, null, row)).applied) throw keptChanging();
	if (row.enabled) {
		try {
			await scheduleTaskOf(deps.cron, row);
		} catch (e) {
			await deps.schedules.delete(row.id);
			throw e;
		}
	}
	return writtenView(deps, row);
}

/**
 * `schedules/update` (spec "Behaviour", Rulings 46, 48): the checks run against the row at
 * `revision`; the write merges onto the newest row, so a scheduler write in between is kept and
 * retried over, and only another route write (a new `revision`) is `SCHEDULE_CHANGED`.
 */
export async function updateSchedule(
	deps: ScheduleDeps,
	user: string,
	input: UpdateScheduleInput,
): Promise<ScheduleView> {
	const first = await deps.schedules.get(input.id);
	if (!first) throw notFound(input.id);
	assertScheduleRevision(first, input.revision);
	const name = input.name?.normalize("NFC");
	if (name !== undefined && name !== first.name) {
		await assertNameFreeIn(deps.schedules, "schedule", name, first.id);
	}
	const templateId = input.templateId ?? first.templateId;
	const templateRevision = input.templateRevision ?? first.templateRevision;
	const sourceId = input.sourceId ?? first.sourceId;
	const templateChanged =
		templateId !== first.templateId || templateRevision !== first.templateRevision;
	const missing = input.missing === undefined ? first.missing : (input.missing ?? undefined);
	const missingChanged = JSON.stringify(missing) !== JSON.stringify(first.missing);
	// What the schedule runs changes: never under an open job, and the caller arms it (preflight
	// F9: an open job keeps the `missingLimit` it was created with).
	const moving = templateChanged || sourceId !== first.sourceId || missingChanged;
	if (moving) await assertNotBusy(deps, first);
	if (templateChanged || input.missing !== undefined) {
		checkMissing(await checkedTemplate(deps, templateId, templateRevision), missing);
	}
	const enabling = input.enabled === true;
	const source =
		sourceId !== first.sourceId || enabling ? await checkedSource(deps, sourceId) : null;
	const sourcePin = source === null ? first.sourcePin : await sourcePinOf(source, deps.pushPins);
	const draftsOnMove =
		input.publish === undefined &&
		source !== null &&
		sourceId !== first.sourceId &&
		!publishDefaultOf(source) &&
		publishDefaultOf(await deps.sources.get(first.sourceId));
	if (input.cron !== undefined) checkCron(input.cron);
	const cron = input.cron ?? first.cron;
	// Plan Ruling 5: EmDash's refusal leaves the row unchanged.
	const scheduled = (input.enabled ?? first.enabled) && (enabling || input.cron !== undefined);
	if (scheduled) await scheduleTaskOf(deps.cron, { id: first.id, cron });
	const now = iso(deps.now());
	try {
		let read = await deps.schedules.getVersioned(input.id);
		for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
			if (!read) throw notFound(input.id);
			const row = read.value;
			assertScheduleRevision(row, input.revision);
			if (moving) await assertNotBusy(deps, row);
			const enabled = input.enabled ?? row.enabled;
			const { missing: _missing, minRecords: stored, notify: told, pause, due, ...rest } = row;
			// Not a move: an open job keeps the `minRecords` it was created with, as its batch size.
			const minRecords = input.minRecords === undefined ? stored : (input.minRecords ?? undefined);
			// Not a move either: the pump reads `notify` from the row when a job ends.
			const notify = input.notify === undefined ? told : (input.notify ?? undefined);
			const next: ScheduleRow = {
				...rest,
				name: name ?? row.name,
				templateId,
				templateRevision,
				sourceId,
				sourcePin,
				cron,
				// §2.18.5 (D43): moved from another kind to a source that drafts by default, it
				// drafts unless told; an explicit `publish` is always kept.
				publish: input.publish ?? (draftsOnMove ? false : row.publish),
				batchSize: input.batchSize ?? row.batchSize,
				budgetMs: input.budgetMs ?? row.budgetMs,
				...(missing === undefined ? {} : { missing }),
				...(minRecords === undefined ? {} : { minRecords }),
				...(notify === undefined ? {} : { notify }),
				enabled,
				// Enabling clears the pause and the failures and takes the caller as creator.
				...(enabling ? { launchFailures: 0, armedBy: user } : pause ? { pause } : {}),
				// Preflight F9: so does a change to what an enabled schedule runs.
				...(enabled && moving ? { armedBy: user } : {}),
				// A disabled schedule is never due (plan Ruling 6).
				...(enabled && due ? { due } : {}),
				revision: row.revision + 1,
				updatedAt: now,
				updatedBy: user,
			};
			if ((await deps.schedules.compareAndSet(row.id, read.revision, next)).applied) {
				if (!next.enabled) await cancelAfterWrite(deps, row.id);
				return writtenView(deps, next);
			}
			read = await deps.schedules.getVersioned(input.id);
		}
		throw keptChanging();
	} catch (e) {
		// The task may now hold the losing expression (plan Ruling 5).
		if (scheduled) await resyncTask(deps, input.id);
		throw e;
	}
}

/** `schedules/delete`: at `revision`, never while busy (spec "Behaviour", plan Ruling 7). */
export async function deleteSchedule(
	deps: ScheduleDeps,
	input: { id: string; revision: number },
): Promise<{ deleted: true }> {
	let read = await deps.schedules.getVersioned(input.id);
	for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
		if (!read) throw notFound(input.id);
		assertScheduleRevision(read.value, input.revision);
		// Re-checked on each newest row: a launch may claim it between the read and the delete.
		await assertNotBusy(deps, read.value);
		if ((await deps.schedules.compareAndDelete(input.id, read.revision)).applied) {
			// The pump cancels itself once nothing is due or open (spec Ruling 36).
			await cancelAfterWrite(deps, input.id);
			return { deleted: true };
		}
		read = await deps.schedules.getVersioned(input.id);
	}
	throw keptChanging();
}

/** What `schedules/run` and the push trigger need (Task 33: no template or source reads). */
export type RunDeps = Pick<
	ScheduleDeps,
	"schedules" | "jobs" | "cron" | "now" | "warn" | "siteUrl"
>;

/**
 * `schedules/run` (spec Ruling 51): queues a due mark and arms the pump; never fetches. With
 * `trigger` (Task 33's push trigger), the mark is written only while the row still holds that
 * token hash and is outside the trigger interval, and it records `lastTriggerAt`.
 */
export async function runSchedule(
	deps: RunDeps,
	input: { id: string; force?: boolean | undefined },
	trigger?: { hash: string },
): Promise<ScheduleView> {
	const row = await deps.schedules.get(input.id);
	if (!row) throw notFound(input.id);
	if (!row.enabled) throw disabled(row);
	const claimed = await routeBusy(deps, row);
	const job = claimed === null ? await busyJob(deps.jobs, row.sourceId) : null;
	const jobId = claimed ?? job?.id ?? null;
	if (jobId !== null) throw busy(input.id, jobId);
	const now = deps.now();
	const at = iso(now);
	const refused = (r: ScheduleRow): ServiceError | null => {
		if (trigger === undefined) return null;
		if (r.triggerTokenHash !== trigger.hash) return triggerRefused();
		const wait = triggerWait(r, now);
		return wait > 0 ? tooManyTriggers(wait) : null;
	};
	const written = await writeSchedule(deps.schedules, input.id, row.current?.jobId, (r) =>
		r.enabled && refused(r) === null
			? {
					...r,
					due: {
						// A mark already due keeps its time; one in the future (a push mark a busy
						// launch deferred) is due now: Run now and the trigger URL mean now.
						at: r.due !== undefined && r.due.at <= at ? r.due.at : at,
						...(input.force === true || r.due?.force ? { force: true as const } : {}),
						...(r.due?.push ? { push: true as const } : {}),
					},
					...(trigger === undefined ? {} : { lastTriggerAt: at }),
				}
			: null,
	);
	if (!written) {
		// Say why the mark was lost when the newest row shows it: a pause or a launch's claim.
		const newest = await deps.schedules.get(input.id);
		if (!newest) throw notFound(input.id);
		const refusal = refused(newest);
		if (refusal !== null) throw refusal;
		if (!newest.enabled) throw disabled(newest);
		await assertNotBusy(deps, newest);
		throw keptChanging();
	}
	await afterWrite(deps, "arming the pump", () => armPump(deps.cron), undefined);
	return writtenView(deps, written);
}

const HEX = (bytes: Uint8Array): string =>
	Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** The SHA-256 of `text`, as lowercase hex (Web Crypto: Node and Workers alike). */
async function sha256Hex(text: string): Promise<string> {
	return HEX(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

/** Two hex hashes compared in constant time: every character is read whatever differs. */
function sameHash(a: string, b: string): boolean {
	let diff = a.length ^ b.length;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
	return diff === 0;
}

/** What a hash is compared with when the schedule or its hash is missing: no token's hash. */
const NO_HASH = "0".repeat(64);
const SCHEDULE_ID = /^[0-9A-Za-z_-]{1,64}$/;

/** One answer for a wrong token, no token and an unknown schedule, so none is told apart. */
const triggerRefused = () =>
	new ServiceError("UNAUTHORIZED", "A valid trigger token is required", 401);

/** `retryAfter` is in whole seconds, for the `Retry-After` header. */
const tooManyTriggers = (waitMs: number) => {
	const retryAfter = Math.ceil(waitMs / 1000);
	return new ServiceError(
		"TOO_MANY_TRIGGERS",
		`This schedule was triggered less than ${TRIGGER_INTERVAL_MS / 1000} seconds ago; try again in ${retryAfter} ${retryAfter === 1 ? "second" : "seconds"}`,
		429,
		{ retryAfter },
	);
};

/** The time left before the schedule takes another trigger; 0 or less when it takes one now. */
function triggerWait(row: Pick<ScheduleRow, "lastTriggerAt">, now: number): number {
	if (row.lastTriggerAt === undefined) return 0;
	const left = Date.parse(row.lastTriggerAt) + TRIGGER_INTERVAL_MS - now;
	return Number.isNaN(left) ? 0 : Math.min(left, TRIGGER_INTERVAL_MS);
}

function base64url(bytes: Uint8Array): string {
	let text = "";
	for (const b of bytes) text += String.fromCharCode(b);
	return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Sets the trigger's hash (or removes it with `undefined`) on the newest row. Not a route edit:
 * `revision` and `updatedAt` stay, so an open edit dialog saves without `SCHEDULE_CHANGED`.
 */
async function writeTriggerHash(
	schedules: KvCollection<ScheduleRow>,
	id: string,
	hash: string | undefined,
): Promise<void> {
	for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
		const read = await schedules.getVersioned(id);
		if (!read) throw notFound(id);
		const { triggerTokenHash: _old, ...rest } = read.value;
		const next: ScheduleRow = hash === undefined ? rest : { ...rest, triggerTokenHash: hash };
		if ((await schedules.compareAndSet(id, read.revision, next)).applied) return;
	}
	throw keptChanging();
}

/**
 * `schedules/trigger-token` (Task 33): a new token for the schedule's push trigger, replacing any
 * other (a rotation). It is answered once; only its SHA-256 is stored.
 */
export async function createTriggerToken(
	deps: Pick<ScheduleDeps, "schedules" | "siteUrl">,
	scheduleId: string,
): Promise<{ token: string; url?: string }> {
	const token = base64url(crypto.getRandomValues(new Uint8Array(TRIGGER_TOKEN_BYTES)));
	await writeTriggerHash(deps.schedules, scheduleId, await sha256Hex(token));
	const url = triggerUrlOf(deps.siteUrl, scheduleId);
	return url === undefined ? { token } : { token, url };
}

/** `schedules/trigger-token` with `revoke` (Task 33): no trigger; every token answers 401. */
export async function revokeTriggerToken(
	deps: Pick<ScheduleDeps, "schedules">,
	scheduleId: string,
): Promise<{ revoked: true }> {
	await writeTriggerHash(deps.schedules, scheduleId, undefined);
	return { revoked: true };
}

/**
 * `schedules/trigger` (Task 33): a webhook's push. The token is checked first, in constant time
 * over the hashes, and a wrong token, no token or an unknown schedule are one `UNAUTHORIZED`.
 * Then the interval (`TOO_MANY_TRIGGERS`, from the last accepted trigger), then `schedules/run`'s
 * own path, so the pause rules and the launch claim apply as they do to Run now. Its refusals are
 * answered by code with fixed messages: a caller with the token learns no job ID or reason.
 */
export async function triggerSchedule(
	deps: RunDeps,
	id: string | undefined,
	token: string | undefined,
): Promise<{ due: string }> {
	const row = id !== undefined && SCHEDULE_ID.test(id) ? await deps.schedules.get(id) : null;
	const stored = row?.triggerTokenHash;
	const matches = sameHash(await sha256Hex(token ?? ""), stored ?? NO_HASH);
	if (row === null || stored === undefined || !token || !matches) throw triggerRefused();
	const wait = triggerWait(row, deps.now());
	if (wait > 0) throw tooManyTriggers(wait);
	try {
		const view = await runSchedule(deps, { id: row.id }, { hash: stored });
		return { due: (view.due as { at: string }).at };
	} catch (e) {
		if (!(e instanceof ServiceError)) throw e;
		switch (e.code) {
			case "NOT_FOUND":
			case "UNAUTHORIZED":
				throw triggerRefused();
			case "TOO_MANY_TRIGGERS":
				throw e;
			case "SCHEDULE_DISABLED":
				throw new ServiceError("SCHEDULE_PAUSED", "The schedule is paused", 409);
			case "SCHEDULE_BUSY":
				throw new ServiceError(
					"SCHEDULE_BUSY",
					"The schedule's source is being imported; try again when the run ends",
					409,
				);
			default:
				throw new ServiceError("CONFLICT", "The schedule kept changing; try again", 409);
		}
	}
}

/**
 * A push delivery's mark (connectors.md §11.3 step 9, §11.7 "Marks"): each schedule of the source
 * is marked due at the earliest moment the trigger's rules allow, never refused. A paused one is
 * left alone; a busy one (a launch's claim, its own open job, or a job reading the source) waits
 * for the end-of-run re-mark; one triggered less than 60 s ago is deferred to 60 s after that
 * trigger; any other is due now. A schedule already due keeps its older mark. The mark records
 * `lastTriggerAt` (the time it is due), so a flood of deliveries launches at most once a minute.
 * Answers how many schedules are now due; arms the pump when any is.
 */
export async function markDueSoon(deps: RunDeps, sourceId: string): Promise<number> {
	const rows = await schedulesUsing(deps.schedules, { sourceId }, MAX_SCHEDULES);
	const now = deps.now();
	let due = 0;
	let wrote = false;
	let sourceBusy: boolean | undefined;
	for (const row of rows) {
		if (!row.enabled) continue;
		// Already due: nothing to check or write (review Minor 1, a burst of deliveries).
		if (row.due) {
			due++;
			continue;
		}
		if ((await routeBusy(deps, row)) !== null) continue;
		sourceBusy ??= (await busyJob(deps.jobs, sourceId)) !== null;
		if (sourceBusy) continue;
		const written = await writeSchedule(deps.schedules, row.id, row.current?.jobId, (r) => {
			if (!r.enabled || r.due) return null;
			const last = r.lastTriggerAt === undefined ? Number.NaN : Date.parse(r.lastTriggerAt);
			const at = iso(now - last < TRIGGER_INTERVAL_MS ? last + TRIGGER_INTERVAL_MS : now);
			return { ...r, due: { at, push: true as const }, lastTriggerAt: at };
		});
		wrote ||= written !== null;
		if (written !== null || (await deps.schedules.get(row.id))?.due) due++;
	}
	// Only a mark this call wrote arms the pump: one already waiting armed it (or the pump's own
	// idle step re-arms while any mark waits).
	if (wrote) await afterWrite(deps, "arming the pump", () => armPump(deps.cron), undefined);
	return due;
}

/** `schedules/list`: rows and next runs; rows hold codes only (spec Ruling 47). */
export async function listSchedules(
	deps: Pick<ScheduleDeps, "schedules" | "cron" | "siteUrl">,
	cursor?: string,
): Promise<Page<ScheduleView>> {
	const rows = page(
		await deps.schedules.query({ limit: MAX_SCHEDULES, ...(cursor ? { cursor } : {}) }),
	);
	const tasks = await deps.cron.list();
	return { ...rows, items: rows.items.map((row) => viewOf(row, tasks, deps.siteUrl)) };
}

async function allSchedules(schedules: KvCollection<ScheduleRow>): Promise<ScheduleRow[]> {
	const rows: ScheduleRow[] = [];
	let cursor: string | undefined;
	do {
		const result = await schedules.query({ limit: MAX_SCHEDULES, ...(cursor ? { cursor } : {}) });
		rows.push(...result.items.map((i) => i.data));
		cursor = result.hasMore ? result.cursor : undefined;
	} while (cursor);
	return rows;
}

export interface ReconcileResult {
	scheduled: string[];
	cancelled: string[];
	/** The IDs of the schedules whose task could not be scheduled (Task 7 logs them). */
	failed: string[];
	pump: boolean;
	retention: boolean;
}

/**
 * Repairs the cron tasks from storage (spec "Reconciliation", Ruling 29): each enabled schedule's
 * task with its expression, no task without an enabled schedule, the pump while something is due
 * or open, and `retention` at `RETENTION_SCHEDULE`. A task EmDash refuses or fails to write stays
 * unscheduled (the list shows no next run) and its schedule is named in `failed`.
 */
export async function reconcile(
	deps: Pick<ScheduleDeps, "schedules" | "jobs" | "cron">,
): Promise<ReconcileResult> {
	const tasks = await deps.cron.list();
	const rows = await allSchedules(deps.schedules);
	const byName = new Map(tasks.map((t) => [t.name, t]));
	const result: ReconcileResult = {
		scheduled: [],
		cancelled: [],
		failed: [],
		pump: false,
		retention: false,
	};
	const wanted = new Set<string>();
	for (const row of rows) {
		if (!row.enabled) continue;
		const name = scheduleTask(row.id);
		wanted.add(name);
		if (byName.get(name)?.schedule === row.cron) continue;
		try {
			await scheduleTaskOf(deps.cron, row);
			result.scheduled.push(name);
		} catch {
			// Left unscheduled and reported; schedules/update with a valid expression repairs it.
			result.failed.push(row.id);
		}
	}
	for (const task of tasks) {
		if (scheduleIdOf(task.name) !== null && !wanted.has(task.name)) {
			await deps.cron.cancel(task.name);
			result.cancelled.push(task.name);
		}
	}
	if (!byName.has(PUMP_TASK)) {
		if (rows.some((r) => r.enabled && r.due) || (await anyOpenJob(deps.jobs))) {
			await armPump(deps.cron);
			result.pump = true;
		}
	}
	result.retention = await syncRetentionTask(deps.cron, tasks);
	return result;
}

/** What `draftSchedulesOnSave` did: the schedules it set to drafts, and those it couldn't. */
export interface DraftedSchedules {
	/** With the revision the write gave each, which a client re-pinning them must send. */
	drafted: { id: string; name: string; revision: number }[];
	failed: { id: string; name: string }[];
}

/**
 * connectors.md §2.18.5 (D72): a source saved from another guard key into a draft mode
 * (`guardKeyOf` was not `mode:drafts` before the save and is after it) turns Publish off in every
 * schedule of the source that publishes, in the same save, as a new schedule for it would start.
 * A save that keeps the mode, or leaves a draft mode, touches nothing: Publish is never turned
 * back on. Each write is a route write (a new `revision`, `updatedAt` and `updatedBy`), merged onto
 * the newest row; a schedule that turned Publish off meanwhile is left as it is. A job already
 * running keeps the `publish` it was created with.
 */
export async function draftSchedulesOnSave(
	schedules: KvCollection<ScheduleRow>,
	before: Pick<SourceRow, "id" | "kind" | "config">,
	after: Pick<SourceRow, "kind" | "config">,
	user: string,
	now: number,
): Promise<DraftedSchedules> {
	const result: DraftedSchedules = { drafted: [], failed: [] };
	if (guardKeyOf(after.kind, after.config) !== DRAFT_MODE) return result;
	if (guardKeyOf(before.kind, before.config) === DRAFT_MODE) return result;
	const rows = await schedulesUsing(schedules, { sourceId: before.id }, MAX_SCHEDULES);
	for (const listed of rows.filter((r) => r.publish)) {
		const named = { id: listed.id, name: listed.name };
		try {
			let done: number | false | null = null;
			for (let attempt = 0; attempt < WRITE_ATTEMPTS && done === null; attempt++) {
				const read = await schedules.getVersioned(listed.id);
				if (!read?.value.publish || read.value.sourceId !== before.id) done = false;
				else {
					const next: ScheduleRow = {
						...read.value,
						publish: false,
						revision: read.value.revision + 1,
						updatedAt: iso(now),
						updatedBy: user,
					};
					if ((await schedules.compareAndSet(listed.id, read.revision, next)).applied) {
						done = next.revision;
					}
				}
			}
			if (typeof done === "number") result.drafted.push({ ...named, revision: done });
			else if (done === null) result.failed.push(named);
		} catch {
			result.failed.push(named);
		}
	}
	return result;
}

/** Up to five schedules that name the template or the source (spec Ruling 10). */
export async function schedulesUsing(
	schedules: KvCollection<ScheduleRow>,
	where: { templateId: string } | { sourceId: string },
	limit = 5,
): Promise<ScheduleRow[]> {
	return (await schedules.query({ where, limit })).items.map((i) => i.data);
}

/** `TEMPLATE_IN_USE` or `SOURCE_IN_USE` (spec Ruling 10). */
export function inUse(kind: "Template" | "Source", id: string, rows: ScheduleRow[]): ServiceError {
	return new ServiceError(
		`${kind.toUpperCase()}_IN_USE`,
		`${kind} ${id} is used by schedule(s) ${rows.map((r) => r.name).join(", ")}; delete or change them first`,
		409,
		{ scheduleIds: rows.map((r) => r.id) },
	);
}

/** `templates/update`'s warnings: schedules pinned to another revision (spec Ruling 11). */
export function templateWarnings(rows: ScheduleRow[], revision: number): string[] {
	return rows
		.filter((r) => r.templateRevision !== revision)
		.map(
			(r) =>
				`Schedule ${r.name} (${r.id}) runs revision ${r.templateRevision}; update it to run this revision`,
		);
}

/** `sources/update`'s warnings: schedules pinned to another URL or credential (spec Ruling 40). */
export function sourceWarnings(rows: ScheduleRow[], pin: string): string[] {
	return rows
		.filter((r) => r.sourcePin !== pin)
		.map(
			(r) =>
				`Schedule ${r.name} (${r.id}) pins this source's URL and credential; it pauses at its next run until it is enabled again`,
		);
}
