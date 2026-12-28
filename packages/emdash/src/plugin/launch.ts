/** Due marks and the launch of a scheduled job (M6b spec "Due marks", "Launch"). */
import { Permissions } from "@emdash-cms/auth";
import type { PluginContext } from "emdash";
import { JobError, JobExistsError, updateJob } from "../engine/jobs.js";
import type { KvCollection } from "../engine/ports.js";
import type { EngineDeps, Job } from "../engine/types.js";
import { newId } from "./clock.js";
import { type JobRequest, type ResolvedTemplate, resolveJobTemplate } from "./job-templates.js";
import {
	type EmailMessage,
	keepLaunchNotifications,
	launchAlertKind,
	launchMessage,
	type Mailer,
	nextRunOf,
	sendAll,
	shouldAlert,
	sourceLabel,
} from "./notify.js";
import type { PushPins } from "./push-pin.js";
import { remarkAfterRun } from "./push-sources.js";
import {
	armPump,
	busyJob,
	type CronPort,
	cronOf,
	iso,
	keepPin,
	LAUNCH_CLAIM_STALE_MS,
	markDueSoon,
	openJobOf,
	type PauseReason,
	pausedKeeping,
	pinOfSource,
	type ScheduleRow,
	schedulesCollection,
	scheduleTask,
	sourcePinOf,
	TRIGGER_INTERVAL_MS,
	UNFINISHED,
	WRITE_ATTEMPTS,
	writeSchedule,
} from "./schedules.js";
import { changeJob, ServiceError, type UploadKeeper, type UploadStore } from "./service.js";
import { createJobFrom, pushLicenceOf, type Services } from "./services.js";
import { clearLastImport, type SkippedJob, type SourceDeps, type SourceRow } from "./sources.js";
import { redact } from "./summaries.js";
import { type SavedTemplate, templatesCollection } from "./templates.js";

/** Transient launch failures in a row before the schedule pauses `fetch_failed` (spec Ruling 14). */
export const LAUNCH_FAILURES_TO_PAUSE = 3;

export interface LaunchDeps {
	schedules: KvCollection<ScheduleRow>;
	jobs: KvCollection<Job>;
	templates: Pick<KvCollection<SavedTemplate>, "get">;
	sources: Pick<KvCollection<SourceRow>, "get">;
	cron: CronPort;
	/** The user's role, or null when there is no such user (`ctx.users.get`, spec Ruling 43). */
	userRole: (id: string) => Promise<number | null>;
	/** `createJobFrom` with the cron task's services (no actor) and the resolved template. */
	create: (request: JobRequest, resolved: ResolvedTemplate) => Promise<Job | SkippedJob>;
	/** `cancelLaunched`: stops a job whose launch lost its claim (preflight F6). */
	cancel: (jobId: string) => Promise<void>;
	/** `ctx.log.warn`: a launch error's message, which never goes on the schedule (spec Ruling 47). */
	warn: (message: string) => void;
	now: () => number;
	newId: () => string;
	/** Task 31: `ctx.email` and `ctx.site`, for the alerts. */
	mail: Mailer;
	/**
	 * Wave 5 push (connectors.md §11.7, "The end-of-run re-mark"): after a run of the source that
	 * committed, marks its schedules again when hints came after what the run read. Absent without
	 * push receivers; best effort, it never throws.
	 */
	remark?: (sourceId: string) => Promise<void>;
	/** The push pins of the extension's receivers, which the source pin reads (connectors.md §11.6). */
	pushPins?: PushPins | undefined;
}

export type LaunchOutcome = "busy" | "in_flight" | "started" | "unchanged" | "failed" | "paused";

/** The pause each launch error code causes; any other code is transient (spec "Launch" step 5). */
const PAUSES: Readonly<Record<string, PauseReason>> = {
	SOURCE_NOT_FOUND: "source_gone",
	NOT_FOUND: "source_gone",
	CREDENTIAL_MISSING: "credential_missing",
	URL_BLOCKED: "url_blocked",
	TOO_LARGE: "too_large",
	// Task 32: a feed with more pages than the template's maxPages, or one that pages to another
	// host, stays that way until someone changes the template or the feed (Ruling 34: each with
	// its own reason, since the fix differs).
	TOO_MANY_PAGES: "too_many_pages",
	PAGING_OTHER_HOST: "paging_other_host",
	INVALID_TEMPLATE: "invalid_template",
	INVALID_OPTIONS: "invalid_template",
	INVALID_SOURCE: "invalid_template",
};

/** What a stored error code may look like: never free text, a URL or a message (spec Ruling 47). */
const CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * A launch error's code: a service or route error's, a job error's in capitals, else the error's
 * own `code`; `INTERNAL_ERROR` when there is none or it is not shaped like a code.
 */
export function errorCode(e: unknown): string {
	let code: unknown;
	if (e instanceof ServiceError) code = e.code;
	else if (e instanceof JobError) code = e.code.toUpperCase();
	else if (e instanceof Error) code = (e as { code?: unknown }).code;
	return typeof code === "string" && CODE.test(code) ? code : "INTERNAL_ERROR";
}

/**
 * `schedule-<id>` (spec "Due marks"): marks an enabled schedule due at the event's time and arms
 * the pump; a schedule already due keeps its older mark. A missing or disabled schedule cancels
 * its own task.
 */
export async function markDue(
	deps: Pick<LaunchDeps, "schedules" | "cron">,
	scheduleId: string,
	scheduledAt: string,
): Promise<"marked" | "kept" | "cancelled"> {
	let marked = false;
	let first: { holder: string | undefined } | undefined;
	// One read and one compare-and-set, then the pump: four D1 queries (spec "Due marks").
	for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
		const read = await deps.schedules.getVersioned(scheduleId);
		if (!read?.value.enabled) {
			await deps.cron.cancel(scheduleTask(scheduleId));
			return "cancelled";
		}
		// Conditional on the claim the first read saw: a launch that claimed since owns the mark.
		const holder = read.value.current?.jobId;
		first ??= { holder };
		if (holder !== first.holder || read.value.due) break;
		const next = { ...read.value, due: { at: scheduledAt } };
		if ((await deps.schedules.compareAndSet(scheduleId, read.revision, next)).applied) {
			marked = true;
			break;
		}
	}
	await armPump(deps.cron);
	return marked ? "marked" : "kept";
}

/**
 * Step 2 of the launch: claims the schedule for `jobId`. Null when the schedule is gone, disabled
 * or no longer due, or another launch is in flight. A stale claim with no job, or a claim whose
 * job has finished (a launch that crashed after creating it, whose job the pump then drove and
 * finalized), is replaced (plan Ruling 20). A lost compare-and-set re-reads and tries again.
 */
async function claim(deps: LaunchDeps, id: string, jobId: string): Promise<ScheduleRow | null> {
	for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
		const read = await deps.schedules.getVersioned(id);
		if (!read?.value.enabled || !read.value.due) return null;
		const held = read.value.current;
		if (held) {
			const job = await deps.jobs.get(held.jobId);
			const young = deps.now() - Date.parse(held.claimedAt) < LAUNCH_CLAIM_STALE_MS;
			// In flight: a young claim with no job yet, or a claim whose job has not finished.
			if (job === null ? young : UNFINISHED.includes(job.status)) return null;
		}
		const next = { ...read.value, current: { jobId, claimedAt: iso(deps.now()) } };
		if ((await deps.schedules.compareAndSet(id, read.revision, next)).applied) return next;
	}
	return null;
}

/** The row with the launch over: no claim and no due mark (spec "Launch" step 5). */
function released(row: ScheduleRow): ScheduleRow {
	const { current: _current, due: _due, ...rest } = row;
	return rest;
}

/**
 * Step 5: one write, conditional on the claim, that ends the launch: `change` returns the row and
 * the pause, if any, which also cancels the schedule's task. `written` is null when the claim is
 * gone; `pausedNow` is true only when this write disabled an enabled schedule.
 */
async function record(
	deps: LaunchDeps,
	id: string,
	jobId: string,
	change: (row: ScheduleRow) => { row: ScheduleRow; pause?: PauseReason | undefined },
): Promise<{ written: ScheduleRow | null; pausedNow: boolean }> {
	const at = iso(deps.now());
	let wasEnabled = false;
	const written = await writeSchedule(deps.schedules, id, jobId, (current) => {
		wasEnabled = current.enabled;
		const { row, pause } = change(current);
		return pause === undefined ? released(row) : pausedKeeping(row, pause, at);
	});
	if (written !== null && !written.enabled) await deps.cron.cancel(scheduleTask(id));
	return { written, pausedNow: written !== null && wasEnabled && !written.enabled };
}

/**
 * A launch that failed with `code`: a pause when `reason` is set, else one more transient failure,
 * which pauses `fetch_failed` at `LAUNCH_FAILURES_TO_PAUSE` (spec Ruling 14). `error` is what
 * threw, when something did, for the alert's kind.
 */
async function failed(
	deps: LaunchDeps,
	id: string,
	jobId: string,
	code: string,
	reason: PauseReason | undefined,
	error?: unknown,
): Promise<LaunchOutcome> {
	const at = iso(deps.now());
	const lastLaunch = { at, outcome: "failed" as const, errorCode: code };
	// The failure this one repeats, as the written row saw it, so a repeat is not alerted.
	let previous: ScheduleRow["lastLaunch"];
	const { written, pausedNow } = await record(deps, id, jobId, (row) => {
		previous = streakFailure(row);
		if (reason !== undefined) return { row: { ...row, lastLaunch }, pause: reason };
		const launchFailures = row.launchFailures + 1;
		return {
			row: { ...row, lastLaunch, launchFailures },
			pause: launchFailures >= LAUNCH_FAILURES_TO_PAUSE ? "fetch_failed" : undefined,
		};
	});
	if (written !== null) {
		await alertLaunch(deps, written, { code, at, error, previous, pausedNow });
	}
	// "paused" only when this write paused it: not when the claim was gone or it was already off.
	return pausedNow ? "paused" : "failed";
}

/**
 * The failed launch that the row's current run of transient failures began with, for
 * `shouldAlert`; undefined when there is none. A success or a re-enable resets
 * `launchFailures`, so the failure after either is a first one. Only transient failures
 * (fetch failures) count, and a busy launch between two of them keeps the count while it
 * replaces `lastLaunch`: the run goes on, as a fetch failure, so the next one is a repeat
 * (Task 31 review, Minor 1).
 */
function streakFailure(row: ScheduleRow): ScheduleRow["lastLaunch"] {
	if (row.launchFailures === 0) return undefined;
	const last = row.lastLaunch;
	return last?.outcome === "failed" ? last : { at: last?.at ?? "", outcome: "failed" };
}

/**
 * Task 31: alerts the schedule's recipients about a launch that made no job, on the first
 * failure of its kind and when it paused the schedule, and records the emails on the schedule.
 * Never throws: a failed send never fails the launch.
 */
async function alertLaunch(
	deps: LaunchDeps,
	row: ScheduleRow,
	failure: {
		code: string;
		at: string;
		error: unknown;
		previous: ScheduleRow["lastLaunch"];
		pausedNow: boolean;
	},
): Promise<void> {
	const recipients = row.notify?.recipients ?? [];
	if (recipients.length === 0) return;
	const kind = launchAlertKind(failure.error, failure.pausedNow);
	if (!shouldAlert(failure.previous, kind, failure.pausedNow)) return;
	try {
		const source = await sourceLabel(deps.sources, row.sourceId);
		const pause = failure.pausedNow ? row.pause?.reason : undefined;
		const message = launchMessage(kind, row, deps.mail.site, {
			code: failure.code,
			at: failure.at,
			...(pause === undefined ? {} : { pause }),
			failures: row.launchFailures,
			failuresToPause: LAUNCH_FAILURES_TO_PAUSE,
			...(source === undefined ? {} : { source }),
			nextRunAt: row.enabled ? await nextRunOf(deps.cron, row.id) : null,
		});
		const records = await sendAll(deps.mail, recipients, kind, message, iso(deps.now()));
		await keepLaunchNotifications(deps.schedules, row.id, records);
	} catch (e) {
		deps.warn(`fluximporter: schedule ${row.id}: alerting failed: ${messageOf(e)}`);
	}
}

/** The job option for the schedule's `missing` (spec "Launch" step 4, P6). */
function missingOption(row: ScheduleRow): Pick<JobRequest, "missing"> {
	if (row.missing === undefined || row.missing === "template") return {};
	return { missing: row.missing };
}

type Refusal = { code: string; reason: PauseReason };

/**
 * Step 3: the pinned template and source, and the creator's role. A refusal pauses the schedule
 * before any fetch; an unexpected error is thrown.
 */
async function checkPins(deps: LaunchDeps, row: ScheduleRow): Promise<ResolvedTemplate | Refusal> {
	let resolved: ResolvedTemplate;
	try {
		resolved = await resolveJobTemplate(deps.templates, row.templateId, row.templateRevision);
	} catch (e) {
		const code = errorCode(e);
		if (code === "TEMPLATE_NOT_FOUND") return { code, reason: "template_gone" };
		if (code === "TEMPLATE_CHANGED") return { code, reason: "template_changed" };
		throw e;
	}
	const source = await deps.sources.get(row.sourceId);
	if (source === null) return { code: "SOURCE_NOT_FOUND", reason: "source_gone" };
	const pin = await pinOfSource(source, row.sourcePin, deps.pushPins);
	if (pin === false) return { code: "SOURCE_CHANGED", reason: "source_changed" };
	if (pin === "older") {
		// An older core's pin of the unchanged source: kept under the push rule (§11.6).
		const to = await sourcePinOf(source, deps.pushPins);
		await keepPin(deps.schedules, row.id, row.current?.jobId, row.sourcePin, to);
	}
	const role = await deps.userRole(row.armedBy);
	// Negated, so a role that is not a number fails closed (preflight F18).
	if (!(role !== null && role >= Permissions["import:execute"])) {
		return { code: "CREATOR_GONE", reason: "creator_gone" };
	}
	return resolved;
}

/** Logs a launch error's message, redacted; the schedule keeps its code only (spec Ruling 47). */
function logFailure(deps: LaunchDeps, id: string, code: string, e: unknown): void {
	deps.warn(`fluximporter: schedule ${id}: launch failed (${code}): ${messageOf(e)}`);
}

/**
 * The job that makes the schedule busy: an unfinished real import or rollback reading its source
 * (spec Ruling 33), or its own job until the pump finalizes it, whatever its status (spec Ruling 87).
 */
async function busyOf(deps: LaunchDeps, row: ScheduleRow): Promise<Job | null> {
	return (await busyJob(deps.jobs, row.sourceId)) ?? (await openJobOf(deps.jobs, row.id));
}

/**
 * Records a busy launch over the mark it was for, while the row's claim is still `expected`; the
 * launch's own claim, when `expected` is one, goes with it. A push mark stays, so the hints it
 * stands for launch once the source is free (review I1), and waits a minute, so it neither blocks
 * the other due schedules nor is written each tick (review C1); any other mark goes.
 */
async function recordBusy(
	deps: LaunchDeps,
	id: string,
	expected: string | undefined,
	busy: Job,
	ownClaim: boolean,
): Promise<void> {
	const lastLaunch = { at: iso(deps.now()), outcome: "busy" as const, jobId: busy.id };
	await writeSchedule(deps.schedules, id, expected, (r) => {
		const { due: mark, current, ...rest } = r;
		const kept = ownClaim || current === undefined ? rest : { ...rest, current };
		// Only over a mark: a launch that consumed it keeps its record. Its own claim always goes.
		if (!mark) return ownClaim ? { ...kept, lastLaunch } : null;
		if (!mark.push) return { ...kept, lastLaunch };
		return { ...kept, due: { ...mark, at: iso(deps.now() + TRIGGER_INTERVAL_MS) }, lastLaunch };
	});
}

/** Removes the launch's claim `jobId`, only while the row still holds it; the mark stays. */
async function releaseClaim(deps: LaunchDeps, id: string, jobId: string): Promise<void> {
	await writeSchedule(deps.schedules, id, jobId, (r) => {
		const { current: _claim, ...rest } = r;
		return rest;
	});
}

/** One launch of a due schedule (spec "Launch"), the pump's step 4. Never throws for an expected failure. */
export async function launch(deps: LaunchDeps, due: ScheduleRow): Promise<LaunchOutcome> {
	// 1. Busy, from the row the pump read.
	const busy = await busyOf(deps, due);
	if (busy !== null) {
		await recordBusy(deps, due.id, due.current?.jobId, busy, false);
		return "busy";
	}
	// 2. Claim, then the busy check again under it (spec Ruling 90): hardening for two pump ticks
	// that overlap (a hook past EmDash's cron timeout, a stale task lock). A launch whose step 1
	// read the jobs before the other launch created its job, and that then claims a mark the
	// schedule's own cron task set after that launch let its claim go, sees the job here and
	// creates none, so two launches never both create a job.
	const jobId = deps.newId();
	const row = await claim(deps, due.id, jobId);
	if (row === null) return "in_flight";
	try {
		const late = await busyOf(deps, row);
		if (late !== null) {
			await recordBusy(deps, row.id, jobId, late, true);
			return "busy";
		}
	} catch (e) {
		// A storage error: the claim goes, while it is still ours, and the mark stays for the next
		// tick, so the schedule is not held for LAUNCH_CLAIM_STALE_MS by a claim with no job.
		await releaseClaim(deps, row.id, jobId).catch(() => undefined);
		throw e;
	}
	// 3. Pins and creator, each a pause before any fetch.
	let resolved: ResolvedTemplate;
	try {
		const checked = await checkPins(deps, row);
		if ("reason" in checked) return failed(deps, row.id, jobId, checked.code, checked.reason);
		resolved = checked;
	} catch (e) {
		// A storage error, or a template error other than the two: transient, and the claim goes.
		const code = errorCode(e);
		logFailure(deps, row.id, code, e);
		return failed(deps, row.id, jobId, code, undefined, e);
	}
	// 4. Create, as jobs/create { sourceId, templateId } does, under the claimed ID.
	const request: JobRequest = {
		id: jobId,
		sourceId: row.sourceId,
		templateId: row.templateId,
		templateRevision: row.templateRevision,
		dryRun: false,
		force: row.due?.force === true,
		origin: "schedule",
		scheduleId: row.id,
		scheduled: "open",
		feedSourceId: row.sourceId,
		publish: row.publish,
		batchSize: row.batchSize,
		budgetMs: row.budgetMs,
		journal: true,
		...missingOption(row),
		...(row.minRecords === undefined ? {} : { minRecords: row.minRecords }),
	};
	let result: Job | SkippedJob;
	try {
		result = await deps.create(request, resolved);
	} catch (e) {
		// An overlapping launch under the same claim created the job first (spec F19).
		const existing = e instanceof JobExistsError ? await deps.jobs.get(e.id) : null;
		if (existing === null) {
			const code = errorCode(e);
			logFailure(deps, row.id, code, e);
			return failed(deps, row.id, jobId, code, PAUSES[code], e);
		}
		result = existing;
	}
	// 5. Record.
	const at = iso(deps.now());
	if ("skipped" in result) {
		const lastLaunch = { at, outcome: "unchanged" as const };
		await record(deps, row.id, jobId, (r) => ({ row: { ...r, lastLaunch, launchFailures: 0 } }));
		// The fetch committed and the run ends here: hints delivered during it mark it again.
		await deps.remark?.(row.sourceId);
		return "unchanged";
	}
	const lastLaunch = { at, outcome: "started" as const, jobId: result.id };
	const { written } = await record(deps, row.id, jobId, (r) => ({
		row: { ...r, lastLaunch, launchFailures: 0 },
	}));
	if (written === null) await dropOrphan(deps, row.id, jobId, result.id);
	return "started";
}

/**
 * The claim was gone when the launch came to record its job (preflight F6): a pause, a rollback or
 * a newer launch took the schedule while the feed was fetched. The job is cancelled so it never
 * runs beside them. Only when the claim is really gone: a write that lost every attempt leaves
 * the claim, and the job, for the next launch to find.
 */
async function dropOrphan(
	deps: LaunchDeps,
	id: string,
	claimed: string,
	jobId: string,
): Promise<void> {
	const newest = await deps.schedules.get(id);
	if (newest?.current?.jobId === claimed) return;
	const lost = `fluximporter: schedule ${id}: the launch lost its claim;`;
	try {
		await deps.cancel(jobId);
		deps.warn(`${lost} cancelled job ${jobId}`);
	} catch (e) {
		if (e instanceof JobCloseError) {
			deps.warn(`${lost} cancelled job ${jobId}, which could not be closed: ${messageOf(e.cause)}`);
		} else {
			deps.warn(`${lost} job ${jobId} was not cancelled: ${messageOf(e)}`);
		}
	}
}

/** An error's message for the log, redacted. */
function messageOf(e: unknown): string {
	return redact(e instanceof Error ? e.message : String(e));
}

/** `cancelLaunched` cancelled the job but could not close it; finalization will see it. */
export class JobCloseError extends Error {
	constructor(
		readonly jobId: string,
		cause: unknown,
	) {
		super(`Job ${jobId} was cancelled but not closed`, { cause });
		this.name = "JobCloseError";
	}
}

/**
 * Cancels a job whose launch lost its claim, as `jobs/cancel` does (its file released and the
 * source's `lastImport` cleared, so the same content imports next time), then closes it, so
 * finalization neither logs it as a run nor pauses the schedule over it. A job that has finished
 * meanwhile is refused by the cancel and left open for finalization. A close that fails after
 * the cancel throws `JobCloseError`.
 */
export async function cancelLaunched(
	services: {
		deps: EngineDeps;
		uploads: UploadStore;
		keep: UploadKeeper;
		sources: Pick<SourceDeps, "sources">;
	},
	jobId: string,
): Promise<void> {
	const job = await changeJob(services.deps, services.uploads, jobId, "cancel", services.keep);
	if (job.sourceId !== undefined) {
		await clearLastImport(services.sources, job.sourceId, job.id).catch(() => {});
	}
	try {
		await updateJob(services.deps, jobId, (j) => ({ ...j, scheduled: "closed" }));
	} catch (e) {
		throw new JobCloseError(jobId, e);
	}
}

/**
 * The creator check's lookup over `ctx.users` (spec Ruling 43). Without the API it answers null,
 * so the schedule pauses `creator_gone` and the claim goes (preflight F18). EmDash returns a
 * disabled user with the role unchanged, so a disabled creator passes (spec F13, an open issue).
 */
export function userRoleOf(
	users: PluginContext["users"],
	warn: (message: string) => void,
): (id: string) => Promise<number | null> {
	return async (id) => {
		if (!users) {
			warn("fluximporter: ctx.users is not available (users:read); the creator check fails");
			return null;
		}
		return (await users.get(id))?.role ?? null;
	};
}

/** The launch's dependencies in a cron task (spec "Cron tasks and the hook"). */
export function launchDeps(ctx: PluginContext, services: Services): LaunchDeps {
	const warn = (message: string) => ctx.log.warn(message);
	return {
		schedules: schedulesCollection(ctx.storage),
		jobs: services.deps.jobs,
		templates: templatesCollection(ctx.storage),
		sources: services.sources.sources,
		cron: cronOf(ctx),
		userRole: userRoleOf(ctx.users, warn),
		create: (request, resolved) => createJobFrom(ctx, services, request, resolved),
		cancel: (jobId) => cancelLaunched(services, jobId),
		warn,
		now: Date.now,
		newId,
		mail: mailerOf(ctx),
		pushPins: services.sources.push?.pins,
		...remarkOf(ctx, services),
	};
}

/**
 * The end-of-run re-mark after a batch the routes ran (review I1): a completed import of a push
 * source re-marks its schedules whatever started it (an Admin, an agent or a re-run), with the
 * same gates as after a scheduled run (`remarkAfterRun`). Only when this call ended the job
 * (`wasUnfinished`: it was unfinished before the batch), so a finished job called again marks
 * nothing (re-review I1). Never after a failed, cancelled or dry run, or a rollback. Best effort:
 * never throws.
 */
export async function remarkAfterJob(
	ctx: PluginContext,
	services: Services,
	job: Job,
	wasUnfinished: boolean,
): Promise<void> {
	if (!wasUnfinished) return;
	if (job.status !== "completed" || job.dryRun || job.kind === "rollback") return;
	const sourceId = job.feedSourceId;
	if (sourceId === undefined) return;
	await remarkOf(ctx, services)
		.remark?.(sourceId)
		.catch(() => {});
}

/**
 * Wave 5 push: the end-of-run re-mark over `ctx`, with push receivers only (connectors.md §11.7).
 */
function remarkOf(ctx: PluginContext, services: Services): Pick<LaunchDeps, "remark"> {
	const { push, inbox, sources } = services.sources;
	if (!push || !inbox || Object.keys(push.receivers).length === 0) return {};
	const runDeps = {
		schedules: schedulesCollection(ctx.storage),
		jobs: services.deps.jobs,
		cron: cronOf(ctx),
		now: Date.now,
		warn: (message: string) => ctx.log.warn(message),
	};
	return {
		remark: async (sourceId) => {
			await remarkAfterRun(
				{
					sources,
					inbox,
					push,
					licence: pushLicenceOf(ctx, push),
					markDueSoon: (id) => markDueSoon(runDeps, id),
				},
				sourceId,
			);
		},
	};
}

/**
 * `ctx.email` and `ctx.site`, read when a message is sent. EmDash gives `ctx.email` only with
 * `email:send` and an active email provider (Settings → Email); without one, `send` is null and
 * each recipient's notification is recorded as not sent (`NO_PROVIDER`).
 */
export function mailerOf(ctx: Pick<PluginContext, "email" | "site">): Mailer {
	return {
		get send() {
			const email = ctx.email;
			return email === undefined ? null : (message: EmailMessage) => email.send(message);
		},
		get site() {
			return { name: ctx.site.name, url: ctx.site.url };
		},
	};
}
