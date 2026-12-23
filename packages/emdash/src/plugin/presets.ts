/**
 * The preset routes' steps (Wave 1 design appendix §2.3-§2.6): the presets an extension supplies,
 * checked once; `presets/list`; and `presets/apply`, which asks the extension's licence check
 * first, tries each variant on the staged file's first records and, given a collection, applies
 * the chosen one. Dormant without an extension: both routes answer `404 NO_PRESETS`.
 */
import type { SuggestCollection } from "../emdash/schema.js";
import type { TaxonomyDef } from "../engine/ports.js";
import {
	applyPreset,
	chooseVariant,
	offeredFor,
	type PresetFile,
	presetProblems,
	variantSource,
} from "../engine/presets.js";
import type { Template } from "../engine/template.js";
import type { CsvSample } from "../sources/csv.js";
import type { FluxImporterExtensions, ProviderContext } from "../sources/provider.js";
import type { TemplateSource, ValueSample } from "../sources/reader.js";
import { ServiceError } from "./service.js";
import { providerErrorOf } from "./sources.js";

/** The presets `createPlugin` was given, each one valid, and the extension's check. */
export interface Presets {
	files: readonly PresetFile[];
	require(context: ProviderContext): Promise<void>;
}

/**
 * The extension's presets, checked once (`presetProblems`): an invalid file, or a second one with
 * an `id` already taken, is left out and `warn`ed about rather than failing the plugin (§2.2: a
 * bug in the extension). Null without the extension. Throws when `require` is not a function.
 */
export function loadPresets(
	extension: FluxImporterExtensions["presets"],
	warn: (message: string) => void = console.warn,
): Presets | null {
	if (extension === undefined) return null;
	if (typeof extension.require !== "function") {
		throw new Error("fluximporter: extensions.presets needs a require function");
	}
	const files: PresetFile[] = [];
	for (const [i, file] of extension.files.entries()) {
		const problems = presetProblems(file);
		const id = (file as { id?: unknown } | null)?.id;
		if (problems.length === 0 && files.some((p) => p.id === id)) {
			problems.push(`id: another preset has the id "${String(id)}"`);
		}
		if (problems.length > 0) {
			const name = typeof id === "string" ? ` (${JSON.stringify(id)})` : "";
			warn(`fluximporter: preset ${i + 1}${name} is left out: ${problems.join("; ")}`);
			continue;
		}
		files.push(file as PresetFile);
	}
	return { files, require: extension.require };
}

/** The presets of the plugin a route context belongs to, as `createPlugin` binds them. */
const bound = new WeakMap<object, Presets | null>();

/** Binds the plugin's presets to a route context; returns `ctx`. */
export function bindPresets<C extends object>(ctx: C, presets: Presets | null): C {
	bound.set(ctx, presets);
	return ctx;
}

export function boundPresetsOf(ctx: object): Presets | null {
	return bound.get(ctx) ?? null;
}

/** The presets, or `404 NO_PRESETS` when the extension supplies none (§2.5). */
export function available(presets: Presets | null): Presets {
	if (presets === null || presets.files.length === 0) {
		throw new ServiceError("NO_PRESETS", "No presets are available on this site", 404);
	}
	return presets;
}

/**
 * `presets/list`: each preset's id, label and description, in the extension's order. With
 * `sourceKind`, only the presets offered for that kind (`offeredFor`, Wave 6 §3.1).
 */
export function listPresets(
	presets: Presets | null,
	sourceKind?: string,
): {
	presets: { id: string; label: string; description: string }[];
} {
	return {
		presets: available(presets)
			.files.filter((p) => sourceKind === undefined || offeredFor(p, sourceKind))
			.map(({ id, label, description }) => ({ id, label, description })),
	};
}

export interface ApplyPresetDeps {
	presets: Presets | null;
	/** The extension's provider context, as its source providers get it. */
	context: () => ProviderContext;
	/** The staged file's first records with a source block, as `sources/sample` reads them. */
	sample: (uploadId: string, source: TemplateSource) => Promise<CsvSample | ValueSample>;
	readCollection: (collection: string) => Promise<SuggestCollection | null>;
	taxonomies: () => Promise<TaxonomyDef[]>;
}

export interface ApplyPresetInput {
	presetId: string;
	uploadId: string;
	collection?: string | undefined;
	locale?: string | undefined;
}

export interface ApplyPresetReply {
	variant: { id: string; label: string };
	source: TemplateSource;
	template?: Template;
	/** The roles, then the taxonomy roles, the template could not place (§2.4). */
	unmatched?: string[];
	/** Each unmatched role's label and its variant mapping, ready to map by hand. */
	roles?: Record<string, { label: string; mapping: Record<string, unknown> }>;
}

/** The records of a sample: a CSV row keyed by its headers. */
function recordsOf(sample: CsvSample | ValueSample): unknown[] {
	if ("records" in sample) return sample.records;
	return sample.rows.map((row) => Object.fromEntries(sample.headers.map((h, i) => [h, row[i]])));
}

/** "a", "a or b", "a, b or c". */
function either(labels: readonly string[]): string {
	if (labels.length < 2) return labels.join("");
	return `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}`;
}

/** The details that mark a refusal as the extension's own, not one of the core's errors (§2.6). */
export const REFUSED_BY_EXTENSION = { refusedBy: "extension" } as const;

/**
 * The extension's refusal with its code, message and status (403 when it names none), marked
 * `REFUSED_BY_EXTENSION` so the wizard can say the preset is locked whatever the status.
 */
function refusal(e: unknown): unknown {
	const provider = e instanceof ServiceError ? null : providerErrorOf(e);
	if (provider === null) return e;
	return new ServiceError(
		provider.code,
		(e as Error).message,
		provider.httpStatus ?? 403,
		REFUSED_BY_EXTENSION,
	);
}

/** The site's taxonomies attached to the collection, one per name, labelled in `locale`. */
function taxonomiesOf(defs: readonly TaxonomyDef[], collection: string, locale: string) {
	const byName = new Map<string, TaxonomyDef[]>();
	for (const def of defs) {
		if (!def.collections.includes(collection)) continue;
		byName.set(def.name, [...(byName.get(def.name) ?? []), def]);
	}
	return [...byName].map(([name, list]) => {
		const own = list.find((d) => d.locale.toLowerCase() === locale.toLowerCase()) ?? list[0];
		return { name, label: own?.label ?? name };
	});
}

/** `presets/apply` (§2.3, §2.4, §2.6). */
export async function applyPresetRequest(
	deps: ApplyPresetDeps,
	input: ApplyPresetInput,
): Promise<ApplyPresetReply> {
	const presets = available(deps.presets);
	const preset = presets.files.find((p) => p.id === input.presetId);
	if (preset === undefined) {
		throw new ServiceError("PRESET_NOT_FOUND", `There is no preset "${input.presetId}"`, 404);
	}
	// §2.6: the licence first, before anything is read.
	try {
		await presets.require(deps.context());
	} catch (e) {
		throw refusal(e);
	}

	// §2.3: each variant in order on the staged file's first records; the first that matches wins.
	const sampled = new Map<string, unknown[]>();
	let variant = null;
	for (const v of preset.variants) {
		let records: unknown[];
		try {
			records = recordsOf(await deps.sample(input.uploadId, variantSource(v)));
		} catch (e) {
			// A file this variant can't read (another root element, not XML) reads no records.
			if (!(e instanceof ServiceError && e.code === "INVALID_SOURCE")) throw e;
			records = [];
		}
		sampled.set(v.id, records);
		variant = chooseVariant(preset, sampled);
		if (variant !== null) break;
	}
	if (variant === null) {
		const labels = either(preset.variants.map((v) => v.label));
		throw new ServiceError(
			"PRESET_NO_MATCH",
			`This feed doesn't look like ${preset.label}: none of ${labels} found records`,
			400,
		);
	}
	const reply: ApplyPresetReply = {
		variant: { id: variant.id, label: variant.label },
		source: variantSource(variant),
	};
	if (input.collection === undefined || input.locale === undefined) return reply;

	// §2.4: the template for the collection.
	const collection = await deps.readCollection(input.collection);
	if (collection === null) {
		throw new ServiceError(
			"COLLECTION_NOT_FOUND",
			`Collection "${input.collection}" does not exist`,
			404,
		);
	}
	const { template, unmatched } = applyPreset(preset, variant, {
		collection: input.collection,
		locale: input.locale,
		fields: collection.fields,
		taxonomies: taxonomiesOf(await deps.taxonomies(), input.collection, input.locale),
	});
	const mappings = {
		...(variant.template.fields as Record<string, Record<string, unknown>> | undefined),
		...(variant.template.taxonomies as Record<string, Record<string, unknown>> | undefined),
	};
	const roles: NonNullable<ApplyPresetReply["roles"]> = {};
	for (const role of unmatched) {
		const def = preset.roles[role] ?? preset.taxonomies?.[role];
		roles[role] = { label: def?.label ?? role, mapping: { ...mappings[role] } };
	}
	return { ...reply, template, unmatched, roles };
}
