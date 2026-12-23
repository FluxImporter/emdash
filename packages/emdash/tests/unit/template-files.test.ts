import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { runBatch } from "../../src/engine/batch.js";
import { createJob } from "../../src/engine/jobs.js";
import type { Remap } from "../../src/engine/remap.js";
import type { Job, RecordRow } from "../../src/engine/types.js";
import { FLUX_IMPORTER_VERSION } from "../../src/meta.js";
import {
	exportTemplate,
	importTemplate,
	TEMPLATE_FILE_FORMAT,
	templateFilename,
} from "../../src/plugin/template-files.js";
import {
	createTemplate,
	TEMPLATE_MAX_BYTES,
	TEMPLATE_NAME_RULE,
} from "../../src/plugin/templates.js";
import { paddedTemplate } from "../fixtures/templates.js";
import { makeDeps } from "./fakes.js";
import {
	BOOKS,
	failure,
	ownedLink,
	PRODUCTS,
	productTemplate,
	templateSetup,
	wpBookTemplate,
} from "./templates-fixture.js";

const missing = (owner = "shop") =>
	productTemplate({ rules: { owner, missing: { action: "unpublish", maxPercent: 10 } } });
const file = (extra: Record<string, unknown> = {}) => ({
	format: TEMPLATE_FILE_FORMAT,
	formatVersion: 1,
	name: "Shop feed",
	template: productTemplate(),
	...extra,
});

describe("templates/export (spec Rulings 8, 9)", () => {
	it("holds exactly the envelope and the stored template, nothing site-specific", async () => {
		const { deps } = templateSetup();
		const { template: row } = await createTemplate(deps, "u1", {
			name: "Shop feed",
			description: "Nightly",
			template: missing(),
		});
		const out = await exportTemplate(deps, row.id);
		expect(out.filename).toBe("fluximporter-template-shop-feed.json");
		expect(Object.keys(out.file)).toEqual([
			"format",
			"formatVersion",
			"exportedAt",
			"generator",
			"name",
			"description",
			"template",
		]);
		expect(out.file).toEqual({
			format: "fluximporter.template",
			formatVersion: 1,
			exportedAt: "2026-11-16T10:00:00.000Z",
			generator: { plugin: "fluximporter", version: FLUX_IMPORTER_VERSION },
			name: "Shop feed",
			description: "Nightly",
			template: row.template,
		});
		const text = JSON.stringify(out);
		for (const value of [row.id, "u1", '"revision"', "createdAt", "updatedBy"]) {
			expect(text).not.toContain(value);
		}
		const plain = await createTemplate(deps, "u1", { name: "Plain", template: productTemplate() });
		expect(Object.keys((await exportTemplate(deps, plain.template.id)).file)).not.toContain(
			"description",
		);
	});

	it("exports a media baseUrl as written, query string included (spec Ruling 40)", async () => {
		const { deps } = templateSetup();
		const baseUrl = "https://cdn.example.com/files/?token=abc123";
		const fields = {
			title: { from: "Name", type: "text" },
			body: { from: "Body", type: "portableText", format: "html", baseUrl },
		};
		const { template: row } = await createTemplate(deps, "u1", {
			name: "Body",
			template: productTemplate({ fields }),
		});
		const { file: out } = await exportTemplate(deps, row.id);
		expect((out.template as { fields: { body: { baseUrl: string } } }).fields.body.baseUrl).toBe(
			baseUrl,
		);
	});

	it("names the file after the slugified name, cut to 80 characters", () => {
		expect(templateFilename("Shop feed")).toBe("fluximporter-template-shop-feed.json");
		expect(templateFilename("!!!")).toBe("fluximporter-template-template.json");
		expect(templateFilename(`${"a".repeat(79)} b`)).toBe(
			`fluximporter-template-${"a".repeat(79)}.json`,
		);
	});

	it("exports a stored row that no longer parses, as stored (Review Focus 4, spec Ruling 11)", async () => {
		const { deps, templates } = templateSetup();
		const { template: row } = await createTemplate(deps, "u1", {
			name: "Old",
			template: productTemplate(),
		});
		const future = { ...row.template, futureRule: true } as typeof row.template;
		await templates.put(row.id, { ...row, template: future });
		expect((await exportTemplate(deps, row.id)).file.template).toEqual(future);
		expect(await failure(exportTemplate(deps, "T9999"))).toMatchObject({ code: "NOT_FOUND" });
	});
});

describe("templates/import", () => {
	it("round-trips an export into a new row at revision 1 by the importer", async () => {
		const { deps } = templateSetup();
		const { template: row } = await createTemplate(deps, "u1", {
			name: "Shop feed",
			description: "Nightly product feed",
			template: productTemplate(),
		});
		const { file: exported } = await exportTemplate(deps, row.id);
		expect(exported.description).toBe("Nightly product feed");
		const { template: copy, check } = await importTemplate(deps, "u2", {
			file: exported,
			name: "Copy",
		});
		expect(copy).toMatchObject({
			name: "Copy",
			description: "Nightly product feed",
			revision: 1,
			createdBy: "u2",
			updatedBy: "u2",
		});
		expect(copy.id).not.toBe(row.id);
		expect(copy.template).toEqual(row.template);
		expect(check).toEqual({ problems: [], warnings: [] });
	});

	it("reads a hand-written file without generator, ignores unknown envelope keys and a __proto__ key", async () => {
		const { deps } = templateSetup();
		expect((await importTemplate(deps, "u1", { file: file({ extra: 1 }) })).template.name).toBe(
			"Shop feed",
		);
		const sneaky = JSON.parse(
			`{"format":"fluximporter.template","formatVersion":1,"name":"Sneaky","template":${JSON.stringify(productTemplate())},"__proto__":{"template":{"version":2}}}`,
		);
		const imported = await importTemplate(deps, "u1", { file: sneaky });
		expect(imported.template.template.version).toBe(1);
		expect(Object.prototype).not.toHaveProperty("template");
	});

	it("never reads an envelope key from under __proto__ (spec Ruling 36)", async () => {
		const { deps, templates } = templateSetup();
		const proto = JSON.parse(
			`{"format":"fluximporter.template","formatVersion":1,"name":"Sneaky","__proto__":{"template":${JSON.stringify(productTemplate())}}}`,
		);
		// JSON.parse keeps "__proto__" as an own key, but a reader that copies the file with
		// Object.assign sets it as the prototype and would find the template there.
		expect(Object.hasOwn(proto, "template")).toBe(false);
		expect(Object.assign({}, proto).template).toEqual(productTemplate());
		expect(await failure(importTemplate(deps, "u1", { file: proto }))).toMatchObject({
			code: "INVALID_FILE",
			status: 400,
			message: "The file has no template",
		});
		// A service caller's object whose template is inherited from a real prototype.
		const inherited = Object.assign(Object.create({ template: productTemplate() }), {
			format: TEMPLATE_FILE_FORMAT,
			formatVersion: 1,
			name: "Inherited",
		});
		expect(await failure(importTemplate(deps, "u1", { file: inherited }))).toMatchObject({
			code: "INVALID_FILE",
			message: "The file has no template",
		});
		expect((await templates.query({ limit: 100 })).items).toEqual([]);
	});

	it("refuses files that are not template files, with INVALID_FILE or UNSUPPORTED_FILE_VERSION", async () => {
		const { deps } = templateSetup();
		const cases: [unknown, string, string][] = [
			[null, "INVALID_FILE", "The file is not a Flux Importer template file"],
			[[file()], "INVALID_FILE", "The file is not a Flux Importer template file"],
			["{}", "INVALID_FILE", "The file is not a Flux Importer template file"],
			[
				file({ format: "other" }),
				"INVALID_FILE",
				'The file\'s format is not "fluximporter.template"',
			],
			[file({ formatVersion: "1" }), "INVALID_FILE", "formatVersion must be the integer 1"],
			[
				file({ formatVersion: 2, generator: { plugin: "fluximporter", version: "9.9.9" } }),
				"UNSUPPORTED_FILE_VERSION",
				"This file was written by a newer fluximporter (file format 2, generator 9.9.9); this site reads file format 1",
			],
			[
				file({ formatVersion: 3 }),
				"UNSUPPORTED_FILE_VERSION",
				"This file was written by a newer fluximporter (file format 3, generator unknown); this site reads file format 1",
			],
			[file({ template: undefined }), "INVALID_FILE", "The file has no template"],
			[
				file({ description: "x".repeat(2001) }),
				"INVALID_FILE",
				"The file's description must be text of at most 2,000 characters",
			],
			[
				file({ description: 5 }),
				"INVALID_FILE",
				"The file's description must be text of at most 2,000 characters",
			],
			[file({ name: 5 }), "INVALID_FILE", "The file has no name; give one with name"],
		];
		for (const [input, code, message] of cases) {
			expect(
				await failure(importTemplate(deps, "u1", { file: input })),
				JSON.stringify(input),
			).toMatchObject({
				code,
				status: 400,
				message,
			});
		}
	});

	it("refuses a template version, an unknown template key and a bad shape like the other template routes", async () => {
		const { deps } = templateSetup();
		expect(
			await failure(
				importTemplate(deps, "u1", { file: file({ template: productTemplate({ version: 2 }) }) }),
			),
		).toMatchObject({ code: "UNSUPPORTED_TEMPLATE_VERSION" });
		const unknown = await failure(
			importTemplate(deps, "u1", {
				file: file({ template: productTemplate({ rules: { owner: "o", keepForever: true } }) }),
			}),
		);
		expect(unknown).toMatchObject({ code: "INVALID_TEMPLATE" });
		expect(unknown.details?.problems).toContain('rules: Unrecognized key: "keepForever"');
	});

	it("refuses a taken name, and imports under the name override", async () => {
		const { deps } = templateSetup();
		const first = await importTemplate(deps, "u1", { file: file() });
		expect(await failure(importTemplate(deps, "u1", { file: file() }))).toMatchObject({
			code: "NAME_TAKEN",
			status: 409,
			details: { id: first.template.id },
		});
		expect(
			(await importTemplate(deps, "u1", { file: file(), name: "Shop feed 2" })).template.name,
		).toBe("Shop feed 2");
	});

	it("refuses a file name that breaks the name rule, and the name override rescues it (Review Focus 5)", async () => {
		const { deps } = templateSetup();
		expect(
			await failure(importTemplate(deps, "u1", { file: file({ name: "Shop feed " }) })),
		).toMatchObject({
			code: "INVALID_FILE",
			message: `The file's name is not a valid template name (${TEMPLATE_NAME_RULE}); give one with name`,
		});
		const rescued = await importTemplate(deps, "u1", {
			file: file({ name: "Shop feed\t" }),
			name: "Shop feed",
		});
		expect(rescued.template.name).toBe("Shop feed");
	});

	it("stores the file's name and the name override in NFC, and keeps a 2,000-character description", async () => {
		const { deps } = templateSetup();
		const fromFile = await importTemplate(deps, "u1", {
			file: file({ name: "Café", description: "x".repeat(2000) }),
		});
		expect(fromFile.template).toMatchObject({ name: "Café", description: "x".repeat(2000) });
		const given = await importTemplate(deps, "u1", { file: file(), name: "Résumé" });
		expect(given.template.name).toBe("Résumé");
	});
});

describe("templates/import owner checks (spec Ruling 30)", () => {
	it("refuses rules.missing whose owner already owns entries, and imports with an owner override", async () => {
		const { deps, links } = templateSetup();
		await links.put("products:en:K1", ownedLink("shop"));
		expect(
			await failure(importTemplate(deps, "u1", { file: file({ template: missing() }) })),
		).toMatchObject({
			code: "OWNER_IN_USE",
			status: 409,
			message:
				'Owner shop is already used in products/en (existing entries); this template has rules.missing, so its missing phase would treat those entries as its own. Import it with owner set to a new owner name, or to "shop" to keep this one',
			details: { owner: "shop", templates: [], links: true },
		});
		const moved = await importTemplate(deps, "u1", {
			file: file({ template: missing() }),
			owner: "shop-2",
		});
		expect(moved.template).toMatchObject({
			owner: "shop-2",
			template: { rules: { owner: "shop-2" } },
		});
		expect(moved.check.warnings).toEqual([]);
	});

	it("refuses rules.missing whose owner another saved template uses, and keeps it when the override names it", async () => {
		const { deps } = templateSetup();
		const saved = await createTemplate(deps, "u1", { name: "Original", template: missing() });
		expect(
			await failure(importTemplate(deps, "u1", { file: file({ template: missing() }) })),
		).toMatchObject({
			code: "OWNER_IN_USE",
			details: { owner: "shop", templates: [saved.template.id], links: false },
		});
		const kept = await importTemplate(deps, "u1", {
			file: file({ template: missing() }),
			owner: "shop",
		});
		expect(kept.template.owner).toBe("shop");
		expect(kept.check.warnings).toHaveLength(1);
	});

	it("only warns without rules.missing, and an override adds an owner the template lacked", async () => {
		const { deps, links } = templateSetup();
		await links.put("products:en:K1", ownedLink("shop"));
		await createTemplate(deps, "u1", {
			name: "Original",
			template: productTemplate({ rules: { owner: "shop" } }),
		});
		const warned = await importTemplate(deps, "u1", {
			file: file({ template: productTemplate({ rules: { owner: "shop" } }) }),
		});
		expect(warned.check.warnings).toHaveLength(2);
		const added = await importTemplate(deps, "u1", {
			file: file(),
			name: "No owner",
			owner: "fresh",
		});
		expect(added.template).toMatchObject({
			owner: "fresh",
			template: { rules: { owner: "fresh" } },
		});
	});

	it("checks the size again after the owner override (plan Ruling 10)", async () => {
		const { deps } = templateSetup();
		const full = paddedTemplate("products", TEMPLATE_MAX_BYTES);
		expect(
			(await importTemplate(deps, "u1", { file: file({ template: full }) })).template.revision,
		).toBe(1);
		expect(
			await failure(
				importTemplate(deps, "u1", { file: file({ template: full }), name: "Bigger", owner: "o" }),
			),
		).toMatchObject({ code: "TEMPLATE_TOO_LARGE" });
	});
});

describe("templates/import of a template made on WordPress (template-format.md §2, §6)", () => {
	let setup: ReturnType<typeof templateSetup>;
	let wpFile: Record<string, unknown>;
	let remap: Remap;
	beforeEach(() => {
		setup = templateSetup({ collections: { books: BOOKS, products: PRODUCTS } });
		setup.lookups.defs.push(
			{ name: "genre", hierarchical: false, collections: ["books"], locale: "en" },
			{ name: "format", hierarchical: false, collections: ["books"], locale: "en" },
		);
		wpFile = {
			format: TEMPLATE_FILE_FORMAT,
			formatVersion: 1,
			generator: { plugin: "flux-importer", version: "1.0.0" },
			name: "Books",
			template: wpBookTemplate(),
		};
		remap = {
			collection: "books",
			locale: "en",
			fields: { post_title: "title", "meta:price": "price" },
		};
	});

	const importError = (input: Record<string, unknown>) =>
		failure(importTemplate(setup.deps, "u1", { file: input }));

	it("keeps target on save and export", async () => {
		const target = { entity: "post", postType: "book" };
		const { template: saved } = await createTemplate(setup.deps, "u1", {
			name: "Targeted",
			template: productTemplate({ target }),
		});
		expect(saved.template.target).toEqual(target);
		expect((await exportTemplate(setup.deps, saved.id)).file.template).toMatchObject({ target });
		const { file: exported } = await exportTemplate(setup.deps, saved.id);
		const copy = await importTemplate(setup.deps, "u2", { file: exported, name: "Copy" });
		expect(copy.template.template.target).toEqual(target);
	});

	it("import answers REMAP_REQUIRED with the needs", async () => {
		expect(await importError(wpFile)).toMatchObject({
			code: "REMAP_REQUIRED",
			status: 409,
			message:
				"This template needs a collection, a locale and a collection field for post_title and meta:price",
			details: {
				collection: true,
				locale: true,
				fields: [
					{ key: "post_title", type: "text", reason: "remap" },
					{ key: "meta:price", type: "number", reason: "remap" },
				],
				taxonomies: [],
				updateFields: ["meta:price"],
			},
		});
		expect((await setup.templates.query({ limit: 100 })).items).toEqual([]);
	});

	it("import with remap creates the template", async () => {
		const { template: saved, check } = await importTemplate(setup.deps, "u1", {
			file: wpFile,
			remap,
		});
		expect(saved.template.collection).toBe("books");
		expect(saved).toMatchObject({ collection: "books", locale: "en", name: "Books" });
		expect(saved.template).toMatchObject({
			target: { entity: "post", postType: "book" },
			fields: { title: { type: "text", from: "title" }, price: { type: "number", from: "price" } },
			rules: { mode: "upsert", updateFields: ["price"] },
		});
		expect(check).toEqual({ problems: [], warnings: [] });
	});

	it("import refuses a remap that empties updateFields, and takes the chosen ones", async () => {
		const dropped = { ...remap, fields: { post_title: "title", "meta:price": null } };
		expect(
			await failure(importTemplate(setup.deps, "u1", { file: wpFile, remap: dropped })),
		).toMatchObject({ code: "REMAP_UPDATE_FIELDS", status: 400 });
		const chosen = await importTemplate(setup.deps, "u1", {
			file: wpFile,
			remap: { ...dropped, updateFields: ["title"] },
		});
		expect(chosen.template.template.rules).toEqual({ mode: "upsert", updateFields: ["title"] });
	});

	it("import refuses a remap whose result is not a valid template", async () => {
		const bad = { ...remap, fields: { post_title: "Title", "meta:price": "price" } };
		const error = await failure(importTemplate(setup.deps, "u1", { file: wpFile, remap: bad }));
		expect(error).toMatchObject({ code: "INVALID_TEMPLATE", status: 400 });
		expect(error.details?.problems).toContain('fields.Title: Invalid field name "Title"');
		const twice = { ...remap, fields: { post_title: "title", "meta:price": "title" } };
		expect(
			await failure(importTemplate(setup.deps, "u1", { file: wpFile, remap: twice })),
		).toMatchObject({
			code: "INVALID_TEMPLATE",
			status: 400,
			details: { problems: ['fields.title: the re-map maps "post_title" and "meta:price" here'] },
		});
	});

	it("import asks to re-map a hyphenated WordPress taxonomy", async () => {
		const template = {
			...productTemplate(),
			collection: "books",
			fields: { title: { type: "text", from: "title" } },
			taxonomies: { "book-format": { from: "format" } },
			rules: { mode: "upsert", updateFields: ["taxonomies.book-format"] },
		};
		const hyphenated = { ...wpFile, template };
		expect(await importError(hyphenated)).toMatchObject({
			code: "REMAP_REQUIRED",
			status: 409,
			message: "This template needs an EmDash taxonomy for book-format",
			details: {
				collection: false,
				locale: false,
				fields: [],
				taxonomies: ["book-format"],
				updateFields: ["taxonomies.book-format"],
			},
		});
		const { template: saved, check } = await importTemplate(setup.deps, "u1", {
			file: hyphenated,
			remap: {
				collection: "books",
				locale: "en",
				fields: {},
				taxonomies: { "book-format": "format" },
			},
		});
		expect(saved.template.taxonomies).toEqual({ format: { from: "format" } });
		expect(saved.template.rules?.updateFields).toEqual(["taxonomies.format"]);
		expect(check.problems).toEqual([]);
	});

	it("import asks again about WordPress keys of an EmDash template that went to WordPress and back", async () => {
		setup.lookups.defs.push({
			name: "genre",
			hierarchical: false,
			collections: ["products"],
			locale: "en",
		});
		const original = productTemplate({
			taxonomies: { genre: { from: "Genre" } },
			rules: { mode: "upsert", updateFields: ["price", "taxonomies.genre"] },
		});
		const { template: row } = await createTemplate(setup.deps, "u1", {
			name: "Products",
			template: original,
		});
		const { file: exported } = await exportTemplate(setup.deps, row.id);
		// Its WordPress form (template-format.md §5): collection and locale kept, a target added,
		// fields re-mapped to WordPress targets, exported by the WordPress plugin.
		const stored = exported.template as Record<string, unknown>;
		const wordpress = {
			...exported,
			generator: { plugin: "flux-importer", version: "1.0.0" },
			name: "Products back",
			template: {
				...stored,
				target: { entity: "post", postType: "product" },
				fields: {
					post_title: { type: "text", from: "Name" },
					"meta:price": { type: "number", from: "Price" },
				},
				rules: { mode: "upsert", updateFields: ["meta:price", "taxonomies.genre"] },
			},
		};
		expect(await importError(wordpress)).toMatchObject({
			code: "REMAP_REQUIRED",
			status: 409,
			message: "This template needs a collection field for post_title and meta:price",
			details: {
				collection: false,
				locale: false,
				fields: [
					{ key: "post_title", type: "text", reason: "remap" },
					{ key: "meta:price", type: "number", reason: "invalid-name" },
				],
				taxonomies: [],
				updateFields: ["meta:price", "taxonomies.genre"],
			},
		});
		const { template: back, check } = await importTemplate(setup.deps, "u1", {
			file: wordpress,
			remap: {
				collection: "products",
				locale: "en",
				fields: { post_title: "title", "meta:price": "price" },
			},
		});
		expect(check).toEqual({ problems: [], warnings: [] });
		expect(back.template).toEqual({
			...row.template,
			target: { entity: "post", postType: "product" },
		});
	});

	it("import asks for a collection when a WordPress file names one this site lacks", async () => {
		const elsewhere = {
			...wpFile,
			template: { ...wpBookTemplate(), collection: "catalogue", locale: "en" },
		};
		expect(await importError(elsewhere)).toMatchObject({
			code: "REMAP_REQUIRED",
			message:
				"This template needs a collection and a collection field for post_title and meta:price",
			details: {
				collection: true,
				locale: false,
				fields: [
					{ key: "post_title", reason: "remap" },
					{ key: "meta:price", reason: "remap" },
				],
			},
		});
	});

	it("imports an EmDash file whose fields this site lacks, as before, with the site check's problems", async () => {
		const emdash = {
			format: TEMPLATE_FILE_FORMAT,
			formatVersion: 1,
			generator: { plugin: "fluximporter", version: "0.9.0" },
			name: "Elsewhere",
			template: productTemplate({
				fields: { title: { from: "Name", type: "text" }, colour: { from: "Colour", type: "text" } },
			}),
		};
		const { template: saved, check } = await importTemplate(setup.deps, "u1", { file: emdash });
		expect(Object.keys(saved.template.fields)).toEqual(["title", "colour"]);
		expect(check.problems).toEqual(['Field "colour" does not exist in collection "products"']);
	});

	it("import refuses answers that don't fit the template, naming each key", async () => {
		const error = await failure(
			importTemplate(setup.deps, "u1", {
				file: wpFile,
				remap: { ...remap, fields: { post_titel: "title", "meta:price": "price" } },
			}),
		);
		expect(error).toMatchObject({
			code: "VALIDATION_ERROR",
			status: 400,
			details: {
				problems: [
					'remap.fields.post_titel: the template maps no field "post_titel"',
					"remap.fields.post_title: answer with the collection field it writes to, or null to drop it",
				],
			},
		});
		expect((await setup.templates.query({ limit: 100 })).items).toEqual([]);
	});

	it("imports the WordPress fixture through the re-map and runs it into EmDash", async () => {
		const fixtures = new URL("../../../../docs/shared/fixtures/templates/", import.meta.url);
		const read = (name: string) => readFileSync(new URL(name, fixtures), "utf8");
		const file = JSON.parse(read("wordpress-books-csv.json"));
		const pinned = JSON.parse(read("wordpress-books-csv.remap.json"));
		expect(file).toMatchObject({ generator: { plugin: "flux-importer" } });
		expect(file.template).not.toHaveProperty("collection");

		// The re-map step asks what the pinned fixture says, and takes its answers.
		const asked = await importError(file);
		expect(asked).toMatchObject({ code: "REMAP_REQUIRED", details: pinned.needs });
		const { template: saved, check } = await importTemplate(setup.deps, "u1", {
			file,
			remap: pinned.remap,
		});
		expect(check).toEqual({ problems: [], warnings: [] });
		expect(saved.template).toEqual(pinned.template);
		expect(saved.template).toMatchObject({
			collection: "books",
			target: { entity: "post", postType: "book" },
			rules: { updateFields: ["price", "taxonomies.format"] },
		});
		expect(Object.keys(saved.template.fields)).toEqual(["title", "price"]);
		expect(Object.keys(saved.template.taxonomies ?? {})).toEqual(["genre", "format"]);

		// The saved template imports the fixture's CSV into the books collection.
		const { deps } = makeDeps();
		deps.lookups.defs.push(...setup.lookups.defs);
		const run = async (csv: string) => {
			const upload = `u${deps.source.uploads.size + 1}`;
			deps.source.add(upload, csv);
			let job: Job = await createJob(deps, {
				uploadId: upload,
				template: saved.template,
				schemaFields: BOOKS,
				linkSchema: { taxonomies: deps.lookups.defs },
			});
			for (let i = 0; i < 100 && job.status !== "completed"; i++) {
				job = await runBatch(deps, job.id, "driver");
			}
			const page = await deps.records.query({
				where: { jobId: job.id },
				orderBy: { seq: "asc" },
				limit: 100,
			});
			return { job, rows: page.items.map((i) => i.data as RecordRow) };
		};
		const csv = read("books.csv");
		const first = await run(csv);
		expect(first.job.counters).toMatchObject({ created: 2, failed: 0 });
		const entries = first.rows.map((r) => deps.content.entries.get(r.entryId!)!);
		expect(entries.map((e) => [e.slug, e.data.title, e.data.price, e.taxonomies])).toEqual([
			[
				"the-first-book",
				"The First Book",
				12.5,
				{ genre: ["fiction", "classics"], format: ["hardback"] },
			],
			["second-revised", "Second, Revised", 9, { genre: ["non-fiction"], format: ["paperback"] }],
		]);

		// rules.updateFields, re-mapped to "price": a new title is not written, a new price is.
		const second = await run(csv.replace("The First Book,12.50", "A New Title,14"));
		expect(second.job.counters).toMatchObject({ updated: 1, unchanged: 1, failed: 0 });
		const updated = deps.content.entries.get(first.rows[0]!.entryId!)!;
		expect([updated.data.title, updated.data.price]).toEqual(["The First Book", 14]);
	});

	it("re-maps the WordPress courses fixture's child map into EmDash collections (Task 42)", async () => {
		const fixtures = new URL("../../../../docs/shared/fixtures/templates/", import.meta.url);
		const read = (name: string) => JSON.parse(readFileSync(new URL(name, fixtures), "utf8"));
		const file = read("wordpress-courses-json.json");
		const pinned = read("wordpress-courses-json.remap.json");
		const courses = templateSetup({
			collections: {
				courses: [{ slug: "title", type: "string" }],
				sessions: [
					{ slug: "title", type: "string" },
					{ slug: "starts_at", type: "datetime" },
					{ slug: "seats", type: "number" },
					{
						slug: "course",
						type: "reference",
						storageless: true,
						relationSide: "parent",
						targetCollection: "courses",
					},
				],
			},
		});
		const asked = await failure(importTemplate(courses.deps, "u1", { file }));
		expect(asked).toMatchObject({
			code: "REMAP_REQUIRED",
			message:
				"This template needs a collection, a locale, a collection field for post_title and a destination for the child records sessions",
			details: pinned.needs,
		});
		// A map left unanswered is refused, naming it.
		expect(
			await failure(
				importTemplate(courses.deps, "u1", { file, remap: { ...pinned.remap, children: {} } }),
			),
		).toMatchObject({
			code: "VALIDATION_ERROR",
			details: {
				problems: [
					"remap.children.sessions: answer with the collection, fields and parent link of its children, or null to drop it",
				],
			},
		});
		const { template: saved, check } = await importTemplate(courses.deps, "u1", {
			file,
			remap: pinned.remap,
		});
		expect(check).toEqual({ problems: [], warnings: [] });
		expect(saved.template).toEqual(pinned.template);
	});

	it("asks only for what a child map's collection on this site lacks, in another platform's file", async () => {
		const courses = templateSetup({
			collections: {
				courses: [{ slug: "title", type: "string" }],
				sessions: [
					{ slug: "seats", type: "number" },
					{
						slug: "course",
						type: "reference",
						storageless: true,
						relationSide: "parent",
						targetCollection: "courses",
					},
				],
			},
		});
		const wordpress = {
			...wpFile,
			template: {
				version: 1,
				source: { format: "json" },
				collection: "courses",
				locale: "en",
				key: { from: "id" },
				fields: { title: { type: "text", from: "title" } },
				children: {
					sessions: {
						from: "sessions",
						collection: "sessions",
						key: { from: "id" },
						fields: {
							seats: { type: "number", from: "seats" },
							post_title: { type: "text", from: "t" },
						},
						parent: "course",
					},
				},
			},
		};
		expect(await failure(importTemplate(courses.deps, "u1", { file: wordpress }))).toMatchObject({
			code: "REMAP_REQUIRED",
			details: {
				collection: false,
				children: {
					sessions: {
						collection: false,
						fields: [{ key: "post_title", type: "text", reason: "remap" }],
						parent: false,
					},
				},
			},
		});
	});

	it("imports the posts template the WordPress plugin exported back into its collection", async () => {
		const fixtures = new URL("../../../../docs/shared/fixtures/templates/", import.meta.url);
		const read = (name: string) => JSON.parse(readFileSync(new URL(name, fixtures), "utf8"));
		const file = read("wordpress-posts-csv.json");
		const pinned = read("wordpress-posts-csv.remap.json");
		const original = read("emdash-posts-csv.json").template;
		expect(file).toMatchObject({
			generator: { plugin: "flux-importer" },
			template: { collection: "posts", locale: "en" },
		});
		const posts = templateSetup({
			collections: {
				posts: [
					{ slug: "title", type: "string" },
					{ slug: "excerpt", type: "string" },
					{ slug: "reading_minutes", type: "number" },
					{ slug: "featured", type: "boolean" },
					{ slug: "content", type: "portableText" },
				],
			},
		});

		// A file another platform wrote keeps its collection, so only the fields the collection
		// lacks are asked: the WordPress targets, the meta: keys as names EmDash can't use.
		const asked = await failure(importTemplate(posts.deps, "u1", { file }));
		expect(asked).toMatchObject({ code: "REMAP_REQUIRED", details: pinned.needs });
		const { template: saved } = await importTemplate(posts.deps, "u1", {
			file,
			remap: pinned.remap,
		});
		expect(saved.template).toEqual(pinned.template);

		// Back on EmDash it is the template the posts fixture exported, with target and bylines
		// kept: only the field keys and the updateFields entries naming them made the trip.
		const { target, bylines, ...rest } = saved.template as typeof saved.template & {
			bylines?: unknown;
		};
		expect(target).toEqual({ entity: "post", postType: "post" });
		expect(bylines).toEqual({ from: "author" });
		expect(JSON.parse(JSON.stringify(rest))).toEqual(original);
	});
});
