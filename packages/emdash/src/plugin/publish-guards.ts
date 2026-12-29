import type { KvCollection } from "../engine/ports.js";
import type { SourceRow } from "./sources.js";

/** The WordPress connector's source kind (connectors.md §2.18). */
export const WORDPRESS_KIND = "wordpress";
/** The Shopify connector's source kind (connectors.md §2.19). */
export const SHOPIFY_KIND = "shopify";
/** The WooCommerce connector's source kind (connectors.md §2.20). */
export const WOOCOMMERCE_KIND = "woocommerce";

/**
 * The filter the wizard inserts for a WordPress source, with `rules.missing` unpublish, as the
 * alternative to keeping `publish` off (connectors.md §2.18.5, D43).
 */
export const WORDPRESS_PUBLIC_FILTER = "status = 'publish' and protected = false";

/**
 * The source kinds whose jobs draft unless told to publish, every resource of them
 * (connectors.md §2.18.5, D43, D50).
 */
export const DRAFT_BY_DEFAULT_KINDS: readonly string[] = [
	WORDPRESS_KIND,
	SHOPIFY_KIND,
	WOOCOMMERCE_KIND,
];

/** The key of a kind's guard that holds for every resource (WordPress has no `resource`). */
export const ANY_RESOURCE = "*";

/**
 * The key a source is looked up by when its config reads unpublished content (`DRAFT_MODES`,
 * connectors.md §2.18.5, D72). No resource is named like it.
 */
export const DRAFT_MODE = "mode:drafts";

/** The config key of a kind's draft-reading mode, and the values of it that read drafts. */
export interface DraftMode {
	readonly key: string;
	readonly values: readonly unknown[];
}

/**
 * The source modes that read unpublished content, by kind (connectors.md §2.18.5, D72): a source
 * whose `config[key]` is one of `values` drafts by default and warns when it publishes, as a
 * WordPress one does, with no filter to insert instead. Webflow's `items: "staged"` joins them
 * when its connector lands (Wave 7).
 */
export const DRAFT_MODES: Readonly<Record<string, DraftMode>> = {
	sanity: { key: "perspective", values: ["drafts"] },
	strapi: { key: "status", values: ["draft"] },
	ghost: { key: "status", values: ["all"] },
	contentful: { key: "api", values: ["preview"] },
	notion: { key: "archived", values: [true] },
};

/** The resource a source reads when its config names none (Shopify and WooCommerce both). */
export const DEFAULT_RESOURCE = "products";

/** What every publish warning ends with (connectors.md §2.18.5, D50), verbatim. */
export const PUBLISH_WARNING_ADVICE =
	"Use the wizard's filter and unpublish rule, or keep publish off (on WordPress, map the status to draft).";

/**
 * A resource's guard: the filter of records public at the source, which the wizard inserts with
 * `rules.missing` unpublish, and the warning a publishing job carries without it. A draft mode's
 * guard has no filter (D72): only keeping publish off, or dismissing it, silences its warning.
 */
export interface PublishGuard {
	readonly filter?: string | undefined;
	readonly warning: string;
}

/** The WordPress warning's first sentences (§2.18.5, D43). */
const WORDPRESS_SENTENCES =
	"This job publishes WordPress posts. Posts that are private, protected or drafts at the source, now or later, can be published here.";

/** The warning a job for a WordPress source that publishes carries (§2.18.5, D43), verbatim. */
export const WORDPRESS_PUBLISH_WARNING = `${WORDPRESS_SENTENCES} ${PUBLISH_WARNING_ADVICE}`;

const guard = (filter: string, sentence: string): PublishGuard => ({
	filter,
	warning: `${sentence} ${PUBLISH_WARNING_ADVICE}`,
});

/** A draft mode's guard (D72): its warning, whole, and no filter. */
const draftGuard = (warning: string): PublishGuard => ({ warning });

/**
 * The guards, by kind and then by the source's guard key (`guardKeyOf`: its resource, or
 * `DRAFT_MODE`; `ANY_RESOURCE` for every resource), connectors.md §2.18.5 (D43, D50, D72). A
 * draft-by-default kind's resource without a guard (Shopify collections, WooCommerce categories:
 * no status at the source) has no filter and no warning, and still drafts by default.
 */
export const PUBLISH_GUARDS: Readonly<Record<string, Readonly<Record<string, PublishGuard>>>> = {
	[WORDPRESS_KIND]: {
		[ANY_RESOURCE]: guard(WORDPRESS_PUBLIC_FILTER, WORDPRESS_SENTENCES),
	},
	[SHOPIFY_KIND]: {
		products: guard(
			"status = 'ACTIVE'",
			"This job publishes Shopify products. Products that aren't active at the source, now or later, can be published here.",
		),
		articles: guard(
			"isPublished = true",
			"This job publishes Shopify articles. Articles that are hidden at the source, now or later, can be published here.",
		),
		pages: guard(
			"isPublished = true",
			"This job publishes Shopify pages. Pages that are hidden at the source, now or later, can be published here.",
		),
	},
	[WOOCOMMERCE_KIND]: {
		products: guard(
			"status = 'publish'",
			"This job publishes WooCommerce products. Products that are private, drafts or pending at the source, now or later, can be published here.",
		),
	},
	sanity: {
		[DRAFT_MODE]: draftGuard(
			"This job publishes Sanity documents read with drafts. Drafts and unpublished changes at the source can be published here. Keep publish off, or read published documents only.",
		),
	},
	strapi: {
		[DRAFT_MODE]: draftGuard(
			"This job publishes Strapi entries read as drafts. Drafts and unpublished changes at the source can be published here. Keep publish off, or read published entries only.",
		),
	},
	ghost: {
		[DRAFT_MODE]: draftGuard(
			"This job publishes Ghost posts read with drafts and scheduled posts. Drafts and scheduled posts at the source can be published here. Keep publish off, or read published posts only.",
		),
	},
	contentful: {
		[DRAFT_MODE]: draftGuard(
			"This job publishes Contentful entries read through the Preview API. Drafts and unpublished changes at the source can be published here. Keep publish off, or read entries through the Delivery API.",
		),
	},
	notion: {
		[DRAFT_MODE]: draftGuard(
			"This job publishes Notion pages read with archived pages. Archived pages at the source can be published here. Keep publish off, or leave archived pages out.",
		),
	},
};

/**
 * Whether a source of `kind`, looked up by `key` (`guardKeyOf`), drafts by default: every source
 * of a draft-by-default kind, and a source in a draft mode (D72).
 */
export const draftsByDefault = (kind: string | undefined, key?: string): boolean =>
	(kind !== undefined && DRAFT_BY_DEFAULT_KINDS.includes(kind)) || key === DRAFT_MODE;

/** The resource a source's config reads: its `resource` when it is text, else `products`. */
export function resourceOf(config: unknown): string {
	const resource =
		typeof config === "object" && config !== null && Object.hasOwn(config, "resource")
			? (config as { resource: unknown }).resource
			: undefined;
	return typeof resource === "string" ? resource : DEFAULT_RESOURCE;
}

/** Whether a source of `kind` with `config` reads unpublished content (`DRAFT_MODES`, D72). */
export function readsDrafts(kind: string | undefined, config: unknown): boolean {
	const mode =
		kind === undefined || !Object.hasOwn(DRAFT_MODES, kind) ? undefined : DRAFT_MODES[kind];
	if (mode === undefined || typeof config !== "object" || config === null) return false;
	if (!Object.hasOwn(config, mode.key)) return false;
	const value = (config as Record<string, unknown>)[mode.key];
	return mode.values.includes(value);
}

/**
 * The key a source's guard is looked up by (connectors.md §2.18.5, D72): `DRAFT_MODE` for a
 * source in a draft mode, else its resource (`resourceOf`).
 */
export function guardKeyOf(kind: string | undefined, config: unknown): string {
	return readsDrafts(kind, config) ? DRAFT_MODE : resourceOf(config);
}

/** The guard of a source of `kind` looked up by `resource` (`guardKeyOf`), if it has one. */
export function publishGuardOf(
	kind: string | undefined,
	resource: string | undefined,
): PublishGuard | undefined {
	const byResource = kind === undefined ? undefined : PUBLISH_GUARDS[kind];
	if (byResource === undefined) return undefined;
	const own = resource === undefined ? undefined : byResource[resource];
	return own ?? byResource[ANY_RESOURCE];
}

/**
 * Whether a job for `source` publishes when its `publish` is left out (connectors.md §2.18.5,
 * D43, D50, D72): never for a draft-by-default kind or a source in a draft mode, whose private,
 * hidden and draft records would otherwise become public entries; otherwise the usual default,
 * `true`.
 */
export function publishDefaultOf(
	source: Pick<SourceRow, "kind" | "config"> | null | undefined,
): boolean {
	return !draftsByDefault(source?.kind, guardKeyOf(source?.kind, source?.config));
}

/** What a saved template records beside it about the warning (`SavedTemplate`). */
export interface PublishMarks {
	wizardFilter?: string | undefined;
	publishWarningDismissed?: boolean | undefined;
}

/** What decides a job's `publish` and its warning, as `createJobFrom` reads them. */
export interface JobPublishing {
	/** The job's `publish` as asked; undefined when left out. */
	publish: boolean | undefined;
	/** The sources the job reads or is linked to, the first one set deciding. */
	sourceIds: readonly (string | undefined)[];
	/** The job's template, not yet checked. */
	template: unknown;
	/** The saved template's record and dismissal; none for an inline template. */
	marks: PublishMarks | undefined;
	/**
	 * The job's `missing` override, `false` when it turns the missing phase off. A one-key
	 * re-import's own off doesn't count (Task 12 N4).
	 */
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
 * A job's `publish` and the warning it carries (connectors.md §2.18.5, D43, D50, D72), computed
 * for every job when it is created, whatever made it (the wizard, a schedule, the agent and MCP
 * tools, a re-run, the CLI):
 *
 * - `publish` as asked, else `false` for a draft-by-default source or one in a draft mode;
 *   `undefined` keeps the engine's `true`;
 * - `warning`, the source's guard's text, when the job publishes, unless the template is guarded
 *   (this resource's filter, inserted by the wizard and still unedited, and a `rules.missing`
 *   unpublish that this job runs: an override that turns `missing` off unguards it) or the
 *   warning was dismissed for it. A guard without a filter (a draft mode) is never guarded by the
 *   template: a template with no filter isn't one that carries it. A resource without a guard
 *   never warns.
 */
export async function publishingOf(
	sources: Pick<KvCollection<SourceRow>, "get">,
	job: JobPublishing,
): Promise<{ publish: boolean | undefined; warning: string | undefined }> {
	const id = job.sourceIds.find((s) => s !== undefined);
	const source = id === undefined ? null : await sources.get(id);
	if (publishDefaultOf(source)) return { publish: job.publish, warning: undefined };
	const publish = job.publish ?? false;
	const guard = publishGuardOf(source?.kind, guardKeyOf(source?.kind, source?.config));
	if (!publish || guard === undefined || job.marks?.publishWarningDismissed === true) {
		return { publish, warning: undefined };
	}
	const filter = at(job.template, "source", "filter");
	const inserted =
		guard.filter !== undefined &&
		filter === guard.filter &&
		job.marks?.wizardFilter === guard.filter;
	const unpublishes =
		job.missing !== false && at(job.template, "rules", "missing", "action") === "unpublish";
	return { publish, warning: inserted && unpublishes ? undefined : guard.warning };
}
