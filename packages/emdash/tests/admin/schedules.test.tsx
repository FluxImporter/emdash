import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { HomeProvider } from "../../src/admin/home/Home.js";
import { runUrl } from "../../src/admin/home/links.js";
import { SchedulesTab } from "../../src/admin/home/schedules/SchedulesTab.js";
import { MAX_SCHEDULES } from "../../src/admin/limits.js";
import { queryKeys } from "../../src/admin/queries.js";
import { templateSchema } from "../../src/engine/template.js";
import type { ScheduleView } from "../../src/plugin/schedules.js";
import type { SourceRow } from "../../src/plugin/sources.js";
import type { SavedTemplate, TemplateSummary } from "../../src/plugin/templates.js";
import { fail, mockRoutes, type RouteHandler, renderAdmin } from "./harness.js";
import { schedule, sourceRow, templateRow } from "./home-fixtures.js";

const T1 = templateRow({ id: "T1", name: "Products feed", revision: 3 });
const T2 = templateRow({ id: "T2", name: "Prices", revision: 7 });
const SRC1 = sourceRow({ id: "SRC1", name: "Feed" });
const SRC2 = sourceRow({ id: "SRC2", name: "Other feed", url: "https://other.example.com/x.json" });

/** A saved template with its body; `missing` adds `rules.missing` (with an owner, as it needs). */
function saved(row: TemplateSummary, missing?: { maxPercent?: number }): SavedTemplate {
	return {
		...row,
		template: templateSchema.parse({
			version: 1,
			collection: "posts",
			locale: "en",
			key: { from: "id" },
			fields: { title: { from: "title", type: "text" } },
			...(missing === undefined
				? {}
				: { rules: { owner: "feed", missing: { action: "trash", ...missing } } }),
		}),
	};
}

interface Data {
	schedules?: readonly ScheduleView[];
	templates?: readonly TemplateSummary[];
	sources?: readonly SourceRow[];
	fence?: string;
	bodies?: Record<string, SavedTemplate>;
}

/** The tab's reads, with `over` for the writes a test makes. `data` may be changed later. */
function routes(data: Data = {}, over: Record<string, RouteHandler> = {}) {
	return mockRoutes({
		"schedules/list": () => ({ items: data.schedules ?? [], hasMore: false }),
		"schedules/fence": () => ({ fence: data.fence ?? "clear" }),
		"templates/list": () => ({ items: data.templates ?? [T1, T2], hasMore: false }),
		"sources/list": () => ({ items: data.sources ?? [SRC1, SRC2], hasMore: false }),
		"sources/kinds": () => ({ kinds: [] }),
		"templates/get": (body) => {
			const id = (body as { id: string }).id;
			const found = data.bodies?.[id] ?? [T1, T2].find((t) => t.id === id);
			if (!found) return fail("TEMPLATE_NOT_FOUND", "gone", 404);
			return "template" in found ? found : saved(found);
		},
		...over,
	});
}

function renderTab() {
	return renderAdmin(
		<HomeProvider initialTab="schedules">
			<SchedulesTab />
		</HomeProvider>,
	);
}

/** The row (a table row, or a stacked row when narrow) whose name reads `name`. */
async function rowOf(name: string): Promise<HTMLElement> {
	const label = await screen.findByText(name, { selector: "span" });
	const row = label.closest("tr, li");
	if (!row) throw new Error(`no row for ${name}`);
	return row as HTMLElement;
}

/** Opens the row's menu and picks `item` (its accessible name names the row). */
async function pick(user: UserEvent, name: string, item: string) {
	await user.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
	await user.click(await screen.findByRole("menuitem", { name: `${item} ${name}` }));
}

/** The row's Active switch. */
const activeOf = (name: string) => screen.getByRole("switch", { name: `Active: ${name}` });

/** Fixes "now" for the UTC labels (Today / Yesterday), leaving timers real for user-event. */
function now(iso: string) {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date(iso));
}

async function choose(user: UserEvent, name: string, option: string) {
	await user.click(screen.getByRole("combobox", { name }));
	const listbox = await screen.findByRole("listbox");
	await user.click(within(listbox).getByRole("option", { name: option }));
	await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
}

const MIN_RECORDS = "Fail the run when the source has fewer than this many records";
const RECIPIENTS = "Email these addresses";

const live = () => document.querySelector('[aria-live="polite"]');

const bodyOf = (calls: { route: string; body: unknown }[], route: string) =>
	calls.filter((c) => c.route === route).map((c) => c.body);

describe("the Schedules tab", () => {
	it("lists each schedule with its template, source, timing and next run in UTC, last launch, state in words and its actions", async () => {
		now("2026-11-24T12:00:00.000Z");
		const at = "2026-11-24T06:00:00.000Z";
		const zero = { created: 0, updated: 0, unchanged: 0, failed: 0, conflict: 0, locked: 0 };
		routes({
			schedules: [
				schedule({
					id: "SC1",
					name: "Nightly",
					sourceId: "SRC1",
					cron: "0 3 * * *",
					nextRunAt: "2026-11-25T03:00:00.000Z",
					lastLaunch: { at, outcome: "started", jobId: "J1" },
					runs: [
						{
							jobId: "J1",
							at,
							outcome: "completed",
							counters: { ...zero, updated: 2, removed: 0 },
						},
					],
				}),
				schedule({
					id: "SC2",
					name: "Prices hourly",
					templateId: "GONE",
					sourceId: "GONE",
					cron: "5 * * * *",
					enabled: false,
					pause: { reason: "empty_feed", at },
					nextRunAt: null,
					lastLaunch: { at, outcome: "failed", errorCode: "FETCH_FAILED" },
				}),
				schedule({
					id: "SC3",
					name: "Weekdays",
					templateId: "T2",
					sourceId: "SRC2",
					cron: "0 6 * * 1-5",
					enabled: false,
					nextRunAt: null,
				}),
				schedule({
					id: "SC4",
					name: "Mondays",
					sourceId: "SRC1",
					cron: "30 6 * * 1",
					due: { at },
					lastLaunch: { at, outcome: "unchanged" },
				}),
				schedule({
					id: "SC5",
					name: "Future",
					sourceId: "SRC1",
					enabled: false,
					pause: { reason: "from_the_future" as never, at },
					lastLaunch: { at, outcome: "busy" },
				}),
				schedule({ id: "SC6", name: "Unplanned", sourceId: "SRC1", nextRunAt: null }),
			],
		});
		renderTab();
		const nightly = within(await rowOf("Nightly"));
		for (const head of ["Schedule", "Source", "When", "Last run", "Active"]) {
			expect(screen.getByRole("columnheader", { name: head })).toBeVisible();
		}
		// The summary line: the count, then how many are active and paused.
		expect(screen.getByText("6 schedules")).toBeVisible();
		expect(screen.getByText("6 schedules").parentElement).toHaveTextContent(
			"6 schedules · 3 active · 3 paused",
		);
		expect(nightly.getByText("Products feed → posts · en")).toBeVisible();
		expect(nightly.getByText("Feed")).toBeVisible();
		expect(nightly.getByText("feed.example.com/a/b.json")).toBeVisible();
		expect(nightly.getByText("Every day at 03:00 UTC")).toBeVisible();
		// Every time in the tab is UTC (plan Ruling 13), the next run's and the last launch's too.
		expect(nightly.getByText("Next: Nov 25 03:00 UTC")).toBeVisible();
		expect(nightly.getByText(/^Today 06:00 UTC/)).toBeVisible();
		expect(nightly.getByText("Started an import.")).toBeVisible();
		// The last run's outcome, beside its log.
		expect(nightly.getByText("Completed")).toBeVisible();
		expect(activeOf("Nightly")).toBeChecked();

		const prices = within(await rowOf("Prices hourly"));
		expect(prices.getByText("Deleted template")).toBeVisible();
		expect(prices.getByText("Deleted source")).toBeVisible();
		expect(prices.getByText("Every hour at minute 5")).toBeVisible();
		expect(prices.getByText("Couldn't start: The address could not be reached.")).toBeVisible();
		expect(prices.getByText("Paused")).toBeVisible();
		expect(prices.getByText("Because the feed was empty.")).toBeVisible();
		expect(activeOf("Prices hourly")).not.toBeChecked();

		const weekdays = within(await rowOf("Weekdays"));
		expect(weekdays.getByText("Prices → posts · en")).toBeVisible();
		expect(weekdays.getByText("Other feed")).toBeVisible();
		expect(weekdays.getByText("Custom: 0 6 * * 1-5 (UTC)")).toBeVisible();
		expect(weekdays.getByText("Never launched")).toBeVisible();
		expect(weekdays.getByText("Paused")).toBeVisible();
		expect(weekdays.queryByText(/^Because/)).toBeNull();

		const mondays = within(await rowOf("Mondays"));
		expect(mondays.getByText("Every Monday at 06:30 UTC")).toBeVisible();
		expect(mondays.getByText("Queued")).toBeVisible();
		expect(mondays.getByText("The feed had not changed, so nothing was imported.")).toBeVisible();
		expect(activeOf("Mondays")).toBeChecked();

		const future = within(await rowOf("Future"));
		expect(future.getByText("For a reason this version does not know.")).toBeVisible();
		expect(
			future.getByText("Skipped: an import from this source was still running."),
		).toBeVisible();

		expect(within(await rowOf("Unplanned")).getByText("Not scheduled")).toBeVisible();

		// Every action names its row; the switch replaces Pause and Resume.
		expect(screen.queryByRole("button", { name: /^(Pause|Resume) / })).toBeNull();
		expect(screen.getByRole("button", { name: "Run now Nightly" })).toHaveTextContent(/^Run now$/);
		// A paused or disabled schedule is never run (SCHEDULE_DISABLED): it is switched on first.
		for (const name of ["Prices hourly", "Weekdays", "Future"]) {
			expect(screen.queryByRole("button", { name: `Run now ${name}` })).toBeNull();
		}
		expect(screen.getByRole("button", { name: "Run now Mondays" })).toBeVisible();
		expect(screen.getByRole("button", { name: "Run log of Nightly" })).toHaveTextContent(
			/^Run log$/,
		);
		expect(screen.getByRole("button", { name: "Actions for Nightly" })).toBeVisible();
	});

	it("puts Edit and Delete in the row's menu, Delete last in the danger colour", async () => {
		routes({ schedules: [schedule({ sourceId: "SRC1" })] });
		const { user } = renderTab();
		await user.click(await screen.findByRole("button", { name: "Actions for Nightly" }));
		const items = await screen.findAllByRole("menuitem");
		expect(items.map((i) => i.getAttribute("aria-label"))).toEqual([
			"Edit Nightly",
			"Delete Nightly",
		]);
		expect(items.map((i) => i.textContent)).toEqual(["Edit", "Delete"]);
		expect(items[1]).toHaveClass("text-kumo-danger");
	});

	it("switches a schedule off and on from the keyboard", async () => {
		const nightly = schedule({ id: "SC1", name: "Nightly", sourceId: "SRC1", revision: 4 });
		const { calls } = routes(
			{ schedules: [nightly] },
			{
				"schedules/update": (body) => {
					const b = body as { revision: number; enabled: boolean };
					return { schedule: { ...nightly, enabled: b.enabled, revision: b.revision + 1 } };
				},
			},
		);
		const { user } = renderTab();
		await rowOf("Nightly");
		const toggle = activeOf("Nightly");
		toggle.focus();
		await user.keyboard(" ");
		await waitFor(() => expect(activeOf("Nightly")).not.toBeChecked());
		expect(live()).toHaveTextContent("Paused Nightly.");
		await user.keyboard("{Enter}");
		await waitFor(() => expect(activeOf("Nightly")).toBeChecked());
		expect(live()).toHaveTextContent("Resumed Nightly.");
		expect(bodyOf(calls, "schedules/update")).toEqual([
			{ id: "SC1", revision: 4, enabled: false },
			{ id: "SC1", revision: 5, enabled: true },
		]);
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
		routes({ schedules: [schedule({ sourceId: "SRC1" })] });
		renderTab();
		const row = await rowOf("Nightly");
		expect(row.tagName).toBe("LI");
		expect(screen.queryByRole("table")).toBeNull();
		expect(within(row).getByRole("switch", { name: "Active: Nightly" })).toBeVisible();
		expect(within(row).getByRole("button", { name: "Actions for Nightly" })).toBeVisible();
	});

	it("says when there are no schedules, with what exists and New schedule", async () => {
		routes();
		renderTab();
		expect(await screen.findByRole("heading", { name: "No schedules yet" })).toBeVisible();
		expect(
			screen.getByText("A schedule runs a saved template on a saved source, on a timer."),
		).toBeVisible();
		expect(screen.queryByRole("table")).toBeNull();
		expect(await screen.findByText("2 templates saved")).toBeVisible();
		expect(await screen.findByText("2 sources saved")).toBeVisible();
		// One New schedule: in the empty state, not also on the summary line.
		expect(screen.getAllByRole("button", { name: "New schedule" })).toHaveLength(1);
		expect(screen.getByText("0 schedules")).toBeVisible();
	});

	it("names what is missing, and adds a source from the empty state", async () => {
		const sources: SourceRow[] = [];
		const { calls } = routes(
			{ schedules: [], templates: [], sources },
			{
				"credentials/list": () => [],
				"sources/create": () => {
					sources.push(SRC1);
					return SRC1;
				},
			},
		);
		const { user } = renderTab();
		const goTemplates = await screen.findByRole("button", { name: "Go to Templates" });
		expect(goTemplates.closest("li")).toHaveTextContent(
			/^No template saved yet · Go to Templates$/,
		);
		expect(screen.getByRole("button", { name: "Add a source" }).closest("li")).toHaveTextContent(
			/^No source yet · Add a source$/,
		);
		await user.click(screen.getByRole("button", { name: "Add a source" }));
		const dialog = await screen.findByRole("dialog", { name: "Add a source" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Feed");
		await user.type(
			within(dialog).getByRole("textbox", { name: "Address" }),
			"https://feed.example.com/products.json",
		);
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "sources/create")).toEqual([
			{ name: "Feed", url: "https://feed.example.com/products.json" },
		]);
		expect(await screen.findByText("1 source saved")).toBeVisible();
		// Its link is gone: focus moves on to what comes next, not to the page.
		await waitFor(() => expect(screen.getByRole("button", { name: "New schedule" })).toHaveFocus());
	});

	it("goes to Templates from the empty state", async () => {
		routes({ schedules: [], templates: [] });
		const { user } = renderTab();
		await user.click(await screen.findByRole("button", { name: "Go to Templates" }));
		expect(new URLSearchParams(window.location.search).get("tab")).toBe("templates");
	});

	it("shows nothing for a site import, which the home shows for the whole page", async () => {
		const { calls } = routes({ fence: "import", schedules: [schedule({ sourceId: "SRC1" })] });
		renderTab();
		await rowOf("Nightly");
		await waitFor(() => expect(calls.some((c) => c.route === "schedules/fence")).toBe(true));
		expect(screen.queryByText(/Scheduled runs wait/)).toBeNull();
		expect(screen.queryByText(/import into this site/)).toBeNull();
	});

	it.each([
		["export", "The site is locked for an export.", "Scheduled runs wait until it ends."],
		["media", "EmDash is turning on media tracking.", "Scheduled runs wait until it ends."],
		[
			"error",
			"Flux Importer couldn't check whether the site is busy.",
			"Scheduled runs wait until the check succeeds.",
		],
		[
			"from_the_future",
			"Flux Importer couldn't check whether the site is busy.",
			"Scheduled runs wait until the check succeeds.",
		],
	])("shows the fence banner with its kind in words (%s)", async (fence, title, wait) => {
		routes({ fence, schedules: [schedule({ sourceId: "SRC1" })] });
		renderTab();
		const banner = (await screen.findByText(title)).closest('[role="status"]') as HTMLElement;
		expect(banner).toBeVisible();
		expect(within(banner).getByText(wait)).toBeVisible();
		// Above the summary line.
		expect(
			banner.compareDocumentPosition(screen.getByText("1 schedule")) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
	});

	it("shows the failed-check banner when the fence cannot be read", async () => {
		routes(
			{ schedules: [schedule({ sourceId: "SRC1" })] },
			// Not a 5xx, which the query itself retries once after a delay.
			{ "schedules/fence": () => fail("INVALID_PLUGIN_REQUEST", "refused", 400) },
		);
		renderTab();
		expect(
			await screen.findByText("Flux Importer couldn't check whether the site is busy."),
		).toBeVisible();
	});

	it("shows the fence banner with its kind in words, and none when clear", async () => {
		const { calls } = routes({ fence: "clear", schedules: [schedule({ sourceId: "SRC1" })] });
		renderTab();
		await rowOf("Nightly");
		await waitFor(() => expect(calls.some((c) => c.route === "schedules/fence")).toBe(true));
		expect(screen.queryByText(/Scheduled runs wait/)).toBeNull();
	});

	it("creates a daily schedule from a template at its listed revision and a source", async () => {
		const data: Data = { schedules: [] };
		const created = schedule({
			id: "SC9",
			name: "Nightly products",
			templateId: "T1",
			templateRevision: 3,
			sourceId: "SRC1",
			cron: "0 6 * * *",
		});
		const { calls } = routes(data, { "schedules/create": () => ({ schedule: created }) });
		const { user } = renderTab();
		await screen.findByText("No schedules yet");
		await user.click(screen.getByRole("button", { name: "New schedule" }));
		const dialog = await screen.findByRole("dialog", { name: "New schedule" });
		expect(within(dialog).getByText("Times are in UTC, as EmDash runs schedules.")).toBeVisible();
		expect(
			within(dialog).getByText(
				"A schedule fetches a saved source and imports it with a saved template.",
			),
		).toBeVisible();
		// Nothing chosen yet: each select says what to choose, never an empty box (Task 16).
		expect(within(dialog).getByRole("combobox", { name: "Template" })).toHaveTextContent(
			"Choose a template",
		);
		expect(within(dialog).getByRole("combobox", { name: "Source" })).toHaveTextContent(
			"Choose a source",
		);
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Nightly products");
		await choose(user, "Template", "Products feed");
		await choose(user, "Source", "Feed");
		expect(within(dialog).getByRole("radio", { name: "Daily" })).toBeChecked();
		expect(within(dialog).getByLabelText("Time (UTC)")).toHaveValue("06:00");
		expect(within(dialog).getByRole("radio", { name: "Publish them" })).toBeChecked();
		// A template without rules.missing asks nothing about missing entries.
		expect(
			within(dialog).queryByRole("radiogroup", { name: "Entries missing from the feed" }),
		).toBeNull();
		await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/create")).toEqual([
			{
				name: "Nightly products",
				templateId: "T1",
				templateRevision: 3,
				sourceId: "SRC1",
				cron: "0 6 * * *",
				publish: true,
			},
		]);
		expect(await rowOf("Nightly products")).toBeVisible();
		expect(live()).toHaveTextContent("Created Nightly products.");
	});

	describe("a WordPress source (connectors.md §2.18.5, D43)", () => {
		const BLOG = sourceRow({ id: "SRC3", name: "Blog", kind: "wordpress", config: {} });
		const WARNING =
			"This job publishes WordPress posts. Posts that are private, protected or drafts at the source, now or later, can be published here. Use the wizard's filter and unpublish rule, or keep publish off (on WordPress, map the status to draft).";
		const FILTER = "status = 'publish' and protected = false";
		/** T1's body, as the wizard saves it with its alternative, or `over`. */
		function blogTemplate(over: Partial<SavedTemplate> = {}): SavedTemplate {
			return {
				...saved(T1),
				template: templateSchema.parse({
					version: 1,
					collection: "posts",
					locale: "en",
					key: { from: "id" },
					source: { format: "jsonl", filter: FILTER },
					fields: { title: { from: "title", type: "text" } },
					rules: { owner: "blog", missing: { action: "unpublish" } },
				}),
				...over,
			};
		}

		async function openNew(user: UserEvent) {
			await screen.findByText("No schedules yet");
			await user.click(screen.getByRole("button", { name: "New schedule" }));
			const dialog = await screen.findByRole("dialog", { name: "New schedule" });
			await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Blog");
			await choose(user, "Template", "Products feed");
			await choose(user, "Source", "Blog");
			return dialog;
		}

		it("defaults publish off, and warns once publish is chosen; dismissing it is stored for the template", async () => {
			const data: Data = { schedules: [], sources: [SRC1, BLOG] };
			const { calls } = routes(data, {
				"templates/dismiss-publish-warning": () => {
					data.bodies = { T1: { ...saved(T1), publishWarningDismissed: true } };
					return { dismissed: true };
				},
				"schedules/create": (b) => ({ schedule: schedule({ ...(b as object), id: "SC9" }) }),
			});
			const { user } = renderTab();
			const dialog = await openNew(user);
			expect(within(dialog).getByRole("radio", { name: "Save them as drafts" })).toBeChecked();
			expect(within(dialog).queryByText(WARNING)).toBeNull();
			await user.click(within(dialog).getByRole("radio", { name: "Publish them" }));
			expect(await within(dialog).findByText(WARNING)).toBeVisible();
			await user.click(
				within(dialog).getByRole("button", { name: "Dismiss the warning for this template" }),
			);
			await waitFor(() => expect(within(dialog).queryByText(WARNING)).toBeNull());
			expect(bodyOf(calls, "templates/dismiss-publish-warning")).toEqual([{ id: "T1" }]);
			await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			expect(bodyOf(calls, "schedules/create")).toEqual([
				expect.objectContaining({ sourceId: "SRC3", publish: true }),
			]);
		});

		const BLOG2 = sourceRow({ id: "SRC4", name: "Other blog", kind: "wordpress", config: {} });

		/** Edits Nightly (on `sourceId`, publishing), with `schedules/update` answering its body. */
		async function editNightly(sourceId = "SRC1") {
			const row = schedule({ id: "SC1", name: "Nightly", sourceId, publish: true });
			const data: Data = { schedules: [row], sources: [SRC1, BLOG, BLOG2] };
			const { calls } = routes(data, {
				"schedules/update": (body) => {
					const b = body as Partial<ScheduleView> & { revision: number };
					const next = { ...data.schedules![0]!, ...b, revision: b.revision + 1 } as ScheduleView;
					data.schedules = [next];
					return { schedule: next };
				},
			});
			const { user } = renderTab();
			await pick(user, "Nightly", "Edit");
			const dialog = await screen.findByRole("dialog", { name: "Edit Nightly" });
			const save = async () => {
				await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
				await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			};
			return { user, dialog, calls, save, revision: row.revision };
		}

		it("turns publish off when an existing schedule moves to a WordPress source, and sends it", async () => {
			const { user, dialog, calls, save, revision } = await editNightly();
			expect(within(dialog).getByRole("radio", { name: "Publish them" })).toBeChecked();
			await choose(user, "Source", "Blog");
			expect(within(dialog).getByRole("radio", { name: "Save them as drafts" })).toBeChecked();
			await save();
			expect(bodyOf(calls, "schedules/update")).toEqual([
				{ id: "SC1", revision, sourceId: "SRC3", publish: false },
			]);
		});

		it("sends an explicit Publish on a move to a WordPress source, though the old value was the same (re-review N1)", async () => {
			const { user, dialog, calls, save, revision } = await editNightly();
			await choose(user, "Source", "Blog");
			await user.click(within(dialog).getByRole("radio", { name: "Publish them" }));
			await save();
			expect(bodyOf(calls, "schedules/update")).toEqual([
				{ id: "SC1", revision, sourceId: "SRC3", publish: true },
			]);
		});

		it("puts back the schedule's own publish when a WordPress source is picked and undone (re-review N2)", async () => {
			const { user, dialog, calls, save, revision } = await editNightly();
			await choose(user, "Source", "Blog");
			await choose(user, "Source", "Feed");
			expect(within(dialog).getByRole("radio", { name: "Publish them" })).toBeChecked();
			await user.clear(within(dialog).getByRole("textbox", { name: "Name" }));
			await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Nightly blog");
			await save();
			expect(bodyOf(calls, "schedules/update")).toEqual([
				{ id: "SC1", revision, name: "Nightly blog" },
			]);
		});

		it("keeps a publishing WordPress schedule publishing on a pick that is undone (re-review 2 R1)", async () => {
			const { user, dialog, calls, save, revision } = await editNightly("SRC3");
			expect(within(dialog).getByRole("radio", { name: "Publish them" })).toBeChecked();
			await choose(user, "Source", "Feed");
			expect(within(dialog).getByRole("radio", { name: "Publish them" })).toBeChecked();
			await choose(user, "Source", "Blog");
			expect(within(dialog).getByRole("radio", { name: "Publish them" })).toBeChecked();
			await user.clear(within(dialog).getByRole("textbox", { name: "Name" }));
			await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Nightly blog");
			await save();
			expect(bodyOf(calls, "schedules/update")).toEqual([
				{ id: "SC1", revision, name: "Nightly blog" },
			]);
		});

		it("keeps a publishing WordPress schedule publishing when it moves to another WordPress source (re-review 2 R1)", async () => {
			const { user, dialog, calls, save, revision } = await editNightly("SRC3");
			await choose(user, "Source", "Other blog");
			expect(within(dialog).getByRole("radio", { name: "Publish them" })).toBeChecked();
			await save();
			expect(bodyOf(calls, "schedules/update")).toEqual([
				{ id: "SC1", revision, sourceId: "SRC4", publish: true },
			]);
		});

		it("keeps publish on by default for another source", async () => {
			routes({ schedules: [], sources: [SRC1, BLOG] });
			const { user } = renderTab();
			await screen.findByText("No schedules yet");
			await user.click(screen.getByRole("button", { name: "New schedule" }));
			const dialog = await screen.findByRole("dialog", { name: "New schedule" });
			await choose(user, "Source", "Feed");
			expect(within(dialog).getByRole("radio", { name: "Publish them" })).toBeChecked();
		});

		it("doesn't warn for a template with the wizard's filter and unpublish rule, or one dismissed", async () => {
			const data: Data = {
				schedules: [],
				sources: [SRC1, BLOG],
				bodies: { T1: blogTemplate({ wizardFilter: FILTER }) },
			};
			routes(data);
			const { user } = renderTab();
			const dialog = await openNew(user);
			await user.click(within(dialog).getByRole("radio", { name: "Publish them" }));
			// The rule turned off for this schedule no longer unpublishes: the warning shows.
			await user.click(within(dialog).getByRole("radio", { name: "Off" }));
			expect(await within(dialog).findByText(WARNING)).toBeVisible();
			await user.click(within(dialog).getByRole("radio", { name: "As the template sets" }));
			await waitFor(() => expect(within(dialog).queryByText(WARNING)).toBeNull());
		});

		it("warns for a filter the wizard didn't insert", async () => {
			routes({ schedules: [], sources: [SRC1, BLOG], bodies: { T1: blogTemplate() } });
			const { user } = renderTab();
			const dialog = await openNew(user);
			await user.click(within(dialog).getByRole("radio", { name: "Publish them" }));
			expect(await within(dialog).findByText(WARNING)).toBeVisible();
		});

		it("doesn't warn for a template the warning was dismissed for", async () => {
			const dismissed = { ...saved(T1), publishWarningDismissed: true as const };
			const { calls } = routes({ schedules: [], sources: [SRC1, BLOG], bodies: { T1: dismissed } });
			const { user } = renderTab();
			const dialog = await openNew(user);
			await user.click(within(dialog).getByRole("radio", { name: "Publish them" }));
			await waitFor(() => expect(bodyOf(calls, "templates/get")).toContainEqual({ id: "T1" }));
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(within(dialog).queryByText(WARNING)).toBeNull();
		});
	});

	describe("a Shopify source (connectors.md §2.18.5, D50)", () => {
		const ARTICLES = sourceRow({
			id: "SRC5",
			name: "Journal",
			kind: "shopify",
			config: { resource: "articles" },
		});
		const COLLECTIONS = sourceRow({
			id: "SRC6",
			name: "Collections",
			kind: "shopify",
			config: { resource: "collections" },
		});
		const WARNING =
			"This job publishes Shopify articles. Articles that are hidden at the source, now or later, can be published here. Use the wizard's filter and unpublish rule, or keep publish off (on WordPress, map the status to draft).";

		async function openNew(user: UserEvent, source: string) {
			await screen.findByText("No schedules yet");
			await user.click(screen.getByRole("button", { name: "New schedule" }));
			const dialog = await screen.findByRole("dialog", { name: "New schedule" });
			await choose(user, "Template", "Products feed");
			await choose(user, "Source", source);
			return dialog;
		}

		it("defaults publish off, and warns with the articles' words once publish is chosen", async () => {
			routes({ schedules: [], sources: [SRC1, ARTICLES, COLLECTIONS] });
			const { user } = renderTab();
			const dialog = await openNew(user, "Journal");
			expect(within(dialog).getByRole("radio", { name: "Save them as drafts" })).toBeChecked();
			await user.click(within(dialog).getByRole("radio", { name: "Publish them" }));
			expect(await within(dialog).findByText(WARNING)).toBeVisible();
			expect(within(dialog).getByText("Hidden articles can be published")).toBeVisible();
		});

		it("defaults collections to drafts, and never warns for them", async () => {
			const { calls } = routes({ schedules: [], sources: [SRC1, ARTICLES, COLLECTIONS] });
			const { user } = renderTab();
			const dialog = await openNew(user, "Collections");
			expect(within(dialog).getByRole("radio", { name: "Save them as drafts" })).toBeChecked();
			await user.click(within(dialog).getByRole("radio", { name: "Publish them" }));
			await waitFor(() => expect(bodyOf(calls, "templates/get")).toContainEqual({ id: "T1" }));
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(within(dialog).queryByRole("status")).toBeNull();
		});
	});

	describe("a source that reads drafts (connectors.md §2.18.5, D72)", () => {
		const DRAFTS = sourceRow({
			id: "SRC7",
			name: "Studio drafts",
			kind: "sanity",
			config: { perspective: "drafts" },
		});
		const PUBLISHED = sourceRow({
			id: "SRC8",
			name: "Studio",
			kind: "sanity",
			config: { perspective: "published" },
		});
		const WARNING =
			"This job publishes Sanity documents read with drafts. Drafts and unpublished changes at the source can be published here. Keep publish off, or read published documents only.";
		/** T1 with `rules.missing` unpublish and no filter: nothing for the guard to carry. */
		const UNPUBLISHING: SavedTemplate = {
			...saved(T1),
			template: templateSchema.parse({
				version: 1,
				collection: "posts",
				locale: "en",
				key: { from: "id" },
				fields: { title: { from: "title", type: "text" } },
				rules: { owner: "studio", missing: { action: "unpublish" } },
			}),
		};

		async function openNew(user: UserEvent, source: string) {
			await screen.findByText("No schedules yet");
			await user.click(screen.getByRole("button", { name: "New schedule" }));
			const dialog = await screen.findByRole("dialog", { name: "New schedule" });
			await choose(user, "Template", "Products feed");
			await choose(user, "Source", source);
			return dialog;
		}

		it("defaults publish off, and warns with the mode's words even with an unpublish rule", async () => {
			routes({ schedules: [], sources: [SRC1, DRAFTS, PUBLISHED], bodies: { T1: UNPUBLISHING } });
			const { user } = renderTab();
			const dialog = await openNew(user, "Studio drafts");
			expect(within(dialog).getByRole("radio", { name: "Save them as drafts" })).toBeChecked();
			expect(within(dialog).queryByText(WARNING)).toBeNull();
			await user.click(within(dialog).getByRole("radio", { name: "Publish them" }));
			expect(await within(dialog).findByText(WARNING)).toBeVisible();
			expect(within(dialog).getByText("Drafts can be published")).toBeVisible();
		});

		it("publishes by default, and never warns, in the published mode", async () => {
			const { calls } = routes({ schedules: [], sources: [SRC1, DRAFTS, PUBLISHED] });
			const { user } = renderTab();
			const dialog = await openNew(user, "Studio");
			expect(within(dialog).getByRole("radio", { name: "Publish them" })).toBeChecked();
			await waitFor(() => expect(bodyOf(calls, "templates/get")).toContainEqual({ id: "T1" }));
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(within(dialog).queryByRole("status")).toBeNull();
		});
	});

	it.each([
		["the empty state", []],
		["the summary line", [schedule({ sourceId: "SRC1" })]],
	])("closes the dialog with Escape and gives focus back to New schedule (%s)", async (_, rows) => {
		routes({ schedules: rows });
		const { user } = renderTab();
		const button = await screen.findByRole("button", { name: "New schedule" });
		if (rows.length > 0) {
			// On the summary line, after the count, as every tab places its action.
			const line = screen.getByText("1 schedule").closest("p")?.parentElement;
			expect(line).toContainElement(button);
		}
		await user.click(button);
		await screen.findByRole("dialog", { name: "New schedule" });
		await user.keyboard("{Escape}");
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		await waitFor(() => expect(button).toHaveFocus());
	});

	it("builds hourly and weekly times, a draft and a batch size, and checks them first", async () => {
		const { calls } = routes(
			{ schedules: [] },
			{ "schedules/create": (b) => ({ schedule: schedule({ ...(b as object), id: "SC9" }) }) },
		);
		const { user } = renderTab();
		await screen.findByText("No schedules yet");
		await user.click(screen.getByRole("button", { name: "New schedule" }));
		const dialog = await screen.findByRole("dialog", { name: "New schedule" });
		await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
		expect(within(dialog).getByText("Enter a name.")).toBeVisible();
		expect(within(dialog).getByText("Choose a template.")).toBeVisible();
		expect(within(dialog).getByText("Choose a source.")).toBeVisible();
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Weekly prices");
		await choose(user, "Template", "Prices");
		await choose(user, "Source", "Other feed");
		await user.click(within(dialog).getByRole("radio", { name: "Hourly" }));
		const minute = within(dialog).getByRole("spinbutton", { name: "Minute past the hour" });
		await user.clear(minute);
		await user.type(minute, "60");
		await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
		expect(within(dialog).getByText("Enter a minute from 0 to 59.")).toBeVisible();
		await user.click(within(dialog).getByRole("radio", { name: "Weekly" }));
		await choose(user, "Day", "Friday");
		const time = within(dialog).getByLabelText("Time (UTC)");
		await user.clear(time);
		await user.type(time, "18:45");
		await user.click(within(dialog).getByRole("radio", { name: "Save them as drafts" }));
		const batch = within(dialog).getByRole("spinbutton", { name: "Batch size (optional)" });
		await user.type(batch, "501");
		await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
		expect(within(dialog).getByText("Enter a whole number from 1 to 500.")).toBeVisible();
		expect(bodyOf(calls, "schedules/create")).toEqual([]);
		await user.clear(batch);
		await user.type(batch, "20");
		await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/create")).toEqual([
			{
				name: "Weekly prices",
				templateId: "T2",
				templateRevision: 7,
				sourceId: "SRC2",
				cron: "45 18 * * 5",
				publish: false,
				batchSize: 20,
			},
		]);
	});

	it("sets Fail the run when the source has fewer than N records, empty by default", async () => {
		const { calls } = routes(
			{ schedules: [] },
			{ "schedules/create": (b) => ({ schedule: schedule({ ...(b as object), id: "SC9" }) }) },
		);
		const { user } = renderTab();
		await screen.findByText("No schedules yet");
		await user.click(screen.getByRole("button", { name: "New schedule" }));
		const dialog = await screen.findByRole("dialog", { name: "New schedule" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Guarded");
		await choose(user, "Template", "Prices");
		await choose(user, "Source", "Feed");
		const min = within(dialog).getByRole("spinbutton", { name: MIN_RECORDS });
		expect(min).toHaveValue(null);
		expect(
			within(dialog).getByText(
				"Optional, from 1 to 1,000,000. Below it the run imports and removes nothing.",
			),
		).toBeVisible();
		await user.type(min, "0");
		await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
		expect(within(dialog).getByText("Enter a whole number from 1 to 1,000,000.")).toBeVisible();
		expect(bodyOf(calls, "schedules/create")).toEqual([]);
		await user.clear(min);
		await user.type(min, "50");
		await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/create")).toEqual([
			expect.objectContaining({ name: "Guarded", minRecords: 50 }),
		]);
	});

	it("edits minRecords: sends a new value, and null once the field is emptied", async () => {
		const nightly = schedule({ id: "SC1", name: "Nightly", sourceId: "SRC1", revision: 4 });
		const data: Data = { schedules: [nightly] };
		const { calls } = routes(data, {
			"schedules/update": (body) => {
				const b = body as Partial<ScheduleView> & { revision: number; minRecords?: unknown };
				const row = data.schedules!.find((s) => s.id === "SC1")!;
				const { minRecords: _old, ...rest } = row;
				const next = {
					...rest,
					...b,
					...(b.minRecords === null ? { minRecords: undefined } : {}),
					revision: b.revision + 1,
				} as ScheduleView;
				data.schedules = [next];
				return { schedule: next };
			},
		});
		const { user } = renderTab();
		await rowOf("Nightly");
		await pick(user, "Nightly", "Edit");
		let dialog = await screen.findByRole("dialog", { name: "Edit Nightly" });
		let min = within(dialog).getByRole("spinbutton", { name: MIN_RECORDS });
		await user.type(min, "50");
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

		await pick(user, "Nightly", "Edit");
		dialog = await screen.findByRole("dialog", { name: "Edit Nightly" });
		min = within(dialog).getByRole("spinbutton", { name: MIN_RECORDS });
		expect(min).toHaveValue(50);
		await user.clear(min);
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

		expect(bodyOf(calls, "schedules/update")).toEqual([
			{ id: "SC1", revision: 4, minRecords: 50 },
			{ id: "SC1", revision: 5, minRecords: null },
		]);
	});

	/**
	 * Opens New schedule with a name, template and source chosen, at its Notifications section.
	 * The recipients field is filled by paste: typing a dozen addresses a key at a time took most
	 * of the 5 s timeout on a loaded CI runner (Ruling 35).
	 */
	async function newScheduleNotifications() {
		const { calls } = routes(
			{ schedules: [] },
			{ "schedules/create": (b) => ({ schedule: schedule({ ...(b as object), id: "SC9" }) }) },
		);
		const { user } = renderTab();
		await screen.findByText("No schedules yet");
		await user.click(screen.getByRole("button", { name: "New schedule" }));
		const dialog = await screen.findByRole("dialog", { name: "New schedule" });
		const section = within(dialog).getByRole("group", { name: "Notifications" });
		const field = within(section).getByRole("textbox", { name: RECIPIENTS });
		const summary = within(section).getByRole("radiogroup", { name: "Run summary" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Told");
		await choose(user, "Template", "Prices");
		await choose(user, "Source", "Feed");
		const recipients = async (text: string) => {
			await user.clear(field);
			await user.click(field);
			await user.paste(text);
		};
		const create = () =>
			user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
		return { calls, user, dialog, field, summary, recipients, create };
	}

	it("asks who to email in a Notifications section, refusing a bad address or more than 10 (Task 31)", async () => {
		const { dialog, field, summary, recipients, create } = await newScheduleNotifications();
		expect(field).toHaveValue("");
		expect(
			within(summary).getByRole("radio", { name: "Only when something went wrong" }),
		).toBeChecked();
		await recipients("ops@example.com, nope, OPS@example.com");
		await create();
		expect(within(dialog).getByText("nope is not an email address.")).toBeVisible();
		await recipients(Array.from({ length: 11 }, (_, i) => `ops${i}@example.com`).join(", "));
		await create();
		expect(within(dialog).getByText("Enter at most 10 addresses.")).toBeVisible();
	});

	it("sends notify only with recipients, with the summary chosen (Task 31)", async () => {
		const { calls, user, summary, recipients, create } = await newScheduleNotifications();
		await recipients("ops@example.com; support@example.com ");
		await user.click(within(summary).getByRole("radio", { name: "After every run" }));
		await create();
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/create")).toEqual([
			expect.objectContaining({
				name: "Told",
				notify: { recipients: ["ops@example.com", "support@example.com"], summary: "always" },
			}),
		]);
	});

	it("edits recipients and the summary switch", async () => {
		const nightly = schedule({
			id: "SC1",
			name: "Nightly",
			sourceId: "SRC1",
			revision: 4,
			notify: { recipients: ["a@example.com"], summary: "always" },
		});
		const data: Data = { schedules: [nightly] };
		const { calls } = routes(data, {
			"schedules/update": (body) => {
				const b = body as Partial<ScheduleView> & { revision: number; notify?: unknown };
				const row = data.schedules!.find((s) => s.id === "SC1")!;
				const { notify: _old, ...rest } = row;
				const next = {
					...(b.notify === null ? rest : row),
					...b,
					...(b.notify === null ? { notify: undefined } : {}),
					revision: b.revision + 1,
				} as ScheduleView;
				data.schedules = [next];
				return { schedule: next };
			},
		});
		const { user } = renderTab();
		await rowOf("Nightly");
		await pick(user, "Nightly", "Edit");
		let dialog = await screen.findByRole("dialog", { name: "Edit Nightly" });
		let field = within(dialog).getByRole("textbox", { name: RECIPIENTS });
		expect(field).toHaveValue("a@example.com");
		expect(within(dialog).getByRole("radio", { name: "After every run" })).toBeChecked();
		await user.clear(field);
		await user.type(field, "ops@example.com");
		await user.click(within(dialog).getByRole("radio", { name: "Only when something went wrong" }));
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/update")).toEqual([
			expect.objectContaining({
				notify: { recipients: ["ops@example.com"], summary: "problems" },
			}),
		]);

		await pick(user, "Nightly", "Edit");
		dialog = await screen.findByRole("dialog", { name: "Edit Nightly" });
		field = within(dialog).getByRole("textbox", { name: RECIPIENTS });
		await user.clear(field);
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/update")[1]).toEqual({ id: "SC1", revision: 5, notify: null });
	});

	describe("the webhook trigger (Task 33)", () => {
		const TOKEN = "q7Vb2kN9xR4tY1uI3oP5aS6dF8gH0jK2lZ4xC6vB8nM";
		const SITE_URL =
			"https://cms.example.com/_emdash/api/plugins/fluximporter/schedules/trigger?id=SC1";
		const pageUrl = (id: string) =>
			`${window.location.origin}/_emdash/api/plugins/fluximporter/schedules/trigger?id=${id}`;

		/**
		 * The edit dialog of Nightly (`trigger` set or not), at its trigger section. `siteUrl`: the
		 * token route and the views carry the URL on the site's configured address.
		 */
		async function editTrigger(trigger: boolean, siteUrl = true) {
			const url = siteUrl ? { triggerUrl: SITE_URL } : {};
			const data: Data = {
				schedules: [
					schedule({ id: "SC1", name: "Nightly", ...(trigger ? { trigger: true, ...url } : {}) }),
				],
			};
			const { calls } = routes(data, {
				"schedules/trigger-token": (body) => {
					const b = body as { id: string; revoke?: boolean };
					const { trigger: _old, triggerUrl: _url, ...row } = data.schedules![0]!;
					data.schedules = [b.revoke ? row : { ...row, trigger: true, ...url }];
					if (b.revoke) return { revoked: true };
					return { token: TOKEN, ...(siteUrl ? { url: SITE_URL } : {}) };
				},
			});
			const { user } = renderTab();
			await rowOf("Nightly");
			await pick(user, "Nightly", "Edit");
			const dialog = await screen.findByRole("dialog", { name: "Edit Nightly" });
			const section = within(dialog).getByRole("group", { name: "Webhook trigger" });
			return { calls, user, dialog, section };
		}

		it("shows the trigger URL and the token once", async () => {
			const { calls, user, section } = await editTrigger(false);
			expect(within(section).getByText("No webhook can start this schedule yet.")).toBeVisible();
			expect(within(section).queryByRole("textbox", { name: "Trigger token" })).toBeNull();
			await user.click(within(section).getByRole("button", { name: "Create a trigger token" }));
			const token = await screen.findByRole("textbox", { name: "Trigger token" });
			expect(token).toHaveValue(TOKEN);
			// Focus moves to the new token, which is shown once.
			await waitFor(() => expect(token).toHaveFocus());
			expect(screen.getByRole("textbox", { name: "Trigger URL" })).toHaveValue(SITE_URL);
			expect(
				within(section).getByText(
					"Give this URL and token to a service that can call a webhook. Keep the token secret; it can start this schedule.",
				),
			).toBeVisible();
			expect(within(section).getByText(/Cloudflare Access/)).toBeVisible();
			expect(within(section).getByText(/try again once the run has ended/)).toBeVisible();
			expect(bodyOf(calls, "schedules/trigger-token")).toEqual([{ id: "SC1" }]);

			// Shown once: the dialog opened again has the URL but no token.
			await user.click(screen.getByRole("button", { name: "Cancel" }));
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			await pick(user, "Nightly", "Edit");
			const again = await screen.findByRole("dialog", { name: "Edit Nightly" });
			const reopened = within(again).getByRole("group", { name: "Webhook trigger" });
			expect(within(reopened).queryByRole("textbox", { name: "Trigger token" })).toBeNull();
			expect(within(reopened).getByRole("textbox", { name: "Trigger URL" })).toHaveValue(SITE_URL);
			expect(within(reopened).getByRole("button", { name: "Rotate the token" })).toBeVisible();
		});

		it("falls back to the page's own address when the site has no configured URL", async () => {
			const { user, section } = await editTrigger(false, false);
			await user.click(within(section).getByRole("button", { name: "Create a trigger token" }));
			expect(await screen.findByRole("textbox", { name: "Trigger URL" })).toHaveValue(
				pageUrl("SC1"),
			);
		});

		it("copies the URL and the token", async () => {
			const { user, section } = await editTrigger(false);
			await user.click(within(section).getByRole("button", { name: "Create a trigger token" }));
			await within(section).findByRole("textbox", { name: "Trigger token" });
			await user.click(within(section).getByRole("button", { name: "Copy the token" }));
			expect(await navigator.clipboard.readText()).toBe(TOKEN);
			expect(within(section).getByRole("status")).toHaveTextContent("Token copied.");
			await user.click(within(section).getByRole("button", { name: "Copy the URL" }));
			expect(await navigator.clipboard.readText()).toBe(SITE_URL);
			expect(within(section).getByRole("status")).toHaveTextContent("URL copied.");
		});

		it("rotates the token, showing the new one, and revokes it after a confirmation", async () => {
			const { calls, user, section } = await editTrigger(true);
			expect(within(section).queryByRole("textbox", { name: "Trigger token" })).toBeNull();
			await user.click(within(section).getByRole("button", { name: "Rotate the token" }));
			const token = await within(section).findByRole("textbox", { name: "Trigger token" });
			expect(token).toHaveValue(TOKEN);
			await waitFor(() => expect(token).toHaveFocus());

			// Revoke asks first; "Keep the token" changes nothing.
			await user.click(within(section).getByRole("button", { name: "Revoke the token" }));
			expect(
				within(section).getByText(
					"Revoke the token? The service that uses it gets 401 from now on.",
				),
			).toBeVisible();
			await user.click(within(section).getByRole("button", { name: "Keep the token" }));
			expect(bodyOf(calls, "schedules/trigger-token")).toEqual([{ id: "SC1" }]);
			await user.click(within(section).getByRole("button", { name: "Revoke the token" }));
			await user.click(within(section).getByRole("button", { name: "Yes, revoke it" }));
			const create = await within(section).findByRole("button", { name: "Create a trigger token" });
			await waitFor(() => expect(create).toHaveFocus());
			expect(within(section).queryByRole("textbox", { name: "Trigger token" })).toBeNull();
			expect(within(section).queryByRole("textbox", { name: "Trigger URL" })).toBeNull();
			expect(bodyOf(calls, "schedules/trigger-token")).toEqual([
				{ id: "SC1" },
				{ id: "SC1", revoke: true },
			]);
		});

		it("has no trigger section before the schedule is saved", async () => {
			routes({ schedules: [] });
			const { user } = renderTab();
			await screen.findByText("No schedules yet");
			await user.click(screen.getByRole("button", { name: "New schedule" }));
			const dialog = await screen.findByRole("dialog", { name: "New schedule" });
			expect(within(dialog).queryByRole("group", { name: "Webhook trigger" })).toBeNull();
		});
	});

	it("asks for missing entries only when the template has rules.missing, sending template by default", async () => {
		const { calls } = routes(
			{ schedules: [], bodies: { T1: saved(T1, { maxPercent: 20 }) } },
			{ "schedules/create": (b) => ({ schedule: schedule({ ...(b as object), id: "SC9" }) }) },
		);
		const { user } = renderTab();
		await screen.findByText("No schedules yet");
		await user.click(screen.getByRole("button", { name: "New schedule" }));
		const dialog = await screen.findByRole("dialog", { name: "New schedule" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Nightly");
		await choose(user, "Template", "Prices");
		await choose(user, "Source", "Feed");
		await waitFor(() => expect(bodyOf(calls, "templates/get")).toEqual([{ id: "T2" }]));
		expect(within(dialog).queryByRole("radio", { name: "As the template sets" })).toBeNull();
		await choose(user, "Template", "Products feed");
		const asTemplate = await within(dialog).findByRole("radio", { name: "As the template sets" });
		expect(asTemplate).toBeChecked();
		expect(within(dialog).getByRole("radio", { name: "Off" })).not.toBeChecked();
		// A lower threshold is at most the template's.
		await user.click(within(dialog).getByRole("radio", { name: "A lower threshold" }));
		const percent = within(dialog).getByRole("spinbutton", {
			name: "Stop when more than this percent is missing",
		});
		await user.clear(percent);
		await user.type(percent, "30");
		await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
		expect(within(dialog).getByText("Enter a whole number from 0 to 20.")).toBeVisible();
		expect(bodyOf(calls, "schedules/create")).toEqual([]);
		await user.click(asTemplate);
		await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/create")).toEqual([
			{
				name: "Nightly",
				templateId: "T1",
				templateRevision: 3,
				sourceId: "SRC1",
				cron: "0 6 * * *",
				publish: true,
				missing: "template",
			},
		]);
	});

	it("sends Off as false and a lower threshold as maxPercent", async () => {
		const { calls } = routes(
			{ schedules: [], bodies: { T1: saved(T1, {}) } },
			{ "schedules/create": (b) => ({ schedule: schedule({ ...(b as object), id: "SC9" }) }) },
		);
		const { user } = renderTab();
		await screen.findByText("No schedules yet");
		for (const [choice, percent, expected] of [
			["Off", null, false],
			["A lower threshold", "10", { maxPercent: 10 }],
		] as const) {
			await user.click(screen.getByRole("button", { name: "New schedule" }));
			const dialog = await screen.findByRole("dialog", { name: "New schedule" });
			await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Nightly");
			await choose(user, "Template", "Products feed");
			await choose(user, "Source", "Feed");
			await user.click(await within(dialog).findByRole("radio", { name: choice }));
			if (percent !== null) {
				// The template sets no threshold: EmDash's default, 25, is the most.
				expect(within(dialog).getByText("At most 25, the template's own threshold.")).toBeVisible();
				await user.type(
					within(dialog).getByRole("spinbutton", {
						name: "Stop when more than this percent is missing",
					}),
					percent,
				);
			}
			await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			expect(bodyOf(calls, "schedules/create").at(-1)).toMatchObject({ missing: expected });
		}
	});

	it("shows INVALID_CRON in words under a custom expression", async () => {
		const { calls } = routes(
			{ schedules: [] },
			{
				"schedules/create": () =>
					fail("INVALID_CRON", "Invalid minute: 61. Use five cron fields; times are UTC", 400),
			},
		);
		const { user } = renderTab();
		await screen.findByText("No schedules yet");
		await user.click(screen.getByRole("button", { name: "New schedule" }));
		const dialog = await screen.findByRole("dialog", { name: "New schedule" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Odd");
		await choose(user, "Template", "Products feed");
		await choose(user, "Source", "Feed");
		await user.click(within(dialog).getByRole("radio", { name: "Custom" }));
		const cron = within(dialog).getByRole("textbox", { name: "Cron expression (UTC)" });
		await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
		expect(within(dialog).getByText("Enter a cron expression.")).toBeVisible();
		await user.type(cron, " 61 * * * * ");
		await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
		const sentence = await within(dialog).findByText(/^That schedule time is not valid\./);
		expect(sentence).toHaveTextContent("Invalid minute: 61.");
		// Under the field: the smallest element holding both is the expression's own field.
		let field = cron.parentElement;
		while (field && !field.contains(sentence)) field = field.parentElement;
		expect(field).not.toBeNull();
		expect(field).not.toBe(dialog);
		expect(within(field!).queryByRole("textbox", { name: "Name" })).toBeNull();
		expect(within(field!).queryByRole("radio")).toBeNull();
		expect(cron.compareDocumentPosition(sentence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(bodyOf(calls, "schedules/create")).toMatchObject([{ cron: "61 * * * *" }]);
		expect(screen.getByRole("dialog", { name: "New schedule" })).toBeVisible();
	});

	it("lists a template's problems", async () => {
		routes(
			{ schedules: [] },
			{
				"schedules/create": () =>
					fail("TEMPLATE_PROBLEMS", "does not fit", 409, {
						problems: ["Field price does not exist"],
					}),
			},
		);
		const { user } = renderTab();
		await screen.findByText("No schedules yet");
		await user.click(screen.getByRole("button", { name: "New schedule" }));
		const dialog = await screen.findByRole("dialog", { name: "New schedule" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Nightly");
		await choose(user, "Template", "Products feed");
		await choose(user, "Source", "Feed");
		await user.click(within(dialog).getByRole("button", { name: "Create schedule" }));
		expect(
			await within(dialog).findByText(
				"The template does not fit the site, so it cannot be scheduled.",
			),
		).toBeVisible();
		expect(within(dialog).getByRole("listitem")).toHaveTextContent("Field price does not exist");
	});

	it("says what to create first, with buttons to Templates and Sources", async () => {
		for (const [data, button, tab] of [
			[{ templates: [] }, "Go to Templates", "templates"],
			[{ sources: [] }, "Go to Sources", "sources"],
		] as const) {
			window.history.replaceState(null, "", "/?tab=schedules");
			routes({ schedules: [], ...data });
			const { user, unmount } = renderTab();
			await screen.findByText("No schedules yet");
			await user.click(screen.getByRole("button", { name: "New schedule" }));
			const dialog = await screen.findByRole("dialog", { name: "New schedule" });
			expect(within(dialog).getByText("Save a template and add a source first.")).toBeVisible();
			expect(within(dialog).queryByRole("textbox", { name: "Name" })).toBeNull();
			expect(within(dialog).getByRole("button", { name: "Go to Templates" })).toBeVisible();
			await user.click(within(dialog).getByRole("button", { name: button }));
			expect(new URLSearchParams(window.location.search).get("tab")).toBe(tab);
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			unmount();
		}
	});

	it("disables New schedule at the limit, saying why", async () => {
		routes({
			schedules: Array.from({ length: MAX_SCHEDULES }, (_, i) =>
				schedule({ id: `SC${i}`, name: `Schedule ${i}` }),
			),
		});
		renderTab();
		await rowOf("Schedule 0");
		const button = screen.getByRole("button", { name: "New schedule" });
		expect(button).toBeDisabled();
		expect(button).toHaveAccessibleDescription(
			`The site holds at most ${MAX_SCHEDULES} schedules. Delete one to add another.`,
		);
	});

	it("runs now and shows Queued until the launch; SCHEDULE_BUSY and SCHEDULE_DISABLED in words", async () => {
		const at = "2026-11-24T06:00:00.000Z";
		const nightly = schedule({ id: "SC1", name: "Nightly", sourceId: "SRC1", revision: 4 });
		const data: Data = {
			schedules: [
				nightly,
				schedule({ id: "SC2", name: "Busy one", sourceId: "SRC1" }),
				schedule({ id: "SC3", name: "Off one", sourceId: "SRC1" }),
			],
		};
		const { calls } = routes(data, {
			"schedules/run": (body) => {
				const { id } = body as { id: string };
				if (id === "SC2") return fail("SCHEDULE_BUSY", "busy with job J7", 409, { jobId: "J7" });
				if (id === "SC3") return fail("SCHEDULE_DISABLED", "disabled", 409);
				return { queued: true, schedule: { ...nightly, due: { at, force: true } } };
			},
		});
		const { user, queryClient } = renderTab();
		const invalidate = vi.spyOn(queryClient, "invalidateQueries");
		const row = within(await rowOf("Nightly"));
		expect(row.getByText(/^Next: /)).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Run now Nightly" }));
		expect(await row.findByText("Queued")).toBeVisible();
		expect(live()).toHaveTextContent("Queued a run of Nightly.");
		expect(bodyOf(calls, "schedules/run")).toEqual([{ id: "SC1" }]);
		// Its job is listed in Jobs.
		expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.jobs });
		// The launch takes the mark: the next read shows the row running, with its launch.
		data.schedules = [
			{ ...nightly, lastLaunch: { at, outcome: "started", jobId: "J9" } },
			...data.schedules!.slice(1),
		];
		await queryClient.invalidateQueries({ queryKey: queryKeys.schedules });
		await waitFor(() => expect(row.queryByText("Queued")).toBeNull());
		expect(row.getByText(/^Next: /)).toBeVisible();
		expect(row.getByText("Started an import.")).toBeVisible();

		await user.click(screen.getByRole("button", { name: "Run now Busy one" }));
		expect(
			await screen.findByText(
				"Busy one: This schedule is importing right now. Wait for the import to finish or cancel it.",
			),
		).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Run now Off one" }));
		expect(
			await screen.findByText("Off one: This schedule is paused. Resume it first."),
		).toBeVisible();
		expect(screen.queryByText(/^Busy one:/)).toBeNull();
	});

	it("pauses and resumes with enabled at the row's revision", async () => {
		const nightly = schedule({ id: "SC1", name: "Nightly", sourceId: "SRC1", revision: 4 });
		const { calls } = routes(
			{ schedules: [nightly] },
			{
				"schedules/update": (body) => {
					const b = body as { revision: number; enabled: boolean };
					return { schedule: { ...nightly, enabled: b.enabled, revision: b.revision + 1 } };
				},
			},
		);
		const { user } = renderTab();
		const row = within(await rowOf("Nightly"));
		await user.click(activeOf("Nightly"));
		expect(await row.findByText("Paused")).toBeVisible();
		expect(activeOf("Nightly")).not.toBeChecked();
		expect(live()).toHaveTextContent("Paused Nightly.");
		await user.click(activeOf("Nightly"));
		await waitFor(() => expect(activeOf("Nightly")).toBeChecked());
		expect(row.queryByText("Paused")).toBeNull();
		expect(live()).toHaveTextContent("Resumed Nightly.");
		expect(bodyOf(calls, "schedules/update")).toEqual([
			{ id: "SC1", revision: 4, enabled: false },
			{ id: "SC1", revision: 5, enabled: true },
		]);
	});

	it("shows SCHEDULE_CHANGED as changed elsewhere, and Reload reads the list again", async () => {
		const data: Data = { schedules: [schedule({ id: "SC1", name: "Nightly", revision: 4 })] };
		const { calls } = routes(data, {
			"schedules/update": () => fail("SCHEDULE_CHANGED", "at revision 5, not 4", 409),
		});
		const { user } = renderTab();
		await rowOf("Nightly");
		await user.click(activeOf("Nightly"));
		expect(await screen.findByText("This schedule changed elsewhere.")).toBeVisible();
		// Refused, the switch shows the list's state, not the one asked for.
		expect(activeOf("Nightly")).toBeChecked();
		const lists = bodyOf(calls, "schedules/list").length;
		data.schedules = [schedule({ id: "SC1", name: "Nightly", revision: 5, enabled: false })];
		await user.click(screen.getByRole("button", { name: "Reload" }));
		await waitFor(() => expect(bodyOf(calls, "schedules/list").length).toBe(lists + 1));
		await waitFor(() => expect(activeOf("Nightly")).not.toBeChecked());
		expect(screen.queryByText("This schedule changed elsewhere.")).toBeNull();
	});

	it("deletes after confirming", async () => {
		const { calls } = routes(
			{ schedules: [schedule({ id: "SC1", name: "Nightly", revision: 4 })] },
			{ "schedules/delete": () => ({ deleted: true }) },
		);
		const { user } = renderTab();
		await rowOf("Nightly");
		await pick(user, "Nightly", "Delete");
		let dialog = await screen.findByRole("dialog", { name: "Delete Nightly?" });
		await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/delete")).toEqual([]);
		await pick(user, "Nightly", "Delete");
		dialog = await screen.findByRole("dialog", { name: "Delete Nightly?" });
		expect(
			within(dialog).getByText(
				"Nightly stops running and its run log is deleted. The imports it ran stay.",
			),
		).toBeVisible();
		await user.click(within(dialog).getByRole("button", { name: "Delete schedule" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/delete")).toEqual([{ id: "SC1", revision: 4 }]);
		expect(await screen.findByText("No schedules yet")).toBeVisible();
		expect(live()).toHaveTextContent("Deleted Nightly.");
	});

	it("keeps the delete dialog open with the refusal in words", async () => {
		routes(
			{ schedules: [schedule({ id: "SC1", name: "Nightly", revision: 4 })] },
			{ "schedules/delete": () => fail("SCHEDULE_BUSY", "busy", 409, { jobId: "J1" }) },
		);
		const { user } = renderTab();
		await rowOf("Nightly");
		await pick(user, "Nightly", "Delete");
		const dialog = await screen.findByRole("dialog", { name: "Delete Nightly?" });
		await user.click(within(dialog).getByRole("button", { name: "Delete schedule" }));
		expect(
			await within(dialog).findByText(
				"This schedule is importing right now. Wait for the import to finish or cancel it.",
			),
		).toBeVisible();
	});

	it("shows the run log with each job linked to its Run screen", async () => {
		now("2026-11-24T12:00:00.000Z");
		routes({
			schedules: [
				schedule({
					id: "SC1",
					name: "Nightly",
					runs: [
						{
							jobId: "J2",
							at: "2026-11-23T06:05:00.000Z",
							outcome: "completed",
							counters: {
								created: 3,
								updated: 2,
								unchanged: 1,
								failed: 0,
								conflict: 0,
								locked: 0,
								removed: 4,
							},
							children: { maps: ["sessions"], created: 5, updated: 0, removed: 0 },
						},
						{
							jobId: "J1",
							at: "2026-11-22T06:05:00.000Z",
							outcome: "empty_feed",
							counters: {
								created: 0,
								updated: 0,
								unchanged: 0,
								failed: 0,
								conflict: 0,
								locked: 0,
								removed: 0,
							},
							rolledBack: { by: "J5", at: "2026-11-22T07:00:00.000Z" },
						},
						{
							jobId: "J0",
							at: "2026-11-21T06:05:00.000Z",
							outcome: "from_the_future" as never,
							counters: {
								created: 0,
								updated: 0,
								unchanged: 0,
								failed: 0,
								conflict: 0,
								locked: 0,
								removed: 0,
							},
						},
					],
				}),
				schedule({ id: "SC2", name: "Fresh" }),
			],
		});
		const { user } = renderTab();
		await rowOf("Nightly");
		const opener = screen.getByRole("button", { name: "Run log of Nightly" });
		await user.click(opener);
		const dialog = await screen.findByRole("dialog", { name: "Nightly: run log" });
		expect(dialog).toHaveAccessibleDescription(
			"Every day at 03:00 UTC · last 3 runs, newest first",
		);
		const rows = within(dialog).getAllByRole("row").slice(1);
		expect(rows).toHaveLength(3);
		expect(rows[0]).toHaveTextContent("Completed");
		// UTC, as every time in the tab.
		expect(rows[0]).toHaveTextContent("Yesterday 06:05 UTC");
		expect(rows[2]).toHaveTextContent("Unknown outcome");
		// The outcome cell says only that: never "Failed" for an outcome it does not know.
		expect(within(rows[2]!).getAllByRole("cell")[1]).toHaveTextContent(/^Unknown outcome$/);
		// Counts read as on Jobs: zero counts hidden, unchanged only when nothing else changed.
		const counts = within(rows[0]!).getAllByRole("cell")[2]!;
		// A run logged before 0.11.0 has no missingAction: a word true of Trash and unpublish both.
		expect(counts).toHaveTextContent(/^3 created2 updated4 removed5 sessions created$/);
		expect(within(rows[1]!).getAllByRole("cell")[2]).toHaveTextContent(/^No changes$/);
		expect(
			within(rows[0]!).getByRole("link", {
				name: "Open the import that finished Yesterday 06:05 UTC",
			}),
		).toHaveAttribute("href", runUrl("J2"));
		expect(rows[1]).toHaveTextContent("Stopped: the feed was empty");
		expect(rows[1]).toHaveTextContent("Rolled back");
		expect(within(rows[1]!).getByRole("link")).toHaveAttribute("href", runUrl("J1"));
		await user.click(within(dialog).getByRole("button", { name: "Close" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		await waitFor(() => expect(opener).toHaveFocus());
		await user.click(screen.getByRole("button", { name: "Run log of Fresh" }));
		const fresh = await screen.findByRole("dialog", { name: "Fresh: run log" });
		expect(within(fresh).getByText("No runs yet.")).toBeVisible();
		expect(fresh).toHaveAccessibleDescription("Every day at 03:00 UTC");
	});

	it("the run log says unpublished for a run whose missing phase unpublished", async () => {
		now("2026-11-24T12:00:00.000Z");
		const counters = {
			created: 0,
			updated: 2,
			unchanged: 0,
			failed: 0,
			conflict: 0,
			locked: 0,
			removed: 1,
		};
		routes({
			schedules: [
				schedule({
					id: "SC1",
					name: "Nightly",
					runs: [
						{
							jobId: "J2",
							at: "2026-11-23T06:05:00.000Z",
							outcome: "completed",
							counters,
							missingAction: "unpublish",
						},
						{
							jobId: "J1",
							at: "2026-11-22T06:05:00.000Z",
							outcome: "completed",
							counters,
							missingAction: "trash",
						},
					],
				}),
			],
		});
		const { user } = renderTab();
		await rowOf("Nightly");
		await user.click(screen.getByRole("button", { name: "Run log of Nightly" }));
		const dialog = await screen.findByRole("dialog", { name: "Nightly: run log" });
		const rows = within(dialog).getAllByRole("row").slice(1);
		expect(within(rows[0]!).getAllByRole("cell")[2]).toHaveTextContent(/^2 updated1 unpublished$/);
		expect(within(rows[1]!).getAllByRole("cell")[2]).toHaveTextContent(/^2 updated1 deleted$/);
	});

	it("the run log shows who was told", async () => {
		now("2026-11-24T12:00:00.000Z");
		const zero = {
			created: 0,
			updated: 0,
			unchanged: 0,
			failed: 0,
			conflict: 0,
			locked: 0,
			removed: 0,
		};
		routes({
			schedules: [
				schedule({
					id: "SC1",
					name: "Nightly",
					runs: [
						{
							jobId: "J2",
							at: "2026-11-23T06:05:00.000Z",
							outcome: "too_few_records",
							counters: zero,
							notified: [
								{ to: "ops@example.com", ok: true },
								{ to: "b@example.com", ok: false },
							],
						},
						{ jobId: "J1", at: "2026-11-22T06:05:00.000Z", outcome: "completed", counters: zero },
					],
					notifications: [
						{
							kind: "fetch_failed",
							to: "ops@example.com",
							at: "2026-11-24T06:00:00.000Z",
							ok: true,
						},
					],
				}),
			],
		});
		const { user } = renderTab();
		await rowOf("Nightly");
		await user.click(screen.getByRole("button", { name: "Run log of Nightly" }));
		const dialog = await screen.findByRole("dialog", { name: "Nightly: run log" });
		const [row, quiet] = within(dialog).getAllByRole("row").slice(1);
		expect(row).toHaveTextContent("Stopped: the source had too few records");
		expect(row).toHaveTextContent("Emailed ops@example.com");
		expect(row).toHaveTextContent("Couldn't email b@example.com");
		expect(quiet).not.toHaveTextContent("Emailed");
		// Alerts about launches that made no job, from the schedule's own record.
		const alerts = within(dialog).getByRole("list", {
			name: "Alerts about runs that didn't start",
		});
		expect(alerts).toHaveTextContent("Today 06:00 UTC");
		expect(alerts).toHaveTextContent("The feed couldn't be fetched");
		expect(alerts).toHaveTextContent("Emailed ops@example.com");
	});

	it("says a schedule paused for too few records in words (Task 31)", async () => {
		routes({
			schedules: [
				schedule({
					id: "SC1",
					name: "Nightly",
					enabled: false,
					pause: { reason: "too_few_records", at: "2026-11-24T06:00:00.000Z" },
				}),
			],
		});
		renderTab();
		const row = await rowOf("Nightly");
		expect(row).toHaveTextContent("Because the source had too few records.");
	});

	it("switches on a schedule paused for template_changed on the template's current revision", async () => {
		const at = "2026-11-24T06:00:00.000Z";
		const changed = schedule({
			id: "SC1",
			name: "Nightly",
			templateId: "T1",
			templateRevision: 1,
			sourceId: "SRC1",
			enabled: false,
			pause: { reason: "template_changed", at },
			revision: 4,
		});
		const dropped = schedule({
			id: "SC2",
			name: "Dropped",
			templateId: "T2",
			templateRevision: 2,
			sourceId: "SRC1",
			missing: { maxPercent: 10 },
			enabled: false,
			pause: { reason: "template_changed", at },
			revision: 6,
		});
		const { calls } = routes(
			{ schedules: [changed, dropped] },
			{
				"schedules/update": (body) => {
					const b = body as { id: string };
					const row = b.id === "SC1" ? changed : dropped;
					const { pause: _, ...rest } = row;
					return { schedule: { ...rest, enabled: true, revision: row.revision + 1 } };
				},
			},
		);
		const { user } = renderTab();
		const row = within(await rowOf("Nightly"));
		expect(row.getByText("Switched on, it runs the template's current version.")).toBeVisible();
		await user.click(activeOf("Nightly"));
		await waitFor(() => expect(activeOf("Nightly")).toBeChecked());
		// T2's current revision has no rules.missing: the stored threshold is cleared with it.
		await user.click(activeOf("Dropped"));
		await waitFor(() => expect(activeOf("Dropped")).toBeChecked());
		expect(bodyOf(calls, "schedules/update")).toEqual([
			{ id: "SC1", revision: 4, enabled: true, templateId: "T1", templateRevision: 3 },
			{
				id: "SC2",
				revision: 6,
				enabled: true,
				templateId: "T2",
				templateRevision: 7,
				missing: null,
			},
		]);
	});

	it("re-pins on switching on to the template's revision as read now, not a cached one", async () => {
		const changed = schedule({
			id: "SC1",
			name: "Nightly",
			templateId: "T1",
			templateRevision: 1,
			sourceId: "SRC1",
			enabled: false,
			pause: { reason: "template_changed", at: "2026-11-24T06:00:00.000Z" },
			revision: 4,
		});
		const { calls } = routes(
			{ schedules: [changed] },
			{
				"schedules/update": () => {
					const { pause: _, ...rest } = changed;
					return { schedule: { ...rest, enabled: true, revision: 5 } };
				},
			},
		);
		const { user, queryClient } = renderTab();
		// The host keeps data fresh for 60 s; a dialog read revision 2 a moment ago.
		queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 60_000 } });
		queryClient.setQueryData(queryKeys.template("T1"), saved({ ...T1, revision: 2 }));
		await rowOf("Nightly");
		await user.click(activeOf("Nightly"));
		await waitFor(() => expect(bodyOf(calls, "schedules/update")).toHaveLength(1));
		expect(bodyOf(calls, "schedules/update")).toEqual([
			{ id: "SC1", revision: 4, enabled: true, templateId: "T1", templateRevision: 3 },
		]);
	});

	it("notes an enabled schedule pinned to an older template revision, and re-pins it to the current one", async () => {
		const note = "Will pause at its next run: its template changed.";
		const outdated = schedule({
			id: "SC1",
			name: "Nightly",
			templateId: "T1",
			templateRevision: 1,
			sourceId: "SRC1",
			revision: 4,
		});
		const { calls } = routes(
			{
				schedules: [
					outdated,
					schedule({ id: "SC2", name: "Current", templateId: "T2", templateRevision: 7 }),
					schedule({ id: "SC3", name: "Off", templateRevision: 1, enabled: false }),
					schedule({ id: "SC4", name: "Orphan", templateId: "GONE", templateRevision: 1 }),
				],
			},
			{
				"schedules/update": (body) => {
					const b = body as { templateRevision: number };
					return {
						schedule: { ...outdated, templateRevision: b.templateRevision, revision: 5 },
					};
				},
			},
		);
		const { user, queryClient } = renderTab();
		const invalidate = vi.spyOn(queryClient, "invalidateQueries");
		const row = within(await rowOf("Nightly"));
		expect(row.getByText(note)).toBeVisible();
		// The accessible name holds the visible text (WCAG 2.5.3), as Run now's does.
		expect(
			screen.getByRole("button", { name: "Use the current version for Nightly" }),
		).toHaveTextContent("Use the current version");
		expect(screen.getByRole("button", { name: "Run now Nightly" })).toHaveTextContent("Run now");
		for (const name of ["Current", "Off", "Orphan"]) {
			expect(within(await rowOf(name)).queryByText(note)).toBeNull();
		}
		expect(
			screen.queryByRole("button", { name: "Use the current version for Current" }),
		).toBeNull();
		await user.click(screen.getByRole("button", { name: "Use the current version for Nightly" }));
		await waitFor(() => expect(row.queryByText(note)).toBeNull());
		expect(live()).toHaveTextContent("Updated Nightly to its template's current version.");
		// The listed revisions are read again, so a stale list cannot keep the note.
		expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.allTemplates });
		// Only the pin changes: the schedule stays enabled.
		expect(bodyOf(calls, "schedules/update")).toEqual([
			{ id: "SC1", revision: 4, templateId: "T1", templateRevision: 3 },
		]);
	});

	it("says a template_changed schedule whose template is gone needs an edit, and sends nothing", async () => {
		const { calls } = routes({
			schedules: [
				schedule({
					id: "SC1",
					name: "Nightly",
					templateId: "GONE",
					sourceId: "SRC1",
					enabled: false,
					pause: { reason: "template_changed", at: "2026-11-24T06:00:00.000Z" },
				}),
			],
		});
		const { user } = renderTab();
		const row = within(await rowOf("Nightly"));
		const note = "Its template is no longer saved. Edit the schedule to choose one.";
		expect(row.getByText(note)).toBeVisible();
		await user.click(activeOf("Nightly"));
		expect(await screen.findByText(`Nightly: ${note}`)).toBeVisible();
		expect(bodyOf(calls, "schedules/update")).toEqual([]);
	});

	it("shows the server's sentence when the template's current revision needs a missing choice", async () => {
		routes(
			{
				schedules: [
					schedule({
						id: "SC1",
						name: "Nightly",
						templateId: "T1",
						sourceId: "SRC1",
						enabled: false,
						pause: { reason: "template_changed", at: "2026-11-24T06:00:00.000Z" },
					}),
				],
				bodies: { T1: saved(T1, { maxPercent: 20 }) },
			},
			{ "schedules/update": () => fail("MISSING_REQUIRED", "set missing", 400) },
		);
		const { user } = renderTab();
		await rowOf("Nightly");
		await user.click(activeOf("Nightly"));
		expect(
			await screen.findByText(
				"Nightly: This template tracks missing entries, so the schedule has to say what to do about them.",
			),
		).toBeVisible();
	});

	it("renames a schedule without a stored missing choice on a rules.missing template without sending missing", async () => {
		const nightly = schedule({
			id: "SC1",
			name: "Nightly",
			templateId: "T1",
			sourceId: "SRC1",
			revision: 4,
		});
		const { calls } = routes(
			{ schedules: [nightly], bodies: { T1: saved(T1, { maxPercent: 20 }) } },
			{ "schedules/update": () => ({ schedule: { ...nightly, name: "Nightly 2" } }) },
		);
		const { user } = renderTab();
		await rowOf("Nightly");
		await pick(user, "Nightly", "Edit");
		const dialog = await screen.findByRole("dialog", { name: "Edit Nightly" });
		// No stored choice is the template's own, as the engine reads it.
		expect(
			await within(dialog).findByRole("radio", { name: "As the template sets" }),
		).toBeChecked();
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), " 2");
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/update")).toEqual([
			{ id: "SC1", revision: 4, name: "Nightly 2" },
		]);
	});

	it("sends the template's missing choice when moving a schedule without one onto a rules.missing template", async () => {
		const nightly = schedule({
			id: "SC1",
			name: "Nightly",
			templateId: "T2",
			sourceId: "SRC1",
			revision: 4,
		});
		const { calls } = routes(
			{ schedules: [nightly], bodies: { T1: saved(T1, { maxPercent: 20 }) } },
			{ "schedules/update": () => ({ schedule: nightly }) },
		);
		const { user } = renderTab();
		await rowOf("Nightly");
		await pick(user, "Nightly", "Edit");
		const dialog = await screen.findByRole("dialog", { name: "Edit Nightly" });
		await choose(user, "Template", "Products feed");
		await within(dialog).findByRole("radio", { name: "As the template sets" });
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/update")).toEqual([
			{ id: "SC1", revision: 4, templateId: "T1", templateRevision: 3, missing: "template" },
		]);
	});

	it("edits only what changed, with templateRevision whenever templateId changes", async () => {
		const nightly = schedule({
			id: "SC1",
			name: "Nightly",
			templateId: "T1",
			templateRevision: 1,
			sourceId: "SRC1",
			cron: "0 3 * * *",
			revision: 4,
		});
		const data: Data = { schedules: [nightly] };
		const { calls } = routes(data, {
			"schedules/update": (body) => {
				const b = body as Partial<ScheduleView> & { revision: number };
				const row = data.schedules!.find((s) => s.id === "SC1")!;
				const next = { ...row, ...b, revision: b.revision + 1 };
				data.schedules = [next];
				return { schedule: next };
			},
		});
		const { user } = renderTab();
		await rowOf("Nightly");
		await pick(user, "Nightly", "Edit");
		let dialog = await screen.findByRole("dialog", { name: "Edit Nightly" });
		const name = within(dialog).getByRole("textbox", { name: "Name" });
		expect(name).toHaveValue("Nightly");
		expect(within(dialog).getByRole("radio", { name: "Daily" })).toBeChecked();
		expect(within(dialog).getByLabelText("Time (UTC)")).toHaveValue("03:00");
		expect(within(dialog).getByRole("spinbutton", { name: "Batch size (optional)" })).toHaveValue(
			50,
		);
		await user.clear(name);
		await user.type(name, "Nightly 2");
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(await rowOf("Nightly 2")).toBeVisible();
		expect(live()).toHaveTextContent("Saved Nightly 2.");

		await pick(user, "Nightly 2", "Edit");
		dialog = await screen.findByRole("dialog", { name: "Edit Nightly 2" });
		await choose(user, "Template", "Prices");
		await user.click(within(dialog).getByRole("radio", { name: "Hourly" }));
		const minute = within(dialog).getByRole("spinbutton", { name: "Minute past the hour" });
		await user.clear(minute);
		await user.type(minute, "5");
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

		// Nothing changed: no request.
		await pick(user, "Nightly 2", "Edit");
		dialog = await screen.findByRole("dialog", { name: "Edit Nightly 2" });
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

		expect(bodyOf(calls, "schedules/update")).toEqual([
			{ id: "SC1", revision: 4, name: "Nightly 2" },
			{ id: "SC1", revision: 5, templateId: "T2", templateRevision: 7, cron: "5 * * * *" },
		]);
	});

	it("clears missing when the new template has no rules.missing, and asks for it when it does", async () => {
		const nightly = schedule({
			id: "SC1",
			name: "Nightly",
			templateId: "T1",
			sourceId: "SRC1",
			missing: { maxPercent: 10 },
			revision: 4,
		});
		const { calls } = routes(
			{ schedules: [nightly], bodies: { T1: saved(T1, { maxPercent: 20 }) } },
			{ "schedules/update": () => ({ schedule: nightly }) },
		);
		const { user } = renderTab();
		await rowOf("Nightly");
		await pick(user, "Nightly", "Edit");
		let dialog = await screen.findByRole("dialog", { name: "Edit Nightly" });
		expect(await within(dialog).findByRole("radio", { name: "A lower threshold" })).toBeChecked();
		expect(
			within(dialog).getByRole("spinbutton", {
				name: "Stop when more than this percent is missing",
			}),
		).toHaveValue(10);
		await choose(user, "Template", "Prices");
		await waitFor(() =>
			expect(within(dialog).queryByRole("radio", { name: "A lower threshold" })).toBeNull(),
		);
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		await pick(user, "Nightly", "Edit");
		dialog = await screen.findByRole("dialog", { name: "Edit Nightly" });
		await user.click(await within(dialog).findByRole("radio", { name: "Off" }));
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/update")).toEqual([
			{ id: "SC1", revision: 4, templateId: "T2", templateRevision: 7, missing: null },
			{ id: "SC1", revision: 4, missing: false },
		]);
	});

	it("leaves missing alone when the schedule's template can no longer be read", async () => {
		const gone = schedule({
			id: "SC1",
			name: "Orphan",
			templateId: "GONE",
			sourceId: "SRC1",
			missing: { maxPercent: 10 },
			revision: 4,
		});
		const { calls } = routes(
			{ schedules: [gone] },
			{ "schedules/update": () => ({ schedule: { ...gone, name: "Orphan 2" } }) },
		);
		const { user } = renderTab();
		await rowOf("Orphan");
		await pick(user, "Orphan", "Edit");
		const dialog = await screen.findByRole("dialog", { name: "Edit Orphan" });
		expect(await within(dialog).findByText("This template no longer exists.")).toBeVisible();
		expect(within(dialog).getByRole("combobox", { name: "Template" })).toHaveTextContent(
			"Deleted template",
		);
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), " 2");
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/update")).toEqual([
			{ id: "SC1", revision: 4, name: "Orphan 2" },
		]);
	});

	it("shows SCHEDULE_CHANGED in the dialog with Reload, which reads the schedule again", async () => {
		const data: Data = { schedules: [schedule({ id: "SC1", name: "Nightly", revision: 4 })] };
		const { calls } = routes(data, {
			"schedules/update": (body) =>
				(body as { revision: number }).revision === 4
					? fail("SCHEDULE_CHANGED", "at revision 5, not 4", 409)
					: { schedule: data.schedules![0] },
		});
		const { user } = renderTab();
		await rowOf("Nightly");
		await pick(user, "Nightly", "Edit");
		const dialog = await screen.findByRole("dialog", { name: "Edit Nightly" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), " A");
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		expect(await within(dialog).findByText("This schedule changed elsewhere.")).toBeVisible();
		data.schedules = [schedule({ id: "SC1", name: "Nightly B", revision: 5 })];
		await user.click(within(dialog).getByRole("button", { name: "Reload" }));
		await waitFor(() =>
			expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveValue("Nightly B"),
		);
		expect(within(dialog).queryByText("This schedule changed elsewhere.")).toBeNull();
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "!");
		await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodyOf(calls, "schedules/update")).toEqual([
			{ id: "SC1", revision: 4, name: "Nightly A" },
			{ id: "SC1", revision: 5, name: "Nightly B!" },
		]);
	});

	it("offers no Try again in the dialog after a 403 on its templates", async () => {
		routes({}, { "templates/list": () => fail("FORBIDDEN", "Insufficient permissions", 403) });
		const { user } = renderTab();
		await screen.findByText("No schedules yet");
		await user.click(screen.getByRole("button", { name: "New schedule" }));
		const dialog = await screen.findByRole("dialog", { name: "New schedule" });
		expect(await within(dialog).findByText("Only administrators can import.")).toBeVisible();
		expect(within(dialog).queryByRole("button", { name: "Try again" })).toBeNull();
	});

	it("shows a failed list with Try again", async () => {
		let failing = true;
		routes(
			{},
			{
				"schedules/list": () =>
					// Not a 5xx, which the query itself retries once after a delay.
					failing ? fail("INVALID_CURSOR", "stale cursor", 400) : { items: [], hasMore: false },
			},
		);
		const { user } = renderTab();
		expect(await screen.findByText("Schedules could not be loaded.")).toBeVisible();
		expect(
			screen.getByText(
				"The list changed while it was being read. Reload it. Your imports are not affected.",
			),
		).toBeVisible();
		failing = false;
		await user.click(screen.getByRole("button", { name: "Try again" }));
		expect(await screen.findByText("No schedules yet")).toBeVisible();
	});
});
