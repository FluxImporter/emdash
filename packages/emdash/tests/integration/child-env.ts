/**
 * Vitest copies `import.meta.env` into `process.env` (`DEV`, `PROD`, `SSR`, `MODE`, `BASE_URL`).
 * Astro would inline a `DEV` from the environment as a string, so a child `astro dev` or
 * `astro build` gets none of them (Task 11 review I1).
 */
const VITEST_SYNCED = new Set(["DEV", "PROD", "SSR", "MODE", "BASE_URL"]);

/**
 * The environment for a child `astro dev` or `astro build`: the parent's, without Vitest's markers
 * (`NODE_ENV=test`, `TEST`, `VITEST*`, which leave `astro dev` answering every request with 404)
 * and without the keys Vitest syncs from `import.meta.env`, so the child runs as a real `astro`
 * command. `extra` is added last.
 */
export function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (key === "NODE_ENV" || key === "TEST" || key.startsWith("VITEST")) continue;
		if (VITEST_SYNCED.has(key)) continue;
		env[key] = value;
	}
	return { ...env, ...extra };
}
