/**
 * The re-map step of template import (template-format.md §6, §8): a template made on another
 * platform names WordPress targets (`post_title`, `meta:price`), `blocks` layouts and taxonomy
 * names EmDash refuses, and has no `collection` or `locale`. `remapNeeds` says what to ask;
 * `applyRemap` rewrites the body with the answers, `rules.updateFields` included.
 */
import { SLUG_RE, TAXONOMY_NAME_RE } from "./template.js";

/** What a template body needs re-mapped before EmDash can save it; `null` when nothing. */
export interface RemapNeeds {
	collection: boolean;
	locale: boolean;
	fields: { key: string; type: string; reason: "remap" | "invalid-name" | "blocks" }[];
	/** The keys of `taxonomies` that EmDash's taxonomy name rule refuses (`product-brand`). */
	taxonomies: string[];
	/** The body's `rules.updateFields` as written, or null when it has none. */
	updateFields: string[] | null;
}

/** The answers of the re-map step. */
export interface Remap {
	collection: string;
	locale: string;
	/** Old field key → new field slug, null to drop, or a replacement mapping (for `blocks`). */
	fields: Record<string, string | null | { to: string; mapping: unknown }>;
	/** Old taxonomy name → EmDash taxonomy name, or null to drop. */
	taxonomies?: Record<string, string | null> | undefined;
	/** The fields to update, chosen when the re-map would drop every `rules.updateFields` entry. */
	updateFields?: string[] | undefined;
}

export type RemapErrorCode = "REMAP_UPDATE_FIELDS" | "INVALID_TEMPLATE";

/** A re-map that can't be applied; the import answers it as a 400 with this code. */
export class RemapError extends Error {
	constructor(
		readonly code: RemapErrorCode,
		message: string,
		readonly problems: string[] = [],
	) {
		super(message);
		this.name = "RemapError";
	}
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** An own key of `value`, never an inherited one. */
function own(value: Json, key: string): unknown {
	return Object.hasOwn(value, key) ? value[key] : undefined;
}

/** The `"type"` of a mapping as written, or "" when it has none. */
function mappingType(mapping: unknown): string {
	const type = isObject(mapping) ? own(mapping, "type") : undefined;
	return typeof type === "string" ? type : "";
}

/**
 * What the re-map step asks for `body`, or `null` when it has `collection` and `locale`, every
 * field key is a collection field slug, no mapping is `blocks` and every taxonomy name passes
 * EmDash's rule. Without `collection`, every field is listed (`remap`); a `blocks` mapping is
 * always listed as `blocks`. Anything that isn't an object is left to the template checks.
 */
export function remapNeeds(body: unknown): RemapNeeds | null {
	if (!isObject(body)) return null;
	const collection = !Object.hasOwn(body, "collection");
	const locale = !Object.hasOwn(body, "locale");
	const fields: RemapNeeds["fields"] = [];
	const mappings = own(body, "fields");
	for (const [key, mapping] of Object.entries(isObject(mappings) ? mappings : {})) {
		const type = mappingType(mapping);
		const reason =
			type === "blocks"
				? "blocks"
				: collection
					? "remap"
					: SLUG_RE.test(key)
						? null
						: "invalid-name";
		if (reason !== null) fields.push({ key, type, reason });
	}
	const named = own(body, "taxonomies");
	const taxonomies = Object.keys(isObject(named) ? named : {}).filter(
		(name) => !TAXONOMY_NAME_RE.test(name),
	);
	if (!collection && !locale && fields.length === 0 && taxonomies.length === 0) return null;
	const rules = own(body, "rules");
	const updateFields = isObject(rules) ? own(rules, "updateFields") : undefined;
	return {
		collection,
		locale,
		fields,
		taxonomies,
		updateFields:
			Array.isArray(updateFields) && updateFields.every((f) => typeof f === "string")
				? updateFields
				: null,
	};
}

/**
 * The entries of `map` under their new keys, in their order: `rename` gives each key's new key
 * and value, or null to drop it. Two entries under one new key are refused.
 */
function renamed(
	block: string,
	map: unknown,
	rename: (key: string, value: unknown) => [string, unknown] | null,
): Json {
	const out: Json = {};
	const from = new Map<string, string>();
	for (const [key, value] of Object.entries(isObject(map) ? map : {})) {
		const entry = rename(key, value);
		if (entry === null) continue;
		const [to, next] = entry;
		const first = from.get(to);
		if (first !== undefined) {
			const problem = `${block}.${to}: the re-map maps "${first}" and "${key}" here`;
			throw new RemapError("INVALID_TEMPLATE", "The template is invalid", [problem]);
		}
		from.set(to, key);
		// Defined, not assigned, so a "__proto__" key stays an own key.
		Object.defineProperty(out, to, {
			value: next,
			enumerable: true,
			writable: true,
			configurable: true,
		});
	}
	return out;
}

/**
 * `body` with the re-map's answers (template-format.md §6): `collection` and `locale` set, each
 * field and taxonomy renamed, replaced or dropped, and `rules.updateFields` rewritten to match.
 * `slug`, `bylines` and the entries of taxonomies the re-map doesn't name carry over. A rewrite
 * that leaves no `updateFields` entry is refused (`REMAP_UPDATE_FIELDS`) unless the re-map
 * chooses them, since removing the list would widen updates to every field. `body` is unchanged;
 * the result still has to pass the template checks.
 */
export function applyRemap(body: Record<string, unknown>, remap: Remap): Record<string, unknown> {
	const fieldAnswers = remap.fields;
	const fields = renamed("fields", own(body, "fields"), (key, mapping) => {
		if (!Object.hasOwn(fieldAnswers, key)) return [key, mapping];
		const answer = fieldAnswers[key];
		if (answer === null || answer === undefined) return null;
		return typeof answer === "string" ? [answer, mapping] : [answer.to, answer.mapping];
	});
	const taxonomyAnswers = remap.taxonomies ?? {};
	const newName = (name: string): string | null =>
		Object.hasOwn(taxonomyAnswers, name) ? (taxonomyAnswers[name] ?? null) : name;
	const taxonomies = Object.hasOwn(body, "taxonomies")
		? renamed("taxonomies", own(body, "taxonomies"), (name, mapping) => {
				const to = newName(name);
				return to === null ? null : [to, mapping];
			})
		: undefined;

	const out: Json = {
		...body,
		collection: remap.collection,
		locale: remap.locale,
		fields,
		...(taxonomies === undefined ? {} : { taxonomies }),
	};
	const rules = own(body, "rules");
	const listed = isObject(rules) ? own(rules, "updateFields") : undefined;
	if (remap.updateFields !== undefined) {
		out.rules = { ...(isObject(rules) ? rules : {}), updateFields: remap.updateFields };
	} else if (isObject(rules) && Array.isArray(listed)) {
		const updateFields = listed.flatMap((entry): unknown[] => {
			if (typeof entry !== "string") return [entry];
			if (entry.startsWith("taxonomies.")) {
				const to = newName(entry.slice("taxonomies.".length));
				return to === null ? [] : [`taxonomies.${to}`];
			}
			if (!Object.hasOwn(fieldAnswers, entry)) return [entry];
			const answer = fieldAnswers[entry];
			if (answer === null || answer === undefined) return [];
			return [typeof answer === "string" ? answer : answer.to];
		});
		if (listed.length > 0 && updateFields.length === 0) {
			throw new RemapError(
				"REMAP_UPDATE_FIELDS",
				"Choose which fields to update: every entry of rules.updateFields was dropped",
			);
		}
		out.rules = { ...rules, updateFields };
	}
	return out;
}
