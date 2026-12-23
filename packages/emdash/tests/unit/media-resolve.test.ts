import { describe, expect, it } from "vitest";
import {
	attachmentMapKey,
	findMedia,
	lookupRecordMedia,
	MEDIA_MIN_LEFT_MS,
	type MediaContext,
	MediaDeferred,
	type MediaDeps,
	type MediaRequest,
	mediaFieldValue,
	mediaMapKey,
	obtainMedia,
	obtainRecordMedia,
	REFRESH_LEAD_MS,
	REFRESH_STATUSES,
} from "../../src/engine/media.js";
import { ContentWriteError, type MediaInfo, MediaUploadError } from "../../src/engine/ports.js";
import { cachedRefresher } from "../../src/engine/refresh.js";
import { COST_CALL, COST_MEDIA, type LinkError, LookupCache } from "../../src/engine/resolve.js";
import { MediaError } from "../../src/sources/media-fetch.js";
import { makeDeps } from "./fakes.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const PNG2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9]);
const PDF = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
const A = "https://cdn.test/a.png";
const B = "https://cdn.test/b.png";

const image = (url: string, over: Partial<MediaRequest> = {}): MediaRequest => ({
	kind: "image",
	url,
	key: mediaMapKey(url),
	alt: null,
	refresh: false,
	...over,
});

/** A request from an attachment object (template-format.md section 12.2). */
const attachment = (id: string, url: string, over: Partial<MediaRequest> = {}): MediaRequest =>
	image(url, { key: attachmentMapKey(id), ...over });

const EXPIRED = "The attachment link may have expired: fetch the source again.";

const failed = (code: string, message?: string) => ({
	ok: false,
	error: { field: "photo", code, ...(message === undefined ? {} : { message }) },
});

function setup(ctx: Partial<MediaContext> = {}) {
	const { deps, clock } = makeDeps();
	deps.mediaFetcher.files.set(A, { body: PNG, contentType: "image/png", etag: '"a1"' });
	deps.mediaFetcher.files.set(B, { body: PNG2, contentType: "image/png" });
	const context: MediaContext = { jobId: "j1", dryRun: false, maxBytes: 1000, targets: {}, ...ctx };
	return { deps, clock, ctx: context, cache: new LookupCache() };
}

/**
 * One media request resolved as the importer does: the map lookup, then in a real run the
 * download and upload when it is a miss (or a hit with `refresh`); a dry run gives `item: null`
 * for a miss.
 */
async function resolveMedia(
	deps: MediaDeps,
	cache: LookupCache,
	ctx: MediaContext,
	field: string,
	request: MediaRequest,
): Promise<
	{ ok: true; item: MediaInfo | null; downloaded: boolean } | { ok: false; error: LinkError }
> {
	const found = await findMedia(deps, cache, ctx, field, request);
	if (!found.ok) return found;
	if (ctx.dryRun) return { ok: true, item: found.lookup.item, downloaded: false };
	return obtainMedia(deps, cache, ctx, found.lookup);
}

describe("findMedia and obtainMedia", () => {
	it("downloads a miss, uploads it with its alt and filename, and writes the map row", async () => {
		const { deps, ctx, cache } = setup();
		const resolved = await resolveMedia(deps, cache, ctx, "photo", image(A, { alt: "A chair" }));
		expect(resolved).toMatchObject({
			ok: true,
			downloaded: true,
			item: { id: "m1", alt: "A chair" },
		});
		expect(deps.media.calls).toEqual(["upload:a.png"]);
		expect(await deps.mediaMap.get(mediaMapKey(A))).toEqual({
			url: A,
			mediaId: "m1",
			storageKey: "K1.png",
			mimeType: "image/png",
			bytes: PNG.byteLength,
			etag: '"a1"',
			fetchedAt: "2026-10-07T10:00:00.000Z",
			jobId: "j1",
			created: true,
		});
		expect(deps.mediaFetcher.calls[0]?.options).toMatchObject({ kind: "image", maxBytes: 1000 });
	});

	it("uses a hit with a ready item without downloading, reading each item once per batch", async () => {
		const { deps, ctx, cache } = setup();
		await resolveMedia(deps, cache, ctx, "photo", image(A));
		const next = new LookupCache();
		for (const field of ["photo", "thumb"]) {
			expect(await resolveMedia(deps, next, ctx, field, image(A))).toMatchObject({
				ok: true,
				downloaded: false,
				item: { id: "m1" },
			});
		}
		expect(deps.mediaFetcher.urls()).toEqual([A]);
		expect(deps.media.calls).toEqual(["upload:a.png", "get:m1"]);
		expect(next.spent).toBe(COST_CALL * 3);
	});

	it("drops a row whose item is gone and downloads again; a dry run only plans it", async () => {
		const { deps, ctx, cache } = setup();
		await resolveMedia(deps, cache, ctx, "photo", image(A));
		deps.media.items.delete("m1");
		const dry = await resolveMedia(
			deps,
			new LookupCache(),
			{ ...ctx, dryRun: true },
			"photo",
			image(A),
		);
		expect(dry).toEqual({ ok: true, item: null, downloaded: false });
		expect(await deps.mediaMap.get(mediaMapKey(A))).not.toBeNull();
		expect(deps.mediaFetcher.urls()).toEqual([A]);
		const again = await resolveMedia(deps, new LookupCache(), ctx, "photo", image(A));
		expect(again).toMatchObject({ ok: true, downloaded: true, item: { id: "m2" } });
		expect((await deps.mediaMap.get(mediaMapKey(A)))?.mediaId).toBe("m2");
	});

	it("maps identical bytes from another URL to the existing item, keeping its alt", async () => {
		const { deps, ctx, cache } = setup();
		deps.mediaFetcher.files.set("https://mirror.test/a.png", { body: PNG, contentType: null });
		await resolveMedia(deps, cache, ctx, "photo", image(A, { alt: "First" }));
		const copy = await resolveMedia(
			deps,
			cache,
			ctx,
			"photo",
			image("https://mirror.test/a.png", { alt: "Second" }),
		);
		expect(copy).toMatchObject({ ok: true, downloaded: true, item: { id: "m1", alt: "First" } });
		expect(await deps.mediaMap.get(mediaMapKey("https://mirror.test/a.png"))).toMatchObject({
			mediaId: "m1",
			created: false,
		});
	});

	it("refreshes with the stored validators: 304 keeps the item, new bytes make a new one", async () => {
		const { deps, ctx, cache } = setup();
		await resolveMedia(deps, cache, ctx, "photo", image(A));
		const kept = await resolveMedia(
			deps,
			new LookupCache(),
			{ ...ctx, jobId: "j2" },
			"photo",
			image(A, { refresh: true }),
		);
		expect(kept).toMatchObject({ ok: true, downloaded: false, item: { id: "m1" } });
		// The 304 marks the row as refreshed by this job.
		expect((await deps.mediaMap.get(mediaMapKey(A)))?.jobId).toBe("j2");
		expect(deps.mediaFetcher.calls[1]?.options.etag).toBe('"a1"');
		deps.mediaFetcher.files.set(A, { body: PNG2, contentType: "image/png", etag: '"a2"' });
		const changed = await resolveMedia(
			deps,
			new LookupCache(),
			{ ...ctx, jobId: "j3" },
			"photo",
			image(A, { refresh: true }),
		);
		expect(changed).toMatchObject({ ok: true, downloaded: true, item: { id: "m2" } });
		expect(await deps.mediaMap.get(mediaMapKey(A))).toMatchObject({ mediaId: "m2", etag: '"a2"' });
		const dry = await resolveMedia(
			deps,
			new LookupCache(),
			{ ...ctx, dryRun: true },
			"photo",
			image(A, { refresh: true }),
		);
		expect(dry).toMatchObject({ ok: true, item: { id: "m2" } });
		expect(deps.mediaFetcher.calls).toHaveLength(3);
	});
});

describe("media errors", () => {
	it("checks the host in every run, before the map", async () => {
		const { deps, ctx } = setup({ dryRun: true });
		deps.mediaFetcher.blocked.add("cdn.test");
		expect(await resolveMedia(deps, new LookupCache(), ctx, "photo", image(A))).toEqual(
			failed("media_blocked", "The host cdn.test is not allowed"),
		);
	});

	it("refuses types before uploading: by the bytes, the kind and the field's allowed types", async () => {
		const { deps, ctx } = setup({
			targets: { logo: { type: "image", required: false, allowedMimeTypes: ["image/jpeg"] } },
		});
		deps.mediaFetcher.files.set("https://cdn.test/page.png", {
			body: "<!doctype html><p>hi",
			contentType: "image/png",
		});
		deps.mediaFetcher.files.set("https://cdn.test/a.pdf", {
			body: PDF,
			contentType: "application/pdf",
		});
		const resolve = (field: string, url: string) =>
			resolveMedia(deps, new LookupCache(), ctx, field, image(url));
		expect(await resolve("photo", "https://cdn.test/page.png")).toEqual(
			failed(
				"media_type_not_allowed",
				"https://cdn.test/page.png: The file is markup (HTML, SVG or XML), which is never imported",
			),
		);
		expect(await resolve("photo", "https://cdn.test/a.pdf")).toEqual(
			failed(
				"media_type_not_allowed",
				"https://cdn.test/a.pdf: An image field cannot take application/pdf",
			),
		);
		expect(await resolve("logo", A)).toMatchObject({
			ok: false,
			error: {
				field: "logo",
				code: "media_type_not_allowed",
				message: `${A}: The field accepts only image/jpeg, not image/png`,
			},
		});
		expect(deps.media.calls).toEqual([]);
	});

	it("refuses a hit the field does not accept, without downloading", async () => {
		const { deps, ctx, cache } = setup();
		await resolveMedia(deps, cache, ctx, "photo", image(A));
		const strict = {
			...ctx,
			targets: { photo: { type: "image", required: false, allowedMimeTypes: ["image/gif"] } },
		};
		expect(await resolveMedia(deps, new LookupCache(), strict, "photo", image(A))).toEqual(
			failed("media_type_not_allowed", `${A}: The field accepts only image/gif, not image/png`),
		);
		expect(deps.mediaFetcher.calls).toHaveLength(1);
	});

	it("passes download failures through with their codes", async () => {
		const { deps, ctx } = setup();
		deps.mediaFetcher.files.set(A, {
			body: "",
			error: new MediaError("media_fetch_failed", "No response within 10 s"),
		});
		expect(await resolveMedia(deps, new LookupCache(), ctx, "photo", image(A))).toEqual(
			failed("media_fetch_failed", "No response within 10 s"),
		);
		expect(
			await resolveMedia(deps, new LookupCache(), ctx, "photo", image("https://cdn.test/x.png")),
		).toEqual(failed("media_http_error", "The server answered HTTP 404"));
		expect(
			await resolveMedia(deps, new LookupCache(), { ...ctx, maxBytes: 5 }, "photo", image(B)),
		).toEqual(failed("media_too_large", "The file is larger than the limit of 5 bytes"));
	});

	it("maps EmDash's upload errors, and fails the job when EmDash cannot store media", async () => {
		const { deps, ctx } = setup();
		const cases: [string, string, string][] = [
			["PAYLOAD_TOO_LARGE", "media_too_large", "EmDash refused the upload: big"],
			["INVALID_TYPE", "media_type_not_allowed", "EmDash refused the upload: big"],
			["UPLOAD_ERROR", "media_upload_failed", "EmDash refused the upload (UPLOAD_ERROR): big"],
		];
		for (const [emdash, code, message] of cases) {
			deps.media.failUpload = () => new MediaUploadError(emdash, "big");
			expect(await resolveMedia(deps, new LookupCache(), ctx, "photo", image(A))).toEqual(
				failed(code, message),
			);
		}
		for (const emdash of ["CONFIGURATION_ERROR", "NO_STORAGE"]) {
			deps.media.failUpload = () => new MediaUploadError(emdash, "Storage not configured");
			await expect(
				resolveMedia(deps, new LookupCache(), ctx, "photo", image(A)),
			).rejects.toMatchObject({
				name: "ContentWriteError",
				code: "media_config",
				message: "EmDash cannot store media: Storage not configured",
			});
		}
		expect(await deps.mediaMap.get(mediaMapKey(A))).toBeNull();
	});

	it("reports an item EmDash fails to read as a record error", async () => {
		const { deps, ctx, cache } = setup();
		await resolveMedia(deps, cache, ctx, "photo", image(A));
		deps.media.get = async () => {
			throw new ContentWriteError("emdash_media_get_error", "Reading the media item failed: db");
		};
		expect(await findMedia(deps, new LookupCache(), ctx, "photo", image(A))).toEqual(
			failed("emdash_media_get_error", "Reading the media item failed: db"),
		);
	});
});

describe("record media", () => {
	it("collects every lookup error and leaves empty fields null", async () => {
		const { deps, ctx, cache } = setup();
		deps.mediaFetcher.blocked.add("evil.test");
		const result = await lookupRecordMedia(deps, cache, ctx, {
			photo: image("https://evil.test/a.png"),
			thumb: null,
			icon: image("https://evil.test/b.png"),
			hero: image(A),
		});
		expect(result.errors.map((e) => `${e.field}:${e.code}`)).toEqual([
			"photo:media_blocked",
			"icon:media_blocked",
		]);
		expect(result.lookups).toMatchObject({ thumb: null, hero: { item: null } });
		expect(deps.mediaFetcher.calls).toEqual([]);
	});

	it("downloads one field at a time, stops at the first failure, and lists downloads", async () => {
		const { deps, ctx, cache } = setup();
		const { lookups } = await lookupRecordMedia(deps, cache, ctx, {
			photo: image(A),
			icon: image("https://cdn.test/missing.png"),
			hero: image(B),
		});
		expect(await obtainRecordMedia(deps, cache, ctx, lookups)).toEqual({
			ok: false,
			errors: [
				{ field: "icon", code: "media_http_error", message: "The server answered HTTP 404" },
			],
			newMedia: [`photo: ${A}`],
		});
		expect(deps.mediaFetcher.urls()).toEqual([A, "https://cdn.test/missing.png"]);
		const second = new LookupCache();
		const again = await lookupRecordMedia(deps, second, ctx, {
			photo: image(A),
			hero: image(B),
			none: null,
		});
		expect(await obtainRecordMedia(deps, second, ctx, again.lookups)).toMatchObject({
			ok: true,
			media: { photo: { item: { id: "m1" } }, hero: { item: { id: "m2" } }, none: null },
			newMedia: [`hero: ${B}`],
		});
	});

	it("defers a download that would start too close to the deadline, never the batch's first", async () => {
		const { deps, clock, ctx } = setup();
		deps.mediaFetcher.files.set(A, { body: PNG, contentType: "image/png", ms: 20_000 });
		const cache = new LookupCache();
		cache.mediaDeadline = clock.t + 1000;
		const { lookups } = await lookupRecordMedia(deps, cache, ctx, {
			photo: image(A),
			hero: image(B),
		});
		await expect(obtainRecordMedia(deps, cache, ctx, lookups)).rejects.toBeInstanceOf(
			MediaDeferred,
		);
		expect(deps.mediaFetcher.urls()).toEqual([A]);
		expect(deps.mediaFetcher.calls[0]?.options.deadline).toBe(clock.t - 20_000 + MEDIA_MIN_LEFT_MS);
		expect((await deps.mediaMap.get(mediaMapKey(A)))?.mediaId).toBe("m1");
		const next = new LookupCache();
		next.mediaDeadline = clock.t + MEDIA_MIN_LEFT_MS;
		const retried = await lookupRecordMedia(deps, next, ctx, { photo: image(A), hero: image(B) });
		expect(await obtainRecordMedia(deps, next, ctx, retried.lookups)).toMatchObject({ ok: true });
		expect(deps.mediaFetcher.urls()).toEqual([A, B]);
		expect(deps.mediaFetcher.calls[1]?.options.deadline).toBe(clock.t + MEDIA_MIN_LEFT_MS);
	});

	it("charges the batch budget for lookups and downloads", async () => {
		const { deps, ctx } = setup();
		const cache = new LookupCache([], 600);
		const { lookups } = await lookupRecordMedia(deps, cache, ctx, {
			photo: image(A),
			hero: image(B),
		});
		expect(cache.spent).toBe(2 * COST_CALL);
		await obtainRecordMedia(deps, cache, ctx, lookups);
		expect(cache.spent).toBe(2 * COST_CALL + 2 * COST_MEDIA);
	});

	it("defers a download that would bring the batch past its budget, never the batch's first", async () => {
		const { deps, ctx } = setup();
		// Two lookups and the first download make 62; a second download would make 122.
		const cache = new LookupCache([], 100);
		const { lookups } = await lookupRecordMedia(deps, cache, ctx, {
			photo: image(A),
			hero: image(B),
		});
		const deferred = await obtainRecordMedia(deps, cache, ctx, lookups).catch((e: unknown) => e);
		expect(deferred).toBeInstanceOf(MediaDeferred);
		expect((deferred as MediaDeferred).newMedia).toEqual([`photo: ${A}`]);
		expect(cache.spent).toBe(2 * COST_CALL + COST_MEDIA);
		expect(deps.mediaFetcher.urls()).toEqual([A]);
		// The next batch finds A in the map and downloads B first, whatever it spent before.
		const next = new LookupCache([], 100);
		next.spend(99);
		const retried = await lookupRecordMedia(deps, next, ctx, { photo: image(A), hero: image(B) });
		expect(await obtainRecordMedia(deps, next, ctx, retried.lookups)).toMatchObject({ ok: true });
		expect(deps.mediaFetcher.urls()).toEqual([A, B]);
	});
});

describe("one fetch per URL and batch", () => {
	it("downloads a URL used by two fields of a record once", async () => {
		const { deps, ctx, cache } = setup();
		const { lookups } = await lookupRecordMedia(deps, cache, ctx, {
			photo: image(A),
			thumb: image(A),
		});
		expect(await obtainRecordMedia(deps, cache, ctx, lookups)).toMatchObject({
			ok: true,
			media: { photo: { item: { id: "m1" } }, thumb: { item: { id: "m1" } } },
			newMedia: [`photo: ${A}`],
		});
		expect(deps.mediaFetcher.urls()).toEqual([A]);
		expect(deps.media.calls).toEqual(["upload:a.png"]);
		expect(cache.spent).toBe(2 * COST_CALL + COST_MEDIA);
		expect((await deps.mediaMap.get(mediaMapKey(A)))?.created).toBe(true);
	});

	it("keeps created when a refresh stores the same bytes again, fetching once per batch", async () => {
		const { deps, ctx } = setup();
		deps.mediaFetcher.files.set(B, { body: PNG2, contentType: "image/png" });
		await resolveMedia(deps, new LookupCache(), ctx, "photo", image(B));
		const cache = new LookupCache();
		for (let i = 0; i < 3; i++) {
			expect(
				await resolveMedia(
					deps,
					cache,
					{ ...ctx, jobId: "j2" },
					"photo",
					image(B, { refresh: true }),
				),
			).toMatchObject({ ok: true, item: { id: "m1" } });
		}
		expect(deps.mediaFetcher.urls()).toEqual([B, B]);
		expect((await deps.mediaMap.get(mediaMapKey(B)))?.created).toBe(true);
	});

	it("checks the stored type of the item an upload returns, after writing the map row", async () => {
		const { deps, ctx } = setup({
			targets: { photo: { type: "image", required: false, allowedMimeTypes: ["image/png"] } },
		});
		await resolveMedia(deps, new LookupCache(), ctx, "other", image(A));
		const stored = deps.media.items.get("m1");
		if (stored) stored.mimeType = "image/webp";
		deps.mediaFetcher.files.set("https://mirror.test/a.png", { body: PNG, contentType: null });
		const url = "https://mirror.test/a.png";
		expect(await resolveMedia(deps, new LookupCache(), ctx, "photo", image(url))).toEqual({
			ok: false,
			error: {
				field: "photo",
				code: "media_type_not_allowed",
				message: `${url}: The field accepts only image/png, not image/webp`,
			},
		});
		expect((await deps.mediaMap.get(mediaMapKey(url)))?.mediaId).toBe("m1");
	});
});

describe("reuse and failures within a batch", () => {
	it("checks an item reused for another field against that field's kind", async () => {
		const { deps, ctx, cache } = setup();
		const url = "https://cdn.test/doc.pdf";
		deps.mediaFetcher.files.set(url, { body: PDF, contentType: "application/pdf" });
		const { lookups } = await lookupRecordMedia(deps, cache, ctx, {
			doc: image(url, { kind: "file" }),
			cover: image(url),
		});
		expect(await obtainRecordMedia(deps, cache, ctx, lookups)).toEqual({
			ok: false,
			errors: [
				{
					field: "cover",
					code: "media_type_not_allowed",
					message: `${url}: An image field cannot take application/pdf`,
				},
			],
			newMedia: [`doc: ${url}`],
		});
		expect(deps.mediaFetcher.urls()).toEqual([url]);
	});

	it("defers a non-first download the batch deadline cut short; the first one fails", async () => {
		const { deps, ctx } = setup();
		const cut = new MediaError("media_fetch_failed", "The download did not finish within 1 s");
		cut.deadline = true;
		deps.mediaFetcher.files.set(B, { body: "", error: cut });
		const cache = new LookupCache();
		const { lookups } = await lookupRecordMedia(deps, cache, ctx, {
			photo: image(A),
			hero: image(B),
		});
		const deferred = await obtainRecordMedia(deps, cache, ctx, lookups).catch((e: unknown) => e);
		expect(deferred).toBeInstanceOf(MediaDeferred);
		expect((deferred as MediaDeferred).newMedia).toEqual([`photo: ${A}`]);
		const first = await resolveMedia(deps, new LookupCache(), ctx, "hero", image(B));
		expect(first).toMatchObject({ ok: false, error: { code: "media_fetch_failed" } });
	});

	it("fetches a failing URL once per batch, whatever the field", async () => {
		const { deps, ctx, cache } = setup();
		const bad = "https://cdn.test/missing.png";
		const one = await resolveMedia(deps, cache, ctx, "photo", image(bad));
		const two = await resolveMedia(deps, cache, ctx, "thumb", image(bad));
		expect(one).toMatchObject({ ok: false, error: { field: "photo", code: "media_http_error" } });
		expect(two).toMatchObject({ ok: false, error: { field: "thumb", code: "media_http_error" } });
		expect(deps.mediaFetcher.urls()).toEqual([bad]);
		await resolveMedia(deps, new LookupCache(), ctx, "photo", image(bad));
		expect(deps.mediaFetcher.urls()).toEqual([bad, bad]);
	});
});

describe("attachments (template-format.md section 12.2)", () => {
	const A2 = "https://cdn.test/a.png?sig=new";

	it("downloads an attachment once and writes its map row under the attachment key", async () => {
		const { deps, ctx, cache } = setup();
		const resolved = await resolveMedia(deps, cache, ctx, "photo", attachment("att1", A));
		expect(resolved).toMatchObject({ ok: true, downloaded: true, item: { id: "m1" } });
		expect(await deps.mediaMap.get(attachmentMapKey("att1"))).toMatchObject({
			url: A,
			mediaId: "m1",
		});
		expect(await deps.mediaMap.get(mediaMapKey(A))).toBeNull();
	});

	it("an attachment whose url changed reuses the media item without downloading", async () => {
		const { deps, ctx, cache } = setup();
		await resolveMedia(deps, cache, ctx, "photo", attachment("att1", A));
		expect(deps.mediaFetcher.urls()).toEqual([A]);
		// A2 is not on the fake server: a download would fail with 404.
		for (const dryRun of [true, false]) {
			const again = await resolveMedia(
				deps,
				new LookupCache(),
				{ ...ctx, dryRun, jobId: "j2" },
				"photo",
				attachment("att1", A2),
			);
			expect(again).toMatchObject({ ok: true, downloaded: false, item: { id: "m1" } });
		}
		expect(deps.mediaFetcher.urls()).toEqual([A]);
		expect(deps.media.calls.filter((c) => c.startsWith("upload:"))).toEqual(["upload:a.png"]);
	});

	it("downloads an attachment again with refresh, from its current url", async () => {
		const { deps, ctx, cache } = setup();
		await resolveMedia(deps, cache, ctx, "photo", attachment("att1", A));
		deps.mediaFetcher.files.set(A2, { body: PNG2, contentType: "image/png" });
		const refreshed = await resolveMedia(
			deps,
			new LookupCache(),
			{ ...ctx, jobId: "j2" },
			"photo",
			attachment("att1", A2, { refresh: true }),
		);
		expect(refreshed).toMatchObject({ ok: true, downloaded: true, item: { id: "m2" } });
		expect(deps.mediaFetcher.urls()).toEqual([A, A2]);
		expect(await deps.mediaMap.get(attachmentMapKey("att1"))).toMatchObject({
			url: A2,
			mediaId: "m2",
		});
	});

	it("names the upload after the attachment's filename, with the type's extension", async () => {
		const { deps, ctx, cache } = setup();
		await resolveMedia(
			deps,
			cache,
			ctx,
			"photo",
			attachment("att1", A, { filename: "Red chair (front).JPEG" }),
		);
		expect(deps.media.calls).toEqual(["upload:Red-chair-front.png"]);
	});

	it("a 410 on an attachment says the link may have expired", async () => {
		const { deps, ctx } = setup();
		for (const status of [403, 404, 410]) {
			const url = `https://cdn.test/gone-${status}.png`;
			deps.mediaFetcher.files.set(url, {
				body: "",
				error: new MediaError("media_http_error", `The server answered HTTP ${status}`, status),
			});
			const resolved = await resolveMedia(
				deps,
				new LookupCache(),
				ctx,
				"photo",
				attachment(`att-${status}`, url),
			);
			expect(resolved).toEqual(
				failed("media_http_error", `The server answered HTTP ${status}. ${EXPIRED}`),
			);
		}
	});

	it("adds the expired-link sentence only for an attachment refused with 403, 404 or 410", async () => {
		const { deps, ctx } = setup();
		const gone = "https://cdn.test/gone.png";
		const broken = "https://cdn.test/broken.png";
		deps.mediaFetcher.files.set(gone, {
			body: "",
			error: new MediaError("media_http_error", "The server answered HTTP 410", 410),
		});
		deps.mediaFetcher.files.set(broken, {
			body: "",
			error: new MediaError("media_http_error", "The server answered HTTP 500", 500),
		});
		expect(await resolveMedia(deps, new LookupCache(), ctx, "photo", image(gone))).toEqual(
			failed("media_http_error", "The server answered HTTP 410"),
		);
		expect(
			await resolveMedia(deps, new LookupCache(), ctx, "photo", attachment("att1", broken)),
		).toEqual(failed("media_http_error", "The server answered HTTP 500"));
	});
});

describe("expiring attachments (template-format.md section 12.2, Wave 3)", () => {
	const OLD = "https://prod-files.test/a.png?sig=old";
	const FRESH = "https://prod-files.test/a.png?sig=fresh";
	const NOW = Date.parse("2026-10-07T10:00:00Z");

	/** An attachment request with a refresh reference, expiring `in` ms from the test clock. */
	const expiring = (inMs: number | null, over: Partial<MediaRequest> = {}) =>
		attachment("notion:b:b1", OLD, {
			refreshRef: "block:b1",
			...(inMs === null ? {} : { expiresAt: new Date(NOW + inMs).toISOString() }),
			...over,
		});

	/** A refresher answering `links[ref]` (null when absent), recording each ref asked. */
	function refresher(links: Record<string, string | null> = { "block:b1": FRESH }) {
		const asked: string[] = [];
		return {
			asked,
			refresher: cachedRefresher(async (ref) => {
				asked.push(ref);
				const url = links[ref] ?? null;
				return url === null ? null : { url };
			}),
		};
	}

	const refused = (status: number) => ({
		body: "",
		error: new MediaError("media_http_error", `The server answered HTTP ${status}`, status),
	});

	it("an expired attachment is refreshed once, then downloaded", async () => {
		const { deps, ctx, cache } = setup();
		deps.mediaFetcher.files.set(FRESH, { body: PNG, contentType: "image/png" });
		const { asked, refresher: r } = refresher();
		cache.refresher = r;
		const resolved = await resolveMedia(deps, cache, ctx, "photo", expiring(-1000));
		expect(resolved).toMatchObject({ ok: true, downloaded: true, item: { id: "m1" } });
		expect(deps.mediaFetcher.urls()).toEqual([FRESH]);
		expect(asked).toEqual(["block:b1"]);
		expect(await deps.mediaMap.get(attachmentMapKey("notion:b:b1"))).toMatchObject({
			url: FRESH,
			mediaId: "m1",
		});
	});

	it("refreshes a link with less than REFRESH_LEAD_MS left, and not one with more", async () => {
		const { deps, ctx } = setup();
		deps.mediaFetcher.files.set(FRESH, { body: PNG, contentType: "image/png" });
		deps.mediaFetcher.files.set(OLD, { body: PNG2, contentType: "image/png" });
		const soon = refresher();
		const soonCache = new LookupCache();
		soonCache.refresher = soon.refresher;
		await resolveMedia(deps, soonCache, ctx, "photo", expiring(REFRESH_LEAD_MS - 1));
		expect(soon.asked).toEqual(["block:b1"]);
		const later = refresher();
		const laterCache = new LookupCache();
		laterCache.refresher = later.refresher;
		const other = expiring(REFRESH_LEAD_MS, { key: attachmentMapKey("notion:b:b2") });
		await resolveMedia(deps, laterCache, ctx, "photo", other);
		expect(later.asked).toEqual([]);
		expect(deps.mediaFetcher.urls()).toEqual([FRESH, OLD]);
	});

	it("a 403 on download refreshes once and retries", async () => {
		const { deps, ctx, cache } = setup();
		deps.mediaFetcher.files.set(OLD, refused(403));
		deps.mediaFetcher.files.set(FRESH, { body: PNG, contentType: "image/png" });
		const { asked, refresher: r } = refresher();
		cache.refresher = r;
		expect(await resolveMedia(deps, cache, ctx, "photo", expiring(null))).toMatchObject({
			ok: true,
			downloaded: true,
		});
		expect(deps.mediaFetcher.urls()).toEqual([OLD, FRESH]);
		expect(asked).toEqual(["block:b1"]);
		expect(cache.mediaDownloads).toBe(1);
	});

	it("a second refusal after the refresh says the link may have expired", async () => {
		for (const status of REFRESH_STATUSES) {
			const { deps, ctx, cache } = setup();
			deps.mediaFetcher.files.set(OLD, refused(status));
			deps.mediaFetcher.files.set(FRESH, refused(status));
			const { asked, refresher: r } = refresher();
			cache.refresher = r;
			expect(await resolveMedia(deps, cache, ctx, "photo", expiring(null))).toEqual(
				failed("media_http_error", `The server answered HTTP ${status}. ${EXPIRED}`),
			);
			expect(deps.mediaFetcher.urls()).toEqual([OLD, FRESH]);
			expect(asked).toEqual(["block:b1"]);
		}
	});

	it("an expired link refreshed before its download is not refreshed again when refused", async () => {
		const { deps, ctx, cache } = setup();
		deps.mediaFetcher.files.set(FRESH, refused(401));
		const { asked, refresher: r } = refresher();
		cache.refresher = r;
		expect(await resolveMedia(deps, cache, ctx, "photo", expiring(-1))).toEqual(
			failed("media_http_error", `The server answered HTTP 401. ${EXPIRED}`),
		);
		expect(deps.mediaFetcher.urls()).toEqual([FRESH]);
		expect(asked).toEqual(["block:b1"]);
	});

	it("without a refresher the expired-link message stays as Wave 1 wrote it", async () => {
		for (const status of [400, 401, 403, 404, 410]) {
			const { deps, ctx, cache } = setup();
			deps.mediaFetcher.files.set(OLD, refused(status));
			const hint = [403, 404, 410].includes(status) ? `. ${EXPIRED}` : "";
			expect(await resolveMedia(deps, cache, ctx, "photo", expiring(-1000))).toEqual(
				failed("media_http_error", `The server answered HTTP ${status}${hint}`),
			);
			expect(deps.mediaFetcher.urls()).toEqual([OLD]);
		}
	});

	it("a refresh that gives nothing falls back to the expired-link message, 400 and 401 too", async () => {
		for (const status of [400, 401]) {
			const { deps, ctx, cache } = setup();
			deps.mediaFetcher.files.set(OLD, refused(status));
			const { asked, refresher: r } = refresher({});
			cache.refresher = r;
			expect(await resolveMedia(deps, cache, ctx, "photo", expiring(null))).toEqual(
				failed("media_http_error", `The server answered HTTP ${status}. ${EXPIRED}`),
			);
			expect(deps.mediaFetcher.urls()).toEqual([OLD]);
			expect(asked).toEqual(["block:b1"]);
		}
	});

	it("a fresh URL the media guard refuses falls back to the old one and its message", async () => {
		const { deps, ctx, cache } = setup();
		deps.mediaFetcher.files.set(OLD, refused(403));
		deps.mediaFetcher.blocked.add("evil.test");
		for (const fresh of ["https://evil.test/a.png", "ftp://prod-files.test/a.png"]) {
			const { refresher: r } = refresher({ "block:b1": fresh });
			cache.refresher = r;
			cache.mediaFailed.clear();
			expect(await resolveMedia(deps, cache, ctx, "photo", expiring(null))).toEqual(
				failed("media_http_error", `The server answered HTTP 403. ${EXPIRED}`),
			);
		}
		expect(deps.mediaFetcher.urls()).toEqual([OLD, OLD]);
	});

	it("refreshes only attachments with a ref, and not for other errors", async () => {
		const { deps, ctx, cache } = setup();
		const { asked, refresher: r } = refresher();
		cache.refresher = r;
		deps.mediaFetcher.files.set(OLD, refused(403));
		// A URL given as text is keyed by its URL: never refreshed, even with a ref.
		await resolveMedia(deps, cache, ctx, "photo", image(OLD, { refreshRef: "block:b1" }));
		// An attachment without a ref.
		await resolveMedia(deps, new LookupCache(), ctx, "photo", attachment("att1", OLD));
		const broken = new LookupCache();
		broken.refresher = r;
		deps.mediaFetcher.files.set(OLD, refused(500));
		expect(await resolveMedia(deps, broken, ctx, "photo", expiring(null))).toEqual(
			failed("media_http_error", "The server answered HTTP 500"),
		);
		expect(asked).toEqual([]);
	});

	it("a known attachment id is reused without refresh or download", async () => {
		const { deps, ctx, cache } = setup();
		deps.mediaFetcher.files.set(FRESH, { body: PNG, contentType: "image/png" });
		const first = refresher();
		cache.refresher = first.refresher;
		await resolveMedia(deps, cache, ctx, "photo", expiring(-1000));
		const next = new LookupCache();
		const again = refresher();
		next.refresher = again.refresher;
		const later = await resolveMedia(
			deps,
			next,
			{ ...ctx, jobId: "j2" },
			"photo",
			expiring(-5000, { url: "https://prod-files.test/a.png?sig=other" }),
		);
		expect(later).toMatchObject({ ok: true, downloaded: false, item: { id: "m1" } });
		expect(again.asked).toEqual([]);
		expect(deps.mediaFetcher.urls()).toEqual([FRESH]);
	});

	it("defers the record when a refresh after a refusal would start too late", async () => {
		const { deps, clock, ctx, cache } = setup();
		deps.mediaFetcher.files.set(OLD, { ...refused(403), ms: 2000 });
		const { asked, refresher: r } = refresher();
		cache.refresher = r;
		cache.mediaDownloads = 1;
		cache.mediaDeadline = clock.t + MEDIA_MIN_LEFT_MS + 1000;
		await expect(resolveMedia(deps, cache, ctx, "photo", expiring(null))).rejects.toBeInstanceOf(
			MediaDeferred,
		);
		expect(asked).toEqual([]);
		expect(cache.mediaFailed.size).toBe(0);
	});

	it("the batch's first download always gets its refresh and retry", async () => {
		const { deps, clock, ctx, cache } = setup();
		deps.mediaFetcher.files.set(OLD, { ...refused(403), ms: 2000 });
		deps.mediaFetcher.files.set(FRESH, { body: PNG, contentType: "image/png" });
		const { asked, refresher: r } = refresher();
		cache.refresher = r;
		cache.mediaDeadline = clock.t + 1000;
		expect(await resolveMedia(deps, cache, ctx, "photo", expiring(null))).toMatchObject({
			ok: true,
			downloaded: true,
		});
		expect(asked).toEqual(["block:b1"]);
		const retry = deps.mediaFetcher.calls[1];
		expect(retry?.options.deadline).toBe(clock.t + MEDIA_MIN_LEFT_MS);
	});
});

describe("mediaFieldValue", () => {
	const item = {
		id: "m1",
		filename: "a.png",
		mimeType: "image/png",
		size: 11,
		width: 4,
		height: 3,
		alt: "Library",
		storageKey: "K1.png",
		blurhash: "bh",
		dominantColor: "rgb(1,2,3)",
	};

	it("builds EmDash's stored shape for images and files", () => {
		expect(mediaFieldValue("image", item, "Per use")).toEqual({
			id: "m1",
			provider: "local",
			filename: "a.png",
			mimeType: "image/png",
			width: 4,
			height: 3,
			blurhash: "bh",
			dominantColor: "rgb(1,2,3)",
			alt: "Per use",
			meta: { storageKey: "K1.png" },
		});
		const gif = { ...item, width: null, height: null, blurhash: null, dominantColor: null };
		expect(mediaFieldValue("image", gif, null)).toEqual({
			id: "m1",
			provider: "local",
			filename: "a.png",
			mimeType: "image/png",
			meta: { storageKey: "K1.png" },
		});
		expect(mediaFieldValue("file", { ...item, mimeType: "application/pdf" }, "x")).toEqual({
			id: "m1",
			provider: "local",
			filename: "a.png",
			mimeType: "application/pdf",
			meta: { storageKey: "K1.png" },
		});
	});
});
