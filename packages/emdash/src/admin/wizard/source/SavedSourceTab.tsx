import { Button, Empty, Loader } from "@cloudflare/kumo";
import type { SourceRow } from "../../../plugin/sources.js";
import type { ProviderSuggest } from "../../../sources/provider.js";
import type { SourceKindInfo } from "../../api.js";
import { api } from "../../api.js";
import { describeError } from "../../errors.js";
import { isUrlKind, kindLabel, providerHost } from "../../home/sources/display.js";
import { useT } from "../../i18n.js";
import { guardKeyOf, readsDrafts } from "../../publish-warning.js";
import { useAllSources, useAllTemplates, useSourceKinds } from "../../queries.js";
import { M } from "./messages.js";
import { proposedFormat } from "./SourceSettings.js";
import type { TabProps } from "./SourceStep.js";
import { hostAndPath } from "./UrlTab.js";

/** Saved source: `sources/list`, then `sources/fetch { id }` for the one picked. */
export function SavedSourceTab({ busy, run, pick }: TabProps) {
	const t = useT();
	const sources = useAllSources();
	const templates = useAllTemplates();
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
								const { uploadId, bytes, contentType } = await api.fetchSource({ id: row.id });
								// A provider's form may name its output's format; read the kinds if not yet.
								const known = isUrlKind(row.kind)
									? undefined
									: (kinds.data ?? (await kinds.refetch()).data);
								// And hints for the suggester (connectors.md §2.8), kept with the source: only
								// the ones this core reads, as `suggest`'s input refuses any other.
								const hints = known?.find((k) => k.kind === row.kind)?.form?.suggest;
								const suggest = hints === undefined ? undefined : knownHints(hints);
								await pick(
									{
										kind: "saved",
										uploadId,
										label: row.name,
										bytes,
										...(isUrlKind(row.kind)
											? { sourceId: row.id }
											: { providerKind: row.kind as string }),
										// Which publish guard and default apply (connectors.md §2.18.5, D50, D72):
										// a draft mode, or the resource the config names.
										...(readsDrafts(row.kind, row.config) ||
										typeof row.config?.resource === "string"
											? { providerResource: guardKeyOf(row.kind, row.config) }
											: {}),
										...(suggest === undefined ? {} : { suggest }),
									},
									proposedFormat(row, templates.data, contentType, known),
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

/** The provider hints `suggest` reads (connectors.md §2.8); a newer provider's others are dropped. */
function knownHints(hints: ProviderSuggest): ProviderSuggest {
	return {
		...(hints.key === undefined ? {} : { key: hints.key }),
		...(hints.referenceMatch === undefined ? {} : { referenceMatch: hints.referenceMatch }),
		...(hints.html === undefined || hints.html.length === 0 ? {} : { html: hints.html }),
		...(hints.translationOf === undefined ? {} : { translationOf: hints.translationOf }),
	};
}
