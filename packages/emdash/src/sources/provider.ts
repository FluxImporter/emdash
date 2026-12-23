/**
 * The extension surface: what a package that wraps the core (Flux Importer Pro) adds through
 * `createPlugin(options, extensions)`. Extensions are code, so they come only through that second
 * argument: EmDash passes the descriptor's options through `JSON.stringify`.
 *
 * - `sourceProviders`: source kinds other than the built-in URL source. Each `fetch` gets a
 *   `context` (`ProviderContext`): the site's URL, the extension's KV namespace (`extensionKv`:
 *   keys are stored under `ext:`, so a provider never reaches the core's keys or KV's `settings:`
 *   alias; every provider and the extension's routes share it, as a licence cache must), and
 *   `settings.get`, which answers only the keys `extensions.admin.settings` declares and rejects
 *   any other. A provider's `form` describes its config for the admin (`sources/kinds`).
 * - Choice fields (`type: "choice"`, docs/shared/connectors.md §2.8): the source dialog asks the
 *   extension route `choices.route` for the items once each field in `choices.after` has a value,
 *   posting `{ config, credentials, secrets }`. The route reads that body with `readPickerInput`
 *   (`plugin/pickers.ts`) and answers a `PickerAnswer`.
 * - Pins: a fetch may report values to remember in the source's config, such as an SFTP host key
 *   from the first successful key exchange, as `pin` on its result or on the error it throws
 *   (any thrown object with a `pin` property; `ProviderError` takes one). A pin's keys are added
 *   only where the config has none (a stored pin is never replaced, and `credentials` is never
 *   pinned), the merged config is re-parsed with `parseConfig`, and a pin it refuses is dropped
 *   without failing the fetch. A thrown pin is stored with `lastError`; `lastFetch` stays as it
 *   was. The admin's "Forget" (a `readOnly` form field) clears a pin through `sources/update`.
 *   The row's `pinnedKeys` lists the keys the core pinned, which a schedule's source pin leaves
 *   out, so a pin never pauses a schedule; a user's edit of such a key makes it the user's again.
 * - `routes`: added to the core's routes, with the core's permission (`import:execute`) unless a
 *   route sets `plugins:manage` (licence routes that spend seats); no other permission and no
 *   public route. They reach the providers' KV through `extensionKv(ctx)`.
 * - `admin`: replaces the admin entry, appends pages and adds settings fields.
 *
 * This scoping contains a buggy or confused provider, not a hostile package: providers are
 * native code in the site's process, which can import EmDash's runtime directly, and an
 * extension's own routes get the full `ctx`. Install a wrapper only from a trusted publisher.
 */
import type { definePlugin, PluginContext, PluginRoute } from "emdash";
import type { FetchLimits, LastFetch } from "./fetcher.js";
import { SOURCE_FORMATS, type SourceFormat } from "./reader.js";

/** Where an extension's KV keys are stored in the plugin's KV. */
export const EXTENSION_KV_PREFIX = "ext:";

/**
 * The extension's namespace of the plugin's KV: every key is stored under `ext:`, which `list`
 * strips again. Providers get it as `context.kv`; an extension's routes reach the same keys with
 * `extensionKv(ctx)`. It never reaches the core's keys nor KV's `settings:` alias.
 */
export function extensionKv(ctx: { kv: PluginContext["kv"] }): PluginContext["kv"] {
	const { kv } = ctx;
	const prefix = EXTENSION_KV_PREFIX;
	const key = (k: string) => `${prefix}${k}`;
	return Object.freeze({
		get: <T>(k: string) => kv.get<T>(key(k)),
		getVersioned: <T>(k: string) => kv.getVersioned<T>(key(k)),
		compareAndSet: (k: string, revision: string | null, value: unknown) =>
			kv.compareAndSet(key(k), revision, value),
		compareAndDelete: (k: string, revision: string) => kv.compareAndDelete(key(k), revision),
		set: (k: string, value: unknown) => kv.set(key(k), value),
		delete: (k: string) => kv.delete(key(k)),
		list: async (p = "") =>
			(await kv.list(key(p))).map((item) => ({
				key: item.key.slice(prefix.length),
				value: item.value,
			})),
	});
}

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
	 * `PROVIDER_FAILED` (503), its message not kept.
	 */
	fetch(input: ProviderFetchInput): Promise<ProviderFetchResult>;
	/** How the admin's source dialog asks for this kind's config; listed by `sources/kinds`. */
	form?: ProviderForm;
}

/** What a provider's `fetch` may use of the plugin's context, scoped to its kind. */
export interface ProviderContext {
	/** The extension's KV namespace (`extensionKv`), shared with its routes and other providers. */
	kv: PluginContext["kv"];
	/** Only the settings `extensions.admin.settings` declares; any other key rejects. */
	settings: Pick<PluginContext["settings"], "get">;
	/** `ctx.site.url`. */
	siteUrl: string;
}

/**
 * Where a choice field's items come from (connectors.md §2.8). `route` is one of the extension's
 * route names (`pro/airtable/bases`), asked once every `after` entry has a value: a field name
 * when that field has one (a typed or stored secret counts), a list of names when any of them
 * does (`["spreadsheet", ["serviceAccountKey", "apiKey"]]`). `valueType` (default "text") is how
 * the chosen value is stored in config.
 */
export interface ProviderChoices {
	route: string;
	after?: readonly (string | readonly string[])[];
	valueType?: "text" | "number";
}

export interface ProviderFormField {
	/** A config key, or a secret's name when `type` is "secret" or "secret-textarea". */
	name: string;
	label: string;
	/**
	 * "number" is a whole number (a port): the admin refuses "22.5" and "1e3". "choice" is a select
	 * whose items the route `choices.route` answers.
	 */
	type: "text" | "number" | "boolean" | "textarea" | "secret" | "secret-textarea" | "choice";
	required?: boolean;
	default?: string | number | boolean;
	help?: string;
	/** Shown, not editable; the admin offers "Forget" to clear it (SFTP hostKey). */
	readOnly?: boolean;
	/** Required when `type` is "choice". */
	choices?: ProviderChoices;
}

/**
 * Hints for the deterministic suggester (connectors.md §2.8): `key` is proposed as the import key
 * when the sample has it, and `referenceMatch` is written into each `reference` mapping it suggests.
 */
export interface ProviderSuggest {
	key?: string;
	referenceMatch?: "id" | "slug" | "key";
}

export interface ProviderForm {
	label: string;
	notice?: string;
	fields: readonly ProviderFormField[];
	/**
	 * The format the provider's output always has (`"jsonl"` for API records and SQL Server); the
	 * wizard proposes it before every other rule.
	 */
	format?: SourceFormat;
	suggest?: ProviderSuggest;
}

/** One item a choice field's route answers. */
export interface PickerItem {
	value: string | number;
	label: string;
}

/** A choice field's route's answer: at most 1,000 items, and a notice shown under the select. */
export interface PickerAnswer {
	items: PickerItem[];
	notice?: string;
}

export interface ProviderFetchInput {
	config: Readonly<Record<string, unknown>>;
	/** Each stored credential's value that `config.credentials` names, keyed by its secret's name. */
	secrets: Record<string, string>;
	/** The last successful fetch, while its staged file exists; never with `force`. */
	previous?: Readonly<LastFetch>;
	force: boolean;
	/**
	 * Stages a body within `limits` (TOO_LARGE past `maxBytes`). Pass `bytes` with a stream when
	 * its length is known: on Workers a stream of unknown length is buffered, at most
	 * `limits.bufferBytes`. A staged file the result does not name is deleted, as is every one when
	 * `fetch` throws, and one whose stage finishes after `fetch` settled (that stage rejects).
	 */
	stage: (
		body: ReadableStream<Uint8Array> | Uint8Array,
		bytes?: number,
	) => Promise<{ uploadId: string; sha256: string; bytes: number }>;
	limits: Readonly<FetchLimits>;
	now: () => number;
	context: ProviderContext;
}

/**
 * Unchanged: `fetch` names the previous staged file. Changed: a file staged by this fetch.
 * `pin`: values to keep in the source's config (see the header).
 */
export type ProviderFetchResult =
	| { changed: false; fetch: LastFetch; pin?: Record<string, string> }
	| { changed: true; fetch: LastFetch; pin?: Record<string, string> };

/**
 * A provider's expected failure. Its code and message are saved as the source's `lastError` and
 * answered with `httpStatus`: by default 400 from `parseConfig`, 503 from `fetch` (an upstream
 * failure is never 502 or 504, which Cloudflare replaces with its own page). The core
 * recognises it by `name` and a string `code`, so one from another bundled copy of the core counts.
 * Its message must not quote a secret. `pin`: values to keep in the source's config even though
 * the fetch failed (see the header); the core reads `pin` from any thrown object.
 */
export class ProviderError extends Error {
	readonly pin?: Record<string, string>;

	constructor(
		readonly code: string,
		message: string,
		readonly httpStatus?: number,
		options: { pin?: Record<string, string> } = {},
	) {
		super(message);
		this.name = "ProviderError";
		if (options.pin !== undefined) this.pin = options.pin;
	}
}

type PluginDefinition = Parameters<typeof definePlugin>[0];
type AdminConfig = NonNullable<PluginDefinition["admin"]>;
/** An admin page, as `definePlugin` takes it. */
export type AdminPage = NonNullable<AdminConfig["pages"]>[number];
/** A settings field, as `definePlugin` takes it. */
export type SettingField = NonNullable<AdminConfig["settingsSchema"]>[string];

/** `createPlugin`'s second argument: what other packages add to the core, in code. */
export interface FluxImporterExtensions {
	sourceProviders?: readonly SourceProvider[];
	/**
	 * Added to the plugin's routes with the core's permission (`import:execute`) unless a route
	 * sets `plugins:manage`. A name the core uses, a public route or any other permission throws.
	 */
	routes?: Readonly<Record<string, PluginRoute>>;
	/**
	 * `entry` replaces the admin entry (it must equal the descriptor's `adminEntry`); pages are
	 * appended; settings fields are added to `settingsSchema`, and are the only settings a
	 * provider can read. A page path or setting name the core uses throws. A replacement entry must
	 * re-export the core's `contentEditorPanels` and `contentListColumns` (from
	 * `@fluximporter/emdash/admin`), or the entry's Import panel and the "Last import" column go.
	 */
	admin?: {
		entry: string;
		pages?: readonly AdminPage[];
		settings?: Readonly<Record<string, SettingField>>;
	};
	/**
	 * Presets for the wizard's "Start from a preset" (Wave 1 design appendix §2): `files` are
	 * preset files as docs/shared/presets/README.md defines them, checked once by `createPlugin`
	 * (an invalid one, or a second with the same `id`, is left out with a console warning).
	 * `presets/apply` asks `require` before it reads anything and answers its refusal (a
	 * `ProviderError`) with its code and status; `presets/list` needs no check.
	 */
	presets?: {
		files: readonly unknown[];
		require(context: ProviderContext): Promise<void>;
	};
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
		if (provider.form !== undefined) assertForm(kind, provider.form);
		registry.set(kind, provider);
	}
	return registry;
}

/** A plugin route's name: segments of a-z, 0-9 and -, joined by `/` (`pro/airtable/bases`). */
const ROUTE_NAME = /^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/;

/** Throws on a form the admin couldn't use: a malformed choice field or an unknown format. */
function assertForm(kind: string, form: ProviderForm): void {
	const fail = (problem: string) => {
		throw new Error(`fluximporter: source provider "${kind}": ${problem}`);
	};
	if (form.format !== undefined && !(SOURCE_FORMATS as readonly unknown[]).includes(form.format)) {
		fail(`its form's format ${JSON.stringify(form.format)} isn't a source format`);
	}
	const names = new Set((form.fields ?? []).map((f) => f.name));
	for (const field of form.fields ?? []) {
		if (field.type !== "choice") continue;
		const what = `the choice field ${JSON.stringify(field.name)}`;
		const { choices } = field;
		if (typeof choices?.route !== "string" || choices.route === "") {
			fail(`${what} needs choices.route`);
			return;
		}
		if (!ROUTE_NAME.test(choices.route)) fail(`${what} has a route that isn't a plugin route name`);
		const after: unknown = choices.after ?? [];
		const isNames = (entry: unknown): entry is string[] =>
			Array.isArray(entry) && entry.every((name) => typeof name === "string");
		if (!Array.isArray(after) || !after.every((e) => typeof e === "string" || isNames(e))) {
			fail(`${what} has choices.after that isn't a list of field names and lists of field names`);
			return;
		}
		for (const entry of after as (string | string[])[]) {
			if (Array.isArray(entry) && entry.length === 0)
				fail(`${what} has an empty list in choices.after`);
			for (const name of typeof entry === "string" ? [entry] : entry) {
				if (name === field.name || !names.has(name)) {
					fail(`${what} waits for ${JSON.stringify(name)}, which isn't a field of its form`);
				}
			}
		}
		if (choices.valueType !== undefined && !["text", "number"].includes(choices.valueType)) {
			fail(`${what} has a valueType other than "text" or "number"`);
		}
	}
}
