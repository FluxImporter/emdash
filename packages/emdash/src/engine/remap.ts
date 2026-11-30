/**
 * The re-map step of template import (template-format.md §6, §8): a template made on another
 * platform names WordPress targets (`post_title`, `meta:price`), `blocks` layouts and taxonomy
 * names EmDash refuses, and may have no `collection` or `locale`. `remapNeeds` says what to ask;
 * `applyRemap` rewrites the body with the answers, `rules.updateFields` included. The step is
 * stateless: the import answers `409 REMAP_REQUIRED` with the needs, and the caller sends the
 * file again with the answers.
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

export type RemapErrorCode = "REMAP_UPDATE_FIELDS" | "INVALID_TEMPLATE" | "VALIDATION_ERROR";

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
 *
 * `collectionFields`, for a file made on another platform, is the field slugs of the body's
 * collection on this site, or null when this site has no such collection. Then `collection` is
 * asked when the collection doesn't exist, and every field the collection lacks is listed: a
 * template that went to WordPress and back keeps `collection` but maps `post_title`.
 */
export function remapNeeds(
	body: unknown,
	collectionFields?: readonly string[] | null,
): RemapNeeds | null {
	if (!isObject(body)) return null;
	const collection = !Object.hasOwn(body, "collection") || collectionFields === null;
	const locale = !Object.hasOwn(body, "locale");
	const known = collectionFields ? new Set(collectionFields) : null;
	const fields: RemapNeeds["fields"] = [];
	const mappings = own(body, "fields");
	for (const [key, mapping] of Object.entries(isObject(mappings) ? mappings : {})) {
		const type = mappingType(mapping);
		const reason =
			type === "blocks"
				? "blocks"
				: collection
					? "remap"
					: !SLUG_RE.test(key)
						? "invalid-name"
						: known !== null && !known.has(key)
							? "remap"
							: null;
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

/** `a, b and c`: at most five names, then how many more. */
function someOf(names: readonly string[]): string {
	const shown = names.slice(0, 5);
	const last = names.length > 5 ? `${names.length - 5} more` : shown.pop();
	return shown.length > 0 ? `${shown.join(", ")} and ${last}` : (last ?? "");
}

/** The `REMAP_REQUIRED` message: only what `needs` asks for. */
export function remapMessage(needs: RemapNeeds): string {
	const fieldKeys = needs.fields.filter((f) => f.reason !== "blocks").map((f) => f.key);
	const blocks = needs.fields.filter((f) => f.reason === "blocks").map((f) => f.key);
	const parts = [
		...(needs.collection ? ["a collection"] : []),
		...(needs.locale ? ["a locale"] : []),
		...(fieldKeys.length > 0 ? [`a collection field for ${someOf(fieldKeys)}`] : []),
		...(blocks.length > 0
			? [`another mapping type for the block layout of ${someOf(blocks)}`]
			: []),
		...(needs.taxonomies.length > 0 ? [`an EmDash taxonomy for ${someOf(needs.taxonomies)}`] : []),
	];
	const last = parts.pop();
	return `This template needs ${parts.length > 0 ? `${parts.join(", ")} and ` : ""}${last ?? "re-mapping"}`;
}

/**
 * Answers that don't fit `body`: an answer for a field or taxonomy the body doesn't map, and,
 * with `needs`, a mapping or taxonomy the step asks about and the re-map leaves unanswered.
 */
function answerProblems(body: Json, remap: Remap, needs: RemapNeeds | null): string[] {
	const problems: string[] = [];
	const mapped = own(body, "fields");
	const named = own(body, "taxonomies");
	for (const key of Object.keys(remap.fields)) {
		if (!isObject(mapped) || !Object.hasOwn(mapped, key)) {
			problems.push(`remap.fields.${key}: the template maps no field "${key}"`);
		}
	}
	for (const name of Object.keys(remap.taxonomies ?? {})) {
		if (!isObject(named) || !Object.hasOwn(named, name)) {
			problems.push(`remap.taxonomies.${name}: the template maps no taxonomy "${name}"`);
		}
	}
	for (const field of needs?.fields ?? []) {
		if (Object.hasOwn(remap.fields, field.key)) continue;
		const answer =
			field.reason === "blocks" ? "a replacement mapping" : "the collection field it writes to";
		problems.push(`remap.fields.${field.key}: answer with ${answer}, or null to drop it`);
	}
	for (const name of needs?.taxonomies ?? []) {
		if (Object.hasOwn(remap.taxonomies ?? {}, name)) continue;
		problems.push(`remap.taxonomies.${name}: answer with an EmDash taxonomy, or null to drop it`);
	}
	return problems;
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
 * chooses them, since removing the list would widen updates to every field. An answer for a key
 * the body doesn't map, or, with `needs`, a need left unanswered, is refused `VALIDATION_ERROR`.
 * `body` is unchanged; the result still has to pass the template checks.
 */
export function applyRemap(
	body: Record<string, unknown>,
	remap: Remap,
	needs: RemapNeeds | null = null,
): Record<string, unknown> {
	const problems = answerProblems(body, remap, needs);
	if (problems.length > 0) {
		throw new RemapError(
			"VALIDATION_ERROR",
			`The re-map doesn't fit this template: ${problems.join("; ")}`,
			problems,
		);
	}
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
