/**
 * Run notifications (Task 31): a schedule's recipients get a summary of its runs (every run, or
 * only one that went wrong) and alerts when a launch fails, the source cannot be read or has too
 * few records, or the schedule pauses itself. Each email goes through `ctx.email.send()` (the
 * `email:send` capability), one message per recipient so no one sees the other addresses, in
 * plain text. A send that fails is recorded, never thrown: it never fails a job or a launch.
 */
import { JobError } from "../engine/jobs.js";
import type { KvCollection } from "../engine/ports.js";
import {
	type Job,
	type NotificationKind,
	type NotificationRecord,
	TOO_FEW_RECORDS,
} from "../engine/types.js";
import { hostOf } from "../sources/net.js";
import {
	type CronPort,
	type PauseReason,
	type RunEntry,
	runVerdict,
	type ScheduleRow,
	scheduleTask,
	WRITE_ATTEMPTS,
} from "./schedules.js";
import type { SourceRow } from "./sources.js";
import { cut, redact } from "./summaries.js";

export type { NotificationKind, NotificationRecord };

/** The kinds that are alerts, not a run's summary. */
export type AlertKind = Exclude<NotificationKind, "summary">;

/** The most addresses a schedule emails (shared with the WordPress plugin). */
export const NOTIFY_MAX_RECIPIENTS = 10;
/**
 * Alerts about launches that made no job, kept on the schedule: whole alerts, each with all its
 * recipients' records, so at most `NOTIFICATIONS_KEPT × NOTIFY_MAX_RECIPIENTS` records.
 */
export const NOTIFICATIONS_KEPT = 20;
/**
 * Records kept on a job, the newest: two endings' worth, so an Admin's retries never grow it
 * without bound, and the latest ending (which `sentFor` reads) is always whole.
 */
export const JOB_NOTIFICATIONS_KEPT = 2 * NOTIFY_MAX_RECIPIENTS;
/** Failed rows a summary lists. */
export const FAILED_ROWS_LISTED = 10;
/** The error recorded when the site has no email provider (EmDash then gives no `ctx.email`). */
export const NO_PROVIDER = "No email provider is set up in Settings → Email";

/** Who a schedule emails, and when it sends a run's summary (alerts go whatever `summary` says). */
export interface ScheduleNotify {
	recipients: string[];
	summary: "always" | "problems" | "off";
}

/**
 * An address a schedule can email: one `@`, no spaces, brackets, quotes or list separators, and
 * a dot in the domain. Deliberately loose: the provider has the last word.
 */
export const EMAIL_ADDRESS =
	/^[^\s@<>()[\]\\,;:"]{1,64}@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:".]{2,}$/;
const EMAIL_MAX = 254;

export function isEmailAddress(text: string): boolean {
	return text.length <= EMAIL_MAX && EMAIL_ADDRESS.test(text);
}

/** Why a recipient list is refused (an address that isn't one, or one listed twice); null when fine. */
export function recipientsProblem(recipients: readonly string[]): string | null {
	const bad = recipients.find((r) => !isEmailAddress(r));
	if (bad !== undefined) return `${JSON.stringify(cut(bad, 100))} is not an email address`;
	const seen = new Set<string>();
	for (const r of recipients) {
		const key = r.toLowerCase();
		if (seen.has(key)) return `${r} is listed twice`;
		seen.add(key);
	}
	return null;
}

/** What `ctx.email.send()` takes, as the plugin uses it: one address, plain text. */
export interface EmailMessage {
	to: string;
	subject: string;
	text: string;
}

/** The plugin's email access and the site it writes about. */
export interface Mailer {
	/** `ctx.email.send`; null when EmDash gives no `ctx.email` (no active provider). */
	readonly send: ((message: EmailMessage) => Promise<void>) | null;
	/** `ctx.site`: its name and its public origin, which the links use. */
	readonly site: { name: string; url: string };
}

/** A failed record row, for a summary: its key (null when it had none), seq and errors. */
export interface FailedRow {
	key: string | null;
	seq: number;
	message: string;
}

/** What a summary says beyond the job and the schedule. */
export interface SummaryDetails {
	failedRows?: readonly FailedRow[];
	/** The source's name and host (never its URL, which can carry a secret). */
	source?: string;
	/** The schedule's next run; null or absent: not scheduled. */
	nextRunAt?: string | null;
	/** The pause the run caused, for an alert. */
	pause?: PauseReason;
}

/** Job error codes of a source the reader could not parse. */
const SOURCE_SYNTAX_ERRORS: ReadonlySet<string> = new Set(["csv_syntax", "source_syntax"]);

/** The alert kind of a launch failure's stored code: an unreadable source, else a fetch failure. */
function launchKindOf(code: string | undefined): NotificationKind {
	return code !== undefined && SOURCE_SYNTAX_ERRORS.has(code.toLowerCase())
		? "source_syntax"
		: "fetch_failed";
}

/** True on the first failure of a kind after a success, and when the schedule pauses; false on a repeat. */
export function shouldAlert(
	previous: ScheduleRow["lastLaunch"],
	kind: NotificationKind,
	pausing: boolean,
): boolean {
	if (pausing) return true;
	if (previous?.outcome !== "failed") return true;
	return launchKindOf(previous.errorCode) !== kind;
}

/**
 * The alert kind of a failed launch: a source the reader could not parse, else the schedule
 * pausing itself, else a fetch failure (any transient failure counts as one).
 */
export function launchAlertKind(error: unknown, pausing: boolean): AlertKind {
	if (error instanceof JobError && error.sourceCode !== undefined) {
		if (SOURCE_SYNTAX_ERRORS.has(error.sourceCode)) return "source_syntax";
	}
	return pausing ? "schedule_paused" : "fetch_failed";
}

/** "Problems": the job failed, any record failed, or the missing phase refused (spec item 1). */
export function isProblemRun(job: Job, outcome: RunEntry["outcome"]): boolean {
	return job.status === "failed" || job.counters.failed > 0 || outcome === "missing_refused";
}

/**
 * What a finished scheduled job's recipients are told: an alert (it replaces the summary, which
 * its text holds), a summary as `notify.summary` says, or nothing. `pausing`: the run pauses an
 * enabled schedule.
 */
export function runNoticeKind(
	job: Job,
	row: ScheduleRow,
	pausing: boolean,
): NotificationKind | null {
	const notify = row.notify;
	if (notify === undefined || notify.recipients.length === 0) return null;
	const { outcome } = runVerdict(job);
	const alert: NotificationKind | null =
		outcome === "too_few_records"
			? "too_few_records"
			: job.status === "failed" && job.error !== null && SOURCE_SYNTAX_ERRORS.has(job.error.code)
				? "source_syntax"
				: pausing
					? "schedule_paused"
					: null;
	if (alert !== null && shouldAlert(row.lastLaunch, alert, pausing)) return alert;
	if (notify.summary === "always") return "summary";
	if (notify.summary === "problems" && isProblemRun(job, outcome)) return "summary";
	return null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** A day in UTC as the digest writes it: "01 May 2026". */
export function reportDate(iso: string): string {
	const d = new Date(iso);
	return `${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function reportTime(iso: string): string {
	const d = new Date(iso);
	return `${reportDate(iso)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

/** One line: a name or message never breaks the subject or the layout. */
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** An engine or provider message for an email: one line, no upload ID, cut. */
const said = (text: string, max: number) => cut(redact(oneLine(text)), max);

/** The Imports pages, as `src/admin/home/links.ts` builds them. */
const ADMIN = "/_emdash/admin/plugins/fluximporter";
const jobPath = (id: string) => `${ADMIN}/import?step=run&job=${encodeURIComponent(id)}`;
const SCHEDULES_PATH = `${ADMIN}/imports?tab=schedules`;

/** `path` on the site's origin (`ctx.site.url`); the path alone when the origin is unusable. */
function linkTo(site: { url: string }, path: string): string {
	try {
		return new URL(path, site.url).href;
	} catch {
		return path;
	}
}

const OUTCOME_WORDS: Readonly<Record<RunEntry["outcome"], string>> = {
	completed: "completed",
	failed: "failed",
	cancelled: "cancelled",
	missing_refused: "stopped, too many entries were missing from the feed",
	empty_feed: "stopped, the feed was empty",
	too_few_records: "stopped, the source had too few records",
};

/** Why a schedule paused, as the Schedules tab says it after "Paused: because". */
const PAUSE_WORDS: Readonly<Record<PauseReason, string>> = {
	template_gone: "its template was deleted",
	template_changed: "its template changed after it was scheduled",
	source_gone: "its source was deleted",
	source_changed: "its source's address or credential changed",
	creator_gone: "the person who turned it on can no longer import",
	invalid_template: "its template no longer fits the site",
	credential_missing: "its source's credential no longer exists",
	url_blocked: "its source's address cannot be fetched from the site",
	too_large: "the feed was larger than the site accepts",
	too_many_pages: "the feed had more pages than its template's Most pages",
	paging_other_host: "the feed's next page was on another host than its source",
	fetch_failed: "the feed could not be fetched several times in a row",
	job_failed: "an import it ran failed",
	cancelled: "an import it ran was cancelled",
	rolled_back: "an import it ran was rolled back",
	missing_refused: "too many entries were missing from the feed",
	empty_feed: "the feed was empty",
	too_few_records: "the source had too few records",
};

/** The end of an alert's subject. */
const ALERT_SUBJECTS: Readonly<Record<AlertKind, string>> = {
	fetch_failed: "the feed could not be fetched",
	source_syntax: "the source could not be read",
	too_few_records: "the source had too few records",
	schedule_paused: "the schedule paused",
};

/** The counts a summary lists when not zero, in this order. */
const COUNTS: readonly [keyof Job["counters"], string][] = [
	["created", "Created"],
	["updated", "Updated"],
	["unchanged", "Unchanged"],
	["removed", "Removed"],
	["failed", "Failed"],
	["conflict", "Changed on the site, left alone"],
	["locked", "Locked"],
	["filtered", "Filtered out"],
];

const PAUSED = "It runs again once an Administrator switches it on under Imports → Schedules.";

function subjectOf(
	kind: NotificationKind,
	schedule: ScheduleRow,
	site: { name: string },
	at: string,
) {
	const where = `${oneLine(schedule.name)} · ${oneLine(site.name)}`;
	return kind === "summary"
		? `Import report: ${where} · ${reportDate(at)}`
		: `Import problem: ${where} · ${ALERT_SUBJECTS[kind]}`;
}

/**
 * A job error's sentence for an email, chosen by its code (Task 31 review, Minor 2). Emails leave
 * the site, and an engine message can hold anything an exception said (a URL with a token, a
 * host, an address), so no message goes out but `TOO_FEW_RECORDS`', which the engine builds from
 * two numbers only (`tooFewMessage` in `src/engine/batch.ts`).
 */
const JOB_ERRORS: Readonly<Record<string, string>> = {
	[TOO_FEW_RECORDS]: "the source had fewer records than this import needs",
	csv_syntax: "the source could not be read",
	source_syntax: "the source could not be read",
	source_missing: "the file for this import is no longer available",
	invalid_template: "the import settings no longer fit the collection",
	internal: "the import stopped after repeated unexpected errors",
};
const SAFE_CODE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
/** `TOO_FEW_RECORDS`' message as the engine writes it: two numbers and fixed words. */
const TOO_FEW_MESSAGE = /^The source has [\d,]+ records?; this import needs at least [\d,]+$/;

function errorLine(error: { code: string; message: string }): string {
	const words = Object.hasOwn(JOB_ERRORS, error.code) ? JOB_ERRORS[error.code] : undefined;
	if (words === undefined || !SAFE_CODE.test(error.code)) {
		return SAFE_CODE.test(error.code)
			? `Error: the import stopped with an error (${error.code}).`
			: "Error: the import stopped with an error.";
	}
	const counts =
		error.code === TOO_FEW_RECORDS && TOO_FEW_MESSAGE.test(error.message)
			? ` ${error.message}.`
			: "";
	return `Error: ${words} (${error.code}).${counts}`;
}

/** The next run in UTC; none while the schedule is paused or has no task. */
function nextRun(details: { nextRunAt?: string | null; pause?: PauseReason }): string {
	if (details.nextRunAt) return reportTime(details.nextRunAt);
	return details.pause === undefined ? "not scheduled" : "none while the schedule is paused";
}

/** The lines every summary shares: what the run did, its failed rows, the source, next run, link. */
function summaryLines(
	job: Job,
	schedule: ScheduleRow,
	site: { url: string },
	details: SummaryDetails,
): string[] {
	const { outcome } = runVerdict(job);
	const lines = [
		`${oneLine(schedule.name)} finished an import at ${reportTime(job.updatedAt)}: ${OUTCOME_WORDS[outcome]}.`,
	];
	if (job.status === "failed" && job.error !== null) lines.push(errorLine(job.error));
	lines.push("", "Summary:");
	const counts = COUNTS.flatMap(([key, label]) => {
		const n = job.counters[key] ?? 0;
		return n > 0 ? [`  ${label}: ${n}`] : [];
	});
	lines.push(...(counts.length > 0 ? counts : ["  No changes"]));
	const rows = (details.failedRows ?? []).slice(0, FAILED_ROWS_LISTED);
	if (rows.length > 0) {
		lines.push("", "Failed rows:");
		for (const row of rows) {
			const key = row.key === null ? `record ${row.seq + 1}` : said(row.key, 100);
			lines.push(`  - ${key}: ${said(row.message, 200)}`);
		}
		const more = job.counters.failed - rows.length;
		if (more > 0) lines.push(`  and ${more} more`);
	}
	lines.push("");
	if (details.source !== undefined) lines.push(`Source: ${oneLine(details.source)}`);
	lines.push(`Next run: ${nextRun(details)}`);
	lines.push(`Open the import: ${linkTo(site, jobPath(job.id))}`);
	return lines;
}

/** A run's summary (the earlier proposal's digest), in plain text. */
export function summaryMessage(
	job: Job,
	schedule: ScheduleRow,
	site: { name: string; url: string },
	details: SummaryDetails = {},
): { subject: string; text: string } {
	return {
		subject: subjectOf("summary", schedule, site, job.updatedAt),
		text: `${summaryLines(job, schedule, site, details).join("\n")}\n`,
	};
}

/** What a finished job's recipients get: its summary, or an alert that leads with the problem. */
export function runMessage(
	kind: NotificationKind,
	job: Job,
	schedule: ScheduleRow,
	site: { name: string; url: string },
	details: SummaryDetails = {},
): { subject: string; text: string } {
	if (kind === "summary") return summaryMessage(job, schedule, site, details);
	const lines: string[] = [];
	// The summary below gives the engine's error.
	if (kind === "too_few_records") {
		lines.push("The import stopped before changing anything: the source had too few records.");
	} else if (kind === "source_syntax") {
		lines.push("The import stopped: the source could not be read.");
	}
	if (details.pause !== undefined) {
		lines.push(`The schedule paused itself: ${PAUSE_WORDS[details.pause]}. ${PAUSED}`);
	}
	const body = summaryLines(job, schedule, site, details);
	return {
		subject: subjectOf(kind, schedule, site, job.updatedAt),
		text: `${[...lines, "", ...body].join("\n")}\n`,
	};
}

/** What a failed launch says beyond the schedule. */
export interface LaunchDetails {
	/** The launch's error code (never its message, which can name hosts and URLs). */
	code: string;
	at: string;
	/** The pause the failure caused; absent for a transient failure. */
	pause?: PauseReason;
	/** Transient failures in a row so far, and how many pause the schedule. */
	failures: number;
	failuresToPause: number;
	source?: string;
	nextRunAt?: string | null;
}

const LAUNCH_PROBLEMS: Readonly<Record<AlertKind, string>> = {
	fetch_failed: "the feed could not be fetched",
	source_syntax: "the source could not be read",
	too_few_records: "the source had too few records",
	schedule_paused: "the import could not be started",
};

/** An alert about a launch that made no job. */
export function launchMessage(
	kind: AlertKind,
	schedule: ScheduleRow,
	site: { name: string; url: string },
	details: LaunchDetails,
): { subject: string; text: string } {
	const lines = [
		`${oneLine(schedule.name)} could not start an import at ${reportTime(details.at)}.`,
		`Problem: ${LAUNCH_PROBLEMS[kind]} (${details.code}).`,
	];
	if (details.pause !== undefined) {
		lines.push(`The schedule paused itself: ${PAUSE_WORDS[details.pause]}. ${PAUSED}`);
	} else {
		lines.push(
			`It tries again at its next run. After ${details.failuresToPause} failures in a row it pauses (${details.failures} so far).`,
		);
	}
	lines.push("");
	if (details.source !== undefined) lines.push(`Source: ${oneLine(details.source)}`);
	lines.push(`Next run: ${nextRun(details)}`);
	lines.push(`Open the schedules: ${linkTo(site, SCHEDULES_PATH)}`);
	return { subject: subjectOf(kind, schedule, site, details.at), text: `${lines.join("\n")}\n` };
}

/** A failed send's error for the record: one line, no upload ID, cut. */
function sendError(e: unknown): string {
	if (e instanceof Error && e.name === "EmailNotConfiguredError") return NO_PROVIDER;
	const text = said(e instanceof Error ? e.message : String(e), 200);
	return text === "" ? "The email could not be sent" : text;
}

/**
 * Sends `message` to each recipient, one `send` each, together; never throws. Each recipient's
 * record says whether it went; with no provider (no `send`) none does.
 */
export async function sendAll(
	mail: Mailer,
	recipients: readonly string[],
	kind: NotificationKind,
	message: { subject: string; text: string },
	at: string,
): Promise<NotificationRecord[]> {
	const send = mail.send;
	return Promise.all(
		recipients.map(async (to): Promise<NotificationRecord> => {
			if (send === null) return { kind, to, at, ok: false, error: NO_PROVIDER };
			try {
				await send({ to, subject: message.subject, text: message.text });
				return { kind, to, at, ok: true };
			} catch (e) {
				return { kind, to, at, ok: false, error: sendError(e) };
			}
		}),
	);
}

/** The source's name and host, or its kind for a provider's source; undefined when it is gone. */
export async function sourceLabel(
	sources: Pick<KvCollection<SourceRow>, "get">,
	id: string,
): Promise<string | undefined> {
	const row = await sources.get(id);
	if (row === null) return undefined;
	let where: string = row.kind ?? "";
	if (row.url !== undefined) {
		try {
			where = hostOf(new URL(row.url));
		} catch {
			where = "";
		}
	}
	return where === "" ? row.name : `${row.name} (${where})`;
}

/** The schedule's next run from its cron task; null without one. */
export async function nextRunOf(cron: CronPort, scheduleId: string): Promise<string | null> {
	const task = (await cron.list()).find((t) => t.name === scheduleTask(scheduleId));
	return task?.nextRunAt ?? null;
}

/**
 * The records of the newest `alerts` alerts, newest first: one alert is the run of records with
 * the same `at` and `kind`, so an alert is never cut short of some of its recipients.
 */
function newestAlerts(
	records: readonly NotificationRecord[],
	alerts: number,
): NotificationRecord[] {
	let seen = 0;
	let end = 0;
	for (let i = 0; i < records.length; i++) {
		const r = records[i] as NotificationRecord;
		const prev = records[i - 1];
		if (prev === undefined || prev.at !== r.at || prev.kind !== r.kind) seen++;
		if (seen > alerts) break;
		end = i + 1;
	}
	return records.slice(0, end);
}

/**
 * Puts a launch's notifications at the head of the schedule's, keeping the last
 * `NOTIFICATIONS_KEPT` alerts whole. Not conditional on the claim: it changes nothing a launch
 * or route reads. False when the row is gone or every attempt lost.
 */
export async function keepLaunchNotifications(
	schedules: KvCollection<ScheduleRow>,
	id: string,
	records: readonly NotificationRecord[],
): Promise<boolean> {
	for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
		const read = await schedules.getVersioned(id);
		if (!read) return false;
		const notifications = newestAlerts(
			[...records, ...(read.value.notifications ?? [])],
			NOTIFICATIONS_KEPT,
		);
		const next = { ...read.value, notifications };
		if ((await schedules.compareAndSet(id, read.revision, next)).applied) return true;
	}
	return false;
}
