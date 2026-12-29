import { Banner, Button, Dialog, Input, Loader, Select } from "@cloudflare/kumo";
import { useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useState } from "react";
import type { SavedSource, SourceRow } from "../../../plugin/sources.js";
import { api } from "../../api.js";
import { ApiError } from "../../api-error.js";
import { describeError } from "../../errors.js";
import { useT, useTn } from "../../i18n.js";
import { SOURCE_NAME_MAX, URL_KIND } from "../../limits.js";
import { M as PAGE } from "../../messages.js";
import { DRAFT_MODE, guardKeyOf, publishGuardOf, readsDrafts } from "../../publish-warning.js";
import {
	freshCredentialsAndSources,
	queryKeys,
	useCredentials,
	useOAuthAvailability,
	useSchedules,
	useSourceKinds,
} from "../../queries.js";
import { useHome } from "../Home.js";
import { PinnedFailures, PinnedSchedules } from "../pinned/PinnedSchedules.js";
import {
	canonicalJson,
	pinnedSchedules,
	providerPinChanged,
	sourcePinChanged,
	updatePinned,
} from "../pinned/pinned.js";
import { M as SHARED } from "../shared/messages.js";
import { CredentialDialog, credentialEditing } from "./Credentials.js";
import { isUrlKind } from "./display.js";
import { M, N } from "./messages.js";
import {
	initialValues,
	ProviderFields,
	type ProviderValues,
	providerReady,
	providerSave,
	type SecretWrite,
} from "./ProviderFields.js";
import { PushSection } from "./PushSection.js";

/**
 * Add a source (no `source`) or edit one. An edit sends the changed fields only (`credential: null`
 * removes it). When the URL or credential changes, the enabled schedules that read the source are
 * named, and "Also update these schedules" (checked) re-pins them one at a time after the save
 * (plan Ruling 14). A failure keeps the dialog open to name the schedules left to pause.
 *
 * A site with source providers (`sources/kinds`) offers their kinds in Add; a provider's source is
 * edited through its form (`ProviderFields`). Its secrets are saved first as `secret` credentials
 * and named in `config.credentials`; credentials this save made are deleted again when the source
 * is refused. An edit sends `config` (the whole config) only when it changed.
 */
const isForbidden = (e: unknown) => e instanceof ApiError && e.status === 403;

export function SourceDialog(props: { source?: SourceRow; onClose(): void }) {
	const { source } = props;
	const t = useT();
	const tn = useTn();
	const { announce } = useHome();
	const queryClient = useQueryClient();
	const credentials = useCredentials();
	const schedules = useSchedules();
	const kinds = useSourceKinds();
	// "Add a credential" beside a credential field opens the credential dialog over this one.
	const [adding, setAdding] = useState<{
		open: boolean;
		opening: number;
		kind: "oauth2-client" | "oauth2-code";
		profile?: string | undefined;
	}>({ open: false, opening: 0, kind: "oauth2-code" });
	const [kind, setKind] = useState(
		source === undefined || isUrlKind(source.kind) ? URL_KIND : (source.kind as string),
	);
	const [entered, setValues] = useState<ProviderValues | null>(null);
	const oauth = useOAuthAvailability(
		kinds.data?.some(
			(k) => k.kind === kind && k.form?.fields.some((f) => f.type === "credential"),
		) ?? false,
	);
	const [name, setName] = useState(source?.name ?? "");
	const [url, setUrl] = useState(source?.url ?? "");
	const [credential, setCredential] = useState<string | null>(source?.credential ?? null);
	const [alsoUpdate, setAlsoUpdate] = useState(true);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<unknown>(null);
	const [taken, setTaken] = useState(false);
	const [savedName, setSavedName] = useState("");
	const [failed, setFailed] = useState<{ name: string; error: unknown }[]>([]);
	// Adding a credential here under a taken name replaces it; when that drops a connected
	// sign-in whose grant wasn't revoked, the nested dialog's notice shows here (§10.5).
	const [notRevoked, setNotRevoked] = useState<string | null>(null);
	// Wave 5: a save that generated a push secret (shown once) or whose source hook failed keeps
	// the dialog open on what it answered (connectors.md §11.2, §11.6).
	const [after, setAfter] = useState<SavedSource | null>(null);

	const trimmedName = name.trim();
	const trimmedUrl = url.trim();
	/** The kinds a source can be added as: those whose provider has a form. */
	const formKinds = (kinds.data ?? []).filter((k) => k.form !== null);
	const form = kind === URL_KIND ? null : (formKinds.find((k) => k.kind === kind)?.form ?? null);
	const stored = source?.config;
	const values = entered ?? (form === null ? null : initialValues(form, stored));
	// What a provider's save would send, from the lists as cached; the save reads them again.
	const plan =
		form === null || values === null
			? null
			: providerSave(form, values, {
					sourceName: trimmedName,
					...(source === undefined ? {} : { source }),
					credentials: credentials.data ?? [],
					sources: queryClient.getQueryData<SourceRow[]>(queryKeys.sources) ?? [],
				});
	// connectors.md §2.18.5 (D72): a config in a draft mode says that its jobs start unpublished,
	// with the mode's publish warning title; an edit into one says that saving drafts its schedules.
	const draftGuard =
		plan !== null && readsDrafts(kind, plan.config) ? publishGuardOf(kind, DRAFT_MODE) : undefined;
	const intoDrafts =
		draftGuard !== undefined &&
		source !== undefined &&
		guardKeyOf(source.kind, source.config) !== DRAFT_MODE;
	const configChanged =
		source !== undefined && plan !== null && canonicalJson(plan.config) !== canonicalJson(stored);
	const edit: {
		name?: string;
		url?: string;
		credential?: string | null;
		config?: Record<string, unknown>;
	} = {};
	if (source) {
		if (trimmedName !== source.name) edit.name = trimmedName;
		if (plan === null) {
			if (trimmedUrl !== source.url) edit.url = trimmedUrl;
			if ((credential ?? null) !== (source.credential ?? null)) edit.credential = credential;
		} else if (configChanged) edit.config = plan.config;
	}
	const pinChanged =
		source !== undefined &&
		(edit.config === undefined
			? sourcePinChanged(source, edit)
			: providerPinChanged(
					source,
					edit.config,
					kinds.data?.find((k) => k.kind === source.kind)?.push?.unpinned,
				));
	const pinned =
		source && pinChanged && schedules.data
			? pinnedSchedules(schedules.data, { kind: "source", sourceId: source.id })
			: [];
	const changed = Object.keys(edit).length > 0 || (plan?.writes.length ?? 0) > 0;
	const filled =
		form === null
			? kind === URL_KIND && trimmedUrl !== ""
			: values !== null && providerReady(form, values, stored);
	const ready = trimmedName !== "" && filled && (source === undefined || changed);
	const saved = failed.length > 0;

	// A URL source sends a header credential, or an OAuth token as Bearer (not a Shopify one).
	const names =
		credentials.data
			?.filter((c) => c.kind !== "secret" && c.profile !== "shopify")
			.map((c) => c.name) ?? [];
	if (source?.credential !== undefined && !names.includes(source.credential)) {
		names.push(source.credential);
	}

	/**
	 * A provider's source: saves its secrets, then the source. The names come from the lists read
	 * again now. Credentials this save made are deleted again (best effort) when a step fails.
	 */
	const saveProvider = async (): Promise<SavedSource> => {
		if (form === null || values === null) throw new Error("No form to save");
		const fresh = await freshCredentialsAndSources(queryClient);
		const { config, writes } = providerSave(form, values, {
			sourceName: trimmedName,
			...(source === undefined ? {} : { source }),
			...fresh,
		});
		const made: SecretWrite[] = [];
		try {
			for (const w of writes) {
				await api.setCredential({ name: w.name, kind: "secret", value: w.value });
				if (w.created) made.push(w);
			}
			if (source === undefined) return await api.createSource({ name: trimmedName, kind, config });
			const body = {
				...(trimmedName === source.name ? {} : { name: trimmedName }),
				...(canonicalJson(config) === canonicalJson(source.config) ? {} : { config }),
			};
			// Only a secret replaced in place: the source itself is unchanged.
			if (Object.keys(body).length === 0) return source;
			return await api.updateSource({ id: source.id, ...body });
		} catch (e) {
			await Promise.allSettled(made.map((w) => api.deleteCredential({ name: w.name })));
			throw e;
		} finally {
			if (writes.length > 0)
				void queryClient.invalidateQueries({ queryKey: queryKeys.credentials });
		}
	};

	const save = async () => {
		setBusy(true);
		setError(null);
		setTaken(false);
		let row: SavedSource;
		try {
			row =
				form !== null
					? await saveProvider()
					: source
						? await api.updateSource({ id: source.id, ...edit })
						: await api.createSource({
								name: trimmedName,
								url: trimmedUrl,
								...(credential === null ? {} : { credential }),
							});
		} catch (e) {
			// The name-taken sentence is for a CONFLICT about the name; any other CONFLICT is global.
			const nameClash =
				e instanceof ApiError &&
				e.code === "CONFLICT" &&
				(source === undefined || edit.name !== undefined);
			setTaken(nameClash);
			setError(nameClash ? null : e);
			setBusy(false);
			return;
		}
		void queryClient.invalidateQueries({ queryKey: queryKeys.sources });
		// connectors.md §2.18.5 (D72): the schedules the save drafted have a new revision, which the
		// re-pin below sends; the list is read again either way, as their Publish changed.
		const draftedRows = row.draftedSchedules ?? [];
		const drafted = draftedRows.length;
		const draftWarnings = row.draftWarnings ?? [];
		if (drafted > 0 || draftWarnings.length > 0) {
			void queryClient.invalidateQueries({ queryKey: queryKeys.schedules });
		}
		let outcome = t(M.saved, { name: row.name });
		let failures: { name: string; error: unknown }[] = [];
		if (alsoUpdate && pinned.length > 0) {
			const revised = pinned.map((s) => {
				const d = draftedRows.find((r) => r.id === s.id);
				return d === undefined ? s : { ...s, revision: d.revision };
			});
			const result = await updatePinned(
				revised,
				{ kind: "source", sourceId: row.id },
				undefined,
				(i) => api.updateSchedule(i),
			);
			void queryClient.invalidateQueries({ queryKey: queryKeys.schedules });
			failures = result.failed;
			const count = result.updated.length;
			outcome =
				failures.length === 0
					? t(M.savedUpdated, { name: row.name, count })
					: t(M.savedPartly, {
							name: row.name,
							count,
							names: failures.map((f) => f.name).join(", "),
						});
		}
		announce(
			[outcome, ...(drafted === 0 ? [] : [tn(N.draftedSchedules, drafted)]), ...draftWarnings].join(
				" ",
			),
		);
		setBusy(false);
		if (failures.length > 0) {
			setSavedName(row.name);
			setFailed(failures);
		}
		// A secret is shown once: also beside the schedules that couldn't be updated (Minor 6). The
		// schedules a save into a draft mode drafted, or couldn't (D72), are said before it closes.
		if (
			row.pushSecret !== undefined ||
			row.hookWarning !== undefined ||
			drafted > 0 ||
			draftWarnings.length > 0
		) {
			setAfter(row);
		} else if (failures.length === 0) props.onClose();
	};

	const close = () => {
		if (!busy) props.onClose();
	};
	const title = source ? t(M.editTitle, { name: source.name }) : t(M.addTitle);
	/** The source's kind has a push receiver (`sources/kinds`). */
	const pushKind = (k: string | undefined) =>
		kinds.data?.some((i) => i.kind === k && i.push) ?? false;
	return (
		<Dialog.Root
			open
			onOpenChange={(open: boolean) => {
				if (!open) close();
			}}
		>
			<Dialog size="lg" className="space-y-4 p-6">
				<Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
				<Dialog.Description className="text-sm text-kumo-subtle">
					{after !== null
						? t(M.pushSavedTitle, { name: after.name })
						: saved
							? t(M.savedFailures, { name: savedName })
							: t(M.dialogSentence)}
				</Dialog.Description>
				{after !== null ? (
					<div className="space-y-4">
						{saved ? <PinnedFailures failed={failed} /> : null}
						{(after.draftedSchedules?.length ?? 0) === 0 ? null : (
							<Banner
								role="status"
								description={tn(N.draftedSchedules, after.draftedSchedules?.length ?? 0)}
							/>
						)}
						{(after.draftWarnings ?? []).map((w) => (
							<Banner key={w} variant="alert" description={w} />
						))}
						{after.hookWarning === undefined ? null : (
							<Banner variant="alert" description={after.hookWarning.message} />
						)}
						{after.pushId === undefined || !pushKind(after.kind) ? null : (
							<PushSection sourceId={after.id} secret={after.pushSecret} />
						)}
					</div>
				) : saved ? (
					<PinnedFailures failed={failed} />
				) : (
					<div className="space-y-4">
						{source === undefined && formKinds.length > 0 ? (
							<Select
								label={t(M.fieldKind)}
								value={kind}
								onValueChange={(v: unknown) => {
									if (typeof v !== "string" || v === kind) return;
									setKind(v);
									setValues(null);
								}}
								items={[
									{ value: URL_KIND, label: t(M.kindUrl) },
									...formKinds.map((k) => ({ value: k.kind, label: k.form?.label ?? k.kind })),
								]}
							>
								<Select.Option value={URL_KIND}>{t(M.kindUrl)}</Select.Option>
								{formKinds.map((k) => (
									<Select.Option key={k.kind} value={k.kind}>
										{k.form?.label ?? k.kind}
									</Select.Option>
								))}
							</Select>
						) : null}
						<Input
							label={t(M.fieldName)}
							maxLength={SOURCE_NAME_MAX}
							value={name}
							onChange={(e: ChangeEvent<HTMLInputElement>) => {
								setName(e.target.value);
								setTaken(false);
							}}
						/>
						{form !== null && values !== null ? (
							<ProviderFields
								form={form}
								values={values}
								stored={stored}
								credentials={credentials.data}
								onAddCredential={
									oauth.data
										? (f) =>
												setAdding((a) => ({
													open: true,
													opening: a.opening + 1,
													kind: f.kinds?.includes("oauth2-code") ? "oauth2-code" : "oauth2-client",
													profile: f.profile,
												}))
										: undefined
								}
								onChange={setValues}
							/>
						) : (
							<>
								<Input
									label={t(M.fieldUrl)}
									type="url"
									value={url}
									onChange={(e: ChangeEvent<HTMLInputElement>) => setUrl(e.target.value)}
								/>
								<Select
									label={t(M.fieldCredential)}
									value={credential}
									loading={credentials.isPending}
									onValueChange={(v: unknown) => setCredential(typeof v === "string" ? v : null)}
									items={[
										{ value: null, label: t(M.noCredential) },
										...names.map((n) => ({ value: n, label: n })),
									]}
								>
									<Select.Option value={null}>{t(M.noCredential)}</Select.Option>
									{names.map((n) => (
										<Select.Option key={n} value={n}>
											{n}
										</Select.Option>
									))}
								</Select>
							</>
						)}
						{draftGuard === undefined ? null : (
							<Banner
								variant="alert"
								role="status"
								title={t(draftGuard.title)}
								description={
									intoDrafts ? `${t(M.readsDrafts)} ${t(M.readsDraftsSchedules)}` : t(M.readsDrafts)
								}
							/>
						)}
						{source?.hookWarning === undefined ? null : (
							<Banner variant="alert" description={source.hookWarning.message} />
						)}
						{source?.pushId === undefined || !pushKind(source.kind) ? null : (
							<PushSection sourceId={source.id} />
						)}
						{pinChanged && schedules.isPending ? (
							<Loader aria-label={t(M.checkingSchedules)} />
						) : null}
						{pinChanged && schedules.isError ? (
							<Banner
								variant="alert"
								description={t(M.schedulesUnchecked, {
									reason: t(
										describeError(schedules.error).msg,
										describeError(schedules.error).values,
									),
								})}
								action={
									isForbidden(schedules.error) ? undefined : (
										<Button variant="secondary" onClick={() => void schedules.refetch()}>
											{t(PAGE.tryAgain)}
										</Button>
									)
								}
							/>
						) : null}
						<PinnedSchedules
							rows={pinned}
							kind="source"
							checked={alsoUpdate}
							onCheckedChange={setAlsoUpdate}
						/>
						{notRevoked === null ? null : (
							<Banner
								variant="alert"
								description={notRevoked}
								action={
									<Button variant="secondary" size="sm" onClick={() => setNotRevoked(null)}>
										{t(M.close)}
									</Button>
								}
							/>
						)}
						{taken ? <Banner variant="alert" description={t(M.nameTaken)} /> : null}
						{error === null ? null : (
							<Banner
								variant="alert"
								description={t(describeError(error).msg, describeError(error).values)}
							/>
						)}
					</div>
				)}
				<div className="flex justify-end gap-3">
					{saved || after !== null ? (
						<Button variant="primary" onClick={props.onClose}>
							{t(M.close)}
						</Button>
					) : (
						<>
							<Button variant="secondary" disabled={busy} onClick={close}>
								{t(SHARED.cancel)}
							</Button>
							<Button
								variant="primary"
								loading={busy}
								aria-label={t(M.save)}
								aria-busy={busy || undefined}
								disabled={busy || !ready || (pinChanged && !schedules.isSuccess)}
								onClick={() => void save()}
							>
								{t(M.save)}
							</Button>
						</>
					)}
				</div>
			</Dialog>
			{oauth.data ? (
				<CredentialDialog
					editing={credentialEditing(adding.kind, adding.profile)}
					open={adding.open}
					opening={adding.opening}
					oauth={oauth.data}
					onNotRevoked={setNotRevoked}
					onClose={() => setAdding((a) => ({ ...a, open: false }))}
				/>
			) : null}
		</Dialog.Root>
	);
}
