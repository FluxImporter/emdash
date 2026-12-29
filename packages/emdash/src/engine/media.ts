/**
 * Media from URL (M4c): conversion of `image` and `file` mappings to media requests, the URL
 * normalization the media map is keyed by, EmDash's upload type rules, and the resolver that
 * turns a request into a media item: a media map hit, or a download and upload.
 */
import { createHash } from "node:crypto";
import { MediaError, mediaFilename, mediaFilenameOf, mediaTypeOf } from "../sources/media-fetch.js";
import { parseSourceUrl } from "../sources/net.js";
import { type DownloadAuthoriser, MediaAuthDeferred } from "./download-auth.js";
import { ContentWriteError, type MediaInfo, MediaUploadError } from "./ports.js";
import type { AttachmentRefresher } from "./refresh.js";
import { COST_CALL, COST_MEDIA, type LinkError, type LookupCache } from "./resolve.js";
import { type EngineDeps, journalMediaKey, type MediaMapRow } from "./types.js";
import type { JsonValue, TargetField } from "./values.js";

/** Image and file mappings a template may have, so a record downloads at most this many files. */
export const MAX_MEDIA_MAPPINGS = 5;
export const MAX_ALT_LENGTH = 1000;
/** EmDash's default `maxUploadSize` (`DEFAULT_MAX_UPLOAD_SIZE`, src/api/schemas/media.ts:103). */
export const DEFAULT_MAX_UPLOAD_SIZE = 50 * 1024 * 1024;

/**
 * EmDash's default upload allowlist (`GLOBAL_UPLOAD_ALLOWLIST`,
 * src/api/handlers/media-allowlist.ts:20-30): entries ending in `/` match as prefixes. SVG is
 * left out on purpose.
 */
export const UPLOAD_ALLOWLIST: readonly string[] = [
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
	"image/avif",
	"image/jxl",
	"video/",
	"audio/",
	"application/pdf",
];

export type MediaKind = "image" | "file";

/** Errors from media conversion; resolution adds its own (`MediaErrorCode`). */
export type MediaConversionCode = "invalid_media_url" | "alt_too_long";

/**
 * One media field of a record: the normalized URL to download, the media map key it is stored
 * under, and the alt text for this use.
 */
export type MediaRequest = {
	kind: MediaKind;
	/** Normalized (`normalizeMediaUrl`). */
	url: string;
	/** The media map key: `mediaMapKey(url)`, or `attachmentMapKey(id)` for an attachment. */
	key: string;
	/** An attachment's file name, for the library filename instead of the URL's. */
	filename?: string;
	/** Trimmed; null when empty. Images only. */
	alt: string | null;
	/** The mapping's `refresh: true`: download again even when the map has the file. */
	refresh: boolean;
	/** An attachment's `expiresAt` (Wave 3): when `url` stops working. */
	expiresAt?: string;
	/**
	 * An attachment's `refresh` reference (Wave 3), which the job's source provider turns into a
	 * fresh URL (`engine/refresh.ts`). Named apart from the mapping's `refresh` flag above.
	 */
	refreshRef?: string;
	/**
	 * Wave 7 (template-format.md §12.3): the attachment's URL needs the source's credentials, so a
	 * download asks the batch's authoriser for its origin's header (`engine/download-auth.ts`).
	 */
	auth?: "source";
};

/**
 * An attachment object from an API source (template-format.md section 12.2): a stable `id` and
 * a download `url`, which may be temporary. Wave 3 adds `expiresAt` (ISO 8601, when `url` stops
 * working) and `refresh` (an opaque reference the source's provider turns into a fresh URL).
 */
export interface Attachment {
	id: string;
	url: string;
	filename?: string;
	type?: string;
	size?: number;
	expiresAt?: string;
	/** 1 to 500 characters. */
	refresh?: string;
	/** Wave 7: exactly `"source"` when its URL needs the source's credentials; any other value is ignored. */
	auth?: "source";
}

/** The longest attachment `id`, in characters (code points, as PHP's `mb_strlen` counts). */
export const MAX_ATTACHMENT_ID_LENGTH = 200;
/** The longest attachment `refresh`, in characters (code points, as an `id`'s are counted). */
export const MAX_REFRESH_LENGTH = 500;

/** Whether `value` is an attachment `id`: text of 1 to 200 characters. */
export function isAttachmentId(value: unknown): value is string {
	if (typeof value !== "string") return false;
	const length = [...value].length;
	return length >= 1 && length <= MAX_ATTACHMENT_ID_LENGTH;
}

/** Whether `value` is a `refresh` reference: text of 1 to 500 characters. */
export function isRefreshRef(value: unknown): value is string {
	if (typeof value !== "string") return false;
	const length = [...value].length;
	return length >= 1 && length <= MAX_REFRESH_LENGTH;
}

/** An ISO 8601 date and time with `Z` or an offset (`2026-12-01T13:00:00.000Z`). */
const ISO_TIME =
	/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|([+-])(\d{2}):?(\d{2}))$/;

/**
 * The time an `expiresAt` names, in milliseconds since the epoch, or null when it isn't an ISO
 * 8601 date and time with `Z` or an offset (WordPress's `Attachment::expiry`).
 */
export function expiryOf(text: string): number | null {
	const m = ISO_TIME.exec(text);
	if (m === null) return null;
	const [year, month, day, hour, minute] = m.slice(1, 6).map(Number) as [
		number,
		number,
		number,
		number,
		number,
	];
	const second = m[6] === undefined ? 0 : Number(m[6]);
	if (hour > 23 || minute > 59 || second > 59) return null;
	// The date as UTC; one that rolls over (February 30th) doesn't exist.
	const utc = new Date(0);
	utc.setUTCFullYear(year, month - 1, day);
	if (
		utc.getUTCFullYear() !== year ||
		utc.getUTCMonth() !== month - 1 ||
		utc.getUTCDate() !== day
	) {
		return null;
	}
	utc.setUTCHours(hour, minute, second, 0);
	const offset =
		m[8] === "Z" ? 0 : (m[9] === "-" ? -1 : 1) * (Number(m[10]) * 60 + Number(m[11])) * 60_000;
	const fraction = m[7] === undefined ? 0 : Number(`0${m[7]}`) * 1000;
	return utc.getTime() + fraction - offset;
}

/** EmDash's MIME normalization (`normalizeMime`, src/media/mime.ts:3-5). */
export function normalizeMime(mime: string): string {
	return (mime.split(";")[0] ?? "").trim().toLowerCase();
}

/** Whether `mime` is in `list`, as EmDash matches (`matchesMimeAllowlist`, src/media/mime.ts:7-19). */
export function matchesMime(mime: string, list: readonly string[]): boolean {
	const normalized = normalizeMime(mime);
	return list.some((entry) => {
		if (!entry.includes("/")) return false;
		const e = normalizeMime(entry);
		return e.endsWith("/") ? normalized.startsWith(e) : normalized === e;
	});
}

/**
 * Whether a field that accepts `allowed` can take anything EmDash's upload allows: some upload
 * type (an image type for an image mapping) is one of `allowed`, or an `allowed` prefix covers
 * one. Entries without a `/` match nothing, as in EmDash.
 */
export function acceptsUploadable(allowed: readonly string[], kind: MediaKind): boolean {
	const fits = (type: string) => kind === "file" || type.startsWith("image/");
	return allowed.some((entry) => {
		if (!entry.includes("/")) return false;
		const e = normalizeMime(entry);
		return UPLOAD_ALLOWLIST.some((u) => {
			if (!fits(u)) return false;
			if (e.endsWith("/")) return u.startsWith(e) || e.startsWith(u);
			return u.endsWith("/") ? e.startsWith(u) : e === u;
		});
	});
}

/**
 * Why a stored type cannot go into the field, or null when it can: EmDash's upload allowlist, an
 * image type for an image mapping, and the field's `allowedMimeTypes` (enforced again on save).
 */
export function mediaTypeProblem(
	mime: string,
	kind: MediaKind,
	allowed: readonly string[] | undefined,
): string | null {
	const type = normalizeMime(mime);
	if (!matchesMime(type, UPLOAD_ALLOWLIST)) return `EmDash does not accept ${type} uploads`;
	if (kind === "image" && !type.startsWith("image/")) {
		return `An image field cannot take ${type}`;
	}
	if (allowed !== undefined && allowed.length > 0 && !matchesMime(type, allowed)) {
		return `The field accepts only ${allowed.join(", ")}, not ${type}`;
	}
	return null;
}

/** `%xx` for an unreserved character (RFC 3986: ALPHA, DIGIT, `-`, `.`, `_`, `~`) becomes the character. */
const UNRESERVED = /^[A-Za-z0-9\-._~]$/;

/**
 * The media map's form of a URL: the fragment is dropped first (so it never counts toward the
 * length), then `parseSourceUrl` (http or https, no user name or password, at most 2,048
 * characters), then the WHATWG serialization. `URL` lower-cases the host and drops a default port;
 * percent-encoding in the path and query is normalized here: every `%xx` has upper-case hex digits
 * and one for an unreserved character is decoded, so `%7e`, `%7E` and `~` give one URL. Reserved
 * characters stay encoded and the query stays as given otherwise.
 */
export function normalizeMediaUrl(
	text: string,
): { ok: true; url: string } | { ok: false; message: string } {
	try {
		const hash = text.indexOf("#");
		const url = parseSourceUrl(hash === -1 ? text : text.slice(0, hash));
		url.hash = "";
		const href = url.href.replace(/%([0-9a-fA-F]{2})/g, (_m, hex: string) => {
			const char = String.fromCharCode(Number.parseInt(hex, 16));
			return UNRESERVED.test(char) ? char : `%${hex.toUpperCase()}`;
		});
		return { ok: true, url: href };
	} catch (e) {
		return { ok: false, message: e instanceof Error ? e.message : String(e) };
	}
}

/** The media map key of a normalized URL: `u` and the SHA-256 of the URL, in hex. */
export function mediaMapKey(url: string): string {
	return `u${createHash("sha256").update(url).digest("hex")}`;
}

/**
 * The media map key of an attachment: `a` and the SHA-256 of its `id`, in hex, so it never
 * collides with a URL's key.
 */
export function attachmentMapKey(id: string): string {
	return `a${createHash("sha256").update(id).digest("hex")}`;
}

/**
 * `raw` as an attachment: an object with a string `url` and a string `id` of 1 to 200
 * characters, or null. `filename`, `type` and `size` are kept when they are a string, a string
 * and a number; other keys are ignored. The URL is not checked here. Wave 3: `expiresAt` is kept
 * when it is an ISO 8601 date and time with a zone (`expiryOf`), and ignored otherwise; a
 * `refresh` other than text of 1 to 500 characters makes `raw` no attachment, as a bad `id` does,
 * and `null` counts as absent. Wave 7: `auth` is kept only when it is exactly `"source"`.
 */
export function attachmentOf(raw: unknown): Attachment | null {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
	const { id, url, filename, type, size, expiresAt, refresh, auth } = raw as Record<
		string,
		unknown
	>;
	if (typeof url !== "string" || !isAttachmentId(id)) return null;
	if (refresh !== undefined && refresh !== null && !isRefreshRef(refresh)) return null;
	return {
		id,
		url,
		...(typeof filename === "string" ? { filename } : {}),
		...(typeof type === "string" ? { type } : {}),
		...(typeof size === "number" ? { size } : {}),
		...(typeof expiresAt === "string" && expiryOf(expiresAt) !== null ? { expiresAt } : {}),
		...(isRefreshRef(refresh) ? { refresh } : {}),
		...(auth === "source" ? { auth } : {}),
	};
}

/**
 * What an `image` or `file` mapping's value gives: the URL, the map key and a file name, and an
 * attachment's `expiresAt` and `refresh` (Wave 3) and `auth` (Wave 7).
 */
export type MediaSource = {
	url: string;
	key: string;
	filename?: string;
	expiresAt?: string;
	refresh?: string;
	auth?: "source";
};

type MediaConverted =
	| { ok: true; value: string | null }
	| { ok: false; code: "not_scalar" | MediaConversionCode; message: string };

type MediaSourceConverted =
	| { ok: true; value: MediaSource | null }
	| { ok: false; code: "not_scalar" | MediaConversionCode; message: string };

function kindOf(raw: unknown): string {
	if (Array.isArray(raw)) return "an array";
	return typeof raw === "object" ? "an object" : `a ${typeof raw}`;
}

/**
 * An `image` or `file` mapping's value (template-format.md section 12.2): a missing path, `null`,
 * blank text or an empty list is empty (null). Text is trimmed and normalized, and keyed by its
 * URL. An attachment, or a list whose first item is one, is keyed by its `id`, its URL checked
 * and normalized as text is; its non-blank `filename` is kept. Anything else fails `not_scalar`,
 * numbers, booleans and other objects and lists included.
 */
export function mediaUrlConverter(raw: unknown): MediaSourceConverted {
	if (raw === undefined || raw === null) return { ok: true, value: null };
	if (Array.isArray(raw) && raw.length === 0) return { ok: true, value: null };
	const attachment = attachmentOf(Array.isArray(raw) ? raw[0] : raw);
	if (typeof raw !== "string" && attachment === null) {
		return {
			ok: false,
			code: "not_scalar",
			message: `Expected a URL as text or an attachment, found ${kindOf(raw)}`,
		};
	}
	const text = (attachment?.url ?? (raw as string)).trim();
	if (text === "" && attachment === null) return { ok: true, value: null };
	const normalized = normalizeMediaUrl(text);
	if (!normalized.ok) {
		return { ok: false, code: "invalid_media_url", message: normalized.message };
	}
	if (attachment === null) {
		return { ok: true, value: { url: normalized.url, key: mediaMapKey(normalized.url) } };
	}
	const filename = attachment.filename?.trim() ?? "";
	return {
		ok: true,
		value: {
			url: normalized.url,
			key: attachmentMapKey(attachment.id),
			...(filename === "" ? {} : { filename }),
			...(attachment.expiresAt === undefined ? {} : { expiresAt: attachment.expiresAt }),
			...(attachment.refresh === undefined ? {} : { refresh: attachment.refresh }),
			...(attachment.auth === undefined ? {} : { auth: attachment.auth }),
		},
	};
}

/** The sentence a refused attachment download adds (template-format.md section 12.2). */
export const ATTACHMENT_EXPIRED = "The attachment link may have expired: fetch the source again.";
const EXPIRED_STATUSES: ReadonlySet<number> = new Set([403, 404, 410]);
/**
 * What a refused download with `auth: "source"` adds for a `401` or a refused origin
 * (template-format.md §12.3 step 8), in place of `ATTACHMENT_EXPIRED`.
 */
export const CREDENTIALS_NEEDED =
	"This file needs the source's credentials: check the source's sign-in, and that Flux Importer Pro is active.";
/** What a refused download with `auth: "source"` adds for a `403`, in place of `ATTACHMENT_EXPIRED`. */
export const PERMISSION_NEEDED =
	"The source doesn't allow this file: check that the source's account can read it, and that Flux Importer Pro is active.";
/** A link with less than this left, or past it, is refreshed before its download (Wave 3). */
export const REFRESH_LEAD_MS = 300_000;
/**
 * A download refused with one of these is refreshed once and tried again (Wave 3). After a
 * refresh was tried, any of them adds `ATTACHMENT_EXPIRED`; without one, only 403, 404 and 410.
 */
export const REFRESH_STATUSES: readonly number[] = [400, 401, 403, 404, 410];

/** Whether a request came from an attachment: its map key is an attachment key. */
function fromAttachment(request: MediaRequest): boolean {
	return request.key.startsWith("a");
}

/**
 * Alt text: a scalar as text (numbers and booleans as their string), trimmed; empty is no alt.
 * Objects and arrays fail `not_scalar`, more than 1,000 characters `alt_too_long`.
 */
export function altConverter(raw: unknown): MediaConverted {
	if (raw === undefined || raw === null) return { ok: true, value: null };
	if (typeof raw === "object") {
		return { ok: false, code: "not_scalar", message: `Expected alt text, found ${kindOf(raw)}` };
	}
	const text = String(raw).trim();
	if (text.length > MAX_ALT_LENGTH) {
		return {
			ok: false,
			code: "alt_too_long",
			message: `The alt text has ${text.length} characters; at most ${MAX_ALT_LENGTH} are allowed`,
		};
	}
	return { ok: true, value: text === "" ? null : text };
}

/** The least time a download other than the batch's first may start with. */
export const MEDIA_MIN_LEFT_MS = 5000;

export type MediaDeps = Pick<
	EngineDeps,
	"media" | "mediaFetcher" | "mediaMap" | "journalMedia" | "now" | "monotonic"
>;

/** What the resolver needs from the job. */
export type MediaContext = {
	jobId: string;
	dryRun: boolean;
	/** The job's `mediaMaxBytes`. */
	maxBytes: number;
	/** The job's target field snapshot: each media field's `allowedMimeTypes`. */
	targets: Readonly<Record<string, TargetField>>;
	/** A real job with a journal (M5a): items its uploads create are journalled under `seq`. */
	journal?: { seq: number };
};

/** One media field after the map lookup. */
export type MediaLookup = {
	field: string;
	request: MediaRequest;
	/** `request.key`. */
	key: string;
	/** The ready item the URL or attachment became, or null when the map has none (a miss). */
	item: MediaInfo | null;
	/** The map row of a hit. */
	row: MediaMapRow | null;
};

/**
 * Thrown when the batch has no time left for the record's next download: the batch ends
 * before the record, which the next batch processes again. Media already stored is in the map.
 */
export class MediaDeferred extends Error {
	/** The record's media (`field: url`) downloaded before the deferral. */
	newMedia: string[] = [];
	/** The record's downloads that failed for good (media map key and error), kept for the retry. */
	failed: { key: string; error: LinkError }[] = [];
	constructor() {
		super("No time left in this batch for the next download");
		this.name = "MediaDeferred";
	}
}

const fieldError = (field: string, code: string, message: string): LinkError => ({
	field,
	code,
	message,
});

/** A media item by ID, read once per batch; null when it is missing or not ready. */
async function mediaItem(
	deps: MediaDeps,
	cache: LookupCache,
	id: string,
): Promise<MediaInfo | null> {
	if (cache.mediaItems.has(id)) return cache.mediaItems.get(id) ?? null;
	cache.spend(COST_CALL);
	const item = await deps.media.get(id);
	cache.mediaItems.set(id, item);
	return item;
}

/**
 * Looks one request up, without the network: the host check (`media_blocked`), then the media
 * map and the item it names. A map row whose item is missing or not ready is a miss, and a real
 * run drops it. A hit must still fit the field (`media_type_not_allowed`).
 */
export async function findMedia(
	deps: MediaDeps,
	cache: LookupCache,
	ctx: MediaContext,
	field: string,
	request: MediaRequest,
): Promise<{ ok: true; lookup: MediaLookup } | { ok: false; error: LinkError }> {
	try {
		deps.mediaFetcher.checkHost(request.url);
		const key = request.key;
		cache.spend(COST_CALL);
		const row = await deps.mediaMap.get(key);
		const item = row ? await mediaItem(deps, cache, row.mediaId) : null;
		if (row && !item && !ctx.dryRun) await deps.mediaMap.delete(key);
		if (item) {
			const problem = mediaTypeProblem(
				item.mimeType,
				request.kind,
				ctx.targets[field]?.allowedMimeTypes,
			);
			if (problem !== null) {
				return {
					ok: false,
					error: fieldError(field, "media_type_not_allowed", `${request.url}: ${problem}`),
				};
			}
		}
		return { ok: true, lookup: { field, request, key, item, row: item ? row : null } };
	} catch (e) {
		// A blocked host, or EmDash failing to read the item, fails the record, not the job.
		if (e instanceof MediaError || e instanceof ContentWriteError) {
			return { ok: false, error: fieldError(field, e.code, e.message) };
		}
		throw e;
	}
}

/**
 * EmDash's upload errors as record errors. A missing storage or an invalid `maxUploadSize`
 * would fail every upload, so it fails the job (`media_config`).
 */
function uploadError(field: string, e: MediaUploadError): LinkError {
	switch (e.code) {
		case "CONFIGURATION_ERROR":
		case "NO_STORAGE":
			throw new ContentWriteError("media_config", `EmDash cannot store media: ${e.message}`);
		case "PAYLOAD_TOO_LARGE":
			return fieldError(field, "media_too_large", `EmDash refused the upload: ${e.message}`);
		case "INVALID_TYPE":
			return fieldError(field, "media_type_not_allowed", `EmDash refused the upload: ${e.message}`);
		default:
			return fieldError(
				field,
				"media_upload_failed",
				`EmDash refused the upload (${e.code}): ${e.message}`,
			);
	}
}

/**
 * The item for a looked-up request in a real run: a hit as it is, or a download (a conditional
 * one for a hit with `refresh`), whose type comes from its bytes, uploaded through EmDash and
 * written to the media map before anything else. Throws `MediaDeferred` when a download other
 * than the batch's first would start with less than `MEDIA_MIN_LEFT_MS` left, or would bring
 * the batch's lookup cost past its budget (M4d).
 *
 * Expiring links (template-format.md section 12.2, Wave 3): with the batch's refresher
 * (`cache.refresher`), an attachment with a `refreshRef` gets a fresh link before its download
 * when its `expiresAt` is less than `REFRESH_LEAD_MS` away, or once after a download refused with
 * one of `REFRESH_STATUSES`, then downloads it in the same call. A refresh after a refusal is part
 * of the download's time: with less than `MEDIA_MIN_LEFT_MS` left (not the batch's first
 * download), it throws `MediaDeferred`. Without a fresh link the download's message says the link
 * may have expired.
 *
 * Wave 7 (template-format.md §12.3): a request with `auth: "source"` asks the batch's authoriser
 * (`cache.authoriser`) for its URL's origin, after any refresh before the download, and sends the
 * header (`withHeader`). The final status picks one sentence: the credentials one for a `401` or
 * a refused origin, the permission one for a `403`, `ATTACHMENT_EXPIRED` as before otherwise. A
 * header that can't be had now (a busy token source, too little time) throws `MediaDeferred`.
 */
export async function obtainMedia(
	deps: MediaDeps,
	cache: LookupCache,
	ctx: MediaContext,
	lookup: MediaLookup,
): Promise<{ ok: true; item: MediaInfo; downloaded: boolean } | { ok: false; error: LinkError }> {
	const { field, request, item: hit, row } = lookup;
	// An item reused for another field must still fit that field.
	const reuse = (
		item: MediaInfo,
	): { ok: true; item: MediaInfo; downloaded: false } | { ok: false; error: LinkError } => {
		const problem = mediaTypeProblem(
			item.mimeType,
			request.kind,
			ctx.targets[field]?.allowedMimeTypes,
		);
		return problem === null
			? { ok: true, item, downloaded: false }
			: {
					ok: false,
					error: fieldError(field, "media_type_not_allowed", `${request.url}: ${problem}`),
				};
	};
	const obtained = cache.mediaObtained.get(lookup.key);
	if (obtained) return reuse(obtained);
	const failedBefore = cache.mediaFailed.get(lookup.key);
	if (failedBefore) return { ok: false, error: { ...failedBefore, field } };
	// A file is refreshed at most once per job: a batch that defers the record's next download
	// would otherwise download it again, and never get past it.
	if (hit && (!request.refresh || row?.jobId === ctx.jobId)) {
		return { ok: true, item: hit, downloaded: false };
	}
	// The media deadline is on the steady clock, like the batch budget it extends; the lease's,
	// on the wall clock, can come first after a forward step (fix round 1, I1).
	const now = deps.monotonic();
	const deadline = Math.min(cache.mediaDeadline, now + (cache.leaseDeadline - deps.now()));
	const first = cache.mediaDownloads === 0;
	const late = deadline - now < MEDIA_MIN_LEFT_MS;
	if (!first && (late || cache.spent + COST_MEDIA > cache.budget)) throw new MediaDeferred();
	cache.mediaDownloads++;
	cache.spend(COST_MEDIA);
	// Wave 3: only an attachment's link is refreshed, and only when the job's source can.
	const ref = fromAttachment(request) ? request.refreshRef : undefined;
	const refresher = ref === undefined ? null : cache.refresher;
	// Wave 7: only a request marked `auth: "source"` asks for the source's header.
	const sourceAuth = request.auth === "source";
	const authoriser = sourceAuth ? cache.authoriser : null;
	let url = request.url;
	let asked = false;
	/**
	 * Whether `url` came from the refresh after a failed status: the one URL downloaded, once and
	 * without a header, on a refused origin (§12.3 step 6). The refresh before the download doesn't
	 * set it, so its URL on a refused origin fails at once with no request.
	 */
	let refreshedAfterStatus = false;
	const expiry = request.expiresAt === undefined ? null : expiryOf(request.expiresAt);
	if (refresher && ref !== undefined && expiry !== null && expiry - deps.now() < REFRESH_LEAD_MS) {
		asked = true;
		url = (await freshUrl(deps, refresher, ref)) ?? url;
	}
	for (;;) {
		try {
			return await withHeader(url, refreshedAfterStatus);
		} catch (e) {
			// A download cut short by the batch's deadline is not the file's fault: the next batch retries.
			if (e instanceof MediaError && e.deadline && !first) throw new MediaDeferred();
			const status = e instanceof MediaError ? e.status : undefined;
			const refused = status !== undefined && REFRESH_STATUSES.includes(status);
			if (refresher && ref !== undefined && !asked && refused) {
				// Refused: one fresh link, downloaded now, unless the batch has no time left for it.
				if (!first && deadline - deps.monotonic() < MEDIA_MIN_LEFT_MS) throw new MediaDeferred();
				asked = true;
				const fresh = await freshUrl(deps, refresher, ref);
				if (fresh !== null) {
					url = fresh;
					refreshedAfterStatus = true;
					continue;
				}
			}
			let error: LinkError;
			if (e instanceof MediaError) {
				// A temporary attachment URL (Airtable's last two hours) is refused once it expires; with
				// a refresh tried, so is a fresh one refused with any of `REFRESH_STATUSES`.
				const expired =
					fromAttachment(request) &&
					status !== undefined &&
					(EXPIRED_STATUSES.has(status) || (asked && refused));
				// Wave 7: one sentence, picked by the final status. For a file that needs the source's
				// credentials, a 401 or a 403 says so in place of the expired link's.
				const sentence =
					sourceAuth && status === 401
						? CREDENTIALS_NEEDED
						: sourceAuth && status === 403
							? PERMISSION_NEEDED
							: expired
								? ATTACHMENT_EXPIRED
								: null;
				error = fieldError(
					field,
					e.code,
					sentence === null ? e.message : `${e.message}. ${sentence}`,
				);
			} else if (e instanceof MediaUploadError) error = uploadError(field, e);
			else throw e;
			// A failing URL shared by many records is fetched once per batch.
			cache.mediaFailed.set(lookup.key, error);
			return { ok: false, error };
		}
	}

	/**
	 * Downloads `from` with the source's header when the request needs one (template-format.md
	 * §12.3): none without an authoriser or when it has none for the origin. After a `401` from the
	 * header's own origin, one fresh header and one more download; a second `401` refuses the
	 * origin. A refused origin makes no request and counts as a `401`, except for the link from the
	 * refresh after a failed status (`refreshedLink`), downloaded once without the header. A header
	 * that can't be had now defers.
	 */
	async function withHeader(
		from: string,
		refreshedLink: boolean,
	): Promise<{ ok: true; item: MediaInfo; downloaded: boolean } | { ok: false; error: LinkError }> {
		if (authoriser === null) return download(from);
		if (authoriser.isRefused(from)) {
			if (refreshedLink) return download(from);
			throw refusedOrigin(from);
		}
		const header = await headerFor(authoriser, from, false);
		if (header === null) return download(from);
		try {
			return await download(from, header);
		} catch (e) {
			if (!headerRefused(e, from)) throw e;
			const again = await headerFor(authoriser, from, true);
			if (again === null) throw e;
			try {
				return await download(from, again);
			} catch (e2) {
				if (headerRefused(e2, from)) authoriser.refuse(from);
				throw e2;
			}
		}
	}

	/** The authoriser's header for `from`; a header that can't be had now defers the record. */
	async function headerFor(
		auth: DownloadAuthoriser,
		from: string,
		fresh: boolean,
	): Promise<string | null> {
		try {
			return await auth.headerFor(from, fresh, first);
		} catch (e) {
			if (e instanceof MediaAuthDeferred) throw new MediaDeferred();
			throw e;
		}
	}

	/** Downloads `from` and stores the file; throws the fetch's and the upload's errors. */
	async function download(
		from: string,
		authorization?: string,
	): Promise<{ ok: true; item: MediaInfo; downloaded: boolean } | { ok: false; error: LinkError }> {
		const at = deps.monotonic();
		const fetched = await deps.mediaFetcher.fetch(from, {
			kind: request.kind,
			maxBytes: ctx.maxBytes,
			// The batch's first download always gets its chance, so every batch makes progress.
			deadline: first ? Math.max(deadline, at + MEDIA_MIN_LEFT_MS) : deadline,
			...(hit && row?.etag !== undefined ? { etag: row.etag } : {}),
			...(hit && row?.lastModified !== undefined ? { lastModified: row.lastModified } : {}),
			...(authorization === undefined ? {} : { authorization }),
		});
		if (fetched.status === 304) {
			if (hit) {
				if (row) {
					await deps.mediaMap.put(lookup.key, {
						...row,
						fetchedAt: new Date(deps.now()).toISOString(),
						jobId: ctx.jobId,
					});
				}
				cache.mediaObtained.set(lookup.key, hit);
				return reuse(hit);
			}
			return {
				ok: false,
				error: fieldError(field, "media_http_error", "The server answered HTTP 304"),
			};
		}
		const type = mediaTypeOf(fetched.bytes, fetched.contentType, fetched.finalUrl);
		const problem = type.ok
			? mediaTypeProblem(type.mimeType, request.kind, ctx.targets[field]?.allowedMimeTypes)
			: type.message;
		if (!type.ok || problem !== null) {
			const error = fieldError(field, "media_type_not_allowed", `${request.url}: ${problem}`);
			// A file no field can take (markup, an unknown type, one EmDash never accepts) is fetched
			// once per batch, like any other failure. A type only this field refuses is not: the map
			// key names the file alone, and another field may take it.
			if (!type.ok || mediaTypeProblem(type.mimeType, "file", undefined) !== null) {
				cache.mediaFailed.set(lookup.key, error);
			}
			return { ok: false, error };
		}
		const { item, deduplicated } = await deps.media.upload({
			filename:
				request.filename === undefined
					? mediaFilename(fetched.finalUrl, type.mimeType)
					: mediaFilenameOf(request.filename, type.mimeType),
			contentType: type.mimeType,
			bytes: fetched.bytes,
			...(request.alt === null ? {} : { alt: request.alt }),
		});
		cache.mediaItems.set(item.id, item);
		// Before the map row, so the item is on the job's list whatever happens next (M5a).
		if (!deduplicated && ctx.journal) {
			await deps.journalMedia.put(journalMediaKey(ctx.jobId, item.id), {
				jobId: ctx.jobId,
				mediaId: item.id,
				url: from,
				seq: ctx.journal.seq,
			});
		}
		await deps.mediaMap.put(lookup.key, {
			url: from,
			mediaId: item.id,
			storageKey: item.storageKey,
			mimeType: item.mimeType,
			bytes: fetched.bytes.byteLength,
			...(fetched.etag === undefined ? {} : { etag: fetched.etag }),
			...(fetched.lastModified === undefined ? {} : { lastModified: fetched.lastModified }),
			fetchedAt: new Date(deps.now()).toISOString(),
			jobId: ctx.jobId,
			// Sticky: a refresh that stores the same bytes again must not forget that the file was ours.
			created: !deduplicated || (row?.mediaId === item.id && row.created === true),
		});
		cache.mediaObtained.set(lookup.key, item);
		// A dedupe can return an item stored with another type than the one just checked.
		const stored = mediaTypeProblem(
			item.mimeType,
			request.kind,
			ctx.targets[field]?.allowedMimeTypes,
		);
		if (stored !== null) {
			return {
				ok: false,
				error: fieldError(field, "media_type_not_allowed", `${request.url}: ${stored}`),
			};
		}
		return { ok: true, item, downloaded: true };
	}
}

/**
 * Whether `e` is a `401` the source's header got: the final request was on the header's origin
 * (template-format.md §12.3 step 6). A `401` from a hop on another origin, which the header never
 * reached, isn't.
 */
function headerRefused(e: unknown, url: string): boolean {
	return (
		e instanceof MediaError &&
		e.status === 401 &&
		!e.deadline &&
		e.finalOrigin === new URL(url).origin
	);
}

/** A download to an origin refused for the batch: no request, counted as a `401`. */
function refusedOrigin(url: string): MediaError {
	const error = new MediaError(
		"media_http_error",
		"The server refused the source's credentials for this host earlier in this batch",
		401,
	);
	error.finalOrigin = new URL(url).origin;
	return error;
}

/**
 * A fresh link for an attachment's `refresh` reference, normalized and checked as any media URL
 * (`normalizeMediaUrl`, the fetcher's host check), or null when there is none or it fails them.
 */
async function freshUrl(
	deps: MediaDeps,
	refresher: AttachmentRefresher,
	ref: string,
): Promise<string | null> {
	const link = await refresher.refresh(ref);
	if (link === null) return null;
	const normalized = normalizeMediaUrl(link.url);
	if (!normalized.ok) return null;
	try {
		deps.mediaFetcher.checkHost(normalized.url);
	} catch (e) {
		if (e instanceof MediaError) return null;
		throw e;
	}
	return normalized.url;
}

/** Every media field of a record looked up; all errors are collected. */
export async function lookupRecordMedia(
	deps: MediaDeps,
	cache: LookupCache,
	ctx: MediaContext,
	requests: Readonly<Record<string, MediaRequest | null>>,
): Promise<{ lookups: Record<string, MediaLookup | null>; errors: LinkError[] }> {
	const lookups: Record<string, MediaLookup | null> = {};
	const errors: LinkError[] = [];
	for (const [field, request] of Object.entries(requests)) {
		if (request === null) {
			lookups[field] = null;
			continue;
		}
		const found = await findMedia(deps, cache, ctx, field, request);
		if (found.ok) lookups[field] = found.lookup;
		else errors.push(found.error);
	}
	return { lookups, errors };
}

/** A media field resolved in a real run; null for an empty value. */
export type ResolvedMedia = { request: MediaRequest; item: MediaInfo } | null;

/**
 * Obtains every looked-up field's item in a real run, one download at a time, stopping at the
 * first failure. `newMedia` lists each field and URL downloaded (`photo: https://…`), also when
 * the upload found identical bytes already stored.
 */
export async function obtainRecordMedia(
	deps: MediaDeps,
	cache: LookupCache,
	ctx: MediaContext,
	lookups: Readonly<Record<string, MediaLookup | null>>,
): Promise<
	| { ok: true; media: Record<string, ResolvedMedia>; newMedia: string[] }
	| { ok: false; errors: LinkError[]; newMedia: string[] }
> {
	const media: Record<string, ResolvedMedia> = {};
	const newMedia: string[] = [];
	for (const [field, lookup] of Object.entries(lookups)) {
		if (lookup === null) {
			media[field] = null;
			continue;
		}
		let obtained: Awaited<ReturnType<typeof obtainMedia>>;
		try {
			obtained = await obtainMedia(deps, cache, ctx, lookup);
		} catch (e) {
			if (e instanceof MediaDeferred) e.newMedia = newMedia;
			throw e;
		}
		if (!obtained.ok) return { ok: false, errors: [obtained.error], newMedia };
		if (obtained.downloaded) newMedia.push(`${field}: ${lookup.request.url}`);
		media[field] = { request: lookup.request, item: obtained.item };
	}
	return { ok: true, media, newMedia };
}

/**
 * The value an image or file field stores for a media item (EmDash's documented shape, F1).
 * Local media keeps its storage key in `meta`; `src` is never sent. A file value has no `size`,
 * which EmDash 1.2.0 drops on save (Fact V3).
 */
export function mediaFieldValue(
	kind: MediaKind,
	item: MediaInfo,
	alt: string | null,
): { [key: string]: JsonValue } {
	const base = {
		id: item.id,
		provider: "local",
		filename: item.filename,
		mimeType: item.mimeType,
	};
	const meta = { storageKey: item.storageKey };
	if (kind === "file") return { ...base, meta };
	return {
		...base,
		...(item.width === null ? {} : { width: item.width }),
		...(item.height === null ? {} : { height: item.height }),
		...(item.blurhash === null ? {} : { blurhash: item.blurhash }),
		...(item.dominantColor === null ? {} : { dominantColor: item.dominantColor }),
		...(alt === null ? {} : { alt }),
		meta,
	};
}
