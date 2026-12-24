/**
 * The WordPress publish warning (connectors.md §2.18.5, D43), as the wizard and the schedule form
 * show it. The server's `plugin/wordpress.ts` holds the same kind and filter, which the admin can't
 * import at run time.
 */

/** The WordPress connector's source kind (connectors.md §2.18). */
export const WORDPRESS_KIND = "wordpress";

/** The filter the wizard inserts, with `rules.missing` unpublish, as the alternative. */
export const WORDPRESS_PUBLIC_FILTER = "status = 'publish' and protected = false";

/**
 * The source kinds whose jobs draft unless told to publish, and warn when they publish, as the
 * server's `DRAFT_BY_DEFAULT_KINDS`. Wave 5C adds the store kinds (ruling 12-24).
 */
export const DRAFT_BY_DEFAULT_KINDS: readonly string[] = [WORDPRESS_KIND];

/** Each such kind's guard filter, as the server's `GUARD_FILTERS`. */
export const GUARD_FILTERS: Readonly<Partial<Record<string, string>>> = {
	[WORDPRESS_KIND]: WORDPRESS_PUBLIC_FILTER,
};

/** Whether a source of `kind` drafts by default and warns when its job publishes. */
export const draftsByDefault = (kind: string | undefined): boolean =>
	kind !== undefined && DRAFT_BY_DEFAULT_KINDS.includes(kind);

/** What decides the warning for one job. */
export interface PublishWarningInput {
	/** The source's provider kind; absent for a URL source or a file. */
	kind: string | undefined;
	/** Whether the job publishes. */
	publish: boolean;
	/** The template's `source.filter`. */
	filter: string | undefined;
	/** The filter the wizard inserted, as recorded beside the template, or null. */
	wizardFilter: string | null | undefined;
	/** The `rules.missing` action the job runs with, if any. */
	missingAction: string | undefined;
	/** The admin dismissed the warning for the template. */
	dismissed: boolean;
}

/**
 * Whether the warning shows: a job for a WordPress source publishes, and its template neither
 * carries both the filter the wizard inserted (still as inserted) and `rules.missing` unpublish,
 * nor has the warning dismissed.
 */
export function publishWarned(p: PublishWarningInput): boolean {
	if (!draftsByDefault(p.kind) || !p.publish || p.dismissed) return false;
	const inserted =
		p.wizardFilter !== null && p.wizardFilter !== undefined && p.filter === p.wizardFilter;
	return !(inserted && p.missingAction === "unpublish");
}
