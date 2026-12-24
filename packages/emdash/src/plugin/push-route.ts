import type { PluginRoute } from "emdash";
import { pluginResponse } from "emdash";
import { pluginCollections } from "../emdash/storage.js";
import type { KvCollection } from "../engine/ports.js";
import type { PushReceiver } from "../sources/provider.js";
import type { CredentialSettings } from "./credentials.js";
import {
	failedVerifications,
	type InboxDeps,
	isReplay,
	noteFailedVerification,
	PUSH_ALWAYS_VERIFY_BYTES,
	PUSH_UNVERIFIED_PER_MINUTE,
	pushHintsCollection,
	pushToKey,
	readMeta,
	recordHints,
	recordOverflow,
	SHOPIFY_PUSH_MAX_AGE_MS,
	sha256HexOf,
} from "./push-inbox.js";
import { PUSH_ID, type PushHooks, pushOn, receiverOf, resolvePushSecrets } from "./push-sources.js";
import { cronOf, markDueSoon, schedulesCollection } from "./schedules.js";
import { boundPushOf, pushLicenceOf } from "./services.js";
import { type SourceRow, sourcesCollection } from "./sources.js";
import { redact } from "./summaries.js";

/**
 * The webhook push route (connectors.md §11.3, §11.6): public, `POST` only, bytes up to 8 MiB.
 * Registered in the 5A core release with this declaration; train 5D gives it its handler. Each
 * delivery is checked in §11.3's order: the target by one KV key read, the unverified limit, the
 * receiver's `verify`, replays, the receiver's cap, the hints into the inbox, the cached licence,
 * and the marks. It makes no outbound request. An unknown target, push off, an unresolved
 * secret and a bad signature all answer the same `401`.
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

/** The answers, byte for byte (§11.7 "Answers"). */
const UNAUTHORIZED = { status: 401, body: '{"error":"unauthorized"}' } as const;
const NOTHING_DONE = { status: 200, body: '{"accepted":0}' } as const;
const ACCEPTED = { status: 202, body: '{"accepted":1}' } as const;

export type PushAnswer = typeof UNAUTHORIZED | typeof NOTHING_DONE | typeof ACCEPTED;

export interface PushRequest {
	method: string;
	url: string;
	headers: Readonly<Record<string, string>> | Headers;
	body: Uint8Array;
}

export interface PushRouteDeps {
	inbox: InboxDeps;
	sources: Pick<KvCollection<SourceRow>, "get">;
	credentials: CredentialSettings;
	receivers: Readonly<Record<string, PushReceiver>>;
	/** The extension's cached licence state (`licenceCached`); never the network. */
	licence: () => Promise<"active" | "inactive">;
	markDueSoon: (sourceId: string) => Promise<number>;
	warn: (message: string) => void;
}

/** The declared headers, lower-cased, that the receiver may read. */
function declaredHeaders(given: PushRequest["headers"]): Record<string, string> {
	const entries: [string, string][] =
		given instanceof Headers ? [...given.entries()] : Object.entries(given);
	const out: Record<string, string> = {};
	for (const [name, value] of entries) {
		const key = name.toLowerCase();
		if (PUSH_HEADERS.includes(key)) out[key] = value;
	}
	return out;
}

/** The sender's topic, quoted for a log line: printable ASCII only, 100 characters at most. */
function quotedTopic(headers: Record<string, string>, hide: readonly string[]): string {
	let topic = headers["x-shopify-topic"] ?? headers["x-wc-webhook-topic"] ?? "";
	for (const secret of hide) if (secret !== "") topic = topic.split(secret).join("***");
	return JSON.stringify(topic.replace(/[^\x20-\x7e]/g, "?").slice(0, 100));
}

/** One delivery, through §11.3's steps 1 to 10. */
export async function receivePush(deps: PushRouteDeps, request: PushRequest): Promise<PushAnswer> {
	// 1. Method (EmDash refused a body over 8 MiB before the route ran).
	if (request.method !== "POST") return UNAUTHORIZED;
	// 2. Lookup: one key read; a malformed `to` isn't looked up.
	const to = new URL(request.url).searchParams.get("to") ?? "";
	if (!PUSH_ID.test(to)) return UNAUTHORIZED;
	const sourceId = await deps.inbox.kv.get<string>(pushToKey(to));
	if (typeof sourceId !== "string") return UNAUTHORIZED;
	const row = await deps.sources.get(sourceId);
	const receiver = receiverOf({ receivers: deps.receivers }, row?.kind);
	if (!row || !receiver || row.pushId !== to || !pushOn(receiver, row.config)) return UNAUTHORIZED;
	const config = row.config ?? {};
	const now = deps.inbox.now();
	let secrets: { current: string; previous: string | null } | null;
	try {
		secrets = await resolvePushSecrets(deps.credentials, row, receiver.secretOf(config), now);
	} catch {
		secrets = null;
	}
	if (secrets === null) return UNAUTHORIZED;
	const headers = declaredHeaders(request.headers);
	const { body } = request;
	// 3. Unverified limit: a body over 1 MiB isn't verified during a flood of failures.
	if (
		body.byteLength > PUSH_ALWAYS_VERIFY_BYTES &&
		(await failedVerifications(deps.inbox, sourceId)) >= PUSH_UNVERIFIED_PER_MINUTE
	) {
		return UNAUTHORIZED;
	}
	// 4. Verify: the secrets go to `verify` only.
	const verdict = await receiver.verify({ body, headers, secrets });
	if (verdict === "ping") return NOTHING_DONE;
	if (verdict !== "valid") {
		await noteFailedVerification(deps.inbox, sourceId);
		return UNAUTHORIZED;
	}
	// From here every answer is 2xx (review I2): a storage failure takes an overflow when it
	// can, or is logged, so a sender never disables the webhook over our own errors.
	const hide = [secrets.current, secrets.previous ?? "", to];
	let recorded: PushAnswer | "recorded";
	try {
		recorded = await record(deps, { sourceId, row, receiver, headers, body, config, now, hide });
	} catch (e) {
		const overflow = await recordOverflow(deps.inbox, sourceId, null).then(
			() => true,
			() => false,
		);
		deps.warn(
			overflow
				? `fluximporter: a push delivery to source ${sourceId} couldn't be recorded (${failureOf(e, hide)}); its next fetch is a full refresh`
				: `fluximporter: a push delivery to source ${sourceId} couldn't be recorded, nor its overflow taken (${failureOf(e, hide)}); the hint is lost until the next delivery or scheduled run`,
		);
		recorded = "recorded";
	}
	if (recorded !== "recorded") return recorded;
	try {
		// 8. The cached licence: while inactive the hints wait and nothing is marked.
		if ((await deps.licence()) !== "active") return ACCEPTED;
		// 9. Mark due.
		await deps.markDueSoon(sourceId);
	} catch (e) {
		deps.warn(
			`fluximporter: a push delivery to source ${sourceId} was recorded, but its schedules couldn't be marked (${failureOf(e, hide)}); the next delivery or run marks them`,
		);
	}
	return ACCEPTED;
}

/**
 * A storage failure's text for a log line: its name and message, with the `hide` values (the
 * source's secrets and push ID) masked as `quotedTopic` masks them, then `redact`ed (staged
 * upload IDs and keys), cut to 200 characters.
 */
function failureOf(e: unknown, hide: readonly string[]): string {
	let text = e instanceof Error ? `${e.name}: ${e.message}` : "unknown error";
	for (const secret of hide) if (secret !== "") text = text.split(secret).join("***");
	return redact(text).slice(0, 200);
}

/** A record ID a receiver may give: a string, or a number that JSON keeps exactly. */
const isRecordId = (id: unknown): id is string | number =>
	(typeof id === "string" && id !== "") || (typeof id === "number" && Number.isSafeInteger(id));

/**
 * Steps 5 to 7 of a verified delivery: replays and stale Shopify deliveries (200), the receiver's
 * cap and a body it can't read (an overflow), a delivery naming no record (202, nothing
 * recorded), else the hints. Answers "recorded" when steps 8 and 9 follow.
 */
async function record(
	deps: PushRouteDeps,
	d: {
		sourceId: string;
		row: SourceRow;
		receiver: PushReceiver;
		headers: Record<string, string>;
		body: Uint8Array;
		config: Readonly<Record<string, unknown>>;
		now: number;
		hide: readonly string[];
	},
): Promise<PushAnswer | "recorded"> {
	const { sourceId, receiver, headers, body } = d;
	// 5. Replays, then stale Shopify deliveries.
	const bodySha256 = await sha256HexOf(body);
	const key = receiver.deliveryId({ headers, bodySha256 });
	if (isReplay(await readMeta(deps.inbox, sourceId), key)) return NOTHING_DONE;
	const triggered = receiver.triggeredAt?.(headers) ?? null;
	if (triggered !== null && d.now - triggered > SHOPIFY_PUSH_MAX_AGE_MS) return NOTHING_DONE;
	// 6. The receiver's cap, and a body it can't read: an overflow, which still marks.
	let ids: readonly (string | number)[] | null = null;
	if (body.byteLength <= receiver.maxBytes) {
		try {
			const read: unknown = receiver.hints({ body, headers, config: d.config });
			if (!Array.isArray(read) || !read.every(isRecordId)) throw new Error("not record IDs");
			ids = read;
		} catch {
			// Any throw is a body it can't read; the message may quote the body, so it isn't kept.
			deps.warn(
				`fluximporter: a push delivery to source ${sourceId} (${d.row.kind}) couldn't be read (topic ${quotedTopic(headers, d.hide)}); its next fetch is a full refresh`,
			);
		}
	}
	if (ids === null) {
		await recordOverflow(deps.inbox, sourceId, key);
		return "recorded";
	}
	// 7. A delivery naming no record of the feed records and marks nothing.
	if (ids.length === 0) return ACCEPTED;
	await recordHints(deps.inbox, sourceId, ids, { deliveryId: key });
	return "recorded";
}

function answer(a: PushAnswer) {
	return pluginResponse({
		status: a.status,
		headers: { "content-type": "application/json" },
		body: { kind: "text", value: a.body },
	});
}

/** The route's dependencies over `ctx` and the extension's push hooks. */
function routeDeps(ctx: Parameters<PluginRoute["handler"]>[0], push: PushHooks): PushRouteDeps {
	const inbox: InboxDeps = { kv: ctx.kv, hints: pushHintsCollection(ctx.storage), now: Date.now };
	const warn = (message: string) => ctx.log.warn(message);
	return {
		inbox,
		sources: sourcesCollection(ctx.storage),
		credentials: ctx.settings,
		receivers: push.receivers,
		licence: pushLicenceOf(ctx, push),
		markDueSoon: (sourceId) =>
			markDueSoon(
				{
					schedules: schedulesCollection(ctx.storage),
					jobs: pluginCollections(ctx.storage).jobs,
					cron: cronOf(ctx),
					now: Date.now,
					warn,
				},
				sourceId,
			),
		warn,
	};
}

export const pushRoute: PluginRoute = {
	public: true,
	methods: ["POST"],
	request: { body: "bytes", maxBytes: PUSH_MAX_BYTES, headers: [...PUSH_HEADERS] },
	response: "raw",
	handler: async (ctx) => {
		// A site without Pro (no receivers) answers every delivery the same, reading nothing.
		const push = boundPushOf(ctx);
		if (!push || Object.keys(push.receivers).length === 0) return answer(UNAUTHORIZED);
		// `isView`, not `instanceof`: bytes made in another realm are bytes too.
		const input = ctx.input as unknown;
		const body = ArrayBuffer.isView(input)
			? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
			: new Uint8Array();
		const { request } = ctx;
		return answer(
			await receivePush(routeDeps(ctx, push), {
				method: request.method,
				url: request.url,
				headers: request.headers,
				body,
			}),
		);
	},
};
