import type { MediaFetcher } from "../sources/media-fetch.js";
import type { TemplateSource } from "../sources/reader.js";
import type { Change, PlanAction } from "./diff.js";
import type { HeaderCall } from "./download-auth.js";
import type { ContentPort, KvCollection, LookupPort, MediaPort, SourcePort } from "./ports.js";
import type { RefreshCall } from "./refresh.js";
import type { TaxonomySnapshot, Template } from "./template.js";
import type { TargetField } from "./values.js";

export const BATCH_SIZE_DEFAULT = 50;
export const BATCH_SIZE_MAX = 500;
export const BUDGET_MS_DEFAULT = 4000;
/** The largest `minRecords` a job or schedule takes (shared with the WordPress plugin). */
export const MIN_RECORDS_MAX = 1_000_000;
/** The job error code for a source below the job's `minRecords` (shared with WordPress). */
export const TOO_FEW_RECORDS = "TOO_FEW_RECORDS";
/** The longest record key (shared with WordPress). */
export const MAX_KEY_LENGTH = 256;
/** The longest job option `onlyKey`: any key a template reads (Ruling 39, shared with WordPress). */
export const ONLY_KEY_MAX = MAX_KEY_LENGTH;
/** The job error code for an `onlyKey` job whose file has no record with the key (shared with WordPress). */
export const KEY_NOT_FOUND = "KEY_NOT_FOUND";

export type JobStatus = "created" | "running" | "paused" | "completed" | "cancelled" | "failed";

/** What a schedule's email was about (Task 31): a run's summary, or an alert. */
export type NotificationKind =
	| "summary"
	| "fetch_failed"
	| "source_syntax"
	| "too_few_records"
	| "schedule_paused";

/** One email to one recipient (Task 31): `ok` false with `error` when it was not sent. */
export interface NotificationRecord {
	kind: NotificationKind;
	to: string;
	at: string;
	ok: boolean;
	error?: string;
}

export interface Counters {
	created: number;
	updated: number;
	unchanged: number;
	locked: number;
	conflict: number;
	failed: number;
	/** Records the template's filter skipped. Absent on jobs created before M3b (read as 0). */
	filtered: number;
	/** Rollback jobs: rows reverted, or that a dry run would revert. Absent on imports (read as 0). */
	reverted?: number;
	/**
	 * Import jobs (M5c): entries the missing phase moved to Trash or unpublished, or that a dry run
	 * would. Absent until the first one (read as 0).
	 */
	removed?: number;
	/**
	 * Task 41 (template-format.md §13.3): children created, updated and removed (or that a dry run
	 * would), counted apart from records. Absent until the first one (read as 0).
	 */
	childrenCreated?: number;
	childrenUpdated?: number;
	childrenRemoved?: number;
}

/** What the missing phase does to an owned entry the feed no longer holds (M5c). */
export type MissingAction = "trash" | "unpublish";

/** The mark the missing phase leaves on a link it acted on (M5c); any import write clears it. */
export type LinkMissing = { jobId: string; action: MissingAction; at: string };

/** M7b: what a rollback job's reverted rows did (plan Ruling 7). */
export interface RollbackUndo {
	/** Entries the import created, deleted or moved to Trash. */
	deleted: number;
	/** Entries the import updated, restored to their earlier revision. */
	restored: number;
	/** Entries the import's missing phase trashed or unpublished, brought back. */
	recovered: number;
}

/** The default `rules.missing.maxPercent` (spec M5c, Ruling 7). */
export const MISSING_MAX_PERCENT_DEFAULT = 25;

/** The most children one parent record lists, all its maps together (§13.1). */
export const MAX_CHILDREN = 1000;

/** What job creation stores about one child map's collection (Task 41). */
export interface ChildSnapshot {
	/** The child collection's mapped fields, the parent field included (`Job.targetFields`'s form). */
	targetFields: Record<string, TargetField>;
	/** The collection already had `flux_source_id` at job creation (`Job.sourceIdField`). */
	sourceIdField: boolean;
}

/** The child step of §13.4 (Task 41): each map's removal of children that left their parent. */
export interface ChildMissingState {
	/** The pass (`Job.childPass`) whose parents the step judges. */
	pass: number;
	/** The map being worked on, by its index among the template's maps that remove children. */
	map: number;
	stage: "count" | "act" | "done";
	/** The first seq of the step's rows. */
	fromSeq: number;
	/** Rows the step wrote, all maps together. */
	rows: number;
	/** The seq of the next parent row the stage reads. */
	nextSeq: number;
	/** Count stage: the map's candidate children of the parents read. */
	linked: number;
	/** Count stage: the candidates no child of the map had the key of in this pass. */
	found: number;
	/** Act stage: the map's children removed (or planned). */
	removed: number;
	/**
	 * Task 42 (Minor 15): count stage, the map's candidates no child of the map had the key of,
	 * each read once (`found` and the gone ones), which sizes the act stage's reserve. Absent on a
	 * step a release before 0.12.0 began, so the act stage reserves for a full batch of decides; a
	 * step that release left mid-count tallies only the parents read after, so it can undercount,
	 * and the act stage's check before each decide keeps the batch within its budget.
	 */
	unseen?: number;
	/** Task 42: act stage, the map's candidates decided so far. */
	decided?: number;
	/** The maps whose threshold refused, in template order. */
	refused?: string[];
	/** Count stage: the child links cursor within the parent at `nextSeq`; absent at its start. */
	linkCursor?: string;
	/** The step follows a retry pass: when it is done, the job ends as a finished retry does. */
	retry?: true;
}

/** The missing phase's state on its job (spec M5c "Template and job"). */
export interface MissingState {
	stage: "count" | "act" | "done";
	/** The first seq of the phase's rows: the import's record count. */
	fromSeq: number;
	/** The links query cursor within the stage; absent at a stage's start. */
	cursor?: string;
	/** Count stage: candidate links. */
	owned: number;
	/** Count stage: unseen candidates whose entry exists. */
	found: number;
	/** Act stage: rows written. */
	rows: number;
	/** Act stage: entries trashed or unpublished (or planned); recounted at each act batch. */
	removed: number;
	verdict?: "act" | "refused" | "skipped";
	/**
	 * Act stage (Task 41): a parent removed (or planned) whose children's cascade is not finished:
	 * its row's seq, its key and entry, and how many cascaded rows it has (`cascadeSeq`'s index).
	 */
	cascade?: { seq: number; sourceKey: string; entryId: string; next: number };
}

/** A term a dry run plans to create, kept on the job so later batches see it. */
export type PlannedTerm = {
	taxonomy: string;
	/** The path from the root: slugs in `slug` mode, labels in `label` mode. */
	path: string[];
	match: "slug" | "label";
};

export interface Job {
	id: string;
	status: JobStatus;
	/** `rollback` for a rollback job (M5a); absent for an import job. */
	kind?: "import" | "rollback";
	/** A rollback job: the import job it rolls back. */
	rollbackOf?: string;
	/** An import job: the real rollback job created for it; it can no longer be resumed or retried. */
	rolledBackBy?: string;
	/**
	 * M7b, rollback jobs: the rows counted in `counters.reverted`, by what they did. Absent on
	 * rollback jobs created before 0.7.0 (unknown).
	 */
	undo?: RollbackUndo;
	/** M7b, rollback jobs: the original's `missing.fromSeq`, when its missing phase had started. */
	missingFrom?: number;
	/**
	 * A real import job keeps a journal of what it changes, so it can be rolled back (M5a). Absent
	 * on dry runs and on jobs created before M5a, which have no journal.
	 */
	journal?: boolean;
	/**
	 * The terms a real job created, which a rollback keeps (M5a): names (at most `CREATED_LISTED`)
	 * and the total. Saved with each batch; absent until it creates one. The media warning reads
	 * `journalMedia` instead.
	 */
	created?: { terms: string[]; termCount: number };
	/**
	 * Retention is deleting the job (M5a): set before any of its rows go, so a rollback of it is
	 * refused and a rollback job already created for it fails when it next runs.
	 */
	purging?: boolean;
	/** An import job created from a URL source: the source's ID (M5a). */
	sourceId?: string;
	/**
	 * M6a: the saved template the job was created from, and its revision then; absent for an
	 * inline template. A rollback job copies both.
	 */
	templateId?: string;
	templateRevision?: number;
	/**
	 * M6c: the job was created by the agent routes (`jobs/plan`, `jobs/start`), under their rules:
	 * a saved template, no missing phase, always a journal. M6b: `"schedule"`, created by a
	 * schedule's launch (spec Ruling 22). `"wizard"`: created by the admin's New import wizard,
	 * which says so in its `jobs/create` call (jobs from before 0.9, and API jobs, have none). Never
	 * inferred from a job's shape, and never copied by a rollback (M6c spec Ruling 31).
	 */
	origin?: "agent" | "schedule" | "wizard";
	/** M6b: the schedule that launched the job; not copied by a rollback. */
	scheduleId?: string;
	/**
	 * M6b: a scheduled job is `"open"` until the pump finalizes it (spec Ruling 38). A real
	 * rollback is opened by `jobs/rollback` once its original is marked, so the pump drives it too,
	 * and closed once it ends; absent on rollbacks stored before that, which only `jobs/next` drives.
	 */
	scheduled?: "open" | "closed";
	/**
	 * M6b (spec Ruling 33): the URL source whose data the job reads, or that a rollback undoes. Set
	 * on every job `jobFromSource` creates, on a real job started from a URL-source dry run (which
	 * has no `sourceId`, M6c Ruling 9), and on a rollback, copied from its original.
	 */
	feedSourceId?: string;
	/** M6c: a real job from `jobs/start`: the dry run it imports. */
	dryRunOf?: string;
	/** M6c: a dry run from `jobs/plan`: the real job `jobs/start` claimed for it (Ruling 38). */
	startedAs?: string;
	/**
	 * Whether the collection keeps revisions (M5b, read at job creation when the template maps
	 * `publishAt`): without them an update of a published entry is live at once and cannot be
	 * scheduled. Absent when the template maps no `publishAt`.
	 */
	revisions?: boolean;
	/**
	 * `false` when the collection refuses schedules (EmDash 1.5's `no-scheduling`, read at job
	 * creation when the template maps `publishAt`): a record whose time is ahead is saved as a draft
	 * with a `scheduling_disabled` warning instead. Absent otherwise (and on older jobs).
	 */
	scheduling?: false;
	/**
	 * M5c: the missing phase's threshold, resolved at job creation from `rules.missing` and the job
	 * option `missing` (`false`: the option turned the phase off). Absent without `rules.missing`.
	 */
	missingLimit?: { maxPercent: number } | false;
	/**
	 * M5c: first-pass rows without a readable key, the rows the XLSX converter skipped included.
	 * Any skips the missing phase (spec "When it runs"). Absent: 0.
	 */
	unkeyed?: number;
	/** M5c: the missing phase; absent until the job's first pass completes. */
	missing?: MissingState;
	/**
	 * Task 41: each child map's collection snapshot, by map name; absent when the template has no
	 * `children`. A rollback job copies it.
	 */
	children?: Record<string, ChildSnapshot>;
	/**
	 * Task 41 (§13.3 "Resuming"): a batch ended in the middle of the parent at `seq`; the next one
	 * resumes at its child `next` (counted across its maps). `cursor` stays on the parent.
	 */
	childCursor?: { seq: number; next: number };
	/** Task 41: the pass that parent rows' `children.pass` names: 0 for the first, n for retry n. */
	childPass?: number;
	/** Task 41 (§13.4 "An empty map"): the maps some parent read in this job listed a child of. */
	childListed?: string[];
	/** Task 41: the child step of §13.4; absent until it starts. */
	childMissing?: ChildMissingState;
	/**
	 * The records the source holds, when known at job creation: the XLSX conversion's row count,
	 * or, for a real job, what a finished dry run of the same staged file and source block read.
	 * Absent when unknown (streamed sources are never counted ahead) and on older jobs.
	 */
	recordTotal?: number;
	/**
	 * Fail the job with `TOO_FEW_RECORDS`, before any write, when the source has fewer records the
	 * filter keeps (from 1 to `MIN_RECORDS_MAX`). Absent: no count.
	 */
	minRecords?: number;
	/**
	 * The `minRecords` count's progress: the next record's offset and seq, and the records it
	 * counted so far. It stops at `minRecords`; absent until the job's first batch.
	 */
	counted?: { offset: number; seq: number; records: number };
	/**
	 * Task 34: only the records whose key equals it are imported (1 to `ONLY_KEY_MAX` characters);
	 * the others are read past without a row. The missing phase is off (`missingLimit: false`), and
	 * `minRecords` does not apply. No matching record fails the job with `KEY_NOT_FOUND`.
	 */
	onlyKey?: string;
	/**
	 * Task 31, a scheduled job: the emails sent about it, one per recipient, a failed send
	 * included. Absent until the pump finalizes it with recipients to tell.
	 */
	notifications?: NotificationRecord[];
	/**
	 * Record rows with warnings (`RecordRow.warnings`), kept as the counters are. Absent: 0, also
	 * on jobs created before it was counted, whose rows have no `facet` either.
	 */
	warned?: number;
	uploadId: string;
	template: Template;
	dryRun: boolean;
	publish: boolean;
	batchSize: number;
	budgetMs: number;
	/** The template's source block. Absent on jobs created before M3a, which are CSV. */
	source?: TemplateSource;
	/** CSV and XLSX header columns; absent for other formats. */
	columns?: string[];
	/** Pre-M3a name of `columns`, still read for jobs created before M3a. */
	headers?: string[];
	/**
	 * Warnings for the job: template paths missing from the sampled records (JSON, JSON Lines,
	 * XML), and header renames and skipped cells from an XLSX conversion.
	 */
	warnings?: string[];
	/** XLSX: the uploaded workbook; `uploadId` is the JSON Lines it was converted to. */
	sourceUploadId?: string;
	/**
	 * The mapped fields as they were at job creation (type, `required`, validation), checked
	 * before every write. Absent on jobs created before M4a, which keep M2 behaviour.
	 */
	targetFields?: Record<string, TargetField>;
	/** The site timezone read at job creation, for `tz: "site"`; absent before M4a (UTC). */
	siteTimezone?: string;
	/**
	 * The collection already had the `flux_source_id` field at job creation, so a dry run may
	 * filter by it. Absent before M4b: such a dry run never does.
	 */
	sourceIdField?: boolean;
	/**
	 * Required fields shared across a translation group that the template leaves unmapped
	 * (`sharedRequiredOf`): a record without a `translationOf` value fails `required` for each.
	 * Absent when there are none (M4e).
	 */
	sharedRequired?: string[];
	/** The mapped taxonomies as they were at job creation; absent when none are mapped. */
	taxonomies?: Record<string, TaxonomySnapshot>;
	/**
	 * A dry run's terms that earlier batches planned to create, so later batches see them as a
	 * real run would; capped at `MAX_PLANNED_TERMS`. Absent outside dry runs.
	 */
	plannedTerms?: PlannedTerm[];
	/**
	 * The largest file an image or file field downloads, read at job creation: the site's
	 * `maxUploadSize`, at most 5 MiB on Workers. Absent when the template maps no media.
	 */
	mediaMaxBytes?: number;
	/**
	 * Terms and media a record created before a batch left it for the next one (a download that
	 * would start too late), merged into its row when it completes. Absent otherwise.
	 */
	deferred?: {
		seq: number;
		newTerms: string[];
		newMedia: string[];
		/** Image downloads that failed for good (media map key and error), so the retry skips them. */
		failed?: { key: string; error: { field: string; code: string; message: string } }[];
	};
	/**
	 * Wave 3: the attachment refreshes the job's batches made so far, so `MAX_REFRESHES_PER_JOB`
	 * holds over the whole job (`engine/refresh.ts`). Absent until the first.
	 */
	refreshes?: number;
	cursor: { offset: number; seq: number };
	counters: Counters;
	lease: { holder: string; expiresAt: number } | null;
	phase: "import" | "retry" | "missing";
	retryFromSeq: number;
	schemaReady: boolean;
	error: { code: string; message: string } | null;
	/** Consecutive batches that ended in an unexpected error; the job fails at three. */
	failures: number;
	createdAt: string;
	updatedAt: string;
}

export type RecordStatus =
	| "writing"
	| "created"
	| "updated"
	| "unchanged"
	| "locked"
	| "conflict"
	| "failed"
	| "planned"
	| "filtered"
	| "reverted"
	| "removed";

/** What a rollback row does to its entry (M5a); M5c adds `restore`, for a `trash` journal row. */
export type RollbackAction = "delete" | "trash" | "revert" | "restore";

/** `RecordRow.facet`: one indexed field, so one index serves both filters. */
export type RecordFacet = "change" | "warning" | "change+warning";

export interface RecordError {
	field?: string;
	code: string;
	message: string;
}

export interface RecordRow {
	jobId: string;
	seq: number;
	start: number;
	end: number;
	status: RecordStatus;
	sourceKey: string | null;
	entryId: string | null;
	action?: PlanAction | RollbackAction | MissingAction;
	changes?: Change[];
	errors?: RecordError[];
	/** The content revision this job wrote, saved before publishing so crash repair publishes only it. */
	writtenRev?: string;
	/**
	 * Terms created for the record (`taxonomy: Parent > Child`), or that a dry run would create.
	 * Absent when there are none.
	 */
	newTerms?: string[];
	/**
	 * Media downloaded for the record (`field: url`), also when the upload found identical bytes
	 * already stored, or that a dry run would download. Absent when there are none.
	 */
	newMedia?: string[];
	/**
	 * What the record's latest conversion reported without failing it (M4d), at most
	 * `MAX_RECORD_WARNINGS`. Absent when there are none.
	 */
	warnings?: RecordError[];
	/**
	 * What the records filters select the row by (`facetOf`): it changes an entry (it counts toward
	 * `created`, `updated` or `removed`), it has warnings, or both. Absent when neither, and on rows
	 * saved before it was kept.
	 */
	facet?: RecordFacet;
	/**
	 * Task 41: a child's row names its parent's row (`parentSeq`, absent for a row of the child
	 * step, whose parent is in the feed but not on a row of this pass), its map and its parent's key.
	 */
	parentSeq?: number;
	childMap?: string;
	parentKey?: string;
	/**
	 * Task 41: a parent row read its children in pass `pass` (`Job.childPass`): each map it read
	 * is `read`, or `keyless` when one of its children had no readable key.
	 */
	children?: { pass: number; maps: Record<string, "read" | "keyless"> };
	/** Rollback rows: the last revert step done (M5a); absent before the first. */
	step?: number;
	/**
	 * Rollback rows: the step sent to EmDash and not yet saved as done (M5a). A resumed row whose
	 * entry moved past `writtenRev` adopts the entry when it shows this step's result.
	 */
	pendingStep?: number;
	updatedAt: string;
}

export interface LinkRow {
	collection: string;
	locale: string;
	sourceKey: string;
	entryId: string;
	/**
	 * The latest revision this importer produced for the entry (the publish's revision when it
	 * published, else the write's). A pending draft at any other revision is not the importer's.
	 */
	writtenRev?: string;
	/** The job that produced `writtenRev` (M5a); absent on links saved before M5a. */
	jobId?: string;
	/**
	 * One fingerprint per mapping name, of the value the importer last wrote or found equal to its
	 * feed (M5b); absent on links saved before M5b.
	 */
	fields?: Record<string, string>;
	/**
	 * The mappings whose fingerprint is not vouched for by `writtenRev` (M5b): an old one a
	 * protected mapping kept, or one carried over after the entry's revision had moved. They are
	 * always compared, as taxonomies are. Absent when none.
	 */
	unconfirmed?: string[];
	/**
	 * The time the entry was scheduled for at `writtenRev`, as far as the importer knows (M5b):
	 * the schedule it set, or one an update kept. Absent when none.
	 */
	scheduledAt?: string;
	/**
	 * M5c: the `rules.owner` of the template whose job created the entry. Kept by link saves of
	 * that owner, dropped by any record of another owner or of none (spec "Owner").
	 */
	owner?: string;
	/** M5c: the URL source of the job that stamped `owner`; absent for uploads and pastes. */
	ownerSource?: string;
	/** M5c: the missing phase moved the entry to Trash or unpublished it. */
	missing?: LinkMissing;
	/**
	 * Task 41 (§13.4): the entry is a child the map wrote under this parent
	 * (`parentRef`: `<collection>:<locale>:<map>:<parent entry ID>`), and the parent's key. Any
	 * other write of the entry replaces or clears both.
	 */
	parent?: string;
	parentKey?: string;
}

/** The pre-image of an entry a job updated (M5a): what the entry held before its first write. */
export interface JournalBefore {
	/**
	 * The link row before the job, its fingerprints (unconfirmed ones named) and schedule included
	 * (M5b); null when none.
	 */
	link: {
		jobId?: string;
		writtenRev?: string;
		fields?: Record<string, string>;
		unconfirmed?: string[];
		scheduledAt?: string;
		/** M5c: the owner stamp and missing mark, restored with the rest of the link. */
		owner?: string;
		ownerSource?: string;
		missing?: LinkMissing;
		/** Task 41: a child's parent link, restored with the rest of the link. */
		parent?: string;
		parentKey?: string;
	} | null;
	/**
	 * The entry's `_rev` when the pre-image was read. When it is not `link.writtenRev`, someone
	 * changed the entry after the earlier job, and a rollback hands the link back unchanged.
	 */
	rev?: string;
	status: string;
	scheduledAt: string | null;
	/** The live slug, when the job changed the slug. */
	slug?: string | null;
	/**
	 * EmDash's `publishedAt` before the job (section 11.5), when the job wrote the published date;
	 * null for an entry that had none. Absent in journals from before 0.11.0.
	 */
	publishedAt?: string | null;
	/** Live values of the fields the job changed or published. */
	live: Record<string, unknown>;
	/** The pending draft's values of the same fields, when the entry had a draft. */
	draft?: Record<string, unknown>;
	links?: {
		/** Term translation groups, by taxonomy. */
		taxonomies?: Record<string, string[]>;
		/** Target entry IDs, by reference field. */
		references?: Record<string, string[]>;
		bylines?: { bylineId: string; roleLabel: string | null }[];
	};
	/**
	 * The write published a pending draft of an entry whose template maps references: the read
	 * returns the draft's selection only, so the live one is not in the pre-image and a rollback
	 * leaves the references as the draft had them (spec "Open issues").
	 */
	referencesUnknown?: true;
	/**
	 * Final review I2: the import resumed a stopped write and found the entry at another `_rev`
	 * than this pre-image's, so an edit made between the stop and the resume cannot be ruled out.
	 * The rollback leaves such an entry (`rollback_changed`).
	 */
	uncertain?: true;
}

/**
 * One entry a real job wrote (plugin storage `journal`, keyed `journalKey(jobId, linkKey)`),
 * written before the job's first write to it.
 */
export interface JournalEntry {
	jobId: string;
	/** The record that first touched the entry; rollback order. */
	seq: number;
	collection: string;
	locale: string;
	sourceKey: string;
	/** `trash` (M5c): the missing phase moved the entry to Trash; `entryId` and `before` are set. */
	kind: "create" | "update" | "trash";
	/** null until a create returns. */
	entryId: string | null;
	/** create: this job's create call returned `entryId` (not found by crash repair). */
	confirmed?: boolean;
	/** create: the `flux_source_id` the create sends (the translationOf value for a linked create). */
	sourceIdValue?: string;
	/** update only. */
	before?: JournalBefore;
	/** ISO time of the write-ahead put. */
	at: string;
	/** Task 41: a child's row names its map, and its parent's key and link ID. */
	childMap?: string;
	parent?: { key: string; linkId: string };
	/**
	 * What the job wrote. `taxonomies` (final review I3, update only): the term translation groups
	 * the job wrote, by taxonomy (the after state of each taxonomy in `before.links.taxonomies`).
	 * Term edits do not move `_rev`, so the rollback compares them with the entry's terms before
	 * restoring.
	 */
	wrote?: {
		taxonomies?: Record<string, string[]>;
		/**
		 * M5b, a write that a publish or a schedule follows (the record publishes now, makes a
		 * schedule or keeps one, also when its publish then fails): what that publish makes live.
		 * `fields` holds the fingerprint of every field of the data published (`dataFingerprints`):
		 * the entry's data, its own pending draft's included, with the values the write sends.
		 * `slug` is the slug the write sends, when it sends one. `publishedAt` is the date the
		 * record writes (section 11), else the entry's when the record read it (null: never published), which the scheduler keeps, or, when null,
		 * sets to the scheduled time. A rollback owns an entry the scheduler published only when it
		 * shows all three: an editor's unschedule and discard after the time leaves the same `_rev`
		 * shape with the values from before the job, and an editor's reschedule or publish of a
		 * never published entry another `publishedAt`. Crash repair adopts the scheduler's publish
		 * on the same test, and a publish whose link save a stop lost on `fields` and `slug`
		 * (final review A-I1, A-I2).
		 */
		fields?: Record<string, string>;
		slug?: string;
		publishedAt?: string | null;
	};
}

/** A media item a job's upload created (plugin storage `journalMedia`, `journalMediaKey`). */
export interface JournalMedia {
	jobId: string;
	mediaId: string;
	url: string;
	seq: number;
}

/**
 * What a media URL or an attachment became, in the site-wide media map (plugin storage `media`,
 * keyed by `mediaMapKey` or `attachmentMapKey`). Written as soon as an upload succeeds; never
 * purged by retention.
 */
export interface MediaMapRow {
	/**
	 * The normalized URL last downloaded. For an attachment it may have expired since: lookups go
	 * by key and never read it.
	 */
	url: string;
	mediaId: string;
	storageKey: string;
	mimeType: string;
	bytes: number;
	/** Validators of the download, for `refresh`. */
	etag?: string;
	lastModified?: string;
	fetchedAt: string;
	/** The job that last downloaded it. */
	jobId: string;
	/** The upload made a new item rather than finding identical bytes already stored. */
	created: boolean;
}

export interface EngineDeps {
	jobs: KvCollection<Job>;
	records: KvCollection<RecordRow>;
	links: KvCollection<LinkRow>;
	mediaMap: KvCollection<MediaMapRow>;
	journal: KvCollection<JournalEntry>;
	journalMedia: KvCollection<JournalMedia>;
	content: ContentPort;
	lookups: LookupPort;
	media: MediaPort;
	mediaFetcher: MediaFetcher;
	source: SourcePort;
	/** Wall-clock milliseconds since the epoch, for stored times; NTP or a resumed VM can step it. */
	now: () => number;
	/**
	 * Milliseconds from a clock that doesn't step, for batch budgets and media deadlines; only
	 * differences between readings mean anything.
	 */
	monotonic: () => number;
	newId: () => string;
	/**
	 * Wave 3: the refresh call of a source's provider (`SourceProvider.refreshAttachment`, with the
	 * source's config, secrets and context), or null when it can't refresh. Absent: no job
	 * refreshes an expiring attachment link (`engine/refresh.ts`).
	 */
	attachmentRefresh?: (sourceId: string) => Promise<RefreshCall | null>;
	/**
	 * Wave 7: the download header call of a source's provider (`SourceProvider.downloadHeaders`,
	 * with the source's config, secrets, token sources and context), or null when it has none.
	 * Absent: no download carries a header (`engine/download-auth.ts`).
	 */
	downloadAuth?: (sourceId: string) => Promise<HeaderCall | null>;
}

/** A record row's own fields: what a decision fills in, the key fields and `updatedAt` left out. */
export type RowFields = Omit<RecordRow, "jobId" | "seq" | "start" | "end" | "updatedAt">;

/** The engine's clock as an ISO timestamp, for `updatedAt` and `at` fields. */
export const iso = (deps: Pick<EngineDeps, "now">): string => new Date(deps.now()).toISOString();

/**
 * A child row's seq (Task 41): after its parent's and before the next record's, `index` counting
 * the parent's children across its maps (below `MAX_CHILDREN`, so the fraction is exact).
 */
export function childSeq(parentSeq: number, index: number): number {
	return parentSeq + (index + 1) / 1024;
}

/**
 * The span below a parent's missing row that its cascaded children's rows take (Task 41,
 * §13.4 "With its parent"): above any record's children (`childSeq` stays below
 * `MAX_CHILDREN / 1024`), so a cascade under the phase's first row never meets the last
 * record's children.
 */
export const CASCADE_SPAN = 1 / 64;
/** Cascaded children one parent can take: the span's exact fractions. */
export const CASCADE_SLOTS = 2 ** 20;

/**
 * A cascaded child's seq: below its parent's (`parentSeq`, the parent decided first), so a
 * rollback, newest first, restores the parent before its children.
 */
export function cascadeSeq(parentSeq: number, index: number): number {
	return parentSeq - CASCADE_SPAN + (index + 1) * (CASCADE_SPAN / CASCADE_SLOTS);
}

/** Whether a row's seq belongs to a missing phase (or child step) that began at `fromSeq`. */
export function fromMissing(seq: number, fromSeq: number): boolean {
	return seq > fromSeq - CASCADE_SPAN;
}

export function recordKey(jobId: string, seq: number): string {
	return `${jobId}:${String(seq).padStart(10, "0")}`;
}

export function linkKey(collection: string, locale: string, sourceKey: string): string {
	return `${collection}:${locale}:${sourceKey}`;
}

/** The journal row of the entry a link names, for one job (M5a). */
export function journalKey(jobId: string, linkId: string): string {
	return `${jobId}:${linkId}`;
}

export function journalMediaKey(jobId: string, mediaId: string): string {
	return `${jobId}:${mediaId}`;
}

/** Names and IDs `Job.created` lists of each kind; past them it counts only. */
export const CREATED_LISTED = 100;

/** The largest journal row, in bytes of JSON (M5a); D1 stores more (spec V6). */
export const MAX_JOURNAL_BYTES = 1024 * 1024;

/** Adds `by` to a counter; `reverted` is absent on import jobs. */
export function bump(counters: Counters, key: keyof Counters, by = 1): void {
	counters[key] = (counters[key] ?? 0) + by;
}

/** Warnings kept on one record row. */
export const MAX_RECORD_WARNINGS = 20;
/** Errors kept on one record row, so that no producer can make a row too large to store. */
export const MAX_RECORD_ERRORS = 50;
/** The longest message kept in a row's error or warning, in characters. */
export const MAX_RECORD_MESSAGE_LENGTH = 1000;

/** `issue` with its message cut to `MAX_RECORD_MESSAGE_LENGTH` characters. */
function bounded(issue: RecordError): RecordError {
	if (issue.message.length <= MAX_RECORD_MESSAGE_LENGTH) return issue;
	return { ...issue, message: `${issue.message.slice(0, MAX_RECORD_MESSAGE_LENGTH - 1)}…` };
}

/** At most `max` issues, each message bounded: past it, the last one kept says how many more. */
function capIssues(
	issues: readonly RecordError[],
	max: number,
	summary: (more: number) => RecordError,
): RecordError[] {
	if (issues.length <= max) return issues.map(bounded);
	const kept = issues.slice(0, max - 1).map(bounded);
	return [...kept, summary(issues.length - kept.length)];
}

/**
 * At most `MAX_RECORD_WARNINGS` warnings: when there are more, the last one kept says how many
 * were left out (`warnings_truncated`). Each message is at most `MAX_RECORD_MESSAGE_LENGTH`.
 */
export function capWarnings(warnings: readonly RecordError[]): RecordError[] {
	return capIssues(warnings, MAX_RECORD_WARNINGS, (more) => ({
		code: "warnings_truncated",
		message: `${more} more warnings`,
	}));
}

/**
 * At most `MAX_RECORD_ERRORS` errors: when there are more, the last one kept says how many were
 * left out (`errors_truncated`). Each message is at most `MAX_RECORD_MESSAGE_LENGTH`.
 */
export function capErrors(errors: readonly RecordError[]): RecordError[] {
	return capIssues(errors, MAX_RECORD_ERRORS, (more) => ({
		code: "errors_truncated",
		message: `${more} more errors`,
	}));
}

export function emptyCounters(): Counters {
	return { created: 0, updated: 0, unchanged: 0, locked: 0, conflict: 0, failed: 0, filtered: 0 };
}
