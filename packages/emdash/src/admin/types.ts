import type { Template } from "../engine/template.js";

/** The browser's view of EmDash's schema and manifest reads (Fact V1), and of a sample. */

/** A collection field, from the schema API (preflight F6). */
export interface SchemaField {
	slug: string;
	label: string;
	type: string;
	required: boolean;
	/** A select's or multi-select's options. */
	options?: string[];
	/** The field has a default value, so leaving it unmapped is not an error. */
	hasDefault: boolean;
	translatable: boolean;
	/** EmDash cannot read the field's type; a collection holding one cannot be imported into. */
	unsupported: boolean;
	/** A reference field: its target collection, and whether it is bound to a relation. */
	reference?: { target: string | null; bound: boolean };
}

export interface CollectionInfo {
	slug: string;
	label: string;
	hidden: boolean;
}

export interface TaxonomyInfo {
	name: string;
	label: string;
	hierarchical: boolean;
	collections: string[];
}

export interface SiteInfo {
	collections: CollectionInfo[];
	locales: string[];
	defaultLocale: string;
	taxonomies: TaxonomyInfo[];
}

/** One sampled key: one value per sampled record, `undefined` where the record lacks it. */
export interface SampleColumn {
	key: string;
	values: unknown[];
	/**
	 * The key is a JSON path quoting a key with a dot (`` `No. of units` ``, the Source formats
	 * page): a mapping reads it with `expr`, since no `from` path can name it.
	 */
	expr?: true;
}

/** A template's `source` block (preflight F5). */
export type SourceBlock = Template["source"];

/** The `jobs/create` body the wizard sends. */
export interface CreateJobInput {
	uploadId: string;
	dryRun: boolean;
	template?: unknown;
	templateId?: string;
	templateRevision?: number;
	publish: boolean;
	batchSize?: number;
	journal: true;
	missing?: false | { maxPercent: number };
	/** The Jobs tab shows the job as the wizard's (`Job.origin`). */
	origin: "wizard";
	/** The URL source the file was fetched from: the job links to it (`Job.sourceId`). */
	linkSourceId?: string;
}

/**
 * The `jobs/create` body of "Dry run the whole file again" (Task 34): a dry run of the source's
 * latest staged file, without a fetch, with a saved template's latest revision or the job's own.
 */
export interface RerunJobInput {
	sourceId: string;
	reuseStaged: true;
	dryRun: true;
	template?: unknown;
	templateId?: string;
	publish: boolean;
	/** Task 35, "Re-import this entry": only the record with this key. */
	onlyKey?: string;
}

/**
 * The `jobs/create` body of "Import for real" (Task 34 fix 1, Ruling 38): the real run of a
 * completed dry run, which the server builds from the dry run alone and claims, once.
 */
export interface ImportDryRunInput {
	dryRunOf: string;
	dryRun: false;
}
