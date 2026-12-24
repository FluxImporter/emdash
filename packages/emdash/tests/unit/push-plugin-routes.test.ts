import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "../../src/engine/types.js";
import { createPlugin, STORAGE } from "../../src/plugin/definition.js";
import { readMeta } from "../../src/plugin/push-inbox.js";
import type { ScheduleRow } from "../../src/plugin/schedules.js";
import type { SourceRow } from "../../src/plugin/sources.js";
import { ProviderError, type SourceProvider } from "../../src/sources/provider.js";
import { FakeStorage, MemoryKv, MemoryPluginKv, MemorySettings } from "./fakes.js";
import { signShopify, wooReceiver } from "./push-fixtures.js";
import { FakeCron, scheduleRow } from "./schedule-fakes.js";

// The plugin's routes over fakes, as source-provider.test.ts runs them.
const state = vi.hoisted(() => ({ storage: undefined as unknown, jobs: undefined as unknown }));
vi.mock("../../src/plugin/runtime.js", () => ({
	withRuntime: async (run: (runtime: unknown) => Promise<unknown>) =>
		run({ storage: state.storage, config: { maxUploadSize: 1000 }, db: {}, schemaRegistry: {} }),
}));
vi.mock("../../src/emdash/storage.js", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../src/emdash/storage.js")>()),
	pluginCollections: () => ({ jobs: state.jobs }),
}));

const woo: SourceProvider = {
	kind: "woocommerce",
	parseConfig(config) {
		const { store, push } = (config ?? {}) as Record<string, unknown>;
		if (typeof store !== "string") throw new ProviderError("BAD_CONFIG", "store must be text");
		return { store, ...(push === undefined ? {} : { push: push === true }) };
	},
	fetch: async () => {
		throw new ProviderError("UNUSED", "not fetched here");
	},
};

describe("push through the plugin's routes (connectors.md §11.2, §11.3)", () => {
	let licence: "active" | "inactive";
	const plugin = createPlugin(
		{},
		{
			sourceProviders: [woo],
			pushReceivers: { woocommerce: wooReceiver },
			licenceCached: async () => licence,
		},
	);
	let ctx: Record<string, unknown>;
	let schedules: MemoryKv<ScheduleRow>;

	beforeEach(() => {
		licence = "active";
		state.storage = new FakeStorage();
		state.jobs = new MemoryKv<Job>(STORAGE.jobs.indexes);
		schedules = new MemoryKv(STORAGE.schedules.indexes);
		ctx = {
			storage: {
				sources: new MemoryKv(STORAGE.sources.indexes),
				schedules,
				pushHints: new MemoryKv(STORAGE.pushHints.indexes),
			},
			settings: new MemorySettings(),
			cron: new FakeCron(),
			log: { warn: () => {}, info: () => {}, error: () => {} },
			taxonomies: {},
			bylines: {},
			user: { id: "admin", role: 50 },
			site: { name: "Shop", url: "https://shop.example.org", locale: "en" },
			kv: new MemoryPluginKv(),
		};
	});

	const call = (name: string, input: unknown) => {
		const route = plugin.routes[name]!;
		const parsed = route.input!.parse(input);
		return route.handler({ ...ctx, input: parsed } as never);
	};

	async function deliver(pushId: string, secret: string, id: number) {
		const body = new TextEncoder().encode(JSON.stringify({ id }));
		const request = new Request(
			`https://shop.example.org/_emdash/api/plugins/fluximporter/push?to=${pushId}`,
			{
				method: "POST",
				body,
				headers: {
					"content-type": "application/json",
					"x-wc-webhook-topic": "product.updated",
					"x-wc-webhook-signature": signShopify(body, secret),
					"x-wc-webhook-delivery-id": `d${id}`,
				},
			},
		);
		return (await plugin.routes.push!.handler({ ...ctx, request, input: body } as never)) as {
			status: number;
			body: { value: string };
		};
	}

	it("names each kind's push toggle in sources/kinds", async () => {
		const kinds = (await call("sources/kinds", {})) as {
			kinds: { kind: string; push?: unknown }[];
		};
		expect(kinds.kinds).toEqual([
			expect.objectContaining({ kind: "woocommerce", push: { toggleField: "push" } }),
		]);
	});

	it("creates a push source whose secret is answered once, takes a signed delivery, and marks its schedule", async () => {
		const created = (await call("sources/create", {
			name: "Shop",
			kind: "woocommerce",
			config: { store: "https://shop.example.com", push: true },
		})) as SourceRow & { pushSecret: string };
		expect(created.pushSecret).toMatch(/^[0-9a-f]{64}$/);
		const fetched = (await call("sources/get", { id: created.id })) as SourceRow;
		expect(fetched).not.toHaveProperty("pushSecret");
		await schedules.put("A", scheduleRow("A", { sourceId: created.id }));
		const res = await deliver(created.pushId as string, created.pushSecret, 7);
		expect(res.status).toBe(202);
		expect(res.body.value).toBe('{"accepted":1}');
		expect((await schedules.get("A"))?.due).toBeDefined();
		const status = (await call("sources/push", { id: created.id, action: "status" })) as {
			url: string;
			lastDeliveryAt: string | null;
		};
		expect(status.url).toBe(
			`https://shop.example.org/_emdash/api/plugins/fluximporter/push?to=${created.pushId}`,
		);
		expect(status.lastDeliveryAt).not.toBeNull();
	});

	it("rotates: the old secret still verifies until it is revoked", async () => {
		const created = (await call("sources/create", {
			name: "Shop",
			kind: "woocommerce",
			config: { store: "https://shop.example.com", push: true },
		})) as SourceRow & { pushSecret: string };
		const rotated = (await call("sources/push", { id: created.id, action: "rotate" })) as {
			secret: string;
		};
		expect(rotated.secret).not.toBe(created.pushSecret);
		expect((await deliver(created.pushId as string, rotated.secret, 1)).status).toBe(202);
		expect((await deliver(created.pushId as string, created.pushSecret, 2)).status).toBe(202);
		await call("sources/push", { id: created.id, action: "revoke-previous" });
		expect((await deliver(created.pushId as string, created.pushSecret, 3)).status).toBe(401);
	});

	it("holds hints without marking while the cached licence is inactive", async () => {
		licence = "inactive";
		const created = (await call("sources/create", {
			name: "Shop",
			kind: "woocommerce",
			config: { store: "https://shop.example.com", push: true },
		})) as SourceRow & { pushSecret: string };
		await schedules.put("A", scheduleRow("A", { sourceId: created.id }));
		expect((await deliver(created.pushId as string, created.pushSecret, 7)).status).toBe(202);
		expect((await schedules.get("A"))?.due).toBeUndefined();
		const inbox = { kv: ctx.kv as MemoryPluginKv };
		expect((await readMeta(inbox, created.id)).count).toBe(1);
	});

	it("answers sources/push for a source with push off with 409", async () => {
		const created = (await call("sources/create", {
			name: "Shop",
			kind: "woocommerce",
			config: { store: "https://shop.example.com" },
		})) as SourceRow;
		await expect(call("sources/push", { id: created.id, action: "status" })).rejects.toMatchObject({
			status: 409,
		});
	});
});
