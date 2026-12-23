/**
 * Server constants the browser needs, copied (plan Ruling 8): the admin module cannot import
 * server code at runtime. `tests/unit/admin-limits.test.ts` pins every value to the server's.
 */

/** `src/plugin/service.ts`: the largest pasted text, in UTF-8 bytes. */
export const PASTE_MAX_BYTES = 1_048_576;
/** `src/plugin/service.ts`: the most records `sources/sample` returns. */
export const SAMPLE_MAX = 20;
/** `src/plugin/schema-apply.ts`: the most fields one `schema/apply` request holds. */
export const MAX_APPLY_FIELDS = 100;
/** `src/plugin/templates.ts`: the longest template name. */
export const TEMPLATE_NAME_MAX = 100;
/** `src/engine/template.ts`: the most fields `rules.update.fields` lists. */
export const MAX_UPDATE_FIELDS = 200;
/** `src/engine/types.ts`: the largest job batch size. */
export const BATCH_SIZE_MAX = 500;
/** `src/engine/types.ts`: the largest `minRecords` of a job or schedule. */
export const MIN_RECORDS_MAX = 1_000_000;
/** `src/plugin/notify.ts`: the most addresses a schedule emails. */
export const NOTIFY_MAX_RECIPIENTS = 10;
/** `src/plugin/notify.ts`: what a schedule takes as an email address (at most 254 characters). */
export const EMAIL_ADDRESS =
	/^[^\s@<>()[\]\\,;:"]{1,64}@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:".]{2,}$/;
/** `src/plugin/service.ts`: the jobs one `jobs/summaries` page holds. */
export const JOB_PAGE = 8;
/** `src/plugin/schedules.ts`: the most schedules a site holds; one `schedules/list` page holds all. */
export const MAX_SCHEDULES = 20;
/** `src/plugin/templates.ts`: the longest template description. */
export const TEMPLATE_DESCRIPTION_MAX = 2000;
/** `src/plugin/routes.ts`: the largest template body, and so the largest import file, in bytes. */
export const TEMPLATE_BODY_MAX_BYTES = 2_097_152;
/**
 * `src/plugin/routes.ts`' `sourceName`, which keeps 100 inline: pinned through the route's schema
 * in `admin-limits.test.ts`. A schedule's batch size is `BATCH_SIZE_MAX` (coordinator note F8).
 */
export const SOURCE_NAME_MAX = 100;

/** `src/sources/provider.ts`: the built-in URL source's kind (a row without `kind` is one too). */
export const URL_KIND = "url";

/** `src/engine/template.ts`: a template's `owner`. */
export const OWNER_PATTERN = /^[A-Za-z0-9._:-]{1,100}$/;

/** `src/plugin/credentials.ts`: a credential's name and the header it is sent in. */
export const CREDENTIAL_NAME = /^[a-z0-9-]{1,64}$/;
export const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,100}$/;

/** `src/emdash/uploads.ts`: an upload ID, which the wizard never shows (preflight F15). */
export const UPLOAD_ID_PATTERN = "[0-9A-HJKMNP-TV-Z]{26}[0-9a-f]{32}";

/** `src/sources/reader.ts`: the source formats. */
export const SOURCE_FORMATS = ["csv", "json", "jsonl", "xml", "xlsx"] as const;

/** `src/sources/paging.ts`: a paged URL source's page limits. */
export const PAGING_MAX_PAGES = 1000;
export const PAGING_DEFAULT_PAGES = 100;
export const PAGING_MAX_SIZE = 10_000;

/** `src/plugin/schema-apply.ts`: the field types `schema/apply` creates, in its order. */
export const APPLY_FIELD_TYPES: readonly string[] = [
	"string",
	"text",
	"url",
	"number",
	"integer",
	"boolean",
	"datetime",
	"select",
	"multiSelect",
	"json",
	"slug",
	"image",
	"file",
	"portableText",
];

/** A template mapping's `type` (`src/engine/template.ts`). */
export type MappingType =
	| "text"
	| "number"
	| "date"
	| "boolean"
	| "select"
	| "multiSelect"
	| "json"
	| "slug"
	| "reference"
	| "image"
	| "file"
	| "portableText";

/** `src/engine/template.ts`: the field types each mapping type can write. */
export const COMPATIBLE: Readonly<Record<MappingType, readonly string[]>> = {
	text: ["string", "text", "url", "slug"],
	number: ["number", "integer"],
	date: ["datetime", "string", "text"],
	boolean: ["boolean"],
	select: ["select"],
	multiSelect: ["multiSelect"],
	json: ["json"],
	slug: ["slug", "string"],
	reference: ["reference"],
	image: ["image"],
	file: ["file"],
	portableText: ["portableText"],
};

/** The mapping types that can write a field type, in `COMPATIBLE`'s order. */
export function compatibleTypes(fieldType: string): MappingType[] {
	return (Object.keys(COMPATIBLE) as MappingType[]).filter((type) =>
		COMPATIBLE[type].includes(fieldType),
	);
}

/**
 * EmDash's `RESERVED_FIELD_SLUGS` (emdash `src/schema/types.ts`): `schema/apply` refuses them, so
 * a proposed field never takes one (preflight F16).
 */
export const RESERVED_FIELD_SLUGS: readonly string[] = [
	"id",
	"slug",
	"status",
	"author_id",
	"primary_byline_id",
	"created_at",
	"updated_at",
	"published_at",
	"scheduled_at",
	"deleted_at",
	"version",
	"live_revision_id",
	"draft_revision_id",
	"terms",
	"bylines",
	"byline",
];

/** `src/engine/values.ts`: the tokens a boolean mapping reads as true when its list is unset. */
export const TRUE_TOKENS: readonly string[] = ["true", "yes", "y", "1", "on"];
/** `src/engine/values.ts`: the tokens a boolean mapping reads as false when its list is unset. */
export const FALSE_TOKENS: readonly string[] = ["false", "no", "n", "0", "off"];
/** `src/engine/links.ts`: the separator between a field's terms, references or bylines. */
export const DEFAULT_SEPARATOR = ",";
/** `src/engine/links.ts`: the separator between a hierarchical term's path segments. */
export const DEFAULT_HIERARCHY = "/";

/**
 * `src/engine/template.ts`, inline in its `tokens` and `optionMap` schemas: a boolean list holds
 * at most 50 tokens of 1-100 characters; a select map's keys are 1-200 characters.
 */
export const TOKENS_MAX = 50;
export const TOKEN_LENGTH_MAX = 100;
export const MAP_KEY_MAX = 200;

/** The most source keys the Keys pane renders at once (Review Focus 4). */
export const KEYS_SHOWN = 200;

/**
 * `src/engine/published-at.ts`: whether a published date read with `format` names no timezone
 * of its own (template-format.md section 11.1), for the Map step's timezone hint (D17).
 */
export function namesNoTimezone(format: string | undefined, input: unknown): boolean {
	if (format === "unix" || format === "unixMs") return false;
	if (format === "rfc2822") {
		if (typeof input !== "string") return false;
		// `cleanRfc2822` in `src/engine/dates.ts`: nested comments become a space, then whitespace is tidied.
		let depth = 0;
		let text = "";
		for (const ch of input) {
			if (ch === "(") {
				if (depth === 0) text += " ";
				depth++;
			} else if (ch === ")") {
				if (depth === 0) return false;
				depth--;
			} else if (depth === 0) {
				text += ch;
			}
		}
		if (depth !== 0) return false;
		return !/ (?:[+-]\d{4}|ut|gmt|z|[ecmp][sd]t)$/i.test(
			text.replace(/[ \t\r\n]+/g, " ").replace(/^ | $/g, ""),
		);
	}
	if (format !== undefined) return !/[Zz]/.test(format.replace(/'(?:[^']|'')*'/g, ""));
	if (typeof input !== "string") return false;
	return !/[T ]\d{2}(?::?\d{2}){0,2}(?:[.,]\d+)?\s*(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(
		input.trim(),
	);
}

/** `src/engine/published-at.ts`: the job warning `published_date_no_timezone`, as the engine writes it. */
export const PUBLISHED_NO_TIMEZONE_WARNING =
	"Some publishedAt values had no timezone and were read as UTC. Set publishedAt.tz to the source's timezone, or to UTC if that is right.";
