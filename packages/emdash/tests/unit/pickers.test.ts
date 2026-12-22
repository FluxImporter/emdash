import { PluginRouteError } from "emdash";
import { describe, expect, it } from "vitest";
import { ProviderError, providerRouteError, readPickerInput } from "../../src/index.js";
import { deleteCredential, setCredential } from "../../src/plugin/credentials.js";
import { MemorySettings } from "./fakes.js";

const SECRETS = ["token", "apiKey"] as const;

async function settingsWith(entries: Record<string, string>): Promise<MemorySettings> {
	const settings = new MemorySettings();
	for (const [name, value] of Object.entries(entries)) {
		await setCredential(settings, name, { kind: "secret", value });
	}
	return settings;
}

async function refusal(promise: Promise<unknown>): Promise<{ code: string; status: number }> {
	const error = await promise.then(
		() => {
			throw new Error("expected a refusal");
		},
		(e: unknown) => e as { code: string; status: number; message: string },
	);
	return { code: error.code, status: error.status };
}

describe("readPickerInput", () => {
	it("readPickerInput prefers a typed secret over the stored credential and never returns other secrets", async () => {
		const settings = await settingsWith({
			"shop-token": "pat-stored",
			"shop-api-key": "key-stored",
			"other-secret": "never",
		});
		const input = {
			config: { base: "appAAAAAAAAAAAAAA" },
			credentials: { token: "shop-token", apiKey: "shop-api-key", password: "other-secret" },
			secrets: { token: "pat-typed", passphrase: "typed-but-unknown" },
		};
		expect(await readPickerInput({ input, settings }, SECRETS)).toEqual({
			config: { base: "appAAAAAAAAAAAAAA" },
			secrets: { token: "pat-typed", apiKey: "key-stored" },
		});
	});

	it("reads a stored credential when nothing is typed, and an empty body as no input", async () => {
		const settings = await settingsWith({ "shop-token": "pat-stored" });
		expect(
			await readPickerInput(
				{
					input: { config: {}, credentials: { token: "shop-token" }, secrets: { token: "" } },
					settings,
				},
				SECRETS,
			),
		).toEqual({ config: {}, secrets: { token: "pat-stored" } });
		expect(await readPickerInput({ input: {}, settings }, SECRETS)).toEqual({
			config: {},
			secrets: {},
		});
	});

	it("readPickerInput answers CREDENTIAL_MISSING for a deleted credential", async () => {
		const settings = await settingsWith({ "shop-token": "pat-stored" });
		await deleteCredential(settings, "shop-token");
		const input = { config: {}, credentials: { token: "shop-token" } };
		expect(await refusal(readPickerInput({ input, settings }, SECRETS))).toEqual({
			code: "CREDENTIAL_MISSING",
			status: 400,
		});
		// A typed value wins, so the deleted credential isn't looked up.
		expect(
			await readPickerInput(
				{ input: { ...input, secrets: { token: "pat-typed" } }, settings },
				SECRETS,
			),
		).toEqual({ config: {}, secrets: { token: "pat-typed" } });
	});

	it.each([
		["a list", []],
		["text", "token"],
		["null", null],
		["a config list", { config: [] }],
		["a config that is text", { config: "x" }],
		["credentials as a list", { credentials: ["shop-token"] }],
		["a credential name that isn't one", { credentials: { token: "Shop Token" } }],
		["a credential name that isn't text", { credentials: { token: 1 } }],
		["secrets as text", { secrets: "pat" }],
		["a secret that isn't text", { secrets: { token: 42 } }],
		["an unknown key", { config: {}, extra: true }],
		["a typed secret with a control character", { secrets: { token: "pat\u0000x" } }],
		["a typed secret past 16,384 characters", { secrets: { token: "x".repeat(16_385) } }],
	])("refuses %s with 400 BAD_REQUEST", async (_what, input) => {
		const settings = new MemorySettings();
		expect(await refusal(readPickerInput({ input, settings }, SECRETS))).toEqual({
			code: "BAD_REQUEST",
			status: 400,
		});
	});
});

describe("providerRouteError", () => {
	const answer = (e: unknown) => {
		const r = providerRouteError(e);
		expect(r).toBeInstanceOf(PluginRouteError);
		return { code: r.code, message: r.message, status: r.status };
	};

	it("answers a problem the admin can fix in the form with 400, keeping the code and message", () => {
		for (const code of ["BAD_CONFIG", "AUTH_FAILED", "NOT_FOUND"]) {
			expect(answer(new ProviderError(code, `${code} message`))).toEqual({
				code,
				message: `${code} message`,
				status: 400,
			});
		}
	});

	it("answers any other provider failure with 503, whatever status it names", () => {
		expect(answer(new ProviderError("RATE_LIMITED", "Wait a minute"))).toEqual({
			code: "RATE_LIMITED",
			message: "Wait a minute",
			status: 503,
		});
		expect(answer(new ProviderError("CONNECT_FAILED", "No answer", 500)).status).toBe(503);
		expect(answer(new ProviderError("RATE_LIMITED", "Wait", 429)).status).toBe(503);
		// A fixable problem is 400 whatever status it names.
		expect(answer(new ProviderError("AUTH_FAILED", "Refused", 404)).status).toBe(400);
		expect(answer(new ProviderError("CREDENTIAL_MISSING", "Gone", 409)).status).toBe(400);
		expect(answer(new ProviderError("BAD_REQUEST", "Bad input")).status).toBe(400);
	});

	it("never answers 401, 403, 502 or 504", () => {
		expect(answer(new ProviderError("AUTH_FAILED", "Refused", 401)).status).toBe(400);
		expect(answer(new ProviderError("AUTH_FAILED", "Refused", 403)).status).toBe(400);
		expect(answer(new ProviderError("CONNECT_FAILED", "Bad gateway", 502)).status).toBe(503);
		expect(answer(new ProviderError("TIMEOUT", "Too slow", 504)).status).toBe(503);
		expect(answer(new ProviderError("CONNECT_FAILED", "Odd", 200)).status).toBe(503);
	});

	it("answers only 400 or 503 for every status a ProviderError can carry", () => {
		const codes = [
			"BAD_CONFIG",
			"AUTH_FAILED",
			"NOT_FOUND",
			"RATE_LIMITED",
			"TIMEOUT",
			"CONNECT_FAILED",
		];
		const statuses = [undefined, ...Array.from({ length: 600 }, (_, i) => i)];
		for (const code of codes) {
			for (const status of statuses) {
				const r = providerRouteError(new ProviderError(code, "m", status));
				expect([400, 503], `${code} ${status}`).toContain(r.status);
			}
		}
	});

	it("reads a ProviderError from another copy of the core by its name and code", () => {
		const foreign = Object.assign(new Error("Refused"), {
			name: "ProviderError",
			code: "AUTH_FAILED",
		});
		expect(answer(foreign)).toEqual({ code: "AUTH_FAILED", message: "Refused", status: 400 });
	});

	it("passes a route error through as 400 or 503, and hides any other error's message", () => {
		const bad = new PluginRouteError("BAD_REQUEST", "Bad body", 400);
		expect(providerRouteError(bad)).toBe(bad);
		for (const [status, expected] of [
			[409, 400],
			[404, 400],
			[401, 400],
			[429, 503],
			[500, 503],
			[502, 503],
		] as const) {
			const r = answer(new PluginRouteError("SOME_CODE", "Its message", status));
			expect(r).toEqual({ code: "SOME_CODE", message: "Its message", status: expected });
		}
		const r = answer(new Error("token=pat123 leaked"));
		expect(r).toEqual({ code: "PROVIDER_FAILED", message: "The connector failed", status: 503 });
	});
});
