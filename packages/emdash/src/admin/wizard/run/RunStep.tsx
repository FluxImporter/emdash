import { Banner, Button, Dialog, Link, LinkButton, Loader, Meter } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Counters, Job } from "../../../engine/types.js";
import { api, downloadLog } from "../../api.js";
import { ApiError, isForbidden, isRetryable } from "../../api-error.js";
import { describeError, describeJobError, FINAL_JOB_ERRORS } from "../../errors.js";
import { runUrl } from "../../home/links.js";
import { whenLabel } from "../../home/shared/When.js";
import { type Msg, useT, useTn, type Values } from "../../i18n.js";
import { M as SHARED } from "../../messages.js";
import { queryKeys } from "../../queries.js";
import { RETRY_DELAYS_MS, useJobDriver } from "../../run-driver.js";
import { PauseIcon, PlayIcon } from "../../ui/icons.js";
import { removedCounts } from "../../ui/messages.js";
import { RecordCounts } from "../../ui/RecordCounts.js";
import { useWizard } from "../context.js";
import { PublishingLine } from "../Publishing.js";
import { StepHeader } from "../StepHeader.js";
import {
	jobInput,
	ownerOf,
	publishingOfJob,
	reducer,
	saveOffered,
	toTemplate,
	type WizardAction,
} from "../state.js";
import { writeUrl } from "../url.js";
import { LiveLog } from "./LiveLog.js";
import { appendLog, type LogEntry } from "./log.js";
import { COUNT, M } from "./messages.js";

/**
 * The Run step: creates the real job (after saving a new template, when asked) or reopens
 * `?job=<id>`, drives it with `jobs/next` while the page is open, and offers pause, resume,
 * cancel, the log and a retry of failed records.
 */

/** The `once` key of the real job's creation (preflight F14). */
const RUN_KEY = "run";
/** What the dry run's total counts (Preview's `dryRunFinished`): records read, not removals. */
const processed = (c: Counters) =>
	c.created + c.updated + c.unchanged + c.locked + c.conflict + c.failed + c.filtered;

/**
 * The child records' counts of a job whose template has child maps (Task 42), as
 * `childCountsOf` (plugin `summaries.ts`) gives the Jobs rows and the run log.
 */
const childCounts = (job: Job) =>
	job.template.children === undefined
		? undefined
		: {
				maps: Object.keys(job.template.children),
				created: job.counters.childrenCreated ?? 0,
				updated: job.counters.childrenUpdated ?? 0,
				removed: job.counters.childrenRemoved ?? 0,
			};
const isActive = (job: Job) => job.status === "created" || job.status === "running";
/** A job that has stopped for good: what's left is a new import, or the Imports home (Task 16). */
const ended = (job: Job) =>
	job.status === "completed" || job.status === "cancelled" || job.status === "failed";

/**
 * A failure to show, and how to try the request again when that makes sense, or whether only a
 * new import is left (`restart`).
 */
interface Problem {
	error: unknown;
	retry?: () => void;
	restart?: boolean;
	/** "Import for real" failed: on a 403 its button stays, inert, holding the focus (M7). */
	importing?: boolean;
}

/**
 * Whether reading `?job=` failed for good (final review 2): a route's refusal such as the job not
 * found, not an offline error, a 429 or a 5xx (`isRetryable`), nor a 401 (signed out: sign in, then
 * try again). A 403 shows its sentence alone either way (`ErrorNotice`).
 */
function unreadable(error: unknown): boolean {
	return error instanceof ApiError && error.status !== 401 && !isRetryable(error);
}

export function RunStep() {
	const t = useT();
	const tn = useTn();
	const { i18n } = useLingui();
	const { state, dispatch, once, restart } = useWizard();
	const queryClient = useQueryClient();
	const latest = useRef(state);
	latest.current = state;
	const runId = state.run?.jobId ?? null;
	const total = state.dryRun?.total ?? null;

	/** The job as last seen: from the driver, or from a control's reply (preflight F13). */
	const [job, setJob] = useState<Job | null>(null);
	/** The job the driver drives; set once its job is known. */
	const [driveId, setDriveId] = useState<string | null>(null);
	const [problem, setProblem] = useState<Problem | null>(null);
	const [busy, setBusy] = useState(false);
	const [confirming, setConfirming] = useState(false);
	const progressId = useId();
	const driver = useJobDriver(driveId, api.next);
	/** The log's lines, from each job reply against the one before (`appendLog`). */
	const [log, setLog] = useState<readonly LogEntry[]>([]);
	const seen = useRef<Job | null>(null);
	const lineId = useRef(0);
	/** Task 34: the real run's creation in flight; a second click meanwhile does nothing. */
	const importing = useRef(false);
	const [importBusy, setImportBusy] = useState(false);
	/** The status line, which takes the focus once the real run replaces its dry run. */
	const statusRef = useRef<HTMLParagraphElement>(null);
	const [focusStatus, setFocusStatus] = useState(false);
	/** "Import for real" was refused with a 403: no import can start from this page (M7). */
	const importRefused = problem?.importing === true && isForbidden(problem.error);
	/**
	 * Task 34 N1: whether the import a dry run's claim (`startedAs`) names exists. A claim whose
	 * creation failed names a job that answers 404: that dry run was not imported, and "Import for
	 * real" repairs it under the same ID. Any other failure keeps the claim as an import.
	 */
	const [claim, setClaim] = useState<{ id: string; exists: boolean } | null>(null);
	const startedAs = job?.dryRun === true ? job.startedAs : undefined;

	useEffect(() => {
		if (driver.job) setJob(driver.job);
	}, [driver.job]);

	useEffect(() => {
		if (job === null) return;
		const prev = seen.current;
		seen.current = job;
		setLog((lines) => appendLog(lines, prev, job, () => ++lineId.current));
	}, [job]);

	const begin = useCallback(() => {
		setProblem(null);
		once(RUN_KEY, async () => {
			let s = latest.current;
			const { save } = s.options;
			// Only a choice Options offers: one left from edits since undone (or from a step bar
			// skip past Options) is moot, and the unedited template runs by ID and revision.
			if (saveOffered(s) && save.kind === "new") {
				// Ruling 13: the template is saved first, and the job runs from its ID and revision.
				const reply = await api.createTemplate({
					name: save.name,
					template: toTemplate(s, ownerOf(s)),
				});
				// The picker of a next import lists it (final review 3).
				void queryClient.invalidateQueries({ queryKey: queryKeys.allTemplates });
				const saved: WizardAction = {
					type: "templateSaved",
					id: reply.template.id,
					revision: reply.template.revision,
					name: reply.template.name,
					template: reply.template.template,
					warnings: reply.check.warnings,
				};
				dispatch(saved);
				s = reducer(s, saved);
			}
			const created = await api.createJob(jobInput(s, false));
			dispatch({ type: "runStarted", jobId: created.id });
			writeUrl({ job: created.id });
			setJob(created);
			setDriveId(created.id);
		}).catch((error: unknown) => setProblem({ error, retry: begin }));
	}, [once, dispatch, queryClient]);

	const load = useCallback((id: string) => {
		setProblem(null);
		api.getJob({ id }).then(
			(loaded) => {
				setJob(loaded);
				setDriveId(loaded.id);
			},
			(error: unknown) =>
				setProblem(unreadable(error) ? { error, restart: true } : { error, retry: () => load(id) }),
		);
	}, []);

	/**
	 * Task 34: the real run of a finished dry run of a source's staged file. The server builds it
	 * from the dry run (`dryRunOf`, Ruling 38), so it imports the file the dry run read, once. It
	 * replaces the dry run here: the URL, the log and the driver follow it.
	 */
	const importForReal = async () => {
		if (job === null || importing.current || importRefused) return;
		importing.current = true;
		setImportBusy(true);
		setProblem(null);
		try {
			const created = await api.createJob({ dryRunOf: job.id, dryRun: false });
			dispatch({ type: "runStarted", jobId: created.id });
			writeUrl({ job: created.id });
			seen.current = null;
			setLog([]);
			setJob(created);
			setDriveId(created.id);
			setFocusStatus(true);
		} catch (error) {
			setProblem({ error, importing: true });
		} finally {
			importing.current = false;
			setImportBusy(false);
		}
	};

	useEffect(() => {
		if (startedAs === undefined) return;
		let live = true;
		api.getJob({ id: startedAs }).then(
			() => {
				if (live) setClaim({ id: startedAs, exists: true });
			},
			(error: unknown) => {
				const gone = error instanceof ApiError && error.status === 404;
				if (live) setClaim({ id: startedAs, exists: !gone });
			},
		);
		return () => {
			live = false;
		};
	}, [startedAs]);

	useEffect(() => {
		if (!focusStatus) return;
		setFocusStatus(false);
		statusRef.current?.focus();
	}, [focusStatus]);

	const started = runId !== null;
	useEffect(() => {
		if (!started) begin();
	}, [started, begin]);
	// A reopened job, or one another mount of this step created: read it, then drive it.
	useEffect(() => {
		if (runId !== null && driveId === null) load(runId);
	}, [runId, driveId, load]);

	/** Sends a control and shows its reply as the job; then stops or restarts the driver. */
	const control = async (send: (i: { id: string }) => Promise<Job>, then: "stop" | "start") => {
		if (job === null) return;
		setProblem(null);
		setBusy(true);
		try {
			const reply = await send({ id: job.id });
			if (then === "stop") driver.stop();
			setJob(reply);
			if (then === "start") driver.start();
		} catch (error) {
			setProblem({ error });
		} finally {
			setBusy(false);
		}
	};

	const download = async (status?: "failed") => {
		if (job === null) return;
		setProblem(null);
		try {
			await downloadLog(job.id, status);
		} catch (error) {
			setProblem({ error });
		}
	};

	const number = (n: number, digits = 0) =>
		new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: digits }).format(n);

	const status: Status | null =
		job === null
			? problem
				? null
				: { msg: M.starting }
			: statusOf(job, driver.phase, driver.attempt);
	// The live region stays mounted while its text changes (review minor 3).
	const live = (
		<div className="flex items-center gap-3">
			{status && (job === null || isActive(job)) ? (
				// Beside its visible text, the spinner is not announced a second time.
				<span aria-hidden="true">
					<Loader size="sm" />
				</span>
			) : null}
			<p
				ref={statusRef}
				tabIndex={-1}
				className="text-base font-semibold text-kumo-default outline-none"
				aria-live="polite"
			>
				{status ? t(status.msg, status.values) : null}
			</p>
		</div>
	);

	// How the entries go live (final review 1): the job's own once it is known, the draft's before
	// it starts; a job reopened by URL says nothing until it is read, as the draft is not its own.
	// Not once the job has ended, nor for a dry run, which writes nothing.
	const publishing =
		job !== null
			? job.dryRun || job.status === "completed" || job.status === "cancelled"
				? null
				: publishingOfJob(job)
			: runId === null
				? state.options
				: null;
	const publishingLine = publishing === null ? null : <PublishingLine publishing={publishing} />;

	// A job reopened by URL has no draft, so its source's name is not known here.
	const sourceName = state.source?.label ?? state.base?.name ?? null;
	const summary =
		job === null
			? undefined
			: t(sourceName === null ? M.summaryNoSource : M.summary, {
					...(sourceName === null ? {} : { source: sourceName }),
					collection: job.template.collection,
					locale: job.template.locale,
					when: whenLabel(job.createdAt, Date.now(), i18n.locale || "en", t),
				});
	const header = <StepHeader {...(summary === undefined ? {} : { summary })} />;

	if (job === null) {
		return (
			// The same shape as below, so the live region stays mounted when the job arrives.
			<div className="flex flex-col gap-4">
				{header}
				{null}
				<section
					aria-label={t(M.progress)}
					className="flex flex-col gap-3 rounded-lg border border-kumo-hairline bg-kumo-base p-4"
				>
					<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">{live}</div>
					{publishingLine}
				</section>
				{problem ? (
					<ErrorNotice
						error={problem.error}
						onRetry={problem.retry}
						onRestart={problem.restart === true ? (restart ?? undefined) : undefined}
					/>
				) : null}
			</div>
		);
	}

	const done = processed(job.counters);
	const active = isActive(job);
	const rate = driver.recordsPerSecond;
	const showRate = active && rate !== null && rate > 0;
	// Nothing remains once the first pass has read every record: the retry pass and the missing
	// phase show no time left.
	const remaining = total === null ? 0 : total - done;
	const secondsLeft = showRate && remaining > 0 ? Math.ceil(remaining / rate) : null;

	// Only while the job runs: a pause or cancel ends the drive that failed (review 1).
	const driverFailed = active && driver.phase === "error";
	// A 403 leaves nothing to control: every control would answer 403 again (review minor 4).
	const controllable = !(
		(driverFailed && isForbidden(driver.error)) ||
		(problem !== null && isForbidden(problem.error))
	);
	const c = job.counters;
	const completed = job.status === "completed" && !job.dryRun;
	// Task 34: a finished dry run of a source's staged file can be imported for real from here,
	// once: a dry run already imported names its import instead (M8). The button stays, inert,
	// after its own 403, so the focus it holds is not lost (M7).
	// Task 34 N1: a claim is an import once its job is found; while that is checked, neither shows.
	const claimChecked = claim !== null && claim.id === job.startedAs;
	const imported = job.dryRun && job.startedAs !== undefined && claimChecked && claim.exists;
	const unclaimed = job.startedAs === undefined || (claimChecked && !claim.exists);
	// Task 34 N2: never an agent's dry run, which the agent imports with start_import.
	const realRunOffered =
		(controllable || importRefused) &&
		job.dryRun &&
		job.status === "completed" &&
		job.kind !== "rollback" &&
		job.origin !== "agent" &&
		unclaimed &&
		(job.feedSourceId ?? job.sourceId) !== undefined;

	return (
		<div className="flex flex-col gap-4">
			{header}
			{job.status === "failed" && job.error ? <JobError error={job.error} /> : null}
			<section
				aria-label={t(M.progress)}
				className="flex flex-col gap-3 rounded-lg border border-kumo-hairline bg-kumo-base p-4"
			>
				<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
					{live}
					{showRate || secondsLeft !== null ? (
						<p className="flex flex-wrap gap-x-3 text-sm text-kumo-subtle tabular-nums">
							{secondsLeft !== null ? (
								<span>{t(M.timeLeft, { time: duration(secondsLeft, i18n.locale) })}</span>
							) : null}
							{showRate ? <span>{tn(COUNT.rate, Math.round(rate * 10) / 10)}</span> : null}
						</p>
					) : null}
				</div>
				{publishingLine}
				{job.dryRun ? <p className="text-sm text-kumo-subtle">{t(M.dryRun)}</p> : null}
				{imported && job.startedAs !== undefined ? (
					<p className="flex flex-wrap gap-x-2 text-sm">
						<span>{t(M.dryRunImported)}</span>
						<Link href={runUrl(job.startedAs)}>{t(M.openImport)}</Link>
					</p>
				) : null}

				{job.status === "completed" || job.status === "cancelled" ? null : total !== null &&
					total > 0 ? (
					<Meter
						label={t(M.progress)}
						value={Math.min(done, total)}
						max={total}
						customValue={t(M.progressCount, {
							done: number(Math.min(done, total)),
							total: number(total),
						})}
					/>
				) : active ? (
					// A job reopened by URL has no known total (Coordinator's call 5).
					<div className="flex w-full flex-col gap-2">
						<span id={progressId} className="text-xs text-kumo-subtle">
							{t(M.progress)}
						</span>
						<progress className="w-full" aria-labelledby={progressId} />
					</div>
				) : null}

				<section aria-label={t(M.counts)}>
					<RecordCounts
						counts={{
							created: c.created,
							updated: c.updated,
							unchanged: c.unchanged,
							failed: c.failed,
							locked: c.locked,
							conflict: c.conflict,
							filtered: c.filtered,
							...removedCounts(c.removed, job.template.rules?.missing?.action),
						}}
						childCounts={childCounts(job)}
					/>
				</section>

				<div className="flex flex-wrap items-center gap-2 pt-1">
					{controllable && active ? (
						<Button
							variant="secondary"
							icon={<PauseIcon aria-hidden="true" />}
							disabled={busy}
							onClick={() => void control(api.pause, "stop")}
						>
							{t(M.pause)}
						</Button>
					) : null}
					{controllable &&
					(job.status === "paused" || (job.status === "failed" && !finalError(job))) ? (
						<Button
							variant="primary"
							icon={<PlayIcon aria-hidden="true" />}
							disabled={busy}
							onClick={() => void control(api.resume, "start")}
						>
							{t(M.resume)}
						</Button>
					) : null}
					{realRunOffered ? (
						<Button
							variant="primary"
							icon={<PlayIcon aria-hidden="true" />}
							aria-disabled={importBusy || importRefused || undefined}
							aria-busy={importBusy || undefined}
							onClick={() => void importForReal()}
						>
							{t(M.importForReal)}
						</Button>
					) : null}
					{completed ? (
						<LinkButton
							variant="primary"
							href={`/_emdash/admin/content/${encodeURIComponent(job.template.collection)}`}
						>
							{t(M.viewEntries)}
						</LinkButton>
					) : null}
					{controllable && completed && c.failed > 0 ? (
						<Button
							variant="secondary"
							disabled={busy}
							onClick={() => void control(api.retry, "start")}
						>
							{t(M.retryFailed)}
						</Button>
					) : null}
					<Button variant="secondary" onClick={() => void download()}>
						{t(M.downloadLog)}
					</Button>
					{c.failed > 0 ? (
						<Button variant="secondary" onClick={() => void download("failed")}>
							{t(M.downloadFailed)}
						</Button>
					) : null}
					{restart !== null && ended(job) ? (
						<Button variant="secondary" onClick={restart}>
							{t(M.startNew)}
						</Button>
					) : null}
					{controllable && (active || job.status === "paused" || job.status === "failed") ? (
						<Dialog.Root role="alertdialog" open={confirming} onOpenChange={setConfirming}>
							<Dialog.Trigger
								render={
									<Button variant="secondary-destructive" disabled={busy}>
										{t(M.cancel)}
									</Button>
								}
							/>
							<Dialog className="p-6">
								<Dialog.Title className="text-lg font-semibold">{t(M.cancelTitle)}</Dialog.Title>
								<Dialog.Description className="mt-2 text-sm text-kumo-subtle">
									{t(M.cancelBody)}
								</Dialog.Description>
								<div className="mt-4 flex justify-end gap-3">
									<Dialog.Close render={<Button variant="secondary">{t(M.cancelKeep)}</Button>} />
									<Button
										variant="secondary-destructive"
										onClick={() => {
											setConfirming(false);
											void control(api.cancel, "stop");
										}}
									>
										{t(M.cancel)}
									</Button>
								</div>
							</Dialog>
						</Dialog.Root>
					) : null}
				</div>

				{job.status === "completed" || job.status === "cancelled" ? null : (
					<p className="text-sm text-kumo-subtle">{t(M.leaving)}</p>
				)}
			</section>

			{driverFailed ? <ErrorNotice error={driver.error} onRetry={driver.start} /> : null}
			{problem ? <ErrorNotice error={problem.error} onRetry={problem.retry} /> : null}
			{log.length === 0 ? null : <LiveLog entries={log} />}
		</div>
	);
}

type Status = { msg: Msg; values?: Values };

/** The line that says what the job is doing; null while a driver error is shown instead. */
function statusOf(
	job: Job,
	phase: ReturnType<typeof useJobDriver>["phase"],
	attempt: number,
): Status | null {
	switch (job.status) {
		case "completed":
			// M8: a dry run imported nothing; whether it was imported since is said below it.
			return { msg: job.dryRun ? M.dryRunCompleted : M.completed };
		case "cancelled":
			return { msg: M.cancelled };
		case "paused":
			return { msg: M.paused };
		case "failed":
			return null;
	}
	if (phase === "error") return null;
	if (phase === "waiting") return { msg: M.waiting };
	if (phase === "retrying") {
		return { msg: M.retrying, values: { attempt, max: RETRY_DELAYS_MS.length } };
	}
	// The retry pass recounts its records, so it has its own label (Task 4 review).
	return { msg: job.phase === "retry" ? M.retryPass : M.importing };
}

/** `seconds` as a rounded, localised duration: seconds under a minute, else minutes. */
function duration(seconds: number, locale: string): string {
	const [value, unit] = seconds < 60 ? [seconds, "second"] : [Math.round(seconds / 60), "minute"];
	return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).format(value);
}

/** A failed job no resume can cure (final review 2). */
function finalError(job: Job): boolean {
	return job.error !== null && FINAL_JOB_ERRORS.has(job.error.code);
}

/** A failed job's error, never with an upload ID in it (preflight F15). */
function JobError(props: { error: { code: string; message: string } }) {
	const t = useT();
	const d = describeJobError(props.error);
	return <Banner variant="error" title={t(d.msg)} description={d.detail} />;
}

/**
 * A failed request's sentence, its specifics, and "Try again" when given, else "Start a new
 * import" when given. A 403 has neither: the user's role does not change by trying again, and no
 * import can start (Review Focus 2).
 */
function ErrorNotice(props: {
	error: unknown;
	onRetry?: (() => void) | undefined;
	onRestart?: (() => void) | undefined;
}) {
	const t = useT();
	const d = describeError(props.error);
	const { error, onRetry, onRestart } = props;
	const forbidden = isForbidden(error);
	const description =
		d.detail === undefined && d.problems === undefined ? undefined : (
			<>
				{d.detail === undefined ? null : <p>{d.detail}</p>}
				{d.problems === undefined ? null : (
					<ul>
						{d.problems.map((p) => (
							<li key={p}>{p}</li>
						))}
					</ul>
				)}
			</>
		);
	return (
		<Banner
			variant="error"
			role="alert"
			title={t(d.msg, d.values)}
			description={description}
			action={
				forbidden ? undefined : onRetry ? (
					<Button variant="secondary" onClick={onRetry}>
						{t(SHARED.tryAgain)}
					</Button>
				) : onRestart ? (
					<Button variant="secondary" onClick={onRestart}>
						{t(M.startNew)}
					</Button>
				) : undefined
			}
		/>
	);
}
