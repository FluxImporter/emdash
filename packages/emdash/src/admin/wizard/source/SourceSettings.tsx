import { Input, Select } from "@cloudflare/kumo";
import { type ChangeEvent, type KeyboardEvent, useEffect, useState } from "react";
import type { SourceRow } from "../../../plugin/sources.js";
import type { TemplateSummary } from "../../../plugin/templates.js";
import type { SourceFormat } from "../../../sources/reader.js";
import type { SourceKindInfo } from "../../api.js";
import { isUrlKind } from "../../home/sources/display.js";
import { type Msg, useT } from "../../i18n.js";
import { SOURCE_FORMATS } from "../../limits.js";
import type { SourceBlock } from "../../types.js";
import type { SourceChoice } from "../state.js";
import { M } from "./messages.js";

/** Each format's name in the format selects. */
export const FORMAT_LABELS: Readonly<Record<SourceFormat, Msg>> = {
	csv: M.formatCsv,
	json: M.formatJson,
	jsonl: M.formatJsonl,
	xml: M.formatXml,
	xlsx: M.formatXlsx,
};

/** The formats `sources/paste` reads: a workbook is binary, so it can only be uploaded. */
export const PASTE_FORMATS = SOURCE_FORMATS.filter(
	(f): f is Exclude<SourceFormat, "xlsx"> => f !== "xlsx",
);

const EXTENSIONS: Readonly<Record<string, SourceFormat>> = {
	csv: "csv",
	json: "json",
	jsonl: "jsonl",
	ndjson: "jsonl",
	xml: "xml",
	xlsx: "xlsx",
};

/** The upload input's `accept`: every extension a format is detected from. */
export const ACCEPT = Object.keys(EXTENSIONS)
	.map((ext) => `.${ext}`)
	.join(",");

/** The format a file name or URL path's extension names (`.ndjson` and `.jsonl` → `jsonl`). */
export function formatOf(path: string): SourceFormat | null {
	const ext = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase();
	return ext !== undefined && Object.hasOwn(EXTENSIONS, ext) ? (EXTENSIONS[ext] ?? null) : null;
}

/** A URL source's format, from its path's extension; null when the path names none. */
export function formatOfUrl(url: string): SourceFormat | null {
	let path = url;
	try {
		path = new URL(url).pathname;
	} catch {
		// Not a URL: read the text as a path.
	}
	return formatOf(path);
}

/**
 * The formats a response's media type names (docs/shared/connectors.md §1). Not
 * `application/json-seq`: its records start with RS (0x1E), which the JSON Lines reader doesn't
 * strip.
 */
const CONTENT_TYPES: Readonly<Record<string, SourceFormat>> = {
	"application/jsonl": "jsonl",
	"application/x-ndjson": "jsonl",
	"application/jsonlines": "jsonl",
	"application/x-jsonlines": "jsonl",
	"application/json": "json",
	"text/csv": "csv",
	"application/csv": "csv",
	"application/xml": "xml",
	"text/xml": "xml",
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};

/**
 * The format a URL source's response's `Content-Type` names (`sources/fetch`'s `contentType`),
 * parameters and case ignored; null when it names none. A `+json` or `+xml` type
 * (`application/feed+json`, `application/rss+xml`) is JSON or XML. Relay answers
 * `application/jsonl`, at an address with no extension.
 */
export function formatOfContentType(contentType: string | undefined): SourceFormat | null {
	const type = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
	if (Object.hasOwn(CONTENT_TYPES, type)) return CONTENT_TYPES[type] ?? null;
	if (type.endsWith("+json")) return "json";
	return type.endsWith("+xml") ? "xml" : null;
}

/** A fetched URL's format: its path's extension, else its response's `Content-Type`. */
export function formatOfFetchedUrl(url: string, contentType: string | undefined) {
	return formatOfUrl(url) ?? formatOfContentType(contentType);
}

/**
 * The format a saved source's file is read in, when its address names one: a URL's path, a file
 * connector's `config.path`. SQL Server's output is always JSON Lines (connectors.md §1), even
 * from a Pro plugin older than 0.12.0, whose form names no format.
 */
function formatOfSource(row: SourceRow): SourceFormat | null {
	if (isUrlKind(row.kind)) return formatOfUrl(row.url ?? "");
	if (row.kind === "sqlserver") return "jsonl";
	const path = row.config?.path;
	return typeof path === "string" ? formatOfUrl(path) : null;
}

/**
 * The format a saved source is proposed in: the one its provider's form names (`form.format`,
 * from `kinds`: the provider's output always has it, connectors.md §2.8), else the one its last
 * import read it in (`format`), else the one its address names, else its last import's saved
 * template's (from the templates list, for sources last imported before 0.11.0), else the one its
 * fetch's `Content-Type` names (`contentType`). A format an import used wins over a server's
 * label, which is often generic (NDJSON sent as `application/json`). Null when none says: CSV is
 * then assumed.
 */
export function proposedFormat(
	row: SourceRow,
	templates: readonly TemplateSummary[] | undefined,
	contentType?: string,
	kinds?: readonly SourceKindInfo[],
): SourceFormat | null {
	const formFormat = isUrlKind(row.kind)
		? undefined
		: kinds?.find((k) => k.kind === row.kind)?.form?.format;
	if (formFormat !== undefined) return formFormat;
	if (row.format !== undefined) return row.format;
	const named = formatOfSource(row);
	if (named !== null) return named;
	const last = row.lastImport?.template;
	const imported =
		last !== undefined && "id" in last
			? (templates?.find((x) => x.id === last.id)?.format ?? null)
			: null;
	return imported ?? formatOfContentType(contentType);
}

interface Settings {
	format: SourceFormat;
	records?: string | undefined;
	sheet?: string | number | undefined;
	headerRow?: number | undefined;
	filter?: string | undefined;
	paging?: SourceBlock["paging"];
}

/**
 * A source block with only the settings its format takes (`checkSource`): `records` for JSON and
 * XML, `sheet` and `headerRow` for XLSX, `paging` for JSON and JSON Lines, `filter` for every
 * format. Empty settings are left out.
 */
export function blockOf(s: Settings): SourceBlock {
	const block: SourceBlock = { format: s.format };
	if ((s.format === "json" || s.format === "xml") && s.records) block.records = s.records;
	// A next URL is read from a JSON document, which JSON Lines has none of (Ruling 33).
	if (s.paging && (s.format === "json" || (s.format === "jsonl" && s.paging.kind !== "next"))) {
		block.paging = s.paging;
	}
	if (s.format === "xlsx") {
		if (s.sheet !== undefined && s.sheet !== "") block.sheet = s.sheet;
		if (s.headerRow !== undefined) block.headerRow = s.headerRow;
	}
	if (s.filter) block.filter = s.filter;
	return block;
}

/** A sheet number when the text is one, else the sheet's name. */
function sheetOf(text: string): string | number {
	return /^[1-9]\d*$/.test(text) ? Number(text) : text;
}

function headerRowOf(text: string): number | undefined {
	return /^\d+$/.test(text) ? Number(text) : undefined;
}

/**
 * A text setting, committed on blur or Enter. `onCommit` may refuse the value by returning why:
 * the field keeps it, marked invalid with that text, until a value is accepted.
 */
export function TextSetting(props: {
	label: string;
	description: string;
	value: string;
	type?: "text" | "number";
	/** A number's least value: 1 when not given. */
	min?: number;
	max?: number;
	disabled: boolean;
	/** A string returned is why the value was refused. */
	onCommit(value: string): unknown;
}) {
	const [draft, setDraft] = useState(props.value);
	const [error, setError] = useState<string | undefined>(undefined);
	useEffect(() => {
		setDraft(props.value);
		setError(undefined);
	}, [props.value]);
	const commit = () => {
		const value = draft.trim();
		const refused = value === props.value ? undefined : props.onCommit(value);
		setError(typeof refused === "string" ? refused : undefined);
	};
	return (
		<Input
			label={props.label}
			description={props.description}
			{...(error === undefined ? {} : { error })}
			type={props.type ?? "text"}
			{...(props.type === "number" ? { min: props.min ?? 1 } : {})}
			{...(props.type === "number" && props.max !== undefined ? { max: props.max } : {})}
			value={draft}
			disabled={props.disabled}
			onChange={(e: ChangeEvent<HTMLInputElement>) => setDraft(e.target.value)}
			onBlur={commit}
			onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
				if (e.key === "Enter") commit();
			}}
		/>
	);
}

/**
 * How the chosen data is read ("How to read it"): its format (detected, and overridable) and the
 * template's `source` settings for that format. Every change re-samples. The row filter is
 * `RowFilter`, beside it.
 */
export function SourceSettings(props: {
	choice: SourceChoice;
	block: SourceBlock;
	/** Neither the address nor the server's answer (`Content-Type`) named a format: CSV is assumed. */
	assumed: boolean;
	/**
	 * A request is running: nothing can change until it answers, so no sample starts that could
	 * answer after (and overwrite) a template's settings.
	 */
	busy: boolean;
	onChange(block: SourceBlock): void;
}) {
	const t = useT();
	const { block, onChange } = props;
	const formats = props.choice.kind === "paste" ? PASTE_FORMATS : SOURCE_FORMATS;
	const set = (patch: Partial<Settings>) => onChange(blockOf({ ...block, ...patch }));
	return (
		<section className="flex min-w-0 flex-1 flex-col gap-3">
			<h3 className="font-semibold">{t(M.settings)}</h3>
			<div className="grid gap-3 md:grid-cols-2">
				<Select
					label={t(M.format)}
					disabled={props.busy}
					{...(props.assumed ? { description: t(M.formatAssumed) } : {})}
					value={block.format}
					onValueChange={(v: unknown) => {
						const format = formats.find((f) => f === v);
						if (format !== undefined && format !== block.format) set({ format });
					}}
					items={formats.map((f) => ({ value: f, label: t(FORMAT_LABELS[f]) }))}
				>
					{formats.map((f) => (
						<Select.Option key={f} value={f}>
							{t(FORMAT_LABELS[f])}
						</Select.Option>
					))}
				</Select>
				{block.format === "json" || block.format === "xml" ? (
					<TextSetting
						disabled={props.busy}
						label={t(M.records)}
						description={t(block.format === "json" ? M.recordsJsonHint : M.recordsXmlHint)}
						value={block.records ?? ""}
						onCommit={(records) => set({ records })}
					/>
				) : null}
				{block.format === "xlsx" ? (
					<>
						<TextSetting
							disabled={props.busy}
							label={t(M.sheet)}
							description={t(M.sheetHint)}
							value={block.sheet === undefined ? "" : String(block.sheet)}
							onCommit={(text) => set({ sheet: text === "" ? undefined : sheetOf(text) })}
						/>
						<TextSetting
							disabled={props.busy}
							label={t(M.headerRow)}
							description={t(M.headerRowHint)}
							type="number"
							value={block.headerRow === undefined ? "" : String(block.headerRow)}
							onCommit={(text) => set({ headerRow: headerRowOf(text) })}
						/>
					</>
				) : null}
			</div>
		</section>
	);
}

/** The row filter: the template's `source.filter`, a JSONata expression. A change re-samples. */
export function RowFilter(props: {
	block: SourceBlock;
	busy: boolean;
	onChange(block: SourceBlock): void;
}) {
	const t = useT();
	const { block, onChange } = props;
	return (
		<TextSetting
			disabled={props.busy}
			label={t(M.filter)}
			description={t(M.filterHint)}
			value={block.filter ?? ""}
			onCommit={(filter) => onChange(blockOf({ ...block, filter }))}
		/>
	);
}
