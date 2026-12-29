import { execFile } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import {
	copyFileSync,
	cpSync,
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { type DefaultTreeAdapterTypes, parseFragment } from "parse5";
import { describe, expect, it } from "vitest";
import { csvCell } from "../../src/engine/log.js";
import {
	convertPortableText,
	type PortableTextFormat,
	parseHtml,
	renderMarkdown,
	unwrapTags,
} from "../../src/engine/portable-text.js";
import { readPublishedAt } from "../../src/engine/published-at.js";
import { createMapper } from "../../src/engine/suggest.js";
import { templateSchema } from "../../src/engine/template.js";
import { buildPayload, userMessage } from "../../src/plugin/ai/payload.js";
import { REPLY_SCHEMA, SYSTEM_PROMPT, validateReply } from "../../src/plugin/ai/reply.js";
import { FETCH_WARNINGS_MAX, fetchWarningsOf } from "../../src/sources/fetcher.js";
import type { SourceFormat } from "../../src/sources/reader.js";

const script = fileURLToPath(new URL("../../scripts/shared-fixtures.mjs", import.meta.url));
const fixtures = new URL("../../../../docs/shared/fixtures/", import.meta.url);
const presets = new URL("../../../../docs/shared/presets/", import.meta.url);
const connectors = fileURLToPath(new URL("connectors/", fixtures));
const oauth = fileURLToPath(new URL("oauth/", fixtures));
const downloadAuth = fileURLToPath(new URL("download-auth/", fixtures));

/** `--check` with another connectors folder: its exit code and what it wrote to stderr. */
function checkConnectors(dir: string): Promise<{ code: number; stderr: string }> {
	return promisify(execFile)(process.execPath, [script, "--check", "--connectors", dir]).then(
		() => ({ code: 0, stderr: "" }),
		(e: { code: number; stderr: string }) => e,
	);
}

/** `--check` with another oauth folder: its exit code and what it wrote to stderr. */
function checkOAuth(dir: string): Promise<{ code: number; stderr: string }> {
	return promisify(execFile)(process.execPath, [script, "--check", "--oauth", dir]).then(
		() => ({ code: 0, stderr: "" }),
		(e: { code: number; stderr: string }) => e,
	);
}

/** `--check` with another download-auth folder: its exit code and what it wrote to stderr. */
function checkDownloadAuth(dir: string): Promise<{ code: number; stderr: string }> {
	return promisify(execFile)(process.execPath, [script, "--check", "--download-auth", dir]).then(
		() => ({ code: 0, stderr: "" }),
		(e: { code: number; stderr: string }) => e,
	);
}

describe("shared fixtures (docs/shared/fixtures)", () => {
	it("match what the engine produces today", async () => {
		const run = await promisify(execFile)(process.execPath, [script, "--check"]).catch(
			(e: { stdout: string; stderr: string }) => e,
		);
		expect(run.stderr).toBe("");
		expect(run.stdout).toMatch(/shared fixtures are up to date/);
	}, 60_000);

	it("fail --check naming the preset file when a role in fields isn't in roles", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presets-"));
		try {
			for (const name of readdirSync(presets)) {
				copyFileSync(new URL(name, presets), join(dir, name));
			}
			const rss = JSON.parse(readFileSync(join(dir, "rss.json"), "utf8"));
			rss.variants[0].template.fields.teaser = { type: "text", from: "description" };
			writeFileSync(join(dir, "rss.json"), JSON.stringify(rss));
			const run = await promisify(execFile)(process.execPath, [
				script,
				"--check",
				"--presets",
				dir,
			]).then(
				() => ({ code: 0, stderr: "" }),
				(e: { code: number; stderr: string }) => e,
			);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain("rss.json");
			expect(run.stderr).toContain(
				'variants[0].template.fields.teaser: "teaser" is not a role in roles',
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it("fail --check when html-attributes.json isn't a list of cases", async () => {
		const dir = mkdtempSync(join(tmpdir(), "connectors-"));
		try {
			cpSync(connectors, dir, { recursive: true });
			writeFileSync(join(dir, "html-attributes.json"), '[{ "name": "a", "html": "<p>" }]');
			const run = await checkConnectors(dir);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain("html-attributes.json: not a list of { name, html, expected }");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it("fail --check naming the case when a notion-blocks case has no HTML", async () => {
		const dir = mkdtempSync(join(tmpdir(), "connectors-"));
		try {
			cpSync(connectors, dir, { recursive: true });
			rmSync(join(dir, "notion-blocks", "callout.html"));
			const run = await checkConnectors(dir);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain('the case "callout" has no callout.html');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it("fail --check naming the file when an exchange.json doesn't parse", async () => {
		const dir = mkdtempSync(join(tmpdir(), "connectors-"));
		try {
			cpSync(connectors, dir, { recursive: true });
			writeFileSync(join(dir, "graphql", "no-paging", "exchange.json"), '{ "config": ');
			const run = await checkConnectors(dir);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain("graphql/no-paging/exchange.json: not valid JSON");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it("fail --check naming the case when a wxr case has no .jsonl", async () => {
		const dir = mkdtempSync(join(tmpdir(), "connectors-"));
		try {
			cpSync(connectors, dir, { recursive: true });
			rmSync(join(dir, "wxr", "wxr-1.1.jsonl"));
			const run = await checkConnectors(dir);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain('the case "wxr-1.1" has no wxr-1.1.jsonl');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it("fail --check naming the case when a mirror case has no listing.json", async () => {
		const dir = mkdtempSync(join(tmpdir(), "connectors-"));
		try {
			cpSync(connectors, dir, { recursive: true });
			rmSync(join(dir, "mirror", "one-gone", "listing.json"));
			const run = await checkConnectors(dir);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain('the case "one-gone" has no listing.json');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it("fail --check naming the case when an oauth token case has no expected.json", async () => {
		const dir = mkdtempSync(join(tmpdir(), "oauth-"));
		try {
			cpSync(oauth, dir, { recursive: true });
			rmSync(join(dir, "token", "refresh-rotation", "expected.json"));
			const run = await checkOAuth(dir);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain('the case "refresh-rotation" has no expected.json');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it("fail --check naming the file when an oauth file doesn't parse", async () => {
		const dir = mkdtempSync(join(tmpdir(), "oauth-"));
		try {
			cpSync(oauth, dir, { recursive: true });
			writeFileSync(join(dir, "callback", "ok.json"), '{ "now": ');
			const run = await checkOAuth(dir);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain("callback/ok.json: not valid JSON");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it("fail --check naming the case when a download-auth authorization isn't a test value", async () => {
		const dir = mkdtempSync(join(tmpdir(), "download-auth-"));
		try {
			const cases = JSON.parse(readFileSync(join(downloadAuth, "cases.json"), "utf8"));
			cases.find(
				(c: DownloadAuthCase) => c.name === "hook-null",
			).expected.requests[0].authorization = "Bearer real";
			writeFileSync(join(dir, "cases.json"), JSON.stringify(cases));
			const run = await checkDownloadAuth(dir);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain(
				`the case "hook-null" has an authorization that isn't a test value`,
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it("fail --check naming the case when two download-auth cases share a name", async () => {
		const dir = mkdtempSync(join(tmpdir(), "download-auth-"));
		try {
			const cases = JSON.parse(readFileSync(join(downloadAuth, "cases.json"), "utf8"));
			cases[1].name = cases[0].name;
			writeFileSync(join(dir, "cases.json"), JSON.stringify(cases));
			const run = await checkDownloadAuth(dir);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain(`the case "same-origin-sent" is named twice`);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it("fail --check naming the case when a download-auth hook entry has no fresh", async () => {
		const dir = mkdtempSync(join(tmpdir(), "download-auth-"));
		try {
			const cases = JSON.parse(readFileSync(join(downloadAuth, "cases.json"), "utf8"));
			delete cases.find((c: DownloadAuthCase) => c.name === "hook-null").hook[0].fresh;
			writeFileSync(join(dir, "cases.json"), JSON.stringify(cases));
			const run = await checkDownloadAuth(dir);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain(`the case "hook-null" has a hook entry without a boolean fresh`);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it("fail --check naming the case when a download-auth hook answer is of an unknown kind", async () => {
		const dir = mkdtempSync(join(tmpdir(), "download-auth-"));
		try {
			const cases = JSON.parse(readFileSync(join(downloadAuth, "cases.json"), "utf8"));
			cases.find((c: DownloadAuthCase) => c.name === "hook-null").hook[0].answer = "deadline";
			writeFileSync(join(dir, "cases.json"), JSON.stringify(cases));
			const run = await checkDownloadAuth(dir);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain(`the case "hook-null" has a hook answer that isn't an object`);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it("keep the 512 JSONata cases of the spike, plus 81 added since", () => {
		const cases = JSON.parse(readFileSync(new URL("jsonata-cases.json", fixtures), "utf8"));
		expect(cases).toHaveLength(593);
	});
});

type CsvCellCase = { name: string; input?: unknown; output: string };

describe("csv-cell-cases.json", () => {
	const cases: CsvCellCase[] = JSON.parse(
		readFileSync(new URL("csv-cell-cases.json", fixtures), "utf8"),
	);

	it("holds named cases for each rule of csvCell", () => {
		expect(cases.length).toBeGreaterThanOrEqual(80);
		expect(new Set(cases.map((c) => c.name)).size).toBe(cases.length);
		// A formula prefix and a quoted cell are both pinned.
		expect(cases.find((c) => c.name === "formula-equals")?.output).toBe("'=1+1");
		expect(cases.find((c) => c.name === "comma")?.output).toBe('"a,b"');
	});

	it.each(cases.map((c) => [c.name, c] as const))("%s: EmDash writes what it pins", (_, c) => {
		// A case without an input is undefined, which JSON can't hold.
		expect(csvCell("input" in c ? c.input : undefined)).toBe(c.output);
	});
});

describe("ai-suggest-cases.json", () => {
	const file = JSON.parse(readFileSync(new URL("ai-suggest-cases.json", fixtures), "utf8"));
	const sample = (s: {
		format: SourceFormat;
		keys: string[];
		rows: Record<string, unknown>[];
	}) => ({
		format: s.format,
		keys: s.keys,
		rows: s.rows.map((row) => new Map(Object.entries(row))),
	});

	it("pins the prompt and the reply schema the providers get", () => {
		expect(file.system).toBe(SYSTEM_PROMPT);
		expect(file.schema).toEqual(REPLY_SCHEMA);
	});

	it("builds the payloads it pins", () => {
		for (const c of file.payloads) {
			const built = buildPayload({ ...c, sample: sample(c.sample) });
			expect(built.ok, c.name).toBe(c.expected.ok);
			expect(built.steps, c.name).toEqual(c.expected.steps);
			expect(built.warnings, c.name).toEqual(c.expected.warnings);
			if (built.ok) expect(userMessage(built.data), c.name).toBe(c.expected.user);
		}
	});

	it("keeps a reply's sent fields and keys only", () => {
		const { cases } = file.replies;
		const invented = cases.find(
			(c: { name: string }) => c.name === "invented-targets-and-keys-dropped",
		);
		const fields = invented.expected.items.map((i: { field: string }) => i.field);
		expect(fields).not.toContain("post_author");
		expect(fields).not.toContain("meta:invented");
		expect(invented.expected.warnings[0]).toEqual({ code: "ai_unknown_field", count: 3 });
		const s = sample(file.replies.sample);
		for (const c of cases) {
			expect(
				validateReply(c.reply, {
					fields: file.replies.fields,
					keys: file.replies.keys,
					sample: s,
					mapper: createMapper(s),
					...c.context,
				}),
			).toEqual(c.expected);
		}
	});
});

type AllowedTagsCase = {
	name: string;
	format: PortableTextFormat;
	/** Null: a mapping without the option. */
	allowedTags: string[] | null;
	unknownMarkup: "warn" | "fail";
	input: string;
	expected: {
		text: string | null;
		tags: string[] | null;
		top: [string | null, string][] | null;
		issue: { code: string; message: string } | null;
	};
};

describe("allowed-tags-cases.json", () => {
	const cases: AllowedTagsCase[] = JSON.parse(
		readFileSync(new URL("allowed-tags-cases.json", fixtures), "utf8"),
	);

	it("holds cases for each rule of template-format.md section 5", () => {
		expect(cases.length).toBeGreaterThanOrEqual(40);
		expect(new Set(cases.map((c) => c.name)).size).toBe(cases.length);
	});

	it.each(cases.map((c) => [c.name, c] as const))("%s: EmDash gives what it pins", (_, c) => {
		const converted = convertPortableText(c.input, {
			format: c.format,
			baseUrl: null,
			images: "import",
			imageErrors: "drop",
			unknownMarkup: c.unknownMarkup,
			...(c.allowedTags === null ? {} : { allowedTags: c.allowedTags }),
		});
		const issues = [...converted.errors, ...converted.warnings];
		expect(issues).toEqual(c.expected.issue === null ? [] : [c.expected.issue]);
		if (c.expected.text === null) {
			// The field fails, so the record writes nothing.
			expect(converted.errors).toEqual([c.expected.issue]);
			return;
		}
		const html = c.format === "markdown" ? (renderMarkdown(c.input) ?? "") : c.input;
		const fragment = parseHtml(html);
		unwrapTags(fragment, new Set(c.allowedTags ?? []), { unwrapped: 0, removed: 0 });
		let text = "";
		const tags: string[] = [];
		const walk = (node: { childNodes: unknown[] }) => {
			for (const child of node.childNodes as {
				nodeName: string;
				value?: string;
				tagName?: string;
			}[]) {
				if (child.nodeName === "#text") text += child.value ?? "";
				else if (child.tagName !== undefined) {
					tags.push(child.tagName);
					walk(child as unknown as { childNodes: unknown[] });
				}
			}
		};
		walk(fragment);
		expect(text).toBe(c.expected.text);
		expect(tags).toEqual(c.expected.tags);
		// The top-level nodes: an element with its text, a run of text on its own.
		const top: [string | null, string][] = [];
		for (const child of fragment.childNodes as {
			nodeName: string;
			value?: string;
			tagName?: string;
		}[]) {
			if (child.nodeName === "#text") {
				const last = top[top.length - 1];
				if (last !== undefined && last[0] === null) last[1] += child.value ?? "";
				else top.push([null, child.value ?? ""]);
			} else if (child.tagName !== undefined) {
				let inner = "";
				const collect = (node: { childNodes: unknown[] }) => {
					for (const c of node.childNodes as {
						nodeName: string;
						value?: string;
						tagName?: string;
					}[]) {
						if (c.nodeName === "#text") inner += c.value ?? "";
						else if (c.tagName !== undefined) collect(c as unknown as { childNodes: unknown[] });
					}
				};
				collect(child as unknown as { childNodes: unknown[] });
				top.push([child.tagName, inner]);
			}
		}
		expect(top).toEqual(c.expected.top);
	});
});

type PublishedAtCase = {
	publishedAt: { from: string; format?: string; tz?: string };
	siteTimezone?: string;
	now: string;
	input?: unknown;
	output?: string | null;
	noTimezone?: true;
	error?: { code: string };
};

describe("published-at-cases.json", () => {
	const cases: PublishedAtCase[] = JSON.parse(
		readFileSync(new URL("published-at-cases.json", fixtures), "utf8"),
	);

	it("holds every outcome of template-format.md section 11.1", () => {
		const outcomes = new Set(
			cases.map((c) => c.error?.code ?? (c.output === null ? "empty" : "date")),
		);
		expect([...outcomes].sort()).toEqual([
			"date",
			"empty",
			"invalid_date",
			"not_scalar",
			"published_in_future",
		]);
		expect(cases.some((c) => c.noTimezone)).toBe(true);
		expect(cases.some((c) => !c.now.endsWith(".000Z"))).toBe(true);
	});

	it("reads WordPress's zero dates as empty", () => {
		const zero = cases.filter(
			(c) => typeof c.input === "string" && c.input.trim().startsWith("0000-00-00"),
		);
		expect(zero.length).toBeGreaterThanOrEqual(4);
		for (const c of zero) expect(c.output).toBeNull();
	});

	it.each(cases.map((c, i) => [i, c] as const))(
		"case %i follows the whole second, the year floor and the future rule",
		(_, c) => {
			expect(c.output === undefined).toBe(c.error !== undefined);
			if (typeof c.output !== "string") {
				expect(c.noTimezone).toBeUndefined();
				return;
			}
			expect(c.output).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/);
			const at = Date.parse(c.output);
			expect(at).toBeGreaterThanOrEqual(Date.UTC(1000, 0, 1));
			const now = Math.floor(Date.parse(c.now) / 1000) * 1000;
			expect(at - now).toBeLessThan(60_000);
			if (c.noTimezone) expect(c.publishedAt.tz).toBeUndefined();
		},
	);

	it.each(cases.map((c, i) => [i, c] as const))(
		"case %i is what the engine's readPublishedAt gives",
		(_, c) => {
			const parsed = templateSchema.parse({
				version: 1,
				collection: "posts",
				locale: "en",
				key: { from: "k" },
				fields: { f: { type: "text", from: "f" } },
				publishedAt: c.publishedAt,
			}).publishedAt;
			if (parsed === undefined) throw new Error("publishedAt did not parse");
			const r = readPublishedAt(
				Object.hasOwn(c, "input") ? c.input : undefined,
				parsed,
				c.siteTimezone ?? "UTC",
				Date.parse(c.now),
			);
			if (c.error !== undefined) {
				expect(r).toMatchObject({ ok: false, code: c.error.code });
				return;
			}
			expect(r).toEqual({ ok: true, value: c.output, noTimezone: c.noTimezone === true });
		},
	);
});

/** The Wave 3 cases `connectors/README.md` lists, by connector. */
const WAVE_3_CASES: Record<string, string[]> = {
	s3: [
		"single-key",
		"glob-newest",
		"glob-tie",
		"list-paging",
		"no-match",
		"too-large-listed",
		"unchanged",
		"changed-etag",
		"access-denied",
		"signature-mismatch",
		"clock-skew",
		"no-such-bucket",
		"wrong-region",
		"authorization-header-malformed",
		"aws-virtual-host",
		"virtual-host-endpoint",
		"dotted-bucket-path-style",
		"r2-path-style",
		"session-token",
		"special-chars-key",
		"folder-markers-ignored",
		"slow-down-retry",
		"redirect-refused",
		"buckets-picker",
		"buckets-picker-denied",
	],
	graphql: [
		"no-paging",
		"cursor-relay-edges",
		"cursor-nodes",
		"offset",
		"offset-size-variable",
		"union-keys",
		"errors-array",
		"partial-data-errors",
		"data-null",
		"request-error-400",
		"auth-401",
		"bearer-auth",
		"header-auth",
		"throttled-extension",
		"rate-limited-429",
		"server-error-retry",
		"records-missing",
		"records-not-objects",
		"has-next-without-cursor",
		"repeat-cursor",
		"too-many-pages",
		"not-graphql-body",
		"redirect-refused",
		"unchanged-hash",
	],
	notion: [
		"query-basic",
		"query-paging",
		"filter-properties-ids",
		"all-property-types",
		"people-null-name",
		"relation-has-more",
		"files-property",
		"cover-and-icon",
		"content-blocks",
		"content-nested",
		"content-paging",
		"synced-block",
		"synced-original-not-shared",
		"content-off",
		"archived-included",
		"name-collision",
		"dotted-name",
		"result-limit",
		"content-reuse",
		"content-full-due",
		"unchanged-signed-urls",
		"rate-limited-retry-after",
		"rate-limited-blocked",
		"server-error-retry",
		"unauthorized",
		"no-read-capability",
		"not-shared",
		"validation-error",
		"timeout-budget",
		"picker-data-sources",
		"refresh-block-file",
		"refresh-property-file",
		"refresh-gone",
	],
};

/** One case per row of connectors.md section 3.4's block table, then the rich-text and list cases. */
const NOTION_BLOCK_CASES = [
	"paragraph",
	"headings",
	"bulleted-list",
	"numbered-list",
	"to-do",
	"toggle",
	"quote",
	"callout",
	"code",
	"equation",
	"divider",
	"image",
	"media-external",
	"media-notion-hosted",
	"bookmark-embed-link-preview",
	"table",
	"columns",
	"child-page",
	"synced-block",
	"tab",
	"ignored",
	"rich-text-annotations",
	"rich-text-links-schemes",
	"list-grouping",
	"numbered-start",
	"empty-page",
];

type Exchange = {
	picker?: string;
	previousFile?: string;
	refresh?: { ref: string; expected: { url: string; expiresAt?: string } | null };
	requests: { response: { bodyFile?: string } }[];
};

describe("connectors/ (Wave 3: S3, GraphQL, Notion)", () => {
	it.each(Object.entries(WAVE_3_CASES))(
		"%s holds the listed cases, each with one outcome",
		(kind, names) => {
			const dir = join(connectors, kind);
			expect(readdirSync(dir).sort()).toEqual([...names].sort());
			for (const name of names) {
				const files = readdirSync(join(dir, name));
				const exchange: Exchange = JSON.parse(
					readFileSync(join(dir, name, "exchange.json"), "utf8"),
				);
				const outcomes = [
					files.includes("expected.jsonl"),
					files.includes("expected.json"),
					exchange.refresh !== undefined,
				];
				expect(outcomes.filter(Boolean), `${kind}/${name}`).toHaveLength(1);
				// API records come with their state, except GraphQL's, which records none.
				expect(files.includes("expected.state.json"), `${kind}/${name}`).toBe(
					kind === "notion" && files.includes("expected.jsonl"),
				);
				for (const r of exchange.requests) {
					if (r.response.bodyFile !== undefined) expect(files).toContain(r.response.bodyFile);
				}
				if (exchange.previousFile !== undefined) expect(files).toContain(exchange.previousFile);
			}
		},
	);

	it("notion-blocks holds a case per row of the block table, each with its HTML", () => {
		const files = readdirSync(join(connectors, "notion-blocks")).sort();
		expect(files).toEqual(NOTION_BLOCK_CASES.flatMap((c) => [`${c}.html`, `${c}.json`]).sort());
		expect(existsSync(join(connectors, "notion-properties.json"))).toBe(true);
		expect(existsSync(join(connectors, "graphql-documents.json"))).toBe(true);
	});

	/** SigV4's encoding (connectors.md section 2.9): every byte but A-Z a-z 0-9 - . _ ~ as %XX. */
	const sigv4Encode = (text: string) =>
		[...Buffer.from(text, "utf8")]
			.map((b) =>
				/[A-Za-z0-9\-._~]/.test(String.fromCharCode(b)) && b < 128
					? String.fromCharCode(b)
					: `%${b.toString(16).toUpperCase().padStart(2, "0")}`,
			)
			.join("");

	it("s3 requests send the canonical query string as their query, byte for byte", () => {
		for (const name of WAVE_3_CASES.s3 ?? []) {
			const exchange: { requests: { query: [string, string][]; rawQuery?: string }[] } = JSON.parse(
				readFileSync(join(connectors, "s3", name, "exchange.json"), "utf8"),
			);
			for (const r of exchange.requests) {
				const canonical = r.query
					.map(([k, v]) => [sigv4Encode(k), sigv4Encode(v)] as const)
					.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
					.map(([k, v]) => `${k}=${v}`)
					.join("&");
				expect(r.rawQuery, `s3/${name}`).toBe(canonical);
			}
		}
	});

	it("notion-properties writes the files inside a rollup as their names only", () => {
		const { cases }: { cases: { name: string; output: unknown }[] } = JSON.parse(
			readFileSync(join(connectors, "notion-properties.json"), "utf8"),
		);
		expect(cases.find((c) => c.name === "rollup-files")?.output).toEqual([
			["photo.jpg"],
			["photo.jpg", "back.png"],
			[],
		]);
	});

	type SigV4Case = {
		name: string;
		keys: string;
		region: string;
		amzDate: string;
		expected: {
			canonicalRequest: string;
			stringToSign: string;
			signature: string;
			authorization: string;
		};
	};
	const sigv4: {
		keys: Record<string, { secretAccessKey?: string; reversed?: [string, string] }>;
		cases: SigV4Case[];
	} = JSON.parse(readFileSync(join(connectors, "s3-sigv4", "cases.json"), "utf8"));

	it("s3-sigv4 starts with the four examples AWS publishes", () => {
		expect(sigv4.cases.slice(0, 4).map((c) => c.expected.signature)).toEqual([
			"f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
			"98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
			"fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543",
			"34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
		]);
	});

	it.each(sigv4.cases.map((c) => [c.name, c] as const))(
		"s3-sigv4 %s: its string to sign, signature and header follow from its canonical request",
		(_, c) => {
			// The AWS examples' keys are stored reversed (the connectors README says why).
			const keys = sigv4.keys[c.keys] ?? {};
			const secret = keys.secretAccessKey ?? [...(keys.reversed?.[1] ?? "")].reverse().join("");
			const date = c.amzDate.slice(0, 8);
			const scope = `${date}/${c.region}/s3/aws4_request`;
			const hash = createHash("sha256").update(c.expected.canonicalRequest).digest("hex");
			expect(c.expected.stringToSign).toBe(["AWS4-HMAC-SHA256", c.amzDate, scope, hash].join("\n"));
			let key = createHmac("sha256", `AWS4${secret}`).update(date).digest();
			for (const part of [c.region, "s3", "aws4_request"]) {
				key = createHmac("sha256", key).update(part).digest();
			}
			const signature = createHmac("sha256", key).update(c.expected.stringToSign).digest("hex");
			expect(c.expected.signature).toBe(signature);
			const signedHeaders = c.expected.canonicalRequest.split("\n").at(-2);
			expect(c.expected.authorization).toBe(
				`AWS4-HMAC-SHA256 Credential=<accessKeyId>/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
			);
		},
	);
});

/** The Wave 5 train 5B cases `connectors/README.md` lists. */
const WAVE_5_WORDPRESS_CASES = [
	"discover-link-header",
	"discover-fallback-wp-json",
	"discover-rest-route",
	"no-rest-api",
	"posts-basic",
	"pages",
	"custom-type",
	"paging-total-pages",
	"total-changed-restart",
	"total-changed-twice",
	"with-app-password-raw-title",
	"without-password-entities",
	"drafts-need-password",
	"status-param-refused",
	"terms-by-taxonomy-not-index",
	"custom-taxonomy",
	"featured-image",
	"no-featured-image",
	"meta-show-in-rest",
	"author-embed",
	"date-gmt-null-for-draft",
	"name-collision",
	"incremental-reuse",
	"incremental-new-and-gone",
	"incremental-skipped-confirmed",
	"incremental-within-minute",
	"full-refresh-due",
	"unchanged",
	"auth-401-header-dropped",
	"rest-no-route",
	"redirect-to-www",
	"server-error-retry",
	"guard-refusal",
	"picker-post-types",
	"auth-401-wrong-password",
	"root-other-origin",
	"password-over-http",
	"protected-post",
	"page-past-last-restart",
	"discover-same-host-redirect",
];
const WAVE_5_WXR_CASES = [
	"wxr-1.2-posts",
	"wxr-1.1",
	"wxr-1.0",
	"pages-and-custom-type",
	"statuses-filter",
	"featured-from-thumbnail-id",
	"thumbnail-id-missing-attachment",
	"terms-domains",
	"custom-domain",
	"meta-named-only",
	"meta-serialised-array",
	"meta-serialised-object-kept-as-string",
	"comments-approved-only",
	"comments-no-email-or-ip",
	"zero-dates-null",
	"entities-and-cdata",
	"not-wxr",
	"external-entity-refused",
	"no-items-of-type",
	"protected-post",
	"doctype-internal-entities-only",
	"doctype-external-dtd",
	"encoding-not-utf8",
	"utf8-bom",
	"picker-post-types",
	"undeclared-prefix",
	"leading-whitespace",
	"control-characters",
	"crlf-line-ends",
	"depth-64",
	"depth-over-64",
	"control-characters-anywhere",
	"nbsp-in-tag",
	"nbsp-in-name",
	"numbers-and-lone-cr",
];
const WAVE_5_MIRROR_CASES = [
	"first-fetch",
	"nothing-changed",
	"one-changed",
	"one-new",
	"one-gone",
	"within-minute-refetched",
	"full-due-24h",
	"config-changed",
	"force",
	"order-by-id",
	"hints-merge",
	"hint-gone-upstream",
	"hint-only-skips-listing",
	"overflow-full",
	"within-minute-boundary",
	"refetched-identical",
	"state-malformed-full",
	"hint-only-250",
	"gone-confirmed-kept",
];

type MirrorListing = {
	keys: { id: string; modified: string };
	previous: { state: Record<string, unknown> } | null;
	listing: { id: number | string; modified: string }[] | null;
	force: boolean;
	plan: {
		kind: "full" | "list" | "hint-only";
		fetch: "all" | (number | string)[];
		confirm: (number | string)[];
		unchanged: boolean;
	};
	state: { count: number };
};

describe("connectors/ (Wave 5: WordPress, WXR, list and reuse)", () => {
	it("wordpress holds the listed cases, each with one outcome", () => {
		const dir = join(connectors, "wordpress");
		expect(readdirSync(dir).sort()).toEqual([...WAVE_5_WORDPRESS_CASES].sort());
		for (const name of WAVE_5_WORDPRESS_CASES) {
			const files = readdirSync(join(dir, name));
			const exchange: Exchange = JSON.parse(readFileSync(join(dir, name, "exchange.json"), "utf8"));
			expect(
				[files.includes("expected.jsonl"), files.includes("expected.json")].filter(Boolean),
				name,
			).toHaveLength(1);
			// API records come with their list-and-reuse state.
			expect(files.includes("expected.state.json"), name).toBe(files.includes("expected.jsonl"));
			if (exchange.previousFile !== undefined) expect(files).toContain(exchange.previousFile);
		}
	});

	it("no wordpress exchange holds a real-looking application password", () => {
		for (const name of WAVE_5_WORDPRESS_CASES) {
			const text = readFileSync(join(connectors, "wordpress", name, "exchange.json"), "utf8");
			const { secrets } = JSON.parse(text) as { secrets: Record<string, string> };
			for (const value of Object.values(secrets)) expect(value, name).toMatch(/^test-.*-not-real$/);
			// WordPress's own format: six groups of four characters.
			expect(text, name).not.toMatch(/\b[A-Za-z0-9]{4}( [A-Za-z0-9]{4}){5}\b/);
			// Every recorded Authorization header is the fixture user and password, and nothing else.
			const { requests } = JSON.parse(text) as {
				requests: { headers?: Record<string, string> }[];
			};
			for (const r of requests) {
				const header = r.headers?.authorization;
				if (header === undefined) continue;
				expect(header, name).toMatch(/^Basic [A-Za-z0-9+/=]+$/);
				expect(Buffer.from(header.slice(6), "base64").toString("utf8"), name).toBe(
					"editor:test-wordpress-app-password-not-real",
				);
			}
		}
	});

	it("wxr holds the listed cases, an error or picker case with no .jsonl", () => {
		const files = readdirSync(join(connectors, "wxr"));
		const names = [...new Set(files.map((f) => f.replace(/\.(xml|jsonl|config\.json)$/, "")))];
		expect(names.sort()).toEqual([...WAVE_5_WXR_CASES].sort());
		for (const name of WAVE_5_WXR_CASES) {
			const config = files.includes(`${name}.config.json`)
				? JSON.parse(readFileSync(join(connectors, "wxr", `${name}.config.json`), "utf8"))
				: {};
			expect(files.includes(`${name}.jsonl`), name).toBe(
				config.error === undefined && config.picker === undefined,
			);
		}
	});

	it("mirror holds the listed cases, and each output is ordered by ID with the state's count", () => {
		const dir = join(connectors, "mirror");
		expect(readdirSync(dir).sort()).toEqual([...WAVE_5_MIRROR_CASES].sort());
		for (const name of WAVE_5_MIRROR_CASES) {
			const listing: MirrorListing = JSON.parse(
				readFileSync(join(dir, name, "listing.json"), "utf8"),
			);
			const lines = readFileSync(join(dir, name, "expected.jsonl"), "utf8")
				.split("\n")
				.filter((l) => l !== "");
			const ids = lines.map((l) => JSON.parse(l)[listing.keys.id] as number);
			expect(ids, name).toEqual([...ids].sort((a, b) => a - b));
			expect(new Set(ids).size, name).toBe(ids.length);
			expect(listing.state.count, name).toBe(ids.length);
			// A listing is given exactly when the plan lists.
			expect(listing.listing === null, name).toBe(listing.plan.kind !== "list");
			expect(listing.plan.fetch === "all", name).toBe(listing.plan.kind === "full");
			// A forced fetch is never unchanged (connectors.md section 4.3).
			if (listing.force) expect(listing.plan.unchanged, name).toBe(false);
			// The IDs to confirm are the previous ones the listing doesn't have, ascending, and none
			// without a listing (section 4.3, "Confirming").
			const previousIds = readFileSync(join(dir, name, "previous.jsonl"), "utf8")
				.split("\n")
				.filter((l) => l !== "")
				.map((l) => JSON.parse(l)[listing.keys.id] as number);
			const listed = new Set((listing.listing ?? []).map((item) => item.id));
			const confirm =
				listing.plan.kind === "list" ? previousIds.filter((id) => !listed.has(id)) : [];
			expect(listing.plan.confirm, name).toEqual(confirm.sort((a, b) => a - b));
		}
	});

	it("html-entities decodes only the listed named entities and valid numeric references", () => {
		const { cases }: { cases: { name: string; input: string; output: string }[] } = JSON.parse(
			readFileSync(join(connectors, "html-entities.json"), "utf8"),
		);
		const named: Record<string, string> = {
			amp: "&",
			lt: "<",
			gt: ">",
			quot: '"',
			apos: "'",
			nbsp: "\u00a0",
		};
		const decode = (s: string) =>
			s.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);/g, (all, body: string) => {
				if (body.startsWith("#")) {
					const hex = body[1] === "x" || body[1] === "X";
					const n = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
					if (n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return all;
					return String.fromCodePoint(n);
				}
				return named[body] ?? all;
			});
		for (const c of cases) expect(decode(c.input), c.name).toBe(c.output);
		expect(cases.find((c) => c.name === "wptexturize-ampersand")?.output).toBe("Tea & cake");
	});
});

/** The token cases connectors.md section 10 and the fixtures README list. */
const OAUTH_TOKEN_CASES = [
	"client-credentials-basic",
	"client-credentials-post",
	"basic-auth-encoding",
	"code-exchange",
	"code-exchange-public-client",
	"refresh",
	"refresh-rotation",
	"refresh-keeps-old-when-absent",
	"refresh-no-expires-in",
	"invalid-grant-exchange",
	"invalid-grant-refresh",
	"refresh-401-invalid-grant",
	"invalid-client",
	"invalid-scope",
	"scope-narrowed",
	"no-expires-in",
	"non-bearer-refused",
	"html-error-body",
	"no-access-token",
	"redirect-refused",
	"client-credentials-5xx-retried-once",
	"client-credentials-5xx-twice",
	"client-credentials-429-twice",
	"refresh-5xx-not-retried",
	"refresh-timeout-after-send-not-retried",
	"shopify-client-credentials",
	"shopify-no-token-type",
	"shopify-code-expiring",
	"shopify-refresh-rotation",
	"google-code-offline",
	"google-revoke",
	"google-revoke-access-token",
	"google-revoke-fails",
	"google-revoke-server-error",
];

const OAUTH_CALLBACK_CASES = [
	"ok",
	"provider-error-with-text",
	"iss-google-ok",
	"iss-mismatch",
	"iss-absent-supported-refused",
	"iss-absent-unsupported-ok",
	"shopify-shop-mismatch",
	"shopify-bad-hmac",
	"missing-code",
	"second-callback",
	"expired",
	"no-protocol",
];

/** connectors.md section 10.8. */
const COMPLETION_RESULTS = [
	"connected",
	"expired",
	"denied",
	"mixup",
	"bad_signature",
	"shop_mismatch",
	"other_user",
	"invalid_grant",
	"error",
	"pro_required",
];

type OAuthCredential = {
	kind: "oauth2-client" | "oauth2-code";
	profile: "generic" | "google" | "shopify";
	authorizeUrl?: string;
	tokenUrl?: string;
	shop?: string;
	clientId: string;
	scope?: string;
	audience?: string;
	clientAuth: "basic" | "post" | "none";
};

type OAuthExchange = {
	name: string;
	grant: "client_credentials" | "authorization_code" | "refresh_token" | "revoke";
	credential: OAuthCredential;
	secrets: { clientSecret?: string };
	input?: { code: string; redirectUri: string; verifier: string };
	stored?: OAuthTokenState;
	now: string;
	requests: {
		host: string;
		path: string;
		form: [string, string][];
		headers: Record<string, string>;
		wait?: { min: number; max: number };
		response: { status: number; delayMs?: number; body?: unknown };
	}[];
};

/** Token state and the protocol's answer, with ISO dates (fixtures README, `oauth/`). */
type OAuthTokenState = {
	accessToken: string;
	refreshToken?: string;
	expiresAt?: string;
	refreshExpiresAt?: string;
	scope?: string;
};

/** Drops absent keys, so `toEqual` compares what is present only. */
const present = (o: Record<string, unknown>) =>
	Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** The WHATWG form serialiser (connectors.md section 10.9). */
const formEncode = (value: string) => new URLSearchParams([["x", value]]).toString().slice(2);

/** connectors.md section 10.9: the Shopify callback's HMAC message from the raw query. */
function shopifyHmacMessage(rawQuery: string): string {
	return rawQuery
		.split("&")
		.filter((piece) => piece !== "")
		.map((piece, index) => ({ piece, index, name: piece.split("=", 1)[0] ?? "" }))
		.filter((p) => p.name !== "hmac" && p.name !== "signature")
		.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.index - b.index))
		.map((p) => p.piece)
		.join("&");
}

function shopifyHmacValid(secret: string, rawQuery: string): boolean {
	const given = rawQuery.split("&").filter((piece) => piece.split("=", 1)[0] === "hmac");
	if (given.length !== 1) return false;
	const value = (given[0] ?? "").slice("hmac=".length);
	if (!/^[0-9a-f]{64}$/.test(value)) return false;
	return createHmac("sha256", secret).update(shopifyHmacMessage(rawQuery)).digest("hex") === value;
}

const readOAuth = (path: string) => JSON.parse(readFileSync(join(oauth, path), "utf8"));

const WAVE_5_COMMERCE_CASES: Record<string, string[]> = {
	shopify: [
		"token-auth",
		"client-credentials-auth",
		"code-auth",
		"credential-wrong-profile",
		"credential-other-shop",
		"version-fallforward-warning",
		"products-basic",
		"products-paging",
		"variants-over-50-followup",
		"images-over-10-followup",
		"variants-over-1000-refused",
		"metafields",
		"inventory-forces-full",
		"collections",
		"collections-products-over-250",
		"articles",
		"pages",
		"status-filter",
		"incremental-reuse",
		"incremental-nodes-batches",
		"unchanged",
		"cost-wait",
		"throttled-then-ok",
		"throttled-exhausted",
		"access-denied-scope",
		"unauthorized",
		"frozen-402",
		"locked-423",
		"shop-404",
		"errors-beside-data",
		"repeat-cursor",
		"custom-domain-refused",
		"media-identity",
		"products-mixed-id-lengths",
		"incremental-mixed-id-lengths",
		"credential-no-shop",
		"cost-wait-timeout",
		"status-lag-dropped",
		"cursor-shared-by-followups",
		"page-node-without-id",
	],
	woocommerce: [
		"products-basic",
		"paging",
		"variable-with-variations",
		"variations-paging",
		"variations-off",
		"categories",
		"status-filter",
		"meta-named",
		"images-and-featured",
		"incremental-reuse",
		"incremental-variations-refetched",
		"unchanged",
		"total-changed-restart",
		"key-in-query",
		"cannot-view-401",
		"cannot-view-403",
		"auth-error-401",
		"no-route-404",
		"rate-limited-429",
		"http-refused",
		"timeout-progress",
	],
};

type TokenAnswer = { token: string } | { error: string };
/** The fixtures README's second `tokens` form (connectors.md section 2.8, D51). */
type ScriptedTokenSource = { kind: string; profile: string; shop?: string; answers: TokenAnswer[] };

type CommerceExchange = {
	config: Record<string, unknown>;
	secrets: Record<string, string>;
	tokens?: Record<string, TokenAnswer[] | ScriptedTokenSource>;
	previous?: { sha256: string; state: Record<string, unknown> };
	previousFile?: string;
	requests: {
		method: string;
		host: string;
		path: string;
		query: [string, string][];
		headers?: Record<string, string>;
		body?: { query: string; variables: Record<string, unknown> };
		response: {
			status: number;
			headers: Record<string, string>;
			body: unknown;
		};
	}[];
};

const readCommerce = (kind: string, name: string): CommerceExchange =>
	JSON.parse(readFileSync(join(connectors, kind, name, "exchange.json"), "utf8"));

const WOO_KEY = "ck_0123456789abcdef0123456789abcdef01234567";
const WOO_SECRET = "cs_abcdef0123456789abcdef0123456789abcdef01";

describe("connectors/ (Wave 5: Shopify, WooCommerce)", () => {
	it.each(Object.entries(WAVE_5_COMMERCE_CASES))(
		"%s holds the listed cases, each with one outcome",
		(kind, names) => {
			const dir = join(connectors, kind);
			expect(readdirSync(dir).sort()).toEqual([...names].sort());
			for (const name of names) {
				const files = readdirSync(join(dir, name));
				const exchange = readCommerce(kind, name);
				expect(
					[files.includes("expected.jsonl"), files.includes("expected.json")].filter(Boolean),
					`${kind}/${name}`,
				).toHaveLength(1);
				// API records come with their list-and-reuse state.
				expect(files.includes("expected.state.json"), name).toBe(files.includes("expected.jsonl"));
				const allowed = [
					"exchange.json",
					"expected.json",
					"expected.jsonl",
					"expected.state.json",
					"expected.warnings.json",
					"previous.jsonl",
				];
				for (const file of files) expect(allowed, `${kind}/${name}`).toContain(file);
				if (exchange.previousFile !== undefined) {
					expect(files).toContain(exchange.previousFile);
					const bytes = readFileSync(join(dir, name, exchange.previousFile));
					expect(exchange.previous?.sha256, `${kind}/${name}`).toBe(
						createHash("sha256").update(bytes).digest("hex"),
					);
				}
				if (files.includes("expected.warnings.json")) {
					const warnings: unknown = JSON.parse(
						readFileSync(join(dir, name, "expected.warnings.json"), "utf8"),
					);
					expect(Array.isArray(warnings) && warnings.length > 0, name).toBe(true);
					for (const w of warnings as unknown[]) expect(typeof w, name).toBe("string");
					// connectors.md D49: the core's channel keeps a fetch's warnings as given, in order.
					expect(fetchWarningsOf(warnings), name).toEqual(warnings);
					expect((warnings as string[]).length, name).toBeLessThanOrEqual(FETCH_WARNINGS_MAX);
				}
				if (files.includes("expected.jsonl")) {
					// The output is ordered by _id (connectors.md section 4.3), with the state's count.
					const ids = readFileSync(join(dir, name, "expected.jsonl"), "utf8")
						.split("\n")
						.filter((l) => l !== "")
						.map((l) => JSON.parse(l)._id as number | string);
					const sorted = [...ids].sort((a, b) =>
						typeof a === "number" && typeof b === "number" ? a - b : a < b ? -1 : a > b ? 1 : 0,
					);
					expect(ids, `${kind}/${name}`).toEqual(sorted);
					const state = JSON.parse(readFileSync(join(dir, name, "expected.state.json"), "utf8"));
					expect(state.count, `${kind}/${name}`).toBe(ids.length);
				}
			}
		},
	);

	it("every Shopify recording uses test tokens and the pinned endpoint, within 1,000 points", () => {
		for (const name of WAVE_5_COMMERCE_CASES.shopify ?? []) {
			const exchange = readCommerce("shopify", name);
			const sources = Object.values(exchange.tokens ?? {});
			for (const source of sources) {
				// Every Shopify token source names its kind, profile and shop (D51).
				expect(Array.isArray(source), name).toBe(false);
				const { kind, profile, shop } = source as ScriptedTokenSource;
				expect(["oauth2-client", "oauth2-code"], name).toContain(kind);
				if (name === "credential-wrong-profile")
					expect([profile, shop], name).toEqual(["generic", undefined]);
				else if (name === "credential-other-shop")
					expect(shop, name).toBe("other-fixture-shop.myshopify.com");
				else if (name === "credential-no-shop")
					expect([profile, shop], name).toEqual(["shopify", undefined]);
				else expect([profile, shop], name).toEqual(["shopify", "flux-fixture-shop.myshopify.com"]);
			}
			const tokens = sources
				.flatMap((source) => (Array.isArray(source) ? source : source.answers))
				.map((t) => ("token" in t ? t.token : ""));
			const all = [...Object.values(exchange.secrets), ...tokens];
			for (const value of all) expect(value, name).toMatch(/^test-shopify-[a-z0-9-]+-not-real$/);
			for (const r of exchange.requests) {
				expect([r.method, r.host, r.path], name).toEqual([
					"POST",
					"flux-fixture-shop.myshopify.com",
					"/admin/api/2026-10/graphql.json",
				]);
				expect(all, name).toContain(r.headers?.["x-shopify-access-token"]);
				// One line, single spaces: the document is sent byte for byte (connectors.md 2.19.8).
				expect(r.body?.query, name).toMatch(/^(query|fragment) [^\n]*[^ ]$/);
				expect(r.body?.query, name).not.toMatch(/ {2}/);
				if (r.response.status !== 200) continue;
				const cost = (r.response.body as { extensions?: { cost?: { requestedQueryCost: number } } })
					.extensions?.cost;
				expect(cost, name).toBeDefined();
				expect(cost?.requestedQueryCost, name).toBeLessThanOrEqual(1000);
			}
		}
	});

	it("every WooCommerce recording uses the made-up key pair, sent only after discovery", () => {
		for (const name of WAVE_5_COMMERCE_CASES.woocommerce ?? []) {
			const exchange = readCommerce("woocommerce", name);
			expect(exchange.secrets, name).toEqual({ consumerSecret: WOO_SECRET });
			expect(exchange.config.consumerKey, name).toBe(WOO_KEY);
			exchange.requests.forEach((r, i) => {
				const header = r.headers?.authorization;
				const inQuery = r.query.filter(([k]) => k === "consumer_key" || k === "consumer_secret");
				if (i === 0) {
					// The discovery request never carries the key (connectors.md 2.20.6).
					expect([r.path, header, inQuery], name).toEqual(["/", undefined, []]);
					return;
				}
				if (exchange.config.keyInQuery === true) {
					expect(header, name).toBeUndefined();
					expect(r.query.slice(-2), name).toEqual([
						["consumer_key", WOO_KEY],
						["consumer_secret", WOO_SECRET],
					]);
				} else {
					expect(inQuery, name).toEqual([]);
					expect(header, name).toBe(
						`Basic ${Buffer.from(`${WOO_KEY}:${WOO_SECRET}`).toString("base64")}`,
					);
				}
			});
		}
	});
});

type DownloadAuthCase = {
	name: string;
	attachments: { id: string; url: string; auth?: unknown; html?: true }[];
	job?: { kind: "source" | "upload" | "url"; dryRun?: true; feedSource?: true };
	hook?: { origin: string; fresh: boolean; answer: unknown }[];
	refresh?: unknown[];
	responses: { url: string; status: number; location?: string }[];
	now: string;
	expected: {
		requests: { url: string; authorization: string | null }[];
		hookCalls: number;
		refreshCalls?: number;
		fields: { id: string; messageIncludes?: string; messageExcludes?: string }[];
	};
};

const DOWNLOAD_AUTH_CASES = [
	"same-origin-sent",
	"other-origin-asks-provider-null",
	"cached-per-origin",
	"two-origins-two-calls",
	"redirect-same-origin-keeps",
	"redirect-cross-origin-drops",
	"redirect-back-not-readded",
	"401-asks-again-once",
	"401-twice-fails",
	"401-reask-once-per-origin",
	"403-not-retried",
	"hook-null",
	"hook-throws",
	"hook-throws-cached",
	"token-waiting-defers",
	"token-deadline-defers",
	"bad-value-crlf",
	"bad-value-too-long",
	"bad-value-not-string",
	"expires-soon-asks-again",
	"no-hook",
	"upload-job",
	"dry-run",
	"hit-no-call",
	"refresh-then-auth",
	"401-header-then-refresh",
	"feed-source-asked",
	"cap-50",
	"message-fixed-text",
	"html-image-auth",
	"auth-true-ignored",
	"token-expired-refreshes",
	"token-expired-refreshes-default-budget",
	"token-too-late-defers",
	"401-after-cross-origin-redirect",
	"401-refused-refresh-same-origin",
	"401-fresh-throws-refuses",
	"401-fresh-null-refuses",
	"401-header-then-refresh-fails",
	"bad-value-non-ascii",
	"redirect-downgrade-drops",
	"refresh-hit-conditional",
	"403-then-refresh",
	"403-then-refresh-404",
	"404-expired-sentence",
	"expires-at-malformed",
	"cap-then-fresh-refuses",
	"no-hook-401",
	"url-source-job",
	"token-fresh-call-media-deadline",
	"token-busy-message-not-kept",
	"refused-origin-early-refresh",
];

describe("download-auth/ (Wave 7: authenticated media downloads)", () => {
	const cases: DownloadAuthCase[] = JSON.parse(
		readFileSync(join(downloadAuth, "cases.json"), "utf8"),
	);

	it("holds the listed cases, in order", () => {
		expect(cases.map((c) => c.name)).toEqual(DOWNLOAD_AUTH_CASES);
	});

	it("each case is consistent: requests follow the responses, calls within the answers, a field per attachment", () => {
		for (const c of cases) {
			expect(
				c.expected.requests.map((r) => r.url),
				c.name,
			).toEqual(c.responses.map((r) => r.url));
			expect(c.expected.hookCalls, c.name).toBeLessThanOrEqual(c.hook?.length ?? 0);
			expect(c.expected.refreshCalls ?? 0, c.name).toBeLessThanOrEqual(c.refresh?.length ?? 0);
			expect(
				c.expected.fields.map((f) => f.id),
				c.name,
			).toEqual(c.job?.dryRun ? [] : c.attachments.map((a) => a.id));
			for (const h of c.hook ?? []) expect(new URL(h.origin).origin, c.name).toBe(h.origin);
		}
	});

	it("bad-value-too-long sends 8,192 characters and refuses 8,193", () => {
		const c = cases.find((x) => x.name === "bad-value-too-long");
		const lengths = c?.hook?.map(
			(h) => (h.answer as { authorization: string }).authorization.length,
		);
		expect(lengths).toEqual([8193, 8192]);
		expect(c?.expected.requests.map((r) => r.authorization?.length ?? null)).toEqual([null, 8192]);
	});

	it("every re-ask is fresh: a fresh entry follows an answer for the same origin", () => {
		for (const c of cases) {
			for (const [i, h] of (c.hook ?? []).entries()) {
				if (h.fresh)
					expect(
						c.hook?.slice(0, i).some((p) => p.origin === h.origin),
						c.name,
					).toBe(true);
			}
		}
	});

	it("a failed field never shows the expired-link sentence beside the credentials one", () => {
		for (const c of cases) {
			for (const f of c.expected.fields) {
				if (f.messageIncludes?.startsWith("This file needs the source's credentials")) {
					expect(f.messageExcludes, `${c.name} ${f.id}`).toBe("may have expired");
				}
			}
		}
	});

	it("cap-50 asks 50 origins and downloads the 51st without a header", () => {
		const c = cases.find((x) => x.name === "cap-50");
		expect(new Set(c?.attachments.map((a) => new URL(a.url).origin)).size).toBe(51);
		expect(c?.expected.hookCalls).toBe(50);
		expect(c?.expected.requests.at(-1)?.authorization).toBeNull();
	});
});

describe("oauth/ (Wave 5: OAuth credentials)", () => {
	it("holds the listed token and callback cases, each token case with both files", () => {
		expect(readdirSync(join(oauth, "token")).sort()).toEqual([...OAUTH_TOKEN_CASES].sort());
		for (const name of OAUTH_TOKEN_CASES) {
			expect(readdirSync(join(oauth, "token", name)).sort(), name).toEqual([
				"exchange.json",
				"expected.json",
			]);
		}
		expect(readdirSync(join(oauth, "callback")).sort()).toEqual(
			OAUTH_CALLBACK_CASES.map((c) => `${c}.json`).sort(),
		);
	});

	it("pkce.json starts with RFC 7636 Appendix B, and every challenge follows from its verifier", () => {
		const cases: { name: string; verifier: string; challenge: string; source: string }[] =
			readOAuth("pkce.json");
		expect(cases[0]).toMatchObject({
			verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
			challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
		});
		for (const c of cases) {
			expect(c.verifier, c.name).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
			expect(c.challenge, c.name).toBe(
				createHash("sha256").update(c.verifier, "ascii").digest("base64url"),
			);
			expect(c.source, c.name).not.toBe("");
		}
	});

	it("authorize-urls.json: each URL is its parts, in section 10.3's order and section 10.9's encoding", () => {
		const cases: {
			name: string;
			profile: string;
			credential: { authorizeUrl?: string; clientId: string; shop?: string };
			state: string;
			challenge: string;
			redirectUri: string;
			scope: string | null;
			url: string;
		}[] = readOAuth("authorize-urls.json");
		expect(cases.map((c) => c.name)).toEqual([
			"generic-no-scope",
			"generic-scope",
			"generic-base-with-query",
			"google",
			"shopify",
		]);
		for (const c of cases) {
			const pkce: [string, string][] = [
				["code_challenge", c.challenge],
				["code_challenge_method", "S256"],
			];
			const common: [string, string][] = [
				["response_type", "code"],
				["client_id", c.credential.clientId],
				["redirect_uri", c.redirectUri],
				["state", c.state],
				...pkce,
			];
			const [base, pairs]: [string, [string, string][]] =
				c.profile === "generic"
					? [
							c.credential.authorizeUrl ?? "",
							c.scope === null ? common : [...common, ["scope", c.scope]],
						]
					: c.profile === "google"
						? [
								"https://accounts.google.com/o/oauth2/v2/auth",
								[
									...common,
									["scope", c.scope ?? ""],
									["access_type", "offline"],
									["prompt", "consent"],
									["include_granted_scopes", "true"],
								],
							]
						: [
								`https://${c.credential.shop}/admin/oauth/authorize`,
								[
									["client_id", c.credential.clientId],
									["scope", c.scope ?? ""],
									["redirect_uri", c.redirectUri],
									["state", c.state],
									...pkce,
								],
							];
			const join = base.includes("?") ? "&" : "?";
			expect(c.url, c.name).toBe(`${base}${join}${new URLSearchParams(pairs).toString()}`);
			expect(c.url, c.name).not.toContain("grant_options");
		}
	});

	it("shopify-callback-hmac.json starts with Shopify's example, and each vector verifies as it says", () => {
		const cases: {
			name: string;
			secret: string;
			rawQuery: string;
			valid: boolean;
			source: string;
		}[] = readOAuth("shopify-callback-hmac.json");
		expect(cases[0]).toMatchObject({
			secret: "hush",
			rawQuery: expect.stringContaining(
				"hmac=4712bf92ffc2917d15a2f5a273e39f0116667419aa4b6ac0b3baaf26fa3c4d20",
			),
			valid: true,
		});
		expect(cases.map((c) => c.name)).toEqual(
			expect.arrayContaining([
				"reordered",
				"tampered-shop",
				"hmac-upper-case",
				"signature-dropped",
				"repeated-key",
			]),
		);
		for (const c of cases) expect(shopifyHmacValid(c.secret, c.rawQuery), c.name).toBe(c.valid);
	});

	it("callback cases answer only completion results, or complete with the state and code", () => {
		for (const name of OAUTH_CALLBACK_CASES) {
			const c = readOAuth(`callback/${name}.json`);
			const { expected } = c;
			if (expected.oauth === "complete") {
				expect(expected.state, name).toBe(c.state);
				expect(expected.record, name).toBe("kept");
				expect(new URLSearchParams(c.rawQuery).get("code"), name).toBe(expected.code);
			} else {
				expect(COMPLETION_RESULTS, name).toContain(expected.oauth);
				expect(expected.record, name).toBe("deleted");
			}
			expect(new URLSearchParams(c.rawQuery).get("state"), name).toBe(c.state);
			if (c.record.profile === "shopify") {
				const valid = shopifyHmacValid(c.secrets.clientSecret, c.rawQuery);
				expect(valid, name).toBe(expected.oauth !== "bad_signature");
			}
		}
		expect(readOAuth("callback/no-protocol.json")).toMatchObject({
			protocol: false,
			expected: { oauth: "pro_required" },
		});
		const second = readOAuth("callback/second-callback.json");
		expect(second.record.code).toEqual(expect.any(String));
		expect(second.expected.oauth).toBe("expired");
		const expired = readOAuth("callback/expired.json");
		expect(Date.parse(expired.now) - Date.parse(expired.record.createdAt)).toBeGreaterThan(600_000);
		const denied = readOAuth("callback/provider-error-with-text.json");
		expect(denied.expected.oauth).toBe("denied");
		expect(denied.expected.absent).toContain("The user said no");
	});

	it.each(OAUTH_TOKEN_CASES)(
		"token/%s: its requests follow section 10.9, and it has one outcome",
		(name) => {
			const exchange: OAuthExchange = readOAuth(`token/${name}/exchange.json`);
			const expected = readOAuth(`token/${name}/expected.json`);
			const outcomes = ["tokens", "error", "result"].filter((k) => k in expected);
			expect(outcomes, name).toHaveLength(1);
			if ("answer" in expected && expected.answer !== null && "invalidGrant" in expected.answer) {
				expect(expected.answer).toEqual({ invalidGrant: true });
				expect(exchange.grant).not.toBe("client_credentials");
			}
			if ("result" in expected) {
				expect(COMPLETION_RESULTS).toContain(expected.result);
				expect(exchange.grant).toBe("authorization_code");
			}
			if ("error" in expected) {
				expect(expected.requests).toBe(exchange.requests.length);
				expect(typeof expected.messageIncludes).toBe("string");
			}
			const { credential, secrets } = exchange;
			for (const r of exchange.requests) {
				if (exchange.grant === "revoke") {
					expect(r.host).toBe("oauth2.googleapis.com");
					expect(r.path).toBe("/revoke");
					const token = exchange.stored?.refreshToken ?? exchange.stored?.accessToken;
					expect(r.form).toEqual([["token", token]]);
					continue;
				}
				expect(r.headers["content-type"]).toBe("application/x-www-form-urlencoded");
				expect(r.headers.accept).toBe("application/json");
				const form = new Map(r.form);
				expect(form.get("grant_type")).toBe(exchange.grant);
				if (credential.clientAuth === "basic") {
					const pair = `${formEncode(credential.clientId)}:${formEncode(secrets.clientSecret ?? "")}`;
					expect(r.headers.authorization).toBe(`Basic ${Buffer.from(pair).toString("base64")}`);
					expect(form.has("client_id")).toBe(false);
					expect(form.has("client_secret")).toBe(false);
				} else {
					expect(r.headers.authorization).toBeUndefined();
					expect(form.get("client_id")).toBe(credential.clientId);
					expect(form.get("client_secret")).toBe(
						credential.clientAuth === "post" ? secrets.clientSecret : undefined,
					);
				}
				if (exchange.grant === "authorization_code") {
					expect(form.get("code")).toBe(exchange.input?.code);
					expect(form.get("redirect_uri")).toBe(exchange.input?.redirectUri);
					expect(form.get("code_verifier")).toBe(exchange.input?.verifier);
					expect(form.get("expiring")).toBe(credential.profile === "shopify" ? "1" : undefined);
				}
				if (exchange.grant === "refresh_token") {
					expect(form.get("refresh_token")).toBe(exchange.stored?.refreshToken);
				}
				if (credential.profile === "shopify") {
					expect(r.host).toBe(credential.shop);
					expect(r.path).toBe("/admin/oauth/access_token");
					expect(form.has("scope")).toBe(false);
				} else if (credential.profile === "google") {
					expect(`${r.host}${r.path}`).toBe("oauth2.googleapis.com/token");
				} else {
					expect(`https://${r.host}${r.path}`).toBe(credential.tokenUrl);
				}
			}
			// A refresh or code exchange is sent once, whatever the answer (section 10.5).
			if (exchange.grant !== "client_credentials") expect(exchange.requests).toHaveLength(1);
		},
	);

	it.each(OAUTH_TOKEN_CASES)(
		"token/%s: the protocol's answer follows from the body, and the core's tokens from the answer",
		(name) => {
			const exchange: OAuthExchange = readOAuth(`token/${name}/exchange.json`);
			const expected = readOAuth(`token/${name}/expected.json`);
			if (exchange.grant === "revoke") {
				// connectors.md §10.5: revoked on 200, or 400 invalid_token; otherwise revoke throws.
				const response = exchange.requests[0]?.response;
				const error = (response?.body as { error?: string } | undefined)?.error;
				const revoked =
					response?.status === 200 || (response?.status === 400 && error === "invalid_token");
				expect(expected).toEqual(
					revoked
						? { tokens: null, answer: null, revoke: "revoked" }
						: { tokens: null, answer: { revokeFailed: true }, revoke: "failed" },
				);
				return;
			}
			if (!expected.tokens) return;
			const answer: OAuthTokenState = expected.answer ?? expected.tokens;
			const last = exchange.requests.at(-1);
			const body = last?.response.body as Record<string, string | number | undefined>;
			const sent = exchange.requests.reduce(
				(at, r) => at + (r.wait?.min ?? 0),
				Date.parse(exchange.now),
			);
			const timeAfter = (seconds: string | number | undefined) =>
				seconds === undefined ? undefined : new Date(sent + Number(seconds) * 1000).toISOString();
			expect(answer, name).toEqual(
				present({
					accessToken: body.access_token,
					refreshToken: body.refresh_token,
					expiresAt: timeAfter(body.expires_in),
					refreshExpiresAt: timeAfter(body.refresh_token_expires_in),
					scope: body.scope,
				}),
			);
			const stored = exchange.stored;
			// Sections 10.3 and 10.5: what the core carries over, and what it never does.
			const tokens =
				exchange.grant === "refresh_token"
					? {
							accessToken: answer.accessToken,
							refreshToken: answer.refreshToken ?? stored?.refreshToken,
							expiresAt: answer.expiresAt,
							refreshExpiresAt: answer.refreshToken
								? answer.refreshExpiresAt
								: stored?.refreshExpiresAt,
							scope: answer.scope ?? stored?.scope,
						}
					: { ...answer, scope: answer.scope ?? exchange.credential.scope };
			expect(expected.tokens, name).toEqual(present(tokens));
		},
	);

	it("refresh-no-expires-in: a stale expiresAt and an old refreshExpiresAt don't survive the refresh", () => {
		const exchange: OAuthExchange = readOAuth("token/refresh-no-expires-in/exchange.json");
		expect(Date.parse(exchange.stored?.expiresAt ?? "")).toBeLessThan(Date.parse(exchange.now));
		expect(exchange.stored?.refreshExpiresAt).toEqual(expect.any(String));
		const { tokens } = readOAuth("token/refresh-no-expires-in/expected.json");
		expect(tokens).not.toHaveProperty("expiresAt");
		expect(tokens).not.toHaveProperty("refreshExpiresAt");
	});

	it("uses fake secrets only: no value matches a real provider's token pattern", () => {
		const all = readdirSync(oauth, { recursive: true, encoding: "utf8" })
			.filter((p) => p.endsWith(".json"))
			.map((p) => readFileSync(join(oauth, p), "utf8"))
			.join("\n");
		for (const pattern of [
			/shp(at|ss|ca|pa)_/,
			/ya29\./,
			/GOCSPX-/,
			/"1\/\//,
			/gh[pousr]_[A-Za-z0-9]/,
		]) {
			expect(all).not.toMatch(pattern);
		}
	});
});

/** The Wave 6 cases `connectors/README.md` lists, by connector. */
const WAVE_6_CASES: Record<string, string[]> = {
	contentful: [
		"entries-basic",
		"paging-cursor",
		"paging-cursor-environment",
		"paging-cursor-limit-halved",
		"all-field-types",
		"field-types-key",
		"rich-text-field",
		"assets-resolved",
		"asset-not-resolvable",
		"entry-link-unresolved",
		"assets-stable",
		"asset-replaced",
		"locale-fr",
		"locale-fallback",
		"tags",
		"preview-api",
		"eu-region",
		"eu-preview",
		"response-too-big",
		"check-unchanged",
		"check-changed-asset",
		"check-changed-same-output",
		"full-due",
		"rate-limited-reset",
		"rate-limited-thrice",
		"token-invalid",
		"content-type-missing",
		"bad-content-type-id",
		"name-collision",
		"picker-content-types",
		"picker-locales",
		"picker-content-types-eu-preview",
	],
	sanity: [
		"documents-basic",
		"paging-by-id",
		"portable-text-field",
		"images-and-files",
		"asset-missing",
		"references",
		"slug-objects",
		"nested-arrays",
		"drafts-perspective",
		"drafts-no-token",
		"language-filter",
		"field-level-i18n-v5",
		"field-level-i18n-v4",
		"translation-of",
		"public-no-token",
		"union-keys",
		"check-unchanged",
		"check-changed",
		"rate-limited",
		"token-invalid",
		"dataset-missing",
		"query-error",
		"picker-types",
	],
	strapi: [
		"v5-basic",
		"v4-refused",
		"paging",
		"max-limit-lower",
		"blocks-field",
		"markdown-field",
		"media-relative-url",
		"media-absolute-url",
		"media-signed-url",
		"media-protocol-relative",
		"media-field-wins-blocks",
		"missing-values",
		"empty-page",
		"media-has-document-id",
		"same-file-cover-and-blocks",
		"relations",
		"components-and-dynamic-zone",
		"locale",
		"draft-status",
		"populate-fragment",
		"populate-refused",
		"base-path-prefix",
		"public-no-token",
		"check-unchanged",
		"check-changed",
		"forbidden",
		"collection-missing",
		"guard-refused",
		"redirect-refused",
		"picker-locales",
		"picker-locales-forbidden",
	],
	ghost: [
		"content-key-posts",
		"content-key-pages",
		"members-only-hidden",
		"admin-key-posts",
		"admin-email-only-sent",
		"admin-status-all",
		"paging",
		"tags-and-authors",
		"dates-with-offset",
		"subdirectory-install",
		"jwt-reused",
		"jwt-echo-withheld",
		"check-unchanged",
		"check-changed",
		"bad-key",
		"not-ghost",
		"guard-refused",
		"redirect-refused",
		"redirect-key-withheld",
		"rate-limited",
		"not-ghost-200",
		"rate-limit-no-retry-after",
		"bad-request-masked",
		"primary-tag-internal",
		"content-key-status-null",
		"malformed-post",
	],
};

/** connectors.md section 3.5: one case per row of each node table, then the listed extra cases. */
const RICH_TEXT_CASES: Record<string, string[]> = {
	contentful: [
		"document",
		"paragraph",
		"headings",
		"lists",
		"blockquote",
		"hr",
		"table",
		"embedded-asset-image",
		"embedded-asset-other",
		"hyperlink",
		"asset-hyperlink",
		"entry-hyperlink",
		"embedded-entries",
		"text-marks",
		"unknown-node",
		"embedded-asset-other-unsafe-url",
		"marks-all",
		"marks-nesting",
		"unsafe-links",
		"unsafe-image-src",
		"empty-trailing-paragraph",
		"paragraph-only-embedded-entry",
		"list-item-paragraphs",
		"list-item-nested-list",
		"table-header-row",
		"table-cell-paragraphs",
		"apostrophe-not-escaped",
		"empty-document",
		"list-item-heading-paragraph",
		"list-item-paragraph-hr-paragraph",
		"list-item-image-paragraph",
		"list-item-text-around-list",
		"table-cell-paragraph-hr-paragraph",
		"empty-marked-text",
		"empty-link",
		"list-item-text-then-paragraph",
		"list-item-unknown-node-with-list",
		"list-item-embedded-entry-between-paragraphs",
		"embedded-asset-other-unnamed",
		"depth-cap-blockquotes",
		"depth-cap-table",
		"depth-cap-lists",
	],
	sanity: [
		"block-normal",
		"block-headings",
		"block-blockquote",
		"list-items",
		"decorators",
		"link-annotation",
		"other-annotation",
		"inline-node",
		"image-block",
		"code-block",
		"custom-block",
		"list-levels",
		"list-level-jump",
		"list-level-shallower",
		"list-mixed",
		"inline-object",
		"code-block-empty-language",
		"unsafe-links",
		"unsafe-image-src",
		"newlines",
		"custom-blocks-dropped",
		"empty-marked-span",
		"empty-link",
		"list-non-object-entry",
	],
	strapi: [
		"paragraph",
		"headings",
		"lists",
		"quote",
		"code",
		"image",
		"link",
		"text-modifiers",
		"unknown-node",
		"nested-list-first",
		"unsafe-links",
		"unsafe-image-src",
		"modifiers-all",
		"empty-paragraph",
		"empty-marked-text",
		"empty-link",
		"depth-cap-lists",
	],
};

const richText = fileURLToPath(new URL("rich-text/", fixtures));

type Wave6Request = {
	host: string;
	path: string;
	headers?: Record<string, string>;
	response: { status: number; body: unknown };
};
type Wave6Exchange = {
	config: Record<string, string>;
	secrets: Record<string, string>;
	picker?: string;
	requests: Wave6Request[];
};
const readExchange = (kind: string, name: string): Wave6Exchange =>
	JSON.parse(readFileSync(join(connectors, kind, name, "exchange.json"), "utf8"));
const readRecords = (kind: string, name: string): unknown[] => {
	const file = join(connectors, kind, name, "expected.jsonl");
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split("\n")
		.filter((line) => line !== "")
		.map((line) => JSON.parse(line));
};
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** Every value inside `value` (objects and lists, depth first), `value` included. */
function walk(value: unknown, visit: (v: unknown) => void): void {
	visit(value);
	if (Array.isArray(value)) for (const v of value) walk(v, visit);
	else if (value !== null && typeof value === "object")
		for (const v of Object.values(value)) walk(v, visit);
}
/** Every attachment ID in a case's output: attachment objects and `data-flux-attachment-id`. */
function attachmentIds(records: unknown[], prefix: string): string[] {
	const ids: string[] = [];
	walk(records, (v) => {
		if (typeof v === "string") {
			for (const m of v.matchAll(/data-flux-attachment-id="([^"]+)"/g)) ids.push(m[1] ?? "");
		} else if (v !== null && typeof v === "object" && "id" in v && "url" in v && "filename" in v) {
			ids.push(String((v as { id: unknown }).id));
		}
	});
	return ids.filter((id) => id.startsWith(prefix));
}

describe("connectors/ (Wave 6: Contentful, Sanity, Strapi, Ghost)", () => {
	it.each(Object.entries(WAVE_6_CASES))(
		"%s holds the listed cases, each with one outcome",
		(kind, names) => {
			const dir = join(connectors, kind);
			expect(readdirSync(dir).sort()).toEqual([...names].sort());
			for (const name of names) {
				const files = readdirSync(join(dir, name)).sort();
				const outcome = files.includes("expected.jsonl")
					? ["exchange.json", "expected.jsonl", "expected.state.json"]
					: ["exchange.json", "expected.json"];
				expect(files, `${kind}/${name}`).toEqual(outcome);
				const exchange = readExchange(kind, name);
				if (exchange.picker !== undefined) expect(files).toContain("expected.json");
			}
		},
	);

	it("every recording uses test credentials that no provider accepts", () => {
		const ghost: { adminKey: string } = JSON.parse(
			readFileSync(join(connectors, "ghost-jwt.json"), "utf8"),
		);
		for (const [kind, names] of Object.entries(WAVE_6_CASES)) {
			for (const name of names) {
				for (const [secret, value] of Object.entries(readExchange(kind, name).secrets)) {
					// Ghost's keys must have Ghost's shape, so they are the fixed test keys instead.
					if (secret === "adminKey") expect(value).toBe(ghost.adminKey);
					else if (secret === "contentKey") expect(value).toBe("abcdef0123456789abcdef0123");
					else expect(value, `${kind}/${name}`).toMatch(/^test-[a-z-]+-not-real$/);
				}
			}
		}
	});

	it("ghost-jwt.json pins the HS256 token for its key and clock", () => {
		const vector: {
			adminKey: string;
			iat: number;
			exp: number;
			header: string;
			payload: string;
			token: string;
		} = JSON.parse(readFileSync(join(connectors, "ghost-jwt.json"), "utf8"));
		const [id, secret] = vector.adminKey.split(":");
		expect(vector.header).toBe(`{"alg":"HS256","typ":"JWT","kid":"${id}"}`);
		expect(vector.exp).toBe(vector.iat + 300);
		expect(vector.payload).toBe(`{"iat":${vector.iat},"exp":${vector.exp},"aud":"/admin/"}`);
		const signing = `${Buffer.from(vector.header).toString("base64url")}.${Buffer.from(vector.payload).toString("base64url")}`;
		const signature = createHmac("sha256", Buffer.from(secret ?? "", "hex"))
			.update(signing)
			.digest("base64url");
		expect(vector.token).toBe(`${signing}.${signature}`);
		// Every Admin case runs at the vector's clock, so each request carries its token.
		for (const name of WAVE_6_CASES.ghost ?? []) {
			for (const r of readExchange("ghost", name).requests) {
				if (r.path.includes("/ghost/api/admin/")) {
					expect(r.headers?.authorization, `ghost/${name}`).toBe(`Ghost ${vector.token}`);
				}
			}
		}
	});

	it("contentful attachment IDs hash the space, environment, asset ID and file URL", () => {
		for (const name of WAVE_6_CASES.contentful ?? []) {
			const exchange = readExchange("contentful", name);
			const known = new Set<string>();
			for (const r of exchange.requests) {
				const body = r.response.body as {
					includes?: { Asset?: { sys: { id: string }; fields: { file: { url: string } } }[] };
				};
				for (const a of body?.includes?.Asset ?? []) {
					const env = exchange.config.environment ?? "master";
					known.add(
						`contentful:${sha256(`${exchange.config.space}\n${env}\n${a.sys.id}\n${a.fields.file.url}\n`)}`,
					);
				}
			}
			for (const id of attachmentIds(readRecords("contentful", name), "contentful:")) {
				expect(known.has(id), `contentful/${name}: ${id}`).toBe(true);
			}
		}
	});

	it("strapi attachment IDs hash the media's absolute URL without its query, a relative one joined to the whole base URL and a protocol-relative one taking its scheme", () => {
		for (const name of WAVE_6_CASES.strapi ?? []) {
			const exchange = readExchange("strapi", name);
			const base = (exchange.config.url ?? "").replace(/\/$/, "");
			const known = new Set<string>();
			for (const r of exchange.requests) {
				walk(r.response.body, (v) => {
					if (v !== null && typeof v === "object" && "hash" in v && "mime" in v && "url" in v) {
						const url = String((v as { url: unknown }).url);
						const absolute = /^\/\/(?![/\\])/.test(url)
							? base.slice(0, base.indexOf(":") + 1) + url
							: url.startsWith("/")
								? base + url
								: url;
						known.add(`strapi:${sha256(`${absolute.replace(/[?#].*$/, "")}\n`)}`);
					}
				});
			}
			const ids = attachmentIds(readRecords("strapi", name), "strapi:");
			for (const id of ids) expect(known.has(id), `strapi/${name}: ${id}`).toBe(true);
		}
		// One file is one media item: the cover and the Blocks image share the ID.
		const ids = attachmentIds(readRecords("strapi", "same-file-cover-and-blocks"), "strapi:");
		expect(ids).toHaveLength(2);
		expect(new Set(ids).size).toBe(1);
		// A signed URL keeps its query for the download, and the ID of the unsigned URL.
		const [signed] = readRecords("strapi", "media-signed-url") as {
			cover: { id: string; url: string };
		}[];
		const [plain] = readRecords("strapi", "media-absolute-url") as { cover: { id: string } }[];
		expect(signed?.cover.url).toContain("&X-Amz-Signature=");
		expect(signed?.cover.id).toBe(plain?.cover.id);
		// Under a path prefix, a relative media URL keeps the prefix.
		expect(JSON.stringify(readRecords("strapi", "base-path-prefix"))).toContain(
			'"url":"https://example.com/cms/uploads/desk_lamp_3f2a1b9c.jpg"',
		);
	});

	it("contentful/check-changed-same-output's previous SHA-256 is check-changed-asset's output", () => {
		const exchange: { previous: { sha256: string } } = JSON.parse(
			readFileSync(
				join(connectors, "contentful", "check-changed-same-output", "exchange.json"),
				"utf8",
			),
		);
		const bytes = readFileSync(
			join(connectors, "contentful", "check-changed-asset", "expected.jsonl"),
			"utf8",
		);
		expect(exchange.previous.sha256).toBe(sha256(bytes));
	});

	it("rich-text strapi asset maps take their IDs from each entry's url", () => {
		for (const name of RICH_TEXT_CASES.strapi ?? []) {
			const { assets }: { assets: Record<string, { id: string; url: string }> } = JSON.parse(
				readFileSync(join(richText, "strapi", `${name}.json`), "utf8"),
			);
			for (const a of Object.values(assets)) {
				expect(a.id, `strapi/${name}`).toBe(
					`strapi:${sha256(`${a.url.replace(/[?#].*$/, "")}\n`)}`,
				);
			}
		}
	});

	it("contentful later pages stay on the configured environment's path", () => {
		for (const name of [
			"paging-cursor",
			"paging-cursor-environment",
			"paging-cursor-limit-halved",
		]) {
			const exchange = readExchange("contentful", name);
			const env = exchange.config.environment ?? "master";
			for (const r of exchange.requests) {
				expect(r.path, `contentful/${name}`).toMatch(
					new RegExp(`^/spaces/fluxspace001/environments/${env}/`),
				);
				const next = (r.response.body as { pages?: { next?: string } })?.pages?.next;
				if (next)
					expect(next, `contentful/${name}`).toMatch(/^\/spaces\/fluxspace001\/entries\?pageNext=/);
			}
		}
	});

	it("ghost/jwt-reused reaches 100 s with no answer taking 15 s", () => {
		const exchange: { requests: { wait?: { min: number }; response: { delayMs?: number } }[] } =
			JSON.parse(readFileSync(join(connectors, "ghost", "jwt-reused", "exchange.json"), "utf8"));
		const waited = exchange.requests.reduce((s, r) => s + (r.wait?.min ?? 0), 0);
		expect(waited).toBeGreaterThanOrEqual(100_000);
		for (const r of exchange.requests) expect(r.response.delayMs ?? 0).toBeLessThan(15_000);
	});

	it("ghost output carries no e-mail address", () => {
		for (const name of WAVE_6_CASES.ghost ?? []) {
			const text = readFileSync(join(connectors, "ghost", name, "exchange.json"), "utf8");
			const out = existsSync(join(connectors, "ghost", name, "expected.jsonl"))
				? readFileSync(join(connectors, "ghost", name, "expected.jsonl"), "utf8")
				: "";
			if (name === "tags-and-authors") expect(text).toContain("ben@example.com");
			expect(out, `ghost/${name}`).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
		}
	});
});

/** The connector preset samples (Wave 6 §6.3, Wave 7 §7): outputs, one JSON object a line. */
const WAVE_6_SAMPLES = [
	"contentful-blog",
	"contentful-custom",
	"contentful-markdown-body",
	"sanity-blog",
	"sanity-custom",
	"strapi-blog",
	"strapi-markdown",
	"ghost-posts",
	"ghost-pages",
	"ghost-members-hidden",
	"ghost-single-public-tag",
	"akeneo-products",
	"webflow-items",
	"drupal-nodes",
	"hubspot-blog-posts",
	"odoo-products",
	"odoo-blog-posts",
	"odoo-events",
	"not-a-cms",
];

interface SampleRecord {
	key: unknown;
	slug?: unknown;
	publishedAt?: unknown;
	fields: Record<string, { output?: unknown; alt?: unknown; error?: unknown }>;
	taxonomies?: Record<string, { output?: unknown; error?: unknown }>;
}
interface SampleExpected {
	preset: string;
	variant?: string;
	error?: string;
	records?: SampleRecord[];
}

const readSample = (name: string): unknown =>
	JSON.parse(readFileSync(new URL(`presets/${name}.expected.json`, fixtures), "utf8"));
const presetFile = (id: string) =>
	JSON.parse(readFileSync(new URL(`${id}.json`, presets), "utf8")) as {
		variants: { template: { fields: Record<string, { expr?: string; from?: string }> } }[];
	};

/** The Wave 7 Webflow cases `connectors/README.md` lists. */
const WEBFLOW_CASES = [
	"live-items",
	"live-draft-changes",
	"paging-offset",
	"paging-exact-hundred",
	"all-field-types",
	"option-names",
	"references",
	"multi-image",
	"rich-text",
	"html-data-flux-stripped",
	"plain-text-data-flux-stripped",
	"locale-id",
	"eu-region",
	"us-token-on-eu",
	"total-absent-check",
	"check-unchanged",
	"check-changed",
	"full-due",
	"token-refused",
	"collection-missing",
	"bad-request",
	"rate-limited",
	"paced-one-per-second",
	"picker-sites",
	"picker-collections",
	"picker-locales",
];

describe("connectors/ (Wave 7: Webflow)", () => {
	it("webflow holds the listed cases, each with one outcome and the test token", () => {
		expect(readdirSync(join(connectors, "webflow")).sort()).toEqual([...WEBFLOW_CASES].sort());
		for (const name of WEBFLOW_CASES) {
			const files = readdirSync(join(connectors, "webflow", name)).sort();
			const outcome = files.includes("expected.jsonl")
				? ["exchange.json", "expected.jsonl", "expected.state.json"]
				: ["exchange.json", "expected.json"];
			expect(files, name).toEqual(outcome);
			const exchange = readExchange("webflow", name);
			expect(exchange.secrets, name).toEqual({ token: "test-webflow-token" });
			for (const r of exchange.requests) {
				expect(r.headers?.authorization, name).toBe("Bearer test-webflow-token");
				expect(r.host, name).toBe(
					exchange.config.region === "eu" ? "api.eu.webflow.com" : "api.webflow.com",
				);
			}
		}
	});

	it("reads the live list only, and writes every record as not a draft", () => {
		for (const name of WEBFLOW_CASES) {
			const exchange = readExchange("webflow", name);
			expect(exchange.config, name).not.toHaveProperty("items");
			for (const r of exchange.requests) {
				expect(r.path, name).not.toMatch(/\/items$/);
			}
			for (const record of readRecords("webflow", name) as { isDraft: unknown }[]) {
				expect(record.isDraft, name).toBe(false);
			}
		}
		const changed = join(connectors, "webflow", "live-draft-changes", "exchange.json");
		expect(readFileSync(changed, "utf8")).toMatch(/"isDraft": true/);
	});

	it("html-data-flux-stripped neutralises every data-flux-* attribute name", () => {
		const dir = join(connectors, "webflow", "html-data-flux-stripped");
		expect(readFileSync(join(dir, "exchange.json"), "utf8")).toMatch(/data-flux-/i);
		expect(readFileSync(join(dir, "expected.jsonl"), "utf8")).toMatch(/data-flux&#45;/i);
	});
});

describe("presets/ (Contentful, Sanity, Strapi, Ghost, HubSpot samples)", () => {
	it("holds the listed .jsonl samples, each with its expected file", () => {
		const names = readdirSync(new URL("presets/", fixtures));
		const samples = names.filter((n) => n.endsWith(".jsonl")).map((n) => n.replace(/\.jsonl$/, ""));
		expect(samples.sort()).toEqual([...WAVE_6_SAMPLES].sort());
		for (const name of WAVE_6_SAMPLES) expect(names).toContain(`${name}.expected.json`);
		for (const name of WAVE_6_SAMPLES.filter((n) => n !== "not-a-cms")) {
			const expected = readSample(name) as SampleExpected;
			expect(expected.preset, name).toBe(name.split("-")[0]);
			if (expected.preset === "odoo") expect(expected.variant).toBe(name.slice("odoo-".length));
			expect(expected.records?.length, name).toBeGreaterThan(0);
		}
	});

	it("ghost-posts maps title, html, the public tags as a list, feature_image with its alt, url to source_url, and publishedAt to the post's instant", () => {
		const expected = readSample("ghost-posts") as SampleExpected;
		expect(expected.variant).toBe("posts");
		const [first] = expected.records as [SampleRecord];
		expect(first.publishedAt).toEqual({ output: "2026-11-20T09:30:00.000Z" });
		expect(first.fields.title).toEqual({ output: "Choosing a desk lamp" });
		expect(first.fields.content?.output).toMatch(/^<p>Light where you work\.<\/p><figure /);
		expect(first.taxonomies?.tags).toEqual({
			output: [{ path: ["Lamps"] }, { path: ["Desks"] }],
		});
		expect(first.fields.image).toEqual({
			output: {
				url: "https://blog.example.com/content/images/2026/11/desk-lamp.jpg",
				key: expect.stringMatching(/^u[0-9a-f]{64}$/),
			},
			alt: { output: "A brass desk lamp" },
		});
		expect(first.fields.source_url).toEqual({
			output: "https://blog.example.com/choosing-a-desk-lamp/",
		});
	});

	it("ghost-single-public-tag gives a list of one term, not a split string", () => {
		const expected = readSample("ghost-single-public-tag") as SampleExpected;
		for (const record of expected.records ?? []) {
			expect(record.taxonomies?.tags).toEqual({ output: [{ path: ["Lamps, desks & shades"] }] });
		}
	});

	it("contentful-custom leaves content and image unmatched and names their expressions", () => {
		const expected = readSample("contentful-custom") as SampleExpected;
		for (const record of expected.records ?? []) {
			expect(record.fields.title?.output).toEqual(expect.any(String));
			expect(record.fields.content).toEqual({ output: null });
			expect(record.fields.image).toEqual({ output: null, alt: { output: null } });
		}
		// The expressions the wizard shows, ready to edit, name every usual field (§6.2).
		const { fields } = presetFile("contentful").variants[0]?.template ?? { fields: {} };
		for (const name of ["body", "content", "richText", "text"]) {
			expect(fields.content?.expr).toContain(name);
		}
		for (const name of ["heroImage", "featuredImage", "image", "coverImage"]) {
			expect(fields.image?.expr).toContain(name);
		}
	});

	it("not-a-cms gives PRESET_NO_MATCH for each preset", () => {
		expect(readSample("not-a-cms")).toEqual(
			[
				"contentful",
				"sanity",
				"strapi",
				"ghost",
				"akeneo",
				"webflow",
				"drupal",
				"hubspot",
				"odoo",
			].map((preset) => ({
				preset,
				error: "PRESET_NO_MATCH",
			})),
		);
	});
});

describe("rich-text/ (Wave 6: Contentful, Sanity, Strapi)", () => {
	it.each(Object.entries(RICH_TEXT_CASES))(
		"%s holds a case per row of its node table and the extra cases, each with its HTML",
		(kind, names) => {
			expect(readdirSync(join(richText, kind)).sort()).toEqual(
				names.flatMap((c) => [`${c}.html`, `${c}.json`]).sort(),
			);
			for (const name of names) {
				const input = JSON.parse(readFileSync(join(richText, kind, `${name}.json`), "utf8"));
				expect(Object.keys(input), `${kind}/${name}`).toEqual([
					kind === "contentful" ? "document" : "blocks",
					"assets",
				]);
				const html = readFileSync(join(richText, kind, `${name}.html`), "utf8");
				// Exact bytes: no newline between blocks, no self-closing void element, no &#039;.
				expect(html, `${kind}/${name}`).not.toMatch(/\n|\/>|&#039;|&apos;/);
			}
		},
	);

	it("fail --check naming the case when a rich-text case has no HTML", async () => {
		const dir = mkdtempSync(join(tmpdir(), "rich-text-"));
		try {
			cpSync(richText, dir, { recursive: true });
			rmSync(join(dir, "sanity", "list-mixed.html"));
			const run = await promisify(execFile)(process.execPath, [
				script,
				"--check",
				"--rich-text",
				dir,
			]).then(
				() => ({ code: 0, stderr: "" }),
				(e: { code: number; stderr: string }) => e,
			);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain('the case "list-mixed" has no list-mixed.html');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);
});

// ---------------------------------------------------------------------------------------------
// push/ (Wave 5, train 5D: connectors.md section 11). A reference reading of section 11.7's
// verification, delivery keys and hints, against which every vector and case is checked.
// ---------------------------------------------------------------------------------------------

const push = fileURLToPath(new URL("push/", fixtures));
const readPush = (path: string) => JSON.parse(readFileSync(join(push, path), "utf8"));

type PushBody =
	| { base64: string }
	| { prefix: string; fill: string; suffix: string; bytes: number };

function pushBody(body: PushBody): Buffer {
	if ("base64" in body) return Buffer.from(body.base64, "base64");
	const fill = body.bytes - Buffer.byteLength(body.prefix) - Buffer.byteLength(body.suffix);
	return Buffer.from(body.prefix + body.fill.repeat(fill) + body.suffix);
}

const lower = (headers: Record<string, string>) =>
	Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));

/** Section 11.7's `verify`, with the secrets the core passes. */
function pushVerify(
	receiver: string,
	given: Record<string, string>,
	body: Buffer,
	secrets: string[],
): "valid" | "invalid" | "ping" {
	const headers = lower(given);
	const header = receiver === "shopify" ? "x-shopify-hmac-sha256" : "x-wc-webhook-signature";
	if (
		receiver === "woocommerce" &&
		headers[header] === undefined &&
		headers["x-wc-webhook-topic"] === undefined &&
		/^webhook_id=[0-9]{1,20}$/.test(body.toString("latin1"))
	) {
		return "ping";
	}
	const value = headers[header];
	if (value === undefined || !/^[A-Za-z0-9+/]{43}=$/.test(value)) return "invalid";
	for (const secret of secrets) {
		if (secret === "") continue;
		if (createHmac("sha256", Buffer.from(secret, "utf8")).update(body).digest("base64") === value) {
			return "valid";
		}
	}
	return "invalid";
}

/** Section 11.7's `deliveryId({ headers, bodySha256 })`: synchronous, the core having hashed the body once. */
function pushDeliveryKey(
	receiver: string,
	input: { headers: Record<string, string>; bodySha256: string },
): string | null {
	// 1 to 200 of "!" to "~" without ","; a header given twice arrives joined as "a, b" and is absent.
	const header = (name: string) => {
		const value = input.headers[name];
		return value !== undefined && /^[!-+\--~]{1,200}$/.test(value) ? value : undefined;
	};
	if (receiver === "shopify") {
		return header("x-shopify-webhook-id") ?? header("x-shopify-event-id") ?? null;
	}
	const id = header("x-wc-webhook-delivery-id");
	return id === undefined ? null : `${id}:${input.bodySha256}`;
}

/** Section 11.7's `hints`, answering "unreadable" where a receiver throws. */
function pushHints(
	receiver: string,
	headers: Record<string, string>,
	text: string,
	config: Record<string, unknown>,
): (string | number)[] | "unreadable" {
	// Each object's `id` as written (the reviver's `this` is the object holding the key).
	const idSources = new WeakMap<object, string>();
	let body: unknown;
	try {
		body = JSON.parse(text, function (this: object, key, value, context?: { source?: string }) {
			if (key === "id" && context?.source !== undefined) idSources.set(this, context.source);
			return value;
		});
	} catch {
		return "unreadable";
	}
	const object =
		typeof body === "object" && body !== null && !Array.isArray(body)
			? (body as Record<string, unknown>)
			: null;
	if (receiver === "shopify") {
		const types: Record<string, string> = { products: "Product", collections: "Collection" };
		const [resource, action] = (headers["x-shopify-topic"] ?? "").split("/");
		const type = types[resource ?? ""];
		if (!type || !["create", "update", "delete"].includes(action ?? "")) return [];
		if (resource !== config.resource) return [];
		const domain = headers["x-shopify-shop-domain"];
		const shop = String(config.shop).trim().toLowerCase(); // section 2.19.8's parsed shop
		if (domain !== undefined && domain.toLowerCase() !== shop) return [];
		if (object === null) return "unreadable";
		const gid = object.admin_graphql_api_id;
		if (typeof gid === "string" && new RegExp(`^gid://shopify/${type}/[0-9]+$`).test(gid))
			return [gid];
		const digits = idSources.get(object);
		if (typeof object.id === "number" && digits !== undefined && /^[1-9][0-9]*$/.test(digits)) {
			return [`gid://shopify/${type}/${digits}`];
		}
		return "unreadable";
	}
	const topics = ["product.created", "product.updated", "product.deleted", "product.restored"];
	if (!topics.includes(headers["x-wc-webhook-topic"] ?? "")) return [];
	if (object === null) return "unreadable";
	const positive = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
	if (!positive(object.id)) return "unreadable";
	if (object.type === "variation")
		return positive(object.parent_id) ? [object.parent_id] : "unreadable";
	return [object.id];
}

const PUSH_RECEIVE_CASES = [
	"unknown-push-id-401",
	"bad-signature-401",
	"unverified-flood-1mib-valid-202",
	"unverified-over-limit-over-1mib-401-no-hmac",
	"replayed-delivery-200-no-mark",
	"shopify-stale-triggered-at-200",
	"over-rate-existing-hint-no-overflow",
	"woo-previous-secret-within-24h-202",
	"woo-previous-secret-after-24h-401",
	"woo-previous-secret-revoked-401",
	"shopify-update-202",
	"shopify-delete-without-gid-202",
	"woo-ping-200",
	"woo-update-202",
	"woo-variation-update-202",
	"verified-over-rate-202-overflow",
	"shopify-over-1mib-202-overflow",
	"unreadable-body-202-overflow",
	"licence-lapsed-202-held-not-marked",
	"licence-cache-missing-202-held",
	"inbox-full-202-overflow",
	"paused-schedule-not-marked",
	"busy-run-deferred",
	"unresolved-secret-401",
	"push-off-401",
	"malformed-to-401",
	"replayed-over-cap-200-no-overflow",
	"topic-names-no-record-202",
	"joined-delivery-id-not-a-ring-key",
];
const PUSH_HINT_CASES = [
	"shopify-products-update",
	"shopify-products-delete-id-only",
	"shopify-collections-delete-id-only",
	"woo-product-updated",
	"woo-variation-updated-maps-to-parent",
	"woo-product-deleted",
	"shopify-other-resource-topic-no-record",
	"shopify-gid-wrong-type-uses-id",
	"shopify-not-an-object-unreadable",
	"shopify-other-shop-no-record",
	"woo-deleted-before-delivery-unreadable",
	"woo-variation-parent-zero-unreadable",
	"woo-unknown-topic-no-record",
	"shopify-shop-compared-as-parsed",
];
const PUSH_INBOX_CASES = [
	"record-new",
	"record-pending-key-adds-nothing",
	"record-after-read-appends",
	"record-concurrent-same-id-coalesced-on-read",
	"record-at-10000-sets-overflow",
	"drain-up-to-mark",
	"drain-keeps-row-delivered-after-read",
	"count-recomputed-after-drain",
	"count-recomputed-after-crash-gap",
	"sweep-unread-sets-overflow",
	"refused-fetch-drains-nothing",
	"overflow-cleared-after-full",
	"no-hints-lists-and-reuses",
	"one-hint-hint-only",
	"row-landing-after-begin-read-not-drained",
	"crash-before-row-retry-not-swallowed",
	"stale-inflight-dropped-after-60s",
	"late-row-write-sets-overflow",
	"sweep-unread-means-above-committed-inbox-mark",
	"rate-counter-counts-stored-hints-only",
	"push-off-keeps-seq",
	"overflow-during-busy-run-remarked",
	"failed-run-remarks-nothing",
	"overflow-pending-takes-no-seq",
	"remark-only-when-seq-above-mark",
];
const PUSH_SECRETS = [
	"test-shopify-client-secret-not-real",
	"0123456789abcdef".repeat(4),
	"fedcba9876543210".repeat(4),
];

/** `--check` with another push folder: its exit code and what it wrote to stderr. */
function checkPush(dir: string): Promise<{ code: number; stderr: string }> {
	return promisify(execFile)(process.execPath, [script, "--check", "--push", dir]).then(
		() => ({ code: 0, stderr: "" }),
		(e: { code: number; stderr: string }) => e,
	);
}

describe("push/ (Wave 5: webhook push)", () => {
	it("holds the listed receive, hint and inbox cases", () => {
		const names = (dir: string) =>
			readdirSync(join(push, dir))
				.map((f) => f.replace(/\.json$/, ""))
				.sort();
		expect(names("receive")).toEqual([...PUSH_RECEIVE_CASES].sort());
		expect(names("hints")).toEqual([...PUSH_HINT_CASES].sort());
		expect(names("inbox")).toEqual([...PUSH_INBOX_CASES].sort());
	});

	it("signatures.json: each vector verifies as it says, with the secrets the core would pass", () => {
		const vectors: {
			receiver: string;
			name: string;
			secret: string;
			previous?: { secret: string; rotatedAt: string };
			now?: string;
			headers: Record<string, string>;
			body: string;
			valid: boolean | "ping";
		}[] = readPush("signatures.json");
		expect(vectors.map((v) => v.name)).toEqual(
			expect.arrayContaining([
				"shopify-recipe",
				"shopify-tampered-body",
				"shopify-header-name-case",
				"woocommerce-recorded",
				"woocommerce-tampered-body",
				"woocommerce-ping",
				"woocommerce-previous-within-24h",
				"woocommerce-previous-after-24h",
				"shopify-non-canonical-base64",
			]),
		);
		for (const v of vectors) {
			const secrets = [v.secret];
			if (
				v.previous &&
				v.now &&
				Date.parse(v.now) < Date.parse(v.previous.rotatedAt) + 86_400_000
			) {
				secrets.push(v.previous.secret);
			}
			const answer = pushVerify(v.receiver, v.headers, Buffer.from(v.body, "base64"), secrets);
			const expected = v.valid === "ping" ? "ping" : v.valid ? "valid" : "invalid";
			expect(answer, v.name).toBe(expected);
		}
	});

	it("receive cases: the signature, the answer and the ring agree with section 11.7", () => {
		const answers: Record<number, string> = {
			200: '{"accepted":0}',
			202: '{"accepted":1}',
			401: '{"error":"unauthorized"}',
		};
		for (const name of PUSH_RECEIVE_CASES) {
			const c = readPush(`receive/${name}.json`);
			const { expected } = c;
			expect(expected.body, name).toBe(answers[expected.status]);
			const body = pushBody(c.request.body);
			expect(c.request.headers["content-length"], name).toBe(String(body.length));
			for (const text of expected.absent) expect(text.length, name).toBeGreaterThan(0);
			if (c.source === null || c.secrets.current === null || c.source.config.push !== true) {
				// No source, an unresolved secret, or push off: 401 as step 2 answers, before any HMAC.
				expect(expected.status, name).toBe(401);
				expect(expected.hmac, name).toBe(false);
				expect(expected.unverified, name).toBe(c.before.unverified);
				continue;
			}
			const rotated = c.source.pushRotatedAt;
			const secrets = [c.secrets.current];
			if (
				c.secrets.previous !== null &&
				rotated &&
				Date.parse(c.now) < Date.parse(rotated) + 86_400_000
			) {
				secrets.push(c.secrets.previous);
			}
			const verdict = pushVerify(c.source.kind, c.request.headers, body, secrets);
			if (!expected.hmac) {
				// No HMAC: a ping, or a large body refused during a flood.
				expect(
					verdict === "ping" || (body.length > 1_048_576 && c.before.unverified >= 120),
					name,
				).toBe(true);
				continue;
			}
			expect(verdict, name).toBe(expected.status === 401 ? "invalid" : "valid");
			if (expected.status === 401) {
				expect(expected.unverified, name).toBe(c.before.unverified + 1);
				// Stamped at most once a minute.
				const last = c.before.meta?.lastFailedVerificationAt ?? null;
				const stamp = last === null || Date.parse(c.now) - Date.parse(last) >= 60_000;
				expect(expected.meta.lastFailedVerificationAt, name).toBe(stamp ? c.now : last);
				continue;
			}
			const bodySha256 = createHash("sha256").update(body).digest("hex");
			const key = pushDeliveryKey(c.source.kind, { headers: c.request.headers, bodySha256 });
			const ring = expected.meta?.recent ?? [];
			if (expected.status === 200) {
				expect(expected.rows, name).toEqual([]);
				expect(expected.marks, name).toEqual([]);
			} else if (key === null) {
				// No delivery key: the ring is neither checked nor written.
				expect(ring, name).toEqual(c.before.meta?.recent ?? []);
			} else if (JSON.stringify(expected.meta) === JSON.stringify(c.before.meta)) {
				// A delivery naming no record records nothing, not even its key.
				expect(expected.rows, name).toEqual([]);
				expect(expected.marks, name).toEqual([]);
			} else {
				expect(ring.at(-1), name).toBe(key);
				expect(c.before.meta?.recent ?? [], name).not.toContain(key);
			}
			if (c.licence !== "active") expect(expected.marks, name).toEqual([]);
		}
	});

	it("no fixture holds a real-looking Shopify or WooCommerce secret", () => {
		const all = [
			readFileSync(join(push, "signatures.json"), "utf8"),
			...PUSH_RECEIVE_CASES.map((n) => readFileSync(join(push, "receive", `${n}.json`), "utf8")),
		].join("\n");
		expect(all).not.toMatch(/shpss_|shpat_|shpca_/);
		for (const name of PUSH_RECEIVE_CASES) {
			const c = readPush(`receive/${name}.json`);
			if (c.secrets === null || c.secrets.current === null) continue;
			expect(PUSH_SECRETS, name).toContain(c.secrets.current);
			expect(c.expected.absent, name).toEqual(expect.arrayContaining(PUSH_SECRETS));
		}
	});

	it("hint cases: section 11.7's rules give each expected answer", () => {
		for (const name of PUSH_HINT_CASES) {
			const c = readPush(`hints/${name}.json`);
			const answer = pushHints(c.receiver, c.headers, c.body, c.config);
			expect(answer, name).toEqual(c.expected.error ?? c.expected.recordIds);
		}
	});

	it("hint cases: record IDs typed as the connector's ID key", () => {
		for (const name of PUSH_HINT_CASES) {
			const c = readPush(`hints/${name}.json`);
			if (c.expected.error !== undefined) {
				expect(c.expected.error, name).toBe("unreadable");
				continue;
			}
			for (const id of c.expected.recordIds) {
				if (c.receiver === "shopify") {
					expect(id, name).toMatch(/^gid:\/\/shopify\/(Product|Collection)\/[0-9]+$/);
				} else {
					expect(Number.isInteger(id), name).toBe(true);
				}
			}
		}
		const big = readPush("hints/shopify-products-delete-id-only.json");
		expect(big.body).toBe('{"id":788032119674292922}');
		expect(big.expected.recordIds).toEqual(["gid://shopify/Product/788032119674292922"]);
	});

	it("inbox cases: steps are known ops, and phase-split cases are EmDash's only", () => {
		const phases = new Set(["check", "reserve", "write", "settle", "crash"]);
		const known = new Set([
			...phases,
			"record",
			"replayCheck",
			"beginRead",
			"pages",
			"plan",
			"commit",
			"fail",
			"drain",
			"sweep",
			"pushOff",
			"runEnd",
		]);
		for (const name of PUSH_INBOX_CASES) {
			const c = readPush(`inbox/${name}.json`);
			const ops: string[] = c.steps.map((s: { op: string }) => s.op);
			for (const op of ops) expect(known.has(op), `${name}: ${op}`).toBe(true);
			if (ops.some((op) => phases.has(op))) expect(c.platforms, name).toEqual(["emdash"]);
			for (const step of c.steps) {
				// Section 11.7: never a re-mark after a failed run, or while the cached licence is inactive.
				if (step.op === "runEnd" && (step.outcome !== "committed" || step.licence !== "active")) {
					expect(step.expect.remark, name).toBe(false);
				}
			}
			const { after } = c;
			if (after.rows !== null) {
				const seqs = after.rows.map((r: { seq: number }) => r.seq);
				expect(seqs, name).toEqual([...seqs].sort((a, b) => a - b));
				expect(Math.max(0, ...seqs), name).toBeLessThanOrEqual(after.meta.seq);
			}
		}
	});

	it("fail --check naming the folder when push has no hints/", async () => {
		const dir = mkdtempSync(join(tmpdir(), "push-"));
		try {
			cpSync(push, dir, { recursive: true });
			rmSync(join(dir, "hints"), { recursive: true });
			const run = await checkPush(dir);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain("has no hints");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it("fail --check naming the file when a push file doesn't parse", async () => {
		const dir = mkdtempSync(join(tmpdir(), "push-"));
		try {
			cpSync(push, dir, { recursive: true });
			writeFileSync(join(dir, "inbox", "record-new.json"), '{ "now": ');
			const run = await checkPush(dir);
			expect(run.code).toBe(1);
			expect(run.stderr).toContain("inbox/record-new.json: not valid JSON");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);
});

const ODOO_CASES = [
	"json2-products",
	"json2-database-header",
	"jsonrpc-18-products",
	"jsonrpc-17-products",
	"version-15-refused",
	"version-saas-string",
	"database-missing-jsonrpc",
	"paging-keyset",
	"deleted-mid-fetch-not-skipped",
	"fields-missing-skipped",
	"variants-child-array",
	"public-categories-names",
	"product-image-public",
	"variant-image-access",
	"gallery-image-access",
	"no-image",
	"html-relative-urls",
	"html-data-flux-stripped",
	"plain-text-data-flux-stripped",
	"website-url-absolute",
	"blog-posts",
	"events-venue",
	"lang-fr",
	"website-filter",
	"is-published-fallback-field",
	"check-unchanged",
	"check-changed",
	"full-due",
	"key-refused-json2",
	"access-denied-jsonrpc",
	"module-missing",
	"rate-limited",
	"server-error-once",
	"http-refused",
	"http-allowed-in-development",
	"guard-refused",
	"redirect-refused",
	"picker-languages",
	"picker-websites",
];

describe("connectors/odoo (Wave 7)", () => {
	it("holds the listed cases, each with one outcome and the test key only", () => {
		const dir = join(connectors, "odoo");
		expect(readdirSync(dir).sort()).toEqual([...ODOO_CASES].sort());
		for (const name of ODOO_CASES) {
			const files = readdirSync(join(dir, name)).sort();
			const outcome = files.includes("expected.jsonl")
				? ["exchange.json", "expected.jsonl", "expected.state.json"]
				: ["exchange.json", "expected.json"];
			expect(files, name).toEqual(outcome);
			const exchange = JSON.parse(readFileSync(join(dir, name, "exchange.json"), "utf8"));
			expect(exchange.secrets, name).toEqual({ apiKey: "test-odoo-key" });
		}
	});

	it("attachment IDs hash the base URL, the model, the record, the field and its write_date", () => {
		for (const name of ODOO_CASES) {
			const exchange = JSON.parse(
				readFileSync(join(connectors, "odoo", name, "exchange.json"), "utf8"),
			) as {
				config: { url: string };
				requests: {
					path: string;
					body?: { params?: { args: unknown[] } };
					response: { body: unknown };
				}[];
			};
			const base = exchange.config.url.replace(/\/$/, "");
			// Every record answered, by model and ID, to read each image's `write_date` from.
			const written = new Map<string, string>();
			for (const r of exchange.requests) {
				const model = /\/json\/2\/([a-z.]+)\/search_read$/.exec(r.path)?.[1];
				const rpc = r.body?.params?.args;
				const rows = model
					? r.response.body
					: rpc?.[4] === "search_read"
						? (r.response.body as { result?: unknown }).result
						: undefined;
				for (const row of (rows ?? []) as { id: number; write_date?: string }[]) {
					if (row.write_date) written.set(`${model ?? rpc?.[3]}/${row.id}`, row.write_date);
				}
			}
			walk(readRecords("odoo", name), (v) => {
				if (v === null || typeof v !== "object" || !("url" in v) || !("id" in v)) return;
				const { id, url } = v as { id: string; url: string };
				const [, model, record, field] =
					/\/web\/image\/([a-z.]+)\/(\d+)\/(\w+)\?download=1$/.exec(url) ?? [];
				const writeDate = written.get(`${model}/${record}`);
				expect(url, name).toBe(`${base}/web/image/${model}/${record}/${field}?download=1`);
				expect(id, `${name}: ${url}`).toBe(
					`odoo:${sha256(`${base}\n${model}\n${record}\n${field}\n${writeDate}\n`)}`,
				);
			});
		}
	});

	it("no output holds a root-relative src or href", () => {
		for (const name of ODOO_CASES) {
			const text = JSON.stringify(readRecords("odoo", name));
			expect(text, name).not.toMatch(/ (?:src|href)=\\"\/(?!\/)/);
		}
	});
});

/** connectors.md §3.3, "No forged Flux attributes": the whole rule. */
const neutralise = (html: string) => html.replace(/(?<=[\t\n\f\r /"'])(data-flux)-/gi, "$1&#45;");

/** The `data-flux-*` attributes a parser finds, template content included. */
function fluxAttributes(html: string): string[] {
	const found: string[] = [];
	const visit = (node: DefaultTreeAdapterTypes.Node) => {
		if ("attrs" in node) {
			for (const a of node.attrs) if (a.name.startsWith("data-flux-")) found.push(a.name);
		}
		if ("childNodes" in node) for (const child of node.childNodes) visit(child);
		if ("content" in node) visit(node.content);
	};
	visit(parseFragment(html));
	return found;
}

describe("connectors/html-attributes.json and the Wave 7 HTML cases", () => {
	const cases: { name: string; html: string; expected: string }[] = JSON.parse(
		readFileSync(join(connectors, "html-attributes.json"), "utf8"),
	);

	it("each expected is the rule's output, in which a parser finds no data-flux attribute", () => {
		for (const c of cases) {
			expect(c.expected, c.name).toBe(neutralise(c.html));
			expect(fluxAttributes(c.expected), c.name).toEqual([]);
		}
	});

	it("no API connector output holds a data-flux attribute", () => {
		for (const kind of ["odoo", "akeneo", "webflow", "drupal", "hubspot"]) {
			for (const name of readdirSync(join(connectors, kind))) {
				walk(readRecords(kind, name), (v) => {
					if (typeof v === "string") expect(fluxAttributes(v), `${kind}/${name}`).toEqual([]);
				});
			}
		}
	});
});
