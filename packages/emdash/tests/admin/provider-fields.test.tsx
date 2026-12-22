import { screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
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
});
