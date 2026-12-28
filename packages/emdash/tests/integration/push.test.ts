import { createHmac } from "node:crypto";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SavedSource, SourceRow } from "../../src/plugin/sources.js";
import { Client, devBypass } from "./client.js";
import { type DevServer, startServer, stopServer } from "./server.js";

/**
 * Push on Node (connectors.md §11), with a fake receiver in place of Pro's
 * (`fixtures/push-extension`): a source with push on gets its push URL and a secret shown once,
 * a signed delivery is taken into the inbox, a bad signature and an unknown target answer the
 * same 401, the next fetch reads the hints and the one after drains them, and Rotate keeps the
 * old secret until it is revoked.
 */

const EXTENSION = resolve(import.meta.dirname, "fixtures/push-extension/index.ts");
// The ports this suite may use (9477-9480).
const PORT = 9477;

let server: DevServer;
let client: Client;

beforeAll(async () => {
	server = await startServer(PORT, undefined, undefined, false, undefined, {
		FLUX_DEV_OAUTH_PROTOCOL: EXTENSION,
		EMDASH_SITE_URL: `http://127.0.0.1:${PORT}`,
	});
	client = new Client(server.baseUrl, await devBypass(server.baseUrl));
});

afterAll(async () => {
	if (server) {
		await stopServer(server);
		await rm(server.dir, { recursive: true, force: true });
	}
});

const sign = (body: string, secret: string) =>
	createHmac("sha256", secret).update(body).digest("base64");

/** A delivery to the push route, as the store sends it: public, no admin token. */
async function deliver(pushId: string, body: string, signature: string, deliveryId: string) {
	const res = await fetch(`${server.baseUrl}/_emdash/api/plugins/fluximporter/push?to=${pushId}`, {
		method: "POST",
		body,
		headers: {
			"content-type": "application/json",
			"x-wc-webhook-topic": "product.updated",
			"x-wc-webhook-signature": signature,
			"x-wc-webhook-delivery-id": deliveryId,
		},
	});
	return { status: res.status, type: res.headers.get("content-type"), body: await res.text() };
}

describe("push on Node", () => {
	it("names the kind's push toggle and the keys push owns", async () => {
		const kinds = await client.plugin<{ kinds: { kind: string; push?: unknown }[] }>(
			"sources/kinds",
			{},
		);
		expect(kinds.kinds).toContainEqual(
			expect.objectContaining({
				kind: "fakepush",
				push: { toggleField: "push", unpinned: ["push"] },
			}),
		);
	});

	it("takes signed deliveries into the inbox, reads them in the next fetch and drains them after", async () => {
		const source = await client.plugin<SavedSource>("sources/create", {
			name: "Pushed shop",
			kind: "fakepush",
			config: { feed: "products", push: true },
		});
		const pushId = source.pushId as string;
		const secret = source.pushSecret as string;
		expect(pushId).toMatch(/^[A-Za-z0-9_-]{22}$/);
		expect(secret).toMatch(/^[0-9a-f]{64}$/);
		// Shown once: never again in a read.
		expect(JSON.stringify(await client.plugin("sources/get", { id: source.id }))).not.toContain(
			secret,
		);

		const body = JSON.stringify({ id: 41 });
		const ok = await deliver(pushId, body, sign(body, secret), "d1");
		expect(ok).toEqual({ status: 202, type: "application/json", body: '{"accepted":1}' });
		const replay = await deliver(pushId, body, sign(body, secret), "d1");
		expect(replay.body).toBe('{"accepted":0}');
		const bad = await deliver(pushId, body, sign(body, "wrong"), "d2");
		const unknown = await deliver("Zml4dHVyZS1wdXNoLWlkOQ", body, sign(body, secret), "d3");
		expect(bad).toEqual({
			status: 401,
			type: "application/json",
			body: '{"error":"unauthorized"}',
		});
		expect(unknown).toEqual(bad);

		await client.plugin("sources/fetch", { id: source.id });
		let row = await client.plugin<SourceRow>("sources/get", { id: source.id });
		expect(row.lastFetch?.state).toMatchObject({ inboxMark: 1, count: 1 });

		const second = JSON.stringify({ id: 42 });
		expect((await deliver(pushId, second, sign(second, secret), "d4")).status).toBe(202);
		await client.plugin("sources/fetch", { id: source.id });
		row = await client.plugin<SourceRow>("sources/get", { id: source.id });
		// The first hint was drained at this fetch's start: only the second was read.
		expect(row.lastFetch?.state).toMatchObject({ inboxMark: 2, count: 1 });

		const status = await client.plugin<{
			url: string;
			lastDeliveryAt: string | null;
			lastFailedVerificationAt: string | null;
		}>("sources/push", { id: source.id, action: "status" });
		expect(status.url).toBe(`${server.baseUrl}/_emdash/api/plugins/fluximporter/push?to=${pushId}`);
		expect(status.lastDeliveryAt).not.toBeNull();
		expect(status.lastFailedVerificationAt).not.toBeNull();
	});

	it("rotates: the old secret works until Revoke the old secret now", async () => {
		const source = await client.plugin<SavedSource>("sources/create", {
			name: "Rotated shop",
			kind: "fakepush",
			config: { feed: "products", push: true },
		});
		const pushId = source.pushId as string;
		const old = source.pushSecret as string;
		const { secret } = await client.plugin<{ secret: string }>("sources/push", {
			id: source.id,
			action: "rotate",
		});
		const body = JSON.stringify({ id: 7 });
		expect((await deliver(pushId, body, sign(body, secret), "r1")).status).toBe(202);
		expect((await deliver(pushId, body, sign(body, old), "r2")).status).toBe(202);
		await client.plugin("sources/push", { id: source.id, action: "revoke-previous" });
		expect((await deliver(pushId, body, sign(body, old), "r3")).status).toBe(401);
	});

	it("turning push off answers 401 at the old push URL", async () => {
		const source = await client.plugin<SavedSource>("sources/create", {
			name: "Switched shop",
			kind: "fakepush",
			config: { feed: "products", push: true },
		});
		await client.plugin("sources/update", {
			id: source.id,
			config: { feed: "products", push: false },
		});
		const body = JSON.stringify({ id: 9 });
		const res = await deliver(
			source.pushId as string,
			body,
			sign(body, source.pushSecret as string),
			"o1",
		);
		expect(res.status).toBe(401);
	});
});
