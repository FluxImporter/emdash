import { describe, expect, it } from "vitest";
import {
	CREDENTIALS_SETTING,
	deleteCredential,
	getCredential,
	listCredentials,
	oauthIdentity,
	SECRET_VALUE,
	setCredential,
} from "../../src/plugin/credentials.js";
import { ServiceError } from "../../src/plugin/service.js";
import { MemorySettings } from "./fakes.js";
import {
	CLIENT_CREDENTIAL,
	CODE_CREDENTIAL,
	fixtureTokens,
	GOOGLE_CREDENTIAL,
	SHOPIFY_CREDENTIAL,
	saveOAuth,
	tokensOf,
} from "./oauth-fakes.js";

const BEARER = { kind: "header" as const, header: "Authorization", value: "Bearer s3cret-token" };
const API_KEY = { kind: "header" as const, header: "X-Api-Key", value: "k-123" };

const stored = (settings: MemorySettings) =>
	JSON.parse(settings.values.get(CREDENTIALS_SETTING)?.value as string) as unknown;

describe("credentials", () => {
	it("stores credentials as one JSON setting and returns names and headers only", async () => {
		const settings = new MemorySettings();
		expect(await setCredential(settings, "supplier", BEARER)).toEqual({
			name: "supplier",
			kind: "header",
			header: "Authorization",
		});
		expect(await setCredential(settings, "partner-api", API_KEY)).toEqual({
			name: "partner-api",
			kind: "header",
			header: "X-Api-Key",
		});
		expect(await listCredentials(settings)).toEqual([
			{ name: "partner-api", kind: "header", header: "X-Api-Key" },
			{ name: "supplier", kind: "header", header: "Authorization" },
		]);
		expect(JSON.stringify(await listCredentials(settings))).not.toContain("s3cret");
		expect(stored(settings)).toEqual({ supplier: BEARER, "partner-api": API_KEY });
	});

	it("replaces a credential with the same name", async () => {
		const settings = new MemorySettings();
		await setCredential(settings, "supplier", BEARER);
		await setCredential(settings, "supplier", API_KEY);
		expect(await getCredential(settings, "supplier")).toEqual(API_KEY);
		expect(await listCredentials(settings)).toEqual([
			{ name: "supplier", kind: "header", header: "X-Api-Key" },
		]);
	});

	it("deletes a credential, and answers NOT_FOUND for an unknown one", async () => {
		const settings = new MemorySettings();
		await setCredential(settings, "supplier", BEARER);
		expect(await deleteCredential(settings, "supplier")).toEqual({ deleted: true });
		expect(await getCredential(settings, "supplier")).toBeNull();
		await expect(deleteCredential(settings, "supplier")).rejects.toEqual(
			new ServiceError("NOT_FOUND", 'Credential "supplier" not found', 404),
		);
	});

	it("reads no credentials before the first one is set", async () => {
		const settings = new MemorySettings();
		expect(await listCredentials(settings)).toEqual([]);
		expect(await getCredential(settings, "x")).toBeNull();
	});

	it("reads a value that is not the credentials JSON as none, and replaces it on the next set", async () => {
		const settings = new MemorySettings();
		for (const value of ["not json", "[1,2]", '"text"', '{"a": {"header": 1}}']) {
			settings.put(CREDENTIALS_SETTING, value);
			expect(await listCredentials(settings)).toEqual([]);
		}
		await setCredential(settings, "supplier", BEARER);
		expect(stored(settings)).toEqual({ supplier: BEARER });
	});

	it("reads a stored entry that breaks the header rules as missing", async () => {
		const settings = new MemorySettings();
		settings.put(
			CREDENTIALS_SETTING,
			JSON.stringify({
				supplier: BEARER,
				"bad-value": { header: "Authorization", value: "Bearer s3cret\r\nX-Evil: 1" },
				"bad-header": { header: "Bad Header", value: "s3cret" },
				"forbidden-header": { header: "Cookie", value: "s3cret" },
				"empty-value": { header: "X-Api-Key", value: "" },
				"Bad Name": { header: "X-Api-Key", value: "s3cret" },
			}),
		);
		expect(await listCredentials(settings)).toEqual([
			{ name: "supplier", kind: "header", header: "Authorization" },
		]);
		for (const name of ["bad-value", "bad-header", "forbidden-header", "empty-value", "Bad Name"]) {
			expect(await getCredential(settings, name)).toBeNull();
		}
		expect(await getCredential(settings, "supplier")).toEqual(BEARER);
	});

	it("retries when another writer changes the setting between read and write", async () => {
		const settings = new MemorySettings();
		await setCredential(settings, "first", BEARER);
		let concurrent = true;
		settings.beforeWrite = () => {
			if (!concurrent) return;
			concurrent = false;
			const current = JSON.parse(settings.values.get(CREDENTIALS_SETTING)!.value as string);
			settings.put(CREDENTIALS_SETTING, JSON.stringify({ ...current, other: API_KEY }));
		};
		await setCredential(settings, "second", API_KEY);
		expect(Object.keys(stored(settings) as object).sort()).toEqual(["first", "other", "second"]);
	});

	it("gives up with CONFLICT after five lost races", async () => {
		const settings = new MemorySettings();
		settings.beforeWrite = () => settings.put(CREDENTIALS_SETTING, "{}");
		await expect(setCredential(settings, "x", BEARER)).rejects.toEqual(
			new ServiceError("CONFLICT", "The credentials changed during the update; try again", 409),
		);
	});

	it("reports a missing encryption key as CREDENTIALS_UNAVAILABLE without the value", async () => {
		const settings = new MemorySettings();
		settings.beforeWrite = () => {
			throw Object.assign(new Error("Plugin secret settings require EMDASH_ENCRYPTION_KEY"), {
				code: "PLUGIN_SETTING_ENCRYPTION_KEY_MISSING",
			});
		};
		const error = await setCredential(settings, "supplier", BEARER).catch((e: unknown) => e);
		expect(error).toEqual(
			new ServiceError(
				"CREDENTIALS_UNAVAILABLE",
				"Credentials are unavailable: Plugin secret settings require EMDASH_ENCRYPTION_KEY",
				500,
			),
		);
		expect(JSON.stringify(error)).not.toContain("s3cret");
		expect((error as Error).message).not.toContain("s3cret");
	});

	it("passes other errors through", async () => {
		const settings = new MemorySettings();
		settings.beforeWrite = () => {
			throw new Error("disk full");
		};
		await expect(setCredential(settings, "supplier", BEARER)).rejects.toThrow("disk full");
	});

	const PEM =
		"-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\r\nAAAA\tBBBB\n-----END OPENSSH PRIVATE KEY-----\n";

	it("stores a PEM key as a secret", async () => {
		const settings = new MemorySettings();
		expect(await setCredential(settings, "sftp-key", { kind: "secret", value: PEM })).toEqual({
			name: "sftp-key",
			kind: "secret",
		});
		expect(await getCredential(settings, "sftp-key")).toEqual({ kind: "secret", value: PEM });
	});

	it("reads an entry saved before kinds as a header", async () => {
		const legacy = new MemorySettings();
		legacy.put(
			CREDENTIALS_SETTING,
			JSON.stringify({ api: { header: "Authorization", value: "Bearer x" } }),
		);
		expect(await getCredential(legacy, "api")).toEqual({
			kind: "header",
			header: "Authorization",
			value: "Bearer x",
		});
	});

	it("refuses a secret over 16,384 characters or with NUL", () => {
		expect(SECRET_VALUE.test("a".repeat(16_384))).toBe(true);
		expect(SECRET_VALUE.test("a".repeat(16_385))).toBe(false);
		expect(SECRET_VALUE.test("a\u0000b")).toBe(false);
		expect(SECRET_VALUE.test("")).toBe(false);
		expect(SECRET_VALUE.test(PEM)).toBe(true);
	});

	it("reads a stored secret that breaks the rules as missing", async () => {
		const settings = new MemorySettings();
		settings.put(
			CREDENTIALS_SETTING,
			JSON.stringify({ bad: { kind: "secret", value: "a\u0000b" } }),
		);
		expect(await getCredential(settings, "bad")).toBeNull();
	});

	it("lists kinds and never values", async () => {
		const s = new MemorySettings();
		await setCredential(s, "sftp-key", { kind: "secret", value: PEM });
		await setCredential(s, "api", BEARER);
		const list = await listCredentials(s);
		expect(list).toEqual([
			{ name: "api", kind: "header", header: "Authorization" },
			{ name: "sftp-key", kind: "secret" },
		]);
		expect(JSON.stringify(list)).not.toContain("PRIVATE");
	});
});

describe("OAuth credentials (connectors.md §10.2)", () => {
	it("lists an oauth2-code credential without secrets", async () => {
		const settings = new MemorySettings();
		await saveOAuth(settings, "api", CODE_CREDENTIAL);
		await saveOAuth(settings, "api2", CODE_CREDENTIAL, fixtureTokens());
		await saveOAuth(settings, "client", CLIENT_CREDENTIAL, fixtureTokens());
		const list = await listCredentials(settings);
		expect(list).toContainEqual(
			expect.objectContaining({
				name: "api",
				kind: "oauth2-code",
				profile: "generic",
				connected: false,
			}),
		);
		expect(list).toContainEqual({
			name: "api2",
			kind: "oauth2-code",
			profile: "generic",
			connected: true,
			connectedAt: fixtureTokens().connectedAt,
			expiresAt: fixtureTokens().expiresAt,
			scope: "catalog.read",
		});
		expect(list).toContainEqual({ name: "client", kind: "oauth2-client", profile: "generic" });
		expect(JSON.stringify(list)).not.toMatch(
			/fixture-client-secret|fixture-access|fixture-refresh|not-real/,
		);
	});

	it("drops tokens when tokenUrl, clientId, scope, shop or profile changes, and keeps them for a new clientSecret", async () => {
		const settings = new MemorySettings();
		for (const [name, change] of [
			["a", { clientId: "other" }],
			["b", { tokenUrl: "https://auth.example.com/other" }],
			["c", { scope: "catalog.write" }],
			["d", { authorizeUrl: "https://auth.example.com/other" }],
		] as const) {
			await saveOAuth(settings, name, CODE_CREDENTIAL, fixtureTokens());
			await setCredential(settings, name, { ...CODE_CREDENTIAL, ...change });
			expect(await tokensOf(settings, name), name).toBeUndefined();
		}
		await saveOAuth(settings, "store", SHOPIFY_CREDENTIAL, fixtureTokens());
		await setCredential(settings, "store", { ...SHOPIFY_CREDENTIAL, shop: "other.myshopify.com" });
		expect(await tokensOf(settings, "store")).toBeUndefined();
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL, fixtureTokens());
		await setCredential(settings, "sheets", { ...CODE_CREDENTIAL });
		expect(await tokensOf(settings, "sheets")).toBeUndefined();

		await saveOAuth(settings, "api2", CODE_CREDENTIAL, fixtureTokens());
		await setCredential(settings, "api2", {
			...CODE_CREDENTIAL,
			clientSecret: "new-secret-not-real",
		});
		expect((await tokensOf(settings, "api2"))?.accessToken).toBe("fixture-access");
		const stored = await getCredential(settings, "api2");
		expect(stored?.kind === "oauth2-code" && stored.clientSecret).toBe("new-secret-not-real");
	});

	it("keeps the stored client secret when an edit leaves it out", async () => {
		const settings = new MemorySettings();
		await saveOAuth(settings, "api", CODE_CREDENTIAL, fixtureTokens());
		const { clientSecret: _s, ...withoutSecret } = CODE_CREDENTIAL;
		await setCredential(settings, "api", withoutSecret);
		const stored = await getCredential(settings, "api");
		expect(stored?.kind === "oauth2-code" && stored.clientSecret).toBe(
			"test-client-secret-not-real",
		);
		expect((await tokensOf(settings, "api"))?.accessToken).toBe("fixture-access");
	});

	it("fixes the scope of google and shopify into the identity, and applies each profile's defaults", async () => {
		const settings = new MemorySettings();
		await saveOAuth(settings, "sheets", GOOGLE_CREDENTIAL);
		await saveOAuth(settings, "pub", {
			kind: "oauth2-code",
			authorizeUrl: "https://auth.example.com/a",
			tokenUrl: "https://auth.example.com/t",
			clientId: "public-client",
		});
		expect(await getCredential(settings, "sheets")).toMatchObject({ clientAuth: "post" });
		expect(await getCredential(settings, "pub")).toMatchObject({
			profile: "generic",
			clientAuth: "none",
		});
		const google = await getCredential(settings, "sheets");
		const withScope = { ...google, scope: "anything" } as typeof google;
		expect(await oauthIdentity(withScope!)).toBe(await oauthIdentity(google!));
	});

	it("refuses fields that break a rule with BAD_CONFIG, quoting no secret", async () => {
		const settings = new MemorySettings();
		const bad: Record<string, unknown>[] = [
			{ ...CODE_CREDENTIAL, tokenUrl: "http://auth.example.com/t" },
			{ ...CODE_CREDENTIAL, authorizeUrl: "http://auth.example.com/a" },
			{ ...CODE_CREDENTIAL, tokenUrl: "https://10.0.0.1/t" },
			{ ...CODE_CREDENTIAL, tokenUrl: "https://localhost/t" },
			{ ...CODE_CREDENTIAL, clientId: "" },
			{ ...SHOPIFY_CREDENTIAL, shop: "evil.example.com" },
			{ ...GOOGLE_CREDENTIAL, clientSecret: undefined },
			{ ...CLIENT_CREDENTIAL, clientSecret: undefined },
			{ ...CLIENT_CREDENTIAL, profile: "google" },
			{ ...CODE_CREDENTIAL, clientAuth: "jwt" },
		];
		for (const input of bad) {
			const error = await setCredential(settings, "x", input as never).catch((e: unknown) => e);
			expect(error, JSON.stringify(input)).toMatchObject({ code: "BAD_CONFIG", status: 400 });
			expect(String((error as Error).message)).not.toContain("not-real");
		}
		expect(await listCredentials(settings)).toEqual([]);
	});

	it("accepts http localhost URLs in development only", async () => {
		const settings = new MemorySettings();
		const local = {
			...CODE_CREDENTIAL,
			authorizeUrl: "http://localhost:9000/a",
			tokenUrl: "http://localhost:9000/t",
		};
		await expect(setCredential(settings, "x", local)).rejects.toMatchObject({ code: "BAD_CONFIG" });
		await expect(
			setCredential(settings, "x", local, { dev: true, allowPrivateNetwork: true }),
		).resolves.toMatchObject({ kind: "oauth2-code" });
	});

	it("reads an older entry kind it doesn't know as no credential", async () => {
		const settings = new MemorySettings();
		settings.put(
			CREDENTIALS_SETTING,
			JSON.stringify({ odd: { kind: "oauth2-code", profile: "generic", clientId: "x" } }),
		);
		expect(await listCredentials(settings)).toEqual([]);
	});
});
