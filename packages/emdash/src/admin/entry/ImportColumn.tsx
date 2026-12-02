import type { ContentListColumnCellContext } from "@emdash-cms/admin";
import { useLingui } from "@lingui/react";
import { useQuery } from "@tanstack/react-query";
import type { EntryInfo } from "../../plugin/entry-info.js";
import { api } from "../api.js";
import { whenLabel } from "../home/shared/When.js";
import { useT } from "../i18n.js";
import { queryKeys } from "../queries.js";
import { importedLine, M, STATUS } from "./messages.js";

/** The most entries one `entries/info` call takes (`ENTRY_INFO_MAX_IDS`). */
const BATCH = 100;

/** The page's imports, `BATCH` entries per call (one call for any page EmDash shows). */
async function loadPage(
	collection: string,
	locale: string,
	ids: readonly string[],
): Promise<Record<string, EntryInfo>> {
	const batches: string[][] = [];
	for (let i = 0; i < ids.length; i += BATCH) batches.push(ids.slice(i, i + BATCH));
	const answers = await Promise.all(
		batches.map((batch) => api.entriesInfo({ collection, locale, ids: batch })),
	);
	return Object.assign({}, ...answers) as Record<string, EntryInfo>;
}

/** A dash, with what it stands for said to screen readers only. */
function Dash(props: { label: string }) {
	return (
		<span className="text-kumo-subtle">
			<span aria-hidden="true">-</span>
			<span className="sr-only">{props.label}</span>
		</span>
	);
}

/**
 * The content list's "Last import" cell (Task 35): when the entry's latest import ran and what it
 * did. Every cell of a page asks under one query key (the page's IDs, collection and locale), so
 * the page makes one request, as the docs' column example does.
 */
export function ImportColumn(props: ContentListColumnCellContext) {
	const { item, visibleItems, collection } = props;
	const t = useT();
	const { i18n } = useLingui();
	const locale = props.locale ?? item.locale;
	// The entries of this cell's locale (all of the page's on a list of one locale).
	const ids = visibleItems.filter((v) => (props.locale ?? v.locale) === locale).map((v) => v.id);
	const query = useQuery({
		queryKey: queryKeys.entriesInfo(collection, locale, ids),
		queryFn: () => loadPage(collection, locale, ids),
		retry: false,
	});
	if (query.isPending) return <Dash label={t(M.cellLoading)} />;
	if (query.isError) return <Dash label={t(M.unavailable)} />;
	const info = query.data[item.id];
	if (info === undefined) return <Dash label={t(M.notImported)} />;
	const when = whenLabel(info.at, Date.now(), i18n.locale || "en", t);
	const status = t(STATUS[info.status]);
	return (
		<span
			className="whitespace-nowrap"
			title={t(importedLine(info), { template: info.template, when, status })}
		>
			{t(M.cell, { when, status })}
		</span>
	);
}
