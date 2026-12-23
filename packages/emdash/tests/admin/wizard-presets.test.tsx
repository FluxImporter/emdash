import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SAMPLE_MAX } from "../../src/admin/limits.js";
import { useWizard, WizardProvider } from "../../src/admin/wizard/context.js";
import { MapStep } from "../../src/admin/wizard/map/MapStep.js";
import { SourceStep } from "../../src/admin/wizard/source/SourceStep.js";
import type { WizardState } from "../../src/admin/wizard/state.js";
import { templateSchema } from "../../src/engine/template.js";
import { MANIFEST, UPLOAD_ID } from "./fixtures.js";
import { fail, mockRoutes, type RouteHandler, renderAdmin } from "./harness.js";

/** Task 7's own fixtures (preflight F21: never in `fixtures.ts`). */

const PRESETS = {
	presets: [
		{ id: "rss", label: "RSS or Atom feed", description: "Blog posts from a feed." },
		{ id: "google-merchant", label: "Google Merchant feed", description: "Products." },
	],
};

const RSS2_SOURCE = { format: "xml" as const, records: "rss/channel/item" };

/** `sources/sample` of the feed read with the RSS 2.0 variant's block. */
const FEED_SAMPLE = {
	records: [
		{ title: "First post", link: "https://example.com/1" },
		{ title: "Second post", link: "https://example.com/2" },
	],
	paths: ["title", "link"],
};

/** The parts of the wizard's state these tests read, as text. */
function StateView() {
	const { state } = useWizard();
	return (
		<output data-testid="state">
			{JSON.stringify({
				sourceBlock: state.sourceBlock,
				keys: state.columns?.map((c) => c.key) ?? null,
				preset: state.preset,
				rows: state.rows,
			})}
		</output>
	);
}

function readState(): {
	sourceBlock: Record<string, unknown>;
	keys: string[] | null;
	preset: WizardState["preset"];
	rows: Record<string, unknown>;
} {
	return JSON.parse(screen.getByTestId("state").textContent ?? "null");
}

describe("Start from a preset (Wave 1 §2.5)", () => {
	function sourceRoutes(extra: Record<string, RouteHandler>) {
		return mockRoutes({
			"templates/list": () => ({ items: [], hasMore: false }),
			upload: () => ({ uploadId: UPLOAD_ID, bytes: 20 }),
			"sources/sample": () => FEED_SAMPLE,
			...extra,
		});
	}

	async function chooseFeed() {
		const input = screen.getByLabelText<HTMLInputElement>("Choose a file", { selector: "input" });
		fireEvent.change(input, { target: { files: [new File(["<rss/>"], "feed.xml")] } });
		await waitFor(() => expect(readState().keys).toEqual(["title", "link"]));
	}

	function renderSource() {
		return renderAdmin(
			<WizardProvider>
				<SourceStep />
				<StateView />
			</WizardProvider>,
		);
	}

	it("shows Start from a preset only when the extension lists presets", async () => {
		const { calls } = sourceRoutes({});
		renderSource();
		await chooseFeed();
		await waitFor(() => expect(calls.some((c) => c.route === "presets/list")).toBe(true));
		// The free plugin answers 404 NO_PRESETS: no preset group.
		await screen.findByText(/no saved templates/i);
		expect(screen.queryByRole("heading", { name: /Start from a preset/ })).toBeNull();
		expect(screen.queryByRole("combobox", { name: "Preset" })).toBeNull();
	});

	it("applies the chosen preset's matching variant and samples with its source block", async () => {
		const { calls } = sourceRoutes({
			"presets/list": () => PRESETS,
			"presets/apply": () => ({ variant: { id: "rss2", label: "RSS 2.0" }, source: RSS2_SOURCE }),
		});
		const { user } = renderSource();
		await chooseFeed();
		expect(await screen.findByRole("heading", { name: /Start from a preset/ })).toBeInTheDocument();
		const picker = screen.getByRole("combobox", { name: "Preset" });
		await user.click(picker);
		await user.click(await screen.findByRole("option", { name: "RSS or Atom feed" }));
		expect(screen.getByText("Blog posts from a feed.")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Use preset" }));

		await waitFor(() => expect(readState().preset?.id).toBe("rss"));
		expect(calls.find((c) => c.route === "presets/apply")?.body).toEqual({
			presetId: "rss",
			uploadId: UPLOAD_ID,
		});
		expect(calls.filter((c) => c.route === "sources/sample").at(-1)?.body).toEqual({
			uploadId: UPLOAD_ID,
			n: SAMPLE_MAX,
			source: RSS2_SOURCE,
		});
		const state = readState();
		expect(state.sourceBlock).toEqual(RSS2_SOURCE);
		expect(state.preset).toEqual({
			id: "rss",
			label: "RSS or Atom feed",
			variant: { id: "rss2", label: "RSS 2.0" },
			unmatched: [],
		});
		expect(
			screen.getByText("Using the RSS or Atom feed preset (RSS 2.0).", { exact: false }),
		).toHaveAttribute("role", "status");
	});

	it("shows the preset's settings in Source, and a later edit keeps them (review I4)", async () => {
		const { calls } = sourceRoutes({
			"presets/list": () => PRESETS,
			"presets/apply": () => ({ variant: { id: "rss2", label: "RSS 2.0" }, source: RSS2_SOURCE }),
		});
		const { user } = renderSource();
		await chooseFeed();
		expect(screen.getByRole("textbox", { name: "Records path" })).toHaveValue("");
		await user.click(await screen.findByRole("combobox", { name: "Preset" }));
		await user.click(await screen.findByRole("option", { name: "RSS or Atom feed" }));
		await user.click(screen.getByRole("button", { name: "Use preset" }));
		await waitFor(() => expect(readState().preset?.id).toBe("rss"));
		expect(screen.getByRole("textbox", { name: "Records path" })).toHaveValue("rss/channel/item");

		await user.type(screen.getByRole("textbox", { name: "Row filter" }), "title{Enter}");
		await waitFor(() =>
			expect(calls.filter((c) => c.route === "sources/sample").at(-1)?.body).toEqual({
				uploadId: UPLOAD_ID,
				n: SAMPLE_MAX,
				source: { ...RSS2_SOURCE, filter: "title" },
			}),
		);
		expect(readState().sourceBlock).toEqual({ ...RSS2_SOURCE, filter: "title" });
	});

	it("says so when the data matches none of the preset's variants", async () => {
		sourceRoutes({
			"presets/list": () => PRESETS,
			"presets/apply": () =>
				fail(
					"PRESET_NO_MATCH",
					"This feed doesn't look like RSS or Atom feed: none of RSS 2.0, RSS 1.0 (RDF) or Atom 1.0 found records",
					400,
				),
		});
		const { user } = renderSource();
		await chooseFeed();
		await user.click(await screen.findByRole("combobox", { name: "Preset" }));
		await user.click(await screen.findByRole("option", { name: "RSS or Atom feed" }));
		await user.click(screen.getByRole("button", { name: "Use preset" }));
		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent("None of this preset's feed types found records in this data.");
		expect(alert).toHaveTextContent("This feed doesn't look like RSS or Atom feed");
		expect(alert).not.toHaveTextContent("Something went wrong");
		expect(readState().preset).toBeNull();
	});
});

describe("Start from a preset, by source kind (Wave 6 §3.1)", () => {
	/** Each saved source's fetch stages its own upload, as the core does. */
	const fetchedId = (body: unknown) =>
		`01JZ0000000000000000000001${(body as { id: string }).id.slice(-2).repeat(16)}`;
	const GHOST = { id: "ghost", label: "Ghost", description: "Posts from Ghost." };
	const row = (id: string, name: string, extra: Record<string, unknown>) => ({
		id: `01JZ00000000000000000SRC${id}`,
		name,
		createdAt: "2026-11-23T12:00:00.000Z",
		updatedAt: "2026-11-23T12:00:00.000Z",
		...extra,
	});
	const SFTP = row("01", "Nightly feed", { kind: "sftp", config: { host: "sftp.example.com" } });
	const BLOG = row("02", "Blog", { kind: "ghost", config: { url: "https://blog.example.com" } });
	const FEED_URL = "https://example.com/feed.xml";
	const URL_ROW = row("03", "Feed URL", { url: FEED_URL });

	/** `presets/list` as the core answers it: a preset with `sources` only for those kinds. */
	function presetsFor(body: unknown) {
		const kind = (body as { sourceKind?: string }).sourceKind;
		return {
			presets: [...PRESETS.presets, ...(kind === undefined || kind === "ghost" ? [GHOST] : [])],
		};
	}

	function renderSource() {
		return renderAdmin(
			<WizardProvider>
				<SourceStep />
				<StateView />
			</WizardProvider>,
		);
	}

	const presetOptions = async (user: ReturnType<typeof renderSource>["user"]) => {
		await user.click(await screen.findByRole("combobox", { name: "Preset" }));
		const names = (await screen.findAllByRole("option")).map((o) => o.textContent);
		await user.keyboard("{Escape}");
		return names;
	};

	it("asks presets/list with sourceKind upload for an uploaded file", async () => {
		const { calls } = mockRoutes({
			"templates/list": () => ({ items: [], hasMore: false }),
			upload: () => ({ uploadId: UPLOAD_ID, bytes: 20 }),
			"sources/sample": () => FEED_SAMPLE,
			"presets/list": presetsFor,
		});
		const { user } = renderSource();
		const input = screen.getByLabelText<HTMLInputElement>("Choose a file", { selector: "input" });
		fireEvent.change(input, { target: { files: [new File(["<rss/>"], "feed.xml")] } });
		expect(await presetOptions(user)).toEqual(["RSS or Atom feed", "Google Merchant feed"]);
		expect(calls.filter((c) => c.route === "presets/list").map((c) => c.body)).toEqual([
			{ sourceKind: "upload" },
		]);
	});

	it("asks presets/list with sourceKind upload for pasted text, and url from the URL tab", async () => {
		const { calls } = mockRoutes({
			"templates/list": () => ({ items: [], hasMore: false }),
			"sources/paste": () => ({ uploadId: UPLOAD_ID, bytes: 20 }),
			"credentials/list": () => [],
			"sources/create": () => URL_ROW,
			"sources/fetch": (body) => ({
				changed: true,
				uploadId: fetchedId(body),
				bytes: 10,
				sha256: "x",
			}),
			"sources/sample": () => FEED_SAMPLE,
			"presets/list": presetsFor,
		});
		const { user } = renderSource();
		await user.click(screen.getByRole("tab", { name: "Paste" }));
		fireEvent.change(screen.getByRole("textbox", { name: "Text" }), {
			target: { value: "<rss/>" },
		});
		await user.click(screen.getByRole("button", { name: "Use this text" }));
		expect(await presetOptions(user)).toEqual(["RSS or Atom feed", "Google Merchant feed"]);

		await user.click(screen.getByRole("tab", { name: "From a URL" }));
		await user.type(screen.getByRole("textbox", { name: "Address" }), FEED_URL);
		await user.click(screen.getByRole("button", { name: "Fetch" }));
		await waitFor(() =>
			expect(calls.filter((c) => c.route === "presets/list").map((c) => c.body)).toEqual([
				{ sourceKind: "upload" },
				{ sourceKind: "url" },
			]),
		);
	});

	it("the preset group lists the RSS preset for an SFTP source, and the Ghost preset only for a ghost source", async () => {
		const { calls } = mockRoutes({
			"templates/list": () => ({ items: [], hasMore: false }),
			"sources/list": () => ({ items: [SFTP, BLOG, URL_ROW], hasMore: false }),
			"sources/kinds": () => ({
				kinds: [
					{ kind: "sftp", label: "SFTP", form: { label: "SFTP", fields: [] } },
					{ kind: "ghost", label: "Ghost", form: { label: "Ghost", format: "jsonl", fields: [] } },
				],
			}),
			"sources/fetch": (body) => ({
				changed: true,
				uploadId: fetchedId(body),
				bytes: 10,
				sha256: "x",
			}),
			"sources/sample": () => FEED_SAMPLE,
			"presets/list": presetsFor,
		});
		const { user } = renderSource();
		await user.click(screen.getByRole("tab", { name: "Saved source" }));

		await user.click(await screen.findByRole("button", { name: "Use Nightly feed" }));
		expect(await presetOptions(user)).toEqual(["RSS or Atom feed", "Google Merchant feed"]);

		await user.click(screen.getByRole("button", { name: "Use Blog" }));
		await waitFor(() =>
			expect(calls.filter((c) => c.route === "presets/list").at(-1)?.body).toEqual({
				sourceKind: "ghost",
			}),
		);
		await waitFor(async () =>
			expect(await presetOptions(user)).toEqual([
				"RSS or Atom feed",
				"Google Merchant feed",
				"Ghost",
			]),
		);

		await user.click(screen.getByRole("button", { name: "Use Feed URL" }));
		await waitFor(() =>
			expect(calls.filter((c) => c.route === "presets/list").at(-1)?.body).toEqual({
				sourceKind: "url",
			}),
		);
		expect(calls.filter((c) => c.route === "presets/list").map((c) => c.body)).toEqual([
			{ sourceKind: "sftp" },
			{ sourceKind: "ghost" },
			{ sourceKind: "url" },
		]);
	});
});

describe("Start from a preset, refused", () => {
	/** Chooses the feed and the rss preset and clicks Use preset; returns the alert. */
	async function refusedWith(answer: () => unknown) {
		mockRoutes({
			"templates/list": () => ({ items: [], hasMore: false }),
			upload: () => ({ uploadId: UPLOAD_ID, bytes: 20 }),
			"sources/sample": () => FEED_SAMPLE,
			"presets/list": () => PRESETS,
			"presets/apply": answer,
		});
		const { user } = renderAdmin(
			<WizardProvider>
				<SourceStep />
				<StateView />
			</WizardProvider>,
		);
		const input = screen.getByLabelText<HTMLInputElement>("Choose a file", { selector: "input" });
		fireEvent.change(input, { target: { files: [new File(["<rss/>"], "feed.xml")] } });
		await user.click(await screen.findByRole("combobox", { name: "Preset" }));
		await user.click(await screen.findByRole("option", { name: "RSS or Atom feed" }));
		await user.click(screen.getByRole("button", { name: "Use preset" }));
		return screen.findByRole("alert");
	}

	// The gate's real refusals, with the status it gives each (§2.6).
	it.each([
		["NOT_ACTIVATED", 409, "Activate your licence to use presets"],
		["LICENCE_REQUIRED", 400, "Enter a licence key to use presets"],
		["LICENCE_REVOKED", 403, "This licence was revoked"],
		["LICENCE_UNREACHABLE", 503, "The licence server could not be reached"],
	])(
		"shows the extension's %s (%i) as locked, with its own message",
		async (code, status, message) => {
			const alert = await refusedWith(() =>
				fail(code, message, status, { refusedBy: "extension" }),
			);
			expect(alert).toHaveTextContent("This preset is not available on this site.");
			expect(alert).toHaveTextContent(message);
			expect(readState().preset).toBeNull();
		},
	);

	it("shows the core's own errors as usual, not as locked", async () => {
		const alert = await refusedWith(() => fail("UPLOAD_NOT_FOUND", "Upload not found", 404));
		expect(alert).toHaveTextContent("The uploaded file is no longer available. Upload it again.");
		expect(alert).not.toHaveTextContent("This preset is not available on this site.");
	});
});

describe("Map with a preset chosen", () => {
	const fieldRow = (slug: string, label: string, type: string, sortOrder: number) => ({
		slug,
		label,
		type,
		required: slug === "title",
		sortOrder,
		translatable: true,
	});

	const TEMPLATE = templateSchema.parse({
		version: 1,
		source: RSS2_SOURCE,
		collection: "posts",
		locale: "en",
		key: { expr: "($g := guid; $g ? $g : link)" },
		fields: { title: { from: "title", type: "text" } },
		rules: { mode: "upsert" },
	});

	const DRAFT: Partial<WizardState> = {
		step: "map",
		source: { kind: "upload", uploadId: UPLOAD_ID, label: "feed.xml" },
		sourceBlock: RSS2_SOURCE,
		columns: [
			{ key: "title", values: ["First post"] },
			{ key: "link", values: ["https://example.com/1"] },
		],
		target: { collection: "posts", locale: "en", translationLocale: null },
		dirty: true,
		preset: {
			id: "rss",
			label: "RSS or Atom feed",
			variant: { id: "rss2", label: "RSS 2.0" },
			unmatched: [],
		},
	};

	it("loads the preset's template on entering Map and lists unmatched roles", async () => {
		const { calls } = mockRoutes({
			"GET manifest": () => MANIFEST,
			"GET collection:posts": () => ({
				item: { slug: "posts", label: "Posts", fields: [fieldRow("title", "Title", "string", 0)] },
			}),
			"presets/apply": () => ({
				variant: { id: "rss2", label: "RSS 2.0" },
				source: RSS2_SOURCE,
				template: TEMPLATE,
				unmatched: ["link", "author"],
				roles: {
					link: { label: "Link", mapping: { from: "link", type: "url" } },
					author: {
						label: "Author",
						mapping: { expr: "($c := `dc:creator`[0]; $c ? $c : author[0])", type: "text" },
					},
				},
			}),
		});
		renderAdmin(
			<WizardProvider initial={DRAFT}>
				<MapStep />
				<StateView />
			</WizardProvider>,
		);
		await waitFor(() => expect(readState().rows).toHaveProperty("field:title"));
		expect(calls.find((c) => c.route === "presets/apply")?.body).toEqual({
			presetId: "rss",
			uploadId: UPLOAD_ID,
			collection: "posts",
			locale: "en",
		});
		// `templates/suggest` is not asked: the preset's template is the starting point.
		expect(calls.some((c) => c.route === "templates/suggest")).toBe(false);
		expect(readState().rows).toMatchObject({
			key: { expr: "($g := guid; $g ? $g : link)" },
			"field:title": { from: "title", type: "text" },
		});

		const roles = await screen.findByRole("region", {
			name: "Not mapped from the RSS or Atom feed preset",
		});
		expect(within(roles).getByText("Link")).toBeInTheDocument();
		expect(within(roles).getByText("link")).toBeInTheDocument();
		expect(within(roles).getByText("Author")).toBeInTheDocument();
		expect(
			within(roles).getByText("($c := `dc:creator`[0]; $c ? $c : author[0])"),
		).toBeInTheDocument();
		expect(readState().preset?.unmatched.map((r) => r.role)).toEqual(["link", "author"]);
	});

	it("proposes the source's suggest.translationOf with the preset's template (Wave 6 §3.2)", async () => {
		mockRoutes({
			"GET manifest": () => MANIFEST,
			"GET collection:posts": () => ({
				item: { slug: "posts", label: "Posts", fields: [fieldRow("title", "Title", "string", 0)] },
			}),
			"presets/apply": () => ({
				variant: { id: "rss2", label: "RSS 2.0" },
				source: RSS2_SOURCE,
				template: { ...TEMPLATE, locale: "fr" },
				unmatched: [],
				roles: {},
			}),
		});
		renderAdmin(
			<WizardProvider
				initial={{
					...DRAFT,
					source: {
						kind: "saved",
						uploadId: UPLOAD_ID,
						label: "CMS",
						suggest: { key: "_id", translationOf: "link" },
					},
					target: { collection: "posts", locale: "fr", translationLocale: "en" },
				}}
			>
				<MapStep />
				<StateView />
			</WizardProvider>,
		);
		await waitFor(() => expect(readState().rows).toHaveProperty("field:title"));
		expect(readState().rows.translationOf).toEqual({ from: "link" });
	});

	it("proposes no translationOf with the preset's template without a translation locale", async () => {
		mockRoutes({
			"GET manifest": () => MANIFEST,
			"GET collection:posts": () => ({
				item: { slug: "posts", label: "Posts", fields: [fieldRow("title", "Title", "string", 0)] },
			}),
			"presets/apply": () => ({
				variant: { id: "rss2", label: "RSS 2.0" },
				source: RSS2_SOURCE,
				template: TEMPLATE,
				unmatched: [],
				roles: {},
			}),
		});
		renderAdmin(
			<WizardProvider
				initial={{
					...DRAFT,
					source: {
						kind: "saved",
						uploadId: UPLOAD_ID,
						label: "CMS",
						suggest: { key: "_id", translationOf: "link" },
					},
				}}
			>
				<MapStep />
				<StateView />
			</WizardProvider>,
		);
		await waitFor(() => expect(readState().rows).toHaveProperty("field:title"));
		expect(readState().rows).not.toHaveProperty("translationOf");
	});
});
