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
