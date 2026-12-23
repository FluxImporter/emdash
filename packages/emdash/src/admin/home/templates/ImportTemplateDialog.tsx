import { Button, Dialog, Input } from "@cloudflare/kumo";
import { useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useEffect, useId, useRef, useState } from "react";
import type { Remap, RemapNeeds } from "../../../engine/remap.js";
import { api } from "../../api.js";
import { ApiError } from "../../api-error.js";
import { describeError } from "../../errors.js";
import type { Msg } from "../../i18n.js";
import { useT } from "../../i18n.js";
import { OWNER_PATTERN, TEMPLATE_BODY_MAX_BYTES } from "../../limits.js";
import { queryKeys } from "../../queries.js";
import { M as SOURCE } from "../../wizard/source/messages.js";
import { useHome } from "../Home.js";
import { M as SHARED } from "../shared/messages.js";
import { M } from "./messages.js";
import { ImportButton, NO_ANSWERS, type RemapAnswers, RemapStep } from "./RemapStep.js";

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const strings = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((v) => typeof v === "string");

/** A `REMAP_REQUIRED` refusal's `details`, or null when it isn't one. */
function remapNeedsOf(e: unknown): RemapNeeds | null {
	if (!(e instanceof ApiError) || e.code !== "REMAP_REQUIRED" || !isObject(e.details)) return null;
	const { collection, locale, fields, taxonomies, updateFields } = e.details;
	if (typeof collection !== "boolean" || typeof locale !== "boolean") return null;
	if (!Array.isArray(fields) || !strings(taxonomies)) return null;
	if (updateFields !== null && !strings(updateFields)) return null;
	const listed = fields.filter(
		(f): f is RemapNeeds["fields"][number] =>
			isObject(f) &&
			typeof f.key === "string" &&
			typeof f.type === "string" &&
			(f.reason === "remap" || f.reason === "invalid-name" || f.reason === "blocks"),
	);
	if (listed.length !== fields.length) return null;
	const children = childNeedsOf(e.details.children);
	if (children === null) return null;
	return {
		collection,
		locale,
		fields: listed,
		taxonomies,
		updateFields,
		...(children === undefined ? {} : { children }),
	};
}

/** A listed field need, as `remapNeedsOf` reads one. */
const isFieldNeed = (f: unknown): f is RemapNeeds["fields"][number] =>
	isObject(f) &&
	typeof f.key === "string" &&
	typeof f.type === "string" &&
	(f.reason === "remap" || f.reason === "invalid-name" || f.reason === "blocks");

/** The child maps a `REMAP_REQUIRED` asks about (Task 42): undefined for none, null if unreadable. */
function childNeedsOf(value: unknown): RemapNeeds["children"] | null {
	if (value === undefined) return undefined;
	if (!isObject(value)) return null;
	const out: NonNullable<RemapNeeds["children"]> = {};
	for (const [name, need] of Object.entries(value)) {
		if (
			!isObject(need) ||
			typeof need.collection !== "boolean" ||
			typeof need.parent !== "boolean"
		) {
			return null;
		}
		if (!Array.isArray(need.fields) || !need.fields.every(isFieldNeed)) return null;
		Object.defineProperty(out, name, {
			value: { collection: need.collection, fields: need.fields, parent: need.parent },
			enumerable: true,
			writable: true,
			configurable: true,
		});
	}
	return out;
}

/**
 * Imports a template file. The browser refuses a file over 2 MiB or not JSON before any request
 * (plan Ruling 17); the server checks the rest. A template made on another platform is refused
 * `REMAP_REQUIRED`: the re-map step then asks where each mapping goes, and the same file is sent
 * again with the answers (template-format.md §6). The server checks the name and owner only after
 * the re-map, so a clash there returns to this step with the answers kept, and Import resends them.
 */
export function ImportTemplateDialog(props: { onClose(): void }) {
	const t = useT();
	const { announce } = useHome();
	const client = useQueryClient();
	const ownerRef = useRef<HTMLInputElement>(null);
	const nameRef = useRef<HTMLInputElement>(null);
	const fileRef = useRef<HTMLInputElement>(null);
	const labelId = useId();
	const buttonId = useId();
	const [file, setFile] = useState<unknown>(undefined);
	const [fileName, setFileName] = useState<string | null>(null);
	const [fileProblem, setFileProblem] = useState<Msg | null>(null);
	const [name, setName] = useState("");
	const [owner, setOwner] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<unknown>(null);
	// What the re-map step asks, and its answers: kept while the file is, across Back and a name
	// or owner clash. `resend` is the re-map a clash refused, sent again by the next Import.
	const [needs, setNeeds] = useState<RemapNeeds | null>(null);
	const [answers, setAnswers] = useState<RemapAnswers>(NO_ANSWERS);
	const [remapping, setRemapping] = useState(false);
	const [resend, setResend] = useState<Remap | null>(null);
	const importRef = useRef<HTMLButtonElement>(null);
	const backed = useRef(false);

	// Back from the re-map step: the Import button that opened it takes focus again.
	useEffect(() => {
		if (!remapping && backed.current) {
			backed.current = false;
			importRef.current?.focus();
		}
	}, [remapping]);

	// The name and owner fields are disabled while the call runs, so a clash focuses them after.
	const code = error instanceof ApiError ? error.code : null;
	useEffect(() => {
		if (busy || remapping) return;
		if (code === "OWNER_IN_USE") ownerRef.current?.focus();
		else if (code === "NAME_TAKEN") nameRef.current?.focus();
	}, [code, busy, remapping]);

	const ownerOk = owner === "" || OWNER_PATTERN.test(owner);

	const pick = useRef(0);
	const choose = async (chosen: File | undefined) => {
		const mine = ++pick.current;
		setFile(undefined);
		setFileProblem(null);
		setError(null);
		setNeeds(null);
		setAnswers(NO_ANSWERS);
		setResend(null);
		setFileName(chosen?.name ?? null);
		if (chosen === undefined) return;
		if (chosen.size > TEMPLATE_BODY_MAX_BYTES) {
			setFileProblem(M.fileTooLarge);
			return;
		}
		try {
			const parsed = JSON.parse(await chosen.text()) as unknown;
			if (mine === pick.current) setFile(parsed);
		} catch {
			if (mine === pick.current) setFileProblem(M.fileNotJson);
		}
	};

	const submit = async (remap?: Remap) => {
		setBusy(true);
		setError(null);
		try {
			const result = await api.importTemplate({
				file,
				...(name.trim() === "" ? {} : { name: name.trim() }),
				...(owner === "" ? {} : { owner }),
				...(remap === undefined ? {} : { remap }),
			});
			await client.invalidateQueries({ queryKey: queryKeys.allTemplates });
			announce(t(M.imported, { name: result.template.name }));
			props.onClose();
		} catch (e) {
			const asked = remap === undefined ? remapNeedsOf(e) : null;
			const clash = e instanceof ApiError && (e.code === "NAME_TAKEN" || e.code === "OWNER_IN_USE");
			if (asked !== null) {
				// The same questions keep their answers; other ones start over.
				if (JSON.stringify(asked) !== JSON.stringify(needs)) setAnswers(NO_ANSWERS);
				setNeeds(asked);
				setRemapping(true);
			} else if (remap !== undefined && clash) {
				setResend(remap);
				setRemapping(false);
				setError(e);
			} else {
				setError(e);
			}
		} finally {
			setBusy(false);
		}
	};

	const described = error === null ? null : describeError(error);
	const step = remapping ? needs : null;
	const template = isObject(file) && isObject(file.template) ? file.template : {};

	return (
		<Dialog.Root
			open
			onOpenChange={(open: boolean) => {
				if (!open && !busy) props.onClose();
			}}
		>
			<Dialog size="lg" className="space-y-4 p-6">
				<Dialog.Title className="text-lg font-semibold">
					{t(step === null ? M.importTitle : M.remapTitle)}
				</Dialog.Title>
				<Dialog.Description className="text-sm text-kumo-subtle">
					{t(step === null ? M.importSentence : M.remapIntro)}
				</Dialog.Description>
				{step !== null ? (
					<RemapStep
						needs={step}
						template={template}
						answers={answers}
						onAnswers={setAnswers}
						busy={busy}
						error={error}
						onSubmit={(remap) => void submit(remap)}
						onBack={() => {
							backed.current = true;
							setError(null);
							setRemapping(false);
						}}
					/>
				) : (
					<>
						<div className="space-y-2">
							<label
								id={labelId}
								htmlFor="fluximporter-template-file"
								className="block text-sm font-medium"
							>
								{t(M.fileLabel)}
							</label>
							{/*
							 * The browser's own file control has no button look in the admin's themes, so a Kumo
							 * button opens it, as the wizard's Upload tab does (M7a); the label names both.
							 */}
							<input
								ref={fileRef}
								id="fluximporter-template-file"
								type="file"
								accept=".json,application/json"
								disabled={busy}
								tabIndex={-1}
								aria-hidden="true"
								className="sr-only"
								onChange={(e: ChangeEvent<HTMLInputElement>) => void choose(e.target.files?.[0])}
							/>
							<div className="flex flex-wrap items-center gap-3">
								<Button
									id={buttonId}
									variant="secondary"
									disabled={busy}
									aria-labelledby={`${labelId} ${buttonId}`}
									onClick={() => fileRef.current?.click()}
								>
									{t(SOURCE.browseFiles)}
								</Button>
								{fileName === null ? null : (
									<p className="text-sm">{t(M.chosenFile, { name: fileName })}</p>
								)}
							</div>
							{fileProblem === null ? null : (
								<p role="alert" className="text-sm text-kumo-danger">
									{t(fileProblem)}
								</p>
							)}
						</div>
						<Input
							ref={nameRef}
							label={t(M.newNameLabel)}
							value={name}
							disabled={busy}
							onChange={(e: ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
						/>
						<Input
							ref={ownerRef}
							label={t(M.ownerLabel)}
							description={t(M.ownerHint)}
							value={owner}
							disabled={busy}
							onChange={(e: ChangeEvent<HTMLInputElement>) => setOwner(e.target.value)}
							{...(ownerOk ? {} : { error: t(M.ownerInvalid) })}
						/>
						{described === null ? null : (
							<p role="alert" className="text-sm text-kumo-danger">
								{t(described.msg, described.values)}
								{described.detail === undefined ? "" : ` ${described.detail}`}
							</p>
						)}
						{needs === null ? null : <p className="text-sm">{t(M.remapKept)}</p>}
						<div className="flex flex-wrap justify-end gap-3">
							<Button variant="secondary" disabled={busy} onClick={props.onClose}>
								{t(SHARED.cancel)}
							</Button>
							{needs === null ? null : (
								<Button
									variant="secondary"
									disabled={busy}
									onClick={() => {
										setError(null);
										setResend(null);
										setRemapping(true);
									}}
								>
									{t(M.editRemap)}
								</Button>
							)}
							<ImportButton
								ref={importRef}
								busy={busy}
								disabled={file === undefined || !ownerOk}
								onClick={() => void submit(resend ?? undefined)}
							/>
						</div>
					</>
				)}
			</Dialog>
		</Dialog.Root>
	);
}
