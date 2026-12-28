import type { Field } from "emdash";
import { apiFetch, parseApiResponse } from "emdash/plugin-utils";
import type { Fence } from "../emdash/fence.js";
import type { Remap } from "../engine/remap.js";
import type { Job, JobStatus, RecordRow, RecordStatus } from "../engine/types.js";
import type { CredentialInfo, OAuthCredentialInput, RevokeResult } from "../plugin/credentials.js";
import type { EntryInfo } from "../plugin/entry-info.js";
import type { OAuthResult } from "../plugin/oauth/state.js";
import type { ApplyPresetReply } from "../plugin/presets.js";
import type { PushStatus } from "../plugin/push-sources.js";
import type { OAuthAvailability } from "../plugin/routes.js";
import type {
	CreateScheduleInput,
	ScheduleView,
	UpdateScheduleInput,
} from "../plugin/schedules.js";
import type { ApplyResult, FieldRequest } from "../plugin/schema-apply.js";
import type { JobSummariesPage, Page } from "../plugin/service.js";
import type { FetchOutcome, SavedSource, SourceRow } from "../plugin/sources.js";
import type { SuggestReply } from "../plugin/suggest.js";
import type { ClearDryRunsReply } from "../plugin/summaries.js";
import type { TemplateFile } from "../plugin/template-files.js";
import type { SavedResult, SavedTemplate, TemplateSummary } from "../plugin/templates.js";
import type { CsvSample } from "../sources/csv.js";
import type {
	PickerAnswer,
	ProviderFileValue,
	ProviderForm,
	ProviderSuggest,
} from "../sources/provider.js";
import type { SourceFormat, ValueSample } from "../sources/reader.js";
import { ApiError, readError } from "./api-error.js";
import type {
	CreateJobInput,
	ImportDryRunInput,
	RerunJobInput,
	SchemaField,
	SiteInfo,
	SourceBlock,
	TaxonomyInfo,
} from "./types.js";

/**
 * The admin's calls: one typed function per route the wizard uses, over `apiFetch` (which sets
 * `X-EmDash-Request: 1` on every request, GETs included, Fact D2). Failures are read with
 * `readError`, so the code survives (plan Ruling 3); successes are unwrapped by `parseApiResponse`.
 */

export const PLUGIN_BASE = "/_emdash/api/plugins/fluximporter";
export const UPLOAD_URL = "/_emdash/api/fluximporter/uploads";

const MANIFEST_URL = "/_emdash/api/manifest";
const SCHEMA_URL = "/_emdash/api/schema/collections";
/** `SOURCE_ID_FIELD` (`src/engine/template.ts`): never offered as a target (plan Ruling 5). */
const SOURCE_ID_FIELD = "flux_source_id";
/** EmDash's own default when the manifest names no locale (`getManifest`'s `contentLocale`). */
const EMDASH_DEFAULT_LOCALE = "en";

/** The response's data, or the `ApiError` its envelope describes. */
async function unwrap<T>(res: Response): Promise<T> {
	if (!res.ok) throw await readError(res);
	return parseApiResponse<T>(res);
}

/** POSTs `input` as JSON to a plugin route and returns its data. */
export async function callRoute<T>(
	route: string,
	input: unknown,
	signal?: AbortSignal,
): Promise<T> {
	const res = await apiFetch(`${PLUGIN_BASE}/${route}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(input),
		signal: signal ?? null,
	});
	return unwrap<T>(res);
}

/** GETs one of EmDash's own reads and returns its data. */
async function getJson<T>(url: string): Promise<T> {
	return unwrap<T>(await apiFetch(url));
}

/** What `fetch` rejects with on an abort: the signal's reason, an `AbortError` by default. */
const abortReason = (signal: AbortSignal): unknown =>
	signal.reason ?? new DOMException("The operation was aborted.", "AbortError");

/**
 * Uploads a file to the trusted upload route with `XMLHttpRequest`, for its upload progress
 * (Fact V6). A network error rejects with a `TypeError`, as `fetch` does; an abort with the
 * signal's reason.
 */
export function uploadFile(
	file: File,
	opts: UploadOptions = {},
): Promise<{ uploadId: string; bytes: number }> {
	return sendUpload(`${UPLOAD_URL}?filename=${encodeURIComponent(file.name)}`, file, opts);
}

/** An upload's progress callback and abort signal. */
interface UploadOptions {
	onProgress?: (sent: number, total: number) => void;
	signal?: AbortSignal;
}

/**
 * Uploads a provider form's file field's file (connectors.md §2.8) to the same route, in its
 * file field's mode (`accept`): the route checks the name against `accept`, stages the file with
 * its record, and answers the value the source's config stores.
 */
export function uploadFieldFile(
	file: File,
	accept: readonly string[],
	opts: UploadOptions = {},
): Promise<ProviderFileValue> {
	const query = `filename=${encodeURIComponent(file.name)}&accept=${encodeURIComponent(accept.join(","))}`;
	return sendUpload(`${UPLOAD_URL}?${query}`, file, opts);
}

/** POSTs `file` to `url` with `XMLHttpRequest` (see `uploadFile`). */
function sendUpload<T>(url: string, file: File, opts: UploadOptions): Promise<T> {
	const { onProgress, signal } = opts;
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(abortReason(signal));
			return;
		}
		const xhr = new XMLHttpRequest();
		const onAbort = () => xhr.abort();
		signal?.addEventListener("abort", onAbort, { once: true });
		const done = () => signal?.removeEventListener("abort", onAbort);
		xhr.open("POST", url);
		xhr.setRequestHeader("X-EmDash-Request", "1");
		if (onProgress) {
			xhr.upload.onprogress = (e) => onProgress(e.loaded, e.lengthComputable ? e.total : file.size);
		}
		xhr.onload = () => {
			done();
			let res: Response;
			try {
				res = new Response(xhr.responseText, {
					status: xhr.status,
					statusText: xhr.statusText,
				});
			} catch {
				// A status `Response` refuses (outside 200-599, or a null-body status with a body).
				const message = xhr.statusText || `HTTP ${xhr.status}`;
				reject(new ApiError(`HTTP_${xhr.status}`, message, xhr.status));
				return;
			}
			unwrap<T>(res).then(resolve, reject);
		};
		xhr.onerror = () => {
			done();
			reject(new TypeError("The upload failed: network error"));
		};
		xhr.onabort = () => {
			done();
			reject(signal ? abortReason(signal) : new DOMException("Aborted", "AbortError"));
		};
		xhr.send(file);
	});
}

/** The manifest's parts the wizard reads (Fact V1; emdash `EmDashManifest`). */
interface Manifest {
	collections: Record<string, { label: string; hidden?: boolean }>;
	i18n?: { defaultLocale: string; locales: string[] };
	contentLocale?: { defaultLocale: string };
	taxonomies: {
		name: string;
		label: string;
		hierarchical: boolean;
		collections: string[];
		locale: string;
	}[];
}

/**
 * One taxonomy per name (preflight F17): the manifest lists a definition per locale. The label
 * and `hierarchical` come from the default locale's row, else the first; collections are unioned.
 */
function taxonomies(rows: Manifest["taxonomies"], defaultLocale: string): TaxonomyInfo[] {
	const byName = new Map<string, Manifest["taxonomies"]>();
	for (const row of rows) byName.set(row.name, [...(byName.get(row.name) ?? []), row]);
	return [...byName.entries()].map(([name, group]) => {
		const main = group.find((r) => r.locale === defaultLocale) ?? group[0]!;
		const collections = [...new Set(group.flatMap((r) => r.collections))].sort();
		return { name, label: main.label, hierarchical: main.hierarchical, collections };
	});
}

/** The site's collections, locales and taxonomies, from the manifest (plan Ruling 5). */
function toSiteInfo(m: Manifest): SiteInfo {
	const defaultLocale =
		m.i18n?.defaultLocale ?? m.contentLocale?.defaultLocale ?? EMDASH_DEFAULT_LOCALE;
	return {
		collections: Object.entries(m.collections).map(([slug, c]) => ({
			slug,
			label: c.label,
			hidden: c.hidden === true,
		})),
		locales: m.i18n?.locales ?? [defaultLocale],
		defaultLocale,
		taxonomies: taxonomies(m.taxonomies, defaultLocale),
	};
}

type FieldRow = Pick<
	Field,
	| "slug"
	| "label"
	| "type"
	| "required"
	| "defaultValue"
	| "validation"
	| "sortOrder"
	| "translatable"
	| "unsupportedType"
>;

/** A schema API field row as the wizard sees it (preflight F6). */
function toSchemaField(f: FieldRow): SchemaField {
	const options = f.validation?.options;
	const relation = f.validation?.relation;
	const target = f.validation?.targetCollection;
	return {
		slug: f.slug,
		label: f.label,
		type: f.type,
		required: f.required,
		...(Array.isArray(options) ? { options } : {}),
		hasDefault: f.defaultValue !== undefined,
		translatable: f.translatable !== false,
		unsupported: f.unsupportedType !== undefined,
		...(f.type === "reference"
			? {
					reference: {
						// The engine finds no target collection in "" either.
						target: typeof target === "string" && target.length > 0 ? target : null,
						bound: typeof relation === "string" && relation.length > 0,
					},
				}
			: {}),
	};
}

/** A `schema/apply` field: the route's strict schema refuses the template-mode keys. */
export type ApplyField = Omit<FieldRequest, "accepts" | "ignoreCase">;

type ById = { id: string };

/** One of `sources/kinds`: a provider's kind, its label (its form's, else the kind) and its form. */
export interface SourceKindInfo {
	kind: string;
	label: string;
	form: ProviderForm | null;
	/** Wave 5: the kind has a push receiver; the form field that turns push on. */
	/** `unpinned`: the config keys push owns, left out of the source pin (connectors.md §11.6). */
	push?: { toggleField: string; unpinned?: string[] };
}

/** A choice field's picker request: empty maps are left out. */
export interface PickerRequest {
	config: Record<string, unknown>;
	credentials?: Record<string, string>;
	secrets?: Record<string, string>;
}

export const api = {
	sample: (i: { uploadId: string; n?: number; source?: SourceBlock }) =>
		callRoute<CsvSample | ValueSample>("sources/sample", i),
	paste: (i: { format: Exclude<SourceFormat, "xlsx">; text: string }) =>
		callRoute<{ uploadId: string; bytes: number }>("sources/paste", i),
	uploadFile,
	uploadFieldFile,
	credentials: () => callRoute<CredentialInfo[]>("credentials/list", {}),
	/** The built-in kind takes `url` and `credential`; any other `kind` takes `config`. */
	createSource: (
		i:
			| { name: string; url: string; credential?: string }
			| { name: string; kind: string; config: Record<string, unknown> },
	) => callRoute<SavedSource>("sources/create", i),
	/** With Pro, `oauth` says which OAuth 2.0 profiles it signs in with and the redirect URL. */
	sourceKinds: () =>
		callRoute<{ kinds: SourceKindInfo[]; oauth?: OAuthAvailability }>("sources/kinds", {}),
	/**
	 * Asks a choice field's route (an extension's, such as `pro/airtable/bases`) for its items, with
	 * the picker request of connectors.md §2.8. A POST with `X-EmDash-Request: 1`, as every call.
	 */
	pick: (route: string, body: PickerRequest, signal?: AbortSignal) =>
		callRoute<PickerAnswer>(route, body, signal),
	/** With a `source` block, a paged URL source reads every page (Task 32); else page 1. */
	fetchSource: (i: { id: string; force?: boolean; source?: SourceBlock }) =>
		callRoute<FetchOutcome>("sources/fetch", i),
	listSources: (i: { cursor?: string }, signal?: AbortSignal) =>
		callRoute<Page<SourceRow>>("sources/list", i, signal),
	listTemplates: (i: { collection?: string; cursor?: string }, signal?: AbortSignal) =>
		callRoute<Page<TemplateSummary>>("templates/list", i, signal),
	getTemplate: (i: ById) => callRoute<SavedTemplate>("templates/get", i),
	/** With what the wizard records beside the template (connectors.md §2.18.5, D43). */
	createTemplate: (i: {
		name: string;
		template: unknown;
		wizardFilter?: true;
		publishWarningDismissed?: true;
	}) => callRoute<SavedResult>("templates/create", i),
	/** The wizard sends `template`; the Templates tab renames and describes (`null` clears). */
	updateTemplate: (i: {
		id: string;
		revision: number;
		name?: string;
		description?: string | null;
		template?: unknown;
		wizardFilter?: true;
	}) => callRoute<SavedResult>("templates/update", i),
	/** The WordPress publish warning, dismissed for one template (connectors.md §2.18.5, D43). */
	dismissPublishWarning: (i: ById) =>
		callRoute<{ dismissed: true }>("templates/dismiss-publish-warning", i),
	deleteTemplate: (i: { id: string; revision: number }) =>
		callRoute<{ deleted: true }>("templates/delete", i),
	exportTemplate: (i: ById) =>
		callRoute<{ filename: string; file: TemplateFile }>("templates/export", i),
	/** `remap` answers a `REMAP_REQUIRED` refusal: the same file, sent again with the answers. */
	importTemplate: (i: { file: unknown; name?: string; owner?: string; remap?: Remap }) =>
		callRoute<SavedResult>("templates/import", i),
	/** `config` replaces a provider source's whole config. */
	updateSource: (i: {
		id: string;
		name?: string;
		url?: string;
		credential?: string | null;
		config?: Record<string, unknown>;
	}) => callRoute<SavedSource>("sources/update", i),
	/** Wave 5: a push source's URL and deliveries, Rotate, and "Revoke the old secret now". */
	sourcePush: <A extends "status" | "rotate" | "revoke-previous">(i: { id: string; action: A }) =>
		callRoute<
			A extends "status"
				? PushStatus
				: A extends "rotate"
					? { secret: string; rotatedAt: string }
					: { revoked: true }
		>("sources/push", i),
	deleteSource: (i: ById) => callRoute<{ deleted: true; warnings?: string[] }>("sources/delete", i),
	setCredential: (
		i:
			| { name: string; header: string; value: string }
			| { name: string; kind: "secret"; value: string }
			| ({ name: string } & OAuthCredentialInput),
	) => callRoute<CredentialInfo & { revoke?: RevokeResult }>("credentials/set", i),
	/** Starts a sign-in (connectors.md §10.3): the address to send the whole window to. */
	oauthStart: (i: { credential: string }) =>
		callRoute<{ authorizeUrl: string; state: string; tabSecret: string }>("oauth/start", i),
	/** Completes a sign-in this tab started, with the tab secret kept in `sessionStorage`. */
	oauthComplete: (i: { state: string; tabSecret: string }) =>
		callRoute<{ result: OAuthResult; code?: string; message?: string }>("oauth/complete", i),
	oauthDisconnect: (i: { credential: string }) =>
		callRoute<{ disconnected: true; revoke?: RevokeResult }>("oauth/disconnect", i),
	/** A connected sign-in's grant is revoked first, best-effort (`revoke`, connectors.md §10.5). */
	deleteCredential: (i: { name: string }) =>
		callRoute<{ deleted: true; revoke?: RevokeResult }>("credentials/delete", i),
	listSchedules: (i: { cursor?: string }, signal?: AbortSignal) =>
		callRoute<Page<ScheduleView>>("schedules/list", i, signal),
	createSchedule: (i: CreateScheduleInput) =>
		callRoute<{ schedule: ScheduleView }>("schedules/create", i),
	updateSchedule: (i: UpdateScheduleInput) =>
		callRoute<{ schedule: ScheduleView }>("schedules/update", i),
	deleteSchedule: (i: { id: string; revision: number }) =>
		callRoute<{ deleted: true }>("schedules/delete", i),
	runSchedule: (i: { id: string; force?: boolean }) =>
		callRoute<{ queued: true; schedule: ScheduleView }>("schedules/run", i),
	/**
	 * Task 33: a new token for the schedule's push trigger, replacing any other (answered once);
	 * with `revoke`, no trigger.
	 */
	triggerToken: (i: { id: string; revoke?: true }) =>
		callRoute<{ token: string; url?: string } | { revoked: true }>("schedules/trigger-token", i),
	fence: () => callRoute<{ fence: Fence }>("schedules/fence", {}),
	/**
	 * Never sends `ai`: the route then uses the configured provider, if any, and warns of nothing
	 * when the setting is "none" (spec "Suggestions"). The body is built field by field. `hints`: a
	 * saved source's provider form's `suggest` (connectors.md §2.8).
	 */
	suggest: (i: {
		collection: string;
		locale: string;
		uploadId: string;
		source?: SourceBlock;
		hints?: ProviderSuggest | undefined;
	}) =>
		callRoute<SuggestReply>("templates/suggest", {
			collection: i.collection,
			locale: i.locale,
			uploadId: i.uploadId,
			...(i.source === undefined ? {} : { source: i.source }),
			...(i.hints === undefined ? {} : { hints: i.hints }),
		}),
	/**
	 * The extension's presets (Wave 1 §2.5); `404 NO_PRESETS` without one. With `sourceKind`, those
	 * offered for it (Wave 6 §3.1).
	 */
	presets: (sourceKind?: string) =>
		callRoute<{ presets: { id: string; label: string; description: string }[] }>(
			"presets/list",
			sourceKind === undefined ? {} : { sourceKind },
		),
	/** The variant and source block; with a collection and locale also the template. */
	applyPreset: (i: { presetId: string; uploadId: string; collection?: string; locale?: string }) =>
		callRoute<ApplyPresetReply>("presets/apply", i),
	applySchema: (i: { collection: string; fields: ApplyField[]; dryRun: boolean }) =>
		callRoute<ApplyResult>("schema/apply", i),
	createJob: (i: CreateJobInput | RerunJobInput | ImportDryRunInput) =>
		callRoute<Job>("jobs/create", i),
	next: (i: ById) => callRoute<Job>("jobs/next", i),
	getJob: (i: ById) => callRoute<Job>("jobs/get", i),
	pause: (i: ById) => callRoute<Job>("jobs/pause", i),
	resume: (i: ById) => callRoute<Job>("jobs/resume", i),
	cancel: (i: ById) => callRoute<Job>("jobs/cancel", i),
	retry: (i: ById) => callRoute<Job>("jobs/retry", i),
	records: (i: {
		id: string;
		status?: RecordStatus;
		facet?: "change" | "warning";
		cursor?: string;
	}) => callRoute<Page<RecordRow>>("jobs/records", i),
	/** One page of the Jobs table: real imports, or the dry runs (`jobs/summaries`, never `jobs/list`). */
	jobSummaries: (
		i: { dryRun: boolean; status?: JobStatus; cursor?: string },
		signal?: AbortSignal,
	) => callRoute<JobSummariesPage>("jobs/summaries", i, signal),
	/** One bounded step of clearing the dry runs; the caller repeats it while `more`. */
	clearDryRuns: (i: { cursor?: string }) =>
		callRoute<ClearDryRunsReply>(
			"jobs/clear-dry-runs",
			i.cursor === undefined ? {} : { cursor: i.cursor },
		),
	rollback: (i: { id: string; dryRun: boolean }) => callRoute<Job>("jobs/rollback", i),
	/**
	 * Task 35: the latest import of each of 1-100 entries of one collection and locale, by entry
	 * ID; an entry the importer never wrote is absent.
	 */
	entriesInfo: (i: { collection: string; locale: string; ids: string[] }) =>
		callRoute<Record<string, EntryInfo>>("entries/info", i),
	/** `GET /_emdash/api/manifest` (any signed-in user), mapped (plan Ruling 5). */
	site: async (): Promise<SiteInfo> => toSiteInfo(await getJson<Manifest>(MANIFEST_URL)),
	/**
	 * A collection's fields from the schema API (`schema:read`), in `sortOrder`, without
	 * `flux_source_id`.
	 */
	collection: async (slug: string): Promise<SchemaField[]> => {
		const url = `${SCHEMA_URL}/${encodeURIComponent(slug)}?includeFields=true`;
		const { item } = await getJson<{ item: { fields: FieldRow[] } }>(url);
		return item.fields
			.filter((f) => f.slug !== SOURCE_ID_FIELD)
			.sort((a, b) => a.sortOrder - b.sortOrder)
			.map(toSchemaField);
	},
};

/** The file name in a `content-disposition` header, if it names one. */
function dispositionName(header: string | null): string | null {
	const match = header === null ? null : /filename="([^"]+)"|filename=([^;\s]+)/i.exec(header);
	return match?.[1] ?? match?.[2] ?? null;
}

/**
 * Downloads a job's log CSV (plan Ruling 4). The route needs the CSRF header on its GET (Fact
 * D2), so a plain link cannot fetch it: it is read through `apiFetch` and saved from a `Blob`.
 */
export async function downloadLog(id: string, status?: "failed"): Promise<void> {
	const query = new URLSearchParams({ id, ...(status === undefined ? {} : { status }) });
	const res = await apiFetch(`${PLUGIN_BASE}/jobs/log.csv?${query}`);
	if (!res.ok) throw await readError(res);
	const name = dispositionName(res.headers.get("content-disposition")) ?? `fluximporter-${id}.csv`;
	saveBlob(await res.blob(), name);
}

/** Saves `blob` as a download named `name`, through a temporary link. */
function saveBlob(blob: Blob, name: string): void {
	const url = URL.createObjectURL(blob);
	try {
		const anchor = document.createElement("a");
		anchor.href = url;
		anchor.download = name;
		document.body.append(anchor);
		anchor.click();
		anchor.remove();
	} finally {
		// After the click has been handled: some browsers lose a download revoked at once.
		setTimeout(() => URL.revokeObjectURL(url), 0);
	}
}

/** Saves `value` as pretty JSON under `filename` (plan Ruling 17), as `downloadLog` saves a log. */
export function saveJson(value: unknown, filename: string): void {
	saveBlob(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }), filename);
}
