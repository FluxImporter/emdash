import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	acceptsUploadable,
	altConverter,
	attachmentMapKey,
	attachmentOf,
	expiryOf,
	matchesMime,
	mediaMapKey,
	mediaTypeProblem,
	mediaUrlConverter,
	normalizeMediaUrl,
} from "../../src/engine/media.js";
import { convertPortableText } from "../../src/engine/portable-text.js";
import {
	applyTemplate,
	type CompileContext,
	compileTemplate,
	type Template,
	templatePaths,
	templateSchema,
	usesMedia,
} from "../../src/engine/template.js";

const err = (code: string) => expect.objectContaining({ ok: false, code });

function compiled(fields: Record<string, unknown>, context: CompileContext = {}) {
	const t = templateSchema.parse({
		version: 1,
		collection: "products",
		locale: "en",
		key: { from: "sku" },
		fields,
	}) as Template;
	const result = compileTemplate(t, context);
	if (!result.ok) throw new Error(result.problems.join("; "));
	return result.compiled;
}

describe("normalizeMediaUrl", () => {
	it("normalizes host case, default ports and percent-encoding, drops the fragment, keeps the query", () => {
		expect(
			normalizeMediaUrl("HTTPS://CDN.Example.com:443/a/../b%7e/Photo.JPG?w=1&W=2#top"),
		).toEqual({ ok: true, url: "https://cdn.example.com/b~/Photo.JPG?w=1&W=2" });
		expect(normalizeMediaUrl("http://example.com:80")).toEqual({
			ok: true,
			url: "http://example.com/",
		});
		expect(normalizeMediaUrl("http://example.com:8080/x y")).toEqual({
			ok: true,
			url: "http://example.com:8080/x%20y",
		});
	});

	it("gives one URL for every spelling of an unreserved character and keeps reserved ones encoded", () => {
		const urls = ["https://e.com/a%7E", "https://e.com/a%7e", "https://e.com/a~"].map((u) =>
			normalizeMediaUrl(u),
		);
		for (const u of urls) expect(u).toEqual({ ok: true, url: "https://e.com/a~" });
		expect(normalizeMediaUrl("https://e.com/a%2fb%3f?q=%2f%41%7e")).toEqual({
			ok: true,
			url: "https://e.com/a%2Fb%3F?q=%2FA~",
		});
	});

	it("drops the fragment before the length check", () => {
		expect(normalizeMediaUrl(`https://e.com/a.png#${"f".repeat(3000)}`)).toEqual({
			ok: true,
			url: "https://e.com/a.png",
		});
	});

	it("refuses relative, data:, userinfo and overlong URLs", () => {
		expect(normalizeMediaUrl("/images/a.png")).toEqual({
			ok: false,
			message: "The URL is not valid",
		});
		expect(normalizeMediaUrl("data:image/png;base64,iVBORw0KGgo=")).toEqual({
			ok: false,
			message: 'The URL scheme "data:" is not allowed; use http or https',
		});
		expect(normalizeMediaUrl("https://user:pw@example.com/a.png")).toEqual({
			ok: false,
			message: "URLs cannot contain a user name or password; use a credential",
		});
		expect(normalizeMediaUrl(`https://example.com/${"a".repeat(2048)}`)).toEqual({
			ok: false,
			message: "URLs are limited to 2048 characters",
		});
	});
});

describe("mediaMapKey", () => {
	it("is u and the SHA-256 of the normalized URL, stable and distinct", () => {
		const key = mediaMapKey("https://cdn.example.com/a.png");
		expect(key).toBe("u6155f67efa620e76fd5fb2c42f3676aec9cba0ee554f6ad1f33773ff1d26f587");
		expect(mediaMapKey("https://cdn.example.com/a.png")).toBe(key);
		expect(mediaMapKey("https://cdn.example.com/A.png")).not.toBe(key);
	});
});

describe("mediaUrlConverter and altConverter", () => {
	it("gives null for a missing, null or blank URL, and trims", () => {
		expect(mediaUrlConverter(undefined)).toEqual({ ok: true, value: null });
		expect(mediaUrlConverter(null)).toEqual({ ok: true, value: null });
		expect(mediaUrlConverter("  ")).toEqual({ ok: true, value: null });
		expect(mediaUrlConverter(" https://x.test/a.png ")).toEqual({
			ok: true,
			value: { url: "https://x.test/a.png", key: mediaMapKey("https://x.test/a.png") },
		});
	});

	it("refuses numbers, booleans, objects and arrays as URLs", () => {
		expect(mediaUrlConverter(42)).toEqual({
			ok: false,
			code: "not_scalar",
			message: "Expected a URL as text or an attachment, found a number",
		});
		expect(mediaUrlConverter(true)).toEqual(err("not_scalar"));
		expect(mediaUrlConverter({ url: "x" })).toEqual(err("not_scalar"));
		expect(mediaUrlConverter(["https://x.test/a.png"])).toEqual({
			ok: false,
			code: "not_scalar",
			message: "Expected a URL as text or an attachment, found an array",
		});
		expect(mediaUrlConverter("ftp://x.test/a.png")).toEqual(err("invalid_media_url"));
	});

	it("reads alt text from scalars, trimmed, with empty as none and a 1,000-character limit", () => {
		expect(altConverter(" A red chair ")).toEqual({ ok: true, value: "A red chair" });
		expect(altConverter(7)).toEqual({ ok: true, value: "7" });
		expect(altConverter("   ")).toEqual({ ok: true, value: null });
		expect(altConverter(null)).toEqual({ ok: true, value: null });
		expect(altConverter("a".repeat(1000))).toEqual({ ok: true, value: "a".repeat(1000) });
		expect(altConverter("a".repeat(1001))).toEqual({
			ok: false,
			code: "alt_too_long",
			message: "The alt text has 1001 characters; at most 1000 are allowed",
		});
		expect(altConverter({ a: 1 })).toEqual(err("not_scalar"));
	});
});

describe("attachment objects (template-format.md section 12.2)", () => {
	const att = (id: string, url = "https://dl.example/a.png?x=1") => ({ id, url });

	it("keys an attachment by a and the SHA-256 of its id, apart from URL keys", () => {
		expect(attachmentMapKey("att1")).toBe(
			"a35143e7a5239313ee73b81f2f99b785aaed42d9572d1f797dc19fa14aa6b081f",
		);
		expect(attachmentMapKey("att1")).not.toBe(attachmentMapKey("att2"));
		expect(attachmentMapKey("x").slice(1)).toBe(mediaMapKey("x").slice(1));
	});

	it("converts an attachment and keys it by id", () => {
		expect(
			mediaUrlConverter({ id: "att1", url: "https://dl.example/a.png?x=1", filename: "a.png" }),
		).toMatchObject({
			ok: true,
			value: {
				url: "https://dl.example/a.png?x=1",
				key: attachmentMapKey("att1"),
				filename: "a.png",
			},
		});
	});

	it("normalizes the attachment's URL and ignores other keys", () => {
		expect(
			mediaUrlConverter({
				id: "att1",
				url: " https://DL.example/a%7e.png#f ",
				type: "image/png",
				size: 12,
				width: 4,
			}),
		).toEqual({
			ok: true,
			value: { url: "https://dl.example/a~.png", key: attachmentMapKey("att1") },
		});
	});

	it("takes the first attachment of a list and treats an empty list as empty", () => {
		expect(mediaUrlConverter([att("att1"), att("att2", "https://dl.example/b.png")])).toEqual({
			ok: true,
			value: { url: "https://dl.example/a.png?x=1", key: attachmentMapKey("att1") },
		});
		expect(mediaUrlConverter([])).toEqual({ ok: true, value: null });
	});

	it("still refuses a list of strings and an object without id with not_scalar", () => {
		expect(mediaUrlConverter(["https://x.test/a.png"])).toEqual(err("not_scalar"));
		expect(mediaUrlConverter({ url: "https://x.test/a.png" })).toEqual({
			ok: false,
			code: "not_scalar",
			message: "Expected a URL as text or an attachment, found an object",
		});
		expect(mediaUrlConverter([{ url: "https://x.test/a.png" }, att("att1")])).toEqual(
			err("not_scalar"),
		);
		expect(mediaUrlConverter({ id: 7, url: "https://x.test/a.png" })).toEqual(err("not_scalar"));
		expect(mediaUrlConverter({ id: "att1", url: 7 })).toEqual(err("not_scalar"));
	});

	it("accepts an id of 1 to 200 characters", () => {
		expect(attachmentOf(att("x".repeat(200)))).not.toBeNull();
		expect(attachmentOf(att("😀".repeat(200)))).not.toBeNull();
		expect(attachmentOf(att("x".repeat(201)))).toBeNull();
		expect(attachmentOf(att(""))).toBeNull();
		expect(mediaUrlConverter(att("x".repeat(201)))).toEqual(err("not_scalar"));
	});

	it("checks the attachment's URL as a media URL", () => {
		expect(mediaUrlConverter(att("att1", "ftp://x.test/a.png"))).toEqual(err("invalid_media_url"));
		expect(mediaUrlConverter(att("att1", "  "))).toEqual(err("invalid_media_url"));
	});

	it("reads the optional keys only when they have the right type", () => {
		expect(
			attachmentOf({ id: "a", url: "u", filename: "f.png", type: "image/png", size: 3, extra: 1 }),
		).toEqual({ id: "a", url: "u", filename: "f.png", type: "image/png", size: 3 });
		expect(attachmentOf({ id: "a", url: "u", filename: 5, type: null, size: "3" })).toEqual({
			id: "a",
			url: "u",
		});
		expect(attachmentOf(null)).toBeNull();
		expect(attachmentOf([att("a")])).toBeNull();
		expect(attachmentOf("https://x.test/a.png")).toBeNull();
	});

	it("leaves out a blank filename, so the name comes from the URL", () => {
		expect(mediaUrlConverter({ ...att("att1"), filename: "  " })).toEqual({
			ok: true,
			value: { url: "https://dl.example/a.png?x=1", key: attachmentMapKey("att1") },
		});
	});

	it("keeps expiresAt and refresh, and passes them to the media request (Wave 3)", async () => {
		const notion = {
			id: "notion:b:7f1c",
			url: "https://prod-files.test/a/photo.png?X-Amz-Signature=1",
			expiresAt: "2026-12-01T13:00:00.000Z",
			refresh: "block:7f1c",
		};
		expect(attachmentOf(notion)).toEqual(notion);
		expect(mediaUrlConverter(notion)).toEqual({
			ok: true,
			value: {
				url: notion.url,
				key: attachmentMapKey("notion:b:7f1c"),
				expiresAt: "2026-12-01T13:00:00.000Z",
				refresh: "block:7f1c",
			},
		});
		const c = compiled({ photo: { from: "Photo", type: "image" } });
		expect(await applyTemplate(c, { sku: "A1", Photo: notion })).toMatchObject({
			ok: true,
			value: {
				media: {
					photo: {
						key: attachmentMapKey("notion:b:7f1c"),
						expiresAt: "2026-12-01T13:00:00.000Z",
						refreshRef: "block:7f1c",
						refresh: false,
					},
				},
			},
		});
	});

	it("refuses a refresh that isn't 1 to 500 characters with not_scalar; null is absent", () => {
		expect(attachmentOf({ ...att("a"), refresh: "r".repeat(500) })).not.toBeNull();
		expect(attachmentOf({ ...att("a"), refresh: "😀".repeat(500) })).not.toBeNull();
		for (const refresh of ["r".repeat(501), "", 7, ["block:b1"], { id: "b1" }]) {
			expect(attachmentOf({ ...att("a"), refresh })).toBeNull();
		}
		expect(mediaUrlConverter({ ...att("a"), refresh: "r".repeat(501) })).toEqual(err("not_scalar"));
		expect(attachmentOf({ ...att("a"), refresh: null })).toEqual(att("a"));
	});

	it("ignores an expiresAt that isn't an ISO 8601 date and time with a zone", () => {
		for (const good of [
			"2026-12-01T13:00:00Z",
			"2026-12-01T13:00:00.5+02:00",
			"2026-12-01T13:00+0000",
		]) {
			expect(attachmentOf({ ...att("a"), expiresAt: good })?.expiresAt).toBe(good);
		}
		for (const bad of [
			"2026-12-01T13:00:00",
			"2026-12-01",
			"2026-02-30T13:00:00Z",
			"2026-12-01T24:00:00Z",
			"soon",
			1767272400,
			null,
		]) {
			expect(attachmentOf({ ...att("a"), expiresAt: bad })).toEqual(att("a"));
		}
		expect(expiryOf("2026-12-01T13:00:00.000Z")).toBe(Date.UTC(2026, 11, 1, 13));
		expect(expiryOf("2026-12-01T13:00:00.5+02:00")).toBe(Date.UTC(2026, 11, 1, 11, 0, 0, 500));
		expect(expiryOf("2026-12-01T13:00-0130")).toBe(Date.UTC(2026, 11, 1, 14, 30));
		expect(expiryOf("2026-12-01T13:00:00")).toBeNull();
	});

	it("maps an attachment list into a media request with its key and filename", async () => {
		const c = compiled({ photo: { from: "Photos", type: "image" } });
		expect(
			await applyTemplate(c, {
				sku: "A1",
				Photos: [{ id: "att1", url: "https://dl.example/a.png", filename: "Chair.png" }],
			}),
		).toEqual({
			ok: true,
			value: {
				key: "A1",
				data: {},
				media: {
					photo: {
						kind: "image",
						url: "https://dl.example/a.png",
						key: attachmentMapKey("att1"),
						filename: "Chair.png",
						alt: null,
						refresh: false,
					},
				},
			},
		});
	});
});

describe("attachments that need the source's credentials (template-format.md section 12.3)", () => {
	type MediaCase =
		| { input: unknown; output: Record<string, unknown> }
		| { html: string; output: { images: Record<string, unknown>[] } };
	const mediaCases = JSON.parse(
		readFileSync(
			new URL("../../../../docs/shared/fixtures/media-cases.json", import.meta.url),
			"utf8",
		),
	) as MediaCase[];

	it("mediaUrlConverter keeps auth only when it is exactly 'source'", () => {
		const url = "https://pim.example.com/f.jpg";
		const keep = mediaUrlConverter({ id: "a1", url, auth: "source" });
		expect(keep).toEqual({ ok: true, value: { url, key: attachmentMapKey("a1"), auth: "source" } });
		for (const auth of [true, "Source", "source ", 1, null, {}, ["source"]]) {
			expect(mediaUrlConverter({ id: "a1", url, auth }), String(auth)).toEqual({
				ok: true,
				value: { url, key: attachmentMapKey("a1") },
			});
		}
		// The media-cases inputs that carry auth give what the shared file says.
		const withAuth = mediaCases.filter(
			(c): c is { input: Record<string, unknown>; output: Record<string, unknown> } =>
				"input" in c && typeof c.input === "object" && c.input !== null && "auth" in c.input,
		);
		expect(withAuth.map((c) => c.input.auth)).toEqual(["source", true]);
		for (const c of withAuth) {
			const r = mediaUrlConverter(c.input);
			if (!r.ok || r.value === null) throw new Error("expected a request");
			const { url: u, key, auth } = r.value;
			expect({ url: u, key, ...(auth === undefined ? {} : { auth }) }).toEqual(c.output);
		}
	});

	it("stored Portable Text has no data-flux-attachment-auth; the image keeps auth", () => {
		const html =
			'<p><img data-flux-attachment-id="a2" data-flux-attachment-auth="source" src="https://pim.example.com/g.jpg">' +
			'<img data-flux-attachment-id="a3" data-flux-attachment-auth="yes" src="https://pim.example.com/h.jpg">' +
			'<img data-flux-attachment-auth="source" src="https://pim.example.com/i.jpg"></p>';
		const converted = convertPortableText(html, {
			format: "html",
			baseUrl: null,
			images: "import",
			imageErrors: "drop",
			unknownMarkup: "warn",
		});
		expect(JSON.stringify(converted.draft?.blocks)).not.toContain("data-flux");
		expect(converted.draft?.images.map((i) => i.auth)).toEqual(["source", undefined, undefined]);
		const htmlCase = mediaCases.find((c) => "html" in c);
		expect(htmlCase && "html" in htmlCase && htmlCase.output.images.at(-1)).toEqual({
			url: "https://pim.example.com/g.jpg",
			key: attachmentMapKey("a2"),
			alt: null,
			auth: "source",
		});
	});
});

describe("media type rules", () => {
	it("matches MIME types and prefixes as EmDash does", () => {
		expect(matchesMime("image/PNG; charset=x", ["image/png"])).toBe(true);
		expect(matchesMime("video/mp4", ["video/"])).toBe(true);
		expect(matchesMime("image/png", [".png", "image/"])).toBe(true);
		expect(matchesMime("image/png", [".png"])).toBe(false);
	});

	it("knows whether a field accepts anything EmDash's upload allows", () => {
		expect(acceptsUploadable(["image/svg+xml"], "image")).toBe(false);
		expect(acceptsUploadable([".png"], "image")).toBe(false);
		expect(acceptsUploadable(["image/svg+xml", "image/png"], "image")).toBe(true);
		expect(acceptsUploadable(["image/"], "image")).toBe(true);
		expect(acceptsUploadable(["video/mp4"], "file")).toBe(true);
		expect(acceptsUploadable(["application/pdf"], "image")).toBe(false);
		expect(acceptsUploadable(["application/zip"], "file")).toBe(false);
	});

	it("explains why a type cannot go into a field", () => {
		expect(mediaTypeProblem("image/png", "image", undefined)).toBeNull();
		expect(mediaTypeProblem("image/svg+xml", "image", ["image/svg+xml"])).toBe(
			"EmDash does not accept image/svg+xml uploads",
		);
		expect(mediaTypeProblem("application/pdf", "image", undefined)).toBe(
			"An image field cannot take application/pdf",
		);
		expect(mediaTypeProblem("application/pdf", "file", ["image/png"])).toBe(
			"The field accepts only image/png, not application/pdf",
		);
		expect(mediaTypeProblem("video/mp4", "file", [])).toBeNull();
		expect(mediaTypeProblem("Image/PNG; charset=x", "image", ["image/png"])).toBeNull();
	});
});

describe("image and file mappings", () => {
	it("parses image and file mappings with alt and refresh, and refuses alt on a file", () => {
		const fields = {
			photo: { from: "Img", type: "image", alt: { from: "Alt" }, refresh: true },
			manual: { expr: "'https://x.test/' & sku & '.pdf'", type: "file" },
		};
		expect(compiled(fields).media).toEqual(
			new Map([
				["photo", { kind: "image", refresh: true, alt: { from: "Alt", expr: null } }],
				["manual", { kind: "file", refresh: false, alt: null }],
			]),
		);
		const parse = (f: Record<string, unknown>) =>
			templateSchema.safeParse({
				version: 1,
				collection: "products",
				locale: "en",
				key: { from: "sku" },
				fields: { f },
			}).success;
		expect(parse({ from: "U", type: "file", alt: { from: "A" } })).toBe(false);
		expect(parse({ from: "U", type: "image", alt: { from: "A", expr: "x" } })).toBe(false);
		expect(parse({ from: "U", type: "image", alt: {} })).toBe(false);
		expect(parse({ from: "U", type: "image", refresh: "yes" })).toBe(false);
	});

	it("reports an alt expression that does not compile under its field", () => {
		const t = templateSchema.parse({
			version: 1,
			collection: "products",
			locale: "en",
			key: { from: "sku" },
			fields: { photo: { from: "Img", type: "image", alt: { expr: "(" } } },
		});
		const result = compileTemplate(t);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.problems[0]).toMatch(/^fields\.photo\.alt\.expr: /);
	});

	it("maps URLs and alt text into media requests, kept out of data", async () => {
		const c = compiled({
			title: { from: "Name", type: "text" },
			photo: { from: "Img", type: "image", alt: { expr: "'Photo of ' & Name" } },
			manual: { from: "Pdf", type: "file", refresh: true },
		});
		const result = await applyTemplate(c, {
			sku: "A1",
			Name: "Chair",
			Img: " https://CDN.test/chair.png#x ",
			Pdf: "https://cdn.test/a1.pdf",
		});
		expect(result).toEqual({
			ok: true,
			value: {
				key: "A1",
				data: { title: "Chair" },
				media: {
					photo: {
						kind: "image",
						url: "https://cdn.test/chair.png",
						key: mediaMapKey("https://cdn.test/chair.png"),
						alt: "Photo of Chair",
						refresh: false,
					},
					manual: {
						kind: "file",
						url: "https://cdn.test/a1.pdf",
						key: mediaMapKey("https://cdn.test/a1.pdf"),
						alt: null,
						refresh: true,
					},
				},
			},
		});
	});

	it("gives null for an empty URL without reading its alt, and fails a required one", async () => {
		const c = compiled(
			{
				photo: { from: "Img", type: "image", alt: { expr: "$number('not a number')" } },
				manual: { from: "Pdf", type: "file" },
			},
			{
				targets: {
					photo: { type: "image", required: false },
					manual: { type: "file", required: true },
				},
			},
		);
		expect(await applyTemplate(c, { sku: "A1", Img: "", Pdf: "https://x.test/a.pdf" })).toEqual({
			ok: true,
			value: {
				key: "A1",
				data: {},
				media: {
					photo: null,
					manual: {
						kind: "file",
						url: "https://x.test/a.pdf",
						key: mediaMapKey("https://x.test/a.pdf"),
						alt: null,
						refresh: false,
					},
				},
			},
		});
		expect(await applyTemplate(c, { sku: "A1", Img: "", Pdf: " " })).toEqual({
			ok: false,
			key: "A1",
			errors: [{ field: "manual", code: "required", message: "The field is required" }],
		});
	});

	it("reports URL and alt errors under the field and its alt", async () => {
		const c = compiled({
			photo: { from: "Img", type: "image", alt: { from: "Alt" } },
			icon: { from: "Icon", type: "image" },
		});
		expect(
			await applyTemplate(c, {
				sku: "A1",
				Img: "https://x.test/a.png",
				Alt: "a".repeat(1001),
				Icon: "icons/a.png",
			}),
		).toEqual({
			ok: false,
			key: "A1",
			errors: [
				{
					field: "photo.alt",
					code: "alt_too_long",
					message: "The alt text has 1001 characters; at most 1000 are allowed",
				},
				{ field: "icon", code: "invalid_media_url", message: "The URL is not valid" },
			],
		});
	});

	it("lists alt paths, and leaves templates without media as before", async () => {
		const t = templateSchema.parse({
			version: 1,
			collection: "products",
			locale: "en",
			key: { from: "sku" },
			fields: {
				title: { from: "Name", type: "text" },
				photo: { from: "Img", type: "image", alt: { from: "Name" } },
				thumb: { from: "Thumb", type: "image", alt: { from: "ThumbAlt" } },
			},
		});
		expect(templatePaths(t)).toEqual(["sku", "Name", "Img", "Thumb", "ThumbAlt"]);
		expect(usesMedia(t)).toBe(true);
		const plain = compiled({ title: { from: "Name", type: "text" } });
		expect(plain.media.size).toBe(0);
		expect(await applyTemplate(plain, { sku: "A1", Name: "x" })).toEqual({
			ok: true,
			value: { key: "A1", data: { title: "x" } },
		});
		expect(usesMedia(plain.template)).toBe(false);
	});
});
