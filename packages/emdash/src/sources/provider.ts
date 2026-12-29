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
 * - Wave 3 extension inputs (connectors.md section 4.2, dormant until an extension uses them):
 *   `context.fetch`, the guarded fetch for hosts a user types (`extensionFetch`, over the core's
 *   net options, so the site's `allowPrivateNetwork` applies; `createExtensionFetch()` builds the
 *   same for an extension's routes); `readPrevious()`, the previous fetch's staged file; `totalMs`,
 *   a provider's own total time (120-270 s, checked when it registers); and `refreshAttachment`,
 *   which turns an attachment's `refresh` reference into a fresh link (template-format.md 12.2).
 * - Wave 5 file fields (connectors.md §2.8 and §4.2, dormant until an extension uses them): a
 *   form field of `type: "file"` takes an upload staged through the core's upload route, which the
 *   config stores as a `ProviderFileValue`. `readFile(field)` opens it during a fetch, and
 *   `context.readFile(value)` (`createFileReader()` for an extension's routes) in a picker.
 * - Wave 7 `downloadHeaders` (connectors.md §3.6, template-format.md §12.3, dormant until an
 *   extension uses it): the `Authorization` header for an attachment marked `auth: "source"`,
 *   asked once per origin per import batch (`engine/download-auth.ts`) with the source's token
 *   sources, sent only to that origin and never kept.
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
import type {
	OAuthClientFields,
	OAuthCodeFields,
	OAuthProfile,
	StoredCredential,
} from "../plugin/credentials.js";
import type { FetchLimits, LastFetch } from "./fetcher.js";
import type { ExtensionFetch } from "./net.js";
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
/** The fetch total every provider gets unless it declares its own (connectors.md section 6). */
export const PROVIDER_TOTAL_MS_MIN = 120_000;
/**
 * The most a provider may declare: under Node's default `server.requestTimeout` of 300 s, since
 * EmDash fetches inside the admin's request.
 */
export const PROVIDER_TOTAL_MS_MAX = 270_000;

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
	/**
	 * This kind's fetch total in milliseconds, from 120,000 to 270,000 (connectors.md section 6);
	 * the fetch gets it as `limits.totalMs`. Without it, 120,000. Any other value is refused when
	 * the provider registers.
	 */
	totalMs?: number;
	/**
	 * Turns an attachment's `refresh` reference into a fresh link (template-format.md 12.2): `null`
	 * when it can't. The import calls it before downloading an attachment whose link has expired,
	 * or once after a download is refused.
	 */
	refreshAttachment?(input: RefreshInput): Promise<RefreshedLink | null>;
	/**
	 * Wave 7 (connectors.md §3.6, template-format.md §12.3): the `Authorization` header for a
	 * download from `input.origin`, for an attachment with `auth: "source"`; `null` for any origin
	 * that isn't the source's own. The core asks at most once per origin per import batch, sends
	 * the header only to that origin, and never stores, logs or shows it. A thrown error counts as
	 * `null`, its message not kept; a token source's busy or too-late error, let through unchanged,
	 * defers the record instead.
	 */
	downloadHeaders?(input: DownloadHeadersInput): Promise<DownloadHeaders | null>;
}

/** What `downloadHeaders` is given: the job's source's config, secrets and token sources, as `fetch` gets them. */
export interface DownloadHeadersInput {
	config: Readonly<Record<string, unknown>>;
	secrets: Record<string, string>;
	/** One token source per OAuth `credential` field, as `ProviderFetchInput.tokens`. */
	tokens: Readonly<Record<string, TokenSource>>;
	context: ProviderContext;
	/** The download URL's origin, as `new URL(url).origin` writes it: "https://pim.example.com". */
	origin: string;
	/** True only on the core's one re-ask after a `401`: drop any cached token (`invalidate()`) before answering. */
	fresh: boolean;
	now: () => number;
}

/** The header for one origin; `expiresAt` (ISO 8601) when the credential stops working. */
export interface DownloadHeaders {
	authorization: string;
	expiresAt?: string;
}

/** What `refreshAttachment` is given: the job's source's config and secrets, as `fetch` gets them. */
export interface RefreshInput {
	config: Readonly<Record<string, unknown>>;
	secrets: Record<string, string>;
	context: ProviderContext;
	/** The attachment's `refresh`: 1 to 500 characters, opaque to the core. */
	refresh: string;
	now: () => number;
}

/** A fresh link for an attachment; `expiresAt` (ISO 8601) when it expires too. */
export interface RefreshedLink {
	url: string;
	expiresAt?: string;
}

/** What a provider's `fetch` may use of the plugin's context, scoped to its kind. */
export interface ProviderContext {
	/** The extension's KV namespace (`extensionKv`), shared with its routes and other providers. */
	kv: PluginContext["kv"];
	/** Only the settings `extensions.admin.settings` declares; any other key rejects. */
	settings: Pick<PluginContext["settings"], "get">;
	/** `ctx.site.url`. */
	siteUrl: string;
	/**
	 * One guarded request to a host the user typed (`extensionFetch`): public addresses only
	 * unless the site allows private networks, `redirect: "manual"`, the response unbuffered.
	 */
	fetch: ExtensionFetch;
	/**
	 * The picker reader (connectors.md §2.8): opens, read-only, the upload a file field's value
	 * names, given the `ProviderFileValue` from a picker request's `config`. Only a file staged
	 * through a file field on this site whose `uploadId`, `bytes` and `sha256` match its staged
	 * record opens, an upload not yet saved in a source included; anything else, and a file that
	 * is gone, is `BAD_CONFIG` ("Upload the file again"), which `providerRouteError` answers 400.
	 */
	readFile(value: unknown): Promise<ReadableStream<Uint8Array>>;
	/**
	 * The core's token source for a stored OAuth credential (connectors.md §2.8, §10.5), for picker
	 * routes. Async, because it reads the credential's kind and profile: it refuses `PRO_REQUIRED`
	 * without an OAuth protocol, `CREDENTIAL_MISSING` for a name with no credential and
	 * `BAD_CONFIG` for a credential of another kind. While another request refreshes the
	 * credential, its `get()` answers 503 "Signing in again; try in a moment" instead of waiting.
	 */
	tokenSource(credential: string): Promise<TokenSource>;
}

/**
 * An access token from a stored OAuth credential (connectors.md §10.5). `get()` answers one,
 * refreshing it first when it expires within 60 s; `invalidate()` refreshes it now, and is called
 * once after a `401`. The extension never touches the credential or its storage.
 */
export interface TokenSource {
	/** The credential's kind, so a connector can refuse one it can't use (connectors.md §2.8). */
	readonly kind: "oauth2-client" | "oauth2-code";
	/** The credential's profile: a GraphQL source refuses `shopify`, whose token is the shop's. */
	readonly profile: OAuthProfile;
	/**
	 * A `shopify` credential's shop (`<name>.myshopify.com`, lower-cased as stored), so the Shopify
	 * connector can refuse a credential made for another store; absent for the other profiles
	 * (connectors.md §2.8, §2.19.8).
	 */
	readonly shop?: string;
	get(): Promise<string>;
	invalidate(): Promise<string>;
}

/** What a token endpoint answered, read from its body alone (connectors.md §10.3 step 5). */
export interface TokenAnswer {
	accessToken: string;
	refreshToken?: string;
	/** Epoch milliseconds. */
	expiresAt?: number;
	refreshExpiresAt?: number;
	scope?: string;
}

/**
 * The protocol's refusal of a refresh token (`invalid_grant`): the core sets `needsReconnect`.
 * Matched by name, so one from another bundled copy of the core counts.
 */
export class OAuthInvalidGrant extends Error {
	constructor(message = "The provider no longer accepts the saved sign-in") {
		super(message);
		this.name = "OAuthInvalidGrant";
	}
}

/**
 * Flux Importer Pro's OAuth functions (connectors.md §10): pure, with no storage. The core owns the
 * credentials, the tokens, the lock, the state records and the routes.
 */
export interface OAuthProtocol {
	profiles: {
		"oauth2-client": readonly ("generic" | "shopify")[];
		"oauth2-code": readonly OAuthProfile[];
	};
	/** `google`: the Sheets scope; `shopify`: its fixed scopes; `generic`: none. */
	fixedScope(profile: OAuthProfile): string | undefined;
	/**
	 * The profile's issuer and whether the callback requires `iss` (RFC 9207 §2.4, connectors.md
	 * §10.3, D28); nothing when the profile has no issuer.
	 */
	issuer(profile: OAuthProfile): { issuer: string; required: boolean } | undefined;
	authorizeUrl(input: {
		credential: OAuthCodeFields;
		redirectUri: string;
		state: string;
		challenge: string;
		scope?: string;
	}): string;
	/** Shopify: whether the callback's `hmac` verifies over the raw query (connectors.md §10.9). */
	verifyCallback?(input: {
		profile: OAuthProfile;
		rawQuery: string;
		clientSecret: string;
	}): Promise<boolean>;
	exchange(input: {
		credential: OAuthCodeFields;
		clientSecret?: string;
		code: string;
		verifier: string;
		redirectUri: string;
		fetch: ExtensionFetch;
	}): Promise<TokenAnswer>;
	/** Throws `OAuthInvalidGrant`; retries only after a `RequestNotSentError`. */
	refresh(input: {
		credential: OAuthCodeFields;
		clientSecret?: string;
		refreshToken: string;
		fetch: ExtensionFetch;
	}): Promise<TokenAnswer>;
	/** One retry after 2 s on 429 and 5xx. */
	clientCredentials(input: {
		credential: OAuthClientFields;
		clientSecret: string;
		fetch: ExtensionFetch;
	}): Promise<TokenAnswer>;
	/**
	 * Google only in Wave 5. Returns on a `200`, or a `400` with `error=invalid_token` (the grant
	 * is already gone); throws a masked error on anything else, which the core reports as
	 * `failed`. The core deletes the tokens either way (connectors.md §10.5).
	 */
	revoke?(input: {
		credential: OAuthCodeFields;
		clientSecret?: string;
		token: string;
		fetch: ExtensionFetch;
	}): Promise<void>;
	/** The licence gate. */
	require(context: ProviderContext): Promise<void>;
}

/**
 * A file field's value (connectors.md §2.8): the core's staged upload, the file's name as
 * uploaded, its size, and its SHA-256 in lowercase hex, which the core computed as it staged.
 */
export interface ProviderFileValue {
	uploadId: string;
	name: string;
	bytes: number;
	sha256: string;
}

/**
 * Where a choice field's items come from (connectors.md §2.8): exactly one of `route` and
 * `options`. `route` is one of the extension's route names (`pro/airtable/bases`), asked once
 * every `after` entry has a value: a field name when that field has one (a typed or stored secret
 * counts), a list of names when any of them does (`["spreadsheet", ["serviceAccountKey",
 * "apiKey"]]`). `options` is a fixed list of 1 to 50 items, each value of the field's
 * `valueType` and given once. `valueType` (default "text") is how the chosen value is stored in
 * config. With `allowOther` the select also offers "Other…", a text box for a value the list
 * lacks; a stored value the list lacks shows there as typed, not as "(not found)".
 */
export interface ProviderChoices {
	route?: string;
	options?: readonly PickerItem[];
	after?: readonly (string | readonly string[])[];
	valueType?: "text" | "number";
	allowOther?: boolean;
}

export interface ProviderFormField {
	/** A config key, or a secret's name when `type` is "secret" or "secret-textarea". */
	name: string;
	label: string;
	/**
	 * "number" is a whole number (a port): the admin refuses "22.5" and "1e3". "choice" is a select
	 * whose items the route `choices.route` answers, or `choices.options` lists. "file" is an
	 * upload (Wave 5), stored as a `ProviderFileValue`; the core never requires one.
	 */
	type:
		| "text"
		| "number"
		| "boolean"
		| "textarea"
		| "secret"
		| "secret-textarea"
		| "choice"
		| "file"
		| "credential";
	required?: boolean;
	default?: string | number | boolean;
	help?: string;
	/** Shown, not editable; the admin offers "Forget" to clear it (SFTP hostKey). */
	readOnly?: boolean;
	/** Required when `type` is "choice". */
	choices?: ProviderChoices;
	/**
	 * Required when `type` is "file": 1 to 10 extensions, each `.` and 1 to 10 of a-z and 0-9
	 * (`[".xml"]`). The upload's name must end in one of them, in any case.
	 */
	accept?: readonly string[];
	/**
	 * `type: "credential"` (connectors.md §2.8): the OAuth kinds the field accepts, and when set the
	 * one profile. The config stores the name in `credentials` under the field's name.
	 */
	kinds?: readonly StoredCredential["kind"][];
	profile?: string;
}

/**
 * Hints for the deterministic suggester (connectors.md §2.8): `key` is proposed as the import key
 * when the sample has it, and `referenceMatch` is written into each `reference` mapping it suggests.
 * `html` lists the keys whose values are HTML: a `portableText` mapping of one is written with
 * `format: "html"`, `images: "import"` and `imageErrors: "drop"`. Keys are matched exactly as the
 * sample names them, a dotted JSON key quoted in backticks (`` `Body.html` ``). `translationOf` is
 * the record key a translation's source is read from: when the target names a translation locale
 * and the sample has that key, the Map step proposes it for the `translationOf` row (Wave 6 §3.2).
 */
export interface ProviderSuggest {
	key?: string;
	referenceMatch?: "id" | "slug" | "key";
	html?: readonly string[];
	translationOf?: string;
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
	/**
	 * Opens `previous`'s staged file, read-only, from its start; each call opens it again. `null`
	 * without `previous` (so always with `force`), or when the file is gone.
	 */
	readPrevious(): Promise<ReadableStream<Uint8Array> | null>;
	/**
	 * Opens the upload the file field `field` names, read-only, from its start; each call opens it
	 * again. A field with no upload, or an upload that is gone, rejects with `BAD_CONFIG` ("Upload
	 * the file again") when called, never before the provider runs (connectors.md §4.2).
	 */
	readFile(field: string): Promise<ReadableStream<Uint8Array>>;
	/**
	 * A token source for each `config.credentials` entry that names an OAuth credential, keyed by
	 * the entry's name (the `credential` field's); such an entry is never in `secrets`.
	 */
	tokens: Readonly<Record<string, TokenSource>>;
	/**
	 * Wave 5 push (connectors.md §11.4), for a source whose kind has a push receiver and whose
	 * push is on: the hints waiting in the inbox up to `seq`, the `readMark` the core set when this
	 * fetch began. `pages()` yields their record IDs in `seq` order, 100 rows a page, each distinct
	 * ID once. The fetch records `seq` as `state.inboxMark`; the next fetch drains up to it.
	 */
	push?: ProviderPush;
}

/** What a push source's fetch gets (connectors.md §11.4). */
export interface ProviderPush {
	/**
	 * The source's current push URL (Shopify recreates missing subscriptions with it on a full
	 * refresh). Absent when the site has no configured address, so no URL can be built.
	 */
	url?: string;
	/** The rows in the inbox (all of them, not only those up to `seq`). */
	count: number;
	/** Hints were lost (a cap, the rate, an unreadable body or the sweep): a full refresh is due. */
	overflow: boolean;
	/** The `readMark` this fetch read up to; record it as `state.inboxMark`. */
	seq: number;
	pages(): AsyncIterable<readonly (string | number)[]>;
}

/**
 * Where a push receiver's secret lives (connectors.md §11.6, §11.7): a stored credential's key
 * (an OAuth credential's `clientSecret`) named by `config.credentials[field]`, a `secret`
 * credential named by `config.credentials[field]`, or the secret the core generated for the
 * source. `null`, like a secret that can't be resolved, answers the delivery as an unknown target.
 */
export type PushSecretRef =
	| { from: "credential"; field: string; key: string }
	| { from: "secret"; field: string }
	| { from: "generated" };

/**
 * A push receiver (connectors.md §11.1, §11.6): pure functions over one delivery, which the core's
 * push route calls in the order of §11.3. Headers are lower-cased, and only the push route's
 * declared headers reach it.
 */
export interface PushReceiver {
	/** The boolean field of the kind's form that turns push on (`"push"`). */
	toggleField: string;
	/**
	 * Config fields that exist only for push, which the source pin leaves out with `toggleField`
	 * and the secret field `secretOf` names (connectors.md §11.6). Optional; each is an optional
	 * `secret` or `secret-textarea` field of the kind's form.
	 */
	pushOnlyFields?: readonly string[];
	/** The receiver's own body cap; a larger body sets `overflow` (Shopify 1 MiB, WooCommerce 8 MiB). */
	maxBytes: number;
	secretOf(config: Readonly<Record<string, unknown>>): PushSecretRef | null;
	/** The replay ring's key, or `null`; `bodySha256` is the body's lowercase hex SHA-256. */
	deliveryId(input: {
		headers: Readonly<Record<string, string>>;
		bodySha256: string;
	}): string | null;
	/** Shopify: `x-shopify-triggered-at` as epoch milliseconds; `null` when absent or unreadable. */
	triggeredAt?(headers: Readonly<Record<string, string>>): number | null;
	/** Compares in constant time; `"ping"` for WooCommerce's unsigned creation ping. */
	verify(input: {
		body: Uint8Array;
		headers: Readonly<Record<string, string>>;
		secrets: { current: string; previous: string | null };
	}): Promise<"valid" | "invalid" | "ping">;
	/**
	 * The record IDs the delivery names, typed as the connector's ID key; `[]` for a delivery that
	 * names no record of the feed. Throws for a body it can't read (any throw counts as that).
	 */
	hints(input: {
		body: Uint8Array;
		headers: Readonly<Record<string, string>>;
		config: Readonly<Record<string, unknown>>;
	}): readonly (string | number)[];
}

/** The source a source hook is told about. */
export interface HookSource {
	id: string;
	kind: string;
	/**
	 * The stored config, as the provider's `parseConfig` answered it: the toggle field and, when
	 * the source names credentials, `credentials` mapping each secret's name to its credential's
	 * (never a value). A frozen copy.
	 */
	config: Readonly<Record<string, unknown>>;
}

/** `onSourceSaved`'s input (connectors.md §11.6). */
export interface SourceSavedInput {
	source: HookSource;
	/** The config before this save; `null` for a new source. */
	previous: Readonly<Record<string, unknown>> | null;
	/** The push URL while push is on; `null` otherwise. */
	pushUrl: string | null;
	/**
	 * The push URL before this save when this save turned push off or changed it (a new push
	 * ID), so the extension can delete what it made for it (Shopify lists subscriptions by URL
	 * only); `null` otherwise.
	 */
	previousUrl: string | null;
	/** Each stored value the config names by its secret's name, decrypted, as fetch gets them. */
	secrets: Readonly<Record<string, string>>;
	tokens: Readonly<Record<string, TokenSource>>;
	context: ProviderContext;
}

/** `onSourceDeleted`'s input (connectors.md §11.6). */
export interface SourceDeletedInput {
	source: HookSource;
	/** The source's push URL when push was on as it was deleted; `null` otherwise. */
	previousUrl: string | null;
	/** As `SourceSavedInput.secrets`, read before the source was deleted. */
	secrets: Readonly<Record<string, string>>;
	tokens: Readonly<Record<string, TokenSource>>;
	context: ProviderContext;
}

/**
 * Unchanged: `fetch` names the previous staged file. Changed: a file staged by this fetch.
 * `pin`: values to keep in the source's config (see the header). `warnings` (connectors.md D49):
 * what the run should tell the admin (an answered API version that differs, a list cut short),
 * each a plain sentence with quoted text through `quoteSafely`. The core keeps at most 20, each
 * cut to 500 characters, stores them with the fetch (`LastFetch.warnings`, never in `state`), and
 * adds them to every job made from it. They never change whether the fetch is unchanged.
 */
export type ProviderFetchResult =
	| {
			changed: false;
			fetch: LastFetch;
			pin?: Record<string, string>;
			warnings?: readonly string[];
	  }
	| {
			changed: true;
			fetch: LastFetch;
			pin?: Record<string, string>;
			warnings?: readonly string[];
	  };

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
	/**
	 * The OAuth protocol (connectors.md §10). Without it the core keeps OAuth credentials and
	 * refuses to use them with `PRO_REQUIRED`.
	 */
	oauth?: OAuthProtocol;
	/**
	 * Wave 5 push (connectors.md §11.6), dormant until an extension uses it: a receiver per source
	 * kind. The core owns the push ID, the generated secret, the inbox, the counters, draining and
	 * the marks; the receivers only verify and read a delivery.
	 */
	pushReceivers?: Readonly<Record<string, PushReceiver>>;
	/**
	 * The licence gate's cached state, read from KV, never the network: a lapsed or missing cached
	 * answer is `"inactive"`. Without it every push source counts as inactive.
	 */
	licenceCached?(context: ProviderContext): Promise<"active" | "inactive">;
	/**
	 * Called after a provider's source is saved (created or updated); an error saves the source
	 * anyway and shows as a warning on it (Shopify's subscriptions).
	 */
	onSourceSaved?(input: SourceSavedInput): Promise<void>;
	/** Called after a provider's source is deleted; an error is logged as a warning. */
	onSourceDeleted?(input: SourceDeletedInput): Promise<void>;
}

export type SourceProviders = ReadonlyMap<string, SourceProvider>;

/** Whether `kind` is the built-in URL source's: absent (rows saved before providers) or `"url"`. */
export function isUrlKind(kind: string | undefined): boolean {
	return kind === undefined || kind === URL_KIND;
}

/**
 * The providers by kind. Throws on the kind `"url"`, an invalid kind, a kind given twice, a
 * `totalMs` outside 120,000-270,000, a `refreshAttachment` or `downloadHeaders` that isn't a
 * function, and a form the admin couldn't use.
 */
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
		const { totalMs } = provider;
		if (
			totalMs !== undefined &&
			!(
				Number.isInteger(totalMs) &&
				totalMs >= PROVIDER_TOTAL_MS_MIN &&
				totalMs <= PROVIDER_TOTAL_MS_MAX
			)
		) {
			throw new Error(
				`fluximporter: source provider "${kind}" declares a totalMs of ${String(totalMs)}; it must be a whole number of milliseconds from ${PROVIDER_TOTAL_MS_MIN} to ${PROVIDER_TOTAL_MS_MAX}`,
			);
		}
		if (
			provider.refreshAttachment !== undefined &&
			typeof provider.refreshAttachment !== "function"
		) {
			throw new Error(
				`fluximporter: source provider "${kind}" has a refreshAttachment that isn't a function`,
			);
		}
		if (provider.downloadHeaders !== undefined && typeof provider.downloadHeaders !== "function") {
			throw new Error(
				`fluximporter: source provider "${kind}" has a downloadHeaders that isn't a function`,
			);
		}
		if (provider.form !== undefined) assertForm(kind, provider.form);
		registry.set(kind, provider);
	}
	return registry;
}

/** A plugin route's name: segments of a-z, 0-9 and -, joined by `/` (`pro/airtable/bases`). */
const ROUTE_NAME = /^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/;

/** The most static options a choice field lists (connectors.md §2.8). */
const OPTIONS_MAX = 50;
/** The longest text option value or label, and the longest `suggest.html` key. */
const OPTION_TEXT_MAX = 1000;
const SUGGEST_KEY_MAX = 1024;
/** The most `suggest.html` keys: what `templates/suggest`'s `hints` schema takes. */
const SUGGEST_KEYS_MAX = 1000;
/** The longest `suggest.translationOf` key (connectors.md §2.8). */
const TRANSLATION_OF_MAX = 256;
/** A file field's `accept` entry (connectors.md §2.8): `.` and 1 to 10 of a-z and 0-9. */
export const ACCEPT_EXTENSION = /^\.[a-z0-9]{1,10}$/;
/** The most extensions a file field accepts. */
export const ACCEPT_MAX = 10;

/** Whether `accept` is a file field's list: 1 to 10 extensions like ".xml". */
export function isAcceptList(accept: unknown): accept is readonly string[] {
	return (
		Array.isArray(accept) &&
		accept.length >= 1 &&
		accept.length <= ACCEPT_MAX &&
		accept.every((e) => typeof e === "string" && ACCEPT_EXTENSION.test(e))
	);
}

/** Whether a file's name ends in one of `accept`'s extensions, in any case, after a base name. */
export function nameAccepted(name: string, accept: readonly string[]): boolean {
	const lower = name.toLowerCase();
	return accept.some((extension) => lower.length > extension.length && lower.endsWith(extension));
}

/**
 * Throws on a form the admin couldn't use: a malformed choice field, a file field without a valid
 * `accept`, an unknown format, or a malformed `suggest.html` or `suggest.translationOf`.
 */
function assertForm(kind: string, form: ProviderForm): void {
	const fail = (problem: string) => {
		throw new Error(`fluximporter: source provider "${kind}": ${problem}`);
	};
	if (form.format !== undefined && !(SOURCE_FORMATS as readonly unknown[]).includes(form.format)) {
		fail(`its form's format ${JSON.stringify(form.format)} isn't a source format`);
	}
	const html: unknown = form.suggest?.html;
	if (
		html !== undefined &&
		!(
			Array.isArray(html) &&
			html.length <= SUGGEST_KEYS_MAX &&
			html.every((k) => typeof k === "string" && k !== "" && k.length <= SUGGEST_KEY_MAX)
		)
	) {
		fail(
			`its form's suggest.html isn't a list of at most ${SUGGEST_KEYS_MAX} keys of 1 to ${SUGGEST_KEY_MAX} characters`,
		);
	}
	const translationOf: unknown = form.suggest?.translationOf;
	if (
		translationOf !== undefined &&
		!(
			typeof translationOf === "string" &&
			translationOf !== "" &&
			translationOf.length <= TRANSLATION_OF_MAX
		)
	) {
		fail(`its form's suggest.translationOf isn't a key of 1 to ${TRANSLATION_OF_MAX} characters`);
	}
	const names = new Set((form.fields ?? []).map((f) => f.name));
	for (const field of form.fields ?? []) {
		if (field.type === "file" && !isAcceptList(field.accept)) {
			fail(
				`the file field ${JSON.stringify(field.name)} needs accept: 1 to ${ACCEPT_MAX} extensions, each "." and 1 to 10 of a-z and 0-9`,
			);
		}
		if (field.type === "credential") assertCredentialField(field, fail);
		if (field.type !== "choice") continue;
		const what = `the choice field ${JSON.stringify(field.name)}`;
		const { choices } = field;
		if (choices?.valueType !== undefined && !["text", "number"].includes(choices.valueType)) {
			fail(`${what} has a valueType other than "text" or "number"`);
		}
		if (choices?.options !== undefined) {
			if (choices.route !== undefined) {
				fail(`${what} needs exactly one of choices.route and choices.options`);
			}
			assertOptions(what, choices.options, choices.valueType === "number", fail);
		} else if (typeof choices?.route !== "string" || choices.route === "") {
			fail(`${what} needs choices.route`);
			return;
		} else if (!ROUTE_NAME.test(choices.route)) {
			fail(`${what} has a route that isn't a plugin route name`);
		}
		if (choices.allowOther !== undefined && typeof choices.allowOther !== "boolean") {
			fail(`${what} has a choices.allowOther that isn't true or false`);
		}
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
	}
}

/** The kinds and profiles a `credential` field may name (connectors.md §2.8). */
const CREDENTIAL_FIELD_KINDS: readonly string[] = ["oauth2-client", "oauth2-code"];
const CREDENTIAL_FIELD_PROFILES: readonly string[] = ["generic", "google", "shopify"];

/** Throws on a credential field without OAuth kinds, or with a profile no kind has. */
function assertCredentialField(field: ProviderFormField, fail: (problem: string) => void): void {
	const what = `the credential field ${JSON.stringify(field.name)}`;
	const kinds: unknown = field.kinds;
	if (
		!Array.isArray(kinds) ||
		kinds.length === 0 ||
		!kinds.every((k) => CREDENTIAL_FIELD_KINDS.includes(k as string))
	) {
		fail(`${what} needs kinds: one or more of "oauth2-client" and "oauth2-code"`);
	}
	if (field.profile !== undefined && !CREDENTIAL_FIELD_PROFILES.includes(field.profile)) {
		fail(`${what} has a profile other than "generic", "google" or "shopify"`);
	}
}

/**
 * Throws on static options the admin couldn't list: not 1 to 50 `{ value, label }` items, a value
 * not of the field's type (a whole number, or text of at most 1,000 characters without NUL, which
 * the select's "Other…" uses), a label that isn't text of 1 to 1,000 characters, or a value given
 * twice.
 */
function assertOptions(
	what: string,
	options: unknown,
	number: boolean,
	fail: (problem: string) => void,
): void {
	if (!Array.isArray(options) || options.length === 0 || options.length > OPTIONS_MAX) {
		fail(`${what} has choices.options that isn't a list of 1 to ${OPTIONS_MAX} items`);
		return;
	}
	const seen = new Set<string | number>();
	for (const option of options as unknown[]) {
		const { value, label } = (
			typeof option === "object" && option !== null ? option : {}
		) as Record<string, unknown>;
		const fits = number
			? Number.isInteger(value)
			: typeof value === "string" && value.length <= OPTION_TEXT_MAX && !value.includes("\u0000");
		const labelled = typeof label === "string" && label !== "" && label.length <= OPTION_TEXT_MAX;
		if (!fits || !labelled) {
			fail(
				`${what} has an option that isn't { value: ${number ? "whole number" : "text"}, label: text }`,
			);
		}
		if (seen.has(value as string | number)) {
			fail(`${what} gives the option value ${JSON.stringify(value)} twice`);
		}
		seen.add(value as string | number);
	}
}
