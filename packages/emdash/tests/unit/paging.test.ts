import { describe, expect, it } from "vitest";
import { UrlSourceError } from "../../src/sources/net.js";
import {
	firstPageUrl,
	linkNext,
	mergePages,
	nextPageUrl,
	PAGING_DEFAULT_PAGES,
	PAGING_MAX_PAGES,
	type Paging,
	pagedKey,
	withParam,
} from "../../src/sources/paging.js";

const ORIGIN = "https://api.example.com";
const u = (path: string) => new URL(path, ORIGIN);
const bytes = (value: unknown) =>
	new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
const text = (b: Uint8Array) => new TextDecoder().decode(b);

function page(
	body: unknown,
	headers: Record<string, string> = {},
	index = 0,
	counts: { records?: number; read?: number } = {},
) {
	return {
		headers: new Headers(headers),
		body,
		records: counts.records ?? 1,
		read: counts.read ?? 0,
		index,
	};
}

function thrown(f: () => unknown): UrlSourceError {
	try {
		f();
	} catch (e) {
		expect(e).toBeInstanceOf(UrlSourceError);
		return e as UrlSourceError;
	}
	throw new Error("expected a throw");
}

describe("paging limits", () => {
	it("allows 1 to 1,000 pages, 100 by default", () => {
		expect(PAGING_MAX_PAGES).toBe(1000);
		expect(PAGING_DEFAULT_PAGES).toBe(100);
	});
});

describe("nextPageUrl", () => {
	it("follows a Link rel=next header, resolved against the page's URL", () => {
		const next = nextPageUrl(
			{ kind: "link" },
			u("/c?p=1"),
			page(null, { link: '</c?p=2>; rel="next", </c?p=9>; rel="last"' }),
			ORIGIN,
		);
		expect(next?.href).toBe("https://api.example.com/c?p=2");
	});

	it("has no next page without a rel=next entry", () => {
		expect(nextPageUrl({ kind: "link" }, u("/c"), page(null), ORIGIN)).toBeNull();
		expect(
			nextPageUrl({ kind: "link" }, u("/c"), page(null, { link: '</c?p=1>; rel="prev"' }), ORIGIN),
		).toBeNull();
	});

	it("follows a next URL from the body at path, relative or absolute", () => {
		const next: Paging = { kind: "next", path: "links.next" };
		expect(nextPageUrl(next, u("/c"), page({ links: { next: "/c?cursor=x" } }), ORIGIN)?.href).toBe(
			"https://api.example.com/c?cursor=x",
		);
		expect(
			nextPageUrl(
				next,
				u("/c"),
				page({ links: { next: "https://API.example.com:443/c?cursor=y" } }),
				ORIGIN,
			)?.href,
		).toBe("https://api.example.com/c?cursor=y");
		expect(nextPageUrl(next, u("/v1/c"), page({ links: { next: "d?x=1" } }), ORIGIN)?.href).toBe(
			"https://api.example.com/v1/d?x=1",
		);
	});

	it("has no next page for null, a missing value or an empty string", () => {
		const next: Paging = { kind: "next", path: "meta.next" };
		for (const body of [{ meta: { next: null } }, { meta: {} }, {}, { meta: { next: "" } }]) {
			expect(nextPageUrl(next, u("/c"), page(body), ORIGIN)).toBeNull();
		}
	});

	it("fails INVALID_SOURCE on a next value that isn't a string", () => {
		const next: Paging = { kind: "next", path: "meta.next" };
		for (const value of [2, true, { href: "/c" }, ["/c"]]) {
			expect(
				thrown(() => nextPageUrl(next, u("/c"), page({ meta: { next: value } }), ORIGIN)).code,
			).toBe("INVALID_SOURCE");
		}
	});

	it("refuses a next URL on another origin with PAGING_OTHER_HOST", () => {
		for (const other of [
			"https://evil.example.com/c?p=2",
			"http://api.example.com/c?p=2",
			"https://api.example.com:8443/c?p=2",
		]) {
			const error = thrown(() =>
				nextPageUrl(
					{ kind: "link" },
					u("/c"),
					page(null, { link: `<${other}>; rel=next` }),
					ORIGIN,
				),
			);
			expect(error.code).toBe("PAGING_OTHER_HOST");
			expect(error.message).not.toContain("?p=2");
		}
	});

	it("numbers pages from start, and moves an offset by the records read (Ruling 33)", () => {
		const paged: Paging = { kind: "page", param: "page", start: 0 };
		expect(nextPageUrl(paged, u("/c?page=0&q=a"), page({}, {}, 0), ORIGIN)?.href).toBe(
			"https://api.example.com/c?page=1&q=a",
		);
		const offset: Paging = { kind: "offset", param: "skip", size: 50, sizeParam: "limit" };
		// The second page returned 20 records, not 50: the next offset is 50 + 20.
		const second = page({}, {}, 1, { records: 20, read: 50 });
		expect(nextPageUrl(offset, u("/c?skip=50&limit=50"), second, ORIGIN)?.href).toBe(
			"https://api.example.com/c?skip=70&limit=50",
		);
	});

	it("fails INVALID_SOURCE for a next kind on JSON Lines, which has no document", () => {
		const next: Paging = { kind: "next", path: "next" };
		expect(thrown(() => nextPageUrl(next, u("/c"), page(undefined), ORIGIN)).code).toBe(
			"INVALID_SOURCE",
		);
	});
});

describe("linkNext", () => {
	it.each([
		['<https://a.example/n>; rel="next"', "https://a.example/n"],
		['<https://a.example/n>; rel="next last"', "https://a.example/n"],
		['<https://a.example/n>; REL="Next"', "https://a.example/n"],
		['<https://a.example/p>; rel="prev", <https://a.example/n>; rel=next', "https://a.example/n"],
		['<https://a.example/n?a=1,2>; title="x, y"; rel="next"', "https://a.example/n?a=1,2"],
		["<https://a.example/1>; rel=next, <https://a.example/2>; rel=next", "https://a.example/1"],
		['<https://a.example/n>; rel="nextpage"', null],
		["garbage", null],
		["", null],
	])("reads %j", (header, expected) => {
		expect(linkNext(header)).toBe(expected);
	});
});

describe("firstPageUrl and withParam", () => {
	it("sets a page or offset parameter, replacing every occurrence and keeping the rest", () => {
		expect(firstPageUrl({ kind: "page", param: "page" }, u("/c"))?.href).toBe(
			"https://api.example.com/c?page=1",
		);
		expect(
			firstPageUrl({ kind: "offset", param: "o", size: 25, sizeParam: "n" }, u("/c?x=a+b"))?.href,
		).toBe("https://api.example.com/c?x=a+b&o=0&n=25");
		expect(firstPageUrl({ kind: "offset", param: "o", size: 25 }, u("/c"))?.href).toBe(
			"https://api.example.com/c?o=0",
		);
		expect(withParam(u("/c?p=3&a=%2F&p=4&b#frag"), "p", 7).href).toBe(
			"https://api.example.com/c?p=7&a=%2F&b#frag",
		);
		expect(withParam(u("/c?page%20no=3"), "page no", 4).href).toBe(
			"https://api.example.com/c?page+no=4",
		);
	});

	it("keeps the source URL for the link and next kinds", () => {
		expect(firstPageUrl({ kind: "link" }, u("/c?p=1")).href).toBe("https://api.example.com/c?p=1");
	});
});

describe("mergePages", () => {
	it("merges pages into page 1's document at source.records", () => {
		const p1 = bytes({ data: { items: [1, 2] }, meta: { page: 1 } });
		const p2 = bytes({ data: { items: [3, 4] }, meta: { page: 2 } });
		expect(JSON.parse(text(mergePages("json", "data.items", [p1, p2])))).toEqual({
			data: { items: [1, 2, 3, 4] },
			meta: { page: 1 },
		});
	});

	it("writes compact JSON, so equal content gives equal bytes", () => {
		const p1 = bytes('{ "items" : [ {"a": "x/é"} ],\n "n": 1 }');
		const p2 = bytes('{"items":[{"a":2}]}');
		expect(text(mergePages("json", "items", [p1, p2]))).toBe(
			'{"items":[{"a":"x/é"},{"a":2}],"n":1}',
		);
	});

	it("merges top-level arrays when there is no records path", () => {
		expect(text(mergePages("json", undefined, [bytes([1]), bytes([]), bytes([2, 3])]))).toBe(
			"[1,2,3]",
		);
	});

	it("treats a missing or null records value after page 1 as an empty page", () => {
		const p1 = bytes({ items: [1] });
		expect(text(mergePages("json", "items", [p1, bytes({}), bytes({ items: null })]))).toBe(
			'{"items":[1]}',
		);
	});

	it("fails INVALID_SOURCE when page 1 has no records array, a later page has another value, or JSON is invalid", () => {
		expect(thrown(() => mergePages("json", "items", [bytes({ data: [] })])).code).toBe(
			"INVALID_SOURCE",
		);
		expect(thrown(() => mergePages("json", undefined, [bytes({ items: [] })])).code).toBe(
			"INVALID_SOURCE",
		);
		expect(
			thrown(() => mergePages("json", "items", [bytes({ items: [1] }), bytes({ items: "x" })]))
				.code,
		).toBe("INVALID_SOURCE");
		expect(thrown(() => mergePages("json", "items", [bytes("{nope")])).code).toBe("INVALID_SOURCE");
	});

	it("keeps an empty object and key order in page 1's document", () => {
		const p1 = bytes('{"meta":{},"items":[1],"tags":[]}');
		expect(text(mergePages("json", "items", [p1, bytes({ items: [2] })]))).toBe(
			'{"meta":{},"items":[1,2],"tags":[]}',
		);
	});

	it("joins JSON Lines pages' non-blank lines, each ended by a newline", () => {
		const merged = mergePages("jsonl", undefined, [
			bytes('{"a":1}\n\n  \n{"a":2}'),
			bytes('﻿{"a":3}\r\n'),
			bytes(""),
		]);
		expect(text(merged)).toBe('{"a":1}\n{"a":2}\n{"a":3}\r\n');
	});
});

describe("pagedKey", () => {
	it("is the same for the same format, records path and paging, whatever the key order", () => {
		const a = pagedKey({
			format: "json",
			records: "items",
			paging: { kind: "page", param: "p", start: 0 },
		});
		const b = pagedKey({
			paging: { start: 0, param: "p", kind: "page" },
			records: "items",
			format: "json",
		});
		expect(a).toBe(b);
		expect(
			pagedKey({ format: "json", records: "data", paging: { kind: "page", param: "p", start: 0 } }),
		).not.toBe(a);
	});
});
