import type { Msg, PluralMsg } from "../i18n.js";

/** Messages the admin's screens share: record counts and the five shared states. */
export const M = {
	noChanges: { id: "fluximporter.ui.no-changes", message: "No changes" },
	forbiddenTitle: {
		id: "fluximporter.ui.forbidden-title",
		message: "Only administrators can import.",
	},
	forbiddenText: {
		id: "fluximporter.ui.forbidden-text",
		message: "Ask an administrator of this site for access.",
	},
	failedSafe: { id: "fluximporter.ui.failed-safe", message: "Your imports are not affected." },
	siteImportTitle: {
		id: "fluximporter.ui.site-import-title",
		message: "A site import is running.",
	},
	siteImportText: {
		id: "fluximporter.ui.site-import-text",
		message: "Imports, schedules and the wizard wait until it ends. This page updates by itself.",
	},
} satisfies Record<string, Msg>;

/**
 * Record counts, the same words on Jobs, the run log and the Run step (Copy: "2 created ·
 * 10 updated"). Keys follow the job's counters.
 */
export const COUNTS = {
	created: {
		id: "fluximporter.ui.count-created",
		one: "{count} created",
		other: "{count} created",
	},
	updated: {
		id: "fluximporter.ui.count-updated",
		one: "{count} updated",
		other: "{count} updated",
	},
	unchanged: {
		id: "fluximporter.ui.count-unchanged",
		one: "{count} unchanged",
		other: "{count} unchanged",
	},
	failed: { id: "fluximporter.ui.count-failed", one: "{count} failed", other: "{count} failed" },
	conflict: {
		id: "fluximporter.ui.count-conflict",
		one: "{count} conflict",
		other: "{count} conflicts",
	},
	locked: { id: "fluximporter.ui.count-locked", one: "{count} locked", other: "{count} locked" },
	filtered: {
		id: "fluximporter.ui.count-filtered",
		one: "{count} filtered out",
		other: "{count} filtered out",
	},
	reverted: {
		id: "fluximporter.ui.count-reverted",
		one: "{count} restored",
		other: "{count} restored",
	},
	removed: {
		id: "fluximporter.ui.count-removed",
		one: "{count} deleted",
		other: "{count} deleted",
	},
	/** The missing phase's `removed` count when its action was to unpublish (`removedCounts`). */
	unpublished: {
		id: "fluximporter.ui.count-unpublished",
		one: "{count} unpublished",
		other: "{count} unpublished",
	},
	/** The missing phase's `removed` count when its action is not known (`removedCounts`). */
	removedAny: {
		id: "fluximporter.ui.count-removed-any",
		one: "{count} removed",
		other: "{count} removed",
	},
	kept: { id: "fluximporter.ui.count-kept", one: "{count} kept", other: "{count} kept" },
} satisfies Record<string, PluralMsg>;

export type CountKey = keyof typeof COUNTS;

/**
 * Task 42: the child records' counts, beside the others. The counters are totals over a
 * template's child maps, so one map's are named by it ("4 sessions created") and two maps' are
 * "children", as the WordPress plugin words them.
 */
export const CHILD_COUNTS = {
	created: {
		map: {
			id: "fluximporter.ui.count-map-created",
			one: "{count} created in {map}",
			other: "{count} {map} created",
		},
		any: {
			id: "fluximporter.ui.count-children-created",
			one: "{count} child created",
			other: "{count} children created",
		},
	},
	updated: {
		map: {
			id: "fluximporter.ui.count-map-updated",
			one: "{count} updated in {map}",
			other: "{count} {map} updated",
		},
		any: {
			id: "fluximporter.ui.count-children-updated",
			one: "{count} child updated",
			other: "{count} children updated",
		},
	},
	/** For `ChildCounts.removedAs`, as `removedCounts` words the records' removals. */
	unpublished: {
		map: {
			id: "fluximporter.ui.count-map-unpublished",
			one: "{count} unpublished in {map}",
			other: "{count} {map} unpublished",
		},
		any: {
			id: "fluximporter.ui.count-children-unpublished",
			one: "{count} child unpublished",
			other: "{count} children unpublished",
		},
	},
	deleted: {
		map: {
			id: "fluximporter.ui.count-map-deleted",
			one: "{count} deleted in {map}",
			other: "{count} {map} deleted",
		},
		any: {
			id: "fluximporter.ui.count-children-deleted",
			one: "{count} child deleted",
			other: "{count} children deleted",
		},
	},
	removed: {
		map: {
			id: "fluximporter.ui.count-map-removed",
			one: "{count} removed in {map}",
			other: "{count} {map} removed",
		},
		any: {
			id: "fluximporter.ui.count-children-removed",
			one: "{count} child removed",
			other: "{count} children removed",
		},
	},
} satisfies Record<string, { map: PluralMsg; any: PluralMsg }>;

/**
 * The missing phase's `removed` counter under the word its action takes: "unpublished" for an
 * import whose missing entries were unpublished, "deleted" for Trash, and "removed", true of
 * both, when the action is not known (a run log entry saved before 0.11.0).
 */
export function removedCounts(
	removed: number | undefined,
	action: "trash" | "unpublish" | undefined,
): Partial<Record<"removed" | "unpublished" | "removedAny", number>> {
	if (removed === undefined) return {};
	if (action === "unpublish") return { unpublished: removed };
	return action === "trash" ? { removed } : { removedAny: removed };
}
