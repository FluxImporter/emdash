import { z } from "astro/zod";
import type { ActorInfo, PluginRoute, RouteContext } from "emdash";
import { PluginRouteError, pluginResponse, ulid } from "emdash";
import { allowPrivateNetwork, isDev } from "../astro/config.js";
import { readFence } from "../emdash/fence.js";
import { resolveSiteLocale, resolveTranslationLocale } from "../emdash/locale.js";
import { listSchemaFields, readSuggestCollection } from "../emdash/schema.js";
import { pluginCollections } from "../emdash/storage.js";
import { readSiteTimezone } from "../emdash/timezone.js";
import { isUploadId } from "../emdash/uploads.js";
import { JobError, withoutPlannedTerms } from "../engine/jobs.js";
import type { KvCollection } from "../engine/ports.js";
import { createRollback } from "../engine/rollback.js";
import { MAX_UPDATE_FIELDS, OWNER_PATTERN, OWNER_RULE } from "../engine/template.js";
import {
	type JobStatus,
	MIN_RECORDS_MAX,
	ONLY_KEY_MAX,
	type RecordStatus,
} from "../engine/types.js";
import { extensionFetch } from "../sources/net.js";
import { PAGING_MAX_PAGES, PAGING_MAX_SIZE } from "../sources/paging.js";
import {
	type OAuthProtocol,
	type ProviderForm,
	SOURCE_KIND,
	type SourceProviders,
} from "../sources/provider.js";
import { SOURCE_FORMATS, XLSX_MAX_ROWS } from "../sources/reader.js";
import {
	type AgentDeps,
	agentError,
	importDryRun,
	PLAN_SOURCE_MISSING_MESSAGE,
	planJob,
	readJobStatus,
	startFromDryRun,
	stepAgentJob,
} from "./agent.js";
import { callProvider } from "./ai/provider.js";
import { newId } from "./clock.js";
import {
	CREDENTIAL_NAME,
	deleteCredential,
	FORBIDDEN_HEADERS,
	HEADER_NAME,
	HEADER_VALUE,
	listCredentials,
	type OAuthCredentialInput,
	SECRET_VALUE,
	setCredential,
} from "./credentials.js";
import { clearDryRuns } from "./dry-runs.js";
import { ENTRY_INFO_MAX_IDS, entriesInfo } from "./entry-info.js";
import { resolveJobTemplate } from "./job-templates.js";
import { remarkAfterJob } from "./launch.js";
import { NOTIFY_MAX_RECIPIENTS, recipientsProblem } from "./notify.js";
import { grantRevoker, oauthRoutes, type SignInDeps } from "./oauth/routes.js";
import { oauthRedirectUri } from "./oauth/state.js";
import { schedulesOverview, sourcesOverview } from "./overviews.js";
import {
	type ApplyPresetDeps,
	applyPresetRequest,
	available as availablePresets,
	boundPresetsOf,
	listPresets,
	type Presets,
} from "./presets.js";
import { type PushPins, pushUnpinnedKeys } from "./push-pin.js";
import { pushRoute } from "./push-route.js";
import {
	type PushHooks,
	pushStatus,
	receiverOf,
	revokePreviousSecret,
	rotatePushSecret,
} from "./push-sources.js";
import { withRuntime } from "./runtime.js";
import {
	armPump,
	createSchedule,
	createTriggerToken,
	cronOf,
	deleteSchedule,
	draftSchedulesOnSave,
	inUse,
	keepPin,
	listSchedules,
	MAX_SCHEDULES,
	openRollback,
	pauseSchedule,
	pumpDrives,
	type RunDeps,
	reconcile,
	reopenScheduled,
	revokeTriggerToken,
	runSchedule,
	type ScheduleDeps,
	type ScheduleRow,
	schedulesCollection,
	schedulesUsing,
	sourcePinOf,
	sourceWarnings,
	TRIGGER_BODY_MAX_BYTES,
	TRIGGER_HEADER,
	templateWarnings,
	triggerSchedule,
	UNFINISHED,
	updateSchedule,
	withRollback,
} from "./schedules.js";
import { APPLY_FIELD_TYPES, applySchema, MAX_APPLY_FIELDS } from "./schema-apply.js";
import {
	changeJob,
	getJob,
	jobLogCsv,
	listJobSummaries,
	listJobs,
	listRecords,
	nextBatch,
	PASTE_MAX_BYTES,
	SAMPLE_MAX,
	ServiceError,
	stagePaste,
	XLSX_PASTE_MESSAGE,
} from "./service.js";
import {
	boundOAuthOf,
	boundProvidersOf,
	boundPushOf,
	buildServices,
	contextSourceOf,
	coreNet,
	createJobFrom,
	runtimeUploadStorage,
	type Services,
} from "./services.js";
import {
	clearLastImport,
	createSource,
	deleteSource,
	fetchSource,
	getSource,
	listSources,
	noteFetchRecords,
	pagedSourceOf,
	providerContext,
	type SourceRow,
	stagedFileOf,
	updateSourceReplacing,
} from "./sources.js";
import { type SuggestDeps, suggestMapping } from "./suggest.js";
import { redact, step, summarize } from "./summaries.js";
import { exportTemplate, importTemplate } from "./template-files.js";
import {
	createTemplate,
	deleteTemplate,
	dismissPublishWarning,
	getTemplate,
	listTemplates,
	siteCheck,
	TEMPLATE_DESCRIPTION_MAX,
	TEMPLATE_NAME_RULE,
	type TemplateDeps,
	templateNameProblem,
	templatesCollection,
	updateTemplate,
} from "./templates.js";
import { sampleImport } from "./xlsx.js";

/**
 * Every core route requires Admin (`import:execute` is level 50 in @emdash-cms/auth); so does an
 * extension route that sets no permission of its own.
 */
export const PERMISSION = "import:execute";

const JOB_STATUSES = [
	"created",
	"running",
	"paused",
	"completed",
	"cancelled",
	"failed",
] as const satisfies readonly JobStatus[];
const RECORD_STATUSES = [
	"writing",
	"created",
	"updated",
	"unchanged",
	"locked",
	"conflict",
	"failed",
	"planned",
	"filtered",
	"reverted",
	"removed",
] as const satisfies readonly RecordStatus[];

const jobId = z.string().regex(/^[0-9A-Za-z_-]{1,64}$/, "Invalid job ID");
const sourceId = z.string().regex(/^[0-9A-Za-z_-]{1,64}$/, "Invalid source ID");
const sourceName = z.string().min(1).max(100);
const sourceUrl = z.string().min(1).max(2048);
const sourceKind = z
	.string()
	.regex(SOURCE_KIND, "Source kinds are 1-64 characters from a-z, 0-9 and -");
/** A provider's source config; its provider's `parseConfig` checks it. */
const sourceConfig = z.record(z.string(), z.unknown());
const credentialName = z
	.string()
	.regex(CREDENTIAL_NAME, "Credential names are 1-64 characters from a-z, 0-9 and -");
const headerName = z
	.string()
	.regex(HEADER_NAME, "The header must be a valid HTTP header name")
	.refine((h) => !FORBIDDEN_HEADERS.has(h.toLowerCase()), "This header cannot hold a credential");
const secretValue = z
	.string()
	.regex(
		SECRET_VALUE,
		"Secrets are 1-16,384 characters, without control characters other than tab and line breaks",
	);
const headerValue = z
	.string()
	.regex(HEADER_VALUE, "Header values are 1-4,096 printable ASCII characters, without CR or LF");
const uploadId = z.string().refine(isUploadId, "Invalid upload ID");
const cursor = z.string().min(1).max(1024).optional();
const byId = z.object({ id: jobId });

/** `jobs/summaries` (M7b): real imports by default, or dry runs, of one status or all, a page at a time. */
export const JOB_SUMMARIES_INPUT = z
	.object({ dryRun: z.boolean().optional(), status: z.enum(JOB_STATUSES).optional(), cursor })
	.strict();

const format = z.enum(SOURCE_FORMATS);
const templateId = z.string().regex(/^[0-9A-Za-z_-]{1,64}$/, "Invalid template ID");
/** Checked as the service stores it (NFC); the service normalises (spec "Names"). */
const templateName = z
	.string()
	.refine((name) => templateNameProblem(name) === null, TEMPLATE_NAME_RULE);
/** A schedule's name: the rule of a template's name (M6a "Names"), in schedule wording. */
const SCHEDULE_NAME_RULE =
	"A schedule name is 1-100 characters, with no leading or trailing whitespace and no control or format characters";
const scheduleName = z
	.string()
	.refine((name) => templateNameProblem(name) === null, SCHEDULE_NAME_RULE);
const templateDescription = z.string().max(TEMPLATE_DESCRIPTION_MAX);
/** Required on update and delete (spec Rulings 6, 37): the service accepts none at runtime. */
const templateRevision = z.number().int().min(1);
/** The import route's `owner` override: the rule of `rules.owner` (spec "Export file format"). */
const templateOwner = z.string().regex(OWNER_PATTERN, OWNER_RULE);
/**
 * The import route's `remap`: the answers of the re-map step (engine/remap.ts, template-format.md
 * §6). Names are checked when the re-mapped template is, so a bad one is an `INVALID_TEMPLATE`
 * problem at its path.
 */
const remapName = z.string().min(1).max(200);
const remapFields = z.record(
	z.string(),
	z.union([
		remapName,
		z.null(),
		z.object({ to: remapName, mapping: z.record(z.string(), z.unknown()) }),
	]),
);
const templateRemap = z.object({
	collection: remapName,
	locale: remapName,
	fields: remapFields,
	taxonomies: z.record(z.string(), z.union([remapName, z.null()])).optional(),
	updateFields: z.array(remapName).min(1).max(MAX_UPDATE_FIELDS).optional(),
	// Task 42: each child map's destination, or null to drop it (§6 "Child maps").
	children: z
		.record(
			z.string(),
			z.union([
				z.null(),
				z.object({
					collection: remapName,
					locale: remapName.optional(),
					fields: remapFields,
					parent: remapName,
				}),
			]),
		)
		.optional(),
});
/**
 * The template's `sourceSchema` (engine/template.ts) rebuilt with astro/zod, a different Zod
 * than the engine's; definition.test.ts checks both accept and reject the same blocks.
 */
const pagingParam = z.string().min(1);
const maxPages = z.number().int().min(1).max(PAGING_MAX_PAGES).optional();
/** As engine/template.ts `exactObject`: each unknown key at its own path. */
function exactObject<Shape extends z.ZodRawShape>(shape: Shape) {
	// Typed as the strict object it acts as: the check refuses every other key.
	const strict = z.object(shape).strict();
	return z
		.object(shape)
		.loose()
		.superRefine(
			(value, ctx) => {
				for (const key of Object.keys(value)) {
					if (!Object.hasOwn(shape, key)) {
						ctx.addIssue({ code: "custom", path: [key], message: `Unknown key "${key}"` });
					}
				}
			},
			{ when: (payload) => typeof payload.value === "object" && payload.value !== null },
		) as unknown as typeof strict;
}
const paging = z.discriminatedUnion("kind", [
	exactObject({ kind: z.literal("link"), maxPages }),
	exactObject({ kind: z.literal("next"), path: z.string().min(1), maxPages }),
	exactObject({
		kind: z.literal("page"),
		param: pagingParam,
		start: z.number().int().min(0).optional(),
		maxPages,
	}),
	exactObject({
		kind: z.literal("offset"),
		param: pagingParam,
		size: z.number().int().min(1).max(PAGING_MAX_SIZE),
		sizeParam: pagingParam.optional(),
		maxPages,
	}).refine((o) => o.sizeParam !== o.param, {
		message: "sizeParam must differ from param",
		path: ["sizeParam"],
	}),
]);
const source = z
	.object({
		format: format.default("csv"),
		records: z.string().min(1).optional(),
		sheet: z.union([z.string().min(1).max(100), z.number().int().min(1)]).optional(),
		headerRow: z.number().int().min(1).max(XLSX_MAX_ROWS).optional(),
		filter: z.string().min(1).optional(),
		paging: paging.optional(),
	})
	.strict()
	.refine((s) => s.paging === undefined || s.format === "json" || s.format === "jsonl", {
		message: "source.paging is only allowed for json and jsonl",
		path: ["paging"],
	})
	.refine((s) => s.paging?.kind !== "next" || s.format !== "jsonl", {
		message: 'A "next" kind reads its URL from a JSON document; use another kind for jsonl',
		path: ["paging", "kind"],
	});

/** A route's services: the caller is always the actor (`withServices` refuses a call without one). */
type RouteServices = Services & { actor: ActorInfo };

/** The saved-template services' dependencies for one request (M6a). */
function templateDeps(ctx: RouteContext<unknown>, { deps, runtime }: RouteServices): TemplateDeps {
	return {
		templates: templatesCollection(ctx.storage),
		links: deps.links,
		lookups: deps.lookups,
		lookupFields: (collection) => listSchemaFields(runtime.schemaRegistry, collection),
		resolveLocale: (locale) => resolveSiteLocale(locale),
		resolveTranslation: (sourceLocale, locale) => resolveTranslationLocale(sourceLocale, locale),
		siteTimezone: () => readSiteTimezone(),
		now: Date.now,
		newId,
	};
}

/** The suggestion route's dependencies for one request (M6d): no storage port (spec Ruling 32). */
function suggestDeps(ctx: RouteContext<unknown>, services: RouteServices): SuggestDeps {
	return {
		settings: ctx.settings,
		kv: ctx.kv,
		templates: templateDeps(ctx, services),
		readCollection: (collection) =>
			readSuggestCollection(services.runtime.schemaRegistry, collection),
		sampleUpload: (uploadId, source) =>
			sampleImport(services.deps, services.xlsx, uploadId, SAMPLE_MAX, source),
		getSource: async (id) => (await services.sources.sources.get(id)) ?? null,
		fetchSource: (id, force) => fetchSource(services.sources, id, force),
		allowPrivateNetwork: allowPrivateNetwork(),
		net: services.sources.net,
		callProvider,
		log: ctx.log,
		now: Date.now,
	};
}

/** `presets/apply`'s dependencies for one request (Wave 1 §2.3-§2.6). */
function presetDeps(services: RouteServices, presets: Presets): ApplyPresetDeps {
	return {
		presets,
		// Its `fetch` is guarded with the site's own net options, so `allowPrivateNetwork` applies.
		context: () => providerContext(services.sources.context, services.sources.net),
		sample: (uploadId, source) =>
			sampleImport(services.deps, services.xlsx, uploadId, SAMPLE_MAX, source),
		readCollection: (collection) =>
			readSuggestCollection(services.runtime.schemaRegistry, collection),
		taxonomies: () => services.deps.lookups.taxonomyDefs(),
	};
}

/**
 * After a save of `before`, moves each schedule still pinning it as an older core did (every
 * config key) to the push rule's pin of the saved source, when the save changed only keys push
 * owns (connectors.md §11.6), so turning push on or off warns and pauses nothing. A real change
 * moves nothing: the launch pauses as before. Nothing without push pins.
 */
async function keepOlderPins(
	ctx: RouteContext<unknown>,
	sources: Pick<KvCollection<SourceRow>, "get">,
	before: SourceRow | null,
	pins: PushPins | undefined,
): Promise<void> {
	if (pins === undefined || before === null) return;
	const after = await sources.get(before.id);
	if (after === null) return;
	const older = await sourcePinOf(before);
	const to = await sourcePinOf(after, pins);
	if (older === to || (await sourcePinOf(before, pins)) !== to) return;
	const schedules = schedulesCollection(ctx.storage);
	for (const row of await schedulesUsing(schedules, { sourceId: before.id }, MAX_SCHEDULES)) {
		if (row.sourcePin === older) {
			await keepPin(schedules, row.id, row.current?.jobId, older, to);
		}
	}
}

/** The schedule service's dependencies for one request (M6b). */
function scheduleDeps(ctx: RouteContext<unknown>, services: RouteServices): ScheduleDeps {
	const templates = templateDeps(ctx, services);
	return {
		schedules: schedulesCollection(ctx.storage),
		jobs: services.deps.jobs,
		templates: templates.templates,
		sources: services.sources.sources,
		cron: cronOf(ctx),
		templateProblems: async (template) => (await siteCheck(templates, template)).check.problems,
		now: Date.now,
		newId,
		warn: (message) => ctx.log.warn(message),
		siteUrl: siteUrlOf(ctx),
		pushPins: services.sources.push?.pins,
	};
}

/** The sign-in routes' dependencies for one request: the core's KV and the bound protocol. */
function signInDeps(ctx: RouteContext<unknown>): SignInDeps {
	const source = contextSourceOf(ctx, runtimeUploadStorage);
	const net = coreNet();
	return {
		kv: ctx.kv,
		settings: ctx.settings,
		protocol: source.oauth,
		context: () => providerContext(source, net),
		fetch: extensionFetch(net),
		siteUrl: siteUrlOf(ctx),
		dev: isDev(),
		warn: (message) => ctx.log.warn(message),
	};
}

/** `ctx.site.url` (EmDash's configured site address); undefined without one. */
function siteUrlOf(ctx: Pick<RouteContext<unknown>, "site">): string | undefined {
	// Read defensively: a context built by hand (a test, a queue handler) may lack `site`.
	const site = (ctx as { site?: { url?: unknown } }).site;
	return typeof site?.url === "string" && site.url !== "" ? site.url : undefined;
}

/** What a route needs to pause a schedule (spec Ruling 32). */
function scheduleWrites(ctx: RouteContext<unknown>) {
	return { schedules: schedulesCollection(ctx.storage), cron: cronOf(ctx), now: Date.now };
}

/**
 * Runs a side effect that follows a write that already succeeded: whatever it throws, before or
 * after it returns a promise, is dropped (preflight F11) and logged as `what` failed, its message
 * redacted (preflight F12). `fallback` is the answer then.
 */
async function bestEffort<T>(
	ctx: Pick<RouteContext<unknown>, "log">,
	what: string,
	run: () => Promise<T>,
	fallback: T,
): Promise<T> {
	try {
		return await run();
	} catch (e) {
		const message = e instanceof Error ? e.message : String(e);
		ctx.log.warn(`fluximporter: ${what} failed: ${redact(message)}`);
		return fallback;
	}
}

/** Maps service and job errors to HTTP errors; a source error's code goes in `details.code`. */
export function toRouteError(e: unknown): unknown {
	// EmDash's plugin storage throws its own InvalidCursorError (Fact V9); matched by name, so a
	// second copy of emdash in a bundle still matches (plan Ruling 1).
	if (e instanceof Error && e.name === "InvalidCursorError") {
		return new PluginRouteError(
			"INVALID_CURSOR",
			"The cursor is not valid; start again without it",
			400,
		);
	}
	if (e instanceof ServiceError) {
		return new PluginRouteError(e.code, e.message, e.status, e.details);
	}
	if (e instanceof JobError) {
		const status = e.code === "not_found" ? 404 : e.code === "invalid_transition" ? 409 : 400;
		const details = {
			...(e.details.length > 0 ? { problems: e.details } : {}),
			...(e.sourceCode === undefined ? {} : { code: e.sourceCode }),
		};
		const hasDetails = Object.keys(details).length > 0;
		return new PluginRouteError(
			e.code.toUpperCase(),
			e.message,
			status,
			hasDetails ? details : undefined,
		);
	}
	return e;
}

/** What the admin needs to offer OAuth 2.0 credentials (connectors.md §10.2), with Pro only. */
export interface OAuthAvailability {
	profiles: OAuthProtocol["profiles"];
	/** The redirect URL to register; null when the site's URL can't take one. */
	redirectUri: string | null;
}

/**
 * `sources/kinds`: each provider's kind, label (its form's, else the kind) and form, by kind;
 * and whether OAuth 2.0 credentials can be offered, with the redirect URL to register.
 */
export function sourceKinds(
	providers: SourceProviders = new Map(),
	oauth?: { protocol: OAuthProtocol | undefined; siteUrl: string | undefined; dev: boolean },
	push?: PushHooks,
): {
	kinds: {
		kind: string;
		label: string;
		form: ProviderForm | null;
		push?: { toggleField: string; unpinned: string[] };
	}[];
	oauth?: OAuthAvailability;
} {
	const kinds = [...providers.values()].map((p) => {
		// Wave 5: a kind with a push receiver names its toggle field, for the admin's push section.
		const receiver = receiverOf(push, p.kind);
		const pin = push?.pins[p.kind];
		return {
			kind: p.kind,
			label: p.form?.label ?? p.kind,
			form: p.form ?? null,
			// The keys push owns, which the admin leaves out of the pin as the core does (§11.6).
			...(receiver && pin
				? { push: { toggleField: receiver.toggleField, unpinned: pushUnpinnedKeys(pin) } }
				: {}),
		};
	});
	kinds.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
	const protocol = oauth?.protocol;
	// Left out without Pro, so the answer is the one older cores gave.
	if (!protocol) return { kinds };
	let redirectUri: string | null = null;
	try {
		if (oauth.siteUrl !== undefined) redirectUri = oauthRedirectUri(oauth.siteUrl, oauth.dev);
	} catch {
		// The admin shows the BAD_CONFIG message instead (oauth/start answers it).
	}
	return {
		kinds,
		oauth: {
			profiles: {
				"oauth2-client": [...protocol.profiles["oauth2-client"]],
				"oauth2-code": [...protocol.profiles["oauth2-code"]],
			},
			redirectUri,
		},
	};
}

/** Builds the engine's dependencies for one request and maps service errors to HTTP errors. */
async function withServices<T>(
	ctx: RouteContext<unknown>,
	run: (services: RouteServices) => Promise<T>,
): Promise<T> {
	if (!ctx.user) throw PluginRouteError.unauthorized("Importing requires a signed-in user");
	const actor: ActorInfo = { id: ctx.user.id, role: ctx.user.role, source: "api" };
	return withRuntime(async (runtime) => {
		const services = buildServices(ctx, runtime, actor);
		try {
			return await run({ ...services, actor });
		} catch (e) {
			throw toRouteError(e);
		}
	});
}

/**
 * The most bytes of JSON a route that takes a template reads (EmDash's `request.maxBytes`).
 * Without a `request` declaration EmDash reads a JSON body with no limit of its own (emdash
 * src/plugins/routes.ts:132-143), and Node's adapter allows 1 GiB. 2 MiB covers any
 * serialisation of a template under the 256 KiB `TEMPLATE_MAX_BYTES`, pretty-printed or with
 * `\uXXXX` escapes (about 3x). An inline template a job stores is already held to the 1 MiB
 * conditional-write cap, so no import that worked before is refused. `schema/apply` writes no
 * job, so a body over 2 MiB that it accepted before (a long `fields` list or an inline template)
 * is now 413 `INVALID_PLUGIN_REQUEST`, an accepted change (M6a spec, Amendments).
 */
export const TEMPLATE_BODY_MAX_BYTES = 2 * 1024 * 1024;

/**
 * The most bytes of JSON a `schedules/*` route reads (M6b review). Its largest input, an update
 * with every field and ten 254-character recipients (Task 31), is under 4 KiB; without a cap
 * EmDash reads a body of any size.
 */
export const SCHEDULE_BODY_MAX_BYTES = 16 * 1024;

/**
 * The most bytes of JSON `sources/create` and `sources/update` read. A source's config can hold a
 * query or a CA certificate: an ASCII 65,536-character CA or query fits, with room for JSON
 * escaping and the other fields.
 */
export const SOURCE_BODY_MAX_BYTES = 256 * 1024;

/** Caps a route's JSON body at `SOURCE_BODY_MAX_BYTES`. */
function withSourceBody<T>(r: PluginRoute<T>): PluginRoute<T> {
	return { ...r, request: { body: "json", maxBytes: SOURCE_BODY_MAX_BYTES } };
}

/** Caps a route's JSON body at `TEMPLATE_BODY_MAX_BYTES`; it stays an MCP-ready JSON POST route. */
function withTemplateBody<T>(r: PluginRoute<T>): PluginRoute<T> {
	return { ...r, request: { body: "json", maxBytes: TEMPLATE_BODY_MAX_BYTES } };
}

/**
 * `jobs/plan`'s body: text of at most 1 MiB (`PASTE_MAX_BYTES`), JSON-escaped, must fit with the
 * other arguments (spec Ruling 42). EmDash re-serializes the tool's arguments into this body. The
 * same 2 MiB as a template body (plan P7).
 */
export const PLAN_BODY_MAX_BYTES = TEMPLATE_BODY_MAX_BYTES;

function route<T>(
	input: z.ZodType<T>,
	handler: (ctx: RouteContext<T>) => Promise<unknown>,
): PluginRoute<T> {
	return { input, permission: PERMISSION, methods: ["POST"], handler };
}

/**
 * The agent routes' pace (spec "Input schemas"), shared by `jobs/plan` and `jobs/start`; each
 * field adds its own description (plan P7).
 */
const pace = {
	batchSize: z.number().int().min(1).max(500),
	budgetMs: z.number().int().min(500).max(25_000),
};

/**
 * The agent routes' inputs (spec "Input schemas"), which M6c's tools share (Task 5). Strict, so
 * a misspelt key is refused instead of ignored; described, because the descriptions are all an
 * agent sees; no transforms or defaults (plan Ruling 14). No `missing` or `journal` input
 * (spec Rulings 10, 29).
 */
export const PLAN_INPUT = z
	.object({
		templateId: templateId.describe("A saved template's id, from list_templates"),
		templateRevision: templateRevision
			.optional()
			.describe("Refuse with TEMPLATE_CHANGED unless the template is at this revision"),
		text: z
			.string()
			.min(1)
			.optional()
			.describe("The data, in the template's source format, at most 1 MiB"),
		sourceId: sourceId
			.optional()
			.describe("A URL source's id, given by the user or an administrator"),
		publish: z
			.boolean()
			.optional()
			// Kept as worded: a tool's text is in the MCP consent snapshot, and changing it disables
			// the tools on every site until an Administrator enables them again (spec F3). A
			// WordPress, Shopify or WooCommerce source's job defaults to false (§2.18.5, D43, D50); say
			// so with the next tool change.
			.describe("Publish written entries (default true); false keeps them as drafts"),
		batchSize: pace.batchSize
			.optional()
			.describe("Records per next_batch call, 1-500 (default 50); Cloudflare Workers does fewer"),
		budgetMs: pace.budgetMs
			.optional()
			.describe("Time per next_batch call in milliseconds, 500-25000 (default 4000)"),
	})
	.strict()
	.refine((input) => (input.text === undefined) !== (input.sourceId === undefined), {
		message: "Set exactly one of text and sourceId",
	});

export const START_INPUT = z
	.object({
		dryRunId: jobId.describe("The id of a completed dry run, from dry_run"),
		batchSize: pace.batchSize
			.optional()
			.describe("Records per next_batch call, 1-500 (default: the dry run's)"),
		budgetMs: pace.budgetMs
			.optional()
			.describe("Time per next_batch call in milliseconds, 500-25000 (default: the dry run's)"),
	})
	.strict();

export const STEP_INPUT = z
	.object({ id: jobId.describe("The job's id, from dry_run or start_import") })
	.strict();

export const STATUS_INPUT = z
	.object({
		id: jobId.describe("The job's id"),
		records: z
			.enum(RECORD_STATUSES)
			.optional()
			.describe("Also list up to 10 rows with this outcome"),
		cursor: cursor.describe("From the previous import_status call with the same records value"),
	})
	.strict();

/**
 * `templates/list` and `templates/get`'s inputs, which list_templates and get_template share
 * (M6c). Not strict: the REST routes have always stripped unknown keys, and so does the SDK.
 */
export const TEMPLATE_LIST_INPUT = z.object({
	collection: z
		.string()
		.min(1)
		.max(63)
		.optional()
		.describe("Only the templates that import into this collection (its slug)"),
	cursor: cursor.describe("From the previous list_templates call"),
});

export const TEMPLATE_GET_INPUT = z.object({
	id: templateId.describe("The template's id, from list_templates"),
});

/** `sources/overview`'s input, which list_sources shares (M6d). Strict, every field described. */
export const SOURCES_OVERVIEW_INPUT = z
	.object({ cursor: cursor.describe("From the previous list_sources call") })
	.strict();

/** `schedules/overview`'s input, which list_schedules shares (M6d). */
export const SCHEDULES_OVERVIEW_INPUT = z
	.object({ cursor: cursor.describe("From the previous list_schedules call") })
	.strict();

/**
 * `templates/suggest`'s `hints`: a provider form's `suggest` (connectors.md §2.8, `ProviderSuggest`),
 * which the wizard sends for a saved source. Strict: any other key or value is refused. `html`
 * (Wave 3) names the keys whose values are HTML, as the sample names them. `translationOf` (Wave 6)
 * is accepted and ignored: the wizard proposes that row itself.
 */
const suggestHints = z
	.object({
		key: z.string().min(1).max(1024).optional(),
		referenceMatch: z.enum(["id", "slug", "key"]).optional(),
		html: z.array(z.string().min(1).max(1024)).max(1000).optional(),
		translationOf: z.string().min(1).max(256).optional(),
	})
	.strict();

/** `presets/list`'s input: the wizard's source kind, `url`, `upload` or a provider's (Wave 6 §3.1). */
export const PRESET_LIST_INPUT = z.object({ sourceKind: sourceKind.optional() }).strict();

/** `presets/apply`'s input: a collection comes with its locale (Wave 1 §2.5). */
export const PRESET_APPLY_INPUT = z
	.object({
		presetId: z.string().regex(/^[a-z0-9-]{1,64}$/, "Invalid preset ID"),
		uploadId,
		collection: z
			.string()
			.regex(/^[a-z][a-z0-9_]{0,62}$/)
			.optional(),
		locale: z.string().min(1).max(35).optional(),
	})
	.strict()
	.refine((i) => (i.collection === undefined) === (i.locale === undefined), {
		message: "Set both collection and locale, or neither",
	});

/** `templates/suggest`'s input (M6d spec "Input"). REST only: no tool shares it (spec Ruling 2). */
export const SUGGEST_INPUT = z
	.object({
		collection: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/),
		locale: z.string().min(1).max(35).optional(),
		source: source.optional(),
		text: z.string().min(1).optional(),
		uploadId: uploadId.optional(),
		sourceId: sourceId.optional(),
		templateId: templateId.optional(),
		templateRevision: templateRevision.optional(),
		template: z.unknown().optional(),
		ai: z.boolean().optional(),
		hints: suggestHints.optional(),
	})
	.strict()
	.refine((i) => [i.text, i.uploadId, i.sourceId].filter((v) => v !== undefined).length === 1, {
		message: "Set exactly one of text, uploadId and sourceId",
	})
	.refine((i) => i.templateId === undefined || i.template === undefined, {
		message: "Set at most one of templateId and template",
	})
	.refine((i) => i.templateRevision === undefined || i.templateId !== undefined, {
		message: "templateRevision needs templateId",
	})
	.refine(
		(i) => (i.templateId === undefined && i.template === undefined) || i.source === undefined,
		{
			message: "A base template brings its own source block",
		},
	)
	.refine((i) => i.templateId !== undefined || i.template !== undefined || i.locale !== undefined, {
		message: "Set locale, or pass a base template",
	});

/**
 * `entries/info` (Task 35): one page of a collection's entries in one locale, as the editor panel
 * and the list column ask. IDs are EmDash content IDs (ULIDs); the bound only keeps the body small.
 */
export const ENTRIES_INFO_INPUT = z
	.object({
		collection: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/),
		locale: z.string().min(1).max(35),
		ids: z.array(z.string().min(1).max(64)).min(1).max(ENTRY_INFO_MAX_IDS),
	})
	.strict();

/** `minRecords` on jobs and schedules (shared with WordPress). */
const minRecords = z.number().int().min(1).max(MIN_RECORDS_MAX);

/** What a `dryRunOf` real run takes from its dry run, never from the request. */
const DRY_RUN_OWN = [
	"uploadId",
	"sourceId",
	"force",
	"template",
	"templateId",
	"templateRevision",
	"publish",
	"journal",
	"missing",
	"minRecords",
	"reuseStaged",
	"onlyKey",
	"linkSourceId",
] as const;

const createInput = z
	.object({
		uploadId: uploadId.optional(),
		sourceId: sourceId.optional(),
		/** With `sourceId`: fetch without validators and create the job even if nothing changed. */
		force: z.boolean().optional(),
		template: z.unknown().optional(),
		/** M6a: a saved template, read once here; the job keeps a snapshot of it. */
		templateId: templateId.optional(),
		/** With `templateId`: refuse `TEMPLATE_CHANGED` unless the template is at this revision. */
		templateRevision: templateRevision.optional(),
		dryRun: z.boolean(),
		publish: z.boolean().optional(),
		batchSize: z.number().int().optional(),
		budgetMs: z.number().int().optional(),
		/** Keep a journal so the job can be rolled back (M5a); default true. */
		journal: z.boolean().optional(),
		/**
		 * The admin's New import wizard says it made the job, for the Jobs tab. Only `wizard`: the
		 * agent and schedule origins are set by their own routes, never by a caller, so any other
		 * value is dropped, as before 0.9 (M6c spec Ruling 31).
		 */
		origin: z.literal("wizard").optional().catch(undefined),
		/** M5c: skip the missing phase for this run, or replace its threshold. */
		missing: z
			.union([
				z.literal(false),
				z.object({ maxPercent: z.number().int().min(0).max(100) }).strict(),
			])
			.optional(),
		/** Fail the job with `TOO_FEW_RECORDS`, before any write, below this many records. */
		minRecords: minRecords.optional(),
		/**
		 * Task 34, with `sourceId`: the source's latest staged file, without a fetch, never skipped
		 * as unchanged. `NO_STAGED_FILE` (409) when there is none.
		 */
		reuseStaged: z.boolean().optional(),
		/**
		 * Task 34: only the records whose key equals it (as keys are read: trimmed). The missing
		 * phase is off and `minRecords` doesn't apply; no matching record is `KEY_NOT_FOUND`.
		 */
		onlyKey: z.string().trim().min(1).max(ONLY_KEY_MAX).optional(),
		/**
		 * Task 34 fix 1 (Ruling 38): the real run of this completed dry run, built from it alone (its
		 * file, template revision, publish, missing limit, `minRecords` and `onlyKey`), with
		 * `dryRun: false` and at most `batchSize` and `budgetMs`. It claims the dry run, as
		 * `jobs/start` does, so each is imported once: `DRY_RUN_USED`, `NOT_A_DRY_RUN`,
		 * `AGENT_DRY_RUN` (Task 35), `DRY_RUN_INCOMPLETE` and `NO_STAGED_FILE` are 409.
		 */
		dryRunOf: jobId.optional(),
		/**
		 * With `uploadId`: the URL source the file was fetched from (`sources/fetch`), as the admin's
		 * wizard says of an import from a URL or a saved source. The job links to the source as a
		 * job created from it does (`sourceId`, `feedSourceId`), and a real run whose file is still
		 * the source's latest fetch is recorded as its `lastImport`, so the next run of the same
		 * content and template is skipped as unchanged. A missing source is `NOT_FOUND` (404).
		 * The upload is not checked against the source's fetches: a schedule may fetch between the
		 * wizard's dry run and its real run, and the real run still imports the dry run's file.
		 * `lastImport` is recorded only while the file is the source's latest fetch.
		 */
		linkSourceId: sourceId.optional(),
	})
	.refine((input) => input.linkSourceId === undefined || input.uploadId !== undefined, {
		message: "linkSourceId needs uploadId",
	})
	.refine((input) => input.dryRunOf === undefined || input.dryRun === false, {
		message: "dryRunOf creates the real run: set dryRun to false",
	})
	.refine(
		(input) => input.dryRunOf === undefined || DRY_RUN_OWN.every((k) => input[k] === undefined),
		{
			message: "dryRunOf takes the file, the template and the options from the dry run",
		},
	)
	.refine(
		(input) =>
			input.dryRunOf !== undefined ||
			(input.uploadId === undefined) !== (input.sourceId === undefined),
		{ message: "Set exactly one of uploadId and sourceId" },
	)
	.refine((input) => input.reuseStaged !== true || input.sourceId !== undefined, {
		message: "reuseStaged needs sourceId",
	})
	.refine((input) => input.reuseStaged !== true || input.force !== true, {
		message: "reuseStaged takes no force: it makes no fetch",
	})
	// Ruling 38: a real run of a staged file imports a dry run of it, with dryRunOf.
	.refine((input) => input.reuseStaged !== true || input.dryRun, {
		message: "reuseStaged makes a dry run; import it with dryRunOf",
	})
	.refine(
		(input) =>
			input.dryRunOf !== undefined ||
			(input.template === undefined) !== (input.templateId === undefined),
		{ message: "Set exactly one of template and templateId" },
	)
	.refine((input) => input.templateRevision === undefined || input.templateId !== undefined, {
		message: "templateRevision needs templateId",
	});

/** Slugs, label lengths, options and indexing are checked by `applySchema` (one message each). */
const applyField = z
	.object({
		slug: z.string(),
		type: z.enum(APPLY_FIELD_TYPES),
		label: z.string().optional(),
		options: z.array(z.string()).optional(),
		indexed: z.boolean().optional(),
		searchable: z.boolean().optional(),
		translatable: z.boolean().optional(),
	})
	.strict();

const applyInput = z
	.object({
		collection: z.string().min(1).max(63).optional(),
		fields: z.array(applyField).min(1).max(MAX_APPLY_FIELDS).optional(),
		template: z.unknown().optional(),
		/** M6a: plan from a saved template (spec Ruling 19). */
		templateId: templateId.optional(),
		addOptions: z.boolean().optional(),
		dryRun: z.boolean().optional(),
	})
	.strict()
	.refine(
		(input) =>
			[input.fields, input.template, input.templateId].filter((v) => v !== undefined).length === 1,
		{ message: "Set exactly one of fields, template and templateId" },
	);

const templateUpdateInput = z
	.object({
		id: templateId,
		revision: templateRevision,
		name: templateName.optional(),
		/** `null` (or "") removes the description. */
		description: templateDescription.nullable().optional(),
		template: z.unknown().optional(),
		/** The wizard inserted the template's `source.filter` (connectors.md §2.18.5, D43). */
		wizardFilter: z.literal(true).optional(),
	})
	.refine(
		(input) =>
			input.name !== undefined || input.description !== undefined || input.template !== undefined,
		{ message: "Change at least one of name, description and template" },
	);

const scheduleId = z.string().regex(/^[0-9A-Za-z_-]{1,64}$/, "Invalid schedule ID");
const scheduleRevision = z.number().int().min(1);
/** Spec Ruling 12: `false`, `"template"` or a lower threshold; the service checks it against the template. */
const scheduleMissing = z.union([
	z.literal(false),
	z.literal("template"),
	z.object({ maxPercent: z.number().int().min(0).max(100) }).strict(),
]);
/**
 * Task 31: who a schedule emails, and when it sends a run's summary. Each problem with the list
 * is one issue at `notify.recipients`: more than `NOTIFY_MAX_RECIPIENTS`, an address that is not
 * one, or one listed twice (in any case).
 */
const scheduleNotify = z
	.object({
		recipients: z
			.array(z.string().trim())
			.max(NOTIFY_MAX_RECIPIENTS, `List at most ${NOTIFY_MAX_RECIPIENTS} recipients`)
			.superRefine((recipients, ctx) => {
				if (recipients.length > NOTIFY_MAX_RECIPIENTS) return;
				const problem = recipientsProblem(recipients);
				if (problem !== null) ctx.addIssue({ code: "custom", message: problem });
			}),
		summary: z.enum(["always", "problems", "off"]),
	})
	.strict();

/** The schedule options and their bounds (spec "Bounded work"). */
const scheduleOptions = {
	publish: z.boolean().optional(),
	batchSize: z.number().int().min(1).max(500).optional(),
	budgetMs: z.number().int().min(500).max(20_000).optional(),
	enabled: z.boolean().optional(),
};

/**
 * `schedules/create` (spec "Routes"). Strict (plan Ruling 15). The name follows M6a "Names"; the
 * expression is checked by the service, so its refusal is `INVALID_CRON`, not a schema error.
 */
export const SCHEDULE_CREATE_INPUT = z
	.object({
		name: scheduleName,
		templateId,
		templateRevision,
		sourceId,
		cron: z.string(),
		...scheduleOptions,
		missing: scheduleMissing.optional(),
		minRecords: minRecords.optional(),
		notify: scheduleNotify.optional(),
	})
	.strict();

/** `schedules/update`: at least one change; a new `templateId` names its revision. */
export const SCHEDULE_UPDATE_INPUT = z
	.object({
		id: scheduleId,
		revision: scheduleRevision,
		name: scheduleName.optional(),
		templateId: templateId.optional(),
		templateRevision: templateRevision.optional(),
		sourceId: sourceId.optional(),
		cron: z.string().optional(),
		...scheduleOptions,
		missing: scheduleMissing.nullable().optional(),
		/** `null` removes it. */
		minRecords: minRecords.nullable().optional(),
		/** `null` removes it. */
		notify: scheduleNotify.nullable().optional(),
	})
	.strict()
	.refine((input) => Object.keys(input).some((key) => key !== "id" && key !== "revision"), {
		message: "Change at least one field",
	})
	.refine((input) => input.templateId === undefined || input.templateRevision !== undefined, {
		message: "templateId needs templateRevision",
	});

function transition(action: "pause" | "resume" | "cancel" | "retry"): PluginRoute<{ id: string }> {
	return route(byId, (ctx) =>
		withServices(ctx, async ({ deps, uploads, keep, sources }) => {
			let job = await changeJob(deps, uploads, ctx.input.id, action, keep);
			// A cancelled job no longer makes its source skip the next import of the same content.
			if (action === "cancel" && job.sourceId !== undefined) {
				await clearLastImport(sources, job.sourceId, job.id).catch(() => {});
			}
			// M6b (spec Ruling 32): cancelling a scheduled job pauses its schedule; best effort, as
			// the pump's finalization repeats it.
			const scheduleId = job.scheduleId;
			if (action === "cancel" && scheduleId !== undefined) {
				await bestEffort(
					ctx,
					"pausing the schedule of a cancelled job",
					() => pauseSchedule(scheduleWrites(ctx), scheduleId, "cancelled", job.id),
					false,
				);
			}
			// Plan Ruling 11: a finalized scheduled job or rollback that runs again is the pump's
			// again; the answer is the reopened row (preflight F19).
			if ((action === "resume" || action === "retry") && pumpDrives(job)) {
				const id = job.id;
				const reopen = () => reopenScheduled(deps.jobs, cronOf(ctx), id);
				job = (await bestEffort(ctx, "reopening a scheduled job", reopen, null)) ?? job;
			}
			return withoutPlannedTerms(job);
		}),
	);
}

/**
 * A `schedules/*` route: the call, then a reconciliation of the cron tasks, whatever the call
 * answered (spec "Reconciliation"). A reconciliation that fails is left to the next one.
 */
function scheduleRoute<T>(
	input: z.ZodType<T>,
	run: (ctx: RouteContext<T>, deps: ScheduleDeps, actor: ActorInfo) => Promise<unknown>,
): PluginRoute<T> {
	const r = route(input, (ctx) =>
		withServices(ctx, async (services) => {
			const deps = scheduleDeps(ctx, services);
			try {
				return await run(ctx, deps, services.actor);
			} finally {
				await bestEffort(ctx, "reconciling the schedule tasks", () => reconcile(deps), null);
			}
		}),
	);
	return { ...r, request: { body: "json", maxBytes: SCHEDULE_BODY_MAX_BYTES } };
}

/** A JSON answer of the raw trigger route, in EmDash's envelope, with `headers` added. */
function jsonAnswer(status: number, body: unknown, headers: Record<string, string> = {}) {
	return pluginResponse({
		status,
		headers: { "content-type": "application/json; charset=utf-8", ...headers },
		body: { kind: "text", value: JSON.stringify(body) },
	});
}

/**
 * `schedules/trigger` (Task 33): public, for a webhook. Raw, so a refusal can carry its status
 * and 429's `Retry-After`; each answer is EmDash's JSON envelope. The token is read from its
 * header only, never logged and never answered. No user, so no reconciliation: the call only
 * queues a due mark as `schedules/run` does, and the pump launches it. Ruling 36: a body of up
 * to `TRIGGER_BODY_MAX_BYTES` is read as bytes and ignored, so the id comes from the URL.
 */
const pushTrigger: PluginRoute = {
	public: true,
	methods: ["POST"],
	request: { body: "bytes", maxBytes: TRIGGER_BODY_MAX_BYTES, headers: [TRIGGER_HEADER] },
	response: "raw",
	handler: async (ctx) => {
		const id = new URL(ctx.request.url).searchParams.get("id") ?? undefined;
		const token = ctx.request.headers.get(TRIGGER_HEADER) ?? undefined;
		const deps: RunDeps = {
			schedules: schedulesCollection(ctx.storage),
			jobs: pluginCollections(ctx.storage).jobs,
			cron: cronOf(ctx),
			now: Date.now,
			warn: (message) => ctx.log.warn(message),
		};
		try {
			return jsonAnswer(202, { success: true, data: await triggerSchedule(deps, id, token) });
		} catch (e) {
			if (!(e instanceof ServiceError)) throw e;
			const retryAfter = (e.details as { retryAfter?: number } | undefined)?.retryAfter;
			const error = { code: e.code, message: e.message };
			const headers = retryAfter === undefined ? {} : { "retry-after": String(retryAfter) };
			return jsonAnswer(e.status, { success: false, error }, headers);
		}
	},
};

const logCsv: PluginRoute<{ id: string; status?: RecordStatus | undefined }> = {
	input: z.object({ id: jobId, status: z.enum(RECORD_STATUSES).optional() }),
	permission: PERMISSION,
	methods: ["GET"],
	response: "raw",
	handler: (ctx) =>
		withServices(ctx, async ({ deps }) => {
			const csv = await jobLogCsv(deps, ctx.input.id, ctx.input.status);
			return pluginResponse({
				headers: {
					"content-type": "text/csv; charset=utf-8",
					"content-disposition": `attachment; filename="fluximporter-${ctx.input.id}.csv"`,
				},
				body: { kind: "text", value: csv },
			});
		}),
};

/** The agent rules' dependencies for one request (plan Ruling 7). */
function agentDeps(ctx: RouteContext<unknown>, services: Services): AgentDeps {
	const { deps, storage, uploads } = services;
	return {
		jobs: deps.jobs,
		templates: templatesCollection(ctx.storage),
		// The rule's resolved template is passed on, so the job keeps the revision the rule checked
		// and the template is read once per call (plan Ruling 8).
		create: async (request, resolved) => {
			const job = await createJobFrom(ctx, services, request, resolved);
			// Documented invariant (plan P7): only a real URL-source job can be skipped (spec P2);
			// an agent URL job is a dry run, and jobs/start passes an upload, never a source.
			if ("skipped" in job) throw new Error("An agent job was skipped as unchanged");
			return job;
		},
		// stagePaste refuses empty text and text over PASTE_MAX_BYTES; planJob checks no size.
		stage: async (text) => (await stagePaste(storage, text)).uploadId,
		unstage: (uploadId) => uploads.delete(uploadId),
		newId,
	};
}

/**
 * An agent route: every error the rule throws is redacted, and a missing file is
 * `SOURCE_FILE_MISSING` with `missing` as its message (spec Ruling 33), before `withServices`
 * maps it with `toRouteError`.
 */
function agentRoute<T>(
	input: z.ZodType<T>,
	run: (ctx: RouteContext<T>, services: RouteServices) => Promise<unknown>,
	missing?: string,
): PluginRoute<T> {
	// try/await rather than .catch, so a run that throws before returning a promise is redacted too.
	return route(input, (ctx) =>
		withServices(ctx, async (services) => {
			try {
				return await run(ctx, services);
			} catch (e) {
				throw agentError(e, missing);
			}
		}),
	);
}

/**
 * `credentials/set` for the OAuth kinds (connectors.md §10.2): bounded strings here, the rules in
 * `setCredential`. Never tokens: only the core's completion and refresh write those.
 */
const OAUTH_CREDENTIAL_INPUT = z
	.object({
		name: credentialName,
		kind: z.enum(["oauth2-client", "oauth2-code"]),
		profile: z.enum(["generic", "google", "shopify"]).optional(),
		authorizeUrl: z.string().max(2048).optional(),
		tokenUrl: z.string().max(2048).optional(),
		shop: z.string().max(255).optional(),
		clientId: z.string().min(1).max(512),
		clientSecret: z.string().max(4096).optional(),
		scope: z.string().max(2048).optional(),
		audience: z.string().max(512).optional(),
		clientAuth: z.enum(["basic", "post", "none"]).optional(),
	})
	.strict();

export const routes: Record<string, PluginRoute> = {
	"sources/sample": route(
		z.object({
			uploadId,
			n: z.number().int().min(1).max(SAMPLE_MAX).default(5),
			source: source.optional(),
		}),
		(ctx) =>
			withServices(ctx, ({ deps, xlsx }) =>
				sampleImport(deps, xlsx, ctx.input.uploadId, ctx.input.n, ctx.input.source),
			),
	),

	// The text is staged like an upload; the template's source block decides how it is parsed.
	// A workbook is binary, so it can only be uploaded.
	"sources/paste": {
		...route(z.object({ format, text: z.string() }), async (ctx) => {
			if (ctx.input.format === "xlsx") {
				throw new PluginRouteError("INVALID_FORMAT", XLSX_PASTE_MESSAGE, 400);
			}
			return withServices(ctx, ({ storage }) => stagePaste(storage, ctx.input.text));
		}),
		request: { body: "json", maxBytes: PASTE_MAX_BYTES },
	},

	"credentials/set": route(
		z.union([
			z.object({ name: credentialName, kind: z.literal("secret"), value: secretValue }),
			z.object({ name: credentialName, header: headerName, value: headerValue }),
			OAUTH_CREDENTIAL_INPUT,
		]),
		(ctx) =>
			withServices(ctx, () => {
				const input = ctx.input;
				// A save that drops a connected sign-in's tokens revokes its grant first (§10.5).
				const revoke = grantRevoker(signInDeps(ctx));
				const rules = { dev: isDev(), allowPrivateNetwork: allowPrivateNetwork() };
				if ("header" in input) {
					return setCredential(
						ctx.settings,
						input.name,
						{ kind: "header", header: input.header, value: input.value },
						rules,
						revoke,
					);
				}
				if (input.kind === "secret") {
					return setCredential(
						ctx.settings,
						input.name,
						{ kind: "secret", value: input.value },
						rules,
						revoke,
					);
				}
				// Connectors.md §10.2: the fields are checked by `setCredential`; the URLs against the
				// site's own network rules.
				const { name, ...credential } = input;
				return setCredential(ctx.settings, name, credential as OAuthCredentialInput, rules, revoke);
			}),
	),

	"credentials/delete": route(z.object({ name: credentialName }), (ctx) =>
		withServices(ctx, () =>
			deleteCredential(ctx.settings, ctx.input.name, grantRevoker(signInDeps(ctx))),
		),
	),

	"credentials/list": route(z.object({}), (ctx) =>
		withServices(ctx, () => listCredentials(ctx.settings)),
	),

	// A URL source takes `url` and `credential`; a provider's source `kind` and `config`
	// (`createSource` checks which).
	"sources/create": withSourceBody(
		route(
			z.object({
				name: sourceName,
				url: sourceUrl.optional(),
				credential: credentialName.optional(),
				kind: sourceKind.optional(),
				config: sourceConfig.optional(),
			}),
			(ctx) => withServices(ctx, ({ sources }) => createSource(sources, ctx.input)),
		),
	),

	"sources/update": withSourceBody(
		route(
			z.object({
				id: sourceId,
				name: sourceName.optional(),
				url: sourceUrl.optional(),
				credential: credentialName.nullable().optional(),
				config: sourceConfig.optional(),
			}),
			(ctx) =>
				withServices(ctx, async ({ sources, actor, deps }) => {
					const pins = sources.push?.pins;
					// connectors.md §11.6: read before the save, so that after it an older core's pins
					// of this source move to the push rule, and turning push on or off warns and pauses
					// nothing. Only a read here: a refused request writes nothing.
					const before =
						pins === undefined
							? null
							: await bestEffort(
									ctx,
									"reading the source before its save",
									() => sources.sources.get(ctx.input.id),
									null,
								);
					const { saved: row, replaced } = await updateSourceReplacing(sources, ctx.input);
					// §2.18.5 (D72): in the same request, right after the source's write, a save into a
					// draft mode (judged against the row it replaced) drafts the source's publishing
					// schedules. A failure is answered as a warning: the source is already saved.
					const drafting = await bestEffort(
						ctx,
						"drafting the schedules of a source",
						() =>
							draftSchedulesOnSave(
								schedulesCollection(ctx.storage),
								replaced,
								row,
								actor.id,
								deps.now(),
							),
						null,
					);
					const draftWarnings =
						drafting === null
							? [
									"The schedules of this source couldn't be checked: turn Publish off in each one that publishes, so it saves drafts",
								]
							: drafting.failed.map(
									(s) =>
										`Schedule ${s.name} (${s.id}) still publishes: turn Publish off in it, so it saves drafts`,
								);
					const drafted = drafting?.drafted ?? [];
					// The source is saved; tried twice, as a pin left older would pause the next launch.
					// Known window (parked, re-review Minor 1): an older-pinned schedule that launches
					// between the row's write (before onSourceSaved) and this rewrite pauses
					// source_changed once, with its normal warning; resuming it clears that.
					for (let attempt = 0; attempt < 2; attempt++) {
						const kept = await bestEffort(
							ctx,
							"keeping the schedules' source pins",
							async () => {
								await keepOlderPins(ctx, sources.sources, before, pins);
								return true;
							},
							false,
						);
						if (kept) break;
					}
					// M6b (spec Ruling 40, plan Ruling 14): `warnings` only when a schedule pins another
					// URL or credential, so the response is unchanged otherwise. Best effort: the source is
					// already saved (preflight F11).
					const warnings = await bestEffort(
						ctx,
						"reading the schedules of a source",
						async () => {
							const using = await schedulesUsing(
								schedulesCollection(ctx.storage),
								{ sourceId: row.id },
								MAX_SCHEDULES,
							);
							return sourceWarnings(using, await sourcePinOf(row, pins));
						},
						[],
					);
					// Wave 5: a hook's warning comes first (connectors.md §11.6).
					const all = [...(row.warnings ?? []), ...warnings, ...draftWarnings];
					return {
						...row,
						...(all.length === 0 ? {} : { warnings: all }),
						...(drafted.length === 0 ? {} : { draftedSchedules: drafted }),
						...(draftWarnings.length === 0 ? {} : { draftWarnings }),
					};
				}),
		),
	),

	"sources/delete": route(z.object({ id: sourceId }), (ctx) =>
		withServices(ctx, async ({ sources }) => {
			// M6b (spec Ruling 10): never delete a source a schedule reads.
			const using = await schedulesUsing(schedulesCollection(ctx.storage), {
				sourceId: ctx.input.id,
			});
			if (using.length > 0) throw inUse("Source", ctx.input.id, using);
			const deleted = await deleteSource(sources, ctx.input.id);
			// The hook's text is a ProviderError message or fixed text, never a secret (§11.6).
			for (const warning of deleted.warnings ?? []) {
				ctx.log.warn(`fluximporter: source ${ctx.input.id} deleted: ${redact(warning)}`);
			}
			return deleted;
		}),
	),

	"sources/get": route(z.object({ id: sourceId }), (ctx) =>
		withServices(ctx, ({ sources }) => getSource(sources, ctx.input.id)),
	),

	"sources/list": route(z.object({ cursor }), (ctx) =>
		withServices(ctx, ({ sources }) => listSources(sources, ctx.input.cursor)),
	),

	// Task 32: with the wizard's `source` block, a paged URL source reads every page; without
	// one it reads page 1.
	"sources/fetch": route(
		z.object({ id: sourceId, force: z.boolean().optional(), source: source.optional() }),
		(ctx) =>
			withServices(ctx, ({ sources }) =>
				fetchSource(
					sources,
					ctx.input.id,
					ctx.input.force ?? false,
					pagedSourceOf({ source: ctx.input.source }),
				),
			),
	),

	// M6d: the agent's view of URL sources: hosts and codes only (spec Ruling 38).
	"sources/overview": {
		...route(SOURCES_OVERVIEW_INPUT, (ctx) =>
			withServices(ctx, ({ sources }) => sourcesOverview(sources, ctx.input.cursor)),
		),
		request: { body: "json", maxBytes: SCHEDULE_BODY_MAX_BYTES },
	},

	// The source kinds the admin can create, with the forms that ask for their config. Not an MCP
	// tool: the agent reads sources through list_sources.
	"sources/kinds": route(z.object({}), async (ctx) =>
		sourceKinds(
			boundProvidersOf(ctx),
			{
				protocol: boundOAuthOf(ctx),
				siteUrl: siteUrlOf(ctx),
				dev: isDev(),
			},
			boundPushOf(ctx),
		),
	),

	// Wave 5 (connectors.md §11.2): a push source's URL and deliveries, Rotate (the new secret is
	// answered once), and "Revoke the old secret now".
	"sources/push": route(
		z.object({ id: sourceId, action: z.enum(["status", "rotate", "revoke-previous"]) }),
		(ctx) =>
			withServices(ctx, async ({ sources }) => {
				if (!sources.inbox) {
					throw new ServiceError("PRO_REQUIRED", "Push needs Flux Importer Pro", 403);
				}
				const deps = {
					sources: sources.sources,
					settings: sources.settings,
					inbox: sources.inbox,
					siteUrl: siteUrlOf(ctx),
					now: Date.now,
				};
				if (ctx.input.action === "rotate") return rotatePushSecret(deps, ctx.input.id);
				if (ctx.input.action === "revoke-previous") {
					return revokePreviousSecret(deps, ctx.input.id);
				}
				return pushStatus(deps, ctx.input.id);
			}),
	),

	"jobs/create": withTemplateBody(
		route(createInput, (ctx) =>
			withServices(ctx, async (services) => {
				const { dryRunOf, batchSize, budgetMs, linkSourceId } = ctx.input;
				if (dryRunOf === undefined) {
					// The source a fetched file is linked to must exist, as `sourceId`'s must.
					if (linkSourceId !== undefined) await getSource(services.sources, linkSourceId);
					return createJobFrom(ctx, services, ctx.input);
				}
				return importDryRun(
					{ ...agentDeps(ctx, services), stored: (id) => services.uploads.exists(id) },
					{ dryRunOf, batchSize, budgetMs },
				);
			}),
		),
	),

	"jobs/next": route(byId, (ctx) =>
		withServices(ctx, async (services) => {
			// Spec Ruling 5: a scheduled job's writes carry no user, whoever drives its batch.
			const job = await getJob(services.deps, ctx.input.id);
			const { deps, uploads, keep } =
				job.origin === "schedule" ? buildServices(ctx, services.runtime, null) : services;
			// A unique holder per call: two concurrent calls never share a lease.
			const holder = `${services.actor.id}:${ulid()}`;
			const next = await nextBatch(deps, uploads, ctx.input.id, holder, keep);
			// Best effort: the batch is done whether or not its source's record count is saved.
			await noteFetchRecords(services.sources, next).catch(() => {});
			await remarkAfterJob(ctx, services, next, UNFINISHED.includes(job.status));
			return withoutPlannedTerms(next);
		}),
	),

	"jobs/get": route(byId, (ctx) =>
		withServices(ctx, ({ deps }) => getJob(deps, ctx.input.id).then(withoutPlannedTerms)),
	),

	"jobs/list": route(
		z.object({
			status: z.enum(JOB_STATUSES).optional(),
			templateId: templateId.optional(),
			cursor,
		}),
		(ctx) =>
			withServices(ctx, ({ deps }) =>
				listJobs(deps, {
					...(ctx.input.status ? { status: ctx.input.status } : {}),
					...(ctx.input.templateId ? { templateId: ctx.input.templateId } : {}),
					...(ctx.input.cursor ? { cursor: ctx.input.cursor } : {}),
				}).then((jobs) => ({ ...jobs, items: jobs.items.map(withoutPlannedTerms) })),
			),
	),

	// M7b: the admin's Jobs table: list items, not job rows, of real imports or of dry runs, of
	// one status or all; the first page also answers the list's total.
	"jobs/summaries": route(JOB_SUMMARIES_INPUT, (ctx) =>
		withServices(ctx, ({ deps, sources, uploads }) =>
			listJobSummaries(
				deps,
				{
					dryRun: ctx.input.dryRun ?? false,
					...(ctx.input.status ? { status: ctx.input.status } : {}),
					...(ctx.input.cursor ? { cursor: ctx.input.cursor } : {}),
				},
				// Task 34: which real imports can run again on the same file (the Jobs tab's rows).
				ctx.input.dryRun ? undefined : stagedFileOf(sources.sources, uploads),
			),
		),
	),

	// M7b (plan Ruling 6): clears finished and abandoned dry runs a page at a time; `cursor` is
	// the last scanned dry run's createdAt from the previous answer.
	"jobs/clear-dry-runs": route(z.object({ cursor }).strict(), (ctx) =>
		withServices(ctx, ({ deps, uploads, sources }) =>
			clearDryRuns(deps, uploads, sources.sources, ctx.input.cursor),
		),
	),

	// A real rollback marks the original rolled back and frees its URL source for a re-import.
	"jobs/rollback": route(
		z.object({
			id: jobId,
			dryRun: z.boolean().optional(),
			batchSize: z.number().int().optional(),
			budgetMs: z.number().int().optional(),
		}),
		(ctx) =>
			withServices(ctx, async ({ deps, sources }) => {
				const { id, dryRun, batchSize, budgetMs } = ctx.input;
				const { rollback, original } = await createRollback(deps, {
					id,
					...(dryRun === undefined ? {} : { dryRun }),
					...(batchSize === undefined ? {} : { batchSize }),
					...(budgetMs === undefined ? {} : { budgetMs }),
				});
				if (!rollback.dryRun && original.sourceId !== undefined) {
					await clearLastImport(sources, original.sourceId, original.id).catch(() => {});
				}
				// A real rollback is handed to the pump too, so it finishes when no dialog drives
				// it; the two share it by its lease. Best effort: a rollback left unopened is driven
				// by jobs/next alone, and the hourly reconciliation arms a pump whose arm was lost.
				let answer = rollback;
				const cron = ctx.cron;
				if (!rollback.dryRun && cron !== undefined) {
					const open = () => openRollback(deps.jobs, rollback.id);
					answer =
						(await bestEffort(ctx, "opening the rollback to the pump", open, null)) ?? answer;
					if (answer.scheduled === "open") {
						await bestEffort(ctx, "arming the pump", () => armPump(cron), undefined);
					}
				}
				// M6b (spec Ruling 32, plan Ruling 12): a real rollback of a scheduled job pauses its
				// schedule and marks its run; the pump's finalization repeats both. Best effort, as
				// the rollback is already created (preflight F11).
				const scheduleId = original.scheduleId;
				if (!rollback.dryRun && scheduleId !== undefined) {
					const mark = (row: ScheduleRow) =>
						withRollback(row, original.id, rollback.id, rollback.createdAt);
					await bestEffort(
						ctx,
						"pausing the schedule of a rolled back job",
						() => pauseSchedule(scheduleWrites(ctx), scheduleId, "rolled_back", original.id, mark),
						false,
					);
				}
				return answer;
			}),
	),

	"jobs/pause": transition("pause"),
	"jobs/resume": transition("resume"),
	"jobs/cancel": transition("cancel"),
	"jobs/retry": transition("retry"),

	// `facet`: only the rows that change an entry, or that have warnings (Preview's filters).
	"jobs/records": route(
		z.object({
			id: jobId,
			status: z.enum(RECORD_STATUSES).optional(),
			facet: z.enum(["change", "warning"]).optional(),
			cursor,
		}),
		(ctx) =>
			withServices(ctx, ({ deps }) =>
				listRecords(deps, {
					id: ctx.input.id,
					...(ctx.input.status ? { status: ctx.input.status } : {}),
					...(ctx.input.facet ? { facet: ctx.input.facet } : {}),
					...(ctx.input.cursor ? { cursor: ctx.input.cursor } : {}),
				}),
			),
	),

	"jobs/log.csv": logCsv,

	// Task 35: the latest import of each entry of one page, for the editor panel and the list
	// column. Plugin storage only: no runtime, no content read.
	"entries/info": {
		...route(ENTRIES_INFO_INPUT, async (ctx) => {
			const { jobs, records, links } = pluginCollections(ctx.storage);
			const templates = templatesCollection(ctx.storage);
			const schedules = schedulesCollection(ctx.storage);
			return entriesInfo({ jobs, records, links, templates, schedules }, ctx.input);
		}),
		request: { body: "json", maxBytes: 16 * 1024 },
	},

	// M6c: the agent routes behind the MCP tools (spec "Routes"). They return summaries, never
	// job rows, and enforce the agent's limits server-side (spec Ruling 35).
	"jobs/plan": {
		...agentRoute(
			PLAN_INPUT,
			async (ctx, services) => ({
				job: summarize(await planJob(agentDeps(ctx, services), ctx.input), services.deps.now()),
			}),
			PLAN_SOURCE_MISSING_MESSAGE,
		),
		request: { body: "json", maxBytes: PLAN_BODY_MAX_BYTES },
	},

	"jobs/start": agentRoute(START_INPUT, async (ctx, services) => {
		const job = await startFromDryRun(agentDeps(ctx, services), ctx.input);
		return { job: summarize(job, services.deps.now()) };
	}),

	"jobs/step": agentRoute(STEP_INPUT, async (ctx, services) => {
		const { deps, uploads, actor, keep, sources } = services;
		const { id } = ctx.input;
		// As jobs/next: a unique holder per call, so two calls never share a lease.
		// `stepAgentJob` runs a batch only for an unfinished job: one that ran was unfinished before.
		let ran = false;
		const job = await stepAgentJob(deps.jobs, id, () => {
			ran = true;
			return nextBatch(deps, uploads, id, `${actor.id}:${ulid()}`, keep);
		});
		await noteFetchRecords(sources, job).catch(() => {});
		await remarkAfterJob(ctx, services, job, ran);
		return step(job, deps.now());
	}),

	"jobs/status": agentRoute(STATUS_INPUT, (ctx, { deps }) =>
		readJobStatus(deps, ctx.input, deps.now()),
	),

	// Additive only: creates missing fields and adds missing select options. With a templateId,
	// plans from the saved template as from an inline one; a given collection must still match.
	"schema/apply": withTemplateBody(
		route(applyInput, (ctx) =>
			withServices(ctx, async ({ runtime }) => {
				const { templateId: id, ...rest } = ctx.input;
				if (id === undefined) return applySchema(runtime.schemaRegistry, rest);
				const { template } = await resolveJobTemplate(templatesCollection(ctx.storage), id);
				return applySchema(runtime.schemaRegistry, { ...rest, template });
			}),
		),
	),

	// Saved templates (M6a). Every route is a JSON POST with a permission, so M6c can expose it
	// as an MCP tool unchanged (spec Ruling 17). The author is always the caller.
	"templates/list": route(TEMPLATE_LIST_INPUT, (ctx) =>
		withServices(ctx, (services) =>
			listTemplates(templateDeps(ctx, services), {
				...(ctx.input.collection ? { collection: ctx.input.collection } : {}),
				...(ctx.input.cursor ? { cursor: ctx.input.cursor } : {}),
			}),
		),
	),

	"templates/get": route(TEMPLATE_GET_INPUT, (ctx) =>
		withServices(ctx, (services) => getTemplate(templateDeps(ctx, services), ctx.input.id)),
	),

	"templates/create": withTemplateBody(
		route(
			z.object({
				name: templateName,
				description: templateDescription.optional(),
				template: z.unknown(),
				// What the wizard records beside the template (connectors.md §2.18.5, D43).
				wizardFilter: z.literal(true).optional(),
				publishWarningDismissed: z.literal(true).optional(),
			}),
			(ctx) =>
				withServices(ctx, (services) => {
					const { name, description, template, wizardFilter, publishWarningDismissed } = ctx.input;
					return createTemplate(templateDeps(ctx, services), services.actor.id, {
						name,
						...(description === undefined ? {} : { description }),
						template,
						...(wizardFilter === undefined ? {} : { wizardFilter }),
						...(publishWarningDismissed === undefined ? {} : { publishWarningDismissed }),
					});
				}),
		),
	),

	"templates/update": withTemplateBody(
		route(templateUpdateInput, (ctx) =>
			withServices(ctx, async (services) => {
				const { id, revision, name, description, template, wizardFilter } = ctx.input;
				const saved = await updateTemplate(templateDeps(ctx, services), services.actor.id, {
					id,
					revision,
					...(name === undefined ? {} : { name }),
					...(description === undefined ? {} : { description }),
					...(template === undefined ? {} : { template }),
					...(wizardFilter === undefined ? {} : { wizardFilter }),
				});
				// M6b (spec Ruling 11): the schedules still pinned to another revision. Best effort:
				// the template is already saved (preflight F11).
				const pinned = await bestEffort(
					ctx,
					"reading the schedules of a template",
					async () => {
						const using = await schedulesUsing(
							schedulesCollection(ctx.storage),
							{ templateId: id },
							MAX_SCHEDULES,
						);
						return templateWarnings(using, saved.template.revision);
					},
					[],
				);
				if (pinned.length === 0) return saved;
				return {
					...saved,
					check: { ...saved.check, warnings: [...saved.check.warnings, ...pinned] },
				};
			}),
		),
	),

	// connectors.md §2.18.5 (D43, D50): the publish warning, dismissed for one template.
	"templates/dismiss-publish-warning": route(z.object({ id: templateId }), (ctx) =>
		withServices(ctx, (services) =>
			dismissPublishWarning(templateDeps(ctx, services), ctx.input.id),
		),
	),

	"templates/delete": route(z.object({ id: templateId, revision: templateRevision }), (ctx) =>
		withServices(ctx, async (services) => {
			// M6b (spec Ruling 10): never delete a template a schedule runs.
			const using = await schedulesUsing(schedulesCollection(ctx.storage), {
				templateId: ctx.input.id,
			});
			if (using.length > 0) throw inUse("Template", ctx.input.id, using);
			return deleteTemplate(templateDeps(ctx, services), ctx.input);
		}),
	),

	"templates/export": route(z.object({ id: templateId }), (ctx) =>
		withServices(ctx, (services) => exportTemplate(templateDeps(ctx, services), ctx.input.id)),
	),

	// The name and owner overrides are validated here only, as the source routes validate their
	// input (preflight F11); the service trusts them.
	"templates/import": withTemplateBody(
		route(
			z.object({
				file: z.unknown(),
				name: templateName.optional(),
				owner: templateOwner.optional(),
				remap: templateRemap.optional(),
			}),
			(ctx) =>
				withServices(ctx, (services) => {
					const { file, name, owner, remap } = ctx.input;
					return importTemplate(templateDeps(ctx, services), services.actor.id, {
						file,
						...(name === undefined ? {} : { name }),
						...(owner === undefined ? {} : { owner }),
						...(remap === undefined ? {} : { remap }),
					});
				}),
		),
	),

	// M6d: a draft template from a sample, by name matching and optionally a model (spec Ruling 1).
	"templates/suggest": {
		...route(SUGGEST_INPUT, (ctx) =>
			withServices(ctx, (services) => suggestMapping(suggestDeps(ctx, services), ctx.input)),
		),
		request: { body: "json", maxBytes: PLAN_BODY_MAX_BYTES },
	},

	// Wave 1 §2.5: presets, dormant until an extension supplies them (404 NO_PRESETS).
	"presets/list": route(PRESET_LIST_INPUT, async (ctx) => {
		try {
			return listPresets(boundPresetsOf(ctx), ctx.input.sourceKind);
		} catch (e) {
			throw toRouteError(e);
		}
	}),

	"presets/apply": route(PRESET_APPLY_INPUT, async (ctx) => {
		let presets: Presets;
		try {
			presets = availablePresets(boundPresetsOf(ctx));
		} catch (e) {
			throw toRouteError(e);
		}
		return withServices(ctx, (services) =>
			applyPresetRequest(presetDeps(services, presets), ctx.input),
		);
	}),

	// Schedules (M6b). Admin routes only: no schedule route is an MCP tool (spec Ruling 50), but
	// for M6d's read-only schedules/overview.
	"schedules/create": scheduleRoute(SCHEDULE_CREATE_INPUT, async (ctx, deps, actor) => ({
		schedule: await createSchedule(deps, actor.id, ctx.input),
	})),

	"schedules/list": scheduleRoute(z.object({ cursor }).strict(), (ctx, deps) =>
		listSchedules(deps, ctx.input.cursor),
	),

	"schedules/update": scheduleRoute(SCHEDULE_UPDATE_INPUT, async (ctx, deps, actor) => ({
		schedule: await updateSchedule(deps, actor.id, ctx.input),
	})),

	"schedules/delete": scheduleRoute(
		z.object({ id: scheduleId, revision: scheduleRevision }).strict(),
		(ctx, deps) => deleteSchedule(deps, ctx.input),
	),

	// Spec Ruling 51: queues a due mark; the pump launches at its next tick.
	"schedules/run": scheduleRoute(
		z.object({ id: scheduleId, force: z.boolean().optional() }).strict(),
		async (ctx, deps) => ({ queued: true, schedule: await runSchedule(deps, ctx.input) }),
	),

	// Task 33: makes (or rotates) the push trigger's token, answered once; `revoke` removes it.
	"schedules/trigger-token": scheduleRoute(
		z.object({ id: scheduleId, revoke: z.literal(true).optional() }).strict(),
		(ctx, deps) =>
			ctx.input.revoke
				? revokeTriggerToken(deps, ctx.input.id)
				: createTriggerToken(deps, ctx.input.id),
	),

	"schedules/trigger": pushTrigger,

	// Wave 5 (connectors.md §10.3): sign-in with OAuth 2.0; the callback is public.
	...oauthRoutes(signInDeps),

	// Wave 5 design appendix §10.4: dormant until train 5D, declared now for one consent.
	push: pushRoute,

	// M6d: the agent's view of schedules: codes only, no reconciliation (spec Ruling 39).
	"schedules/overview": {
		...route(SCHEDULES_OVERVIEW_INPUT, (ctx) =>
			withServices(ctx, () =>
				schedulesOverview(
					{ schedules: schedulesCollection(ctx.storage), cron: cronOf(ctx) },
					ctx.input.cursor,
				),
			),
		),
		request: { body: "json", maxBytes: SCHEDULE_BODY_MAX_BYTES },
	},

	// M7b (plan Ruling 8): the site fence for the Schedules tab, read-only. A plain route, so no
	// reconciliation; capped as every schedules/* route is.
	"schedules/fence": {
		...route(z.object({}).strict(), (ctx) =>
			withServices(ctx, async ({ runtime }) => ({ fence: await readFence(runtime.db) })),
		),
		request: { body: "json", maxBytes: SCHEDULE_BODY_MAX_BYTES },
	},
};
