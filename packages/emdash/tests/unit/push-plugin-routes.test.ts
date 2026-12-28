import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "../../src/engine/types.js";
import { createPlugin, STORAGE } from "../../src/plugin/definition.js";
import { readMeta } from "../../src/plugin/push-inbox.js";
import { pushPinOf } from "../../src/plugin/push-pin.js";
import { type ScheduleRow, sourcePinOf } from "../../src/plugin/schedules.js";
import type { SourceRow } from "../../src/plugin/sources.js";
import { ProviderError, type SourceProvider } from "../../src/sources/provider.js";
import { FakeStorage, MemoryKv, MemoryPluginKv, MemorySettings } from "./fakes.js";
import { signShopify, wooForm, wooReceiver } from "./push-fixtures.js";
import { FakeCron, jobRow, scheduleRow } from "./schedule-fakes.js";

// The plugin's routes over fakes, as source-provider.test.ts runs them.
const state = vi.hoisted(() => ({
	storage: undefined as unknown,
	jobs: undefined as unknown,
	// A batch that ends the job: what jobs/next and jobs/step answer, without an engine run.
	finish: undefined as undefined | ((id: string) => Promise<unknown>),
}));
vi.mock("../../src/plugin/service.js", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../src/plugin/service.js")>();
	return {
		...actual,
		nextBatch: (...args: Parameters<typeof actual.nextBatch>) =>
			state.finish ? state.finish(args[2]) : actual.nextBatch(...args),
	};
});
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
	form: wooForm,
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

	it("names each kind's push toggle and the keys push owns in sources/kinds", async () => {
		const kinds = (await call("sources/kinds", {})) as {
			kinds: { kind: string; push?: unknown }[];
		};
		expect(kinds.kinds).toEqual([
			expect.objectContaining({
				kind: "woocommerce",
				push: { toggleField: "push", unpinned: ["push"] },
			}),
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

	it("turning push on or off warns no schedule, while another config change still does (connectors.md §11.6)", async () => {
		const created = (await call("sources/create", {
			name: "Shop",
			kind: "woocommerce",
			config: { store: "https://shop.example.com" },
		})) as SourceRow;
		const receivers = { woocommerce: pushPinOf("woocommerce", wooReceiver, wooForm) };
		// A armed under the push rule; B by an older core, whose pin holds every key.
		await schedules.put(
			"A",
			scheduleRow("A", { sourceId: created.id, sourcePin: await sourcePinOf(created, receivers) }),
		);
		await schedules.put(
			"B",
			scheduleRow("B", { sourceId: created.id, sourcePin: await sourcePinOf(created) }),
		);
		for (const push of [true, false, true]) {
			const saved = (await call("sources/update", {
				id: created.id,
				config: { store: "https://shop.example.com", push },
			})) as SourceRow & { warnings?: string[] };
			expect(saved.warnings).toBeUndefined();
			const pin = await sourcePinOf(saved, receivers);
			expect((await schedules.get("A"))?.sourcePin).toBe(pin);
			expect((await schedules.get("B"))?.sourcePin).toBe(pin);
		}
		const moved = (await call("sources/update", {
			id: created.id,
			config: { store: "https://other.example.com", push: true },
		})) as SourceRow & { warnings?: string[] };
		expect(moved.warnings).toHaveLength(2);
	});

	it("moves an older pin only after a save, retries once, and writes nothing on a refused request (review Minors 1 and 3)", async () => {
		const created = (await call("sources/create", {
			name: "Shop",
			kind: "woocommerce",
			config: { store: "https://shop.example.com", push: true },
		})) as SourceRow;
		// B was armed by an older core with push already on: its pin holds `push`.
		const older = await sourcePinOf(created);
		await schedules.put("B", scheduleRow("B", { sourceId: created.id, sourcePin: older }));
		// Refused (parseConfig): the schedule isn't written.
		const cas = vi.spyOn(schedules, "compareAndSet");
		await expect(
			call("sources/update", { id: created.id, config: { push: true } }),
		).rejects.toBeTruthy();
		expect(cas).not.toHaveBeenCalled();
		expect((await schedules.get("B"))?.sourcePin).toBe(older);
		// A first write that fails is tried again, so the toggle neither warns nor pauses.
		cas.mockRejectedValueOnce(new Error("storage down"));
		const saved = (await call("sources/update", {
			id: created.id,
			config: { store: "https://shop.example.com", push: false },
		})) as SourceRow & { warnings?: string[] };
		expect(saved.warnings).toBeUndefined();
		const pins = { woocommerce: pushPinOf("woocommerce", wooReceiver, wooForm) };
		expect((await schedules.get("B"))?.sourcePin).toBe(await sourcePinOf(saved, pins));
		cas.mockRestore();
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

	it("logs an onSourceDeleted warning and answers it (review Minor 6)", async () => {
		const warned: string[] = [];
		ctx.log = { warn: (m: string) => warned.push(m), info: () => {}, error: () => {} };
		const withHook = createPlugin(
			{},
			{
				sourceProviders: [woo],
				pushReceivers: { woocommerce: wooReceiver },
				licenceCached: async () => licence,
				onSourceDeleted: async () => {
					throw new ProviderError("X", "Couldn't delete the subscriptions");
				},
			},
		);
		const run = (name: string, input: unknown) => {
			const route = withHook.routes[name]!;
			return route.handler({ ...ctx, input: route.input!.parse(input) } as never);
		};
		const created = (await run("sources/create", {
			name: "Shop",
			kind: "woocommerce",
			config: { store: "https://shop.example.com", push: true },
		})) as SourceRow;
		expect(await run("sources/delete", { id: created.id })).toEqual({
			deleted: true,
			warnings: ["Couldn't delete the subscriptions"],
		});
		expect(warned.some((w) => w.includes("Couldn't delete the subscriptions"))).toBe(true);
	});

	describe("the end-of-run re-mark after a job the routes drive (review I1)", () => {
		async function busySource(origin: "wizard" | "agent") {
			const created = (await call("sources/create", {
				name: "Shop",
				kind: "woocommerce",
				config: { store: "https://shop.example.com", push: true },
			})) as SourceRow & { pushSecret: string };
			await schedules.put("A", scheduleRow("A", { sourceId: created.id }));
			const jobs = state.jobs as MemoryKv<Job>;
			await jobs.put("J1", jobRow("J1", { status: "running", origin, feedSourceId: created.id }));
			return { created, jobs };
		}
		const finishAs = (jobs: MemoryKv<Job>, status: Job["status"]) => {
			state.finish = async (id) => {
				const job = (await jobs.get(id)) as Job;
				const done = { ...job, status };
				await jobs.put(id, done);
				return done;
			};
		};
		beforeEach(() => {
			state.finish = undefined;
		});

		it("a manual job is running, a delivery arrives, the job completes, and the schedule is due", async () => {
			const { created, jobs } = await busySource("wizard");
			expect((await deliver(created.pushId as string, created.pushSecret, 7)).status).toBe(202);
			// The source is busy: the delivery waits for the end of the run.
			expect((await schedules.get("A"))?.due).toBeUndefined();
			finishAs(jobs, "completed");
			await call("jobs/next", { id: "J1" });
			expect((await schedules.get("A"))?.due).toBeDefined();
		});

		it("an agent's job re-marks when it completes through jobs/step", async () => {
			const { created, jobs } = await busySource("agent");
			await deliver(created.pushId as string, created.pushSecret, 7);
			finishAs(jobs, "completed");
			await call("jobs/step", { id: "J1" });
			expect((await schedules.get("A"))?.due).toBeDefined();
		});

		it("re-marks once, when the call ends the job: a second jobs/next or jobs/step marks nothing (re-review I1)", async () => {
			for (const [origin, name] of [
				["wizard", "jobs/next"],
				["agent", "jobs/step"],
			] as const) {
				const { created, jobs } = await busySource(origin);
				await deliver(created.pushId as string, created.pushSecret, 7);
				finishAs(jobs, "completed");
				const writes = vi.spyOn(schedules, "compareAndSet");
				await call(name, { id: "J1" });
				expect((await schedules.get("A"))?.due).toBeDefined();
				// The pump launched the mark; the finished job is called again.
				const { due: _due, ...launched } = (await schedules.get("A")) as ScheduleRow;
				await schedules.put("A", launched);
				await call(name, { id: "J1" });
				expect((await schedules.get("A"))?.due).toBeUndefined();
				expect(writes).toHaveBeenCalledTimes(1);
				writes.mockRestore();
				await jobs.delete("J1");
				await schedules.delete("A");
				await call("sources/delete", { id: created.id });
			}
		});

		it("never re-marks after a failed run, or with the licence inactive", async () => {
			const { created, jobs } = await busySource("wizard");
			await deliver(created.pushId as string, created.pushSecret, 7);
			finishAs(jobs, "failed");
			await call("jobs/next", { id: "J1" });
			expect((await schedules.get("A"))?.due).toBeUndefined();
			await jobs.put("J1", jobRow("J1", { status: "running", feedSourceId: created.id }));
			licence = "inactive";
			finishAs(jobs, "completed");
			await call("jobs/next", { id: "J1" });
			expect((await schedules.get("A"))?.due).toBeUndefined();
		});
	});
});
