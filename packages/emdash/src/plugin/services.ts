import type { ActorInfo, PluginContext } from "emdash";
import { PluginRouteError } from "emdash";
import { allowPrivateNetwork, maxSourceBytes, maxXlsxBytes } from "../astro/config.js";
import { EmDashContent } from "../emdash/content.js";
import { resolveSiteLocale, resolveTranslationLocale } from "../emdash/locale.js";
import { isEntryHeld } from "../emdash/locks.js";
import { EmDashLookups } from "../emdash/lookups.js";
import { EmDashMedia } from "../emdash/media.js";
import { listSchemaFields, readPublishAtCollection } from "../emdash/schema.js";
import { pluginCollections } from "../emdash/storage.js";
import { needsSiteTimezone, readSiteTimezone } from "../emdash/timezone.js";
import { EmDashUploads, type UploadStorage } from "../emdash/uploads.js";
import { onWorkers } from "../emdash/workers.js";
import type { EngineDeps, Job } from "../engine/types.js";
import { FETCH_LIMITS } from "../sources/fetcher.js";
import { createMediaFetcher } from "../sources/media-fetch.js";
import { defaultResolver, type NetOptions } from "../sources/net.js";
import type { OAuthProtocol, SourceProviders } from "../sources/provider.js";
import { monotonicNow, newId } from "./clock.js";
import {
	type JobRequest,
	jobTemplateRef,
	type ResolvedTemplate,
	resolveJobTemplate,
} from "./job-templates.js";
import { publishingOf } from "./publish-guards.js";
import { pushHintsCollection } from "./push-inbox.js";
import type { PushHooks } from "./push-sources.js";
import { ensureRetentionScheduled } from "./retention.js";
import { type EmDashRuntime, withRuntime } from "./runtime.js";
import { mediaMaxBytes, type StartJobInput, type UploadKeeper } from "./service.js";
import {
	assertWholeFeed,
	attachmentRefreshOf,
	downloadAuthOf,
	fetchWarningsFor,
	formatOfTemplate,
	hasMissingRule,
	jobFromSource,
	latestSourceUploads,
	type ProviderContextSource,
	pagedSourceOf,
	providerContext,
	recordPinnedImport,
	type SkippedJob,
	type SourceDeps,
	sourcesCollection,
} from "./sources.js";
import { templatesCollection } from "./templates.js";
import { fetchLimitsFor, startImport, XLSX_WORKERS_BUFFER, type XlsxStaging } from "./xlsx.js";

export interface Services {
	deps: EngineDeps;
	uploads: EmDashUploads;
	storage: UploadStorage;
	runtime: EmDashRuntime;
	/**
	 * Who the writes are made as: the calling user on a route, nobody in a cron task or for a
	 * scheduled job (spec Rulings 4, 5).
	 */
	actor: ActorInfo | null;
	sources: SourceDeps;
	/** Keeps each URL source's latest staged file when a finished job releases its file. */
	keep: UploadKeeper;
	/** Where an XLSX sheet is staged once converted, and its limits. */
	xlsx: XlsxStaging;
}

/**
 * The source providers, and the settings an extension declared, of the plugin a route or hook
 * context belongs to. The routes are one module-level table and EmDash builds a context per call,
 * so `createPlugin` binds its extensions to each context it hands on (`bindSourceProviders`), and
 * `buildServices` reads them here.
 */
const bound = new WeakMap<
	object,
	{ providers: SourceProviders; settingKeys: ReadonlySet<string>; oauth?: OAuthProtocol }
>();

/**
 * Binds `providers`, the extension's `settingKeys` and its OAuth protocol to `ctx` for
 * `buildServices` and the sign-in routes; returns `ctx`.
 */
export function bindSourceProviders<C extends object>(
	ctx: C,
	providers: SourceProviders,
	settingKeys: ReadonlySet<string> = new Set(),
	oauth?: OAuthProtocol,
): C {
	bound.set(ctx, { providers, settingKeys, ...(oauth ? { oauth } : {}) });
	return ctx;
}

/**
 * Wave 5 push (connectors.md §11.6): the extension's push receivers and source hooks, bound to
 * each context beside the providers. Kept apart from `bound` so the two bindings stay additive.
 */
const boundPush = new WeakMap<object, PushHooks>();

/** Binds the extension's push hooks to `ctx` (none without Pro); returns `ctx`. */
export function bindPush<C extends object>(ctx: C, push: PushHooks | undefined): C {
	if (push) boundPush.set(ctx, push);
	return ctx;
}

/** The push hooks bound to `ctx`; undefined without Pro. */
export function boundPushOf(ctx: object): PushHooks | undefined {
	return boundPush.get(ctx);
}

/**
 * The extension's cached licence state for push (connectors.md §11.3 step 8): `licenceCached`,
 * which reads KV and never the network; "inactive" without it or when it fails.
 */
export function pushLicenceOf(
	ctx: PluginContext,
	push: PushHooks,
): () => Promise<"active" | "inactive"> {
	return async () => {
		if (!push.licenceCached) return "inactive";
		try {
			const context = providerContext(contextSourceOf(ctx, runtimeUploadStorage), coreNet());
			return (await push.licenceCached(context)) === "active" ? "active" : "inactive";
		} catch {
			return "inactive";
		}
	};
}

/** The OAuth protocol bound to `ctx`; undefined without Pro (connectors.md §10). */
export function boundOAuthOf(ctx: object): OAuthProtocol | undefined {
	return bound.get(ctx)?.oauth;
}

/** The core's net options: the runtime's resolver, and private networks only as the site allows. */
export function coreNet(): NetOptions {
	return {
		resolver: defaultResolver(),
		allowPrivateNetwork: allowPrivateNetwork(),
		// A plain call: workerd rejects fetch() called as a method of another object.
		fetch: (input, init) => fetch(input, init),
	};
}

/**
 * What a provider's context and the core's token sources are built from, for `ctx`; `storage` is
 * where file fields' uploads are staged, for the picker reader.
 */
export function contextSourceOf(ctx: PluginContext, storage: UploadStorage): ProviderContextSource {
	return {
		kv: ctx.kv,
		settings: ctx.settings,
		storage,
		// Read when a provider fetches, not here.
		get siteUrl() {
			return ctx.site.url;
		},
		settingKeys: bound.get(ctx)?.settingKeys ?? new Set(),
		oauth: bound.get(ctx)?.oauth,
	};
}

/**
 * The site's upload storage, reached through the EmDash runtime on each call: for a provider
 * context built outside `buildServices`, as the sign-in routes' is (the OAuth callback has no
 * actor, so no route services).
 */
export const runtimeUploadStorage: UploadStorage = {
	upload: (options) => withRuntime(async (runtime) => runtimeStorage(runtime).upload(options)),
	download: (key) => withRuntime(async (runtime) => runtimeStorage(runtime).download(key)),
	delete: (key) => withRuntime(async (runtime) => runtimeStorage(runtime).delete(key)),
	list: (options) => withRuntime(async (runtime) => runtimeStorage(runtime).list(options)),
	exists: (key) => withRuntime(async (runtime) => runtimeStorage(runtime).exists(key)),
};

function runtimeStorage(runtime: EmDashRuntime): NonNullable<EmDashRuntime["storage"]> {
	if (!runtime.storage) {
		throw new PluginRouteError("NOT_CONFIGURED", "EmDash storage is not configured", 500);
	}
	return runtime.storage;
}

/** The source providers bound to `ctx`; undefined when none were. */
export function boundProvidersOf(ctx: object): SourceProviders | undefined {
	return bound.get(ctx)?.providers;
}

/**
 * The engine's dependencies over the trusted runtime, for one route call or one cron task (spec
 * "Cron tasks and the hook"). With `actor` null the content and media writes carry no user and
 * the lock reader treats every live lease as foreign (`NO_USER`).
 */
export function buildServices(
	ctx: PluginContext,
	runtime: EmDashRuntime,
	actor: ActorInfo | null,
): Services {
	if (!runtime.storage) {
		throw new PluginRouteError("NOT_CONFIGURED", "EmDash storage is not configured", 500);
	}
	const uploads = new EmDashUploads(runtime.storage);
	const collection = sourcesCollection(ctx.storage);
	const net = coreNet();
	const sources: SourceDeps = {
		sources: collection,
		jobs: pluginCollections(ctx.storage).jobs,
		settings: ctx.settings,
		storage: runtime.storage,
		net,
		limits: { ...FETCH_LIMITS, maxBytes: maxSourceBytes() },
		workers: onWorkers(),
		now: Date.now,
		newId,
		providers: bound.get(ctx)?.providers ?? new Map(),
		context: contextSourceOf(ctx, runtime.storage),
		...(boundPush.has(ctx)
			? {
					push: boundPush.get(ctx),
					inbox: { kv: ctx.kv, hints: pushHintsCollection(ctx.storage), now: Date.now },
				}
			: {}),
	};
	const keep: UploadKeeper = async (uploadId) =>
		(await latestSourceUploads(collection)).has(uploadId);
	const deps: EngineDeps = {
		...pluginCollections(ctx.storage),
		content: new EmDashContent(runtime, actor, (collection, entryId, userId) =>
			isEntryHeld(runtime.db, runtime.rooms, collection, entryId, userId),
		),
		lookups: new EmDashLookups(ctx.taxonomies, ctx.bylines, runtime),
		// Media is fetched behind the same SSRF guard as URL sources, without credentials unless a
		// source's provider supplies a download header (Wave 7, `downloadAuth` below).
		media: new EmDashMedia(runtime, actor?.id ?? null, runtime.config.maxUploadSize),
		mediaFetcher: createMediaFetcher(net, monotonicNow),
		source: uploads,
		now: Date.now,
		monotonic: monotonicNow,
		newId,
		// Wave 3: a job's source provider refreshes its expiring attachment links. Without any
		// provider that can, no job reads its source row for it.
		...([...(sources.providers?.values() ?? [])].some(
			(p) => typeof p.refreshAttachment === "function",
		)
			? { attachmentRefresh: (sourceId: string) => attachmentRefreshOf(sources, sourceId) }
			: {}),
		// Wave 7: a job's source provider supplies the header for media that needs its credentials.
		// Without any provider that can, no batch reads its source row for it.
		...([...(sources.providers?.values() ?? [])].some(
			(p) => typeof p.downloadHeaders === "function",
		)
			? { downloadAuth: (sourceId: string) => downloadAuthOf(sources, sourceId) }
			: {}),
	};
	const xlsx: XlsxStaging = {
		storage: runtime.storage,
		maxXlsxBytes: maxXlsxBytes(),
		maxSourceBytes: maxSourceBytes(),
		workers: onWorkers(),
		bufferBytes: XLSX_WORKERS_BUFFER,
	};
	return { deps, uploads, storage: runtime.storage, runtime, actor, sources, keep, xlsx };
}

/** A cron task's services: the route services' builder with no actor (spec Ruling 4). */
export function withScheduledServices<T>(
	ctx: PluginContext,
	run: (services: Services) => Promise<T>,
): Promise<T> {
	return withRuntime((runtime) => run(buildServices(ctx, runtime, null)));
}

/**
 * Creates a job as `jobs/create` always has (M6c: shared with `jobs/plan` and `jobs/start`,
 * which pass the template they resolved themselves, plan Ruling 8). A saved template is read
 * once, here or by the caller; everything below uses it as an inline template, and the job
 * stores a snapshot of it.
 */
export async function createJobFrom(
	ctx: PluginContext,
	{ deps, runtime, sources, xlsx }: Services,
	request: JobRequest,
	given?: ResolvedTemplate,
): Promise<Job | SkippedJob> {
	await ensureRetentionScheduled(ctx);
	const resolved =
		given ??
		(request.templateId === undefined
			? { template: request.template }
			: await resolveJobTemplate(
					templatesCollection(ctx.storage),
					request.templateId,
					request.templateRevision,
				));
	const { template } = resolved;
	// Read once here and stored on the job, so a resumed or retried job converts the same way.
	const siteTimezone = needsSiteTimezone(template) ? await readSiteTimezone() : undefined;
	// Read once here: whether a published entry's update can be scheduled (M5b), and whether the
	// collection allows schedules at all. The same read serves the job's schema lookup for it.
	const own = await readPublishAtCollection(runtime.schemaRegistry, template);
	const revisions = own === null ? undefined : own.revisions;
	const scheduling = own?.scheduling;
	// connectors.md §2.18.5 (D43, D50): a WordPress, Shopify or WooCommerce source's job drafts
	// unless it is told to publish, and one that publishes carries its resource's warning unless
	// its template is guarded or dismissed.
	const { publish, warning } = await publishingOf(sources.sources, {
		publish: request.publish,
		sourceIds: [request.sourceId, request.linkSourceId, request.feedSourceId],
		template,
		marks: resolved.marks,
		// Task 12 N4 (as on WordPress): a one-key re-import, which runs no missing phase, still
		// counts as guarded: the filter keeps hidden records out, and the template's runs unpublish.
		missing: request.missing,
	});
	// connectors.md D49: `fetched` are the warnings of the fetch that staged `upload`.
	const start = (upload: string, fromSource?: string, fetched: readonly string[] = []) => {
		const warnings = [...(warning === undefined ? [] : [warning]), ...fetched];
		const feed = fromSource ?? request.feedSourceId;
		const options: StartJobInput = {
			uploadId: upload,
			template,
			dryRun: request.dryRun,
			...(request.id === undefined ? {} : { id: request.id }),
			...(request.origin === undefined ? {} : { origin: request.origin }),
			...(request.dryRunOf === undefined ? {} : { dryRunOf: request.dryRunOf }),
			...(resolved.saved === undefined ? {} : { savedTemplate: resolved.saved }),
			...(request.scheduleId === undefined ? {} : { scheduleId: request.scheduleId }),
			...(request.scheduled === undefined ? {} : { scheduled: request.scheduled }),
			...(fromSource === undefined ? {} : { sourceId: fromSource }),
			// M6b (spec Ruling 33): the URL source whose data the job reads.
			...(feed === undefined ? {} : { feedSourceId: feed }),
			...(request.journal === undefined ? {} : { journal: request.journal }),
			...(request.missing === undefined ? {} : { missing: request.missing }),
			...(request.minRecords === undefined ? {} : { minRecords: request.minRecords }),
			...(request.onlyKey === undefined ? {} : { onlyKey: request.onlyKey }),
			mediaMaxBytes: mediaMaxBytes(runtime.config.maxUploadSize, onWorkers()),
			...(siteTimezone === undefined ? {} : { siteTimezone }),
			...(revisions === undefined ? {} : { revisions }),
			...(scheduling === undefined ? {} : { scheduling }),
			...(publish === undefined ? {} : { publish }),
			...(warnings.length === 0 ? {} : { warnings }),
			...(request.batchSize === undefined ? {} : { batchSize: request.batchSize }),
			...(request.budgetMs === undefined ? {} : { budgetMs: request.budgetMs }),
		};
		return startImport(
			deps,
			xlsx,
			options,
			(collection) =>
				own !== null && collection === own.collection
					? Promise.resolve(own.fields)
					: listSchemaFields(runtime.schemaRegistry, collection),
			(locale) => resolveSiteLocale(locale),
			(sourceLocale, locale) => resolveTranslationLocale(sourceLocale, locale),
		);
	};
	// Task 34: onlyKey turns the missing phase off, so it never reads a partial feed either.
	const missing = request.onlyKey === undefined ? request.missing : false;
	if (request.sourceId !== undefined) {
		const options = {
			force: request.force ?? false,
			dryRun: request.dryRun,
			// The unchanged-content skip also compares the template (spec Ruling 29).
			template: await jobTemplateRef(resolved),
			// Task 32: a paged template fetches every page; the schema allows it for JSON and JSON
			// Lines only.
			paged: pagedSourceOf(template),
			// Task 34: the latest staged file, which must be the whole feed for a missing phase.
			reuseStaged: request.reuseStaged,
			onlyKey: request.onlyKey !== undefined,
			missingPhase: missing !== false && hasMissingRule(template),
			format: formatOfTemplate(template),
		};
		// A workbook is fetched only up to the XLSX file limit.
		const limits = fetchLimitsFor(template, sources.limits, xlsx.maxXlsxBytes);
		return jobFromSource({ ...sources, limits }, request.sourceId, options, start);
	}
	if (request.uploadId === undefined) {
		throw new PluginRouteError("VALIDATION_ERROR", "Set exactly one of uploadId and sourceId", 400);
	}
	// Ruling 34 I6: never a missing-entries phase on page 1 of a paged feed.
	await assertWholeFeed(sources.sources, request.uploadId, template, missing);
	const link = request.linkSourceId;
	if (link === undefined) return start(request.uploadId);
	// Task 34 fix 1: a source dry run imported for real keeps its source, as jobFromSource's job.
	const job = await start(
		request.uploadId,
		link,
		await fetchWarningsFor(sources.sources, link, request.uploadId),
	);
	if (!request.dryRun && request.onlyKey === undefined) {
		// Best effort: the job exists, so a storage error here must not fail the request.
		await recordPinnedImport(
			sources,
			link,
			request.uploadId,
			job.id,
			await jobTemplateRef(resolved),
			formatOfTemplate(template),
		).catch(() => {});
	}
	return job;
}
