import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** The repository root, from packages/emdash/tests/unit. */
const ROOT = new URL("../../../../", import.meta.url);
/** packages/emdash, from tests/unit. */
const PACKAGE_DIR = fileURLToPath(new URL("../../", import.meta.url));
const readJson = async (path: string) =>
	JSON.parse(await readFile(new URL(path, ROOT), "utf8")) as {
		version: string;
		dependencies?: Record<string, string>;
		devDependencies?: Record<string, string>;
		peerDependencies?: Record<string, string>;
	};

/** The EmDash release the suites run on. */
const EMDASH = "1.7.1";

describe("the EmDash version the suites run on", () => {
	it("pins every EmDash package of the plugin and the dev sites to one 1.7 release", async () => {
		const plugin = await readJson("packages/emdash/package.json");
		const dev = await readJson("sites/dev/package.json");
		const cf = await readJson("sites/dev-cf/package.json");
		expect({
			plugin: {
				emdash: plugin.devDependencies?.emdash,
				admin: plugin.devDependencies?.["@emdash-cms/admin"],
				auth: plugin.devDependencies?.["@emdash-cms/auth"],
			},
			dev: dev.dependencies?.emdash,
			cf: {
				emdash: cf.dependencies?.emdash,
				cloudflare: cf.dependencies?.["@emdash-cms/cloudflare"],
			},
		}).toEqual({
			plugin: { emdash: EMDASH, admin: EMDASH, auth: EMDASH },
			dev: EMDASH,
			cf: { emdash: EMDASH, cloudflare: EMDASH },
		});
	});

	it("is the version installed", () => {
		// The package's own node_modules links, as the admin package test reads them.
		const installed = (name: string) =>
			(
				JSON.parse(
					readFileSync(join(PACKAGE_DIR, "node_modules", name, "package.json"), "utf8"),
				) as {
					version: string;
				}
			).version;
		expect(installed("emdash")).toBe(EMDASH);
		expect(installed("@emdash-cms/admin")).toBe(EMDASH);
		expect(installed("@emdash-cms/auth")).toBe(EMDASH);
	});

	it("still lets sites on EmDash 1.6 install the plugin", async () => {
		const plugin = await readJson("packages/emdash/package.json");
		expect(plugin.peerDependencies).toMatchObject({
			emdash: "^1.6.0",
			"@emdash-cms/auth": "^1.6.0",
		});
	});

	it("is checked, with the peer range's floor, by the required npm install job", async () => {
		const ci = await readFile(new URL(".github/workflows/ci.yml", ROOT), "utf8");
		const job = ci.split("\n  npm-install:\n")[1]?.split(/\n {2}[a-z-]+:\n/)[0] ?? "";
		expect(job).toContain("name: npm install smoke test (pinned EmDash)");
		expect(job).toContain("node scripts/npm-install-smoke.mjs --emdash 1.6.0");
		expect(job).toContain(`node scripts/npm-install-smoke.mjs --emdash ${EMDASH}`);
	});
});
