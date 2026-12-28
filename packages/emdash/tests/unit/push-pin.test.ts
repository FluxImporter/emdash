import { describe, expect, it } from "vitest";
import { pushUnpinnedKeys } from "../../src/plugin/push-pin.js";
import { sourcePinOf } from "../../src/plugin/schedules.js";
import type { PushReceiver, PushSecretRef } from "../../src/sources/provider.js";

// Pro's two receivers, as far as the pin reads them: the toggle and where the secret lives.
const base = {
	toggleField: "push",
	maxBytes: 1,
	deliveryId: () => null,
	verify: async () => "invalid" as const,
	hints: () => [],
};
const woo: PushReceiver = { ...base, secretOf: () => ({ from: "generated" }) };
const shopify: PushReceiver = {
	...base,
	secretOf: (config): PushSecretRef | null =>
		(Object.hasOwn(config, "auth") ? config.auth : "token") === "token"
			? { from: "secret", field: "webhookSecret" }
			: { from: "credential", field: "credential", key: "clientSecret" },
};
const receivers = { woocommerce: woo, shopify };

const provider = (kind: string, config: Record<string, unknown>) => ({ kind, config });

describe("push outside the source pin (connectors.md §11.6)", () => {
	it("names the toggle, the receiver's push-only fields and its own secret field", () => {
		expect(pushUnpinnedKeys(woo)).toEqual(["push"]);
		expect(pushUnpinnedKeys(shopify)).toEqual(["push", "webhookSecret"]);
		expect(pushUnpinnedKeys({ ...woo, pushOnlyFields: ["hookNote"] })).toEqual([
			"push",
			"hookNote",
		]);
		const throwing: PushReceiver = {
			...base,
			secretOf: () => {
				throw new Error("no");
			},
		};
		expect(pushUnpinnedKeys(throwing, { push: true })).toEqual(["push"]);
	});

	it("turning push on or off, or setting its secret, keeps the pin", async () => {
		const off = await sourcePinOf(provider("woocommerce", { store: "https://a" }), receivers);
		const on = await sourcePinOf(
			provider("woocommerce", { store: "https://a", push: true }),
			receivers,
		);
		expect(on).toBe(off);
		const token = { store: "s", auth: "token", credential: "t" };
		const shopifyOff = await sourcePinOf(provider("shopify", token), receivers);
		const shopifyOn = await sourcePinOf(
			provider("shopify", { ...token, push: true, webhookSecret: "shopify-api-secret" }),
			receivers,
		);
		const rotated = await sourcePinOf(
			provider("shopify", { ...token, push: true, webhookSecret: "shopify-api-secret-2" }),
			receivers,
		);
		expect(shopifyOn).toBe(shopifyOff);
		expect(rotated).toBe(shopifyOff);
	});

	it("every other config change still moves the pin, and a kind without a receiver keeps every key", async () => {
		const a = await sourcePinOf(provider("woocommerce", { store: "https://a" }), receivers);
		const b = await sourcePinOf(
			provider("woocommerce", { store: "https://b", push: true }),
			receivers,
		);
		expect(b).not.toBe(a);
		const plain = await sourcePinOf(provider("wordpress", { site: "x" }), receivers);
		const plainPush = await sourcePinOf(
			provider("wordpress", { site: "x", push: true }),
			receivers,
		);
		expect(plainPush).not.toBe(plain);
	});
});
