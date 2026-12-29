import type { Msg } from "./i18n.js";

/**
 * The admin's shared messages: the page title, the one "Try again" every retry uses, and what a
 * link that opens in a new tab tells screen readers.
 */
export const M = {
	pageTitle: { id: "fluximporter.shell.page-title", message: "New import" },
	tryAgain: { id: "fluximporter.common.try-again", message: "Try again" },
	newTab: { id: "fluximporter.common.new-tab", message: "(opens in a new tab)" },
	/** Whenever a job for a WordPress source publishes (connectors.md §2.18.5, D43), verbatim. */
	publishWarning: {
		id: "fluximporter.common.publish-warning",
		message:
			"This job publishes WordPress posts. Posts that are private, protected or drafts at the source, now or later, can be published here. Use the wizard's filter and unpublish rule, or keep publish off (on WordPress, map the status to draft).",
	},
	publishWarningTitle: {
		id: "fluximporter.common.publish-warning-title",
		message: "Private posts can be published",
	},
	/** The store kinds' warnings (connectors.md §2.18.5, D50), verbatim, each with its title. */
	publishWarningShopifyProducts: {
		id: "fluximporter.common.publish-warning-shopify-products",
		message:
			"This job publishes Shopify products. Products that aren't active at the source, now or later, can be published here. Use the wizard's filter and unpublish rule, or keep publish off (on WordPress, map the status to draft).",
	},
	publishWarningShopifyProductsTitle: {
		id: "fluximporter.common.publish-warning-shopify-products-title",
		message: "Inactive products can be published",
	},
	publishWarningShopifyArticles: {
		id: "fluximporter.common.publish-warning-shopify-articles",
		message:
			"This job publishes Shopify articles. Articles that are hidden at the source, now or later, can be published here. Use the wizard's filter and unpublish rule, or keep publish off (on WordPress, map the status to draft).",
	},
	publishWarningShopifyArticlesTitle: {
		id: "fluximporter.common.publish-warning-shopify-articles-title",
		message: "Hidden articles can be published",
	},
	publishWarningShopifyPages: {
		id: "fluximporter.common.publish-warning-shopify-pages",
		message:
			"This job publishes Shopify pages. Pages that are hidden at the source, now or later, can be published here. Use the wizard's filter and unpublish rule, or keep publish off (on WordPress, map the status to draft).",
	},
	publishWarningShopifyPagesTitle: {
		id: "fluximporter.common.publish-warning-shopify-pages-title",
		message: "Hidden pages can be published",
	},
	publishWarningWooCommerceProducts: {
		id: "fluximporter.common.publish-warning-woocommerce-products",
		message:
			"This job publishes WooCommerce products. Products that are private, drafts or pending at the source, now or later, can be published here. Use the wizard's filter and unpublish rule, or keep publish off (on WordPress, map the status to draft).",
	},
	publishWarningWooCommerceProductsTitle: {
		id: "fluximporter.common.publish-warning-woocommerce-products-title",
		message: "Unpublished products can be published",
	},
	/**
	 * The draft modes' warnings (connectors.md §2.18.5, D72), verbatim, each with its title. They
	 * name no filter: these sources have none to insert.
	 */
	publishWarningSanityDrafts: {
		id: "fluximporter.common.publish-warning-sanity-drafts",
		message:
			"This job publishes Sanity documents read with drafts. Drafts and unpublished changes at the source can be published here. Keep publish off, or read published documents only.",
	},
	publishWarningSanityDraftsTitle: {
		id: "fluximporter.common.publish-warning-sanity-drafts-title",
		message: "Drafts can be published",
	},
	publishWarningStrapiDrafts: {
		id: "fluximporter.common.publish-warning-strapi-drafts",
		message:
			"This job publishes Strapi entries read as drafts. Drafts and unpublished changes at the source can be published here. Keep publish off, or read published entries only.",
	},
	publishWarningStrapiDraftsTitle: {
		id: "fluximporter.common.publish-warning-strapi-drafts-title",
		message: "Drafts can be published",
	},
	publishWarningGhostDrafts: {
		id: "fluximporter.common.publish-warning-ghost-drafts",
		message:
			"This job publishes Ghost posts read with drafts and scheduled posts. Drafts and scheduled posts at the source can be published here. Keep publish off, or read published posts only.",
	},
	publishWarningGhostDraftsTitle: {
		id: "fluximporter.common.publish-warning-ghost-drafts-title",
		message: "Drafts and scheduled posts can be published",
	},
	publishWarningContentfulDrafts: {
		id: "fluximporter.common.publish-warning-contentful-drafts",
		message:
			"This job publishes Contentful entries read through the Preview API. Drafts and unpublished changes at the source can be published here. Keep publish off, or read entries through the Delivery API.",
	},
	publishWarningContentfulDraftsTitle: {
		id: "fluximporter.common.publish-warning-contentful-drafts-title",
		message: "Drafts can be published",
	},
	publishWarningNotionArchived: {
		id: "fluximporter.common.publish-warning-notion-archived",
		message:
			"This job publishes Notion pages read with archived pages. Archived pages at the source can be published here. Keep publish off, or leave archived pages out.",
	},
	publishWarningNotionArchivedTitle: {
		id: "fluximporter.common.publish-warning-notion-archived-title",
		message: "Archived pages can be published",
	},
	publishWarningDismiss: {
		id: "fluximporter.common.publish-warning-dismiss",
		message: "Dismiss the warning for this template",
	},
	/** The wizard's alternative to keeping publish off (§2.18.5). */
	publishWarningAlternative: {
		id: "fluximporter.common.publish-warning-alternative",
		message: "Use the filter and unpublish rule",
	},
} satisfies Record<string, Msg>;
