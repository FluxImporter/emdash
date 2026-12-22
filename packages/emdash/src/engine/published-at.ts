/**
 * The top-level `publishedAt` (template-format.md section 11): the date an entry was first
 * published, read as `publishAt` is (a `date` mapping into a `datetime` field), then held to
 * section 11.1's rules. `docs/shared/fixtures/published-at-cases.json` pins the reading.
 */
import { cleanRfc2822, type DateConverted, dateConverter, RFC2822_FORMAT } from "./dates.js";

/** The earliest date accepted (section 11.1): MySQL's DATETIME range, where WordPress keeps it. */
export const PUBLISHED_AT_FLOOR_MS = Date.UTC(1000, 0, 1);
/** How far ahead of the record's processing time a date may be, in whole seconds (section 11.1). */
export const PUBLISHED_AT_LEEWAY_MS = 60_000;
/** WordPress's zero dates (section 11.1), read as empty whatever the `format`. */
const ZERO_DATES: ReadonlySet<string> = new Set([
	"0000-00-00 00:00:00",
	"0000-00-00T00:00:00",
	"0000-00-00",
]);

export const PUBLISHED_FLOOR_MESSAGE = "The published date is before the year 1000";
export const PUBLISHED_IN_FUTURE_MESSAGE =
	"The published date is in the future; use publishAt to schedule";
/** The job warning `published_date_no_timezone` (section 11.1, D17), once per job. */
export const PUBLISHED_NO_TIMEZONE_WARNING =
	"Some publishedAt values had no timezone and were read as UTC. Set publishedAt.tz to the source's timezone, or to UTC if that is right.";
/** The record warning `published_date_scheduled` (section 11.3). */
export const PUBLISHED_SCHEDULED_MESSAGE = "The entry is scheduled, so its date was left as it is";

/** The keys of `publishedAt` that change how a value is read. */
export type PublishedAtOptions = { format?: string | undefined; tz?: string | undefined };

/**
 * `noTimezone` marks a value parsed as a date that named no timezone, without `tz` (section 11.1):
 * on a date read, and on a parsed date that then fails the year floor or the future rule. A value
 * that can't be parsed carries no mark.
 */
export type PublishedAtRead =
	| { ok: true; value: string | null; noTimezone: boolean }
	| {
			ok: false;
			code: "invalid_date" | "not_scalar" | "published_in_future";
			message: string;
			noTimezone?: boolean;
	  };

/** The instant truncated to its whole second, toward the past (section 11.1, D16). */
export function wholeSecond(ms: number): number {
	return Math.floor(ms / 1000) * 1000;
}

/** A stored or mapped time as the whole-second instant it names; null for none or unreadable. */
export function wholeSecondOf(value: string | null | undefined): number | null {
	if (value === null || value === undefined) return null;
	const ms = Date.parse(value);
	return Number.isNaN(ms) ? null : wholeSecond(ms);
}

/** Whether two times name the same whole second (section 11.4); null names none. */
export function sameSecond(a: string | null | undefined, b: string | null | undefined): boolean {
	return wholeSecondOf(a) === wholeSecondOf(b);
}

/**
 * Whether a value read with `format` names no timezone of its own (section 11.1): ISO 8601 text
 * without `Z` or an offset after its time (a date-only value included), or text read with a
 * `format` that has no unquoted `Z` or `z` token. Unix times name an instant, and `"rfc2822"`
 * text names one when it ends in a zone (section 12.1).
 */
export function namesNoTimezone(format: string | undefined, input: unknown): boolean {
	if (format === "unix" || format === "unixMs") return false;
	if (format === RFC2822_FORMAT) {
		const text = typeof input === "string" ? cleanRfc2822(input) : null;
		return text !== null && !/ (?:[+-]\d{4}|ut|gmt|z|[ecmp][sd]t)$/i.test(text);
	}
	if (format !== undefined) return !/[Zz]/.test(format.replace(/'(?:[^']|'')*'/g, ""));
	if (typeof input !== "string") return false;
	return !/[T ]\d{2}(?::?\d{2}){0,2}(?:[.,]\d+)?\s*(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(
		input.trim(),
	);
}

/** Whether a read date is 60 seconds or more after `nowMs`, both in whole seconds (section 11.1). */
export function publishedInFuture(value: string, nowMs: number): boolean {
	return wholeSecond(Date.parse(value)) - wholeSecond(nowMs) >= PUBLISHED_AT_LEEWAY_MS;
}

/**
 * The converter of one template's `publishedAt`: `tz` absent reads as `"UTC"`, `"site"` as
 * `siteTimezone`. The returned function reads one raw value by section 11.1, in its order: the
 * zero dates are empty, then the conversion, the whole second, the year floor and, when `nowMs`
 * is given, the future rule (a record that `publishAt` schedules skips it, D15). `noTimezone` is
 * true for a date parsed from a value that names no timezone when the template sets no `tz`,
 * also when that date then fails the floor or the future rule (section 11.1).
 */
export function publishedAtReader(
	options: PublishedAtOptions,
	siteTimezone: string,
): (raw: unknown, nowMs?: number) => PublishedAtRead {
	const tz = options.tz === undefined ? "UTC" : options.tz === "site" ? siteTimezone : options.tz;
	const convert: (raw: unknown) => DateConverted = dateConverter(
		{ format: options.format, tz },
		"datetime",
	);
	return (raw, nowMs) => {
		if (typeof raw === "string" && ZERO_DATES.has(raw.trim())) {
			return { ok: true, value: null, noTimezone: false };
		}
		const converted = convert(raw);
		if (!converted.ok) return converted;
		if (converted.value === null) return { ok: true, value: null, noTimezone: false };
		const noTimezone = options.tz === undefined && namesNoTimezone(options.format, raw);
		const at = wholeSecond(Date.parse(converted.value));
		if (at < PUBLISHED_AT_FLOOR_MS) {
			return { ok: false, code: "invalid_date", message: PUBLISHED_FLOOR_MESSAGE, noTimezone };
		}
		const value = new Date(at).toISOString();
		if (nowMs !== undefined && publishedInFuture(value, nowMs)) {
			const message = PUBLISHED_IN_FUTURE_MESSAGE;
			return { ok: false, code: "published_in_future", message, noTimezone };
		}
		return { ok: true, value, noTimezone };
	};
}

/** One value read by `publishedAtReader`, for the shared fixture (`published-at-cases.json`). */
export function readPublishedAt(
	raw: unknown,
	options: PublishedAtOptions,
	siteTimezone: string,
	nowMs?: number,
): PublishedAtRead {
	return publishedAtReader(options, siteTimezone)(raw, nowMs);
}
