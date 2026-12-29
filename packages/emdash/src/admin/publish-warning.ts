/**
 * The publish warning (connectors.md §2.18.5, D43, D50, D72), as the wizard, the schedule form and
 * the source dialog show it. The server's `plugin/publish-guards.ts` holds the same kinds, filters and texts, which
 * the admin can't import at run time.
 */
import type { Msg } from "./i18n.js";
import { M } from "./messages.js";

/** The WordPress connector's source kind (connectors.md §2.18). */
export const WORDPRESS_KIND = "wordpress";

/** The filter the wizard inserts, with `rules.missing` unpublish, as the alternative. */
export const WORDPRESS_PUBLIC_FILTER = "status = 'publish' and protected = false";

/**
 * The source kinds whose jobs draft unless told to publish, as the server's
 * `DRAFT_BY_DEFAULT_KINDS` (D43, D50).
 */
export const DRAFT_BY_DEFAULT_KINDS: readonly string[] = [WORDPRESS_KIND, "shopify", "woocommerce"];

/** The key of a kind's guard that holds for every resource, as the server's `ANY_RESOURCE`. */
const ANY_RESOURCE = "*";

/** The key a source in a draft mode is looked up by, as the server's `DRAFT_MODE` (D72). */
export const DRAFT_MODE = "mode:drafts";

/** The source modes that read unpublished content, by kind, as the server's `DRAFT_MODES`. */
export const DRAFT_MODES: Readonly<Record<string, { key: string; values: readonly unknown[] }>> = {
	sanity: { key: "perspective", values: ["drafts"] },
	strapi: { key: "status", values: ["draft"] },
	ghost: { key: "status", values: ["all"] },
	contentful: { key: "api", values: ["preview"] },
	notion: { key: "archived", values: [true] },
};

/**
 * A resource's guard: the filter the wizard inserts, and the warning's title and text. A draft
 * mode's guard has no filter, so the wizard offers no alternative (D72).
 */
export interface AdminPublishGuard {
	filter?: string | undefined;
	title: Msg;
	warning: Msg;
}

/** The guards by kind and then by resource, as the server's `PUBLISH_GUARDS`. */
export const PUBLISH_GUARDS: Readonly<Record<string, Readonly<Record<string, AdminPublishGuard>>>> =
	{
		[WORDPRESS_KIND]: {
			[ANY_RESOURCE]: {
				filter: WORDPRESS_PUBLIC_FILTER,
				title: M.publishWarningTitle,
				warning: M.publishWarning,
			},
		},
		shopify: {
			products: {
				filter: "status = 'ACTIVE'",
				title: M.publishWarningShopifyProductsTitle,
				warning: M.publishWarningShopifyProducts,
			},
			articles: {
				filter: "isPublished = true",
				title: M.publishWarningShopifyArticlesTitle,
				warning: M.publishWarningShopifyArticles,
			},
			pages: {
				filter: "isPublished = true",
				title: M.publishWarningShopifyPagesTitle,
				warning: M.publishWarningShopifyPages,
			},
		},
		woocommerce: {
			products: {
				filter: "status = 'publish'",
				title: M.publishWarningWooCommerceProductsTitle,
				warning: M.publishWarningWooCommerceProducts,
			},
		},
		sanity: {
			[DRAFT_MODE]: {
				title: M.publishWarningSanityDraftsTitle,
				warning: M.publishWarningSanityDrafts,
			},
		},
		strapi: {
			[DRAFT_MODE]: {
				title: M.publishWarningStrapiDraftsTitle,
				warning: M.publishWarningStrapiDrafts,
			},
		},
		ghost: {
			[DRAFT_MODE]: {
				title: M.publishWarningGhostDraftsTitle,
				warning: M.publishWarningGhostDrafts,
			},
		},
		contentful: {
			[DRAFT_MODE]: {
				title: M.publishWarningContentfulDraftsTitle,
				warning: M.publishWarningContentfulDrafts,
			},
		},
		notion: {
			[DRAFT_MODE]: {
				title: M.publishWarningNotionArchivedTitle,
				warning: M.publishWarningNotionArchived,
			},
		},
	};

/**
 * Whether a source of `kind`, looked up by `key` (`guardKeyOf`), drafts by default, as the
 * server's `draftsByDefault`.
 */
export const draftsByDefault = (kind: string | undefined, key?: string): boolean =>
	(kind !== undefined && DRAFT_BY_DEFAULT_KINDS.includes(kind)) || key === DRAFT_MODE;

/** The resource a source's config reads, as the server's `resourceOf`: else `products`. */
export function resourceOf(config: unknown): string {
	const resource =
		typeof config === "object" && config !== null && Object.hasOwn(config, "resource")
			? (config as { resource: unknown }).resource
			: undefined;
	return typeof resource === "string" ? resource : "products";
}

/** Whether a source of `kind` with `config` reads unpublished content, as the server's. */
export function readsDrafts(kind: string | undefined, config: unknown): boolean {
	const mode =
		kind === undefined || !Object.hasOwn(DRAFT_MODES, kind) ? undefined : DRAFT_MODES[kind];
	if (mode === undefined || typeof config !== "object" || config === null) return false;
	if (!Object.hasOwn(config, mode.key)) return false;
	return mode.values.includes((config as Record<string, unknown>)[mode.key]);
}

/**
 * The key a source's guard is looked up by, as the server's `guardKeyOf`: `DRAFT_MODE` for a
 * source in a draft mode, else its resource.
 */
export function guardKeyOf(kind: string | undefined, config: unknown): string {
	return readsDrafts(kind, config) ? DRAFT_MODE : resourceOf(config);
}

/** The guard of a source of `kind` looked up by `resource`, as the server's `publishGuardOf`. */
export function publishGuardOf(
	kind: string | undefined,
	resource: string | undefined,
): AdminPublishGuard | undefined {
	const byResource = kind === undefined ? undefined : PUBLISH_GUARDS[kind];
	if (byResource === undefined) return undefined;
	const own = resource === undefined ? undefined : byResource[resource];
	return own ?? byResource[ANY_RESOURCE];
}

/** What decides the warning for one job. */
export interface PublishWarningInput {
	/** The source's provider kind; absent for a URL source or a file. */
	kind: string | undefined;
	/** The source's guard key (`guardKeyOf` its kind and config); undefined reads as `products`. */
	resource: string | undefined;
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
 * The guard whose warning shows, if any: a job for a source with a guard publishes, and its
 * template neither carries both that guard's filter as the wizard inserted it (still unedited)
 * and `rules.missing` unpublish, nor has the warning dismissed. A guard without a filter (a draft
 * mode, D72) is never carried: a template with no filter still warns.
 */
export function publishWarningOf(p: PublishWarningInput): AdminPublishGuard | undefined {
	const guard = publishGuardOf(p.kind, p.resource ?? "products");
	if (guard === undefined || !p.publish || p.dismissed) return undefined;
	const inserted =
		guard.filter !== undefined && p.filter === guard.filter && p.wizardFilter === guard.filter;
	return inserted && p.missingAction === "unpublish" ? undefined : guard;
}

/** Whether the warning shows (`publishWarningOf`). */
export function publishWarned(p: PublishWarningInput): boolean {
	return publishWarningOf(p) !== undefined;
}
