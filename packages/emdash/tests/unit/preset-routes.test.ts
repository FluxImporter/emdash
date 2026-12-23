import { readFileSync } from "node:fs";
import { PluginRouteError } from "emdash";
import { describe, expect, it, vi } from "vitest";
import type { SuggestCollection } from "../../src/emdash/schema.js";
import type { PresetFile } from "../../src/engine/presets.js";
import { ProviderError } from "../../src/index.js";
import { createPlugin } from "../../src/plugin/definition.js";
import {
	type ApplyPresetDeps,
	applyPresetRequest,
	listPresets,
	loadPresets,
	type Presets,
} from "../../src/plugin/presets.js";
import { ServiceError } from "../../src/plugin/service.js";
import type { ProviderContext } from "../../src/sources/provider.js";
import type { TemplateSource } from "../../src/sources/reader.js";
import { readerFor } from "../../src/sources/readers.js";

const presetsDir = new URL("../../../../docs/shared/presets/", import.meta.url);
const feeds = new URL("../../../../docs/shared/fixtures/presets/", import.meta.url);
const RSS = JSON.parse(readFileSync(new URL("rss.json", presetsDir), "utf8")) as PresetFile;
const MERCHANT = JSON.parse(
	readFileSync(new URL("google-merchant.json", presetsDir), "utf8"),
) as PresetFile;

const BLOG: SuggestCollection = {
	label: "Posts",
	fields: [
		{ slug: "title", label: "Title", type: "string", required: true },
		{ slug: "body", label: "Body", type: "portableText" },
		{ slug: "author", label: "Author", type: "reference" },
	],
};
const UPLOAD_ID = `01J00000000000000000000000${"0".repeat(32)}`;
const CONTEXT = { siteUrl: "https://example.org" } as ProviderContext;

function harness(opts: { presets?: Presets | null; feed?: string } = {}) {
	const sampled: TemplateSource[] = [];
	const required: ProviderContext[] = [];
	const presets =
		opts.presets === undefined
			? {
					files: [RSS, MERCHANT],
					require: async (context: ProviderContext) => {
						required.push(context);
					},
				}
			: opts.presets;
	const deps: ApplyPresetDeps = {
		presets,
		context: () => CONTEXT,
		sample: async (uploadId, source) => {
			sampled.push(source);
			if (uploadId !== "UPLOAD-1") {
				throw new ServiceError("UPLOAD_NOT_FOUND", "Upload not found", 404);
			}
			const bytes = readFileSync(new URL(`${opts.feed ?? "rss2-basic"}.xml`, feeds));
			try {
				return await readerFor(source).sample(new Blob([bytes]).stream(), 20);
			} catch (e) {
				throw new ServiceError("INVALID_SOURCE", (e as Error).message, 400);
			}
		},
		readCollection: async (slug) => (slug === "posts" ? BLOG : null),
		taxonomies: async () => [
			{
				name: "tags",
				label: "Tags",
				hierarchical: false,
				collections: ["posts"],
				locale: "en",
			},
			{
				name: "genres",
				label: "Genres",
				hierarchical: false,
				collections: ["books"],
				locale: "en",
			},
		],
	};
	return { deps, sampled, required };
}

const failure = (p: Promise<unknown>) =>
	p.then(
		() => null,
		(e: unknown) => e as ServiceError,
	);

describe("presets/apply (applyPresetRequest)", () => {
	it("presets/apply asks the extension's require before reading the upload", async () => {
		const { deps, sampled } = harness({
			presets: {
				files: [RSS],
				require: async () => {
					throw new ProviderError("NOT_ACTIVATED", "Activate the licence first", 409);
				},
			},
		});
		const e = await failure(applyPresetRequest(deps, { presetId: "rss", uploadId: "UPLOAD-1" }));
		expect(e).toMatchObject({ code: "NOT_ACTIVATED", status: 409 });
		expect(e?.message).toBe("Activate the licence first");
		// The wizard tells the extension's refusal from the core's own errors by this (§2.6).
		expect(e?.details).toEqual({ refusedBy: "extension" });
		expect(sampled).toEqual([]);
	});

	it("gives the gate the extension's provider context", async () => {
		const { deps, required } = harness();
		await applyPresetRequest(deps, { presetId: "rss", uploadId: "UPLOAD-1" });
		expect(required).toEqual([CONTEXT]);
	});

	it("answers the variant and its source block without a collection", async () => {
		const { deps, sampled } = harness({ feed: "atom-basic" });
		const reply = await applyPresetRequest(deps, { presetId: "rss", uploadId: "UPLOAD-1" });
		expect(reply).toEqual({
			variant: { id: "atom", label: "Atom 1.0" },
			source: { format: "xml", records: "feed/entry" },
		});
		// Tried in order, stopping at the first that matches.
		expect(sampled.map((s) => s.records)).toEqual([
			"rss/channel/item",
			"rdf:RDF/item",
			"feed/entry",
		]);
	});

	it("adds the template and the unmatched roles with a collection and locale", async () => {
		const { deps } = harness();
		const reply = await applyPresetRequest(deps, {
			presetId: "rss",
			uploadId: "UPLOAD-1",
			collection: "posts",
			locale: "en",
		});
		expect(reply.variant.id).toBe("rss2");
		expect(reply.template).toMatchObject({
			collection: "posts",
			locale: "en",
			fields: { title: { type: "text", from: "title" } },
			taxonomies: { tags: { create: true } },
			rules: { mode: "upsert" },
		});
		expect(Object.keys(reply.template?.fields ?? {})).toEqual(["title", "body"]);
		expect(reply.unmatched).toEqual(["link", "summary", "author", "updated", "image", "enclosure"]);
		expect(reply.roles?.author).toEqual({
			label: "Author",
			mapping: { type: "text", expr: "($c := `dc:creator`[0]; $c ? $c : author[0])" },
		});
		expect(Object.keys(reply.roles ?? {})).toEqual(reply.unmatched);
	});

	it("answers 400 PRESET_NO_MATCH naming the preset and its variants", async () => {
		const { deps } = harness({ feed: "not-a-feed" });
		const e = await failure(applyPresetRequest(deps, { presetId: "rss", uploadId: "UPLOAD-1" }));
		expect(e).toMatchObject({ code: "PRESET_NO_MATCH", status: 400 });
		expect(e?.message).toBe(
			"This feed doesn't look like RSS or Atom feed: none of RSS 2.0, RSS 1.0 (RDF) or Atom 1.0 found records",
		);
	});

	it("answers 404 PRESET_NOT_FOUND, NO_PRESETS, UPLOAD_NOT_FOUND and COLLECTION_NOT_FOUND", async () => {
		const { deps } = harness();
		expect(
			await failure(applyPresetRequest(deps, { presetId: "nope", uploadId: "UPLOAD-1" })),
		).toMatchObject({ code: "PRESET_NOT_FOUND", status: 404 });
		expect(
			await failure(applyPresetRequest(deps, { presetId: "rss", uploadId: "UPLOAD-2" })),
		).toMatchObject({ code: "UPLOAD_NOT_FOUND", status: 404 });
		expect(
			await failure(
				applyPresetRequest(deps, {
					presetId: "rss",
					uploadId: "UPLOAD-1",
					collection: "books",
					locale: "en",
				}),
			),
		).toMatchObject({ code: "COLLECTION_NOT_FOUND", status: 404 });
		const none = harness({ presets: null }).deps;
		expect(
			await failure(applyPresetRequest(none, { presetId: "rss", uploadId: "UPLOAD-1" })),
		).toMatchObject({ code: "NO_PRESETS", status: 404 });
	});
});

describe("presets by source kind (Wave 6 §3.1)", () => {
	// Inline: the Wave 6 preset files don't exist yet.
	const GHOST: PresetFile = { ...RSS, id: "ghost", label: "Ghost", sources: ["ghost"] };

	it("presets/list with sourceKind lists the presets offered for it; without, lists all", () => {
		const presets = { files: [RSS, MERCHANT, GHOST], require: async () => {} };
		expect(listPresets(presets, "sftp").presets.map((p) => p.id)).toEqual([
			"rss",
			"google-merchant",
		]);
		expect(listPresets(presets, "ghost").presets.map((p) => p.id)).toEqual([
			"rss",
			"google-merchant",
			"ghost",
		]);
		expect(listPresets(presets).presets.map((p) => p.id)).toEqual([
			"rss",
			"google-merchant",
			"ghost",
		]);
		// `sources` stays out of the answer.
		expect(listPresets(presets, "ghost").presets[2]).toEqual({
			id: "ghost",
			label: "Ghost",
			description: RSS.description,
		});
	});

	it("presets/list with a kind no preset is offered for lists none, still 200", () => {
		const presets = { files: [GHOST], require: async () => {} };
		expect(listPresets(presets, "url")).toEqual({ presets: [] });
	});

	it("presets/apply ignores sources", async () => {
		const { deps } = harness({ presets: { files: [RSS, GHOST], require: async () => {} } });
		const ghost = await applyPresetRequest(deps, { presetId: "ghost", uploadId: "UPLOAD-1" });
		const rss = await applyPresetRequest(deps, { presetId: "rss", uploadId: "UPLOAD-1" });
		expect(ghost).toEqual(rss);
		expect(ghost.variant.id).toBe("rss2");
	});
});

describe("loadPresets", () => {
	it("drops and warns about an invalid file or a repeated id", () => {
		const warn = vi.fn();
		const broken = { ...RSS, id: "Bad Id" };
		const loaded = loadPresets(
			{ files: [RSS, broken, RSS, MERCHANT], require: async () => {} },
			warn,
		);
		expect(loaded?.files.map((p) => p.id)).toEqual(["rss", "google-merchant"]);
		expect(warn).toHaveBeenCalledTimes(2);
		expect(warn.mock.calls[0]?.[0]).toMatch(/preset 2 \("Bad Id"\) is left out: id: 1 to 64/);
		expect(warn.mock.calls[1]?.[0]).toMatch(/preset 3 \("rss"\) is left out: .*another preset/);
	});

	it("is null without the extension", () => {
		expect(loadPresets(undefined)).toBeNull();
	});
});

describe("the preset routes", () => {
	const call = async (plugin: ReturnType<typeof createPlugin>, name: string, input: unknown) => {
		const route = plugin.routes[name];
		if (route === undefined) throw new Error(`no route ${name}`);
		const parsed = route.input?.parse(input) ?? input;
		return route.handler({
			input: parsed,
			user: { id: "admin", role: 50 },
			kv: {},
			settings: {},
			storage: {},
			log: { warn: () => {} },
		} as never);
	};

	it("answers 404 NO_PRESETS without an extension", async () => {
		const free = createPlugin();
		for (const [name, input] of [
			["presets/list", {}],
			["presets/apply", { presetId: "rss", uploadId: UPLOAD_ID }],
		] as const) {
			const e = await call(free, name, input).catch((x: unknown) => x);
			expect(e, name).toBeInstanceOf(PluginRouteError);
			expect(e, name).toMatchObject({ code: "NO_PRESETS", status: 404 });
		}
	});

	it("lists each valid preset's id, label and description, with import:execute", async () => {
		const pro = createPlugin({}, { presets: { files: [RSS, MERCHANT], require: async () => {} } });
		expect(await call(pro, "presets/list", {})).toEqual({
			presets: [
				{ id: "rss", label: RSS.label, description: RSS.description },
				{ id: "google-merchant", label: MERCHANT.label, description: MERCHANT.description },
			],
		});
		expect(pro.routes["presets/list"]?.permission).toBe("import:execute");
		expect(pro.routes["presets/apply"]?.permission).toBe("import:execute");
	});

	it("presets/list takes an optional sourceKind and lists the presets offered for it", async () => {
		const ghost = { ...RSS, id: "ghost", label: "Ghost", sources: ["ghost"] };
		const pro = createPlugin({}, { presets: { files: [RSS, ghost], require: async () => {} } });
		const ids = async (input: unknown) =>
			((await call(pro, "presets/list", input)) as { presets: { id: string }[] }).presets.map(
				(p) => p.id,
			);
		expect(await ids({})).toEqual(["rss", "ghost"]);
		expect(await ids({ sourceKind: "url" })).toEqual(["rss"]);
		expect(await ids({ sourceKind: "ghost" })).toEqual(["rss", "ghost"]);
		const input = pro.routes["presets/list"]?.input;
		for (const sourceKind of ["upload", "sftp", "a".repeat(64)]) {
			expect(input?.safeParse({ sourceKind }).success, sourceKind).toBe(true);
		}
		for (const sourceKind of ["", "Bad Kind", "a".repeat(65), 5]) {
			expect(input?.safeParse({ sourceKind }).success, String(sourceKind)).toBe(false);
		}
		expect(input?.safeParse({ kind: "url" }).success).toBe(false);
	});

	it("refuses a collection without a locale", () => {
		const input = createPlugin().routes["presets/apply"]?.input;
		expect(
			input?.safeParse({ presetId: "rss", uploadId: UPLOAD_ID, collection: "posts" }).success,
		).toBe(false);
		expect(
			input?.safeParse({ presetId: "rss", uploadId: UPLOAD_ID, collection: "posts", locale: "en" })
				.success,
		).toBe(true);
	});
});
