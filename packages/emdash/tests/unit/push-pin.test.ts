import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { providerPinChanged } from "../../src/admin/home/pinned/pinned.js";
import { type PushPin, pushPinOf, pushUnpinnedKeys } from "../../src/plugin/push-pin.js";
import { sourcePinOf } from "../../src/plugin/schedules.js";
import type {
	ProviderForm,
	ProviderFormField,
	PushReceiver,
	PushSecretRef,
} from "../../src/sources/provider.js";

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
// Their kinds' forms, as Pro's (`emdash-pro/src/forms.ts`): WooCommerce's `store` is optional there.
const field = (name: string, type: ProviderFormField["type"], required = false) => ({
	name,
	label: name,
	type,
	...(required ? { required } : {}),
});
const wooForm: ProviderForm = {
	label: "WooCommerce",
	fields: [
		field("store", "text"),
		field("consumerKey", "text"),
		field("consumerSecret", "secret"),
		field("keyInQuery", "boolean"),
		field("resource", "choice"),
		field("status", "text"),
		field("variations", "boolean"),
		field("hookNote", "secret-textarea"),
		field("push", "boolean"),
	],
};
const shopifyForm: ProviderForm = {
	label: "Shopify",
	fields: [
		field("shop", "text", true),
		field("auth", "choice"),
		field("token", "secret"),
		field("credential", "credential"),
		field("resource", "choice"),
		field("status", "text"),
		field("inventory", "boolean"),
		field("push", "boolean"),
		field("webhookSecret", "secret"),
	],
};
const receivers = {
	woocommerce: pushPinOf("woocommerce", woo, wooForm),
	shopify: pushPinOf("shopify", shopify, shopifyForm),
};

const provider = (kind: string, config: Record<string, unknown>) => ({ kind, config });

describe("push outside the source pin (connectors.md §11.6)", () => {
	it("names the toggle, the receiver's push-only fields and its own secret field", () => {
		expect(pushUnpinnedKeys(receivers.woocommerce)).toEqual(["push"]);
		expect(pushUnpinnedKeys(receivers.shopify)).toEqual(["push", "webhookSecret"]);
		const noted = pushPinOf("woocommerce", { ...woo, pushOnlyFields: ["hookNote"] }, wooForm);
		expect(pushUnpinnedKeys(noted)).toEqual(["push", "hookNote"]);
		const throwing: PushReceiver = {
			...base,
			secretOf: () => {
				throw new Error("no");
			},
		};
		expect(pushUnpinnedKeys(pushPinOf("woocommerce", throwing, wooForm), { push: true })).toEqual([
			"push",
		]);
	});

	it("refuses a receiver whose excluded keys leave its form's bounds (review I1)", () => {
		const refuse = (receiver: PushReceiver, form: ProviderForm | undefined, message: RegExp) =>
			expect(() => pushPinOf("woocommerce", receiver, form)).toThrow(message);
		refuse(woo, undefined, /toggleField "push" isn't a boolean field of its form/);
		refuse({ ...woo, toggleField: "hookNote" }, wooForm, /isn't a boolean field/);
		refuse({ ...woo, pushOnlyFields: "hook" as never }, wooForm, /pushOnlyFields isn't a list/);
		refuse({ ...woo, pushOnlyFields: 1 as never }, wooForm, /pushOnlyFields isn't a list/);
		refuse(
			{ ...woo, pushOnlyFields: [1 as never] },
			wooForm,
			/names 1, which isn't an optional secret/,
		);
		// Optional, but not secret fields: each says what is fetched (re-review I1).
		for (const name of ["store", "resource", "status", "consumerKey", "variations", "push"]) {
			refuse(
				{ ...woo, pushOnlyFields: [name] },
				wooForm,
				new RegExp(`names "${name}", which isn't an optional secret or secret-textarea field`),
			);
		}
		refuse({ ...woo, pushOnlyFields: ["nope"] }, wooForm, /names "nope"/);
		const shop = (fields: string[]) => () =>
			pushPinOf("shopify", { ...shopify, pushOnlyFields: fields }, shopifyForm);
		expect(shop(["credential"])).toThrow(/names "credential"/);
		expect(shop(["credentials"])).toThrow(/names "credentials"/);
		const withMap: ProviderForm = {
			...shopifyForm,
			fields: [...(shopifyForm.fields ?? []), field("credentials", "text")],
		};
		expect(() =>
			pushPinOf("shopify", { ...shopify, pushOnlyFields: ["credentials"] }, withMap),
		).toThrow(/names "credentials"/);
	});

	it("ignores a secret answer outside the form's optional secret fields: a declared store or token still moves the pin", async () => {
		const naming = (field: string): PushPin =>
			pushPinOf(
				"shopify",
				{ ...shopify, secretOf: () => ({ from: "secret", field }) },
				shopifyForm,
			);
		for (const name of [
			"shop",
			"auth",
			"resource",
			"status",
			"inventory",
			"credentials",
			"credential",
			"nope",
		]) {
			expect(pushUnpinnedKeys(naming(name), { push: true })).toEqual(["push"]);
		}
		const pins = { shopify: naming("shop") };
		const at = (shop: string) =>
			sourcePinOf(provider("shopify", { shop, push: true, credentials: { token: "t" } }), pins);
		expect(await at("b")).not.toBe(await at("a"));
		const credentials = { shopify: naming("credentials") };
		const keyed = (token: string) =>
			sourcePinOf(provider("shopify", { shop: "a", credentials: { token } }), credentials);
		expect(await keyed("t2")).not.toBe(await keyed("t1"));
		// `token` is an optional secret field of the form, but `credentials` is never left out whole.
		const required: ProviderForm = {
			...shopifyForm,
			fields: (shopifyForm.fields ?? []).map((f) =>
				f.name === "webhookSecret" ? { ...f, required: true } : f,
			),
		};
		expect(pushUnpinnedKeys(pushPinOf("shopify", shopify, required), { push: true })).toEqual([
			"push",
		]);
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

	it("store, resource and auth still move the pin on Pro's forms, push on or off (re-review I1)", async () => {
		const woos = { store: "https://a", resource: "products", status: "publish", push: true };
		const base = await sourcePinOf(provider("woocommerce", woos), receivers);
		for (const change of [{ store: "https://b" }, { resource: "orders" }, { status: "draft" }]) {
			expect(
				await sourcePinOf(provider("woocommerce", { ...woos, ...change }), receivers),
			).not.toBe(base);
		}
		const shop = { shop: "s", auth: "token", resource: "products", push: true };
		const shopPin = await sourcePinOf(provider("shopify", shop), receivers);
		for (const change of [{ auth: "client-credentials" }, { resource: "collections" }]) {
			expect(await sourcePinOf(provider("shopify", { ...shop, ...change }), receivers)).not.toBe(
				shopPin,
			);
		}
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
		const unpinned = pushUnpinnedKeys(receivers.shopify);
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
