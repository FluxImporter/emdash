import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { providerPinChanged } from "../../src/admin/home/pinned/pinned.js";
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
		// The secret field is a name in the `credentials` map, as the core resolves it (§11.7).
		const token = { shop: "s", auth: "token", credentials: { token: "shop-token" } };
		const shopifyOff = await sourcePinOf(provider("shopify", token), receivers);
		const withSecret = (name: string) =>
			provider("shopify", {
				...token,
				push: true,
				credentials: { token: "shop-token", webhookSecret: name },
			});
		expect(await sourcePinOf(withSecret("shop-hook"), receivers)).toBe(shopifyOff);
		expect(await sourcePinOf(withSecret("shop-hook-2"), receivers)).toBe(shopifyOff);
		// The token that fetches still pins.
		const otherToken = provider("shopify", { ...token, credentials: { token: "other" } });
		expect(await sourcePinOf(otherToken, receivers)).not.toBe(shopifyOff);
		// With nothing push owns in it, the pin is the one older cores stored.
		expect(await sourcePinOf(provider("shopify", token), receivers)).toBe(
			await sourcePinOf(provider("shopify", token)),
		);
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

	it("the admin leaves out the same keys, from the config and its credentials map", () => {
		const unpinned = pushUnpinnedKeys(shopify);
		const row = { config: { shop: "s", auth: "token", credentials: { token: "t" } } };
		const on = { ...row.config, push: true, credentials: { token: "t", webhookSecret: "hook" } };
		expect(providerPinChanged(row, on, unpinned)).toBe(false);
		expect(providerPinChanged(row, on)).toBe(true);
		expect(providerPinChanged(row, { ...on, shop: "other" }, unpinned)).toBe(true);
	});

	// The shared cases (docs/shared/fixtures/push/pin-cases.json), which WordPress replays too.
	const cases = JSON.parse(
		readFileSync(
			new URL("../../../../docs/shared/fixtures/push/pin-cases.json", import.meta.url),
			"utf8",
		),
	) as {
		cases: {
			name: string;
			kind: string;
			before: Record<string, unknown>;
			after: Record<string, unknown>;
			samePin: boolean;
		}[];
	};
	it.each(cases.cases.map((c) => [c.name, c] as const))("pin case %s", async (_name, c) => {
		const before = await sourcePinOf(provider(c.kind, c.before), receivers);
		const after = await sourcePinOf(provider(c.kind, c.after), receivers);
		expect(after === before).toBe(c.samePin);
		const unpinned = pushUnpinnedKeys(receivers[c.kind as keyof typeof receivers]);
		expect(providerPinChanged({ config: c.before }, c.after, unpinned)).toBe(!c.samePin);
	});
});
