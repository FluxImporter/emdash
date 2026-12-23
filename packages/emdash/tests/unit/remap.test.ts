import { beforeEach, describe, expect, it } from "vitest";
import {
	applyRemap,
	type Remap,
	type RemapNeeds,
	remapMessage,
	remapNeeds,
} from "../../src/engine/remap.js";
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

	it("asks about every field the site's collection lacks, for a file made on another platform", () => {
		const roundTrip = {
			...productTemplate(),
			target: { entity: "post", postType: "product" },
			fields: {
				post_title: { type: "text", from: "Name" },
				price: { type: "number", from: "Price" },
				"meta:sku": { type: "text", from: "SKU" },
			},
		};
		// Without the site's fields, only the key EmDash refuses is asked.
		expect(remapNeeds(roundTrip)?.fields.map((f) => f.key)).toEqual(["meta:sku"]);
		expect(remapNeeds(roundTrip, ["title", "price"])).toEqual({
			collection: false,
			locale: false,
			fields: [
				{ key: "post_title", type: "text", reason: "remap" },
				{ key: "meta:sku", type: "text", reason: "invalid-name" },
			],
			taxonomies: [],
			updateFields: null,
		});
		expect(remapNeeds(productTemplate(), ["title", "price"])).toBeNull();
	});

	it("asks for a collection the site doesn't have, and for every field", () => {
		expect(remapNeeds(productTemplate(), null)).toMatchObject({
			collection: true,
			locale: false,
			fields: [
				{ key: "title", reason: "remap" },
				{ key: "price", reason: "remap" },
			],
		});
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

	it("refuses answers for a field or taxonomy the template doesn't map", () => {
		const remap = {
			...REMAP_BOOKS,
			fields: { ...REMAP_BOOKS.fields, post_titel: "title" },
			taxonomies: { genres: "genre" },
		};
		expect(() => applyRemap(wpBook, remap)).toThrow(
			expect.objectContaining({
				code: "VALIDATION_ERROR",
				problems: [
					'remap.fields.post_titel: the template maps no field "post_titel"',
					'remap.taxonomies.genres: the template maps no taxonomy "genres"',
				],
			}),
		);
	});

	it("refuses a re-map that leaves an asked mapping or taxonomy unanswered", () => {
		const body = { ...withBlocks, taxonomies: { "product-brand": { from: "brand" } } };
		const needs = remapNeeds(body) as RemapNeeds;
		const error = (() => {
			try {
				applyRemap(
					body,
					{ collection: "pages", locale: "en", fields: { post_title: "title" } },
					needs,
				);
			} catch (e) {
				return e;
			}
		})();
		expect(error).toMatchObject({
			code: "VALIDATION_ERROR",
			message: expect.stringMatching(/^The re-map doesn't fit this template: /),
			problems: [
				"remap.fields.post_content: answer with a replacement mapping, or null to drop it",
				"remap.fields.meta:sku: answer with the collection field it writes to, or null to drop it",
				"remap.taxonomies.product-brand: answer with an EmDash taxonomy, or null to drop it",
			],
		});
		const answered = {
			collection: "pages",
			locale: "en",
			fields: { post_title: "title", post_content: null, "meta:sku": "sku" },
			taxonomies: { "product-brand": "brand" },
		};
		expect(Object.keys(remapped({ ...body }, answered).fields)).toEqual(["title", "sku"]);
		expect(Object.keys((applyRemap(body, answered, needs) as Remapped).fields)).toEqual([
			"title",
			"sku",
		]);
	});

	it("never changes the body it re-maps", () => {
		const before = structuredClone(wpBook);
		applyRemap(wpBook, { ...REMAP_BOOKS, taxonomies: { genre: "category" } });
		expect(wpBook).toEqual(before);
	});
});

describe("remapMessage", () => {
	let needs: RemapNeeds;
	beforeEach(() => {
		needs = { collection: false, locale: false, fields: [], taxonomies: [], updateFields: null };
	});

	it("names only what the template needs", () => {
		expect(remapMessage({ ...needs, taxonomies: ["product-brand"] })).toBe(
			"This template needs an EmDash taxonomy for product-brand",
		);
		expect(
			remapMessage({
				...needs,
				collection: true,
				locale: true,
				fields: [
					{ key: "post_title", type: "text", reason: "remap" },
					{ key: "meta:price", type: "number", reason: "remap" },
				],
			}),
		).toBe(
			"This template needs a collection, a locale and a collection field for post_title and meta:price",
		);
		expect(
			remapMessage({
				...needs,
				fields: [
					{ key: "meta:a", type: "text", reason: "invalid-name" },
					{ key: "post_content", type: "blocks", reason: "blocks" },
				],
			}),
		).toBe(
			"This template needs a collection field for meta:a and another mapping type for the block layout of post_content",
		);
	});

	it("names at most five keys", () => {
		const fields = ["a", "b", "c", "d", "e", "f", "g"].map((key) => ({
			key: `meta:${key}`,
			type: "text",
			reason: "invalid-name" as const,
		}));
		expect(remapMessage({ ...needs, fields })).toBe(
			"This template needs a collection field for meta:a, meta:b, meta:c, meta:d, meta:e and 2 more",
		);
	});
});

describe("child maps in the re-map step (template-format.md §6, Task 42)", () => {
	/** A course template made on WordPress, with a sessions map to a post type and meta. */
	const wpCourses = () => ({
		version: 1,
		source: { format: "json", records: "courses" },
		target: { entity: "post", postType: "course" },
		key: { from: "id" },
		fields: { post_title: { type: "text", from: "title" } },
		children: {
			sessions: {
				from: "sessions",
				target: { entity: "post", postType: "session" },
				key: { expr: "$parent.id & '-' & id" },
				fields: {
					post_title: { type: "text", from: "title" },
					"meta:seats": { type: "number", from: "seats" },
				},
				parent: "meta:_course_id",
				missing: "trash",
			},
		},
	});
	const REMAP: Remap = {
		collection: "courses",
		locale: "en",
		fields: { post_title: "title" },
		children: {
			sessions: {
				collection: "sessions",
				fields: { post_title: "title", "meta:seats": "seats" },
				parent: "course",
			},
		},
	};

	it("asks each map without a collection for its collection, every field and its parent link", () => {
		expect(remapNeeds(wpCourses())?.children).toEqual({
			sessions: {
				collection: true,
				fields: [
					{ key: "post_title", type: "text", reason: "remap" },
					{ key: "meta:seats", type: "number", reason: "remap" },
				],
				parent: true,
			},
		});
	});

	it("asks nothing of an EmDash map, and leaves children out of the needs", () => {
		const emdash = {
			...productTemplate(),
			source: { format: "json" },
			children: {
				variants: {
					from: "variants",
					collection: "variants",
					key: { from: "sku" },
					fields: { price: { type: "number", from: "price" } },
					parent: "product",
				},
			},
		};
		expect(remapNeeds(emdash)).toBeNull();
		expect(remapNeeds(wpBookTemplate())).not.toHaveProperty("children");
	});

	it("asks a map of another platform's file only what its collection on this site lacks", () => {
		const t = {
			...productTemplate(),
			source: { format: "json" },
			children: {
				variants: {
					from: "variants",
					collection: "variants",
					key: { from: "sku" },
					fields: {
						price: { type: "number", from: "price" },
						stock: { type: "number", from: "stock" },
						"meta:colour": { type: "text", from: "colour" },
					},
					parent: "post_parent",
				},
			},
		};
		const fields = ["sku", "title", "price", "colour"];
		expect(remapNeeds(t, fields, { variants: ["price", "product"] })?.children).toEqual({
			variants: {
				collection: false,
				fields: [
					{ key: "stock", type: "number", reason: "remap" },
					{ key: "meta:colour", type: "text", reason: "invalid-name" },
				],
				parent: true,
			},
		});
		// A collection this site lacks: everything is asked.
		expect(remapNeeds(t, fields, { variants: null })?.children?.variants).toMatchObject({
			collection: true,
			parent: true,
		});
	});

	it("writes each map's collection, locale, fields and parent, and keeps the rest", () => {
		const out = applyRemap(wpCourses(), {
			...REMAP,
			children: {
				sessions: { ...REMAP.children!.sessions!, locale: "fr" },
			},
		});
		expect(out.children).toEqual({
			sessions: {
				from: "sessions",
				target: { entity: "post", postType: "session" },
				key: { expr: "$parent.id & '-' & id" },
				fields: {
					title: { type: "text", from: "title" },
					seats: { type: "number", from: "seats" },
				},
				parent: "course",
				missing: "trash",
				collection: "sessions",
				locale: "fr",
			},
		});
	});

	it("drops a map answered null, and children with it when none is left", () => {
		const out = applyRemap(wpCourses(), { ...REMAP, children: { sessions: null } });
		expect(out).not.toHaveProperty("children");
	});

	it("drops or replaces a map's field as the template's", () => {
		const out = applyRemap(wpCourses(), {
			...REMAP,
			children: {
				sessions: {
					collection: "sessions",
					fields: {
						post_title: { to: "title", mapping: { type: "text", expr: "title & '!'" } },
						"meta:seats": null,
					},
					parent: "course",
				},
			},
		});
		expect((out.children as Record<string, { fields: unknown }>).sessions?.fields).toEqual({
			title: { type: "text", expr: "title & '!'" },
		});
	});

	it("refuses an unanswered map, an answer for no map, and a map's unanswered field", () => {
		const needs = remapNeeds(wpCourses());
		const refused = (remap: Remap) => {
			try {
				applyRemap(wpCourses(), remap, needs);
			} catch (e) {
				return (e as { code: string; problems: string[] }).problems;
			}
			return null;
		};
		expect(refused({ ...REMAP, children: {} })).toEqual([
			"remap.children.sessions: answer with the collection, fields and parent link of its children, or null to drop it",
		]);
		expect(refused({ ...REMAP, children: { ...REMAP.children, tutors: null } })).toEqual([
			'remap.children.tutors: the template has no child map "tutors"',
		]);
		expect(
			refused({
				...REMAP,
				children: {
					sessions: {
						collection: "sessions",
						fields: { post_title: "title", nope: "x" },
						parent: "course",
					},
				},
			}),
		).toEqual([
			'remap.children.sessions.fields.nope: the child map maps no field "nope"',
			"remap.children.sessions.fields.meta:seats: answer with the collection field it writes to, or null to drop it",
		]);
	});

	it("refuses two of a map's answers under one field", () => {
		expect(() =>
			applyRemap(wpCourses(), {
				...REMAP,
				children: {
					sessions: {
						collection: "sessions",
						fields: { post_title: "title", "meta:seats": "title" },
						parent: "course",
					},
				},
			}),
		).toThrow(expect.objectContaining({ code: "INVALID_TEMPLATE" }));
	});

	it("says which child records need a destination", () => {
		const needs = remapNeeds(wpCourses());
		expect(remapMessage(needs!)).toBe(
			"This template needs a collection, a locale, a collection field for post_title and a destination for the child records sessions",
		);
	});
});
