import type { PluginContext, StorageCollection } from "emdash";
import {
	deleteFileUpload,
	fileUploadsOf,
	fileValueOf,
	matchesRecord,
	openFileValue,
	UNSAVED_FILE_MS,
} from "../emdash/file-uploads.js";
import { kvCollection } from "../emdash/storage.js";
import { EmDashUploads, type UploadStorage } from "../emdash/uploads.js";
import { type KvCollection, SourceMissingError } from "../engine/ports.js";
import type { RefreshCall } from "../engine/refresh.js";
import { sourceSchema } from "../engine/template.js";
import type { Job } from "../engine/types.js";
import {
	type DownloadResult,
	downloadSource,
	type FetchLimits,
	fetchWarningsOf,
	type LastFetch,
	stageWithinLimits,
} from "../sources/fetcher.js";
import {
	checkHost,
	extensionFetch,
	type NetOptions,
	parseSourceUrl,
	UrlSourceError,
	type UrlSourceErrorCode,
} from "../sources/net.js";
import { type PagedSource, pagedKey } from "../sources/paging.js";
import {
	extensionKv,
	isUrlKind,
	nameAccepted,
	type OAuthProtocol,
	type ProviderContext,
	type ProviderFetchInput,
	type RefreshInput,
	type SourceProvider,
	type SourceProviders,
	type TokenSource,
} from "../sources/provider.js";
import type { SourceFormat } from "../sources/reader.js";
import { isSourceMissing } from "./agent.js";
import {
	CREDENTIAL_NAME,
	type CredentialSettings,
	getCredential,
	isOAuthCredential,
	type OAuthCredential,
	type StoredCredential,
} from "./credentials.js";
import { createTokenSource, openTokenSource, proRequired, type TokenDeps } from "./oauth/tokens.js";
import { PAGE_SIZE, type Page, page, ServiceError, uploadInUse } from "./service.js";

export interface SourceRow {
	id: string;
	/** 1-100 characters, unique. */
	name: string;
	/**
	 * A source provider's kind (`SourceProvider.kind`). Absent on a URL source, the built-in kind
	 * `"url"`: rows saved before providers have none, and new URL sources still omit it.
	 */
	kind?: string;
	/**
	 * A URL source's URL: http(s), no userinfo, at most 2,048 characters, stored as `URL.href`.
	 * Absent on a provider's source.
	 */
	url?: string;
	/**
	 * A URL source's credential name. A provider's source names its own in `config.credentials`
	 * (secret name to credential name).
	 */
	credential?: string;
	/** A provider's source only: its config, as the provider's `parseConfig` returned it. */
	config?: Record<string, unknown>;
	/**
	 * The config keys a fetch pinned (`SourceProvider` pins) and no user has edited since; a
	 * schedule's source pin leaves them out. Absent when none.
	 */
	pinnedKeys?: string[];
	lastFetch?: LastFetch;
	/** `status`: the HTTP status the server answered, for `HTTP_ERROR` (absent on older rows). */
	lastError?: {
		at: string;
		code: string;
		message: string;
		status?: number;
		/** The error the server named in its reply body, for `HTTP_ERROR`. */
		remote?: { code: string; message: string };
	};
	/** The content of the last job created (not a dry run) from a fetch of this source. */
	lastImport?: LastImport;
	/**
	 * The format the last real import from this source read its file in (its template's
	 * `source.format`), which the wizard proposes when the source is used again. Kept when
	 * `lastImport` is cleared; absent until a real import from 0.11.0 on.
	 */
	format?: SourceFormat;
	createdAt: string;
	updatedAt: string;
}

/**
 * The template a URL-source job ran (spec Ruling 29): a saved template's ID and revision, or the
 * fingerprint of an inline one.
 */
export type ImportTemplate = { id: string; revision: number } | { fingerprint: string };

export interface LastImport {
	sha256: string;
	uploadId: string;
	jobId: string;
	at: string;
	/** M6a: absent on rows saved before M6a, and when the job's template did not parse. */
	template?: ImportTemplate;
}

/**
 * Whether `a` and `b` are the same template: both saved with the same ID and revision, or both
 * inline with the same fingerprint. An absent template (`undefined` or `null`) never matches,
 * nor does a stored value that is not an object (a malformed row must not fail the request).
 */
export function sameTemplate(a: ImportTemplate | undefined, b: ImportTemplate | null): boolean {
	if (!a || !b || typeof a !== "object") return false;
	if ("fingerprint" in a || "fingerprint" in b) {
		return "fingerprint" in a && "fingerprint" in b && a.fingerprint === b.fingerprint;
	}
	return a.id === b.id && a.revision === b.revision;
}

export interface SourceDeps {
	sources: KvCollection<SourceRow>;
	jobs: KvCollection<Job>;
	settings: CredentialSettings;
	storage: UploadStorage;
	net: NetOptions;
	limits: FetchLimits;
	workers: boolean;
	now: () => number;
	newId: () => string;
	/** The source providers `createPlugin` was given, by kind; none when absent. */
	providers?: SourceProviders;
	/** What each provider's `ProviderContext` is built from (`providerContext`). */
	context: ProviderContextSource;
}

/** The plugin context a provider's `ProviderContext` narrows. */
export interface ProviderContextSource {
	kv: PluginContext["kv"];
	/** The plugin's settings: the declared ones for the provider, the credentials for the core. */
	settings: Pick<PluginContext["settings"], "get"> & CredentialSettings;
	/** Read at each fetch. */
	readonly siteUrl: string;
	/** The settings `extensions.admin.settings` declares: the only ones a provider may read. */
	settingKeys: ReadonlySet<string>;
	/**
	 * Where file fields' uploads are staged, for the picker reader (`ProviderContext.readFile`).
	 * Required, so a context built without it fails the typecheck rather than every read.
	 */
	storage: UploadStorage;
	/** The extension's OAuth protocol; without it a token source refuses `PRO_REQUIRED`. */
	oauth?: OAuthProtocol | undefined;
}

/** A URL source takes `url` and `credential`; a provider's source (`kind`) takes `config`. */
export interface CreateSourceInput {
	name: string;
	url?: string | undefined;
	credential?: string | undefined;
	kind?: string | undefined;
	config?: Record<string, unknown> | undefined;
}

export interface UpdateSourceInput {
	id: string;
	name?: string | undefined;
	url?: string | undefined;
	/** `null` removes the credential. */
	credential?: string | null | undefined;
	/** A provider's source only: the new config, parsed by its provider. */
	config?: Record<string, unknown> | undefined;
}

export interface FetchOutcome {
	changed: boolean;
	uploadId: string;
	bytes: number;
	sha256: string;
	/**
	 * The page requests a URL source's fetch made: 1 without the template's `source.paging`, so a
	 * fetch without a template (`sources/fetch`, a sample) reads page 1 only. Absent for a source
	 * provider's fetch.
	 */
	pagesRead?: number;
	/**
	 * A URL source's response's media type (`LastFetch.contentType`), when the server sent one.
	 * The wizard reads the format from it when the URL's path has no extension.
	 */
	contentType?: string;
	/** A source provider's fetch warnings (`LastFetch.warnings`, connectors.md D49), when any. */
	warnings?: string[];
}

export interface SkippedJob {
	skipped: "unchanged";
	sourceId: string;
	uploadId: string;
}

const PAGE = 100;
const CAS_ATTEMPTS = 5;

/**
 * The status each fetch failure answers. An upstream failure is 503, never 502 or 504 (Ruling 28,
 * as connectors.md says of Relay): Cloudflare in front of the site replaces an origin's 502, 504
 * and 520 with its own page, dropping the body whose `code` the admin reads.
 */
const STATUS: Record<UrlSourceErrorCode, number> = {
	URL_BLOCKED: 400,
	FETCH_FAILED: 503,
	HTTP_ERROR: 503,
	TOO_MANY_REDIRECTS: 503,
	TOO_LARGE: 413,
	LENGTH_REQUIRED: 503,
	// Task 32: more pages than `maxPages` is a source that grew too big, as TOO_LARGE is; a next
	// URL on another origin is refused before it is requested, as URL_BLOCKED is.
	TOO_MANY_PAGES: 413,
	PAGING_OTHER_HOST: 400,
	// Ruling 33: a page that can't be read as the template says, as an unpaged source's is.
	INVALID_SOURCE: 400,
	// Wave 5: the server refused a fresh OAuth token too; the admin reconnects.
	AUTH_FAILED: 400,
};

/** The `sources` storage collection declared in the plugin definition. */
export function sourcesCollection(
	storage: Record<string, StorageCollection | undefined>,
): KvCollection<SourceRow> {
	if (!storage.sources) throw new Error("fluximporter: the sources storage collection is missing");
	return kvCollection<SourceRow>(storage.sources);
}

function toServiceError(e: unknown): unknown {
	return e instanceof UrlSourceError ? new ServiceError(e.code, e.message, STATUS[e.code]) : e;
}

/**
 * A `ProviderError` from any copy of the core, matched by name and a string `code` (as
 * `toRouteError` matches `InvalidCursorError`): a provider package may bundle its own copy.
 */
export function providerErrorOf(e: unknown): { code: string; httpStatus?: number } | null {
	if (!(e instanceof Error) || e.name !== "ProviderError") return null;
	const { code, httpStatus } = e as { code?: unknown; httpStatus?: unknown };
	if (typeof code !== "string") return null;
	const valid =
		Number.isInteger(httpStatus) && Number(httpStatus) >= 400 && Number(httpStatus) <= 599;
	return valid ? { code, httpStatus: Number(httpStatus) } : { code };
}

/**
 * What a provider threw, as the core answers it: a `ProviderError` keeps its code and message
 * (`status` when it gives none), a staging error its own code, and anything else is
 * `PROVIDER_FAILED` with `failed` as its message: an arbitrary error's text could quote a secret.
 */
function fromProvider(e: unknown, status: number, failed: string): ServiceError {
	if (e instanceof ServiceError) return e;
	if (e instanceof UrlSourceError) return new ServiceError(e.code, e.message, STATUS[e.code]);
	const provider = providerErrorOf(e);
	if (provider) {
		return new ServiceError(provider.code, (e as Error).message, provider.httpStatus ?? status);
	}
	return new ServiceError("PROVIDER_FAILED", failed, status);
}

const invalid = (message: string) => new ServiceError("VALIDATION_ERROR", message, 400);

/** The provider of a source's kind; `PROVIDER_MISSING` when none was registered. */
function providerOf(deps: Pick<SourceDeps, "providers">, kind: string): SourceProvider {
	const provider = deps.providers?.get(kind);
	if (!provider) {
		throw new ServiceError(
			"PROVIDER_MISSING",
			`No source provider is registered for kind "${kind}"`,
			409,
		);
	}
	return provider;
}

/**
 * The provider's `parseConfig`. Whatever it throws is a 400 by default, a plain error included
 * (`PROVIDER_FAILED`): the config is the caller's input.
 */
function parsedConfig(provider: SourceProvider, config: unknown): Record<string, unknown> {
	try {
		return provider.parseConfig(config);
	} catch (e) {
		throw fromProvider(e, 400, "The source provider could not read the config");
	}
}

/** A secret's name in `config.credentials`, such as `password` or `privateKey`. */
const SECRET_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

const badConfig = (message: string) => new ServiceError("BAD_CONFIG", message, 400);

/**
 * The stored credentials a provider's config names: `config.credentials` maps each secret's name
 * to a credential's name. `BAD_CONFIG` when it is not such a map.
 */
function namedCredentials(config: Record<string, unknown> | undefined): [string, string][] {
	const map = config?.credentials;
	if (map === undefined) return [];
	if (typeof map !== "object" || map === null || Array.isArray(map)) {
		throw badConfig("credentials must map secret names to credential names");
	}
	const entries = Object.entries(map);
	for (const [secret, name] of entries) {
		if (!SECRET_NAME.test(secret) || typeof name !== "string" || !CREDENTIAL_NAME.test(name)) {
			throw badConfig(
				"credentials must map secret names (a letter, then letters, digits, _ or -) to credential names",
			);
		}
	}
	return entries as [string, string][];
}

/**
 * Every credential the config names exists, and fits where it is named (connectors.md §2.8): a
 * provider's `credential` field takes only a credential of its kinds and, when it sets one, its
 * profile; any other entry takes no OAuth credential. `BAD_CONFIG` otherwise.
 */
async function assertConfigCredentials(
	deps: SourceDeps,
	config: Record<string, unknown>,
	provider: SourceProvider,
): Promise<void> {
	const fields = new Map(
		(provider.form?.fields ?? []).filter((f) => f.type === "credential").map((f) => [f.name, f]),
	);
	for (const [secret, name] of namedCredentials(config)) {
		const stored = await getCredential(deps.settings, name);
		if (!stored) throw badConfig(`Credential "${name}" not found`);
		const field = fields.get(secret);
		if (field) {
			const kinds: readonly string[] = field.kinds ?? [];
			const fits =
				isOAuthCredential(stored) &&
				kinds.includes(stored.kind) &&
				(field.profile === undefined || stored.profile === field.profile);
			if (!fits) {
				throw badConfig(
					`Credential "${name}" isn't ${field.profile === undefined ? "an" : `a ${field.profile}`} OAuth 2.0 credential of the kind ${field.label} takes`,
				);
			}
		} else if (isOAuthCredential(stored)) {
			throw badConfig(
				`Credential "${name}" is an OAuth 2.0 credential, which only a sign-in field can use`,
			);
		}
	}
}

/** What a file field's upload that can't be read answers (connectors.md §2.8 and §4.2). */
const uploadAgain = () => badConfig("Upload the file again");

/**
 * Opens a file field's upload (`openFileValue`); `BAD_CONFIG` ("Upload the file again") for a
 * value that names no file field's upload as its staged record has it, or a file that is gone.
 */
export async function openFileField(
	storage: UploadStorage,
	value: unknown,
): Promise<ReadableStream<Uint8Array>> {
	const stream = await openFileValue(storage, value);
	if (stream === null) throw uploadAgain();
	return stream;
}

/**
 * Checks each file field's value in a parsed config (connectors.md §2.8) and writes it back as
 * exactly `{ uploadId, name, bytes, sha256 }`. A field with no value is left alone: the provider's
 * own check decides whether it needs one. A value must name an upload staged through a file field,
 * as its staged record has it, with a name ending in one of the field's `accept`; `BAD_CONFIG`
 * otherwise.
 */
async function checkedFileFields(
	deps: SourceDeps,
	provider: SourceProvider,
	config: Record<string, unknown>,
	stored?: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
	// A file the source already names is kept whatever its age; a new one must be staged within
	// the last UNSAVED_FILE_MS, before the retention's sweep may delete it.
	const kept = new Set(fileUploadsOf(stored));
	const stagedSince = deps.now() - UNSAVED_FILE_MS;
	let checked = config;
	for (const field of provider.form?.fields ?? []) {
		if (field.type !== "file") continue;
		const value = config[field.name];
		if (value === undefined || value === null) continue;
		const label = JSON.stringify(field.label);
		const file = fileValueOf(value);
		const fresh = file !== null && kept.has(file.uploadId) ? {} : { stagedSince };
		if (!file || !(await matchesRecord(deps.storage, file, { withName: true, ...fresh }))) {
			throw badConfig(`The file for ${label} isn't one uploaded here; upload the file again`);
		}
		const accept = field.accept ?? [];
		if (!nameAccepted(file.name, accept)) {
			throw badConfig(`The file for ${label} must end in ${accept.join(", ")}`);
		}
		checked = { ...checked, [field.name]: file };
	}
	return checked;
}

/** Whether a source other than `self` names the upload in a file field. */
async function fileNamedElsewhere(
	deps: SourceDeps,
	uploadId: string,
	self: string,
): Promise<boolean> {
	let cursor: string | undefined;
	do {
		const result = await deps.sources.query({ limit: PAGE, ...(cursor ? { cursor } : {}) });
		for (const { id, data } of result.items) {
			if (id !== self && fileUploadsOf(data.config).includes(uploadId)) return true;
		}
		cursor = result.hasMore ? result.cursor : undefined;
	} while (cursor);
	return false;
}

/**
 * Deletes the file fields' uploads `before` named that `after` doesn't, with their records,
 * unless another source names them (connectors.md §2.8: replaced, or the source deleted). Best
 * effort: a file left behind is the retention's to purge once no source names it.
 */
async function deleteDroppedFiles(
	deps: SourceDeps,
	self: string,
	before: Readonly<Record<string, unknown>> | undefined,
	after: Readonly<Record<string, unknown>> | undefined,
): Promise<void> {
	const kept = new Set(fileUploadsOf(after));
	for (const uploadId of new Set(fileUploadsOf(before))) {
		if (kept.has(uploadId)) continue;
		try {
			if (!(await fileNamedElsewhere(deps, uploadId, self))) {
				await deleteFileUpload(deps.storage, uploadId);
			}
		} catch {
			// Left for the retention.
		}
	}
}

/** Whether two rows fetch the same thing: same URL, credential and config. */
function sameSetup(a: SourceRow, b: SourceRow): boolean {
	return (
		a.url === b.url &&
		a.credential === b.credential &&
		JSON.stringify(a.config) === JSON.stringify(b.config)
	);
}

/** Normalises and checks a URL without DNS; the fetch checks the addresses. */
function checkedUrl(text: string, allowPrivateNetwork: boolean): string {
	try {
		const url = parseSourceUrl(text);
		checkHost(url, allowPrivateNetwork);
		return url.href;
	} catch (e) {
		throw toServiceError(e);
	}
}

async function assertNameFree(deps: SourceDeps, name: string, self?: string): Promise<void> {
	const found = await deps.sources.query({ where: { name }, limit: 2 });
	if (found.items.some((item) => item.id !== self)) {
		throw new ServiceError("CONFLICT", `A source named "${name}" already exists`, 409);
	}
}

const SECRET_NOT_HEADER = (name: string) =>
	`Credential "${name}" is a secret, which a URL source cannot send; use a header credential`;
const SHOPIFY_NOT_URL = (name: string) =>
	`Credential "${name}" is a Shopify sign-in; use the shopify source for a Shopify store`;

/**
 * A URL source's credential exists and is a header credential or an OAuth one it can send as a
 * Bearer token (connectors.md §10.1: any but the `shopify` profile).
 */
async function assertCredential(deps: SourceDeps, name: string): Promise<void> {
	const credential = await getCredential(deps.settings, name);
	if (!credential) throw new ServiceError("NOT_FOUND", `Credential "${name}" not found`, 404);
	if (credential.kind === "secret") throw invalid(SECRET_NOT_HEADER(name));
	if (isOAuthCredential(credential) && credential.profile === "shopify") {
		throw invalid(SHOPIFY_NOT_URL(name));
	}
}

const iso = (ms: number) => new Date(ms).toISOString();

export async function getSource(deps: Pick<SourceDeps, "sources">, id: string): Promise<SourceRow> {
	const row = await deps.sources.get(id);
	if (!row) throw new ServiceError("NOT_FOUND", `Source ${id} not found`, 404);
	return row;
}

export async function listSources(
	deps: Pick<SourceDeps, "sources">,
	cursor?: string,
): Promise<Page<SourceRow>> {
	return page(
		await deps.sources.query({
			orderBy: { createdAt: "desc" },
			limit: PAGE_SIZE,
			...(cursor ? { cursor } : {}),
		}),
	);
}

export async function createSource(deps: SourceDeps, input: CreateSourceInput): Promise<SourceRow> {
	if (!isUrlKind(input.kind)) return createProviderSource(deps, input, input.kind as string);
	if (input.config !== undefined) throw invalid("A URL source takes no config");
	if (input.url === undefined) throw invalid("A URL source needs a url");
	const url = checkedUrl(input.url, deps.net.allowPrivateNetwork);
	await assertNameFree(deps, input.name);
	if (input.credential !== undefined) await assertCredential(deps, input.credential);
	const at = iso(deps.now());
	const row: SourceRow = {
		id: deps.newId(),
		name: input.name,
		url,
		...(input.credential === undefined ? {} : { credential: input.credential }),
		createdAt: at,
		updatedAt: at,
	};
	await deps.sources.put(row.id, row);
	return row;
}

async function createProviderSource(
	deps: SourceDeps,
	input: CreateSourceInput,
	kind: string,
): Promise<SourceRow> {
	const provider = providerOf(deps, kind);
	if (input.url !== undefined || input.credential !== undefined) {
		throw invalid(`A source of kind "${kind}" takes config, not url or credential`);
	}
	const config = await checkedFileFields(
		deps,
		provider,
		parsedConfig(provider, input.config ?? {}),
	);
	await assertNameFree(deps, input.name);
	await assertConfigCredentials(deps, config, provider);
	const at = iso(deps.now());
	const row: SourceRow = {
		id: deps.newId(),
		name: input.name,
		kind,
		config,
		createdAt: at,
		updatedAt: at,
	};
	await deps.sources.put(row.id, row);
	return row;
}

/**
 * Changing the URL or the credential (a provider's source: its config) clears `lastFetch`,
 * `lastError` and `lastImport`: the next fetch is full and its content counts as new.
 */
export async function updateSource(deps: SourceDeps, input: UpdateSourceInput): Promise<SourceRow> {
	const first = await deps.sources.getVersioned(input.id);
	if (!first) throw new ServiceError("NOT_FOUND", `Source ${input.id} not found`, 404);
	const { kind } = first.value;
	let config: Record<string, unknown> | undefined;
	let provider: SourceProvider | undefined;
	if (isUrlKind(kind)) {
		if (input.config !== undefined) throw invalid("A URL source takes no config");
	} else {
		provider = providerOf(deps, kind as string);
		if (input.url !== undefined || input.credential !== undefined) {
			throw invalid(`A source of kind "${kind}" takes config, not url or credential`);
		}
		if (input.config !== undefined) config = parsedConfig(provider, input.config);
	}
	if (input.name !== undefined && input.name !== first.value.name) {
		await assertNameFree(deps, input.name, input.id);
	}
	const url =
		input.url === undefined ? undefined : checkedUrl(input.url, deps.net.allowPrivateNetwork);
	if (typeof input.credential === "string" && input.credential !== first.value.credential) {
		await assertCredential(deps, input.credential);
	}
	if (config !== undefined && provider !== undefined) {
		config = await checkedFileFields(deps, provider, config, first.value.config);
	}
	if (config !== undefined && provider) await assertConfigCredentials(deps, config, provider);
	// Each attempt rebuilds the row from the newest one, so a fetch or rename that landed meanwhile
	// is kept, and a row deleted meanwhile stays deleted.
	let current: Versioned = first;
	for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt++) {
		const row = current.value;
		const {
			credential: _credential,
			lastFetch,
			lastError,
			lastImport,
			pinnedKeys: _pinned,
			...base
		} = row;
		const nextUrl = url ?? row.url;
		const credential = input.credential === undefined ? row.credential : input.credential;
		const nextConfig = config ?? row.config;
		// A pinned key stays pinned while the user's config keeps its value.
		const pinnedKeys = (row.pinnedKeys ?? []).filter(
			(key) =>
				nextConfig !== undefined &&
				Object.hasOwn(nextConfig, key) &&
				JSON.stringify(nextConfig[key]) === JSON.stringify(row.config?.[key]),
		);
		const reconfigured =
			nextUrl !== row.url ||
			(credential ?? undefined) !== row.credential ||
			JSON.stringify(nextConfig) !== JSON.stringify(row.config);
		const next: SourceRow = {
			...base,
			name: input.name ?? row.name,
			...(nextUrl === undefined ? {} : { url: nextUrl }),
			...(nextConfig === undefined ? {} : { config: nextConfig }),
			...(pinnedKeys.length === 0 ? {} : { pinnedKeys }),
			...(credential === null || credential === undefined ? {} : { credential }),
			...(reconfigured || !lastFetch ? {} : { lastFetch }),
			...(reconfigured || !lastError ? {} : { lastError }),
			...(reconfigured || !lastImport ? {} : { lastImport }),
			updatedAt: iso(deps.now()),
		};
		const result = await deps.sources.compareAndSet(row.id, current.revision, next);
		if (result.applied) {
			await deleteDroppedFiles(deps, row.id, row.config, next.config);
			return next;
		}
		const again = await deps.sources.getVersioned(row.id);
		if (!again) throw new ServiceError("NOT_FOUND", `Source ${input.id} not found`, 404);
		current = again;
	}
	throw new ServiceError("CONFLICT", "The source kept changing; try again", 409);
}

/** Deletes the staged file unless a job may still read it. */
async function deleteUploadIfUnused(deps: SourceDeps, uploadId: string): Promise<void> {
	if (await uploadInUse(deps.jobs, uploadId)) return;
	await new EmDashUploads(deps.storage).delete(uploadId);
}

/**
 * Deletes the source and its latest staged file, unless a job still reads that file. The file is
 * the one named by the newest row read just before the delete; a fetch that lands in between
 * leaves a file no source names, which retention purges. Its file fields' uploads go too, unless
 * another source names them.
 */
export async function deleteSource(deps: SourceDeps, id: string): Promise<{ deleted: true }> {
	const read = await deps.sources.getVersioned(id);
	if (!read) throw new ServiceError("NOT_FOUND", `Source ${id} not found`, 404);
	if (!(await deps.sources.delete(id))) {
		throw new ServiceError("NOT_FOUND", `Source ${id} not found`, 404);
	}
	if (read.value.lastFetch) await deleteUploadIfUnused(deps, read.value.lastFetch.uploadId);
	await deleteDroppedFiles(deps, id, read.value.config, undefined);
	return { deleted: true };
}

/**
 * Each source's latest staged file and its file fields' uploads (connectors.md §2.8): kept while
 * the source exists and names them.
 */
export async function latestSourceUploads(sources: KvCollection<SourceRow>): Promise<Set<string>> {
	const latest = new Set<string>();
	let cursor: string | undefined;
	do {
		const result = await sources.query({ limit: PAGE, ...(cursor ? { cursor } : {}) });
		for (const { data } of result.items) {
			if (data.lastFetch) latest.add(data.lastFetch.uploadId);
			for (const uploadId of fileUploadsOf(data.config)) latest.add(uploadId);
		}
		cursor = result.hasMore ? result.cursor : undefined;
	} while (cursor);
	return latest;
}

/**
 * Task 34, for the Jobs tab: whether an import's file is still its source's latest staged file,
 * so "Run again on the same file" (`reuseStaged`) reads the very file the job read. An XLSX job
 * is matched by its workbook. Each source is read once per lookup, with its file's existence.
 */
export function stagedFileOf(
	sources: Pick<KvCollection<SourceRow>, "get">,
	uploads: Pick<EmDashUploads, "exists">,
): (job: Job) => Promise<boolean> {
	const latest = new Map<string, Promise<string | null>>();
	const fileOf = async (sourceId: string) => {
		const uploadId = (await sources.get(sourceId))?.lastFetch?.uploadId;
		return uploadId !== undefined && (await uploads.exists(uploadId)) ? uploadId : null;
	};
	return async (job) => {
		const sourceId = job.feedSourceId ?? job.sourceId;
		if (job.kind === "rollback" || sourceId === undefined) return false;
		let file = latest.get(sourceId);
		if (file === undefined) {
			file = fileOf(sourceId);
			latest.set(sourceId, file);
		}
		return (await file) === (job.sourceUploadId ?? job.uploadId);
	};
}

type Versioned = { value: SourceRow; revision: string };

/**
 * Writes a fetch result onto the row read before the fetch. A concurrent fetch only moves the
 * revision, so the write is retried on the newer row; a row that was deleted or given another
 * URL, credential or config meanwhile is left alone (`null`).
 */
async function saveFetchResult(
	deps: SourceDeps,
	read: Versioned,
	change: (row: SourceRow) => SourceRow,
): Promise<SourceRow | null> {
	let current = read;
	for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt++) {
		const result = await deps.sources.compareAndSet(
			read.value.id,
			current.revision,
			change(current.value),
		);
		if (result.applied) return current.value;
		const again = await deps.sources.getVersioned(read.value.id);
		if (!again || !sameSetup(again.value, read.value)) return null;
		current = again;
	}
	throw new ServiceError("CONFLICT", "The source kept changing during the fetch; try again", 409);
}

function withoutError(row: SourceRow): SourceRow {
	const { lastError: _lastError, ...rest } = row;
	return rest;
}

/** The named credential for a fetch; `CREDENTIAL_MISSING` once it is gone. */
async function storedCredential(deps: SourceDeps, name: string): Promise<StoredCredential> {
	const credential = await getCredential(deps.settings, name);
	if (!credential) {
		throw new ServiceError("CREDENTIAL_MISSING", `Credential "${name}" does not exist`, 409);
	}
	return credential;
}

/**
 * The paged fetch a template's source block asks for (Task 32), or undefined: none without
 * `source.paging`, and none for a source block that does not parse (a job then reports it).
 */
export function pagedSourceOf(template: unknown): PagedSource | undefined {
	if (typeof template !== "object" || template === null || !("source" in template)) return;
	const parsed = sourceSchema.safeParse(template.source);
	if (!parsed.success || parsed.data.paging === undefined) return;
	const { format, records, paging } = parsed.data;
	if (format !== "json" && format !== "jsonl") return;
	return { paging, format, ...(records === undefined ? {} : { records }) };
}

/**
 * The format a template reads its file in: its `source.format`, CSV when it has no source block
 * (the template schema's default); undefined when the block does not parse.
 */
export function formatOfTemplate(template: unknown): SourceFormat | undefined {
	if (typeof template !== "object" || template === null) return;
	if (!("source" in template) || template.source === undefined) return "csv";
	const parsed = sourceSchema.safeParse(template.source);
	return parsed.success ? parsed.data.format : undefined;
}

/** Whether a template has a missing-entries phase (`rules.missing`). */
export function hasMissingRule(template: unknown): boolean {
	if (typeof template !== "object" || template === null || !("rules" in template)) return false;
	const { rules } = template;
	return typeof rules === "object" && rules !== null && "missing" in rules && !!rules.missing;
}

/**
 * Refuses a job that would run a missing-entries phase on part of a paged feed (template-format.md
 * §10, Ruling 34 I6): its template pages and has `rules.missing`, the job doesn't skip the phase
 * (`missing: false`), and its upload is a URL source's latest fetch made without that paging, such
 * as `sources/fetch` without `source` (page 1 only). Every entry on the other pages would read as
 * missing. `PARTIAL_FEED` (409); any other upload is left alone.
 */
export async function assertWholeFeed(
	sources: KvCollection<SourceRow>,
	uploadId: string,
	template: unknown,
	missing: false | { maxPercent: number } | undefined,
): Promise<void> {
	if (missing === false || !hasMissingRule(template)) return;
	const paged = pagedSourceOf(template);
	if (paged === undefined) return;
	let cursor: string | undefined;
	do {
		const result = await sources.query({ limit: PAGE, ...(cursor ? { cursor } : {}) });
		for (const { data } of result.items) {
			if (data.lastFetch?.uploadId !== uploadId) continue;
			const partial = partialFeed(data, paged);
			if (partial) throw partial;
		}
		cursor = result.hasMore ? result.cursor : undefined;
	} while (cursor);
}

/**
 * `PARTIAL_FEED` when the source's latest fetch is not the whole feed `paged` reads: a URL
 * source's fetch made without that paging. Null otherwise.
 */
function partialFeed(source: SourceRow, paged: PagedSource, staged = false): ServiceError | null {
	// A connector source never pages, so its fetch has no `paged` to compare (Ruling 35).
	if (!isUrlKind(source.kind)) return null;
	const fetch = source.lastFetch;
	if (fetch === undefined || fetch.paged === pagedKey(paged)) return null;
	const read =
		fetch.paged === undefined
			? `is page 1 of the source "${source.name}" only`
			: `was fetched from the source "${source.name}" with another format, records path or paging than the template's`;
	const lacks = "so rules.missing would treat the entries it lacks as missing";
	// M1: a re-run of the staged file already names its source, and has no preview to run again.
	if (staged) {
		return new ServiceError(
			"PARTIAL_FEED",
			`The staged file ${read}, ${lacks}. Fetch the source again with the template's paging, or run without the missing-entries phase`,
			409,
			{ staged: true },
		);
	}
	return new ServiceError(
		"PARTIAL_FEED",
		`The file ${read}, ${lacks}. Fetch the source with the template's source block, or create the job with sourceId`,
		409,
	);
}

/** A URL source's fetch: `downloadSource` with its credential, every page when `paged`. */
async function fetchUrl(
	deps: SourceDeps,
	source: SourceRow,
	force: boolean,
	paged: PagedSource | undefined,
) {
	const stored =
		source.credential === undefined ? undefined : await storedCredential(deps, source.credential);
	// A secret now behind a URL source's name counts as a missing credential, which pauses a
	// schedule at once (launch.ts PAUSES) instead of retrying.
	if (stored?.kind === "secret") {
		throw new ServiceError(
			"CREDENTIAL_MISSING",
			`Credential "${source.credential}" is a secret, not a header credential`,
			409,
		);
	}
	if (isOAuthCredential(stored) && stored.profile === "shopify") {
		throw new ServiceError("BAD_CONFIG", SHOPIFY_NOT_URL(source.credential as string), 400);
	}
	// Connectors.md §10.5: an OAuth credential is sent as a Bearer token from the core's source;
	// without the protocol it is refused before any request.
	const bearer =
		isOAuthCredential(stored) && source.credential !== undefined
			? tokenSourceOf(deps, source.credential, stored, deps.now() + deps.limits.totalMs)
			: undefined;
	if (bearer && !deps.context.oauth) throw proRequired();
	const credential =
		stored?.kind === "header" ? { header: stored.header, value: stored.value } : undefined;
	return downloadSource(
		{
			storage: deps.storage,
			net: deps.net,
			limits: deps.limits,
			workers: deps.workers,
			now: deps.now,
		},
		{
			url: source.url as string,
			force,
			...(paged ? { paged } : {}),
			...(credential ? { credential } : {}),
			...(bearer ? { bearer } : {}),
			...(source.lastFetch ? { previous: source.lastFetch } : {}),
		},
	);
}

/** A provider's `state`: absent, or a flat object of strings and finite numbers. */
function validState(state: unknown): boolean {
	if (state === undefined) return true;
	if (typeof state !== "object" || state === null || Array.isArray(state)) return false;
	return Object.values(state).every(
		(v) => typeof v === "string" || (typeof v === "number" && Number.isFinite(v)),
	);
}

/** The `LastFetch` fields of a provider's checked result, by name: nothing else is stored. */
function storedFetch(fetch: LastFetch): LastFetch {
	return {
		at: fetch.at,
		status: fetch.status,
		...(fetch.etag === undefined ? {} : { etag: fetch.etag }),
		...(fetch.lastModified === undefined ? {} : { lastModified: fetch.lastModified }),
		sha256: fetch.sha256,
		bytes: fetch.bytes,
		uploadId: fetch.uploadId,
		...(fetch.records === undefined ? {} : { records: fetch.records }),
		...(fetch.state === undefined ? {} : { state: { ...fetch.state } }),
	};
}

/**
 * Checks a provider's result against what this fetch staged: changed, a file it staged with the
 * SHA-256 and size `stage` measured; unchanged, the previous fetch's file, hash and size. Anything
 * else could point the row at another source's file or skip new content as already imported.
 * `state` must be a flat object of strings and numbers.
 */
function checkResult(
	result: unknown,
	staged: ReadonlyMap<string, { sha256: string; bytes: number }>,
	previous: LastFetch | undefined,
): asserts result is DownloadResult {
	const { changed, fetch } = (result ?? {}) as { changed?: unknown; fetch?: Partial<LastFetch> };
	const id = fetch?.uploadId;
	const expected =
		typeof id !== "string"
			? undefined
			: changed === true
				? staged.get(id)
				: changed === false && id === previous?.uploadId
					? previous
					: undefined;
	if (
		!expected ||
		fetch?.sha256 !== expected.sha256 ||
		fetch?.bytes !== expected.bytes ||
		!validState(fetch?.state)
	) {
		throw new ServiceError(
			"PROVIDER_BAD_RESULT",
			"The source provider returned a fetch result that does not match what it staged",
			503,
		);
	}
}

/**
 * A provider's context: the extension's KV namespace (`extensionKv`) and only the settings an
 * extension declared; any other key rejects. Narrow wrappers, so the provider never holds `ctx`.
 * `fetch` is the guarded fetch over the core's own net options (`extensionFetch`), so the site's
 * `allowPrivateNetwork` applies to a provider as to a URL source.
 */
export function providerContext(
	source: ProviderContextSource,
	net: NetOptions,
	opts: TokenSourceOptions = {},
): ProviderContext {
	const { settings, settingKeys, storage } = source;
	const context: ProviderContext = Object.freeze({
		kv: extensionKv(source),
		settings: Object.freeze({
			get: <T>(key: string) =>
				settingKeys.has(key)
					? settings.get<T>(key)
					: Promise.reject(
							new Error(
								`fluximporter: a source provider can read only the settings an extension declares, not "${key}"`,
							),
						),
		}),
		siteUrl: source.siteUrl,
		fetch: extensionFetch(net),
		// The picker reader (connectors.md §2.8).
		readFile: (value: unknown) => openFileField(storage, value),
		// A picker's: it answers 503 while another request refreshes (connectors.md §10.5).
		tokenSource: (credential: string) =>
			openTokenSource(
				tokenDeps(source, net, () => context, { ...opts, wait: false }),
				credential,
			),
	});
	return context;
}

/** A fetch's limits on its token sources, and the credential store when it isn't the context's. */
interface TokenSourceOptions {
	deadline?: number;
	now?: () => number;
	credentials?: CredentialSettings;
	wait?: boolean;
}

/** The core's token-source dependencies over a provider context's parts (connectors.md §10.5). */
function tokenDeps(
	source: ProviderContextSource,
	net: NetOptions,
	context: () => ProviderContext,
	opts: TokenSourceOptions,
): TokenDeps {
	return {
		kv: source.kv,
		settings: opts.credentials ?? source.settings,
		protocol: source.oauth,
		context,
		fetch: extensionFetch(net),
		...(opts.now ? { now: opts.now } : {}),
		...(opts.deadline === undefined ? {} : { deadline: opts.deadline }),
		...(opts.wait === undefined ? {} : { wait: opts.wait }),
	};
}

/**
 * A fetch's token source for the stored OAuth credential `name`, carrying its kind and profile:
 * its writes stop by the fetch's deadline.
 */
function tokenSourceOf(
	deps: SourceDeps,
	name: string,
	credential: Pick<OAuthCredential, "kind" | "profile" | "shop">,
	deadline: number,
): TokenSource {
	const opts = { deadline, now: deps.now, credentials: deps.settings };
	const context = providerContext(deps.context, deps.net, opts);
	return createTokenSource(
		tokenDeps(deps.context, deps.net, () => context, opts),
		name,
		credential,
	);
}

/**
 * A provider's pin (on its result or a thrown error) as the core takes it: an object of strings
 * that does not touch `credentials`. Anything else is ignored.
 */
function pinOf(value: unknown): Record<string, string> | undefined {
	const pin = (value as { pin?: unknown } | null | undefined)?.pin;
	if (typeof pin !== "object" || pin === null || Array.isArray(pin)) return undefined;
	const entries = Object.entries(pin);
	const valid = entries.every(([key, v]) => key !== "credentials" && typeof v === "string");
	return valid && entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/**
 * `row` with `pin` merged into its config: only keys the config lacks, re-parsed by the
 * provider. Unchanged when nothing is new or `parseConfig` refuses the merged config.
 */
function withPin(
	row: SourceRow,
	provider: SourceProvider | undefined,
	pin: Record<string, string> | undefined,
): SourceRow {
	if (!provider || !pin) return row;
	const config = row.config ?? {};
	const added = Object.entries(pin).filter(([key]) => !Object.hasOwn(config, key));
	if (added.length === 0) return row;
	let parsed: Record<string, unknown>;
	try {
		parsed = provider.parseConfig({ ...config, ...Object.fromEntries(added) });
	} catch {
		return row;
	}
	const pinnedKeys = new Set(row.pinnedKeys ?? []);
	for (const [key] of added) if (Object.hasOwn(parsed, key)) pinnedKeys.add(key);
	return {
		...row,
		config: parsed,
		...(pinnedKeys.size === 0 ? {} : { pinnedKeys: [...pinnedKeys].sort() }),
	};
}

/** The pin a provider's thrown error carried, kept with the error it became. */
const thrownPins = new WeakMap<object, Record<string, string>>();

/** A structured clone of `value`, deeply frozen. */
function frozenCopy<T>(value: T): T {
	const copy = structuredClone(value);
	const freeze = (v: unknown): void => {
		if (typeof v !== "object" || v === null || Object.isFrozen(v)) return;
		Object.freeze(v);
		for (const child of Object.values(v)) freeze(child);
	};
	freeze(copy);
	return copy;
}

/**
 * The refresh call of a source's provider (template-format.md section 12.2, Wave 3): its
 * `refreshAttachment` with the source's config (a frozen copy), its secrets and a provider
 * context, as `fetch` gets them. Null for a source that is gone, a URL source, a kind no longer
 * registered or a provider without `refreshAttachment`: the import then falls back to the
 * expired-link message. The secrets are read at the first call, once; a credential that is gone
 * makes every call throw, which the job's refresher (`cachedRefresher`) takes as no link.
 */
export async function attachmentRefreshOf(
	deps: SourceDeps,
	sourceId: string,
): Promise<RefreshCall | null> {
	const row = await deps.sources.get(sourceId);
	if (!row || isUrlKind(row.kind)) return null;
	const provider = deps.providers?.get(row.kind as string);
	const refreshAttachment = provider?.refreshAttachment;
	if (!provider || typeof refreshAttachment !== "function") return null;
	const config = row.config ?? {};
	let base: Promise<Omit<RefreshInput, "refresh">> | undefined;
	const inputs = async (): Promise<Omit<RefreshInput, "refresh">> => {
		const secrets: Record<string, string> = {};
		for (const [secret, name] of namedCredentials(config)) {
			const stored = await storedCredential(deps, name);
			// An OAuth credential has no value; refreshing a link gets no token in Wave 5.
			if (!isOAuthCredential(stored)) secrets[secret] = stored.value;
		}
		return {
			config: frozenCopy(config),
			secrets,
			context: providerContext(deps.context, deps.net),
			now: deps.now,
		};
	};
	return async (refresh) => {
		base ??= inputs();
		return refreshAttachment.call(provider, { ...(await base), refresh });
	};
}

/**
 * A provider's fetch. Its files are staged as a URL source's are (`stageWithinLimits`); every file
 * it staged but the one its result names is deleted, and all of them when it throws or its result
 * does not check out (`checkResult`).
 */
async function fetchFromProvider(
	deps: SourceDeps,
	source: SourceRow,
	force: boolean,
): Promise<DownloadResult & { pin?: Record<string, string> }> {
	const provider = providerOf(deps, source.kind as string);
	const config = source.config ?? {};
	// The provider's own total (`totalMs`, checked when it registered) replaces the core's.
	const limits =
		provider.totalMs === undefined ? deps.limits : { ...deps.limits, totalMs: provider.totalMs };
	const deadline = deps.now() + limits.totalMs;
	const secrets: Record<string, string> = {};
	// Connectors.md §2.5: an entry naming an OAuth credential gets a token source, not a value.
	const tokens: Record<string, TokenSource> = {};
	for (const [secret, name] of namedCredentials(config)) {
		const stored = await storedCredential(deps, name);
		if (isOAuthCredential(stored)) tokens[secret] = tokenSourceOf(deps, name, stored, deadline);
		else secrets[secret] = stored.value;
	}
	if (Object.keys(tokens).length > 0 && !deps.context.oauth) throw proRequired();
	const uploads = new EmDashUploads(deps.storage);
	const previous =
		source.lastFetch && !force && (await uploads.exists(source.lastFetch.uploadId))
			? source.lastFetch
			: undefined;
	const staged = new Map<string, { sha256: string; bytes: number }>();
	let settled = false;
	const stage: ProviderFetchInput["stage"] = async (body, bytes) => {
		if (settled) throw new Error("stage() was called after fetch() settled");
		const stream =
			body instanceof Uint8Array
				? new ReadableStream<Uint8Array>({
						start(controller) {
							controller.enqueue(body);
							controller.close();
						},
					})
				: body;
		const length = body instanceof Uint8Array ? body.byteLength : bytes;
		let upload: Awaited<ReturnType<typeof stageWithinLimits>>;
		try {
			upload = await stageWithinLimits(deps, stream, length);
		} catch (e) {
			// A body refused before it was read is still open.
			await stream.cancel().catch(() => {});
			throw e;
		}
		// Started before fetch settled, finished after: the clean-up below has run, so this
		// stage deletes its own file.
		if (settled) {
			await uploads.delete(upload.uploadId).catch(() => {});
			throw new Error("fetch() settled before stage() finished; the staged file was deleted");
		}
		staged.set(upload.uploadId, { sha256: upload.sha256, bytes: upload.bytes });
		return upload;
	};
	// The previous staged file, read-only through the job reader's port: null without previous
	// (always with force) or once the file is gone.
	const readPrevious: ProviderFetchInput["readPrevious"] = async () => {
		if (!previous) return null;
		try {
			return await uploads.open(previous.uploadId, 0);
		} catch (e) {
			if (e instanceof SourceMissingError) return null;
			throw e;
		}
	};
	// A file field's upload, read-only, as often as the provider asks (connectors.md §4.2): the
	// error comes only when it asks for a field with no upload, or for a file that is gone.
	const readFile: ProviderFetchInput["readFile"] = (field) =>
		openFileField(deps.storage, Object.hasOwn(config, field) ? config[field] : undefined);
	// Frozen copies, so a provider can neither change the stored row nor the core's limits. Made
	// before the provider runs, so a copy that fails is the core's error, not the provider's.
	const input: ProviderFetchInput = {
		config: frozenCopy(config),
		secrets,
		// The core's own record of the previous fetch's warnings isn't the provider's to read.
		...(previous ? { previous: frozenCopy(withoutWarnings(previous)) } : {}),
		force,
		stage,
		limits: frozenCopy(limits),
		now: deps.now,
		context: providerContext(deps.context, deps.net, {
			deadline,
			now: deps.now,
			credentials: deps.settings,
		}),
		readPrevious,
		readFile,
		tokens: Object.freeze(tokens),
	};
	let result: DownloadResult & { pin?: unknown };
	try {
		result = await provider.fetch(input);
		settled = true;
		checkResult(result, staged, previous);
	} catch (e) {
		settled = true;
		for (const uploadId of staged.keys()) await uploads.delete(uploadId).catch(() => {});
		// Ruling 28: an upstream failure is 503, which Cloudflare passes through.
		const error = fromProvider(e, 503, "The source provider failed");
		const pin = pinOf(e);
		if (pin) thrownPins.set(error, pin);
		throw error;
	}
	for (const uploadId of staged.keys()) {
		if (uploadId !== result.fetch.uploadId) await uploads.delete(uploadId).catch(() => {});
	}
	const pin = pinOf(result);
	// connectors.md D49: kept with the fetch, never in its state; they don't decide `changed`.
	const warnings = fetchWarningsOf((result as { warnings?: unknown }).warnings);
	return {
		changed: result.changed,
		fetch: { ...storedFetch(result.fetch), ...(warnings.length > 0 ? { warnings } : {}) },
		...(pin ? { pin } : {}),
	};
}

/** A fetch without the core's record of its warnings. */
function withoutWarnings(fetch: LastFetch): LastFetch {
	const { warnings: _, ...rest } = fetch;
	return rest;
}

/**
 * Fetches a source into a staged upload (a URL source through `downloadSource`, another kind
 * through its provider), saves the result as `lastFetch` or the failure as `lastError`, and
 * deletes the previous staged file when a changed fetch replaced it and no job reads it. `paged`
 * is the template's `source.paging` (a URL source only: a provider's source never pages); without
 * it a URL source's fetch reads page 1, and `pagesRead` says so.
 */
export async function fetchSource(
	deps: SourceDeps,
	id: string,
	force = false,
	paged?: PagedSource,
): Promise<FetchOutcome> {
	const read = await deps.sources.getVersioned(id);
	if (!read) throw new ServiceError("NOT_FOUND", `Source ${id} not found`, 404);
	const source = read.value;
	const provider = isUrlKind(source.kind) ? undefined : deps.providers?.get(source.kind as string);
	let result: DownloadResult & { pin?: Record<string, string> };
	try {
		result = isUrlKind(source.kind)
			? await fetchUrl(deps, source, force, paged)
			: await fetchFromProvider(deps, source, force);
	} catch (e) {
		const error = toServiceError(e);
		if (error instanceof ServiceError) {
			const pin = thrownPins.get(error);
			const status = e instanceof UrlSourceError ? e.httpStatus : undefined;
			const remote = e instanceof UrlSourceError ? e.remote : undefined;
			const lastError = {
				at: iso(deps.now()),
				code: error.code,
				message: error.message,
				...(status === undefined ? {} : { status }),
				...(remote === undefined ? {} : { remote }),
			};
			await saveFetchResult(deps, read, (row) => ({
				...withPin(row, provider, pin),
				lastError,
			})).catch(() => null);
		}
		throw error;
	}

	// A pin goes in the same write as the fetch it came with.
	const replaced = await saveFetchResult(deps, read, (row) => ({
		...withoutError(withPin(row, provider, result.pin)),
		lastFetch: result.fetch,
	}));
	if (!replaced) {
		if (result.changed) await deleteUploadIfUnused(deps, result.fetch.uploadId);
		throw new ServiceError(
			"CONFLICT",
			"The source was deleted or reconfigured during the fetch",
			409,
		);
	}
	const previous = replaced.lastFetch?.uploadId;
	if (result.changed && previous !== undefined && previous !== result.fetch.uploadId) {
		await deleteUploadIfUnused(deps, previous).catch(() => {});
	}
	const { uploadId, bytes, sha256, pages, contentType, warnings } = result.fetch;
	return {
		changed: result.changed,
		uploadId,
		bytes,
		sha256,
		...(pages === undefined ? {} : { pagesRead: pages }),
		...(contentType === undefined ? {} : { contentType }),
		...(warnings === undefined ? {} : { warnings: [...warnings] }),
	};
}

/**
 * Saves on the source how many records its latest fetch held, once a job that read that fetch
 * (an XLSX job: the workbook it was converted from) has completed: the records its first pass
 * read. Called after each batch; reads the source only for a completed job, and writes only a
 * new count. Best effort for the caller: the job is done either way.
 */
export async function noteFetchRecords(deps: Pick<SourceDeps, "sources">, job: Job): Promise<void> {
	const id = job.feedSourceId;
	if (job.kind === "rollback" || job.status !== "completed" || id === undefined) return;
	const records = job.missing?.fromSeq ?? job.cursor.seq;
	const uploadId = job.sourceUploadId ?? job.uploadId;
	for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt++) {
		const current = await deps.sources.getVersioned(id);
		const fetch = current?.value.lastFetch;
		if (!current || !fetch || fetch.uploadId !== uploadId || fetch.records === records) return;
		const next = { ...current.value, lastFetch: { ...fetch, records } };
		if ((await deps.sources.compareAndSet(id, current.revision, next)).applied) return;
	}
}

/**
 * Saves the content a real job was created from. Best effort: the job exists either way, and a
 * source deleted or reconfigured meanwhile is left alone. A lost race is retried on the newer row.
 */
async function recordImport(
	deps: SourceDeps,
	read: SourceRow,
	lastImport: LastImport,
	format: SourceFormat | undefined,
): Promise<void> {
	for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt++) {
		const current = await deps.sources.getVersioned(read.id);
		if (!current || !sameSetup(current.value, read)) return;
		const result = await deps.sources.compareAndSet(read.id, current.revision, {
			...current.value,
			lastImport,
			...(format === undefined ? {} : { format }),
		});
		if (result.applied) return;
	}
}

/**
 * Clears the source's `lastImport` when it names `jobId`, so the next import of the same content
 * runs: the job was cancelled or rolled back (M5a). Best effort, like `recordImport`; a missing
 * source is left alone.
 */
export async function clearLastImport(
	deps: Pick<SourceDeps, "sources">,
	sourceId: string,
	jobId: string,
): Promise<void> {
	for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt++) {
		const current = await deps.sources.getVersioned(sourceId);
		if (!current || current.value.lastImport?.jobId !== jobId) return;
		const { lastImport: _last, ...rest } = current.value;
		const result = await deps.sources.compareAndSet(sourceId, current.revision, rest);
		if (result.applied) return;
	}
}

function noStagedFile(source: SourceRow): ServiceError {
	return new ServiceError(
		"NO_STAGED_FILE",
		`The source "${source.name}" has no staged file to run again; fetch it first`,
		409,
	);
}

/**
 * Task 34 fix 1: a dry run's file imported for real (`importDryRun`). While the file is still the
 * source's latest fetch, the import is recorded as `lastImport`, so the next fetch of the same
 * content is skipped as unchanged. A fetch since staged other content, so `lastImport` would name
 * neither file: it is cleared, and the next run of any content runs. Best effort, like
 * `recordImport`; a source deleted or gone is left alone.
 */
export async function recordPinnedImport(
	deps: Pick<SourceDeps, "sources" | "now">,
	sourceId: string,
	uploadId: string,
	jobId: string,
	template: ImportTemplate | null,
	format?: SourceFormat,
): Promise<void> {
	for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt++) {
		const current = await deps.sources.getVersioned(sourceId);
		if (!current) return;
		const { lastImport, ...rest } = current.value;
		const fetch = current.value.lastFetch;
		const remembered = format === undefined || current.value.format === format;
		if (fetch?.uploadId !== uploadId && lastImport === undefined && remembered) return;
		const base: SourceRow = format === undefined ? rest : { ...rest, format };
		const next: SourceRow =
			fetch?.uploadId === uploadId
				? {
						...base,
						lastImport: {
							sha256: fetch.sha256,
							uploadId,
							jobId,
							at: iso(deps.now()),
							...(template === null ? {} : { template }),
						},
					}
				: base;
		const result = await deps.sources.compareAndSet(sourceId, current.revision, next);
		if (result.applied) return;
	}
}

/**
 * Task 34, `reuseStaged`: the source's latest staged file, without a fetch. `NO_STAGED_FILE` (409)
 * when the source was never fetched or its file is gone (a cleanup or retention removed it). With
 * `missingPhase` and `paged`, a file that is not the whole feed the template pages through is
 * `PARTIAL_FEED`, as `assertWholeFeed` refuses an upload.
 */
async function stagedFetch(
	deps: SourceDeps,
	sourceId: string,
	paged: PagedSource | undefined,
	missingPhase: boolean,
): Promise<{
	fetched: { uploadId: string; sha256: string; warnings?: string[] };
	source: SourceRow;
}> {
	const source = await getSource(deps, sourceId);
	const fetch = source.lastFetch;
	if (!fetch || !(await new EmDashUploads(deps.storage).exists(fetch.uploadId))) {
		throw noStagedFile(source);
	}
	const partial = missingPhase && paged !== undefined ? partialFeed(source, paged, true) : null;
	if (partial) throw partial;
	return {
		fetched: {
			uploadId: fetch.uploadId,
			sha256: fetch.sha256,
			...(fetch.warnings === undefined ? {} : { warnings: [...fetch.warnings] }),
		},
		source,
	};
}

/**
 * The warnings of `sourceId`'s latest fetch (connectors.md D49) when that fetch staged `uploadId`,
 * so a job made from a file the wizard fetched carries them; none otherwise.
 */
export async function fetchWarningsFor(
	sources: Pick<KvCollection<SourceRow>, "get">,
	sourceId: string,
	uploadId: string,
): Promise<string[]> {
	const fetch = (await sources.get(sourceId))?.lastFetch;
	return fetch?.uploadId === uploadId && fetch.warnings !== undefined ? [...fetch.warnings] : [];
}

/**
 * `jobs/create` with a `sourceId`: fetches first (conditional GET and hash decide whether a new
 * copy is staged), then skips the job only for a real run without `force` whose content and
 * template equal `lastImport` (spec Ruling 29). A `null` template (one that does not parse) is
 * never skipped and is recorded without a template. Dry runs are never skipped and never
 * recorded; a failed creation records nothing.
 *
 * Task 34: `reuseStaged` reads the latest staged file instead of fetching (`stagedFetch`) and is
 * never skipped: it is asked for on purpose. An `onlyKey` job is never skipped and never recorded
 * as `lastImport`: it imported one record, so the next run of the same content must still run.
 */
export async function jobFromSource(
	deps: SourceDeps,
	sourceId: string,
	options: {
		force: boolean;
		dryRun: boolean;
		template: ImportTemplate | null;
		/** The template's `source.paging`, when it has one. */
		paged?: PagedSource | undefined;
		/** Task 34: the latest staged file, no fetch. Never with `force` (the route refuses it). */
		reuseStaged?: boolean | undefined;
		/** Task 34: the job has `onlyKey`. */
		onlyKey?: boolean | undefined;
		/** Task 34, with `reuseStaged`: the job would run a missing phase (`hasMissingRule`, not off). */
		missingPhase?: boolean | undefined;
		/** The template's `source.format`, remembered on the source by a real run (`format`). */
		format?: SourceFormat | undefined;
	},
	/** `warnings`: the fetch's (connectors.md D49), for the job to carry. */
	create: (uploadId: string, sourceId: string, warnings: readonly string[]) => Promise<Job>,
): Promise<Job | SkippedJob> {
	const reuse = options.reuseStaged === true;
	const { fetched, source } = reuse
		? await stagedFetch(deps, sourceId, options.paged, options.missingPhase === true)
		: {
				fetched: await fetchSource(deps, sourceId, options.force, options.paged),
				source: await getSource(deps, sourceId),
			};
	if (
		!reuse &&
		!options.onlyKey &&
		!options.force &&
		!options.dryRun &&
		source.lastImport?.sha256 === fetched.sha256 &&
		sameTemplate(source.lastImport.template, options.template)
	) {
		return { skipped: "unchanged", sourceId, uploadId: fetched.uploadId };
	}
	const job = await create(fetched.uploadId, sourceId, fetched.warnings ?? []).catch(
		(e: unknown) => {
			// M4: the staged file went between the check and the job (retention, or a cleanup).
			if (reuse && isSourceMissing(e)) throw noStagedFile(source);
			throw e;
		},
	);
	if (!options.dryRun && !options.onlyKey) {
		// Best effort: the job exists, so a storage error here must not fail the request (a retry
		// would create a second job).
		await recordImport(
			deps,
			source,
			{
				sha256: fetched.sha256,
				uploadId: fetched.uploadId,
				jobId: job.id,
				at: iso(deps.now()),
				...(options.template === null ? {} : { template: options.template }),
			},
			options.format,
		).catch(() => {});
	}
	return job;
}
