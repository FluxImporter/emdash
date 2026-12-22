import { Badge, Banner, Button } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react";
import { useId } from "react";
import { type Msg, useT, type Values } from "../../../i18n.js";
import { COMPATIBLE, type MappingType } from "../../../limits.js";
import type { SampleColumn, SchemaField, TaxonomyInfo } from "../../../types.js";
import { keyOfSource } from "../../sample.js";
import type { RowId, RowMapping, RowMeta, ValueSource } from "../../state.js";
import { M } from "./messages.js";
import {
	BylineSettings,
	ChoiceSetting,
	FieldSettings,
	PublishedAtSettings,
	type Setter,
	SourceInput,
	TaxonomySettings,
} from "./settings.js";

/**
 * A row of the Map step as the detail panel shows it. There is no `publishAt` row: the schedule
 * is set in Options only (preflight F4). `publishedAt` is the entry's original published date
 * (template-format.md section 11), a top-level key with a date's format and timezone.
 */
export interface DetailRow {
	id: RowId;
	label: string;
	kind: "key" | "slug" | "publishedAt" | "field" | "taxonomy" | "bylines" | "translationOf";
	field?: SchemaField;
	taxonomy?: TaxonomyInfo;
}

const MAPPING_TYPES = Object.keys(COMPATIBLE) as MappingType[];

/** The mapping types that can write a field type, in `COMPATIBLE`'s order. */
export function compatibleTypes(fieldType: string): MappingType[] {
	return MAPPING_TYPES.filter((type) => COMPATIBLE[type].includes(fieldType));
}

function sourceOf(mapping: RowMapping | undefined): ValueSource | null {
	if (typeof mapping?.from === "string") return { from: mapping.from };
	if (typeof mapping?.expr === "string") return { expr: mapping.expr };
	return null;
}

/** The mapping's settings, without its `from` and `expr`. */
function settingsOf(mapping: RowMapping | undefined): Record<string, unknown> {
	if (mapping === undefined) return {};
	const { from: _from, expr: _expr, ...rest } = mapping;
	return rest;
}

/** The confidence bands (Global Constraints): high ≥ 0.8, medium ≥ 0.5, low below. */
function bandOf(confidence: number): Msg {
	if (confidence >= 0.8) return M.bandHigh;
	if (confidence >= 0.5) return M.bandMedium;
	return M.bandLow;
}

const ORIGINS: Record<Exclude<RowMeta["origin"], "user">, Msg> = {
	ai: M.originAi,
	name: M.originName,
	template: M.originTemplate,
};

/** A raw sample value as text: a string as it is, anything else as JSON. */
function shown(value: unknown): string {
	return typeof value === "string" ? value : JSON.stringify(value);
}

/** How many sample values the panel lists. */
const SAMPLES_SHOWN = 5;

/**
 * The Map step's detail panel for one row (spec "3. Map"): the source key or expression, the
 * field's mapping type and its settings, the raw sample values, and the suggestion's reasons.
 * Every change is written through `onChange` as the row's whole mapping.
 */
export function DetailPanel(p: {
	row: DetailRow;
	mapping: RowMapping | undefined;
	meta: RowMeta | undefined;
	columns: readonly SampleColumn[];
	onChange(m: RowMapping | null): void;
	/** "Keep it": ends the row's check and keeps its mapping. */
	onKeep(): void;
}) {
	// A new row starts with fresh controls (the source switch, drafts and refusals).
	return <Panel key={p.row.id} {...p} />;
}

function Panel({
	row,
	mapping,
	meta,
	columns,
	onChange,
	onKeep,
}: Parameters<typeof DetailPanel>[0]) {
	const t = useT();
	const headingId = useId();
	const field = row.kind === "field" ? row.field : undefined;
	const types = field === undefined ? [] : compatibleTypes(field.type);
	const source = sourceOf(mapping);
	const type =
		typeof mapping?.type === "string" && types.includes(mapping.type as MappingType)
			? (mapping.type as MappingType)
			: types[0];
	// The key the source reads: its `from`, or a quoted JSON path read with `expr`.
	const key = keyOfSource(source, columns);
	const column = key === null ? undefined : columns.find((c) => c.key === key);

	// A pick or an expression replaces the other and keeps the settings (a field's type too).
	const setSource = (next: ValueSource | null) => {
		if (next === null) return;
		const settings = mapping === undefined && type !== undefined ? { type } : settingsOf(mapping);
		onChange({ ...settings, ...next } as RowMapping);
	};
	const set: Setter = (key, value) => {
		if (mapping === undefined) return;
		const next: Record<string, unknown> = { ...mapping };
		if (value === undefined) delete next[key];
		else next[key] = value;
		onChange(next as RowMapping);
	};

	return (
		<section aria-labelledby={headingId} className="flex flex-col gap-4">
			<div className="flex min-w-0 flex-col">
				<span className="text-xs text-kumo-subtle">{t(M.selectedField)}</span>
				<h3
					id={headingId}
					className="truncate text-base font-semibold text-kumo-default"
					title={row.label}
				>
					{row.label}
				</h3>
				{row.kind === "publishedAt" ? (
					<p className="mt-1 text-sm text-kumo-subtle">{t(M.publishedAtHelp)}</p>
				) : null}
			</div>
			{/* A field no mapping can write takes no source; the Map row says why (Review Focus 5). */}
			{field !== undefined && type === undefined ? null : (
				<SourceInput
					legend={t(M.valueFrom)}
					keyLabel={t(M.sourceKey)}
					exprLabel={t(M.expressionInput)}
					value={source}
					columns={columns}
					onChange={setSource}
				/>
			)}
			{meta?.check === true && key !== null ? (
				<Review
					from={key}
					meta={meta}
					column={column}
					onKeep={onKeep}
					onRemove={() => onChange(null)}
				/>
			) : null}
			{mapping !== undefined && source !== null ? (
				<div className="space-y-3">
					{field !== undefined && type !== undefined ? (
						<>
							<ChoiceSetting
								label={t(M.mappingType)}
								value={type}
								options={types.map((value) => ({ value, label: t(M.types[value]) }))}
								// A new type keeps only the source: the old settings may not apply.
								onChange={(next) => {
									if (next !== type) onChange({ ...source, type: next } as RowMapping);
								}}
							/>
							<FieldSettings
								type={type}
								field={field}
								mapping={mapping}
								columns={columns}
								column={column}
								set={set}
							/>
						</>
					) : null}
					{row.kind === "taxonomy" && row.taxonomy !== undefined ? (
						<TaxonomySettings taxonomy={row.taxonomy} mapping={mapping} set={set} />
					) : null}
					{row.kind === "bylines" ? <BylineSettings mapping={mapping} set={set} /> : null}
					{row.kind === "publishedAt" ? (
						<PublishedAtSettings mapping={mapping} column={column} set={set} />
					) : null}
				</div>
			) : null}
			{source !== null ? <Samples column={column} /> : null}
			{meta !== undefined ? <Suggestion meta={meta} /> : null}
		</section>
	);
}

/** How many of the key's values the review banner quotes, and how much of each. */
const REVIEW_VALUES = 3;
const REVIEW_VALUE_MAX = 40;

/** What a row to check asks the user to look at (StepMap.dc.html), by why it is checked. */
function reviewLead(meta: RowMeta, missing: boolean): Msg {
	if (missing) return M.reviewMissing;
	const low = meta.confidence !== undefined && meta.confidence < 0.5;
	if (meta.origin === "ai") return low ? M.reviewAiLow : M.reviewAiFormat;
	if (meta.origin === "name") return low ? M.reviewNameLow : M.reviewNameFormat;
	return M.reviewKey;
}

/**
 * A row to check, in the detail panel (StepMap.dc.html): why, the key's first values, then
 * "Keep it", which ends the check, or "Remove the key", which clears the row.
 */
function Review(p: {
	from: string;
	meta: RowMeta;
	column: SampleColumn | undefined;
	onKeep(): void;
	onRemove(): void;
}) {
	const t = useT();
	const { i18n } = useLingui();
	const id = useId();
	const values = (p.column?.values ?? [])
		.filter((v) => v !== undefined && v !== null && shown(v).trim() !== "")
		.slice(0, REVIEW_VALUES)
		.map((v) => {
			const text = shown(v);
			return text.length > REVIEW_VALUE_MAX ? `${text.slice(0, REVIEW_VALUE_MAX - 1)}…` : text;
		});
	const lead = t(reviewLead(p.meta, p.column === undefined), { key: p.from });
	const list = new Intl.ListFormat(i18n.locale || "en", { type: "unit", style: "short" });
	const text =
		values.length === 0 ? lead : `${lead} ${t(M.reviewValues, { values: list.format(values) })}`;
	return (
		<div className="flex flex-col gap-2">
			<Banner id={id} variant="alert" size="sm" description={text} />
			<div className="flex flex-wrap gap-2">
				<Button variant="secondary" size="sm" aria-describedby={id} onClick={p.onKeep}>
					{t(M.keepIt)}
				</Button>
				<Button variant="ghost" size="sm" aria-describedby={id} onClick={p.onRemove}>
					{t(M.removeTheKey)}
				</Button>
			</div>
		</div>
	);
}

/** The chosen key's raw values; Preview shows them converted (plan Ruling 6). */
function Samples(p: { column: SampleColumn | undefined }) {
	const t = useT();
	const headingId = useId();
	const values = (p.column?.values ?? []).filter((v) => v !== undefined).slice(0, SAMPLES_SHOWN);
	return (
		<div className="space-y-2">
			{p.column !== undefined ? (
				<>
					<h4 id={headingId} className="text-sm font-medium">
						{t(M.sampleValues)}
					</h4>
					{values.length === 0 ? (
						<p className="text-sm text-kumo-subtle">{t(M.noSampleValues)}</p>
					) : (
						<ul aria-labelledby={headingId} className="space-y-1 text-sm">
							{values.map((value, i) => {
								const text = shown(value);
								return (
									// biome-ignore lint/suspicious/noArrayIndexKey: samples are fixed and may repeat.
									<li key={i} className="truncate" title={text}>
										{text === "" ? t(M.emptyValue) : text}
									</li>
								);
							})}
						</ul>
					)}
				</>
			) : null}
			<p className="text-sm text-kumo-subtle">{t(M.previewNote)}</p>
		</div>
	);
}

/**
 * A row's badge text (Global Constraints): "AI · high", "Name · medium", "Template"; null for a
 * row the user mapped. Pass `useT()`'s function. The "check" badge is `meta.check`, shown with
 * `M.check` from this folder's messages.
 */
export function badgeText(t: (msg: Msg, values?: Values) => string, meta: RowMeta): string | null {
	const { origin, confidence } = meta;
	if (origin === "user") return null;
	if (confidence === undefined || origin === "template") return t(ORIGINS[origin]);
	return t(M.badge, { origin: t(ORIGINS[origin]), band: t(bandOf(confidence)) });
}

/** The suggestion's origin and confidence as text, "check", and its rationale (F28). */
function Suggestion(p: { meta: RowMeta }) {
	const t = useT();
	const { rationale, check } = p.meta;
	const label = badgeText(t, p.meta);
	if (label === null && !check && rationale === undefined) return null;
	return (
		<div className="space-y-2">
			<div className="flex items-center gap-2">
				{label === null ? null : <Badge variant="secondary">{label}</Badge>}
				{check ? <Badge variant="orange">{t(M.check)}</Badge> : null}
			</div>
			{rationale === undefined || rationale === "" ? null : (
				<p className="text-sm text-kumo-subtle">{rationale}</p>
			)}
		</div>
	);
}
