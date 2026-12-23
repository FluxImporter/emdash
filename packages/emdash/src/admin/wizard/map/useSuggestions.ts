import { useCallback, useEffect } from "react";
import type { SuggestReply } from "../../../plugin/suggest.js";
import { api } from "../../api.js";
import { useWizard } from "../context.js";
import type { WizardState } from "../state.js";

/** Names each ask, so a late answer to an earlier one is dropped (see `staleAnswer`). */
let asks = 0;

/**
 * Map's suggestions (spec "Suggestions"). On entry with nothing mapped and no suggestion yet, it
 * asks `templates/suggest` once, with no `ai` flag: the route then uses the configured provider,
 * if any. `ask(overwrite)` asks again; it never rejects, a failure becomes the suggestion's error.
 * A saved source's provider hints (its form's `suggest`, connectors.md §2.8) go with each ask.
 * With a preset chosen in Source (Wave 1 §2.5) the entry asks `presets/apply` instead, once, and
 * loads the template it answers; "Suggest mapping" still asks `templates/suggest`.
 */
export function useSuggestions(): {
	ask(overwrite: boolean): Promise<void>;
	status: WizardState["suggestion"]["status"];
	reply: SuggestReply | undefined;
} {
	const { state, dispatch, once } = useWizard();
	const { target, source, sourceBlock, suggestion, generation } = state;
	const collection = target?.collection ?? null;
	const locale = target?.locale ?? null;
	const uploadId = source?.uploadId ?? null;
	const hints = source?.suggest;

	const ask = useCallback(
		async (overwrite: boolean) => {
			if (collection === null || locale === null || uploadId === null) return;
			asks += 1;
			const id = asks;
			dispatch({ type: "suggestionStarted", ask: id });
			try {
				const reply = await api.suggest({
					collection,
					locale,
					uploadId,
					source: sourceBlock,
					hints,
				});
				dispatch({ type: "suggestionReceived", reply, overwriteUserRows: overwrite, ask: id });
			} catch (error) {
				dispatch({ type: "suggestionFailed", error, ask: id });
			}
		},
		[collection, locale, uploadId, sourceBlock, hints, dispatch],
	);

	const presetId = state.preset?.id ?? null;
	const applyPreset = useCallback(async () => {
		if (presetId === null || collection === null || locale === null || uploadId === null) return;
		asks += 1;
		const id = asks;
		dispatch({ type: "suggestionStarted", ask: id });
		try {
			const reply = await api.applyPreset({ presetId, uploadId, collection, locale });
			if (reply.template === undefined) throw new Error("presets/apply answered no template");
			const unmatched = (reply.unmatched ?? []).map((role) => ({
				role,
				label: reply.roles?.[role]?.label ?? role,
				mapping: reply.roles?.[role]?.mapping ?? {},
			}));
			dispatch({ type: "presetApplied", template: reply.template, unmatched, ask: id });
		} catch (error) {
			dispatch({ type: "suggestionFailed", error, ask: id });
		}
	}, [presetId, collection, locale, uploadId, dispatch]);

	const empty = Object.keys(state.rows).length === 0;
	useEffect(() => {
		if (!empty || suggestion.status !== "idle") return;
		// Keyed by the draft's generation, so a remount before the first answer asks once.
		if (presetId !== null) void once(`preset:${generation}`, applyPreset);
		else void once(`suggest:${generation}`, () => ask(false));
	}, [empty, suggestion.status, generation, once, ask, presetId, applyPreset]);

	return { ask, status: suggestion.status, reply: suggestion.reply };
}
