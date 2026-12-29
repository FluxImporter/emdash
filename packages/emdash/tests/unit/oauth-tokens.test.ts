import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	CREDENTIALS_SETTING,
	deleteCredential,
	getCredential,
	type OAuthProfile,
	type OAuthTokens,
	oauthIdentity,
	setOAuthTokens,
} from "../../src/plugin/credentials.js";
import {
	completeSignIn,
	disconnectCredential,
	grantRevoker,
} from "../../src/plugin/oauth/routes.js";
import { stateKey } from "../../src/plugin/oauth/state.js";
import {
	createTokenSource,
	OAUTH_LOCK_MS,
	OAUTH_WRITE_MARGIN_MS,
	openTokenSource,
	type TokenDeps,
} from "../../src/plugin/oauth/tokens.js";
import { RequestNotSentError } from "../../src/sources/net.js";
import { OAuthInvalidGrant, type TokenAnswer } from "../../src/sources/provider.js";
import { MemoryPluginKv, MemorySettings } from "./fakes.js";
import {
	CLIENT_CREDENTIAL,
	CODE_CREDENTIAL,
	FIXTURE_NOW,
	fixtureTokens,
	loseWrites,
	needsReconnectOf,
	newAnswer,
	noContext,
	saveOAuth,
	stubProtocol,
	tokensOf,
	VirtualClock,
} from "./oauth-fakes.js";

let clock: VirtualClock;
let kv: MemoryPluginKv;
let settings: MemorySettings;
let protocol: ReturnType<typeof stubProtocol>;

const deps = (over: Partial<TokenDeps> = {}): TokenDeps => ({
	kv,
	settings,
	protocol,
	context: noContext,
	fetch: vi.fn(),
	now: clock.now,
	sleep: clock.sleep,
	warn: () => {},
	...over,
});

const KINDS: Record<string, "oauth2-client" | "oauth2-code"> = { client: "oauth2-client" };
/** The core's token source for `name`, as a fetch builds it from the stored credential. */
const tokenSource = (name: string, d: TokenDeps = deps(), profile: OAuthProfile = "generic") =>
	createTokenSource(d, name, { kind: KINDS[name] ?? "oauth2-code", profile });

const expired = () => fixtureTokens({ expiresAt: FIXTURE_NOW + 30_000 });

beforeEach(() => {
	clock = new VirtualClock();
	kv = new MemoryPluginKv();
	settings = new MemorySettings();
	protocol = stubProtocol();
});

describe("setOAuthTokens", () => {
	it("retries past five conflicting writes until it lands", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL);
		const identity = await oauthIdentity((await getCredential(settings, "api"))!);
		const cas = vi.spyOn(settings, "compareAndSet");
		loseWrites(settings, 7);
		const opts = { deadline: FIXTURE_NOW + 80_000, now: clock.now, sleep: clock.sleep };
		expect(await setOAuthTokens(settings, "api", fixtureTokens(), identity, opts)).toBe("written");
		expect(cas).toHaveBeenCalledTimes(8);
		expect((await tokensOf(settings, "api"))?.accessToken).toBe("fixture-access");
	});

	it("answers identity-changed and writes nothing when the credential was edited", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL);
		const opts = { deadline: FIXTURE_NOW + 80_000, now: clock.now };
		expect(await setOAuthTokens(settings, "api", fixtureTokens(), "old-identity", opts)).toBe(
			"identity-changed",
		);
		expect(await tokensOf(settings, "api")).toBeUndefined();
	});

	it("gives up at its deadline with CONNECT_FAILED and a log naming no secret", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL);
		const identity = await oauthIdentity((await getCredential(settings, "api"))!);
		loseWrites(settings, Number.POSITIVE_INFINITY);
		const warn = vi.fn();
		const opts = { deadline: FIXTURE_NOW + 5_000, now: clock.now, sleep: clock.sleep, warn };
		await expect(
			setOAuthTokens(settings, "api", fixtureTokens(), identity, opts),
		).rejects.toMatchObject({ code: "CONNECT_FAILED", status: 503 });
		expect(clock.now()).toBe(FIXTURE_NOW + 5_000);
		expect(warn).toHaveBeenCalledOnce();
		expect(JSON.stringify(warn.mock.calls)).not.toMatch(/fixture-access|not-real/);
	});
});

describe("the token source", () => {
	it("answers the stored token while it has more than 60 s left, with no request", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, fixtureTokens());
		expect(await tokenSource("api", deps()).get()).toBe("fixture-access");
		expect(protocol.refresh).not.toHaveBeenCalled();
		expect(await kv.get("oauth:lock:api")).toBeNull();
	});

	it("refreshes a token with 60 s or less left, and stores the answer", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		expect(await tokenSource("api", deps()).get()).toBe("new-access");
		expect(protocol.refresh).toHaveBeenCalledWith(
			expect.objectContaining({
				refreshToken: "fixture-refresh",
				clientSecret: "test-client-secret-not-real",
			}),
		);
		const tokens = await tokensOf(settings, "api");
		expect(tokens).toMatchObject({
			accessToken: "new-access",
			refreshToken: "rotated-refresh",
			connectedBy: "u1",
		});
		expect(await kv.get("oauth:lock:api")).toBeNull();
	});

	it("says nothing was sent when a refresh failed before sending, and may have succeeded otherwise", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		protocol.refresh.mockRejectedValueOnce(new RequestNotSentError("getaddrinfo ENOTFOUND"));
		const unsent = await tokenSource("api", deps())
			.get()
			.catch((e: unknown) => e);
		expect(unsent).toMatchObject({ code: "CONNECT_FAILED" });
		expect((unsent as Error).message).toContain("nothing was sent");
		protocol.refresh.mockRejectedValueOnce(new Error("socket hang up"));
		const sent = await tokenSource("api", deps())
			.get()
			.catch((e: unknown) => e);
		expect((sent as Error).message).toContain("The refresh may have succeeded");
		expect(await needsReconnectOf(settings, "api")).toBe(false);
	});

	it("marks an expired sign-in with no refresh token as needing to reconnect, keeping its tokens", async () => {
		const { refreshToken: _r, ...noRefresh } = expired();
		await saveOAuth(settings, "api", CODE_CREDENTIAL, noRefresh as OAuthTokens);
		await expect(tokenSource("api", deps()).get()).rejects.toMatchObject({ code: "AUTH_FAILED" });
		expect(protocol.refresh).not.toHaveBeenCalled();
		expect(await needsReconnectOf(settings, "api")).toBe(true);
		expect(await tokensOf(settings, "api")).toMatchObject(noRefresh);
		expect(await kv.get("oauth:lock:api")).toBeNull();
	});

	it("a 401 on an unexpired sign-in with no refresh token marks Reconnect and keeps the tokens", async () => {
		const { refreshToken: _r, ...noRefresh } = fixtureTokens({
			expiresAt: FIXTURE_NOW + 3_600_000,
		});
		await saveOAuth(settings, "api", CODE_CREDENTIAL, noRefresh as OAuthTokens);
		const source = tokenSource("api", deps());
		expect(await source.get()).toBe("fixture-access");
		await expect(source.invalidate()).rejects.toMatchObject({ code: "AUTH_FAILED" });
		expect(protocol.refresh).not.toHaveBeenCalled();
		expect(await needsReconnectOf(settings, "api")).toBe(true);
		// Kept, so a later delete can still revoke the grant (connectors.md §10.5).
		expect(await tokensOf(settings, "api")).toMatchObject(noRefresh);
		expect(await getCredential(settings, "api")).toMatchObject({ tokens: noRefresh });
	});

	it("get() refuses a sign-in marked needsReconnect, though its kept token hasn't expired", async () => {
		const { refreshToken: _r, ...noRefresh } = fixtureTokens({
			expiresAt: FIXTURE_NOW + 3_600_000,
		});
		await saveOAuth(settings, "api", CODE_CREDENTIAL, noRefresh as OAuthTokens);
		await expect(tokenSource("api", deps()).invalidate()).rejects.toMatchObject({
			code: "AUTH_FAILED",
		});
		await expect(tokenSource("api", deps()).get()).rejects.toMatchObject({ code: "AUTH_FAILED" });
		expect(protocol.refresh).not.toHaveBeenCalled();
	});

	it("a fetch spanning a reconnect gets no token the provider has refused since", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, fixtureTokens());
		const source = tokenSource("api", deps());
		expect(await source.get()).toBe("fixture-access");
		// The admin reconnects (a new token, no refresh token); another source's 401 marks it.
		const identity = await oauthIdentity((await getCredential(settings, "api"))!);
		const { refreshToken: _r, ...reconnected } = fixtureTokens({
			accessToken: "reconnected-access",
		});
		await setOAuthTokens(settings, "api", reconnected as OAuthTokens, identity, {
			deadline: FIXTURE_NOW + 60_000,
			needsReconnect: true,
			now: clock.now,
			sleep: clock.sleep,
		});
		// This source's own 401 on the old token: Reconnect, never the refused new one.
		await expect(source.invalidate()).rejects.toMatchObject({ code: "AUTH_FAILED" });
		expect(protocol.refresh).not.toHaveBeenCalled();
		expect(await kv.get("oauth:lock:api")).toBeNull();
	});

	it("get() keeps an unexpired token too late in the fetch to refresh; invalidate() doesn't", async () => {
		// 50 s left on the token (inside the 60 s skew), 30 s left in the fetch.
		await saveOAuth(
			settings,
			"api",
			CODE_CREDENTIAL,
			fixtureTokens({ expiresAt: FIXTURE_NOW + 50_000 }),
		);
		const source = tokenSource("api", deps({ deadline: FIXTURE_NOW + 30_000 }));
		expect(await source.get()).toBe("fixture-access");
		await expect(source.invalidate()).rejects.toMatchObject({
			code: "CONNECT_FAILED",
			status: 503,
		});
		expect(protocol.refresh).not.toHaveBeenCalled();
	});

	it("get() still refuses an expired token too late in the fetch to refresh", async () => {
		await saveOAuth(
			settings,
			"api",
			CODE_CREDENTIAL,
			fixtureTokens({ expiresAt: FIXTURE_NOW - 1 }),
		);
		const source = tokenSource("api", deps({ deadline: FIXTURE_NOW + 30_000 }));
		await expect(source.get()).rejects.toMatchObject({ code: "CONNECT_FAILED", status: 503 });
		expect(protocol.refresh).not.toHaveBeenCalled();
	});

	it("marks the too-late and busy refusals, and a fetch's token sources keep 40 s (Wave 7)", async () => {
		await saveOAuth(
			settings,
			"api",
			CODE_CREDENTIAL,
			fixtureTokens({ expiresAt: FIXTURE_NOW - 1 }),
		);
		// A fetch's: 39,999 ms is too little.
		const fetchSource = tokenSource("api", deps({ deadline: FIXTURE_NOW + 39_999 }));
		const late = await fetchSource.get().catch((e: unknown) => e);
		expect(late).toMatchObject({ code: "CONNECT_FAILED", status: 503, tokenTooLate: true });
		expect(late).not.toHaveProperty("tokenBusy");
		// A header call's: a 15 s request and a 5 s margin, so 20,000 ms is enough.
		const header = tokenSource(
			"api",
			deps({ deadline: FIXTURE_NOW + 20_000, tokenRequestMs: 15_000, writeMarginMs: 5_000 }),
		);
		expect(await header.get()).toBe("new-access");
		// The busy refusal of a source that doesn't wait.
		await saveOAuth(
			settings,
			"api",
			CODE_CREDENTIAL,
			fixtureTokens({ expiresAt: FIXTURE_NOW - 1 }),
		);
		await kv.set("oauth:lock:api", { holder: "fetch", at: clock.now() });
		const busy = await tokenSource("api", deps({ wait: false }))
			.get()
			.catch((e: unknown) => e);
		expect(busy).toMatchObject({ code: "CONNECT_FAILED", tokenBusy: true });
		expect(busy).not.toHaveProperty("tokenTooLate");
	});

	it("a refresh answered after the fetch's deadline still writes the rotated token", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		const deadline = FIXTURE_NOW + 45_000;
		// The provider answers 50 s later, past the fetch's deadline, having rotated the refresh token.
		protocol.refresh.mockImplementation(() => clock.after(50_000, newAnswer()));
		expect(await tokenSource("api", deps({ deadline })).get()).toBe("new-access");
		expect(clock.now()).toBeGreaterThan(deadline);
		expect(await tokensOf(settings, "api")).toMatchObject({
			accessToken: "new-access",
			refreshToken: "rotated-refresh",
		});
		expect(await kv.get("oauth:lock:api")).toBeNull();
	});

	it("no refresh starts within 40 s of the fetch's deadline; protocol.refresh isn't called", async () => {
		// Expired, so get() can't fall back on it (an unexpired one would be answered as it is).
		await saveOAuth(
			settings,
			"api",
			CODE_CREDENTIAL,
			fixtureTokens({ expiresAt: FIXTURE_NOW - 1 }),
		);
		const deadline = FIXTURE_NOW + 39_999;
		await expect(tokenSource("api", deps({ deadline })).get()).rejects.toMatchObject({
			code: "CONNECT_FAILED",
			status: 503,
		});
		expect(protocol.refresh).not.toHaveBeenCalled();
		expect(await tokensOf(settings, "api")).toMatchObject({ refreshToken: "fixture-refresh" });
		expect(await kv.get("oauth:lock:api")).toBeNull();
		// With 40 s left, it starts.
		await expect(tokenSource("api", deps({ deadline: FIXTURE_NOW + 40_000 })).get()).resolves.toBe(
			"new-access",
		);
	});

	it("setOAuthTokens makes its first attempt even past its deadline", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL);
		const identity = await oauthIdentity((await getCredential(settings, "api"))!);
		const opts = { deadline: FIXTURE_NOW - 1, now: clock.now, sleep: clock.sleep };
		expect(await setOAuthTokens(settings, "api", fixtureTokens(), identity, opts)).toBe("written");
	});

	it("two concurrent get() calls make one refresh request and both answer the new token", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		protocol.refresh.mockImplementation(() => clock.after(1_000, newAnswer()));
		const source = tokenSource("api", deps());
		const otherSource = tokenSource("api", deps());
		const [a, b] = await Promise.all([source.get(), otherSource.get()]);
		expect(protocol.refresh).toHaveBeenCalledTimes(1);
		expect([a, b]).toEqual(["new-access", "new-access"]);
	});

	it("the lock outlives a 25 s refresh: a second caller waits instead of refreshing", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		protocol.refresh.mockImplementation(() => clock.after(25_000, newAnswer()));
		const source = tokenSource("api", deps());
		const otherSource = tokenSource("api", deps());
		const [a, b] = await Promise.all([source.get(), clock.after(20_000, () => otherSource.get())]);
		expect(protocol.refresh).toHaveBeenCalledTimes(1);
		expect([a, b]).toEqual(["new-access", "new-access"]);
	});

	it("a refresh that times out gives CONNECT_FAILED, and the next caller's refresh may get invalid_grant and Reconnect", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		protocol.refresh.mockRejectedValueOnce(
			Object.assign(new Error("timeout"), { code: "CONNECT_FAILED" }),
		);
		await expect(tokenSource("api", deps()).get()).rejects.toMatchObject({
			code: "CONNECT_FAILED",
		});
		expect(await kv.get("oauth:lock:api")).toBeNull();
		protocol.refresh.mockRejectedValueOnce(new OAuthInvalidGrant("revoked"));
		await expect(tokenSource("api", deps()).get()).rejects.toMatchObject({
			code: "AUTH_FAILED",
		});
		expect(await needsReconnectOf(settings, "api")).toBe(true);
	});

	it("get() asks the licence gate first: a lapsed licence refuses with LICENCE_LAPSED and no request", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, fixtureTokens());
		protocol.require.mockRejectedValueOnce(
			Object.assign(new Error("Your licence has lapsed"), { code: "LICENCE_LAPSED", status: 403 }),
		);
		await expect(tokenSource("api", deps()).get()).rejects.toMatchObject({
			code: "LICENCE_LAPSED",
			status: 403,
		});
		expect(protocol.refresh).not.toHaveBeenCalled();
		expect(protocol.require).toHaveBeenCalledOnce();
	});

	it("asks the gate on every get(), even with a fresh token", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, fixtureTokens());
		const source = tokenSource("api", deps());
		await source.get();
		await source.get();
		expect(protocol.require).toHaveBeenCalledTimes(2);
	});

	it("carries the credential's kind, profile and Shopify shop, read when it is opened", async () => {
		await saveOAuth(settings, "client", CLIENT_CREDENTIAL);
		await saveOAuth(settings, "store", {
			kind: "oauth2-code",
			profile: "shopify",
			shop: "flux-fixture.myshopify.com",
			clientId: "test-shopify-client-id-not-real",
			clientSecret: "test-shopify-client-secret-not-real",
		});
		const client = await openTokenSource(deps(), "client");
		expect(client).toMatchObject({ kind: "oauth2-client", profile: "generic" });
		expect(client).not.toHaveProperty("shop");
		const store = await openTokenSource(deps(), "store");
		expect(store).toMatchObject({
			kind: "oauth2-code",
			profile: "shopify",
			shop: "flux-fixture.myshopify.com",
		});
		expect(Object.isFrozen(store)).toBe(true);
		await expect(openTokenSource(deps({ protocol: undefined }), "store")).rejects.toMatchObject({
			code: "PRO_REQUIRED",
		});
		await expect(openTokenSource(deps(), "missing")).rejects.toMatchObject({
			code: "CREDENTIAL_MISSING",
		});
	});

	it("a picker's source answers 503 while another request refreshes, instead of waiting", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		await kv.set("oauth:lock:api", { holder: "fetch", at: clock.now() });
		const picker = await openTokenSource(deps({ wait: false }), "api");
		await expect(picker.get()).rejects.toMatchObject({
			code: "CONNECT_FAILED",
			status: 503,
			message: "Signing in again; try in a moment",
		});
		expect(protocol.refresh).not.toHaveBeenCalled();
	});

	it("refuses PRO_REQUIRED without a protocol", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, fixtureTokens());
		await expect(tokenSource("api", deps({ protocol: undefined })).get()).rejects.toMatchObject({
			code: "PRO_REQUIRED",
			status: 403,
			message: expect.stringContaining("needs Flux Importer Pro"),
		});
	});

	it("a holder that dies frees the lock after 90 s", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		await kv.set("oauth:lock:api", { holder: "dead", at: clock.now() });
		clock.advance(90_001);
		expect(await tokenSource("api", deps()).get()).toBe("new-access");
		expect(await kv.get("oauth:lock:api")).toBeNull();
	});

	it("a waiter gives up after 90 s while a live holder keeps the lock", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		// Re-taken every 30 s, so it never goes stale.
		const keepAlive = async () => {
			for (let i = 0; i < 5; i++) {
				await kv.set("oauth:lock:api", { holder: "alive", at: clock.now() });
				await clock.sleep(30_000);
			}
		};
		const [result] = await Promise.allSettled([tokenSource("api", deps()).get(), keepAlive()]);
		expect(result).toMatchObject({ status: "rejected", reason: { code: "CONNECT_FAILED" } });
		expect(protocol.refresh).not.toHaveBeenCalled();
	});

	it("a refresh that fails after sending is not retried and gives CONNECT_FAILED", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		protocol.refresh.mockRejectedValueOnce(
			Object.assign(new Error("502"), { code: "CONNECT_FAILED" }),
		);
		await expect(tokenSource("api", deps()).get()).rejects.toMatchObject({
			code: "CONNECT_FAILED",
		});
		expect(protocol.refresh).toHaveBeenCalledTimes(1);
	});

	it("an unknown failure from the protocol says the refresh may have succeeded, quoting nothing", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		protocol.refresh.mockRejectedValueOnce(new Error("socket hang up fixture-refresh"));
		const error = await tokenSource("api", deps())
			.get()
			.catch((e: unknown) => e);
		expect(error).toMatchObject({ code: "CONNECT_FAILED", status: 503 });
		expect((error as Error).message).not.toMatch(/fixture-refresh|socket/);
	});

	it("a write conflict after a successful refresh retries until the new tokens land", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		loseWrites(settings, 6);
		await tokenSource("api", deps()).get();
		expect((await tokensOf(settings, "api"))?.refreshToken).toBe("rotated-refresh");
	});

	it("a write that can't land by 10 s before the lock expires fails CONNECT_FAILED, still holding the lock", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		loseWrites(settings, Number.POSITIVE_INFINITY);
		protocol.refresh.mockImplementation(() => clock.after(25_000, newAnswer()));
		await expect(tokenSource("api", deps()).get()).rejects.toMatchObject({
			code: "CONNECT_FAILED",
		});
		const lock = await kv.get<{ at: number }>("oauth:lock:api");
		expect(lock).not.toBeNull();
		const lockTakenAt = lock?.at as number;
		expect(clock.now() - lockTakenAt).toBeLessThanOrEqual(OAUTH_LOCK_MS - OAUTH_WRITE_MARGIN_MS);
		// The old refresh token is still stored; nobody refreshes with it until the lock expires.
		loseWrites(settings, 0);
		let refreshedAt = 0;
		protocol.refresh.mockImplementation(async () => {
			refreshedAt = clock.now();
			return newAnswer();
		});
		expect(await tokenSource("api", deps()).get()).toBe("new-access");
		expect(protocol.refresh).toHaveBeenCalledTimes(2);
		expect(refreshedAt - lockTakenAt).toBeGreaterThan(OAUTH_LOCK_MS);
	});

	it("invalid_grant on refresh sets needsReconnect and fails AUTH_FAILED naming the credential", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		protocol.refresh.mockRejectedValueOnce(new OAuthInvalidGrant("revoked"));
		await expect(tokenSource("api", deps()).get()).rejects.toMatchObject({
			code: "AUTH_FAILED",
			message: expect.stringContaining("Reconnect api"),
		});
		const stored = await getCredential(settings, "api");
		expect(stored?.kind === "oauth2-code" && stored.needsReconnect).toBe(true);
		expect(await tokensOf(settings, "api")).toBeUndefined();
		// Reconnect, not another refresh, until the user signs in again.
		await expect(tokenSource("api", deps()).get()).rejects.toMatchObject({
			code: "AUTH_FAILED",
		});
		expect(protocol.refresh).toHaveBeenCalledTimes(1);
	});

	it("matches OAuthInvalidGrant by name, so another bundled copy's counts", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		const foreign = Object.assign(new Error("x"), { name: "OAuthInvalidGrant" });
		protocol.refresh.mockRejectedValueOnce(foreign);
		await expect(tokenSource("api", deps()).get()).rejects.toMatchObject({
			code: "AUTH_FAILED",
		});
	});

	it("undecryptable tokens are treated as none", async () => {
		await saveOAuth(settings, "client", CLIENT_CREDENTIAL, fixtureTokens());
		const raw = JSON.parse(settings.values.get(CREDENTIALS_SETTING)?.value as string);
		raw.client.tokens = "not-json-tokens";
		settings.put(CREDENTIALS_SETTING, JSON.stringify(raw));
		expect(await tokenSource("client", deps()).get()).toBe("new-access");
		expect(protocol.clientCredentials).toHaveBeenCalledOnce();
	});

	it("client credentials get a token with no stored one, keeping the requested scope", async () => {
		await saveOAuth(settings, "client", CLIENT_CREDENTIAL);
		protocol.clientCredentials.mockResolvedValueOnce({ accessToken: "cc-access" });
		expect(await tokenSource("client", deps()).get()).toBe("cc-access");
		expect(await tokensOf(settings, "client")).toMatchObject({
			accessToken: "cc-access",
			scope: "catalog.read",
		});
	});

	it("a sign-in credential with no tokens asks to connect, with no request", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL);
		await expect(tokenSource("api", deps()).get()).rejects.toMatchObject({
			code: "AUTH_FAILED",
			message: expect.stringContaining("Connect api"),
		});
		expect(protocol.refresh).not.toHaveBeenCalled();
	});

	it("invalidate() refreshes a token that is still fresh, once per stale token", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, fixtureTokens());
		const source = tokenSource("api", deps());
		expect(await source.get()).toBe("fixture-access");
		expect(await source.invalidate()).toBe("new-access");
		expect(protocol.refresh).toHaveBeenCalledOnce();
		// A second source invalidating the same old token gets the new one with no request.
		const other = tokenSource("api", deps());
		protocol.refresh.mockClear();
		expect(await other.get()).toBe("new-access");
		expect(protocol.refresh).not.toHaveBeenCalled();
	});

	it("a credential edited during a refresh drops the answer", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		protocol.refresh.mockImplementation(async () => {
			await saveOAuth(settings, "api", { ...CODE_CREDENTIAL, clientId: "edited" });
			return newAnswer();
		});
		await expect(tokenSource("api", deps()).get()).rejects.toMatchObject({
			code: "CONNECT_FAILED",
		});
		expect(await tokensOf(settings, "api")).toBeUndefined();
	});

	it("errors and logs never quote a token or secret", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, expired());
		const warn = vi.fn();
		loseWrites(settings, Number.POSITIVE_INFINITY);
		const error = await tokenSource("api", deps({ warn }))
			.get()
			.catch((e: unknown) => e);
		const text = JSON.stringify([String(error), (error as Error).message, warn.mock.calls]);
		expect(text).not.toMatch(/fixture-access|fixture-refresh|new-access|rotated-refresh|not-real/);
	});
});

// The core layer of docs/shared/fixtures/oauth/token/*: what the core stores and answers for the
// protocol's answer. Pro replays the HTTP layer.
const TOKEN_FIXTURES = join(__dirname, "../../../../docs/shared/fixtures/oauth/token");

interface TokenFixture {
	name: string;
	grant: "refresh_token" | "client_credentials" | "authorization_code" | "revoke";
	credential: Record<string, unknown>;
	secrets: { clientSecret?: string };
	stored?: Record<string, string | undefined>;
	input?: { code: string; redirectUri: string; verifier: string };
	now: string;
	requests: {
		wait?: { min: number };
		response: { status: number; body: Record<string, unknown> };
	}[];
}
interface TokenExpected {
	tokens?: Record<string, string> | null;
	answer?: Record<string, unknown> | null;
	error?: string;
	messageIncludes?: string;
	needsReconnect?: boolean;
	result?: string;
	revoke?: "revoked" | "failed";
}

const time = (iso: string | undefined) => (iso === undefined ? undefined : Date.parse(iso));
const msTokens = (t: Record<string, string | undefined>) =>
	Object.fromEntries(
		Object.entries(t).map(([k, v]) => [k, k.endsWith("At") ? time(v) : v]),
	) as Record<string, string | number | undefined>;

/** The protocol's answer: the fixture's own, else read from the token endpoint's reply. */
function answerOf(fixture: TokenFixture, expected: TokenExpected): TokenAnswer {
	if (expected.answer && !("invalidGrant" in expected.answer)) {
		return msTokens(expected.answer as Record<string, string>) as unknown as TokenAnswer;
	}
	const body = fixture.requests.at(-1)?.response.body ?? {};
	// The reply's time: after any retry's wait.
	const now =
		Date.parse(fixture.now) + fixture.requests.reduce((ms, r) => ms + (r.wait?.min ?? 0), 0);
	return {
		accessToken: body.access_token as string,
		...(typeof body.refresh_token === "string" ? { refreshToken: body.refresh_token } : {}),
		...(typeof body.expires_in === "number" ? { expiresAt: now + body.expires_in * 1000 } : {}),
		...(typeof body.refresh_token_expires_in === "number"
			? { refreshExpiresAt: now + body.refresh_token_expires_in * 1000 }
			: {}),
		...(typeof body.scope === "string" ? { scope: body.scope } : {}),
	};
}

const tokenCases = readdirSync(TOKEN_FIXTURES).map((dir) => ({
	dir,
	fixture: JSON.parse(
		readFileSync(join(TOKEN_FIXTURES, dir, "exchange.json"), "utf8"),
	) as TokenFixture,
	expected: JSON.parse(
		readFileSync(join(TOKEN_FIXTURES, dir, "expected.json"), "utf8"),
	) as TokenExpected,
}));

describe("token fixtures, the core's layer", () => {
	const replayable = tokenCases.filter(
		({ expected }) =>
			expected.tokens !== undefined ||
			expected.needsReconnect !== undefined ||
			expected.result !== undefined,
	);

	it("covers the cases with a core outcome", () => {
		expect(replayable.length).toBeGreaterThanOrEqual(20);
	});

	for (const { dir, fixture, expected } of replayable) {
		it(dir, async () => {
			clock.t = Date.parse(fixture.now);
			const invalidGrant = expected.answer?.invalidGrant === true;
			const answer = invalidGrant ? undefined : answerOf(fixture, expected);
			const reply = async () => {
				if (invalidGrant) throw new OAuthInvalidGrant("invalid_grant");
				return answer as TokenAnswer;
			};
			protocol.refresh.mockImplementation(reply);
			protocol.exchange.mockImplementation(reply);
			protocol.clientCredentials.mockImplementation(reply);
			const credential = { ...fixture.credential, ...fixture.secrets };
			const stored = fixture.stored
				? ({
						...msTokens(fixture.stored),
						connectedAt: clock.t - 1000,
						connectedBy: "u1",
					} as unknown as OAuthTokens)
				: undefined;
			await saveOAuth(settings, fixture.name, credential as never, stored);
			const strip = (t: OAuthTokens | undefined) => {
				if (!t) return t;
				const { connectedAt: _a, connectedBy: _b, ...rest } = t;
				return rest;
			};

			if (fixture.grant === "revoke") {
				// connectors.md §10.5: the protocol's revoke throws unless the grant is gone.
				const revokeFails = expected.answer?.revokeFailed === true;
				protocol.revoke.mockImplementation(async () => {
					if (revokeFails) throw new Error("Couldn't revoke the sign-in");
				});
				const signInDeps = {
					kv,
					settings,
					protocol,
					context: noContext,
					fetch: vi.fn(),
					siteUrl: "https://cms.example.com",
					dev: false,
					now: clock.now,
					sleep: clock.sleep,
				};
				const token = fixture.stored?.refreshToken ?? fixture.stored?.accessToken;
				// Disconnect deletes the tokens either way, and reports the revoke as delete does.
				expect(await disconnectCredential(signInDeps, { credential: fixture.name })).toEqual({
					disconnected: true,
					revoke: expected.revoke,
				});
				expect(protocol.revoke).toHaveBeenCalledWith(expect.objectContaining({ token }));
				expect(await tokensOf(settings, fixture.name)).toBeUndefined();
				// Deleting the connected sign-in reports what the revoke did, and deletes either way.
				await saveOAuth(settings, fixture.name, credential as never, stored);
				expect(await deleteCredential(settings, fixture.name, grantRevoker(signInDeps))).toEqual({
					deleted: true,
					revoke: expected.revoke,
				});
				expect(await getCredential(settings, fixture.name)).toBeNull();
				return;
			}

			if (fixture.grant === "authorization_code") {
				const input = fixture.input as NonNullable<TokenFixture["input"]>;
				const state = "fixture-state-not-real";
				const tabSecret = "fixture-tab-secret-not-real";
				const c = await getCredential(settings, fixture.name);
				await kv.set(await stateKey(state), {
					credential: fixture.name,
					identity: await oauthIdentity(c!),
					verifier: input.verifier,
					tabSecretHash: await sha(tabSecret),
					redirectUri: input.redirectUri,
					userId: "u1",
					createdAt: clock.t - 5_000,
					profile: fixture.credential.profile ?? "generic",
					code: input.code,
					codeAt: clock.t - 1_000,
				});
				const res = await completeSignIn(
					{
						kv,
						settings,
						protocol,
						context: noContext,
						fetch: vi.fn(),
						siteUrl: "https://cms.example.com",
						dev: false,
						now: clock.now,
						sleep: clock.sleep,
					},
					{ state, tabSecret },
					"u1",
				);
				expect(res.result).toBe(expected.result ?? "connected");
				expect(protocol.exchange).toHaveBeenCalledWith(
					expect.objectContaining({
						code: input.code,
						verifier: input.verifier,
						redirectUri: input.redirectUri,
					}),
				);
				const tokens = await tokensOf(settings, fixture.name);
				if (expected.tokens) expect(strip(tokens)).toEqual(msTokens(expected.tokens));
				else expect(tokens).toBeUndefined();
				return;
			}

			const source = createTokenSource(deps(), fixture.name, {
				kind: fixture.credential.kind as "oauth2-client" | "oauth2-code",
				profile: (fixture.credential.profile ?? "generic") as OAuthProfile,
			});
			if (expected.error) {
				const error = await source.get().catch((e: unknown) => e);
				expect(error).toMatchObject({ code: expected.error });
				expect((error as Error).message).toContain(expected.messageIncludes ?? "");
				const after = await getCredential(settings, fixture.name);
				expect(after?.kind === "oauth2-code" && after.needsReconnect === true).toBe(
					expected.needsReconnect ?? false,
				);
				const text = JSON.stringify([String(error), (error as Error).message]);
				for (const secret of Object.values(fixture.secrets)) expect(text).not.toContain(secret);
				for (const token of Object.values(fixture.stored ?? {})) {
					if (token && !/^\d{4}-/.test(token) && token.includes("not-real")) {
						expect(text).not.toContain(token);
					}
				}
				return;
			}
			const token = await source.get();
			expect(token).toBe(expected.tokens?.accessToken);
			const tokens = await tokensOf(settings, fixture.name);
			expect(strip(tokens)).toEqual(msTokens(expected.tokens as Record<string, string>));
		});
	}
});

describe("token fixtures with an error only, the core's layer", () => {
	// The protocol (Pro) turns the HTTP reply into `{ code, message }`; the core passes both through,
	// leaves the stored tokens and needsReconnect alone, and never repeats the request.
	const errorOnly = tokenCases.filter(
		({ expected }) =>
			expected.error !== undefined &&
			expected.tokens === undefined &&
			expected.needsReconnect === undefined &&
			expected.result === undefined,
	);

	it("covers the 10 cases", () => {
		expect(errorOnly.map((c) => c.dir).sort()).toEqual([
			"client-credentials-429-twice",
			"client-credentials-5xx-twice",
			"html-error-body",
			"invalid-client",
			"invalid-scope",
			"no-access-token",
			"non-bearer-refused",
			"redirect-refused",
			"refresh-5xx-not-retried",
			"refresh-timeout-after-send-not-retried",
		]);
	});

	for (const { dir, fixture, expected } of errorOnly) {
		it(dir, async () => {
			clock.t = Date.parse(fixture.now);
			// "The refresh may have succeeded" is the core's own sentence for a refresh the protocol
			// failed without a code; the other messages are the protocol's, passed through.
			const ownSentence = expected.messageIncludes?.startsWith("The refresh may have succeeded");
			const failure = ownSentence
				? new Error("upstream failure")
				: Object.assign(new Error(expected.messageIncludes ?? "failure"), {
						code: expected.error,
					});
			protocol.refresh.mockRejectedValue(failure);
			protocol.clientCredentials.mockRejectedValue(failure);
			const credential = { ...fixture.credential, ...fixture.secrets };
			const stored = fixture.stored
				? ({
						...msTokens(fixture.stored),
						connectedAt: clock.t - 1000,
						connectedBy: "u1",
					} as unknown as OAuthTokens)
				: undefined;
			await saveOAuth(settings, fixture.name, credential as never, stored);
			const before = await tokensOf(settings, fixture.name);
			const source = createTokenSource(deps(), fixture.name, {
				kind: fixture.credential.kind as "oauth2-client" | "oauth2-code",
				profile: (fixture.credential.profile ?? "generic") as OAuthProfile,
			});
			const error = await source.get().catch((e: unknown) => e);
			expect(error).toMatchObject({ code: expected.error });
			expect((error as Error).message).toContain(expected.messageIncludes ?? "");
			expect(await needsReconnectOf(settings, fixture.name)).toBe(false);
			expect(await tokensOf(settings, fixture.name)).toEqual(before);
			const calls =
				fixture.grant === "refresh_token" ? protocol.refresh : protocol.clientCredentials;
			expect(calls).toHaveBeenCalledOnce();
			expect(await kv.get(`oauth:lock:${fixture.name}`)).toBeNull();
		});
	}
});

async function sha(text: string) {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
