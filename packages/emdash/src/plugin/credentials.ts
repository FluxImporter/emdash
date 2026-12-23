import type { PluginContext } from "emdash";
import { emdashErrorCode } from "../emdash/errors.js";
import { checkHost, parseSourceUrl, UrlSourceError } from "../sources/net.js";
import { ServiceError } from "./service.js";

/**
 * Named credentials live as one JSON object in the `credentials` setting, declared
 * `type: "secret"` so EmDash stores it encrypted (AES-GCM, `EMDASH_ENCRYPTION_KEY`; Fact S1).
 * An entry is a header credential (a URL source's header), a secret (a multi-line value a
 * provider's connector reads), or one of the two OAuth kinds of connectors.md §10.2: their fields,
 * their write-only client secret and their token state, which only the core's completion step and
 * token source write (`setOAuthTokens`). Only `getCredential` returns a value, to the fetch paths
 * and the token source; a listing never holds a secret or a token.
 */

export const CREDENTIALS_SETTING = "credentials";
export const CREDENTIAL_NAME = /^[a-z0-9-]{1,64}$/;
/** An HTTP token (RFC 9110 section 5.6.2). */
export const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,100}$/;
/** Printable ASCII, space and tab: no CR, LF or other control characters. */
export const HEADER_VALUE = /^[\t\x20-\x7e]{1,4096}$/;
/** A multi-line secret such as a PEM key: 1-16,384 characters, no control characters but tab, LF, CR. */
export const SECRET_VALUE = /^[\t\n\r\x20-\x7e\u00a0-\u{10ffff}]{1,16384}$/u;
/** Headers a credential may not set: framing, hop-by-hop, and the ones the fetcher owns. */
export const FORBIDDEN_HEADERS = new Set([
	"host",
	"cookie",
	"content-length",
	"transfer-encoding",
	"connection",
	"keep-alive",
	"proxy-connection",
	"proxy-authenticate",
	"proxy-authorization",
	"te",
	"trailer",
	"upgrade",
	"if-none-match",
	"if-modified-since",
]);

const CAS_ATTEMPTS = 5;

export type CredentialSettings = Pick<PluginContext["settings"], "getVersioned" | "compareAndSet">;

export type OAuthProfile = "generic" | "google" | "shopify";

/** `oauth2-client` (client credentials), connectors.md §10.2. */
export interface OAuthClientFields {
	profile: "generic" | "shopify";
	tokenUrl?: string;
	shop?: string;
	clientId: string;
	clientSecret: string;
	scope?: string;
	audience?: string;
	clientAuth: "basic" | "post";
}

/** `oauth2-code` (authorisation code), connectors.md §10.2. */
export interface OAuthCodeFields {
	profile: OAuthProfile;
	authorizeUrl?: string;
	tokenUrl?: string;
	shop?: string;
	clientId: string;
	clientSecret?: string;
	scope?: string;
	clientAuth: "basic" | "post" | "none";
}

/** The token state (connectors.md §10.4); times are epoch milliseconds. */
export interface OAuthTokens {
	accessToken: string;
	refreshToken?: string;
	expiresAt?: number;
	refreshExpiresAt?: number;
	scope?: string;
	connectedAt: number;
	connectedBy: string;
}

export type StoredCredential =
	| { kind: "header"; header: string; value: string }
	| { kind: "secret"; value: string }
	| ({ kind: "oauth2-client" } & OAuthClientFields & { tokens?: OAuthTokens })
	| ({ kind: "oauth2-code" } & OAuthCodeFields & {
				tokens?: OAuthTokens;
				needsReconnect?: boolean;
			});

export type OAuthCredential = Extract<StoredCredential, { kind: "oauth2-client" | "oauth2-code" }>;

/**
 * What `credentials/set` takes for an OAuth kind: the fields, with `clientSecret` optional (left
 * out, an edit keeps the stored one) and never tokens.
 */
export type OAuthCredentialInput =
	| ({ kind: "oauth2-client" } & Omit<
			OAuthClientFields,
			"profile" | "clientSecret" | "clientAuth"
	  > & {
				profile?: OAuthClientFields["profile"];
				clientSecret?: string;
				clientAuth?: "basic" | "post";
			})
	| ({ kind: "oauth2-code" } & Omit<OAuthCodeFields, "profile" | "clientAuth"> & {
				profile?: OAuthProfile;
				clientAuth?: "basic" | "post" | "none";
			});

export type CredentialInput =
	| { kind: "header"; header: string; value: string }
	| { kind: "secret"; value: string }
	| OAuthCredentialInput;

export interface CredentialInfo {
	name: string;
	kind: StoredCredential["kind"];
	header?: string;
	profile?: string;
	shop?: string;
	/** `oauth2-code`: whether tokens are stored, and what they say. */
	connected?: boolean;
	connectedAt?: number;
	expiresAt?: number;
	scope?: string;
	needsReconnect?: boolean;
}

export const OAUTH_KINDS: readonly OAuthCredential["kind"][] = ["oauth2-client", "oauth2-code"];

export function isOAuthCredential(c: StoredCredential | null | undefined): c is OAuthCredential {
	return c?.kind === "oauth2-client" || c?.kind === "oauth2-code";
}

/**
 * The one scope each fixed profile asks for (connectors.md §10.6 and the design appendix §6.2),
 * which the identity covers; `generic` takes the credential's own. Exported so Pro can check that
 * its protocol's `fixedScope(profile)` gives the same value.
 */
export const OAUTH_FIXED_SCOPES: Readonly<Record<"google" | "shopify", string>> = {
	google: "https://www.googleapis.com/auth/spreadsheets.readonly",
	shopify: "read_products,read_content",
};

const CLIENT_ID = /^[\x20-\x7e]{1,512}$/;
const CLIENT_SECRET = /^[\x20-\x7e]{1,4096}$/;
const SCOPE = /^[\x20-\x7e]{1,2048}$/;
const AUDIENCE = /^[\x20-\x7e]{1,512}$/;
export const SHOP = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
const OAUTH_URL_MAX = 2048;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

const optionalText = (value: unknown, rule: RegExp): string | undefined | null =>
	value === undefined || value === ""
		? undefined
		: typeof value === "string" && rule.test(value)
			? value
			: null;

/** A URL as the OAuth fields keep it: http(s), parsed, at most 2,048 characters. */
function urlText(value: unknown): string | null {
	if (typeof value !== "string" || value.length > OAUTH_URL_MAX) return null;
	try {
		const url = new URL(value);
		return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
	} catch {
		return null;
	}
}

/**
 * The OAuth fields of `entry`, normalised with each profile's defaults (connectors.md §10.2), or
 * null when they break a rule. The client secret may be absent here: `requireSecret` decides.
 */
function oauthFields(
	kind: OAuthCredential["kind"],
	entry: Record<string, unknown>,
): (OAuthClientFields | Omit<OAuthClientFields, "clientSecret"> | OAuthCodeFields) | null {
	const profile = entry.profile ?? "generic";
	const profiles =
		kind === "oauth2-client" ? ["generic", "shopify"] : ["generic", "google", "shopify"];
	if (typeof profile !== "string" || !profiles.includes(profile)) return null;
	if (typeof entry.clientId !== "string" || !CLIENT_ID.test(entry.clientId)) return null;
	const clientSecret = optionalText(entry.clientSecret, CLIENT_SECRET);
	if (clientSecret === null) return null;
	const out: Record<string, unknown> = { profile, clientId: entry.clientId };
	if (clientSecret !== undefined) out.clientSecret = clientSecret;
	if (profile === "shopify") {
		const shop = typeof entry.shop === "string" ? entry.shop.toLowerCase() : null;
		if (shop === null || !SHOP.test(shop)) return null;
		out.shop = shop;
		out.clientAuth = "post";
	} else if (profile === "google") {
		out.clientAuth = "post";
	} else {
		const tokenUrl = urlText(entry.tokenUrl);
		if (tokenUrl === null) return null;
		out.tokenUrl = tokenUrl;
		if (kind === "oauth2-code") {
			const authorizeUrl = urlText(entry.authorizeUrl);
			if (authorizeUrl === null) return null;
			out.authorizeUrl = authorizeUrl;
		}
		const scope = optionalText(entry.scope, SCOPE);
		if (scope === null) return null;
		if (scope !== undefined) out.scope = scope;
		if (kind === "oauth2-client") {
			const audience = optionalText(entry.audience, AUDIENCE);
			if (audience === null) return null;
			if (audience !== undefined) out.audience = audience;
		}
		const auths = kind === "oauth2-client" ? ["basic", "post"] : ["basic", "post", "none"];
		const auth =
			entry.clientAuth ?? (kind === "oauth2-code" && clientSecret === undefined ? "none" : "basic");
		if (typeof auth !== "string" || !auths.includes(auth)) return null;
		out.clientAuth = auth;
	}
	return out as unknown as OAuthClientFields;
}

/** Whether the kind and profile need a client secret: every one but a generic sign-in client. */
function needsSecret(
	kind: OAuthCredential["kind"],
	fields: { profile: string; clientAuth: string },
) {
	return kind === "oauth2-client" || fields.profile !== "generic" || fields.clientAuth !== "none";
}

const finiteTime = (value: unknown) =>
	typeof value === "number" && Number.isFinite(value) ? value : undefined;

/**
 * The token state, or undefined for anything else: tokens that can't be read (a changed key, a
 * hand edit) are treated as none (connectors.md §10.5).
 */
function parseTokens(value: unknown): OAuthTokens | undefined {
	if (!isRecord(value)) return undefined;
	const { accessToken, refreshToken, scope, connectedBy } = value;
	const connectedAt = finiteTime(value.connectedAt);
	if (typeof accessToken !== "string" || accessToken === "") return undefined;
	if (connectedAt === undefined || typeof connectedBy !== "string") return undefined;
	const expiresAt = finiteTime(value.expiresAt);
	const refreshExpiresAt = finiteTime(value.refreshExpiresAt);
	return {
		accessToken,
		...(typeof refreshToken === "string" && refreshToken !== "" ? { refreshToken } : {}),
		...(expiresAt === undefined ? {} : { expiresAt }),
		...(refreshExpiresAt === undefined ? {} : { refreshExpiresAt }),
		...(typeof scope === "string" ? { scope } : {}),
		connectedAt,
		connectedBy,
	};
}

/**
 * The rules `credentials/set` applies. Stored entries are checked again because the admin
 * settings page can write any text (Fact S3), and a runtime header error could quote the value.
 */
function toStored(name: string, entry: Record<string, unknown>): StoredCredential | null {
	if (!CREDENTIAL_NAME.test(name)) return null;
	if (entry.kind === "oauth2-client" || entry.kind === "oauth2-code") {
		const kind = entry.kind;
		const fields = oauthFields(kind, entry);
		if (!fields || (needsSecret(kind, fields) && !("clientSecret" in fields))) return null;
		const tokens = parseTokens(entry.tokens);
		return {
			kind,
			...fields,
			...(tokens ? { tokens } : {}),
			...(kind === "oauth2-code" && entry.needsReconnect === true ? { needsReconnect: true } : {}),
		} as OAuthCredential;
	}
	if (typeof entry.value !== "string") return null;
	// An entry saved before kinds has none and is a header.
	const kind = entry.kind ?? "header";
	if (kind === "secret") {
		return SECRET_VALUE.test(entry.value) ? { kind, value: entry.value } : null;
	}
	const { header } = entry;
	const { value } = entry;
	if (
		kind === "header" &&
		typeof header === "string" &&
		HEADER_NAME.test(header) &&
		!FORBIDDEN_HEADERS.has(header.toLowerCase()) &&
		HEADER_VALUE.test(value)
	) {
		return { kind, header, value };
	}
	return null;
}

/**
 * Reads the stored JSON. A value that is not that JSON (the admin settings page can overwrite
 * the field with any text) reads as no credentials, so the next `credentials/set` replaces it.
 */
function parse(value: unknown): Map<string, StoredCredential> {
	const out = new Map<string, StoredCredential>();
	if (typeof value !== "string") return out;
	let data: unknown;
	try {
		data = JSON.parse(value);
	} catch {
		return out;
	}
	if (!isRecord(data)) return out;
	for (const [name, entry] of Object.entries(data)) {
		const credential = isRecord(entry) ? toStored(name, entry) : null;
		if (credential) out.set(name, credential);
	}
	return out;
}

const HEX = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

/** The lower-case hex SHA-256 of `text`'s UTF-8 bytes (WebCrypto). */
export async function sha256Hex(text: string): Promise<string> {
	return HEX(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

/**
 * The credential's identity (connectors.md §10.2): the SHA-256 of its profile, shop, token URL,
 * authorisation URL, client ID and scope (the fixed one for `google` and `shopify`). Tokens are
 * written only while it is unchanged; a new client secret keeps it. Async: WebCrypto's digest is.
 */
export async function oauthIdentity(c: StoredCredential): Promise<string> {
	if (!isOAuthCredential(c)) return sha256Hex(JSON.stringify([c.kind]));
	const scope = c.profile === "generic" ? (c.scope ?? null) : OAUTH_FIXED_SCOPES[c.profile];
	const authorizeUrl = c.kind === "oauth2-code" ? (c.authorizeUrl ?? null) : null;
	return sha256Hex(
		JSON.stringify([
			c.kind,
			c.profile,
			c.shop ?? null,
			c.tokenUrl ?? null,
			authorizeUrl,
			c.clientId,
			scope,
		]),
	);
}

/** EmDash's encryption errors (a missing or malformed key) become a 500 without the value. */
async function guarded<T>(run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (e) {
		const code = emdashErrorCode(e) ?? "";
		if (code.startsWith("PLUGIN_SETTING_") || code === "INVALID_ENCRYPTION_KEY") {
			const message = e instanceof Error ? e.message : code;
			throw new ServiceError(
				"CREDENTIALS_UNAVAILABLE",
				`Credentials are unavailable: ${message}`,
				500,
			);
		}
		throw e;
	}
}

async function read(
	settings: CredentialSettings,
): Promise<{ credentials: Map<string, StoredCredential>; revision: string | null }> {
	const current = await guarded(() => settings.getVersioned<string>(CREDENTIALS_SETTING));
	return { credentials: parse(current?.value), revision: current?.revision ?? null };
}

async function update(
	settings: CredentialSettings,
	change: (credentials: Map<string, StoredCredential>) => void | Promise<void>,
): Promise<void> {
	for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt++) {
		const { credentials, revision } = await read(settings);
		await change(credentials);
		const value = JSON.stringify(Object.fromEntries(credentials));
		const result = await guarded(() =>
			settings.compareAndSet(CREDENTIALS_SETTING, revision, value),
		);
		if (result.applied) return;
	}
	throw new ServiceError("CONFLICT", "The credentials changed during the update; try again", 409);
}

const badConfig = (message: string) => new ServiceError("BAD_CONFIG", message, 400);

/** Where a saved OAuth URL may point (connectors.md §10.2, §10.3). */
export interface OAuthUrlRules {
	/** Development: `http` URLs and, through the guard, private hosts. */
	dev: boolean;
	/** The site's `allowPrivateNetwork` (development only). */
	allowPrivateNetwork: boolean;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * Checks a saved credential's URLs: `tokenUrl` is `https` and passes the guard's host checks
 * (`http` in development only), and `authorizeUrl` is `https` (`http://localhost` and
 * `127.0.0.1` in development), never fetched. `BAD_CONFIG` with the guard's message otherwise.
 */
function checkOAuthUrls(
	fields: { tokenUrl?: string; authorizeUrl?: string },
	rules: OAuthUrlRules,
) {
	if (fields.tokenUrl !== undefined) {
		try {
			const url = parseSourceUrl(fields.tokenUrl);
			if (url.protocol !== "https:" && !rules.dev) {
				throw new UrlSourceError("URL_BLOCKED", "The token URL must be https");
			}
			checkHost(url, rules.allowPrivateNetwork);
		} catch (e) {
			throw badConfig(e instanceof UrlSourceError ? e.message : "The token URL is not valid");
		}
	}
	if (fields.authorizeUrl !== undefined) {
		const url = new URL(fields.authorizeUrl);
		const local = rules.dev && url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
		if (url.protocol !== "https:" && !local) {
			throw badConfig("The authorisation URL must be https (http://localhost in development)");
		}
	}
}

/**
 * The entry `credentials/set` stores for `input`: an OAuth kind keeps the stored client secret
 * when none is given, and its tokens (and `needsReconnect`) only while the identity is unchanged:
 * a new profile, shop, token or authorisation URL, client ID or scope drops them (connectors.md
 * §10.2). `BAD_CONFIG` for fields that break a rule.
 */
async function storedEntry(
	input: CredentialInput,
	existing: StoredCredential | undefined,
	rules: OAuthUrlRules,
): Promise<StoredCredential> {
	if (input.kind === "secret") return { kind: "secret", value: input.value };
	if (input.kind === "header") return { kind: "header", header: input.header, value: input.value };
	const { kind } = input;
	const same = existing?.kind === kind ? (existing as OAuthCredential) : undefined;
	const entry: Record<string, unknown> = { ...input };
	if (entry.clientSecret === undefined && same?.clientSecret !== undefined) {
		entry.clientSecret = same.clientSecret;
	}
	const fields = oauthFields(kind, entry);
	if (!fields) {
		throw badConfig(
			"The OAuth credential's fields break a rule of its kind and profile (connectors.md §10.2)",
		);
	}
	if (needsSecret(kind, fields) && !("clientSecret" in fields)) {
		throw badConfig("This OAuth credential needs a client secret");
	}
	checkOAuthUrls(fields as { tokenUrl?: string; authorizeUrl?: string }, rules);
	const next = { kind, ...fields } as OAuthCredential;
	if (same?.tokens && (await oauthIdentity(same)) === (await oauthIdentity(next))) {
		next.tokens = same.tokens;
		if (next.kind === "oauth2-code" && same.kind === "oauth2-code" && same.needsReconnect) {
			next.needsReconnect = true;
		}
	}
	return next;
}

/**
 * What revoking a connected sign-in's grant gave (connectors.md §10.5): `unavailable` when nothing
 * could revoke it (no protocol, the licence refused, or a profile with no revocation).
 */
export type RevokeResult = "revoked" | "failed" | "unavailable";

/** Revokes a connected sign-in's grant, best-effort: it never throws. */
export type RevokeGrant = (credential: OAuthCredential) => Promise<RevokeResult>;

/** A connected `oauth2-code` entry: one whose grant a delete or a new identity drops. */
function connectedSignIn(c: StoredCredential | undefined): c is OAuthCredential {
	return c?.kind === "oauth2-code" && c.tokens !== undefined;
}

/**
 * Adds or replaces a credential. Returns what a listing shows of it, never a secret or a token.
 * An OAuth entry is checked with `rules` (by default production's: https, public hosts only).
 * Replacing a connected sign-in with an entry that drops its tokens (a changed identity, another
 * kind) first revokes the grant with `revoke`, best-effort, and the answer says how it went
 * (`revoke`); without `revoke` it is `unavailable` (connectors.md §10.5).
 */
export async function setCredential(
	settings: CredentialSettings,
	name: string,
	credential: CredentialInput,
	rules: OAuthUrlRules = { dev: false, allowPrivateNetwork: false },
	revoke?: RevokeGrant,
): Promise<CredentialInfo & { revoke?: RevokeResult }> {
	const previous = (await read(settings)).credentials.get(name);
	let revoked: RevokeResult | undefined;
	if (connectedSignIn(previous)) {
		// Checked first, so a refused save revokes nothing.
		const next = await storedEntry(credential, previous, rules);
		if (next.kind !== "oauth2-code" || next.tokens === undefined) {
			revoked = revoke ? await revoke(previous) : "unavailable";
		}
	}
	let stored: StoredCredential | undefined;
	await update(settings, async (credentials) => {
		stored = await storedEntry(credential, credentials.get(name), rules);
		credentials.set(name, stored);
	});
	return {
		...info(name, stored as StoredCredential),
		...(revoked === undefined ? {} : { revoke: revoked }),
	};
}

function info(name: string, credential: StoredCredential): CredentialInfo {
	if (credential.kind === "secret") return { name, kind: "secret" };
	if (credential.kind === "header") return { name, kind: "header", header: credential.header };
	const base: CredentialInfo = {
		name,
		kind: credential.kind,
		profile: credential.profile,
		...(credential.shop === undefined ? {} : { shop: credential.shop }),
	};
	if (credential.kind === "oauth2-client") return base;
	const { tokens } = credential;
	return {
		...base,
		connected: tokens !== undefined,
		...(tokens === undefined ? {} : { connectedAt: tokens.connectedAt }),
		...(tokens?.expiresAt === undefined ? {} : { expiresAt: tokens.expiresAt }),
		...(tokens?.scope === undefined ? {} : { scope: tokens.scope }),
		...(credential.needsReconnect ? { needsReconnect: true } : {}),
	};
}

/** How long `setOAuthTokens` waits between lost compare-and-sets: 50 ms, doubling up to 1 s. */
function backoff(attempt: number): number {
	return Math.min(50 * 2 ** attempt, 1000);
}

export interface SetTokensOptions {
	/** Epoch ms: 10 s before the lock expires, or the fetch's deadline if that comes first. */
	deadline: number;
	/** Set `needsReconnect` (an `invalid_grant` on refresh); otherwise it is cleared. */
	needsReconnect?: boolean;
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
	/** Told when the write gives up at the deadline. */
	warn?: (message: string) => void;
}

/**
 * Writes an OAuth credential's token state (`null` deletes it) through the store's
 * compare-and-set loop, only while its identity is `expectedIdentity` (connectors.md §10.4). It
 * retries until the write lands, until the identity changes (`"identity-changed"`: the credential
 * was edited or deleted, and nothing is written), or until `deadline`, when it logs and fails with
 * `CONNECT_FAILED`. The first attempt is always made: an answered refresh may have rotated the
 * refresh token, so the deadline only stops the retries. The caller holds the credential's lock
 * throughout, and `deadline` comes from that lock.
 */
export async function setOAuthTokens(
	settings: CredentialSettings,
	name: string,
	tokens: OAuthTokens | null,
	expectedIdentity: string,
	opts: SetTokensOptions,
): Promise<"written" | "identity-changed"> {
	const now = opts.now ?? Date.now;
	const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
	for (let attempt = 0; ; attempt++) {
		if (attempt > 0 && now() >= opts.deadline) {
			(opts.warn ?? console.warn)(
				`fluximporter: the new sign-in of credential "${name}" couldn't be saved before its deadline`,
			);
			throw new ServiceError(
				"CONNECT_FAILED",
				"Couldn't save the new sign-in; reconnect if the next run fails",
				503,
			);
		}
		const { credentials, revision } = await read(settings);
		const current = credentials.get(name);
		if (!isOAuthCredential(current) || (await oauthIdentity(current)) !== expectedIdentity) {
			return "identity-changed";
		}
		const { tokens: _tokens, ...fields } = current;
		const next = { ...fields } as OAuthCredential & { needsReconnect?: boolean };
		delete next.needsReconnect;
		if (tokens !== null) next.tokens = tokens;
		if (opts.needsReconnect && next.kind === "oauth2-code") next.needsReconnect = true;
		credentials.set(name, next);
		const value = JSON.stringify(Object.fromEntries(credentials));
		const result = await guarded(() =>
			settings.compareAndSet(CREDENTIALS_SETTING, revision, value),
		);
		if (result.applied) return "written";
		// Never past the deadline, so the last try is at it, not after the lock's margin.
		await sleep(Math.min(backoff(attempt), Math.max(0, opts.deadline - now())));
	}
}

/**
 * Deletes a credential. A connected sign-in's grant is revoked first with `revoke`, best-effort:
 * a failed revoke never blocks the delete, and the answer says how it went (`revoke`, for a
 * connected sign-in only; `unavailable` without `revoke`; connectors.md §10.5).
 */
export async function deleteCredential(
	settings: CredentialSettings,
	name: string,
	revoke?: RevokeGrant,
): Promise<{ deleted: true; revoke?: RevokeResult }> {
	const previous = (await read(settings)).credentials.get(name);
	if (previous === undefined) {
		throw new ServiceError("NOT_FOUND", `Credential "${name}" not found`, 404);
	}
	const revoked = connectedSignIn(previous)
		? revoke
			? await revoke(previous)
			: "unavailable"
		: undefined;
	let found = false;
	await update(settings, (credentials) => {
		found = credentials.delete(name);
	});
	if (!found) throw new ServiceError("NOT_FOUND", `Credential "${name}" not found`, 404);
	return { deleted: true, ...(revoked === undefined ? {} : { revoke: revoked }) };
}

export async function listCredentials(settings: CredentialSettings): Promise<CredentialInfo[]> {
	const { credentials } = await read(settings);
	return [...credentials.entries()]
		.map(([name, credential]) => info(name, credential))
		.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** The credential with its value, for the fetch paths only; `null` when there is none. */
export async function getCredential(
	settings: CredentialSettings,
	name: string,
): Promise<StoredCredential | null> {
	return (await read(settings)).credentials.get(name) ?? null;
}
