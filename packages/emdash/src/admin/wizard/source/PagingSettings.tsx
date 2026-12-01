import { Select } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react";
import { useT } from "../../i18n.js";
import { PAGING_DEFAULT_PAGES, PAGING_MAX_PAGES, PAGING_MAX_SIZE } from "../../limits.js";
import type { SourceBlock } from "../../types.js";
import type { SourceChoice } from "../state.js";
import { M } from "./messages.js";
import { TextSetting } from "./SourceSettings.js";

type Paging = NonNullable<SourceBlock["paging"]>;
type Kind = Paging["kind"] | "none";

const KINDS: readonly Kind[] = ["none", "link", "next", "page", "offset"];
/** The kinds a format can use: a next URL is read from a JSON document (Ruling 33). */
const kindsFor = (format: SourceBlock["format"]) =>
	format === "jsonl" ? KINDS.filter((k) => k !== "next") : KINDS;
const KIND_LABELS = {
	none: M.pagingNone,
	link: M.pagingLink,
	next: M.pagingNext,
	page: M.pagingPage,
	offset: M.pagingOffset,
} as const;

/** A new kind's paging, with the defaults most APIs use, keeping `maxPages`. */
function pagingOf(kind: Exclude<Kind, "none">, maxPages: number | undefined): Paging {
	const max = maxPages === undefined ? {} : { maxPages };
	switch (kind) {
		case "link":
			return { kind, ...max };
		case "next":
			return { kind, path: "next", ...max };
		case "page":
			return { kind, param: "page", ...max };
		case "offset":
			return { kind, param: "offset", size: 100, ...max };
	}
}

/** An integer from `min` to `max`, or null for other text; empty text is `undefined`. */
function integerOf(text: string, min: number, max: number): number | undefined | null {
	if (text === "") return undefined;
	if (!/^\d+$/.test(text)) return null;
	const n = Number(text);
	return n >= min && n <= max ? n : null;
}

/** Whether the Pages section applies: a URL source read as JSON or JSON Lines. */
export function offersPaging(choice: SourceChoice | null, block: SourceBlock): boolean {
	if (choice === null || (block.format !== "json" && block.format !== "jsonl")) return false;
	return choice.sourceId !== undefined;
}

/**
 * "Pages": the template's `source.paging` for a URL source (Task 32, template-format.md §10). A
 * change needs no new sample: the sample is page 1 either way. A value out of range is left out
 * of the template; the field keeps showing it, marked invalid with what it needs (Ruling 34).
 */
export function PagingSettings(props: {
	block: SourceBlock;
	busy: boolean;
	onChange(block: SourceBlock): void;
}) {
	const t = useT();
	const { i18n } = useLingui();
	const grouped = (n: number) => new Intl.NumberFormat(i18n.locale || "en").format(n);
	const { block, onChange } = props;
	const paging = block.paging;
	const kind: Kind = paging?.kind ?? "none";
	const set = (next: Paging | undefined) => {
		const { paging: _old, ...rest } = block;
		onChange(next === undefined ? rest : { ...rest, paging: next });
	};
	const range = (min: number, max: number) =>
		t(M.pagingRange, { min: grouped(min), max: grouped(max) });
	/** Applies a whole number from `min` to `max`, or says what the field needs. */
	const number = (
		text: string,
		min: number,
		max: number,
		apply: (n: number | undefined) => void,
		needs: string = range(min, max),
	): string | undefined => {
		const n = integerOf(text, min, max);
		if (n === null) return needs;
		apply(n);
		return undefined;
	};
	const kinds = kindsFor(block.format);
	const without = <K extends string>(p: Paging, key: K) => {
		const { [key]: _drop, ...rest } = p as Paging & Record<K, unknown>;
		return rest as Paging;
	};

	return (
		<fieldset className="min-w-0 space-y-3 rounded-lg border border-kumo-hairline p-4">
			<legend className="px-1 font-semibold">{t(M.pages)}</legend>
			<p className="text-sm text-kumo-subtle">{t(M.pagesHint)}</p>
			<div className="grid gap-3 md:grid-cols-2">
				<Select
					label={t(M.pagingKind)}
					disabled={props.busy}
					value={kind}
					onValueChange={(v: unknown) => {
						const next = kinds.find((k) => k === v);
						if (next === undefined || next === kind) return;
						set(next === "none" ? undefined : pagingOf(next, paging?.maxPages));
					}}
					items={kinds.map((k) => ({ value: k, label: t(KIND_LABELS[k]) }))}
				>
					{kinds.map((k) => (
						<Select.Option key={k} value={k}>
							{t(KIND_LABELS[k])}
						</Select.Option>
					))}
				</Select>
				{paging?.kind === "next" ? (
					<TextSetting
						disabled={props.busy}
						label={t(M.pagingPath)}
						description={t(M.pagingPathHint)}
						value={paging.path}
						onCommit={(path) => {
							if (path === "") return t(M.pagingRequired);
							set({ ...paging, path });
						}}
					/>
				) : null}
				{paging?.kind === "page" || paging?.kind === "offset" ? (
					<TextSetting
						disabled={props.busy}
						label={t(paging.kind === "page" ? M.pagingPageParam : M.pagingOffsetParam)}
						description={t(M.pagingParamHint)}
						value={paging.param}
						onCommit={(param) => {
							if (param === "") return t(M.pagingRequired);
							if (paging.kind === "offset" && param === paging.sizeParam) {
								return t(M.pagingNotSizeParam);
							}
							set({ ...paging, param });
						}}
					/>
				) : null}
				{paging?.kind === "page" ? (
					<TextSetting
						disabled={props.busy}
						type="number"
						min={0}
						label={t(M.pagingStart)}
						description={t(M.pagingStartHint)}
						value={paging.start === undefined ? "" : String(paging.start)}
						onCommit={(text) =>
							number(
								text,
								0,
								Number.MAX_SAFE_INTEGER,
								(start) =>
									set(start === undefined ? without(paging, "start") : { ...paging, start }),
								t(M.pagingStartRange),
							)
						}
					/>
				) : null}
				{paging?.kind === "offset" ? (
					<>
						<TextSetting
							disabled={props.busy}
							type="number"
							max={PAGING_MAX_SIZE}
							label={t(M.pagingSize)}
							description={t(M.pagingSizeHint, { max: grouped(PAGING_MAX_SIZE) })}
							value={String(paging.size)}
							onCommit={(text) =>
								// The size is required: empty text is out of range too.
								number(text === "" ? "0" : text, 1, PAGING_MAX_SIZE, (size) => {
									if (size !== undefined) set({ ...paging, size });
								})
							}
						/>
						<TextSetting
							disabled={props.busy}
							label={t(M.pagingSizeParam)}
							description={t(M.pagingSizeParamHint)}
							value={paging.sizeParam ?? ""}
							onCommit={(sizeParam) => {
								if (sizeParam === "") set(without(paging, "sizeParam"));
								else if (sizeParam === paging.param) return t(M.pagingNotParam);
								else set({ ...paging, sizeParam });
							}}
						/>
					</>
				) : null}
				{paging === undefined ? null : (
					<TextSetting
						disabled={props.busy}
						type="number"
						max={PAGING_MAX_PAGES}
						label={t(M.pagingMax)}
						description={t(M.pagingMaxHint, {
							max: grouped(PAGING_MAX_PAGES),
							default: PAGING_DEFAULT_PAGES,
						})}
						value={paging.maxPages === undefined ? "" : String(paging.maxPages)}
						onCommit={(text) =>
							number(text, 1, PAGING_MAX_PAGES, (maxPages) =>
								set(maxPages === undefined ? without(paging, "maxPages") : { ...paging, maxPages }),
							)
						}
					/>
				)}
			</div>
		</fieldset>
	);
}
