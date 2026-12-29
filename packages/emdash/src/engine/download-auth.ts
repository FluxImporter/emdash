/**
 * The download headers of one import batch (template-format.md §12.3, connectors.md §3.6, Wave
 * 7). An attachment with `auth: "source"` needs the source's `Authorization` header for its URL's
 * origin: the authoriser asks the provider of the job's source (`SourceProvider.downloadHeaders`,
 * which `plugin/services.ts` reaches through `EngineDeps.downloadAuth`) at most once per origin,
 * plus one fresh re-ask after a `401`, and at most `MAX_HEADER_CALLS` times per batch. It keeps
 * the outcome in memory for the batch only, `null` for a throw or a malformed answer, and never an
 * error or its message. `obtainMedia` decides when to ask and sends the header (`media.ts`).
 */
import type { DownloadHeaders } from "../sources/provider.js";
import { expiryOf, MEDIA_MIN_LEFT_MS } from "./media.js";
import type { EngineDeps, Job } from "./types.js";

/** Provider calls per batch, over all origins, fresh re-asks included. */
export const MAX_HEADER_CALLS = 50;
/** The longest `authorization` value sent. */
export const MAX_AUTHORIZATION_LENGTH = 8192;
/** A cached header is reused while its `expiresAt` is more than this away. */
export const HEADER_REUSE_LEAD_MS = 60_000;
/** A header call's token request: cut off after this long (a fetch's: 30 s). */
export const HEADER_TOKEN_REQUEST_MS = 15_000;
/** A header call's token write margin, in the deadline check (a fetch's: 10 s). */
export const HEADER_WRITE_MARGIN_MS = 5_000;
/** A header call's token sources refuse a refresh with less than this to their deadline. */
export const HEADER_TOKEN_ALLOWANCE_MS = HEADER_TOKEN_REQUEST_MS + HEADER_WRITE_MARGIN_MS;
/**
 * Added to the batch's first header call's token deadline: the time the call spends (taking the
 * lock, reading the stored credential) before its token source checks the threshold.
 */
export const HEADER_TOKEN_MARGIN_MS = 2_000;

/**
 * One call of the source provider's `downloadHeaders` for `origin`. `tokenDeadline` is the
 * wall-clock deadline (epoch ms) its token sources are built with: the batch's first call
 * `now() + max(mediaDeadline - monotonic(), HEADER_TOKEN_ALLOWANCE_MS + HEADER_TOKEN_MARGIN_MS)`,
 * later calls the media deadline, each capped at `cache.leaseDeadline`.
 */
export type HeaderCall = (
	origin: string,
	fresh: boolean,
	tokenDeadline: number,
) => Promise<DownloadHeaders | null>;

/**
 * The record can't get its header now: a busy token source, a token source with too little time,
 * or a header call that would start with less than `MEDIA_MIN_LEFT_MS` left. `obtainMedia` turns
 * it into `MediaDeferred`; nothing is cached, and the next batch asks again.
 */
export class MediaAuthDeferred extends Error {
	constructor() {
		super("No time to get this download's header in this batch");
		this.name = "MediaAuthDeferred";
	}
}

export interface DownloadAuthoriser {
	/**
	 * The header for this URL's origin, or null. `fresh` bypasses the cache once per origin per
	 * batch (after a 401); a fresh null, throw, malformed answer, a fresh call past the cap, or a
	 * second fresh ask refuses the origin. `first`: the batch's first download, which may call with
	 * less than `MEDIA_MIN_LEFT_MS` left. Throws `MediaAuthDeferred`, never cached.
	 */
	headerFor(url: string, fresh?: boolean, first?: boolean): Promise<string | null>;
	/** After a fresh header also got a 401: later downloads to this origin make no request and count as a 401. */
	refuse(url: string): void;
	isRefused(url: string): boolean;
}

/** Visible ASCII, space and tab, 1 to `MAX_AUTHORIZATION_LENGTH` of them. */
const HEADER_VALUE = new RegExp(`^[\\x20-\\x7E\\t]{1,${MAX_AUTHORIZATION_LENGTH}}$`);

/**
 * `value` as a header the core sends, or null: an object whose `authorization` is a well-formed
 * value (`HEADER_VALUE`, no leading or trailing space or tab). An `expiresAt` that isn't a string
 * makes it null; a string that isn't ISO 8601 with `Z` or an offset is dropped.
 */
export function wellFormedHeader(value: unknown): DownloadHeaders | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
	const { authorization, expiresAt } = value as Record<string, unknown>;
	if (typeof authorization !== "string" || !HEADER_VALUE.test(authorization)) return null;
	if (/^[ \t]|[ \t]$/.test(authorization)) return null;
	if (expiresAt !== undefined && typeof expiresAt !== "string") return null;
	return {
		authorization,
		...(typeof expiresAt === "string" && expiryOf(expiresAt) !== null ? { expiresAt } : {}),
	};
}

/**
 * Whether `e` is a token source's "not now": the busy or too-late refusal its token source marks
 * (`plugin/oauth/tokens.ts`, `tokenBusy`, `tokenTooLate`). Only the error itself counts, as on
 * WordPress: connectors pass it through unchanged (connectors.md §3.6), so a wrapped one is any
 * other throw, cached as no header.
 */
export function isTokenWait(e: unknown): boolean {
	if (typeof e !== "object" || e === null) return false;
	const marks = e as { tokenBusy?: unknown; tokenTooLate?: unknown };
	return marks.tokenBusy === true || marks.tokenTooLate === true;
}

/** `new URL(url).origin`: scheme, lower-cased host, and the port when not the default. */
function originOf(url: string): string {
	return new URL(url).origin;
}

const NONE: DownloadAuthoriser = Object.freeze({
	headerFor: async () => null,
	refuse: () => {},
	isRefused: () => false,
});

/**
 * The authoriser of one batch of `job`: a no-op (always null, never calls) for a dry run (it
 * downloads nothing), a rollback, a job without a source (an upload), a site without
 * `downloadAuth`, a source whose provider has no `downloadHeaders` (a URL source included), and
 * when reading the source fails. The source is the one whose data the job reads (`feedSourceId`,
 * else `sourceId`), as the refresher's (`batchRefresher`). `mediaDeadline` is on `clock.monotonic`
 * (the steady clock), `leaseDeadline` on `clock.now` (the wall clock).
 */
export async function batchAuthoriser(
	deps: Pick<EngineDeps, "downloadAuth">,
	job: Pick<Job, "dryRun" | "kind" | "sourceId" | "feedSourceId">,
	clock: { now: () => number; monotonic: () => number },
	mediaDeadline: number,
	leaseDeadline: number,
): Promise<DownloadAuthoriser> {
	const sourceId = job.feedSourceId ?? job.sourceId;
	if (job.dryRun || job.kind === "rollback" || sourceId === undefined) return NONE;
	if (deps.downloadAuth === undefined) return NONE;
	let call: HeaderCall | null;
	try {
		call = await deps.downloadAuth(sourceId);
	} catch {
		return NONE;
	}
	if (call === null) return NONE;
	const ask = call;
	/** Each origin's outcome: its header (null for none) and when it stops working. */
	const cached = new Map<string, { header: string | null; expiresAt: number | null }>();
	const freshAsked = new Set<string>();
	const refused = new Set<string>();
	let calls = 0;

	/** The media time left, on the nearer of the steady media deadline and the lease's. */
	const left = () => Math.min(mediaDeadline - clock.monotonic(), leaseDeadline - clock.now());

	/** The wall-clock deadline of this call's token sources. */
	const tokenDeadline = (firstCall: boolean) => {
		const media = mediaDeadline - clock.monotonic();
		const span = firstCall
			? Math.max(media, HEADER_TOKEN_ALLOWANCE_MS + HEADER_TOKEN_MARGIN_MS)
			: media;
		return Math.min(clock.now() + span, leaseDeadline);
	};

	/** One provider call: its header, or null for none, a throw or a malformed answer. */
	const callFor = async (origin: string, fresh: boolean): Promise<DownloadHeaders | null> => {
		const firstCall = calls === 0;
		calls++;
		try {
			return wellFormedHeader(await ask(origin, fresh, tokenDeadline(firstCall)));
		} catch (e) {
			// Only "not now" from a token source defers; any other failure is kept as no header, and
			// never its message, which could quote a secret.
			if (isTokenWait(e)) throw new MediaAuthDeferred();
			return null;
		}
	};

	const keep = (origin: string, answer: DownloadHeaders | null) => {
		const expiresAt = answer?.expiresAt === undefined ? null : expiryOf(answer.expiresAt);
		cached.set(origin, { header: answer?.authorization ?? null, expiresAt });
	};

	return {
		async headerFor(url, fresh = false, first = false) {
			const origin = originOf(url);
			if (refused.has(origin)) return null;
			if (!fresh) {
				const known = cached.get(origin);
				if (
					known &&
					(known.header === null ||
						known.expiresAt === null ||
						known.expiresAt - clock.now() > HEADER_REUSE_LEAD_MS)
				) {
					return known.header;
				}
			} else if (freshAsked.has(origin)) {
				// The origin's one fresh call was spent: its header got another 401.
				refused.add(origin);
				return null;
			}
			// Past the cap no call would be made, so the time rule doesn't apply (§12.3 step 7).
			if (calls >= MAX_HEADER_CALLS) {
				if (fresh) refused.add(origin);
				return null;
			}
			if (!first && left() < MEDIA_MIN_LEFT_MS) throw new MediaAuthDeferred();
			const answer = await callFor(origin, fresh);
			if (fresh) {
				freshAsked.add(origin);
				if (answer === null) {
					refused.add(origin);
					return null;
				}
			}
			keep(origin, answer);
			return answer?.authorization ?? null;
		},
		refuse(url) {
			refused.add(originOf(url));
		},
		isRefused(url) {
			return refused.has(originOf(url));
		},
	};
}
