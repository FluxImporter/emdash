/**
 * Push on a source (connectors.md §11.2, §11.6): the push ID and the WooCommerce-style generated
 * secret the core owns, the push URL, the secrets a delivery is verified with, Rotate and
 * "Revoke the old secret now", and the source's push status for the admin.
 */
import type { KvCollection } from "../engine/ports.js";
import { FLUX_IMPORTER_ID } from "../meta.js";
import type {
	FluxImporterExtensions,
	ProviderContext,
	ProviderPush,
	PushReceiver,
	PushSecretRef,
	SourceProviders,
} from "../sources/provider.js";
import {
	type CredentialSettings,
	deleteCredential,
	getCredential,
	setCredential,
} from "./credentials.js";
import {
	beginRead,
	type CommittedState,
	drainInbox,
	forgetInbox,
	type InboxDeps,
	inboxMarkOf,
	metaKey,
	needsRemark,
	PUSH_META_PREFIX,
	PUSH_PREVIOUS_SECRET_MS,
	PUSH_TO_PREFIX,
	pages,
	pushOff,
	pushToKey,
	readMeta,
	sweepCounters,
	sweepInbox,
	wasFull,
} from "./push-inbox.js";
import { ServiceError } from "./service.js";
import type { SourceRow } from "./sources.js";

/** The push route's path on the site. */
export const PUSH_PATH = `/_emdash/api/plugins/${FLUX_IMPORTER_ID}/push`;
/** A push ID: 16 random bytes, base64url without padding. */
export const PUSH_ID = /^[A-Za-z0-9_-]{22}$/;
const PUSH_ID_BYTES = 16;
const SECRET_BYTES = 32;
const PREVIOUS_SUFFIX = "-previous";

/** The extension's push hooks, as `createPlugin` checked them (connectors.md §11.6). */
export interface PushHooks {
	receivers: Readonly<Record<string, PushReceiver>>;
	licenceCached?: ((context: ProviderContext) => Promise<"active" | "inactive">) | undefined;
	onSourceSaved?: FluxImporterExtensions["onSourceSaved"];
	onSourceDeleted?: FluxImporterExtensions["onSourceDeleted"];
}

function base64url(bytes: Uint8Array): string {
	let text = "";
	for (const b of bytes) text += String.fromCharCode(b);
	return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A new push ID (§11.7 "Values"). */
export function newPushId(): string {
	return base64url(crypto.getRandomValues(new Uint8Array(PUSH_ID_BYTES)));
}

/** A new generated secret: 32 random bytes as 64 lowercase hex digits. */
export function newPushSecret(): string {
	return Array.from(crypto.getRandomValues(new Uint8Array(SECRET_BYTES)), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
}

/** The `secret` credential that holds a source's generated secret ("named by the source"). */
export function pushSecretName(sourceId: string): string {
	return `push-${sourceId.toLowerCase().replace(/[^a-z0-9-]/g, "-")}`.slice(
		0,
		64 - PREVIOUS_SUFFIX.length,
	);
}

/** The credential that holds the previous secret for 24 hours after Rotate. */
export const previousSecretName = (name: string) => `${name}${PREVIOUS_SUFFIX}`;

/** The source's push URL on the site's configured address; null without a usable address. */
export function pushUrlOf(siteUrl: string | undefined, pushId: string): string | null {
	if (!siteUrl) return null;
	try {
		const { origin } = new URL(siteUrl);
		return origin === "null" ? null : `${origin}${PUSH_PATH}?to=${pushId}`;
	} catch {
		return null;
	}
}

/** The receiver of a source's kind, when the extension has one. */
export function receiverOf(
	push: PushHooks | undefined,
	kind: string | undefined,
): PushReceiver | undefined {
	if (push === undefined || kind === undefined || !Object.hasOwn(push.receivers, kind)) return;
	return push.receivers[kind];
}

/** Whether `config` turns push on for `receiver`: its toggle field is `true`. */
export function pushOn(receiver: PushReceiver | undefined, config: unknown): boolean {
	if (receiver === undefined || typeof config !== "object" || config === null) return false;
	return (config as Record<string, unknown>)[receiver.toggleField] === true;
}

/** The secret a receiver names, when it is the generated one. */
function generates(receiver: PushReceiver, config: Readonly<Record<string, unknown>>): boolean {
	try {
		return receiver.secretOf(config)?.from === "generated";
	} catch {
		return false;
	}
}

/**
 * The secrets a delivery to `row` is verified with (§11.3 step 4, §11.7 "Secrets"); null when the
 * receiver names none or it can't be resolved (a deleted credential, an empty value).
 */
export async function resolvePushSecrets(
	settings: CredentialSettings,
	row: SourceRow,
	ref: PushSecretRef | null,
	now: number,
): Promise<{ current: string; previous: string | null } | null> {
	if (ref === null || typeof ref !== "object") return null;
	const value = (text: unknown) => (typeof text === "string" && text !== "" ? text : null);
	const named = (field: string) => {
		const map = row.config?.credentials;
		if (typeof map !== "object" || map === null || !Object.hasOwn(map, field)) return null;
		const name = (map as Record<string, unknown>)[field];
		return typeof name === "string" ? name : null;
	};
	if (ref.from === "credential" || ref.from === "secret") {
		const name = named(ref.field);
		const stored = name === null ? null : await getCredential(settings, name);
		if (stored === null) return null;
		if (ref.from === "secret") {
			const current = stored.kind === "secret" ? value(stored.value) : null;
			return current === null ? null : { current, previous: null };
		}
		const current = value((stored as Record<string, unknown>)[ref.key]);
		return current === null ? null : { current, previous: null };
	}
	if (ref.from !== "generated" || row.pushSecretName === undefined) return null;
	const stored = await getCredential(settings, row.pushSecretName);
	const current = stored?.kind === "secret" ? value(stored.value) : null;
	if (current === null) return null;
	const rotated = row.pushRotatedAt === undefined ? Number.NaN : Date.parse(row.pushRotatedAt);
	let previous: string | null = null;
	if (now < rotated + PUSH_PREVIOUS_SECRET_MS) {
		const old = await getCredential(settings, previousSecretName(row.pushSecretName));
		previous = old?.kind === "secret" ? value(old.value) : null;
	}
	return { current, previous };
}

/** What a save does to a source's push fields, and the writes around it. */
export interface PushSave {
	/** Whether the save turns push on or off. */
	changed: boolean;
	/** The push ID before the save, when there was one. */
	previousPushId?: string | undefined;
	/** The row's push fields after the save (`pushId`, `pushSecretName`, `pushRotatedAt`). */
	fields: Pick<SourceRow, "pushId" | "pushSecretName" | "pushRotatedAt">;
	/** A secret generated by this save, answered once. */
	secret?: string;
	/** After the row is saved: the push key, or turning push off. Best effort. */
	afterSave(): Promise<void>;
	/** When the save failed: removes what `prepare` wrote. */
	rollback(): Promise<void>;
}

export interface PushSaveDeps {
	settings: CredentialSettings;
	inbox?: InboxDeps | undefined;
	push?: PushHooks | undefined;
}

const PUSH_FIELDS = ["pushId", "pushSecretName", "pushRotatedAt"] as const;

/** `row` without its push fields. */
export function withoutPush<T extends Partial<SourceRow>>(row: T): T {
	const out = { ...row };
	for (const key of PUSH_FIELDS) delete out[key];
	return out;
}

/** The push fields `row` has. */
function pushFieldsOf(row: SourceRow | undefined): PushSave["fields"] {
	const out: PushSave["fields"] = {};
	for (const key of PUSH_FIELDS) if (row?.[key] !== undefined) out[key] = row[key];
	return out;
}

const NOTHING = async () => {};

/**
 * Plans a save's push changes (§11.2, §11.6): turning the receiver's toggle on generates a push
 * ID, and a secret when the receiver uses the generated one (written now, as a `secret`
 * credential); turning it off clears them, deletes the inbox's rows and the secrets. `before` is
 * the stored row (none for a new source).
 */
export async function preparePush(
	deps: PushSaveDeps,
	sourceId: string,
	kind: string | undefined,
	config: Readonly<Record<string, unknown>> | undefined,
	before: SourceRow | undefined,
): Promise<PushSave> {
	const receiver = receiverOf(deps.push, kind);
	const wasOn = before?.pushId !== undefined;
	const previousPushId = before?.pushId;
	const on = receiver !== undefined && pushOn(receiver, config);
	if (on === wasOn) {
		return {
			changed: false,
			previousPushId,
			fields: pushFieldsOf(before),
			afterSave: NOTHING,
			rollback: NOTHING,
		};
	}
	if (on && receiver) {
		const pushId = newPushId();
		let secret: string | undefined;
		let name: string | undefined;
		if (generates(receiver, config ?? {})) {
			name = pushSecretName(sourceId);
			secret = newPushSecret();
			await setCredential(deps.settings, name, { kind: "secret", value: secret });
		}
		return {
			changed: true,
			previousPushId,
			fields: { pushId, ...(name === undefined ? {} : { pushSecretName: name }) },
			...(secret === undefined ? {} : { secret }),
			afterSave: async () => {
				await deps.inbox?.kv.set(pushToKey(pushId), sourceId);
			},
			rollback: async () => {
				if (name !== undefined) await deleteSecrets(deps.settings, name);
			},
		};
	}
	const old = before as SourceRow;
	return {
		changed: true,
		previousPushId,
		fields: {},
		afterSave: async () => {
			if (old.pushId !== undefined) await deps.inbox?.kv.delete(pushToKey(old.pushId));
			if (deps.inbox) await pushOff(deps.inbox, sourceId);
			if (old.pushSecretName !== undefined) await deleteSecrets(deps.settings, old.pushSecretName);
		},
		rollback: NOTHING,
	};
}

/** Deletes a generated secret and its previous one, each when it exists. */
async function deleteSecrets(settings: CredentialSettings, name: string): Promise<void> {
	for (const n of [name, previousSecretName(name)]) {
		if ((await getCredential(settings, n)) !== null) {
			await deleteCredential(settings, n).catch(() => {});
		}
	}
}

/** A deleted source's push state: its key, its inbox and its generated secrets. Best effort. */
export async function forgetPush(deps: PushSaveDeps, row: SourceRow): Promise<void> {
	if (row.pushId !== undefined) await deps.inbox?.kv.delete(pushToKey(row.pushId));
	if (deps.inbox) await forgetInbox(deps.inbox, row.id);
	if (row.pushSecretName !== undefined) await deleteSecrets(deps.settings, row.pushSecretName);
}

/** What `sources/push` answers for `status`. */
export interface PushStatus {
	url: string | null;
	/** Whether the source has a generated secret (Rotate applies). */
	generated: boolean;
	lastDeliveryAt: string | null;
	lastFailedVerificationAt: string | null;
	/** While the previous secret is still accepted: when Rotate made it. */
	rotatedAt: string | null;
}

export interface PushServiceDeps {
	sources: KvCollection<SourceRow>;
	settings: CredentialSettings;
	inbox: InboxDeps;
	siteUrl: string | undefined;
	now: () => number;
}

const noPush = (id: string) =>
	new ServiceError("PUSH_OFF", `Push is off for source ${id}; turn on Push changes first`, 409);

async function pushSource(deps: Pick<PushServiceDeps, "sources">, id: string): Promise<SourceRow> {
	const row = await deps.sources.get(id);
	if (!row) throw new ServiceError("NOT_FOUND", `Source ${id} not found`, 404);
	if (row.pushId === undefined) throw noPush(id);
	return row;
}

const isoOrNull = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

/** The source's push URL, its last delivery and last failed verification, and its rotation. */
export async function pushStatus(deps: PushServiceDeps, id: string): Promise<PushStatus> {
	const row = await pushSource(deps, id);
	const meta = await readMeta(deps.inbox, id);
	const rotated = row.pushRotatedAt === undefined ? Number.NaN : Date.parse(row.pushRotatedAt);
	const previousLive =
		row.pushSecretName !== undefined &&
		deps.now() < rotated + PUSH_PREVIOUS_SECRET_MS &&
		(await getCredential(deps.settings, previousSecretName(row.pushSecretName))) !== null;
	return {
		url: pushUrlOf(deps.siteUrl, row.pushId as string),
		generated: row.pushSecretName !== undefined,
		lastDeliveryAt: isoOrNull(meta.lastDeliveryAt),
		lastFailedVerificationAt: isoOrNull(meta.lastFailedVerificationAt),
		rotatedAt: previousLive ? (row.pushRotatedAt as string) : null,
	};
}

/** Writes `change` onto the newest source row by compare-and-set. */
async function changeSource(
	deps: Pick<PushServiceDeps, "sources">,
	id: string,
	change: (row: SourceRow) => SourceRow,
): Promise<SourceRow> {
	for (let attempt = 0; attempt < 5; attempt++) {
		const read = await deps.sources.getVersioned(id);
		if (!read) throw new ServiceError("NOT_FOUND", `Source ${id} not found`, 404);
		const next = change(read.value);
		if ((await deps.sources.compareAndSet(id, read.revision, next)).applied) return next;
	}
	throw new ServiceError("CONFLICT", "The source kept changing; try again", 409);
}

/**
 * Rotate (§11.2): a new generated secret, answered once; the current one becomes the previous
 * secret, accepted for 24 hours from now (`pushRotatedAt`) until it is pasted into the sender.
 */
export async function rotatePushSecret(
	deps: PushServiceDeps,
	id: string,
): Promise<{ secret: string; rotatedAt: string }> {
	const row = await pushSource(deps, id);
	const name = row.pushSecretName;
	if (name === undefined) {
		throw new ServiceError(
			"NO_GENERATED_SECRET",
			"This source's secret isn't one Flux Importer generates",
			409,
		);
	}
	const current = await getCredential(deps.settings, name);
	if (current?.kind === "secret") {
		await setCredential(deps.settings, previousSecretName(name), {
			kind: "secret",
			value: current.value,
		});
	}
	const secret = newPushSecret();
	await setCredential(deps.settings, name, { kind: "secret", value: secret });
	const rotatedAt = new Date(deps.now()).toISOString();
	await changeSource(deps, id, (r) => ({ ...r, pushRotatedAt: rotatedAt }));
	return { secret, rotatedAt };
}

/** "Revoke the old secret now" (§11.2): the previous secret goes at once. */
export async function revokePreviousSecret(
	deps: PushServiceDeps,
	id: string,
): Promise<{ revoked: true }> {
	const row = await pushSource(deps, id);
	if (row.pushSecretName !== undefined) {
		const name = previousSecretName(row.pushSecretName);
		if ((await getCredential(deps.settings, name)) !== null)
			await deleteCredential(deps.settings, name);
	}
	await changeSource(deps, id, (r) => {
		const { pushRotatedAt: _r, ...rest } = r;
		return rest;
	});
	return { revoked: true };
}

/**
 * The retention sweep's share of the secrets (§11.2): a previous secret 24 hours after its
 * rotation is deleted, and `pushRotatedAt` cleared. Answers how many were deleted.
 */
export async function sweepPreviousSecrets(
	deps: Pick<PushServiceDeps, "sources" | "settings" | "now">,
): Promise<number> {
	let deleted = 0;
	let cursor: string | undefined;
	do {
		const page = await deps.sources.query({ limit: 100, ...(cursor ? { cursor } : {}) });
		for (const { id, data } of page.items) {
			if (data.pushRotatedAt === undefined) continue;
			if (deps.now() < Date.parse(data.pushRotatedAt) + PUSH_PREVIOUS_SECRET_MS) continue;
			if (data.pushSecretName !== undefined) {
				const name = previousSecretName(data.pushSecretName);
				if ((await getCredential(deps.settings, name)) !== null) {
					await deleteCredential(deps.settings, name);
					deleted++;
				}
			}
			await changeSource(deps, id, (r) => {
				const { pushRotatedAt: _r, ...rest } = r;
				return rest;
			}).catch(() => {});
		}
		cursor = page.hasMore ? page.cursor : undefined;
	} while (cursor);
	return deleted;
}

/**
 * The push hooks of `extensions`, checked once by `createPlugin`: each receiver names a kind a
 * provider registered and has its functions; the hooks are functions. Frozen copies.
 */
export function checkPushHooks(
	extensions: Pick<
		FluxImporterExtensions,
		"pushReceivers" | "licenceCached" | "onSourceSaved" | "onSourceDeleted"
	>,
	providers: SourceProviders,
): PushHooks | undefined {
	const { pushReceivers, licenceCached, onSourceSaved, onSourceDeleted } = extensions;
	for (const [name, hook] of Object.entries({ licenceCached, onSourceSaved, onSourceDeleted })) {
		if (hook !== undefined && typeof hook !== "function") {
			throw new Error(`fluximporter: the extension's ${name} isn't a function`);
		}
	}
	const receivers: Record<string, PushReceiver> = {};
	for (const [kind, receiver] of Object.entries(pushReceivers ?? {})) {
		if (!providers.has(kind)) {
			throw new Error(`fluximporter: the push receiver "${kind}" names no source provider's kind`);
		}
		for (const fn of ["secretOf", "deliveryId", "verify", "hints"] as const) {
			if (typeof receiver?.[fn] !== "function") {
				throw new Error(`fluximporter: the push receiver "${kind}" has no ${fn} function`);
			}
		}
		if (receiver.triggeredAt !== undefined && typeof receiver.triggeredAt !== "function") {
			throw new Error(`fluximporter: the push receiver "${kind}"'s triggeredAt isn't a function`);
		}
		if (typeof receiver.toggleField !== "string" || receiver.toggleField === "") {
			throw new Error(`fluximporter: the push receiver "${kind}" has no toggleField`);
		}
		if (!(Number.isInteger(receiver.maxBytes) && receiver.maxBytes > 0)) {
			throw new Error(`fluximporter: the push receiver "${kind}" has no whole maxBytes`);
		}
		receivers[kind] = Object.freeze({ ...receiver });
	}
	if (
		Object.keys(receivers).length === 0 &&
		licenceCached === undefined &&
		onSourceSaved === undefined &&
		onSourceDeleted === undefined
	) {
		return undefined;
	}
	return Object.freeze({
		receivers: Object.freeze(receivers),
		...(licenceCached ? { licenceCached } : {}),
		...(onSourceSaved ? { onSourceSaved } : {}),
		...(onSourceDeleted ? { onSourceDeleted } : {}),
	});
}

/**
 * A push source's fetch input (§11.4, §11.5 "Reading"): drains up to the committed fetch's
 * `inboxMark` (clearing an overflow a committed full fetch read past), then `beginRead`, whose
 * `readMark` the fetch reads up to and records as `state.inboxMark`. Undefined while push is off.
 */
export async function pushInputOf(
	deps: {
		push?: PushHooks | undefined;
		inbox?: InboxDeps | undefined;
		siteUrl: string | undefined;
	},
	source: SourceRow,
): Promise<ProviderPush | undefined> {
	const receiver = receiverOf(deps.push, source.kind);
	const { inbox } = deps;
	if (!inbox || source.pushId === undefined || !pushOn(receiver, source.config)) return;
	// A failed or refused fetch committed nothing, so `lastFetch` is still the committed one.
	const state = source.lastFetch?.state as CommittedState | undefined;
	const mark = inboxMarkOf(state);
	if (mark !== null) await drainInbox(inbox, source.id, mark, wasFull(state));
	const { readMark, count, overflow } = await beginRead(inbox, source.id);
	const url = pushUrlOf(deps.siteUrl, source.pushId);
	return Object.freeze({
		...(url === null ? {} : { url }),
		count,
		overflow,
		seq: readMark,
		pages: () => pages(inbox, source.id, readMark),
	});
}

export interface RemarkDeps {
	sources: Pick<KvCollection<SourceRow>, "get">;
	inbox: InboxDeps;
	push: PushHooks;
	/** The cached licence state; never the network. */
	licence: () => Promise<"active" | "inactive">;
	markDueSoon: (sourceId: string) => Promise<number>;
}

/**
 * The end-of-run re-mark (§11.7, D54): after a run of the source that committed, its schedules
 * are marked again when the meta record's `seq` is above the committed `inboxMark` (a hint or an
 * overflow came after what the run read), only with push on and the licence active. Best effort:
 * a failure is the next delivery's to make good.
 */
export async function remarkAfterRun(deps: RemarkDeps, sourceId: string): Promise<boolean> {
	try {
		const row = await deps.sources.get(sourceId);
		if (!row || row.pushId === undefined) return false;
		if (!pushOn(receiverOf(deps.push, row.kind), row.config)) return false;
		const mark = inboxMarkOf(row.lastFetch?.state as CommittedState | undefined);
		const meta =
			(await deps.inbox.kv.get(metaKey(sourceId))) === null
				? null
				: await readMeta(deps.inbox, sourceId);
		if (!needsRemark(meta, mark)) return false;
		if ((await deps.licence()) !== "active") return false;
		await deps.markDueSoon(sourceId);
		return true;
	} catch {
		return false;
	}
}

export interface PushSweepDeps extends InboxDeps {
	sources: KvCollection<SourceRow>;
	settings: CredentialSettings;
}

/**
 * The retention sweep's push share (§11.4 "Bounds", §11.7 "The sweep"): each source's inbox
 * against its committed `inboxMark`; the inbox of a source that is gone; push keys naming no
 * source with that push ID; the per-minute counters; and previous secrets past 24 hours.
 */
export async function sweepPush(deps: PushSweepDeps): Promise<{
	sources: number;
	forgotten: number;
	keys: number;
	counters: number;
	secrets: number;
}> {
	let sources = 0;
	let forgotten = 0;
	for (const { key } of await deps.kv.list(PUSH_META_PREFIX)) {
		const id = key.slice(PUSH_META_PREFIX.length);
		const row = await deps.sources.get(id);
		if (!row) {
			await forgetInbox(deps, id);
			forgotten++;
			continue;
		}
		await sweepInbox(
			deps,
			id,
			inboxMarkOf(row.lastFetch?.state as CommittedState | undefined) ?? 0,
		);
		sources++;
	}
	let keys = 0;
	for (const { key, value } of await deps.kv.list(PUSH_TO_PREFIX)) {
		const pushId = key.slice(PUSH_TO_PREFIX.length);
		const row = typeof value === "string" ? await deps.sources.get(value) : null;
		if (row?.pushId !== pushId) {
			await deps.kv.delete(key);
			keys++;
		}
	}
	const counters = await sweepCounters(deps);
	const secrets = await sweepPreviousSecrets(deps);
	return { sources, forgotten, keys, counters, secrets };
}
