import { Button, Empty, Loader, Select } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { api } from "../../api.js";
import { ApiError, redact } from "../../api-error.js";
import { describeError } from "../../errors.js";
import { useT } from "../../i18n.js";
import { SAMPLE_MAX } from "../../limits.js";
import { useAllTemplates } from "../../queries.js";
import type { SourceBlock } from "../../types.js";
import { useWizard } from "../context.js";
import { sampleColumns } from "../sample.js";
import { presetSourceKind } from "../state.js";
import { M } from "./messages.js";
import type { Described, TabProps } from "./SourceStep.js";

/** A template whose settings find no records in the file: it is not loaded. */
class NoRecords extends Error {}

function describeLoad(e: unknown): Described {
	return e instanceof NoRecords ? { msg: M.templateNoRecords } : describeError(e);
}

/**
 * Start from a saved template: `templates/get`, then `templateLoaded`, which opens Preview. Only
 * once the data is sampled (preflight F10): the job reads the chosen file.
 */
export function TemplatePicker(
	props: {
		enabled: boolean;
		/** A preset was chosen: Source shows its source block from now on. */
		onPresetChosen(block: SourceBlock): void;
	} & Pick<TabProps, "busy" | "run">,
) {
	const t = useT();
	const templates = useAllTemplates();
	const { state, dispatch, template, clearTemplate } = useWizard();
	// The page's `?template=` (read and dropped from the URL at page load), taken once: a return to
	// Source does not preselect it again (preflight F13).
	const [fromUrl] = useState(template);
	const [picked, setPicked] = useState<{ id: string | null } | null>(null);
	useEffect(() => {
		if (fromUrl !== null) clearTemplate();
	}, [fromUrl, clearTemplate]);
	const preselected = picked === null && templates.data?.some((s) => s.id === fromUrl) === true;
	const id = picked !== null ? picked.id : preselected ? fromUrl : null;
	const setId = (v: string | null) => setPicked({ id: v });
	const disabled = !props.enabled || props.busy;

	let body: ReactNode;
	if (templates.isPending) body = <Loader aria-label={t(M.loadingTemplates)} />;
	else if (templates.isError) {
		const { msg, values } = describeError(templates.error);
		body = (
			<p role="alert" className="text-kumo-danger">
				{t(msg, values)}
			</p>
		);
	} else if (templates.data.length === 0) {
		body = <Empty size="sm" title={t(M.noTemplates)} description={t(M.noTemplatesHint)} />;
	} else {
		const items = templates.data.map((s) => ({
			value: s.id,
			label: t(M.templateOption, { name: s.name, collection: s.collection }),
		}));
		const load = () => {
			const uploadId = state.source?.uploadId;
			if (id === null || uploadId === undefined) return;
			props.run(async () => {
				const saved = await api.getTemplate({ id });
				// The template reads the file with its own settings: Map gets the keys they find.
				const { source } = saved.template;
				const reply = await api.sample({ uploadId, n: SAMPLE_MAX, source });
				const columns = sampleColumns(reply, source.format);
				if (columns.length === 0 || (columns[0]?.values.length ?? 0) === 0) {
					throw new NoRecords();
				}
				dispatch({ type: "sourceBlockChanged", sourceBlock: source, columns });
				dispatch({
					type: "templateLoaded",
					base: {
						id: saved.id,
						revision: saved.revision,
						name: saved.name,
						template: saved.template,
						// Recorded beside the template (connectors.md §2.18.5, D43).
						...(saved.wizardFilter === undefined ? {} : { wizardFilter: saved.wizardFilter }),
						...(saved.publishWarningDismissed ? { publishWarningDismissed: true } : {}),
					},
				});
			}, describeLoad);
		};
		body = (
			<div className="flex flex-wrap items-end gap-3">
				<Select
					label={t(M.templateLabel)}
					placeholder={t(M.templatePlaceholder)}
					value={id}
					disabled={disabled}
					{...(props.enabled
						? {}
						: { description: t(preselected ? M.templateChooseData : M.templateNeedsFile) })}
					onValueChange={(v: unknown) => setId(typeof v === "string" ? v : null)}
					items={items}
				>
					{items.map((item) => (
						<Select.Option key={item.value} value={item.value}>
							{item.label}
						</Select.Option>
					))}
				</Select>
				<Button variant="secondary" disabled={disabled || id === null} onClick={load}>
					{t(M.loadTemplate)}
				</Button>
			</div>
		);
	}
	return (
		<>
			<section className="flex flex-col gap-3">
				<h3 className="font-semibold">
					{t(M.template)} <span className="font-normal">{t(M.optional)}</span>
				</h3>
				{body}
			</section>
			<PresetPicker
				enabled={props.enabled}
				busy={props.busy}
				run={props.run}
				onChosen={props.onPresetChosen}
			/>
		</>
	);
}

/**
 * The extension's presets offered for a source of `sourceKind` (Wave 6 §3.1); none
 * (`404 NO_PRESETS`) without the extension.
 */
async function listPresets(sourceKind: string) {
	try {
		return (await api.presets(sourceKind)).presets;
	} catch (e) {
		if (e instanceof ApiError && e.code === "NO_PRESETS") return [];
		throw e;
	}
}

/**
 * The extension's refusal, whatever its status (the gate answers 400, 403, 404, 409 or 503), says
 * the preset is locked, with the extension's own message (§2.6). `presets/apply` marks it.
 */
function describePreset(e: unknown): Described {
	const details: unknown = e instanceof ApiError ? e.details : undefined;
	if (
		e instanceof ApiError &&
		typeof details === "object" &&
		details !== null &&
		(details as { refusedBy?: unknown }).refusedBy === "extension"
	) {
		return { msg: M.presetLocked, detail: redact(e.message) };
	}
	return describeError(e);
}

/**
 * "Start from a preset" (Wave 1 §2.5), shown once the data is sampled and only when the extension
 * lists presets for the source's kind (Wave 6 §3.1): `presets/apply` without a collection names
 * the variant that reads the data, whose source block replaces the step's (`presetChosen`); Map
 * then loads the preset's mapping.
 */
function PresetPicker(
	props: { enabled: boolean; onChosen(block: SourceBlock): void } & Pick<TabProps, "busy" | "run">,
) {
	const t = useT();
	const { state, dispatch } = useWizard();
	// Each source kind lists its own presets: a Ghost preset only for a Ghost source.
	const sourceKind = state.source === null ? null : presetSourceKind(state.source);
	const presets = useQuery({
		queryKey: ["fluximporter", "presets", sourceKind],
		queryFn: () => (sourceKind === null ? [] : listPresets(sourceKind)),
		enabled: props.enabled && sourceKind !== null,
		staleTime: Number.POSITIVE_INFINITY,
		retry: false,
	});
	const [id, setId] = useState<string | null>(null);
	const list = presets.data ?? [];
	if (!props.enabled || list.length === 0) return null;
	const chosen = list.find((p) => p.id === id) ?? null;
	const use = () => {
		const uploadId = state.source?.uploadId;
		if (chosen === null || uploadId === undefined) return;
		props.run(async () => {
			const reply = await api.applyPreset({ presetId: chosen.id, uploadId });
			const sample = await api.sample({ uploadId, n: SAMPLE_MAX, source: reply.source });
			dispatch({
				type: "presetChosen",
				preset: { id: chosen.id, label: chosen.label },
				variant: reply.variant,
				sourceBlock: reply.source,
				columns: sampleColumns(sample, reply.source.format),
			});
			props.onChosen(reply.source);
		}, describePreset);
	};
	const items = list.map((p) => ({ value: p.id, label: p.label }));
	return (
		<section className="flex flex-col gap-3">
			<h3 className="font-semibold">
				{t(M.preset)} <span className="font-normal">{t(M.optional)}</span>
			</h3>
			<div className="flex flex-wrap items-end gap-3">
				<Select
					label={t(M.presetLabel)}
					placeholder={t(M.presetPlaceholder)}
					// A choice another source kind listed shows as none.
					value={chosen?.id ?? null}
					disabled={props.busy}
					{...(chosen === null ? {} : { description: chosen.description })}
					onValueChange={(v: unknown) => setId(typeof v === "string" ? v : null)}
					items={items}
				>
					{items.map((item) => (
						<Select.Option key={item.value} value={item.value}>
							{item.label}
						</Select.Option>
					))}
				</Select>
				<Button variant="secondary" disabled={props.busy || chosen === null} onClick={use}>
					{t(M.usePreset)}
				</Button>
			</div>
			{state.preset === null ? null : (
				<p role="status" className="text-sm text-kumo-subtle">
					{t(M.presetChosen, { preset: state.preset.label, variant: state.preset.variant.label })}
				</p>
			)}
		</section>
	);
}
