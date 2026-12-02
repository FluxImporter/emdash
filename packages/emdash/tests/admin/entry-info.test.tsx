import type { ContentItem } from "@emdash-cms/admin";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { api } from "../../src/admin/api.js";
import { ImportColumn } from "../../src/admin/entry/ImportColumn.js";
import { ImportPanel } from "../../src/admin/entry/ImportPanel.js";
import { contentEditorPanels, contentListColumns } from "../../src/admin/index.js";
import type { EntryInfo } from "../../src/plugin/entry-info.js";
import { job } from "./fixtures.js";
import { fail, mockRoutes, renderAdmin } from "./harness.js";

/**
 * Task 35: the import info a trusted panel shows in a saved entry's sidebar, and the "Last import"
 * column of a collection's list. Every test uses its own entry IDs: the panel's visibility check
 * and its body share one short-lived answer per entry.
 */

const jobId = "01JZ00000000000000000JOB35";
const DRY_ID = "01JZ00000000000000000DRY35";

function entry(id: string, over: Partial<ContentItem> = {}): ContentItem {
	return {
		id,
		type: "books",
		slug: id.toLowerCase(),
		status: "published",
		locale: "en",
		translationGroup: null,
		data: {},
		authorId: null,
		primaryBylineId: null,
		createdAt: "2026-11-20T10:00:00.000Z",
		updatedAt: "2026-11-20T10:00:00.000Z",
		publishedAt: null,
		scheduledAt: null,
		liveRevisionId: null,
		draftRevisionId: null,
		...over,
	};
}

/** An answer with `over` and without the `drop` fields. */
function info(over: Partial<EntryInfo> = {}, drop: (keyof EntryInfo)[] = []): EntryInfo {
	const full: EntryInfo = {
		template: "Books feed",
		templateId: "T1",
		sourceId: "S1",
		jobId,
		status: "updated",
		at: "2026-11-20T10:14:00.000Z",
		key: "isbn-2",
		...over,
	};
	for (const field of drop) delete (full as Partial<EntryInfo>)[field];
	return full;
}

/** `entries/info` answering `table` for the ids asked about. */
const answer = (table: Record<string, EntryInfo>) => (body: unknown) => {
	const { ids } = body as { ids: string[] };
	return Object.fromEntries(ids.flatMap((id) => (table[id] ? [[id, table[id]]] : [])));
};

const showPanel = (e: ContentItem) =>
	renderAdmin(<ImportPanel collection="books" entry={e} locale="en" />);

const isVisible = (e: ContentItem) =>
	Promise.resolve(
		contentEditorPanels[0]!.isVisible!({ collection: "books", entry: e, locale: "en" }),
	);

describe("the entry's import panel (Task 35)", () => {
	it("is exported for every collection, to Administrators, with the list column", () => {
		expect(contentEditorPanels).toHaveLength(1);
		expect(contentEditorPanels[0]).toMatchObject({ id: "import-info", minRole: 50 });
		expect(contentEditorPanels[0]).not.toHaveProperty("collections");
		expect(contentListColumns).toHaveLength(1);
		expect(contentListColumns[0]).toMatchObject({
			id: "last-import",
			label: "Last import",
			minRole: 50,
		});
	});

	it("the panel shows the import, last job, status and a link to its log", async () => {
		const { calls } = mockRoutes({ "entries/info": answer({ P1: info() }) });
		showPanel(entry("P1"));
		expect(
			await screen.findByText("Imported by Books feed, last run", { exact: false }),
		).toHaveTextContent(/Imported by Books feed, last run .*10:14 UTC · Updated/);
		expect(screen.getByText("isbn-2")).toBeVisible();
		expect(screen.getByRole("link", { name: "Open the run log" })).toHaveAttribute(
			"href",
			expect.stringContaining(jobId),
		);
		expect(calls[0]?.body).toEqual({ collection: "books", locale: "en", ids: ["P1"] });
	});

	it("names the schedule, a one-off import and a deleted template", async () => {
		mockRoutes({
			"entries/info": answer({
				P2: info({ schedule: "Hourly books" }),
				P3: info({ template: "" }, ["templateId"]),
				P4: info({ template: "" }),
			}),
		});
		const first = showPanel(entry("P2"));
		expect(await screen.findByText("Run by the schedule Hourly books")).toBeVisible();
		first.unmount();
		const second = showPanel(entry("P3"));
		expect(await screen.findByText(/^Imported by a one-off import, last run/)).toBeVisible();
		second.unmount();
		showPanel(entry("P4"));
		expect(await screen.findByText(/^Imported by a deleted template, last run/)).toBeVisible();
	});

	it("the panel's Re-import starts a dry run with onlyKey and links to it", async () => {
		let release: () => void = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		const { calls } = mockRoutes({
			"entries/info": answer({ P5: info() }),
			"jobs/get": () =>
				job({
					id: jobId,
					dryRun: false,
					status: "completed",
					sourceId: "S1",
					feedSourceId: "S1",
					templateId: "T1",
					templateRevision: 2,
					publish: true,
				}),
			"jobs/create": () => held.then(() => job({ id: DRY_ID })),
		});
		const create = vi.spyOn(api, "createJob");
		const { user } = showPanel(entry("P5"));
		const button = await screen.findByRole("button", { name: "Re-import this entry" });
		await user.click(button);
		await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "true"));
		// A second click while the first is in flight starts nothing.
		await user.click(button);
		release();
		const link = await screen.findByRole("link", { name: "Open the dry run" });
		expect(api.createJob).toHaveBeenCalledWith(
			expect.objectContaining({ onlyKey: "isbn-2", dryRun: true }),
		);
		expect(create).toHaveBeenCalledTimes(1);
		expect(calls.find((c) => c.route === "jobs/create")?.body).toEqual({
			sourceId: "S1",
			reuseStaged: true,
			dryRun: true,
			templateId: "T1",
			publish: true,
			onlyKey: "isbn-2",
		});
		expect(link).toHaveAttribute("href", expect.stringContaining(DRY_ID));
		expect(link).toHaveFocus();
		expect(screen.getByRole("status")).toHaveTextContent("Dry run started.");
		// One dry run per view: the button stays, inert, beside its link.
		expect(button).toHaveAttribute("aria-disabled", "true");
		await user.click(button);
		expect(create).toHaveBeenCalledTimes(1);
	});

	it("announces a refused Re-import and keeps the button and its focus", async () => {
		mockRoutes({
			"entries/info": answer({ P6: info() }),
			"jobs/get": () => job({ id: jobId, dryRun: false, sourceId: "S1", feedSourceId: "S1" }),
			"jobs/create": () => fail("NO_STAGED_FILE", "gone", 409),
		});
		const { user } = showPanel(entry("P6"));
		const button = await screen.findByRole("button", { name: "Re-import this entry" });
		await user.click(button);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"The file from the last fetch is no longer stored.",
		);
		expect(button).toHaveFocus();
		expect(button).not.toHaveAttribute("aria-disabled");
	});

	it("explains that an entry from an uploaded file can't be re-imported here", async () => {
		mockRoutes({ "entries/info": answer({ P7: info({}, ["sourceId"]) }) });
		showPanel(entry("P7"));
		expect(
			await screen.findByText(
				"Re-import needs a URL source. This entry came from an uploaded or pasted file: start a new import with it instead.",
			),
		).toBeVisible();
		expect(screen.queryByRole("button", { name: "Re-import this entry" })).toBeNull();
	});

	it("re-imports from the feed import a rollback undid, published as that import was (fix I2)", async () => {
		const ROLLBACK_ID = "01JZ00000000000000000RBK35";
		const { calls } = mockRoutes({
			"entries/info": answer({
				P9: info({ jobId: ROLLBACK_ID, status: "reverted", importJobId: jobId }),
			}),
			"jobs/get": (body) =>
				(body as { id: string }).id === jobId
					? job({
							id: jobId,
							dryRun: false,
							status: "completed",
							sourceId: "S1",
							feedSourceId: "S1",
							templateId: "T1",
							publish: true,
						})
					: job({
							id: ROLLBACK_ID,
							kind: "rollback",
							rollbackOf: jobId,
							dryRun: false,
							status: "completed",
							feedSourceId: "S1",
							templateId: "T1",
							publish: false,
						}),
			"jobs/create": () => job({ id: DRY_ID }),
		});
		const { user } = showPanel(entry("P9"));
		// The last run, and its log, are the rollback's.
		expect(await screen.findByRole("link", { name: "Open the run log" })).toHaveAttribute(
			"href",
			expect.stringContaining(ROLLBACK_ID),
		);
		await user.click(await screen.findByRole("button", { name: "Re-import this entry" }));
		await screen.findByRole("link", { name: "Open the dry run" });
		expect(calls.find((c) => c.route === "jobs/get")?.body).toEqual({ id: jobId });
		expect(calls.find((c) => c.route === "jobs/create")?.body).toEqual({
			sourceId: "S1",
			reuseStaged: true,
			dryRun: true,
			templateId: "T1",
			publish: true,
			onlyKey: "isbn-2",
		});
	});

	it("re-imports a rolled-back one-off URL import from its own source", async () => {
		const ROLLBACK_ID = "01JZ00000000000000000RBK36";
		const template = {
			version: 1,
			collection: "books",
			locale: "en",
			key: { from: "isbn" },
			fields: {},
		};
		const { calls } = mockRoutes({
			"entries/info": answer({
				P10: info(
					{
						jobId: ROLLBACK_ID,
						status: "reverted",
						importJobId: jobId,
						sourceId: "S2",
						template: "",
					},
					["templateId"],
				),
			}),
			"jobs/get": () =>
				job({
					id: jobId,
					dryRun: false,
					status: "completed",
					sourceId: "S2",
					template: template as never,
					publish: true,
				}),
			"jobs/create": () => job({ id: DRY_ID }),
		});
		const { user } = showPanel(entry("P10"));
		expect(screen.queryByText(/uploaded or pasted file/)).toBeNull();
		await user.click(await screen.findByRole("button", { name: "Re-import this entry" }));
		await screen.findByRole("link", { name: "Open the dry run" });
		expect(calls.find((c) => c.route === "jobs/get")?.body).toEqual({ id: jobId });
		expect(calls.find((c) => c.route === "jobs/create")?.body).toMatchObject({
			sourceId: "S2",
			reuseStaged: true,
			dryRun: true,
			publish: true,
			onlyKey: "isbn-2",
		});
	});

	it("offers no Re-import once the entry's template is deleted, and says why (fix M3)", async () => {
		mockRoutes({ "entries/info": answer({ P11: info({ template: "" }) }) });
		showPanel(entry("P11"));
		expect(
			await screen.findByText(
				"Its template was deleted: start a new import to import this entry again.",
			),
		).toBeVisible();
		expect(screen.queryByRole("button", { name: "Re-import this entry" })).toBeNull();
	});

	it("the panel is hidden for an entry Flux doesn't own", async () => {
		mockRoutes({ "entries/info": answer({ OWNED: info() }) });
		const manualEntry = entry("MANUAL");
		await expect(isVisible(manualEntry)).resolves.toBe(false);
		await expect(isVisible(entry("OWNED"))).resolves.toBe(true);
	});

	it("shares one request between the visibility check and the panel", async () => {
		const { calls } = mockRoutes({ "entries/info": answer({ P8: info() }) });
		const e = entry("P8");
		await expect(isVisible(e)).resolves.toBe(true);
		showPanel(e);
		await screen.findByRole("link", { name: "Open the run log" });
		expect(calls.filter((c) => c.route === "entries/info")).toHaveLength(1);
	});
});

describe("the Last import column (Task 35)", () => {
	const rows = [entry("C1"), entry("C2"), entry("C3")];

	function Table() {
		return (
			<table>
				<tbody>
					{rows.map((item) => (
						<tr key={item.id} data-testid={item.id}>
							<td>
								<ImportColumn collection="books" locale="en" item={item} visibleItems={rows} />
							</td>
						</tr>
					))}
				</tbody>
			</table>
		);
	}

	it("the column shows the last import time and fetches once per page of rows", async () => {
		mockRoutes({
			"entries/info": answer({ C1: info({ status: "created" }), C3: info({ status: "failed" }) }),
		});
		const spy = vi.spyOn(api, "entriesInfo");
		renderAdmin(<Table />);
		const c1 = within(screen.getByTestId("C1"));
		expect(await c1.findByText(/10:14 UTC · Created/)).toBeVisible();
		expect(within(screen.getByTestId("C3")).getByText(/10:14 UTC · Failed/)).toBeVisible();
		expect(within(screen.getByTestId("C2")).getByText("Not imported")).toHaveClass("sr-only");
		expect(api.entriesInfo).toHaveBeenCalledTimes(1);
		expect(spy).toHaveBeenCalledWith({
			collection: "books",
			locale: "en",
			ids: ["C1", "C2", "C3"],
		});
	});

	it("asks once per locale on a list of every locale, with only that locale's entries (fix M1)", async () => {
		const mixed = [
			entry("L1"),
			entry("L2", { locale: "fr" }),
			entry("L3"),
			entry("L4", { locale: "fr" }),
		];
		mockRoutes({ "entries/info": answer({ L1: info(), L2: info({ status: "created" }) }) });
		const spy = vi.spyOn(api, "entriesInfo");
		renderAdmin(
			<table>
				<tbody>
					{mixed.map((item) => (
						<tr key={item.id} data-testid={item.id}>
							<td>
								<ImportColumn
									collection="books"
									locale={item.locale}
									item={item}
									visibleItems={mixed}
								/>
							</td>
						</tr>
					))}
				</tbody>
			</table>,
		);
		expect(await within(screen.getByTestId("L2")).findByText(/· Created/)).toBeVisible();
		await within(screen.getByTestId("L1")).findByText(/· Updated/);
		expect(spy).toHaveBeenCalledTimes(2);
		expect(spy).toHaveBeenCalledWith({ collection: "books", locale: "en", ids: ["L1", "L3"] });
		expect(spy).toHaveBeenCalledWith({ collection: "books", locale: "fr", ids: ["L2", "L4"] });
	});

	it("shows a dash, and says why to screen readers, when the info can't be read", async () => {
		mockRoutes({ "entries/info": () => fail("FORBIDDEN", "no", 403) });
		renderAdmin(<Table />);
		await waitFor(() =>
			expect(
				within(screen.getByTestId("C1")).getByText("Import info unavailable"),
			).toBeInTheDocument(),
		);
	});
});
