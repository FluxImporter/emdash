import { describe, expect, it } from "vitest";
import {
	keyOfReading,
	keyOfSource,
	readingOfKey,
	resolveOfferedPath,
	resolvePath,
	sampleColumns,
	sourceOfKey,
} from "../../src/admin/wizard/sample.js";
import {
	resolveOfferedPath as engineResolveOfferedPath,
	resolvePath as engineResolvePath,
} from "../../src/sources/paths.js";
import type { SourceFormat } from "../../src/sources/reader.js";

/** The browser's copy of `resolvePath` agrees with the engine's (plan Ruling 8, preflight F23). */
describe("resolvePath", () => {
	const xml = {
		"@id": "7",
		title: "Hello",
		price: { "@currency": "EUR", "#text": "9.50" },
		flag: { "@set": "yes" },
		body: { p: ["one", "two"] },
		tags: { tag: ["a", "b"] },
	};
	const cases: [string, unknown, string, SourceFormat][] = [
		["JSON nested", { a: { b: { c: 3 } } }, "a.b.c", "json"],
		["JSON missing", { a: { b: 1 } }, "a.x", "json"],
		["JSON null", { a: null }, "a", "json"],
		["JSON through null", { a: null }, "a.b", "json"],
		["JSON Lines nested", { a: { b: "x" } }, "a.b", "jsonl"],
		["array stop", { a: [{ b: 1 }, { b: 2 }] }, "a.b", "json"],
		["inherited key", { a: 1 }, "toString", "json"],
		["XML attribute", xml, "@id", "xml"],
		["XML #text", xml, "price/#text", "xml"],
		["XML #text of a text element", xml, "title/#text", "xml"],
		["XML #text past a string", xml, "title/#text/x", "xml"],
		["XML text element", xml, "price", "xml"],
		["XML attribute-only element", xml, "flag", "xml"],
		["XML child element", xml, "body/p", "xml"],
		["XML element attribute", xml, "price/@currency", "xml"],
		["CSV dotted header", { "a.b": "1", a: { b: "2" } }, "a.b", "csv"],
		["CSV missing column", { a: "1" }, "b", "csv"],
		["XLSX column", { Name: "x", _row: 2 }, "_row", "xlsx"],
		["CSV non-object", "text", "a", "csv"],
	];

	it.each(cases)("agrees with the engine on %s", (_, value, path, format) => {
		expect(resolvePath(value, path, format)).toEqual(engineResolvePath(value, path, format));
	});

	it("reads an attribute-only XML element as empty text and #text as its text", () => {
		expect(resolvePath(xml, "flag", "xml")).toBe("");
		expect(resolvePath(xml, "price", "xml")).toBe("9.50");
		expect(resolvePath(xml, "title/#text", "xml")).toBe("Hello");
	});
});

/** The browser's copy of `resolveOfferedPath` agrees with the engine's. */
describe("resolveOfferedPath", () => {
	const record = {
		"No. of units": 3,
		meta: { "a.b": { c: 1 }, list: [1] },
		"`a.b`": "column",
		"product-info": { "No. of units": 4 },
	};
	const cases: [string, string, SourceFormat][] = [
		["a quoted key", "`No. of units`", "jsonl"],
		["a quoted nested key", "meta.`a.b`", "json"],
		["a quoted key under a quoted name", "`product-info`.`No. of units`", "json"],
		["past a quoted key", "meta.`a.b`.c", "json"],
		["a plain path", "meta.list", "json"],
		["a missing quoted key", "`b.a`", "json"],
		["an unclosed backtick", "`No. of units", "json"],
		["text after a backtick", "meta.`a.b`c", "json"],
		["a CSV header with backticks", "`a.b`", "csv"],
		["an XLSX header with backticks", "`a.b`", "xlsx"],
	];

	it.each(cases)("agrees with the engine on %s", (_, path, format) => {
		expect(resolveOfferedPath(record, path, format)).toEqual(
			engineResolveOfferedPath(record, path, format),
		);
	});
});

describe("sampleColumns", () => {
	it("lists a dotted key as an expression column and skips a key with a backtick", () => {
		const columns = sampleColumns(
			{
				records: [
					{ sku: "A1", "No. of units": 3, meta: { "a.b": "x" } },
					{ sku: "B2", "No. of units": 5 },
				],
				// A path that holds a backtick but quotes nothing can't be read: it is left out.
				paths: ["sku", "`No. of units`", "meta.`a.b`", "it`s"],
			},
			"jsonl",
		);
		expect(columns).toEqual([
			{ key: "sku", values: ["A1", "B2"] },
			{ key: "`No. of units`", values: [3, 5], expr: true },
			{ key: "meta.`a.b`", values: ["x", undefined], expr: true },
		]);
	});

	it("keeps a CSV header with a backtick and a dot as a column name, read with from", () => {
		const columns = sampleColumns({ headers: ["`Unit.price`", "sku"], rows: [["3", "A"]] }, "csv");
		expect(columns).toEqual([
			{ key: "`Unit.price`", values: ["3"] },
			{ key: "sku", values: ["A"] },
		]);
		expect(sourceOfKey("`Unit.price`", columns)).toEqual({ from: "`Unit.price`" });
		expect(keyOfSource({ expr: "`Unit.price`" }, columns)).toBeNull();
		expect(keyOfSource({ from: "`Unit.price`" }, columns)).toBe("`Unit.price`");
	});

	it("reads a quoted column with expr, and an expr naming it as its key", () => {
		const columns = sampleColumns(
			{ records: [{ "No. of units": 3 }], paths: ["`No. of units`"] },
			"json",
		);
		expect(sourceOfKey("`No. of units`", columns)).toEqual({ expr: "`No. of units`" });
		expect(keyOfSource({ expr: "`No. of units`" }, columns)).toBe("`No. of units`");
		// A hand-written expression reads no key.
		expect(keyOfSource({ expr: "$string(`No. of units`)" }, columns)).toBeNull();
		expect(keyOfSource(undefined, columns)).toBeNull();
	});

	it("reads a quoted key by the source format alone, for when no sample is loaded", () => {
		expect(readingOfKey("`No. of units`", "jsonl")).toEqual({ expr: "`No. of units`" });
		expect(readingOfKey("meta.sku", "json")).toEqual({ from: "meta.sku" });
		expect(readingOfKey("`Unit.price`", "csv")).toEqual({ from: "`Unit.price`" });
		expect(keyOfReading({ expr: "`product-info`.`No. of units`" }, "json")).toBe(
			"`product-info`.`No. of units`",
		);
		expect(keyOfReading({ from: "it`s" }, "json")).toBe("it`s");
		expect(keyOfReading({ expr: "`Unit.price`" }, "csv")).toBeNull();
		expect(keyOfReading({ expr: "$string(`No. of units`)" }, "json")).toBeNull();
		expect(keyOfReading(undefined, "json")).toBeNull();
	});

	it("builds CSV columns from headers and rows, undefined for short rows", () => {
		const columns = sampleColumns(
			{
				headers: ["sku", "name", "price"],
				rows: [
					["A1", "Pen", "1.50"],
					["B2", "Ink"],
				],
			},
			"csv",
		);
		expect(columns).toEqual([
			{ key: "sku", values: ["A1", "B2"] },
			{ key: "name", values: ["Pen", "Ink"] },
			{ key: "price", values: ["1.50", undefined] },
		]);
	});

	it("builds JSON/XML columns from paths and records", () => {
		const json = sampleColumns(
			{
				records: [{ id: 1, meta: { tags: ["a"] } }, { id: 2 }],
				paths: ["id", "meta.tags"],
			},
			"json",
		);
		expect(json).toEqual([
			{ key: "id", values: [1, 2] },
			{ key: "meta.tags", values: [["a"], undefined] },
		]);

		const xml = sampleColumns(
			{
				records: [{ "@id": "1", title: "A" }, { title: { "#text": "B", "@lang": "en" } }],
				paths: ["@id", "title"],
			},
			"xml",
		);
		expect(xml).toEqual([
			{ key: "@id", values: ["1", undefined] },
			{ key: "title", values: ["A", "B"] },
		]);
	});

	it("has keys and no values for a header-only CSV, and nothing for an empty JSON sample", () => {
		expect(sampleColumns({ headers: ["a"], rows: [] }, "csv")).toEqual([{ key: "a", values: [] }]);
		expect(sampleColumns({ records: [], paths: [] }, "json")).toEqual([]);
	});
});
