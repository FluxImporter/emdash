import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RouteContext } from "emdash";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	deleteCredential,
	getCredential,
	oauthIdentity,
	setCredential,
	setOAuthTokens,
	sha256Hex,
} from "../../src/plugin/credentials.js";
import {
	completeSignIn,
	disconnectCredential,
	grantRevoker,
	oauthRoutes,
	type SignInDeps,
	startSignIn,
} from "../../src/plugin/oauth/routes.js";
import {
	OAUTH_CALLBACK_PATH,
	type OAuthStateRecord,
	oauthRedirectUri,
	pkceChallenge,
	randomToken,
	stateKey,
} from "../../src/plugin/oauth/state.js";
import { sweepOAuth } from "../../src/plugin/retention.js";
import { OAuthInvalidGrant } from "../../src/sources/provider.js";
import { MemoryPluginKv, MemorySettings } from "./fakes.js";
import {
	CODE_CREDENTIAL,
	FIXTURE_NOW,
	fixtureTokens,
	GOOGLE_CREDENTIAL,
	noContext,
	SHOPIFY_CREDENTIAL,
	saveOAuth,
	stubProtocol,
	tokensOf,
	VirtualClock,
} from "./oauth-fakes.js";

const SITE = "https://site.test";
const RETURN = "/_emdash/admin/plugins/fluximporter/imports?tab=sources";

/** Pro's Shopify check (connectors.md §10.9), with WebCrypto, for the fake protocol. */
async function shopifyHmac(rawQuery: string, secret: string): Promise<boolean> {
	const pieces = rawQuery.split("&").filter((p) => p !== "");
	const nameOf = (p: string) => (p.includes("=") ? p.slice(0, p.indexOf("=")) : p);
	const hmacs = pieces.filter((p) => nameOf(p) === "hmac");
	if (hmacs.length !== 1) return false;
	const given = (hmacs[0] as string).slice("hmac=".length);
	if (!/^[0-9a-f]{64}$/.test(given)) return false;
	const rest = pieces
		.map((p, i) => ({ p, i }))
		.filter(({ p }) => nameOf(p) !== "hmac" && nameOf(p) !== "signature")
		.sort((a, b) => {
			const x = nameOf(a.p);
			const y = nameOf(b.p);
			return x < y ? -1 : x > y ? 1 : a.i - b.i;
		})
		.map(({ p }) => p)
		.join("&");
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rest)));
	const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
	let diff = 0;
	for (let i = 0; i < 64; i++) diff |= hex.charCodeAt(i) ^ given.charCodeAt(i);
	return diff === 0;
}

let clock: VirtualClock;
let kv: MemoryPluginKv;
let settings: MemorySettings;
let protocol: ReturnType<typeof stubProtocol>;

const deps = (over: Partial<SignInDeps> = {}): SignInDeps => ({
	kv,
	settings,
	protocol,
	context: noContext,
	fetch: vi.fn(),
	siteUrl: SITE,
	dev: false,
	now: clock.now,
	sleep: clock.sleep,
	...over,
});
const admin = "u1";

const start = (credential = "api", userId = admin, over: Partial<SignInDeps> = {}) =>
	startSignIn(deps(over), { credential }, userId);
const complete = (input: { state: string; tabSecret: string }, userId = admin) =>
	completeSignIn(deps(), input, userId);

/** The callback through its route, as EmDash calls it: the answer's status and Location. */
async function callback(
	query: string,
	opts: { origin?: string | null; protocol?: boolean } = {},
): Promise<{ status: number; location: string | null }> {
	const routes = oauthRoutes(() => deps(opts.protocol === false ? { protocol: undefined } : {}));
	const headers = new Headers();
	if (opts.origin) headers.set("origin", opts.origin);
	const request = new Request(`${SITE}${OAUTH_CALLBACK_PATH}${query}`, { headers });
	const answer = (await routes["oauth/callback"]!.handler({
		request,
		input: undefined,
	} as unknown as RouteContext<unknown>)) as {
		status: number;
		headers: [string, string][];
	};
	const location = answer.headers.find(([k]) => k.toLowerCase() === "location")?.[1] ?? null;
	return { status: answer.status, location };
}

const readState = async (state: string) => kv.get<OAuthStateRecord>(await stateKey(state));
const stateKeys = () => [...kv.values.keys()].filter((k) => k.startsWith("oauth:state:"));

beforeEach(async () => {
	clock = new VirtualClock();
	kv = new MemoryPluginKv();
	settings = new MemorySettings();
	protocol = stubProtocol();
	protocol.verifyCallback.mockImplementation(async ({ rawQuery, clientSecret }) =>
		shopifyHmac(rawQuery, clientSecret),
	);
	await saveOAuth(settings, "api", CODE_CREDENTIAL);
});

describe("oauth/start", () => {
	it("stores a hashed state record bound to the user and answers the protocol's URL", async () => {
		const res = await start("api", "u1");
		const keys = stateKeys();
		expect(keys).toHaveLength(1);
		expect(keys[0]).toMatch(/^oauth:state:[0-9a-f]{64}$/);
		expect(keys[0]).toBe(`oauth:state:${await sha256Hex(res.state)}`);
		const record = await readState(res.state);
		expect(record).toMatchObject({
			credential: "api",
			userId: "u1",
			profile: "generic",
			createdAt: FIXTURE_NOW,
			redirectUri: `${SITE}${OAUTH_CALLBACK_PATH}`,
			tabSecretHash: await sha256Hex(res.tabSecret),
		});
		expect(record?.identity).toBe(await oauthIdentity((await getCredential(settings, "api"))!));
		expect(res.authorizeUrl).toBe(protocol.authorizeUrl.mock.results[0]?.value);
		expect(res.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(res.tabSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
		// Neither the verifier nor the tab secret is in the address; the S256 challenge is.
		expect(res.authorizeUrl).not.toContain(record?.verifier);
		const challenge = protocol.authorizeUrl.mock.calls[0]?.[0].challenge;
		const digest = await crypto.subtle.digest(
			"SHA-256",
			new TextEncoder().encode(record?.verifier),
		);
		expect(challenge).toBe(Buffer.from(digest).toString("base64url"));
		expect(protocol.authorizeUrl).toHaveBeenCalledWith(
			expect.objectContaining({ scope: "catalog.read", state: res.state }),
		);
		expect(protocol.require).toHaveBeenCalledOnce();
	});

	it("asks for the profile's fixed scope", async () => {
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL);
		await start("sheets");
		expect(protocol.authorizeUrl).toHaveBeenCalledWith(
			expect.objectContaining({ scope: "https://www.googleapis.com/auth/spreadsheets.readonly" }),
		);
	});

	it("keeps at most 20 state records, dropping the oldest", async () => {
		const first = await start();
		for (let i = 0; i < 20; i++) {
			clock.advance(1_000);
			await start();
		}
		expect(stateKeys()).toHaveLength(20);
		expect(await readState(first.state)).toBeNull();
	});

	it("refuses without Pro, with a lapsed licence, and for a client-credentials credential", async () => {
		await expect(start("api", admin, { protocol: undefined })).rejects.toMatchObject({
			code: "PRO_REQUIRED",
		});
		protocol.require.mockRejectedValueOnce(
			Object.assign(new Error("lapsed"), { code: "LICENCE_LAPSED", status: 403 }),
		);
		await expect(start()).rejects.toMatchObject({ code: "LICENCE_LAPSED", status: 403 });
		await saveOAuth(settings, "client", {
			kind: "oauth2-client",
			profile: "generic",
			tokenUrl: "https://auth.example.com/oauth/token",
			clientId: "flux-fixture-client",
			clientSecret: "test-client-secret-not-real",
		});
		await expect(start("client")).rejects.toMatchObject({ code: "BAD_CONFIG" });
		expect(stateKeys()).toEqual([]);
	});

	it("refuses an http siteUrl outside development with BAD_CONFIG", async () => {
		expect(() => oauthRedirectUri("http://site.test", false)).toThrow(
			expect.objectContaining({ code: "BAD_CONFIG" }),
		);
		await expect(start("api", admin, { siteUrl: "http://site.test" })).rejects.toMatchObject({
			code: "BAD_CONFIG",
			message: "Set the site's public URL to an https address to sign in with OAuth",
		});
		expect(oauthRedirectUri("http://localhost:4321", true)).toBe(
			`http://localhost:4321${OAUTH_CALLBACK_PATH}`,
		);
		expect(oauthRedirectUri("http://127.0.0.1:4321/", true)).toBe(
			`http://127.0.0.1:4321${OAUTH_CALLBACK_PATH}`,
		);
		expect(() => oauthRedirectUri("http://localhost:4321", false)).toThrow();
		expect(() => oauthRedirectUri("http://cms.example.com", true)).toThrow();
	});
});

describe("oauth/callback", () => {
	let state: string;
	let tabSecret: string;
	beforeEach(async () => {
		({ state, tabSecret } = await start());
	});

	it("stores the code and 303s to the admin page, exchanging nothing", async () => {
		const res = await callback(`?code=c&state=${state}`);
		expect(res.status).toBe(303);
		expect(res.location).toBe(`${RETURN}&oauth=complete&state=${state}`);
		expect(protocol.exchange).not.toHaveBeenCalled();
		expect(await readState(state)).toMatchObject({ code: "c", codeAt: FIXTURE_NOW });
	});

	it("makes no outbound request", async () => {
		const fetch = vi.fn();
		const routes = oauthRoutes(() => deps({ fetch }));
		await routes["oauth/callback"]!.handler({
			request: new Request(`${SITE}${OAUTH_CALLBACK_PATH}?code=c&state=${state}`),
		} as unknown as RouteContext<unknown>);
		expect(fetch).not.toHaveBeenCalled();
	});

	it("a second callback for the same state deletes the record and stores nothing", async () => {
		await callback(`?code=mine&state=${state}`);
		const res = await callback(`?code=theirs&state=${state}`);
		expect(res.location).toMatch(/oauth=expired$/);
		expect(await readState(state)).toBeNull();
		expect(await complete({ state, tabSecret })).toEqual({ result: "expired" });
	});

	it("a failed callback deletes the record", async () => {
		await callback(`?error=access_denied&state=${state}`);
		expect(await readState(state)).toBeNull();
	});

	it("a callback that loses the compare-and-set to another deletes the record", async () => {
		const cas = kv.compareAndSet.bind(kv);
		vi.spyOn(kv, "compareAndSet").mockImplementationOnce(async (key, expected, value) => {
			// Another callback lands first.
			await kv.set(key, { ...(await kv.get<object>(key)), code: "other" });
			return cas(key, expected, value);
		});
		const res = await callback(`?code=c&state=${state}`);
		expect(res.location).toMatch(/oauth=expired$/);
		expect(await readState(state)).toBeNull();
	});

	it("provider error text never reaches the Location", async () => {
		const res = await callback(
			`?error=access_denied&error_description=${encodeURIComponent("<script>x</script>")}&state=${state}`,
		);
		expect(res.location).toMatch(/oauth=denied$/);
		expect(res.location).not.toMatch(/script|access_denied/);
	});

	it("an iss other than Google's for a google credential redirects mixup and stores no code", async () => {
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL);
		const google = await start("sheets");
		const res = await callback(`?code=c&state=${google.state}&iss=https://evil.example`);
		expect(res.location).toMatch(/oauth=mixup$/);
		expect((await readState(google.state))?.code).toBeUndefined();
	});

	it("a Shopify callback for another shop redirects shop_mismatch", async () => {
		await saveOAuth(settings, "store", SHOPIFY_CREDENTIAL);
		const shop = await start("store");
		const res = await callback(
			`?code=c&state=${shop.state}&shop=other.myshopify.com&hmac=${"0".repeat(64)}`,
		);
		expect(res.location).toMatch(/oauth=shop_mismatch$/);
		expect(await readState(shop.state)).toBeNull();
	});

	it("the Shopify hmac is checked over the raw query, repeated keys included", async () => {
		await saveOAuth(settings, "store", SHOPIFY_CREDENTIAL);
		const shop = await start("store");
		const raw = `?code=c&ids[]=2&ids[]=1&shop=flux-fixture.myshopify.com&state=${shop.state}&hmac=${"a".repeat(64)}`;
		const res = await callback(raw);
		expect(protocol.verifyCallback).toHaveBeenCalledWith({
			profile: "shopify",
			rawQuery: raw.slice(1),
			clientSecret: "test-shopify-client-secret-not-real",
		});
		expect(res.location).toMatch(/oauth=bad_signature$/);
	});

	it("the callback answers with no Origin header, and a foreign Origin gets 403", async () => {
		expect(
			(await callback(`?code=c&state=${state}`, { origin: "https://evil.example" })).status,
		).toBe(403);
		expect(await readState(state)).toMatchObject({ credential: "api" });
		expect((await callback(`?code=c&state=${state}`, { origin: "null" })).status).toBe(403);
		expect((await callback(`?code=c&state=${state}`, { origin: null })).status).toBe(303);
	});

	it("the site's own Origin is accepted", async () => {
		expect((await callback(`?code=c&state=${state}`, { origin: SITE })).status).toBe(303);
	});

	it("the redirect never takes a URL from the request", async () => {
		const res = await callback(`?code=c&state=${state}&return=https://evil.example`);
		expect(new URL(res.location as string, SITE).origin).toBe(SITE);
		expect(res.location?.startsWith("/_emdash/admin/")).toBe(true);
	});

	it("an unknown state redirects expired and writes nothing", async () => {
		const res = await callback("?code=c&state=unknown-state");
		expect(res.location).toBe(`${RETURN}&oauth=expired`);
		expect(stateKeys()).toHaveLength(1);
	});

	it("callback and complete without a protocol answer pro_required", async () => {
		const res = await callback(`?code=c&state=${state}`, { protocol: false });
		expect(res.location).toMatch(/oauth=pro_required$/);
		expect(await readState(state)).toBeNull();
		expect(
			await completeSignIn(deps({ protocol: undefined }), { state, tabSecret }, admin),
		).toEqual({
			result: "pro_required",
		});
	});
});

describe("oauth/complete", () => {
	let state: string;
	let tabSecret: string;
	beforeEach(async () => {
		({ state, tabSecret } = await start());
	});

	it("exchanges the code and stores the tokens, connected by the user", async () => {
		await callback(`?code=c&state=${state}`);
		expect(await complete({ state, tabSecret })).toEqual({ result: "connected" });
		expect(protocol.exchange).toHaveBeenCalledWith(
			expect.objectContaining({
				code: "c",
				redirectUri: `${SITE}${OAUTH_CALLBACK_PATH}`,
				clientSecret: "test-client-secret-not-real",
			}),
		);
		const verifier = protocol.exchange.mock.calls[0]?.[0] as { verifier: string };
		expect(verifier.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(await tokensOf(settings, "api")).toMatchObject({
			accessToken: "new-access",
			refreshToken: "rotated-refresh",
			scope: "catalog.read",
			connectedBy: "u1",
			connectedAt: FIXTURE_NOW,
		});
		expect(await readState(state)).toBeNull();
	});

	it("complete by another user answers other_user and writes nothing", async () => {
		await callback(`?code=c&state=${state}`);
		expect(await complete({ state, tabSecret }, "u2")).toEqual({ result: "other_user" });
		expect(protocol.exchange).not.toHaveBeenCalled();
		expect(await readState(state)).not.toBeNull();
	});

	it("complete writes the tokens while holding the credential's lock", async () => {
		await callback(`?code=c&state=${state}`);
		let heldDuringWrite = false;
		settings.beforeWrite = () => {
			heldDuringWrite = kv.values.has("oauth:lock:api");
		};
		expect(await complete({ state, tabSecret })).toEqual({ result: "connected" });
		expect(heldDuringWrite).toBe(true);
		expect(await kv.get("oauth:lock:api")).toBeNull();
	});

	it("complete waits for a refresh's lock, then writes", async () => {
		await callback(`?code=c&state=${state}`);
		await kv.set("oauth:lock:api", { holder: "refresh", at: clock.now() });
		const done = complete({ state, tabSecret });
		await clock.after(5_000, () => kv.delete("oauth:lock:api"));
		expect(await done).toEqual({ result: "connected" });
		expect(protocol.exchange).toHaveBeenCalledOnce();
	});

	it("answers error and leaves the record when the lock never comes free", async () => {
		await callback(`?code=c&state=${state}`);
		const keepAlive = async () => {
			for (let i = 0; i < 5; i++) {
				await kv.set("oauth:lock:api", { holder: "refresh", at: clock.now() });
				await clock.sleep(30_000);
			}
		};
		const [result] = await Promise.all([complete({ state, tabSecret }), keepAlive()]);
		expect(result).toEqual({ result: "error" });
		expect(protocol.exchange).not.toHaveBeenCalled();
		expect(await readState(state)).not.toBeNull();
	});

	it("complete with another tab's secret answers expired, deletes the record and exchanges nothing", async () => {
		await callback(`?code=c&state=${state}`);
		expect(await complete({ state, tabSecret: "not-this-tab" })).toEqual({ result: "expired" });
		expect(await readState(state)).toBeNull();
		expect(protocol.exchange).not.toHaveBeenCalled();
	});

	it("a second complete with the same state answers expired and writes nothing", async () => {
		await callback(`?code=c&state=${state}`);
		await complete({ state, tabSecret });
		expect(await complete({ state, tabSecret })).toEqual({ result: "expired" });
		expect(protocol.exchange).toHaveBeenCalledTimes(1);
	});

	it("a code older than 120 s answers expired", async () => {
		await callback(`?code=c&state=${state}`);
		clock.advance(120_001);
		expect(await complete({ state, tabSecret })).toEqual({ result: "expired" });
		expect(protocol.exchange).not.toHaveBeenCalled();
	});

	it("a state with no code yet answers expired", async () => {
		expect(await complete({ state, tabSecret })).toEqual({ result: "expired" });
	});

	it("a credential edited during sign-in keeps no tokens (expired, as connectors.md §10.8 says)", async () => {
		await callback(`?code=c&state=${state}`);
		await saveOAuth(settings, "api", { ...CODE_CREDENTIAL, clientId: "edited" });
		expect(await complete({ state, tabSecret })).toEqual({ result: "expired" });
		expect(await tokensOf(settings, "api")).toBeUndefined();
		expect(protocol.exchange).not.toHaveBeenCalled();
	});

	it("invalid_grant answers invalid_grant", async () => {
		await callback(`?code=c&state=${state}`);
		protocol.exchange.mockRejectedValueOnce(new OAuthInvalidGrant("expired code"));
		expect(await complete({ state, tabSecret })).toEqual({ result: "invalid_grant" });
		expect(await tokensOf(settings, "api")).toBeUndefined();
		expect(await kv.get("oauth:lock:api")).toBeNull();
	});

	it("another failure answers error with its code, quoting no secret", async () => {
		await callback(`?code=c&state=${state}`);
		protocol.exchange.mockRejectedValueOnce(new Error("boom test-client-secret-not-real c"));
		const res = await complete({ state, tabSecret });
		expect(res).toMatchObject({ result: "error", code: "CONNECT_FAILED" });
		expect(JSON.stringify(res)).not.toMatch(/not-real|boom/);
	});

	it("a lapsed licence answers error with the gate's code", async () => {
		await callback(`?code=c&state=${state}`);
		protocol.require.mockRejectedValueOnce(
			Object.assign(new Error("Your licence has lapsed"), { code: "LICENCE_LAPSED", status: 403 }),
		);
		expect(await complete({ state, tabSecret })).toMatchObject({
			result: "error",
			code: "LICENCE_LAPSED",
		});
		expect(protocol.exchange).not.toHaveBeenCalled();
	});
});

describe("oauth/disconnect", () => {
	it("revokes a google sign-in first and says so", async () => {
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL, fixtureTokens());
		expect(await disconnectCredential(deps(), { credential: "sheets" })).toEqual({
			disconnected: true,
			revoke: "revoked",
		});
		expect(await tokensOf(settings, "sheets")).toBeUndefined();
	});

	it("deletes the tokens even when the revoke throws, and reports it failed", async () => {
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL, fixtureTokens());
		protocol.revoke.mockRejectedValueOnce(new Error("Couldn't revoke the sign-in"));
		expect(await disconnectCredential(deps(), { credential: "sheets" })).toEqual({
			disconnected: true,
			revoke: "failed",
		});
		expect(protocol.revoke).toHaveBeenCalledWith(
			expect.objectContaining({ token: "fixture-refresh" }),
		);
		expect(await tokensOf(settings, "sheets")).toBeUndefined();
		expect(await kv.get("oauth:lock:sheets")).toBeNull();
	});

	it("revokes the access token when there is no refresh token", async () => {
		await saveOAuth(
			settings,
			"sheets",
			GOOGLE_CREDENTIAL,
			(({ refreshToken: _r, ...rest }) => rest)(fixtureTokens()),
		);
		await disconnectCredential(deps(), { credential: "sheets" });
		expect(protocol.revoke).toHaveBeenCalledWith(
			expect.objectContaining({ token: "fixture-access" }),
		);
	});

	it("deletes a generic sign-in's tokens without revoking, and reports it unavailable", async () => {
		await saveOAuth(settings, "api", CODE_CREDENTIAL, fixtureTokens());
		expect(await disconnectCredential(deps(), { credential: "api" })).toEqual({
			disconnected: true,
			revoke: "unavailable",
		});
		expect(protocol.revoke).not.toHaveBeenCalled();
		expect(await tokensOf(settings, "api")).toBeUndefined();
	});

	it("says nothing of a revoke when there was no sign-in", async () => {
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL);
		expect(await disconnectCredential(deps(), { credential: "sheets" })).toEqual({
			disconnected: true,
		});
		expect(protocol.revoke).not.toHaveBeenCalled();
	});
});

describe("the OAuth sweep", () => {
	it("retention deletes expired state records and stale locks", async () => {
		await start();
		await start();
		await kv.set("oauth:lock:dead", { holder: "x", at: clock.now() });
		clock.advance(600_001 - 30_000);
		await kv.set("oauth:lock:live", { holder: "y", at: clock.now() });
		clock.advance(30_000);
		expect(await sweepOAuth(kv, clock.now())).toEqual({ states: 2, locks: 1 });
		expect(stateKeys()).toEqual([]);
		expect(await kv.get("oauth:lock:dead")).toBeNull();
		expect(await kv.get("oauth:lock:live")).not.toBeNull();
	});

	it("keeps a fresh state and a live lock", async () => {
		await start();
		await kv.set("oauth:lock:api", { holder: "x", at: clock.now() });
		clock.advance(30_000);
		expect(await sweepOAuth(kv, clock.now())).toEqual({ states: 0, locks: 0 });
		expect(stateKeys()).toHaveLength(1);
		expect(await kv.get("oauth:lock:api")).not.toBeNull();
	});
});

// docs/shared/fixtures/oauth/callback/*.json through the core's callback, with a fake protocol
// that answers Pro's issuers and checks the Shopify hmac as §10.9 says.
const CALLBACK_FIXTURES = join(__dirname, "../../../../docs/shared/fixtures/oauth/callback");

describe("callback fixtures", () => {
	for (const file of readdirSync(CALLBACK_FIXTURES)) {
		const fixture = JSON.parse(readFileSync(join(CALLBACK_FIXTURES, file), "utf8")) as {
			now: string;
			protocol?: false;
			state: string;
			record: Record<string, string>;
			secrets?: { clientSecret: string };
			rawQuery: string;
			expected: {
				oauth: string;
				state?: string;
				record: "kept" | "deleted";
				code?: string;
				absent?: string[];
			};
		};
		it(file, async () => {
			clock.t = Date.parse(fixture.now);
			const { record } = fixture;
			const credential =
				record.profile === "shopify"
					? { ...SHOPIFY_CREDENTIAL, shop: record.shop as string, ...fixture.secrets }
					: record.profile === "google"
						? GOOGLE_CREDENTIAL
						: CODE_CREDENTIAL;
			await saveOAuth(settings, record.credential as string, credential);
			const stored: Record<string, unknown> = {
				...record,
				identity: "fixture-identity",
				verifier: "fixture-verifier-not-real",
				tabSecretHash: "0".repeat(64),
				createdAt: Date.parse(record.createdAt as string),
				...(record.codeAt ? { codeAt: Date.parse(record.codeAt) } : {}),
			};
			await kv.set(await stateKey(fixture.state), stored);
			const res = await callback(`?${fixture.rawQuery}`, {
				protocol: fixture.protocol !== false,
			});
			expect(res.status).toBe(303);
			const expectedLocation =
				fixture.expected.oauth === "complete"
					? `${RETURN}&oauth=complete&state=${fixture.expected.state}`
					: `${RETURN}&oauth=${fixture.expected.oauth}`;
			expect(res.location).toBe(expectedLocation);
			const after = await readState(fixture.state);
			if (fixture.expected.record === "deleted") expect(after).toBeNull();
			else expect(after?.code).toBe(fixture.expected.code);
			for (const text of fixture.expected.absent ?? []) {
				expect(res.location).not.toContain(text);
				expect(JSON.stringify([...kv.values])).not.toContain(text);
			}
		});
	}

	it("the hmac helper agrees with shopify-callback-hmac.json", async () => {
		const cases = JSON.parse(
			readFileSync(join(CALLBACK_FIXTURES, "../shopify-callback-hmac.json"), "utf8"),
		) as { name: string; secret: string; rawQuery: string; valid: boolean }[];
		for (const c of cases) expect(await shopifyHmac(c.rawQuery, c.secret), c.name).toBe(c.valid);
	});
});

describe("PKCE (docs/shared/fixtures/oauth/pkce.json, connectors.md §10.9)", () => {
	const pairs = JSON.parse(
		readFileSync(join(__dirname, "../../../../docs/shared/fixtures/oauth/pkce.json"), "utf8"),
	) as { name: string; verifier: string; challenge: string }[];

	for (const pair of pairs) {
		it(`derives the S256 challenge with WebCrypto: ${pair.name}`, async () => {
			expect(await pkceChallenge(pair.verifier)).toBe(pair.challenge);
		});
	}

	it("makes 43-character base64url verifiers and states, each different", () => {
		const tokens = new Set(Array.from({ length: 50 }, () => randomToken()));
		expect(tokens.size).toBe(50);
		for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
	});
});

describe("revoking a sign-in on delete or a new identity (connectors.md §10.5)", () => {
	it("revokes a connected Google sign-in before deleting it", async () => {
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL, fixtureTokens());
		expect(await deleteCredential(settings, "sheets", grantRevoker(deps()))).toEqual({
			deleted: true,
			revoke: "revoked",
		});
		expect(protocol.revoke).toHaveBeenCalledWith(
			expect.objectContaining({ token: "fixture-refresh" }),
		);
		expect(await getCredential(settings, "sheets")).toBeNull();
	});

	it("revokes the kept tokens of a Google sign-in marked needsReconnect when it is deleted", async () => {
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL, fixtureTokens());
		const identity = await oauthIdentity((await getCredential(settings, "sheets"))!);
		await setOAuthTokens(settings, "sheets", fixtureTokens(), identity, {
			deadline: FIXTURE_NOW + 60_000,
			needsReconnect: true,
		});
		expect(await getCredential(settings, "sheets")).toMatchObject({ needsReconnect: true });
		expect(await deleteCredential(settings, "sheets", grantRevoker(deps()))).toEqual({
			deleted: true,
			revoke: "revoked",
		});
		expect(protocol.revoke).toHaveBeenCalledWith(
			expect.objectContaining({ token: "fixture-refresh" }),
		);
	});

	it("still deletes when the revoke fails, and says so", async () => {
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL, fixtureTokens());
		protocol.revoke?.mockRejectedValueOnce(new Error("revoke endpoint down"));
		expect(await deleteCredential(settings, "sheets", grantRevoker(deps()))).toEqual({
			deleted: true,
			revoke: "failed",
		});
		expect(await getCredential(settings, "sheets")).toBeNull();
	});

	it("deletes without a protocol, answering unavailable", async () => {
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL, fixtureTokens());
		expect(
			await deleteCredential(settings, "sheets", grantRevoker(deps({ protocol: undefined }))),
		).toEqual({ deleted: true, revoke: "unavailable" });
		expect(protocol.revoke).not.toHaveBeenCalled();
		expect(await getCredential(settings, "sheets")).toBeNull();
	});

	it("deletes when the licence gate refuses, revoking nothing", async () => {
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL, fixtureTokens());
		protocol.require.mockRejectedValueOnce(
			Object.assign(new Error("The licence has lapsed"), { code: "LICENCE_LAPSED" }),
		);
		expect(await deleteCredential(settings, "sheets", grantRevoker(deps()))).toEqual({
			deleted: true,
			revoke: "unavailable",
		});
		expect(protocol.revoke).not.toHaveBeenCalled();
	});

	it("says nothing of a revoke for a credential that isn't a connected sign-in", async () => {
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL);
		expect(await deleteCredential(settings, "sheets", grantRevoker(deps()))).toEqual({
			deleted: true,
		});
		expect(protocol.revoke).not.toHaveBeenCalled();
	});

	it("revokes when a save changes the identity, and not when it keeps it", async () => {
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL, fixtureTokens());
		const kept = await setCredential(
			settings,
			"sheets",
			{ ...GOOGLE_CREDENTIAL, clientSecret: "test-other-secret-not-real" },
			undefined,
			grantRevoker(deps()),
		);
		expect(kept).toMatchObject({ connected: true });
		expect(kept).not.toHaveProperty("revoke");
		expect(protocol.revoke).not.toHaveBeenCalled();
		const changed = await setCredential(
			settings,
			"sheets",
			{ ...GOOGLE_CREDENTIAL, clientId: "test-other-client-not-real" },
			undefined,
			grantRevoker(deps()),
		);
		expect(changed).toMatchObject({ connected: false, revoke: "revoked" });
		expect(protocol.revoke).toHaveBeenCalledOnce();
	});

	it("revokes nothing when the save is refused", async () => {
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL, fixtureTokens());
		await expect(
			setCredential(
				settings,
				"sheets",
				{ ...GOOGLE_CREDENTIAL, clientId: "" },
				undefined,
				grantRevoker(deps()),
			),
		).rejects.toMatchObject({ code: "BAD_CONFIG" });
		expect(protocol.revoke).not.toHaveBeenCalled();
		expect(await getCredential(settings, "sheets")).toMatchObject({ tokens: expect.any(Object) });
	});
});
