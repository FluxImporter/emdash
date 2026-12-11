#!/usr/bin/env node
// Installs the packed plugin into a fresh EmDash site with npm, builds it, and checks that the
// admin bundle holds one copy of React Query.
//
// The admin pins an exact React Query version, and plugins peer-depend on `*`. npm puts the newest
// React Query at the site's root for the peer and nests the admin's copy, so without
// fluxImporterRoutes()'s alias the importer's pages get their own React Query and fail with "No
// QueryClient set". pnpm shares one copy, so only an npm install shows the problem. Two copies of
// React Query in the bundle mean two copies of that message.
//
// Usage: node scripts/npm-install-smoke.mjs [--emdash <version>] [--tarball <file>] [--keep]
//   --emdash   make the site with create-emdash@<version> and pin `emdash` to exactly <version>;
//              default: the newest of both, which an EmDash release can change under us
//   --tarball  install this file instead of packing packages/emdash (for example a release)
//   --keep     leave the scratch site in place and print its folder
// It uses whatever `npm` is on the PATH. It fails if npm installs only one React Query, since
// the run then tests nothing.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
	options: {
		emdash: { type: "string" },
		tarball: { type: "string" },
		keep: { type: "boolean", default: false },
	},
});
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "fluximporter-npm-smoke-"));

function run(command, args, cwd) {
	console.log(`$ ${command} ${args.join(" ")}`);
	execFileSync(command, args, { cwd, stdio: "inherit", env: process.env });
}

function output(command, args, cwd) {
	return execFileSync(command, args, { cwd, encoding: "utf8", env: process.env }).trim();
}

/** Files under dir whose text contains needle, with the count in each. */
function occurrences(dir, needle) {
	const found = [];
	for (const name of readdirSync(dir)) {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) {
			found.push(...occurrences(path, needle));
		} else if (/\.m?js$/.test(name)) {
			const count = readFileSync(path, "utf8").split(needle).length - 1;
			if (count > 0) found.push({ path, count });
		}
	}
	return found;
}

let failed = false;
try {
	console.log(`npm ${output("npm", ["--version"], work)}, node ${process.version}`);
	let tarball = values.tarball ? resolve(values.tarball) : undefined;
	if (!tarball) {
		run("pnpm", ["pack", "--pack-destination", work], join(repo, "packages/emdash"));
		const packed = readdirSync(work).find((n) => n.endsWith(".tgz"));
		if (!packed) throw new Error("pnpm pack made no tarball");
		tarball = join(work, packed);
	}

	run(
		"npx",
		[
			"--yes",
			`create-emdash@${values.emdash ?? "latest"}`,
			"site",
			"--template",
			"starter",
			"--platform",
			"node",
			"--pm",
			"npm",
			"--no-install",
			"--yes",
		],
		work,
	);
	const site = join(work, "site");
	const configPath = join(site, "astro.config.mjs");
	const config = readFileSync(configPath, "utf8")
		.replace(
			'import { sqlite } from "emdash/db";\n',
			'import { sqlite } from "emdash/db";\nimport { fluxImporter, fluxImporterRoutes } from "@fluximporter/emdash";\n',
		)
		.replace(
			/(\n\t\t\t}\),\n)(\t\t}\),\n)(\t\],)/,
			"$1\t\t\tplugins: [fluxImporter()],\n$2\t\tfluxImporterRoutes(),\n$3",
		);
	if (!config.includes("plugins: [fluxImporter()]") || !config.includes("fluxImporterRoutes(),")) {
		throw new Error(`The template's astro.config.mjs changed; can't add the plugin:\n${config}`);
	}
	writeFileSync(configPath, config);
	if (values.emdash) {
		const manifestPath = join(site, "package.json");
		const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
		manifest.dependencies.emdash = values.emdash;
		writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
	}

	run("npm", ["install", "--no-audit", "--no-fund", tarball], site);
	const copies = output("npm", ["ls", "@tanstack/react-query", "--all", "--parseable"], site)
		.split("\n")
		.filter(Boolean);
	console.log(`React Query installs:\n  ${copies.join("\n  ")}`);
	if (copies.length < 2) {
		throw new Error(
			"npm installed one React Query, so this run tests nothing. If EmDash's admin now shares it with plugins, the alias in fluxImporterRoutes() may no longer be needed.",
		);
	}

	run("npm", ["run", "build"], site);
	const found = occurrences(join(site, "dist/client"), "No QueryClient set");
	const total = found.reduce((sum, f) => sum + f.count, 0);
	for (const f of found) console.log(`  ${f.count} in ${f.path.slice(site.length + 1)}`);
	if (total === 1) {
		console.log("OK: the admin bundle has one React Query.");
	} else if (total === 0) {
		failed = true;
		console.error(
			'FAIL: "No QueryClient set" is not in the admin bundle; React Query may have reworded its error, so update this check.',
		);
	} else {
		failed = true;
		console.error(`FAIL: the admin bundle has ${total} copies of React Query; expected 1.`);
	}
} finally {
	if (values.keep) console.log(`Kept ${work}`);
	else rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
