import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_SOURCE_BYTES_DEFAULT, maxSourceBytes } from "../../src/astro/config.js";
import {
	adminReactQueryDir,
	fluxImporterRoutes,
	UPLOAD_ROUTE,
} from "../../src/astro/integration.js";

/** This package's folder: a project whose `emdash` brings `@emdash-cms/admin`, like a site. */
const PACKAGE_ROOT = new URL("../../", import.meta.url);

interface ViteConfig {
	resolve: { alias: { find: string; replacement: string }[] };
	ssr: { noExternal: string[] };
	define: Record<string, string>;
	build: {
		rolldownOptions: {
			output: { codeSplitting: { groups: { name: string; test: RegExp }[] } };
		};
	};
}

type SetupArgs = {
	config: { root: URL };
	logger: { warn: (message: string) => void };
	injectRoute: (route: { pattern: string; entrypoint: string; prerender?: boolean }) => void;
	updateConfig: (config: { vite: ViteConfig }) => void;
};

function runSetup(options?: Parameters<typeof fluxImporterRoutes>[0], root = PACKAGE_ROOT) {
	const routes: unknown[] = [];
	const configs: { vite: ViteConfig }[] = [];
	const warnings: string[] = [];
	const integration = fluxImporterRoutes(options);
	const setup = integration.hooks["astro:config:setup"] as unknown as (args: SetupArgs) => void;
	setup({
		config: { root },
		logger: { warn: (m) => warnings.push(m) },
		injectRoute: (r) => routes.push(r),
		updateConfig: (c) => configs.push(c),
	});
	return { integration, routes, configs, warnings };
}

describe("fluxImporterRoutes", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("injects the upload route and passes the size limit to the build", () => {
		const { integration, routes, configs } = runSetup({ maxSourceBytes: 1234 });
		expect(integration.name).toBe("fluximporter-routes");
		expect(routes).toEqual([
			{ pattern: UPLOAD_ROUTE, entrypoint: "@fluximporter/emdash/astro/upload", prerender: false },
		]);
		expect(UPLOAD_ROUTE).toBe("/_emdash/api/fluximporter/uploads");
		expect(configs.map((c) => c.vite.define)).toEqual([
			{
				__FLUX_IMPORTER_MAX_SOURCE_BYTES__: "1234",
				__FLUX_IMPORTER_ALLOW_PRIVATE_NETWORK__: "false",
			},
		]);
	});

	it("passes allowPrivateNetwork to the build", () => {
		expect(runSetup({ allowPrivateNetwork: true }).configs.map((c) => c.vite.define)).toEqual([
			{
				__FLUX_IMPORTER_MAX_SOURCE_BYTES__: String(MAX_SOURCE_BYTES_DEFAULT),
				__FLUX_IMPORTER_ALLOW_PRIVATE_NETWORK__: "true",
			},
		]);
	});

	it("defaults to 50 MiB and rejects a bad limit", () => {
		expect(runSetup().configs.map((c) => c.vite.define)).toEqual([
			{
				__FLUX_IMPORTER_MAX_SOURCE_BYTES__: String(MAX_SOURCE_BYTES_DEFAULT),
				__FLUX_IMPORTER_ALLOW_PRIVATE_NETWORK__: "false",
			},
		]);
		expect(() => fluxImporterRoutes({ maxSourceBytes: 0 })).toThrow("positive integer");
		expect(() => fluxImporterRoutes({ maxSourceBytes: 1.5 })).toThrow("positive integer");
	});

	it("bundles the package itself, so an npm install gets the define values and import.meta.env", () => {
		expect(runSetup().configs.map((c) => c.vite.ssr)).toEqual([
			{ noExternal: ["@fluximporter/emdash"] },
		]);
	});

	it("bundles kysely into one chunk, so a Cloudflare build does not split its class cycle", () => {
		const [config] = runSetup().configs;
		const groups = config?.vite.build.rolldownOptions.output.codeSplitting.groups ?? [];
		expect(groups.map((g) => g.name)).toEqual(["kysely"]);
		const test = groups[0]?.test ?? /$^/;
		for (const id of [
			"/site/node_modules/.pnpm/kysely@0.29.6/node_modules/kysely/dist/esm/index.js",
			"C:\\site\\node_modules\\kysely\\dist\\esm\\query-builder.js",
		]) {
			expect(test.test(id), id).toBe(true);
		}
		for (const id of [
			"/site/node_modules/kysely-d1/dist/index.js",
			"/site/node_modules/emdash/dist/kysely.js",
			"/site/src/kysely/x.ts",
		]) {
			expect(test.test(id), id).toBe(false);
		}
	});

	it("injects the upload route from uploadEntrypoint and bundles the extra packages", () => {
		const { routes, configs } = runSetup({
			uploadEntrypoint: "@fluximporter/emdash-pro/astro/upload",
			bundle: ["@fluximporter/emdash-pro"],
		});
		expect(routes).toEqual([
			{
				pattern: UPLOAD_ROUTE,
				entrypoint: "@fluximporter/emdash-pro/astro/upload",
				prerender: false,
			},
		]);
		expect(configs.map((c) => c.vite.ssr)).toEqual([
			{ noExternal: ["@fluximporter/emdash", "@fluximporter/emdash-pro"] },
		]);
	});

	it("points React Query at the admin's copy, so an npm install has one QueryClient context", () => {
		const { configs, warnings } = runSetup();
		const dir = adminReactQueryDir(PACKAGE_ROOT);
		expect(configs.map((c) => c.vite.resolve.alias)).toEqual([
			[{ find: "@tanstack/react-query", replacement: dir }],
		]);
		expect(warnings).toEqual([]);

		// The admin's own copy: the version its package.json pins, reached through emdash.
		const fromHere = createRequire(new URL("package.json", PACKAGE_ROOT));
		const admin = createRequire(fromHere.resolve("emdash")).resolve("@emdash-cms/admin");
		const adminPackage = createRequire(admin)(join(dirname(admin), "..", "package.json")) as {
			dependencies: Record<string, string>;
		};
		const reactQuery = createRequire(admin)(join(dir ?? "", "package.json")) as {
			name: string;
			version: string;
		};
		expect(reactQuery.name).toBe("@tanstack/react-query");
		expect(reactQuery.version).toBe(adminPackage.dependencies["@tanstack/react-query"]);
	});

	it("adds no alias and warns when the admin's React Query can't be found", () => {
		// Not a missing folder: pnpm's NODE_PATH would still find emdash from there.
		const builtin = process.getBuiltinModule.bind(process);
		vi.spyOn(process, "getBuiltinModule").mockImplementation(((id: string) =>
			id === "node:module"
				? {
						createRequire: () => ({
							resolve: (name: string) => {
								throw Object.assign(new Error(`Cannot find module '${name}'`), {
									code: "MODULE_NOT_FOUND",
								});
							},
						}),
					}
				: builtin(id)) as typeof process.getBuiltinModule);
		expect(adminReactQueryDir(PACKAGE_ROOT)).toBeUndefined();
		const { configs, warnings } = runSetup();
		expect(configs.map((c) => c.vite.resolve.alias)).toEqual([[]]);
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain("No QueryClient set");
	});

	it("falls back to the default limit outside the build", () => {
		expect(maxSourceBytes()).toBe(MAX_SOURCE_BYTES_DEFAULT);
	});
});
