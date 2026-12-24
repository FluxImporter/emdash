import { rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SourceRow } from "../../src/plugin/sources.js";
import { ApiError, Client, devBypass } from "./client.js";
import { withDb } from "./db.js";
import { FeedServer } from "./feed-server.js";
import { productsCsv } from "./fixtures.js";
import { type DevServer, freePort, startServer, stopServer } from "./server.js";

/**
 * OAuth 2.0 on Node (connectors.md §10), with a fake protocol in place of Pro's
 * (`fixtures/oauth-protocol`) and a fake token endpoint on this machine: a sign-in from start to
 * the callback and completion, a URL source sending the token as Bearer, client credentials, and
 * the push route answering 401 while it stays inactive. No token reaches a route's answer or the
 * stored settings in plain text.
 */

const PROTOCOL = resolve(import.meta.dirname, "fixtures/oauth-protocol/index.ts");
const ACCESS = "fixture-access-not-real";
const CLIENT_ACCESS = "fixture-client-access-not-real";
const REFRESH = "fixture-refresh-not-real";
const CODE = "fixture-code-not-real";
const SECRET = "test-client-secret-not-real";

let server: DevServer;
let client: Client;
const feeds = new FeedServer();

/** The fake token endpoint: each request's form, and the answers by grant type. */
const tokenRequests: URLSearchParams[] = [];
let tokenServer: Server;
let tokenBase = "";

function startTokenServer(): Promise<void> {
	tokenServer = createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (c: Buffer) => chunks.push(c));
		req.on("end", () => {
			const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
			tokenRequests.push(form);
			const json = (status: number, body: unknown) => {
				res.writeHead(status, { "content-type": "application/json" });
				res.end(JSON.stringify(body));
			};
			const grant = form.get("grant_type");
			if (grant === "authorization_code" && form.get("code") === CODE) {
				return json(200, {
					access_token: ACCESS,
					refresh_token: REFRESH,
					expires_in: 3600,
					token_type: "Bearer",
				});
			}
			if (grant === "client_credentials" && form.get("client_secret") === SECRET) {
				return json(200, { access_token: CLIENT_ACCESS, expires_in: 3600, token_type: "Bearer" });
			}
			json(400, { error: "invalid_grant" });
		});
	});
	return new Promise((done) =>
		tokenServer.listen(0, "127.0.0.1", () => {
			tokenBase = `http://127.0.0.1:${(tokenServer.address() as AddressInfo).port}`;
			done();
		}),
	);
}

beforeAll(async () => {
	await Promise.all([feeds.start(), startTokenServer()]);
	// The token endpoint and feeds are on 127.0.0.1, which needs allowPrivateNetwork.
	// The redirect URL is built from `ctx.site.url`, which a site set up by the dev bypass lacks:
	// EMDASH_SITE_URL gives it (docs, Configuration, siteUrl).
	const port = await freePort();
	server = await startServer(port, undefined, undefined, true, undefined, {
		FLUX_DEV_OAUTH_PROTOCOL: PROTOCOL,
		EMDASH_SITE_URL: `http://127.0.0.1:${port}`,
	});
	client = new Client(server.baseUrl, await devBypass(server.baseUrl));
});

afterAll(async () => {
	if (server) {
		await stopServer(server);
		await rm(server.dir, { recursive: true, force: true });
	}
	await feeds.stop();
	await new Promise((done) => tokenServer?.close(done));
});

/** The stored credentials setting, as EmDash keeps it in the options table. */
const storedSettings = () =>
	(
		withDb(server.dbPath, (db) =>
			db
				.prepare("SELECT value FROM options WHERE name = ?")
				.get("plugin:fluximporter:settings:credentials"),
		) as { value: string }
	).value;

describe("OAuth 2.0 on Node", () => {
	it("offers OAuth 2.0 with the redirect URL to register", async () => {
		const kinds = await client.plugin<{ oauth?: unknown }>("sources/kinds", {});
		expect(kinds.oauth).toEqual({
			profiles: { "oauth2-client": ["generic"], "oauth2-code": ["generic"] },
			redirectUri: `${server.baseUrl}/_emdash/api/plugins/fluximporter/oauth/callback`,
		});
	});

	it("signs in from start to callback and completion, keeping every token out of answers", async () => {
		await client.plugin("credentials/set", {
			name: "crm-login",
			kind: "oauth2-code",
			profile: "generic",
			authorizeUrl: `${tokenBase}/authorize`,
			tokenUrl: `${tokenBase}/token`,
			clientId: "flux-fixture-client",
			clientSecret: SECRET,
			scope: "read",
		});
		expect(await client.plugin("credentials/list", {})).toEqual([
			expect.objectContaining({ name: "crm-login", kind: "oauth2-code", connected: false }),
		]);

		const start = await client.plugin<{ authorizeUrl: string; state: string; tabSecret: string }>(
			"oauth/start",
			{ credential: "crm-login" },
		);
		const authorize = new URL(start.authorizeUrl);
		expect(authorize.origin + authorize.pathname).toBe(`${tokenBase}/authorize`);
		expect(authorize.searchParams.get("state")).toBe(start.state);
		expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
		expect(authorize.searchParams.get("redirect_uri")).toBe(
			`${server.baseUrl}/_emdash/api/plugins/fluximporter/oauth/callback`,
		);

		// The provider sends the browser back: a public GET, without the admin's token.
		const callback = await fetch(
			`${server.baseUrl}/_emdash/api/plugins/fluximporter/oauth/callback?code=${CODE}&state=${start.state}`,
			{ redirect: "manual" },
		);
		expect(callback.status).toBe(303);
		expect(callback.headers.get("location")).toBe(
			`/_emdash/admin/plugins/fluximporter/imports?tab=sources&oauth=complete&state=${start.state}`,
		);
		// The callback only keeps the code: nothing is exchanged before the tab completes.
		expect(tokenRequests).toHaveLength(0);

		expect(
			await client.plugin("oauth/complete", { state: start.state, tabSecret: start.tabSecret }),
		).toEqual({ result: "connected" });
		expect(tokenRequests.map((f) => [f.get("grant_type"), f.get("code")])).toEqual([
			["authorization_code", CODE],
		]);
		expect(tokenRequests[0]?.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43,128}$/);

		const listed = await client.plugin("credentials/list", {});
		expect(listed).toEqual([
			expect.objectContaining({ name: "crm-login", kind: "oauth2-code", connected: true }),
		]);
		for (const secret of [ACCESS, REFRESH, CODE, SECRET, start.tabSecret]) {
			expect(JSON.stringify(listed)).not.toContain(secret);
			expect(storedSettings()).not.toContain(secret);
		}

		// The state was used once: a second completion is refused.
		expect(
			await client.plugin("oauth/complete", { state: start.state, tabSecret: start.tabSecret }),
		).toMatchObject({ result: "expired" });
	});

	it("refuses a callback with a foreign Origin, which reaches the route", async () => {
		const res = await fetch(
			`${server.baseUrl}/_emdash/api/plugins/fluximporter/oauth/callback?code=${CODE}&state=foreign-state`,
			{ redirect: "manual", headers: { origin: "https://attacker.example" } },
		);
		expect(res.status).toBe(403);
		expect(res.headers.get("location")).toBeNull();
		// The same request from the site's own origin reaches the state check.
		const own = await fetch(
			`${server.baseUrl}/_emdash/api/plugins/fluximporter/oauth/callback?code=${CODE}&state=foreign-state`,
			{ redirect: "manual", headers: { origin: server.baseUrl } },
		);
		expect(own.status).toBe(303);
		expect(own.headers.get("location")).toContain("oauth=expired");
	});

	it("sends the token as Bearer from a URL source", async () => {
		feeds.feeds.set("/oauth.csv", { body: productsCsv(3), authorization: `Bearer ${ACCESS}` });
		const source = await client.plugin<SourceRow>("sources/create", {
			name: "OAuth feed",
			url: feeds.url("/oauth.csv"),
			credential: "crm-login",
		});
		const fetched = await client.plugin<{ uploadId: string }>("sources/fetch", { id: source.id });
		expect(fetched.uploadId).toEqual(expect.any(String));
		expect(feeds.log("/oauth.csv").map((r) => [r.status, r.headers.authorization])).toEqual([
			[200, `Bearer ${ACCESS}`],
		]);
		expect(JSON.stringify(await client.plugin("sources/get", { id: source.id }))).not.toContain(
			ACCESS,
		);
	});

	it("gets a client-credentials token for a URL source", async () => {
		await client.plugin("credentials/set", {
			name: "crm-app",
			kind: "oauth2-client",
			profile: "generic",
			tokenUrl: `${tokenBase}/token`,
			clientId: "flux-fixture-client",
			clientSecret: SECRET,
		});
		feeds.feeds.set("/client.csv", {
			body: productsCsv(2),
			authorization: `Bearer ${CLIENT_ACCESS}`,
		});
		const source = await client.plugin<SourceRow>("sources/create", {
			name: "Client feed",
			url: feeds.url("/client.csv"),
			credential: "crm-app",
		});
		await client.plugin("sources/fetch", { id: source.id });
		expect(feeds.log("/client.csv").map((r) => r.headers.authorization)).toEqual([
			`Bearer ${CLIENT_ACCESS}`,
		]);
		expect(storedSettings()).not.toContain(CLIENT_ACCESS);
	});

	it("disconnects a sign-in", async () => {
		// A generic profile has no revoke endpoint (connectors.md §10.5).
		expect(await client.plugin("oauth/disconnect", { credential: "crm-login" })).toEqual({
			disconnected: true,
			revoke: "unavailable",
		});
		expect(await client.plugin("credentials/list", {})).toEqual(
			expect.arrayContaining([expect.objectContaining({ name: "crm-login", connected: false })]),
		);
		const refused = await client
			.plugin("oauth/start", { credential: "no-such-login" })
			.catch((e: unknown) => e);
		expect(refused).toBeInstanceOf(ApiError);
	});

	it("answers 401 on the push route while it stays inactive", async () => {
		const res = await fetch(`${server.baseUrl}/_emdash/api/plugins/fluximporter/push?to=x`, {
			method: "POST",
			body: new Uint8Array([1, 2, 3]),
		});
		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({ error: "unauthorized" });
	});
});
