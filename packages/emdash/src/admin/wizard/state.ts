import type { Template } from "../../engine/template.js";
import type { SuggestReply } from "../../plugin/suggest.js";
import type { ProviderSuggest } from "../../sources/provider.js";
import type { Msg, Values } from "../i18n.js";
import { COMPATIBLE, MAX_UPDATE_FIELDS, TEMPLATE_NAME_MAX } from "../limits.js";
import {
	type AdminPublishGuard,
	draftsByDefault,
	publishGuardOf,
	publishWarningOf,
} from "../publish-warning.js";
import type { CreateJobInput, SampleColumn, SchemaField, SourceBlock } from "../types.js";
import { M } from "./messages.js";
import { M as OPTIONS } from "./options/messages.js";
import { keyOfReading, readingOfKey } from "./sample.js";

/**
 * The wizard's state: a pure reducer over the draft, and the pure helpers several steps share
 * (the draft template, its blockers, the owner, the job input).
 */

export type StepId = "source" | "target" | "map" | "options" | "preview" | "run";
export const STEPS: readonly StepId[] = ["source", "target", "map", "options", "preview", "run"];

export type RowId =
	| "key"
	| "slug"
	/** The entry's original published date (template-format.md section 11). */
	| "publishedAt"
	| "translationOf"
	| "bylines"
	| `field:${string}`
	| `taxonomy:${string}`;
export type ValueSource = { from: string } | { expr: string };
/** A field's `FieldMapping`, a taxonomy's or bylines' options, or a bare `ValueSource`. */
export type RowMapping = ValueSource & Record<string, unknown>;
export interface RowMeta {
	origin: "ai" | "name" | "template" | "user";
	confidence?: number;
	rationale?: string;
	check: boolean;
}
export interface SourceChoice {
	kind: "upload" | "url" | "paste" | "saved";
	uploadId: string;
	label: string;
	/** The staged upload's size in bytes, as its route answered. */
	bytes?: number;
	/** A URL source's ID (Task 32): only a URL source pages, and it can be fetched again. */
	sourceId?: string;
	/** A saved source's provider kind (`sftp`, `ghost`); absent for a URL source. */
	providerKind?: string;
	/**
	 * A saved provider source's guard key (`guardKeyOf` its kind and config): `mode:drafts` for a
	 * source in a draft mode (D72), else its `config.resource` (Shopify, WooCommerce). It picks the
	 * source's publish guard and default (connectors.md §2.18.5, D50, D72); absent when the config
	 * is in no draft mode and names no resource.
	 */
	providerResource?: string;
	/** A saved source's provider form's `suggest` (connectors.md §2.8), sent with each ask. */
	suggest?: ProviderSuggest;
	/**
	 * The format, records path and `source.paging` the upload was fetched with (Ruling 34: a
	 * change to any of them fetches again); absent when it is page 1 only.
	 */
	paged?: PagedBlock;
}

/**
 * The source kind `presets/list` filters by (Wave 6 §3.1): the provider's kind for a provider
 * source, `upload` for a file the user uploaded or pasted, `url` for a URL source.
 */
export function presetSourceKind(source: SourceChoice): string {
	if (source.providerKind !== undefined) return source.providerKind;
	return source.kind === "upload" || source.kind === "paste" ? "upload" : "url";
}

/** What a paged fetch's merged file depends on, from the source block. */
export type PagedBlock = Pick<SourceBlock, "format" | "records" | "paging">;
export interface ProposedField {
	key: string;
	slug: string;
	label: string;
	type: string;
	translatable: boolean;
	searchable: boolean;
}
/** A preset role the loaded template couldn't place (Wave 1 §2.4), with its mapping to use. */
export interface PresetRoleHint {
	role: string;
	label: string;
	mapping: Record<string, unknown>;
}
/** The preset chosen in Source (Wave 1 §2.5), and the roles Map couldn't place once applied. */
export interface PresetChoice {
	id: string;
	label: string;
	variant: { id: string; label: string };
	unmatched: PresetRoleHint[];
}
/**
 * A child map as the draft holds it (template-format.md §13, Task 42): the template's form, with
 * `collection` and `parent` empty until Map's Child records section chooses them (`mapBlockers`
 * holds Next until then). Keys the section doesn't edit (a WordPress `target`, a `slug`) are kept.
 */
export type ChildDraft = Record<string, unknown> & {
	from?: string;
	expr?: string;
	collection: string;
	locale?: string;
	key: ValueSource;
	slug?: ValueSource;
	fields: Record<string, RowMapping>;
	parent: string;
	missing?: "leave" | "unpublish" | "trash";
	maxPercent?: number;
};

export interface Options {
	mode: "upsert" | "create" | "update";
	updateFields: string[];
	protectEdited: boolean;
	status: "publish" | "draft" | "schedule";
	schedule:
		| { kind: "fixed"; at: string }
		| { kind: "feed"; from: string; format?: string; tz?: string }
		/** A saved template's `publishAt` the other two cannot express, kept verbatim (F4). */
		| { kind: "kept"; mapping: Record<string, unknown> }
		| null;
	missing: { action: "trash" | "unpublish"; maxPercent: number } | null;
	/** null: derived (Ruling 15). */
	owner: string | null;
	batchSize: number | null;
	/** "update" only with a base. */
	save: { kind: "none" } | { kind: "new"; name: string } | { kind: "update" };
}
export interface WizardState {
	step: StepId;
	source: SourceChoice | null;
	sourceBlock: SourceBlock;
	columns: SampleColumn[] | null;
	base: {
		id: string;
		revision: number;
		name: string;
		template: Template;
		/** What the template's row records beside it (connectors.md §2.18.5, D43). */
		wizardFilter?: string | undefined;
		publishWarningDismissed?: boolean | undefined;
	} | null;
	target: { collection: string; locale: string; translationLocale: string | null } | null;
	rows: Partial<Record<RowId, RowMapping>>;
	meta: Partial<Record<RowId, RowMeta>>;
	/** Child maps by name, in the template's order (Task 42); empty without children. */
	children: Record<string, ChildDraft>;
	suggestion: {
		status: "idle" | "loading" | "done" | "error";
		reply?: SuggestReply;
		error?: unknown;
		dismissed: boolean;
		/** The ask in flight, while `loading`: an answer to any other one is dropped. */
		ask?: number;
	};
	newFields: ProposedField[];
	options: Options;
	/** The warnings of the save that made `base` (preflight F1); cleared by any later edit. */
	saved: { warnings: string[] } | null;
	/** "Start from a preset": Map loads its template on entry while nothing is mapped. */
	preset: PresetChoice | null;
	dryRun: { jobId: string; uploadId: string; total: number | null } | null;
	run: { jobId: string } | null;
	/**
	 * Whether an Options input fails a check only the step can make, on text the draft does not
	 * hold (a threshold, owner, batch size or timezone being typed) or on the saved templates (a
	 * name taken). Options reports it, so `optionsBlockers` keeps Preview and Run closed to the
	 * step bar too (final review 4).
	 */
	optionsInputInvalid: boolean;
	dirty: boolean;
	/**
	 * The `source.filter` the wizard inserted for a WordPress source, while the draft's filter is
	 * still that one (connectors.md §2.18.5, D43): loaded from the template's record, or set by
	 * the alternative. Saving the template records it.
	 */
	wizardFilter: string | null;
	/** The WordPress publish warning was dismissed for this draft's template (§2.18.5, D43). */
	publishWarningDismissed: boolean;
	/**
	 * The draft's generation: every action that changes the draft adds one. A dry run is started
	 * under the generation read when its `jobs/create` was sent (review ruling 2).
	 */
	generation: number;
}
export type WizardAction =
	/** Ignored unless the step is `reachable` (final review 5). */
	| { type: "stepChanged"; step: StepId }
	| { type: "sourceReady"; source: SourceChoice; sourceBlock: SourceBlock; columns: SampleColumn[] }
	| { type: "sourceBlockChanged"; sourceBlock: SourceBlock; columns: SampleColumn[] | null }
	/**
	 * The URL source was fetched again with the draft's paging (Task 32): its upload now holds
	 * those pages. The draft is unchanged.
	 */
	| { type: "sourceFetched"; uploadId: string; bytes: number; paged?: PagedBlock | undefined }
	/** Fills target, rows, meta (origin template), options and the source block; step → preview. */
	| { type: "templateLoaded"; base: NonNullable<WizardState["base"]> }
	| { type: "targetChosen"; collection: string; locale: string; translationLocale: string | null }
	/** `ask` names the request, so a late answer to an earlier one is dropped. */
	| { type: "suggestionStarted"; ask?: number }
	| { type: "suggestionFailed"; error: unknown; ask?: number }
	| { type: "suggestionReceived"; reply: SuggestReply; overwriteUserRows: boolean; ask?: number }
	| { type: "warningsDismissed" }
	/** A preset matched the data: its source block replaces the step's, and the draft starts over. */
	| {
			type: "presetChosen";
			preset: { id: string; label: string };
			variant: { id: string; label: string };
			sourceBlock: SourceBlock;
			columns: SampleColumn[];
	  }
	/** The preset's template for the collection, loaded as the rows (`ask` as for a suggestion). */
	| { type: "presetApplied"; template: Template; unmatched: PresetRoleHint[]; ask?: number }
	| { type: "rowSet"; row: RowId; mapping: RowMapping }
	/** Map's Child records section: the child maps as it left them (Task 42). */
	| { type: "childrenChanged"; children: Record<string, ChildDraft> }
	| { type: "rowCleared"; row: RowId }
	/** "Keep it": the user keeps a row's mapping as it is, which ends its check. */
	| { type: "rowKept"; row: RowId }
	| { type: "fieldProposed"; field: ProposedField }
	| { type: "fieldChanged"; slug: string; patch: Partial<ProposedField> }
	| { type: "fieldRemoved"; slug: string }
	| { type: "fieldsApplied"; slugs: string[] }
	| { type: "optionsChanged"; patch: Partial<Options> }
	/**
	 * The alternative for a WordPress source (connectors.md §2.18.5, D43): the filter of public
	 * posts, `rules.missing` unpublish, and Publish.
	 */
	| { type: "publicFilterInserted" }
	/** The WordPress publish warning, dismissed for the draft's template; changes no draft. */
	| { type: "publishWarningDismissed" }
	/** Options' report of its own checks (`optionsInputInvalid`); changes no draft. */
	| { type: "optionsInputChecked"; invalid: boolean }
	| {
			type: "templateSaved";
			id: string;
			revision: number;
			name: string;
			template: Template;
			warnings: string[];
	  }
	/** Ignored unless `generation` is still the state's: an edit made meanwhile wins. */
	| { type: "dryRunStarted"; jobId: string; uploadId: string; generation: number }
	| { type: "dryRunFinished"; total: number }
	/** Also shows Run: a run started while the step bar showed another step returns to it. */
	| { type: "runStarted"; jobId: string }
	| { type: "jobReopened"; jobId: string };

export const DEFAULT_OPTIONS: Options = {
	mode: "upsert",
	updateFields: [],
	protectEdited: false,
	status: "publish",
	schedule: null,
	missing: null,
	owner: null,
	batchSize: null,
	save: { kind: "none" },
};

/** `rules.missing.maxPercent` when a template leaves it out (`MISSING_MAX_PERCENT_DEFAULT`). */
const MISSING_MAX_PERCENT_DEFAULT = 25;
/** The engine's `SITE_TIMEZONE`. */
const SITE_TIMEZONE = "site";
/** The engine's `SOURCE_ID_FIELD`: never a target (plan Ruling 5). */
const SOURCE_ID_FIELD = "flux_source_id";

const IDLE: WizardState["suggestion"] = { status: "idle", dismissed: false };

export const initialState: WizardState = {
	step: "source",
	source: null,
	sourceBlock: { format: "csv" },
	columns: null,
	base: null,
	target: null,
	rows: {},
	meta: {},
	children: {},
	suggestion: IDLE,
	newFields: [],
	options: DEFAULT_OPTIONS,
	saved: null,
	preset: null,
	dryRun: null,
	run: null,
	optionsInputInvalid: false,
	dirty: false,
	wizardFilter: null,
	publishWarningDismissed: false,
	generation: 0,
};

/**
 * Whether the draft's source drafts by default, as a WordPress one or one in a draft mode does
 * (§2.18.5, D43, D50, D72).
 */
const isDraftKind = (source: SourceChoice | null) =>
	draftsByDefault(source?.providerKind, source?.providerResource);

/**
 * The guard filter the wizard can insert for the draft's source, if its guard has one (a draft
 * mode's has none, D72).
 */
export function guardFilterOf(source: SourceChoice | null): string | undefined {
	return publishGuardOf(source?.providerKind, source?.providerResource ?? "products")?.filter;
}

/**
 * The status a draft starts with: Draft for a WordPress source, so its private, protected and
 * draft posts aren't published unless the user chooses to (connectors.md §2.18.5, D43), and for
 * the other draft-by-default kinds and draft modes (D50, D72); else Publish.
 */
export function statusDefaultOf(source: SourceChoice | null): Options["status"] {
	return isDraftKind(source) ? "draft" : "publish";
}

/**
 * The guard whose publish warning the draft's job shows, if any (connectors.md §2.18.5, D43,
 * D50).
 */
export function publishWarningIn(state: WizardState): AdminPublishGuard | undefined {
	return publishWarningOf({
		kind: state.source?.providerKind,
		resource: state.source?.providerResource,
		publish: state.options.status !== "draft",
		filter: state.sourceBlock.filter,
		wizardFilter: state.wizardFilter,
		missingAction: state.options.missing?.action,
		dismissed: state.publishWarningDismissed,
	});
}

/** Whether the draft's job shows the publish warning (`publishWarningIn`). */
export function publishWarnedIn(state: WizardState): boolean {
	return publishWarningIn(state) !== undefined;
}

/**
 * What a save of the draft's template records beside it (connectors.md §2.18.5, D43): that the
 * wizard inserted its filter, and, for a new template, that the warning was dismissed.
 */
export function templateMarksOf(state: WizardState): {
	wizardFilter?: true;
	publishWarningDismissed?: true;
} {
	const inserted = state.wizardFilter !== null && state.sourceBlock.filter === state.wizardFilter;
	return {
		...(inserted ? { wizardFilter: true as const } : {}),
		...(state.publishWarningDismissed ? { publishWarningDismissed: true as const } : {}),
	};
}

/** The actions that leave the draft as it is; every other one invalidates the dry run. */
const KEEPS_DRAFT = new Set<WizardAction["type"]>([
	"stepChanged",
	"warningsDismissed",
	"dryRunStarted",
	"dryRunFinished",
	"sourceFetched",
	"runStarted",
	"jobReopened",
	"templateSaved",
	"optionsInputChecked",
	"publishWarningDismissed",
	// Only the row's check changes: the draft template stays the same.
	"rowKept",
]);

/**
 * Whether `action` changes the draft: the reducer then sets `dryRun: null`, `saved: null` and
 * `dirty`, and adds one to `generation`. A `targetChosen` or `optionsChanged` that changes nothing
 * does not (review ruling 3).
 */
export function clearsDryRun(state: WizardState, action: WizardAction): boolean {
	if (KEEPS_DRAFT.has(action.type)) return false;
	if (action.type === "targetChosen") {
		const { collection, locale, translationLocale } = action;
		return !sameJson({ collection, locale, translationLocale }, state.target);
	}
	if (action.type === "optionsChanged") {
		return !sameJson({ ...state.options, ...action.patch }, state.options);
	}
	return true;
}

/**
 * The rows `flagMissingKeys` checks: the key, the slug, the published date, `translationOf` and
 * each field.
 */
const isKeyedRow = (row: string) =>
	row === "key" ||
	row === "slug" ||
	row === "publishedAt" ||
	row === "translationOf" ||
	row.startsWith("field:");

/**
 * Marks "check" on each key, slug and field row whose source key the new sample lacks (review
 * ruling 1). Soft: a sample may miss a rare path, so the row stays and nothing blocks.
 */
function flagMissingKeys(
	state: WizardState,
	columns: SampleColumn[],
	format: SourceBlock["format"],
): WizardState["meta"] {
	const keys = new Set(columns.map((c) => c.key));
	const meta = { ...state.meta };
	for (const [row, m] of Object.entries(state.rows) as [RowId, RowMapping | undefined][]) {
		const key = m === undefined ? null : keyOfReading(m, format);
		if (key === null || !isKeyedRow(row) || keys.has(key)) continue;
		meta[row] = { ...(meta[row] ?? { origin: "user" }), check: true };
	}
	return meta;
}

const ORIGIN = { ai: "ai", fallback: "name", template: "template" } as const;
/** The warnings that ask the user to confirm a field's format (Global Constraints). */
const FORMAT_WARNINGS = new Set(["date_format_ambiguous", "number_format_ambiguous"]);

function metaOf(
	s: { confidence: number; rationale: string; origin: keyof typeof ORIGIN },
	flagged: boolean,
): RowMeta {
	return {
		origin: ORIGIN[s.origin],
		confidence: s.confidence,
		rationale: s.rationale,
		check: s.confidence < 0.5 || flagged,
	};
}

/**
 * The `translationOf` row the source's `suggest.translationOf` proposes (Wave 6 §3.2): only with a
 * translation locale, and only when the sample has that key; null otherwise. Never `suggest.key`
 * in its place: a Sanity translation's own `_id` isn't in the default locale.
 */
function translationOfProposal(state: WizardState): { mapping: RowMapping; meta: RowMeta } | null {
	const hint = state.source?.suggest?.translationOf;
	if (hint === undefined || state.target?.translationLocale == null) return null;
	if (!(state.columns ?? []).some((c) => c.key === hint)) return null;
	return {
		mapping: readingOfKey(hint, state.sourceBlock.format),
		meta: { origin: "name", confidence: 1, check: false },
	};
}

/** The rows and meta a suggestion fills (spec "Suggestions"): user rows only when asked. */
function applySuggestion(state: WizardState, reply: SuggestReply, overwrite: boolean) {
	const rows = { ...state.rows };
	const meta = { ...state.meta };
	const flagged = new Set(
		reply.warnings.filter((w) => FORMAT_WARNINGS.has(w.code)).flatMap((w) => w.fields ?? []),
	);
	const fill = (row: RowId, mapping: RowMapping | null, m: RowMeta) => {
		const origin = state.meta[row]?.origin;
		if (mapping === null) {
			// Only what an earlier suggestion filled is cleared (review ruling 4).
			if (origin === "ai" || origin === "name") {
				delete rows[row];
				delete meta[row];
			}
		} else if (overwrite || origin !== "user") {
			rows[row] = mapping;
			meta[row] = m;
		}
	};
	const draft = reply.template;
	const { format } = state.sourceBlock;
	// The draft's own mapping, else the suggested key alone (a quoted JSON path with `expr`).
	const rowOf = (drafted: object | undefined, from: string | null): RowMapping | null => {
		if (drafted !== undefined) return { ...drafted } as RowMapping;
		return from === null ? null : readingOfKey(from, format);
	};
	fill("key", rowOf(draft?.key, reply.key.from), metaOf(reply.key, false));
	if (reply.slug !== undefined) {
		fill("slug", rowOf(draft?.slug, reply.slug.from), metaOf(reply.slug, false));
	}
	// Section 11: a published date, by name only (D17), with how the draft reads it.
	if (reply.publishedAt !== undefined) {
		const { publishedAt } = reply;
		fill("publishedAt", rowOf(draft?.publishedAt, publishedAt.from), metaOf(publishedAt, false));
	}
	for (const f of reply.fields) {
		const fromDraft = draft !== null && Object.hasOwn(draft.fields, f.field);
		let mapping: RowMapping | null = null;
		if (fromDraft) mapping = { ...draft.fields[f.field] } as RowMapping;
		else if (f.from !== null && f.mapping !== undefined) {
			mapping = { ...readingOfKey(f.from, format), type: f.mapping };
		}
		fill(`field:${f.field}`, mapping, metaOf(f, flagged.has(f.field)));
	}
	// Always filled: a proposal the sample no longer has a key for is cleared like any other.
	const proposed = translationOfProposal(state);
	fill(
		"translationOf",
		proposed?.mapping ?? null,
		proposed?.meta ?? { origin: "name", check: false },
	);
	return { rows, meta };
}

/** The source formats whose records can hold children: CSV and XLSX records are flat (§13.1). */
export const CHILD_FORMATS: readonly SourceBlock["format"][] = ["json", "jsonl", "xml"];

/** The draft's child maps under a source format: none for a flat one, which can't have them. */
function childrenFor(
	children: WizardState["children"],
	format: SourceBlock["format"],
): WizardState["children"] {
	return CHILD_FORMATS.includes(format) ? children : {};
}

function without<K extends string, V>(record: Partial<Record<K, V>>, key: K) {
	const next = { ...record };
	delete next[key];
	return next;
}

function reduce(state: WizardState, action: WizardAction): WizardState {
	switch (action.type) {
		case "stepChanged":
			// Whatever sent it: a step bar or button that rendered before the draft changed, or a
			// step left while its request was in flight (final review 5).
			return reachable(state, action.step) ? { ...state, step: action.step } : state;
		case "sourceReady": {
			// A source of the other kind puts back its default status, unless one was chosen.
			const status =
				state.options.status === statusDefaultOf(state.source)
					? statusDefaultOf(action.source)
					: state.options.status;
			return {
				...state,
				options: { ...state.options, status },
				source: action.source,
				sourceBlock: action.sourceBlock,
				columns: action.columns,
				meta: flagMissingKeys(state, action.columns, action.sourceBlock.format),
				children: childrenFor(state.children, action.sourceBlock.format),
				suggestion: IDLE,
				preset: null,
			};
		}
		case "sourceFetched": {
			if (state.source === null) return state;
			const { paged: _old, ...source } = state.source;
			return {
				...state,
				source: {
					...source,
					uploadId: action.uploadId,
					bytes: action.bytes,
					...(action.paged === undefined ? {} : { paged: action.paged }),
				},
			};
		}
		case "sourceBlockChanged":
			return {
				...state,
				// A filter edited by hand is no longer the one the wizard inserted (§2.18.5).
				...(action.sourceBlock.filter === state.wizardFilter ? {} : { wizardFilter: null }),
				sourceBlock: action.sourceBlock,
				columns: action.columns,
				meta:
					action.columns === null
						? state.meta
						: flagMissingKeys(state, action.columns, action.sourceBlock.format),
				children: childrenFor(state.children, action.sourceBlock.format),
				suggestion: IDLE,
				// Settings edited by hand no longer match the preset's variant.
				preset: null,
			};
		case "templateLoaded": {
			const { rows, meta, children, options, target } = fromTemplate(action.base.template);
			return {
				...state,
				// F10: the job needs the sampled file, so without one the step stays.
				step: state.source === null ? state.step : "preview",
				base: action.base,
				sourceBlock: action.base.template.source,
				target,
				rows,
				meta,
				children,
				options: { ...DEFAULT_OPTIONS, status: statusDefaultOf(state.source), ...options },
				wizardFilter: action.base.wizardFilter ?? null,
				publishWarningDismissed: action.base.publishWarningDismissed ?? false,
				// Options' inputs start again from the template's values.
				optionsInputInvalid: false,
				newFields: [],
				suggestion: IDLE,
				preset: null,
			};
		}
		case "targetChosen": {
			const target = {
				collection: action.collection,
				locale: action.locale,
				translationLocale: action.translationLocale,
			};
			if (state.target?.collection === action.collection) {
				// A translation ticked after Map suggested: the source's hint proposes the row now,
				// since Map asks again only when nothing is mapped.
				const next = { ...state, target };
				const proposed = translationOfProposal(next);
				if (
					proposed === null ||
					state.suggestion.status !== "done" ||
					state.rows.translationOf !== undefined
				) {
					return next;
				}
				return {
					...next,
					rows: { ...state.rows, translationOf: proposed.mapping },
					meta: { ...state.meta, translationOf: proposed.meta },
				};
			}
			return {
				...state,
				target,
				rows: {},
				meta: {},
				// A child's parent link names a field linking to the collection: it starts over too.
				children: {},
				newFields: [],
				suggestion: IDLE,
				// Another collection's roles: Map asks `presets/apply` again.
				preset: state.preset === null ? null : { ...state.preset, unmatched: [] },
			};
		}
		case "suggestionStarted":
			return {
				...state,
				suggestion: {
					status: "loading",
					dismissed: false,
					...(action.ask === undefined ? {} : { ask: action.ask }),
				},
			};
		case "suggestionFailed":
			return { ...state, suggestion: { status: "error", error: action.error, dismissed: false } };
		case "suggestionReceived":
			return {
				...state,
				...applySuggestion(state, action.reply, action.overwriteUserRows),
				suggestion: { status: "done", reply: action.reply, dismissed: false },
			};
		case "warningsDismissed":
			return { ...state, suggestion: { ...state.suggestion, dismissed: true } };
		case "presetChosen":
			// A new draft from the preset: nothing of a loaded template stays, its rules included
			// (§2.4: a preset never sets `rules.missing`).
			return {
				...state,
				sourceBlock: action.sourceBlock,
				columns: action.columns,
				preset: { ...action.preset, variant: action.variant, unmatched: [] },
				base: null,
				rows: {},
				meta: {},
				children: {},
				newFields: [],
				options: { ...DEFAULT_OPTIONS, status: statusDefaultOf(state.source) },
				optionsInputInvalid: false,
				suggestion: IDLE,
				wizardFilter: null,
				publishWarningDismissed: false,
			};
		case "presetApplied": {
			if (state.preset === null) return state;
			const { rows, meta, children } = fromTemplate(action.template);
			// A preset leaves `translationOf` out (§2.2): the source's hint proposes it.
			const proposed = translationOfProposal(state);
			if (proposed !== null) {
				rows.translationOf = proposed.mapping;
				meta.translationOf = proposed.meta;
			}
			return {
				...state,
				rows,
				meta,
				children,
				preset: { ...state.preset, unmatched: action.unmatched },
				suggestion: { status: "done", dismissed: false },
			};
		}
		case "rowSet":
			return {
				...state,
				rows: { ...state.rows, [action.row]: action.mapping },
				meta: { ...state.meta, [action.row]: { origin: "user", check: false } },
			};
		case "childrenChanged":
			return { ...state, children: action.children };
		case "rowCleared":
			return {
				...state,
				rows: without(state.rows, action.row),
				meta: without(state.meta, action.row),
			};
		case "rowKept": {
			const m = state.meta[action.row];
			if (m === undefined || !m.check) return state;
			return { ...state, meta: { ...state.meta, [action.row]: { ...m, check: false } } };
		}
		case "fieldProposed":
			return {
				...state,
				newFields: [...state.newFields.filter((f) => f.slug !== action.field.slug), action.field],
			};
		case "fieldChanged":
			return {
				...state,
				newFields: state.newFields.map((f) =>
					f.slug === action.slug ? { ...f, ...action.patch } : f,
				),
			};
		case "fieldRemoved":
			return { ...state, newFields: state.newFields.filter((f) => f.slug !== action.slug) };
		case "fieldsApplied": {
			const applied = new Set(action.slugs);
			return { ...state, newFields: state.newFields.filter((f) => !applied.has(f.slug)) };
		}
		case "optionsChanged":
			return { ...state, options: { ...state.options, ...action.patch } };
		case "publicFilterInserted": {
			const filter = guardFilterOf(state.source);
			if (filter === undefined) return state;
			return {
				...state,
				sourceBlock: { ...state.sourceBlock, filter },
				wizardFilter: filter,
				options: {
					...state.options,
					status: state.options.status === "draft" ? "publish" : state.options.status,
					missing: {
						action: "unpublish",
						maxPercent: state.options.missing?.maxPercent ?? MISSING_MAX_PERCENT_DEFAULT,
					},
				},
			};
		}
		case "publishWarningDismissed":
			return { ...state, publishWarningDismissed: true };
		case "optionsInputChecked":
			return state.optionsInputInvalid === action.invalid
				? state
				: { ...state, optionsInputInvalid: action.invalid };
		case "templateSaved":
			return {
				...state,
				base: {
					id: action.id,
					revision: action.revision,
					name: action.name,
					template: action.template,
					...(state.wizardFilter === null ? {} : { wizardFilter: state.wizardFilter }),
					...(state.publishWarningDismissed ? { publishWarningDismissed: true } : {}),
				},
				saved: { warnings: action.warnings },
				options: { ...state.options, save: { kind: "none" } },
			};
		case "dryRunStarted":
			if (action.generation !== state.generation) return state;
			return { ...state, dryRun: { jobId: action.jobId, uploadId: action.uploadId, total: null } };
		case "dryRunFinished":
			return state.dryRun === null
				? state
				: { ...state, dryRun: { ...state.dryRun, total: action.total } };
		case "runStarted":
			return { ...state, step: "run", run: { jobId: action.jobId } };
		case "jobReopened":
			return { ...state, step: "run", run: { jobId: action.jobId }, dirty: false };
	}
}

/**
 * An answer to an ask the draft no longer waits for: the suggestion was reset (a new source or
 * collection) or asked again since. Only an answer that names its ask is checked.
 */
function staleAnswer(state: WizardState, action: WizardAction): boolean {
	if (
		action.type !== "suggestionReceived" &&
		action.type !== "suggestionFailed" &&
		action.type !== "presetApplied"
	) {
		return false;
	}
	if (action.ask === undefined) return false;
	return state.suggestion.status !== "loading" || state.suggestion.ask !== action.ask;
}

export function reducer(state: WizardState, action: WizardAction): WizardState {
	if (staleAnswer(state, action)) return state;
	const clears = clearsDryRun(state, action);
	// A target or options change that changes nothing leaves the state as it is (review ruling 3).
	if (!clears && (action.type === "targetChosen" || action.type === "optionsChanged")) return state;
	const next = reduce(state, action);
	if (!clears) return next;
	return { ...next, dryRun: null, saved: null, dirty: true, generation: state.generation + 1 };
}

// --- The draft template ---

/** Only `from` or `expr`: the key, slug and `translationOf` take nothing else. */
function valueSource(m: RowMapping): ValueSource {
	if (typeof m.from === "string") return { from: m.from };
	if (typeof m.expr === "string") return { expr: m.expr };
	throw new Error("A mapping needs a source key or an expression");
}

/** A copy without the keys whose value is `undefined`. */
function defined<T extends object>(o: T): T {
	return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

function rowsWith(rows: WizardState["rows"], prefix: "field:" | "taxonomy:") {
	return Object.fromEntries(
		Object.entries(rows).flatMap(([row, m]) =>
			row.startsWith(prefix) && m !== undefined ? [[row.slice(prefix.length), m]] : [],
		),
	) as Record<string, RowMapping>;
}

/** The template's mapping names, as `rules.updateFields` lists them (engine `mappingNames`). */
export function mappingNamesOf(rows: WizardState["rows"]): string[] {
	return [
		...Object.keys(rowsWith(rows, "field:")),
		...(rows.slug === undefined ? [] : ["slug"]),
		...(rows.publishedAt === undefined ? [] : ["publishedAt"]),
		...Object.keys(rowsWith(rows, "taxonomy:")).map((name) => `taxonomies.${name}`),
		...(rows.bylines === undefined ? [] : ["bylines"]),
	];
}

function publishAtOf(options: Options): Record<string, unknown> | undefined {
	if (options.status !== "schedule" || options.schedule === null) return undefined;
	const s = options.schedule;
	switch (s.kind) {
		case "fixed":
			// Ruling 16: one date for every record, read in the site's timezone.
			return { expr: JSON.stringify(s.at), tz: SITE_TIMEZONE };
		case "feed":
			return defined({ from: s.from, format: s.format, tz: s.tz });
		case "kept":
			return s.mapping;
	}
}

/**
 * The Published date row as `publishedAt` (section 11): its source, `format` and `tz` only. An
 * explicit `tz`, `"UTC"` included, is kept: it silences the no-timezone warning (D17).
 */
function publishedAtOf(m: RowMapping): Record<string, unknown> {
	const { format, tz } = m;
	return {
		...valueSource(m),
		...(typeof format === "string" ? { format } : {}),
		...(typeof tz === "string" ? { tz } : {}),
	};
}

function rulesOf(state: WizardState, owner: string): Record<string, unknown> {
	const { mode, updateFields, protectEdited, missing } = state.options;
	const updates = mode !== "create";
	const names = new Set(mappingNamesOf(state.rows));
	const listed = [...new Set(updateFields)].filter((name) => names.has(name));
	return {
		owner,
		...(mode === "upsert" ? {} : { mode }),
		...(updates && listed.length > 0 ? { updateFields: listed } : {}),
		...(updates && protectEdited ? { protectEdited: true } : {}),
		...(missing === null
			? {}
			: { missing: { action: missing.action, maxPercent: missing.maxPercent } }),
	};
}

/**
 * The draft as a template (preflight F4, F8): `version`, `source`, `collection`, `locale`, `key`,
 * then `slug`, `translationOf`, `fields`, `taxonomies`, `bylines`, `publishAt`, `publishedAt` and
 * `children` when set, and `rules`, which always names the owner.
 */
export function toTemplate(state: WizardState, owner: string): unknown {
	const { target, rows } = state;
	if (target === null || rows.key === undefined) {
		throw new Error("The draft has no target collection or key yet");
	}
	const taxonomies = rowsWith(rows, "taxonomy:");
	const publishAt = publishAtOf(state.options);
	return {
		version: 1,
		source: defined(state.sourceBlock),
		collection: target.collection,
		locale: target.locale,
		key: valueSource(rows.key),
		...(rows.slug === undefined ? {} : { slug: valueSource(rows.slug) }),
		...(rows.translationOf === undefined || target.translationLocale === null
			? {}
			: {
					translationOf: { ...valueSource(rows.translationOf), locale: target.translationLocale },
				}),
		fields: rowsWith(rows, "field:"),
		...(Object.keys(taxonomies).length === 0 ? {} : { taxonomies }),
		...(rows.bylines === undefined ? {} : { bylines: rows.bylines }),
		...(publishAt === undefined ? {} : { publishAt }),
		...(rows.publishedAt === undefined ? {} : { publishedAt: publishedAtOf(rows.publishedAt) }),
		...(Object.keys(state.children).length === 0 ? {} : { children: state.children }),
		rules: rulesOf(state, owner),
	};
}

function scheduleOf(publishAt: Record<string, unknown>): Options["schedule"] {
	if (typeof publishAt.from === "string") {
		const { format, tz } = publishAt;
		return {
			kind: "feed",
			from: publishAt.from,
			...(typeof format === "string" ? { format } : {}),
			...(typeof tz === "string" ? { tz } : {}),
		};
	}
	if (typeof publishAt.expr === "string" && publishAt.tz === SITE_TIMEZONE) {
		try {
			const at: unknown = JSON.parse(publishAt.expr);
			if (typeof at === "string") return { kind: "fixed", at };
		} catch {
			// Not a constant: kept below.
		}
	}
	return { kind: "kept", mapping: { ...publishAt } };
}

/** When the entries go live: a status and its schedule, as Preview and Run state them. */
export type Publishing = Pick<Options, "status" | "schedule">;

/**
 * A job's own publishing, for a Run screen that shows a job (one reopened by URL has no draft
 * options): no `publish` keeps drafts (engine `targetOf`); otherwise the template's `publishAt`
 * schedules, read as `fromTemplate` reads it, and without one the entries are published.
 */
export function publishingOfJob(job: { publish: boolean; template: Template }): Publishing {
	if (!job.publish) return { status: "draft", schedule: null };
	const at = job.template.publishAt;
	if (at === undefined) return { status: "publish", schedule: null };
	return { status: "schedule", schedule: scheduleOf(at) };
}

/** A saved template as the draft's rows, meta, target and options (preflight F4, F9). */
export function fromTemplate(t: Template): Pick<WizardState, "rows" | "meta" | "children"> & {
	options: Partial<Options>;
	target: NonNullable<WizardState["target"]>;
} {
	const rows: WizardState["rows"] = { key: valueSource(t.key as RowMapping) };
	if (t.slug !== undefined) rows.slug = valueSource(t.slug as RowMapping);
	if (t.translationOf !== undefined) {
		rows.translationOf = valueSource(t.translationOf as RowMapping);
	}
	for (const [slug, m] of Object.entries(t.fields)) rows[`field:${slug}`] = { ...m } as RowMapping;
	for (const [name, m] of Object.entries(t.taxonomies ?? {})) {
		rows[`taxonomy:${name}`] = { ...m } as RowMapping;
	}
	if (t.bylines !== undefined) rows.bylines = { ...t.bylines } as RowMapping;
	if (t.publishedAt !== undefined) rows.publishedAt = { ...t.publishedAt } as RowMapping;
	const meta: WizardState["meta"] = {};
	for (const row of Object.keys(rows) as RowId[]) meta[row] = { origin: "template", check: false };

	const r = t.rules ?? {};
	const options: Partial<Options> = {
		owner: r.owner ?? null,
		mode: r.mode ?? "upsert",
		updateFields: r.updateFields ?? [],
		protectEdited: r.protectEdited ?? false,
		missing:
			r.missing === undefined
				? null
				: {
						action: r.missing.action,
						maxPercent: r.missing.maxPercent ?? MISSING_MAX_PERCENT_DEFAULT,
					},
	};
	if (t.publishAt !== undefined) {
		options.status = "schedule";
		options.schedule = scheduleOf(t.publishAt);
	}
	// A copy, so the draft never shares an object with the saved template.
	const children = JSON.parse(JSON.stringify(t.children ?? {})) as WizardState["children"];
	return {
		rows,
		meta,
		children,
		options,
		target: {
			collection: t.collection,
			locale: t.locale,
			translationLocale: t.translationOf?.locale ?? null,
		},
	};
}

/** Whether a value is a plain object (a JSON object, not an array). */
function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** A template's mapping with the engine's default `tz` dropped. */
function withoutUtc(m: unknown): unknown {
	if (!isRecord(m) || m.tz !== "UTC") return m;
	const { tz: _, ...rest } = m;
	return rest;
}

/**
 * A template in the form two equivalent templates share (preflight F9): no `undefined` values,
 * no `tz: "UTC"` on dates and `publishAt` (never on `publishedAt`, where it is a choice, D17), no default rules (`mode: "upsert"`,
 * `protectEdited: false`, an empty `updateFields`, `maxPercent` 25) and no empty `rules`.
 */
function canonical(input: unknown, dropOwner: boolean): unknown {
	const t = JSON.parse(JSON.stringify(input)) as Record<string, unknown>;
	if (isRecord(t.fields)) {
		t.fields = Object.fromEntries(
			Object.entries(t.fields).map(([k, m]) => [
				k,
				isRecord(m) && m.type === "date" ? withoutUtc(m) : m,
			]),
		);
	}
	if (t.publishAt !== undefined) t.publishAt = withoutUtc(t.publishAt);
	if (isRecord(t.children)) {
		t.children = Object.fromEntries(
			Object.entries(t.children).map(([name, m]) => [name, isRecord(m) ? canonicalChild(m) : m]),
		);
	}
	if (isRecord(t.rules)) {
		const r = { ...t.rules };
		if (r.mode === "upsert") delete r.mode;
		if (r.protectEdited === false) delete r.protectEdited;
		if (Array.isArray(r.updateFields) && r.updateFields.length === 0) delete r.updateFields;
		if (isRecord(r.missing) && r.missing.maxPercent === MISSING_MAX_PERCENT_DEFAULT) {
			r.missing = { action: r.missing.action };
		}
		if (dropOwner) delete r.owner;
		if (Object.keys(r).length === 0) delete t.rules;
		else t.rules = r;
	}
	return t;
}

/** A child map without the defaults: dates' `tz: "UTC"`, `missing: "leave"` and `maxPercent` 25. */
function canonicalChild(m: Record<string, unknown>): Record<string, unknown> {
	const out = { ...m };
	if (isRecord(out.fields)) {
		out.fields = Object.fromEntries(
			Object.entries(out.fields).map(([k, f]) => [
				k,
				isRecord(f) && f.type === "date" ? withoutUtc(f) : f,
			]),
		);
	}
	if (out.missing === "leave") delete out.missing;
	if (out.maxPercent === MISSING_MAX_PERCENT_DEFAULT) delete out.maxPercent;
	return out;
}

/** Equal JSON values, whatever their keys' order. */
function sameJson(a: unknown, b: unknown): boolean {
	if (Array.isArray(a) || Array.isArray(b)) {
		return (
			Array.isArray(a) &&
			Array.isArray(b) &&
			a.length === b.length &&
			a.every((v, i) => sameJson(v, b[i]))
		);
	}
	if (isRecord(a) && isRecord(b)) {
		const keys = Object.keys(a);
		return (
			keys.length === Object.keys(b).length &&
			keys.every((k) => Object.hasOwn(b, k) && sameJson(a[k], b[k]))
		);
	}
	return a === b;
}

/** Whether the draft differs from the saved template it started from (preflight F9). */
export function isEdited(state: WizardState): boolean {
	const { base } = state;
	if (base === null) return false;
	if (state.target === null || state.rows.key === undefined) return true;
	// A base without an owner gets a derived one: that alone is no edit.
	const dropOwner = base.template.rules?.owner === undefined && state.options.owner === null;
	return !sameJson(
		canonical(toTemplate(state, ownerOf(state)), dropOwner),
		canonical(base.template, false),
	);
}

// --- Map's blockers ---

export type Blocker = { row: RowId | null; msg: Msg; values?: Values };

/** Whether some mapping can write the field (preflight F6): a reference only when bound. */
export function mappable(field: SchemaField): boolean {
	if (field.unsupported) return false;
	if (!Object.values(COMPATIBLE).some((types) => types.includes(field.type))) return false;
	if (field.type !== "reference") return true;
	return field.reference?.bound === true && field.reference.target !== null;
}

/**
 * What stops Map's Next (preflight F3, F6, F8; Review Focus 5): the key unmapped; a required field
 * with no default unmapped, or one no mapping can write; a Portable Text mapping without its
 * source format (Preview would fail with INVALID_TEMPLATE); a field EmDash cannot read; no field
 * mapped, counting proposed fields; a translation without its `translationOf` row. A proposed
 * field never blocks: Next opens the schema diff for it.
 */
export function mapBlockers(state: WizardState, fields: readonly SchemaField[]): Blocker[] {
	const { rows, target } = state;
	const translation = target !== null && target.translationLocale !== null;
	const blockers: Blocker[] = [];
	if (rows.key === undefined) blockers.push({ row: "key", msg: M.keyUnmapped });
	for (const f of fields) {
		if (!f.required || f.hasDefault || f.slug === SOURCE_ID_FIELD) continue;
		// A translation takes a non-translatable field from its source (engine `checkTemplate`).
		if (translation && !f.translatable) continue;
		// An unsupported field has the collection-level blocker below (review ruling 6).
		if (f.unsupported) continue;
		const row: RowId = `field:${f.slug}`;
		if (!mappable(f)) blockers.push({ row, msg: M.requiredUnmappable, values: { field: f.label } });
		else if (rows[row] === undefined) {
			blockers.push({ row, msg: M.requiredUnmapped, values: { field: f.label } });
		}
	}
	// The engine's grammar requires a Portable Text mapping's `format` (`template.ts`).
	for (const [slug, m] of Object.entries(rowsWith(rows, "field:"))) {
		if (m.type !== "portableText" || m.format !== undefined) continue;
		const label = fields.find((f) => f.slug === slug)?.label ?? slug;
		blockers.push({ row: `field:${slug}`, msg: M.formatUnset, values: { field: label } });
	}
	const unsupported = fields.filter((f) => f.unsupported);
	if (unsupported.length > 0) {
		const names = unsupported.map((f) => f.label).join(", ");
		blockers.push({ row: null, msg: M.unsupportedField, values: { field: names } });
	}
	const mapped = Object.keys(rowsWith(rows, "field:")).length + state.newFields.length;
	if (mapped === 0) blockers.push({ row: null, msg: M.noFieldMapped });
	if (translation && rows.translationOf === undefined) {
		blockers.push({ row: "translationOf", msg: M.translationOfUnmapped });
	}
	blockers.push(...childBlockers(state));
	return blockers;
}

/**
 * What a child map leaves unchosen or unreadable (Task 42): its collection, then the field that
 * links each child to its parent, and a threshold that isn't a whole number from 0 to 100 (the
 * section keeps one as NaN). Map can't know the child collection's fields here, so the section
 * names a required field no column writes, and job creation refuses it.
 */
export function childBlockers(state: Pick<WizardState, "children">): Blocker[] {
	const blockers: Blocker[] = [];
	for (const [map, m] of Object.entries(state.children)) {
		if (m.collection === "")
			blockers.push({ row: null, msg: M.childCollectionUnset, values: { map } });
		else if (m.parent === "")
			blockers.push({ row: null, msg: M.childParentUnset, values: { map } });
		const p = m.maxPercent;
		if (p !== undefined && !(Number.isInteger(p) && p >= 0 && p <= 100)) {
			blockers.push({ row: null, msg: M.childThresholdInvalid, values: { map } });
		}
	}
	return blockers;
}

// --- Options' blockers ---

/**
 * What `templates/create` refuses in a name (`templateNameProblem`): empty, over
 * `TEMPLATE_NAME_MAX`, a space at either end, or a control or format character. Whether the name
 * is taken needs the saved templates, so the Options step checks that itself.
 */
export function templateNameRule(name: string): Blocker | null {
	const n = name.normalize("NFC");
	if (n.length === 0) return { row: null, msg: OPTIONS.nameNeeded };
	if (n.length > TEMPLATE_NAME_MAX || /^\s|\s$/u.test(n) || /[\p{Cc}\p{Cf}]/u.test(n)) {
		return { row: null, msg: OPTIONS.nameInvalid, values: { max: TEMPLATE_NAME_MAX } };
	}
	return null;
}

/**
 * The name Save as template starts from: a URL or saved source's name, an uploaded file's name
 * without its extension; "" for pasted text, which has none. A name in `taken` (the site's
 * templates; names are unique) gets the first free number: "Recipes API 2".
 */
export function defaultTemplateName(state: WizardState, taken: readonly string[]): string {
	const source = state.source;
	if (source === null || source.kind === "paste") return "";
	const label = source.kind === "upload" ? source.label.replace(/\.[^./]+$/, "") : source.label;
	const base = label
		.replace(/[\p{Cc}\p{Cf}]/gu, "")
		.normalize("NFC")
		.trim();
	if (base === "") return "";
	// Compared without case: the owner a name derives is lower case, so "feed" beside "Feed"
	// would share its owner.
	const key = (name: string) => name.normalize("NFC").toLowerCase();
	const used = new Set(taken.map(key));
	for (let n = 1; ; n++) {
		const suffix = n === 1 ? "" : ` ${n}`;
		const name = `${cut(base, TEMPLATE_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
		if (!used.has(key(name))) return name;
	}
}

/** `text` cut to at most `max` UTF-16 units (as `templateNameRule` counts), never mid-character. */
function cut(text: string, max: number): string {
	let out = "";
	for (const char of text) {
		if (out.length + char.length > max) break;
		out += char;
	}
	return out;
}

/**
 * Whether Options offers a save choice: always for a new draft, and for a saved template only
 * once it is edited. An unedited one runs as it is saved, so an earlier choice is moot.
 */
export function saveOffered(state: WizardState): boolean {
	return state.base === null || isEdited(state);
}

/**
 * What Options' choices leave unfinished, checked without the saved templates (review ruling):
 * Schedule with no date chosen (neither one date nor a feed key); more update fields than
 * `MAX_UPDATE_FIELDS`; and, while Options offers them, a new template's name `templates/create`
 * would refuse, or changes to save to the template that are not saved yet (`templateSaved` clears
 * that choice). Preview and Run stay closed while any holds, so the step bar cannot skip Options'
 * Next; so is an input Options' own checks refuse (`optionsInputInvalid`). Nothing a saved
 * template the engine accepted can hold is refused here: the engine reads
 * dates and timezones with Luxon, which the browser cannot match, so the Options step checks only
 * a timezone the user types.
 */
export function optionsBlockers(state: WizardState): Blocker[] {
	const { options, base } = state;
	const blockers: Blocker[] = [];
	if (options.status === "schedule") {
		const s = options.schedule;
		if (s === null || (s.kind === "feed" && s.from === "")) {
			blockers.push({ row: null, msg: OPTIONS.scheduleUnset });
		}
	}
	if (options.mode !== "create") {
		const names = new Set(mappingNamesOf(state.rows));
		const listed = new Set(options.updateFields.filter((n) => names.has(n)));
		if (listed.size > MAX_UPDATE_FIELDS) {
			blockers.push({
				row: null,
				msg: OPTIONS.updateFieldsTooMany,
				values: { max: MAX_UPDATE_FIELDS },
			});
		}
	}
	if (saveOffered(state)) {
		if (options.save.kind === "new") {
			const problem = templateNameRule(options.save.name);
			if (problem !== null) blockers.push(problem);
		} else if (options.save.kind === "update" && base !== null) {
			blockers.push({ row: null, msg: OPTIONS.saveUnsaved, values: { name: base.name } });
		}
	}
	if (state.optionsInputInvalid) blockers.push({ row: null, msg: OPTIONS.inputInvalid });
	return blockers;
}

// --- Navigation ---

/** A sample is usable with at least one key and one record (preflight F7). */
function usable(columns: SampleColumn[] | null): boolean {
	return columns !== null && columns.length > 0 && (columns[0]?.values.length ?? 0) > 0;
}

/**
 * Whether a step can be shown (preflight F2); once a run exists, only Run. Preview and Run also
 * need Options' choices finished (`optionsBlockers`), as the step bar can skip Options' Next.
 */
export function reachable(state: WizardState, step: StepId): boolean {
	if (step === "run") {
		if (state.run !== null) return true;
		return (state.dryRun?.total ?? 0) > 0 && optionsBlockers(state).length === 0;
	}
	if (state.run !== null) return false;
	switch (step) {
		case "source":
			return true;
		case "target":
			return usable(state.columns);
		case "map":
			return state.target !== null;
		case "options":
			return state.target !== null && state.rows.key !== undefined;
		case "preview":
			return (
				state.target !== null && state.rows.key !== undefined && optionsBlockers(state).length === 0
			);
	}
}

// --- Owner and job input ---

const OWNER_MAX = 100;

/**
 * The owner of the wizard's imports (Ruling 15): the template name lower-cased, each run of
 * characters outside `[a-z0-9]` turned into `-`, trimmed of `-` and cut to 100 characters; when
 * that is empty, or without a name, `wizard-<collection>-<locale>`.
 */
export function deriveOwner(p: {
	templateName: string | null;
	collection: string;
	locale: string;
}): string {
	const fromName = (p.templateName ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
	const owner = trimDashes(fromName.slice(0, OWNER_MAX));
	if (owner !== "") return owner;
	// Kept to `OWNER_PATTERN`'s characters, as a locale may hold others.
	const fallback = `wizard-${p.collection}-${p.locale}`.replace(/[^A-Za-z0-9._:-]+/g, "-");
	return trimDashes(fallback.slice(0, OWNER_MAX));
}

/** No `-` at either end, also after a cut (review ruling 8). */
function trimDashes(s: string): string {
	return s.replace(/^-+|-+$/g, "");
}

/** The typed owner, else one derived from the template's name (to save, or the base's). */
export function ownerOf(state: WizardState): string {
	if (state.options.owner !== null) return state.options.owner;
	const { save } = state.options;
	return deriveOwner({
		templateName: save.kind === "new" ? save.name : (state.base?.name ?? null),
		collection: state.target?.collection ?? "",
		locale: state.target?.locale ?? "",
	});
}

/** The draft's paged fetch: its format, records path and paging, or undefined without paging. */
export function pagedBlockOf(block: SourceBlock): PagedBlock | undefined {
	if (block.paging === undefined) return undefined;
	return {
		format: block.format,
		...(block.records === undefined ? {} : { records: block.records }),
		paging: block.paging,
	};
}

/**
 * The `sources/fetch` a dry run needs first (Task 32): the URL source again, with the draft's
 * source block, when its upload was fetched with another format, records path or paging (page 1
 * only, as the Source step fetches it; Ruling 34). Null when the upload already fits, and for
 * every other source.
 */
export function pagedFetchFor(state: WizardState): { id: string; source: SourceBlock } | null {
	const id = state.source?.sourceId;
	if (id === undefined || sameJson(pagedBlockOf(state.sourceBlock), state.source?.paged)) {
		return null;
	}
	return { id, source: state.sourceBlock };
}

/**
 * The `jobs/create` body. A dry run reads the chosen file; the real run reads the dry run's
 * upload, so it imports exactly what Preview showed (Coordinator's call 2), and the server takes
 * its record total from that dry run. An unedited saved template runs by ID and revision
 * (preflight F1); otherwise the draft runs inline. Both say they are the wizard's. A file fetched
 * from a URL source is linked to it (`linkSourceId`): the entries' Import panel names the source,
 * and the real run is the source's last import, so its next run of the same content is skipped.
 */
export function jobInput(state: WizardState, dryRun: boolean): CreateJobInput {
	const uploadId = dryRun ? state.source?.uploadId : state.dryRun?.uploadId;
	if (uploadId === undefined) {
		throw new Error(dryRun ? "No file is chosen yet" : "The dry run has not started yet");
	}
	const { base, options } = state;
	const sourceId = state.source?.sourceId;
	const template =
		base !== null && !isEdited(state)
			? { templateId: base.id, templateRevision: base.revision }
			: { template: toTemplate(state, ownerOf(state)) };
	return {
		uploadId,
		dryRun,
		...template,
		publish: options.status !== "draft",
		...(options.batchSize === null ? {} : { batchSize: options.batchSize }),
		journal: true,
		origin: "wizard",
		...(sourceId === undefined ? {} : { linkSourceId: sourceId }),
	};
}
