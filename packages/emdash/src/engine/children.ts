/**
 * Child records (template-format.md §13, Task 41): reading a parent record's children, the child
 * view of a job that writes them, and the helpers the batch, the missing phase and the rollback
 * share. The design: docs/superpowers/specs/2026-12-22-child-records-design.md.
 */
import { resolvePath } from "../sources/paths.js";
import type { ResolvedItem } from "./links.js";
import {
	type ChildMap,
	type CompiledChildMap,
	type CompiledTemplate,
	childLocaleOf,
	MAX_CHILD_MAPS,
	recordKeyOf,
	type Template,
} from "./template.js";
import {
	type Job,
	MAX_CHILDREN,
	MAX_KEY_LENGTH,
	type MissingAction,
	type RecordError,
	type RecordRow,
} from "./types.js";

export { MAX_CHILD_MAPS };

/** One map's children of a parent record: its items, or null when the record says nothing. */
export type ChildList = { map: CompiledChildMap; items: object[] | null };

/** One child of a parent record, in the order its children are written (§13.3). */
export type ChildItem = { map: CompiledChildMap; index: number; item: object };

export type ChildrenRead =
	| { ok: true; lists: ChildList[]; items: ChildItem[] }
	| { ok: false; error: RecordError };

/** How `invalid_children` names a value's kind (§13.1). */
function kindOf(value: unknown): string {
	if (value === null) return "null";
	if (Array.isArray(value)) return "a list";
	if (typeof value === "string") return "text";
	if (typeof value === "number") return "a number";
	if (typeof value === "boolean") return "a boolean";
	return typeof value;
}

const isObject = (v: unknown): v is object =>
	typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The children of a parent record, each map's `from` or `expr` read from the record (§13.1): a
 * list gives its items, an object one child, `null` and `[]` none, and a missing path or an
 * expression that gives nothing null (the record says nothing). Anything else, or a list with an
 * item that isn't an object, is `invalid_children`; more than `MAX_CHILDREN` across the maps is
 * `too_many_children`; a failed expression is `expr_error` or `expr_limit` at `children.<map>`.
 * Pure: it reads no storage, so a resumed or retried parent reads the same children.
 */
export async function readChildren(c: CompiledTemplate, record: unknown): Promise<ChildrenRead> {
	const lists: ChildList[] = [];
	const items: ChildItem[] = [];
	for (const map of c.children) {
		let raw: unknown;
		if (map.expr === null) {
			raw = resolvePath(record, map.map.from ?? "", c.template.source.format);
		} else {
			const result = await map.expr.evaluate(record, { parent: record });
			if (!result.ok) {
				const code = result.limit ? "expr_limit" : "expr_error";
				return {
					ok: false,
					error: { field: `children.${map.name}`, code, message: result.message },
				};
			}
			raw = result.value;
		}
		let found: object[] | null;
		if (raw === undefined) found = null;
		else if (raw === null) found = [];
		else if (Array.isArray(raw)) {
			const bad = raw.findIndex((item) => !isObject(item));
			if (bad !== -1) {
				return invalid(
					map.name,
					`Child ${bad} of "${map.name}" is ${kindOf(raw[bad])}, not an object`,
				);
			}
			found = raw as object[];
		} else if (isObject(raw)) found = [raw];
		else
			return invalid(
				map.name,
				`Children "${map.name}" must be a list of objects, not ${kindOf(raw)}`,
			);
		lists.push({ map, items: found });
		for (const item of found ?? []) items.push({ map, index: items.length, item });
	}
	if (items.length > MAX_CHILDREN) {
		return {
			ok: false,
			error: {
				code: "too_many_children",
				message: `The record has ${items.length} children; the limit is ${MAX_CHILDREN.toLocaleString("en-US")}`,
			},
		};
	}
	return { ok: true, lists, items };
}

function invalid(name: string, message: string): ChildrenRead {
	return { ok: false, error: { field: `children.${name}`, code: "invalid_children", message } };
}

/**
 * Each map a parent read (§13.4 "Which parents"): `read`, or `keyless` when one of its children
 * has no readable key. A map whose array said nothing is left out.
 */
export async function mapsRead(
	lists: readonly ChildList[],
	record: unknown,
): Promise<Record<string, "read" | "keyless">> {
	const maps: Record<string, "read" | "keyless"> = {};
	for (const { map, items } of lists) {
		if (items === null) continue;
		maps[map.name] = "read";
		for (const item of items) {
			const key = await recordKeyOf(map.compiled, item, { parent: record });
			if (key === null || key.length > MAX_KEY_LENGTH) {
				maps[map.name] = "keyless";
				break;
			}
		}
	}
	return maps;
}

/**
 * The job as a child map writes it: the map's write template, its collection's field snapshot
 * and source-ID field, and none of the template's taxonomies, shared fields or missing phase.
 * Every other property, counters and warnings included, reads and writes the job itself.
 */
export function childView(job: Job, map: { name: string; template: Template }): Job {
	const snapshot = job.children?.[map.name];
	const overrides: Partial<Record<keyof Job, unknown>> = {
		template: map.template,
		targetFields: snapshot?.targetFields ?? {},
		sourceIdField: snapshot?.sourceIdField ?? false,
		taxonomies: undefined,
		sharedRequired: undefined,
		missingLimit: undefined,
		revisions: undefined,
		scheduling: undefined,
	};
	return new Proxy(job, {
		get: (target, property, receiver) =>
			Object.hasOwn(overrides, property)
				? overrides[property as keyof Job]
				: Reflect.get(target, property, receiver),
	});
}

/** The `LinkRow.parent` of a child the map wrote under the parent entry (§13.4). */
export function parentRef(t: Template, name: string, map: ChildMap, parentEntryId: string): string {
	return `${map.collection}:${childLocaleOf(t, map)}:${name}:${parentEntryId}`;
}

/** The parent link's resolved item: the parent entry, or a dry run's planned one without an ID. */
export function parentItem(parent: {
	entryId: string | null;
	group: string | null;
	key: string;
}): ResolvedItem {
	return parent.entryId === null
		? { group: null, value: "", text: parent.key }
		: { group: parent.group ?? parent.entryId, value: parent.entryId, text: parent.entryId };
}

const STRENGTH = { leave: 0, unpublish: 1, trash: 2 } as const;

/**
 * The cascade's action (§13.4 "With its parent"): the milder of the parent's and the map's, in
 * the order leave < unpublish < trash; null for leave.
 */
export function milder(
	parent: MissingAction,
	map: "leave" | "unpublish" | "trash" | undefined,
): MissingAction | null {
	const own = map ?? "leave";
	const action = STRENGTH[own] < STRENGTH[parent] ? own : parent;
	return action === "leave" ? null : action;
}

/** A child's index among its parent's children, from its row's seq (`childSeq`). */
export function childIndexOf(row: Pick<RecordRow, "seq" | "parentSeq">): number {
	return Math.round((row.seq - (row.parentSeq ?? 0)) * 1024) - 1;
}

/** The maps whose children leave with `trash` or `unpublish` (§13.4), in the template's order. */
export function removingMaps(t: Template): [string, ChildMap][] {
	return Object.entries(t.children ?? {}).filter(
		([, m]) => m.missing === "trash" || m.missing === "unpublish",
	);
}

/** Whether a row is a child's (`childMap`) row the first pass or a retry wrote (`parentSeq`). */
export function isChildRow(row: Pick<RecordRow, "childMap">): boolean {
	return row.childMap !== undefined;
}

/** The message of `child_key_repeated` (§13.1). */
export const childKeyRepeated = (key: string): RecordError => ({
	field: "key",
	code: "child_key_repeated",
	message: `Another child in this import has the key "${key}"; make child keys unique, for example with $parent`,
});

/** The warning `child_moved` (§13.1). */
export const childMoved = (from: string, to: string): RecordError => ({
	code: "child_moved",
	message: `Moved from parent ${from} to ${to}`,
});

/** The job warning of a parent whose map had a keyless child (§13.4). */
export const KEYLESS_CHILD_WARNING =
	"Children of some records were left as they are because a child had no key";

/** The job warning of a map no parent listed (§13.4 "An empty map"). */
export const emptyMapWarning = (name: string) =>
	`No record listed any ${name}, so none were removed`;
