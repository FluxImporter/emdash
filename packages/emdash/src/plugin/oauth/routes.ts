import { z } from "astro/zod";
import type { PluginRoute, RouteContext } from "emdash";
import { PluginRouteError, pluginResponse } from "emdash";
import type { ExtensionFetch } from "../../sources/net.js";
import type { OAuthProtocol, ProviderContext } from "../../sources/provider.js";
import {
	CREDENTIAL_NAME,
	type CredentialSettings,
	getCredential,
	type OAuthCodeFields,
	type OAuthCredential,
	oauthIdentity,
	type RevokeGrant,
	type RevokeResult,
	setOAuthTokens,
	sha256Hex,
} from "../credentials.js";
import { ServiceError } from "../service.js";
import {
	OAUTH_CODE_TTL_MS,
	type OAuthResult,
	type OAuthStateRecord,
	oauthRedirectUri,
	pkceChallenge,
	putState,
	randomToken,
	stateExpired,
	stateKey,
} from "./state.js";
import {
	acquireLock,
	askGate,
	type CoreKv,
	cappedFetch,
	checkAnswer,
	grantedTokens,
	isInvalidGrant,
	oauthCredentialOf,
	protocolError,
	protocolFields,
	releaseLock,
	requireProtocol,
	writeDeadline,
} from "./tokens.js";

/**
 * The sign-in routes (connectors.md §10.3): `oauth/start`, `oauth/complete` and
 * `oauth/disconnect` (private, `import:execute`) and the public `oauth/callback`, which only
 * stores the code. Completion exchanges it under the credential's lock, for the user and the
 * browser tab that started the flow.
 */

/** What the sign-in functions are built from, for one request. `kv` is the core's KV. */
export interface SignInDeps {
	kv: CoreKv;
	settings: CredentialSettings;
	protocol: OAuthProtocol | undefined;
	context: () => ProviderContext;
	fetch: ExtensionFetch;
	/** `ctx.site.url`, when the site has one. */
	siteUrl: string | undefined;
	dev: boolean;
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
	warn?: (message: string) => void;
}

/** Where the callback sends the browser: always a path on the site, with a result from the enum. */
export const OAUTH_RETURN_PATH = "/_emdash/admin/plugins/fluximporter/imports?tab=sources";

const sleeper = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Starts a sign-in: the state record, and the address to send the whole window to. */
export async function startSignIn(
	deps: SignInDeps,
	input: { credential: string },
	userId: string,
): Promise<{ authorizeUrl: string; state: string; tabSecret: string }> {
	const protocol = requireProtocol(deps.protocol);
	await askGate(protocol, deps.context());
	const c = await oauthCredentialOf(deps.settings, input.credential);
	if (c.kind !== "oauth2-code") {
		throw new ServiceError(
			"BAD_CONFIG",
			`Credential "${input.credential}" uses client credentials; only a sign-in credential connects`,
			400,
		);
	}
	if (!protocol.profiles["oauth2-code"].includes(c.profile)) {
		throw new ServiceError("BAD_CONFIG", `The ${c.profile} profile can't sign in here`, 400);
	}
	if (deps.siteUrl === undefined) {
		throw new ServiceError(
			"BAD_CONFIG",
			"Set the site's public URL to an https address to sign in with OAuth",
			400,
		);
	}
	const redirectUri = oauthRedirectUri(deps.siteUrl, deps.dev);
	const state = randomToken();
	const verifier = randomToken();
	const tabSecret = randomToken();
	const now = (deps.now ?? Date.now)();
	const record: OAuthStateRecord = {
		credential: input.credential,
		identity: await oauthIdentity(c),
		verifier,
		tabSecretHash: await sha256Hex(tabSecret),
		redirectUri,
		userId,
		createdAt: now,
		profile: c.profile,
		...(c.shop === undefined ? {} : { shop: c.shop }),
	};
	await putState(deps.kv, await stateKey(state), record, now);
	const scope = protocol.fixedScope(c.profile) ?? c.scope;
	const authorizeUrl = protocol.authorizeUrl({
		credential: protocolFields(c) as OAuthCodeFields,
		redirectUri,
		state,
		challenge: await pkceChallenge(verifier),
		...(scope === undefined ? {} : { scope }),
	});
	return { authorizeUrl, state, tabSecret };
}

/** The callback's answer: a 303 to a site path, or 403 for a foreign `Origin`. */
export type CallbackAnswer = { status: 303; location: string } | { status: 403 };

const back = (result: OAuthResult | "complete", state?: string): CallbackAnswer => ({
	status: 303,
	location: `${OAUTH_RETURN_PATH}&oauth=${result}${
		state === undefined ? "" : `&state=${encodeURIComponent(state)}`
	}`,
});

/** The query of `url` byte for byte, after `?` and before any `#`. */
export function rawQueryOf(url: string): string {
	const at = url.indexOf("?");
	if (at < 0) return "";
	const hash = url.indexOf("#", at);
	return url.slice(at + 1, hash < 0 ? undefined : hash);
}

/**
 * The public callback (connectors.md §10.3 step 3): single-use. It stores the first code on the
 * record by compare-and-set and sends the browser to the Sources tab; every other outcome deletes
 * the record. It exchanges nothing and makes no outbound request, and the only values from the
 * request that reach the `Location` are the state (on success) and a result from the enum.
 */
export async function handleCallback(
	deps: Pick<SignInDeps, "kv" | "settings" | "protocol" | "siteUrl" | "now">,
	url: string,
	origin: string | null,
): Promise<CallbackAnswer> {
	if (origin !== null && !sameOrigin(origin, deps.siteUrl, url)) return { status: 403 };
	const rawQuery = rawQueryOf(url);
	const params = new URLSearchParams(rawQuery);
	const state = params.get("state");
	if (state === null || state === "" || state.length > 200) return back("expired");
	const key = await stateKey(state);
	const read = await deps.kv.getVersioned<OAuthStateRecord>(key);
	if (read === null) return back("expired");
	const record = read.value;
	const fail = async (result: OAuthResult) => {
		await deps.kv.delete(key);
		return back(result);
	};
	const now = (deps.now ?? Date.now)();
	if (stateExpired(record, now)) return fail("expired");
	// A second callback for the same state: neither code survives.
	if (record.code !== undefined) return fail("expired");
	const protocol = deps.protocol;
	if (!protocol) return fail("pro_required");
	if (params.has("error")) return fail("denied");
	const issuer = protocol.issuer(record.profile);
	if (issuer) {
		const iss = params.get("iss");
		if (iss === null ? issuer.required : iss !== issuer.issuer) return fail("mixup");
	}
	if (record.profile === "shopify") {
		if (params.get("shop")?.toLowerCase() !== record.shop) return fail("shop_mismatch");
		const credential = await getCredential(deps.settings, record.credential);
		const secret = credential?.kind === "oauth2-code" ? credential.clientSecret : undefined;
		const verified =
			secret !== undefined && typeof protocol.verifyCallback === "function"
				? await protocol
						.verifyCallback({ profile: record.profile, rawQuery, clientSecret: secret })
						.catch(() => false)
				: false;
		if (verified !== true) return fail("bad_signature");
	}
	const code = params.get("code");
	if (code === null || code === "") return fail("error");
	const stored = await deps.kv.compareAndSet(key, read.revision, { ...record, code, codeAt: now });
	if (!stored.applied) return fail("expired");
	return back("complete", state);
}

/** Whether `origin` is the site's own: its configured URL's origin, else the request's. */
function sameOrigin(origin: string, siteUrl: string | undefined, requestUrl: string): boolean {
	try {
		const given = new URL(origin).origin;
		if (siteUrl !== undefined && given === new URL(siteUrl).origin) return true;
		return given === new URL(requestUrl).origin;
	} catch {
		return false;
	}
}

/** Compares two strings of hex in time that doesn't depend on where they differ. */
function sameHex(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

export interface CompleteAnswer {
	result: OAuthResult;
	/** With `error` from the exchange: the failure's code and message (connectors.md §10.7). */
	code?: string;
	message?: string;
}

/**
 * Completion (connectors.md §10.3): the user and the tab that started the flow, then the
 * credential's lock as a refresh waiter takes it; holding it, the record is claimed by
 * compare-and-delete, the code (at most 120 s old) exchanged and the tokens written, so a refresh
 * of the old tokens can't overwrite them.
 */
export async function completeSignIn(
	deps: SignInDeps,
	input: { state: string; tabSecret: string },
	userId: string,
): Promise<CompleteAnswer> {
	const now = deps.now ?? Date.now;
	const sleep = deps.sleep ?? sleeper;
	if (!deps.protocol) return { result: "pro_required" };
	const protocol = deps.protocol;
	const key = await stateKey(input.state);
	const first = await deps.kv.getVersioned<OAuthStateRecord>(key);
	if (first === null) return { result: "expired" };
	if (first.value.userId !== userId) return { result: "other_user" };
	if (!sameHex(await sha256Hex(input.tabSecret), first.value.tabSecretHash)) {
		await deps.kv.delete(key);
		return { result: "expired" };
	}
	try {
		await askGate(protocol, deps.context());
	} catch (e) {
		const error = protocolError(e, () => new ServiceError("LICENCE_UNREACHABLE", "", 403));
		return { result: "error", code: error.code, message: error.message };
	}
	const lock = await acquireLock(deps.kv, first.value.credential, { now, sleep, wait: true });
	// The record is left to expire.
	if (lock === null) return { result: "error" };
	let keepLock = false;
	try {
		const read = await deps.kv.getVersioned<OAuthStateRecord>(key);
		if (read === null) return { result: "expired" };
		const claimed = await deps.kv.compareAndDelete(key, read.revision);
		if (!claimed.applied) return { result: "expired" };
		const record = read.value;
		if (
			record.code === undefined ||
			typeof record.codeAt !== "number" ||
			now() - record.codeAt > OAUTH_CODE_TTL_MS ||
			stateExpired(record, now())
		) {
			return { result: "expired" };
		}
		const c = await getCredential(deps.settings, record.credential);
		if (c?.kind !== "oauth2-code" || (await oauthIdentity(c)) !== record.identity) {
			return { result: "expired" };
		}
		const capped = cappedFetch(deps.fetch);
		let answer: ReturnType<typeof checkAnswer>;
		try {
			answer = checkAnswer(
				await protocol.exchange({
					credential: protocolFields(c) as OAuthCodeFields,
					...(c.clientSecret === undefined ? {} : { clientSecret: c.clientSecret }),
					code: record.code,
					verifier: record.verifier,
					redirectUri: record.redirectUri,
					fetch: capped.fetch,
				}),
			);
		} catch (e) {
			if (isInvalidGrant(e)) return { result: "invalid_grant" };
			const error = protocolError(
				e,
				() => new ServiceError("CONNECT_FAILED", "The token request failed", 503),
			);
			return { result: "error", code: error.code, message: error.message };
		} finally {
			capped.done();
		}
		const requested = protocol.fixedScope(c.profile) ?? c.scope;
		const tokens = grantedTokens(answer, requested, { at: now(), by: userId });
		let written: "written" | "identity-changed";
		try {
			written = await setOAuthTokens(deps.settings, record.credential, tokens, record.identity, {
				deadline: writeDeadline(lock),
				now,
				sleep,
				...(deps.warn ? { warn: deps.warn } : {}),
			});
		} catch (e) {
			keepLock = true;
			const error = protocolError(e, () => new ServiceError("CONNECT_FAILED", "", 503));
			return { result: "error", code: error.code, message: error.message };
		}
		return { result: written === "written" ? "connected" : "expired" };
	} finally {
		if (!keepLock) await releaseLock(deps.kv, lock);
	}
}

/**
 * Disconnect (connectors.md §10.5): for `google`, the protocol's `revoke` first (the refresh
 * token, else the access token); then the tokens are deleted either way, under the credential's
 * lock. For a connected sign-in the answer reports the revoke as delete does (`revoked`, `failed`
 * or `unavailable`), so the admin can say how to remove the access when it wasn't revoked.
 */
export async function disconnectCredential(
	deps: SignInDeps,
	input: { credential: string },
): Promise<{ disconnected: true; revoke?: RevokeResult }> {
	const now = deps.now ?? Date.now;
	const sleep = deps.sleep ?? sleeper;
	const protocol = requireProtocol(deps.protocol);
	await askGate(protocol, deps.context());
	await oauthCredentialOf(deps.settings, input.credential);
	const lock = await acquireLock(deps.kv, input.credential, { now, sleep, wait: true });
	if (lock === null) {
		throw new ServiceError("CONNECT_FAILED", "Signing in again; try in a moment", 503);
	}
	let keepLock = false;
	try {
		const c = await oauthCredentialOf(deps.settings, input.credential);
		const signedIn = c.kind === "oauth2-code" && c.tokens !== undefined;
		const revoke = await revokeWith(protocol, deps.fetch, c);
		try {
			await setOAuthTokens(deps.settings, input.credential, null, await oauthIdentity(c), {
				deadline: writeDeadline(lock),
				now,
				sleep,
				...(deps.warn ? { warn: deps.warn } : {}),
			});
		} catch (e) {
			keepLock = true;
			throw e;
		}
		return signedIn ? { disconnected: true, revoke } : { disconnected: true };
	} finally {
		if (!keepLock) await releaseLock(deps.kv, lock);
	}
}

/**
 * Revokes a sign-in's grant (connectors.md §10.5): `google` only in Wave 5, the refresh token when
 * one is stored, else the access token. Best-effort: whatever the provider answers, it never throws.
 */
async function revokeWith(
	protocol: OAuthProtocol,
	fetch: ExtensionFetch,
	c: OAuthCredential,
): Promise<RevokeResult> {
	const token = c.tokens?.refreshToken ?? c.tokens?.accessToken;
	if (
		c.kind !== "oauth2-code" ||
		c.profile !== "google" ||
		token === undefined ||
		typeof protocol.revoke !== "function"
	) {
		return "unavailable";
	}
	const capped = cappedFetch(fetch);
	try {
		await protocol.revoke({
			credential: protocolFields(c) as OAuthCodeFields,
			...(c.clientSecret === undefined ? {} : { clientSecret: c.clientSecret }),
			token,
			fetch: capped.fetch,
		});
		return "revoked";
	} catch {
		return "failed";
	} finally {
		capped.done();
	}
}

/**
 * The revoke a delete or a re-identifying save runs first (connectors.md §10.5): `unavailable`
 * without the protocol or when the licence gate refuses; never throws.
 */
export function grantRevoker(deps: SignInDeps): RevokeGrant {
	return async (c) => {
		const protocol = deps.protocol;
		if (!protocol) return "unavailable";
		try {
			await askGate(protocol, deps.context());
		} catch {
			return "unavailable";
		}
		return revokeWith(protocol, deps.fetch, c);
	};
}

/** A service refusal as EmDash's route error; anything else as it is. */
function routeError(e: unknown): unknown {
	return e instanceof ServiceError ? new PluginRouteError(e.code, e.message, e.status) : e;
}

const credentialName = z
	.string()
	.regex(CREDENTIAL_NAME, "Credential names are 1-64 characters from a-z, 0-9 and -");
/** A state or tab secret: 32 random bytes in base64url are 43 characters. */
const token = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, "Not a sign-in state");

const OAUTH_BODY_MAX_BYTES = 4 * 1024;

/** A private sign-in route: an Admin's JSON POST, with the request's deps and the user's ID. */
function privateRoute<T>(
	input: z.ZodType<T>,
	depsOf: (ctx: RouteContext<unknown>) => SignInDeps,
	run: (deps: SignInDeps, input: T, userId: string) => Promise<unknown>,
): PluginRoute<T> {
	return {
		input,
		permission: "import:execute",
		methods: ["POST"],
		request: { body: "json", maxBytes: OAUTH_BODY_MAX_BYTES },
		handler: async (ctx) => {
			if (!ctx.user) throw PluginRouteError.unauthorized("Signing in requires a signed-in user");
			try {
				return await run(depsOf(ctx as RouteContext<unknown>), ctx.input, ctx.user.id);
			} catch (e) {
				throw routeError(e);
			}
		},
	};
}

/**
 * The four sign-in routes, each building its deps from the request's context with `depsOf`
 * (`plugin/routes.ts` gives it the plugin's protocol and context).
 */
export function oauthRoutes(
	depsOf: (ctx: RouteContext<unknown>) => SignInDeps,
): Record<string, PluginRoute> {
	const callback: PluginRoute = {
		public: true,
		methods: ["GET"],
		// Only declared headers reach a route with a `request` declaration (docs, API routes).
		request: { body: "none", headers: ["origin"] },
		response: "raw",
		handler: async (ctx) => {
			const answer = await handleCallback(
				depsOf(ctx as RouteContext<unknown>),
				ctx.request.url,
				ctx.request.headers.get("origin"),
			);
			if (answer.status === 403) {
				return pluginResponse({
					status: 403,
					headers: { "content-type": "application/json; charset=utf-8" },
					body: {
						kind: "text",
						value: JSON.stringify({
							success: false,
							error: { code: "CSRF_REJECTED", message: "Cross-origin request blocked" },
						}),
					},
				});
			}
			return pluginResponse({ status: 303, headers: { location: answer.location } });
		},
	};
	return {
		"oauth/start": privateRoute(
			z.object({ credential: credentialName }).strict(),
			depsOf,
			(d, i, u) => startSignIn(d, i, u),
		) as PluginRoute,
		"oauth/callback": callback,
		"oauth/complete": privateRoute(
			z.object({ state: token, tabSecret: token }).strict(),
			depsOf,
			(d, i, u) => completeSignIn(d, i, u),
		) as PluginRoute,
		"oauth/disconnect": privateRoute(
			z.object({ credential: credentialName }).strict(),
			depsOf,
			(d, i) => disconnectCredential(d, i),
		) as PluginRoute,
	};
}
