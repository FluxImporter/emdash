import type { KvCollection } from "../engine/ports.js";
import type { SourceRow } from "./sources.js";

/** The WordPress connector's source kind (connectors.md §2.18). */
export const WORDPRESS_KIND = "wordpress";

/**
 * The filter the wizard inserts for a WordPress source, with `rules.missing` unpublish, as the
 * alternative to keeping `publish` off (connectors.md §2.18.5, D43).
 */
export const WORDPRESS_PUBLIC_FILTER = "status = 'publish' and protected = false";

/**
 * The source kinds whose jobs draft unless told to publish, and warn when they publish
 * (connectors.md §2.18.5, D43). Wave 5C adds the store kinds (ruling 12-24).
 */
export const DRAFT_BY_DEFAULT_KINDS: readonly string[] = [WORDPRESS_KIND];

/**
 * Each such kind's guard filter: the filter of public records the wizard inserts with
 * `rules.missing` unpublish. A kind without one has no wizard alternative.
 */
export const GUARD_FILTERS: Readonly<Partial<Record<string, string>>> = {
	[WORDPRESS_KIND]: WORDPRESS_PUBLIC_FILTER,
};

/** Whether a source of `kind` drafts by default and warns when its job publishes. */
export const draftsByDefault = (kind: string | undefined): boolean =>
	kind !== undefined && DRAFT_BY_DEFAULT_KINDS.includes(kind);

/**
 * Whether a job for `source` publishes when its `publish` is left out (connectors.md §2.18.5,
 * D43): never for a WordPress source, whose private, protected and draft posts would otherwise
 * become public entries; otherwise the usual default, `true`.
 */
export function publishDefaultOf(source: Pick<SourceRow, "kind"> | null | undefined): boolean {
	return !draftsByDefault(source?.kind);
}

/** The warning a job for a WordPress source that publishes carries (§2.18.5, D43), verbatim. */
export const WORDPRESS_PUBLISH_WARNING =
	"This job publishes WordPress posts. Posts that are private, protected or drafts at the source, now or later, can be published here. Use the wizard's filter and unpublish rule, or keep publish off (on WordPress, map the status to draft).";

/** What a saved template records beside it about the warning (`SavedTemplate`). */
export interface PublishMarks {
	wizardFilter?: string | undefined;
	publishWarningDismissed?: boolean | undefined;
}

/** What decides a job's `publish` and its WordPress warning, as `createJobFrom` reads them. */
export interface JobPublishing {
	/** The job's `publish` as asked; undefined when left out. */
	publish: boolean | undefined;
	/** The sources the job reads or is linked to, the first one set deciding. */
	sourceIds: readonly (string | undefined)[];
	/** The job's template, not yet checked. */
	template: unknown;
	/** The saved template's record and dismissal; none for an inline template. */
	marks: PublishMarks | undefined;
	/** The job's `missing` override, `false` when the missing phase is off for it. */
	missing: unknown;
}

/** The own value at `path` of an unchecked object, else undefined. */
function at(value: unknown, ...path: string[]): unknown {
	let v = value;
	for (const key of path) {
		if (typeof v !== "object" || v === null || !Object.hasOwn(v, key)) return undefined;
		v = (v as Record<string, unknown>)[key];
	}
	return v;
}

/**
 * A job's `publish` and whether it carries the WordPress warning (connectors.md §2.18.5, D43),
 * computed for every job when it is created, whatever made it (the wizard, a schedule, the agent
 * and MCP tools, a re-run, the CLI):
 *
 * - `publish` as asked, else `false` for a WordPress source; `undefined` keeps the engine's `true`;
 * - `warned` when the source is a WordPress one and the job publishes, unless the template is
 *   guarded (the filter the wizard inserted, still unedited, and a `rules.missing` unpublish that
 *   this job runs: an override that turns `missing` off unguards it) or the warning was dismissed
 *   for it.
 */
export async function wordpressPublishing(
	sources: Pick<KvCollection<SourceRow>, "get">,
	job: JobPublishing,
): Promise<{ publish: boolean | undefined; warned: boolean }> {
	const id = job.sourceIds.find((s) => s !== undefined);
	const source = id === undefined ? null : await sources.get(id);
	if (publishDefaultOf(source)) return { publish: job.publish, warned: false };
	const publish = job.publish ?? false;
	if (!publish || job.marks?.publishWarningDismissed === true) return { publish, warned: false };
	const filter = at(job.template, "source", "filter");
	const inserted = job.marks?.wizardFilter !== undefined && filter === job.marks.wizardFilter;
	const unpublishes =
		job.missing !== false && at(job.template, "rules", "missing", "action") === "unpublish";
	return { publish, warned: !(inserted && unpublishes) };
}
