import type { PluginRoute } from "emdash";
import { pluginResponse } from "emdash";

/**
 * The webhook push route (Wave 5 design appendix §10.4), registered in the 5A core release with
 * its final declaration so each site is asked to consent to the new public route once. Until
 * train 5D gives it a handler, it answers `401 {"error":"unauthorized"}` to everything, the body
 * 5D keeps for an unknown target and a bad signature. It reads nothing and writes nothing.
 */

/** The headers a push delivery may carry to the handler; fixed from 5A on. */
export const PUSH_HEADERS: readonly string[] = Object.freeze([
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

/** EmDash's largest request body: 8 MiB. */
export const PUSH_MAX_BYTES = 8_388_608;

export const pushRoute: PluginRoute = {
	public: true,
	methods: ["POST"],
	request: { body: "bytes", maxBytes: PUSH_MAX_BYTES, headers: [...PUSH_HEADERS] },
	response: "raw",
	handler: async () =>
		pluginResponse({
			status: 401,
			headers: { "content-type": "application/json; charset=utf-8" },
			body: { kind: "text", value: JSON.stringify({ error: "unauthorized" }) },
		}),
};
