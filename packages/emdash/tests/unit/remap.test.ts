import { beforeEach, describe, expect, it } from "vitest";
import { applyRemap, type Remap, remapNeeds } from "../../src/engine/remap.js";
import { productTemplate, wpBookTemplate } from "./templates-fixture.js";

/** The parts of a re-mapped body these tests read. */
type Remapped = {
	collection: string;
	locale: string;
	fields: Record<string, unknown>;
	taxonomies?: Record<string, unknown>;
	rules: { mode?: string; updateFields?: string[] };
	target?: unknown;
};
const remapped = (body: Record<string, unknown>, remap: Remap) =>
	applyRemap(body, remap) as Remapped;

const REMAP_BOOKS: Remap = {
	collection: "books",
	locale: "en",
	fields: { post_title: "title", "meta:price": "price" },
};

describe("remapNeeds (template-format.md §6)", () => {
	let emdashTemplate: Record<string, unknown>;
	let wpBook: ReturnType<typeof wpBookTemplate>;
	let withCollection: Record<string, unknown>;
	beforeEach(() => {
		emdashTemplate = productTemplate({
			taxonomies: { genre: { from: "genres" } },
			rules: { mode: "upsert", updateFields: ["price"] },
		});
		wpBook = wpBookTemplate();
		withCollection = {
			...productTemplate(),
			fields: {
				title: { type: "text", from: "Name" },
				"meta:price": { type: "number", from: "Price" },
				post_content: { type: "blocks", layout: { pattern: "42" } },
			},
		};
	});

	it("needs nothing for an EmDash template", () => {
		expect(remapNeeds(emdashTemplate)).toBeNull();
		// A target alone needs nothing: EmDash ignores it.
		expect(remapNeeds({ ...emdashTemplate, target: { entity: "user" } })).toBeNull();
	});

	it("lists every field of a template without collection", () => {
		expect(remapNeeds(wpBook)).toEqual({
			collection: true,
			locale: true,
			fields: [
				{ key: "post_title", type: "text", reason: "remap" },
				{ key: "meta:price", type: "number", reason: "remap" },
			],
			taxonomies: [],
			updateFields: ["meta:price"],
		});
	});

	it("flags meta: keys and blocks in a template with collection", () => {
		const needs = remapNeeds(withCollection);
		expect(needs?.fields.map((f) => f.reason)).toEqual(["invalid-name", "blocks"]);
		expect(needs).toMatchObject({ collection: false, locale: false, updateFields: null });
	});

	it("asks for a blocks mapping as blocks even without collection", () => {
		const page = {
			...wpBook,
			fields: { ...wpBook.fields, post_content: { type: "blocks", layout: { pattern: "42" } } },
		};
		expect(remapNeeds(page)?.fields.map((f) => [f.key, f.reason])).toEqual([
			["post_title", "remap"],
			["meta:price", "remap"],
			["post_content", "blocks"],
		]);
	});

	it("lists the taxonomy names EmDash's rule refuses", () => {
		const taxonomies = {
			genre: { from: "genres" },
			"product-brand": { from: "brand" },
			"2024_tags": { from: "tags" },
		};
		expect(remapNeeds({ ...emdashTemplate, taxonomies })).toEqual({
			collection: false,
			locale: false,
			fields: [],
			taxonomies: ["product-brand", "2024_tags"],
			updateFields: ["price"],
		});
	});

	it("asks for a locale alone when only the locale is missing", () => {
		const { locale: _locale, ...noLocale } = emdashTemplate;
		expect(remapNeeds(noLocale)).toMatchObject({ collection: false, locale: true, fields: [] });
	});

	it("leaves anything that is not a template object to the template checks", () => {
		for (const body of [null, "x", [wpBook], 5]) expect(remapNeeds(body)).toBeNull();
	});
});

describe("applyRemap (template-format.md §6)", () => {
	let wpBook: ReturnType<typeof wpBookTemplate>;
	let withBlocks: Record<string, unknown>;
	beforeEach(() => {
		wpBook = wpBookTemplate();
		withBlocks = {
			version: 1,
			source: { format: "csv", filter: "status = 'active'" },
			target: { entity: "post", postType: "page" },
			key: { from: "sku" },
			slug: { from: "name" },
			fields: {
				post_title: { type: "text", from: "name" },
				post_content: { type: "blocks", layout: { pattern: "42" } },
				"meta:sku": { type: "text", from: "sku" },
			},
			rules: { mode: "upsert", protectEdited: true },
		};
	});

	it("renames fields and rewrites updateFields", () => {
		expect(applyRemap(wpBook, REMAP_BOOKS)).toMatchObject({
			collection: "books",
			locale: "en",
			fields: { title: wpBook.fields.post_title, price: wpBook.fields["meta:price"] },
			rules: { updateFields: ["price"] },
		});
		// Everything both platforms have carries over; target stays, ignored.
		expect(remapped(wpBook, REMAP_BOOKS)).toMatchObject({
			target: wpBook.target,
			taxonomies: wpBook.taxonomies,
			rules: { mode: "upsert" },
		});
		expect(Object.keys(remapped(wpBook, REMAP_BOOKS).fields)).toEqual(["title", "price"]);
	});

	it("keeps slug and taxonomies entries of updateFields", () => {
		const body = {
			...wpBook,
			rules: { mode: "upsert", updateFields: ["slug", "taxonomies.genre", "meta:price"] },
		};
		expect(remapped(body, REMAP_BOOKS).rules.updateFields).toEqual([
			"slug",
			"taxonomies.genre",
			"price",
		]);
	});

	it("refuses a remap that empties updateFields", () => {
		expect(() =>
			applyRemap(wpBook, { ...REMAP_BOOKS, fields: { post_title: "title", "meta:price": null } }),
		).toThrow(
			expect.objectContaining({
				code: "REMAP_UPDATE_FIELDS",
				message: "Choose which fields to update: every entry of rules.updateFields was dropped",
			}),
		);
	});

	it("uses the chosen updateFields when the remap gives them", () => {
		const remap = {
			...REMAP_BOOKS,
			fields: { post_title: "title", "meta:price": null },
			updateFields: ["title"],
		};
		expect(remapped(wpBook, remap).rules).toEqual({ mode: "upsert", updateFields: ["title"] });
	});

	it("replaces a blocks mapping or drops it", () => {
		const remap = { collection: "pages", locale: "en" };
		const mapping = { type: "text", from: "description" };
		const replaced = remapped(withBlocks, {
			...remap,
			fields: { post_title: "title", post_content: { to: "body", mapping }, "meta:sku": null },
		});
		expect(Object.keys(replaced.fields)).toEqual(["title", "body"]);
		expect(replaced.fields.body).toEqual(mapping);
		const dropped = remapped(withBlocks, {
			...remap,
			fields: { post_title: "title", post_content: null, "meta:sku": null },
		});
		expect(Object.keys(dropped.fields)).toEqual(["title"]);
	});

	it("renames a hyphenated taxonomy with its updateFields entry, and drops another", () => {
		const body = {
			...wpBook,
			taxonomies: {
				"product-brand": { from: "brand" },
				genre: { from: "genres" },
				"old-tags": { from: "tags" },
			},
			rules: {
				mode: "upsert",
				updateFields: ["taxonomies.product-brand", "taxonomies.old-tags", "meta:price"],
			},
		};
		const out = remapped(body, {
			...REMAP_BOOKS,
			taxonomies: { "product-brand": "brand", "old-tags": null },
		});
		expect(out.taxonomies).toEqual({ brand: { from: "brand" }, genre: { from: "genres" } });
		expect(out.rules.updateFields).toEqual(["taxonomies.brand", "price"]);
	});

	it("refuses a remap that maps two fields or two taxonomies to one name", () => {
		expect(() =>
			applyRemap(wpBook, {
				...REMAP_BOOKS,
				fields: { post_title: "title", "meta:price": "title" },
			}),
		).toThrow(
			expect.objectContaining({
				code: "INVALID_TEMPLATE",
				problems: ['fields.title: the re-map maps "post_title" and "meta:price" here'],
			}),
		);
		const body = { ...wpBook, taxonomies: { genre: { from: "g" }, "book-genre": { from: "b" } } };
		expect(() =>
			applyRemap(body, { ...REMAP_BOOKS, taxonomies: { "book-genre": "genre" } }),
		).toThrow(
			expect.objectContaining({
				code: "INVALID_TEMPLATE",
				problems: ['taxonomies.genre: the re-map maps "genre" and "book-genre" here'],
			}),
		);
	});

	it("never changes the body it re-maps", () => {
		const before = structuredClone(wpBook);
		applyRemap(wpBook, { ...REMAP_BOOKS, taxonomies: { genre: "category" } });
		expect(wpBook).toEqual(before);
	});
});
