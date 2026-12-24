import { Banner } from "@cloudflare/kumo";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api.js";
import { describeError } from "../errors.js";
import { type Msg, useT, type Values } from "../i18n.js";
import { queryKeys } from "../queries.js";
import { PublishWarning } from "../ui/PublishWarning.js";
import { useWizard } from "./context.js";
import { M } from "./messages.js";
import { type Publishing, publishWarningIn } from "./state.js";

/**
 * The sentence for how the entries go live. A Schedule status with no schedule writes no
 * `publishAt`, so it publishes; a fixed date is shown as stored, read in the site's timezone.
 */
function sentenceOf(p: Publishing): { msg: Msg; values?: Values } {
	if (p.status === "draft") return { msg: M.publishingDraft };
	const s = p.schedule;
	if (p.status === "publish" || s === null) return { msg: M.publishingNow };
	switch (s.kind) {
		case "fixed":
			return { msg: M.publishingFixed, values: { when: s.at.replace("T", " ") } };
		case "feed":
			return { msg: M.publishingFeed, values: { key: s.from } };
		case "kept":
			return { msg: M.publishingKept };
	}
}

/**
 * One plain line that says whether the entries will be published, kept as drafts or scheduled
 * (final review 1): a loaded template skips Options, where the status is chosen.
 */
export function PublishingLine(props: { publishing: Publishing }) {
	const t = useT();
	const { msg, values } = sentenceOf(props.publishing);
	return <p className="text-sm">{t(msg, values)}</p>;
}

/**
 * The publish warning for the draft's job (connectors.md §2.18.5, D43, D50), shown while
 * `publishWarningIn` names a guard. Dismissing it stores it beside a saved template at once; a template not
 * saved yet records it when the wizard saves it. `onAlternative` is the Options step's button.
 */
export function WizardPublishWarning(props: { onAlternative?: () => void }) {
	const t = useT();
	const { state, dispatch } = useWizard();
	const queryClient = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<unknown>(null);
	const guard = publishWarningIn(state);
	if (guard === undefined) return null;
	const { base } = state;
	const dismiss = async () => {
		setError(null);
		if (base !== null) {
			setBusy(true);
			try {
				await api.dismissPublishWarning({ id: base.id });
				void queryClient.invalidateQueries({ queryKey: queryKeys.template(base.id) });
			} catch (e) {
				setError(e);
				return;
			} finally {
				setBusy(false);
			}
		}
		dispatch({ type: "publishWarningDismissed" });
	};
	const failure = error === null ? null : describeError(error);
	return (
		<>
			<PublishWarning
				guard={guard}
				busy={busy}
				// A one-off run saves no template, so there is nothing to store a dismissal for.
				{...(base === null && state.options.save.kind !== "new"
					? {}
					: { onDismiss: () => void dismiss() })}
				{...(props.onAlternative === undefined ? {} : { onAlternative: props.onAlternative })}
			/>
			{failure === null ? null : (
				<Banner variant="error" role="alert" title={t(failure.msg, failure.values)} />
			)}
		</>
	);
}
