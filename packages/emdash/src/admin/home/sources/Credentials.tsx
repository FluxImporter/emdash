import { Banner, Button, Dialog, Empty, Input, Radio, Select, Textarea } from "@cloudflare/kumo";
import { useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from "react";
import type { CredentialInfo, OAuthProfile } from "../../../plugin/credentials.js";
import type { OAuthAvailability } from "../../../plugin/routes.js";
import type { SourceRow } from "../../../plugin/sources.js";
import { api } from "../../api.js";
import { describeError } from "../../errors.js";
import { type Msg, useT, useTn } from "../../i18n.js";
import { CREDENTIAL_NAME, HEADER_NAME } from "../../limits.js";
import { queryKeys, useOAuthAvailability } from "../../queries.js";
import { ClipboardTextIcon, KeyIcon, PlusIcon } from "../../ui/icons.js";
import { useHome } from "../Home.js";
import { ConfirmDialog } from "../shared/ConfirmDialog.js";
import { M as SHARED } from "../shared/messages.js";
import { browser, oauthStorageKey } from "../url.js";
import { credentialsOf } from "./display.js";
import { M, N } from "./messages.js";

type CredKind = CredentialInfo["kind"];
type OAuthKind = "oauth2-client" | "oauth2-code";
const isOAuth = (kind: CredKind): kind is OAuthKind =>
	kind === "oauth2-client" || kind === "oauth2-code";

/** What the credential dialog opens with: empty to add one, a row's name and kind to replace it. */
type Editing = {
	name: string;
	kind: CredKind;
	header: string;
	profile: OAuthProfile;
	shop: string;
	replacing: boolean;
};

const EMPTY: Editing = {
	name: "",
	kind: "header",
	header: "",
	profile: "generic",
	shop: "",
	replacing: false,
};

/** A new credential of `kind` (and `profile`), as "Add a credential" beside a field opens it. */
export function credentialEditing(kind: OAuthKind, profile?: string): Editing {
	const known: readonly string[] = ["generic", "google", "shopify"];
	return {
		...EMPTY,
		kind,
		profile: (profile !== undefined && known.includes(profile)
			? profile
			: "generic") as OAuthProfile,
	};
}

const KIND_LABELS: Record<OAuthKind, Msg> = {
	"oauth2-client": M.credKindOAuthClient,
	"oauth2-code": M.credKindOAuthCode,
};
const PROFILE_LABELS: Record<OAuthProfile, Msg> = {
	generic: M.profileGeneric,
	google: M.profileGoogle,
	shopify: M.profileShopify,
};

/**
 * The credentials below the sources (Sources.dc.html): names, kinds (a header's name, Secret or
 * an OAuth 2.0 kind and provider) and a masked value only, with Replace and Delete. "Add a
 * credential" and Replace open a dialog; a value is typed into a password input (a textarea for a
 * secret), sent once and cleared, and never read back (the list route has no value). Replace
 * keeps the credential's kind. With Flux Importer Pro (`oauth`), the dialog also offers the two
 * OAuth 2.0 kinds (connectors.md §10.2), a sign-in credential has Connect, Reconnect and
 * Disconnect, and the redirect URL to register is shown with a copy button.
 */
export function Credentials(props: {
	rows: readonly CredentialInfo[];
	sources: readonly SourceRow[];
}) {
	const t = useT();
	const tn = useTn();
	const { announce } = useHome();
	const queryClient = useQueryClient();
	const [dialog, setDialog] = useState<{ editing: Editing; open: boolean; opening: number }>({
		editing: EMPTY,
		open: false,
		opening: 0,
	});
	const open = (editing: Editing) =>
		setDialog((d) => ({ editing, open: true, opening: d.opening + 1 }));
	// Read once the dialog opens or an OAuth credential is listed: a site without them asks nothing.
	const availability = useOAuthAvailability(
		dialog.open || dialog.opening > 0 || props.rows.some((c) => isOAuth(c.kind)),
	);
	const oauth = availability.data ?? null;
	const [deleting, setDeleting] = useState<string | null>(null);
	const [deleteError, setDeleteError] = useState<unknown>(null);
	const [busy, setBusy] = useState(false);
	const [rowError, setRowError] = useState<unknown>(null);
	const [working, setWorking] = useState<string | null>(null);
	// A sign-in deleted, disconnected or re-identified without its grant revoked (§10.5).
	const [notice, setNotice] = useState<string | null>(null);
	const showNotice = (message: string) => {
		setRowError(null);
		setNotice(message);
	};
	const notRevoked = (name: string, profile: string | undefined) =>
		showNotice(t(M.credNotRevoked, { name, instruction: removeAccess(t, profile) }));

	const usedBy = (credential: string) =>
		props.sources.filter((s) => credentialsOf(s).includes(credential)).map((s) => s.name);

	const remove = async () => {
		if (deleting === null) return;
		setBusy(true);
		setDeleteError(null);
		try {
			const answer = await api.deleteCredential({ name: deleting });
			void queryClient.invalidateQueries({ queryKey: queryKeys.credentials });
			announce(t(M.credDeleted, { name: deleting }));
			const row = props.rows.find((c) => c.name === deleting);
			if (answer.revoke === "failed" || answer.revoke === "unavailable") {
				notRevoked(deleting, row?.profile);
			}
			setDeleting(null);
		} catch (err) {
			setDeleteError(err);
		} finally {
			setBusy(false);
		}
	};

	// Connectors.md §10.3: the state and tab secret stay in this tab's sessionStorage, so only
	// this tab can complete the sign-in; then the whole window goes to the provider.
	const connect = async (name: string) => {
		setRowError(null);
		setWorking(name);
		try {
			const { authorizeUrl, state, tabSecret } = await api.oauthStart({ credential: name });
			window.sessionStorage.setItem(oauthStorageKey(state), JSON.stringify({ state, tabSecret }));
			browser.navigate(authorizeUrl);
		} catch (err) {
			setRowError(err);
			setWorking(null);
		}
	};

	const disconnect = async (name: string) => {
		setRowError(null);
		setWorking(name);
		try {
			const answer = await api.oauthDisconnect({ credential: name });
			void queryClient.invalidateQueries({ queryKey: queryKeys.credentials });
			announce(t(M.disconnected, { name }));
			if (answer.revoke === "failed" || answer.revoke === "unavailable") {
				notRevoked(name, props.rows.find((c) => c.name === name)?.profile);
			}
		} catch (err) {
			setRowError(err);
		} finally {
			setWorking(null);
		}
	};

	const kindText = (c: CredentialInfo) => {
		if (c.kind === "secret") return t(M.credSecretRow);
		// A header credential, also one listed before kinds (no `kind`).
		if (!isOAuth(c.kind)) return t(M.credSentIn, { header: c.header ?? "" });
		const profile = PROFILE_LABELS[(c.profile ?? "generic") as OAuthProfile] ?? M.profileGeneric;
		const base = t(M.credOAuthRow, { kind: t(KIND_LABELS[c.kind]), profile: t(profile) });
		if (c.kind === "oauth2-client") return base;
		const status = c.needsReconnect
			? M.credNeedsReconnect
			: c.connected
				? M.credConnected
				: M.credNotConnected;
		return `${base} · ${t(status)}`;
	};

	const users = deleting === null ? [] : usedBy(deleting);
	const deletingRow = deleting === null ? undefined : props.rows.find((c) => c.name === deleting);
	return (
		<section className="flex flex-col gap-3">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex flex-col">
					<h2 className="text-base font-semibold text-kumo-default">{t(M.credentialsTitle)}</h2>
					<p className="text-sm text-kumo-default">{t(M.credentialsHint)}</p>
				</div>
				<Button
					variant="secondary"
					icon={<PlusIcon aria-hidden="true" />}
					onClick={() => open(EMPTY)}
				>
					{t(M.credAdd)}
				</Button>
			</div>
			{notice === null ? null : (
				<Banner
					variant="alert"
					description={notice}
					action={
						<Button variant="secondary" size="sm" onClick={() => setNotice(null)}>
							{t(M.close)}
						</Button>
					}
				/>
			)}
			{rowError === null ? null : (
				<Banner
					variant="alert"
					description={t(describeError(rowError).msg, describeError(rowError).values)}
				/>
			)}
			{props.rows.length === 0 ? (
				<Empty
					size="sm"
					icon={<KeyIcon aria-hidden="true" size={28} />}
					title={t(M.credentialsEmpty)}
				/>
			) : (
				<ul className="divide-y divide-kumo-line rounded-lg border border-kumo-hairline bg-kumo-base">
					{props.rows.map((c) => {
						const count = usedBy(c.name).length;
						const signIn = c.kind === "oauth2-code" && oauth !== null;
						return (
							<li key={c.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
								<span className="min-w-40 break-words font-mono font-medium">{c.name}</span>
								<span className="min-w-0 flex-1 text-sm text-kumo-subtle">
									{kindText(c)}
									{" · "}
									{count === 0 ? t(M.credNotUsed) : tn(N.usedBy, count)}
								</span>
								<span className="font-mono text-sm tracking-widest text-kumo-subtle">
									<span aria-hidden="true">{"•".repeat(8)}</span>
									<span className="sr-only">{t(M.valueHidden)}</span>
								</span>
								<div className="flex gap-1">
									{signIn ? (
										<Button
											variant="secondary"
											size="sm"
											disabled={working !== null}
											loading={working === c.name}
											aria-label={t(c.connected ? M.reconnectRow : M.connectRow, { name: c.name })}
											onClick={() => void connect(c.name)}
										>
											{t(c.connected || c.needsReconnect ? M.reconnect : M.connect)}
										</Button>
									) : null}
									{signIn && c.connected ? (
										<Button
											variant="ghost"
											size="sm"
											disabled={working !== null}
											aria-label={t(M.disconnectRow, { name: c.name })}
											onClick={() => void disconnect(c.name)}
										>
											{t(M.disconnect)}
										</Button>
									) : null}
									<Button
										variant="ghost"
										size="sm"
										aria-label={t(M.credReplace, { name: c.name })}
										onClick={() =>
											open({
												name: c.name,
												kind: c.kind === "secret" || isOAuth(c.kind) ? c.kind : "header",
												header: c.header ?? "",
												profile: (c.profile ?? "generic") as OAuthProfile,
												shop: c.shop ?? "",
												replacing: true,
											})
										}
									>
										{t(M.credReplaceShort)}
									</Button>
									<Button
										variant="ghost"
										size="sm"
										className="text-kumo-danger"
										aria-label={t(M.credDeleteRow, { name: c.name })}
										onClick={() => {
											setDeleteError(null);
											setDeleting(c.name);
										}}
									>
										{t(M.delete)}
									</Button>
								</div>
							</li>
						);
					})}
				</ul>
			)}
			<CredentialDialog
				{...dialog}
				oauth={oauth}
				onNotRevoked={showNotice}
				onClose={() => setDialog((d) => ({ ...d, open: false }))}
			/>
			{deleting === null ? null : (
				<ConfirmDialog
					open
					danger
					busy={busy}
					title={t(M.credDeleteTitle, { name: deleting })}
					sentence={t(M.credDeleteSentence)}
					confirmLabel={t(M.delete)}
					error={
						deleteError === null ? null : (
							<Banner
								variant="alert"
								description={t(describeError(deleteError).msg, describeError(deleteError).values)}
							/>
						)
					}
					onConfirm={() => void remove()}
					onClose={() => setDeleting(null)}
				>
					<p className="text-sm">
						{users.length === 0 ? t(M.credUnused) : t(M.credUsedBy, { names: users.join(", ") })}
					</p>
					{deletingRow?.kind === "oauth2-code" &&
					deletingRow.connected &&
					availability.isSuccess ? (
						<NoRevokeNote row={deletingRow} pro={availability.data !== null} />
					) : null}
				</ConfirmDialog>
			)}
		</section>
	);
}

/** Only Google has a revoke endpoint today (connectors.md §10.5); Shopify and generic have none. */
const REVOCABLE: ReadonlySet<string> = new Set(["google"]);

/** How the admin removes a sign-in's access itself: uninstalling a Shopify app, else the account. */
function removeAccess(t: ReturnType<typeof useT>, profile: string | undefined): string {
	if (profile === "shopify") return t(M.uninstallShopifyApp);
	return t(M.removeAccess, {
		provider: profile === "google" ? t(PROFILE_LABELS.google) : t(M.providerAccount),
	});
}

/**
 * The delete confirmation's note for a connected sign-in whose grant won't be revoked: without
 * Pro, or always for a profile with no revoke endpoint (connectors.md §10.5).
 */
function NoRevokeNote(props: { row: CredentialInfo; pro: boolean }) {
	const t = useT();
	const instruction = removeAccess(t, props.row.profile);
	if (!props.pro) return <p className="text-sm">{t(M.credNoRevoke, { instruction })}</p>;
	if (REVOCABLE.has(props.row.profile ?? "")) return null;
	const provider = props.row.profile === "shopify" ? t(PROFILE_LABELS.shopify) : t(M.thisProvider);
	return <p className="text-sm">{t(M.credNoRevokeEndpoint, { provider, instruction })}</p>;
}

/** The origin of `uri`, or null when it can't be read. */
function originOf(uri: string): string | null {
	try {
		return new URL(uri).origin;
	} catch {
		return null;
	}
}

/**
 * The redirect URL to register with a provider, with a copy button; or why there is none. When
 * the admin is open on another origin than the redirect URL's, it says so: the provider sends the
 * browser back to that origin, whose tab storage holds no sign-in started here.
 */
function RedirectUrl(props: { uri: string | null }) {
	const t = useT();
	const { announce } = useHome();
	if (props.uri === null) {
		return <p className="text-sm text-kumo-subtle">{t(M.credRedirectMissing)}</p>;
	}
	const uri = props.uri;
	return (
		<div className="flex flex-col gap-1">
			<span className="text-sm font-medium text-kumo-default">{t(M.credRedirect)}</span>
			<div className="flex flex-wrap items-center gap-2">
				<code className="min-w-0 break-all rounded bg-kumo-tint px-2 py-1 font-mono text-sm">
					{uri}
				</code>
				<Button
					variant="secondary"
					size="sm"
					icon={<ClipboardTextIcon aria-hidden="true" />}
					onClick={() => {
						void navigator.clipboard
							?.writeText(uri)
							.then(() => announce(t(M.copied)))
							.catch(() => {});
					}}
				>
					{t(M.copy)}
				</Button>
			</div>
			{originOf(uri) === null || originOf(uri) === window.location.origin ? null : (
				<p className="text-sm text-kumo-danger">
					{t(M.credOtherOrigin, { here: window.location.origin, there: originOf(uri) ?? "" })}
				</p>
			)}
		</div>
	);
}

/**
 * Adds a credential, or replaces one (its name and kind filled in, the value focused). Escape
 * and Cancel close it unless the save is running; closed, focus goes back to the button that
 * opened it.
 */
export function CredentialDialog(props: {
	editing: Editing;
	open: boolean;
	/** Counts the openings: each one starts an empty form. */
	opening: number;
	oauth: OAuthAvailability | null;
	/**
	 * Shows, where the opener can (a visible banner), that a save dropped a connected sign-in
	 * whose grant wasn't revoked, with how to remove its access (connectors.md §10.5).
	 */
	onNotRevoked(message: string): void;
	onClose(): void;
}) {
	const t = useT();
	const [busy, setBusy] = useState(false);
	return (
		<Dialog.Root
			open={props.open}
			onOpenChange={(open: boolean) => {
				if (!open && !busy) props.onClose();
			}}
		>
			<Dialog size="lg" className="flex flex-col gap-4 p-6">
				<div className="flex flex-col gap-1">
					<Dialog.Title className="text-lg font-semibold text-kumo-default">
						{props.editing.replacing
							? t(M.credReplace, { name: props.editing.name })
							: t(M.credAdd)}
					</Dialog.Title>
					<Dialog.Description className="text-sm text-kumo-subtle">
						{t(M.credentialsHint)}
					</Dialog.Description>
				</div>
				<CredentialForm
					key={props.opening}
					initial={props.editing}
					oauth={props.oauth}
					busy={busy}
					setBusy={setBusy}
					onNotRevoked={props.onNotRevoked}
					onClose={props.onClose}
				/>
			</Dialog>
		</Dialog.Root>
	);
}

/** The OAuth fields the dialog holds while it is edited (connectors.md §10.2). */
interface OAuthFields {
	authorizeUrl: string;
	tokenUrl: string;
	shop: string;
	clientId: string;
	clientSecret: string;
	scope: string;
	audience: string;
}

function CredentialForm(props: {
	initial: Editing;
	oauth: OAuthAvailability | null;
	busy: boolean;
	setBusy(busy: boolean): void;
	onNotRevoked(message: string): void;
	onClose(): void;
}) {
	const t = useT();
	const { announce } = useHome();
	const queryClient = useQueryClient();
	const [name, setName] = useState(props.initial.name);
	const [header, setHeader] = useState(props.initial.header);
	const [kind, setKind] = useState<CredKind>(props.initial.kind);
	const [profile, setProfile] = useState<OAuthProfile>(props.initial.profile);
	const [value, setValue] = useState("");
	const [fields, setFields] = useState<OAuthFields>({
		authorizeUrl: "",
		tokenUrl: "",
		shop: props.initial.shop,
		clientId: "",
		clientSecret: "",
		scope: "",
		audience: "",
	});
	const [error, setError] = useState<unknown>(null);
	const valueRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
	const { busy, setBusy } = props;
	const setField = (key: keyof OAuthFields) => (e: ChangeEvent<HTMLInputElement>) =>
		setFields((f) => ({ ...f, [key]: e.target.value }));

	// Replacing, the name and kind are known: the value is what to type. Kumo's dialog takes no
	// initial-focus prop and focuses its first field on an animation frame, so this comes after.
	const replacing = props.initial.replacing;
	useEffect(() => {
		if (!replacing || isOAuth(props.initial.kind)) return;
		const timer = setTimeout(() => valueRef.current?.focus(), 50);
		return () => clearTimeout(timer);
	}, [replacing, props.initial.kind]);

	const oauthKinds: OAuthKind[] = props.oauth
		? (["oauth2-client", "oauth2-code"] as const).filter(
				(k) => (props.oauth?.profiles[k].length ?? 0) > 0,
			)
		: [];
	const kinds: CredKind[] = ["header", "secret", ...oauthKinds];
	if (!kinds.includes(kind)) kinds.push(kind);
	const profiles: readonly OAuthProfile[] = isOAuth(kind)
		? (props.oauth?.profiles[kind] ?? [props.initial.profile])
		: [];
	const generic = profile === "generic";
	const secretOptional =
		replacing || (kind === "oauth2-code" && generic && fields.clientSecret === "");

	const oauthReady =
		fields.clientId.trim() !== "" &&
		(profile !== "shopify" || fields.shop.trim() !== "") &&
		(!generic || fields.tokenUrl.trim() !== "") &&
		(!generic || kind !== "oauth2-code" || fields.authorizeUrl.trim() !== "") &&
		(fields.clientSecret !== "" || secretOptional);
	const ready =
		CREDENTIAL_NAME.test(name) &&
		(isOAuth(kind) ? oauthReady : (kind === "secret" || HEADER_NAME.test(header)) && value !== "");

	const input = () => {
		if (kind === "secret") return { name, kind, value } as const;
		if (kind === "header") return { name, header, value };
		const text = (v: string) => (v.trim() === "" ? undefined : v.trim());
		const optional = (key: string, v: string | undefined) => (v === undefined ? {} : { [key]: v });
		const common = {
			name,
			profile,
			clientId: fields.clientId.trim(),
			...(fields.clientSecret === "" ? {} : { clientSecret: fields.clientSecret }),
			...(profile === "shopify" ? { shop: fields.shop.trim().toLowerCase() } : {}),
			...(generic ? optional("tokenUrl", text(fields.tokenUrl)) : {}),
			...(generic ? optional("scope", text(fields.scope)) : {}),
		};
		return kind === "oauth2-code"
			? {
					...common,
					kind,
					...(generic ? optional("authorizeUrl", text(fields.authorizeUrl)) : {}),
				}
			: {
					...common,
					kind,
					profile: profile as "generic" | "shopify",
					...(generic ? optional("audience", text(fields.audience)) : {}),
				};
	};

	const save = async (e: FormEvent) => {
		e.preventDefault();
		if (!ready || busy) return;
		setBusy(true);
		setError(null);
		let saved = false;
		try {
			// The entry this save replaces, as listed: an Add under a taken name replaces it too, and
			// its notice names that sign-in's provider, not the form's.
			const replaced = queryClient
				.getQueryData<readonly CredentialInfo[]>(queryKeys.credentials)
				?.find((c) => c.name === name);
			const answer = await api.setCredential(input() as Parameters<typeof api.setCredential>[0]);
			void queryClient.invalidateQueries({ queryKey: queryKeys.credentials });
			announce(t(M.credSaved, { name }));
			// A save that dropped a connected sign-in whose grant couldn't be revoked (§10.5).
			if (answer.revoke === "failed" || answer.revoke === "unavailable") {
				const profile = replaced?.profile ?? props.initial.profile;
				props.onNotRevoked(t(M.credNotRevoked, { name, instruction: removeAccess(t, profile) }));
			}
			saved = true;
		} catch (err) {
			setError(err);
		} finally {
			// The value and the client secret are never kept after the call, whatever its outcome.
			setValue("");
			setFields((f) => ({ ...f, clientSecret: "" }));
			setBusy(false);
		}
		if (saved) props.onClose();
	};

	const kindLabel = (k: CredKind) =>
		k === "header" ? M.credKindHeader : k === "secret" ? M.credKindSecret : KIND_LABELS[k];

	return (
		<form className="flex flex-col gap-4" onSubmit={(e) => void save(e)}>
			<Input
				label={t(M.credName)}
				description={t(M.credNameHint)}
				maxLength={64}
				autoComplete="off"
				disabled={busy || (replacing && isOAuth(kind))}
				value={name}
				onChange={(e: ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
			/>
			<Radio.Group<CredKind>
				legend={t(M.credKind)}
				orientation={kinds.length > 2 ? "vertical" : "horizontal"}
				value={kind}
				onValueChange={(k: CredKind) => {
					setKind(k);
					if (isOAuth(k)) {
						const allowed = props.oauth?.profiles[k] ?? [];
						if (!allowed.includes(profile as never)) setProfile(allowed[0] ?? "generic");
					}
				}}
			>
				{kinds.map((k) => (
					<Radio.Item key={k} label={t(kindLabel(k))} value={k} disabled={busy || replacing} />
				))}
			</Radio.Group>
			{isOAuth(kind) ? (
				<>
					<Select
						label={t(M.credProfile)}
						value={profile}
						disabled={busy}
						onValueChange={(v: unknown) => {
							if (typeof v === "string") setProfile(v as OAuthProfile);
						}}
						items={profiles.map((p) => ({ value: p, label: t(PROFILE_LABELS[p]) }))}
					>
						{profiles.map((p) => (
							<Select.Option key={p} value={p}>
								{t(PROFILE_LABELS[p])}
							</Select.Option>
						))}
					</Select>
					{profile === "shopify" ? (
						<Input
							label={t(M.credShop)}
							description={t(M.credShopHint)}
							autoComplete="off"
							spellCheck={false}
							maxLength={255}
							value={fields.shop}
							onChange={setField("shop")}
						/>
					) : null}
					{generic && kind === "oauth2-code" ? (
						<Input
							label={t(M.credAuthorizeUrl)}
							type="url"
							autoComplete="off"
							maxLength={2048}
							value={fields.authorizeUrl}
							onChange={setField("authorizeUrl")}
						/>
					) : null}
					{generic ? (
						<Input
							label={t(M.credTokenUrl)}
							type="url"
							autoComplete="off"
							maxLength={2048}
							value={fields.tokenUrl}
							onChange={setField("tokenUrl")}
						/>
					) : null}
					<Input
						label={t(M.credClientId)}
						autoComplete="off"
						spellCheck={false}
						maxLength={512}
						value={fields.clientId}
						onChange={setField("clientId")}
					/>
					<Input
						label={t(M.credClientSecret)}
						type="password"
						autoComplete="off"
						maxLength={4096}
						{...(replacing
							? { description: t(M.credClientSecretKeep) }
							: kind === "oauth2-code" && generic
								? { description: t(M.credClientSecretOptional) }
								: {})}
						value={fields.clientSecret}
						onChange={setField("clientSecret")}
					/>
					{generic ? (
						<Input
							label={t(M.credScope)}
							description={t(M.credScopeHint)}
							autoComplete="off"
							spellCheck={false}
							maxLength={2048}
							value={fields.scope}
							onChange={setField("scope")}
						/>
					) : null}
					{generic && kind === "oauth2-client" ? (
						<Input
							label={t(M.credAudience)}
							autoComplete="off"
							spellCheck={false}
							maxLength={512}
							value={fields.audience}
							onChange={setField("audience")}
						/>
					) : null}
					{kind === "oauth2-code" && props.oauth ? (
						<RedirectUrl uri={props.oauth.redirectUri} />
					) : null}
				</>
			) : kind === "secret" ? (
				<Textarea
					label={t(M.credValue)}
					description={t(M.credSecretHint)}
					ref={valueRef}
					autoComplete="off"
					spellCheck={false}
					rows={6}
					className="font-mono"
					value={value}
					onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setValue(e.target.value)}
				/>
			) : (
				<>
					<Input
						label={t(M.credHeader)}
						description={t(M.credHeaderHint)}
						maxLength={100}
						autoComplete="off"
						value={header}
						onChange={(e: ChangeEvent<HTMLInputElement>) => setHeader(e.target.value)}
					/>
					<Input
						label={t(M.credValue)}
						description={t(M.credValueHint)}
						ref={valueRef}
						type="password"
						autoComplete="off"
						value={value}
						onChange={(e: ChangeEvent<HTMLInputElement>) => setValue(e.target.value)}
					/>
				</>
			)}
			{error === null ? null : (
				<Banner
					variant="alert"
					description={t(describeError(error).msg, describeError(error).values)}
				/>
			)}
			<div className="flex justify-end gap-3">
				<Button variant="secondary" disabled={busy} onClick={props.onClose}>
					{t(SHARED.cancel)}
				</Button>
				<Button
					type="submit"
					variant="primary"
					loading={busy}
					aria-label={t(M.credSave)}
					aria-busy={busy || undefined}
					disabled={busy || !ready}
				>
					{t(M.credSave)}
				</Button>
			</div>
		</form>
	);
}
