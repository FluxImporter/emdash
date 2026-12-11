import type { AstroIntegration } from "astro";
import { MAX_SOURCE_BYTES_DEFAULT } from "./config.js";

export interface FluxImporterRoutesOptions {
	/** Largest accepted upload in bytes. Default 50 MiB. */
	maxSourceBytes?: number;
	/**
	 * Lets URL sources reach private and loopback addresses, for development and tests. Honoured
	 * only when `import.meta.env.DEV` is true; production builds ignore it.
	 */
	allowPrivateNetwork?: boolean;
	/**
	 * The upload route's module, for a package that wraps this one (Flux Importer Pro). Default
	 * `@fluximporter/emdash/astro/upload`.
	 */
	uploadEntrypoint?: string;
	/** More packages to bundle with this one, such as the wrapping package. */
	bundle?: readonly string[];
}

export const UPLOAD_ROUTE = "/_emdash/api/fluximporter/uploads";

/**
 * Every module of the `kysely` package (with any package manager's layout, on any OS), but not
 * packages whose names only start with it, such as `kysely-d1`.
 */
const KYSELY_MODULES = /node_modules[\\/]kysely[\\/]/;

/**
 * This package. Installed from npm it sits in node_modules, which Vite leaves to Node at run time
 * unless told otherwise; bundling it applies the `define` values below and `import.meta.env`.
 */
const PACKAGE = "@fluximporter/emdash";

/**
 * The folder of the `@tanstack/react-query` copy that EmDash's admin uses, found the way EmDash
 * finds the admin's Lingui: from the site's `emdash`, through its `@emdash-cms/admin`. Undefined
 * when it can't be found.
 *
 * The admin depends on an exact React Query version, while plugins peer-depend on `*` as EmDash's
 * docs say. npm 11 installs the newest React Query for the peer at the site's root and nests the
 * admin's own copy, so the plugin's pages would get a second React Query and fail with "No
 * QueryClient set". pnpm shares one copy. EmDash already points `@lingui/core` and `@lingui/react`
 * at the admin's copies; React Query needs the same.
 *
 * `process.getBuiltinModule` keeps `node:module` out of the module's imports: this file is also
 * bundled into the site's server, Workers included, where only this config-time code would use it.
 */
export function adminReactQueryDir(root: URL): string | undefined {
	try {
		const { createRequire } = process.getBuiltinModule("node:module");
		const { dirname } = process.getBuiltinModule("node:path");
		const emdash = createRequire(new URL("package.json", root)).resolve("emdash");
		const admin = createRequire(emdash).resolve("@emdash-cms/admin");
		return dirname(createRequire(admin).resolve("@tanstack/react-query/package.json"));
	} catch {
		return undefined;
	}
}

/**
 * Adds the streamed upload route. Plugin routes buffer bodies and cap them at 8 MiB, so the
 * upload is a trusted Astro route under `/_emdash/api/`, where EmDash's auth and CSRF
 * middleware apply (verification report, question 5).
 *
 * It also keeps `kysely` in one server chunk. With EmDash 1.2.0, Astro 7 (Vite 8, Rolldown) and
 * `@astrojs/cloudflare` 14, a site's build splits kysely into chunks that import each other, and
 * the built Worker fails at load with "Class extends value undefined is not a constructor or
 * null" (a class there extends `OperationNodeTransformer` before its chunk has run). This happens
 * without the plugin too; the Node build happens to load the chunks in a safe order. Astro 6
 * (Vite 7) bundles with Rollup and ignores `rolldownOptions`; its Node build works without it.
 */
export function fluxImporterRoutes(options: FluxImporterRoutesOptions = {}): AstroIntegration {
	const max = options.maxSourceBytes ?? MAX_SOURCE_BYTES_DEFAULT;
	if (!Number.isSafeInteger(max) || max < 1) {
		throw new Error("fluxImporterRoutes: maxSourceBytes must be a positive integer");
	}
	return {
		name: "fluximporter-routes",
		hooks: {
			"astro:config:setup": ({ config, injectRoute, logger, updateConfig }) => {
				const reactQuery = adminReactQueryDir(config.root);
				if (reactQuery === undefined) {
					logger.warn(
						"Couldn't find the admin's @tanstack/react-query; if Flux Importer's pages say \"No QueryClient set\", install the admin's React Query version in the site.",
					);
				}
				updateConfig({
					vite: {
						resolve: {
							alias: reactQuery ? [{ find: "@tanstack/react-query", replacement: reactQuery }] : [],
						},
						define: {
							__FLUX_IMPORTER_MAX_SOURCE_BYTES__: JSON.stringify(max),
							__FLUX_IMPORTER_ALLOW_PRIVATE_NETWORK__: JSON.stringify(
								options.allowPrivateNetwork === true,
							),
						},
						ssr: { noExternal: [PACKAGE, ...(options.bundle ?? [])] },
						build: {
							rolldownOptions: {
								output: { codeSplitting: { groups: [{ name: "kysely", test: KYSELY_MODULES }] } },
							},
						},
					},
				});
				injectRoute({
					pattern: UPLOAD_ROUTE,
					entrypoint: options.uploadEntrypoint ?? `${PACKAGE}/astro/upload`,
					prerender: false,
				});
			},
		},
	};
}
