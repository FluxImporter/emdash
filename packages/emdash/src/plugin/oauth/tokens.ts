import type { PluginContext } from "emdash";
import { type ExtensionFetch, neverSent } from "../../sources/net.js";
import type {
	OAuthProtocol,
	ProviderContext,
	TokenAnswer,
	TokenSource,
} from "../../sources/provider.js";
import {
	type CredentialSettings,
	getCredential,
	isOAuthCredential,
	type OAuthClientFields,
	type OAuthCodeFields,
	type OAuthCredential,
	type OAuthTokens,
	oauthIdentity,
	setOAuthTokens,
} from "../credentials.js";
import { ServiceError } from "../service.js";

/**
 * The core's token source (connectors.md §10.5): the stored access token while it has more than
 * 60 s left, else a refresh under the credential's lock in the core's KV. The extension supplies
 * the protocol's pure functions only and never sees the storage.
 */

/** A token is refreshed when it has this little left. */
export const OAUTH_TOKEN_SKEW_MS = 60_000;
/** The lock lasts this long, with no renewal. */
export const OAUTH_LOCK_MS = 90_000;
/** The token write gives up this long before the lock expires. */
export const OAUTH_WRITE_MARGIN_MS = 10_000;
/** A waiter gives up after this long. */
export const OAUTH_WAIT_MS = 90_000;
/** A waiter re-reads the lock this often. */
export const OAUTH_WAIT_STEP_MS = 500;
/** One token request's cap; the core's fetch for the protocol aborts after it. */
export const OAUTH_TOKEN_REQUEST_MS = 30_000;

export const OAUTH_LOCK_PREFIX = "oauth:lock:";

export type CoreKv = Pick<
	PluginContext["kv"],
	"get" | "getVersioned" | "compareAndSet" | "compareAndDelete" | "delete" | "list"
>;

/** What a token source and the sign-in routes are built from. `kv` is the core's own KV. */
export interface TokenDeps {
	kv: CoreKv;
	settings: CredentialSettings;
	protocol: OAuthProtocol | undefined;
	/** The provider context `protocol.require` is asked with. */
	context: () => ProviderContext;
	/** The core's guarded fetch, handed to the protocol. */
	fetch: ExtensionFetch;
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
	/**
	 * The fetch's own deadline (epoch ms), when the token is for one: no refresh starts within 40 s
	 * of it (the token request and write margin below: 20 s for a download header call's). It
	 * never cuts short the write of a refresh that was answered.
	 */
	deadline?: number;
	/** False on a picker route: a refresh already running answers 503 instead of waiting. */
	wait?: boolean;
	/**
	 * One token request's cap (`OAUTH_TOKEN_REQUEST_MS` by default), which also feeds the deadline
	 * check (`refreshTooLate`). A download header call's token sources pass 15 s (Wave 7).
	 */
	tokenRequestMs?: number;
	/**
	 * The time kept after a token request for its write, in the deadline check only
	 * (`OAUTH_WRITE_MARGIN_MS` by default; 5 s for a download header call's, Wave 7).
	 */
	writeMarginMs?: number;
	warn?: (message: string) => void;
}

/**
 * Marks on a token source's errors that mean "not now" rather than a failure (template-format.md
 * §12.3): `tokenBusy` on the `wait: false` refusal while another request holds the credential's
 * lock, `tokenTooLate` when its deadline leaves too little time to start a refresh. The download
 * authoriser defers the record on either (`engine/download-auth.ts`), matching the property, so
 * an error from another bundled copy of the core counts.
 */
export type TokenWaitMark = "tokenBusy" | "tokenTooLate";

function marked(error: ServiceError, mark: TokenWaitMark): ServiceError {
	return Object.assign(error, { [mark]: true as const });
}

export const proRequired = () =>
	new ServiceError(
		"PRO_REQUIRED",
		"Signing in with OAuth 2.0 needs Flux Importer Pro, with an active licence",
		403,
	);

const reconnect = (name: string) =>
	new ServiceError(
		"AUTH_FAILED",
		`Reconnect ${name}: the provider no longer accepts the saved sign-in`,
		400,
	);

/** The codes a protocol's refusal keeps; any other failure takes the caller's fallback. */
const KEPT_CODES = new Set([
	"AUTH_FAILED",
	"CONNECT_FAILED",
	"BAD_CONFIG",
	"TIMEOUT",
	"RATE_LIMITED",
	"NOT_FOUND",
	"PRO_REQUIRED",
]);
const LICENCE_CODE = /^LICENCE_[A-Z_]{1,40}$/;

/**
 * A protocol's or the gate's refusal as the core answers it: a known code keeps its message (the
 * protocol quotes provider text safely) and status; anything else is `fallback`.
 */
export function protocolError(e: unknown, fallback: () => ServiceError): ServiceError {
	if (e instanceof ServiceError) return e;
	const { code, httpStatus, status } = (e ?? {}) as {
		code?: unknown;
		httpStatus?: unknown;
		status?: unknown;
	};
	if (typeof code !== "string" || !(KEPT_CODES.has(code) || LICENCE_CODE.test(code))) {
		return fallback();
	}
	const given = [httpStatus, status].find(
		(s) => Number.isInteger(s) && Number(s) >= 400 && Number(s) <= 599,
	);
	const byCode =
		code === "PRO_REQUIRED" || LICENCE_CODE.test(code)
			? 403
			: code === "AUTH_FAILED" || code === "BAD_CONFIG" || code === "NOT_FOUND"
				? 400
				: 503;
	const message = e instanceof Error && e.message !== "" ? e.message : code;
	return new ServiceError(code, message, given === undefined ? byCode : Number(given));
}

/** Matched by name, so an `OAuthInvalidGrant` from another bundled copy of the core counts. */
export function isInvalidGrant(e: unknown): boolean {
	return e instanceof Error && e.name === "OAuthInvalidGrant";
}

/** The protocol, or `PRO_REQUIRED`. */
export function requireProtocol(protocol: OAuthProtocol | undefined): OAuthProtocol {
	if (!protocol) throw proRequired();
	return protocol;
}

/** Asks the licence gate; its refusal keeps its code and status. */
export async function askGate(protocol: OAuthProtocol, context: ProviderContext): Promise<void> {
	try {
		await protocol.require(context);
	} catch (e) {
		throw protocolError(
			e,
			() => new ServiceError("LICENCE_UNREACHABLE", "The licence check failed", 403),
		);
	}
}

/** The stored OAuth credential; `CREDENTIAL_MISSING` when gone, `BAD_CONFIG` for another kind. */
export async function oauthCredentialOf(
	settings: CredentialSettings,
	name: string,
): Promise<OAuthCredential> {
	const c = await getCredential(settings, name);
	if (!c) throw new ServiceError("CREDENTIAL_MISSING", `Credential "${name}" does not exist`, 409);
	if (!isOAuthCredential(c)) {
		throw new ServiceError("BAD_CONFIG", `Credential "${name}" isn't an OAuth 2.0 credential`, 400);
	}
	return c;
}

/** The fields the protocol gets: the credential without its kind and token state. */
export function protocolFields(c: OAuthCredential): OAuthCodeFields | OAuthClientFields {
	const {
		kind: _kind,
		tokens: _tokens,
		...rest
	} = c as OAuthCredential & {
		needsReconnect?: boolean;
	};
	const { needsReconnect: _n, ...fields } = rest as typeof rest & { needsReconnect?: boolean };
	return fields;
}

export interface HeldLock {
	key: string;
	revision: string;
	at: number;
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * Takes the credential's lock, `oauth:lock:<name>` holding `{ holder, at }`, by compare-and-set:
 * free, or held longer than 90 s by a holder that died. Re-reads every 500 ms for up to 90 s;
 * `null` when it doesn't come free (at once with `wait: false`).
 */
export async function acquireLock(
	kv: CoreKv,
	name: string,
	opts: { now: () => number; sleep: (ms: number) => Promise<void>; wait: boolean },
): Promise<HeldLock | null> {
	const key = `${OAUTH_LOCK_PREFIX}${name}`;
	const holder = hex(crypto.getRandomValues(new Uint8Array(16)));
	const until = opts.now() + OAUTH_WAIT_MS;
	for (;;) {
		const current = await kv.getVersioned<{ holder?: unknown; at?: unknown }>(key);
		const at = current?.value?.at;
		const stale = current !== null && !(typeof at === "number" && opts.now() - at <= OAUTH_LOCK_MS);
		if (current === null || stale) {
			const now = opts.now();
			const result = await kv.compareAndSet(key, current?.revision ?? null, { holder, at: now });
			if (result.applied) {
				const revision = (result as { revision?: string }).revision;
				if (typeof revision === "string") return { key, revision, at: now };
				// A store that doesn't answer the revision: read it back, still ours.
				const mine = await kv.getVersioned<{ holder?: unknown }>(key);
				if (mine?.value?.holder === holder) return { key, revision: mine.revision, at: now };
			}
		}
		if (!opts.wait || opts.now() + OAUTH_WAIT_STEP_MS > until) return null;
		await opts.sleep(OAUTH_WAIT_STEP_MS);
	}
}

/** Releases the lock unless another holder took it over after it expired. */
export async function releaseLock(kv: CoreKv, lock: HeldLock): Promise<void> {
	await kv.compareAndDelete(lock.key, lock.revision).catch(() => {});
}

/**
 * The write's deadline: 10 s before the lock expires. The fetch's deadline never shortens it: it
 * stops a refresh from starting (`refreshTooLate`), and never discards one that was answered.
 */
export function writeDeadline(lock: HeldLock): number {
	return lock.at + OAUTH_LOCK_MS - OAUTH_WRITE_MARGIN_MS;
}

/**
 * Whether the fetch's deadline leaves too little time to start a refresh: a token request (30 s)
 * plus the write's margin (10 s), or the `allowance` a token source was given (20 s for a
 * download header call's, Wave 7). Refused before sending, nothing is rotated (connectors.md
 * §10.4).
 */
export function refreshTooLate(
	deadline: number | undefined,
	now: number,
	allowance = OAUTH_TOKEN_REQUEST_MS + OAUTH_WRITE_MARGIN_MS,
): boolean {
	return deadline !== undefined && deadline - now < allowance;
}

/** Whether `tokens` may be used as they are: no expiry, or more than 60 s left. */
export function fresh(tokens: OAuthTokens | undefined, now: number): boolean {
	return (
		tokens !== undefined &&
		(tokens.expiresAt === undefined || tokens.expiresAt - now > OAUTH_TOKEN_SKEW_MS)
	);
}

/** An answer the core can store: a non-empty string token and finite times. */
export function checkAnswer(answer: unknown): TokenAnswer {
	const a = (answer ?? {}) as Partial<TokenAnswer>;
	if (typeof a.accessToken !== "string" || a.accessToken === "") {
		throw new ServiceError("AUTH_FAILED", "The provider didn't answer with an OAuth token", 400);
	}
	const time = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
	const expiresAt = time(a.expiresAt);
	const refreshExpiresAt = time(a.refreshExpiresAt);
	return {
		accessToken: a.accessToken,
		...(typeof a.refreshToken === "string" && a.refreshToken !== ""
			? { refreshToken: a.refreshToken }
			: {}),
		...(expiresAt === undefined ? {} : { expiresAt }),
		...(refreshExpiresAt === undefined ? {} : { refreshExpiresAt }),
		...(typeof a.scope === "string" ? { scope: a.scope } : {}),
	};
}

/**
 * The token state a refresh writes (connectors.md §10.5 step 4), built from the answer, never laid
 * over the stored state: `expiresAt` only from the answer; `refreshToken` and `refreshExpiresAt`
 * replaced together when the answer has a refresh token, else both kept; `scope` the answer's or
 * the stored one; `connectedAt` and `connectedBy` kept.
 */
export function refreshedTokens(answer: TokenAnswer, stored: OAuthTokens): OAuthTokens {
	const refresh =
		answer.refreshToken === undefined
			? {
					...(stored.refreshToken === undefined ? {} : { refreshToken: stored.refreshToken }),
					...(stored.refreshExpiresAt === undefined
						? {}
						: { refreshExpiresAt: stored.refreshExpiresAt }),
				}
			: {
					refreshToken: answer.refreshToken,
					...(answer.refreshExpiresAt === undefined
						? {}
						: { refreshExpiresAt: answer.refreshExpiresAt }),
				};
	const scope = answer.scope ?? stored.scope;
	return {
		accessToken: answer.accessToken,
		...refresh,
		...(answer.expiresAt === undefined ? {} : { expiresAt: answer.expiresAt }),
		...(scope === undefined ? {} : { scope }),
		connectedAt: stored.connectedAt,
		connectedBy: stored.connectedBy,
	};
}

/**
 * The token state of a new grant (a code exchange or client credentials): the answer's, with the
 * requested scope when the answer names none (RFC 6749 §5.1).
 */
export function grantedTokens(
	answer: TokenAnswer,
	requested: string | undefined,
	connected: { at: number; by: string },
): OAuthTokens {
	const scope = answer.scope ?? requested;
	return {
		accessToken: answer.accessToken,
		...(answer.refreshToken === undefined ? {} : { refreshToken: answer.refreshToken }),
		...(answer.expiresAt === undefined ? {} : { expiresAt: answer.expiresAt }),
		...(answer.refreshExpiresAt === undefined ? {} : { refreshExpiresAt: answer.refreshExpiresAt }),
		...(scope === undefined ? {} : { scope }),
		connectedAt: connected.at,
		connectedBy: connected.by,
	};
}

/**
 * The core's fetch for token requests: the guarded fetch, each request aborted after 30 s
 * (`OAUTH_TOKEN_REQUEST_MS`, or `capMs`) on top of any signal the protocol passes. The cap is per
 * request, not per call: a client-credentials grant retried once after 2 s can take about 62 s,
 * which the write's deadline (80 s after the lock was taken) still covers. `done` clears the
 * timers.
 */
export function cappedFetch(
	fetch: ExtensionFetch,
	capMs = OAUTH_TOKEN_REQUEST_MS,
): { fetch: ExtensionFetch; done(): void } {
	const timers: ReturnType<typeof setTimeout>[] = [];
	return {
		fetch: (url, init) => {
			const cap = new AbortController();
			timers.push(
				setTimeout(
					() =>
						cap.abort(new Error(`The token request took longer than ${Math.ceil(capMs / 1000)} s`)),
					capMs,
				),
			);
			const signal = init.signal ? AbortSignal.any([init.signal, cap.signal]) : cap.signal;
			return fetch(url, { ...init, signal });
		},
		done: () => {
			for (const timer of timers) clearTimeout(timer);
		},
	};
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The connectors.md §10.5 credentials' "client" connectedBy: no user signed in for them. */
const CLIENT_CONNECTED_BY = "client-credentials";

/**
 * The core's token source for the stored credential `name` (connectors.md §10.5). `get()` asks the
 * licence gate first, every time, then answers the stored token or refreshes it under the lock;
 * `invalidate()` refreshes now, unless another holder already replaced the token it last gave.
 */
export function createTokenSource(
	deps: TokenDeps,
	name: string,
	credential: Pick<OAuthCredential, "kind" | "profile" | "shop">,
): TokenSource {
	const now = deps.now ?? Date.now;
	const sleep = deps.sleep ?? defaultSleep;
	const tokenRequestMs = deps.tokenRequestMs ?? OAUTH_TOKEN_REQUEST_MS;
	const allowance = tokenRequestMs + (deps.writeMarginMs ?? OAUTH_WRITE_MARGIN_MS);
	let last: string | undefined;
	const give = (token: string) => {
		last = token;
		return token;
	};

	const refresh = async (protocol: OAuthProtocol, stale: string | undefined): Promise<string> => {
		const lock = await acquireLock(deps.kv, name, { now, sleep, wait: deps.wait !== false });
		if (lock === null) {
			throw deps.wait === false
				? marked(
						new ServiceError("CONNECT_FAILED", "Signing in again; try in a moment", 503),
						"tokenBusy",
					)
				: new ServiceError(
						"CONNECT_FAILED",
						`Another request kept refreshing the sign-in of credential "${name}"; try again`,
						503,
					);
		}
		// Past the write's deadline the lock is kept, so no second refresh starts with the old token.
		let keepLock = false;
		try {
			// Step 2: another holder may have refreshed while this one waited. A sign-in marked for
			// Reconnect meanwhile (a 401 with no refresh token keeps its tokens) gives none of them.
			const c = await oauthCredentialOf(deps.settings, name);
			if (c.kind === "oauth2-code" && c.needsReconnect) throw reconnect(name);
			if (c.tokens && c.tokens.accessToken !== stale && fresh(c.tokens, now())) {
				return give(c.tokens.accessToken);
			}
			const identity = await oauthIdentity(c);
			if (c.kind === "oauth2-code") {
				if (!c.tokens?.refreshToken) {
					// A sign-in with no refresh token, expiring or refused (a 401): the listing shows
					// Reconnect. The tokens are kept, so a later delete can still revoke the grant and
					// tells the admin how to remove its access (connectors.md §10.5).
					if (c.tokens) {
						await setOAuthTokens(deps.settings, name, c.tokens, identity, {
							deadline: writeDeadline(lock),
							needsReconnect: true,
							now,
							sleep,
							...(deps.warn ? { warn: deps.warn } : {}),
						});
					}
					throw reconnect(name);
				}
			}
			if (refreshTooLate(deps.deadline, now(), allowance)) {
				throw marked(
					new ServiceError(
						"CONNECT_FAILED",
						`Too little time was left in this fetch to refresh the sign-in of credential "${name}"; try again`,
						503,
					),
					"tokenTooLate",
				);
			}
			const capped = cappedFetch(deps.fetch, tokenRequestMs);
			let answer: TokenAnswer;
			try {
				// Step 3: one request, never retried here once sent (the protocol retries only what
				// was never sent).
				answer = checkAnswer(
					c.kind === "oauth2-code"
						? await protocol.refresh({
								credential: protocolFields(c) as OAuthCodeFields,
								...(c.clientSecret === undefined ? {} : { clientSecret: c.clientSecret }),
								refreshToken: c.tokens?.refreshToken as string,
								fetch: capped.fetch,
							})
						: await protocol.clientCredentials({
								credential: protocolFields(c) as OAuthClientFields,
								clientSecret: c.clientSecret,
								fetch: capped.fetch,
							}),
				);
			} catch (e) {
				if (isInvalidGrant(e) && c.kind === "oauth2-code") {
					await setOAuthTokens(deps.settings, name, null, identity, {
						deadline: writeDeadline(lock),
						needsReconnect: true,
						now,
						sleep,
						...(deps.warn ? { warn: deps.warn } : {}),
					});
					throw reconnect(name);
				}
				throw protocolError(e, () =>
					neverSent(e)
						? new ServiceError(
								"CONNECT_FAILED",
								`Couldn't reach the token URL of credential "${name}", so nothing was sent; try again`,
								503,
							)
						: c.kind === "oauth2-code"
							? new ServiceError(
									"CONNECT_FAILED",
									"The refresh may have succeeded; try again, and reconnect if it keeps failing",
									503,
								)
							: new ServiceError(
									"CONNECT_FAILED",
									`Couldn't get a token for credential "${name}"; try again`,
									503,
								),
				);
			} finally {
				capped.done();
			}
			// Step 4: write until it lands; only a changed identity drops it.
			const tokens =
				c.kind === "oauth2-code"
					? refreshedTokens(answer, c.tokens as OAuthTokens)
					: grantedTokens(answer, c.scope, {
							at: c.tokens?.connectedAt ?? now(),
							by: c.tokens?.connectedBy ?? CLIENT_CONNECTED_BY,
						});
			let written: "written" | "identity-changed";
			try {
				written = await setOAuthTokens(deps.settings, name, tokens, identity, {
					deadline: writeDeadline(lock),
					now,
					sleep,
					...(deps.warn ? { warn: deps.warn } : {}),
				});
			} catch (e) {
				keepLock = true;
				throw e;
			}
			if (written === "identity-changed") {
				throw new ServiceError(
					"CONNECT_FAILED",
					`Credential "${name}" was changed while its token was refreshed; try again`,
					503,
				);
			}
			return give(tokens.accessToken);
		} finally {
			// Step 5.
			if (!keepLock) await releaseLock(deps.kv, lock);
		}
	};

	return Object.freeze({
		kind: credential.kind,
		profile: credential.profile,
		...(credential.profile === "shopify" && credential.shop !== undefined
			? { shop: credential.shop }
			: {}),
		async get() {
			const protocol = requireProtocol(deps.protocol);
			await askGate(protocol, deps.context());
			const c = await oauthCredentialOf(deps.settings, name);
			if (c.kind === "oauth2-code" && c.needsReconnect) throw reconnect(name);
			const tokens = c.tokens;
			if (tokens && fresh(tokens, now())) return give(tokens.accessToken);
			// Too late in the fetch to refresh, but not yet expired (the 60 s skew aside): it may
			// still outlast the fetch. `invalidate()` never takes this path.
			if (
				tokens &&
				tokens.expiresAt !== undefined &&
				tokens.expiresAt > now() &&
				refreshTooLate(deps.deadline, now(), allowance)
			) {
				return give(tokens.accessToken);
			}
			if (c.kind === "oauth2-code" && !tokens) {
				throw new ServiceError(
					"AUTH_FAILED",
					`Connect ${name}: it has no sign-in yet (Sources, Credentials)`,
					400,
				);
			}
			return refresh(protocol, tokens?.accessToken);
		},
		async invalidate() {
			const protocol = requireProtocol(deps.protocol);
			await askGate(protocol, deps.context());
			const stale = last ?? (await oauthCredentialOf(deps.settings, name)).tokens?.accessToken;
			return refresh(protocol, stale);
		},
	});
}

/**
 * The token source for the stored credential `name`, with its kind and profile read now:
 * `PRO_REQUIRED` without a protocol, `CREDENTIAL_MISSING` or `BAD_CONFIG` for a name that isn't
 * an OAuth credential.
 */
export async function openTokenSource(deps: TokenDeps, name: string): Promise<TokenSource> {
	requireProtocol(deps.protocol);
	const c = await oauthCredentialOf(deps.settings, name);
	return createTokenSource(deps, name, c);
}
