import { z } from "astro/zod";
import type { PluginRoute, RouteContext } from "emdash";
import { definePlugin, InvalidCursorError, PluginRouteError } from "emdash";
import { describe, expect, it } from "vitest";
import { JobError } from "../../src/engine/jobs.js";
import { sourceSchema } from "../../src/engine/template.js";
import { fluxImporter } from "../../src/index.js";
import { FLUX_IMPORTER_VERSION } from "../../src/meta.js";
import { createPlugin, STORAGE } from "../../src/plugin/definition.js";
import {
	PLAN_BODY_MAX_BYTES,
	TEMPLATE_BODY_MAX_BYTES,
	toRouteError,
} from "../../src/plugin/routes.js";
import { ServiceError } from "../../src/plugin/service.js";
import { boundProvidersOf } from "../../src/plugin/services.js";

const ROUTES = [
	"sources/sample",
	"sources/paste",
	"sources/push",
	"sources/create",
	"sources/update",
	"sources/delete",
	"sources/get",
	"sources/list",
	"sources/fetch",
	"sources/overview",
	"sources/kinds",
	"credentials/set",
	"oauth/start",
	"oauth/complete",
	"oauth/disconnect",
	"credentials/delete",
	"credentials/list",
	"jobs/create",
	"jobs/next",
	"jobs/get",
	"jobs/list",
	"jobs/summaries",
	"presets/apply",
	"presets/list",
	"jobs/clear-dry-runs",
	"jobs/pause",
	"jobs/resume",
	"jobs/cancel",
	"jobs/retry",
	"jobs/rollback",
	"jobs/records",
	"jobs/log.csv",
	"jobs/plan",
	"jobs/start",
	"jobs/step",
	"jobs/status",
	"schema/apply",
	"templates/list",
	"templates/get",
	"templates/create",
	"templates/update",
	"templates/dismiss-publish-warning",
	"templates/delete",
	"templates/export",
	"templates/import",
	"templates/suggest",
	"schedules/create",
	"schedules/list",
	"schedules/update",
	"schedules/delete",
	"schedules/run",
	"schedules/overview",
	"schedules/fence",
	"schedules/trigger-token",
	"entries/info",
];
const UPLOAD_ID = `01JZ0000000000000000000000${"0".repeat(32)}`;

describe("createPlugin", () => {
	const plugin = createPlugin();

	it('caps the overview routes\' bodies at 16 KiB (spec "The deferred read tools")', () => {
		for (const name of ["sources/overview", "schedules/overview"]) {
			expect(plugin.routes[name], name).toMatchObject({
				methods: ["POST"],
				request: { body: "json", maxBytes: 16 * 1024 },
			});
			expect(plugin.routes[name]?.input?.safeParse({ cursor: "x", extra: 1 }).success).toBe(false);
			expect(plugin.routes[name]?.input?.safeParse({}).success).toBe(true);
		}
	});

	it("declares the M6c routes as strict JSON POST routes, with a 2 MiB body for jobs/plan", () => {
		expect(PLAN_BODY_MAX_BYTES).toBe(2 * 1024 * 1024);
		expect(plugin.routes["jobs/plan"]?.request).toEqual({
			body: "json",
			maxBytes: PLAN_BODY_MAX_BYTES,
		});
		for (const name of ["jobs/start", "jobs/step", "jobs/status"]) {
			expect(plugin.routes[name], name).not.toHaveProperty("request");
		}
		// isJsonPostRouteContract (@emdash-cms/plugin-types dist/index.js:94-96, not a dependency
		// of this package): no raw response, POST allowed, a JSON body if one is declared.
		for (const name of ["jobs/plan", "jobs/start", "jobs/step", "jobs/status"]) {
			const route = plugin.routes[name]!;
			expect(route.methods, name).toEqual(["POST"]);
			expect(route, name).not.toHaveProperty("response");
			expect(route.request?.body ?? "json", name).toBe("json");
		}
		const input = (name: string) => plugin.routes[name]!.input!;
		const plan = { templateId: "T1", text: "sku\nA\n" };
		expect(input("jobs/plan").safeParse(plan).success).toBe(true);
		expect(input("jobs/plan").safeParse({ templateId: "T1", sourceId: "S1" }).success).toBe(true);
		for (const bad of [
			{ templateId: "T1" },
			{ ...plan, sourceId: "S1" },
			{ ...plan, missing: false },
			{ ...plan, journal: false },
			{ ...plan, text: "" },
			{ ...plan, batchSize: 0 },
			{ ...plan, batchSize: 501 },
			{ ...plan, batchSize: 1.5 },
			{ ...plan, budgetMs: 499 },
			{ ...plan, budgetMs: 25_001 },
		]) {
			expect(input("jobs/plan").safeParse(bad).success, JSON.stringify(bad)).toBe(false);
		}
		expect(input("jobs/start").safeParse({ dryRunId: "D1", batchSize: 5 }).success).toBe(true);
		expect(input("jobs/start").safeParse({ dryRunId: "D1", publish: true }).success).toBe(false);
		expect(input("jobs/step").safeParse({ id: "J1", extra: 1 }).success).toBe(false);
		const status = { id: "J1", records: "planned", cursor: "c1" };
		expect(input("jobs/status").safeParse(status).success).toBe(true);
		expect(input("jobs/status").safeParse({ id: "J1", records: "nope" }).success).toBe(false);
		expect(input("jobs/status").safeParse({ ...status, extra: 1 }).success).toBe(false);
		const edges = { batchSize: 1, budgetMs: 500 };
		expect(input("jobs/plan").safeParse({ ...plan, ...edges }).success).toBe(true);
		expect(
			input("jobs/plan").safeParse({ ...plan, batchSize: 500, budgetMs: 25_000 }).success,
		).toBe(true);
		expect(input("jobs/start").safeParse({ dryRunId: "D1", batchSize: 0 }).success).toBe(false);
		expect(input("jobs/start").safeParse({ dryRunId: "D1", budgetMs: 25_001 }).success).toBe(false);
	});

	it("declares the M7b routes with strict inputs, fence capped at 16 KiB", () => {
		const summaries = plugin.routes["jobs/summaries"]!.input!;
		const fence = plugin.routes["schedules/fence"]!.input!;
		expect(summaries.safeParse({ dryRun: false, extra: 1 }).success).toBe(false);
		expect(fence.safeParse({ x: 1 }).success).toBe(false);
		for (const ok of [{}, { dryRun: true }, { cursor: "c" }]) {
			expect(summaries.safeParse(ok).success, JSON.stringify(ok)).toBe(true);
		}
		expect(summaries.safeParse({ dryRun: "yes" }).success).toBe(false);
		expect(summaries.safeParse({ cursor: "" }).success).toBe(false);
		expect(fence.safeParse({}).success).toBe(true);
		expect(plugin.routes["jobs/summaries"]).toMatchObject({ methods: ["POST"] });
		expect(plugin.routes["schedules/fence"]).toMatchObject({
			methods: ["POST"],
			request: { body: "json", maxBytes: 16 * 1024 },
		});
	});

	it("declares every API route with import:execute, but for the public push trigger", () => {
		expect(Object.keys(plugin.routes).sort()).toEqual(
			[...ROUTES, "schedules/trigger", "oauth/callback", "push"].sort(),
		);
		for (const name of ROUTES) expect(plugin.routes[name]?.permission).toBe("import:execute");
		// Wave 5: the sign-in callback and the dormant push route are public, with no permission.
		for (const name of ["oauth/callback", "push"]) {
			expect(plugin.routes[name]).toMatchObject({ public: true, response: "raw" });
			expect(plugin.routes[name]).not.toHaveProperty("permission");
		}
		// Task 33: checked by its token alone; no role, so no permission.
		expect(plugin.routes["schedules/trigger"]).toMatchObject({ public: true, methods: ["POST"] });
		expect(plugin.routes["schedules/trigger"]).not.toHaveProperty("permission");
		expect(plugin.routes["jobs/log.csv"]).toMatchObject({ methods: ["GET"], response: "raw" });
		expect(plugin.routes["jobs/next"]?.methods).toEqual(["POST"]);
		expect(plugin.routes["sources/paste"]).toMatchObject({
			methods: ["POST"],
			request: { body: "json", maxBytes: 1024 * 1024 },
		});
	});

	it("sets FLUX_IMPORTER_VERSION to 0.11.2", () => {
		expect(FLUX_IMPORTER_VERSION).toBe("0.11.2");
	});

	it("declares the React admin entry, then Imports and New import in one Imports folder (M7b)", () => {
		expect(fluxImporter().adminEntry).toBe("@fluximporter/emdash/admin");
		expect(plugin.admin.entry).toBe("@fluximporter/emdash/admin");
		// The home first: the plugin's root opens the first page (Fact V1).
		expect(plugin.admin.pages).toEqual([
			{ path: "/imports", label: "Imports", icon: "clock-counter-clockwise", group: "Imports" },
			{ path: "/import", label: "New import", icon: "upload-simple", group: "Imports" },
		]);
	});

	it("declares the storage indexes the queries use", () => {
		expect(plugin.storage).toEqual(STORAGE);
		expect(STORAGE.records.indexes).toEqual([
			"jobId",
			["jobId", "status"],
			["jobId", "seq"],
			["jobId", "status", "seq"],
			["jobId", "sourceKey"],
			["jobId", "facet", "seq"],
			["entryId", "updatedAt"],
		]);
		expect(STORAGE.jobs.indexes).toEqual([
			"status",
			"createdAt",
			"uploadId",
			"sourceUploadId",
			["templateId", "createdAt"],
			["scheduled", "status", "createdAt"],
			["feedSourceId", "status"],
			["dryRun", "createdAt"],
		]);
		expect(STORAGE.schedules.indexes).toEqual(["name", "templateId", "sourceId"]);
		expect(STORAGE.templates.indexes).toEqual(["name", "collection", "owner"]);
		expect(STORAGE.links.indexes).toEqual(["entryId", ["owner", "collection", "locale"], "parent"]);
		expect(STORAGE.sources.indexes).toEqual(["name", "createdAt"]);
		expect(STORAGE.media.indexes).toEqual(["jobId", "mediaId"]);
		expect(STORAGE.journal.indexes).toEqual(["jobId", ["jobId", "seq"]]);
		expect(STORAGE.journalMedia.indexes).toEqual(["jobId", ["jobId", "seq"]]);
	});

	it("has the retention setting, the activate hook and the cron hook", () => {
		expect(plugin.admin.settingsSchema?.retentionDays).toMatchObject({
			type: "number",
			default: 30,
			min: 0,
		});
		expect(plugin.admin.settingsSchema?.credentials).toMatchObject({ type: "secret" });
		expect(plugin.hooks["plugin:activate"]).toBeDefined();
		expect(plugin.hooks.cron?.timeout).toBe(180_000);
		expect(plugin.admin.settingsSchema?.retentionDays).toMatchObject({
			description:
				"Job records and staged source files older than this are deleted hourly. 0 deletes them at the next hourly run.",
		});
		expect(plugin.capabilities).toEqual([
			"content:read",
			"content:write",
			"content:publish",
			"content:restore",
			"schema:read",
			"taxonomies:write",
			"bylines:read",
			"media:write",
			"users:read",
			// M6d: disclosure only; provider calls, URL sources and media use net.ts, not ctx.http.
			"network:request:unrestricted",
			// Task 31: gates ctx.email, for a schedule's summaries and alerts.
			"email:send",
			// definePlugin adds the read capabilities that taxonomies:write and media:write imply,
			// and network:request for the unrestricted one (emdash src/plugins/types.ts:94).
			"taxonomies:read",
			"media:read",
			"network:request",
		]);
	});

	it("declares the four AI settings after the existing two, with the spec's texts (M6d)", () => {
		const schema = plugin.admin.settingsSchema ?? {};
		expect(Object.keys(schema)).toEqual([
			"credentials",
			"retentionDays",
			"aiProvider",
			"aiApiKey",
			"aiModel",
			"aiBaseUrl",
		]);
		expect(schema.aiProvider).toEqual({
			type: "select",
			label: "Mapping suggestions",
			description:
				"When set, Suggest mapping sends to this provider: the target collection's name and label; the names, labels, types, required flags and short option lists of the fields name matching did not settle; the column or path names of the sample; and up to 5 sample records, each value cut to 200 characters, fewer when the data is large. With Anthropic, the SDK also sends its client details (SDK version, OS, runtime). It never sends IDs, source URLs, credentials or user details. The provider's own data policy applies. At most 30 suggestions an hour use the provider; name matching is always available.",
			options: [
				{ value: "none", label: "None (name matching only)" },
				{ value: "anthropic", label: "Anthropic (Claude)" },
				{ value: "openai-compatible", label: "OpenAI-compatible endpoint" },
			],
			default: "none",
		});
		expect(schema.aiApiKey).toEqual({
			type: "secret",
			label: "Provider API key",
			description:
				"The key for the provider above. Stored encrypted; needs EMDASH_ENCRYPTION_KEY. Clear it here to remove it. Use a key you can revoke, with a spending limit: with claude-opus-5-5 one suggestion can cost up to about $0.40, billed even when it times out.",
		});
		expect(schema.aiModel).toEqual({
			type: "string",
			label: "Model",
			description:
				"Leave empty to use claude-opus-5-5 with Anthropic. Required for an OpenAI-compatible endpoint, as that endpoint names it.",
			default: "",
		});
		expect(schema.aiBaseUrl).toEqual({
			type: "url",
			label: "OpenAI-compatible base URL",
			description:
				"Only for an OpenAI-compatible endpoint: the URL before /chat/completions. Must be https on a public host. The endpoint must support JSON-schema response formats.",
			placeholder: "https://api.example.com/v1",
		});
	});

	it("caps templates/suggest at 2 MiB and refuses what SUGGEST_INPUT refuses", () => {
		expect(plugin.routes["templates/suggest"]).toMatchObject({
			methods: ["POST"],
			request: { body: "json", maxBytes: 2 * 1024 * 1024 },
		});
		const input = plugin.routes["templates/suggest"]!.input!;
		const ok = { collection: "products", locale: "en", text: "a\n1" };
		expect(input.safeParse(ok).success).toBe(true);
		expect(
			input.safeParse({ collection: "products", templateId: "T1", uploadId: UPLOAD_ID }).success,
		).toBe(true);
		for (const bad of [
			{ ...ok, uploadId: UPLOAD_ID },
			{ collection: "products", locale: "en" },
			{ ...ok, collection: "Products" },
			{ ...ok, templateRevision: 1 },
			{ collection: "products", text: "a", templateId: "T1", template: {} },
			{ collection: "products", text: "a", template: {}, source: { format: "csv" } },
			{ collection: "products", text: "a" },
			{ ...ok, extra: 1 },
			{ ...ok, text: "" },
			{ ...ok, ai: "no" },
		]) {
			expect(input.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
		}
	});

	it("takes templates/suggest hints shaped like a provider form's suggest, and refuses anything else", () => {
		const input = plugin.routes["templates/suggest"]!.input!;
		const ok = { collection: "products", locale: "en", text: "a\n1" };
		for (const hints of [
			{},
			{ key: "_id" },
			{ referenceMatch: "id" },
			{ referenceMatch: "slug" },
			{ key: "_id", referenceMatch: "key" },
			// Wave 3: suggest.html, the keys whose values are HTML.
			{ key: "_id", html: ["_content"] },
			{ html: [] },
			{ html: ["`Body.html`", "_content"] },
			// Wave 6: suggest.translationOf, accepted and ignored (the wizard proposes the row).
			{ key: "_id", referenceMatch: "key", translationOf: "_id" },
			{ translationOf: "x".repeat(256) },
		]) {
			expect(input.safeParse({ ...ok, hints }).success, JSON.stringify(hints)).toBe(true);
		}
		for (const hints of [
			null,
			"_id",
			[],
			{ key: "" },
			{ key: 5 },
			{ key: "x".repeat(1025) },
			{ referenceMatch: "name" },
			{ referenceMatch: null },
			{ html: "_content" },
			{ html: [""] },
			{ html: [5] },
			{ html: ["x".repeat(1025)] },
			{ html: Array.from({ length: 1001 }, (_, i) => `k${i}`) },
			{ key: "_id", other: true },
			{ translationOf: "" },
			{ translationOf: 5 },
			{ translationOf: "x".repeat(257) },
		]) {
			expect(input.safeParse({ ...ok, hints }).success, JSON.stringify(hints)).toBe(false);
		}
	});

	it("validates route input with Zod", () => {
		const create = plugin.routes["jobs/create"]!.input!;
		expect(create.safeParse({ uploadId: UPLOAD_ID, template: {}, dryRun: true }).success).toBe(
			true,
		);
		expect(create.safeParse({ uploadId: "../x", template: {}, dryRun: true }).success).toBe(false);
		expect(create.safeParse({ uploadId: UPLOAD_ID, template: {} }).success).toBe(false);
		const sample = plugin.routes["sources/sample"]!.input!;
		expect(sample.safeParse({ uploadId: UPLOAD_ID, n: 21 }).success).toBe(false);
		expect(sample.parse({ uploadId: UPLOAD_ID })).toEqual({ uploadId: UPLOAD_ID, n: 5 });
		expect(
			sample.safeParse({ uploadId: UPLOAD_ID, source: { format: "xml", records: "feed/item" } })
				.success,
		).toBe(true);
		expect(sample.safeParse({ uploadId: UPLOAD_ID, source: { format: "yaml" } }).success).toBe(
			false,
		);
		expect(
			sample.safeParse({ uploadId: UPLOAD_ID, source: { format: "xlsx", sheet: 2, headerRow: 3 } })
				.success,
		).toBe(true);
		const paste = plugin.routes["sources/paste"]!.input!;
		expect(paste.safeParse({ format: "json", text: "[]" }).success).toBe(true);
		expect(paste.safeParse({ format: "yaml", text: "x" }).success).toBe(false);
		expect(paste.safeParse({ format: "csv" }).success).toBe(false);
		expect(plugin.routes["jobs/get"]!.input!.safeParse({ id: "a/b" }).success).toBe(false);
		expect(
			plugin.routes["jobs/records"]!.input!.safeParse({ id: "J1", status: "bogus" }).success,
		).toBe(false);
		for (const route of ["jobs/records", "jobs/log.csv"]) {
			for (const status of ["filtered", "reverted"]) {
				expect(plugin.routes[route]!.input!.safeParse({ id: "J1", status }).success).toBe(true);
			}
		}
	});

	it("takes exactly one of uploadId and sourceId in jobs/create", () => {
		const create = plugin.routes["jobs/create"]!.input!;
		const base = { template: {}, dryRun: false };
		expect(create.safeParse({ ...base, uploadId: UPLOAD_ID }).success).toBe(true);
		expect(create.safeParse({ ...base, sourceId: "01JZSRC", force: true }).success).toBe(true);
		expect(create.safeParse({ ...base }).success).toBe(false);
		expect(create.safeParse({ ...base, uploadId: UPLOAD_ID, sourceId: "01JZSRC" }).success).toBe(
			false,
		);
		expect(create.safeParse({ ...base, sourceId: "a/b" }).success).toBe(false);
	});

	it("accepts the journal option in jobs/create, and only a boolean", () => {
		const create = plugin.routes["jobs/create"]!.input!;
		const base = { template: {}, dryRun: false, uploadId: UPLOAD_ID };
		expect(create.parse({ ...base, journal: false })).toMatchObject({ journal: false });
		expect(create.safeParse({ ...base, journal: "no" }).success).toBe(false);
	});

	it("validates schema/apply input, refusing required, unique, defaults and validation", () => {
		const apply = plugin.routes["schema/apply"]!.input!;
		const field = { slug: "stage", type: "select", options: ["draft"], label: "Stage" };
		expect(apply.safeParse({ collection: "products", fields: [field] }).success).toBe(true);
		expect(apply.safeParse({ template: {}, addOptions: true, dryRun: true }).success).toBe(true);
		expect(apply.safeParse({ collection: "products" }).success).toBe(false);
		expect(apply.safeParse({ fields: [field], template: {} }).success).toBe(false);
		expect(apply.safeParse({ collection: "products", fields: [] }).success).toBe(false);
		expect(
			apply.safeParse({ collection: "products", fields: Array.from({ length: 101 }, () => field) })
				.success,
		).toBe(false);
		for (const extra of [
			{ required: true },
			{ unique: true },
			{ defaultValue: "draft" },
			{ validation: { options: ["x"] } },
		]) {
			expect(
				apply.safeParse({ collection: "products", fields: [{ ...field, ...extra }] }).success,
			).toBe(false);
		}
		for (const type of ["reference", "repeater", "blocks"]) {
			expect(
				apply.safeParse({ collection: "products", fields: [{ slug: "x", type }] }).success,
			).toBe(false);
		}
		for (const type of ["image", "file", "portableText"]) {
			expect(
				apply.safeParse({ collection: "products", fields: [{ slug: "x", type }] }).success,
			).toBe(true);
		}
		expect(apply.safeParse({ collection: "products", fields: [field], extra: 1 }).success).toBe(
			false,
		);
	});

	it("validates source input", () => {
		const createSource = plugin.routes["sources/create"]!.input!;
		expect(createSource.safeParse({ name: "Feed", url: "https://x.example/f.csv" }).success).toBe(
			true,
		);
		expect(createSource.safeParse({ name: "", url: "https://x.example/" }).success).toBe(false);
		expect(createSource.safeParse({ name: "x".repeat(101), url: "https://x/" }).success).toBe(
			false,
		);
		expect(
			createSource.safeParse({ name: "Feed", url: `https://x.example/${"a".repeat(2048)}` })
				.success,
		).toBe(false);
		expect(
			createSource.safeParse({ name: "Feed", url: "https://x/", credential: "Bad Name" }).success,
		).toBe(false);
		const update = plugin.routes["sources/update"]!.input!;
		expect(update.safeParse({ id: "S1", credential: null }).success).toBe(true);
		expect(update.safeParse({ id: "S1", credential: "supplier" }).success).toBe(true);
	});

	it("validates credential input", () => {
		const set = plugin.routes["credentials/set"]!.input!;
		const ok = { name: "supplier-1", header: "Authorization", value: "Bearer abc" };
		expect(set.safeParse(ok).success).toBe(true);
		expect(set.safeParse({ ...ok, header: "X-Api-Key" }).success).toBe(true);
		for (const name of ["", "Supplier", "a_b", "a".repeat(65)]) {
			expect(set.safeParse({ ...ok, name }).success, name).toBe(false);
		}
		for (const header of [
			"Host",
			"cookie",
			"Content-Length",
			"Transfer-Encoding",
			"Connection",
			"Keep-Alive",
			"Upgrade",
			"TE",
			"Proxy-Authorization",
			"If-None-Match",
			"Bad Header",
			"X:Y",
			"",
		]) {
			expect(set.safeParse({ ...ok, header }).success, header).toBe(false);
		}
		for (const value of ["", "a\r\nX-Injected: 1", "line\nbreak", "a".repeat(4097), "tab\u0000"]) {
			expect(set.safeParse({ ...ok, value }).success, JSON.stringify(value)).toBe(false);
		}
		expect(set.safeParse({ ...ok, value: "a".repeat(4096) }).success).toBe(true);
	});

	it("parses the secret shape first, so a stray header cannot make it a header", () => {
		const set = plugin.routes["credentials/set"]!.input!;
		const parsed = set.parse({ name: "sftp-key", kind: "secret", header: "X-Key", value: "abc" });
		expect(parsed).toEqual({ name: "sftp-key", kind: "secret", value: "abc" });
		expect(set.safeParse({ name: "k", kind: "secret", value: "a\u0000b" }).success).toBe(false);
		expect(set.safeParse({ name: "k", kind: "secret", value: "a".repeat(16_385) }).success).toBe(
			false,
		);
	});

	it("never echoes a credential value in a validation error", () => {
		const set = plugin.routes["credentials/set"]!.input!;
		const result = set.safeParse({
			name: "supplier",
			header: "Authorization",
			value: "Bearer top-secret\n",
		});
		expect(result.success).toBe(false);
		// EmDash answers an invalid body with z.formatError(error) (emdash src/plugins/routes.ts:247-257).
		const body = JSON.stringify(z.formatError(result.error!));
		expect(body).toContain("printable ASCII");
		expect(body).not.toContain("top-secret");
	});

	it("accepts and rejects the same source blocks as the template schema", () => {
		const sample = plugin.routes["sources/sample"]!.input!;
		const inputs: unknown[] = [
			{},
			{ format: "csv" },
			{ format: "json" },
			{ format: "jsonl" },
			{ format: "xml", records: "feed/item" },
			{ format: "json", records: "data.items" },
			{ format: "csv", filter: "Price > 0" },
			{ format: "xml", records: "feed/item", filter: "`@sku` != ''" },
			{ format: "xlsx" },
			{ format: "xlsx", sheet: "Products", headerRow: 2, filter: "Price > 0" },
			{ format: "xlsx", sheet: 3 },
			{ format: "xlsx", sheet: "" },
			{ format: "xlsx", sheet: "x".repeat(101) },
			{ format: "xlsx", sheet: 0 },
			{ format: "xlsx", sheet: 2.5 },
			{ format: "xlsx", headerRow: 0 },
			{ format: "xlsx", headerRow: 1_048_577 },
			{ format: "xlsx", headerRow: "2" },
			{ format: "json", filter: "" },
			{ format: "json", filter: 5 },
			{ format: "yaml" },
			{ format: "json", records: "" },
			{ format: "json", records: 5 },
			{ format: "json", extra: true },
			{ format: null },
			"json",
			{ format: "json", records: "items", paging: { kind: "link" } },
			{ format: "jsonl", paging: { kind: "next", path: "meta.next", maxPages: 1000 } },
			{ format: "json", paging: { kind: "page", param: "p", start: 0 } },
			{ format: "json", paging: { kind: "offset", param: "o", size: 100, sizeParam: "n" } },
			{ format: "json", paging: { kind: "offset", param: "o", size: 100 } },
			{ format: "csv", paging: { kind: "link" } },
			{ format: "xml", records: "feed/item", paging: { kind: "link" } },
			{ format: "json", paging: { type: "link" } },
			{ format: "json", paging: { kind: "link", path: "x" } },
			{ format: "json", paging: { kind: "next" } },
			{ format: "json", paging: { kind: "next", path: "" } },
			{ format: "json", paging: { kind: "page", param: "" } },
			{ format: "json", paging: { kind: "page", param: "p", start: -1 } },
			{ format: "json", paging: { kind: "offset", param: "o", size: 10_001 } },
			{ format: "json", paging: { kind: "offset", param: "o", size: 0 } },
			{ format: "json", paging: { kind: "offset", param: "o", size: 5, sizeParam: "o" } },
			{ format: "json", paging: { kind: "link", maxPages: 1001 } },
			{ format: "json", paging: { kind: "link", maxPages: 0 } },
			{ format: "json", paging: "link" },
			{ format: "jsonl", paging: { kind: "next", path: "n" } },
			{ format: "jsonl", paging: { kind: "link" } },
			{ format: "json", paging: { kind: "page", param: "p", path: "x" } },
		];
		for (const source of inputs) {
			expect(
				sample.safeParse({ uploadId: UPLOAD_ID, source }).success,
				JSON.stringify(source),
			).toBe(sourceSchema.safeParse(source).success);
		}
	});

	it("maps a source error code into the route error details", () => {
		const fromJob = toRouteError(
			new JobError("invalid_source", "bad", ["x at byte 0"], "xml_dtd_not_allowed"),
		);
		expect(fromJob).toMatchObject({
			code: "INVALID_SOURCE",
			details: { problems: ["x at byte 0"], code: "xml_dtd_not_allowed" },
		});
		const fromService = toRouteError(
			new ServiceError("INVALID_SOURCE", "bad", 400, { code: "csv_syntax" }),
		);
		expect(fromService).toMatchObject({ code: "INVALID_SOURCE", details: { code: "csv_syntax" } });
	});

	it("declares the M6a routes as JSON POST routes that pass definePlugin's MCP route checks (spec F10)", () => {
		const later = ["templates/suggest", "templates/dismiss-publish-warning"];
		const names = ROUTES.filter((r) => r.startsWith("templates/") && !later.includes(r));
		expect(names).toHaveLength(7);
		for (const name of names) {
			expect(plugin.routes[name], name).toMatchObject({
				methods: ["POST"],
				permission: "import:execute",
			});
			expect(plugin.routes[name]).not.toHaveProperty("response");
		}
		const tools = (routes: string[]) =>
			Object.fromEntries(
				routes.map((route) => [
					route.replace(/\W/g, "_"),
					{ description: route, route, input: z.object({}) },
				]),
			);
		const define = (routes: string[]) =>
			definePlugin({
				id: "probe-m6a",
				version: "0.0.1",
				routes: plugin.routes,
				mcp: { tools: tools(routes) },
			});
		// jobs/create and schema/apply declare request: { body: "json" } (their body cap), as do
		// templates/create, update and import: still JSON POST routes.
		expect(() =>
			define([...names, "jobs/create", "jobs/list", "schema/apply", "sources/paste"]),
		).not.toThrow();
		// The check bites: the raw log route can never be a tool, nor a route whose body is not JSON.
		expect(() => define(["jobs/log.csv"])).toThrow("cannot reference a raw response route");
		const textBody = {
			...plugin.routes["templates/create"]!,
			request: { body: "text" as const },
		};
		expect(() =>
			definePlugin({
				id: "probe-m6a",
				version: "0.0.1",
				routes: { ...plugin.routes, "templates/create": textBody },
				mcp: { tools: tools(["templates/create"]) },
			}),
		).toThrow("must reference a POST-compatible JSON route");
	});

	it("caps the JSON body of every route that takes a template at 2 MiB, and no other template route", () => {
		expect(TEMPLATE_BODY_MAX_BYTES).toBe(2 * 1024 * 1024);
		const capped = [
			"jobs/create",
			"schema/apply",
			"templates/create",
			"templates/update",
			"templates/import",
		];
		for (const name of capped) {
			expect(plugin.routes[name]?.request, name).toEqual({
				body: "json",
				maxBytes: TEMPLATE_BODY_MAX_BYTES,
			});
		}
		for (const name of [
			"templates/list",
			"templates/get",
			"templates/delete",
			"templates/export",
		]) {
			expect(plugin.routes[name], name).not.toHaveProperty("request");
		}
	});

	it("validates the template route inputs", () => {
		const input = (name: string) => plugin.routes[name]!.input!;
		const t = { version: 1 };
		const create = input("templates/create");
		expect(create.safeParse({ name: "Feed", template: t }).success).toBe(true);
		expect(
			create.safeParse({ name: "Feed", description: "x".repeat(2000), template: t }).success,
		).toBe(true);
		expect(
			create.safeParse({ name: "Feed", description: "x".repeat(2001), template: t }).success,
		).toBe(false);
		for (const name of ["", "x".repeat(101), " Feed", "Feed\u200d"]) {
			expect(create.safeParse({ name, template: t }).success, JSON.stringify(name)).toBe(false);
		}
		// The caller cannot set the author: unknown keys are stripped.
		expect(create.parse({ name: "Feed", template: t, createdBy: "mallory" })).not.toHaveProperty(
			"createdBy",
		);
		const update = input("templates/update");
		expect(update.safeParse({ id: "T1", revision: 1, description: null }).success).toBe(true);
		expect(update.safeParse({ id: "T1", revision: 1 }).success).toBe(false);
		expect(update.safeParse({ id: "T1", name: "x" }).success).toBe(false);
		expect(update.safeParse({ id: "T1", revision: 0, name: "x" }).success).toBe(false);
		expect(input("templates/delete").safeParse({ id: "T1" }).success).toBe(false);
		expect(input("templates/delete").safeParse({ id: "T1", revision: 2 }).success).toBe(true);
		expect(input("templates/get").safeParse({ id: "a/b" }).success).toBe(false);
		const imp = input("templates/import");
		expect(imp.safeParse({ file: {}, owner: "shop-2" }).success).toBe(true);
		expect(imp.safeParse({ file: {}, owner: "shop feed" }).success).toBe(false);
		expect(imp.safeParse({ file: {}, name: "Feed " }).success).toBe(false);
		const remap = { collection: "books", locale: "en", fields: { post_title: "title" } };
		expect(imp.safeParse({ file: {}, remap }).success).toBe(true);
		expect(
			imp.safeParse({
				file: {},
				remap: {
					...remap,
					fields: { a: null, b: { to: "body", mapping: { type: "text", from: "x" } } },
					taxonomies: { "book-format": "format", old: null },
					updateFields: ["title"],
				},
			}).success,
		).toBe(true);
		for (const bad of [
			{ locale: "en", fields: {} },
			{ ...remap, fields: { a: 5 } },
			{ ...remap, fields: { a: { to: "body" } } },
			{ ...remap, taxonomies: { a: { to: "b" } } },
			{ ...remap, updateFields: [] },
		]) {
			expect(imp.safeParse({ file: {}, remap: bad }).success, JSON.stringify(bad)).toBe(false);
		}
		expect(input("templates/list").safeParse({ collection: "products" }).success).toBe(true);
	});

	it("takes exactly one of template and templateId in jobs/create, and of fields, template and templateId in schema/apply", () => {
		const create = plugin.routes["jobs/create"]!.input!;
		const base = { uploadId: UPLOAD_ID, dryRun: false };
		expect(create.safeParse({ ...base, templateId: "01JZTPL" }).success).toBe(true);
		expect(create.safeParse({ ...base, templateId: "01JZTPL", templateRevision: 3 }).success).toBe(
			true,
		);
		expect(create.safeParse({ ...base }).success).toBe(false);
		expect(create.safeParse({ ...base, template: {}, templateId: "01JZTPL" }).success).toBe(false);
		expect(create.safeParse({ ...base, template: {}, templateRevision: 3 }).success).toBe(false);
		const apply = plugin.routes["schema/apply"]!.input!;
		expect(apply.safeParse({ templateId: "01JZTPL", collection: "products" }).success).toBe(true);
		expect(apply.safeParse({ templateId: "01JZTPL", template: {} }).success).toBe(false);
		expect(apply.safeParse({}).success).toBe(false);
		const list = plugin.routes["jobs/list"]!.input!;
		expect(list.parse({ templateId: "01JZTPL", status: "completed" })).toEqual({
			templateId: "01JZTPL",
			status: "completed",
		});
		expect(list.safeParse({ templateId: "a/b" }).success).toBe(false);
	});

	it("refuses to stage pasted XLSX before touching the runtime", async () => {
		const ctx = {
			input: { format: "xlsx", text: "PK" },
			user: { id: "u1", role: 50 },
		} as unknown as RouteContext;
		await expect(plugin.routes["sources/paste"]!.handler(ctx)).rejects.toMatchObject({
			name: "PluginRouteError",
			code: "INVALID_FORMAT",
			status: 400,
			message: "An XLSX workbook is a binary file and cannot be pasted; upload it instead",
		});
	});

	it("refuses a call without a user before touching the runtime", async () => {
		const ctx = { input: { id: "J1" }, user: undefined } as unknown as RouteContext;
		await expect(plugin.routes["jobs/get"]!.handler(ctx)).rejects.toMatchObject({
			name: "PluginRouteError",
			status: 401,
		});
	});
	it("maps EmDash's cursor error to INVALID_CURSOR, by name (M6c, plan Ruling 1)", () => {
		const copy = Object.assign(new Error("Invalid pagination cursor: x"), {
			name: "InvalidCursorError",
		});
		for (const e of [new InvalidCursorError("x"), copy]) {
			const mapped = toRouteError(e);
			expect(mapped).toBeInstanceOf(PluginRouteError);
			expect(mapped).toMatchObject({
				code: "INVALID_CURSOR",
				message: "The cursor is not valid; start again without it",
				status: 400,
			});
		}
		const other = new Error("boom");
		expect(toRouteError(other)).toBe(other);
	});

	it("strips origin, id and the schedule markers from jobs/create's input (M6c, spec Ruling 31; M6b)", () => {
		const create = plugin.routes["jobs/create"]!.input!;
		const parsed = create.parse({
			uploadId: UPLOAD_ID,
			template: {},
			dryRun: false,
			origin: "agent",
			id: "R1",
			scheduleId: "SCH1",
			scheduled: "open",
			feedSourceId: "S1",
		}) as Record<string, unknown>;
		expect(parsed).toEqual({ uploadId: UPLOAD_ID, template: {}, dryRun: false });
		for (const key of ["id", "scheduleId", "scheduled", "feedSourceId"]) {
			expect(key in parsed).toBe(false);
		}
		// Task 34 fix 1 (Ruling 38): dryRunOf names the dry run to import, which the server claims
		// before it marks a job with it; it never rides along on a job of the caller's own file.
		expect(
			create.safeParse({ uploadId: UPLOAD_ID, template: {}, dryRun: false, dryRunOf: "D1" })
				.success,
		).toBe(false);
		// Only the wizard's origin is kept; createJobFrom leaves an undefined one out of the job.
		expect(parsed.origin).toBeUndefined();
		expect(
			create.parse({ uploadId: UPLOAD_ID, template: {}, dryRun: false, origin: "wizard" }),
		).toMatchObject({ origin: "wizard" });
	});
});

describe("createPlugin's extensions", () => {
	const route = (permission?: PluginRoute["permission"]): PluginRoute => ({
		input: z.object({}),
		methods: ["POST"],
		...(permission === undefined ? {} : { permission }),
		handler: async (ctx) => ({ providers: [...(boundProvidersOf(ctx)?.keys() ?? [])] }),
	});
	const provider = {
		kind: "sftp",
		parseConfig: (c: unknown) => c as Record<string, unknown>,
		fetch: async () => {
			throw new Error("not used");
		},
	};

	it("adds extension routes with the core's permission", () => {
		const plugin = createPlugin({}, { routes: { "pro/licence": route() } });
		expect(plugin.routes["pro/licence"]?.permission).toBe("import:execute");
		expect(plugin.routes["sources/list"]?.permission).toBe("import:execute");
	});

	it("keeps an extension route's own permission", () => {
		const plugin = createPlugin(
			{},
			{ routes: { "pro/licence/activate": route("plugins:manage"), "pro/status": route() } },
		);
		expect(plugin.routes["pro/licence/activate"]?.permission).toBe("plugins:manage");
		expect(plugin.routes["pro/status"]?.permission).toBe("import:execute");
	});

	it("binds the plugin's source providers to an extension route's context", async () => {
		const plugin = createPlugin(
			{},
			{ sourceProviders: [provider], routes: { "pro/status": route() } },
		);
		const result = await plugin.routes["pro/status"]!.handler({ input: {} } as never);
		expect(result).toEqual({ providers: ["sftp"] });
	});

	it("refuses a public extension route", () => {
		expect(() =>
			createPlugin({}, { routes: { "pro/hook": { ...route(), public: true } } }),
		).toThrow('fluximporter: the route "pro/hook" may not be public');
	});

	it("allows an extension route only import:execute or plugins:manage", () => {
		for (const permission of ["content:read", "settings:manage"] as const) {
			expect(() => createPlugin({}, { routes: { "pro/x": route(permission) } })).toThrow(
				`fluximporter: the route "pro/x" may require only import:execute or plugins:manage, not "${permission}"`,
			);
		}
		expect(() => createPlugin({}, { routes: { "pro/x": route("import:execute") } })).not.toThrow();
	});

	it("throws on an extension route the core has", () => {
		expect(() => createPlugin({}, { routes: { "sources/list": route() } })).toThrow(
			'fluximporter: the route "sources/list" is the core\'s',
		);
	});

	it("uses the extension's admin entry and appends its pages and settings", () => {
		const plugin = createPlugin(
			{},
			{
				admin: {
					entry: "@fluximporter/emdash-pro/admin",
					pages: [{ path: "/licence", label: "Licence", icon: "key", group: "Imports" }],
					settings: { licenceKey: { type: "secret", label: "Licence key" } },
				},
			},
		);
		expect(plugin.admin).toMatchObject({
			entry: "@fluximporter/emdash-pro/admin",
			pages: expect.arrayContaining([expect.objectContaining({ path: "/licence" })]),
		});
		expect(plugin.admin.pages?.map((p) => p.path)).toEqual(["/imports", "/import", "/licence"]);
		expect(Object.keys(plugin.admin.settingsSchema ?? {})).toEqual([
			"credentials",
			"retentionDays",
			"aiProvider",
			"aiApiKey",
			"aiModel",
			"aiBaseUrl",
			"licenceKey",
		]);
		expect(plugin.admin.settingsSchema?.licenceKey).toEqual({
			type: "secret",
			label: "Licence key",
		});
	});

	it("throws on an extension setting or page the core has", () => {
		const admin = { entry: "@fluximporter/emdash-pro/admin" };
		expect(() =>
			createPlugin(
				{},
				{ admin: { ...admin, settings: { credentials: { type: "secret", label: "x" } } } },
			),
		).toThrow('fluximporter: the setting "credentials" is the core\'s');
		expect(() =>
			createPlugin({}, { admin: { ...admin, pages: [{ path: "/imports", label: "Mine" }] } }),
		).toThrow('fluximporter: the admin page "/imports" is the core\'s');
	});
});
