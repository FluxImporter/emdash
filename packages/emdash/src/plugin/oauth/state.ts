import type { OAuthProfile } from "../credentials.js";
import { sha256Hex } from "../credentials.js";
import { ServiceError } from "../service.js";
import type { CoreKv } from "./tokens.js";

/**
 * The OAuth state records (connectors.md §10.3 step 1): one per sign-in started, in the core's KV
 * under `oauth:state:<hex SHA-256 of state>`, for at most 600 s, single-use, and at most 20 at a
 * time. They are stored plain (the Task 1 ruling): the verifier is useless without the encrypted
 * client secret, and the code is held for at most 120 s.
 */

export const OAUTH_STATE_TTL_MS = 600_000;
export const OAUTH_CODE_TTL_MS = 120_000;
export const OAUTH_MAX_STATES = 20;
export const OAUTH_STATE_PREFIX = "oauth:state:";

/** The plugin's callback route, under the site's URL. */
export const OAUTH_CALLBACK_PATH = "/_emdash/api/plugins/fluximporter/oauth/callback";

export interface OAuthStateRecord {
	credential: string;
	identity: string;
	verifier: string;
	tabSecretHash: string;
	redirectUri: string;
	userId: string;
	createdAt: number;
	profile: OAuthProfile;
	shop?: string;
	code?: string;
	codeAt?: number;
}

/** The completion results (connectors.md §10.8): the only values from the flow a URL or answer holds. */
export type OAuthResult =
	| "connected"
	| "expired"
	| "denied"
	| "mixup"
	| "bad_signature"
	| "shop_mismatch"
	| "other_user"
	| "invalid_grant"
	| "error"
	| "pro_required";

/** 32 random bytes, base64url without padding (43 characters). */
export function randomToken(): string {
	return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export function base64url(bytes: Uint8Array): string {
	let binary = "";
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** RFC 7636 §4.2: base64url of the SHA-256 of the verifier's ASCII bytes. */
export async function pkceChallenge(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	return base64url(new Uint8Array(digest));
}

export async function stateKey(state: string): Promise<string> {
	return `${OAUTH_STATE_PREFIX}${await sha256Hex(state)}`;
}

/** Whether a stored record has run out: 600 s after it was made. */
export function stateExpired(record: Pick<OAuthStateRecord, "createdAt">, now: number): boolean {
	return !(typeof record.createdAt === "number" && now - record.createdAt <= OAUTH_STATE_TTL_MS);
}

/**
 * Stores a new record, first dropping expired ones and then the oldest until at most 19 others
 * remain, so a site holds about 20: the list and the trim aren't one atomic step, so concurrent
 * starts can briefly leave a few more, which the next start or the hourly sweep removes.
 */
export async function putState(
	kv: CoreKv,
	key: string,
	record: OAuthStateRecord,
	now: number,
): Promise<void> {
	const open: { key: string; createdAt: number }[] = [];
	for (const item of await kv.list(OAUTH_STATE_PREFIX)) {
		const createdAt = (item.value as { createdAt?: unknown } | null)?.createdAt;
		if (typeof createdAt !== "number" || stateExpired({ createdAt }, now)) {
			await kv.delete(item.key);
		} else {
			open.push({ key: item.key, createdAt });
		}
	}
	open.sort((a, b) => a.createdAt - b.createdAt);
	while (open.length >= OAUTH_MAX_STATES) {
		const oldest = open.shift();
		if (oldest) await kv.delete(oldest.key);
	}
	await kv.compareAndSet(key, null, record);
}

/** Deletes expired state records; returns how many. The retention sweep's half for states. */
export async function sweepStates(kv: CoreKv, now: number): Promise<number> {
	let deleted = 0;
	for (const item of await kv.list(OAUTH_STATE_PREFIX)) {
		const createdAt = (item.value as { createdAt?: unknown } | null)?.createdAt;
		if (typeof createdAt !== "number" || stateExpired({ createdAt }, now)) {
			if (await kv.delete(item.key)) deleted++;
		}
	}
	return deleted;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * The redirect URL to register (connectors.md §10.3): `<siteUrl>/_emdash/api/plugins/fluximporter
 * /oauth/callback`. `BAD_CONFIG` unless the site's URL is `https`, or `http` on `localhost` or
 * `127.0.0.1` in development.
 */
export function oauthRedirectUri(siteUrl: string, dev: boolean): string {
	let url: URL;
	try {
		url = new URL(siteUrl);
	} catch {
		throw notHttps();
	}
	const local = dev && url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
	if (url.protocol !== "https:" && !local) throw notHttps();
	return `${url.origin}${url.pathname.replace(/\/+$/, "")}${OAUTH_CALLBACK_PATH}`;
}

const notHttps = () =>
	new ServiceError(
		"BAD_CONFIG",
		"Set the site's public URL to an https address to sign in with OAuth",
		400,
	);
