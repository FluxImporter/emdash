import type { SourceFormat } from "../../../sources/reader.js";
import type { SampleColumn, SchemaField } from "../../types.js";
import { resolvePath } from "../sample.js";
import type { ChildDraft, RowMapping, ValueSource } from "../state.js";
import { compatibleTypes } from "./detail/DetailPanel.js";

/**
 * Map's Child records section (template-format.md §13, Task 42): the pure helpers that read the
 * sample's lists of objects, propose a child map for one and fill it once its collection is known.
 * The WordPress plugin's `children.js` makes the same proposals with WordPress targets.
 */

/** The most child maps a template has (§13). */
export const MAX_CHILD_MAPS = 2;

/** The engine's `SOURCE_ID_FIELD`: never a target. */
const SOURCE_ID_FIELD = "flux_source_id";

/** A column read as the child's own key when the sample has one of these names. */
const KEY_NAMES = ["id", "key", "code", "sku", "ref"];

/** A name JSONata reads as a path without quoting. */
const PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * The mapping types the section sets with no settings of their own: a field whose type takes one
 * of these first can be written from a column. Reference, Portable Text and media fields need
 * settings the section doesn't ask for; a loaded template's such mapping is kept as it is.
 */
const PLAIN_TYPES: ReadonlySet<string> = new Set([
	"text",
	"number",
	"date",
	"boolean",
	"select",
	"multiSelect",
	"json",
]);

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

/** The child items a record's value gives: a list's objects, or one object (§13.1). */
function itemsOf(value: unknown): Record<string, unknown>[] {
	if (Array.isArray(value)) return value.filter(isObject);
	return isObject(value) ? [value] : [];
}

/**
 * The sample's keys that hold a list of objects, the arrays a child map can read, in the sample's
 * order. A key read with `expr` (a quoted JSON path) is left out: a map's `from` can't name it.
 */
export function arrayPaths(columns: readonly SampleColumn[]): string[] {
	return columns
		.filter((c) => c.expr !== true)
		.filter((c) => c.values.some((v) => Array.isArray(v) && v.some(isObject)))
		.map((c) => c.key);
}

/**
 * The columns of the children at `path`: each key path their items have, as the sample offers a
 * record's (nested objects walked, lists and scalars as values), with each item's value. A JSON
 * key holding a dot or a backtick is left out, as a child's `from` can't name it.
 */
export function childColumns(
	columns: readonly SampleColumn[],
	path: string,
	format: SourceFormat,
): SampleColumn[] {
	const items = (columns.find((c) => c.key === path)?.values ?? []).flatMap(itemsOf);
	const sep = format === "xml" ? "/" : ".";
	const found: string[] = [];
	const walk = (obj: Record<string, unknown>, prefix: string, depth: number) => {
		for (const [key, value] of Object.entries(obj)) {
			if (key === "#text" || (format !== "xml" && (key.includes(".") || key.includes("`")))) {
				continue;
			}
			const at = prefix === "" ? key : `${prefix}${sep}${key}`;
			if (isObject(value) && depth < 8) walk(value, at, depth + 1);
			else if (!found.includes(at)) found.push(at);
		}
	};
	for (const item of items) walk(item, "", 0);
	return found.map((key) => ({ key, values: items.map((item) => resolvePath(item, key, format)) }));
}

/**
 * A child map's name made of its path: its last part, in the form a map name takes
 * (`^[a-z][a-z0-9_]{0,62}$`), and not one the template already has.
 */
export function mapName(path: string, taken: readonly string[]): string {
	const last = path.split(/[./]/).pop() ?? "";
	let name = last
		.toLowerCase()
		.replace(/[^a-z0-9_]+/g, "_")
		.replace(/^[^a-z]+/, "")
		.slice(0, 60);
	if (name === "") name = "children";
	let candidate = name;
	for (let n = 2; taken.includes(candidate); n++) candidate = `${name}_${n}`;
	return candidate;
}

/**
 * The key proposed for a child (§13.1): its own key column joined to its parent's key, as
 * `$parent.id & '-' & id`, so the same child key under two parents stays two children. Without
 * names JSONata reads plainly, the own column alone; without columns, `id`.
 */
export function proposedKey(parentKey: unknown, columns: readonly string[]): ValueSource {
	const own = columns.find((c) => KEY_NAMES.includes(c.toLowerCase())) ?? columns[0] ?? "id";
	const from = isObject(parentKey) ? parentKey.from : undefined;
	if (typeof from === "string" && PLAIN_NAME.test(from) && PLAIN_NAME.test(own)) {
		return { expr: `$parent.${from} & '-' & ${own}` };
	}
	return { from: own };
}

/**
 * A new child map for the list at `path`: its collection and parent link still to choose. Its
 * slug reads what its key reads, so each child has one: a collection with pages publishes no
 * entry without a slug.
 */
export function newChildMap(
	path: string,
	parentKey: unknown,
	columns: readonly SampleColumn[],
	format: SourceFormat,
): ChildDraft {
	const keys = childColumns(columns, path, format).map((c) => c.key);
	const key = proposedKey(parentKey, keys);
	return { from: path, collection: "", key, slug: { ...key }, fields: {}, parent: "" };
}

/** The reference fields of a child collection that can link a child to `parentCollection`. */
export function parentFields(
	fields: readonly SchemaField[],
	parentCollection: string,
): SchemaField[] {
	return fields.filter(
		(f) =>
			f.type === "reference" &&
			f.reference?.bound === true &&
			f.reference.target === parentCollection,
	);
}

/** The mapping type a column writes into `field` with, or null when the section can't set one. */
export function plainType(field: SchemaField): string | null {
	if (field.unsupported || field.slug === SOURCE_ID_FIELD) return null;
	const type = compatibleTypes(field.type)[0];
	return type !== undefined && PLAIN_TYPES.has(type) ? type : null;
}

/**
 * The fields a child's column can write: the collection's fields a plain mapping writes, without
 * the parent link (§13.2: `fields` can't also map it).
 */
export function writableFields(fields: readonly SchemaField[], parent: string): SchemaField[] {
	return fields.filter((f) => f.slug !== parent && plainType(f) !== null);
}

/**
 * A map once its collection's fields are known: the first field linking to the parent's
 * collection as the parent link, and each column named as a field (slug or label, in any case)
 * mapped into it.
 */
export function filledChildMap(
	map: ChildDraft,
	fields: readonly SchemaField[],
	parentCollection: string,
	columns: readonly SampleColumn[],
): ChildDraft {
	const parent = parentFields(fields, parentCollection)[0]?.slug ?? "";
	const mapped: Record<string, RowMapping> = {};
	for (const column of columns) {
		const name = column.key.toLowerCase();
		const field = writableFields(fields, parent).find(
			(f) =>
				!Object.hasOwn(mapped, f.slug) &&
				(f.slug.toLowerCase() === name || f.label.toLowerCase() === name),
		);
		const type = field === undefined ? null : plainType(field);
		if (field !== undefined && type !== null) mapped[field.slug] = { type, from: column.key };
	}
	return { ...map, parent, fields: mapped };
}
