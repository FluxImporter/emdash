import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileExpression } from "../../src/engine/expressions.js";
import {
	applyPreset,
	chooseVariant,
	offeredFor,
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
const WORDPRESS = preset("wordpress");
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
		expect(presetProblems(WORDPRESS)).toEqual([]);
	});

	it("takes post_status as a role's WordPress target, and no other bare core field", () => {
		const withStatus = structuredClone(RSS);
		withStatus.roles = {
			...withStatus.roles,
			title: { label: "Title", match: ["title"], wordpress: "post_status" },
		};
		expect(presetProblems(withStatus)).toEqual([]);
		const withDate = structuredClone(RSS);
		withDate.roles = {
			...withDate.roles,
			title: { label: "Title", match: ["title"], wordpress: "post_date" },
		};
		expect(presetProblems(withDate)).toEqual([
			expect.stringContaining("roles.title.wordpress: not a WordPress target"),
		]);
	});

	it("keeps a WordPress post that isn't public unpublished on WordPress (connectors.md D43)", async () => {
		const fields = variantOf(WORDPRESS, "post").template.fields as Record<string, { expr: string }>;
		const compiled = compileExpression((fields.wp_post_status as { expr: string }).expr);
		if (!compiled.ok) throw new Error(compiled.problem);
		const got = [];
		for (const record of [
			{ status: "publish", protected: false },
			{ status: "private", protected: false },
			{ status: "draft", protected: false },
			{ status: "publish", protected: true },
			{ status: "future", protected: false },
		]) {
			const result = await compiled.expression.evaluate(record);
			got.push(result.ok ? result.value : result.message);
		}
		// A scheduled post becomes a draft: a template can't map both post_status and publishAt.
		expect(got).toEqual(["publish", "private", "draft", "draft", "draft"]);
		// ... and has no published date, which would be in the future (published_in_future).
		const dated = compileExpression(
			(variantOf(WORDPRESS, "post").template.publishedAt as { expr: string }).expr,
		);
		if (!dated.ok) throw new Error(dated.problem);
		const future = await dated.expression.evaluate({
			status: "future",
			date_gmt: "2027-01-15T08:00:00Z",
		});
		const published = await dated.expression.evaluate({
			status: "publish",
			date_gmt: "2026-11-20T09:30:00Z",
		});
		expect(future.ok ? future.value : future.message).toBeNull();
		expect(published.ok ? published.value : published.message).toBe("2026-11-20T09:30:00Z");
	});

	it("every shipped preset loads without problems", () => {
		const files = readdirSync(presetsDir)
			.filter((name) => name.endsWith(".json"))
			.sort();
		expect(files).toEqual([
			"contentful.json",
			"ghost.json",
			"google-merchant.json",
			"rss.json",
			"sanity.json",
			"strapi.json",
			"wordpress.json",
		]);
		for (const file of files) {
			const p = readJson(new URL(file, presetsDir)) as PresetFile;
			expect(presetProblems(p), file).toEqual([]);
			expect(`${p.id}.json`).toBe(file);
		}
		// Wave 6 §6: each CMS preset is offered for its own connector only, with one variant that
		// requires the metadata keys, keyed by `_id`.
		for (const id of ["contentful", "sanity", "strapi", "ghost"]) {
			const p = preset(id);
			expect(p.sources, id).toEqual([id]);
			expect(p.variants, id).toHaveLength(1);
			const [variant] = p.variants as [PresetVariant];
			expect(variant.requires, id).toEqual(["_id", "_type"]);
			expect(variant.template.key, id).toEqual({ from: "_id" });
			expect(variant.template.source, id).toEqual({ format: "jsonl" });
			expect(variant.template.rules, id).toEqual({ mode: "upsert" });
		}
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

describe("presetProblems: names and rules", () => {
	it("refuses a name used as both a role and a taxonomy role", () => {
		const broken = structuredClone(RSS);
		broken.taxonomies = { ...broken.taxonomies, title: { label: "Title", match: ["title"] } };
		expect(presetProblems(broken)).toContain('taxonomies.title: "title" is also a role in roles');
	});

	it("refuses rules.missing and a mode other than upsert in a variant", () => {
		const broken = structuredClone(RSS);
		(broken.variants[0] as PresetVariant).template.rules = {
			mode: "update",
			missing: { action: "trash" },
		};
		expect(presetProblems(broken)).toEqual(
			expect.arrayContaining([
				'variants[0].template.rules.mode: a preset imports with "upsert"',
				"variants[0].template.rules.missing: a preset never sets it",
			]),
		);
	});
});

describe("presetProblems: sources (Wave 6 §3.1)", () => {
	it("accepts sources and refuses an empty list, 17 items or a bad kind", () => {
		expect(presetProblems({ ...RSS, sources: ["contentful"] })).toEqual([]);
		expect(presetProblems({ ...RSS, sources: ["url", "upload", "sftp", "s3-r2"] })).toEqual([]);
		expect(presetProblems({ ...RSS, sources: Array(16).fill("url") })).toEqual([]);
		expect(presetProblems({ ...RSS, sources: [] })).toEqual([
			"sources: must list 1 to 16 source kinds",
		]);
		expect(presetProblems({ ...RSS, sources: Array(17).fill("url") })).toEqual([
			"sources: must list 1 to 16 source kinds",
		]);
		expect(presetProblems({ ...RSS, sources: "url" })).toEqual([
			"sources: must list 1 to 16 source kinds",
		]);
		expect(presetProblems({ ...RSS, sources: ["Bad Kind"] })).toEqual([
			'sources[0]: "Bad Kind" is not url, upload or a source kind',
		]);
		expect(presetProblems({ ...RSS, sources: ["url", 5, "a".repeat(65)] })).toEqual([
			"sources[1]: 5 is not url, upload or a source kind",
			`sources[2]: "${"a".repeat(65)}" is not url, upload or a source kind`,
		]);
	});

	it("a preset without sources is offered for every source; one with sources only for those kinds", () => {
		for (const kind of ["url", "upload", "sftp", "s3", "graphql", "contentful"]) {
			expect(offeredFor(RSS, kind)).toBe(true);
		}
		const ghost = { ...RSS, id: "ghost", sources: ["ghost"] };
		expect(offeredFor(ghost, "ghost")).toBe(true);
		expect(offeredFor(ghost, "url")).toBe(false);
		expect(offeredFor(ghost, "upload")).toBe(false);
		const both = { ...RSS, sources: ["url", "upload"] };
		expect(offeredFor(both, "upload")).toBe(true);
		expect(offeredFor(both, "sftp")).toBe(false);
	});
});

describe("the google-merchant gallery", () => {
	/** The variant's `gallery` expression on one record: its value, or undefined. */
	async function gallery(variant: string, record: unknown): Promise<unknown> {
		const fields = variantOf(MERCHANT, variant).template.fields as Record<string, { expr: string }>;
		const mapping = fields.gallery as { expr: string };
		const compiled = compileExpression(mapping.expr);
		if (!compiled.ok) throw new Error(compiled.problem);
		const result = await compiled.expression.evaluate(record);
		if (!result.ok) throw new Error(result.message);
		return result.value;
	}

	it.each(["rss2", "atom"])("gives nothing without an additional image (%s)", async (variant) => {
		expect(await gallery(variant, {})).toBeUndefined();
		expect(await gallery(variant, { "g:additional_image_link": "" })).toBeUndefined();
		expect(await gallery(variant, { "g:additional_image_link": null })).toBeUndefined();
	});

	it('skips blank links, keeps at most 10 and escapes & and "', async () => {
		expect(await gallery("rss2", { "g:additional_image_link": ["a", " "] })).toBe(
			'<p><img src="a"></p>',
		);
		const twelve = Array.from({ length: 12 }, (_, i) => `u${i}`);
		const html = (await gallery("rss2", { "g:additional_image_link": twelve })) as string;
		expect(html.match(/<img/g)).toHaveLength(10);
		expect(await gallery("atom", { "g:additional_image_link": 'x?a=1&b="2"' })).toBe(
			'<p><img src="x?a=1&amp;b=%222%22"></p>',
		);
	});

	it("pins LAMP-101 (no additional image) as null in the shared fixture", () => {
		const expected = readJson(new URL("presets/merchant-rss.expected.json", fixtures)) as {
			records: { key: unknown; fields: Record<string, unknown> }[];
		};
		const lamp = expected.records.find((r) => r.key === "LAMP-101");
		expect(lamp?.fields.gallery).toEqual({ output: null });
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

	it("preset-cases.json applies each CMS preset to the blog collection and to one with only a title", () => {
		for (const id of ["contentful", "sanity", "strapi", "ghost"]) {
			const collections = presetCases
				.filter((c) => c.preset === id)
				.map((c) => c.target.collection);
			expect(collections, id).toEqual(["posts", "notes"]);
		}
		const titleOnly = presetCases.find(
			(c) => c.preset === "contentful" && c.target.collection === "notes",
		);
		expect(titleOnly?.expected).toMatchObject({
			unmatched: ["content", "summary", "image", "author", "updated", "tags"],
		});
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

	it("leaves the WordPress status role unmatched beside a status or state field (connectors.md D43)", () => {
		const { template, unmatched } = applyPreset(WORDPRESS, variantOf(WORDPRESS, "post"), {
			...BLOG,
			fields: [
				...BLOG.fields,
				{
					slug: "status",
					label: "Status",
					type: "select",
					validation: { options: ["active", "archived"] },
				},
				{ slug: "state", label: "State", type: "string" },
			],
		});
		expect(unmatched).toContain("wp_post_status");
		expect(Object.keys(template.fields)).not.toContain("status");
		expect(Object.keys(template.fields)).not.toContain("state");
	});

	it("gives the WordPress status role to a field named for the post's status (connectors.md §2.18.5)", () => {
		const { template, unmatched } = applyPreset(WORDPRESS, variantOf(WORDPRESS, "post"), {
			...BLOG,
			fields: [
				...BLOG.fields,
				{
					slug: "workflow",
					label: "Post status",
					type: "select",
					validation: { options: ["publish", "draft", "private"] },
				},
			],
		});
		expect(unmatched).not.toContain("wp_post_status");
		expect(template.fields.workflow).toEqual({
			type: "select",
			ignoreCase: true,
			expr: "protected = true or status = 'future' ? 'draft' : status",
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
