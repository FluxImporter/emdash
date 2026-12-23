import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { LinkButton } from "@cloudflare/kumo";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../src/admin/api.js";
import { HomeProvider } from "../../src/admin/home/Home.js";
import { TemplatesTab } from "../../src/admin/home/templates/TemplatesTab.js";
import { queryKeys } from "../../src/admin/queries.js";
import { MANIFEST } from "./fixtures.js";
import { fail, mockRoutes, type RouteHandler, renderAdmin } from "./harness.js";
import { schedule, templateRow } from "./home-fixtures.js";

const saved = (over: Record<string, unknown> = {}) => ({
	template: { ...templateRow(), template: {}, ...over },
	check: { problems: [], warnings: [] },
});

function show() {
	return renderAdmin(
		<HomeProvider initialTab="templates">
			<TemplatesTab />
		</HomeProvider>,
	);
}

const page = (items: unknown[]) => ({ items, hasMore: false });

/** Opens the template's menu and picks `item` (its accessible name names the row). */
async function pick(user: UserEvent, name: string, item: string) {
	await user.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
	await user.click(await screen.findByRole("menuitem", { name: `${item} ${name}` }));
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("Templates tab", () => {
	it("lists every template with its description under the name, collection and locale, revision and last change", async () => {
		mockRoutes({
			"templates/list": () =>
				page([
					templateRow({ description: "Hourly products", revision: 3, locale: "fr" }),
					templateRow({ id: "T2", name: "Events" }),
				]),
			"schedules/list": () => page([]),
		});
		show();
		const row = (await screen.findByText("Products feed")).closest("tr")!;
		const cells = within(row).getAllByRole("cell");
		expect(cells[0]).toHaveTextContent(/^Products feedHourly products$/);
		expect(cells[1]).toHaveTextContent(/^posts \u00b7 fr$/);
		// Under "Revision", just the number.
		expect(cells[2]).toHaveTextContent(/^3$/);
		expect(cells[3]).toHaveTextContent(/09:00 UTC/);
		expect(row.querySelector("time")).toBeTruthy();
		for (const head of ["Template", "Collection", "Revision", "Last change"]) {
			expect(screen.getByRole("columnheader", { name: head })).toBeTruthy();
		}
		expect(screen.queryByRole("columnheader", { name: "Description" })).toBeNull();
		const events = (await screen.findByText("Events")).closest("tr")!;
		expect(within(events).getByText("No description")).toBeTruthy();
		// The summary line: the count, and what templates are for.
		expect(screen.getByText("2 templates").parentElement).toHaveTextContent(
			/^2 templates · saved mappings you can reuse or share$/,
		);
	});

	it("puts Export, Rename and describe, and Delete in the row's menu, Delete last in the danger colour", async () => {
		mockRoutes({ "templates/list": () => page([templateRow()]), "schedules/list": () => page([]) });
		const { user } = show();
		const trigger = await screen.findByRole("button", { name: "Actions for Products feed" });
		await user.click(trigger);
		const items = await screen.findAllByRole("menuitem");
		expect(items.map((i) => [i.getAttribute("aria-label"), i.textContent])).toEqual([
			["Export Products feed", "Export"],
			["Rename and describe Products feed", "Rename and describe"],
			["Delete Products feed", "Delete"],
		]);
		expect(items[2]).toHaveClass("text-kumo-danger");
		// One visible action besides the menu: Use.
		const row = (await screen.findByText("Products feed")).closest("tr")!;
		expect(within(row).getAllByRole("button")).toEqual([trigger]);
		expect(within(row).getByRole("link", { name: "Use Products feed" })).toHaveTextContent(/^Use$/);
	});

	it("stacks the rows when the tab is narrow", async () => {
		// The width is measured on the tab (ResizeObserver), not the viewport.
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
			width: 460,
		} as DOMRect);
		mockRoutes({
			"templates/list": () => page([templateRow({ revision: 3 })]),
			"schedules/list": () => page([]),
		});
		show();
		const row = (await screen.findByText("Products feed")).closest("li")!;
		expect(row).not.toBeNull();
		expect(screen.queryByRole("table")).toBeNull();
		expect(row).toHaveTextContent(/posts \u00b7 en \u00b7 Rev\. 3 \u00b7 /);
		expect(within(row).getByRole("link", { name: "Use Products feed" })).toBeTruthy();
		expect(within(row).getByRole("button", { name: "Actions for Products feed" })).toBeTruthy();
	});

	it("links Use to the wizard with ?template=", async () => {
		mockRoutes({ "templates/list": () => page([templateRow()]), "schedules/list": () => page([]) });
		show();
		const use = await screen.findByRole("link", { name: "Use Products feed" });
		expect(use.getAttribute("href")).toBe("/_emdash/admin/plugins/fluximporter/import?template=T1");
	});

	it("exports through templates/export and saves the file under its filename", async () => {
		const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
		let download = "";
		// Spied, so the real `URL` is restored after the test.
		const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
		vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
		const original = document.body.append.bind(document.body);
		vi.spyOn(document.body, "append").mockImplementation((...nodes: (Node | string)[]) => {
			for (const n of nodes) if (n instanceof HTMLAnchorElement) download = n.download;
			original(...nodes);
		});
		const { calls } = mockRoutes({
			"templates/list": () => page([templateRow()]),
			"schedules/list": () => page([]),
			"templates/export": () => ({ filename: "products-feed.json", file: { v: 1 } }),
		});
		const { user } = show();
		await pick(user, "Products feed", "Export");
		await waitFor(() => expect(click).toHaveBeenCalled());
		expect(calls.find((c) => c.route === "templates/export")?.body).toEqual({ id: "T1" });
		expect(download).toBe("products-feed.json");
		expect(create).toHaveBeenCalled();
		expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe(
			"Exported Products feed.",
		);
	});

	async function rename(opts: { check?: boolean; failS2?: unknown } = {}) {
		const updateBodies: unknown[] = [];
		const scheduleBodies: unknown[] = [];
		mockRoutes({
			"templates/list": () => page([templateRow({ revision: 3 })]),
			"schedules/list": () =>
				page([
					schedule({ id: "S1", name: "Nightly", revision: 2, enabled: true }),
					schedule({ id: "S2", name: "Hourly", revision: 5, enabled: false }),
					schedule({ id: "S3", name: "Other", templateId: "T9" }),
				]),
			"templates/update": (body) => {
				updateBodies.push(body);
				return saved({ revision: 4, name: "Products feed v2" });
			},
			"schedules/update": (body) => {
				scheduleBodies.push(body);
				if ((body as { id: string }).id === "S2" && opts.failS2 !== undefined)
					return opts.failS2 as Response;
				return { schedule: schedule() };
			},
		});
		const view = show();
		await pick(view.user, "Products feed", "Rename and describe");
		const dialog = await screen.findByRole("dialog");
		const name = within(dialog).getByLabelText("Name");
		await view.user.clear(name);
		await view.user.type(name, "Products feed v2");
		await view.user.type(within(dialog).getByLabelText(/Description/), "Daily");
		if (opts.check === false) await view.user.click(within(dialog).getByRole("checkbox"));
		return { ...view, dialog, updateBodies, scheduleBodies };
	}

	it("renames and describes at the revision, then updates the pinned schedules (Review Focus 4)", async () => {
		const { user, dialog, updateBodies, scheduleBodies } = await rename();
		expect(
			within(dialog).getByText("These schedules run this template: Nightly, Hourly."),
		).toBeTruthy();
		expect(within(dialog).getByText("Enabled schedules will run as you from now on.")).toBeTruthy();
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(scheduleBodies).toHaveLength(2));
		expect(updateBodies).toEqual([
			{ id: "T1", revision: 3, name: "Products feed v2", description: "Daily" },
		]);
		expect(scheduleBodies).toEqual([
			{ id: "S1", revision: 2, templateId: "T1", templateRevision: 4 },
			{ id: "S2", revision: 5, templateId: "T1", templateRevision: 4 },
		]);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe(
			"Saved Products feed v2. Schedules updated: 2.",
		);
	});

	it("makes the renamed template's own body stale", async () => {
		const { user, dialog, queryClient, updateBodies } = await rename({ check: false });
		queryClient.setQueryData(queryKeys.template("T1"), { id: "T1", revision: 3 });
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(updateBodies).toHaveLength(1));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(queryClient.getQueryState(queryKeys.template("T1"))?.isInvalidated).toBe(true);
	});

	it("names a pinned schedule whose update failed, and says it will pause (Review Focus 4)", async () => {
		const { user, dialog } = await rename({
			failS2: fail("SCHEDULE_BUSY", "busy", 409),
		});
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(
			await within(dialog).findByText(/Couldn't update Hourly: .* It will pause at its next run\./),
		).toBeTruthy();
		expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain(
			"Schedules updated: 1. Some schedules could not be updated.",
		);
		expect(screen.getByRole("dialog")).toBeTruthy();
	});

	it("tells the user to edit a schedule whose update needs a missing-entries rule", async () => {
		const { user, dialog } = await rename({
			failS2: fail("MISSING_REQUIRED", "m", 400),
		});
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(
			await within(dialog).findByText(/Couldn't update Hourly: .*edit that schedule/),
		).toBeTruthy();
	});

	it("says the schedules will pause when Also update is unchecked, and updates none", async () => {
		const { user, dialog, scheduleBodies, updateBodies } = await rename({ check: false });
		expect(
			within(dialog).getByText("They will pause at their next run until they are updated."),
		).toBeTruthy();
		expect(within(dialog).queryByText("Enabled schedules will run as you from now on.")).toBeNull();
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(updateBodies).toHaveLength(1));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(scheduleBodies).toEqual([]);
	});

	it("shows TEMPLATE_CHANGED as changed elsewhere, and Reload refetches", async () => {
		let lists = 0;
		mockRoutes({
			"templates/list": () => {
				lists += 1;
				return page([templateRow()]);
			},
			"schedules/list": () => page([]),
			"templates/update": () => fail("TEMPLATE_CHANGED", "x", 409),
		});
		const { user } = show();
		await pick(user, "Products feed", "Rename and describe");
		const dialog = await screen.findByRole("dialog");
		await user.type(within(dialog).getByLabelText(/Description/), "x");
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(await within(dialog).findByText("This template changed elsewhere.")).toBeTruthy();
		await user.click(within(dialog).getByRole("button", { name: "Reload" }));
		await waitFor(() => expect(lists).toBe(2));
	});

	it("refuses to delete a template a schedule runs, naming the schedules", async () => {
		mockRoutes({
			"templates/list": () => page([templateRow()]),
			"schedules/list": () => page([schedule({ id: "S1", name: "Nightly" })]),
			"templates/delete": () => fail("TEMPLATE_IN_USE", "x", 409, { scheduleIds: ["S1"] }),
		});
		const { user } = show();
		await pick(user, "Products feed", "Delete");
		const dialog = await screen.findByRole("dialog");
		expect(
			within(dialog).getByText(
				"Delete the template Products feed? Jobs made from it keep their copy.",
			),
		).toBeTruthy();
		await user.click(within(dialog).getByRole("button", { name: "Delete" }));
		expect(
			await within(dialog).findByText(
				"Nightly run this template. Delete or change those schedules first.",
			),
		).toBeTruthy();
	});

	it("deletes at the row's revision and announces it", async () => {
		const bodies: unknown[] = [];
		mockRoutes({
			"templates/list": () => page([templateRow({ revision: 3 })]),
			"schedules/list": () => page([]),
			"templates/delete": (b) => {
				bodies.push(b);
				return { deleted: true };
			},
		});
		const { user } = show();
		await pick(user, "Products feed", "Delete");
		const dialog = await screen.findByRole("dialog");
		await user.click(within(dialog).getByRole("button", { name: "Delete" }));
		await waitFor(() => expect(bodies).toEqual([{ id: "T1", revision: 3 }]));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe(
			"Deleted Products feed.",
		);
	});

	async function openImport() {
		const bodies: unknown[] = [];
		const answer: { current: unknown } = { current: saved({ name: "Imported feed" }) };
		mockRoutes({
			"templates/list": () => page([templateRow()]),
			"schedules/list": () => page([]),
			"templates/import": (b) => {
				bodies.push(b);
				return answer.current;
			},
		});
		const view = show();
		await view.user.click(await screen.findByRole("button", { name: "Import a template" }));
		const dialog = await screen.findByRole("dialog");
		return { ...view, dialog, bodies, answer };
	}

	it("imports a file with a new name and owner, and shows OWNER_IN_USE and INVALID_FILE in words", async () => {
		const { user, dialog, bodies, answer } = await openImport();
		const file = new File([JSON.stringify({ v: 1 })], "t.json", { type: "application/json" });
		await user.upload(
			within(dialog).getByLabelText("Template file (.json)", { selector: "input" }),
			file,
		);
		await user.type(within(dialog).getByLabelText("New name (optional)"), "Copy");
		const owner = within(dialog).getByLabelText(/Owner/);
		await user.type(owner, "feed:1");
		const go = within(dialog).getByRole("button", { name: "Import" });
		await waitFor(() => expect((go as HTMLButtonElement).disabled).toBe(false));

		answer.current = fail("OWNER_IN_USE", "x", 409);
		await user.click(go);
		expect(
			await within(dialog).findByText(
				/Another template that tracks missing entries already uses this owner/,
			),
		).toBeTruthy();
		expect(document.activeElement).toBe(owner);

		answer.current = fail("INVALID_FILE", "bad file", 400);
		await user.click(go);
		expect(
			await within(dialog).findByText(/This file is not a template that Flux Importer can read/),
		).toBeTruthy();

		answer.current = saved({ name: "Copy" });
		await user.click(go);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies.at(-1)).toEqual({ file: { v: 1 }, name: "Copy", owner: "feed:1" });
		expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe("Imported Copy.");
	});

	it("opens the file chooser from a Browse files button and names the chosen file (Task 16)", async () => {
		const { user, dialog } = await openImport();
		const input = within(dialog).getByLabelText("Template file (.json)", { selector: "input" });
		// The browser's own control has no button look in the admin: kept for its label and file only.
		expect(input).toHaveClass("sr-only");
		expect(input).toHaveAttribute("tabindex", "-1");
		expect(input).toHaveAttribute("aria-hidden", "true");
		const browse = within(dialog).getByRole("button", {
			name: "Template file (.json) Browse files",
		});
		const click = vi.spyOn(input, "click").mockImplementation(() => {});
		await user.click(browse);
		expect(click).toHaveBeenCalledTimes(1);
		click.mockRestore();
		const file = new File([JSON.stringify({ v: 1 })], "products-feed.json", {
			type: "application/json",
		});
		await user.upload(input, file);
		expect(await within(dialog).findByText("Chosen file: products-feed.json")).toBeVisible();
	});

	it("refuses a file that is not JSON or over 2 MiB before sending it", async () => {
		const { user, dialog, bodies } = await openImport();
		const input = within(dialog).getByLabelText("Template file (.json)", { selector: "input" });
		await user.upload(input, new File(["not json"], "t.json", { type: "application/json" }));
		expect(await within(dialog).findByText("This file is not JSON.")).toBeTruthy();
		const big = new File(["{}"], "big.json", { type: "application/json" });
		Object.defineProperty(big, "size", { value: 2_097_153 });
		await user.upload(input, big);
		expect(
			await within(dialog).findByText("This file is over 2 MiB, too large for a template."),
		).toBeTruthy();
		expect(
			(within(dialog).getByRole("button", { name: "Import" }) as HTMLButtonElement).disabled,
		).toBe(true);
		expect(bodies).toEqual([]);
	});

	it("refuses an owner outside the pattern before sending it", async () => {
		const { user, dialog } = await openImport();
		await user.type(within(dialog).getByLabelText(/Owner/), "bad owner");
		expect(await within(dialog).findByText(/An owner is letters, digits/)).toBeTruthy();
	});

	it("sends null for an emptied description, and nothing at all when nothing changed", async () => {
		const bodies: unknown[] = [];
		mockRoutes({
			"templates/list": () => page([templateRow({ description: "Old" })]),
			"schedules/list": () => page([]),
			"templates/update": (b) => {
				bodies.push(b);
				return saved({ revision: 2 });
			},
		});
		const { user } = show();
		const open = async () => {
			await pick(user, "Products feed", "Rename and describe");
			return screen.findByRole("dialog");
		};
		let dialog = await open();
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies).toEqual([]);
		dialog = await open();
		await user.clear(within(dialog).getByLabelText(/Description/));
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(bodies).toEqual([{ id: "T1", revision: 1, description: null }]));
	});

	it("keeps Save disabled while the schedules load, with a named Loader", async () => {
		mockRoutes({
			"templates/list": () => page([templateRow()]),
			"schedules/list": () => new Promise(() => {}),
		});
		const { user } = show();
		await pick(user, "Products feed", "Rename and describe");
		const dialog = await screen.findByRole("dialog");
		expect(within(dialog).getByRole("status", { name: "Checking the schedules" })).toBeTruthy();
		await user.type(within(dialog).getByLabelText(/Description/), "x");
		expect(
			(within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled,
		).toBe(true);
	});

	it("says when the schedules could not be checked, and Try again lists them and enables Save", async () => {
		let n = 0;
		mockRoutes({
			"templates/list": () => page([templateRow()]),
			"schedules/list": () =>
				++n === 1
					? fail("VALIDATION_ERROR", "x", 400)
					: page([schedule({ id: "S1", name: "Nightly" }), schedule({ id: "S2", name: "Hourly" })]),
		});
		const { user } = show();
		await pick(user, "Products feed", "Rename and describe");
		const dialog = await screen.findByRole("dialog");
		expect(
			await within(dialog).findByText(/couldn't check which schedules run this template/i),
		).toBeTruthy();
		await user.type(within(dialog).getByLabelText(/Description/), "x");
		expect(
			(within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled,
		).toBe(true);
		await user.click(within(dialog).getByRole("button", { name: "Try again" }));
		expect(
			await within(dialog).findByText("These schedules run this template: Nightly, Hourly."),
		).toBeTruthy();
		expect(
			(within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled,
		).toBe(false);
	});

	it("offers no Try again after a 403 on the schedules", async () => {
		mockRoutes({
			"templates/list": () => page([templateRow()]),
			"schedules/list": () => fail("FORBIDDEN", "x", 403),
		});
		const { user } = show();
		await pick(user, "Products feed", "Rename and describe");
		const dialog = await screen.findByRole("dialog");
		expect(await within(dialog).findByText(/couldn't check which schedules/i)).toBeTruthy();
		expect(within(dialog).queryByRole("button", { name: "Try again" })).toBeNull();
	});

	it("keeps the newer file when an older read finishes last", async () => {
		const { user, dialog, bodies } = await openImport();
		const input = within(dialog).getByLabelText("Template file (.json)", { selector: "input" });
		// The older file's read ends only when the test says so, after the newer one's.
		let finishOld!: (text: string) => void;
		const oldText = new Promise<string>((r) => {
			finishOld = r;
		});
		const slow = new File(["{}"], "a.json", { type: "application/json" });
		Object.defineProperty(slow, "text", { value: () => oldText });
		await user.upload(input, slow);
		await user.upload(
			input,
			new File([JSON.stringify({ v: "new" })], "b.json", { type: "application/json" }),
		);
		const go = within(dialog).getByRole("button", { name: "Import" });
		await waitFor(() => expect(go).toBeEnabled());
		await act(async () => {
			finishOld(JSON.stringify({ v: "old" }));
			await oldText;
		});
		await user.click(go);
		await waitFor(() => expect(bodies).toEqual([{ file: { v: "new" } }]));
	});

	it("shows the empty state with the pointer to Save as template", async () => {
		mockRoutes({ "templates/list": () => page([]), "schedules/list": () => page([]) });
		show();
		expect(await screen.findByRole("heading", { name: "No templates yet" })).toBeTruthy();
		expect(screen.getByText("Save one from the wizard: Options, Save as template.")).toBeTruthy();
		expect(screen.getByText("0 templates")).toBeTruthy();
		const link = screen.getByRole("link", { name: "Open the wizard" });
		expect(link.getAttribute("href")).toBe("/_emdash/admin/plugins/fluximporter/import");
		// A button look, but secondary: New import on the home is the page's only primary button.
		const { container } = render(
			<LinkButton variant="secondary" href="/x">
				x
			</LinkButton>,
		);
		expect(link.className).toBe((container.firstElementChild as HTMLElement).className);
	});

	it("offers no Try again after a 403 on the list", async () => {
		mockRoutes({
			"templates/list": () => fail("FORBIDDEN", "Insufficient permissions", 403),
			"schedules/list": () => page([]),
		});
		show();
		expect(await screen.findByText("Only administrators can import.")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
	});

	it("shows a load failure with Try again", async () => {
		let n = 0;
		mockRoutes({
			"templates/list": () =>
				++n === 1 ? fail("VALIDATION_ERROR", "x", 400) : page([templateRow()]),
			"schedules/list": () => page([]),
		});
		const { user } = show();
		expect(await screen.findByText("Templates could not be loaded.")).toBeTruthy();
		expect(
			screen.getByText(
				"The request was not valid. Check your entries and try again. Your imports are not affected.",
			),
		).toBeTruthy();
		// Importing a file needs no list: the action stays.
		expect(screen.getByRole("button", { name: "Import a template" })).toBeTruthy();
		await user.click(await screen.findByRole("button", { name: "Try again" }));
		expect(await screen.findByText("Products feed")).toBeTruthy();
	});
});

/** `sites/dev`'s manifest with a `books` collection and its two taxonomies. */
const BOOKS_SITE = (() => {
	const m = MANIFEST as { collections: object; taxonomies: object[] };
	const taxonomy = (name: string, label: string) => ({
		id: `taxdef_${name}`,
		name,
		label,
		labelSingular: label,
		hierarchical: false,
		collections: ["books"],
		locale: "en",
		translationGroup: `taxdef_${name}`,
	});
	return {
		...m,
		collections: {
			...m.collections,
			books: { label: "Books", labelSingular: "Book", supports: [], fields: {} },
		},
		taxonomies: [...m.taxonomies, taxonomy("genre", "Genres"), taxonomy("format", "Formats")],
	};
})();

const bookField = (slug: string, label: string, type: string, sortOrder: number) => ({
	id: `F_${slug}`,
	slug,
	label,
	type,
	required: false,
	sortOrder,
	translatable: true,
});

/** `GET /_emdash/api/schema/collections/books?includeFields=true`'s `data`. */
const BOOKS = {
	item: {
		slug: "books",
		label: "Books",
		fields: [
			bookField("title", "Title", "string", 0),
			bookField("price", "Price", "number", 1),
			bookField("summary", "Summary", "text", 2),
		],
	},
};

/** A file WordPress wrote: two mappings, no collection or locale. */
const WP_FILE = {
	format: "fluximporter.template",
	formatVersion: 1,
	exportedAt: "2026-11-30T12:00:00.000Z",
	generator: { plugin: "flux-importer", version: "1.0.0" },
	name: "Books from WordPress",
	template: {
		version: 1,
		source: { format: "csv" },
		target: { entity: "post", postType: "book" },
		key: { from: "isbn" },
		fields: {
			post_title: { type: "text", from: "title" },
			"meta:price": { type: "number", from: "price" },
		},
	},
};

const WP_NEEDS = {
	collection: true,
	locale: true,
	fields: [
		{ key: "post_title", type: "text", reason: "remap" },
		{ key: "meta:price", type: "number", reason: "remap" },
	],
	taxonomies: [],
	updateFields: null,
};

/** The shared fixtures: the WordPress-made books template and its pinned re-map. */
const fixtures = resolve(import.meta.dirname, "../../../../docs/shared/fixtures/templates");
const readFixture = (name: string): unknown =>
	JSON.parse(readFileSync(resolve(fixtures, name), "utf8"));

/** Opens the select named `name` and picks `option`. */
async function choose(user: UserEvent, name: string | RegExp, option: string) {
	await user.click(screen.getByRole("combobox", { name }));
	const listbox = await screen.findByRole("listbox");
	await user.click(within(listbox).getByRole("option", { name: option }));
	await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
}

describe("The Import template dialog's re-map step", () => {
	/**
	 * Opens Import a template, picks `file` and imports it: without `remap` the route answers
	 * `REMAP_REQUIRED` with `needs`, with one it saves. Resolves once the re-map step shows.
	 */
	async function remapStep(
		file: unknown,
		needs: unknown,
		routes: Record<string, RouteHandler> = {},
		firstChoice = "Collection",
	) {
		const bodies: unknown[] = [];
		const spy = vi.spyOn(api, "importTemplate");
		mockRoutes({
			"templates/list": () => page([]),
			"schedules/list": () => page([]),
			"GET manifest": () => BOOKS_SITE,
			"GET collection:books": () => BOOKS,
			"templates/import": (b) => {
				bodies.push(b);
				if ((b as { remap?: unknown }).remap === undefined) {
					return fail("REMAP_REQUIRED", "This template needs a collection", 409, needs);
				}
				return saved({ name: "Books from WordPress" });
			},
			...routes,
		});
		const view = show();
		await view.user.click(await screen.findByRole("button", { name: "Import a template" }));
		const dialog = await screen.findByRole("dialog");
		await view.user.upload(
			within(dialog).getByLabelText("Template file (.json)", { selector: "input" }),
			new File([JSON.stringify(file)], "books.json", { type: "application/json" }),
		);
		const go = within(dialog).getByRole("button", { name: "Import" });
		await waitFor(() => expect(go).toBeEnabled());
		await view.user.click(go);
		await screen.findByRole("heading", { name: "Re-map this template" });
		await screen.findByRole("combobox", { name: firstChoice });
		return { ...view, dialog, bodies, spy };
	}

	it("shows the re-map step for a WordPress template", async () => {
		await remapStep(WP_FILE, WP_NEEDS);
		expect(screen.getByRole("heading", { name: "Re-map this template" })).toBeVisible();
		expect(
			screen.getByText(
				"This template was made for another site or platform. Choose where each mapping goes on this site.",
			),
		).toBeVisible();
	});

	it("asks for collection and locale, then a field per mapping", async () => {
		const { user } = await remapStep(WP_FILE, WP_NEEDS);
		expect(screen.getByRole("combobox", { name: "Locale" })).toBeVisible();
		// No field choice before the collection is known.
		expect(screen.queryAllByRole("combobox", { name: /Field for/ })).toHaveLength(0);
		await choose(user, "Collection", "Books");
		await screen.findByRole("combobox", { name: "Field for post_title" });
		expect(screen.getAllByRole("combobox", { name: /Field for/ })).toHaveLength(2);
		expect(screen.getByRole("combobox", { name: "Field for meta:price" })).toBeVisible();
	});

	it("offers only the collection's fields and Drop, and never a field already chosen", async () => {
		const { user } = await remapStep(WP_FILE, WP_NEEDS);
		await choose(user, "Collection", "Books");
		await choose(user, "Field for post_title", "Title");
		await user.click(screen.getByRole("combobox", { name: "Field for meta:price" }));
		const listbox = await screen.findByRole("listbox");
		const options = within(listbox).getAllByRole("option");
		expect(options.map((o) => o.textContent)).toEqual([
			"Title",
			"Price",
			"Summary",
			"Drop this mapping",
		]);
		expect(within(listbox).getByRole("option", { name: "Title" })).toHaveAttribute(
			"aria-disabled",
			"true",
		);
		expect(within(listbox).getByRole("option", { name: "Price" })).not.toHaveAttribute(
			"aria-disabled",
			"true",
		);
	});

	it("offers Drop and Text from a column for a blocks mapping", async () => {
		const file = {
			...WP_FILE,
			template: {
				...WP_FILE.template,
				fields: {
					...WP_FILE.template.fields,
					post_content: { type: "blocks", layout: { pattern: "42" } },
				},
			},
		};
		const needs = {
			...WP_NEEDS,
			fields: [...WP_NEEDS.fields, { key: "post_content", type: "blocks", reason: "blocks" }],
		};
		const { user, spy } = await remapStep(file, needs);
		await choose(user, "Collection", "Books");
		expect(await screen.findByText("Block layouts are WordPress-only.")).toBeVisible();
		await user.click(await screen.findByRole("combobox", { name: "Replace post_content" }));
		expect(screen.getByRole("option", { name: "Drop this mapping" })).toBeInTheDocument();
		expect(screen.getByRole("option", { name: "Text from a column" })).toBeInTheDocument();
		await user.click(screen.getByRole("option", { name: "Text from a column" }));
		await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
		await choose(user, "Field for post_title", "Title");
		await choose(user, "Field for meta:price", "Price");
		await choose(user, "Field for post_content", "Summary");
		await user.type(screen.getByRole("textbox", { name: "Column for post_content" }), "blurb");
		await user.click(screen.getByRole("button", { name: "Import" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(spy).toHaveBeenLastCalledWith(
			expect.objectContaining({
				remap: {
					collection: "books",
					locale: "en",
					fields: {
						post_title: "title",
						"meta:price": "price",
						post_content: { to: "summary", mapping: { type: "text", from: "blurb" } },
					},
				},
			}),
		);
	});

	it("asks which fields to update when every updateFields entry is dropped", async () => {
		const file = readFixture("wordpress-books-csv.json");
		const { needs } = readFixture("wordpress-books-csv.remap.json") as { needs: unknown };
		const { user, spy } = await remapStep(file, needs);
		await choose(user, "Collection", "Books");
		await choose(user, "Field for post_title", "Title");
		await choose(user, "Field for meta:price", "Drop this mapping");
		await choose(user, "Field for post_excerpt", "Summary");
		expect(screen.queryByRole("group", { name: "Fields to update" })).toBeNull();
		await choose(user, "Taxonomy for book-format", "Drop this taxonomy");
		const group = screen.getByRole("group", { name: "Fields to update" });
		expect(group).toBeVisible();
		// The re-mapped template's mapping names: its fields, slug and kept taxonomies.
		expect(
			within(group)
				.getAllByRole("checkbox")
				.map((c) => c.getAttribute("aria-label") ?? c.closest("label")?.textContent),
		).toEqual(["Title", "Summary", "Slug", "Genres"]);
		const go = screen.getByRole("button", { name: "Import" });
		expect(go).toBeDisabled();
		await user.click(within(group).getByRole("checkbox", { name: "Summary" }));
		await waitFor(() => expect(go).toBeEnabled());
		await user.click(go);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(spy).toHaveBeenLastCalledWith(
			expect.objectContaining({
				remap: {
					collection: "books",
					locale: "en",
					fields: { post_title: "title", "meta:price": null, post_excerpt: "summary" },
					taxonomies: { "book-format": null },
					updateFields: ["summary"],
				},
			}),
		);
	});

	it("sends the remap and announces the import", async () => {
		const { user, spy, bodies } = await remapStep(WP_FILE, WP_NEEDS);
		await choose(user, "Collection", "Books");
		await choose(user, "Field for post_title", "Title");
		await choose(user, "Field for meta:price", "Price");
		await user.click(screen.getByRole("button", { name: "Import" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(spy).toHaveBeenLastCalledWith(
			expect.objectContaining({
				remap: {
					collection: "books",
					locale: "en",
					fields: { post_title: "title", "meta:price": "price" },
				},
			}),
		);
		// The same file, sent again with the answers.
		expect(bodies).toHaveLength(2);
		expect((bodies[1] as { file: unknown }).file).toEqual(WP_FILE);
		expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe(
			"Imported Books from WordPress.",
		);
	});

	it("answers the shared fixture with its pinned re-map", async () => {
		const file = readFixture("wordpress-books-csv.json");
		const pinned = readFixture("wordpress-books-csv.remap.json") as {
			needs: unknown;
			remap: unknown;
		};
		const { user, spy } = await remapStep(file, pinned.needs);
		await choose(user, "Collection", "Books");
		await choose(user, "Field for post_title", "Title");
		await choose(user, "Field for meta:price", "Price");
		await choose(user, "Field for post_excerpt", "Drop this mapping");
		// genre passes EmDash's name rule, so it stays and its name is taken.
		await user.click(screen.getByRole("combobox", { name: "Taxonomy for book-format" }));
		const listbox = await screen.findByRole("listbox");
		expect(within(listbox).getByRole("option", { name: "Genres" })).toHaveAttribute(
			"aria-disabled",
			"true",
		);
		await user.click(within(listbox).getByRole("option", { name: "Formats" }));
		await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
		expect(screen.queryByRole("group", { name: "Fields to update" })).toBeNull();
		await user.click(screen.getByRole("button", { name: "Import" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ remap: pinned.remap }));
	});

	it("keeps Import disabled until every listed need is answered", async () => {
		const { user } = await remapStep(WP_FILE, WP_NEEDS);
		const go = screen.getByRole("button", { name: "Import" });
		expect(go).toBeDisabled();
		await choose(user, "Collection", "Books");
		await choose(user, "Field for post_title", "Title");
		expect(go).toBeDisabled();
		await choose(user, "Field for meta:price", "Drop this mapping");
		await waitFor(() => expect(go).toBeEnabled());
	});

	it("shows the server's refusal of the re-map, with its problems", async () => {
		const { user } = await remapStep(WP_FILE, WP_NEEDS, {
			"templates/import": (b) =>
				(b as { remap?: unknown }).remap === undefined
					? fail("REMAP_REQUIRED", "x", 409, WP_NEEDS)
					: fail("VALIDATION_ERROR", "bad", 400, {
							problems: ['remap.fields.post_titel: the template maps no field "post_titel"'],
						}),
		});
		await choose(user, "Collection", "Books");
		await choose(user, "Field for post_title", "Title");
		await choose(user, "Field for meta:price", "Price");
		await user.click(screen.getByRole("button", { name: "Import" }));
		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent(/The request was not valid/);
		expect(alert).toHaveTextContent(/the template maps no field "post_titel"/);
		expect(screen.getByRole("dialog")).toBeTruthy();
	});

	it("goes back to the file with Back, keeping the file", async () => {
		const { user, dialog } = await remapStep(WP_FILE, WP_NEEDS);
		await user.click(screen.getByRole("button", { name: "Back" }));
		expect(await within(dialog).findByText("Chosen file: books.json")).toBeVisible();
		expect(screen.queryByRole("heading", { name: "Re-map this template" })).toBeNull();
		expect(within(dialog).getByRole("button", { name: "Import" })).toBeEnabled();
	});

	it("keeps focus in the dialog and on the first empty choice", async () => {
		const { dialog } = await remapStep(WP_FILE, WP_NEEDS);
		await waitFor(() =>
			expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Collection" })),
		);
		expect(dialog.contains(document.activeElement)).toBe(true);
	});

	it("starts at the first field when the collection and locale are known", async () => {
		const file = {
			...WP_FILE,
			template: { ...WP_FILE.template, collection: "books", locale: "en" },
		};
		const needs = { ...WP_NEEDS, collection: false, locale: false };
		const spy = vi.spyOn(api, "importTemplate");
		mockRoutes({
			"templates/list": () => page([]),
			"schedules/list": () => page([]),
			"GET manifest": () => BOOKS_SITE,
			"GET collection:books": () => BOOKS,
			"templates/import": (b) =>
				(b as { remap?: unknown }).remap === undefined
					? fail("REMAP_REQUIRED", "x", 409, needs)
					: saved({ name: "Books" }),
		});
		const { user } = show();
		await user.click(await screen.findByRole("button", { name: "Import a template" }));
		const dialog = await screen.findByRole("dialog");
		await user.upload(
			within(dialog).getByLabelText("Template file (.json)", { selector: "input" }),
			new File([JSON.stringify(file)], "books.json", { type: "application/json" }),
		);
		const go = within(dialog).getByRole("button", { name: "Import" });
		await waitFor(() => expect(go).toBeEnabled());
		await user.click(go);
		const first = await screen.findByRole("combobox", { name: "Field for post_title" });
		expect(screen.queryByRole("combobox", { name: "Collection" })).toBeNull();
		expect(screen.queryByRole("combobox", { name: "Locale" })).toBeNull();
		await waitFor(() => expect(document.activeElement).toBe(first));
		await choose(user, "Field for post_title", "Title");
		await choose(user, "Field for meta:price", "Price");
		await user.click(screen.getByRole("button", { name: "Import" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(spy).toHaveBeenLastCalledWith(
			expect.objectContaining({
				remap: {
					collection: "books",
					locale: "en",
					fields: { post_title: "title", "meta:price": "price" },
				},
			}),
		);
	});

	/** `WP_FILE` with a `blocks` mapping for `post_content`, and what the import asks of it. */
	const BLOCKS_FILE = {
		...WP_FILE,
		template: {
			...WP_FILE.template,
			fields: {
				...WP_FILE.template.fields,
				post_content: { type: "blocks", layout: { pattern: "42" } },
			},
		},
	};
	const BLOCKS_NEEDS = {
		...WP_NEEDS,
		fields: [...WP_NEEDS.fields, { key: "post_content", type: "blocks", reason: "blocks" }],
	};

	it("forgets a blocks mapping's field and column when its choice changes, so no field is chosen twice", async () => {
		const { user } = await remapStep(BLOCKS_FILE, BLOCKS_NEEDS);
		await choose(user, "Collection", "Books");
		await choose(user, "Field for meta:price", "Price");
		// 1. post_content: Text from a column, into Summary, from "blurb".
		await choose(user, "Replace post_content", "Text from a column");
		await choose(user, "Field for post_content", "Summary");
		await user.type(screen.getByRole("textbox", { name: "Column for post_content" }), "blurb");
		// 2. post_content: Drop, so Summary is free.
		await choose(user, "Replace post_content", "Drop this mapping");
		// 3. post_title: Summary.
		await choose(user, "Field for post_title", "Summary");
		// 4. post_content: Text from a column again. The old Summary and column don't come back.
		await choose(user, "Replace post_content", "Text from a column");
		const to = screen.getByRole("combobox", { name: "Field for post_content" });
		expect(to).toHaveTextContent("Choose a field");
		expect(screen.getByRole("textbox", { name: "Column for post_content" })).toHaveValue("");
		expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
		await user.click(to);
		const listbox = await screen.findByRole("listbox");
		expect(within(listbox).getByRole("option", { name: "Summary" })).toHaveAttribute(
			"aria-disabled",
			"true",
		);
	});

	it("labels the Column box where it can be seen", async () => {
		const { user } = await remapStep(BLOCKS_FILE, BLOCKS_NEEDS);
		await choose(user, "Collection", "Books");
		await choose(user, "Replace post_content", "Text from a column");
		const column = screen.getByRole("textbox", { name: "Column for post_content" });
		const label = document.querySelector(`label[for="${column.id}"]`);
		expect(label).toHaveTextContent("Column for post_content");
		expect(label).toBeVisible();
	});

	it("goes back to the name on a name clash after the re-map, then resends the same remap", async () => {
		let n = 0;
		const bodies: unknown[] = [];
		const { user, dialog, spy } = await remapStep(WP_FILE, WP_NEEDS, {
			"templates/import": (b) => {
				bodies.push(b);
				if ((b as { remap?: unknown }).remap === undefined) {
					return fail("REMAP_REQUIRED", "x", 409, WP_NEEDS);
				}
				return ++n === 1
					? fail("NAME_TAKEN", "A template named Books from WordPress exists", 409)
					: saved({ name: "Books 2" });
			},
		});
		await choose(user, "Collection", "Books");
		await choose(user, "Field for post_title", "Title");
		await choose(user, "Field for meta:price", "Price");
		await user.click(screen.getByRole("button", { name: "Import" }));
		// Back on the file step, with the error, the answers kept and the name focused.
		const name = await within(dialog).findByLabelText("New name (optional)");
		expect(within(dialog).getByRole("alert")).toHaveTextContent(/name/i);
		expect(within(dialog).getByText("Your re-map answers are kept.")).toBeVisible();
		await waitFor(() => expect(document.activeElement).toBe(name));
		await user.type(name, "Books 2");
		await user.click(within(dialog).getByRole("button", { name: "Import" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		const remap = {
			collection: "books",
			locale: "en",
			fields: { post_title: "title", "meta:price": "price" },
		};
		expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Books 2", remap }));
		expect(bodies.slice(1)).toEqual([
			{ file: WP_FILE, remap },
			{ file: WP_FILE, name: "Books 2", remap },
		]);
	});

	it("keeps the answers across Back, and Edit the re-map shows them again", async () => {
		const { user, dialog } = await remapStep(WP_FILE, WP_NEEDS);
		await choose(user, "Collection", "Books");
		await choose(user, "Field for post_title", "Title");
		await user.click(screen.getByRole("button", { name: "Back" }));
		await user.click(await within(dialog).findByRole("button", { name: "Edit the re-map" }));
		expect(await screen.findByRole("combobox", { name: "Field for post_title" })).toHaveTextContent(
			"Title",
		);
		expect(screen.getByRole("combobox", { name: "Collection" })).toHaveTextContent("Books");
		// Import from the file step asks again, and the step comes back with the same answers.
		await user.click(screen.getByRole("button", { name: "Back" }));
		await user.click(within(dialog).getByRole("button", { name: "Import" }));
		expect(await screen.findByRole("combobox", { name: "Field for post_title" })).toHaveTextContent(
			"Title",
		);
	});

	it("asks for the collection when the template's own doesn't exist on this site", async () => {
		const file = {
			...WP_FILE,
			template: { ...WP_FILE.template, collection: "gone", locale: "en" },
		};
		const needs = { ...WP_NEEDS, collection: false, locale: false };
		const { user } = await remapStep(file, needs);
		await choose(user, "Collection", "Books");
		await choose(user, "Field for post_title", "Title");
		await choose(user, "Field for meta:price", "Price");
		expect(screen.getByRole("button", { name: "Import" })).toBeEnabled();
	});

	it("focuses the first choice when none starts empty", async () => {
		const file = { ...WP_FILE, template: { ...WP_FILE.template, collection: "books" } };
		const needs = { ...WP_NEEDS, collection: false, locale: true, fields: [] };
		const { dialog } = await remapStep(file, needs, {}, "Locale");
		await waitFor(() =>
			expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Locale" })),
		);
		expect(dialog.contains(document.activeElement)).toBe(true);
	});

	describe("child maps (template-format.md §6, Task 42)", () => {
		const COURSES_SITE = {
			...BOOKS_SITE,
			collections: {
				...BOOKS_SITE.collections,
				courses: { label: "Courses", labelSingular: "Course", supports: [], fields: {} },
				sessions: { label: "Sessions", labelSingular: "Session", supports: [], fields: {} },
			},
		};
		const reference = (slug: string, label: string, target: string, sortOrder: number) => ({
			...bookField(slug, label, "reference", sortOrder),
			validation: { targetCollection: target, relation: `${slug}_rel` },
		});
		const routes = {
			"GET manifest": () => COURSES_SITE,
			"GET collection:courses": () => ({
				item: {
					slug: "courses",
					label: "Courses",
					fields: [bookField("title", "Title", "string", 0)],
				},
			}),
			"GET collection:sessions": () => ({
				item: {
					slug: "sessions",
					label: "Sessions",
					fields: [
						bookField("title", "Title", "string", 0),
						bookField("starts_at", "Starts at", "datetime", 1),
						bookField("seats", "Seats", "number", 2),
						reference("course", "Course", "courses", 3),
						// Links to books: never the parent link of a course's sessions.
						reference("book", "Book", "books", 4),
					],
				},
			}),
		};
		const file = readFixture("wordpress-courses-json.json");
		const pinned = readFixture("wordpress-courses-json.remap.json") as {
			needs: unknown;
			remap: unknown;
		};

		it("answers the courses fixture with its pinned re-map, children included", async () => {
			const { user, spy } = await remapStep(file, pinned.needs, routes);
			await choose(user, "Collection", "Courses");
			await choose(user, "Field for post_title", "Title");
			const group = screen.getByRole("group", { name: "Child records sessions" });
			const go = screen.getByRole("button", { name: "Import" });
			expect(go).toBeDisabled();
			// The parent's collection isn't offered for its children.
			await user.click(within(group).getByRole("combobox", { name: "Import children as" }));
			const listbox = await screen.findByRole("listbox");
			expect(within(listbox).queryByRole("option", { name: "Courses" })).toBeNull();
			await user.click(within(listbox).getByRole("option", { name: "Sessions" }));
			await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
			await within(group).findByRole("combobox", { name: "Child field for meta:seats" });
			await user.click(within(group).getByRole("combobox", { name: "Link to the parent through" }));
			const links = await screen.findByRole("listbox");
			expect(
				within(links)
					.getAllByRole("option")
					.map((o) => o.textContent),
			).toEqual(["Course"]);
			await user.click(within(links).getByRole("option", { name: "Course" }));
			await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
			await choose(user, "Child field for post_title", "Title");
			await choose(user, "Child field for meta:starts_at", "Starts at");
			expect(go).toBeDisabled();
			await choose(user, "Child field for meta:seats", "Seats");
			expect(go).toBeEnabled();
			await user.click(go);
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ remap: pinned.remap }));
		});

		it("focuses a child map's first question when only it is left (review Minor 12)", async () => {
			const wp = file as { template: object };
			const own = { ...wp, template: { ...wp.template, collection: "courses" } };
			const needs = { ...(pinned.needs as object), collection: false, fields: [] };
			await remapStep(own, needs, routes, "Import children as");
			const group = await screen.findByRole("group", { name: "Child records sessions" });
			await waitFor(() =>
				expect(document.activeElement).toBe(
					within(group).getByRole("combobox", { name: "Import children as" }),
				),
			);
		});

		it("never offers one map's collection to another", async () => {
			const wp = file as { template: { children: Record<string, unknown> } };
			const two = {
				...wp,
				template: {
					...wp.template,
					children: { ...wp.template.children, tutors: wp.template.children.sessions },
				},
			};
			const base = pinned.needs as { children: Record<string, unknown> };
			const needs = { ...base, children: { ...base.children, tutors: base.children.sessions } };
			const { user } = await remapStep(two, needs, routes);
			await choose(user, "Collection", "Courses");
			const sessions = screen.getByRole("group", { name: "Child records sessions" });
			const tutors = screen.getByRole("group", { name: "Child records tutors" });
			await user.click(within(sessions).getByRole("combobox", { name: "Import children as" }));
			await user.click(
				within(await screen.findByRole("listbox")).getByRole("option", { name: "Sessions" }),
			);
			await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
			await user.click(within(tutors).getByRole("combobox", { name: "Import children as" }));
			const listbox = await screen.findByRole("listbox");
			expect(within(listbox).queryByRole("option", { name: "Sessions" })).toBeNull();
			expect(within(listbox).getByRole("option", { name: "Books" })).toBeVisible();
		});

		it("drops a child map", async () => {
			const { user, spy } = await remapStep(file, pinned.needs, routes);
			await choose(user, "Collection", "Courses");
			await choose(user, "Field for post_title", "Title");
			await choose(user, "Import children as", "Leave these child records out");
			expect(screen.queryByRole("combobox", { name: "Link to the parent through" })).toBeNull();
			await user.click(screen.getByRole("button", { name: "Import" }));
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			expect(spy).toHaveBeenLastCalledWith(
				expect.objectContaining({
					remap: {
						collection: "courses",
						locale: "en",
						fields: { post_title: "title" },
						children: { sessions: null },
					},
				}),
			);
		});
	});

	it("keeps focus on Import while the re-map is sent", async () => {
		let answer!: (value: unknown) => void;
		const { user } = await remapStep(WP_FILE, WP_NEEDS, {
			"templates/import": (b) =>
				(b as { remap?: unknown }).remap === undefined
					? fail("REMAP_REQUIRED", "x", 409, WP_NEEDS)
					: new Promise((r) => {
							answer = r;
						}),
		});
		await choose(user, "Collection", "Books");
		await choose(user, "Field for post_title", "Title");
		await choose(user, "Field for meta:price", "Price");
		const go = screen.getByRole("button", { name: "Import" });
		await user.click(go);
		await waitFor(() => expect(go).toHaveAttribute("aria-busy", "true"));
		expect(document.activeElement).toBe(go);
		expect(go).toHaveAttribute("aria-disabled", "true");
		await act(async () => answer(saved({ name: "Books" })));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});
});
