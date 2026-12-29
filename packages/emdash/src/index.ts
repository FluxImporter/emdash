import type { PluginDescriptor } from "emdash";
import { FLUX_IMPORTER_ID, FLUX_IMPORTER_VERSION } from "./meta.js";
import { createPlugin, type FluxImporterOptions } from "./plugin/definition.js";

export { type FluxImporterRoutesOptions, fluxImporterRoutes } from "./astro/integration.js";
export {
	type PresetFile,
	type PresetRole,
	type PresetVariant,
	presetProblems,
} from "./engine/presets.js";
export { FLUX_IMPORTER_ID, FLUX_IMPORTER_VERSION } from "./meta.js";
export {
	type CredentialInfo,
	type CredentialSettings,
	OAUTH_FIXED_SCOPES,
	type OAuthClientFields,
	type OAuthCodeFields,
	type OAuthProfile,
	type OAuthTokens,
	oauthIdentity,
	type StoredCredential,
	setOAuthTokens,
} from "./plugin/credentials.js";
export {
	OAUTH_CODE_TTL_MS,
	OAUTH_MAX_STATES,
	OAUTH_STATE_TTL_MS,
	type OAuthResult,
	type OAuthStateRecord,
	oauthRedirectUri,
} from "./plugin/oauth/state.js";
export {
	createTokenSource,
	OAUTH_LOCK_MS,
	OAUTH_TOKEN_SKEW_MS,
	OAUTH_WAIT_MS,
	OAUTH_WRITE_MARGIN_MS,
	openTokenSource,
	type TokenDeps,
} from "./plugin/oauth/tokens.js";
export { createFileReader, providerRouteError, readPickerInput } from "./plugin/pickers.js";
export { PUSH_HEADERS, PUSH_MAX_BYTES } from "./plugin/push-route.js";
export type { FetchLimits, LastFetch } from "./sources/fetcher.js";
export {
	createExtensionFetch,
	type ExtensionFetch,
	type ExtensionFetchInit,
	RequestNotSentError,
} from "./sources/net.js";
export {
	type AdminPage,
	type DownloadHeaders,
	type DownloadHeadersInput,
	extensionKv,
	type FluxImporterExtensions,
	type HookSource,
	OAuthInvalidGrant,
	type OAuthProtocol,
	type PickerAnswer,
	type PickerItem,
	PROVIDER_TOTAL_MS_MAX,
	type ProviderChoices,
	type ProviderContext,
	ProviderError,
	type ProviderFetchInput,
	type ProviderFetchResult,
	type ProviderFileValue,
	type ProviderForm,
	type ProviderFormField,
	type ProviderPush,
	type ProviderSuggest,
	type PushReceiver,
	type PushSecretRef,
	type RefreshedLink,
	type RefreshInput,
	type SettingField,
	type SourceDeletedInput,
	type SourceProvider,
	type SourceSavedInput,
	type TokenAnswer,
	type TokenSource,
} from "./sources/provider.js";
export { headerNames, recordOfRow } from "./sources/xlsx.js";
export { createPlugin, type FluxImporterOptions };

export function fluxImporter(
	options: FluxImporterOptions = {},
): PluginDescriptor<FluxImporterOptions> {
	return {
		id: FLUX_IMPORTER_ID,
		version: FLUX_IMPORTER_VERSION,
		format: "native",
		entrypoint: "@fluximporter/emdash",
		// The React admin module Astro bundles; matches the runtime's `admin.entry`.
		adminEntry: "@fluximporter/emdash/admin",
		options,
	};
}

/** The default export is the descriptor factory too: `import fluxImporter from "@fluximporter/emdash"`. */
export default fluxImporter;
