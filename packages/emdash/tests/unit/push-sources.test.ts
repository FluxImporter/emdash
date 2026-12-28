import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Job } from "../../src/engine/types.js";
import { getCredential, setCredential } from "../../src/plugin/credentials.js";
import { createPlugin } from "../../src/plugin/definition.js";
import {
	beginRead,
	metaKey,
	PUSH_PREVIOUS_SECRET_MS,
	pushToKey,
	readMeta,
	recordHints,
} from "../../src/plugin/push-inbox.js";
import { pushPinOf } from "../../src/plugin/push-pin.js";
import {
	checkPushHooks,
	PUSH_SWEEP_BUDGET,
	PUSH_SWEEP_CURSOR,
	type PushHooks,
	pushSecretName,
	pushStatus,
	remarkAfterRun,
	revokePreviousSecret,
	rotatePushSecret,
	sweepPreviousSecrets,
	sweepPush,
} from "../../src/plugin/push-sources.js";
import {
	createSource,
	deleteSource,
	fetchSource,
	getSource,
	type SourceDeps,
	type SourceRow,
	updateSource,
} from "../../src/plugin/sources.js";
import {
	ProviderError,
	type ProviderFetchInput,
	providerRegistry,
	type SourceProvider,
} from "../../src/sources/provider.js";
import { FakeStorage, MemoryKv, MemorySettings } from "./fakes.js";
import { testInbox, wooForm, wooReceiver } from "./push-fixtures.js";

const AT = "2026-12-01T12:00:00.000Z";

/** A `woocommerce` provider whose fetch records its `push` input and reads every page. */
function wooProvider() {
	const seen: { push: ProviderFetchInput["push"]; ids: (string | number)[][] }[] = [];
	const behave: { fail?: boolean } = {};
	const provider: SourceProvider = {
		kind: "woocommerce",
		form: wooForm,
		parseConfig(config) {
			const { store, push } = (config ?? {}) as Record<string, unknown>;
			if (typeof store !== "string") throw new ProviderError("BAD_CONFIG", "store must be text");
			return { store, ...(push === undefined ? {} : { push: push === true }) };
		},
		async fetch(input) {
			const ids: (string | number)[][] = [];
			if (input.push) for await (const page of input.push.pages()) ids.push([...page]);
			seen.push({ push: input.push, ids });
			if (behave.fail) throw new ProviderError("UPSTREAM", "the store is down");
			const staged = await input.stage(new TextEncoder().encode(`${Date.now()}`));
			const startedAt = new Date(input.now()).toISOString();
			return {
				changed: true,
				fetch: {
					at: startedAt,
					status: 200,
					sha256: staged.sha256,
					bytes: staged.bytes,
					uploadId: staged.uploadId,
					state: {
						startedAt,
						fullAt: startedAt,
						configHash: "h",
						count: 1,
						inboxMark: input.push?.seq ?? 0,
					},
				},
			};
		},
	};
	return { provider, seen, behave };
}

function setup(hooks: Partial<PushHooks> = {}) {
	const woo = wooProvider();
	const inbox = testInbox(AT);
	const settings = new MemorySettings();
	const storage = new FakeStorage();
	let next = 0;
	const push: PushHooks = {
		receivers: { woocommerce: wooReceiver },
		pins: { woocommerce: pushPinOf("woocommerce", wooReceiver, wooForm) },
		onSourceSaved: vi.fn(async () => {}),
		onSourceDeleted: vi.fn(async () => {}),
		...hooks,
	};
	const deps: SourceDeps = {
		sources: new MemoryKv<SourceRow>(),
		jobs: new MemoryKv<Job>(),
		settings,
		storage,
		net: {
			allowPrivateNetwork: false,
			resolver: async () => ["93.184.215.14"],
			fetch: async () => new Response("not used", { status: 500 }),
		},
		limits: { maxBytes: 1000, headersMs: 15_000, totalMs: 120_000, bufferBytes: 500 },
		workers: false,
		now: inbox.clock.now,
		newId: () => `SRC${++next}`,
		providers: providerRegistry([woo.provider]),
		context: {
			kv: inbox.kv,
			settings,
			siteUrl: "https://site.example/blog",
			settingKeys: new Set(),
			storage,
		},
		push,
		inbox: inbox.deps,
	};
	return { deps, woo, inbox, settings, push };
}

const create = (deps: SourceDeps, push: boolean) =>
	createSource(deps, {
		name: "Shop",
		kind: "woocommerce",
		config: { store: "https://shop.example.com", push },
	});

describe("push on a source's save (connectors.md §11.2, §11.6)", () => {
	it("turning push on generates a pushId and calls onSourceSaved with the push URL; deleting calls onSourceDeleted", async () => {
		const { deps, push, inbox } = setup();
		const saved = await create(deps, true);
		expect(saved.pushId).toMatch(/^[A-Za-z0-9_-]{22}$/);
		expect(saved.pushSecret).toMatch(/^[0-9a-f]{64}$/);
		expect(await inbox.kv.get(pushToKey(saved.pushId as string))).toBe(saved.id);
		const stored = await getSource(deps, saved.id);
		expect(stored).not.toHaveProperty("pushSecret");
		expect(stored.pushSecretName).toBe(pushSecretName(saved.id));
		expect(await getCredential(deps.settings, pushSecretName(saved.id))).toEqual({
			kind: "secret",
			value: saved.pushSecret,
		});
		expect(push.onSourceSaved).toHaveBeenCalledWith(
			expect.objectContaining({
				source: { id: saved.id, kind: "woocommerce", config: stored.config },
				previous: null,
				pushUrl: `https://site.example/_emdash/api/plugins/fluximporter/push?to=${saved.pushId}`,
			}),
		);
		expect(push.onSourceSaved).toHaveBeenCalledWith(
			expect.objectContaining({ pushUrl: expect.stringMatching(/\/push\?to=[A-Za-z0-9_-]{22}$/) }),
		);
		await recordHints(inbox.deps, saved.id, [7], { deliveryId: "d1" });
		await deleteSource(deps, saved.id);
		expect(push.onSourceDeleted).toHaveBeenCalledWith(
			expect.objectContaining({
				source: { id: saved.id, kind: "woocommerce", config: stored.config },
			}),
		);
		expect(await inbox.kv.get(pushToKey(saved.pushId as string))).toBeNull();
		expect(await inbox.kv.get(metaKey(saved.id))).toBeNull();
		expect(inbox.hints.rowsOf(saved.id)).toEqual([]);
		expect(await getCredential(deps.settings, pushSecretName(saved.id))).toBeNull();
	});

	it("a save that keeps push on keeps the push ID and the secret, and answers no secret", async () => {
		const { deps } = setup();
		const saved = await create(deps, true);
		const again = await updateSource(deps, {
			id: saved.id,
			config: { store: "https://shop2.example.com", push: true },
		});
		expect(again.pushId).toBe(saved.pushId);
		expect(again).not.toHaveProperty("pushSecret");
		expect(await getCredential(deps.settings, pushSecretName(saved.id))).toEqual({
			kind: "secret",
			value: saved.pushSecret,
		});
	});

	it("saving again with push on writes the push key again, so a lost key is repaired (review Minor 2)", async () => {
		const { deps, inbox } = setup();
		const saved = await create(deps, true);
		await inbox.kv.delete(pushToKey(saved.pushId as string));
		await updateSource(deps, {
			id: saved.id,
			config: { store: "https://shop.example.com", push: true },
		});
		expect(await inbox.kv.get(pushToKey(saved.pushId as string))).toBe(saved.id);
	});

	it("a save whose hook warning can't be stored keeps the new secret (review Minor 3)", async () => {
		const { deps } = setup({
			onSourceSaved: async () => {
				throw new ProviderError("X", "refused");
			},
		});
		const saved = await create(deps, false);
		const cas = deps.sources.compareAndSet.bind(deps.sources);
		let writes = 0;
		deps.sources.compareAndSet = async (...args) => {
			// The save's own write goes through; the hook warning's write fails.
			if (++writes > 1) throw new Error("storage is down");
			return cas(...args);
		};
		await expect(
			updateSource(deps, {
				id: saved.id,
				config: { store: "https://shop.example.com", push: true },
			}),
		).rejects.toThrow("storage is down");
		const stored = await getSource(deps, saved.id);
		expect(stored.pushSecretName).toBe(pushSecretName(saved.id));
		expect(await getCredential(deps.settings, pushSecretName(saved.id))).not.toBeNull();
	});

	it("turning push off clears the push ID, its key and the secrets, and keeps the meta record read", async () => {
		const { deps, push, inbox } = setup();
		const saved = await create(deps, true);
		await recordHints(inbox.deps, saved.id, [7, 8], { deliveryId: "d1" });
		const off = await updateSource(deps, {
			id: saved.id,
			config: { store: "https://shop.example.com", push: false },
		});
		expect(off).not.toHaveProperty("pushId");
		expect(off).not.toHaveProperty("pushSecretName");
		expect(await inbox.kv.get(pushToKey(saved.pushId as string))).toBeNull();
		expect(await getCredential(deps.settings, pushSecretName(saved.id))).toBeNull();
		const meta = await readMeta(inbox.deps, saved.id);
		expect(meta).toMatchObject({ count: 0, readMark: meta.seq, overflow: false });
		expect(inbox.hints.rowsOf(saved.id)).toEqual([]);
		expect(push.onSourceSaved).toHaveBeenLastCalledWith(
			expect.objectContaining({
				pushUrl: null,
				previous: { store: "https://shop.example.com", push: true },
			}),
		);
	});

	it("an onSourceSaved failure saves the source and shows a warning", async () => {
		const failing = vi.fn(async (): Promise<void> => {
			throw new ProviderError("SHOPIFY_WEBHOOKS", "Shopify refused the webhook subscription");
		});
		const { deps } = setup({ onSourceSaved: failing });
		const saved = await create(deps, true);
		expect(saved.warnings).toEqual(["Shopify refused the webhook subscription"]);
		const stored = await getSource(deps, saved.id);
		expect(stored.pushId).toBe(saved.pushId);
		expect(stored.hookWarning).toEqual({
			at: AT,
			message: "Shopify refused the webhook subscription",
		});
		// A plain error's text could quote a secret: it is replaced.
		failing.mockImplementationOnce(async () => {
			throw new Error("token shpat_secret was refused");
		});
		const second = await updateSource(deps, { id: saved.id, name: "Shop 2" });
		expect(second.warnings?.[0]).not.toContain("shpat_secret");
		failing.mockImplementationOnce(async () => {});
		const fixed = await updateSource(deps, { id: saved.id, name: "Shop 3" });
		expect(fixed).not.toHaveProperty("warnings");
		expect(await getSource(deps, saved.id)).not.toHaveProperty("hookWarning");
	});

	it("an onSourceDeleted failure still deletes the source and answers a warning", async () => {
		const { deps } = setup({
			onSourceDeleted: async () => {
				throw new ProviderError("X", "Couldn't delete the subscriptions");
			},
		});
		const saved = await create(deps, true);
		expect(await deleteSource(deps, saved.id)).toEqual({
			deleted: true,
			warnings: ["Couldn't delete the subscriptions"],
		});
		await expect(getSource(deps, saved.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	it("without receivers or hooks a save has no push fields and calls nothing", async () => {
		const { deps } = setup();
		deps.push = undefined;
		deps.inbox = undefined;
		const saved = await create(deps, true);
		expect(saved).not.toHaveProperty("pushId");
		expect(saved).not.toHaveProperty("pushSecret");
	});

	it("checks the receivers and hooks once", () => {
		const providers = providerRegistry([wooProvider().provider]);
		expect(() => checkPushHooks({ pushReceivers: { shopify: wooReceiver } }, providers)).toThrow(
			/names no source provider's kind/,
		);
		expect(() =>
			checkPushHooks(
				{ pushReceivers: { woocommerce: { ...wooReceiver, verify: 1 as never } } },
				providers,
			),
		).toThrow(/has no verify function/);
		// Review I1: what the pin leaves out stays inside the kind's form.
		const bad = (receiver: Partial<typeof wooReceiver>) =>
			checkPushHooks(
				{ pushReceivers: { woocommerce: { ...wooReceiver, ...receiver } } },
				providers,
			);
		expect(() => bad({ pushOnlyFields: "hook" as never })).toThrow(/pushOnlyFields isn't a list/);
		expect(() => bad({ pushOnlyFields: ["store"] })).toThrow(
			/pushOnlyFields names "store", which isn't an optional secret or secret-textarea field of its form/,
		);
		expect(() => bad({ pushOnlyFields: ["credentials"] })).toThrow(/names "credentials"/);
		expect(() => bad({ toggleField: "store" })).toThrow(
			/toggleField "store" isn't a boolean field of its form/,
		);
		const { form: _form, ...formlessWoo } = wooProvider().provider;
		const formless = providerRegistry([formlessWoo]);
		expect(() => checkPushHooks({ pushReceivers: { woocommerce: wooReceiver } }, formless)).toThrow(
			/isn't a boolean field of its form/,
		);
		expect(
			checkPushHooks({ pushReceivers: { woocommerce: wooReceiver } }, providers)?.pins.woocommerce,
		).toMatchObject({ toggleField: "push", fields: ["push"] });
		expect(() => checkPushHooks({ onSourceSaved: 1 as never }, providers)).toThrow(
			/onSourceSaved isn't a function/,
		);
		expect(checkPushHooks({}, providers)).toBeUndefined();
		expect(() => createPlugin({}, { pushReceivers: { woocommerce: wooReceiver } })).toThrow(
			/names no source provider's kind/,
		);
	});
});

describe("Task 22's interface needs (coordinator rulings 12-24)", () => {
	it("ruling 1: the push input carries the source's current push URL, and is absent with push off", async () => {
		const { deps, woo } = setup();
		const on = await create(deps, true);
		await fetchSource(deps, on.id);
		expect(woo.seen[0]?.push?.url).toBe(
			`https://site.example/_emdash/api/plugins/fluximporter/push?to=${on.pushId}`,
		);
		const off = await createSource(deps, {
			name: "Shop off",
			kind: "woocommerce",
			config: { store: "https://shop.example.com", push: false },
		});
		await fetchSource(deps, off.id);
		expect(woo.seen[1]?.push).toBeUndefined();
		// Without a site address there is no push URL to give: the input has no url.
		deps.context = { ...deps.context, siteUrl: "" };
		await fetchSource(deps, on.id);
		expect(woo.seen[2]?.push).toBeDefined();
		expect(woo.seen[2]?.push).not.toHaveProperty("url");
	});

	it("ruling 2: the hooks get the old push URL as previousUrl when push is turned off or the source deleted", async () => {
		const { deps, push } = setup();
		const saved = await create(deps, true);
		const url = `https://site.example/_emdash/api/plugins/fluximporter/push?to=${saved.pushId}`;
		expect(push.onSourceSaved).toHaveBeenLastCalledWith(
			expect.objectContaining({ pushUrl: url, previousUrl: null }),
		);
		await updateSource(deps, { id: saved.id, name: "Renamed" });
		expect(push.onSourceSaved).toHaveBeenLastCalledWith(
			expect.objectContaining({ pushUrl: url, previousUrl: null }),
		);
		await updateSource(deps, {
			id: saved.id,
			config: { store: "https://shop.example.com", push: false },
		});
		expect(push.onSourceSaved).toHaveBeenLastCalledWith(
			expect.objectContaining({ pushUrl: null, previousUrl: url }),
		);
		const again = await updateSource(deps, {
			id: saved.id,
			config: { store: "https://shop.example.com", push: true },
		});
		expect(again.pushId).not.toBe(saved.pushId);
		expect(push.onSourceSaved).toHaveBeenLastCalledWith(
			expect.objectContaining({ previousUrl: null }),
		);
		await deleteSource(deps, saved.id);
		expect(push.onSourceDeleted).toHaveBeenLastCalledWith(
			expect.objectContaining({
				previousUrl: `https://site.example/_emdash/api/plugins/fluximporter/push?to=${again.pushId}`,
			}),
		);
	});

	it("ruling 3: parseConfig gets the whole config, credentials and push included, so secretProblem(names, config) can check webhookSecret", async () => {
		const { deps } = setup();
		const seen: Record<string, unknown>[] = [];
		const shop: SourceProvider = {
			...wooProvider().provider,
			kind: "shopify",
			parseConfig(config) {
				const c = config as Record<string, unknown>;
				seen.push(c);
				const names = Object.keys((c.credentials ?? {}) as object);
				// The Pro wrapper's call: connector.secretProblem(names, parsed).
				const problem = secretProblem(names, { auth: c.auth, push: c.push });
				if (problem) throw new ProviderError("BAD_CONFIG", problem);
				return c;
			},
		};
		deps.providers = providerRegistry([shop]);
		await setCredential(deps.settings, "hook-secret", { kind: "secret", value: "s" });
		await expect(
			createSource(deps, {
				name: "Shopify",
				kind: "shopify",
				config: { auth: "token", push: true, credentials: {} },
			}),
		).rejects.toMatchObject({
			code: "BAD_CONFIG",
			message: "Push with a token needs webhookSecret",
		});
		const ok = await createSource(deps, {
			name: "Shopify",
			kind: "shopify",
			config: { auth: "token", push: true, credentials: { webhookSecret: "hook-secret" } },
		});
		expect(ok.kind).toBe("shopify");
		expect(seen[1]).toMatchObject({ push: true, credentials: { webhookSecret: "hook-secret" } });
	});
});

describe("the source hooks' secrets (coordinator ruling 12-24)", () => {
	it("both hooks get the source's decrypted secrets beside its tokens, read before a delete removes anything", async () => {
		const { deps, push } = setup();
		await setCredential(deps.settings, "shop-token", { kind: "secret", value: "shpat_fixture" });
		const woo = providerRegistry([
			{
				...wooProvider().provider,
				parseConfig: (config) => config as Record<string, unknown>,
			},
		]);
		deps.providers = woo;
		const saved = await createSource(deps, {
			name: "Shop",
			kind: "woocommerce",
			config: { store: "s", push: true, credentials: { token: "shop-token" } },
		});
		expect(push.onSourceSaved).toHaveBeenLastCalledWith(
			expect.objectContaining({
				source: {
					id: saved.id,
					kind: "woocommerce",
					config: { store: "s", push: true, credentials: { token: "shop-token" } },
				},
				secrets: { token: "shpat_fixture" },
				tokens: {},
			}),
		);
		await deleteSource(deps, saved.id);
		expect(push.onSourceDeleted).toHaveBeenLastCalledWith(
			expect.objectContaining({ secrets: { token: "shpat_fixture" }, tokens: {} }),
		);
	});
});

/** Task 22's Shopify rule, in the shape of `Connector.secretProblem(names, config?)`. */
function secretProblem(names: readonly string[], config?: Record<string, unknown>): string | null {
	if (config?.auth === "token" && config.push === true && !names.includes("webhookSecret")) {
		return "Push with a token needs webhookSecret";
	}
	return null;
}

describe("push in a fetch (connectors.md §11.4, §11.5)", () => {
	it("drains at the start of the next fetch only up to the committed inboxMark", async () => {
		const { deps, woo, inbox } = setup();
		const saved = await create(deps, true);
		await recordHints(inbox.deps, saved.id, [1, 2, 3, 4, 5], { deliveryId: "d1" });
		await fetchSource(deps, saved.id);
		expect(woo.seen[0]?.push).toMatchObject({ seq: 5, count: 5, overflow: false });
		expect(woo.seen[0]?.push?.url).toBe(
			`https://site.example/_emdash/api/plugins/fluximporter/push?to=${saved.pushId}`,
		);
		expect(woo.seen[0]?.ids).toEqual([[1, 2, 3, 4, 5]]);
		await recordHints(inbox.deps, saved.id, [6], { deliveryId: "d2" });
		await fetchSource(deps, saved.id);
		expect(inbox.hints.rowsOf(saved.id).map((r) => r.seq)).toEqual([6]);
		expect(woo.seen[1]?.push).toMatchObject({ seq: 6, count: 1 });
	});

	it("a refused fetch result drains nothing", async () => {
		const { deps, woo, inbox } = setup();
		const saved = await create(deps, true);
		await recordHints(inbox.deps, saved.id, [1, 2, 3, 4, 5], { deliveryId: "d1" });
		woo.behave.fail = true;
		await expect(fetchSource(deps, saved.id)).rejects.toMatchObject({ code: "UPSTREAM" });
		await expect(fetchSource(deps, saved.id)).rejects.toMatchObject({ code: "UPSTREAM" });
		expect(inbox.hints.rowsOf(saved.id)).toHaveLength(5);
	});

	it("a full committed fetch at or past overflowSeq clears the overflow at the next drain", async () => {
		const { deps, inbox } = setup();
		const saved = await create(deps, true);
		await recordHints(inbox.deps, saved.id, [1], { deliveryId: "d1" });
		const meta = await readMeta(inbox.deps, saved.id);
		await inbox.kv.set(metaKey(saved.id), { ...meta, overflow: true, overflowSeq: 1 });
		await fetchSource(deps, saved.id);
		expect((await readMeta(inbox.deps, saved.id)).overflow).toBe(true);
		await fetchSource(deps, saved.id);
		expect((await readMeta(inbox.deps, saved.id)).overflow).toBe(false);
	});

	it("a source with push off gets no push input", async () => {
		const { deps, woo } = setup();
		const saved = await create(deps, false);
		await fetchSource(deps, saved.id);
		expect(woo.seen[0]?.push).toBeUndefined();
	});
});

describe("the end-of-run re-mark (connectors.md §11.7)", () => {
	async function remarkSetup(licence: "active" | "inactive" = "active") {
		const t = setup({ licenceCached: async () => licence });
		const saved = await create(t.deps, true);
		const marked: string[] = [];
		const run = (sourceId: string) =>
			remarkAfterRun(
				{
					sources: t.deps.sources,
					inbox: t.inbox.deps,
					push: t.push,
					licence: async () => licence,
					markDueSoon: async (id) => {
						marked.push(id);
						return 1;
					},
				},
				sourceId,
			);
		return { ...t, saved, marked, run };
	}

	it("a hint delivered during a run re-marks the schedule when the run ends", async () => {
		const t = await remarkSetup();
		await fetchSource(t.deps, t.saved.id);
		await t.run(t.saved.id);
		expect(t.marked).toEqual([]);
		await recordHints(t.inbox.deps, t.saved.id, [9], { deliveryId: "d9" });
		await t.run(t.saved.id);
		expect(t.marked).toEqual([t.saved.id]);
	});

	it("never re-marks with the licence inactive or with push off", async () => {
		const t = await remarkSetup("inactive");
		await recordHints(t.inbox.deps, t.saved.id, [9], { deliveryId: "d9" });
		await t.run(t.saved.id);
		await t.run("SRC404");
		expect(t.marked).toEqual([]);
	});
});

describe("Rotate and Revoke the old secret now (connectors.md §11.2)", () => {
	it("rotates, accepts the previous secret for 24 hours, revokes it at once, and sweeps it after", async () => {
		const { deps, inbox } = setup();
		const saved = await create(deps, true);
		const service = {
			sources: deps.sources,
			settings: deps.settings,
			inbox: inbox.deps,
			siteUrl: "https://site.example",
			now: inbox.clock.now,
		};
		const name = pushSecretName(saved.id);
		const rotated = await rotatePushSecret(service, saved.id);
		expect(rotated.secret).not.toBe(saved.pushSecret);
		expect(await getCredential(deps.settings, `${name}-previous`)).toEqual({
			kind: "secret",
			value: saved.pushSecret,
		});
		expect((await pushStatus(service, saved.id)).rotatedAt).toBe(AT);
		await revokePreviousSecret(service, saved.id);
		expect(await getCredential(deps.settings, `${name}-previous`)).toBeNull();
		expect((await pushStatus(service, saved.id)).rotatedAt).toBeNull();
		await rotatePushSecret(service, saved.id);
		inbox.clock.advance(PUSH_PREVIOUS_SECRET_MS - 1);
		expect(await sweepPreviousSecrets(service)).toBe(0);
		inbox.clock.advance(1);
		expect(await sweepPreviousSecrets(service)).toBe(1);
		expect(await getSource(deps, saved.id)).not.toHaveProperty("pushRotatedAt");
	});

	it("a rotation whose stamp can't be written leaves the current secret in place (review Minor 5)", async () => {
		const { deps, inbox } = setup();
		const saved = await create(deps, true);
		const service = {
			sources: deps.sources,
			settings: deps.settings,
			inbox: inbox.deps,
			siteUrl: "https://site.example",
			now: inbox.clock.now,
		};
		deps.sources.compareAndSet = async () => ({ applied: false });
		await expect(rotatePushSecret(service, saved.id)).rejects.toMatchObject({ status: 409 });
		expect(await getCredential(deps.settings, pushSecretName(saved.id))).toEqual({
			kind: "secret",
			value: saved.pushSecret,
		});
	});

	it("reports the URL, the last delivery and the last failed verification", async () => {
		const { deps, inbox } = setup();
		const saved = await create(deps, true);
		await recordHints(inbox.deps, saved.id, [1], { deliveryId: "d1" });
		await beginRead(inbox.deps, saved.id);
		const status = await pushStatus(
			{
				sources: deps.sources,
				settings: deps.settings,
				inbox: inbox.deps,
				siteUrl: "https://site.example",
				now: inbox.clock.now,
			},
			saved.id,
		);
		expect(status).toEqual({
			url: `https://site.example/_emdash/api/plugins/fluximporter/push?to=${saved.pushId}`,
			generated: true,
			lastDeliveryAt: AT,
			lastFailedVerificationAt: null,
			rotatedAt: null,
		});
	});
});

describe("the retention sweep's push share (connectors.md §11.4, §11.7 'The sweep')", () => {
	it("sweeps each inbox against its committed inboxMark, forgets a deleted source's, and drops stale keys and counters", async () => {
		const { deps, inbox } = setup();
		const kept = await create(deps, true);
		await recordHints(inbox.deps, kept.id, [1], { deliveryId: "d1" });
		// A source deleted while its inbox couldn't be forgotten, and a push key left behind.
		await recordHints(inbox.deps, "GONE", [1], { deliveryId: "d1" });
		await inbox.kv.set(pushToKey("Zml4dHVyZS1wdXNoLWlkOQ"), "GONE");
		await inbox.kv.set(`push:rate:${kept.id}:1`, 3);
		inbox.clock.advance(7 * 86_400_000 + 1);
		const swept = await sweepPush({
			kv: inbox.kv,
			hints: inbox.deps.hints,
			sources: deps.sources,
			settings: deps.settings,
			now: inbox.clock.now,
		});
		expect(swept).toMatchObject({ sources: 1, forgotten: 1, keys: 1 });
		// The unread row was older than 7 days: deleted, with an overflow for the next fetch.
		expect(inbox.hints.rowsOf(kept.id)).toEqual([]);
		expect(await readMeta(inbox.deps, kept.id)).toMatchObject({ count: 0, overflow: true });
		expect(await inbox.kv.get(metaKey("GONE"))).toBeNull();
		expect(await inbox.kv.get(pushToKey("Zml4dHVyZS1wdXNoLWlkOQ"))).toBeNull();
		expect(await inbox.kv.get(pushToKey(kept.pushId as string))).toBe(kept.id);
		expect(await inbox.kv.get(`push:rate:${kept.id}:1`)).toBeNull();
	});

	/** Each port's method calls, counted, so a test sees what one run of the sweep costs. */
	function counted<T extends object>(port: T, tally: { n: number }): T {
		return new Proxy(port, {
			get(target, name, receiver) {
				const value = Reflect.get(target, name, receiver);
				if (typeof value !== "function") return value;
				return (...args: unknown[]) => {
					tally.n++;
					return value.apply(target, args);
				};
			},
		});
	}

	it("sweeps 10,000 stale markers over several runs, within the budget each run (review I3)", async () => {
		const { deps, inbox } = setup();
		const saved = await create(deps, true);
		await inbox.kv.set(metaKey(saved.id), {
			...(await readMeta(inbox.deps, saved.id)),
			seq: 20_000,
			readMark: 20_000,
		});
		for (let i = 0; i < 10_000; i++) {
			const hash = createHash("sha256").update(String(i)).digest("hex");
			await inbox.kv.set(`push:pending:${saved.id}:${hash}`, { seq: i + 1 });
		}
		const markers = async () => (await inbox.kv.list(`push:pending:${saved.id}:`)).length;
		const cap =
			PUSH_SWEEP_BUDGET.inboxes +
			PUSH_SWEEP_BUDGET.keys +
			PUSH_SWEEP_BUDGET.counters +
			PUSH_SWEEP_BUDGET.secrets +
			1; // the cursor's write
		let runs = 0;
		let finished = false;
		while (!finished) {
			const tally = { n: 0 };
			const swept = await sweepPush({
				kv: counted(inbox.kv, tally),
				hints: counted(inbox.deps.hints, tally),
				sources: counted(deps.sources, tally),
				settings: counted(deps.settings, tally),
				now: inbox.clock.now,
			});
			runs++;
			expect(tally.n).toBeLessThanOrEqual(cap);
			finished = swept.finished;
			if (!finished) expect(await inbox.kv.get(PUSH_SWEEP_CURSOR)).not.toBeNull();
			expect(runs).toBeLessThan(20);
		}
		expect(runs).toBeGreaterThan(2);
		expect(await markers()).toBe(0);
		expect(await inbox.kv.get(PUSH_SWEEP_CURSOR)).toBeNull();
	}, 60_000);

	it("one source that fails is logged and skipped, and the other parts still run (review I3)", async () => {
		const { deps, inbox } = setup();
		const broken = await create(deps, true);
		const fine = await createSource(deps, {
			name: "Fine",
			kind: "woocommerce",
			config: { store: "https://fine.example.com", push: true },
		});
		for (const id of [broken.id, fine.id]) {
			await recordHints(inbox.deps, id, [1], { deliveryId: "d1" });
			await beginRead(inbox.deps, id);
			await inbox.kv.set(`push:pending:${id}:${"0".repeat(64)}`, { seq: 1 });
		}
		await inbox.kv.set(`push:rate:${fine.id}:1`, 3);
		const warnings: string[] = [];
		const sources = new Proxy(deps.sources, {
			get(target, name, receiver) {
				const value = Reflect.get(target, name, receiver);
				if (name !== "get") return typeof value === "function" ? value.bind(target) : value;
				return async (id: string) => {
					if (id === broken.id) throw new Error("storage is down for this row");
					return target.get(id);
				};
			},
		});
		const swept = await sweepPush({
			kv: inbox.kv,
			hints: inbox.deps.hints,
			sources,
			settings: deps.settings,
			now: inbox.clock.now,
			warn: (m) => warnings.push(m),
		});
		expect(warnings.some((w) => w.includes(broken.id))).toBe(true);
		expect(swept.sources).toBe(1);
		expect(swept.finished).toBe(true);
		expect(await inbox.kv.get(`push:pending:${fine.id}:${"0".repeat(64)}`)).toBeNull();
		expect(await inbox.kv.get(`push:pending:${broken.id}:${"0".repeat(64)}`)).not.toBeNull();
		expect(await inbox.kv.get(`push:rate:${fine.id}:1`)).toBeNull();
	});
});
