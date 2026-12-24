/**
 * The publish warning (connectors.md §2.18.5, D43, D50), as the wizard and the schedule form
 * show it. The server's `plugin/publish-guards.ts` holds the same kinds, filters and texts, which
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

/** A resource's guard: the filter the wizard inserts, and the warning's title and text. */
export interface AdminPublishGuard {
	filter: string;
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
	};

/** Whether a source of `kind` drafts by default. */
export const draftsByDefault = (kind: string | undefined): boolean =>
	kind !== undefined && DRAFT_BY_DEFAULT_KINDS.includes(kind);

/** The resource a source's config reads, as the server's `resourceOf`: else `products`. */
export function resourceOf(config: unknown): string {
	const resource =
		typeof config === "object" && config !== null && Object.hasOwn(config, "resource")
			? (config as { resource: unknown }).resource
			: undefined;
	return typeof resource === "string" ? resource : "products";
}

/** The guard of a source of `kind` reading `resource`, as the server's `publishGuardOf`. */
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
	/** The source's resource (`resourceOf` its config); undefined reads as `products`. */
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
 * and `rules.missing` unpublish, nor has the warning dismissed.
 */
export function publishWarningOf(p: PublishWarningInput): AdminPublishGuard | undefined {
	const guard = publishGuardOf(p.kind, p.resource ?? "products");
	if (guard === undefined || !p.publish || p.dismissed) return undefined;
	const inserted = p.filter === guard.filter && p.wizardFilter === guard.filter;
	return inserted && p.missingAction === "unpublish" ? undefined : guard;
}

/** Whether the warning shows (`publishWarningOf`). */
export function publishWarned(p: PublishWarningInput): boolean {
	return publishWarningOf(p) !== undefined;
}
