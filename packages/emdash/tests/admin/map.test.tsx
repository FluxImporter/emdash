import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { act, type Dispatch, StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { SampleColumn } from "../../src/admin/types.js";
import { useWizard, WizardProvider } from "../../src/admin/wizard/context.js";
import { MapStep } from "../../src/admin/wizard/map/MapStep.js";
import {
	initialState,
	type RowMeta,
	toTemplate,
	type WizardAction,
	type WizardState,
} from "../../src/admin/wizard/state.js";
import type { Template } from "../../src/engine/template.js";
import type { SuggestReply } from "../../src/plugin/suggest.js";
import { MANIFEST, UPLOAD_ID } from "./fixtures.js";
import { fail, mockRoutes, type RouteHandler, renderAdmin, withRects } from "./harness.js";

/** Task 14's own fixtures (preflight F21: never in `fixtures.ts`). */

const COLUMNS: SampleColumn[] = [
	{ key: "SKU", values: ["SKU-001", "SKU-002"] },
	{ key: "Name", values: ["Blue mug", "Red cup"] },
	{ key: "Price", values: ["12,50", "8,00"] },
	{ key: "Released", values: ["07/03/2024", "31/12/2023"] },
	{ key: "Body", values: ["<p>Hi</p>", "<p>Bye</p>"] },
];

/** A schema API field row (`GET /_emdash/api/schema/collections/posts?includeFields=true`). */
const fieldRow = (
	slug: string,
	label: string,
	type: string,
	sortOrder: number,
	extra: Record<string, unknown> = {},
) => ({ slug, label, type, required: false, sortOrder, translatable: true, ...extra });

const FIELD_ROWS = [
	fieldRow("title", "Title", "string", 0, { required: true }),
	fieldRow("price", "Price", "number", 1),
	fieldRow("released", "Released", "datetime", 2),
	fieldRow("body", "Body", "portableText", 3),
];

const collection = (fields: unknown[]) => ({ item: { slug: "posts", label: "Posts", fields } });

type Suggestion = SuggestReply["key"];
type FieldSuggestion = SuggestReply["fields"][number];

const suggestion = (
	from: string | null,
	confidence: number,
	origin: Suggestion["origin"],
): Suggestion => ({ from, confidence, origin, rationale: `${origin} picked ${from}` });

const fieldSuggestion = (
	field: string,
	fieldType: string,
	mapping: FieldSuggestion["mapping"],
	s: Suggestion,
): FieldSuggestion => ({
	...s,
	field,
	fieldType,
	required: field === "title",
	...(mapping === undefined ? {} : { mapping }),
});

/** `templates/suggest`'s reply: the AI filled the title, name matching the rest. */
function reply(over: Partial<SuggestReply> = {}): SuggestReply {
	return {
		method: "ai",
		ai: { available: true, provider: "anthropic", model: "claude-test" },
		template: null,
		key: suggestion("SKU", 0.9, "fallback"),
		slug: suggestion("Name", 0.6, "fallback"),
		fields: [
			fieldSuggestion("title", "string", "text", suggestion("Name", 0.92, "ai")),
			fieldSuggestion("price", "number", "number", suggestion("Price", 0.6, "fallback")),
			fieldSuggestion("released", "datetime", "date", suggestion("Released", 0.3, "fallback")),
			fieldSuggestion("body", "portableText", undefined, suggestion(null, 0, "fallback")),
		],
		unmapped: { fields: ["body"], keys: ["Body"] },
		check: { problems: [], warnings: [] },
		warnings: [],
		sent: null,
		...over,
	};
}

const USER: RowMeta = { origin: "user", check: false };

/** Map's entry state: a CSV upload targeted at posts/en, nothing mapped yet. */
const DRAFT: Partial<WizardState> = {
	step: "map",
	source: { kind: "upload", uploadId: UPLOAD_ID, label: "products.csv" },
	sourceBlock: { format: "csv" },
	columns: COLUMNS,
	target: { collection: "posts", locale: "en", translationLocale: null },
	dirty: true,
};

/** The key and the title mapped by hand: no suggestion is asked for on entry. */
const MAPPED: Partial<WizardState> = {
	...DRAFT,
	rows: { key: { from: "SKU" }, "field:title": { from: "Name", type: "text" } },
	meta: { key: USER, "field:title": USER },
};

/** What the test reads of the wizard, and how it acts on it outside the step. */
const probe: { state: WizardState; dispatch: Dispatch<WizardAction> } = {
	state: initialState,
	dispatch: () => undefined,
};

function Shell() {
	const { state, dispatch } = useWizard();
	probe.state = state;
	probe.dispatch = dispatch;
	return state.step === "map" ? <MapStep /> : <p>{`step: ${state.step}`}</p>;
}

function routes(over: Record<string, RouteHandler> = {}) {
	return mockRoutes({
		"GET manifest": () => MANIFEST,
		"GET collection:posts": () => collection(FIELD_ROWS),
		"templates/suggest": () => reply(),
		...over,
	});
}

function renderMap(initial: Partial<WizardState> = MAPPED, opts: { strict?: boolean } = {}) {
	const ui = (
		<WizardProvider initial={initial}>
			<Shell />
		</WizardProvider>
	);
	return renderAdmin(opts.strict === true ? <StrictMode>{ui}</StrictMode> : ui);
}

/** Drops `key` on the row `target` with the keyboard sensor, at made-up rects. */
async function dropOn(user: UserEvent, key: string, target: string) {
	const restore = withRects({
		[`key:${key}`]: new DOMRect(0, 0, 100, 20),
		"drag-overlay": new DOMRect(0, 0, 100, 20),
		[target]: new DOMRect(0, 50, 100, 20),
	});
	try {
		await dragDown(user, key, 2);
	} finally {
		restore();
	}
}

/** A promise and the function that settles it. */
function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

/** `schema/apply`'s reply: `changes` planned, or applied unless a dry run. */
function applyReply(body: unknown, changes: { field: string; action: string; type: string }[]) {
	const { dryRun } = body as { dryRun: boolean };
	const applied = dryRun ? [] : changes.filter((c) => c.action === "create").map((c) => c.field);
	return { collection: "posts", dryRun, changes, applied, error: null };
}

/** A row of the fields pane, by its row ID. */
const row = (id: string) => screen.getByTestId(id);
/** A row's select button, by its row ID and label. */
const select = (id: string, label: string) =>
	within(row(id)).getByRole("button", { name: new RegExp(`^${label}`) });
const keysPane = () => screen.getByRole("region", { name: /^Source keys/ });
const details = () => screen.getByRole("complementary", { name: "Details" });
const fieldsPane = () => screen.getByRole("region", { name: /fields$/ });
const next = () => screen.getByRole("button", { name: "Next: Options" });

/** Waits until the fields pane lists the collection's fields. */
const fieldsLoaded = () => screen.findByTestId("field:title");

/** Drags `key` down by `presses` × 25 px with @dnd-kit's keyboard sensor (Fact V9). */
async function dragDown(user: UserEvent, key: string, presses: number) {
	within(keysPane())
		.getByRole("button", { name: new RegExp(`^${key}`) })
		.focus();
	await user.keyboard(` ${"{ArrowDown}".repeat(presses)} `);
}

describe("MapStep", () => {
	it("asks for suggestions on entry with collection, locale, uploadId and source, and no ai flag", async () => {
		const { calls } = routes();
		renderMap(DRAFT);
		await waitFor(() => expect(probe.state.suggestion.status).toBe("done"));
		const asked = calls.filter((c) => c.route === "templates/suggest");
		expect(asked.map((c) => c.body)).toEqual([
			{ collection: "posts", locale: "en", uploadId: UPLOAD_ID, source: { format: "csv" } },
		]);
		expect(probe.state.rows.key).toEqual({ from: "SKU" });
	});

	it("sends the saved source's provider hints with the ask (connectors.md §2.8)", async () => {
		const { calls } = routes();
		const suggest = { key: "_id", referenceMatch: "key" } as const;
		renderMap({
			...DRAFT,
			source: { kind: "saved", uploadId: UPLOAD_ID, label: "Airtable", suggest },
		});
		await waitFor(() => expect(probe.state.suggestion.status).toBe("done"));
		expect(calls.filter((c) => c.route === "templates/suggest").map((c) => c.body)).toEqual([
			{
				collection: "posts",
				locale: "en",
				uploadId: UPLOAD_ID,
				source: { format: "csv" },
				hints: suggest,
			},
		]);
	});

	it("maps a dropped dotted JSON key with expr, and a CSV header with backticks with from", async () => {
		routes();
		const columns: SampleColumn[] = [
			...COLUMNS,
			{ key: "`No. of units`", values: [3], expr: true },
			{ key: "`Unit.price`", values: ["2"] },
		];
		const { user } = renderMap({ ...MAPPED, columns });
		await fieldsLoaded();
		await dropOn(user, "`No. of units`", "field:price");
		expect(probe.state.rows["field:price"]).toEqual({ type: "number", expr: "`No. of units`" });
		// The keys pane counts it as used.
		expect(
			within(keysPane()).getByRole("button", { name: /^`No\. of units`/ }),
		).toHaveAccessibleName(/Price/);
		await dropOn(user, "`Unit.price`", "key");
		expect(probe.state.rows.key).toEqual({ from: "`Unit.price`" });
	});

	it("shows a reloaded quoted-key mapping as its source key in both panes (review Minors 1, 7)", async () => {
		routes();
		const columns: SampleColumn[] = [
			...COLUMNS,
			{ key: "`No. of units`", values: [3], expr: true },
		];
		const { user } = renderMap({
			...MAPPED,
			sourceBlock: { format: "jsonl" },
			columns,
			rows: { ...MAPPED.rows, "field:price": { type: "number", expr: "`No. of units`" } },
			meta: { ...MAPPED.meta, "field:price": USER },
		});
		await fieldsLoaded();
		expect(row("field:price")).toHaveTextContent("`No. of units`");
		expect(within(row("field:price")).queryByText("Expression")).toBeNull();
		await user.click(select("field:price", "Price"));
		expect(within(details()).getByRole("combobox", { name: "Source key" })).toHaveValue(
			"`No. of units`",
		);
	});

	it("asks once on entry under StrictMode's double effects", async () => {
		const { calls } = routes();
		renderMap(DRAFT, { strict: true });
		await waitFor(() => expect(probe.state.suggestion.status).toBe("done"));
		expect(calls.filter((c) => c.route === "templates/suggest")).toHaveLength(1);
	});

	it("drops a late answer once the collection has changed, and asks for the new one", async () => {
		const first = deferred<SuggestReply>();
		const answers = [first.promise, Promise.resolve(reply({ fields: [] }))];
		const { calls } = routes({
			"templates/suggest": () => answers.shift(),
			"GET collection:pages": () => collection([fieldRow("title", "Title", "string", 0)]),
		});
		renderMap(DRAFT);
		await waitFor(() => expect(probe.state.suggestion.status).toBe("loading"));
		act(() => {
			probe.dispatch({
				type: "targetChosen",
				collection: "pages",
				locale: "en",
				translationLocale: null,
			});
		});
		await waitFor(() =>
			expect(calls.filter((c) => c.route === "templates/suggest")).toHaveLength(2),
		);
		await waitFor(() => expect(probe.state.suggestion.status).toBe("done"));
		await act(async () => {
			first.resolve(reply());
			await first.promise;
		});
		// The posts answer fills nothing on pages.
		expect(probe.state.rows["field:price"]).toBeUndefined();
		expect(probe.state.suggestion.reply?.fields).toEqual([]);
		expect(
			calls
				.filter((c) => c.route === "templates/suggest")
				.map((c) => (c.body as { collection: string }).collection),
		).toEqual(["posts", "pages"]);
	});

	it("replaces the key of a mapped row and keeps its settings; Key, Slug and translationOf take the key alone", async () => {
		routes();
		const { user } = renderMap({
			...MAPPED,
			target: { collection: "posts", locale: "fr", translationLocale: "en" },
			rows: {
				key: { from: "SKU" },
				"field:title": { from: "Name", type: "text" },
				"field:price": { from: "Price", type: "number", decimal: "," },
			},
		});
		await fieldsLoaded();
		await dropOn(user, "Name", "field:price");
		expect(probe.state.rows["field:price"]).toEqual({ type: "number", decimal: ",", from: "Name" });
		await dropOn(user, "Name", "key");
		expect(probe.state.rows.key).toEqual({ from: "Name" });
		await dropOn(user, "Body", "slug");
		expect(probe.state.rows.slug).toEqual({ from: "Body" });
		await dropOn(user, "SKU", "translationOf");
		expect(probe.state.rows.translationOf).toEqual({ from: "SKU" });
	});

	it("announces a pick-up, a field it is over, and a cancel", async () => {
		routes();
		const { user } = renderMap(MAPPED);
		await fieldsLoaded();
		const restore = withRects({
			"key:Price": new DOMRect(0, 0, 100, 20),
			"drag-overlay": new DOMRect(0, 0, 100, 20),
			"field:price": new DOMRect(0, 50, 100, 20),
		});
		try {
			within(keysPane())
				.getByRole("button", { name: /^Price/ })
				.focus();
			await user.keyboard(" ");
			expect(await screen.findByText("Picked up the key Price.")).toBeInTheDocument();
			await user.keyboard("{ArrowDown}{ArrowDown}");
			expect(await screen.findByText("The key Price is over Price.")).toBeInTheDocument();
			await user.keyboard("{Escape}");
			expect(
				await screen.findByText("Moving the key Price was cancelled; nothing changed."),
			).toBeInTheDocument();
		} finally {
			restore();
		}
		expect(probe.state.rows["field:price"]).toBeUndefined();
		expect(screen.queryByTestId("drag-overlay")).toBeNull();
	});

	it("waits for the fields, then for the suggestions, before Next", async () => {
		const fieldsRead = deferred<unknown>();
		const suggested = deferred<SuggestReply>();
		routes({
			"GET collection:posts": () => fieldsRead.promise,
			"templates/suggest": () => suggested.promise,
		});
		renderMap(DRAFT);
		await waitFor(() => expect(next()).toHaveAccessibleDescription("Wait for the fields to load"));
		expect(next()).toBeDisabled();
		await act(async () => {
			fieldsRead.resolve(collection(FIELD_ROWS));
			await fieldsRead.promise;
		});
		await fieldsLoaded();
		expect(next()).toHaveAccessibleDescription("Wait for the suggestions to finish");
		expect(next()).toBeDisabled();
		expect(screen.getByRole("button", { name: "Ask again" })).toBeDisabled();
		await act(async () => {
			suggested.resolve(reply());
			await suggested.promise;
		});
		await waitFor(() => expect(next()).toBeEnabled());
	});

	it("disables Next while Ask again is loading, even with nothing blocking", async () => {
		const suggested = deferred<SuggestReply>();
		routes({ "templates/suggest": () => suggested.promise });
		const { user } = renderMap(MAPPED);
		await fieldsLoaded();
		expect(next()).toBeEnabled();
		await user.click(screen.getByRole("button", { name: "Ask again" }));
		await user.click(await screen.findByRole("button", { name: "Keep my choices" }));
		await waitFor(() => expect(next()).toBeDisabled());
		expect(next()).toHaveAccessibleDescription("Wait for the suggestions to finish");
		await act(async () => {
			suggested.resolve(reply());
			await suggested.promise;
		});
		await waitFor(() => expect(next()).toBeEnabled());
	});

	it("shows a fields read error with Try again", async () => {
		let failing = true;
		routes({
			"GET collection:posts": () =>
				// A 4xx: the fields query retries only offline errors, 429s and 5xxs.
				failing ? fail("NOT_FOUND", "Collection not found", 404) : collection(FIELD_ROWS),
		});
		const { user } = renderMap(MAPPED);
		const banner = await screen.findByRole("alert");
		expect(banner).toHaveTextContent("This item no longer exists.");
		expect(next()).toBeDisabled();
		expect(next()).not.toHaveAccessibleDescription("Wait for the fields to load");
		failing = false;
		await user.click(within(banner).getByRole("button", { name: "Try again" }));
		await fieldsLoaded();
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("does not ask on entry when the suggestion is not idle", async () => {
		const { calls } = routes();
		renderMap({
			...DRAFT,
			suggestion: { status: "error", error: new Error("earlier"), dismissed: false },
		});
		await fieldsLoaded();
		expect(calls.filter((c) => c.route === "templates/suggest")).toEqual([]);
	});

	it("lists a key a row reads that the sample lacks, without a value", async () => {
		routes();
		renderMap({
			...MAPPED,
			rows: { ...MAPPED.rows, "field:price": { from: "Cost", type: "number" } },
		});
		await fieldsLoaded();
		const cost = within(keysPane()).getByRole("button", { name: /^Cost/ });
		expect(cost).toHaveTextContent("not in the sample");
		expect(within(cost).getByText("Cost")).toHaveClass("text-kumo-subtle");
		expect(within(keysPane()).getByRole("heading")).toHaveTextContent("Source keys · 6");
	});

	it("shows name matching for an AI reply that names no provider", async () => {
		routes({ "templates/suggest": () => reply({ ai: { available: true } }) });
		renderMap(DRAFT);
		expect(await screen.findByText("Suggestions by name matching")).toBeVisible();
		expect(screen.queryByText(/^Suggestions by AI/)).toBeNull();
	});

	it("does not ask on entry when rows are already mapped", async () => {
		const { calls } = routes();
		renderMap(MAPPED);
		await fieldsLoaded();
		expect(calls.filter((c) => c.route === "templates/suggest")).toEqual([]);
		expect(probe.state.suggestion.status).toBe("idle");
	});

	it("fills rows with badges: 'AI · high', 'Name · medium', and a sentence for each check", async () => {
		routes();
		renderMap(DRAFT);
		await within(await fieldsLoaded()).findByText("AI · high");
		expect(within(row("field:title")).getByText("Name")).toBeVisible();
		expect(within(row("key")).getByText("SKU")).toBeVisible();
		expect(within(row("key")).getByText("Name · high")).toBeVisible();
		expect(within(row("slug")).getByText("Name · medium")).toBeVisible();
		expect(within(row("field:price")).getByText("Name · medium")).toBeVisible();
		expect(within(row("field:released")).getByText("Name · low")).toBeVisible();
		// Low confidence: the badge says so in words, and in orange.
		expect(within(row("field:released")).getByText("Name · low")).toHaveClass(
			"bg-kumo-badge-orange",
		);
		expect(within(row("field:title")).getByText("AI · high")).not.toHaveClass(
			"bg-kumo-badge-orange",
		);
		// A check says what to check (Copy: "Check: …"), beside a warning icon.
		expect(
			within(row("field:released")).getByText("Check: the suggestion was not sure."),
		).toBeVisible();
		expect(within(row("field:title")).queryByText(/^Check:/)).toBeNull();
		// Required is a badge, not a red asterisk alone.
		expect(within(row("key")).getByText("required")).toBeVisible();
		expect(within(row("field:body")).queryByText("required")).toBeNull();
		// The body was left for the user.
		expect(within(row("field:body")).getByText("No key")).toBeVisible();
	});

	it("shows the method and counts in the status line, and warnings as sentences", async () => {
		const replies = [
			reply({
				warnings: [
					{ code: "keys_not_matched", count: 12 },
					{ code: "date_format_ambiguous", fields: ["released"] },
				],
			}),
			reply({ method: "fallback", ai: { available: false, provider: "anthropic" } }),
			reply({ method: "fallback", ai: { available: false } }),
		];
		const { calls } = routes({ "templates/suggest": () => replies.shift() });
		const { user } = renderMap(DRAFT);
		// Key, slug, title and price are filled; the released date is to check.
		expect(await screen.findByText("Suggestions by AI (Anthropic)")).toBeVisible();
		expect(screen.getByText("1 to check")).toBeVisible();
		expect(screen.getByText("About these suggestions")).toBeVisible();
		expect(
			screen.getByText("12 source keys past the first 1,000 were not considered."),
		).toBeVisible();
		expect(
			screen.getByText("The date format is unclear for these fields; check it: released."),
		).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Dismiss" }));
		expect(screen.queryByText("About these suggestions")).toBeNull();
		expect(probe.state.suggestion.dismissed).toBe(true);

		// Every row is the suggestion's, so Ask again asks at once.
		await user.click(screen.getByRole("button", { name: "Ask again" }));
		expect(await screen.findByText("Suggestions by name matching · AI unavailable")).toBeVisible();
		// A provider of "none" is not unavailable: nothing was expected.
		await user.click(screen.getByRole("button", { name: "Ask again" }));
		await waitFor(() =>
			expect(calls.filter((c) => c.route === "templates/suggest")).toHaveLength(3),
		);
		expect(await screen.findByText("Suggestions by name matching")).toBeVisible();
		expect(screen.queryByText(/AI unavailable/)).toBeNull();
	});

	it("shows a failed suggestion as its sentence, and the rows stay mappable", async () => {
		routes({
			"templates/suggest": () =>
				fail("NO_SOURCE_KEYS", "The sample has no column or path to map", 400),
		});
		renderMap(DRAFT);
		expect(
			await screen.findByText(
				"No columns or fields were found in the data. Check the records path.",
			),
		).toBeVisible();
		expect(screen.queryByText("The sample has no column or path to map")).toBeNull();
		await fieldsLoaded();
		expect(select("field:title", "Title")).toBeEnabled();
	});

	it("maps by dragging a key onto a field with the keyboard sensor", async () => {
		routes();
		const { user } = renderMap({ ...DRAFT, rows: { key: { from: "SKU" } }, meta: { key: USER } });
		await fieldsLoaded();
		const restore = withRects({
			// @dnd-kit measures the `DragOverlay` by its content.
			"drag-overlay": new DOMRect(0, 0, 100, 20),
			"key:Name": new DOMRect(0, 0, 100, 20),
			"field:title": new DOMRect(0, 50, 100, 20),
		});
		try {
			within(keysPane()).getByRole("button", { name: /^Name/ }).focus();
			await user.keyboard(" ");
			// The key moves in an overlay above the panes; its row stays in the scrolling list.
			expect(screen.getByTestId("drag-overlay")).toHaveTextContent("Name");
			// The instructions lead with the picker, the path that needs no drag.
			const key = within(keysPane()).getByRole("button", { name: /^Name/ });
			expect(key).toHaveAccessibleDescription(
				/^To map a key, select a field, then choose its key in the details panel\./,
			);
			expect(within(keysPane()).getByRole("list")).toHaveClass("max-h-96", "overflow-y-auto");
			await user.keyboard("{ArrowDown}{ArrowDown} ");
			expect(screen.queryByTestId("drag-overlay")).toBeNull();
			expect(within(row("field:title")).getByText("Name")).toBeVisible();
			expect(probe.state.rows["field:title"]).toEqual({ type: "text", from: "Name" });
			expect(probe.state.meta["field:title"]).toEqual(USER);
			// Screen readers hear each step.
			expect(await screen.findByText("The key Name was dropped on Title.")).toBeInTheDocument();
		} finally {
			restore();
		}
	});

	it("maps by picking a key in the detail panel without dragging", async () => {
		routes();
		const { user } = renderMap({ ...DRAFT, rows: { key: { from: "SKU" } }, meta: { key: USER } });
		await fieldsLoaded();
		expect(
			within(details()).getByText("Select a field to choose its key and settings."),
		).toBeVisible();
		await user.click(select("field:price", "Price"));
		expect(select("field:price", "Price")).toHaveAttribute("aria-pressed", "true");
		await user.click(within(details()).getByRole("combobox", { name: "Source key" }));
		await user.click(await screen.findByRole("option", { name: "Price" }));
		expect(probe.state.rows["field:price"]).toEqual({ type: "number", from: "Price" });

		// The chip's remove button clears the row.
		await user.click(screen.getByRole("button", { name: "Remove Price from Price" }));
		expect(probe.state.rows["field:price"]).toBeUndefined();
		expect(within(row("field:price")).getByText("No key")).toBeVisible();
	});

	it("puts the panes side by side only where they fit, and keeps field labels and key names whole", async () => {
		routes();
		renderMap(MAPPED);
		await fieldsLoaded();
		// Wide: three panes in a row, the fields pane taking the room the others leave (Task 16
		// polish: three equal panes crushed the field labels to one letter).
		const panes = keysPane().parentElement?.parentElement as HTMLElement;
		expect(panes).toHaveClass("flex", "items-start");
		expect(panes).not.toHaveClass("flex-wrap", "flex-col");
		expect(keysPane().parentElement).toHaveClass("w-56", "shrink-0");
		expect(fieldsPane().parentElement).toHaveClass("min-w-0", "flex-1");
		expect(details()).toHaveClass("w-72", "shrink-0");
		// The label never shrinks below its text (up to 12rem): the chip and badges wrap instead.
		const label = within(row("field:title")).getByText("Title");
		expect(label).toHaveClass("max-w-48", "shrink-0", "truncate");
		expect(label.closest("button")).toHaveClass("shrink-0", "grow");
		// A key's name goes first; its sample value takes what is left.
		expect(within(keysPane()).getByText("Name")).toHaveClass("max-w-full", "shrink-0", "truncate");
	});

	it("opens with a summary of the draft and Next: Options at the top (StepMap.dc.html)", async () => {
		routes();
		renderMap(MAPPED);
		await fieldsLoaded();
		expect(screen.getByRole("heading", { level: 2, name: "Map" })).toBeVisible();
		expect(screen.getByText("products.csv · 5 keys → posts · en")).toBeVisible();
		expect(next()).toBeEnabled();
		// The summary bar: fields mapped, and the required ones done.
		expect(screen.getByText(/^2 of \d+ fields mapped\.$/)).toBeVisible();
		expect(screen.getByText("All 2 required fields are done.")).toBeVisible();
		expect(screen.queryByText(/to check$/)).toBeNull();
	});

	it("says what a check is about from what the values look like, and Keep it ends the check", async () => {
		const unsure = { origin: "ai", confidence: 0.3, rationale: "r", check: true } as const;
		routes();
		const { user } = renderMap({
			...DRAFT,
			columns: [...COLUMNS, { key: "Count", values: ["0.5", "1.5"] }],
			rows: {
				key: { from: "SKU" },
				"field:title": { from: "Count", type: "text" },
				"field:released": { from: "Released", type: "date" },
			},
			meta: { key: USER, "field:title": unsure, "field:released": { ...unsure, origin: "name" } },
		});
		await fieldsLoaded();
		// Numbers into a text mapping (Copy: "Check: a number into a text field. AI was not sure.").
		expect(
			within(row("field:title")).getByText("Check: a number into a string field. AI was not sure."),
		).toBeVisible();
		// Dates into a date mapping are what it reads: the check says why only.
		expect(
			within(row("field:released")).getByText("Check: the suggestion was not sure."),
		).toBeVisible();
		expect(screen.getByText("2 to check")).toBeVisible();

		await user.click(select("field:title", "Title"));
		expect(
			within(details()).getByText(
				"AI suggested Count with low confidence. Values look like 0.5, 1.5.",
			),
		).toBeVisible();
		await user.click(within(details()).getByRole("button", { name: "Keep it" }));
		expect(probe.state.meta["field:title"]).toEqual({ ...unsure, check: false });
		expect(probe.state.rows["field:title"]).toEqual({ from: "Count", type: "text" });
		expect(within(row("field:title")).queryByText(/^Check:/)).toBeNull();
		expect(within(details()).queryByRole("button", { name: "Keep it" })).toBeNull();
		expect(screen.getByText("1 to check")).toBeVisible();

		await user.click(select("field:released", "Released"));
		await user.click(within(details()).getByRole("button", { name: "Remove the key" }));
		expect(probe.state.rows["field:released"]).toBeUndefined();
		expect(within(row("field:released")).getByText("No key")).toBeVisible();
		expect(screen.queryByText(/to check$/)).toBeNull();
	});

	it("says how many required fields still need a key", async () => {
		routes();
		renderMap({ ...MAPPED, rows: { key: { from: "SKU" } }, meta: { key: USER } });
		await fieldsLoaded();
		expect(screen.getByText(/^1 of \d+ fields mapped\.$/)).toBeVisible();
		expect(screen.getByText("1 required field still needs a key.")).toBeVisible();
		expect(next()).toBeDisabled();
	});

	it("shows where each key is used, or that it is unused", async () => {
		routes();
		renderMap(MAPPED);
		await fieldsLoaded();
		expect(within(keysPane()).getByText("3 unused")).toBeVisible();
		const name = within(keysPane()).getByRole("button", { name: /^Name/ });
		expect(name).toHaveTextContent(/Title/);
		const price = within(keysPane()).getByRole("button", { name: /^Price/ });
		expect(within(price).getByText("unused")).toBeVisible();
		// The remove button is an icon named for what it removes.
		expect(
			within(row("field:title")).getByRole("button", { name: "Remove Name from Title" }),
		).toBeEnabled();
	});

	it("stacks the panes on a narrow page, measured on the step and not the viewport", async () => {
		routes();
		class Observer {
			observe() {}
			disconnect() {}
		}
		vi.stubGlobal("ResizeObserver", Observer);
		const rect = vi
			.spyOn(Element.prototype, "getBoundingClientRect")
			.mockReturnValue(new DOMRect(0, 0, 600, 400));
		try {
			renderMap(MAPPED);
			await fieldsLoaded();
			const panes = keysPane().parentElement?.parentElement as HTMLElement;
			expect(panes).toHaveClass("flex", "flex-col");
			expect(details()).not.toHaveClass("w-72");
		} finally {
			rect.mockRestore();
			vi.unstubAllGlobals();
		}
	});

	it("dims used keys but still lets one key feed a second field", async () => {
		routes();
		const { user } = renderMap(MAPPED);
		await fieldsLoaded();
		const name = within(keysPane()).getByRole("button", { name: /^Name/ });
		const price = within(keysPane()).getByRole("button", { name: /^Price/ });
		// Dimmed by colour (AA contrast), never by opacity (Task 16 polish).
		expect(within(name).getByText("Name")).toHaveClass("text-kumo-subtle");
		expect(within(price).getByText("Price")).not.toHaveClass("text-kumo-subtle");
		expect(name).not.toHaveClass("opacity-50");
		expect(within(name).getByText("used")).toHaveClass("sr-only");
		const restore = withRects({
			// @dnd-kit measures the `DragOverlay` by its content.
			"drag-overlay": new DOMRect(0, 0, 100, 20),
			"key:Name": new DOMRect(0, 0, 100, 20),
			"field:released": new DOMRect(0, 75, 100, 20),
		});
		try {
			await dragDown(user, "Name", 3);
		} finally {
			restore();
		}
		expect(probe.state.rows["field:released"]).toEqual({ type: "date", from: "Name" });
		expect(probe.state.rows["field:title"]).toEqual({ from: "Name", type: "text" });
		expect(within(row("field:released")).getByText("Name")).toBeVisible();
		expect(within(row("field:title")).getByText("Name")).toBeVisible();
	});

	it("never overwrites a hand-set row on Ask again unless confirmed", async () => {
		const { calls } = routes();
		const { user } = renderMap({
			...MAPPED,
			rows: { key: { from: "SKU" }, "field:title": { from: "Body", type: "text" } },
		});
		await fieldsLoaded();
		const suggests = () => calls.filter((c) => c.route === "templates/suggest");

		// Cancel asks nothing.
		await user.click(screen.getByRole("button", { name: "Ask again" }));
		const dialog = await screen.findByRole("dialog", {
			name: "Replace the fields you mapped yourself?",
		});
		expect(within(dialog).getByText("Replace the fields you mapped yourself?")).toHaveClass(
			"text-lg",
			"font-semibold",
		);
		await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(suggests()).toHaveLength(0);

		// Keep: the suggestion fills the other rows only.
		await user.click(screen.getByRole("button", { name: "Ask again" }));
		await user.click(await screen.findByRole("button", { name: "Keep my choices" }));
		await waitFor(() => expect(probe.state.suggestion.status).toBe("done"));
		expect(suggests()).toHaveLength(1);
		expect(probe.state.rows["field:title"]).toEqual({ from: "Body", type: "text" });
		expect(probe.state.rows.key).toEqual({ from: "SKU" });
		expect(probe.state.meta.key).toEqual(USER);
		expect(probe.state.rows["field:price"]).toEqual({ from: "Price", type: "number" });
		expect(within(row("field:title")).getByText("Body")).toBeVisible();

		// Replace: the user's rows take the suggestion too.
		await user.click(screen.getByRole("button", { name: "Ask again" }));
		await user.click(await screen.findByRole("button", { name: "Replace them" }));
		await waitFor(() =>
			expect(probe.state.rows["field:title"]).toEqual({ from: "Name", type: "text" }),
		);
		expect(suggests()).toHaveLength(2);
		expect(within(row("field:title")).getByText("AI · high")).toBeVisible();
	});

	it("caps the Keys pane at 200 rows with a filter, and finds the 1,000th key (Review Focus 4)", async () => {
		const long = `long-${"x".repeat(295)}`;
		const columns: SampleColumn[] = [
			...Array.from({ length: 999 }, (_, i) => ({ key: `key-${i + 1}`, values: [i] })),
			{ key: long, values: ["far"] },
		];
		routes();
		const { user } = renderMap({ ...MAPPED, columns, rows: { key: { from: "key-1" } } });
		await fieldsLoaded();
		expect(within(keysPane()).getAllByRole("button")).toHaveLength(200);
		expect(within(keysPane()).getByText("Showing 200 of 1,000 keys")).toBeVisible();

		const filter = within(keysPane()).getByRole("textbox", { name: "Filter keys" });
		await user.type(filter, "KEY-999");
		expect(
			within(keysPane())
				.getAllByRole("button")
				.map((b) => b.title),
		).toEqual(["key-999"]);
		expect(within(keysPane()).queryByText(/^Showing/)).toBeNull();

		await user.clear(filter);
		await user.type(filter, "long-");
		const [found] = within(keysPane()).getAllByRole("button");
		expect(found).toHaveAttribute("title", long);
		expect(found?.getAttribute("aria-label") ?? found?.textContent).toContain(long);
		expect(found).toHaveAccessibleName(expect.stringContaining(long));
		const name = within(found!).getByText(long);
		expect(name).toHaveClass("truncate");
		expect(name).toHaveAttribute("title", long);

		await user.clear(filter);
		await user.type(filter, "nothing like it");
		expect(within(keysPane()).getByText("No key matches the filter")).toBeVisible();
	}, 20_000);

	it("disables an unmappable field and blocks Next when it is required (Review Focus 5)", async () => {
		routes({
			"GET collection:posts": () =>
				collection([
					...FIELD_ROWS,
					fieldRow("blocks", "Blocks", "repeater", 4, { required: true }),
				]),
		});
		const { user } = renderMap(MAPPED);
		const blocks = await screen.findByTestId("field:blocks");
		expect(within(blocks).getByRole("button", { name: /^Blocks/ })).toBeDisabled();
		expect(within(blocks).getByText("A repeater field cannot be imported")).toBeVisible();
		const sentence = "Every record would fail: Blocks is required and cannot be imported";
		expect(within(blocks).getByText(sentence)).toBeVisible();
		expect(next()).toBeDisabled();
		expect(next()).toHaveAccessibleDescription(sentence);

		// It is no drop target: a drop on it does nothing.
		const restore = withRects({
			// @dnd-kit measures the `DragOverlay` by its content.
			"drag-overlay": new DOMRect(0, 0, 100, 20),
			"key:Price": new DOMRect(0, 0, 100, 20),
			"field:blocks": new DOMRect(0, 50, 100, 20),
		});
		try {
			await dragDown(user, "Price", 2);
		} finally {
			restore();
		}
		expect(probe.state.rows["field:blocks"]).toBeUndefined();
		expect(within(blocks).queryByText("Price")).toBeNull();
	});

	it("blocks Next while the key is unmapped", async () => {
		routes();
		const { user } = renderMap({
			...DRAFT,
			rows: { "field:title": { from: "Name", type: "text" } },
			meta: { "field:title": USER },
		});
		await fieldsLoaded();
		const sentence = "Choose the source key that identifies each record";
		expect(next()).toBeDisabled();
		expect(next()).toHaveAccessibleDescription(sentence);
		expect(within(row("key")).getByText(sentence)).toBeVisible();

		await user.click(select("key", "Key"));
		await user.click(within(details()).getByRole("combobox", { name: "Source key" }));
		await user.click(await screen.findByRole("option", { name: "SKU" }));
		expect(probe.state.rows.key).toEqual({ from: "SKU" });
		expect(next()).toBeEnabled();
		await user.click(next());
		expect(probe.state.step).toBe("options");
	});

	it("blocks Next while a Portable Text field has no source format", async () => {
		routes();
		const { user } = renderMap(MAPPED);
		await fieldsLoaded();
		const restore = withRects({
			// @dnd-kit measures the `DragOverlay` by its content.
			"drag-overlay": new DOMRect(0, 0, 100, 20),
			"key:Body": new DOMRect(0, 0, 100, 20),
			"field:body": new DOMRect(0, 50, 100, 20),
		});
		try {
			await dragDown(user, "Body", 2);
		} finally {
			restore();
		}
		expect(probe.state.rows["field:body"]).toEqual({ type: "portableText", from: "Body" });
		const sentence = "Body is Portable Text: choose the format of its source";
		expect(next()).toBeDisabled();
		expect(next()).toHaveAccessibleDescription(sentence);
		expect(within(row("field:body")).getByText(sentence)).toBeVisible();
	});

	it("opens the schema diff before leaving when fields are proposed, then refetches fields", async () => {
		let fields = FIELD_ROWS;
		const order: string[] = [];
		const { calls } = routes({
			"GET collection:posts": () => {
				order.push(`fields:${fields.length}`);
				return collection(fields);
			},
			"schema/apply": (body) => {
				const { dryRun } = body as { dryRun: boolean };
				order.push(`apply:${dryRun}`);
				if (!dryRun) fields = [...FIELD_ROWS, fieldRow("weight_g", "Weight (g)", "integer", 4)];
				const changes = [{ field: "weight_g", action: "create", type: "integer" }];
				return {
					collection: "posts",
					dryRun,
					changes,
					applied: dryRun ? [] : ["weight_g"],
					error: null,
				};
			},
		});
		const { user } = renderMap({
			...MAPPED,
			columns: [...COLUMNS, { key: "Weight (g)", values: ["340", "120"] }],
		});
		await fieldsLoaded();
		const restore = withRects({
			// @dnd-kit measures the `DragOverlay` by its content.
			"drag-overlay": new DOMRect(0, 0, 100, 20),
			"key:Weight (g)": new DOMRect(0, 0, 100, 20),
			"new-field": new DOMRect(0, 50, 100, 20),
		});
		try {
			await dragDown(user, "Weight \\(g\\)", 2);
		} finally {
			restore();
		}
		expect(probe.state.newFields).toEqual([
			{
				key: "Weight (g)",
				slug: "weight_g",
				label: "Weight (g)",
				type: "integer",
				translatable: true,
				searchable: false,
			},
		]);
		expect(screen.getByText("From Weight (g) · slug weight_g")).toBeVisible();
		// A proposal blocks nothing: Next opens the schema diff instead of leaving.
		expect(next()).toBeEnabled();
		await user.click(next());
		const dialog = await screen.findByRole("dialog", {
			name: "Add these fields to the collection?",
		});
		await within(dialog).findByText("Weight (g) (weight_g): a new integer field");
		expect(probe.state.step).toBe("map");
		await user.click(within(dialog).getByRole("button", { name: "Add the fields" }));

		await waitFor(() => expect(probe.state.step).toBe("options"));
		// The fields were read again, with the new one, before Map was left.
		expect(order).toEqual(["fields:4", "apply:true", "apply:false", "fields:5"]);
		expect(calls.filter((c) => c.route === "GET collection:posts")).toHaveLength(2);
		expect(probe.state.newFields).toEqual([]);
		expect(probe.state.rows["field:weight_g"]).toEqual({ type: "number", from: "Weight (g)" });
	});

	it("keeps the schema diff open when a late conflict leaves a proposal", async () => {
		routes({
			"schema/apply": (body) =>
				applyReply(
					body,
					(body as { dryRun: boolean }).dryRun
						? [
								{ field: "weight_g", action: "create", type: "integer" },
								{ field: "colour", action: "create", type: "string" },
							]
						: [
								{ field: "weight_g", action: "create", type: "integer" },
								{ field: "colour", action: "conflict", type: "string" },
							],
				),
		});
		const { user } = renderMap({
			...MAPPED,
			columns: [
				...COLUMNS,
				{ key: "Weight (g)", values: ["340"] },
				{ key: "Colour", values: ["blue"] },
			],
		});
		await fieldsLoaded();
		await user.click(
			screen.getByRole("button", { name: "+ Drop a key here to propose a new field" }),
		);
		const picker = within(details()).getByRole("combobox", { name: "Key for the new field" });
		for (const key of ["Weight (g)", "Colour"]) {
			await user.click(picker);
			await user.click(await screen.findByRole("option", { name: key }));
		}
		await user.click(next());
		const dialog = await screen.findByRole("dialog", {
			name: "Add these fields to the collection?",
		});
		await within(dialog).findByText("Colour (colour): a new string field");
		await user.click(within(dialog).getByRole("button", { name: "Add the fields" }));
		await waitFor(() => expect(probe.state.newFields.map((f) => f.slug)).toEqual(["colour"]));
		expect(probe.state.rows["field:weight_g"]).toEqual({ type: "number", from: "Weight (g)" });
		// The field that could not be added is not mapped.
		expect(probe.state.rows["field:colour"]).toBeUndefined();
		expect(probe.state.step).toBe("map");
		expect(
			screen.getByRole("dialog", { name: "Add these fields to the collection?" }),
		).toBeVisible();
	});

	it("stays on Map after applying when a new field still needs a setting", async () => {
		routes({
			"schema/apply": (body) =>
				applyReply(body, [{ field: "summary", action: "create", type: "portableText" }]),
		});
		const { user } = renderMap({
			...MAPPED,
			columns: [...COLUMNS, { key: "Summary", values: ["<p>Short</p>"] }],
		});
		await fieldsLoaded();
		await user.click(
			screen.getByRole("button", { name: "+ Drop a key here to propose a new field" }),
		);
		await user.click(within(details()).getByRole("combobox", { name: "Key for the new field" }));
		await user.click(await screen.findByRole("option", { name: "Summary" }));
		act(() => {
			probe.dispatch({ type: "fieldChanged", slug: "summary", patch: { type: "portableText" } });
		});
		await user.click(next());
		const dialog = await screen.findByRole("dialog", {
			name: "Add these fields to the collection?",
		});
		await within(dialog).findByText("Summary (summary): a new portableText field");
		await user.click(within(dialog).getByRole("button", { name: "Add the fields" }));
		await waitFor(() => expect(probe.state.newFields).toEqual([]));
		expect(probe.state.rows["field:summary"]).toEqual({ type: "portableText", from: "Summary" });
		expect(probe.state.step).toBe("map");
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(next()).toBeDisabled();
	});

	it("says why a reference or an unreadable field cannot be mapped", async () => {
		routes({
			"GET collection:posts": () =>
				collection([
					...FIELD_ROWS,
					fieldRow("author", "Author", "reference", 4, {
						validation: { targetCollection: "people" },
					}),
					fieldRow("place", "Place", "geo", 5, { unsupportedType: "geo" }),
				]),
		});
		renderMap(MAPPED);
		const author = await screen.findByTestId("field:author");
		expect(within(author).getByRole("button", { name: /^Author/ })).toBeDisabled();
		expect(
			within(author).getByText(
				"This reference field is not linked to a collection to look entries up in",
			),
		).toBeVisible();
		expect(
			within(row("field:place")).getByText("This version of EmDash cannot read this field type"),
		).toBeVisible();
		const sentence =
			"Place has a field type this version of EmDash cannot read, so nothing can be imported into this collection";
		expect(screen.getAllByText(sentence)).toHaveLength(2);
		expect(next()).toHaveAccessibleDescription(sentence);
	});

	it("proposes a field by picking a key without dragging", async () => {
		routes();
		const { user } = renderMap({
			...MAPPED,
			columns: [...COLUMNS, { key: "released!", values: ["2024-03-07"] }],
		});
		await fieldsLoaded();
		await user.click(
			screen.getByRole("button", { name: "+ Drop a key here to propose a new field" }),
		);
		const picker = within(details()).getByRole("combobox", { name: "Key for the new field" });
		await user.click(picker);
		await user.click(await screen.findByRole("option", { name: "Released" }));
		// The existing field's slug is taken.
		expect(probe.state.newFields.map((f) => [f.key, f.slug, f.type])).toEqual([
			["Released", "released_2", "datetime"],
		]);
		// A key that already has a proposal is not proposed twice.
		await user.click(picker);
		await user.click(await screen.findByRole("option", { name: "Released" }));
		expect(probe.state.newFields.map((f) => f.slug)).toEqual(["released_2"]);
		// Another proposal's slug is taken too.
		await user.click(picker);
		await user.click(await screen.findByRole("option", { name: "released!" }));
		expect(probe.state.newFields.map((f) => f.slug)).toEqual(["released_2", "released_3"]);
		expect(screen.getByText("From released! · slug released_3")).toBeVisible();

		await user.click(screen.getByRole("button", { name: "Remove released!" }));
		expect(probe.state.newFields.map((f) => f.slug)).toEqual(["released_2"]);
	});

	it("shows taxonomy rows for the collection's taxonomies only", async () => {
		const manifest = MANIFEST as { taxonomies: unknown[] } & Record<string, unknown>;
		routes({
			"GET manifest": () => ({
				...manifest,
				taxonomies: [
					...manifest.taxonomies,
					{
						name: "section",
						label: "Sections",
						labelSingular: "Section",
						hierarchical: false,
						collections: ["pages"],
						locale: "en",
					},
				],
			}),
		});
		renderMap({
			...MAPPED,
			target: { collection: "posts", locale: "fr", translationLocale: "en" },
		});
		await fieldsLoaded();
		expect(await screen.findByTestId("taxonomy:category")).toHaveTextContent("Categories");
		expect(row("taxonomy:tag")).toHaveTextContent("Tags");
		expect(screen.queryByTestId("taxonomy:section")).toBeNull();
		expect(screen.queryByText("Sections")).toBeNull();
		expect(row("bylines")).toHaveTextContent("Bylines");
		expect(row("translationOf")).toHaveTextContent("Translation of (en)");
		// The schedule is Options' (preflight F4).
		expect(screen.queryByTestId("publishAt")).toBeNull();
		const ids = [
			...screen.getByRole("region", { name: "Posts fields" }).querySelectorAll("[data-testid]"),
		].map((el) => el.getAttribute("data-testid"));
		expect(ids).toEqual([
			"key",
			"slug",
			"publishedAt",
			"field:title",
			"field:price",
			"field:released",
			"field:body",
			"taxonomy:category",
			"taxonomy:tag",
			"bylines",
			"translationOf",
			"new-field",
		]);
	});

	it("hides the translationOf row without a translation locale", async () => {
		routes();
		renderMap(MAPPED);
		await fieldsLoaded();
		expect(screen.queryByTestId("translationOf")).toBeNull();
	});
});

describe("MapStep: suggest.translationOf (Wave 6 §3.2)", () => {
	/** API records with `_id`, and `_translationOf` when `withTranslationOf`. */
	const apiColumns = (withTranslationOf: boolean): SampleColumn[] => [
		{ key: "_id", values: ["doc-fr-1", "doc-fr-2"] },
		...(withTranslationOf
			? [{ key: "_translationOf", values: ["doc-en-1", "doc-en-2"] } as SampleColumn]
			: []),
		{ key: "Name", values: ["Tasse bleue", "Tasse rouge"] },
	];
	const apiReply = () =>
		reply({
			key: suggestion("_id", 1, "fallback"),
			slug: suggestion(null, 0, "fallback"),
			fields: [fieldSuggestion("title", "string", "text", suggestion("Name", 0.9, "fallback"))],
			unmapped: { fields: [], keys: [] },
		});
	/** A saved provider source with `suggest`, targeted at a French translation of English. */
	const draft = (
		suggest: Record<string, unknown>,
		columns: SampleColumn[],
		translationLocale: string | null = "en",
	): Partial<WizardState> => ({
		...DRAFT,
		source: { kind: "saved", uploadId: UPLOAD_ID, label: "CMS", suggest },
		sourceBlock: { format: "jsonl" },
		columns,
		target: { collection: "posts", locale: "fr", translationLocale },
	});

	it("proposes suggest.translationOf for the translationOf row when the sample has that key", async () => {
		const { calls } = routes({ "templates/suggest": () => apiReply() });
		const suggest = { key: "_id", referenceMatch: "key", translationOf: "_id" };
		renderMap(draft(suggest, apiColumns(false)));
		await waitFor(() => expect(probe.state.suggestion.status).toBe("done"));
		expect(probe.state.rows.translationOf).toEqual({ from: "_id" });
		expect(probe.state.meta.translationOf).toMatchObject({ origin: "name", check: false });
		expect(row("translationOf")).toHaveTextContent("_id");
		expect(toTemplate(probe.state, "admin")).toMatchObject({
			translationOf: { from: "_id", locale: "en" },
		});
		// The hints go as the form gives them; the route ignores `translationOf`.
		expect(calls.filter((c) => c.route === "templates/suggest").map((c) => c.body)).toEqual([
			{
				collection: "posts",
				locale: "fr",
				uploadId: UPLOAD_ID,
				source: { format: "jsonl" },
				hints: suggest,
			},
		]);
	});

	it("proposes _translationOf for a Sanity source, and nothing when the sample lacks it", async () => {
		routes({ "templates/suggest": () => apiReply() });
		const suggest = { key: "_id", referenceMatch: "key", translationOf: "_translationOf" };
		const first = renderMap(draft(suggest, apiColumns(true)));
		await waitFor(() => expect(probe.state.suggestion.status).toBe("done"));
		expect(probe.state.rows.translationOf).toEqual({ from: "_translationOf" });
		first.unmount();

		// No `baseLanguage`: the sample has no `_translationOf`, and the row stays empty.
		renderMap(draft(suggest, apiColumns(false)));
		await waitFor(() => expect(probe.state.suggestion.status).toBe("done"));
		expect(probe.state.rows.key).toEqual({ from: "_id" });
		expect(probe.state.rows.translationOf).toBeUndefined();
		expect(probe.state.meta.translationOf).toBeUndefined();
	});

	it("proposes nothing without a translation locale, and keeps a row the user mapped", async () => {
		routes({ "templates/suggest": () => apiReply() });
		const suggest = { key: "_id", translationOf: "_id" };
		const first = renderMap(draft(suggest, apiColumns(false), null));
		await waitFor(() => expect(probe.state.suggestion.status).toBe("done"));
		expect(probe.state.rows.translationOf).toBeUndefined();
		first.unmount();

		renderMap({
			...draft(suggest, apiColumns(false)),
			rows: { translationOf: { from: "Name" } },
			meta: { translationOf: USER },
		});
		await fieldsLoaded();
		act(() => probe.dispatch({ type: "suggestionStarted" }));
		act(() =>
			probe.dispatch({ type: "suggestionReceived", reply: apiReply(), overwriteUserRows: false }),
		);
		expect(probe.state.rows.translationOf).toEqual({ from: "Name" });
		act(() => probe.dispatch({ type: "suggestionStarted" }));
		act(() =>
			probe.dispatch({ type: "suggestionReceived", reply: apiReply(), overwriteUserRows: true }),
		);
		expect(probe.state.rows.translationOf).toEqual({ from: "_id" });
	});

	it("flags a proposal the next source's sample lacks, and the next suggestion clears it (review I1)", async () => {
		routes({ "templates/suggest": () => apiReply() });
		const suggest = { key: "_id", referenceMatch: "key", translationOf: "_translationOf" } as const;
		renderMap(draft(suggest, apiColumns(true)));
		await waitFor(() => expect(probe.state.suggestion.status).toBe("done"));
		expect(probe.state.rows.translationOf).toEqual({ from: "_translationOf" });

		// Back in Source: a Sanity source without `baseLanguage`, so no `_translationOf`.
		act(() =>
			probe.dispatch({
				type: "sourceReady",
				source: { kind: "saved", uploadId: UPLOAD_ID, label: "CMS", suggest },
				sourceBlock: { format: "jsonl" },
				columns: apiColumns(false),
			}),
		);
		expect(probe.state.meta.translationOf?.check).toBe(true);
		act(() => probe.dispatch({ type: "suggestionStarted" }));
		act(() =>
			probe.dispatch({ type: "suggestionReceived", reply: apiReply(), overwriteUserRows: false }),
		);
		expect(probe.state.rows.translationOf).toBeUndefined();
		expect(probe.state.meta.translationOf).toBeUndefined();
	});

	it("keeps a template's translationOf when the sample lacks the hinted key", async () => {
		routes({ "templates/suggest": () => apiReply() });
		renderMap({
			...draft({ key: "_id", translationOf: "_translationOf" }, apiColumns(false)),
			rows: { key: { from: "_id" }, translationOf: { from: "Name" } },
			meta: { key: USER, translationOf: { origin: "template", check: false } },
		});
		await fieldsLoaded();
		act(() => probe.dispatch({ type: "suggestionStarted" }));
		act(() =>
			probe.dispatch({ type: "suggestionReceived", reply: apiReply(), overwriteUserRows: false }),
		);
		expect(probe.state.rows.translationOf).toEqual({ from: "Name" });
	});

	it("proposes the row when translation is ticked after Map suggested (review minor 1)", async () => {
		routes({ "templates/suggest": () => apiReply() });
		renderMap(draft({ key: "_id", translationOf: "_id" }, apiColumns(false), null));
		await waitFor(() => expect(probe.state.suggestion.status).toBe("done"));
		expect(probe.state.rows.translationOf).toBeUndefined();
		act(() =>
			probe.dispatch({
				type: "targetChosen",
				collection: "posts",
				locale: "fr",
				translationLocale: "en",
			}),
		);
		expect(probe.state.rows.translationOf).toEqual({ from: "_id" });
		expect(probe.state.rows.key).toEqual({ from: "_id" });
	});
});

describe("MapStep: child records (template-format.md §13, Task 42)", () => {
	const SESSIONS = [
		[
			{ id: "1", starts: "2027-02-01T09:00:00Z", seats: 12 },
			{ id: "2", starts: "2027-03-01T09:00:00Z", seats: 8 },
		],
		[{ id: "1", starts: "2027-04-01T09:00:00Z", seats: 20 }],
	];
	/** Two courses with their sessions, read from JSON and mapped into courses. */
	const COURSES: Partial<WizardState> = {
		step: "map",
		source: { kind: "upload", uploadId: UPLOAD_ID, label: "courses.json" },
		sourceBlock: { format: "json", records: "courses" },
		columns: [
			{ key: "id", values: ["C-101", "C-102"] },
			{ key: "title", values: ["First aid", "Fire safety"] },
			{ key: "tags", values: [["a"], ["b"]] },
			{ key: "sessions", values: SESSIONS },
		],
		target: { collection: "courses", locale: "en", translationLocale: null },
		rows: { key: { from: "id" }, "field:title": { from: "title", type: "text" } },
		meta: { key: USER, "field:title": USER },
		dirty: true,
	};
	const SITE = {
		...(MANIFEST as Record<string, unknown>),
		collections: {
			courses: { label: "Courses", fields: {} },
			sessions: { label: "Sessions", fields: {} },
			notes: { label: "Notes", fields: {} },
		},
	};
	const SESSION_FIELDS = [
		fieldRow("title", "Title", "string", 0),
		fieldRow("starts_at", "Starts at", "datetime", 1, { required: true }),
		fieldRow("seats", "Seats", "number", 2),
		fieldRow("course", "Course", "reference", 3, {
			validation: { targetCollection: "courses", relation: "course_sessions" },
		}),
		// Links elsewhere: never offered as the parent link.
		fieldRow("venue", "Venue", "reference", 4, {
			validation: { targetCollection: "venues", relation: "session_venue" },
		}),
	];

	function childRoutes(over: Record<string, RouteHandler> = {}) {
		return mockRoutes({
			"GET manifest": () => SITE,
			"GET collection:courses": () => ({
				item: {
					slug: "courses",
					label: "Courses",
					fields: [fieldRow("title", "Title", "string", 0)],
				},
			}),
			"GET collection:sessions": () => ({
				item: { slug: "sessions", label: "Sessions", fields: SESSION_FIELDS },
			}),
			"GET collection:notes": () => ({
				item: { slug: "notes", label: "Notes", fields: [fieldRow("body", "Body", "string", 0)] },
			}),
			...over,
		});
	}

	/** The draft as the template it would save. */
	const template = () => toTemplate(probe.state, "courses-feed") as Template;
	const section = () => screen.getByRole("group", { name: "Child records" });

	async function choose(user: UserEvent, label: string, option: string) {
		await user.click(within(section()).getByRole("combobox", { name: label }));
		await user.click(await screen.findByRole("option", { name: option }));
	}

	async function addSessions(user: UserEvent) {
		await screen.findByRole("group", { name: "Child records" });
		await choose(user, "Add child records from", "sessions");
	}

	it("adds a child map from an array path the sample has", async () => {
		childRoutes();
		const { user } = renderMap(COURSES);
		await screen.findByRole("group", { name: "Child records" });
		// Only a list of objects can hold children: tags is a list of text.
		await user.click(within(section()).getByRole("combobox", { name: "Add child records from" }));
		expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["sessions"]);
		await user.click(screen.getByRole("option", { name: "sessions" }));
		expect(template().children?.sessions?.from).toBe("sessions");
		expect(within(section()).getByRole("group", { name: "sessions, from sessions" })).toBeVisible();
	});

	it("asks for the child collection, key and parent link", async () => {
		childRoutes();
		const { user } = renderMap(COURSES);
		await addSessions(user);
		expect(within(section()).getByRole("combobox", { name: "Import children as" })).toBeVisible();
		expect(within(section()).getByRole("combobox", { name: "Child key" })).toBeVisible();
		expect(screen.getByRole("combobox", { name: "Link to the parent through" })).toBeVisible();
		expect(next()).toHaveAccessibleDescription(
			"Choose a collection for the child records sessions",
		);
		// The parent's own collection is never offered.
		await user.click(within(section()).getByRole("combobox", { name: "Import children as" }));
		expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual([
			"Sessions",
			"Notes",
		]);
		await user.click(screen.getByRole("option", { name: "Sessions" }));
		// The one field of Sessions that links to Courses is taken as the parent link.
		await waitFor(() => expect(template().children?.sessions?.parent).toBe("course"));
		expect(template().children?.sessions).toMatchObject({
			collection: "sessions",
			// Columns named as the collection's fields are mapped.
			fields: { seats: { type: "number", from: "seats" } },
		});
		expect(next()).toBeEnabled();
	});

	it("proposes a child key built with the parent's key", async () => {
		childRoutes();
		const { user } = renderMap(COURSES);
		await addSessions(user);
		expect(template().children?.sessions?.key.expr).toBe("$parent.id & '-' & id");
		await choose(user, "Child key", "id");
		expect(template().children?.sessions?.key).toEqual({ from: "id" });
	});

	it("proposes the child key as its slug, which a collection with pages needs to publish", async () => {
		childRoutes();
		const { user } = renderMap(COURSES);
		await addSessions(user);
		expect(template().children?.sessions?.slug).toEqual({ expr: "$parent.id & '-' & id" });
		await choose(user, "Child slug", "starts");
		expect(template().children?.sessions?.slug).toEqual({ from: "starts" });
		await choose(user, "Child slug", "No slug");
		expect(template().children?.sessions).not.toHaveProperty("slug");
	});

	it("maps a child's column to a field, and leaves one out", async () => {
		childRoutes();
		const { user } = renderMap(COURSES);
		await addSessions(user);
		await choose(user, "Import children as", "Sessions");
		await screen.findByRole("combobox", { name: "Field for starts" });
		await choose(user, "Field for starts", "Starts at");
		expect(template().children?.sessions?.fields.starts_at).toEqual({
			type: "date",
			from: "starts",
		});
		await choose(user, "Field for seats", "Leave it out");
		expect(template().children?.sessions?.fields).not.toHaveProperty("seats");
	});

	it("says when the collection has no field linking to the parent's", async () => {
		childRoutes();
		const { user } = renderMap(COURSES);
		await addSessions(user);
		await choose(user, "Import children as", "Notes");
		expect(
			await within(section()).findByText(
				"Notes has no reference field that links to Courses. Add one in the collection's settings, then come back.",
			),
		).toBeVisible();
		expect(next()).toHaveAccessibleDescription(
			"Choose the field that links the child records sessions to their parent",
		);
	});

	it("removes a child map and words what happens to a child that leaves its record", async () => {
		childRoutes();
		const { user } = renderMap(COURSES);
		await addSessions(user);
		await choose(user, "When a child leaves its record", "Move it to the Trash");
		expect(template().children?.sessions?.missing).toBe("trash");
		await choose(user, "When a child leaves its record", "Leave it");
		expect(template().children?.sessions).not.toHaveProperty("missing");
		await user.click(within(section()).getByRole("button", { name: "Remove sessions" }));
		expect(template()).not.toHaveProperty("children");
	});

	it("names a required child field no column writes, and holds Next on an unreadable threshold (review Minors 8, 9)", async () => {
		childRoutes();
		const { user } = renderMap(COURSES);
		await addSessions(user);
		await choose(user, "Import children as", "Sessions");
		// Starts at is required, and the sample's column is named starts, not starts_at.
		expect(
			await within(section()).findByText("Starts at is required: choose the column that writes it"),
		).toBeVisible();
		await choose(user, "Field for starts", "Starts at");
		expect(within(section()).queryByText(/is required/)).toBeNull();
		await choose(user, "When a child leaves its record", "Move it to the Trash");
		const threshold = within(section()).getByRole("textbox", {
			name: "Remove none if more than this share of children is missing (%)",
		});
		await user.clear(threshold);
		await user.type(threshold, "abc");
		expect(next()).toHaveAccessibleDescription(
			"Enter a whole number from 0 to 100 for the child records sessions",
		);
		await user.clear(threshold);
		await user.type(threshold, "40");
		expect(next()).toBeEnabled();
		expect(template().children?.sessions?.maxPercent).toBe(40);
	});

	it("moves focus to a map just added, and to the section when a map is removed (review Minor 12)", async () => {
		childRoutes();
		const { user } = renderMap(COURSES);
		await addSessions(user);
		await waitFor(() =>
			expect(within(section()).getByRole("combobox", { name: "Import children as" })).toHaveFocus(),
		);
		await user.click(within(section()).getByRole("button", { name: "Remove sessions" }));
		await waitFor(() => expect(section()).toHaveFocus());
	});

	it("shows no section for a CSV source", async () => {
		routes();
		renderMap(MAPPED);
		await fieldsLoaded();
		expect(screen.queryByRole("group", { name: "Child records" })).toBeNull();
	});
});
