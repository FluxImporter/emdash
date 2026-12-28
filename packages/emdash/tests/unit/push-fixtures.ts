/**
 * Shared helpers for the push tests: the fixture folder, fixture time conversion, an inbox over
 * the in-memory fakes, and reference receivers that follow connectors.md §11.7 (the Pro package
 * owns the real ones; these stand in for them in the core's tests).
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { STORAGE } from "../../src/plugin/definition.js";
import {
	type InboxDeps,
	markerHash,
	metaKey,
	type PushHintRow,
	type PushMeta,
	rateKey,
} from "../../src/plugin/push-inbox.js";
import type { ProviderForm, PushReceiver } from "../../src/sources/provider.js";
import { MemoryKv, MemoryPluginKv } from "./fakes.js";

export const pushFixtures = fileURLToPath(
	new URL("../../../../docs/shared/fixtures/push/", import.meta.url),
);
// biome-ignore lint/suspicious/noExplicitAny: fixture JSON is read as data.
export const readPushFixture = (path: string): any =>
	JSON.parse(readFileSync(join(pushFixtures, path), "utf8"));

export type FixtureMeta = Omit<
	PushMeta,
	"inflight" | "lastDeliveryAt" | "lastFailedVerificationAt"
> & {
	inflight: { seq: number; at: string }[];
	lastDeliveryAt: string | null;
	lastFailedVerificationAt: string | null;
};

const ms = (t: string | null) => (t === null ? null : Date.parse(t));
const isoOf = (t: number | null) => (t === null ? null : new Date(t).toISOString());

/** A fixture's meta record (ISO times) as the core stores it (epoch ms). */
export function metaFromFixture(meta: FixtureMeta): PushMeta {
	return {
		...meta,
		inflight: meta.inflight.map((e) => ({ seq: e.seq, at: Date.parse(e.at) })),
		lastDeliveryAt: ms(meta.lastDeliveryAt),
		lastFailedVerificationAt: ms(meta.lastFailedVerificationAt),
	};
}

/** A stored meta record as a fixture writes it. */
export function metaToFixture(meta: PushMeta): FixtureMeta {
	return {
		count: meta.count,
		seq: meta.seq,
		readMark: meta.readMark,
		inflight: meta.inflight.map((e) => ({ seq: e.seq, at: new Date(e.at).toISOString() })),
		overflow: meta.overflow,
		overflowSeq: meta.overflowSeq,
		lastDeliveryAt: isoOf(meta.lastDeliveryAt),
		lastFailedVerificationAt: isoOf(meta.lastFailedVerificationAt),
		recent: [...meta.recent],
	};
}

/** A fake clock. */
export function fakeClock(start: string | number) {
	const clock = { t: typeof start === "string" ? Date.parse(start) : start };
	return {
		now: () => clock.t,
		set: (t: string | number) => {
			clock.t = typeof t === "string" ? Date.parse(t) : t;
		},
		advance: (by: number) => {
			clock.t += by;
		},
	};
}

/** A core KV that records its calls. */
export class CountingKv extends MemoryPluginKv {
	readonly calls: { op: string; key: string }[] = [];
	override async get<T>(key: string) {
		this.calls.push({ op: "get", key });
		return super.get<T>(key);
	}
	override async list(prefix = "") {
		this.calls.push({ op: "list", key: prefix });
		return super.list(prefix);
	}
	count(op: string) {
		return this.calls.filter((c) => c.op === op).length;
	}
}

/** The `pushHints` collection, refusing queries on fields it doesn't index, counting calls. */
export class CountingHints extends MemoryKv<PushHintRow> {
	readonly calls: string[] = [];
	constructor() {
		super(STORAGE.pushHints.indexes);
	}
	override async query(opts: Parameters<MemoryKv<PushHintRow>["query"]>[0]) {
		this.calls.push("query");
		return super.query(opts);
	}
	override async count(where?: Record<string, unknown>) {
		this.calls.push("count");
		return super.count(where);
	}
	rowsOf(sourceId: string): PushHintRow[] {
		return [...this.rows.values()]
			.map((r) => r.value)
			.filter((r) => r.sourceId === sourceId)
			.sort((a, b) => a.seq - b.seq);
	}
}

export interface TestInbox {
	deps: InboxDeps;
	kv: CountingKv;
	hints: CountingHints;
	clock: ReturnType<typeof fakeClock>;
}

export function testInbox(start = "2026-12-01T12:00:00.000Z"): TestInbox {
	const kv = new CountingKv();
	const hints = new CountingHints();
	const clock = fakeClock(start);
	return { deps: { kv, hints, now: clock.now }, kv, hints, clock };
}

/** Seeds an inbox with a fixture's `before`: meta, rows, markers and this minute's counters. */
export async function seedInbox(
	inbox: TestInbox,
	sourceId: string,
	before: {
		meta: FixtureMeta | null;
		rows?: { seq: number; recordId: string | number; receivedAt: string }[] | null;
		markers: { recordId: string | number; seq: number }[];
		rate: number;
		unverified?: number;
	},
): Promise<void> {
	const { kv, hints, clock } = inbox;
	if (before.meta !== null) await kv.set(metaKey(sourceId), metaFromFixture(before.meta));
	for (const row of before.rows ?? []) {
		await hints.put(`${sourceId}:${row.seq}`, { sourceId, ...row });
	}
	for (const m of before.markers) {
		await kv.set(`push:pending:${sourceId}:${await markerHash(m.recordId)}`, { seq: m.seq });
	}
	if (before.rate > 0) await kv.set(rateKey(sourceId, clock.now()), before.rate);
	if (before.unverified) {
		await kv.set(
			`push:unverified:${sourceId}:${Math.floor(clock.now() / 60_000)}`,
			before.unverified,
		);
	}
	kv.calls.length = 0;
	hints.calls.length = 0;
}

/** The inbox's markers of `sourceId`, keyed by hash. */
export async function markersOf(kv: MemoryPluginKv, sourceId: string) {
	const out: Record<string, number> = {};
	for (const item of await kv.list(`push:pending:${sourceId}:`)) {
		out[item.key.slice(`push:pending:${sourceId}:`.length)] = (item.value as { seq: number }).seq;
	}
	return out;
}

/** A fixture's marker list keyed by hash, as `markersOf` answers. */
export async function fixtureMarkers(markers: { recordId: string | number; seq: number }[]) {
	const out: Record<string, number> = {};
	for (const m of markers) out[await markerHash(m.recordId)] = m.seq;
	return out;
}

// ---------------------------------------------------------------------------------------------
// Reference receivers (connectors.md §11.7).
// ---------------------------------------------------------------------------------------------

const DELIVERY_ID = /^[!-+\--~]{1,200}$/;
const BASE64_DIGEST = /^[A-Za-z0-9+/]{43}=$/;

function hmacMatches(body: Uint8Array, secret: string, header: string | undefined): boolean {
	if (header === undefined || !BASE64_DIGEST.test(header) || secret === "") return false;
	const digest = createHmac("sha256", Buffer.from(secret, "utf8")).update(body).digest("base64");
	return timingSafeEqual(Buffer.from(digest), Buffer.from(header));
}

function idSourcesOf(text: string): { body: unknown; ids: WeakMap<object, string> } {
	const ids = new WeakMap<object, string>();
	const body = JSON.parse(text, function (this: object, key, value, context?: { source?: string }) {
		if (key === "id" && context?.source !== undefined) ids.set(this, context.source);
		return value;
	});
	return { body, ids };
}

export const shopifyReceiver: PushReceiver = {
	toggleField: "push",
	maxBytes: 1_048_576,
	secretOf: (config) =>
		config.auth === "token"
			? { from: "secret", field: "webhookSecret" }
			: { from: "credential", field: "credential", key: "clientSecret" },
	deliveryId: ({ headers }) => {
		const header = (name: string) => {
			const v = headers[name];
			return v !== undefined && DELIVERY_ID.test(v) ? v : undefined;
		};
		return header("x-shopify-webhook-id") ?? header("x-shopify-event-id") ?? null;
	},
	triggeredAt: (headers) => {
		const value = headers["x-shopify-triggered-at"];
		if (value === undefined) return null;
		const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(value);
		if (!m) return null;
		const frac = (m[2] ?? ".0").slice(1, 4).padEnd(3, "0");
		const t = Date.parse(`${m[1]}.${frac}${m[3]}`);
		return Number.isNaN(t) ? null : t;
	},
	verify: async ({ body, headers, secrets }) =>
		hmacMatches(body, secrets.current, headers["x-shopify-hmac-sha256"]) ? "valid" : "invalid",
	hints: ({ body, headers, config }) => {
		const types: Record<string, string> = { products: "Product", collections: "Collection" };
		const [resource, action] = (headers["x-shopify-topic"] ?? "").split("/");
		const type = types[resource ?? ""];
		if (!type || !["create", "update", "delete"].includes(action ?? "")) return [];
		if (resource !== config.resource) return [];
		const domain = headers["x-shopify-shop-domain"];
		if (domain !== undefined && domain.toLowerCase() !== String(config.shop).trim().toLowerCase())
			return [];
		const { body: parsed, ids } = idSourcesOf(new TextDecoder().decode(body));
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
			throw new Error("not an object");
		const object = parsed as Record<string, unknown>;
		const gid = object.admin_graphql_api_id;
		if (typeof gid === "string" && new RegExp(`^gid://shopify/${type}/[0-9]+$`).test(gid))
			return [gid];
		const digits = ids.get(object);
		if (typeof object.id === "number" && digits !== undefined && /^[1-9][0-9]*$/.test(digits))
			return [`gid://shopify/${type}/${digits}`];
		throw new Error("no id");
	},
};

/** A WooCommerce form as Pro's (`store` optional there), with the push toggle a receiver needs (§11.6). */
export const wooForm: ProviderForm = {
	label: "WooCommerce",
	fields: [
		{ name: "store", label: "Store", type: "text" },
		{ name: "consumerKey", label: "Consumer key", type: "text" },
		{ name: "consumerSecret", label: "Consumer secret", type: "secret" },
		{ name: "push", label: "Push changes", type: "boolean" },
	],
};

export const wooReceiver: PushReceiver = {
	toggleField: "push",
	maxBytes: 8_388_608,
	secretOf: () => ({ from: "generated" }),
	deliveryId: ({ headers, bodySha256 }) => {
		const v = headers["x-wc-webhook-delivery-id"];
		return v !== undefined && DELIVERY_ID.test(v) ? `${v}:${bodySha256}` : null;
	},
	verify: async ({ body, headers, secrets }) => {
		const signature = headers["x-wc-webhook-signature"];
		if (
			signature === undefined &&
			headers["x-wc-webhook-topic"] === undefined &&
			/^webhook_id=[0-9]{1,20}$/.test(Buffer.from(body).toString("latin1"))
		) {
			return "ping";
		}
		if (hmacMatches(body, secrets.current, signature)) return "valid";
		if (secrets.previous !== null && hmacMatches(body, secrets.previous, signature)) return "valid";
		return "invalid";
	},
	hints: ({ body, headers }) => {
		const topics = ["product.created", "product.updated", "product.deleted", "product.restored"];
		if (!topics.includes(headers["x-wc-webhook-topic"] ?? "")) return [];
		const parsed = JSON.parse(new TextDecoder().decode(body)) as unknown;
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
			throw new Error("not an object");
		const object = parsed as Record<string, unknown>;
		const positive = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
		if (!positive(object.id)) throw new Error("no id");
		if (object.type === "variation") {
			if (positive(object.parent_id)) return [object.parent_id];
			throw new Error("no parent");
		}
		return [object.id];
	},
};

export const sha256 = (body: Uint8Array) => createHash("sha256").update(body).digest("hex");

export function signShopify(body: Uint8Array, secret: string): string {
	return createHmac("sha256", Buffer.from(secret, "utf8")).update(body).digest("base64");
}
