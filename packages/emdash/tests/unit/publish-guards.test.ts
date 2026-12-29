import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { M } from "../../src/admin/messages.js";
import * as admin from "../../src/admin/publish-warning.js";
import {
	DRAFT_BY_DEFAULT_KINDS,
	DRAFT_MODE,
	DRAFT_MODES,
	draftsByDefault,
	guardKeyOf,
	PUBLISH_GUARDS,
	PUBLISH_WARNING_ADVICE,
	publishDefaultOf,
	publishGuardOf,
	publishingOf,
	resourceOf,
	WORDPRESS_KIND,
	WORDPRESS_PUBLIC_FILTER,
	WORDPRESS_PUBLISH_WARNING,
} from "../../src/plugin/publish-guards.js";
import { MemoryKv } from "./fakes.js";

const doc = readFileSync(new URL("../../../../docs/shared/connectors.md", import.meta.url), "utf8");

/** The D50 paragraph of connectors.md §2.18.5, its whitespace collapsed. */
const d50 = (() => {
	const start = doc.indexOf("**Shopify and WooCommerce (D50 adds this).**");
	const end = doc.indexOf("- **Sources that read drafts", start);
	return doc.slice(start, end).replace(/\s+/g, " ");
})();

/** The guards with a filter a test expects: kind, resource, filter. */
const FILTERS: readonly [string, string, string][] = [
	["wordpress", "*", "status = 'publish' and protected = false"],
	["shopify", "products", "status = 'ACTIVE'"],
	["shopify", "articles", "isPublished = true"],
	["shopify", "pages", "isPublished = true"],
	["woocommerce", "products", "status = 'publish'"],
];

/** The draft modes' guards (D72): kind, key, no filter. */
const DRAFT_GUARDS: readonly [string, string, undefined][] = [
	"sanity",
	"strapi",
	"ghost",
	"contentful",
	"notion",
].map((kind) => [kind, "mode:drafts", undefined]);

/** Every guard a test expects, in the order `PUBLISH_GUARDS` holds them. */
const GUARDS = [...FILTERS, ...DRAFT_GUARDS];

describe("the publish default and warning (connectors.md §2.18.5, D43, D50)", () => {
	it("keeps the admin's kinds, filters and texts the server's", () => {
		expect(admin.WORDPRESS_KIND).toBe(WORDPRESS_KIND);
		expect(admin.WORDPRESS_PUBLIC_FILTER).toBe(WORDPRESS_PUBLIC_FILTER);
		// One list of kinds and one map of guards, keyed by kind and then by resource.
		expect(admin.DRAFT_BY_DEFAULT_KINDS).toEqual(DRAFT_BY_DEFAULT_KINDS);
		expect(DRAFT_BY_DEFAULT_KINDS).toEqual(["wordpress", "shopify", "woocommerce"]);
		const server = Object.entries(PUBLISH_GUARDS).flatMap(([kind, byResource]) =>
			Object.entries(byResource).map(([resource, g]) => [kind, resource, g.filter]),
		);
		expect(server).toEqual(GUARDS);
		const mirrored = Object.entries(admin.PUBLISH_GUARDS).flatMap(([kind, byResource]) =>
			Object.entries(byResource).map(([resource, g]) => [kind, resource, g.filter]),
		);
		expect(mirrored).toEqual(GUARDS);
		expect(admin.DRAFT_MODE).toBe(DRAFT_MODE);
		expect(admin.DRAFT_MODES).toEqual(DRAFT_MODES);
		for (const [kind, resource] of GUARDS) {
			expect(admin.PUBLISH_GUARDS[kind]?.[resource]?.warning.message, `${kind} ${resource}`).toBe(
				PUBLISH_GUARDS[kind]?.[resource]?.warning,
			);
		}
		expect(M.publishWarning.message).toBe(WORDPRESS_PUBLISH_WARNING);
		expect(PUBLISH_GUARDS.wordpress?.["*"]?.warning).toBe(WORDPRESS_PUBLISH_WARNING);
	});

	it("says the WordPress warning as connectors.md §2.18.5 words it", () => {
		const said = /The text\s+says:\s+"([^"]+)"/.exec(doc)?.[1]?.replace(/\s+/g, " ");
		expect(said).toBe(WORDPRESS_PUBLISH_WARNING);
	});

	it("says each store warning as D50's paragraph words it, with the same advice", () => {
		const sentences = [...d50.matchAll(/"(This job publishes [^"]+)"/g)].map((m) => m[1]);
		const advice = /each followed by "([^"]+)"/.exec(d50)?.[1];
		expect(advice).toBe(PUBLISH_WARNING_ADVICE);
		expect(WORDPRESS_PUBLISH_WARNING.endsWith(` ${PUBLISH_WARNING_ADVICE}`)).toBe(true);
		expect(sentences).toHaveLength(4);
		expect(
			[
				PUBLISH_GUARDS.shopify?.products,
				PUBLISH_GUARDS.shopify?.articles,
				PUBLISH_GUARDS.shopify?.pages,
				PUBLISH_GUARDS.woocommerce?.products,
			].map((g) => g?.warning),
		).toEqual(sentences.map((s) => `${s} ${PUBLISH_WARNING_ADVICE}`));
	});

	it("names each filter as D50's paragraph does", () => {
		for (const [, , filter] of FILTERS.slice(1)) expect(d50).toContain(`\`${filter}\``);
	});

	it("reads a source's resource from its config, else products", () => {
		expect(resourceOf({ resource: "articles" })).toBe("articles");
		expect(resourceOf({})).toBe("products");
		expect(resourceOf({ resource: 3 })).toBe("products");
		expect(resourceOf(undefined)).toBe("products");
		expect(admin.resourceOf({ resource: "pages" })).toBe("pages");
		expect(admin.resourceOf(null)).toBe("products");
	});

	it("finds a guard by kind and resource; collections and categories have none", () => {
		expect(publishGuardOf("wordpress", "products")?.filter).toBe(WORDPRESS_PUBLIC_FILTER);
		expect(publishGuardOf("shopify", "products")?.filter).toBe("status = 'ACTIVE'");
		expect(publishGuardOf("shopify", "articles")?.filter).toBe("isPublished = true");
		expect(publishGuardOf("shopify", "pages")?.filter).toBe("isPublished = true");
		expect(publishGuardOf("woocommerce", "products")?.filter).toBe("status = 'publish'");
		expect(publishGuardOf("shopify", "collections")).toBeUndefined();
		expect(publishGuardOf("woocommerce", "categories")).toBeUndefined();
		expect(publishGuardOf("ghost", "products")).toBeUndefined();
		expect(publishGuardOf(undefined, "products")).toBeUndefined();
		expect(admin.publishGuardOf("shopify", "articles")?.filter).toBe("isPublished = true");
		expect(admin.publishGuardOf("shopify", "collections")).toBeUndefined();
	});

	it("defaults publish to false for the draft-by-default kinds, every resource", async () => {
		for (const kind of ["wordpress", "shopify", "woocommerce"]) {
			expect(publishDefaultOf({ kind }), kind).toBe(false);
		}
		expect(publishDefaultOf({ kind: "ghost" })).toBe(true);
		expect(publishDefaultOf({})).toBe(true);
		expect(publishDefaultOf(null)).toBe(true);
		const sources = new MemoryKv<{
			id: string;
			name: string;
			kind?: string;
			config?: Record<string, unknown>;
		}>();
		await sources.put("WP", { id: "WP", name: "Blog", kind: "wordpress" });
		await sources.put("URL", { id: "URL", name: "Feed" });
		await sources.put("SC", {
			id: "SC",
			name: "Collections",
			kind: "shopify",
			config: { resource: "collections" },
		});
		const kv = sources as never;
		const job = { template: {}, marks: undefined, missing: undefined };
		const of = (publish: boolean | undefined, sourceIds: (string | undefined)[]) =>
			publishingOf(kv, { ...job, publish, sourceIds });
		const none = { warning: undefined };
		expect(await of(undefined, [undefined, "WP"])).toEqual({ publish: false, ...none });
		expect(await of(true, ["WP"])).toEqual({ publish: true, warning: WORDPRESS_PUBLISH_WARNING });
		expect(await of(undefined, ["URL"])).toEqual({ publish: undefined, ...none });
		expect(await of(true, ["URL"])).toEqual({ publish: true, ...none });
		expect(await of(undefined, ["gone"])).toEqual({ publish: undefined, ...none });
		expect(await of(undefined, [])).toEqual({ publish: undefined, ...none });
		// Collections draft by default and never warn (D50).
		expect(await of(undefined, ["SC"])).toEqual({ publish: false, ...none });
		expect(await of(true, ["SC"])).toEqual({ publish: true, ...none });
	});

	it("warns with each store resource's text unless its own guard is in place", async () => {
		const sources = new MemoryKv<{
			id: string;
			name: string;
			kind?: string;
			config?: Record<string, unknown>;
		}>();
		await sources.put("SP", { id: "SP", name: "Products", kind: "shopify", config: {} });
		await sources.put("SA", {
			id: "SA",
			name: "Articles",
			kind: "shopify",
			config: { resource: "articles" },
		});
		await sources.put("WC", {
			id: "WC",
			name: "Store",
			kind: "woocommerce",
			config: { resource: "products" },
		});
		const kv = sources as never;
		const guarded = (filter: string) => ({
			template: { source: { filter }, rules: { missing: { action: "unpublish" } } },
			marks: { wizardFilter: filter },
			missing: undefined as unknown,
		});
		const run = (id: string, job: ReturnType<typeof guarded>) =>
			publishingOf(kv, { ...job, publish: true, sourceIds: [id] });
		const plain = { template: {}, marks: undefined, missing: undefined };
		expect((await publishingOf(kv, { ...plain, publish: true, sourceIds: ["SP"] })).warning).toBe(
			PUBLISH_GUARDS.shopify?.products?.warning,
		);
		expect((await publishingOf(kv, { ...plain, publish: true, sourceIds: ["SA"] })).warning).toBe(
			PUBLISH_GUARDS.shopify?.articles?.warning,
		);
		expect((await publishingOf(kv, { ...plain, publish: true, sourceIds: ["WC"] })).warning).toBe(
			PUBLISH_GUARDS.woocommerce?.products?.warning,
		);
		expect((await run("SP", guarded("status = 'ACTIVE'"))).warning).toBeUndefined();
		expect((await run("SA", guarded("isPublished = true"))).warning).toBeUndefined();
		expect((await run("WC", guarded("status = 'publish'"))).warning).toBeUndefined();
		// Another resource's guard, even recorded as the wizard's, doesn't guard this one.
		expect((await run("SA", guarded("status = 'ACTIVE'"))).warning).toBe(
			PUBLISH_GUARDS.shopify?.articles?.warning,
		);
		expect((await run("WC", guarded(WORDPRESS_PUBLIC_FILTER))).warning).toBe(
			PUBLISH_GUARDS.woocommerce?.products?.warning,
		);
		// The job must run the unpublish rule: an override that turns missing off unguards it.
		const off = { ...guarded("status = 'ACTIVE'"), missing: false };
		expect((await run("SP", off)).warning).toBe(PUBLISH_GUARDS.shopify?.products?.warning);
		// A dismissal silences it.
		const dismissed = { ...plain, marks: { publishWarningDismissed: true } };
		expect(
			(await publishingOf(kv, { ...dismissed, publish: true, sourceIds: ["SA"] })).warning,
		).toBeUndefined();
	});

	it("warns for a publishing job unless the template is safe or dismissed (admin)", () => {
		const base: admin.PublishWarningInput = {
			kind: "wordpress",
			resource: undefined,
			publish: true,
			filter: WORDPRESS_PUBLIC_FILTER,
			wizardFilter: null,
			missingAction: "unpublish",
			dismissed: false,
		};
		// The same filter, written by hand, isn't the one the wizard inserted.
		expect(admin.publishWarned(base)).toBe(true);
		const safe = { ...base, wizardFilter: WORDPRESS_PUBLIC_FILTER };
		expect(admin.publishWarned(safe)).toBe(false);
		expect(admin.publishWarned({ ...safe, missingAction: "trash" })).toBe(true);
		expect(admin.publishWarned({ ...safe, missingAction: undefined })).toBe(true);
		expect(admin.publishWarned({ ...safe, filter: `${WORDPRESS_PUBLIC_FILTER} and x` })).toBe(true);
		expect(admin.publishWarned({ ...base, dismissed: true })).toBe(false);
		expect(admin.publishWarned({ ...base, publish: false })).toBe(false);
		expect(admin.publishWarned({ ...base, kind: "ghost" })).toBe(false);
		// The store kinds, by resource (D50).
		const shop = { ...base, kind: "shopify", filter: undefined };
		expect(admin.publishWarned({ ...shop, resource: "products" })).toBe(true);
		expect(admin.publishWarned({ ...shop, resource: "articles" })).toBe(true);
		expect(admin.publishWarned({ ...shop, resource: "collections" })).toBe(false);
		expect(admin.publishWarned({ ...base, kind: "woocommerce", resource: "categories" })).toBe(
			false,
		);
		const active = { ...shop, filter: "status = 'ACTIVE'", wizardFilter: "status = 'ACTIVE'" };
		expect(admin.publishWarned({ ...active, resource: "products" })).toBe(false);
		expect(admin.publishWarned({ ...active, resource: "articles" })).toBe(true);
	});
});

/** The D72 paragraph of connectors.md §2.18.5, its whitespace collapsed. */
const d72 = (() => {
	const start = doc.indexOf("**Sources that read drafts (D72 adds this).**");
	const end = doc.indexOf("- **Scheduled posts**", start);
	return doc.slice(start, end).replace(/\s+/g, " ");
})();

/** One case of docs/shared/fixtures/publish-guard-cases.json (its README). */
interface GuardCase {
	kind: string | null;
	config: Record<string, unknown> | null;
	guardKey: string;
	filter: string | null;
	publishDefault: boolean;
	warning: string | null;
	warningWithAlternative: string | null;
	warningWithRecordedFilter: string | null;
}

const guardCases = JSON.parse(
	readFileSync(
		new URL("../../../../docs/shared/fixtures/publish-guard-cases.json", import.meta.url),
		"utf8",
	),
) as GuardCase[];

/** A source store holding one row per draft mode, its other mode, and a Shopify one. */
async function draftSources() {
	const sources = new MemoryKv<{
		id: string;
		name: string;
		kind?: string;
		config?: Record<string, unknown>;
	}>();
	const rows: [string, string, Record<string, unknown>][] = [
		["SD", "sanity", { perspective: "drafts", token: "t" }],
		["SP", "sanity", { perspective: "published" }],
		["TD", "strapi", { status: "draft" }],
		["GA", "ghost", { status: "all" }],
		["GP", "ghost", { status: "published" }],
		["CP", "contentful", { api: "preview" }],
		["NA", "notion", { archived: true }],
		["NN", "notion", {}],
	];
	for (const [id, kind, config] of rows) await sources.put(id, { id, name: id, kind, config });
	return sources as never;
}

describe("sources that read drafts (connectors.md §2.18.5, D72)", () => {
	it("keeps one table of draft modes, by kind", () => {
		expect(DRAFT_MODES).toEqual({
			sanity: { key: "perspective", values: ["drafts"] },
			strapi: { key: "status", values: ["draft"] },
			ghost: { key: "status", values: ["all"] },
			contentful: { key: "api", values: ["preview"] },
			notion: { key: "archived", values: [true] },
		});
		// Each mode is named in D72's paragraph, as its config writes it.
		for (const [kind, mode] of Object.entries(DRAFT_MODES)) {
			const value = JSON.stringify(mode.values[0]);
			expect(d72, kind).toContain(`\`${mode.key}: ${value}\``);
		}
	});

	it("says each draft mode's warning as D72's paragraph words it, with no filter to offer", () => {
		const sentences = [...d72.matchAll(/"(This job publishes [^"]+)"/g)].map((m) => m[1]);
		expect(sentences).toHaveLength(5);
		expect(
			["sanity", "strapi", "ghost", "contentful", "notion"].map(
				(kind) => PUBLISH_GUARDS[kind]?.[DRAFT_MODE]?.warning,
			),
		).toEqual(sentences);
		for (const kind of Object.keys(DRAFT_MODES)) {
			expect(PUBLISH_GUARDS[kind]?.[DRAFT_MODE]?.filter, kind).toBeUndefined();
			// The store kinds' advice names a filter these sources don't have.
			expect(PUBLISH_GUARDS[kind]?.[DRAFT_MODE]?.warning, kind).not.toContain(
				PUBLISH_WARNING_ADVICE,
			);
		}
	});

	it("looks a source in a draft mode up by mode:drafts, any other by its resource", () => {
		expect(guardKeyOf("sanity", { perspective: "drafts" })).toBe(DRAFT_MODE);
		expect(guardKeyOf("strapi", { status: "draft" })).toBe(DRAFT_MODE);
		expect(guardKeyOf("ghost", { status: "all" })).toBe(DRAFT_MODE);
		expect(guardKeyOf("contentful", { api: "preview" })).toBe(DRAFT_MODE);
		expect(guardKeyOf("notion", { archived: true })).toBe(DRAFT_MODE);
		expect(guardKeyOf("sanity", { perspective: "published" })).toBe("products");
		expect(guardKeyOf("notion", { archived: "true" })).toBe("products");
		// Another kind's mode isn't this kind's.
		expect(guardKeyOf("ghost", { status: "draft" })).toBe("products");
		expect(guardKeyOf("shopify", { status: ["DRAFT"], resource: "articles" })).toBe("articles");
		expect(guardKeyOf("wordpress", undefined)).toBe("products");
		expect(guardKeyOf(undefined, { perspective: "drafts" })).toBe("products");
		// An inherited key isn't the config's.
		expect(guardKeyOf("sanity", Object.create({ perspective: "drafts" }))).toBe("products");
		expect(guardKeyOf("toString", { key: "x" })).toBe("products");
		expect(admin.guardKeyOf("ghost", { status: "all" })).toBe(DRAFT_MODE);
		expect(admin.guardKeyOf("ghost", { status: "published" })).toBe("products");
	});

	it("drafts by default in a draft mode only", () => {
		expect(draftsByDefault("sanity", DRAFT_MODE)).toBe(true);
		expect(draftsByDefault("sanity", "products")).toBe(false);
		expect(draftsByDefault("sanity")).toBe(false);
		expect(draftsByDefault("shopify", "collections")).toBe(true);
		expect(admin.draftsByDefault("notion", DRAFT_MODE)).toBe(true);
		expect(admin.draftsByDefault("notion")).toBe(false);
		expect(publishDefaultOf({ kind: "sanity", config: { perspective: "drafts" } })).toBe(false);
		expect(publishDefaultOf({ kind: "sanity", config: { perspective: "published" } })).toBe(true);
		expect(publishDefaultOf({ kind: "notion", config: { archived: true } })).toBe(false);
		expect(publishDefaultOf({ kind: "notion" })).toBe(true);
	});

	it("starts a job unpublished, and warns when it publishes", async () => {
		const kv = await draftSources();
		const job = { template: {}, marks: undefined, missing: undefined };
		const of = (publish: boolean | undefined, id: string) =>
			publishingOf(kv, { ...job, publish, sourceIds: [id] });
		for (const [id, kind] of [
			["SD", "sanity"],
			["TD", "strapi"],
			["GA", "ghost"],
			["CP", "contentful"],
			["NA", "notion"],
		] as const) {
			expect(await of(undefined, id), id).toEqual({ publish: false, warning: undefined });
			expect(await of(false, id), id).toEqual({ publish: false, warning: undefined });
			expect(await of(true, id), id).toEqual({
				publish: true,
				warning: PUBLISH_GUARDS[kind]?.[DRAFT_MODE]?.warning,
			});
		}
		// The published modes keep the engine's default and never warn.
		for (const id of ["SP", "GP", "NN"]) {
			expect(await of(undefined, id), id).toEqual({ publish: undefined, warning: undefined });
			expect(await of(true, id), id).toEqual({ publish: true, warning: undefined });
		}
	});

	it("still warns for a template with no filter: there is none to carry", async () => {
		const kv = await draftSources();
		const warning = PUBLISH_GUARDS.sanity?.[DRAFT_MODE]?.warning;
		const run = (template: unknown, marks: { wizardFilter?: string } | undefined) =>
			publishingOf(kv, { publish: true, sourceIds: ["SD"], template, marks, missing: undefined });
		const unpublish = { rules: { missing: { action: "unpublish" } } };
		// An inline template: no filter, no marks, and the unpublish rule.
		expect((await run(unpublish, undefined)).warning).toBe(warning);
		// A saved one with no filter recorded.
		expect((await run(unpublish, {})).warning).toBe(warning);
		// Another guard's filter, even recorded as the wizard's, doesn't guard it.
		const filter = WORDPRESS_PUBLIC_FILTER;
		expect(
			(await run({ ...unpublish, source: { filter } }, { wizardFilter: filter })).warning,
		).toBe(warning);
		// Only a dismissal silences it.
		const dismissed = await publishingOf(kv, {
			publish: true,
			sourceIds: ["SD"],
			template: {},
			marks: { publishWarningDismissed: true },
			missing: undefined,
		});
		expect(dismissed).toEqual({ publish: true, warning: undefined });
	});

	it("still warns for a template with no filter in the admin, and offers no filter", () => {
		const base: admin.PublishWarningInput = {
			kind: "contentful",
			resource: DRAFT_MODE,
			publish: true,
			filter: undefined,
			wizardFilter: undefined,
			missingAction: "unpublish",
			dismissed: false,
		};
		expect(admin.publishWarningOf(base)?.warning).toBe(M.publishWarningContentfulDrafts);
		expect(admin.publishWarningOf(base)?.filter).toBeUndefined();
		expect(admin.publishWarned({ ...base, wizardFilter: null })).toBe(true);
		expect(admin.publishWarned({ ...base, publish: false })).toBe(false);
		expect(admin.publishWarned({ ...base, dismissed: true })).toBe(false);
		expect(admin.publishWarned({ ...base, resource: "products" })).toBe(false);
		expect(admin.publishWarned({ ...base, resource: undefined })).toBe(false);
	});

	it("replays docs/shared/fixtures/publish-guard-cases.json in the admin", () => {
		expect(guardCases.length).toBeGreaterThan(20);
		const modes = guardCases.filter((c) => c.guardKey === DRAFT_MODE).map((c) => c.kind);
		expect(new Set(modes)).toEqual(new Set(Object.keys(DRAFT_MODES)));
		for (const c of guardCases) {
			const kind = c.kind ?? undefined;
			const label = JSON.stringify([c.kind, c.config]);
			const key = admin.guardKeyOf(kind, c.config);
			expect(key, label).toBe(c.guardKey);
			expect(guardKeyOf(kind, c.config), label).toBe(c.guardKey);
			expect(admin.publishGuardOf(kind, key)?.filter ?? null, label).toBe(c.filter);
			expect(admin.draftsByDefault(kind, key), label).toBe(!c.publishDefault);
			const input: admin.PublishWarningInput = {
				kind,
				resource: key,
				publish: true,
				filter: undefined,
				wizardFilter: undefined,
				missingAction: undefined,
				dismissed: false,
			};
			expect(admin.publishWarningOf(input)?.warning.message ?? null, label).toBe(c.warning);
			const alternative = {
				...input,
				filter: c.filter ?? undefined,
				wizardFilter: c.filter,
				missingAction: "unpublish",
			};
			expect(admin.publishWarningOf(alternative)?.warning.message ?? null, label).toBe(
				c.warningWithAlternative,
			);
			const recorded = {
				...input,
				filter: "status = 'published'",
				wizardFilter: "status = 'published'",
				missingAction: "unpublish",
			};
			expect(admin.publishWarningOf(recorded)?.warning.message ?? null, label).toBe(
				c.warningWithRecordedFilter,
			);
			expect(c.warningWithRecordedFilter, label).toBe(c.warning);
		}
	});
});
