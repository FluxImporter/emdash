import type { Job } from "../../engine/types.js";
import type { ChildCounts } from "../../plugin/summaries.js";
import type { PluralMsg, Values } from "../i18n.js";
import { CHILD_COUNTS } from "./messages.js";

/**
 * The child records' counts of a job whose template has child maps (Task 42), as
 * `childCountsOf` and `childRemovedAs` (plugin `summaries.ts`) give the Jobs rows and the run
 * log. Copied, not imported: the admin module imports no server module (plan Ruling 8).
 */
export function childCountsOfJob(job: Job): ChildCounts | undefined {
	const maps = job.template.children;
	if (maps === undefined || job.kind === "rollback") return undefined;
	const actions = new Set(
		Object.values(maps)
			.map((m) => m.missing)
			.filter((a) => a === "trash" || a === "unpublish"),
	);
	const [action] = [...actions];
	const removedAs =
		actions.size !== 1 ||
		(action === "trash" && job.template.rules?.missing?.action === "unpublish")
			? undefined
			: action;
	return {
		maps: Object.keys(maps),
		created: job.counters.childrenCreated ?? 0,
		updated: job.counters.childrenUpdated ?? 0,
		removed: job.counters.childrenRemoved ?? 0,
		...(removedAs === undefined ? {} : { removedAs }),
	};
}

export type ChildKind = "created" | "updated" | "removed";

/**
 * The message of `kind`'s child count: one map's by its name ("4 sessions created"), two maps'
 * as "children", as their counters are totals. A removal takes its action's word ("deleted",
 * "unpublished") when every removal takes it (`removedAs`), as the records' counts do.
 */
export function childCountMsg(
	counts: Pick<ChildCounts, "maps" | "removedAs">,
	kind: ChildKind,
): { plural: PluralMsg; values?: Values } {
	const word =
		kind !== "removed"
			? kind
			: counts.removedAs === "trash"
				? "deleted"
				: counts.removedAs === "unpublish"
					? "unpublished"
					: kind;
	const [map] = counts.maps;
	return counts.maps.length === 1 && map !== undefined
		? { plural: CHILD_COUNTS[word].map, values: { map } }
		: { plural: CHILD_COUNTS[word].any };
}
