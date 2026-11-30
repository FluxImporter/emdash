import { describe, expect, it } from "vitest";
import {
	CREDENTIALS_SETTING,
	deleteCredential,
	getCredential,
	listCredentials,
	SECRET_VALUE,
	setCredential,
} from "../../src/plugin/credentials.js";
import { ServiceError } from "../../src/plugin/service.js";
import { MemorySettings } from "./fakes.js";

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
