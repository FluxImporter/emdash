import type { RouteContext } from "emdash";
import { describe, expect, it } from "vitest";
import { PUSH_HEADERS, PUSH_MAX_BYTES } from "../../src/index.js";
import { createPlugin } from "../../src/plugin/definition.js";
import { pushRoute } from "../../src/plugin/push-route.js";

const post = async (path: string, body: Uint8Array, headers: Record<string, string> = {}) => {
	const plugin = createPlugin();
	const request = new Request(`https://site.test/_emdash/api/plugins/fluximporter/${path}`, {
		method: "POST",
		body: body as Uint8Array<ArrayBuffer>,
		headers,
	});
	const answer = (await plugin.routes.push!.handler({
		request,
		input: body,
	} as unknown as RouteContext<unknown>)) as {
		status: number;
		headers: [string, string][];
		body: { kind: string; value: string } | null;
	};
	return answer;
};

describe("the push route (design appendix §10.4)", () => {
	it("the push route is declared with its final options and answers 401", async () => {
		const plugin = createPlugin();
		expect(plugin.routes.push).toMatchObject({
			public: true,
			methods: ["POST"],
			request: { body: "bytes", maxBytes: 8_388_608, headers: [...PUSH_HEADERS] },
			response: "raw",
		});
		expect(plugin.routes.push).not.toHaveProperty("permission");
		const res = await post("push?to=x", new Uint8Array());
		expect(res.status).toBe(401);
		expect(res.body).toEqual({ kind: "text", value: '{"error":"unauthorized"}' });
		expect(res.headers).toContainEqual(["content-type", "application/json; charset=utf-8"]);
	});

	it("answers 401 to a signed-looking delivery too, reading nothing", async () => {
		const res = await post("push?to=S1", new TextEncoder().encode('{"id":1}'), {
			"x-shopify-hmac-sha256": "AAAA",
			"x-shopify-topic": "products/update",
		});
		expect(res.status).toBe(401);
	});

	it("fixes the declared headers and the limit", () => {
		expect(PUSH_MAX_BYTES).toBe(8_388_608);
		expect(PUSH_HEADERS).toEqual([
			"content-type",
			"content-length",
			"x-shopify-hmac-sha256",
			"x-shopify-topic",
			"x-shopify-shop-domain",
			"x-shopify-webhook-id",
			"x-shopify-event-id",
			"x-shopify-triggered-at",
			"x-shopify-api-version",
			"x-wc-webhook-signature",
			"x-wc-webhook-topic",
			"x-wc-webhook-resource",
			"x-wc-webhook-event",
			"x-wc-webhook-id",
			"x-wc-webhook-delivery-id",
			"x-wc-webhook-source",
		]);
		expect(Object.isFrozen(PUSH_HEADERS)).toBe(true);
		expect(pushRoute.request).toMatchObject({ maxBytes: PUSH_MAX_BYTES });
	});

	it("the OAuth callback is declared public, GET only, with no body, reading only Origin", () => {
		const plugin = createPlugin();
		expect(plugin.routes["oauth/callback"]).toMatchObject({
			public: true,
			methods: ["GET"],
			request: { body: "none", headers: ["origin"] },
			response: "raw",
		});
		for (const name of ["oauth/start", "oauth/complete", "oauth/disconnect"]) {
			expect(plugin.routes[name]).toMatchObject({
				permission: "import:execute",
				methods: ["POST"],
			});
			expect(plugin.routes[name]?.public).toBeFalsy();
		}
	});
});
