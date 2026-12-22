import { describe, expect, it } from "vitest";
import { readPickerInput } from "../../src/index.js";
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
			status: 409,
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
