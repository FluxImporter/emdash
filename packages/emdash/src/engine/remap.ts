/**
 * The re-map step of template import (template-format.md §6, §8): a template made on another
 * platform names WordPress targets (`post_title`, `meta:price`), `blocks` layouts and taxonomy
 * names EmDash refuses, and may have no `collection` or `locale`. `remapNeeds` says what to ask;
 * `applyRemap` rewrites the body with the answers, `rules.updateFields` included. The step is
 * stateless: the import answers `409 REMAP_REQUIRED` with the needs, and the caller sends the
 * file again with the answers. Child maps (§13) are re-mapped one at a time, as the template is
 * (Task 42): each map's collection, fields and parent link.
 */
import { SLUG_RE, TAXONOMY_NAME_RE } from "./template.js";

type FieldNeed = { key: string; type: string; reason: "remap" | "invalid-name" | "blocks" };

/** What one child map needs re-mapped (§6 "Child maps"). */
export interface ChildRemapNeeds {
	/** The map has no `collection`, or a file another platform wrote names one this site lacks. */
	collection: boolean;
	/** The map's mappings to re-map, under the template's reasons. */
	fields: FieldNeed[];
	/** `parent` isn't a field slug of the map's collection (`meta:_course_id`, `post_parent`). */
	parent: boolean;
}

/** What a template body needs re-mapped before EmDash can save it; `null` when nothing. */
export interface RemapNeeds {
	collection: boolean;
	locale: boolean;
	fields: FieldNeed[];
	/** The keys of `taxonomies` that EmDash's taxonomy name rule refuses (`product-brand`). */
	taxonomies: string[];
	/** The body's `rules.updateFields` as written, or null when it has none. */
	updateFields: string[] | null;
	/** Each child map that needs re-mapping, by name; absent when none does. */
	children?: Record<string, ChildRemapNeeds>;
}

/** The answer for one child map: where its children go, or null to drop the map. */
export interface ChildRemap {
	collection: string;
	/** The children's locale; left out, the map keeps its own (or the template's). */
	locale?: string | undefined;
	/** As the template's `fields`: old key → field slug, null to drop, or a replacement. */
	fields: Record<string, string | null | { to: string; mapping: unknown }>;
	/** The reference field of `collection` that links each child to its parent. */
	parent: string;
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
	/** Each child map's answer by name, or null to drop the map (§6 "Child maps"). */
	children?: Record<string, ChildRemap | null> | undefined;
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
	childFields?: Readonly<Record<string, readonly string[] | null>>,
): RemapNeeds | null {
	if (!isObject(body)) return null;
	const collection = !Object.hasOwn(body, "collection") || collectionFields === null;
	const locale = !Object.hasOwn(body, "locale");
	const fields = fieldNeeds(own(body, "fields"), collection, collectionFields);
	const named = own(body, "taxonomies");
	const taxonomies = Object.keys(isObject(named) ? named : {}).filter(
		(name) => !TAXONOMY_NAME_RE.test(name),
	);
	const children = childNeeds(own(body, "children"), childFields);
	if (
		!collection &&
		!locale &&
		fields.length === 0 &&
		taxonomies.length === 0 &&
		children === undefined
	) {
		return null;
	}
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
		...(children === undefined ? {} : { children }),
	};
}

/**
 * The mappings of `mappings` to ask: every one when the collection is asked (`remap`), a key that
 * isn't a field slug (`invalid-name`), one the collection lacks (`remap`, with `known`), and
 * always a `blocks` mapping.
 */
function fieldNeeds(
	mappings: unknown,
	collection: boolean,
	known: readonly string[] | null | undefined,
): FieldNeed[] {
	const slugs = known ? new Set(known) : null;
	const fields: FieldNeed[] = [];
	for (const [key, mapping] of Object.entries(isObject(mappings) ? mappings : {})) {
		const type = mappingType(mapping);
		const reason =
			type === "blocks"
				? "blocks"
				: collection
					? "remap"
					: !SLUG_RE.test(key)
						? "invalid-name"
						: slugs !== null && !slugs.has(key)
							? "remap"
							: null;
		if (reason !== null) fields.push({ key, type, reason });
	}
	return fields;
}

/**
 * Each child map to ask about (§6 "Child maps"), under the template's rules: its collection when
 * it has none (or, in `childFields`, this site lacks it), its fields, and its parent link when
 * that isn't a field slug the collection has. Undefined when no map needs anything.
 */
function childNeeds(
	children: unknown,
	childFields: Readonly<Record<string, readonly string[] | null>> | undefined,
): Record<string, ChildRemapNeeds> | undefined {
	const out: Record<string, ChildRemapNeeds> = {};
	for (const [name, map] of Object.entries(isObject(children) ? children : {})) {
		if (!isObject(map)) continue;
		const known =
			childFields !== undefined && Object.hasOwn(childFields, name) ? childFields[name] : undefined;
		const collection = !Object.hasOwn(map, "collection") || known === null;
		const fields = fieldNeeds(own(map, "fields"), collection, known);
		const link = own(map, "parent");
		const parent =
			collection ||
			typeof link !== "string" ||
			!SLUG_RE.test(link) ||
			(known != null && !known.includes(link));
		if (collection || parent || fields.length > 0) {
			Object.defineProperty(out, name, {
				value: { collection, fields, parent },
				enumerable: true,
				writable: true,
				configurable: true,
			});
		}
	}
	return Object.keys(out).length === 0 ? undefined : out;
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
		...(needs.children === undefined
			? []
			: [`a destination for the child records ${someOf(Object.keys(needs.children))}`]),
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
	problems.push(...childAnswerProblems(body, remap, needs));
	return problems;
}

/** `answerProblems` for the child maps: as the template's, under `remap.children.<name>`. */
function childAnswerProblems(body: Json, remap: Remap, needs: RemapNeeds | null): string[] {
	const problems: string[] = [];
	const maps = own(body, "children");
	const answers = remap.children ?? {};
	for (const [name, answer] of Object.entries(answers)) {
		const map = isObject(maps) ? own(maps, name) : undefined;
		if (!isObject(map)) {
			problems.push(`remap.children.${name}: the template has no child map "${name}"`);
			continue;
		}
		if (answer === null) continue;
		const mapped = own(map, "fields");
		for (const key of Object.keys(answer.fields)) {
			if (!isObject(mapped) || !Object.hasOwn(mapped, key)) {
				problems.push(`remap.children.${name}.fields.${key}: the child map maps no field "${key}"`);
			}
		}
		for (const field of needs?.children?.[name]?.fields ?? []) {
			if (Object.hasOwn(answer.fields, field.key)) continue;
			const asked =
				field.reason === "blocks" ? "a replacement mapping" : "the collection field it writes to";
			problems.push(
				`remap.children.${name}.fields.${field.key}: answer with ${asked}, or null to drop it`,
			);
		}
	}
	for (const name of Object.keys(needs?.children ?? {})) {
		if (Object.hasOwn(answers, name)) continue;
		problems.push(
			`remap.children.${name}: answer with the collection, fields and parent link of its children, or null to drop it`,
		);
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

/** A `fields` block with its keys renamed, replaced or dropped by `answers`. */
function renamedFields(
	block: string,
	mappings: unknown,
	answers: Record<string, string | null | { to: string; mapping: unknown }>,
): Json {
	return renamed(block, mappings, (key, mapping) => {
		if (!Object.hasOwn(answers, key)) return [key, mapping];
		const answer = answers[key];
		if (answer === null || answer === undefined) return null;
		return typeof answer === "string" ? [answer, mapping] : [answer.to, answer.mapping];
	});
}

/**
 * The child maps with their answers (§6 "Child maps"): an answered map takes its collection,
 * locale (when given), fields and parent link; `null` drops it; an unanswered one is kept. Null
 * when no map is left.
 */
function remappedChildren(maps: unknown, answers: Record<string, ChildRemap | null>): Json | null {
	const out = renamed("children", maps, (name, map) => {
		if (!Object.hasOwn(answers, name)) return [name, map];
		const answer = answers[name];
		if (answer === null || answer === undefined || !isObject(map)) return null;
		return [
			name,
			{
				...map,
				fields: renamedFields(`children.${name}.fields`, own(map, "fields"), answer.fields),
				parent: answer.parent,
				collection: answer.collection,
				...(answer.locale === undefined ? {} : { locale: answer.locale }),
			},
		];
	});
	return Object.keys(out).length === 0 ? null : out;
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
	const fields = renamedFields("fields", own(body, "fields"), fieldAnswers);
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
	if (remap.children !== undefined && Object.hasOwn(body, "children")) {
		const children = remappedChildren(own(body, "children"), remap.children);
		if (children === null) delete out.children;
		else out.children = children;
	}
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
