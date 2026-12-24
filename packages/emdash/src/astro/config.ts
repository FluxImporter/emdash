/** Replaced at build time by `fluxImporterRoutes()` through Vite `define`. */
declare const __FLUX_IMPORTER_MAX_SOURCE_BYTES__: number | undefined;
declare const __FLUX_IMPORTER_ALLOW_PRIVATE_NETWORK__: boolean | undefined;

/**
 * On Node the local storage adapter buffers the whole upload in memory
 * (`emdash` src/storage/local.ts:84-94), so the default stays modest.
 */
export const MAX_SOURCE_BYTES_DEFAULT = 50 * 1024 * 1024;

/** XLSX files are read whole into memory to be converted, so they have their own, lower limit. */
export const XLSX_MAX_BYTES = 10 * 1024 * 1024;

export function maxSourceBytes(): number {
	return typeof __FLUX_IMPORTER_MAX_SOURCE_BYTES__ === "number"
		? __FLUX_IMPORTER_MAX_SOURCE_BYTES__
		: MAX_SOURCE_BYTES_DEFAULT;
}

/** The XLSX file limit: 10 MiB, or `maxSourceBytes` when that is lower. */
export function maxXlsxBytes(): number {
	return Math.min(XLSX_MAX_BYTES, maxSourceBytes());
}

let devWarned = false;

/**
 * Whether the code runs in development. A production build replaces `import.meta.env.DEV` with
 * `false`. Only `true` counts: a `DEV` variable in the build's environment (`DEV=0`, or Vitest's
 * `DEV=1`) is inlined as a string, which is never development (Task 11 review I1). Every check
 * that relaxes a rule in development reads it here, never `import.meta.env.DEV` itself. In
 * development (`mode`), a `DEV` that isn't a boolean is reported once with `warn`, since the
 * errors it causes name the rule, not the cause (dialog-lists review M8).
 */
export function isDev(
	dev: unknown = import.meta.env.DEV,
	mode: unknown = import.meta.env.MODE,
	warn: (message: string) => void = console.warn,
): boolean {
	if (!devWarned && mode === "development" && dev !== undefined && typeof dev !== "boolean") {
		devWarned = true;
		warn(
			`Flux Importer: import.meta.env.DEV is ${JSON.stringify(dev)}, not true, usually because a DEV variable is set in the environment or a .env file. Flux Importer treats only true as development, so its development-only rules stay off, such as fluxImporterRoutes({ allowPrivateNetwork: true }). Unset DEV to turn them on.`,
		);
	}
	return dev === true;
}

/**
 * Whether URL sources may reach private and loopback hosts: only when `fluxImporterRoutes()` was
 * given `allowPrivateNetwork: true` and the code runs in development (`isDev`), so the option is
 * ignored in production.
 */
export function allowPrivateNetwork(
	requested: boolean = typeof __FLUX_IMPORTER_ALLOW_PRIVATE_NETWORK__ === "boolean" &&
		__FLUX_IMPORTER_ALLOW_PRIVATE_NETWORK__,
	dev: unknown = import.meta.env.DEV,
): boolean {
	return requested === true && isDev(dev);
}
