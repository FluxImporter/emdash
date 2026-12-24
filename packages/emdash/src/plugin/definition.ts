import type { PluginRoute, PluginStorageConfig } from "emdash";
import { definePlugin } from "emdash";
import { FLUX_IMPORTER_ID, FLUX_IMPORTER_VERSION } from "../meta.js";
import {
	type FluxImporterExtensions,
	type OAuthProtocol,
	providerRegistry,
	type SettingField,
	type SourceProviders,
} from "../sources/provider.js";
import { MCP_TOOLS } from "./mcp.js";
import { bindPresets, loadPresets } from "./presets.js";
import { checkPushHooks } from "./push-sources.js";
import { RETENTION_DAYS_DEFAULT } from "./retention.js";
import { PERMISSION, routes } from "./routes.js";
import { activate, CRON_HOOK_TIMEOUT_MS, cronHook } from "./scheduler.js";
import { bindPush, bindSourceProviders } from "./services.js";

export type FluxImporterOptions = Record<string, never>;

/** The `aiProvider` description: what a suggestion sends (M6d spec "Disclosure text"). */
const AI_DISCLOSURE =
	"When set, Suggest mapping sends to this provider: the target collection's name and label; the names, labels, types, required flags and short option lists of the fields name matching did not settle; the column or path names of the sample; and up to 5 sample records, each value cut to 200 characters, fewer when the data is large. With Anthropic, the SDK also sends its client details (SDK version, OS, runtime). It never sends IDs, source URLs, credentials or user details. The provider's own data policy applies. At most 30 suggestions an hour use the provider; name matching is always available.";
/** The `aiApiKey` description (spec Ruling 67). */
const AI_KEY_DESCRIPTION =
	"The key for the provider above. Stored encrypted; needs EMDASH_ENCRYPTION_KEY. Clear it here to remove it. Use a key you can revoke, with a spending limit: with claude-opus-5-5 one suggestion can cost up to about $0.40, billed even when it times out.";

/**
 * Every field a query filters or sorts on is indexed (plugin storage rejects others,
 * `emdash` src/plugins/storage-query.ts:113-127). `jobs.uploadId` and `jobs.sourceUploadId` let a
 * finished job check whether another job still needs its staged file (or the workbook an XLSX
 * job was converted from) before deleting it. `media` is the site-wide media map; its
 * `jobId` and `mediaId` indexes let a job's own media be listed (M5 rollback, audit).
 * `journal` holds what each real job changed, one row per (job, entry), read newest first by a
 * rollback (`["jobId", "seq"]`); `journalMedia` the media items each job's uploads created (M5a).
 * `templates` holds saved templates (M6a): `name` serves the uniqueness check, `collection` the
 * listing filter, `owner` with `collection` the shared-owner warning; `jobs`
 * `["templateId", "createdAt"]` lists a template's jobs newest first. `schedules` holds the
 * schedules (M6b): `name` serves the uniqueness check, `templateId` and `sourceId` the in-use
 * checks of `templates/delete` and `sources/delete`; `jobs` `["scheduled", "status", "createdAt"]`
 * serves the pump's finalization and batch queries, `["feedSourceId", "status"]` the busy check
 * (plan Ruling 2). `jobs` `["dryRun", "createdAt"]` serves `jobs/summaries` and
 * `jobs/clear-dry-runs` (M7b), built by EmDash at its first scheduler tick (Fact V3). `records`
 * `["jobId", "facet", "seq"]` serves `jobs/records`' `facet` filter (Preview's "Will change" and
 * "Warnings"): plugin storage filters on indexed fields only, and one combined field keeps it to
 * one more index on `_plugin_storage`, whose indexes cover every plugin's rows. `records`
 * `["entryId", "updatedAt"]` serves `entries/info` (Task 35): an entry's rows, newest first.
 */
export const STORAGE = {
	jobs: {
		indexes: [
			"status",
			"createdAt",
			"uploadId",
			"sourceUploadId",
			["templateId", "createdAt"],
			["scheduled", "status", "createdAt"],
			["feedSourceId", "status"],
			["dryRun", "createdAt"],
		],
	},
	templates: { indexes: ["name", "collection", "owner"] },
	records: {
		indexes: [
			"jobId",
			["jobId", "status"],
			["jobId", "seq"],
			["jobId", "status", "seq"],
			["jobId", "sourceKey"],
			["jobId", "facet", "seq"],
			["entryId", "updatedAt"],
		],
	},
	// M5c: the missing phase pages an owner's links in the template's collection and locale.
	// Task 41: the child step and the cascade page the children a map wrote under a parent entry.
	links: { indexes: ["entryId", ["owner", "collection", "locale"], "parent"] },
	sources: { indexes: ["name", "createdAt"] },
	media: { indexes: ["jobId", "mediaId"] },
	journal: { indexes: ["jobId", ["jobId", "seq"]] },
	journalMedia: { indexes: ["jobId", ["jobId", "seq"]] },
	schedules: { indexes: ["name", "templateId", "sourceId"] },
	// Wave 5 push (connectors.md §11.4): append-only hint rows keyed `<sourceId>:<seq>`. `sourceId`
	// serves the indexed count after a drain, `["sourceId", "seq"]` the pages, drains and sweep.
	pushHints: { indexes: ["sourceId", ["sourceId", "seq"]] },
} satisfies PluginStorageConfig;

/** The core's settings; an extension's are added after them (`extensions.admin.settings`). */
const SETTINGS = {
	credentials: {
		type: "secret",
		label: "Credentials",
		description:
			"Header credentials for URL sources and multi-line secrets such as private keys, managed through the credentials routes (one encrypted JSON object). Saving other text here removes every credential.",
	},
	retentionDays: {
		type: "number",
		label: "Keep import logs for (days)",
		description:
			"Job records and staged source files older than this are deleted hourly. 0 deletes them at the next hourly run.",
		default: RETENTION_DAYS_DEFAULT,
		min: 0,
		max: 3650,
	},
	// M6d: mapping suggestions (spec "Settings"); the defaults are applied at read.
	aiProvider: {
		type: "select",
		label: "Mapping suggestions",
		description: AI_DISCLOSURE,
		options: [
			{ value: "none", label: "None (name matching only)" },
			{ value: "anthropic", label: "Anthropic (Claude)" },
			{ value: "openai-compatible", label: "OpenAI-compatible endpoint" },
		],
		default: "none",
	},
	aiApiKey: {
		type: "secret",
		label: "Provider API key",
		description: AI_KEY_DESCRIPTION,
	},
	aiModel: {
		type: "string",
		label: "Model",
		description:
			"Leave empty to use claude-opus-5-5 with Anthropic. Required for an OpenAI-compatible endpoint, as that endpoint names it.",
		default: "",
	},
	aiBaseUrl: {
		type: "url",
		label: "OpenAI-compatible base URL",
		description:
			"Only for an OpenAI-compatible endpoint: the URL before /chat/completions. Must be https on a public host. The endpoint must support JSON-schema response formats.",
		placeholder: "https://api.example.com/v1",
	},
} satisfies Record<string, SettingField>;

/** The core's admin entry and pages; an extension may replace the entry and append pages. */
const ADMIN_ENTRY = "@fluximporter/emdash/admin";
const ADMIN_PAGES = [
	{ path: "/imports", label: "Imports", icon: "clock-counter-clockwise", group: "Imports" },
	{ path: "/import", label: "New import", icon: "upload-simple", group: "Imports" },
];

/** The permissions an extension route may require: both Admin-only in @emdash-cms/auth. */
const EXTENSION_PERMISSIONS: readonly string[] = [PERMISSION, "plugins:manage"];

/** Throws on a public extension route or one that requires anything but an Admin permission. */
function assertAdminRoute(name: string, route: PluginRoute): void {
	if (route.public) throw new Error(`fluximporter: the route "${name}" may not be public`);
	const { permission } = route;
	if (permission !== undefined && !EXTENSION_PERMISSIONS.includes(permission)) {
		throw new Error(
			`fluximporter: the route "${name}" may require only import:execute or plugins:manage, not "${permission}"`,
		);
	}
}

/** Throws when an extension names something the core already has. */
function assertFree(what: string, names: Iterable<string>, core: Iterable<string>): void {
	const taken = new Set(core);
	for (const name of names) {
		if (taken.has(name)) throw new Error(`fluximporter: the ${what} "${name}" is the core's`);
	}
}

/**
 * Each choice field asks one of the extension's own routes (connectors.md §2.8), never a core
 * route, which would get the typed secrets.
 */
function assertChoiceRoutes(providers: SourceProviders, extensionRoutes: readonly string[]): void {
	for (const provider of providers.values()) {
		for (const field of provider.form?.fields ?? []) {
			const route = field.type === "choice" ? field.choices?.route : undefined;
			if (route !== undefined && !extensionRoutes.includes(route)) {
				throw new Error(
					`fluximporter: source provider "${provider.kind}": the choice field ${JSON.stringify(field.name)} asks ${JSON.stringify(route)}, which isn't one of the extension's routes`,
				);
			}
		}
	}
}

const OAUTH_FUNCTIONS = [
	"fixedScope",
	"issuer",
	"authorizeUrl",
	"exchange",
	"refresh",
	"clientCredentials",
	"require",
] as const;

/**
 * The extension's OAuth protocol (connectors.md §10), checked once: its required functions and
 * its profiles. Frozen, so a request can't swap a function.
 */
function checkOAuth(oauth: OAuthProtocol | undefined): OAuthProtocol | undefined {
	if (oauth === undefined) return undefined;
	for (const name of OAUTH_FUNCTIONS) {
		if (typeof oauth[name] !== "function") {
			throw new Error(`fluximporter: the OAuth protocol has no ${name} function`);
		}
	}
	for (const name of ["verifyCallback", "revoke"] as const) {
		if (oauth[name] !== undefined && typeof oauth[name] !== "function") {
			throw new Error(`fluximporter: the OAuth protocol's ${name} isn't a function`);
		}
	}
	const profiles = oauth.profiles as Partial<OAuthProtocol["profiles"]> | undefined;
	const known = ["generic", "google", "shopify"];
	for (const kind of ["oauth2-client", "oauth2-code"] as const) {
		const list = profiles?.[kind];
		if (!Array.isArray(list) || !list.every((p) => known.includes(p))) {
			throw new Error(
				`fluximporter: the OAuth protocol's ${kind} profiles aren't a list of profiles`,
			);
		}
	}
	return Object.freeze({ ...oauth });
}

/**
 * The plugin. `extensions` comes only from code: a package that wraps this one (Flux Importer
 * Pro) passes its source providers, routes and admin additions here, as EmDash passes only the
 * JSON-serialisable `options`.
 */
export function createPlugin(
	_options: FluxImporterOptions = {},
	extensions: FluxImporterExtensions = {},
) {
	const providers = providerRegistry(extensions.sourceProviders);
	// Checked once: an invalid preset file is left out with a warning (design appendix §2.2).
	const presets = loadPresets(extensions.presets);
	const extraRoutes = extensions.routes ?? {};
	const extraPages = extensions.admin?.pages ?? [];
	const extraSettings = extensions.admin?.settings ?? {};
	assertFree("route", Object.keys(extraRoutes), Object.keys(routes));
	for (const [name, route] of Object.entries(extraRoutes)) assertAdminRoute(name, route);
	assertChoiceRoutes(providers, Object.keys(extraRoutes));
	assertFree(
		"admin page",
		extraPages.map((p) => p.path),
		ADMIN_PAGES.map((p) => p.path),
	);
	assertFree("setting", Object.keys(extraSettings), Object.keys(SETTINGS));
	// Only the settings an extension declares are readable by its providers.
	const settingKeys = new Set(Object.keys(extraSettings));
	const oauth = checkOAuth(extensions.oauth);
	// Wave 5 push: receivers for registered kinds only, and the source hooks (connectors.md §11.6).
	const push = checkPushHooks(extensions, providers);
	// Each route and cron call reaches the services with this plugin's providers. An extension
	// route keeps its own permission (licence routes need plugins:manage), else the core's.
	const bound: Record<string, PluginRoute> = {};
	for (const [name, route] of Object.entries({ ...routes, ...extraRoutes })) {
		bound[name] = {
			...route,
			// A public route (Task 33's push trigger, the OAuth callback, push) is checked by its
			// own token or state, never a role.
			...(route.public ? {} : { permission: route.permission ?? PERMISSION }),
			handler: (ctx) =>
				route.handler(
					bindPresets(
						bindPush(bindSourceProviders(ctx, providers, settingKeys, oauth), push),
						presets,
					),
				),
		};
	}
	return definePlugin({
		id: FLUX_IMPORTER_ID,
		version: FLUX_IMPORTER_VERSION,
		// The content and schema capabilities are declared for disclosure on the admin plugins
		// page. The importer reads and writes content, adds the flux_source_id field and creates
		// fields for schema/apply through the trusted runtime (withEmDashRuntime), not through
		// ctx.content, so these do not gate any call it makes; plugins have no schema-writing
		// capability to declare. The other two gate calls the importer makes: taxonomies:write
		// gives ctx.taxonomies, which reads taxonomies, terms and entry terms and creates missing
		// terms (createTerm, the only sanctioned way to create one); bylines:read gives
		// ctx.bylines, whose list is the only way to look bylines up. Entries are assigned their
		// terms, references and bylines through the runtime's content writes. media:write is
		// declared for disclosure too: image and file fields are uploaded through the runtime's
		// handleMediaUpload, not ctx.media. network:request:unrestricted (M6d) is declared for
		// disclosure: fluximporter fetches Admin-supplied URLs on any public host (URL sources,
		// media, and the AI provider's base URL), all with the runtime's own fetch() behind the
		// plugin's SSRF guard in src/sources/net.ts. ctx.http is not used, so the capability gates
		// nothing here (M6d spec Rulings 42, 48, 49). It also lets plugin admin pages load images
		// from any host. content:restore (M5c) is declared for disclosure
		// too: a rollback of the missing phase restores trashed entries through the runtime's
		// handleContentRestore, not ctx.content (emdash src/plugins/manifest-schema.ts:37).
		// users:read (M6b) gates ctx.users, used for one check only: before each scheduled launch,
		// the user who armed the schedule must still exist and hold import:execute (spec Ruling
		// 43). It cannot see whether a user is disabled (spec F13).
		// email:send (Task 31) gates ctx.email, used only to email the addresses an Administrator
		// lists on a schedule: a summary of its runs and alerts when one fails or it pauses
		// itself. Nothing is sent without such a list, and sending needs an email provider in
		// Settings → Email; without one, each notification is recorded as not sent.
		capabilities: [
			"content:read",
			"content:write",
			"content:publish",
			"content:restore",
			"schema:read",
			"taxonomies:write",
			"bylines:read",
			"media:write",
			"users:read",
			"network:request:unrestricted",
			"email:send",
		],
		storage: STORAGE,
		routes: bound,
		// Eight routes as MCP tools: M6c's six and M6d's list_sources and list_schedules. An
		// Administrator enables them once ("Agent access"); tokens need mcp:tools:fluximporter or
		// mcp:tools, and the routes still need Admin.
		mcp: { tools: MCP_TOOLS },
		admin: {
			// M7a: trusted React pages. `entry` equals the descriptor's `adminEntry`, and the
			// module's `pages` export keys the same paths (docs "React admin extensions":
			// https://docs.emdashcms.com/plugins/creating-native-plugins/react-admin/). M7b: the
			// Imports home, then the wizard as New import, in one "Imports" sidebar folder; the home
			// comes first, so the plugin's root opens it (Fact V1).
			entry: extensions.admin?.entry ?? ADMIN_ENTRY,
			pages: [...ADMIN_PAGES, ...extraPages],
			settingsSchema: { ...SETTINGS, ...extraSettings },
		},
		hooks: {
			"plugin:activate": async (_event, ctx) => {
				await activate(ctx);
			},
			cron: {
				timeout: CRON_HOOK_TIMEOUT_MS,
				handler: (event, ctx) =>
					cronHook(event, bindPush(bindSourceProviders(ctx, providers, settingKeys, oauth), push)),
			},
		},
	});
}
