import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("../../scripts/shared-fixtures.mjs", import.meta.url));
const fixtures = new URL("../../../../docs/shared/fixtures/", import.meta.url);

describe("shared fixtures (docs/shared/fixtures)", () => {
	it("match what the engine produces today", async () => {
		const run = await promisify(execFile)(process.execPath, [script, "--check"]).catch(
			(e: { stdout: string; stderr: string }) => e,
		);
		expect(run.stderr).toBe("");
		expect(run.stdout).toMatch(/shared fixtures are up to date/);
	}, 60_000);

	it("keep the 512 JSONata cases of the spike, plus the 37 missing-argument and key cases", () => {
		const cases = JSON.parse(readFileSync(new URL("jsonata-cases.json", fixtures), "utf8"));
		expect(cases).toHaveLength(549);
	});
});
