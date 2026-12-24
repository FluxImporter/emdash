/**
 * A test-only stand-in for Flux Importer Pro's push (connectors.md §11): the core plugin with a
 * fake source provider of kind `fakepush` and a push receiver for it that signs like
 * WooCommerce (base64 HMAC-SHA256 of the body in `x-wc-webhook-signature`, keyed by the secret
 * the core generates). Its licence is always active. `sites/dev` loads it in place of
 * `fluxImporter()`'s entrypoint through `FLUX_DEV_OAUTH_PROTOCOL`, which names any such module
 * by its absolute path (`tests/integration/push.test.ts`). It imports the package's own source,
 * as `fixtures/oauth-protocol` does.
 */
import {
	createPlugin as createCore,
	type FluxImporterOptions,
	ProviderError,
	type PushReceiver,
	type SourceProvider,
} from "../../../../src/index.js";

const text = new TextDecoder();

async function hmacBase64(secret: string, body: Uint8Array): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const mac = new Uint8Array(
		await crypto.subtle.sign("HMAC", key, body as Uint8Array<ArrayBuffer>),
	);
	let binary = "";
	for (const b of mac) binary += String.fromCharCode(b);
	return btoa(binary);
}

/** A string compare that doesn't stop at the first difference. */
function same(a: string, b: string): boolean {
	let diff = a.length ^ b.length;
	for (let i = 0; i < Math.max(a.length, b.length); i++) {
		diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
	}
	return diff === 0;
}

const receiver: PushReceiver = {
	toggleField: "push",
	maxBytes: 65_536,
	secretOf: () => ({ from: "generated" }),
	deliveryId: ({ headers, bodySha256 }) => {
		const id = headers["x-wc-webhook-delivery-id"];
		return id === undefined ? null : `${id}:${bodySha256}`;
	},
	verify: async ({ body, headers, secrets }) => {
		const signature = headers["x-wc-webhook-signature"];
		if (signature === undefined) return "invalid";
		for (const secret of [secrets.current, secrets.previous]) {
			if (secret !== null && same(await hmacBase64(secret, body), signature)) return "valid";
		}
		return "invalid";
	},
	hints: ({ body }) => {
		const { id } = JSON.parse(text.decode(body)) as { id?: unknown };
		if (typeof id !== "number") throw new Error("no id");
		return [id];
	},
};

/** Stages the IDs its push input yielded, and records `inboxMark` as section 4.3 says. */
const provider: SourceProvider = {
	kind: "fakepush",
	form: {
		label: "Fake push",
		fields: [
			{ name: "feed", label: "Feed", type: "text", required: true },
			{ name: "push", label: "Push changes", type: "boolean" },
		],
	},
	parseConfig(config) {
		const { feed, push } = (config ?? {}) as Record<string, unknown>;
		if (typeof feed !== "string") throw new ProviderError("BAD_CONFIG", "feed must be text");
		return { feed, ...(push === true ? { push: true } : {}) };
	},
	async fetch(input) {
		const ids: (string | number)[] = [];
		if (input.push) for await (const page of input.push.pages()) ids.push(...page);
		const body = new TextEncoder().encode(
			`${JSON.stringify({ url: input.push?.url ?? null, ids, count: input.push?.count ?? 0 })}\n`,
		);
		const staged = await input.stage(body);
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
					configHash: "fixture",
					count: ids.length,
					inboxMark: input.push?.seq ?? 0,
				},
			},
		};
	},
};

export function createPlugin(options: FluxImporterOptions = {}) {
	return createCore(options, {
		sourceProviders: [provider],
		pushReceivers: { fakepush: receiver },
		licenceCached: async () => "active",
	});
}

export default createPlugin;
