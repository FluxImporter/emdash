/**
 * The agent routes' rules (M6c): `jobs/plan`, `jobs/start`, `jobs/step` and `jobs/status`. Every
 * limit an agent works under is checked here, by the server, never by the client (spec Ruling
 * 35): saved templates only, no missing phase, a completed agent dry run before any write, one
 * real job per dry run, agent jobs only for `next_batch`, and always a journal. Also
 * `jobs/create`'s `dryRunOf` (Task 34, Ruling 38), which claims a dry run the same way.
 */
import { JobError, JobExistsError } from "../engine/jobs.js";
import { type KvCollection, SourceMissingError } from "../engine/ports.js";
import { isPurging } from "../engine/rollback.js";
import type { EngineDeps, Job, RecordStatus } from "../engine/types.js";
import { type JobRequest, type ResolvedTemplate, resolveJobTemplate } from "./job-templates.js";
import { recordPage, ServiceError } from "./service.js";
import {
	type JobSummary,
	RECORD_PAGE,
	type RecordSummary,
	redact,
	summarize,
	summarizeRecord,
} from "./summaries.js";
import type { SavedTemplate } from "./templates.js";

/** Rounds of `startFromDryRun`'s claim before it answers `CONFLICT` (plan Ruling 11). */
export const CLAIM_ATTEMPTS = 5;
export const SOURCE_FILE_MISSING_MESSAGE =
	"The dry run's data is no longer stored; run dry_run again";
/**
 * `SOURCE_FILE_MISSING` on `jobs/plan`, where there is no dry run yet: calling dry_run again fits
 * both the text and the sourceId paths (final review).
 */
export const PLAN_SOURCE_MISSING_MESSAGE =
	"The data to plan from is no longer stored; call dry_run again";
export const XLSX_TEXT_MESSAGE =
	"An XLSX workbook is a binary file and cannot be sent as text; use a URL source instead";

/** What the agent rules need from a request (plan Ruling 7); `routes.ts` builds it. */
export interface AgentDeps {
	jobs: KvCollection<Job>;
	templates: Pick<KvCollection<SavedTemplate>, "get">;
	/** `createJobFrom`: a job under `request.id` (when set), or `JobExistsError`. */
	create(request: JobRequest, resolved: ResolvedTemplate): Promise<Job>;
	/** Stages pasted text as `sources/paste` does; resolves the upload ID. */
	stage(text: string): Promise<string>;
	/** Deletes a staged file. */
	unstage(uploadId: string): Promise<void>;
	newId(): string;
}

export interface PlanInput {
	templateId: string;
	templateRevision?: number | undefined;
	text?: string | undefined;
	sourceId?: string | undefined;
	publish?: boolean | undefined;
	batchSize?: number | undefined;
	budgetMs?: number | undefined;
}

export interface StartInput {
	dryRunId: string;
	batchSize?: number | undefined;
	budgetMs?: number | undefined;
}

export interface StatusInput {
	id: string;
	records?: RecordStatus | undefined;
	cursor?: string | undefined;
}

export interface StatusReply {
	job: JobSummary;
	records?: { items: RecordSummary[]; cursor?: string; hasMore: boolean };
}

/** Whether the template has `rules.missing`; `createJob` validates the rule itself. */
export function hasMissingRule(template: unknown): boolean {
	const rules = (template as { rules?: { missing?: unknown } } | null)?.rules;
	return typeof rules === "object" && rules !== null && rules.missing !== undefined;
}

function sourceFormat(template: unknown): unknown {
	return (template as { source?: { format?: unknown } } | null)?.source?.format;
}

/**
 * What every agent job carries (spec Rulings 10, 29, 31): the marker, and `missing: false`
 * exactly when the template has the rule, since `createJob` refuses the option without it. No
 * `journal` option: a real run keeps its default journal.
 */
function agentOptions(resolved: ResolvedTemplate): Pick<JobRequest, "origin" | "missing"> {
	return {
		origin: "agent",
		...(hasMissingRule(resolved.template) ? { missing: false as const } : {}),
	};
}

/** `jobs/plan` (spec "jobs/plan"): a dry run of the agent's text or of a URL source. */
export async function planJob(deps: AgentDeps, input: PlanInput): Promise<Job> {
	// Documented invariant (plan P7): the route's schema refuses this first; kept for other callers.
	if ((input.text === undefined) === (input.sourceId === undefined)) {
		throw new ServiceError("VALIDATION_ERROR", "Set exactly one of text and sourceId", 400);
	}
	const resolved = await resolveJobTemplate(
		deps.templates,
		input.templateId,
		input.templateRevision,
	);
	const request: JobRequest = {
		templateId: input.templateId,
		dryRun: true,
		...agentOptions(resolved),
		...(input.publish === undefined ? {} : { publish: input.publish }),
		...(input.batchSize === undefined ? {} : { batchSize: input.batchSize }),
		...(input.budgetMs === undefined ? {} : { budgetMs: input.budgetMs }),
	};
	if (input.text === undefined) {
		return deps.create({ ...request, sourceId: input.sourceId }, resolved);
	}
	// A schema-valid template's format; an unparseable one is refused by createJob.
	if (sourceFormat(resolved.template) === "xlsx") {
		throw new ServiceError("INVALID_FORMAT", XLSX_TEXT_MESSAGE, 400);
	}
	const uploadId = await deps.stage(input.text);
	try {
		return await deps.create({ ...request, uploadId }, resolved);
	} catch (e) {
		// Spec Ruling 28: refused data does not wait in public storage for retention.
		await deps.unstage(uploadId).catch(() => {});
		throw e;
	}
}

/** A dry run that `jobs/plan` made: one that `jobs/start` may run for real. */
type AgentDryRun = Job & { templateId: string; templateRevision: number };

function isAgentDryRun(job: Job): job is AgentDryRun {
	return (
		job.dryRun &&
		job.origin === "agent" &&
		job.kind !== "rollback" &&
		job.templateId !== undefined &&
		// Without it, resolveJobTemplate would accept any revision of the template.
		job.templateRevision !== undefined
	);
}

/** The real run of a dry run (spec "jobs/start" step 5): nothing that changes the outcome. */
function realRequest(
	dryRun: AgentDryRun,
	id: string,
	input: StartInput,
	resolved: ResolvedTemplate,
): JobRequest {
	// M6b (spec Ruling 33): the real job reads the dry run's URL source; a dry run saved before
	// 0.4.0 names it only as `sourceId`. The real job still gets no `sourceId` (M6c Ruling 9).
	const feed = dryRun.feedSourceId ?? dryRun.sourceId;
	return {
		id,
		// The workbook for XLSX: startImport converts it again (spec P7).
		uploadId: dryRun.sourceUploadId ?? dryRun.uploadId,
		templateId: dryRun.templateId,
		dryRun: false,
		...agentOptions(resolved),
		dryRunOf: dryRun.id,
		publish: dryRun.publish,
		batchSize: input.batchSize ?? dryRun.batchSize,
		budgetMs: input.budgetMs ?? dryRun.budgetMs,
		...(feed === undefined ? {} : { feedSourceId: feed }),
	};
}

/**
 * `jobs/start` (spec "jobs/start", Ruling 38): claims the dry run with `startedAs`, then creates
 * the job under that ID. A repeated call returns the job; a crash between the two writes is
 * repaired under the same ID; a lost claim re-reads the dry run.
 */
export async function startFromDryRun(deps: AgentDeps, input: StartInput): Promise<Job> {
	const { dryRunId } = input;
	for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
		const read = await deps.jobs.getVersioned(dryRunId);
		if (!read) throw new JobError("not_found", `Job ${dryRunId} not found`);
		const dryRun = read.value;
		if (!isAgentDryRun(dryRun)) {
			throw new ServiceError(
				"NOT_A_DRY_RUN",
				`Job ${dryRunId} is not a dry run made with dry_run`,
				400,
			);
		}
		if (dryRun.status !== "completed") {
			throw new ServiceError(
				"DRY_RUN_INCOMPLETE",
				`Dry run ${dryRunId} is ${dryRun.status}; only a completed dry run can be started`,
				409,
				{ status: dryRun.status },
			);
		}
		if (dryRun.startedAs !== undefined) {
			const started = await deps.jobs.get(dryRun.startedAs);
			if (started?.rolledBackBy !== undefined) {
				throw new ServiceError(
					"DRY_RUN_USED",
					`The import started from dry run ${dryRunId} was rolled back; run dry_run again`,
					409,
					{ jobId: started.id },
				);
			}
			// Any other state is still this plan's job (plan Ruling 13).
			if (started) return started;
		}
		// Before the claim or the repair (plan P5): a dry run that retention is deleting may have lost
		// its real job already, and the repair would re-create it under `startedAs`. A job that still
		// exists was returned above. This holds because retention reads jobs by `created_at`
		// ascending and marks a job purging before deleting any of its rows, so it reaches the dry
		// run before its real job: a purged real job's dry run is purging or gone, never resurrected.
		if (isPurging(dryRun)) {
			throw new ServiceError(
				"DRY_RUN_INCOMPLETE",
				`Dry run ${dryRunId} is being deleted and can't be started`,
				409,
				{ status: dryRun.status, purging: true },
			);
		}
		// Before any write: an edit or delete since the dry run is refused (spec Ruling 7).
		const resolved = await resolveJobTemplate(
			deps.templates,
			dryRun.templateId,
			dryRun.templateRevision,
		);
		let id = dryRun.startedAs;
		if (id === undefined) {
			id = deps.newId();
			const claimed = { ...dryRun, startedAs: id };
			const claim = await deps.jobs.compareAndSet(dryRunId, read.revision, claimed);
			// Another call claimed the dry run first, or the row changed: read it again.
			if (!claim.applied) continue;
		}
		try {
			return await deps.create(realRequest(dryRun, id, input, resolved), resolved);
		} catch (e) {
			if (!(e instanceof JobExistsError)) throw e;
			// Another call created the claimed job between our read and our write.
			const existing = await deps.jobs.get(id);
			if (existing) return existing;
			throw e;
		}
	}
	throw new ServiceError("CONFLICT", `Dry run ${dryRunId} kept changing; try again`, 409);
}

/** What `importDryRun` needs: the agent rules' jobs, templates and creation, and the files. */
export type ImportDeps = Pick<AgentDeps, "jobs" | "templates" | "create" | "newId"> & {
	/** Whether a staged file is still stored. */
	stored(uploadId: string): Promise<boolean>;
};

export interface ImportInput {
	dryRunOf: string;
	batchSize?: number | undefined;
	budgetMs?: number | undefined;
}

/** `NO_STAGED_FILE` for a dry run whose file is gone: only a new dry run can be imported. */
function dryRunFileGone(id: string): ServiceError {
	return new ServiceError(
		"NO_STAGED_FILE",
		`The file dry run ${id} read is no longer stored; run the dry run again`,
		409,
	);
}

/**
 * The real run of a dry run, built from the dry run alone, so it imports what the dry run showed:
 * its file (the workbook for XLSX), its template at its revision, its publish choice, its
 * missing-entries limit, `minRecords` and `onlyKey`. A source dry run's job links to its source
 * as the dry run did, unless it is an agent's, whose real run never does (M6c Ruling 9).
 */
function importRequest(dryRun: Job, id: string, input: ImportInput, resolved: ResolvedTemplate) {
	const feed = dryRun.feedSourceId ?? dryRun.sourceId;
	const request: JobRequest = {
		id,
		uploadId: dryRun.sourceUploadId ?? dryRun.uploadId,
		...(resolved.saved === undefined
			? { template: resolved.template }
			: { templateId: resolved.saved.id, templateRevision: resolved.saved.revision }),
		dryRun: false,
		dryRunOf: dryRun.id,
		publish: dryRun.publish,
		batchSize: input.batchSize ?? dryRun.batchSize,
		budgetMs: input.budgetMs ?? dryRun.budgetMs,
		// A one-key dry run's limit is the engine's own `false` (its phase is off), not an override:
		// left out, so a guarded template's real run stays guarded (Task 12 N4).
		...(dryRun.missingLimit === undefined || dryRun.onlyKey !== undefined
			? {}
			: { missing: dryRun.missingLimit }),
		...(dryRun.minRecords === undefined ? {} : { minRecords: dryRun.minRecords }),
		...(dryRun.onlyKey === undefined ? {} : { onlyKey: dryRun.onlyKey }),
		...(dryRun.origin === "wizard" ? { origin: "wizard" as const } : {}),
		...(feed === undefined ? {} : { feedSourceId: feed }),
		...(dryRun.sourceId === undefined || dryRun.origin === "agent"
			? {}
			: { linkSourceId: dryRun.sourceId }),
	};
	return request;
}

/**
 * `jobs/create` with `dryRunOf` (Task 34, Ruling 38): the real run of a completed dry run, which
 * it claims with `startedAs` as `jobs/start` does, so each dry run is imported once, by either
 * route. A claimed dry run is `DRY_RUN_USED` (409) while its job exists; a claim whose job was
 * never created (a crash, or a refused creation) is repaired under the same ID. A job that is no
 * dry run is `NOT_A_DRY_RUN`, an agent's dry run `AGENT_DRY_RUN` and an unfinished one
 * `DRY_RUN_INCOMPLETE` (all 409); a file no longer stored, before or during the creation, is
 * `NO_STAGED_FILE` (409).
 */
export async function importDryRun(deps: ImportDeps, input: ImportInput): Promise<Job> {
	const { dryRunOf } = input;
	for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
		const read = await deps.jobs.getVersioned(dryRunOf);
		if (!read) throw new JobError("not_found", `Job ${dryRunOf} not found`);
		const dryRun = read.value;
		if (!dryRun.dryRun || dryRun.kind === "rollback") {
			throw new ServiceError("NOT_A_DRY_RUN", `Job ${dryRunOf} is not a dry run`, 409);
		}
		// Task 34 N2: the agent's plan stays the agent's. A real run made here would carry no agent
		// origin, so start_import would hand the agent a job its next_batch refuses (JOB_NOT_AGENT).
		if (dryRun.origin === "agent") {
			throw new ServiceError(
				"AGENT_DRY_RUN",
				`Dry run ${dryRunOf} was made by an agent with dry_run; the agent imports it with start_import`,
				409,
			);
		}
		if (dryRun.status !== "completed") {
			throw new ServiceError(
				"DRY_RUN_INCOMPLETE",
				`Dry run ${dryRunOf} is ${dryRun.status}; only a completed dry run can be imported`,
				409,
				{ status: dryRun.status },
			);
		}
		if (dryRun.startedAs !== undefined) {
			const started = await deps.jobs.get(dryRun.startedAs);
			if (started) {
				throw new ServiceError("DRY_RUN_USED", `Dry run ${dryRunOf} was already imported`, 409, {
					jobId: started.id,
				});
			}
		}
		// As in startFromDryRun (plan P5): a purged real job's claim is never repaired.
		if (isPurging(dryRun)) {
			throw new ServiceError(
				"DRY_RUN_INCOMPLETE",
				`Dry run ${dryRunOf} is being deleted and can't be imported`,
				409,
				{ status: dryRun.status, purging: true },
			);
		}
		// Before any write: an edit or delete since the dry run is refused (spec Ruling 7).
		const resolved =
			dryRun.templateId !== undefined && dryRun.templateRevision !== undefined
				? await resolveJobTemplate(deps.templates, dryRun.templateId, dryRun.templateRevision)
				: { template: dryRun.template };
		if (!(await deps.stored(dryRun.sourceUploadId ?? dryRun.uploadId))) {
			throw dryRunFileGone(dryRunOf);
		}
		let id = dryRun.startedAs;
		if (id === undefined) {
			id = deps.newId();
			const claim = await deps.jobs.compareAndSet(dryRunOf, read.revision, {
				...dryRun,
				startedAs: id,
			});
			// Another call claimed the dry run first, or the row changed: read it again.
			if (!claim.applied) continue;
		}
		try {
			return await deps.create(importRequest(dryRun, id, input, resolved), resolved);
		} catch (e) {
			// Another call created the claimed job first: this one imports nothing.
			if (e instanceof JobExistsError) {
				throw new ServiceError("DRY_RUN_USED", `Dry run ${dryRunOf} was already imported`, 409, {
					jobId: id,
				});
			}
			// M4: the file went between the check and the job.
			if (isSourceMissing(e)) throw dryRunFileGone(dryRunOf);
			throw e;
		}
	}
	throw new ServiceError("CONFLICT", `Dry run ${dryRunOf} kept changing; try again`, 409);
}

/**
 * `jobs/step` (spec Ruling 30): only jobs the agent routes created advance, and a job that is
 * neither created nor running is answered as it is, without a batch (plan Ruling 6).
 */
export async function stepAgentJob(
	jobs: Pick<KvCollection<Job>, "get">,
	id: string,
	run: () => Promise<Job>,
): Promise<Job> {
	const job = await jobs.get(id);
	if (!job) throw new JobError("not_found", `Job ${id} not found`);
	// A rollback job never carries `origin` (`createRollback` builds it field by field).
	if (job.origin !== "agent") {
		throw new ServiceError(
			"JOB_NOT_AGENT",
			`Job ${id} was not created by dry_run or start_import`,
			403,
		);
	}
	if (job.status !== "created" && job.status !== "running") return job;
	return run();
}

/** `jobs/status`: any job's summary, and one page of one outcome on request (plan Ruling 5). */
export async function readJobStatus(
	deps: Pick<EngineDeps, "jobs" | "records">,
	input: StatusInput,
	now: number,
): Promise<StatusReply> {
	const job = await deps.jobs.get(input.id);
	if (!job) throw new JobError("not_found", `Job ${input.id} not found`);
	const summary = summarize(job, now);
	if (input.records === undefined) return { job: summary };
	const rows = await recordPage(deps, {
		id: input.id,
		status: input.records,
		limit: RECORD_PAGE,
		...(input.cursor ? { cursor: input.cursor } : {}),
	});
	return {
		job: summary,
		records: {
			items: rows.items.map((row) => summarizeRecord(row, job.kind)),
			...(rows.cursor === undefined ? {} : { cursor: rows.cursor }),
			hasMore: rows.hasMore,
		},
	};
}

/** A missing staged file, however it surfaced (plan Ruling 9). */
export function isSourceMissing(e: unknown): boolean {
	if (e instanceof SourceMissingError) return true;
	// Documented invariant (plan P7): only sampleSource throws it, which the agent routes never call.
	if (e instanceof ServiceError) return e.code === "UPLOAD_NOT_FOUND";
	return e instanceof JobError && e.cause instanceof SourceMissingError;
}

/** Every string in a `ServiceError`'s details, redacted, at any depth (plan P3a). */
function redactDetail(value: unknown): unknown {
	if (typeof value === "string") return redact(value);
	if (Array.isArray(value)) return value.map(redactDetail);
	if (typeof value === "object" && value !== null) {
		return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDetail(v)]));
	}
	return value;
}

/**
 * Every error an agent route throws: no upload ID and no raw message (spec Ruling 33). `missing`
 * is the `SOURCE_FILE_MISSING` message: `PLAN_SOURCE_MISSING_MESSAGE` on `jobs/plan`.
 */
export function agentError(e: unknown, missing: string = SOURCE_FILE_MISSING_MESSAGE): unknown {
	if (isSourceMissing(e)) return new ServiceError("SOURCE_FILE_MISSING", missing, 404);
	if (e instanceof ServiceError) {
		const details =
			e.details === undefined
				? undefined
				: (redactDetail(e.details) as Readonly<Record<string, unknown>>);
		return new ServiceError(e.code, redact(e.message), e.status, details);
	}
	if (e instanceof JobError) {
		return new JobError(e.code, redact(e.message), e.details.map(redact), e.sourceCode);
	}
	return e;
}
