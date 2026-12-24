import {
	CSV_SOURCE,
	type RecordReader,
	SourceError,
	type SourceErrorCode,
} from "../sources/reader.js";
import { readerFor } from "../sources/readers.js";
import { DEFAULT_MAX_UPLOAD_SIZE } from "./media.js";
import { CANCEL_LIVE_WARNING, settleStopped, settles } from "./missing.js";
import { SourceMissingError } from "./ports.js";
import { templateShapeProblems } from "./shape.js";
import {
	checkTemplate,
	childMapsOf,
	childTemplateOf,
	type LinkSchema,
	linkWarnings,
	missingPathWarnings,
	noRecordsWarning,
	type SchemaField,
	SOURCE_ID_FIELD,
	sharedRequiredOf,
	type TargetField,
	type Template,
	targetFieldsOf,
	taxonomiesOf,
	templatePaths,
	translationWarnings,
	unresolvedPaths,
	usesMedia,
	usesSiteTimezone,
} from "./template.js";
import {
	BATCH_SIZE_DEFAULT,
	BATCH_SIZE_MAX,
	BUDGET_MS_DEFAULT,
	type ChildSnapshot,
	type EngineDeps,
	emptyCounters,
	type Job,
	type JobStatus,
	MIN_RECORDS_MAX,
	MISSING_MAX_PERCENT_DEFAULT,
	ONLY_KEY_MAX,
} from "./types.js";

export type JobErrorCode =
	| "not_found"
	| "invalid_transition"
	| "invalid_template"
	| "invalid_options"
	| "invalid_source";

export class JobError extends Error {
	constructor(
		readonly code: JobErrorCode,
		message: string,
		readonly details: string[] = [],
		/** The `SourceError` code when an unreadable source caused this error. */
		readonly sourceCode?: SourceErrorCode,
		options?: ErrorOptions,
	) {
		super(message, options);
		this.name = "JobError";
	}
}

/** `createJob`'s create-only write found a job under the same ID (M6c, spec P16). */
export class JobExistsError extends Error {
	constructor(readonly id: string) {
		super(`Job id ${id} already exists`);
		this.name = "JobExistsError";
	}
}

export type CreateJobInput = {
	/** M6c: the job's ID; `deps.newId()` when absent. */
	id?: string;
	uploadId: string;
	template: unknown;
	schemaFields: SchemaField[];
	/** XLSX: the uploaded workbook that `uploadId` was converted from. */
	sourceUploadId?: string;
	/** XLSX: the converted sheet's header names, checked like CSV columns. */
	columns?: string[];
	/** Warnings stored before the job's own: an XLSX conversion's, a WordPress job's (D43). */
	warnings?: string[];
	/** The site's timezone setting, for templates with `tz: "site"`; UTC when absent. */
	siteTimezone?: string;
	/** Reference targets' fields and the taxonomy definitions, for the link checks. */
	linkSchema?: LinkSchema;
	/**
	 * Task 41: each child map's collection fields (null when the collection doesn't exist) and
	 * its reference targets' fields, by map name.
	 */
	childSchemas?: Record<string, { fields: SchemaField[] | null; links?: LinkSchema }>;
	/** The largest media download (`mediaMaxBytes`); EmDash's default upload limit when absent. */
	mediaMaxBytes?: number;
	dryRun?: boolean;
	publish?: boolean;
	batchSize?: number;
	budgetMs?: number;
	/** Keep a journal so the job can be rolled back (M5a); a real run only, default true. */
	journal?: boolean;
	/** The URL source the job's file was fetched from (M5a). */
	sourceId?: string;
	/** Whether the collection keeps revisions (M5b), for templates that map `publishAt`; default true. */
	revisions?: boolean;
	/** `false` when the collection refuses schedules (`no-scheduling`), for templates that map `publishAt`. */
	scheduling?: false;
	/**
	 * M5c: `false` skips the missing phase for this run; `{ maxPercent }` replaces the template's
	 * threshold for this run. Only with `rules.missing`.
	 */
	missing?: false | { maxPercent: number };
	/** M5c, XLSX: rows the converter skipped because their only values were unreadable. */
	skippedRows?: number;
	/** M6a: the saved template `template` was read from; the job records its ID and revision. */
	savedTemplate?: { id: string; revision: number };
	/** M6c: created by the agent routes; M6b: by a schedule's launch; the wizard (`Job.origin`). */
	origin?: "agent" | "schedule" | "wizard";
	/** XLSX: the converted sheet's row count (`Job.recordTotal`). */
	recordTotal?: number;
	/** M6b: `Job.scheduleId`. */
	scheduleId?: string;
	/** M6b: a scheduled job starts open (`Job.scheduled`). */
	scheduled?: "open";
	/** M6b: `Job.feedSourceId`. */
	feedSourceId?: string;
	/** M6c: a real job from `jobs/start`: the dry run it imports. */
	dryRunOf?: string;
	/** Fail with `TOO_FEW_RECORDS`, before any write, below this many records (`Job.minRecords`). */
	minRecords?: number;
	/**
	 * Task 34: only the records with this key (`Job.onlyKey`). It turns the missing phase off and
	 * drops `minRecords`: one record never makes a whole feed.
	 */
	onlyKey?: string;
};

/**
 * The job's missing-phase threshold (M5c): absent without `rules.missing`, `false` when the job
 * option turns the phase off, else the option's `maxPercent` or the template's (default 25).
 */
export function missingLimitOf(
	template: Template,
	option: CreateJobInput["missing"],
): Job["missingLimit"] {
	const rule = template.rules?.missing;
	if (rule === undefined) return undefined;
	if (option === false) return false;
	return { maxPercent: option?.maxPercent ?? rule.maxPercent ?? MISSING_MAX_PERCENT_DEFAULT };
}

/** Records read at job creation to warn about JSON and XML paths that none of them has. */
export const WARNING_SAMPLE = 20;
const BUDGET_MS_MIN = 500;
const BUDGET_MS_MAX = 25_000;
const CAS_ATTEMPTS = 5;

/** The batch size and budget, defaulted and checked (`invalid_options`). */
export function batchOptions(input: { batchSize?: number; budgetMs?: number }): {
	batchSize: number;
	budgetMs: number;
} {
	const batchSize = input.batchSize ?? BATCH_SIZE_DEFAULT;
	const budgetMs = input.budgetMs ?? BUDGET_MS_DEFAULT;
	if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > BATCH_SIZE_MAX) {
		throw new JobError(
			"invalid_options",
			`batchSize must be an integer from 1 to ${BATCH_SIZE_MAX}`,
		);
	}
	if (!Number.isInteger(budgetMs) || budgetMs < BUDGET_MS_MIN || budgetMs > BUDGET_MS_MAX) {
		throw new JobError(
			"invalid_options",
			`budgetMs must be an integer from ${BUDGET_MS_MIN} to ${BUDGET_MS_MAX}`,
		);
	}
	return { batchSize, budgetMs };
}

/** The job option `onlyKey`, checked (`invalid_options`). */
function checkOnlyKey(onlyKey: string | undefined): void {
	if (onlyKey === undefined) return;
	if (typeof onlyKey !== "string" || onlyKey.length < 1 || onlyKey.length > ONLY_KEY_MAX) {
		throw new JobError("invalid_options", `onlyKey must be 1-${ONLY_KEY_MAX} characters`);
	}
}

/** The job option `minRecords`, checked (`invalid_options`). */
function checkMinRecords(minRecords: number | undefined): void {
	if (minRecords === undefined) return;
	if (!Number.isInteger(minRecords) || minRecords < 1 || minRecords > MIN_RECORDS_MAX) {
		throw new JobError(
			"invalid_options",
			`minRecords must be a whole number from 1 to ${MIN_RECORDS_MAX.toLocaleString("en-US")}`,
		);
	}
}

export async function createJob(deps: EngineDeps, input: CreateJobInput): Promise<Job> {
	const { batchSize, budgetMs } = batchOptions(input);
	checkMinRecords(input.minRecords);
	checkOnlyKey(input.onlyKey);
	const oneKey = input.onlyKey !== undefined;

	// The site-independent checks run first (spec "Validation"), refused in M5c's groups and
	// messages (plan Ruling 6): the schema, then the options, expressions and the source block.
	const shape = templateShapeProblems(input.template);
	if (!shape.ok) {
		throw new JobError("invalid_template", "The template is invalid", shape.problems);
	}
	const template = shape.template;
	if (template.publishAt !== undefined && input.publish === false) {
		throw new JobError("invalid_options", "publishAt needs publish: true");
	}
	// M5c (spec "Template and job"): the refusals of the job option missing. The template schema
	// refuses rules.missing without rules.owner (spec Ruling 34).
	if (input.missing !== undefined && template.rules?.missing === undefined) {
		throw new JobError(
			"invalid_options",
			"The job option missing needs rules.missing in the template",
		);
	}
	const percent =
		input.missing === undefined || input.missing === false ? 0 : input.missing.maxPercent;
	if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
		throw new JobError(
			"invalid_options",
			"The job option missing.maxPercent must be an integer from 0 to 100",
		);
	}
	// The job option missing: false turns the phase off, so nothing needs undoing (spec Ruling 35);
	// so does onlyKey (Task 34).
	if (
		template.rules?.missing !== undefined &&
		input.missing !== false &&
		!oneKey &&
		!input.dryRun &&
		input.journal === false
	) {
		throw new JobError(
			"invalid_options",
			"rules.missing needs the journal, so its changes can be rolled back",
		);
	}
	// Task 41: so does a child map that removes children (§13.4).
	const removing = childMapsOf(template).find(
		([, m]) => m.missing === "unpublish" || m.missing === "trash",
	);
	if (removing !== undefined && !input.dryRun && input.journal === false) {
		throw new JobError(
			"invalid_options",
			`children.${removing[0]}.missing needs the journal, so its changes can be rolled back`,
		);
	}
	if (shape.expressions.length > 0) {
		throw new JobError(
			"invalid_template",
			"The template has invalid expressions",
			shape.expressions,
		);
	}
	if (shape.source.length > 0) {
		throw new JobError("invalid_source", "The source block is invalid", shape.source);
	}
	const reader = readerFor(template.source);
	const located = await asJobError(async () =>
		reader.locate(await deps.source.open(input.uploadId, 0)),
	);
	const columns = located.columns ?? input.columns ?? null;
	if (template.source.format === "xlsx" && columns === null) {
		// startImport always passes the converted header names; without them checkTemplate would
		// skip the column and path checks.
		throw new Error("An XLSX job was created without the converted columns");
	}

	const siteTimezone = usesSiteTimezone(template) ? (input.siteTimezone ?? "UTC") : undefined;
	const linkSchema = input.linkSchema ?? {};
	const checkedChildren = checkChildren(template, input.childSchemas ?? {}, siteTimezone);
	const problems = [
		...shape.fit,
		...checkTemplate(template, input.schemaFields, columns, siteTimezone, linkSchema),
		...checkedChildren.problems,
	];
	if (problems.length > 0) {
		throw new JobError(
			"invalid_template",
			"The template does not fit the source or schema",
			problems,
		);
	}
	const sampled =
		template.source.format === "csv"
			? []
			: await asJobError(() =>
					sampleWarnings(deps, reader, template, input.uploadId, located.bodyOffset),
				);
	const taxonomyDefs = linkSchema.taxonomies ?? [];
	const targetFields = targetFieldsOf(template, input.schemaFields);
	const warnings = [
		...(input.warnings ?? []),
		...sampled,
		...linkWarnings(template, taxonomyDefs),
		...translationWarnings(template, targetFields),
	];
	const sharedRequired = sharedRequiredOf(template, input.schemaFields);

	const now = new Date(deps.now()).toISOString();
	const dryRun = input.dryRun ?? false;
	// Task 34: one key is never the whole feed, so its job runs no missing phase.
	const missingLimit = missingLimitOf(template, oneKey ? false : input.missing);
	const recordTotal =
		input.recordTotal ??
		(dryRun ? undefined : await dryRunTotal(deps, input.uploadId, template.source));
	const job: Job = {
		id: input.id ?? deps.newId(),
		status: "created",
		// A dry run writes nothing, so it keeps no journal.
		...(dryRun ? {} : { journal: input.journal ?? true }),
		...(input.sourceId === undefined ? {} : { sourceId: input.sourceId }),
		...(input.savedTemplate === undefined
			? {}
			: {
					templateId: input.savedTemplate.id,
					templateRevision: input.savedTemplate.revision,
				}),
		...(input.origin === undefined ? {} : { origin: input.origin }),
		...(input.dryRunOf === undefined ? {} : { dryRunOf: input.dryRunOf }),
		...(input.scheduleId === undefined ? {} : { scheduleId: input.scheduleId }),
		...(input.scheduled === undefined ? {} : { scheduled: input.scheduled }),
		...(input.feedSourceId === undefined ? {} : { feedSourceId: input.feedSourceId }),
		...(template.publishAt === undefined ? {} : { revisions: input.revisions ?? true }),
		...(template.publishAt === undefined || input.scheduling === undefined
			? {}
			: { scheduling: input.scheduling }),
		...(missingLimit === undefined ? {} : { missingLimit }),
		...(input.skippedRows ? { unkeyed: input.skippedRows } : {}),
		...(recordTotal === undefined ? {} : { recordTotal }),
		// Task 34: an onlyKey job reads one record, so a count of the feed doesn't apply.
		...(input.minRecords === undefined || oneKey ? {} : { minRecords: input.minRecords }),
		...(oneKey ? { onlyKey: input.onlyKey } : {}),
		uploadId: input.uploadId,
		...(input.sourceUploadId === undefined ? {} : { sourceUploadId: input.sourceUploadId }),
		template,
		dryRun,
		publish: input.publish ?? true,
		batchSize,
		budgetMs,
		source: template.source,
		...(columns === null ? {} : { columns }),
		warnings,
		targetFields,
		...(sharedRequired.length > 0 ? { sharedRequired } : {}),
		...(siteTimezone === undefined ? {} : { siteTimezone }),
		...(template.taxonomies === undefined
			? {}
			: { taxonomies: taxonomiesOf(template, taxonomyDefs) }),
		...(usesMedia(template)
			? { mediaMaxBytes: input.mediaMaxBytes ?? DEFAULT_MAX_UPLOAD_SIZE }
			: {}),
		...(template.children === undefined
			? {}
			: { children: checkedChildren.snapshot, childPass: 0 }),
		cursor: { offset: located.bodyOffset, seq: 0 },
		counters:
			template.children === undefined
				? emptyCounters()
				: { ...emptyCounters(), childrenCreated: 0, childrenUpdated: 0, childrenRemoved: 0 },
		lease: null,
		phase: "import",
		retryFromSeq: 0,
		schemaReady: false,
		sourceIdField: input.schemaFields.some((f) => f.slug === SOURCE_ID_FIELD),
		error: null,
		failures: 0,
		createdAt: now,
		updatedAt: now,
	};
	const result = await deps.jobs.compareAndSet(job.id, null, job);
	if (!result.applied) throw new JobExistsError(job.id);
	return job;
}

/**
 * The checks of each child map against its collection when a job is created (§13.6, Task 41),
 * as `checkTemplate` checks the template's, with the map's write template (`childTemplateOf`):
 * the collection exists, its fields take the mappings, and `parent` is a reference field bound
 * to a relation that links to the template's collection. Problems about the parent field are
 * reported at `children.<name>.parent`, the others at `children.<name>`. Also the snapshot each
 * map's jobs keep (`Job.children`).
 */
function checkChildren(
	template: Template,
	schemas: NonNullable<CreateJobInput["childSchemas"]>,
	siteTimezone: string | undefined,
): { problems: string[]; snapshot: Record<string, ChildSnapshot> } {
	const problems: string[] = [];
	const snapshot: Record<string, ChildSnapshot> = {};
	for (const [name, map] of childMapsOf(template)) {
		const at = `children.${name}`;
		const fields = schemas[name]?.fields ?? null;
		if (fields === null) {
			problems.push(`${at}.collection: Collection "${map.collection}" does not exist`);
			continue;
		}
		const child = childTemplateOf(template, map);
		const parentProblem = `Field "${map.parent}"`;
		for (const problem of checkTemplate(
			child,
			fields,
			null,
			siteTimezone,
			schemas[name]?.links ?? {},
		)) {
			const onParent = problem.startsWith(`${parentProblem} `);
			problems.push(`${at}${onParent ? ".parent" : ""}: ${problem}`);
		}
		const parent = fields.find((f) => f.slug === map.parent);
		const target = parent?.targetCollection;
		if (
			parent?.type === "reference" &&
			parent.storageless === true &&
			target !== undefined &&
			target !== template.collection
		) {
			problems.push(
				`${at}.parent: ${parentProblem} links to collection "${target}", not "${template.collection}"`,
			);
		}
		const targetFields: Record<string, TargetField> = targetFieldsOf(child, fields);
		snapshot[name] = {
			targetFields,
			sourceIdField: fields.some((f) => f.slug === SOURCE_ID_FIELD),
		};
	}
	return { problems, snapshot };
}

/** The dry runs of one staged file `dryRunTotal` looks through (the wizard's is the newest). */
const TOTAL_LOOKUP = 10;

/**
 * The records a finished dry run of the staged file read with the same source block (format and
 * records path: what the reader depends on), so a real run of that file, as the wizard's after
 * Preview, knows its total. One query on the `uploadId` index; undefined without such a dry run.
 */
async function dryRunTotal(
	deps: Pick<EngineDeps, "jobs">,
	uploadId: string,
	source: Template["source"],
): Promise<number | undefined> {
	const { items } = await deps.jobs.query({ where: { uploadId }, limit: TOTAL_LOOKUP });
	for (const { data } of items) {
		if (!data.dryRun || data.kind === "rollback" || data.status !== "completed") continue;
		const read = jobTemplate(data).source;
		if (read.format !== source.format || read.records !== source.records) continue;
		return data.missing?.fromSeq ?? data.cursor.seq;
	}
	return undefined;
}

/** A missing upload or an unreadable source fails job creation with `invalid_source`. */
async function asJobError<T>(run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (e) {
		if (e instanceof SourceMissingError) {
			throw new JobError("invalid_source", e.message, [], undefined, { cause: e });
		}
		if (e instanceof SourceError) {
			throw new JobError("invalid_source", e.message, [`${e.code} at byte ${e.offset}`], e.code);
		}
		throw e;
	}
}

/**
 * Warnings from the first `WARNING_SAMPLE` records: template paths none of them has, or that the
 * source has no records. Each record is checked against the paths still unresolved and then
 * dropped, so no record values are kept. Every record read counts toward `WARNING_SAMPLE`, but
 * only one whose value was readable (no record error) counts as checked: a record that failed to
 * parse says nothing about paths. A structural error ends the sample early without a no-records
 * warning: the job is still created and fails at that offset when it runs, as CSV does.
 */
async function sampleWarnings(
	deps: EngineDeps,
	reader: RecordReader,
	template: Template,
	uploadId: string,
	bodyOffset: number,
): Promise<string[]> {
	let unresolved = templatePaths(template);
	let seen = 0;
	let checked = 0;
	try {
		const stream = await deps.source.open(uploadId, bodyOffset);
		for await (const rec of reader.read(stream, { startOffset: bodyOffset, startSeq: 0 })) {
			seen++;
			if (!rec.error) {
				checked++;
				unresolved = unresolvedPaths(template, unresolved, rec.value);
			}
			if (seen >= WARNING_SAMPLE) break;
		}
	} catch (e) {
		if (!(e instanceof SourceError)) throw e;
		return missingPathWarnings(unresolved, checked);
	}
	if (seen === 0) return [noRecordsWarning(template.source)];
	return missingPathWarnings(unresolved, checked);
}

/** The reader for a stored job; jobs created before M3a are CSV with `headers`. */
export function jobReader(job: Job): RecordReader {
	return readerFor(job.source ?? CSV_SOURCE, job.columns ?? job.headers ?? []);
}

/** A stored job with every counter; jobs created before M3b have no `filtered` counter. */
export function upgradeJob(job: Job): Job {
	return { ...job, counters: { ...emptyCounters(), ...job.counters } };
}

/** A stored job's template; templates stored before M3a have no source block and are CSV. */
export function jobTemplate(job: Job): Template {
	return job.template.source ? job.template : { ...job.template, source: CSV_SOURCE };
}

export async function updateJob(
	deps: EngineDeps,
	id: string,
	change: (job: Job) => Job,
): Promise<Job> {
	for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt++) {
		const current = await deps.jobs.getVersioned(id);
		if (!current) throw new JobError("not_found", `Job ${id} not found`);
		const next = {
			...change(upgradeJob(current.value)),
			updatedAt: new Date(deps.now()).toISOString(),
		};
		const result = await deps.jobs.compareAndSet(id, current.revision, next);
		if (result.applied) return next;
	}
	throw new Error(`Job ${id} changed concurrently ${CAS_ATTEMPTS} times; try again`);
}

const ALLOWED: Record<"pause" | "resume" | "cancel" | "retry", JobStatus[]> = {
	pause: ["created", "running"],
	resume: ["paused", "failed"],
	cancel: ["created", "running", "paused", "failed"],
	retry: ["completed"],
};

/** The job without the dry run's planned terms, which only its running batches need. */
export function withoutPlannedTerms(job: Job): Job {
	const { plannedTerms: _planned, ...rest } = job;
	return rest;
}

/**
 * M5c: settles a stopped job's missing phase before it ends or is rolled back (spec "Crash
 * repair"), so a trash that landed carries its marked link. Skipped while a batch holds a live
 * lease: that batch finishes its own calls. The counts are saved only when no batch ran since.
 */
export async function settleStoppedJob(deps: EngineDeps, id: string): Promise<"live" | "done"> {
	const stored = await deps.jobs.get(id);
	if (!stored) return "done";
	if (stored.lease && stored.lease.expiresAt > deps.now()) {
		return settles(upgradeJob(stored)) ? "live" : "done";
	}
	const job = structuredClone(upgradeJob(stored));
	if (!(await settleStopped(deps, job)) || job.missing === undefined) return "done";
	const missing = job.missing;
	const progress = (j: Job) => JSON.stringify([j.missing, j.counters, j.lease]);
	const was = progress(upgradeJob(stored));
	await updateJob(deps, id, (current) =>
		progress(current) === was ? { ...current, counters: job.counters, missing } : current,
	);
	return "done";
}

export async function transitionJob(
	deps: EngineDeps,
	id: string,
	action: "pause" | "resume" | "cancel" | "retry",
): Promise<Job> {
	// M5c: a cancel ends the job, so a stopped batch's landed trash is finished first. A batch
	// that still holds its lease finishes its own calls; the job says so, not silently.
	const live = action === "cancel" && (await settleStoppedJob(deps, id)) === "live";
	return updateJob(deps, id, (job) => {
		if (!ALLOWED[action].includes(job.status) || (action === "retry" && job.dryRun)) {
			throw new JobError(
				"invalid_transition",
				`Cannot ${action} a ${job.status}${job.dryRun ? " dry-run" : ""} job`,
			);
		}
		const rollback = job.kind === "rollback";
		if (action === "cancel" && rollback) {
			// Rows it reverted no longer match the original's links, so it could not start over.
			throw new JobError(
				"invalid_transition",
				"Cannot cancel a rollback job: pause it, or resume it to finish",
			);
		}
		if ((action === "resume" || action === "retry") && job.rolledBackBy !== undefined) {
			throw new JobError(
				"invalid_transition",
				`Cannot ${action} a job that was rolled back (rollback job ${job.rolledBackBy})`,
			);
		}
		switch (action) {
			case "pause":
				return { ...job, status: "paused" };
			case "resume":
				return { ...job, status: "running", error: null, failures: 0 };
			case "cancel":
				return {
					...withoutPlannedTerms(job),
					status: "cancelled",
					...(live && !job.warnings?.includes(CANCEL_LIVE_WARNING)
						? { warnings: [...(job.warnings ?? []), CANCEL_LIVE_WARNING] }
						: {}),
				};
			case "retry": {
				// Task 41: a retry is a new pass of the child step, over the parents it reads; a map
				// some record of the job listed children for stays listed (§13.4 "Empty maps").
				const { childCursor: _cursor, ...rest } = job;
				// A rollback retries its rows newest first, like its first pass.
				return {
					...rest,
					status: "running",
					phase: "retry",
					retryFromSeq: rollback ? Number.MAX_SAFE_INTEGER : 0,
					error: null,
					...(job.childPass === undefined ? {} : { childPass: job.childPass + 1 }),
				};
			}
		}
	});
}
