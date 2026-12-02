import { Banner, Button, Link, Loader } from "@cloudflare/kumo";
import type { ContentEditorPanelContext } from "@emdash-cms/admin";
import { useLingui } from "@lingui/react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { EntryInfo } from "../../plugin/entry-info.js";
import { api } from "../api.js";
import { ApiError } from "../api-error.js";
import { describeError } from "../errors.js";
import { rerunInput } from "../home/jobs/actions.js";
import { runUrl } from "../home/links.js";
import { whenLabel } from "../home/shared/When.js";
import { useT, type Values } from "../i18n.js";
import { M as SHARED } from "../messages.js";
import { queryKeys } from "../queries.js";
import { importedLine, M, STATUS } from "./messages.js";

/**
 * The entry's import panel (Task 35), a section of a saved entry's settings sidebar: which
 * template imported the entry, its last run and that run's status, a link to the run's log, and
 * "Re-import this entry", which starts a dry run of the entry's record alone (`onlyKey`) and links
 * to it. The Run screen imports that dry run for real (`dryRunOf`). The editor is left in place,
 * so unsaved edits are never lost to a navigation.
 */

/** How long the visibility check's answer serves the panel's own read. */
const FRESH_MS = 5000;
const recent = new Map<string, { at: number; answer: Promise<EntryInfo | null> }>();

/**
 * One entry's import, or null when the importer never wrote it. The visibility check and the
 * panel ask one after the other; within `FRESH_MS` they share one request.
 */
export function loadEntryInfo(
	collection: string,
	locale: string,
	id: string,
): Promise<EntryInfo | null> {
	const now = Date.now();
	for (const [key, hit] of recent) if (now - hit.at >= FRESH_MS) recent.delete(key);
	const key = JSON.stringify([collection, locale, id]);
	const hit = recent.get(key);
	if (hit !== undefined) return hit.answer;
	const answer = api.entriesInfo({ collection, locale, ids: [id] }).then((r) => r[id] ?? null);
	recent.set(key, { at: now, answer });
	// A failure is never served again.
	answer.catch(() => {
		if (recent.get(key)?.answer === answer) recent.delete(key);
	});
	return answer;
}

/** The entry's own locale; the host's resolved locale for an entry without one. */
const localeOf = (ctx: Pick<ContentEditorPanelContext, "entry" | "locale">) =>
	ctx.entry.locale || ctx.locale || "";

/** Shown only for an entry the importer wrote (the host hides it while this is pending). */
export async function importPanelVisible(ctx: ContentEditorPanelContext): Promise<boolean> {
	return (await loadEntryInfo(ctx.collection, localeOf(ctx), ctx.entry.id)) !== null;
}

export function ImportPanel(ctx: ContentEditorPanelContext) {
	const t = useT();
	const { collection, entry } = ctx;
	const locale = localeOf(ctx);
	const query = useQuery({
		queryKey: queryKeys.entryInfo(collection, locale, entry.id),
		queryFn: () => loadEntryInfo(collection, locale, entry.id),
		retry: false,
	});
	if (query.isPending) {
		return (
			<div role="status" aria-label={t(M.loading)}>
				<Loader size="sm" />
			</div>
		);
	}
	if (query.isError) {
		return (
			<div className="flex flex-col gap-2">
				<p role="alert" className="text-sm">
					{t(M.loadFailed)}
				</p>
				<Button variant="secondary" size="sm" onClick={() => void query.refetch()}>
					{t(SHARED.tryAgain)}
				</Button>
			</div>
		);
	}
	if (query.data === null) return <p className="text-sm text-kumo-subtle">{t(M.none)}</p>;
	return <ImportInfo info={query.data} />;
}

function ImportInfo(props: { info: EntryInfo }) {
	const { info } = props;
	const t = useT();
	const { i18n } = useLingui();
	const values: Values = {
		template: info.template,
		when: whenLabel(info.at, Date.now(), i18n.locale || "en", t),
		status: t(STATUS[info.status]),
	};
	return (
		<div className="flex min-w-0 flex-col gap-3 text-sm">
			<p className="text-kumo-default">{t(importedLine(info), values)}</p>
			{info.schedule === undefined ? null : (
				<p className="text-kumo-subtle">{t(M.schedule, { schedule: info.schedule })}</p>
			)}
			<p className="flex min-w-0 flex-wrap gap-x-2 text-kumo-subtle">
				<span>{t(M.key)}</span>
				<code className="min-w-0 break-all text-kumo-default">{info.key}</code>
			</p>
			<Link href={runUrl(info.jobId)}>{t(M.openLog)}</Link>
			{info.templateId !== undefined && info.template === "" ? (
				// Its saved template is gone: a re-import could only be refused.
				<p className="text-kumo-subtle">{t(M.templateDeleted)}</p>
			) : info.sourceId === undefined ? (
				<p className="text-kumo-subtle">{t(M.noSource)}</p>
			) : (
				<Reimport info={info} />
			)}
		</div>
	);
}

/**
 * "Re-import this entry": the Jobs tab's "Dry run the whole file again" (`rerunInput`: the
 * source's last staged file, the saved template's latest revision) for this entry's key alone.
 * The button keeps its focus on a refusal, which is announced; the new dry run's link takes it.
 */
function Reimport(props: { info: EntryInfo }) {
	const { info } = props;
	const t = useT();
	const calling = useRef(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<unknown>(null);
	const [started, setStarted] = useState<string | null>(null);
	const linkRef = useRef<HTMLAnchorElement>(null);

	useEffect(() => {
		if (started !== null) linkRef.current?.focus();
	}, [started]);

	// One dry run per view of the panel: once started, its link stands in for the button.
	const reimport = async () => {
		if (calling.current || started !== null) return;
		calling.current = true;
		setBusy(true);
		setError(null);
		try {
			// After a rollback, the import it undid: its source and publish setting, not the rollback's.
			const input = rerunInput(await api.getJob({ id: info.importJobId ?? info.jobId }));
			// The answer named a source; a job without one is a stale answer.
			if (input === null) throw new ApiError("NO_STAGED_FILE", "No source", 409);
			const created = await api.createJob({ ...input, onlyKey: info.key });
			setStarted(created.id);
		} catch (e) {
			setError(e);
		} finally {
			calling.current = false;
			setBusy(false);
		}
	};

	const problem = error === null ? null : describeError(error);
	return (
		<div className="flex min-w-0 flex-col gap-2">
			<p className="text-kumo-subtle">{t(M.reimportHint)}</p>
			<div>
				<Button
					variant="secondary"
					size="sm"
					aria-disabled={busy || started !== null || undefined}
					aria-busy={busy || undefined}
					onClick={() => void reimport()}
				>
					{t(M.reimport)}
				</Button>
			</div>
			<p role="status" className="flex flex-wrap gap-x-2">
				{started === null ? null : (
					<>
						<span>{t(M.started)}</span>
						<Link ref={linkRef} href={runUrl(started)}>
							{t(M.openDryRun)}
						</Link>
					</>
				)}
			</p>
			{problem === null ? null : (
				<Banner
					variant="error"
					role="alert"
					title={t(problem.msg, problem.values)}
					description={problem.detail}
				/>
			)}
		</div>
	);
}
