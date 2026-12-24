import { configure, getConfig, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
	credentialChoices,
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

	it("a file field has a value for after once it has an upload, and the picker gets the object (§2.8)", () => {
		const WXR: ProviderForm = {
			label: "WordPress",
			fields: [
				{ name: "file", label: "Export file", type: "file", accept: [".xml"], required: true },
				{
					name: "postType",
					label: "Post type",
					type: "choice",
					choices: { route: "pro/wordpress/post-types", after: ["file"], allowOther: true },
				},
			],
		};
		const file = {
			uploadId: `01JFXR3W2Q4M8N6P7R9S0T1V2W${"a".repeat(32)}`,
			name: "blog.xml",
			bytes: 48213,
			sha256: "d".repeat(64),
		};
		const postType = WXR.fields[1]!;
		const empty = initialValues(WXR);
		expect(pickerRequest(WXR, empty, undefined, postType)).toBeNull();
		expect(providerReady(WXR, empty, undefined)).toBe(false);
		const chosen: ProviderValues = { ...empty, files: { file } };
		expect(pickerRequest(WXR, chosen, undefined, postType)).toEqual({ config: { file } });
		expect(providerReady(WXR, chosen, undefined)).toBe(true);
		// A stored file is the form's first value, and a save keeps it as it was.
		const stored = { file, postType: "post" };
		const edit = initialValues(WXR, stored);
		expect(edit.files).toEqual({ file });
		expect(
			providerSave(WXR, edit, { sourceName: "Blog", credentials: [], sources: [] }).config,
		).toEqual({ file, postType: "post" });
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

describe("ProviderFields: static options and Other… (connectors.md section 2.8, Wave 3)", () => {
	const { asyncUtilTimeout } = getConfig();
	beforeAll(() => configure({ asyncUtilTimeout: 4000 }));
	afterAll(() => configure({ asyncUtilTimeout }));

	/** S3's form, as Wave 3 shapes it: a fixed addressing list and a bucket picker that takes Other…. */
	const S3: ProviderForm = {
		label: "S3",
		fields: [
			{ name: "endpoint", label: "Endpoint", type: "text", required: true },
			{
				name: "addressing",
				label: "Addressing",
				type: "choice",
				default: "virtual",
				choices: {
					options: [
						{ value: "virtual", label: "Virtual-hosted" },
						{ value: "path", label: "Path style" },
					],
				},
			},
			{
				name: "bucket",
				label: "Bucket",
				type: "choice",
				required: true,
				choices: { route: "pro/s3/buckets", after: ["endpoint"], allowOther: true },
			},
		],
	};
	const BUCKETS = {
		items: [
			{ value: "photos", label: "photos" },
			{ value: "exports", label: "exports" },
		],
	};

	it("a static choice lists its options, and allowOther keeps a typed value as typed", async () => {
		const { user, seen, calls } = setup(S3, { "pro/s3/buckets": () => BUCKETS });
		// A fixed list needs no route and waits for nothing.
		const addressing = screen.getByRole("combobox", { name: "Addressing" });
		expect(addressing).toBeEnabled();
		expect(addressing).toHaveTextContent("Virtual-hosted");
		await user.click(addressing);
		await user.click(await screen.findByRole("option", { name: "Path style" }));
		await waitFor(() => expect(seen.values.fields.addressing).toBe("path"));

		await user.type(screen.getByLabelText("Endpoint"), "https://s3.example.com");
		const bucket = screen.getByRole("combobox", { name: "Bucket" });
		await waitFor(() => expect(bucket).toBeEnabled());
		await user.click(bucket);
		expect(await screen.findByRole("option", { name: "photos" })).toBeVisible();
		await user.click(screen.getByRole("option", { name: "Other…" }));
		const other = await screen.findByRole("textbox", { name: "Bucket: other value" });
		await user.type(other, "private-bucket");
		await waitFor(() => expect(seen.values.fields.bucket).toBe("private-bucket"));
		// Still typed, not "(not found)", now that the list lacks it.
		expect(other).toHaveValue("private-bucket");
		expect(bucket).not.toHaveTextContent("(not found)");
		expect(picks(calls, "pro/s3/buckets").length).toBeGreaterThan(0);
		expect(calls.some((c) => c.route !== "pro/s3/buckets")).toBe(false);
		const { config } = providerSave(S3, seen.values, {
			sourceName: "Photos",
			credentials: [],
			sources: [],
		});
		expect(config).toEqual({
			endpoint: "https://s3.example.com",
			addressing: "path",
			bucket: "private-bucket",
		});
		expect(providerReady(S3, seen.values, undefined)).toBe(true);
	});

	it("shows a saved value the list lacks in the text box, never as not found", async () => {
		const stored = { endpoint: "https://s3.example.com", bucket: "private-bucket" };
		const { calls } = setup(S3, { "pro/s3/buckets": () => BUCKETS }, stored);
		await waitFor(() => expect(picks(calls, "pro/s3/buckets")).toHaveLength(1));
		expect(await screen.findByRole("textbox", { name: "Bucket: other value" })).toHaveValue(
			"private-bucket",
		);
		const bucket = screen.getByRole("combobox", { name: "Bucket" });
		expect(bucket).toHaveTextContent("Other…");
		expect(bucket).not.toHaveTextContent("(not found)");
	});

	it("keeps a listed value in the select, and Other… keeps the current value for editing", async () => {
		const stored = { endpoint: "https://s3.example.com", bucket: "photos" };
		const { user, seen } = setup(S3, { "pro/s3/buckets": () => BUCKETS }, stored);
		const bucket = screen.getByRole("combobox", { name: "Bucket" });
		await waitFor(() => expect(bucket).toHaveTextContent("photos"));
		expect(screen.queryByRole("textbox", { name: "Bucket: other value" })).toBeNull();
		await user.click(bucket);
		await user.click(await screen.findByRole("option", { name: "Other…" }));
		const other = await screen.findByRole("textbox", { name: "Bucket: other value" });
		expect(other).toHaveValue("photos");
		await user.type(other, "-2024");
		await waitFor(() => expect(seen.values.fields.bucket).toBe("photos-2024"));
		// Choosing a listed item again closes the box.
		await user.click(bucket);
		await user.click(await screen.findByRole("option", { name: "exports" }));
		await waitFor(() => expect(seen.values.fields.bucket).toBe("exports"));
		expect(screen.queryByRole("textbox", { name: "Bucket: other value" })).toBeNull();
	});

	it("disables the text box while the select waits for its fields, and lists Other… for an empty list", async () => {
		const stored = { bucket: "private-bucket" };
		const { user } = setup(S3, { "pro/s3/buckets": () => ({ items: [] }) }, stored);
		const bucket = screen.getByRole("combobox", { name: "Bucket" });
		expect(bucket).toHaveAccessibleDescription("Fill in Endpoint first.");
		expect(screen.getByRole("textbox", { name: "Bucket: other value" })).toBeDisabled();
		await user.type(screen.getByLabelText("Endpoint"), "https://s3.example.com");
		await waitFor(() => expect(bucket).toBeEnabled());
		expect(screen.getByRole("textbox", { name: "Bucket: other value" })).toBeEnabled();
		// With allowOther, an empty list isn't "Nothing to choose from".
		expect(bucket).not.toHaveAccessibleDescription("Nothing to choose from.");
	});

	it("keeps Other… usable when the route fails, and saves the typed value", async () => {
		// An S3-compatible endpoint whose ListBuckets isn't implemented: the picker fails for good.
		const { user, seen, calls } = setup(S3, {
			"pro/s3/buckets": () => fail("CONNECT_FAILED", "The endpoint doesn't list buckets.", 503),
		});
		await user.type(screen.getByLabelText("Endpoint"), "https://gateway.example.com");
		expect(await screen.findByText("The endpoint doesn't list buckets.")).toBeVisible();
		expect(screen.getByRole("button", { name: "Try again for Bucket" })).toBeVisible();
		const bucket = screen.getByRole("combobox", { name: "Bucket" });
		await waitFor(() => expect(bucket).toBeEnabled());
		expect(picks(calls, "pro/s3/buckets").length).toBeGreaterThan(0);
		await user.click(bucket);
		await user.click(await screen.findByRole("option", { name: "Other…" }));
		const other = await screen.findByRole("textbox", { name: "Bucket: other value" });
		await user.type(other, "archive");
		await waitFor(() => expect(seen.values.fields.bucket).toBe("archive"));
		const { config } = providerSave(S3, seen.values, {
			sourceName: "Archive",
			credentials: [],
			sources: [],
		});
		expect(config).toMatchObject({ endpoint: "https://gateway.example.com", bucket: "archive" });
		expect(providerReady(S3, seen.values, undefined)).toBe(true);
	});

	it("keeps the select disabled after a route error without allowOther", async () => {
		setup(
			AIRTABLE,
			{ "pro/airtable/bases": () => fail("AUTH_FAILED", "Airtable refused the token.", 400) },
			{ credentials: { token: "shop-token" } },
		);
		expect(await screen.findByText("Airtable refused the token.")).toBeVisible();
		expect(screen.getByRole("combobox", { name: "Base" })).toBeDisabled();
	});

	it("refuses a number typed in Other… that isn't a whole number", () => {
		const form: ProviderForm = {
			label: "Rows",
			fields: [
				{
					name: "headerRow",
					label: "Header row",
					type: "choice",
					required: true,
					choices: {
						valueType: "number",
						allowOther: true,
						options: [{ value: 1, label: "Row 1" }],
					},
				},
			],
		};
		const typed = (text: string) => ({ ...initialValues(form), fields: { headerRow: text } });
		for (const text of ["1.5", "1e3", "0x10", "two"]) {
			expect(providerReady(form, typed(text), undefined), text).toBe(false);
		}
		expect(providerReady(form, typed(" 12 "), undefined)).toBe(true);
		const { config } = providerSave(form, typed("12"), {
			sourceName: "Rows",
			credentials: [],
			sources: [],
		});
		expect(config).toEqual({ headerRow: 12 });
	});

	it("stores a static number option as a number", async () => {
		const form: ProviderForm = {
			label: "Rows",
			fields: [
				{
					name: "headerRow",
					label: "Header row",
					type: "choice",
					choices: {
						valueType: "number",
						options: [
							{ value: 1, label: "Row 1" },
							{ value: 2, label: "Row 2" },
						],
					},
				},
			],
		};
		const { user, seen, calls } = setup(form, {});
		await user.click(screen.getByRole("combobox", { name: "Header row" }));
		await user.click(await screen.findByRole("option", { name: "Row 2" }));
		await waitFor(() => expect(seen.values.fields.headerRow).toBe("2"));
		const { config } = providerSave(form, seen.values, {
			sourceName: "Rows",
			credentials: [],
			sources: [],
		});
		expect(config).toEqual({ headerRow: 2 });
		expect(calls).toEqual([]);
	});
});

describe("ProviderFields: credential fields (connectors.md section 2.8)", () => {
	const SHEETS_OAUTH: ProviderForm = {
		label: "Google Sheets",
		format: "jsonl",
		fields: [
			{
				name: "login",
				label: "Google account",
				type: "credential",
				kinds: ["oauth2-code"],
				profile: "google",
				required: true,
			},
			{
				name: "spreadsheet",
				label: "Spreadsheet",
				type: "choice",
				required: true,
				choices: { route: "pro/google-sheets/files", after: ["login"] },
			},
		],
	};
	const CREDENTIALS = [
		{ name: "sheets-login", kind: "oauth2-code", profile: "google", connected: true },
		{ name: "shop-login", kind: "oauth2-code", profile: "shopify", connected: true },
		{ name: "crm-app", kind: "oauth2-client", profile: "generic" },
		{ name: "feed-token", kind: "header", header: "Authorization" },
	] as const;

	it("offers only the credentials of the field's kinds and profile", () => {
		expect(credentialChoices(SHEETS_OAUTH.fields[0]!, CREDENTIALS).map((c) => c.name)).toEqual([
			"sheets-login",
		]);
		const any = { ...SHEETS_OAUTH.fields[0]!, kinds: ["oauth2-code", "oauth2-client"] } as const;
		const { profile: _profile, ...noProfile } = any;
		expect(credentialChoices(noProfile, CREDENTIALS).map((c) => c.name)).toEqual([
			"sheets-login",
			"shop-login",
			"crm-app",
		]);
	});

	it("puts the chosen credential in config.credentials and the picker request, never in secrets", () => {
		const values = initialValues(SHEETS_OAUTH);
		expect(providerReady(SHEETS_OAUTH, values, undefined)).toBe(false);
		const chosen = { ...values, fields: { ...values.fields, login: "sheets-login" } };
		expect(pickerRequest(SHEETS_OAUTH, chosen, undefined, SHEETS_OAUTH.fields[1]!)).toEqual({
			config: {},
			credentials: { login: "sheets-login" },
		});
		const filled = { ...chosen, fields: { ...chosen.fields, spreadsheet: "fixture-sheet" } };
		expect(providerReady(SHEETS_OAUTH, filled, undefined)).toBe(true);
		const { config, writes } = providerSave(SHEETS_OAUTH, filled, {
			sourceName: "Stock",
			credentials: CREDENTIALS,
			sources: [],
		});
		expect(config).toEqual({
			spreadsheet: "fixture-sheet",
			credentials: { login: "sheets-login" },
		});
		expect(writes).toEqual([]);
	});

	it("reads a stored credential field back on edit", () => {
		const values = initialValues(SHEETS_OAUTH, {
			spreadsheet: "fixture-sheet",
			credentials: { login: "sheets-login" },
		});
		expect(values.fields.login).toBe("sheets-login");
	});

	it("renders a select of the matching credentials, with Add a credential", async () => {
		const add = vi.fn();
		mockRoutes({});
		function Harness() {
			const [values, setValues] = useState(initialValues(SHEETS_OAUTH));
			return (
				<ProviderFields
					form={SHEETS_OAUTH}
					values={values}
					credentials={CREDENTIALS}
					onAddCredential={add}
					onChange={setValues}
				/>
			);
		}
		const { user } = renderAdmin(<Harness />);
		await user.click(screen.getByRole("combobox", { name: "Google account" }));
		expect(await screen.findByRole("option", { name: "sheets-login" })).toBeVisible();
		expect(screen.queryByRole("option", { name: "shop-login" })).toBeNull();
		expect(screen.queryByRole("option", { name: "feed-token" })).toBeNull();
		await user.click(screen.getByRole("option", { name: "sheets-login" }));
		await user.click(screen.getByRole("button", { name: "Add a credential" }));
		expect(add).toHaveBeenCalledWith(SHEETS_OAUTH.fields[0]);
	});

	it("says so when no credential matches", () => {
		mockRoutes({});
		renderAdmin(
			<ProviderFields
				form={SHEETS_OAUTH}
				values={initialValues(SHEETS_OAUTH)}
				credentials={[]}
				onChange={() => {}}
			/>,
		);
		expect(screen.getByRole("combobox", { name: "Google account" })).toHaveAccessibleDescription(
			"No matching credential yet. Add one under Credentials on this tab.",
		);
	});
});

describe("ProviderFields: stored lists in text fields (connectors.md section 2.8, Task 11 review I3)", () => {
	const WORDPRESS: ProviderForm = {
		label: "WordPress",
		fields: [
			{ name: "site", label: "Site", type: "text" },
			{ name: "statuses", label: "Statuses", type: "text", default: "publish" },
			{ name: "meta", label: "Meta keys", type: "text" },
		],
	};
	const STORED = {
		mode: "rest",
		site: "https://blog.example",
		statuses: ["publish", "private"],
		meta: ["price", "sku"],
	};
	const save = (values: ProviderValues) =>
		providerSave(WORDPRESS, values, {
			sourceName: "Blog",
			source: { id: "s1", config: STORED },
			credentials: [],
			sources: [],
		}).config;

	it("shows a saved list of strings as text separated by commas", () => {
		setup(WORDPRESS, {}, STORED);
		expect(screen.getByLabelText("Statuses")).toHaveValue("publish, private");
		expect(screen.getByLabelText("Meta keys")).toHaveValue("price, sku");
		expect(initialValues(WORDPRESS, STORED).fields).toEqual({
			site: "https://blog.example",
			statuses: "publish, private",
			meta: "price, sku",
		});
	});

	it("keeps an unchanged list as saved", () => {
		const { seen } = setup(WORDPRESS, {}, STORED);
		expect(save(seen.values)).toEqual(STORED);
	});

	it("saves an edited list as a list: typing , draft keeps all three", async () => {
		const { user, seen } = setup(WORDPRESS, {}, STORED);
		await user.type(screen.getByLabelText("Statuses"), ", draft");
		await waitFor(() => expect(seen.values.fields.statuses).toBe("publish, private, draft"));
		expect(save(seen.values)).toEqual({ ...STORED, statuses: ["publish", "private", "draft"] });
	});

	it("removes a list blanked from a shown one, so the provider's default applies (ruling 12-24)", async () => {
		const { user, seen } = setup(WORDPRESS, {}, STORED);
		await user.clear(screen.getByLabelText("Meta keys"));
		await waitFor(() => expect(seen.values.fields.meta).toBe(""));
		const { meta: _meta, ...withoutMeta } = STORED;
		expect(save(seen.values)).toEqual(withoutMeta);
		await user.clear(screen.getByLabelText("Statuses"));
		await waitFor(() => expect(seen.values.fields.statuses).toBe(""));
		const { statuses: _statuses, ...withoutLists } = withoutMeta;
		expect(save(seen.values)).toEqual(withoutLists);
	});

	it("keeps an untouched empty list as stored, and removes it once typed blank (dialog-lists review I1)", () => {
		const empty = { ...STORED, meta: [] };
		const values = initialValues(WORDPRESS, empty);
		expect(values.fields.meta).toBe("");
		const config = (v: ProviderValues) =>
			providerSave(WORDPRESS, v, {
				sourceName: "Blog",
				source: { id: "s1", config: empty },
				credentials: [],
				sources: [],
			}).config;
		// Pro's parsers always store meta: [], so an untouched field must not look edited.
		expect(config(initialValues(WORDPRESS, empty))).toEqual(empty);
		values.fields.meta = " , ";
		const { meta: _meta, ...withoutMeta } = STORED;
		expect(config(values)).toEqual(withoutMeta);
	});

	it("doesn't count a comma-only stored-list field as filled for a required field (review M3)", () => {
		const required: ProviderForm = {
			label: "WordPress",
			fields: [{ name: "statuses", label: "Statuses", type: "text", required: true }],
		};
		const stored = { statuses: ["publish"] };
		const values = initialValues(required, stored);
		expect(providerReady(required, values, stored)).toBe(true);
		values.fields.statuses = " , ";
		expect(providerReady(required, values, stored)).toBe(false);
		values.fields.statuses = "draft";
		expect(providerReady(required, values, stored)).toBe(true);
	});

	it("keeps an unchanged item that holds a comma exactly", () => {
		const commas = { ...STORED, meta: ["a,b", "c"] };
		const values = initialValues(WORDPRESS, commas);
		expect(values.fields.meta).toBe("a,b, c");
		expect(
			providerSave(WORDPRESS, values, {
				sourceName: "Blog",
				source: { id: "s1", config: commas },
				credentials: [],
				sources: [],
			}).config,
		).toEqual(commas);
	});

	it("drops empty pieces and spaces, and leaves text fields and other values alone", () => {
		const edited = initialValues(WORDPRESS, STORED);
		edited.fields.statuses = " publish ,, draft , ";
		edited.fields.site = " https://other.example ";
		expect(save(edited)).toEqual({
			...STORED,
			site: "https://other.example",
			statuses: ["publish", "draft"],
		});
		// A new source has no stored list: its text goes to the provider as typed.
		const fresh = initialValues(WORDPRESS);
		expect(fresh.fields.statuses).toBe("publish");
		fresh.fields.meta = "price, sku";
		expect(
			providerSave(WORDPRESS, fresh, { sourceName: "Blog", credentials: [], sources: [] }).config,
		).toEqual({ statuses: "publish", meta: "price, sku" });
		// A list that isn't all strings isn't shown, and an untouched field keeps it.
		const odd = { statuses: ["publish", 2] };
		expect(initialValues(WORDPRESS, odd).fields.statuses).toBe("");
		expect(
			providerSave(WORDPRESS, initialValues(WORDPRESS, odd), {
				sourceName: "Blog",
				source: { id: "s1", config: odd },
				credentials: [],
				sources: [],
			}).config,
		).toEqual(odd);
	});
});
