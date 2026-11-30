/**
 * Source providers: source kinds other than the built-in URL source, added by another package
 * (Flux Importer Pro) through `createPlugin(options, { sourceProviders })`. Providers are code, so
 * they come only through that second argument: EmDash passes the descriptor's options through
 * `JSON.stringify`.
 */
import type { FetchLimits, LastFetch } from "./fetcher.js";

/** The built-in URL source's kind. A stored row without `kind` is a URL source. */
export const URL_KIND = "url";
/** A source kind: 1-64 characters from a-z, 0-9 and -. */
export const SOURCE_KIND = /^[a-z0-9-]{1,64}$/;

export interface SourceProvider {
	/** Stored on the source row as `kind`; `"url"` is reserved for the built-in URL source. */
	kind: string;
	/**
	 * Validates and normalises a source's config; throws ProviderError("BAD_CONFIG", …). Its result
	 * keeps `credentials`, an object mapping each secret's name (such as `password` or
	 * `privateKey`) to a stored credential's name; the core checks the map and that each credential
	 * exists (`BAD_CONFIG` otherwise), and `fetch` gets each value as `secrets[secretName]`. Any
	 * other error it throws is `PROVIDER_FAILED` (400).
	 */
	parseConfig(config: unknown): Record<string, unknown>;
	/**
	 * Writes the source's current content into a staged upload and returns what fetchSource stores.
	 * The result is checked (`PROVIDER_BAD_RESULT` otherwise): changed, it names a file this fetch
	 * staged, with the `sha256` and `bytes` that `stage` returned; unchanged, it names `previous`'s
	 * file with its `sha256` and `bytes`; `state`, when set, is a flat object of strings and finite
	 * numbers. Providers set `status: 200`, and keep what they compare between fetches (such as a
	 * file's path, size and modification time) in `state`, which the next fetch gets back as
	 * `previous.state`. Only the `LastFetch` fields are stored. Any error but a `ProviderError` is
	 * `PROVIDER_FAILED` (502), its message not kept.
	 */
	fetch(input: ProviderFetchInput): Promise<ProviderFetchResult>;
}

export interface ProviderFetchInput {
	config: Record<string, unknown>;
	/** Each stored credential's value that `config.credentials` names, keyed by its secret's name. */
	secrets: Record<string, string>;
	/** The last successful fetch, while its staged file exists; never with `force`. */
	previous?: LastFetch;
	force: boolean;
	/**
	 * Stages a body within `limits` (TOO_LARGE past `maxBytes`). Pass `bytes` with a stream when
	 * its length is known: on Workers a stream of unknown length is buffered, at most
	 * `limits.bufferBytes`. A staged file the result does not name is deleted, as is every one when
	 * `fetch` throws.
	 */
	stage: (
		body: ReadableStream<Uint8Array> | Uint8Array,
		bytes?: number,
	) => Promise<{ uploadId: string; sha256: string; bytes: number }>;
	limits: FetchLimits;
	now: () => number;
}

/** Unchanged: `fetch` names the previous staged file. Changed: a file staged by this fetch. */
export type ProviderFetchResult =
	| { changed: false; fetch: LastFetch }
	| { changed: true; fetch: LastFetch };

/**
 * A provider's expected failure. Its code and message are saved as the source's `lastError` and
 * answered with `httpStatus`: by default 400 from `parseConfig`, 502 from `fetch`. The core
 * recognises it by `name` and a string `code`, so one from another bundled copy of the core counts.
 * Its message must not quote a secret.
 */
export class ProviderError extends Error {
	constructor(
		readonly code: string,
		message: string,
		readonly httpStatus?: number,
	) {
		super(message);
		this.name = "ProviderError";
	}
}

/** `createPlugin`'s second argument: what other packages add to the core, in code. */
export interface FluxImporterExtensions {
	sourceProviders?: readonly SourceProvider[];
}

export type SourceProviders = ReadonlyMap<string, SourceProvider>;

/** Whether `kind` is the built-in URL source's: absent (rows saved before providers) or `"url"`. */
export function isUrlKind(kind: string | undefined): boolean {
	return kind === undefined || kind === URL_KIND;
}

/** The providers by kind. Throws on the kind `"url"`, an invalid kind or a kind given twice. */
export function providerRegistry(providers: readonly SourceProvider[] = []): SourceProviders {
	const registry = new Map<string, SourceProvider>();
	for (const provider of providers) {
		const { kind } = provider;
		if (kind === URL_KIND) {
			throw new Error(
				'fluximporter: a source provider cannot use the kind "url", the built-in URL source\'s',
			);
		}
		if (typeof kind !== "string" || !SOURCE_KIND.test(kind)) {
			throw new Error(
				`fluximporter: source provider kind ${JSON.stringify(kind)} is not 1-64 characters from a-z, 0-9 and -`,
			);
		}
		if (typeof provider.parseConfig !== "function" || typeof provider.fetch !== "function") {
			throw new Error(
				`fluximporter: source provider "${kind}" must have parseConfig and fetch functions`,
			);
		}
		if (registry.has(kind)) {
			throw new Error(`fluximporter: the source provider kind "${kind}" was given twice`);
		}
		registry.set(kind, provider);
	}
	return registry;
}
