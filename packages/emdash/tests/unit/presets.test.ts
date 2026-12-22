import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	applyPreset,
	chooseVariant,
	type PresetFile,
	type PresetVariant,
	presetProblems,
	variantSource,
} from "../../src/engine/presets.js";
import type { SchemaFieldWithLabel } from "../../src/engine/suggest.js";
import { readerFor } from "../../src/sources/readers.js";

const presetsDir = new URL("../../../../docs/shared/presets/", import.meta.url);
const fixtures = new URL("../../../../docs/shared/fixtures/", import.meta.url);

const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, "utf8"));
const preset = (id: string) => readJson(new URL(`${id}.json`, presetsDir)) as PresetFile;
const RSS = preset("rss");
const MERCHANT = preset("google-merchant");
const variantOf = (p: PresetFile, id: string) =>
	p.variants.find((v) => v.id === id) as PresetVariant;

/** Each variant's first 20 records of a sample feed, read as a job reads them. */
async function recordsOf(p: PresetFile, feed: string): Promise<Map<string, unknown[]>> {
	const bytes = readFileSync(new URL(`presets/${feed}.xml`, fixtures));
	const out = new Map<string, unknown[]>();
	for (const v of p.variants) {
		// Another root element is a source error: that variant reads no records.
		const sample = await readerFor(variantSource(v))
			.sample(new Blob([bytes]).stream(), 20)
			.catch(() => ({ records: [] }));
		out.set(v.id, sample.records);
	}
	return out;
}

interface PresetCase {
	preset: string;
	variant: string;
	target: {
		collection: string;
		locale: string;
		fields: SchemaFieldWithLabel[];
		taxonomies: { name: string; label: string }[];
	};
	expected: unknown;
}
const presetCases = readJson(new URL("preset-cases.json", fixtures)) as PresetCase[];

const BLOG = {
	collection: "posts",
	locale: "en",
	fields: [
		{ slug: "title", label: "Title", type: "string", required: true },
		{ slug: "body", label: "Body", type: "portableText" },
	] satisfies SchemaFieldWithLabel[],
	taxonomies: [],
};

describe("presetProblems", () => {
	it("accepts the shipped presets", () => {
		expect(presetProblems(RSS)).toEqual([]);
		expect(presetProblems(MERCHANT)).toEqual([]);
	});

	it("names a field key that isn't a role, an unknown key and a left-out template key", () => {
		const broken = structuredClone(RSS) as unknown as Record<string, unknown> & PresetFile;
		(broken.variants[0] as PresetVariant).template.fields = {
			teaser: { type: "text", from: "description" },
		};
		(broken.variants[0] as PresetVariant).template.collection = "posts";
		(broken as Record<string, unknown>).extra = 1;
		expect(presetProblems(broken)).toEqual([
			'preset: unknown key "extra"',
			"variants[0].template.collection: a preset leaves it out",
			'variants[0].template.fields.teaser: "teaser" is not a role in roles',
		]);
	});

	it("refuses what isn't a preset file", () => {
		expect(presetProblems(null)).toEqual(["the file must hold a JSON object"]);
		expect(presetProblems({ format: "x" })).toContain('format: must be "fluximporter.preset"');
	});
});

describe("chooseVariant", () => {
	it("chooses rss1 for an RDF feed and refuses a non-feed with null", async () => {
		expect(chooseVariant(RSS, await recordsOf(RSS, "rss1-rdf"))?.id).toBe("rss1");
		expect(chooseVariant(RSS, await recordsOf(RSS, "rss2-basic"))?.id).toBe("rss2");
		expect(chooseVariant(RSS, await recordsOf(RSS, "atom-basic"))?.id).toBe("atom");
		expect(chooseVariant(RSS, await recordsOf(RSS, "not-a-feed"))).toBeNull();
	});

	it("needs a value for each required path in one of the records", async () => {
		expect(chooseVariant(MERCHANT, await recordsOf(MERCHANT, "merchant-atom"))?.id).toBe("atom");
		// A blog feed reads records at rss/channel/item but none has a g:id.
		expect(chooseVariant(MERCHANT, await recordsOf(MERCHANT, "rss2-basic"))).toBeNull();
	});

	it("treats a variant it has no records for as reading none", () => {
		expect(chooseVariant(RSS, new Map([["atom", [{ id: "x" }]]]))?.id).toBe("atom");
		expect(chooseVariant(RSS, new Map())).toBeNull();
	});
});

describe("applyPreset", () => {
	it("maps roles onto the blog collection as preset-cases.json pins", () => {
		expect(presetCases.length).toBeGreaterThanOrEqual(4);
		for (const c of presetCases) {
			const p = preset(c.preset);
			expect(applyPreset(p, variantOf(p, c.variant), c.target), c.target.collection).toEqual(
				c.expected,
			);
		}
	});

	it("retypes a text role into a select field with ignoreCase", () => {
		const { template } = applyPreset(MERCHANT, variantOf(MERCHANT, "rss2"), {
			...BLOG,
			fields: [
				...BLOG.fields,
				{
					slug: "availability",
					label: "Availability",
					type: "select",
					validation: { options: ["in_stock", "out_of_stock"] },
				},
			],
		});
		expect(template.fields.availability).toEqual({
			type: "select",
			ignoreCase: true,
			expr: "$replace($lowercase($trim(`g:availability`)), ' ', '_')",
		});
	});

	it("never sets rules.missing", () => {
		for (const [p, v] of [
			[RSS, "rss2"],
			[RSS, "atom"],
			[MERCHANT, "rss2"],
		] as const) {
			expect(applyPreset(p, variantOf(p, v), BLOG).template.rules).toEqual({ mode: "upsert" });
		}
	});

	it("takes each field once, the first in the collection on a tie, and skips flux_source_id", () => {
		const { template, unmatched } = applyPreset(RSS, variantOf(RSS, "rss2"), {
			collection: "news",
			locale: "en",
			fields: [
				{ slug: "flux_source_id", label: "Title", type: "string" },
				{ slug: "headline", label: "Headline", type: "string" },
				{ slug: "name", label: "Name", type: "string" },
			],
			taxonomies: [],
		});
		expect(Object.keys(template.fields)).toEqual(["headline"]);
		expect(unmatched).toEqual([
			"link",
			"summary",
			"content",
			"author",
			"updated",
			"image",
			"enclosure",
			"categories",
		]);
	});

	it("matches a taxonomy role by the taxonomy's name or label", () => {
		const { template, unmatched } = applyPreset(RSS, variantOf(RSS, "rss1"), {
			...BLOG,
			taxonomies: [{ name: "topic_list", label: "Topics" }],
		});
		expect(template.taxonomies).toEqual({
			topic_list: { from: "dc:subject", create: true },
		});
		expect(unmatched).not.toContain("categories");
	});

	it("copies the key, slug, source and publishedAt, and adds the collection and locale", () => {
		const { template } = applyPreset(RSS, variantOf(RSS, "rss2"), BLOG);
		expect(template).toMatchObject({
			version: 1,
			collection: "posts",
			locale: "en",
			source: { format: "xml", records: "rss/channel/item" },
			slug: { from: "title" },
			publishedAt: { from: "pubDate", format: "rfc2822" },
		});
		expect(template.key.expr).toContain("guid");
	});
});
