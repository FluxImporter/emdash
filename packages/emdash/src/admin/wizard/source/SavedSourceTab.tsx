import { Button, Empty, Loader } from "@cloudflare/kumo";
import type { SourceRow } from "../../../plugin/sources.js";
import type { SourceFormat } from "../../../sources/reader.js";
import type { SourceKindInfo } from "../../api.js";
import { api } from "../../api.js";
import { describeError } from "../../errors.js";
import { isUrlKind, kindLabel, providerHost } from "../../home/sources/display.js";
import { useT } from "../../i18n.js";
import { useAllSources, useSourceKinds } from "../../queries.js";
import { M } from "./messages.js";
import { formatOfUrl } from "./SourceSettings.js";
import type { TabProps } from "./SourceStep.js";
import { hostAndPath } from "./UrlTab.js";

/**
 * The format a saved source's file is read in, when its address names one: a URL's path, a file
 * connector's `config.path`. SQL Server's output is always JSON Lines (connectors.md §1).
 */
function formatOfSource(row: SourceRow): SourceFormat | null {
	if (isUrlKind(row.kind)) return formatOfUrl(row.url ?? "");
	if (row.kind === "sqlserver") return "jsonl";
	const path = row.config?.path;
	return typeof path === "string" ? formatOfUrl(path) : null;
}

/** Saved source: `sources/list`, then `sources/fetch { id }` for the one picked. */
export function SavedSourceTab({ busy, run, pick }: TabProps) {
	const t = useT();
	const sources = useAllSources();
	// A provider's source is named with its kind's label, read only when there is one.
	const kinds = useSourceKinds(sources.data?.some((row) => !isUrlKind(row.kind)) ?? false);
	const label = (row: SourceRow, known: readonly SourceKindInfo[] | undefined) =>
		isUrlKind(row.kind)
			? row.name
			: t(M.nameWithKind, { name: row.name, kind: kindLabel(row.kind as string, known) });
	if (sources.isPending) return <Loader aria-label={t(M.loadingSources)} />;
	if (sources.isError) {
		const { msg, values } = describeError(sources.error);
		return (
			<p role="alert" className="text-kumo-danger">
				{t(msg, values)}
			</p>
		);
	}
	if (sources.data.length === 0) {
		return <Empty size="sm" title={t(M.noSources)} description={t(M.noSourcesHint)} />;
	}
	return (
		<ul className="divide-y divide-kumo-line rounded-lg border border-kumo-hairline bg-kumo-base">
			{sources.data.map((row) => (
				<li key={row.id} className="flex items-center justify-between gap-3 px-4 py-3">
					<div className="min-w-0">
						<p className="truncate font-semibold" title={label(row, kinds.data)}>
							{label(row, kinds.data)}
						</p>
						<p className="truncate font-mono text-sm text-kumo-subtle">
							{isUrlKind(row.kind) ? hostAndPath(row.url ?? "") : providerHost(row)}
						</p>
						{row.lastError !== undefined ? (
							<p className="text-sm text-kumo-danger">{t(M.lastFetchFailed)}</p>
						) : row.lastFetch === undefined ? (
							<p className="text-sm text-kumo-subtle">{t(M.neverFetched)}</p>
						) : null}
					</div>
					<Button
						variant="secondary"
						disabled={busy}
						aria-label={t(M.useSource, { name: row.name })}
						onClick={() =>
							run(async () => {
								const { uploadId, bytes } = await api.fetchSource({ id: row.id });
								await pick(
									{
										kind: "saved",
										uploadId,
										label: row.name,
										bytes,
										...(isUrlKind(row.kind) ? { sourceId: row.id } : {}),
									},
									formatOfSource(row),
								);
							})
						}
					>
						{t(M.use)}
					</Button>
				</li>
			))}
		</ul>
	);
}
