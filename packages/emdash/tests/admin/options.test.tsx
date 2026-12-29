import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MAX_UPDATE_FIELDS } from "../../src/admin/limits.js";
import { queryKeys } from "../../src/admin/queries.js";
import { useWizard, WizardProvider } from "../../src/admin/wizard/context.js";
import { OptionsStep } from "../../src/admin/wizard/options/OptionsStep.js";
import { ownerClash } from "../../src/admin/wizard/options/owner.js";
import {
	initialState,
	isEdited,
	ownerOf,
	publishWarnedIn,
	publishWarningIn,
	reachable,
	reducer,
	templateMarksOf,
	toTemplate,
	type WizardAction,
	type WizardState,
} from "../../src/admin/wizard/state.js";
import { templateSchema } from "../../src/engine/template.js";
import type { TemplateSummary } from "../../src/plugin/templates.js";
import { MANIFEST, POSTS, UPLOAD_ID } from "./fixtures.js";
import { fail, mockRoutes, type RouteHandler, renderAdmin } from "./harness.js";

const COLUMNS = [
	{ key: "id", values: ["1"] },
	{ key: "title", values: ["A"] },
	{ key: "date", values: ["2026-01-02"] },
];

const run = (state: WizardState, actions: WizardAction[]) => actions.reduce(reducer, state);

/** A one-off draft of a posts import, on the Options step. */
function oneOff(): WizardState {
	return run(initialState, [
		{
			type: "sourceReady",
			source: { kind: "upload", uploadId: UPLOAD_ID, label: "feed.csv" },
			sourceBlock: { format: "csv" },
			columns: COLUMNS,
		},
		{ type: "targetChosen", collection: "posts", locale: "en", translationLocale: null },
		{ type: "rowSet", row: "key", mapping: { from: "id" } },
		{ type: "rowSet", row: "field:title", mapping: { from: "title", type: "text" } },
		{ type: "stepChanged", step: "options" },
	]);
}

const BASE_TEMPLATE = templateSchema.parse({
	version: 1,
	collection: "posts",
	locale: "en",
	key: { from: "id" },
	fields: { title: { from: "title", type: "text" } },
});

/** A saved template loaded and then edited (an excerpt mapped), on the Options step. */
function editedBase(template = BASE_TEMPLATE): WizardState {
	return run(initialState, [
		{
			type: "sourceReady",
			source: { kind: "upload", uploadId: UPLOAD_ID, label: "feed.csv" },
			sourceBlock: { format: "csv" },
			columns: COLUMNS,
		},
		{
			type: "templateLoaded",
			base: { id: "T1", revision: 3, name: "Products feed", template },
		},
		{ type: "rowSet", row: "field:excerpt", mapping: { from: "title", type: "text" } },
		{ type: "stepChanged", step: "options" },
	]);
}

/** A saved template loaded unedited, on the Options step. */
function savedOnOptions(template: ReturnType<typeof templateSchema.parse>): WizardState {
	return run(initialState, [
		{
			type: "sourceReady",
			source: { kind: "upload", uploadId: UPLOAD_ID, label: "feed.csv" },
			sourceBlock: { format: "csv" },
			columns: COLUMNS,
		},
		{ type: "templateLoaded", base: { id: "T1", revision: 1, name: "Feed", template } },
		{ type: "stepChanged", step: "options" },
	]);
}

function summary(over: Partial<TemplateSummary>): TemplateSummary {
	const row: TemplateSummary = {
		id: "T9",
		name: "Other",
		revision: 1,
		collection: "posts",
		locale: "en",
		format: "csv",
		createdAt: "2026-11-23T12:00:00.000Z",
		updatedAt: "2026-11-23T12:00:00.000Z",
		createdBy: "U1",
		updatedBy: "U1",
	};
	return Object.assign(row, over);
}

/** Renders the Options step over `initial`; `seen.state` follows the wizard's state. */
function renderOptions(
	initial: WizardState,
	opts: { templates?: TemplateSummary[]; routes?: Record<string, RouteHandler> } = {},
) {
	const seen = { state: initial };
	function Probe() {
		seen.state = useWizard().state;
		return null;
	}
	const { calls } = mockRoutes({
		"templates/list": () => ({ items: opts.templates ?? [], hasMore: false }),
		"GET collection:posts": () => POSTS,
		"GET manifest": () => MANIFEST,
		...opts.routes,
	});
	const result = renderAdmin(
		<WizardProvider initial={initial}>
			<OptionsStep />
			<Probe />
		</WizardProvider>,
	);
	return { ...result, calls, seen };
}

const next = () => screen.getByRole("button", { name: "Next: Preview" });

/** The reason shown beside a disabled Next, which describes it. */
function reason(): string | null {
	const id = next().getAttribute("aria-describedby");
	return id === null ? null : (document.getElementById(id)?.textContent ?? null);
}

/** Kumo's radios and checkboxes say disabled with `aria-disabled`. */
const isDisabled = (radio: HTMLElement) => radio.getAttribute("aria-disabled") === "true";

const described = (text: string) => expect.stringContaining(text);

async function openAdvanced(user: { click(e: Element): Promise<void> }) {
	await user.click(screen.getByRole("button", { name: "Advanced" }));
	return screen.getByRole("textbox", { name: "Owner" });
}

describe("ownerClash", () => {
	const others = [
		summary({ id: "A", owner: "feed", locale: "fr" }),
		summary({ id: "B", owner: "other", locale: "en" }),
		summary({ id: "C", owner: "feed", locale: "en" }),
		summary({ id: "D", locale: "en" }),
	];

	it("finds another template with the same owner and locale", () => {
		expect(ownerClash("feed", "en", others, null)?.id).toBe("C");
		expect(ownerClash("feed", "fr", others, null)?.id).toBe("A");
		expect(ownerClash("feed", "de", others, null)).toBeNull();
		expect(ownerClash("none", "en", others, null)).toBeNull();
	});

	it("skips the template itself", () => {
		expect(ownerClash("feed", "en", others, "C")).toBeNull();
		expect(ownerClash("feed", "fr", others, "C")?.id).toBe("A");
	});
});

describe("the Options step", () => {
	it("shows the derived owner under Advanced and follows the template name as it is typed", async () => {
		const { user, seen } = renderOptions(oneOff());
		const owner = await openAdvanced(user);
		expect(owner).toHaveValue("wizard-posts-en");
		await user.click(screen.getByRole("checkbox", { name: "Save as template" }));
		// The name starts as the file's; the owner follows it, then what is typed instead.
		expect(owner).toHaveValue("feed");
		await user.clear(screen.getByRole("textbox", { name: "Template name" }));
		await user.type(screen.getByRole("textbox", { name: "Template name" }), "Products Feed!");
		expect(owner).toHaveValue("products-feed");
		expect(seen.state.options.owner).toBeNull();
		expect(seen.state.options.save).toEqual({ kind: "new", name: "Products Feed!" });
		expect(toTemplate(seen.state, ownerOf(seen.state))).toMatchObject({
			rules: { owner: "products-feed" },
		});
	});

	it("warns when another template of the collection and locale has the same owner", async () => {
		const { calls } = renderOptions(oneOff(), {
			templates: [summary({ name: "Old posts", owner: "wizard-posts-en" })],
		});
		expect(await screen.findByText(/The template Old posts has the same owner/)).toBeVisible();
		expect(calls.filter((c) => c.route === "templates/list").map((c) => c.body)).toContainEqual({
			collection: "posts",
		});
	});

	it("opens Advanced by itself to show a clash, and lets it be closed again", async () => {
		const { user } = renderOptions(oneOff(), {
			templates: [summary({ name: "Old posts", owner: "wizard-posts-en" })],
		});
		const status = await screen.findByRole("status");
		expect(status).toHaveTextContent(/The template Old posts has the same owner/);
		expect(status).toBeVisible();
		expect(screen.getByRole("textbox", { name: "Owner" })).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Advanced" }));
		expect(screen.queryByRole("textbox", { name: "Owner" })).not.toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Advanced" }));
		expect(screen.getByRole("textbox", { name: "Owner" })).toBeVisible();
	});

	it("says an unedited saved template sets no owner, and checks no clash for it", async () => {
		const state = run(editedBase(), [{ type: "rowCleared", row: "field:excerpt" }]);
		const { user, calls } = renderOptions(state, {
			templates: [summary({ name: "Other", owner: "products-feed" })],
		});
		await waitFor(() => expect(calls.filter((c) => c.route === "templates/list")).toHaveLength(2));
		const owner = await openAdvanced(user);
		expect(owner).toHaveValue("");
		expect(owner).toHaveAccessibleDescription(described("The saved template sets no owner"));
		expect(screen.queryByText(/has the same owner/)).not.toBeInTheDocument();
		expect(next()).toBeEnabled();
	});

	it("returns a template without an owner to none when the owner field is cleared", async () => {
		const state = run(editedBase(), [{ type: "rowCleared", row: "field:excerpt" }]);
		const { user, seen } = renderOptions(state);
		const owner = await openAdvanced(user);
		await user.type(owner, "x");
		expect(seen.state.options.owner).toBe("x");
		expect(isEdited(seen.state)).toBe(true);
		await user.clear(owner);
		expect(seen.state.options.owner).toBeNull();
		expect(isEdited(seen.state)).toBe(false);
		expect(owner).toHaveValue("");
		expect(owner).toHaveAccessibleDescription(described("The saved template sets no owner"));
		expect(next()).toBeEnabled();
		expect(reachable(seen.state, "preview")).toBe(true);
	});

	it("refuses an empty owner on a template that sets one", async () => {
		const owned = templateSchema.parse({ ...BASE_TEMPLATE, rules: { owner: "feed" } });
		const { user, seen } = renderOptions(editedBase(owned));
		const owner = await openAdvanced(user);
		expect(owner).toHaveValue("feed");
		await user.clear(owner);
		expect(owner).toHaveValue("");
		expect(owner).toHaveAccessibleDescription(described("Use 1 to 100 letters, digits"));
		expect(seen.state.options.owner).toBe("feed");
		expect(next()).toBeDisabled();
	});

	it("shows the derived owner an edited template without one runs with", async () => {
		const { user } = renderOptions(editedBase());
		const owner = await openAdvanced(user);
		expect(owner).toHaveValue("products-feed");
		expect(owner).not.toHaveAccessibleDescription(described("sets no owner"));
	});

	it("checks no clash with the base for a save-as-new choice it no longer offers", async () => {
		const owned = templateSchema.parse({ ...BASE_TEMPLATE, rules: { owner: "feed" } });
		const state = run(editedBase(owned), [
			{ type: "optionsChanged", patch: { save: { kind: "new", name: "" } } },
			{ type: "rowCleared", row: "field:excerpt" },
		]);
		expect(isEdited(state)).toBe(false);
		const { user, calls } = renderOptions(state, {
			templates: [summary({ id: "T1", name: "Products feed", owner: "feed" })],
		});
		await waitFor(() => expect(calls.filter((c) => c.route === "templates/list")).toHaveLength(2));
		expect(await openAdvanced(user)).toHaveValue("feed");
		expect(screen.queryByText(/has the same owner/)).not.toBeInTheDocument();
	});

	it("warns of the base template's owner only for a new template saved from it", async () => {
		const owned = templateSchema.parse({ ...BASE_TEMPLATE, rules: { owner: "feed" } });
		const base = summary({ id: "T1", name: "Products feed", owner: "feed" });
		const { user, seen } = renderOptions(editedBase(owned), { templates: [base] });
		expect(seen.state.options.owner).toBe("feed");
		await user.click(screen.getByRole("radio", { name: "Save as a new template" }));
		expect(await screen.findByText(/The template Products feed has the same owner/)).toBeVisible();
		// Run unsaved, or saved to it: the base template is no clash with itself.
		await user.click(
			screen.getByRole("radio", { name: "Run with these changes without saving them" }),
		);
		expect(screen.queryByText(/has the same owner/)).not.toBeInTheDocument();
		await user.click(screen.getByRole("radio", { name: "Save the changes to Products feed" }));
		expect(screen.queryByText(/has the same owner/)).not.toBeInTheDocument();
	});

	it("does not warn about a template of another locale", async () => {
		const { user, calls } = renderOptions(oneOff(), {
			templates: [summary({ name: "Old posts", owner: "wizard-posts-en", locale: "fr" })],
		});
		await openAdvanced(user);
		await waitFor(() => expect(calls.filter((c) => c.route === "templates/list")).toHaveLength(2));
		expect(screen.queryByText(/has the same owner/)).not.toBeInTheDocument();
	});

	it("offers Missing only with Save as template", async () => {
		const { user, seen } = renderOptions(oneOff());
		const trash = screen.getByRole("radio", { name: "Move them to the trash" });
		expect(isDisabled(trash)).toBe(true);
		// Shown disabled: the group's own disabled style is missing from the admin's CSS, the
		// item's is not (Task 16 polish).
		const trashLabel = () => screen.getByText("Move them to the trash").closest("label");
		expect(trashLabel()).toHaveClass("opacity-50");
		expect(
			screen.getByText("Saved templates only: a one-off run has nothing to find missing"),
		).toBeInTheDocument();
		await user.click(screen.getByRole("checkbox", { name: "Save as template" }));
		await user.type(screen.getByRole("textbox", { name: "Template name" }), "Feed");
		expect(isDisabled(trash)).toBe(false);
		expect(trashLabel()).not.toHaveClass("opacity-50");
		expect(screen.queryByText(/a one-off run has nothing/)).not.toBeInTheDocument();
		await user.click(trash);
		expect(seen.state.options.missing).toEqual({ action: "trash", maxPercent: 25 });
		const threshold = screen.getByRole("textbox", { name: /Stop the run/ });
		await user.clear(threshold);
		await user.type(threshold, "10");
		expect(seen.state.options.missing).toEqual({ action: "trash", maxPercent: 10 });
		await user.clear(threshold);
		await user.type(threshold, "101");
		expect(threshold).toHaveAccessibleDescription(described("Enter a whole number from 0 to 100"));
		expect(next()).toBeDisabled();
		expect(reason()).toBe("Enter a whole number from 0 to 100");
		expect(seen.state.options.missing).toEqual({ action: "trash", maxPercent: 10 });
		// Without a template to save, nothing can be found missing: the choice is dropped.
		await user.click(screen.getByRole("checkbox", { name: "Save as template" }));
		expect(seen.state.options.missing).toBeNull();
		expect(isDisabled(trash)).toBe(true);
	});

	it("offers Missing with a base template", () => {
		renderOptions(editedBase());
		expect(isDisabled(screen.getByRole("radio", { name: "Unpublish them" }))).toBe(false);
	});

	it("writes rules.mode, updateFields and protectEdited into the draft", async () => {
		const { user, seen } = renderOptions(oneOff());
		await user.click(screen.getByRole("radio", { name: "Update only" }));
		await user.click(await screen.findByRole("checkbox", { name: "Title" }));
		await user.click(
			screen.getByRole("checkbox", { name: "Never overwrite fields edited in the admin" }),
		);
		expect(toTemplate(seen.state, ownerOf(seen.state))).toMatchObject({
			rules: {
				owner: "wizard-posts-en",
				mode: "update",
				updateFields: ["title"],
				protectEdited: true,
			},
		});
		// Create only updates nothing, so it offers neither choice.
		await user.click(screen.getByRole("radio", { name: "Create only" }));
		expect(screen.queryByRole("checkbox", { name: "Title" })).not.toBeInTheDocument();
		expect((toTemplate(seen.state, ownerOf(seen.state)) as { rules: object }).rules).toEqual({
			owner: "wizard-posts-en",
			mode: "create",
		});
	});

	it("lists every mapping name for Update only these fields", async () => {
		const state = run(oneOff(), [
			{ type: "rowSet", row: "slug", mapping: { from: "id" } },
			{ type: "rowSet", row: "taxonomy:tag", mapping: { from: "title" } },
		]);
		const { user, seen } = renderOptions(state);
		// One per line, spaced like Kumo's own group (Task 16 polish: they ran together).
		const list = (await screen.findByRole("checkbox", { name: "Slug" })).closest(".max-h-96");
		expect(list).toHaveClass("flex", "flex-col", "gap-2", "overflow-y-auto");
		await user.click(await screen.findByRole("checkbox", { name: "Slug" }));
		// The taxonomy's label, from the site's manifest.
		await user.click(await screen.findByRole("checkbox", { name: "Tags" }));
		expect(seen.state.options.updateFields).toEqual(["slug", "taxonomies.tag"]);
	});

	it("lets Update only these fields hold at most MAX_UPDATE_FIELDS", async () => {
		const slugs = Array.from({ length: MAX_UPDATE_FIELDS + 1 }, (_, i) => `f${i}`);
		const state = run(oneOff(), [
			...slugs.map(
				(slug): WizardAction => ({
					type: "rowSet",
					row: `field:${slug}`,
					mapping: { from: "title", type: "text" },
				}),
			),
			// A name no longer mapped is not listed and does not count.
			{
				type: "optionsChanged",
				patch: { updateFields: ["gone", ...slugs.slice(1, MAX_UPDATE_FIELDS)] },
			},
		]);
		const { user } = renderOptions(state);
		const first = screen.getByRole("checkbox", { name: "f0" });
		const last = screen.getByRole("checkbox", { name: `f${MAX_UPDATE_FIELDS}` });
		expect(isDisabled(last)).toBe(false);
		expect(screen.getByText(/at most 200/)).toBeInTheDocument();
		await user.click(first);
		// Exactly the cap is valid: the other boxes are disabled, and nothing is wrong.
		expect(isDisabled(last)).toBe(true);
		expect(isDisabled(first)).toBe(false);
		expect(screen.queryByText("Choose at most 200 fields")).not.toBeInTheDocument();
		expect(next()).toBeEnabled();
	});

	it("reports more update fields than MAX_UPDATE_FIELDS, as a saved template can hold", () => {
		const slugs = Array.from({ length: MAX_UPDATE_FIELDS + 1 }, (_, i) => `f${i}`);
		const state = run(oneOff(), [
			...slugs.map(
				(slug): WizardAction => ({
					type: "rowSet",
					row: `field:${slug}`,
					mapping: { from: "title", type: "text" },
				}),
			),
			{ type: "optionsChanged", patch: { updateFields: slugs } },
		]);
		renderOptions(state);
		expect(reason()).toBe("Choose at most 200 fields");
		// Also the group's own error.
		expect(screen.getAllByText("Choose at most 200 fields")).toHaveLength(2);
		expect(next()).toBeDisabled();
	});

	it("writes Schedule as a fixed expr with tz site, or as a feed key with format", async () => {
		const { user, seen } = renderOptions(oneOff());
		await user.click(screen.getByRole("radio", { name: "Schedule" }));
		expect(next()).toBeDisabled();
		expect(reason()).toBe("Choose when the entries are published");

		await user.click(screen.getByRole("radio", { name: "The same date for every record" }));
		const day = screen
			.getAllByRole("button")
			.find((b) => b.textContent === "15" && b.closest("[role=grid]") !== null);
		if (day === undefined) throw new Error("no day 15 in the calendar");
		await user.click(day);
		const time = screen.getByLabelText("Time");
		await user.clear(time);
		await user.clear(time);
		expect(next()).toBeDisabled();
		await user.type(time, "09:30");
		const now = new Date();
		const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
		expect(toTemplate(seen.state, ownerOf(seen.state))).toMatchObject({
			publishAt: { expr: JSON.stringify(`${month}-15T09:30`), tz: "site" },
		});
		expect(next()).toBeEnabled();

		await user.click(screen.getByRole("radio", { name: "A date from the feed" }));
		expect(next()).toBeDisabled();
		await user.click(screen.getByRole("combobox", { name: "Source key" }));
		await user.click(await screen.findByRole("option", { name: "date" }));
		await user.type(screen.getByRole("textbox", { name: "Date format" }), "yyyy-MM-dd");
		const t = toTemplate(seen.state, ownerOf(seen.state)) as { publishAt: unknown };
		expect(t.publishAt).toEqual({ from: "date", format: "yyyy-MM-dd" });
		expect(next()).toBeEnabled();

		await user.click(screen.getByRole("radio", { name: "Draft" }));
		expect(toTemplate(seen.state, ownerOf(seen.state))).not.toHaveProperty("publishAt");
	});

	it("refuses a feed timezone the browser does not know", async () => {
		const { user, seen } = renderOptions(oneOff());
		await user.click(screen.getByRole("radio", { name: "Schedule" }));
		await user.click(screen.getByRole("radio", { name: "A date from the feed" }));
		await user.click(screen.getByRole("combobox", { name: "Source key" }));
		await user.click(await screen.findByRole("option", { name: "date" }));
		let tz = screen.getByRole("textbox", { name: "Timezone" });
		await user.type(tz, "Mars/Olympus");
		expect(tz).toHaveAccessibleDescription(described("Use an IANA timezone"));
		expect(next()).toBeDisabled();
		expect(reason()).toBe("Use an IANA timezone such as Europe/Paris, or site");
		// A timezone left behind by another choice no longer counts.
		await user.click(screen.getByRole("radio", { name: "Publish" }));
		expect(next()).toBeEnabled();
		// Back on the feed date, the typed timezone shows and counts again.
		await user.click(screen.getByRole("radio", { name: "Schedule" }));
		expect(next()).toBeDisabled();
		tz = screen.getByRole("textbox", { name: "Timezone" });
		expect(tz).toHaveValue("Mars/Olympus");
		await user.clear(tz);
		await user.type(tz, "Europe/Paris");
		expect(next()).toBeEnabled();
		expect(seen.state.options.schedule).toEqual({ kind: "feed", from: "date", tz: "Europe/Paris" });
		await user.clear(tz);
		await user.type(tz, "site");
		expect(next()).toBeEnabled();
	});

	it("shows a saved one date with seconds, and leaves it as saved", () => {
		const at = "2026-12-01T09:30:00";
		const template = templateSchema.parse({
			...BASE_TEMPLATE,
			publishAt: { expr: JSON.stringify(at), tz: "site" },
		});
		const { seen } = renderOptions(savedOnOptions(template));
		expect(screen.getByRole("radio", { name: "The same date for every record" })).toBeChecked();
		expect(screen.getByLabelText("Time")).toHaveValue("09:30");
		const picked = screen
			.getAllByRole("gridcell")
			.filter((c) => c.getAttribute("aria-selected") === "true");
		expect(picked.map((c) => c.textContent)).toEqual(["1"]);
		expect(screen.getByRole("grid")).toHaveAccessibleName(/December 2026/);
		expect(next()).toBeEnabled();
		expect(seen.state.options.schedule).toEqual({ kind: "fixed", at });
		expect(isEdited(seen.state)).toBe(false);
		expect(reachable(seen.state, "preview")).toBe(true);
	});

	it("shows a saved one date without a time at midnight", () => {
		const template = templateSchema.parse({
			...BASE_TEMPLATE,
			publishAt: { expr: JSON.stringify("2026-12-01"), tz: "site" },
		});
		const { seen } = renderOptions(savedOnOptions(template));
		expect(screen.getByLabelText("Time")).toHaveValue("00:00");
		expect(next()).toBeEnabled();
		expect(seen.state.options.schedule).toEqual({ kind: "fixed", at: "2026-12-01" });
	});

	it("accepts a saved feed timezone the browser does not know, and checks only typed ones", async () => {
		const template = templateSchema.parse({
			...BASE_TEMPLATE,
			publishAt: { from: "date", tz: "UTC+2" },
		});
		const { user, seen } = renderOptions(savedOnOptions(template));
		const tz = screen.getByRole("textbox", { name: "Timezone" });
		expect(tz).toHaveValue("UTC+2");
		expect(tz).not.toHaveAccessibleDescription(described("Use an IANA timezone"));
		expect(next()).toBeEnabled();
		expect(reachable(seen.state, "preview")).toBe(true);
		await user.type(tz, "x");
		expect(tz).toHaveAccessibleDescription(described("Use an IANA timezone"));
		expect(next()).toBeDisabled();
	});

	it("keeps a saved template's own publish date as it is", async () => {
		const template = templateSchema.parse({
			...BASE_TEMPLATE,
			publishAt: { expr: "$now()", tz: "site" },
		});
		const state = run(initialState, [
			{
				type: "sourceReady",
				source: { kind: "upload", uploadId: UPLOAD_ID, label: "feed.csv" },
				sourceBlock: { format: "csv" },
				columns: COLUMNS,
			},
			{ type: "templateLoaded", base: { id: "T1", revision: 1, name: "Feed", template } },
			{ type: "stepChanged", step: "options" },
		]);
		const { user, seen } = renderOptions(state);
		const kept = screen.getByRole("radio", { name: "As the saved template sets it" });
		expect(kept).toBeChecked();
		expect(next()).toBeEnabled();
		await user.click(screen.getByRole("radio", { name: "The same date for every record" }));
		expect(next()).toBeDisabled();
		await user.click(kept);
		expect(next()).toBeEnabled();
		expect(toTemplate(seen.state, ownerOf(seen.state))).toMatchObject({
			publishAt: { expr: "$now()", tz: "site" },
		});
	});

	it("fills in the template name from the source: a URL source's name, an upload's file name", async () => {
		const fromSource = (source: NonNullable<WizardState["source"]>) =>
			run(oneOff(), [
				{ type: "stepChanged", step: "source" },
				{ type: "sourceReady", source, sourceBlock: { format: "json" }, columns: COLUMNS },
				{ type: "stepChanged", step: "options" },
			]);
		const ticked = async (state: WizardState, templates: TemplateSummary[] = []) => {
			const view = renderOptions(state, { templates });
			await view.user.click(screen.getByRole("checkbox", { name: "Save as template" }));
			const name = screen.getByRole("textbox", { name: "Template name" });
			return { view, name };
		};

		const url = await ticked(
			fromSource({ kind: "url", uploadId: UPLOAD_ID, label: "Recipes API", sourceId: "S1" }),
		);
		await waitFor(() => expect(url.name).toHaveValue("Recipes API"));
		expect(url.view.seen.state.options.save).toEqual({ kind: "new", name: "Recipes API" });
		expect(next()).toBeEnabled();
		url.view.unmount();

		// A name taken on the site gets a number.
		const saved = await ticked(
			fromSource({ kind: "saved", uploadId: UPLOAD_ID, label: "Recipes API", sourceId: "S1" }),
			[summary({ name: "Recipes API" }), summary({ id: "T2", name: "Recipes API 2" })],
		);
		await waitFor(() => expect(saved.name).toHaveValue("Recipes API 3"));
		expect(next()).toBeEnabled();
		saved.view.unmount();

		const upload = await ticked(oneOff());
		await waitFor(() => expect(upload.name).toHaveValue("feed"));
		upload.view.unmount();

		// Pasted text has no name to offer.
		const paste = await ticked(
			fromSource({ kind: "paste", uploadId: UPLOAD_ID, label: "Pasted text" }),
		);
		expect(paste.name).toHaveValue("");
		expect(next()).toBeDisabled();
	});

	it("checks the template name against the saved ones as it is typed", async () => {
		const { user, calls } = renderOptions(oneOff(), {
			templates: [summary({ name: "Products", collection: "pages" })],
		});
		await user.click(screen.getByRole("checkbox", { name: "Save as template" }));
		const name = screen.getByRole("textbox", { name: "Template name" });
		await user.clear(name);
		expect(next()).toBeDisabled();
		expect(reason()).toBe("Name the template to save it");
		await user.type(name, "Products");
		await waitFor(() =>
			expect(name).toHaveAccessibleDescription(described("A template with this name exists")),
		);
		expect(next()).toBeDisabled();
		expect(reason()).toBe("A template with this name exists");
		// Every collection's templates: names are unique across the site.
		expect(calls.filter((c) => c.route === "templates/list").map((c) => c.body)).toContainEqual({});
		await user.type(name, " 2");
		expect(screen.queryByText("A template with this name exists")).not.toBeInTheDocument();
		expect(next()).toBeEnabled();
		await user.type(name, " ");
		expect(name).toHaveAccessibleDescription(described("no space at either end"));
		expect(next()).toBeDisabled();
		await user.clear(name);
		await user.type(name, "x".repeat(100));
		expect(next()).toBeEnabled();
		await user.type(name, "x");
		expect(reason()).toBe("Use 1 to 100 characters, with no space at either end");
	});

	it("says the name check is unavailable when the saved templates cannot be listed", async () => {
		const { user } = renderOptions(oneOff(), {
			routes: {
				"templates/list": (body) =>
					Object.keys(body as object).length === 0
						? fail("VALIDATION_ERROR", "Bad request", 400)
						: { items: [], hasMore: false },
			},
		});
		await user.click(screen.getByRole("checkbox", { name: "Save as template" }));
		const name = screen.getByRole("textbox", { name: "Template name" });
		await waitFor(() => expect(name).toHaveAccessibleDescription(described("could not be listed")));
		await user.type(name, "Feed");
		expect(next()).toBeEnabled();
	});

	it("describes the checkboxes by their help lines", async () => {
		const { user } = renderOptions(oneOff());
		expect(screen.getByRole("checkbox", { name: "Save as template" })).toHaveAccessibleDescription(
			described("Saves these settings on Run"),
		);
		await user.click(screen.getByRole("radio", { name: "Update only" }));
		expect(
			screen.getByRole("checkbox", { name: "Never overwrite fields edited in the admin" }),
		).toHaveAccessibleDescription(described("keeps their change"));
	});

	it("goes on to Preview on Next without a request for a one-off run", async () => {
		const { user, seen, calls } = renderOptions(oneOff());
		await user.click(next());
		expect(seen.state.step).toBe("preview");
		expect(calls.some((c) => c.route === "templates/update")).toBe(false);
	});

	it("defaults an edited base template to running without saving", async () => {
		const state = editedBase();
		expect(isEdited(state)).toBe(true);
		const { user, seen, calls } = renderOptions(state);
		expect(
			screen.getByRole("radio", { name: "Run with these changes without saving them" }),
		).toBeChecked();
		expect(screen.getByRole("radio", { name: "Save the changes to Products feed" })).toBeVisible();
		expect(screen.getByRole("radio", { name: "Save as a new template" })).toBeVisible();
		await user.click(next());
		expect(seen.state.step).toBe("preview");
		expect(seen.state.options.save).toEqual({ kind: "none" });
		expect(calls.some((c) => c.route === "templates/update")).toBe(false);
	});

	it("names a new template saved from an edited base", async () => {
		const { user, seen } = renderOptions(editedBase(), {
			templates: [summary({ name: "Products feed", id: "T1" })],
		});
		await user.click(screen.getByRole("radio", { name: "Save as a new template" }));
		const name = screen.getByRole("textbox", { name: "Template name" });
		await user.clear(name);
		await user.type(name, "Products feed");
		await waitFor(() => expect(reason()).toBe("A template with this name exists"));
		await user.type(name, " v2");
		expect(seen.state.options.save).toEqual({ kind: "new", name: "Products feed v2" });
		expect(next()).toBeEnabled();
	});

	it("offers no save choice for an unedited base template", () => {
		const state = run(editedBase(), [{ type: "rowCleared", row: "field:excerpt" }]);
		expect(isEdited(state)).toBe(false);
		renderOptions(state);
		expect(screen.queryByRole("radio", { name: /Save the changes/ })).not.toBeInTheDocument();
		expect(screen.queryByRole("checkbox", { name: "Save as template" })).not.toBeInTheDocument();
	});

	it.each([{ kind: "new", name: "" }, { kind: "update" }] as const)(
		"drops a save choice once the edits that offered it are undone (%o)",
		async (choice) => {
			const state = run(editedBase(), [
				{ type: "optionsChanged", patch: { save: choice } },
				{ type: "rowCleared", row: "field:excerpt" },
			]);
			expect(isEdited(state)).toBe(false);
			const { user, seen, calls } = renderOptions(state);
			expect(next()).toBeEnabled();
			await user.click(next());
			expect(seen.state.step).toBe("preview");
			expect(seen.state.options.save).toEqual({ kind: "none" });
			expect(calls.some((c) => c.route === "templates/update")).toBe(false);
		},
	);

	it("closes Preview to the step bar while the changes are to be saved, until Next saves them", async () => {
		const { user, seen } = renderOptions(editedBase(), {
			routes: {
				"templates/update": (body) => {
					const b = body as { id: string; revision: number; template: unknown };
					return {
						template: {
							...summary({ id: b.id, name: "Products feed", revision: b.revision + 1 }),
							template: templateSchema.parse(b.template),
						},
						check: { problems: [], warnings: [] },
					};
				},
			},
		});
		expect(reachable(seen.state, "preview")).toBe(true);
		await user.click(screen.getByRole("radio", { name: "Save the changes to Products feed" }));
		// The step bar links a step exactly when it is reachable (Task 5's StepBar).
		expect(reachable(seen.state, "preview")).toBe(false);
		expect(reachable(seen.state, "run")).toBe(false);
		// Next is what saves them, so it is not blocked.
		expect(next()).toBeEnabled();
		await user.click(next());
		await waitFor(() => expect(seen.state.step).toBe("preview"));
		expect(reachable(seen.state, "preview")).toBe(true);
	});

	it("saves the changes to the template on Next and keeps its warnings", async () => {
		const { user, seen, calls } = renderOptions(editedBase(), {
			routes: {
				"templates/update": (body) => {
					const b = body as { id: string; revision: number; template: unknown };
					return {
						template: {
							...summary({ id: b.id, name: "Products feed", revision: b.revision + 1 }),
							template: templateSchema.parse(b.template),
						},
						check: { problems: [], warnings: ["The schedule pins revision 3"] },
					};
				},
			},
		});
		await user.click(screen.getByRole("radio", { name: "Save the changes to Products feed" }));
		await user.click(next());
		await waitFor(() => expect(seen.state.step).toBe("preview"));
		const update = calls.filter((c) => c.route === "templates/update");
		expect(update).toHaveLength(1);
		expect(update[0]?.body).toEqual({
			id: "T1",
			revision: 3,
			template: toTemplate(editedBase(), ownerOf(editedBase())),
		});
		expect(seen.state.base).toMatchObject({ id: "T1", revision: 4, name: "Products feed" });
		expect(seen.state.saved).toEqual({ warnings: ["The schedule pins revision 3"] });
		expect(seen.state.options.save).toEqual({ kind: "none" });
		expect(isEdited(seen.state)).toBe(false);
	});

	it("reads the saved templates again once the changes are saved (final review 3)", async () => {
		const { user, seen, calls, queryClient } = renderOptions(editedBase(), {
			routes: {
				"templates/update": (body) => {
					const b = body as { id: string; revision: number; template: unknown };
					return {
						template: {
							...summary({ id: b.id, name: "Products feed", revision: b.revision + 1 }),
							template: templateSchema.parse(b.template),
						},
						check: { problems: [], warnings: [] },
					};
				},
			},
		});
		queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 60_000 } });
		const lists = () => calls.filter((c) => c.route === "templates/list").length;
		// Every name and the collection's owners.
		await waitFor(() => expect(lists()).toBe(2));
		await user.click(screen.getByRole("radio", { name: "Save the changes to Products feed" }));
		await user.click(next());
		await waitFor(() => expect(seen.state.step).toBe("preview"));
		await waitFor(() => expect(lists()).toBe(4));
	});

	it("makes the saved template's own body stale once the changes are saved", async () => {
		const { user, seen, queryClient } = renderOptions(editedBase(), {
			routes: {
				"templates/update": (body) => {
					const b = body as { id: string; revision: number; template: unknown };
					return {
						template: {
							...summary({ id: b.id, name: "Products feed", revision: b.revision + 1 }),
							template: templateSchema.parse(b.template),
						},
						check: { problems: [], warnings: [] },
					};
				},
			},
		});
		// A schedule's Resume or dialog read this body before the save.
		queryClient.setQueryData(queryKeys.template("T1"), { id: "T1", revision: 3 });
		await user.click(screen.getByRole("radio", { name: "Save the changes to Products feed" }));
		await user.click(next());
		await waitFor(() => expect(seen.state.step).toBe("preview"));
		expect(queryClient.getQueryState(queryKeys.template("T1"))?.isInvalidated).toBe(true);
	});

	it("stays on Options with the sentence when the template changed meanwhile", async () => {
		const { user, seen } = renderOptions(editedBase(), {
			routes: {
				"templates/update": () => fail("TEMPLATE_CHANGED", "Revision 3 is stale", 409),
			},
		});
		await user.click(screen.getByRole("radio", { name: "Save the changes to Products feed" }));
		await user.click(next());
		const alert = await screen.findByRole("alert");
		expect(
			within(alert).getByText(
				"Someone else changed this template. Open it again to see their changes.",
			),
		).toBeInTheDocument();
		expect(seen.state.step).toBe("options");
		expect(seen.state.base?.revision).toBe(3);
		expect(next()).toBeEnabled();
	});

	it("refuses an owner outside OWNER_PATTERN", async () => {
		const { user, seen } = renderOptions(oneOff());
		const owner = await openAdvanced(user);
		await user.clear(owner);
		// Pasted whole: only an owner OWNER_PATTERN accepts reaches the draft.
		await user.paste("my owner");
		expect(owner).toHaveAccessibleDescription(described("Use 1 to 100 letters, digits"));
		expect(next()).toBeDisabled();
		expect(seen.state.options.owner).toBeNull();
		await user.clear(owner);
		await user.type(owner, "my-owner");
		expect(owner).not.toHaveAccessibleDescription(described("Use 1 to 100 letters"));
		expect(seen.state.options.owner).toBe("my-owner");
		expect(next()).toBeEnabled();
	});

	it("takes a batch size from 1 to BATCH_SIZE_MAX, empty for the engine's", async () => {
		const { user, seen } = renderOptions(oneOff());
		await openAdvanced(user);
		const batch = screen.getByRole("textbox", { name: "Batch size" });
		await user.type(batch, "501");
		expect(batch).toHaveAccessibleDescription(described("Enter a whole number from 1 to 500"));
		expect(next()).toBeDisabled();
		expect(reason()).toBe("Enter a whole number from 1 to 500");
		await user.clear(batch);
		await user.type(batch, "0");
		expect(next()).toBeDisabled();
		await user.clear(batch);
		await user.type(batch, "2.5");
		expect(next()).toBeDisabled();
		await user.clear(batch);
		await user.type(batch, "500");
		expect(seen.state.options.batchSize).toBe(500);
		expect(next()).toBeEnabled();
		await user.clear(batch);
		expect(seen.state.options.batchSize).toBeNull();
		expect(next()).toBeEnabled();
	});
});

describe("a WordPress source on the Options step (connectors.md §2.18.5, D43)", () => {
	const WARNING =
		"This job publishes WordPress posts. Posts that are private, protected or drafts at the source, now or later, can be published here. Use the wizard's filter and unpublish rule, or keep publish off (on WordPress, map the status to draft).";
	const FILTER = "status = 'publish' and protected = false";
	const BLOG = {
		kind: "saved" as const,
		uploadId: UPLOAD_ID,
		label: "Blog",
		sourceId: "SRC3",
		providerKind: "wordpress",
	};

	/** A one-off draft of a WordPress source's posts, on the Options step. */
	function blog(extra: WizardAction[] = []): WizardState {
		return run(initialState, [
			{ type: "sourceReady", source: BLOG, sourceBlock: { format: "jsonl" }, columns: COLUMNS },
			{ type: "targetChosen", collection: "posts", locale: "en", translationLocale: null },
			{ type: "rowSet", row: "key", mapping: { from: "id" } },
			{ type: "rowSet", row: "field:title", mapping: { from: "title", type: "text" } },
			...extra,
			{ type: "stepChanged", step: "options" },
		]);
	}

	it("defaults the status to draft for a WordPress source, and to publish for another", () => {
		expect(blog().options.status).toBe("draft");
		expect(oneOff().options.status).toBe("publish");
		// A loaded template and a preset start from the source's default too.
		const loaded = run(blog(), [
			{
				type: "templateLoaded",
				base: { id: "T1", revision: 1, name: "Blog", template: BASE_TEMPLATE },
			},
		]);
		expect(loaded.options.status).toBe("draft");
		// Choosing another source puts back its default, unless the status was chosen.
		const other = run(blog(), [
			{
				type: "sourceReady",
				source: { kind: "upload", uploadId: UPLOAD_ID, label: "feed.csv" },
				sourceBlock: { format: "csv" },
				columns: COLUMNS,
			},
		]);
		expect(other.options.status).toBe("publish");
	});

	it("warns once publish is chosen, and the filter and unpublish rule end the warning until the filter is edited", async () => {
		const { user, seen } = renderOptions(blog());
		expect(screen.queryByText(WARNING)).toBeNull();
		await user.click(screen.getByRole("radio", { name: "Publish" }));
		expect(screen.getByText(WARNING)).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Use the filter and unpublish rule" }));
		expect(screen.queryByText(WARNING)).toBeNull();
		const state = seen.state;
		expect(state.options).toMatchObject({
			status: "publish",
			missing: { action: "unpublish", maxPercent: 25 },
			save: { kind: "new" },
		});
		expect(state.wizardFilter).toBe(FILTER);
		expect(toTemplate(state, ownerOf(state))).toMatchObject({
			source: { format: "jsonl", filter: FILTER },
			rules: { owner: ownerOf(state), missing: { action: "unpublish", maxPercent: 25 } },
		});
		expect(templateMarksOf(state)).toEqual({ wizardFilter: true });
		// A filter the user writes, even a stricter one, is no longer the one inserted.
		const edited = reducer(state, {
			type: "sourceBlockChanged",
			sourceBlock: { format: "jsonl", filter: `${FILTER} and type = 'post'` },
			columns: null,
		});
		expect(edited.wizardFilter).toBeNull();
		expect(publishWarnedIn(edited)).toBe(true);
		expect(templateMarksOf(edited)).toEqual({});
	});

	it("dismisses the warning for the loaded template, storing it beside the template", async () => {
		const loaded = run(blog(), [
			{
				type: "templateLoaded",
				base: { id: "T1", revision: 1, name: "Blog", template: BASE_TEMPLATE },
			},
			{ type: "optionsChanged", patch: { status: "publish" } },
			{ type: "stepChanged", step: "options" },
		]);
		const { user, calls, seen } = renderOptions(loaded, {
			routes: { "templates/dismiss-publish-warning": () => ({ dismissed: true }) },
		});
		await user.click(screen.getByRole("button", { name: "Dismiss the warning for this template" }));
		await waitFor(() => expect(screen.queryByText(WARNING)).toBeNull());
		expect(calls.filter((c) => c.route === "templates/dismiss-publish-warning")).toEqual([
			expect.objectContaining({ body: { id: "T1" } }),
		]);
		expect(seen.state.publishWarningDismissed).toBe(true);
	});

	it("dismisses it for a template not saved yet, and says so when the template is saved", async () => {
		const { user, calls, seen } = renderOptions(
			blog([{ type: "optionsChanged", patch: { status: "publish" } }]),
		);
		// A one-off run has no template to store a dismissal for.
		expect(screen.getByText(WARNING)).toBeVisible();
		expect(
			screen.queryByRole("button", { name: "Dismiss the warning for this template" }),
		).toBeNull();
		await user.click(screen.getByRole("checkbox", { name: "Save as template" }));
		await user.click(screen.getByRole("button", { name: "Dismiss the warning for this template" }));
		expect(screen.queryByText(WARNING)).toBeNull();
		expect(calls.some((c) => c.route === "templates/dismiss-publish-warning")).toBe(false);
		expect(templateMarksOf(seen.state)).toEqual({ publishWarningDismissed: true });
	});

	it("doesn't warn for a saved template with the wizard's filter and rule, or dismissed", () => {
		const template = templateSchema.parse({
			...BASE_TEMPLATE,
			source: { format: "jsonl", filter: FILTER },
			rules: { owner: "blog", missing: { action: "unpublish" } },
		});
		const publish: WizardAction = { type: "optionsChanged", patch: { status: "publish" } };
		const withRecord = run(blog(), [
			{
				type: "templateLoaded",
				base: { id: "T1", revision: 1, name: "Blog", template, wizardFilter: FILTER },
			},
			publish,
		]);
		expect(publishWarnedIn(withRecord)).toBe(false);
		const withoutRecord = run(blog(), [
			{ type: "templateLoaded", base: { id: "T1", revision: 1, name: "Blog", template } },
			publish,
		]);
		expect(publishWarnedIn(withoutRecord)).toBe(true);
		const dismissed = run(blog(), [
			{
				type: "templateLoaded",
				base: {
					id: "T1",
					revision: 1,
					name: "Blog",
					template: BASE_TEMPLATE,
					publishWarningDismissed: true,
				},
			},
			publish,
		]);
		expect(publishWarnedIn(dismissed)).toBe(false);
	});
});

describe("a Shopify or WooCommerce source on the Options step (connectors.md §2.18.5, D50)", () => {
	const ADVICE =
		"Use the wizard's filter and unpublish rule, or keep publish off (on WordPress, map the status to draft).";
	const ARTICLES = `This job publishes Shopify articles. Articles that are hidden at the source, now or later, can be published here. ${ADVICE}`;
	const PRODUCTS = `This job publishes WooCommerce products. Products that are private, drafts or pending at the source, now or later, can be published here. ${ADVICE}`;

	/** A one-off draft of a store source's `resource`, on the Options step. */
	function store(providerKind: string, providerResource?: string): WizardState {
		return run(initialState, [
			{
				type: "sourceReady",
				source: {
					kind: "saved",
					uploadId: UPLOAD_ID,
					label: "Store",
					sourceId: "SRC4",
					providerKind,
					...(providerResource === undefined ? {} : { providerResource }),
				},
				sourceBlock: { format: "jsonl" },
				columns: COLUMNS,
			},
			{ type: "targetChosen", collection: "posts", locale: "en", translationLocale: null },
			{ type: "rowSet", row: "key", mapping: { from: "id" } },
			{ type: "rowSet", row: "field:title", mapping: { from: "title", type: "text" } },
			{ type: "stepChanged", step: "options" },
		]);
	}

	it("starts at draft, warns with the resource's words, and inserts its own filter", async () => {
		const articles = store("shopify", "articles");
		expect(articles.options.status).toBe("draft");
		const { user, seen } = renderOptions(articles);
		await user.click(screen.getByRole("radio", { name: "Publish" }));
		expect(screen.getByText(ARTICLES)).toBeVisible();
		expect(screen.getByText("Hidden articles can be published")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Use the filter and unpublish rule" }));
		expect(screen.queryByText(ARTICLES)).toBeNull();
		expect(seen.state.wizardFilter).toBe("isPublished = true");
		expect(seen.state.options.missing).toMatchObject({ action: "unpublish" });
	});

	it("reads WooCommerce products, and a source without a resource, as products", async () => {
		const woo = store("woocommerce");
		const { user, seen } = renderOptions(woo);
		await user.click(screen.getByRole("radio", { name: "Publish" }));
		expect(screen.getByText(PRODUCTS)).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Use the filter and unpublish rule" }));
		expect(seen.state.wizardFilter).toBe("status = 'publish'");
	});

	it("drafts Shopify collections without a warning or a filter to insert", () => {
		const collections = store("shopify", "collections");
		expect(collections.options.status).toBe("draft");
		const publishing = reducer(collections, {
			type: "optionsChanged",
			patch: { status: "publish" },
		});
		expect(publishWarnedIn(publishing)).toBe(false);
		const inserted = reducer(publishing, { type: "publicFilterInserted" });
		expect(inserted.wizardFilter).toBeNull();
		expect(inserted.sourceBlock).toEqual(publishing.sourceBlock);
	});
});

describe("a source that reads drafts on the Options step (connectors.md §2.18.5, D72)", () => {
	const SANITY =
		"This job publishes Sanity documents read with drafts. Drafts and unpublished changes at the source can be published here. Keep publish off, or read published documents only.";
	const NOTION =
		"This job publishes Notion pages read with archived pages. Archived pages at the source can be published here. Keep publish off, or leave archived pages out.";

	/** A one-off draft of a saved provider source with the guard key `providerResource`. */
	function drafts(providerKind: string, providerResource: string): WizardState {
		return run(initialState, [
			{
				type: "sourceReady",
				source: {
					kind: "saved",
					uploadId: UPLOAD_ID,
					label: "CMS",
					sourceId: "SRC5",
					providerKind,
					providerResource,
				},
				sourceBlock: { format: "jsonl" },
				columns: COLUMNS,
			},
			{ type: "targetChosen", collection: "posts", locale: "en", translationLocale: null },
			{ type: "rowSet", row: "key", mapping: { from: "id" } },
			{ type: "rowSet", row: "field:title", mapping: { from: "title", type: "text" } },
			{ type: "stepChanged", step: "options" },
		]);
	}

	it("starts at draft, and warns with the mode's words and no filter to insert", async () => {
		const sanity = drafts("sanity", "mode:drafts");
		expect(sanity.options.status).toBe("draft");
		const { user, seen } = renderOptions(sanity);
		expect(screen.queryByText(SANITY)).toBeNull();
		await user.click(screen.getByRole("radio", { name: "Publish" }));
		expect(seen.state.options.status).toBe("publish");
		expect(screen.getByText(SANITY)).toBeVisible();
		expect(screen.getByText("Drafts can be published")).toBeVisible();
		expect(screen.queryByRole("button", { name: "Use the filter and unpublish rule" })).toBeNull();
		await user.click(screen.getByRole("radio", { name: "Draft" }));
		expect(screen.queryByText(SANITY)).toBeNull();
	});

	it("keeps the warning with an unpublish rule and no filter", () => {
		const notion = reducer(drafts("notion", "mode:drafts"), {
			type: "optionsChanged",
			patch: { status: "publish", missing: { action: "unpublish", maxPercent: 25 } },
		});
		expect(publishWarningIn(notion)?.warning.message).toBe(NOTION);
		const inserted = reducer(notion, { type: "publicFilterInserted" });
		expect(inserted.wizardFilter).toBeNull();
		expect(publishWarnedIn(inserted)).toBe(true);
	});

	it("publishes by default, and never warns, in the source's published mode", () => {
		const published = drafts("sanity", "products");
		expect(published.options.status).toBe("publish");
		expect(publishWarnedIn(published)).toBe(false);
	});
});
