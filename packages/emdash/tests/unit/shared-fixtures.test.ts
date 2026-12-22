import { execFile } from "node:child_process";
import {
	copyFileSync,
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
import type { SourceFormat } from "../../src/sources/reader.js";

const script = fileURLToPath(new URL("../../scripts/shared-fixtures.mjs", import.meta.url));
const fixtures = new URL("../../../../docs/shared/fixtures/", import.meta.url);
const presets = new URL("../../../../docs/shared/presets/", import.meta.url);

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
