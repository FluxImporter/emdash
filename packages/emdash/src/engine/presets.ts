/**
 * Presets (Wave 1 design appendix §2, docs/shared/presets/README.md): shared files of ordinary
 * templates keyed by roles, which Flux Importer Pro supplies and the core checks, chooses a
 * variant of and applies to a collection. Pure: no I/O, no clock.
 */
import { resolvePath } from "../sources/paths.js";
import { SOURCE_KIND } from "../sources/provider.js";
import type { TemplateSource } from "../sources/reader.js";
import { shapeProblems, templateShapeProblems } from "./shape.js";
import {
	CANDIDATE_MIN_HUNDREDTHS,
	eligibleFields,
	nameScore,
	norm,
	type SchemaFieldWithLabel,
	type SuggestField,
} from "./suggest.js";
import {
	COMPATIBLE,
	compileTemplate,
	type MappingType,
	sourceSchema,
	type Template,
	templateSchema,
} from "./template.js";

export interface PresetFile {
	format: "fluximporter.preset";
	formatVersion: 1;
	id: string;
	label: string;
	description: string;
	variants: PresetVariant[];
	roles: Record<string, PresetRole>;
	taxonomies?: Record<string, PresetRole>;
	/**
	 * The source kinds the preset is offered for (Wave 6 §3.1): `"url"`, `"upload"` or a provider
	 * kind, 1 to 16 of them. Absent, it is offered for every source.
	 */
	sources?: string[];
}
export interface PresetVariant {
	id: string;
	label: string;
	requires: string[];
	template: Record<string, unknown>;
}
export interface PresetRole {
	label: string;
	match: string[];
	wordpress?: string;
}

export const PRESET_ID = /^[a-z0-9-]{1,64}$/;
const ROLE_NAME = /^[a-z][a-z0-9_]{0,62}$/;
const WORDPRESS_FIELD =
	/^(post_title|post_content|post_excerpt|post_thumbnail|post_status|meta:.+)$/;
const WORDPRESS_TAXONOMY = /^[a-z0-9_-]{1,32}$/;
/** Template keys a preset variant leaves to the wizard or doesn't take (§2.2). */
const PRESET_LEFT_OUT = ["collection", "locale", "target", "bylines", "translationOf", "publishAt"];

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown, max: number): v is string =>
	typeof v === "string" && v.length >= 1 && v.length <= max;

/** The keys of `value` that `allowed` doesn't name, as problems at `at`. */
function unknownKeys(value: Record<string, unknown>, allowed: readonly string[], at: string) {
	return Object.keys(value)
		.filter((k) => !allowed.includes(k))
		.map((k) => `${at}: unknown key "${k}"`);
}

/** The problems of a role list (`roles` or `taxonomies`); `wordpress` is checked with `target`. */
function roleProblems(roles: unknown, at: string, target: RegExp): string[] {
	if (!isObject(roles) || Object.keys(roles).length === 0) {
		return [`${at}: must be an object with at least one role`];
	}
	const problems: string[] = [];
	for (const [name, role] of Object.entries(roles)) {
		const here = `${at}.${name}`;
		if (!ROLE_NAME.test(name)) problems.push(`${here}: a role name is ${ROLE_NAME}`);
		if (!isObject(role)) {
			problems.push(`${here}: must be an object`);
			continue;
		}
		problems.push(...unknownKeys(role, ["label", "match", "wordpress"], here));
		if (!isText(role.label, 100)) problems.push(`${here}.label: 1 to 100 characters`);
		if (
			!Array.isArray(role.match) ||
			role.match.length < 1 ||
			role.match.length > 12 ||
			!role.match.every((m) => isText(m, 100))
		) {
			problems.push(`${here}.match: 1 to 12 names of 1 to 100 characters`);
		}
		if (
			role.wordpress !== undefined &&
			!(typeof role.wordpress === "string" && target.test(role.wordpress))
		) {
			problems.push(`${here}.wordpress: not a WordPress target (${target})`);
		}
	}
	return problems;
}

/** The most source kinds a preset's `sources` lists (Wave 6 §3.1). */
const SOURCES_MAX = 16;

/** The problems of a preset's `sources`: 1 to 16 items, each `url`, `upload` or a source kind. */
function sourcesProblems(sources: unknown): string[] {
	if (!Array.isArray(sources) || sources.length < 1 || sources.length > SOURCES_MAX) {
		return [`sources: must list 1 to ${SOURCES_MAX} source kinds`];
	}
	// "url" and "upload" match the source kind rule too; the message names them for the reader.
	return sources.flatMap((kind: unknown, i) =>
		typeof kind === "string" && SOURCE_KIND.test(kind)
			? []
			: [`sources[${i}]: ${JSON.stringify(kind)} is not url, upload or a source kind`],
	);
}

/**
 * Whether the wizard offers a preset for a source of `sourceKind` (`"url"`, `"upload"` or a
 * provider's kind): always without `sources`, else when they list it (Wave 6 §3.1). Only a
 * convenience: `presets/apply` doesn't check it.
 */
export function offeredFor(preset: PresetFile, sourceKind: string): boolean {
	return preset.sources === undefined || preset.sources.includes(sourceKind);
}

/**
 * Every problem of a preset file (§2.2), `[]` when it is valid: the file rules, then each
 * variant's template, which must be a valid template once a collection is added, its
 * expressions included. The file name rule (`<id>.json`) is the caller's.
 */
export function presetProblems(raw: unknown): string[] {
	if (!isObject(raw)) return ["the file must hold a JSON object"];
	const preset = raw;
	const problems = unknownKeys(
		preset,
		[
			"format",
			"formatVersion",
			"id",
			"label",
			"description",
			"sources",
			"variants",
			"roles",
			"taxonomies",
		],
		"preset",
	);
	if (preset.format !== "fluximporter.preset") {
		problems.push('format: must be "fluximporter.preset"');
	}
	if (preset.formatVersion !== 1) problems.push("formatVersion: must be 1");
	if (typeof preset.id !== "string" || !PRESET_ID.test(preset.id)) {
		problems.push("id: 1 to 64 characters of a-z, 0-9 and -");
	}
	if (!isText(preset.label, 100)) problems.push("label: 1 to 100 characters");
	if (!isText(preset.description, 300)) problems.push("description: 1 to 300 characters");
	if (preset.sources !== undefined) problems.push(...sourcesProblems(preset.sources));
	problems.push(...roleProblems(preset.roles, "roles", WORDPRESS_FIELD));
	if (preset.taxonomies !== undefined) {
		problems.push(...roleProblems(preset.taxonomies, "taxonomies", WORDPRESS_TAXONOMY));
	}
	const roles = isObject(preset.roles) ? preset.roles : {};
	const taxonomyRoles = isObject(preset.taxonomies) ? preset.taxonomies : {};
	// One name, one role: `unmatched` and the wizard's role hints are keyed by it.
	for (const name of Object.keys(taxonomyRoles)) {
		if (Object.hasOwn(roles, name)) {
			problems.push(`taxonomies.${name}: "${name}" is also a role in roles`);
		}
	}
	if (!Array.isArray(preset.variants) || preset.variants.length < 1 || preset.variants.length > 8) {
		problems.push("variants: 1 to 8 variants");
		return problems;
	}
	const ids = new Set<unknown>();
	for (const [i, variant] of (preset.variants as unknown[]).entries()) {
		const at = `variants[${i}]`;
		if (!isObject(variant)) {
			problems.push(`${at}: must be an object`);
			continue;
		}
		problems.push(...unknownKeys(variant, ["id", "label", "requires", "template"], at));
		if (typeof variant.id !== "string" || !PRESET_ID.test(variant.id)) {
			problems.push(`${at}.id: 1 to 64 characters of a-z, 0-9 and -`);
		} else if (ids.has(variant.id)) {
			problems.push(`${at}.id: "${variant.id}" repeats`);
		}
		ids.add(variant.id);
		if (!isText(variant.label, 100)) problems.push(`${at}.label: 1 to 100 characters`);
		if (
			variant.requires !== undefined &&
			!(Array.isArray(variant.requires) && variant.requires.every((p) => isText(p, 1000)))
		) {
			problems.push(`${at}.requires: a list of paths`);
		}
		const template = variant.template;
		if (!isObject(template)) {
			problems.push(`${at}.template: must be an object`);
			continue;
		}
		for (const key of PRESET_LEFT_OUT) {
			if (Object.hasOwn(template, key)) {
				problems.push(`${at}.template.${key}: a preset leaves it out`);
			}
		}
		// §2.4: a preset imports with upsert and never removes what leaves the feed.
		if (isObject(template.rules)) {
			if (template.rules.mode !== undefined && template.rules.mode !== "upsert") {
				problems.push(`${at}.template.rules.mode: a preset imports with "upsert"`);
			}
			if (template.rules.missing !== undefined) {
				problems.push(`${at}.template.rules.missing: a preset never sets it`);
			}
		}
		for (const name of Object.keys(isObject(template.fields) ? template.fields : {})) {
			if (!Object.hasOwn(roles, name)) {
				problems.push(`${at}.template.fields.${name}: "${name}" is not a role in roles`);
			}
		}
		for (const name of Object.keys(isObject(template.taxonomies) ? template.taxonomies : {})) {
			if (!Object.hasOwn(taxonomyRoles, name)) {
				problems.push(`${at}.template.taxonomies.${name}: "${name}" is not a role in taxonomies`);
			}
		}
		// A valid template once a collection is added: the schema, then every expression.
		const parsed = templateSchema.safeParse({ ...template, collection: "posts", locale: "en" });
		if (!parsed.success) {
			for (const issue of parsed.error.issues) {
				problems.push(`${[`${at}.template`, ...issue.path].join(".")}: ${issue.message}`);
			}
			continue;
		}
		const compiled = compileTemplate(parsed.data);
		if (!compiled.ok) problems.push(...compiled.problems.map((p) => `${at}.template.${p}`));
	}
	return problems;
}

/** A variant's `source` block with its defaults (a valid preset's always parses). */
export function variantSource(variant: PresetVariant): TemplateSource {
	return sourceSchema.parse(variant.template.source ?? {});
}

/** Whether a value read for a `requires` path counts: not missing, null, blank or an empty list. */
function hasValue(value: unknown): boolean {
	if (value === undefined || value === null) return false;
	if (typeof value === "string") return value.trim() !== "";
	if (Array.isArray(value)) return value.some(hasValue);
	return true;
}

/**
 * §2.3: the first variant, in order, that read at least one record and finds a value for each of
 * its `requires` paths in at least one of them; null when none does. `recordsByVariant` holds each
 * variant's first records (at most 20) by variant ID; a variant it lacks read none.
 */
export function chooseVariant(
	preset: PresetFile,
	recordsByVariant: ReadonlyMap<string, readonly unknown[]>,
): PresetVariant | null {
	for (const variant of preset.variants) {
		const records = recordsByVariant.get(variant.id) ?? [];
		if (records.length === 0) continue;
		const { format } = variantSource(variant);
		const found = (variant.requires ?? []).every((path) =>
			records.some((record) => hasValue(resolvePath(record, path, format))),
		);
		if (found) return variant;
	}
	return null;
}

/** A role's best name score against a field or taxonomy, in hundredths (0 when none). */
function roleScore(role: string, def: PresetRole, field: SuggestField): number {
	let best = 0;
	for (const name of [...def.match, role]) {
		const scored = nameScore(norm(name), field);
		if (scored !== null) best = Math.max(best, Math.round(scored.score * 100));
	}
	return best;
}

/**
 * The best-scoring candidate for a role, at least `CANDIDATE_MIN_HUNDREDTHS`; the first in the
 * collection on a tie.
 */
function pick<T extends SuggestField>(
	role: string,
	def: PresetRole,
	candidates: readonly T[],
): T | null {
	let best: T | null = null;
	let bestScore = 0;
	for (const candidate of candidates) {
		const score = roleScore(role, def, candidate);
		if (score < CANDIDATE_MIN_HUNDREDTHS || score <= bestScore) continue;
		best = candidate;
		bestScore = score;
	}
	return best;
}

/**
 * §2.4: the variant applied to a collection. Each role, in `roles` order, takes the free field
 * whose type its mapping can write (`COMPATIBLE`; a `text` mapping also takes a `select` field, as
 * `{ type: "select", ignoreCase: true }`) and whose name scores best against the role's `match`
 * names and its own name; each taxonomy role takes a taxonomy the same way. `key`, `slug`,
 * `publishedAt` and `source` are copied, `rules` is always `{ mode: "upsert" }`. The template is
 * the shape-checked one, defaults filled in, as `templates/create` would store it; one that fails
 * the shape check (no role found a field, so `fields` is empty) is returned as built. `unmatched`
 * lists the roles, then the taxonomy roles, the variant maps that found nothing.
 */
export function applyPreset(
	preset: PresetFile,
	variant: PresetVariant,
	target: {
		collection: string;
		locale: string;
		fields: readonly SchemaFieldWithLabel[];
		taxonomies: readonly { name: string; label: string }[];
	},
): { template: Template; unmatched: string[] } {
	const t = variant.template;
	const roleMappings = (isObject(t.fields) ? t.fields : {}) as Record<
		string,
		Record<string, unknown>
	>;
	const { eligible } = eligibleFields(target.fields);
	const taken = new Set<string>();
	const fields: Record<string, Record<string, unknown>> = {};
	const unmatched: string[] = [];
	for (const [role, def] of Object.entries(preset.roles)) {
		const mapping = roleMappings[role];
		if (mapping === undefined) continue;
		const type = mapping.type as MappingType;
		const writable = (f: SuggestField) =>
			COMPATIBLE[type].includes(f.type) || (type === "text" && f.type === "select");
		const field = pick(
			role,
			def,
			eligible.filter((f) => !taken.has(f.slug) && writable(f)),
		);
		if (field === null) {
			unmatched.push(role);
			continue;
		}
		taken.add(field.slug);
		fields[field.slug] =
			type === "text" && field.type === "select"
				? { ...mapping, type: "select", ignoreCase: true }
				: { ...mapping };
	}
	const taxonomyMappings = (isObject(t.taxonomies) ? t.taxonomies : {}) as Record<
		string,
		Record<string, unknown>
	>;
	const siteTaxonomies = target.taxonomies.map((x) => ({
		slug: x.name,
		label: x.label,
		type: "taxonomy",
		required: false,
	}));
	const takenTaxonomies = new Set<string>();
	const taxonomies: Record<string, Record<string, unknown>> = {};
	for (const [role, def] of Object.entries(preset.taxonomies ?? {})) {
		const mapping = taxonomyMappings[role];
		if (mapping === undefined) continue;
		const found = pick(
			role,
			def,
			siteTaxonomies.filter((x) => !takenTaxonomies.has(x.slug)),
		);
		if (found === null) {
			unmatched.push(role);
			continue;
		}
		takenTaxonomies.add(found.slug);
		taxonomies[found.slug] = { ...mapping };
	}
	const built = {
		version: 1,
		source: t.source,
		collection: target.collection,
		locale: target.locale,
		key: t.key,
		...(t.slug === undefined ? {} : { slug: t.slug }),
		fields,
		...(Object.keys(taxonomies).length === 0 ? {} : { taxonomies }),
		...(t.publishedAt === undefined ? {} : { publishedAt: t.publishedAt }),
		rules: { mode: "upsert" },
	};
	const shape = templateShapeProblems(built);
	const template =
		shape.ok && shapeProblems(shape).length === 0 ? shape.template : (built as Template);
	return { template, unmatched };
}
