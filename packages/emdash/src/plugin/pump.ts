/**
 * The pump (M6b spec "The pump", Ruling 35): finalize, then one batch, else one launch. It drives
 * scheduled jobs and real rollbacks (`pumpDrives`), so a rollback finishes once its dialog closes.
 */
import type { PluginContext } from "emdash";
import { type Fence, readFence } from "../emdash/fence.js";
import { onWorkers } from "../emdash/workers.js";
import type { KvCollection } from "../engine/ports.js";
import type { Job, JobStatus, NotificationRecord } from "../engine/types.js";
import { type LaunchDeps, type LaunchOutcome, launch, launchDeps } from "./launch.js";
import {
	FAILED_ROWS_LISTED,
	type FailedRow,
	JOB_NOTIFICATIONS_KEPT,
	nextRunOf,
	runMessage,
	runNoticeKind,
	sendAll,
	sourceLabel,
} from "./notify.js";
import {
	anyOpenJob,
	armPump,
	iso,
	MAX_SCHEDULES,
	type PauseReason,
	PUMP_TASK,
	PUMP_WAKE_TASK,
	pausedKeeping,
	pumpDrives,
	RUN_LOG_SIZE,
	type RunEntry,
	runVerdict,
	type ScheduleRow,
	scheduleTask,
	UNFINISHED,
	WRITE_ATTEMPTS,
	writeSchedule,
} from "./schedules.js";
import { nextBatch, tickLimits } from "./service.js";
import type { Services } from "./services.js";
import { clearLastImport, noteFetchRecords } from "./sources.js";
import { childCountsOf, redact } from "./summaries.js";

/** Finished scheduled jobs finalized per tick (spec Ruling 37). */
export const FINALIZE_PER_TICK = 2;
/**
 * The oldest open jobs a tick considers for its batch: one whose lease another driver holds (a
 * rollback its dialog drives, an Admin's `jobs/next`) does not keep the next one waiting.
 */
export const BATCH_CANDIDATES = 3;
const FINISHED: readonly JobStatus[] = ["completed", "failed", "cancelled"];
/** The unfinished statuses a batch moves on; a paused job waits for an Admin (spec "The pump"). */
const ACTIVE: readonly JobStatus[] = UNFINISHED.filter((status) => status !== "paused");

export interface PumpDeps extends LaunchDeps {
	/** The site fence (spec Ruling 19). */
	fence: () => Promise<Fence>;
	/** `nextBatch` at the tick's limits: one batch, the staged file released when the job ends. */
	batch: (id: string, holder: string) => Promise<Job>;
	/** `clearLastImport`, so a failed job's content runs again once fixed (spec Ruling 15). */
	clearLastImport: (sourceId: string, jobId: string) => Promise<void>;
	/** `ctx.log.error`. */
	error: (message: string) => void;
	/** Task 31: a job's failed record rows, first `limit` by seq, for its summary. */
	failedRows: (jobId: string, limit: number) => Promise<FailedRow[]>;
}

/** What one tick did, for the hook's log and the tests. */
export interface PumpTick {
	fence: Fence;
	finalized: string[];
	/** Open jobs no schedule launched, closed without a run or a batch (preflight F8). */
	closed?: string[];
	batch?: string;
	launch?: { scheduleId: string; outcome: LaunchOutcome };
	/** Due schedules whose launch answered busy, passed over this tick (review C1). */
	busy?: string[];
	/** "waiting": only future marks wait, and `PUMP_WAKE_TASK` stands at the earliest. */
	idle?: "cancelled" | "rearmed" | "waiting";
}

function countersOf(job: Job): RunEntry["counters"] {
	const c = job.counters;
	return {
		created: c.created,
		updated: c.updated,
		unchanged: c.unchanged,
		failed: c.failed,
		conflict: c.conflict,
		locked: c.locked,
		removed: c.removed ?? 0,
	};
}

/** The missing phase's action, for a run that removed entries, so the log words them by it. */
function missingActionOf(job: Job): Pick<RunEntry, "missingAction"> {
	const action = job.template.rules?.missing?.action;
	return (job.counters.removed ?? 0) > 0 && action !== undefined ? { missingAction: action } : {};
}

/**
 * Writes the run log entry (at the head, `RUN_LOG_SIZE` kept) and the pause `pauseOf` gives for
 * the newest row, conditional on `current?.jobId` (spec Ruling 34). A pause already on the row
 * stays (`pausedKeeping`). `orphan` rows get nothing written. True when the entry is recorded,
 * was already there, the job is an orphan or the schedule is gone; false when the write lost, so
 * the next tick finalizes the job again.
 */
async function recordRun(
	deps: PumpDeps,
	scheduleId: string,
	entry: RunEntry,
	pauseOf: (row: ScheduleRow) => PauseReason | undefined,
	orphan: (row: ScheduleRow) => boolean,
): Promise<boolean> {
	const row = await deps.schedules.get(scheduleId);
	if (row === null) return true;
	const at = iso(deps.now());
	let already = false;
	let pausing = false;
	const written = await writeSchedule(deps.schedules, scheduleId, row.current?.jobId, (r) => {
		const old = r.runs.find((run) => run.jobId === entry.jobId);
		if (old !== undefined && JSON.stringify(old) === JSON.stringify(entry)) {
			already = true;
			return null;
		}
		if (old === undefined && orphan(r)) {
			already = true;
			return null;
		}
		const runs = [entry, ...r.runs.filter((run) => run.jobId !== entry.jobId)].slice(
			0,
			RUN_LOG_SIZE,
		);
		const reason = pauseOf(r);
		pausing = reason !== undefined;
		return reason === undefined
			? { ...r, runs }
			: pausedKeeping({ ...r, runs }, reason, at, entry.jobId);
	});
	if (written !== null && pausing) {
		// A side effect of a write that succeeded (preflight F11): reconciliation repairs the task.
		try {
			await deps.cron.cancel(scheduleTask(scheduleId));
		} catch (e) {
			deps.warn(
				`fluximporter: schedule ${scheduleId}: cancelling its task failed: ${messageOf(e)}`,
			);
		}
	}
	return already || written !== null;
}

/** An error's message for the log, redacted. */
function messageOf(e: unknown): string {
	return redact(e instanceof Error ? e.message : String(e));
}

/**
 * Closes the job while it is still open: only while it is finished too when `finishedOnly` (a
 * retry may have restarted it), whatever its status otherwise.
 */
async function close(jobs: KvCollection<Job>, id: string, finishedOnly: boolean): Promise<void> {
	for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
		const read = await jobs.getVersioned(id);
		if (read?.value.scheduled !== "open") return;
		if (finishedOnly && !FINISHED.includes(read.value.status)) return;
		const next: Job = { ...read.value, scheduled: "closed" };
		if ((await jobs.compareAndSet(id, read.revision, next)).applied) return;
	}
}

/**
 * An open job no schedule launched (preflight F8, spec Ruling 22): the pump never drives it nor
 * logs it as a run; it is closed so it no longer keeps the pump busy.
 */
async function closeForeign(deps: PumpDeps, tick: PumpTick, job: Job): Promise<void> {
	await close(deps.jobs, job.id, false);
	deps.warn(
		`fluximporter: job ${job.id} is open to the pump but no schedule launched it; closed without a run`,
	);
	tick.closed = [...(tick.closed ?? []), job.id];
}

/** The notifications sent about the job's latest ending: those at or after it finished. */
function sentFor(job: Job): NotificationRecord[] {
	return (job.notifications ?? []).filter((n) => n.at >= job.updatedAt);
}

/**
 * Keeps the notifications on the job while it is still finished; its `updatedAt` stays, as it is
 * the run's time. A job an Admin restarted meanwhile gets none: its next ending tells again.
 */
async function keepOnJob(
	jobs: KvCollection<Job>,
	id: string,
	records: readonly NotificationRecord[],
): Promise<void> {
	for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
		const read = await jobs.getVersioned(id);
		if (!read || !FINISHED.includes(read.value.status)) return;
		// The newest only (Task 31 review, Minor 5): this ending's records are always kept.
		const notifications = [...(read.value.notifications ?? []), ...records].slice(
			-JOB_NOTIFICATIONS_KEPT,
		);
		const next: Job = { ...read.value, notifications };
		if ((await jobs.compareAndSet(id, read.revision, next)).applied) return;
	}
}

/**
 * Task 31: emails the run's recipients (`runNoticeKind`) before the run is recorded, so the run
 * log entry can say who was told, and keeps the records on the job. A finalization repeated after
 * a lost write finds them there and sends nothing again. Never throws: a failed send, or any
 * error here, never fails the job.
 */
async function notifyRun(
	deps: PumpDeps,
	job: Job,
	row: ScheduleRow,
	reason: PauseReason | undefined,
	pausing: boolean,
): Promise<NotificationRecord[]> {
	const sent = sentFor(job);
	if (sent.length > 0) return sent;
	if (job.dryRun || job.origin !== "schedule") return [];
	try {
		const kind = runNoticeKind(job, row, pausing);
		const recipients = row.notify?.recipients ?? [];
		if (kind === null || recipients.length === 0) return [];
		const failedRows =
			job.counters.failed > 0 ? await deps.failedRows(job.id, FAILED_ROWS_LISTED) : [];
		const source = await sourceLabel(deps.sources, row.sourceId);
		const nextRunAt = pausing ? null : await nextRunOf(deps.cron, row.id);
		const message = runMessage(kind, job, row, deps.mail.site, {
			failedRows,
			...(source === undefined ? {} : { source }),
			nextRunAt,
			...(pausing && reason !== undefined ? { pause: reason } : {}),
		});
		const records = await sendAll(deps.mail, recipients, kind, message, iso(deps.now()));
		await keepOnJob(deps.jobs, job.id, records);
		return records;
	} catch (e) {
		deps.warn(`fluximporter: scheduled job ${job.id}: notifying failed: ${messageOf(e)}`);
		return [];
	}
}

/**
 * Finalizes one finished scheduled job (spec "Finalization", plan Rulings 11, 12). The pause of a
 * cancel or a rollback repeats the route's (a lost best-effort write is repaired) only while the
 * schedule has not been changed by a route since the job was (preflight F10): an Admin who
 * re-enabled it after the route's pause is not overridden. The rollback repair works only when
 * the rollback comes before finalization (preflight F20); after it, `jobs/rollback` alone pauses.
 */
async function finalize(deps: PumpDeps, job: Job): Promise<void> {
	const { outcome, pause } = runVerdict(job);
	let rolledBack: RunEntry["rolledBack"];
	if (job.rolledBackBy !== undefined) {
		const rollback = await deps.jobs.get(job.rolledBackBy);
		rolledBack = { by: job.rolledBackBy, at: rollback?.createdAt ?? job.updatedAt };
	}
	const reason = rolledBack === undefined ? pause : "rolled_back";
	const repeated = reason === "cancelled" || reason === "rolled_back";
	const pauseOf = (row: ScheduleRow) =>
		repeated && Date.parse(row.updatedAt) > Date.parse(job.updatedAt) ? undefined : reason;
	// Review 5: a cancelled job while another launch's claim stands, never logged as a run, is
	// the orphan of a launch that lost its claim (`cancelLaunched` cancelled it but did not
	// close it yet): it is closed with no run and no pause, which would drop the newer claim.
	const orphan = (row: ScheduleRow) =>
		job.status === "cancelled" && row.current !== undefined && row.current.jobId !== job.id;
	const scheduleId = job.scheduleId;
	// Task 31: an enabled schedule this run pauses (an enabled row has no pause to keep).
	const row = scheduleId === undefined ? null : await deps.schedules.get(scheduleId);
	let notified: NotificationRecord[] = [];
	if (row !== null && !orphan(row)) {
		const paused = pauseOf(row);
		notified = await notifyRun(deps, job, row, paused, row.enabled && paused !== undefined);
	}
	const children = childCountsOf(job);
	const entry: RunEntry = {
		jobId: job.id,
		at: job.updatedAt,
		outcome,
		counters: countersOf(job),
		...missingActionOf(job),
		...(children === undefined ? {} : { children }),
		...(rolledBack === undefined ? {} : { rolledBack }),
		...(notified.length === 0 ? {} : { notified: notified.map(({ to, ok }) => ({ to, ok })) }),
	};
	if (scheduleId !== undefined && !(await recordRun(deps, scheduleId, entry, pauseOf, orphan))) {
		return;
	}
	const sourceId = job.sourceId;
	if (job.status === "failed" && sourceId !== undefined) {
		try {
			await deps.clearLastImport(sourceId, job.id);
		} catch (e) {
			deps.warn(
				`fluximporter: scheduled job ${job.id}: clearing source ${sourceId}'s last import failed: ${messageOf(e)}`,
			);
		}
	}
	await close(deps.jobs, job.id, true);
	// Wave 5 push (connectors.md §11.7): a completed run marks its schedules again when hints came
	// during it. After the close, so the job no longer makes the schedule busy.
	const feed = job.feedSourceId ?? sourceId;
	if (outcome === "completed" && feed !== undefined) await deps.remark?.(feed);
}

/**
 * The enabled schedules with a due mark, the oldest mark first (plan Ruling 6). With `now`, only
 * those due by then: a push mark may be deferred a little into the future (connectors.md §11.3).
 */
async function dueSchedules(
	schedules: KvCollection<ScheduleRow>,
	now?: number,
): Promise<ScheduleRow[]> {
	const rows = (await schedules.query({ limit: MAX_SCHEDULES })).items.map((i) => i.data);
	const at = (row: ScheduleRow) => row.due?.at ?? "";
	return rows
		.filter((row) => row.enabled && row.due !== undefined)
		.filter((row) => now === undefined || !(Date.parse(at(row)) > now))
		.sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0));
}

/** The due schedules one tick tries, passing over those that answer busy (review C1). */
export const LAUNCH_TRIES = 5;

/** One pump tick (spec "The pump"). An expected failure is recorded, never thrown. */
export async function pumpTick(deps: PumpDeps): Promise<PumpTick> {
	// 1. Stand down while the site is fenced.
	const fence = await deps.fence();
	const tick: PumpTick = { fence, finalized: [] };
	if (fence !== "clear") return tick;
	// 2. Finalize, bounded.
	const done = await deps.jobs.query({
		where: { scheduled: "open", status: { in: [...FINISHED] } },
		limit: FINALIZE_PER_TICK,
	});
	for (const { data } of done.items) {
		if (!pumpDrives(data)) {
			await closeForeign(deps, tick, data);
			continue;
		}
		// A rollback has no schedule to log a run on: finalizing it is closing it.
		if (data.origin === "schedule") await finalize(deps, data);
		else await close(deps.jobs, data.id, true);
		tick.finalized.push(data.id);
	}
	// 3. One batch of the oldest open job whose lease no other driver holds (plan Ruling 4).
	const active = await deps.jobs.query({
		where: { scheduled: "open", status: { in: [...ACTIVE] } },
		orderBy: { createdAt: "asc" },
		limit: BATCH_CANDIDATES,
	});
	for (const { data: job } of active.items) {
		if (!pumpDrives(job)) {
			// Closing it is the tick's unit; the next tick looks again.
			await closeForeign(deps, tick, job);
			return tick;
		}
		if (job.lease !== null && job.lease.expiresAt > deps.now()) continue;
		const scheduled = job.origin === "schedule";
		const holder = scheduled
			? `schedule:${job.scheduleId ?? "none"}:${deps.newId()}`
			: `rollback:${deps.newId()}`;
		try {
			await deps.batch(job.id, holder);
		} catch (e) {
			// The engine has already noted it on the job (P3); the batch was the tick's unit.
			const what = scheduled ? "scheduled job" : "rollback job";
			deps.error(`fluximporter: ${what} ${job.id}: batch failed: ${messageOf(e)}`);
		}
		tick.batch = job.id;
		return tick;
	}
	// 4. At most one launch. A busy schedule is passed over for the next due one, up to
	// `LAUNCH_TRIES` (review C1): a source a paused job holds never stops the other schedules.
	const due = await dueSchedules(deps.schedules, deps.now());
	for (const row of due.slice(0, LAUNCH_TRIES)) {
		const outcome = await launch(deps, row);
		tick.launch = { scheduleId: row.id, outcome };
		if (outcome !== "busy") return tick;
		tick.busy = [...(tick.busy ?? []), row.id];
	}
	if (tick.launch !== undefined) return tick;
	// 5. Idle: cancel, then re-arm if a schedule became due or a job was reopened meanwhile (spec
	// Rulings 36, 88).
	if (tick.finalized.length > 0) return tick;
	const open = (await deps.jobs.query({ where: { scheduled: "open" }, limit: 1 })).items[0]?.data;
	if (open !== undefined && !pumpDrives(open)) {
		// Review 6: a paused job no schedule launched is closed here, so the pump can idle.
		await closeForeign(deps, tick, open);
		return tick;
	}
	if (open === undefined) {
		await deps.cron.cancel(PUMP_TASK);
		tick.idle = "cancelled";
		const marks = await dueSchedules(deps.schedules);
		const now = deps.now();
		const dueNow = marks.some((r) => !(Date.parse(r.due?.at ?? "") > now));
		if (dueNow || (await anyOpenJob(deps.jobs))) {
			await armPump(deps.cron);
			tick.idle = "rearmed";
		} else if (marks[0]?.due !== undefined) {
			// Only future marks (a deferred push mark): one one-shot wake at the earliest, which
			// re-arms the pump then, instead of a re-arm every tick (Task 21 re-review 2, Minor 2).
			await deps.cron.schedule(PUMP_WAKE_TASK, { schedule: marks[0].due.at });
			tick.idle = "waiting";
		}
	}
	return tick;
}

/**
 * The pump's dependencies in the cron hook, with the scheduled (actorless) services: every batch
 * the pump runs, a rollback's included, writes as nobody (spec Rulings 4, 5).
 */
export function pumpDeps(ctx: PluginContext, services: Services): PumpDeps {
	return {
		...launchDeps(ctx, services),
		fence: () => readFence(services.runtime.db),
		batch: async (id, holder) => {
			const job = await nextBatch(
				services.deps,
				services.uploads,
				id,
				holder,
				services.keep,
				tickLimits(onWorkers()),
			);
			// Best effort: the run is done whether or not its source's record count is saved.
			await noteFetchRecords(services.sources, job).catch(() => {});
			return job;
		},
		clearLastImport: (sourceId, jobId) => clearLastImport(services.sources, sourceId, jobId),
		error: (message) => ctx.log.error(message),
		failedRows: async (jobId, limit) => {
			const page = await services.deps.records.query({
				where: { jobId, status: "failed" },
				orderBy: { seq: "asc" },
				limit,
			});
			return page.items.map(({ data }) => ({
				key: data.sourceKey,
				seq: data.seq,
				message: (data.errors ?? [])
					.map((e) => (e.field === undefined ? e.message : `${e.field}: ${e.message}`))
					.join("; "),
			}));
		},
	};
}
