import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

/** The repository root, from packages/emdash/tests/unit. */
const ROOT = new URL("../../../../", import.meta.url);
const read = (path: string) => readFile(new URL(path, ROOT), "utf8");

/** Astro 7.5's engines.node; create-emdash 1.7 makes sites on Astro 7.5 (npm install smoke test). */
const ASTRO_MINIMUM = [22, 23, 4];

const parse = (version: string) => version.trim().replace(/^v/, "").split(".").map(Number);

function atLeast(version: number[], minimum: number[]): boolean {
	for (let i = 0; i < minimum.length; i++) {
		const a = version[i] ?? 0;
		const b = minimum[i] ?? 0;
		if (a !== b) return a > b;
	}
	return true;
}

describe("the Node version the repository pins", () => {
	it("is a full 22.x version that meets Astro 7.5's minimum", async () => {
		const nvmrc = (await read(".nvmrc")).trim();
		expect(nvmrc).toMatch(/^22\.\d+\.\d+$/);
		expect(atLeast(parse(nvmrc), ASTRO_MINIMUM)).toBe(true);
	});

	it("is the version every CI job sets up", async () => {
		const ci = await read(".github/workflows/ci.yml");
		const setups = ci.split("uses: actions/setup-node@").slice(1);
		expect(setups.length).toBeGreaterThan(0);
		for (const setup of setups) {
			const step = setup.split(/\n\s+- /)[0] ?? "";
			expect(step).toContain("node-version-file: .nvmrc");
			expect(step).not.toMatch(/node-version:/);
		}
	});
});

describe("atLeast", () => {
	it("compares version parts in order", () => {
		expect(atLeast([22, 23, 4], ASTRO_MINIMUM)).toBe(true);
		expect(atLeast([22, 23, 5], ASTRO_MINIMUM)).toBe(true);
		expect(atLeast([22, 24, 0], ASTRO_MINIMUM)).toBe(true);
		expect(atLeast([22, 23, 1], ASTRO_MINIMUM)).toBe(false);
		expect(atLeast([22, 16, 9], ASTRO_MINIMUM)).toBe(false);
	});
});
