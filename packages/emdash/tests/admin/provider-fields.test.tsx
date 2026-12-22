import { configure, getConfig, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	initialValues,
	ProviderFields,
	type ProviderValues,
	pickerRequest,
	providerReady,
	providerSave,
} from "../../src/admin/home/sources/ProviderFields.js";
import type { ProviderForm } from "../../src/sources/provider.js";
import { fail, mockRoutes, type RouteHandler, renderAdmin } from "./harness.js";

const AIRTABLE: ProviderForm = {
	label: "Airtable",
	format: "jsonl",
	fields: [
		{ name: "token", label: "Token", type: "secret", required: true },
		{
			name: "base",
			label: "Base",
			type: "choice",
			required: true,
			choices: { route: "pro/airtable/bases", after: ["token"] },
		},
		{
			name: "table",
			label: "Table",
			type: "choice",
			required: true,
			choices: { route: "pro/airtable/tables", after: ["token", "base"] },
		},
	],
};

const SHEETS: ProviderForm = {
	label: "Google Sheets",
	format: "jsonl",
	fields: [
		{ name: "spreadsheet", label: "Spreadsheet", type: "text", required: true },
		{
			name: "headerRow",
			label: "Header row",
			type: "choice",
			choices: { route: "pro/google-sheets/rows", after: ["spreadsheet"], valueType: "number" },
		},
		{ name: "apiKey", label: "API key", type: "secret" },
	],
};

const BASES = {
	items: [
		{ value: "appAAAAAAAAAAAAAA", label: "Shop" },
		{ value: "appBBBBBBBBBBBBBB", label: "Blog" },
	],
};

/** The form in a parent that keeps its values, as the source dialog does. */
function setup(
	form: ProviderForm,
	table: Record<string, RouteHandler>,
	stored?: Record<string, unknown>,
) {
	const routes = mockRoutes(table);
	const seen: { values: ProviderValues } = { values: initialValues(form, stored) };
	function Harness() {
		const [values, setValues] = useState(seen.values);
		seen.values = values;
		return <ProviderFields form={form} values={values} stored={stored} onChange={setValues} />;
	}
	const view = renderAdmin(<Harness />);
	return { ...routes, ...view, seen };
}

const picks = (calls: { route: string; body: unknown }[], route: string) =>
	calls.filter((c) => c.route === route).map((c) => c.body);

describe("ProviderFields: choice fields (connectors.md section 2.8)", () => {
	// Each request waits out the 400 ms pause, and some tests make two in a row: allow for a busy
	// machine rather than the default 1 s.
	const { asyncUtilTimeout } = getConfig();
	beforeAll(() => configure({ asyncUtilTimeout: 4000 }));
	afterAll(() => configure({ asyncUtilTimeout }));

	it("asks the choice route once its after fields and secret have values, and lists the items", async () => {
		const { user, calls } = setup(AIRTABLE, {
			"pro/airtable/bases": () => ({ ...BASES, notice: "Bases the token can read." }),
		});
		const base = screen.getByRole("combobox", { name: "Base" });
		// Nothing is asked before the token has a value.
		expect(base).toHaveAccessibleDescription("Fill in Token first.");
		expect(picks(calls, "pro/airtable/bases")).toEqual([]);
		await user.type(screen.getByLabelText("Token"), "pat123.secret");
		await waitFor(() =>
			expect(picks(calls, "pro/airtable/bases").at(-1)).toEqual({
				config: {},
				secrets: { token: "pat123.secret" },
			}),
		);
		expect(await screen.findByText("Bases the token can read.")).toBeVisible();
		// The notice describes the select, so a screen reader reads it with the field.
		expect(screen.getByRole("combobox", { name: "Base" })).toHaveAccessibleDescription(
			"Bases the token can read.",
		);
		await user.click(screen.getByRole("combobox", { name: "Base" }));
		expect(await screen.findByRole("option", { name: "Shop" })).toBeVisible();
		expect(screen.getByRole("option", { name: "Blog" })).toBeVisible();
		// The table picker waits for the base.
		expect(picks(calls, "pro/airtable/tables")).toEqual([]);
	});

	it("sends the fields before it and a stored credential's name", async () => {
		const stored = {
			base: "appAAAAAAAAAAAAAA",
			table: "tblAAAAAAAAAAAAAA",
			credentials: { token: "shop-token" },
		};
		const { calls } = setup(
			AIRTABLE,
			{
				"pro/airtable/bases": () => BASES,
				"pro/airtable/tables": () => ({
					items: [{ value: "tblAAAAAAAAAAAAAA", label: "Products" }],
				}),
			},
			stored,
		);
		await waitFor(() =>
			expect(picks(calls, "pro/airtable/tables")).toEqual([
				{ config: { base: "appAAAAAAAAAAAAAA" }, credentials: { token: "shop-token" } },
			]),
		);
		expect(picks(calls, "pro/airtable/bases")).toEqual([
			{ config: {}, credentials: { token: "shop-token" } },
		]);
		await waitFor(() =>
			expect(screen.getByRole("combobox", { name: "Table" })).toHaveTextContent("Products"),
		);
	});

	it("stores a number choice as a number", async () => {
		const { user, seen, calls } = setup(SHEETS, {
			"pro/google-sheets/rows": () => ({
				items: [
					{ value: 1, label: "Row 1: Title" },
					{ value: 3, label: "Row 3: SKU, Name, Price" },
				],
			}),
		});
		await user.type(screen.getByLabelText("Spreadsheet"), "1FluxImporterFixtureSheet_0123");
		const headerRow = screen.getByRole("combobox", { name: "Header row" });
		// Disabled until the route answers.
		expect(headerRow).toBeDisabled();
		await waitFor(() => expect(headerRow).toBeEnabled());
		expect(picks(calls, "pro/google-sheets/rows")).toEqual([
			{ config: { spreadsheet: "1FluxImporterFixtureSheet_0123" } },
		]);
		await user.click(headerRow);
		await user.click(await screen.findByRole("option", { name: "Row 3: SKU, Name, Price" }));
		await waitFor(() => expect(seen.values.fields.headerRow).toBe("3"));
		const { config } = providerSave(SHEETS, seen.values, {
			sourceName: "Stock",
			credentials: [],
			sources: [],
		});
		expect(config.headerRow).toBe(3);
		expect(config).toEqual({ spreadsheet: "1FluxImporterFixtureSheet_0123", headerRow: 3 });
		expect(providerReady(SHEETS, seen.values, undefined)).toBe(true);
	});

	it("shows the route's error message inline", async () => {
		setup(
			AIRTABLE,
			{
				"pro/airtable/bases": () =>
					fail("AUTH_FAILED", "Airtable refused the token: it is invalid or expired.", 400),
			},
			{ credentials: { token: "shop-token" } },
		);
		expect(
			await screen.findByText("Airtable refused the token: it is invalid or expired."),
		).toBeVisible();
	});

	it("keeps a stored value that isn't in the list as not found", async () => {
		const { calls } = setup(
			AIRTABLE,
			{
				"pro/airtable/bases": () => BASES,
				"pro/airtable/tables": () => ({ items: [] }),
			},
			{
				base: "appGONEGONEGONEGO",
				table: "tblAAAAAAAAAAAAAA",
				credentials: { token: "shop-token" },
			},
		);
		await waitFor(() => expect(picks(calls, "pro/airtable/bases")).toHaveLength(1));
		await waitFor(() =>
			expect(screen.getByRole("combobox", { name: "Base" })).toHaveTextContent(
				"appGONEGONEGONEGO (not found)",
			),
		);
	});

	it("builds the picker request from the values: typed secrets win, removed ones are left out", () => {
		const stored = { base: "appAAAAAAAAAAAAAA", credentials: { token: "shop-token" } };
		const values = initialValues(AIRTABLE, stored);
		const table = AIRTABLE.fields[2]!;
		expect(pickerRequest(AIRTABLE, values, stored, table)).toEqual({
			config: { base: "appAAAAAAAAAAAAAA" },
			credentials: { token: "shop-token" },
		});
		expect(
			pickerRequest(AIRTABLE, { ...values, secrets: { token: "pat-new" } }, stored, table),
		).toEqual({ config: { base: "appAAAAAAAAAAAAAA" }, secrets: { token: "pat-new" } });
		// A removed secret no longer counts, so the picker waits.
		expect(pickerRequest(AIRTABLE, { ...values, cleared: ["token"] }, stored, table)).toBeNull();
		// A blank after field keeps it waiting too.
		const blank = { ...values, fields: { ...values.fields, base: "" } };
		expect(pickerRequest(AIRTABLE, blank, stored, table)).toBeNull();
	});

	const VIEWS: ProviderForm = {
		label: "Airtable",
		fields: [
			...AIRTABLE.fields,
			{
				name: "view",
				label: "View",
				type: "choice",
				choices: { route: "pro/airtable/views", after: ["token", "base", "table"] },
			},
		],
	};
	const VIEW_ITEMS = {
		items: [
			{ value: "", label: "All records" },
			{ value: "viwAAAAAAAAAAAAAA", label: "Published" },
		],
	};
	const STORED_TABLE = {
		base: "appAAAAAAAAAAAAAA",
		table: "tblAAAAAAAAAAAAAA",
		credentials: { token: "shop-token" },
	};
	const TABLE_ROUTES = {
		"pro/airtable/bases": () => BASES,
		"pro/airtable/tables": () => ({ items: [{ value: "tblAAAAAAAAAAAAAA", label: "Products" }] }),
	};

	it("shows an item whose value is empty, such as All records, as selected", async () => {
		// Editing a source without a view: "All records" is its view.
		const { user, seen } = setup(
			VIEWS,
			{ ...TABLE_ROUTES, "pro/airtable/views": () => VIEW_ITEMS },
			STORED_TABLE,
		);
		const view = screen.getByRole("combobox", { name: "View" });
		await waitFor(() => expect(view).toHaveTextContent("All records"));
		await user.click(view);
		await user.click(await screen.findByRole("option", { name: "Published" }));
		await waitFor(() => expect(view).toHaveTextContent("Published"));
		await user.click(view);
		await user.click(await screen.findByRole("option", { name: "All records" }));
		await waitFor(() => expect(view).toHaveTextContent("All records"));
		expect(seen.values.fields.view).toBe("");
		const { config } = providerSave(VIEWS, seen.values, {
			sourceName: "Shop",
			source: { id: "S1", config: STORED_TABLE },
			credentials: [{ name: "shop-token", kind: "secret" }],
			sources: [],
		});
		expect(config).not.toHaveProperty("view");
	});

	it("asks again with Try again after a failure", async () => {
		let failures = 1;
		const { user, calls } = setup(
			AIRTABLE,
			{
				"pro/airtable/bases": () =>
					failures-- > 0
						? fail("CONNECT_FAILED", "Airtable didn't answer: try again in a minute.", 503)
						: BASES,
			},
			{ credentials: { token: "shop-token" } },
		);
		expect(await screen.findByText("Airtable didn't answer: try again in a minute.")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Try again for Base" }));
		const base = screen.getByRole("combobox", { name: "Base" });
		await waitFor(() => expect(base).toBeEnabled());
		expect(picks(calls, "pro/airtable/bases")).toHaveLength(2);
		expect(screen.queryByText("Airtable didn't answer: try again in a minute.")).toBeNull();
		await user.click(base);
		expect(await screen.findByRole("option", { name: "Shop" })).toBeVisible();
	});

	it("asks again when a field it waits for changes after a failure", async () => {
		const { user, calls } = setup(AIRTABLE, {
			"pro/airtable/bases": (body) =>
				(body as { secrets: { token: string } }).secrets.token === "pat-good"
					? BASES
					: fail("AUTH_FAILED", "Airtable refused the token.", 400),
		});
		await user.type(screen.getByLabelText("Token"), "pat-bad");
		expect(await screen.findByText("Airtable refused the token.")).toBeVisible();
		await user.clear(screen.getByLabelText("Token"));
		await user.type(screen.getByLabelText("Token"), "pat-good");
		await waitFor(() => expect(screen.getByRole("combobox", { name: "Base" })).toBeEnabled());
		expect(picks(calls, "pro/airtable/bases").at(-1)).toEqual({
			config: {},
			secrets: { token: "pat-good" },
		});
		expect(screen.queryByText("Airtable refused the token.")).toBeNull();
	});

	it("sends a field it waits for even when the form lists it later", () => {
		const form: ProviderForm = {
			label: "Later",
			fields: [
				{
					name: "table",
					label: "Table",
					type: "choice",
					choices: { route: "pro/t", after: ["base"] },
				},
				{ name: "base", label: "Base", type: "text" },
			],
		};
		const values = initialValues(form, { base: "appAAAAAAAAAAAAAA" });
		expect(pickerRequest(form, values, undefined, form.fields[0]!)).toEqual({
			config: { base: "appAAAAAAAAAAAAAA" },
		});
	});

	it("says when there is nothing to choose from", async () => {
		setup(
			AIRTABLE,
			{ "pro/airtable/bases": () => ({ items: [] }) },
			{ credentials: { token: "t" } },
		);
		const base = screen.getByRole("combobox", { name: "Base" });
		await waitFor(() => expect(base).toHaveAccessibleDescription("Nothing to choose from."));
	});

	it("lists an item the route repeats once", async () => {
		const { user } = setup(
			AIRTABLE,
			{
				"pro/airtable/bases": () => ({
					items: [...BASES.items, { value: "appAAAAAAAAAAAAAA", label: "Shop again" }],
				}),
			},
			{ credentials: { token: "t" } },
		);
		const base = screen.getByRole("combobox", { name: "Base" });
		await waitFor(() => expect(base).toBeEnabled());
		await user.click(base);
		expect(await screen.findAllByRole("option")).toHaveLength(2);
		expect(screen.queryByRole("option", { name: "Shop again" })).toBeNull();
	});

	it("never shows the answer to a request a newer one replaced", async () => {
		let releaseFirst: (value: unknown) => void = () => {};
		const { user, calls } = setup(AIRTABLE, {
			"pro/airtable/bases": (body) =>
				(body as { secrets: { token: string } }).secrets.token === "pat-old"
					? new Promise((resolve) => {
							releaseFirst = resolve;
						})
					: { items: [{ value: "appNEWNEWNEWNEWNE", label: "New" }] },
		});
		await user.type(screen.getByLabelText("Token"), "pat-old");
		await waitFor(() => expect(picks(calls, "pro/airtable/bases")).toHaveLength(1));
		await user.clear(screen.getByLabelText("Token"));
		await user.type(screen.getByLabelText("Token"), "pat-new");
		const base = screen.getByRole("combobox", { name: "Base" });
		await waitFor(() => expect(base).toBeEnabled());
		releaseFirst({ items: [{ value: "appOLDOLDOLDOLDOL", label: "Old" }] });
		await user.click(base);
		expect(await screen.findByRole("option", { name: "New" })).toBeVisible();
		expect(screen.queryByRole("option", { name: "Old" })).toBeNull();
	});

	it("reads a permission or network failure as the admin's other screens do", async () => {
		setup(
			AIRTABLE,
			{ "pro/airtable/bases": () => fail("FORBIDDEN", "Forbidden", 403) },
			{ credentials: { token: "t" } },
		);
		expect(await screen.findByText("Only administrators can import.")).toBeVisible();
	});

	it("reads a dropped connection as offline", async () => {
		setup(
			AIRTABLE,
			{
				"pro/airtable/bases": () => {
					throw new TypeError("Failed to fetch");
				},
			},
			{ credentials: { token: "t" } },
		);
		expect(
			await screen.findByText("The site could not be reached. Check your connection."),
		).toBeVisible();
	});

	const SHEETS_EITHER: ProviderForm = {
		label: "Google Sheets",
		format: "jsonl",
		fields: [
			{ name: "spreadsheet", label: "Spreadsheet", type: "text", required: true },
			{
				name: "sheetId",
				label: "Tab",
				type: "choice",
				required: true,
				choices: {
					route: "pro/google-sheets/tabs",
					after: ["spreadsheet", ["serviceAccountKey", "apiKey"]],
					valueType: "number",
				},
			},
			{ name: "serviceAccountKey", label: "Service account key", type: "secret-textarea" },
			{ name: "apiKey", label: "API key", type: "secret" },
		],
	};
	const TABS = { items: [{ value: 0, label: "Stock" }] };

	it("waits for any one of a list's fields, naming the alternatives", async () => {
		const { user, calls } = setup(SHEETS_EITHER, { "pro/google-sheets/tabs": () => TABS });
		const tab = screen.getByRole("combobox", { name: "Tab" });
		expect(tab).toHaveAccessibleDescription(
			"Fill in Spreadsheet and Service account key or API key first.",
		);
		await user.type(screen.getByLabelText("Spreadsheet"), "1FluxImporterFixtureSheet_0123");
		expect(tab).toHaveAccessibleDescription("Fill in Service account key or API key first.");
		await user.type(screen.getByLabelText("API key"), "AIzaKey");
		await waitFor(() => expect(tab).toBeEnabled());
		expect(picks(calls, "pro/google-sheets/tabs")).toEqual([
			{ config: { spreadsheet: "1FluxImporterFixtureSheet_0123" }, secrets: { apiKey: "AIzaKey" } },
		]);
	});

	it("counts a stored secret for a list entry", async () => {
		const stored = {
			spreadsheet: "1FluxImporterFixtureSheet_0123",
			sheetId: 0,
			credentials: { serviceAccountKey: "stock-service-account-key" },
		};
		const { calls } = setup(SHEETS_EITHER, { "pro/google-sheets/tabs": () => TABS }, stored);
		await waitFor(() =>
			expect(screen.getByRole("combobox", { name: "Tab" })).toHaveTextContent("Stock"),
		);
		expect(picks(calls, "pro/google-sheets/tabs")).toEqual([
			{
				config: { spreadsheet: "1FluxImporterFixtureSheet_0123" },
				credentials: { serviceAccountKey: "stock-service-account-key" },
			},
		]);
		// Removing the only stored key leaves the list without a value again.
		const values = initialValues(SHEETS_EITHER, stored);
		expect(
			pickerRequest(
				SHEETS_EITHER,
				{ ...values, cleared: ["serviceAccountKey"] },
				stored,
				SHEETS_EITHER.fields[1]!,
			),
		).toBeNull();
	});

	it("names three waiting fields with commas and and", () => {
		setup(
			{
				label: "Airtable",
				fields: [
					...AIRTABLE.fields,
					{
						name: "view",
						label: "View",
						type: "choice",
						choices: { route: "pro/airtable/views", after: ["token", "base", "table"] },
					},
				],
			},
			{},
		);
		expect(screen.getByRole("combobox", { name: "View" })).toHaveAccessibleDescription(
			"Fill in Token, Base and Table first.",
		);
		expect(screen.getByRole("combobox", { name: "Table" })).toHaveAccessibleDescription(
			"Fill in Token and Base first.",
		);
	});

	it("puts a non-secret field from a list entry in the config", () => {
		const form: ProviderForm = {
			label: "Either",
			fields: [
				{
					name: "pick",
					label: "Pick",
					type: "choice",
					choices: { route: "pro/p", after: [["sheetUrl", "token"]] },
				},
				{ name: "sheetUrl", label: "Sheet URL", type: "text" },
				{ name: "token", label: "Token", type: "secret" },
			],
		};
		const values = initialValues(form, { sheetUrl: "https://docs.google.com/x" });
		expect(pickerRequest(form, values, undefined, form.fields[0]!)).toEqual({
			config: { sheetUrl: "https://docs.google.com/x" },
		});
	});
});
