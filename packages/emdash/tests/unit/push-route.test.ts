import type { RouteContext } from "emdash";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "../../src/engine/types.js";
import { PUSH_HEADERS, PUSH_MAX_BYTES } from "../../src/index.js";
import { createPlugin, STORAGE } from "../../src/plugin/definition.js";
import {
	beginRead,
	metaKey,
	PUSH_ALWAYS_VERIFY_BYTES,
	readMeta,
} from "../../src/plugin/push-inbox.js";
import { type PushRouteDeps, pushRoute, receivePush } from "../../src/plugin/push-route.js";
import { pushSecretName } from "../../src/plugin/push-sources.js";
import { markDueSoon, type ScheduleRow } from "../../src/plugin/schedules.js";
import type { SourceRow } from "../../src/plugin/sources.js";
import type { PushReceiver } from "../../src/sources/provider.js";
import { MemoryKv, MemorySettings } from "./fakes.js";
import {
	fixtureMarkers,
	markersOf,
	metaToFixture,
	readPushFixture,
	seedInbox,
	shopifyReceiver,
	signShopify,
	type TestInbox,
	testInbox,
	wooReceiver,
} from "./push-fixtures.js";
import { FakeCron, scheduleRow } from "./schedule-fakes.js";

const NOW = "2026-12-01T12:00:00.000Z";
const WOO_SECRET = "0123456789abcdef".repeat(4);
const WOO_PUSH_ID = "Zml4dHVyZS1wdXNoLWlkMg";
const WOO_SOURCE = "source-woo";

type Body = { base64: string } | { prefix: string; fill: string; suffix: string; bytes: number };
function bodyOf(body: Body): Uint8Array {
	if ("base64" in body) return new Uint8Array(Buffer.from(body.base64, "base64"));
	const fill = body.bytes - Buffer.byteLength(body.prefix) - Buffer.byteLength(body.suffix);
	return new Uint8Array(Buffer.from(body.prefix + body.fill.repeat(fill) + body.suffix));
}

interface Site {
	deps: PushRouteDeps;
	inbox: TestInbox;
	sources: MemoryKv<SourceRow>;
	settings: MemorySettings;
	schedules: MemoryKv<ScheduleRow>;
	jobs: MemoryKv<Job>;
	cron: FakeCron;
	warnings: string[];
	verify: { shopify: ReturnType<typeof vi.fn>; woocommerce: ReturnType<typeof vi.fn> };
	licence: ReturnType<typeof vi.fn>;
	credentials: Record<string, unknown>;
	saveCredentials(): void;
}

/** A receiver whose `verify` is a spy that records what it answered. */
function spied(receiver: PushReceiver) {
	const verify = vi.fn(receiver.verify);
	return { receiver: { ...receiver, verify }, verify };
}

function site(now = NOW): Site {
	const inbox = testInbox(now);
	const sources = new MemoryKv<SourceRow>(STORAGE.sources.indexes);
	const settings = new MemorySettings();
	const schedules = new MemoryKv<ScheduleRow>(STORAGE.schedules.indexes);
	const jobs = new MemoryKv<Job>(STORAGE.jobs.indexes);
	const cron = new FakeCron();
	const warnings: string[] = [];
	const shop = spied(shopifyReceiver);
	const woo = spied(wooReceiver);
	const licence = vi.fn(async () => "active" as const);
	const credentials: Record<string, unknown> = {};
	const runDeps = {
		schedules,
		jobs,
		cron,
		now: inbox.clock.now,
		warn: (m: string) => warnings.push(m),
	};
	const deps: PushRouteDeps = {
		inbox: inbox.deps,
		sources,
		credentials: settings,
		receivers: { shopify: shop.receiver, woocommerce: woo.receiver },
		licence: () => licence(),
		markDueSoon: (sourceId) => markDueSoon(runDeps, sourceId),
		warn: (m) => {
			warnings.push(m);
		},
	};
	return {
		deps,
		inbox,
		sources,
		settings,
		schedules,
		jobs,
		cron,
		warnings,
		verify: { shopify: shop.verify, woocommerce: woo.verify },
		licence,
		credentials,
		saveCredentials: () => settings.put("credentials", JSON.stringify(credentials)),
	};
}

const post = (
	s: Site,
	query: string,
	headers: Record<string, string>,
	body: Uint8Array,
	method = "POST",
) =>
	receivePush(s.deps, {
		method,
		url: `https://site.test/_emdash/api/plugins/fluximporter/push?${query}`,
		headers,
		body,
	});

/** Replays one receive case (connectors.md §11.7, fixtures README). */
async function replayReceive(name: string) {
	const c = readPushFixture(`receive/${name}.json`);
	const s = site(c.now);
	const id: string | undefined = c.source?.id;
	if (c.source) {
		const { schedules: list, pushRotatedAt, ...rest } = c.source;
		const row: SourceRow = {
			...rest,
			name: rest.id,
			...(pushRotatedAt ? { pushRotatedAt } : {}),
			createdAt: c.now,
			updatedAt: c.now,
		};
		if (c.source.kind === "woocommerce") {
			const secretName = pushSecretName(rest.id);
			row.pushSecretName = secretName;
			if (c.secrets.current !== null) {
				s.credentials[secretName] = { kind: "secret", value: c.secrets.current };
			}
			if (c.secrets.previous !== null) {
				s.credentials[`${secretName}-previous`] = { kind: "secret", value: c.secrets.previous };
			}
		} else if (c.secrets.current !== null) {
			const config = rest.config as { auth: string; credentials: Record<string, string> };
			if (config.auth === "token") {
				s.credentials[config.credentials.webhookSecret as string] = {
					kind: "secret",
					value: c.secrets.current,
				};
			} else {
				s.credentials[config.credentials.credential as string] = {
					kind: "oauth2-client",
					profile: "shopify",
					shop: rest.config.shop,
					clientId: "client-id",
					clientSecret: c.secrets.current,
				};
			}
		}
		s.saveCredentials();
		await s.sources.put(row.id, row);
		await s.inbox.kv.set(`push:to:${rest.pushId}`, row.id);
		for (const sch of list as {
			id: string;
			paused: boolean;
			busy: boolean;
			lastTriggerAt: string | null;
		}[]) {
			await s.schedules.put(
				sch.id,
				scheduleRow(sch.id, {
					sourceId: row.id,
					enabled: !sch.paused,
					...(sch.busy ? { current: { jobId: "J-busy", claimedAt: c.now } } : {}),
					...(sch.lastTriggerAt ? { lastTriggerAt: sch.lastTriggerAt } : {}),
				}),
			);
		}
	}
	s.licence.mockResolvedValue(c.licence === "active" ? "active" : "inactive");
	if (id !== undefined) await seedInbox(s.inbox, id, c.before);
	const fetchSpy = vi.spyOn(globalThis, "fetch");
	const res = await post(
		s,
		c.request.query,
		c.request.headers,
		bodyOf(c.request.body),
		c.request.method,
	);
	const { expected } = c;
	expect(res.status, name).toBe(expected.status);
	expect(res.body, name).toBe(expected.body);
	expect(fetchSpy, name).not.toHaveBeenCalled();
	// An HMAC was computed when verify ran and didn't answer "ping".
	const verify = c.source ? s.verify[c.source.kind as "shopify" | "woocommerce"] : null;
	const answers = await Promise.all(
		(verify?.mock.results ?? []).map((r) => r.value as Promise<string>),
	);
	expect(
		answers.some((a) => a !== "ping"),
		`${name}: hmac`,
	).toBe(expected.hmac);
	if (id !== undefined) {
		const rows = s.inbox.hints
			.rowsOf(id)
			.map(({ seq, recordId, receivedAt }) => ({ seq, recordId, receivedAt }));
		expect(rows, `${name}: rows`).toEqual(expected.rows);
		const stored = await s.inbox.kv.get(metaKey(id));
		if (expected.meta === null) expect(stored, `${name}: meta`).toBeNull();
		else
			expect(metaToFixture(await readMeta(s.inbox.deps, id)), `${name}: meta`).toEqual(
				expected.meta,
			);
		expect(await markersOf(s.inbox.kv, id), `${name}: markers`).toEqual(
			await fixtureMarkers(expected.markers),
		);
		const minute = Math.floor(Date.parse(c.now) / 60_000);
		expect((await s.inbox.kv.get(`push:rate:${id}:${minute}`)) ?? 0, `${name}: rate`).toBe(
			expected.rate,
		);
		expect(
			(await s.inbox.kv.get(`push:unverified:${id}:${minute}`)) ?? 0,
			`${name}: unverified`,
		).toBe(expected.unverified);
		for (const mark of expected.marks as {
			schedule: string;
			result: string;
			dueAt: string | null;
		}[]) {
			const row = (await s.schedules.get(mark.schedule)) as ScheduleRow;
			expect(row.due?.at ?? null, `${name}: ${mark.schedule} ${mark.result}`).toBe(mark.dueAt);
		}
		if (expected.marks.length === 0) {
			for (const { data } of (await s.schedules.query({ limit: 20 })).items) {
				expect(data.due, `${name}: ${data.id} unmarked`).toBeUndefined();
			}
		}
	}
	expect(s.warnings.length > 0, `${name}: log`).toBe(expected.log === "warning");
	const seen = [res.body, ...s.warnings].join("\n");
	for (const text of expected.absent as string[])
		expect(seen, `${name}: absent`).not.toContain(text);
}

const RECEIVE_CASES: string[] = [
	"unknown-push-id-401",
	"bad-signature-401",
	"unverified-flood-1mib-valid-202",
	"unverified-over-limit-over-1mib-401-no-hmac",
	"replayed-delivery-200-no-mark",
	"shopify-stale-triggered-at-200",
	"over-rate-existing-hint-no-overflow",
	"woo-previous-secret-within-24h-202",
	"woo-previous-secret-after-24h-401",
	"woo-previous-secret-revoked-401",
	"shopify-update-202",
	"shopify-delete-without-gid-202",
	"woo-ping-200",
	"woo-update-202",
	"woo-variation-update-202",
	"verified-over-rate-202-overflow",
	"shopify-over-1mib-202-overflow",
	"unreadable-body-202-overflow",
	"licence-lapsed-202-held-not-marked",
	"licence-cache-missing-202-held",
	"inbox-full-202-overflow",
	"paused-schedule-not-marked",
	"busy-run-deferred",
	"unresolved-secret-401",
	"push-off-401",
	"malformed-to-401",
	"replayed-over-cap-200-no-overflow",
	"topic-names-no-record-202",
	"joined-delivery-id-not-a-ring-key",
];

afterEach(() => {
	vi.restoreAllMocks();
});

describe("the push route's receive cases (connectors.md §11.3, §11.7)", () => {
	for (const name of RECEIVE_CASES) {
		it(`answers push/receive/${name}`, async () => {
			await replayReceive(name);
		});
	}
});

// ---------------------------------------------------------------------------------------------
// A WooCommerce source with push on, and deliveries built for it.
// ---------------------------------------------------------------------------------------------

const enc = new TextEncoder();

async function wooSite(now = NOW) {
	const s = site(now);
	const secretName = pushSecretName(WOO_SOURCE);
	s.credentials[secretName] = { kind: "secret", value: WOO_SECRET };
	s.saveCredentials();
	await s.sources.put(WOO_SOURCE, {
		id: WOO_SOURCE,
		name: "Shop",
		kind: "woocommerce",
		config: { store: "https://shop.example.com", resource: "products", push: true },
		pushId: WOO_PUSH_ID,
		pushSecretName: secretName,
		createdAt: now,
		updatedAt: now,
	});
	await s.inbox.kv.set(`push:to:${WOO_PUSH_ID}`, WOO_SOURCE);
	await s.schedules.put("A", scheduleRow("A", { sourceId: WOO_SOURCE }));
	s.inbox.kv.calls.length = 0;
	return s;
}

function delivery(
	recordId: number,
	opts: { deliveryId?: string; secret?: string; bytes?: number; badSig?: boolean } = {},
) {
	let text = JSON.stringify({ id: recordId, type: "simple" });
	if (opts.bytes !== undefined) {
		const shell = `{"id":${recordId},"pad":""}`;
		text = `{"id":${recordId},"pad":"${"x".repeat(opts.bytes - shell.length)}"}`;
	}
	const body = enc.encode(text);
	const signature = signShopify(body, opts.secret ?? WOO_SECRET);
	return {
		body,
		headers: {
			"content-type": "application/json",
			"x-wc-webhook-topic": "product.updated",
			"x-wc-webhook-signature": opts.badSig ? signShopify(body, "wrong") : signature,
			"x-wc-webhook-delivery-id": opts.deliveryId ?? `d${recordId}`,
		},
	};
}

const sendWoo = (s: Site, d: ReturnType<typeof delivery>) =>
	post(s, `to=${WOO_PUSH_ID}`, d.headers, d.body);

describe("receivePush", () => {
	beforeEach(() => {
		vi.spyOn(globalThis, "fetch");
	});

	it("an unknown push ID and a bad signature answer the same 401 body", async () => {
		const s = await wooSite();
		const unknown = await post(s, "to=Zml4dHVyZS1wdXNoLWlkOQ", {}, enc.encode("{}"));
		const bad = await sendWoo(s, delivery(1, { badSig: true }));
		expect(unknown).toEqual({ status: 401, body: '{"error":"unauthorized"}' });
		expect(bad).toEqual(unknown);
	});

	it("a valid small delivery during a flood of bad signatures still answers 202", async () => {
		const s = await wooSite();
		for (let i = 0; i < 500; i++) await sendWoo(s, delivery(1, { badSig: true }));
		expect((await sendWoo(s, delivery(2))).status).toBe(202);
		expect((await readMeta(s.inbox.deps, WOO_SOURCE)).overflow).toBe(false);
	});

	it("past 120 failed verifications a minute, a valid 1 MiB body is still verified, and a body over 1 MiB answers 401 without an HMAC", async () => {
		const s = await wooSite();
		for (let i = 0; i < 120; i++) await sendWoo(s, delivery(1, { badSig: true }));
		expect((await sendWoo(s, delivery(2, { bytes: PUSH_ALWAYS_VERIFY_BYTES }))).status).toBe(202);
		const over = await sendWoo(
			s,
			delivery(3, { bytes: PUSH_ALWAYS_VERIFY_BYTES + 1, badSig: true }),
		);
		expect(over.status).toBe(401);
		expect(s.verify.woocommerce).toHaveBeenCalledTimes(121);
	});

	it("the rate counter counts stored hints only", async () => {
		const s = await wooSite();
		await sendWoo(s, delivery(1));
		await sendWoo(s, delivery(1, { deliveryId: "again" })); // pending
		const minute = Math.floor(Date.parse(NOW) / 60_000);
		expect(await s.inbox.kv.get(`push:rate:${WOO_SOURCE}:${minute}`)).toBe(1);
	});

	it("the 601st new hint in a minute answers 202 and sets overflow", async () => {
		const s = await wooSite();
		for (let i = 0; i < 600; i++) await sendWoo(s, delivery(i + 1));
		expect((await readMeta(s.inbox.deps, WOO_SOURCE)).overflow).toBe(false);
		const res = await sendWoo(s, delivery(601));
		expect(res.status).toBe(202);
		expect((await readMeta(s.inbox.deps, WOO_SOURCE)).overflow).toBe(true);
	}, 30_000);

	it("over the rate, a hint already pending adds nothing and never sets overflow", async () => {
		const s = await wooSite();
		for (let i = 0; i < 600; i++) await sendWoo(s, delivery(i + 1));
		await sendWoo(s, delivery(3, { deliveryId: "fresh" }));
		expect((await readMeta(s.inbox.deps, WOO_SOURCE)).overflow).toBe(false);
	}, 30_000);

	it("a replayed delivery ID answers 200 and marks nothing", async () => {
		const s = await wooSite();
		await sendWoo(s, delivery(1));
		const { due: _due, ...row } = (await s.schedules.get("A")) as ScheduleRow;
		await s.schedules.put("A", row);
		const res = await sendWoo(s, delivery(1));
		expect(res).toEqual({ status: 200, body: '{"accepted":0}' });
		expect((await s.schedules.get("A"))?.due).toBeUndefined();
	});

	it("a delivery finds its source by one KV key read", async () => {
		const s = await wooSite();
		await sendWoo(s, delivery(1));
		expect(s.inbox.kv.calls.filter((c) => c.op === "get").map((c) => c.key)).toContain(
			`push:to:${WOO_PUSH_ID}`,
		);
	});

	it("a lapsed licence holds the hint, marks nothing, and answers 202", async () => {
		const s = await wooSite();
		s.licence.mockResolvedValue("inactive");
		expect((await sendWoo(s, delivery(1))).status).toBe(202);
		expect(s.inbox.hints.rowsOf(WOO_SOURCE)).toHaveLength(1);
		expect((await s.schedules.get("A"))?.due).toBeUndefined();
	});

	it("makes no outbound request on any path", async () => {
		const s = await wooSite();
		await sendWoo(s, delivery(1));
		await sendWoo(s, delivery(1, { badSig: true }));
		await post(s, "to=nope", {}, enc.encode(""));
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it("a delivery makes no KV list and no inbox query or count", async () => {
		const s = await wooSite();
		await sendWoo(s, delivery(1));
		expect(s.inbox.kv.count("list")).toBe(0);
		expect(s.inbox.hints.calls).toEqual([]);
	});

	it("a hint delivered during a run is held and marked again when the run ends", async () => {
		const s = await wooSite();
		await s.schedules.put(
			"A",
			scheduleRow("A", { sourceId: WOO_SOURCE, current: { jobId: "J1", claimedAt: NOW } }),
		);
		const { readMark } = await beginRead(s.inbox.deps, WOO_SOURCE);
		expect((await sendWoo(s, delivery(1))).status).toBe(202);
		expect((await s.schedules.get("A"))?.due).toBeUndefined();
		expect((await readMeta(s.inbox.deps, WOO_SOURCE)).seq).toBeGreaterThan(readMark);
	});

	it("answers 401 to a method other than POST, and to a source whose push ID changed", async () => {
		const s = await wooSite();
		expect((await post(s, `to=${WOO_PUSH_ID}`, {}, enc.encode(""), "GET")).status).toBe(401);
		await s.sources.put(WOO_SOURCE, {
			...((await s.sources.get(WOO_SOURCE)) as SourceRow),
			pushId: "Zml4dHVyZS1wdXNoLWlkNw",
		});
		expect((await sendWoo(s, delivery(1))).status).toBe(401);
	});

	it("a body over the receiver's cap sets overflow and still marks", async () => {
		const s = await wooSite();
		s.deps = {
			...s.deps,
			receivers: { ...s.deps.receivers, woocommerce: { ...wooReceiver, maxBytes: 10 } },
		};
		expect((await sendWoo(s, delivery(1))).status).toBe(202);
		expect((await readMeta(s.inbox.deps, WOO_SOURCE)).overflow).toBe(true);
		expect((await s.schedules.get("A"))?.due).toEqual({ at: NOW, push: true });
	});

	it("a verified delivery answers 202 when the inbox kept changing, taking an overflow when it can (review I2)", async () => {
		const s = await wooSite();
		const cas = s.inbox.kv.compareAndSet.bind(s.inbox.kv);
		s.inbox.kv.compareAndSet = async () => ({ applied: false });
		const res = await sendWoo(s, delivery(1));
		expect(res).toEqual({ status: 202, body: '{"accepted":1}' });
		expect(s.warnings.some((w) => w.includes("couldn't be recorded"))).toBe(true);
		expect(s.warnings.join("\n")).not.toContain(WOO_SECRET);
		// The schedule is still marked, so the full refresh comes soon.
		expect((await s.schedules.get("A"))?.due).toEqual({ at: NOW, push: true });
		s.inbox.kv.compareAndSet = cas;
	});

	it("says so when the overflow couldn't be taken either, and masks the secret and push ID (re-review Minors 1, 3)", async () => {
		const s = await wooSite();
		s.inbox.kv.compareAndSet = async () => {
			throw new Error(`write refused for ${WOO_SECRET} at ${WOO_PUSH_ID}`);
		};
		expect(await sendWoo(s, delivery(1))).toEqual({ status: 202, body: '{"accepted":1}' });
		const line = s.warnings.find((w) => w.includes("couldn't be recorded"));
		expect(line).toContain("nor its overflow taken");
		expect(line).not.toContain("full refresh");
		expect(s.warnings.join("\n")).not.toContain(WOO_SECRET);
		expect(s.warnings.join("\n")).not.toContain(WOO_PUSH_ID);
	});

	it("a verified delivery answers 202 when the schedules can't be read, and logs it (review I2)", async () => {
		const s = await wooSite();
		s.schedules.query = async () => {
			throw new Error("the schedules table is locked");
		};
		const res = await sendWoo(s, delivery(1));
		expect(res).toEqual({ status: 202, body: '{"accepted":1}' });
		expect(s.inbox.hints.rowsOf(WOO_SOURCE)).toHaveLength(1);
		expect(s.warnings.some((w) => w.includes("couldn't be marked"))).toBe(true);
	});

	it("a receiver answering something other than record IDs is an unreadable body", async () => {
		const s = await wooSite();
		s.deps = {
			...s.deps,
			receivers: {
				...s.deps.receivers,
				woocommerce: { ...wooReceiver, hints: () => [{ id: 1 }] as never },
			},
		};
		expect((await sendWoo(s, delivery(1))).status).toBe(202);
		expect((await readMeta(s.inbox.deps, WOO_SOURCE)).overflow).toBe(true);
		expect(s.inbox.hints.rowsOf(WOO_SOURCE)).toEqual([]);
	});

	it("an unreadable body's warning names the source, the receiver and the topic only", async () => {
		const s = await wooSite();
		const d = delivery(1);
		const body = enc.encode('{"code":"woocommerce_rest_product_invalid_id","secret":"body-text"}');
		const res = await sendWoo(s, {
			body,
			headers: { ...d.headers, "x-wc-webhook-signature": signShopify(body, WOO_SECRET) },
		});
		expect(res.status).toBe(202);
		expect(s.warnings).toHaveLength(1);
		expect(s.warnings[0]).toContain(WOO_SOURCE);
		expect(s.warnings[0]).toContain("woocommerce");
		expect(s.warnings[0]).toContain('"product.updated"');
		expect(s.warnings[0]).not.toContain("body-text");
	});
});

// ---------------------------------------------------------------------------------------------
// The route declaration, unchanged since 5A.
// ---------------------------------------------------------------------------------------------

const routePost = async (path: string, body: Uint8Array, headers: Record<string, string> = {}) => {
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
	it("the push route is declared with its final options; a site without Pro answers 401", async () => {
		const plugin = createPlugin();
		expect(plugin.routes.push).toMatchObject({
			public: true,
			methods: ["POST"],
			request: { body: "bytes", maxBytes: 8_388_608, headers: [...PUSH_HEADERS] },
			response: "raw",
		});
		expect(plugin.routes.push).not.toHaveProperty("permission");
		const res = await routePost("push?to=Zml4dHVyZS1wdXNoLWlkMQ", new Uint8Array());
		expect(res.status).toBe(401);
		expect(res.body).toEqual({ kind: "text", value: '{"error":"unauthorized"}' });
		expect(res.headers).toContainEqual(["content-type", "application/json"]);
	});

	it("a site without Pro answers 401 to a signed-looking delivery too, reading nothing", async () => {
		const res = await routePost("push?to=S1", new TextEncoder().encode('{"id":1}'), {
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
