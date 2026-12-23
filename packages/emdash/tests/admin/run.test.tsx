import { act, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { useWizard, WizardProvider } from "../../src/admin/wizard/context.js";
import { RunStep } from "../../src/admin/wizard/run/RunStep.js";
import {
	DEFAULT_OPTIONS,
	type WizardAction,
	type WizardState,
} from "../../src/admin/wizard/state.js";
import { templateSchema } from "../../src/engine/template.js";
import type { Counters, Job } from "../../src/engine/types.js";
import { job, UPLOAD_ID } from "./fixtures.js";
import { fail, mockRoutes, type RouteCall, renderAdmin } from "./harness.js";

/** The file the Source step chose; the run must not read it again (Coordinator's call 2). */
const SOURCE_UPLOAD = `01JZ0000000000000000000001${"a".repeat(32)}`;
/** The dry run's staged copy, which the run imports. */
const DRY_UPLOAD = UPLOAD_ID;
const JOB_ID = "01JZ00000000000000000RUN01";
const CONTENT_LINK = "/_emdash/admin/content/posts";
const LEAVING =
	"Leaving this page pauses nothing: the import stays open and you can come back to it at this address.";

/** A draft that has finished its dry run of four records. */
function draft(over: Partial<WizardState> = {}): Partial<WizardState> {
	return {
		step: "run",
		source: { kind: "upload", uploadId: SOURCE_UPLOAD, label: "posts.csv" },
		sourceBlock: { format: "csv" },
		columns: [
			{ key: "id", values: ["1"] },
			{ key: "title", values: ["A"] },
		],
		target: { collection: "posts", locale: "en", translationLocale: null },
		rows: { key: { from: "id" }, "field:title": { from: "title", type: "text" } },
		meta: {},
		dryRun: { jobId: "01JZ00000000000000000DRY01", uploadId: DRY_UPLOAD, total: 4 },
		...over,
	};
}

/** The state the shell leaves after `jobReopened` for `?job=<id>`. */
const reopened: Partial<WizardState> = { step: "run", run: { jobId: JOB_ID } };

const counters = (created: number, over: Partial<Counters> = {}): Counters => ({
	created,
	updated: 0,
	unchanged: 0,
	locked: 0,
	conflict: 0,
	failed: 0,
	filtered: 0,
	...over,
});

/** The real job of `draft()`, running. */
const real = (over: Partial<Job> = {}): Job =>
	job({ id: JOB_ID, dryRun: false, publish: true, status: "running", ...over });

/** Each call answers the next reply; the last one repeats. */
function replies(...list: unknown[]): () => unknown {
	let i = 0;
	return () => list[Math.min(i++, list.length - 1)];
}

/** A reply held until `open` is called. */
function gate<T = unknown>() {
	let open!: (value: T) => void;
	const promise = new Promise<T>((resolve) => {
		open = resolve;
	});
	return { promise, open };
}

const named = (calls: RouteCall[], route: string) => calls.filter((c) => c.route === route);

function renderRun(
	initial: Partial<WizardState>,
	opts: { fakeTimers?: boolean; restart?: () => void } = {},
) {
	const { restart, ...rest } = opts;
	return renderAdmin(
		<WizardProvider initial={initial} {...(restart === undefined ? {} : { restart })}>
			<RunStep />
		</WizardProvider>,
		rest,
	);
}

/**
 * The count shown for `label` in the record counts ("2 created"); a zero count is hidden
 * (RecordCounts), so it reads "0".
 */
function counter(label: string): string | null {
	const counts = screen.getByRole("region", { name: "Records so far" });
	const word = ` ${label.toLowerCase()}`;
	const item = [...counts.querySelectorAll("p > span")].find((s) => s.textContent?.endsWith(word));
	return item === undefined ? "0" : (item.querySelector(".tabular-nums")?.textContent ?? null);
}

/** Lets fake timers run `ms` and the promises they release settle. */
async function tick(ms = 0) {
	await act(async () => {
		await vi.advanceTimersByTimeAsync(ms);
	});
	for (let i = 0; i < 5; i++) {
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});
	}
}

describe("the Run step", () => {
	it("runs exactly the previewed upload: jobs/create with the dry run's uploadId, not a sourceId", async () => {
		const { calls } = mockRoutes({
			"jobs/create": () => real({ status: "created" }),
			"jobs/next": () => real({ status: "completed", counters: counters(4) }),
		});
		renderRun(draft());
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(named(calls, "templates/create")).toEqual([]);
		const [create, ...more] = named(calls, "jobs/create");
		expect(more).toEqual([]);
		const body = create!.body as Record<string, unknown>;
		expect(body.uploadId).toBe(DRY_UPLOAD);
		expect(body).not.toHaveProperty("sourceId");
		// An uploaded file has no source to link.
		expect(body).not.toHaveProperty("linkSourceId");
		expect(body).toMatchObject({ dryRun: false, publish: true, journal: true });
		expect(body.template).toMatchObject({ rules: { owner: "wizard-posts-en" } });
		expect(named(calls, "jobs/next").map((c) => c.body)).toEqual([{ id: JOB_ID }]);
	});

	it("links an import from a URL or a saved source to that source (linkSourceId)", async () => {
		for (const kind of ["url", "saved"] as const) {
			const { calls } = mockRoutes({
				"jobs/create": () => real({ status: "created" }),
				"jobs/next": () => real({ status: "completed", counters: counters(4) }),
			});
			const view = renderRun(
				draft({
					source: { kind, uploadId: SOURCE_UPLOAD, label: "Recipes API", sourceId: "S1" },
				}),
			);
			expect(await screen.findByText("Import complete.")).toBeVisible();
			const body = named(calls, "jobs/create")[0]!.body as Record<string, unknown>;
			expect(body).toMatchObject({ uploadId: DRY_UPLOAD, linkSourceId: "S1", dryRun: false });
			expect(body).not.toHaveProperty("sourceId");
			view.unmount();
		}
	});

	it("saves a new template first and runs from its id and revision", async () => {
		const { calls } = mockRoutes({
			"templates/create": (body) => {
				const { name, template } = body as { name: string; template: unknown };
				// The server stores the template as the engine parsed it, defaults filled in (F9).
				const parsed = templateSchema.parse(template);
				return {
					template: {
						id: "tpl-1",
						name,
						template: parsed,
						revision: 3,
						collection: "posts",
						locale: "en",
						owner: parsed.rules?.owner,
						format: "csv",
						createdAt: "2026-11-23T12:00:00.000Z",
						updatedAt: "2026-11-23T12:00:00.000Z",
						createdBy: "u",
						updatedBy: "u",
					},
					check: { problems: [], warnings: [] },
				};
			},
			"jobs/create": () => real({ status: "created" }),
			"jobs/next": () => real({ status: "completed", counters: counters(4) }),
		});
		renderRun(
			draft({
				options: {
					...DEFAULT_OPTIONS,
					save: { kind: "new", name: "Posts feed" },
				},
			}),
		);
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(calls.map((c) => c.route).slice(0, 2)).toEqual(["templates/create", "jobs/create"]);
		const saved = named(calls, "templates/create")[0]!.body as {
			name: string;
			template: { rules: { owner: string } };
		};
		expect(saved.name).toBe("Posts feed");
		expect(saved.template.rules.owner).toBe("posts-feed");
		const body = named(calls, "jobs/create")[0]!.body as Record<string, unknown>;
		expect(body).toMatchObject({ templateId: "tpl-1", templateRevision: 3, uploadId: DRY_UPLOAD });
		expect(body).not.toHaveProperty("template");
	});

	it("never saves a template choice that is no longer on offer: an unedited base runs by id", async () => {
		const { calls } = mockRoutes({
			"jobs/create": () => real({ status: "created" }),
			"jobs/next": () => real({ status: "completed", counters: counters(4) }),
		});
		const template = templateSchema.parse({
			version: 1,
			collection: "posts",
			locale: "en",
			key: { from: "id" },
			fields: { title: { from: "title", type: "text" } },
		});
		renderRun(
			draft({
				base: { id: "tpl-9", revision: 2, name: "Posts", template },
				// Left over from while the template was edited; the edits were undone since.
				options: { ...DEFAULT_OPTIONS, save: { kind: "new", name: "Posts copy" } },
			}),
		);
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(named(calls, "templates/create")).toEqual([]);
		const body = named(calls, "jobs/create")[0]!.body as Record<string, unknown>;
		expect(body).toMatchObject({ templateId: "tpl-9", templateRevision: 2, uploadId: DRY_UPLOAD });
	});

	it("puts ?job=<id> in the URL and shows a determinate bar from the dry run's total", async () => {
		const held = gate();
		mockRoutes({
			"jobs/create": () => real({ status: "created" }),
			"jobs/next": replies(real({ counters: counters(2) }), held.promise),
		});
		window.history.replaceState({ router: 1 }, "", "/import?step=run");
		renderRun(draft());
		const meter = await screen.findByRole("meter");
		await waitFor(() => expect(meter).toHaveAttribute("aria-valuenow", "2"));
		expect(meter).toHaveAttribute("aria-valuemax", "4");
		expect(screen.getByText("2 of 4 records")).toBeVisible();
		expect(screen.queryByRole("progressbar")).toBeNull();
		const params = new URLSearchParams(window.location.search);
		expect(params.get("job")).toBe(JOB_ID);
		expect(params.get("step")).toBe("run");
		expect(window.history.state).toEqual({ router: 1 });
		expect(screen.getByText(LEAVING)).toBeVisible();
		expect(counter("Created")).toBe("2");
		held.open(real({ status: "completed", counters: counters(4) }));
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(screen.queryByText(LEAVING)).toBeNull();
	});

	it("shows records per second and the time left from the dry run's total", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		const start = Date.now();
		const third = gate();
		const held = gate();
		let n = 0;
		mockRoutes({
			"jobs/create": () => real({ status: "created" }),
			"jobs/next": () => {
				n += 1;
				if (n === 3) return third.promise;
				if (n > 3) return held.promise;
				// One record a second.
				vi.setSystemTime(start + n * 1000);
				return real({ counters: counters(n), cursor: { offset: n, seq: n } });
			},
		});
		renderRun(draft({ dryRun: { jobId: "D", uploadId: DRY_UPLOAD, total: 62 } }));
		expect(await screen.findByText("1 record a second")).toBeVisible();
		expect(screen.getByText("About 1 minute left")).toBeVisible();
		// Every record read, the missing phase still to come: a rate, but no time left.
		vi.setSystemTime(start + 3000);
		third.open(real({ counters: counters(62), cursor: { offset: 62, seq: 62 } }));
		expect(await screen.findByText("62 of 62 records")).toBeVisible();
		expect(screen.getByText(/ a second$/)).toBeVisible();
		expect(screen.queryByText(/left$/)).toBeNull();
		held.open(real({ status: "completed", counters: counters(62) }));
		expect(await screen.findByText("Import complete.")).toBeVisible();
	});

	it("logs each batch from the replies it reads, newest first, with problems and warnings", async () => {
		const at = (s: number) => `2026-11-27T18:42:${String(s).padStart(2, "0")}.000Z`;
		const second = gate();
		const third = gate();
		let n = 0;
		const { calls } = mockRoutes({
			"jobs/create": () => real({ status: "created", updatedAt: at(1) }),
			"jobs/next": () => {
				n += 1;
				if (n === 1) return real({ counters: counters(40, { updated: 8 }), updatedAt: at(5) });
				return n === 2 ? second.promise : third.promise;
			},
		});
		renderRun(draft({ dryRun: { jobId: "D", uploadId: DRY_UPLOAD, total: 70 } }));
		const log = await screen.findByRole("list", { name: "Log" });
		await within(log).findByText("48 records · 40 created · 8 updated");
		second.open(
			real({ counters: counters(60, { updated: 8, failed: 2 }), warned: 1, updatedAt: at(9) }),
		);
		await within(log).findByText("2 failed");
		third.open(
			real({
				status: "completed",
				counters: counters(60, { updated: 8, failed: 2 }),
				warned: 1,
				updatedAt: at(12),
			}),
		);
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(
			within(log)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual([
			"18:42:12Finished",
			"18:42:091 record with a warning",
			"18:42:092 failed",
			"18:42:0922 records · 20 created",
			"18:42:0548 records · 40 created · 8 updated",
			"18:42:01Started",
		]);
		// Nothing is fetched for it: the driver's replies are all it reads.
		expect(calls.map((c) => c.route)).toEqual([
			"jobs/create",
			"jobs/next",
			"jobs/next",
			"jobs/next",
		]);
	});

	it("reopens ?job= with a live lease: waits, then counts (Review Focus 1)", async () => {
		vi.useFakeTimers();
		const lease = { holder: "other-tab", expiresAt: Date.now() + 30_000 };
		const held = real({ counters: counters(1), cursor: { offset: 1, seq: 1 }, lease });
		const { calls } = mockRoutes({
			"jobs/get": () => held,
			"jobs/next": replies(
				held,
				held,
				real({ counters: counters(3), cursor: { offset: 3, seq: 3 } }),
				real({ status: "completed", counters: counters(4) }),
			),
		});
		renderRun(reopened, { fakeTimers: true });
		// One live region from the first render on, whose text changes (review minor 3).
		const live = screen.getByText("Starting the import");
		expect(live).toHaveAttribute("aria-live", "polite");
		// The spinner beside it is not announced a second time (review minor 5).
		expect(screen.queryByRole("status")).toBeNull();
		await tick();
		expect(live).toHaveTextContent("Waiting for the previous batch to finish");
		expect(named(calls, "jobs/next")).toHaveLength(1);
		await tick(2000);
		expect(screen.getByText("Waiting for the previous batch to finish")).toBeVisible();
		expect(named(calls, "jobs/next")).toHaveLength(2);
		await tick(2000);
		expect(screen.getByText("Import complete.")).toBeVisible();
		expect(screen.queryByText("Waiting for the previous batch to finish")).toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.queryByText(/went wrong/)).toBeNull();
		expect(named(calls, "jobs/next")).toHaveLength(4);
		expect(named(calls, "jobs/get").map((c) => c.body)).toEqual([{ id: JOB_ID }]);
		expect(counter("Created")).toBe("4");
		expect(live).toBeInTheDocument();
		expect(live).toHaveTextContent("Import complete.");
	});

	it("shows an indeterminate bar for a reopened job", async () => {
		const held = gate();
		mockRoutes({
			"jobs/get": () => real({ counters: counters(5) }),
			"jobs/next": replies(real({ counters: counters(6) }), held.promise),
		});
		renderRun(reopened);
		const bar = await screen.findByRole("progressbar", { name: "Import progress" });
		expect(screen.getByText("Import progress")).toBeVisible();
		expect(bar).not.toHaveAttribute("value");
		expect(bar).not.toHaveAttribute("aria-valuenow");
		expect(screen.queryByRole("meter")).toBeNull();
		await waitFor(() => expect(counter("Created")).toBe("6"));
		expect(screen.queryByText(/left$/)).toBeNull();
		held.open(real({ status: "completed", counters: counters(6) }));
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(screen.queryByRole("progressbar")).toBeNull();
	});

	it("shows no progress bar for a reopened paused job without a total", async () => {
		const paused = real({ status: "paused", counters: counters(5) });
		mockRoutes({ "jobs/get": () => paused, "jobs/next": () => paused });
		renderRun(reopened);
		expect(await screen.findByText("The import is paused.")).toBeVisible();
		expect(screen.queryByRole("progressbar")).toBeNull();
		expect(screen.queryByText("Import progress")).toBeNull();
	});

	it("pauses, resumes and cancels with confirmation", async () => {
		const { calls } = mockRoutes({
			"jobs/get": () => real({ counters: counters(1) }),
			"jobs/next": () => real({ counters: counters(1) }),
			"jobs/pause": () => real({ status: "paused", counters: counters(1) }),
			"jobs/resume": () => real({ status: "running", counters: counters(1) }),
			"jobs/cancel": () => real({ status: "cancelled", counters: counters(1) }),
		});
		const restart = vi.fn();
		const { user } = renderRun(reopened, { restart });
		const startNew = () => screen.queryByRole("button", { name: "New import" });
		await user.click(await screen.findByRole("button", { name: "Pause" }));
		expect(await screen.findByText("The import is paused.")).toBeVisible();
		// A paused job can still be resumed here: no new import is offered over it.
		expect(startNew()).toBeNull();
		expect(screen.getByRole("button", { name: "Resume" })).toBeVisible();
		expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
		const nextsWhilePaused = named(calls, "jobs/next").length;

		await user.click(screen.getByRole("button", { name: "Resume" }));
		await waitFor(() => expect(named(calls, "jobs/next").length).toBeGreaterThan(nextsWhilePaused));
		expect(screen.queryByText("The import is paused.")).toBeNull();

		await user.click(screen.getByRole("button", { name: "Cancel import" }));
		const dialog = await screen.findByRole("alertdialog");
		expect(within(dialog).getByText("Cancel this import?")).toHaveClass("text-lg", "font-semibold");
		expect(named(calls, "jobs/cancel")).toEqual([]);
		await user.click(within(dialog).getByRole("button", { name: "Keep importing" }));
		await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
		expect(named(calls, "jobs/cancel")).toEqual([]);

		await user.click(screen.getByRole("button", { name: "Cancel import" }));
		const again = await screen.findByRole("alertdialog");
		await user.click(within(again).getByRole("button", { name: "Cancel import" }));
		expect(await screen.findByText("The import was cancelled.")).toBeVisible();
		const controls = calls
			.map((c) => c.route)
			.filter((r) => r === "jobs/pause" || r === "jobs/resume" || r === "jobs/cancel");
		expect(controls).toEqual(["jobs/pause", "jobs/resume", "jobs/cancel"]);
		for (const route of controls) expect(named(calls, route)[0]!.body).toEqual({ id: JOB_ID });
		expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
		// A finished job offers a new import, which the page restarts (Task 16: it was a dead end).
		await user.click(startNew() as HTMLElement);
		expect(restart).toHaveBeenCalledTimes(1);
	});

	it("downloads the failed-records log through apiFetch", async () => {
		const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:log");
		vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
		const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
		const { calls } = mockRoutes({
			"jobs/get": () => real({ status: "completed", counters: counters(3, { failed: 1 }) }),
			"jobs/next": () => real({ status: "completed", counters: counters(3, { failed: 1 }) }),
			"GET log.csv": () =>
				new Response("record,status\n4,failed\n", {
					headers: {
						"content-type": "text/csv; charset=utf-8",
						"content-disposition": `attachment; filename="fluximporter-${JOB_ID}.csv"`,
					},
				}),
		});
		const { user } = renderRun(reopened);
		await user.click(await screen.findByRole("button", { name: "Download failed records" }));
		await waitFor(() => expect(click).toHaveBeenCalledOnce());
		expect(named(calls, "GET log.csv").map((c) => c.path)).toEqual([
			`/_emdash/api/plugins/fluximporter/jobs/log.csv?id=${JOB_ID}&status=failed`,
		]);
		expect(await (create.mock.calls[0]![0] as Blob).text()).toBe("record,status\n4,failed\n");

		await user.click(screen.getByRole("button", { name: "Download log" }));
		await waitFor(() => expect(click).toHaveBeenCalledTimes(2));
		expect(named(calls, "GET log.csv")[1]!.path).toBe(
			`/_emdash/api/plugins/fluximporter/jobs/log.csv?id=${JOB_ID}`,
		);
	});

	it("shows a log the server refuses as a sentence", async () => {
		mockRoutes({
			"jobs/get": () => real({ status: "completed", counters: counters(3) }),
			"jobs/next": () => real({ status: "completed", counters: counters(3) }),
			"GET log.csv": () => fail("LOG_TOO_LARGE", "The log has more than 100000 rows", 413),
		});
		const { user } = renderRun(reopened);
		await user.click(await screen.findByRole("button", { name: "Download log" }));
		expect(
			await screen.findByText(
				"The log is too large to download at once. Download the failed records only.",
			),
		).toBeVisible();
	});

	it("offers Retry failed records after completion with failures", async () => {
		const done = real({ status: "completed", counters: counters(3, { failed: 1 }) });
		const retrying = real({ phase: "retry", counters: counters(3, { failed: 1 }) });
		const held = gate();
		// Each reply a second after the one before, so the driver measures a rate (of 0).
		vi.useFakeTimers({ toFake: ["Date"] });
		const answer = replies(done, retrying, retrying, held.promise);
		const { calls } = mockRoutes({
			"jobs/create": () => real({ status: "created" }),
			"jobs/next": () => {
				vi.setSystemTime(Date.now() + 1000);
				return answer();
			},
			"jobs/retry": () => retrying,
		});
		const { user } = renderRun(draft());
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(counter("Failed")).toBe("1");
		expect(screen.getByRole("link", { name: "View the entries" })).toHaveAttribute(
			"href",
			CONTENT_LINK,
		);
		expect(screen.getByRole("button", { name: "Download log" })).toBeVisible();
		// Only a page that can restart the wizard offers a new import.
		expect(screen.queryByRole("button", { name: "New import" })).toBeNull();
		await user.click(screen.getByRole("button", { name: "Retry failed records" }));
		expect(await screen.findByText("Retrying failed records")).toBeVisible();
		await waitFor(() => expect(named(calls, "jobs/next")).toHaveLength(4));
		// The retry pass recounts, so the counters' sum stands still: no rate of 0 is shown.
		expect(screen.queryByText(/ a second$/)).toBeNull();
		expect(named(calls, "jobs/retry").map((c) => c.body)).toEqual([{ id: JOB_ID }]);
		const order = calls.map((c) => c.route);
		expect(order.indexOf("jobs/retry")).toBeLessThan(order.lastIndexOf("jobs/next"));
		held.open(real({ status: "completed", counters: counters(4) }));
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(screen.queryByRole("button", { name: "Retry failed records" })).toBeNull();
	});

	it("words the missing phase by its action: unpublished, or deleted for Trash", async () => {
		const withMissing = (action: "trash" | "unpublish") =>
			real({
				status: "completed",
				counters: counters(0, { updated: 2, removed: 1 }),
				template: templateSchema.parse({
					version: 1,
					collection: "posts",
					locale: "en",
					key: { from: "id" },
					fields: { title: { from: "title", type: "text" } },
					rules: { owner: "posts-feed", missing: { action } },
				}),
			});
		mockRoutes({
			"jobs/get": () => withMissing("unpublish"),
			"jobs/next": () => withMissing("unpublish"),
		});
		const first = renderRun(reopened);
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(counter("Unpublished")).toBe("1");
		expect(counter("Deleted")).toBe("0");
		first.unmount();
		mockRoutes({ "jobs/get": () => withMissing("trash"), "jobs/next": () => withMissing("trash") });
		renderRun(reopened);
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(counter("Deleted")).toBe("1");
		expect(counter("Unpublished")).toBe("0");
	});

	it("counts the child records by their map (Task 42)", async () => {
		const done = real({
			status: "completed",
			counters: counters(0, { created: 2, childrenCreated: 4, childrenUpdated: 1 }),
			template: templateSchema.parse({
				version: 1,
				source: { format: "json" },
				collection: "courses",
				locale: "en",
				key: { from: "id" },
				fields: { title: { from: "title", type: "text" } },
				children: {
					sessions: {
						from: "sessions",
						collection: "sessions",
						key: { from: "id" },
						fields: { seats: { from: "seats", type: "number" } },
						parent: "course",
					},
				},
				rules: { owner: "courses-feed" },
			}),
		});
		mockRoutes({ "jobs/get": () => done, "jobs/next": () => done });
		renderRun(reopened);
		expect(await screen.findByText("Import complete.")).toBeVisible();
		const counts = screen.getByRole("region", { name: "Records so far" });
		expect(counts).toHaveTextContent("4 sessions created");
		expect(counts).toHaveTextContent("1 updated in sessions");
	});

	it("shows a reopened dry run's counts, and no Retry", async () => {
		const dry = job({ id: JOB_ID, status: "completed", counters: counters(2, { failed: 1 }) });
		mockRoutes({ "jobs/get": () => dry, "jobs/next": () => dry });
		renderRun(reopened);
		expect(await screen.findByText("This was a dry run: nothing was written.")).toBeVisible();
		expect(counter("Created")).toBe("2");
		expect(counter("Failed")).toBe("1");
		expect(screen.queryByRole("button", { name: "Retry failed records" })).toBeNull();
		expect(screen.queryByRole("link", { name: "View the entries" })).toBeNull();
	});

	describe("a finished dry run of a source's staged file (Task 34)", () => {
		const dry = (over: Partial<Job> = {}) =>
			job({
				id: JOB_ID,
				status: "completed",
				counters: counters(1),
				sourceId: "S1",
				feedSourceId: "S1",
				templateId: "T1",
				templateRevision: 3,
				publish: true,
				...over,
			});
		const REAL_ID = "01JZ00000000000000000REAL1";

		it("offers the real run, which imports the same staged file with what the dry run used", async () => {
			const started = real({ id: REAL_ID, status: "running" });
			const { calls } = mockRoutes({
				"jobs/get": () => dry({ onlyKey: "isbn-2", missingLimit: false }),
				"jobs/next": (b) =>
					(b as { id: string }).id === REAL_ID
						? real({ id: REAL_ID, status: "completed", counters: counters(1) })
						: dry({ onlyKey: "isbn-2", missingLimit: false }),
				"jobs/create": () => started,
			});
			window.history.replaceState({ router: 1 }, "", `/import?step=run&job=${JOB_ID}`);
			const { user } = renderRun(reopened);
			const button = await screen.findByRole("button", { name: "Import for real" });
			await user.click(button);
			await user.click(button);
			await waitFor(() => expect(named(calls, "jobs/create")).toHaveLength(1));
			// The server builds the real run from the dry run itself (Ruling 38).
			expect(named(calls, "jobs/create")[0]?.body).toEqual({ dryRunOf: JOB_ID, dryRun: false });
			expect(await screen.findByText("Import complete.")).toBeVisible();
			expect(new URLSearchParams(window.location.search).get("job")).toBe(REAL_ID);
			expect(screen.queryByRole("button", { name: "Import for real" })).toBeNull();
			// Focus moves from the gone button to the status line, which names the import's state.
			expect(document.activeElement).toHaveAttribute("aria-live", "polite");
		});

		it("says a reopened dry run is complete, not the import (M8)", async () => {
			mockRoutes({ "jobs/get": () => dry(), "jobs/next": () => dry() });
			renderRun(reopened);
			expect(await screen.findByText("Dry run complete.")).toBeVisible();
			expect(screen.queryByText("Import complete.")).toBeNull();
			expect(screen.queryByText(/was imported/)).toBeNull();
		});

		it("says a reopened dry run was imported, links its import, and offers no second (M8)", async () => {
			const used = dry({ startedAs: REAL_ID });
			const { calls } = mockRoutes({
				"jobs/get": (b) =>
					(b as { id: string }).id === REAL_ID ? real({ id: REAL_ID, status: "completed" }) : used,
				"jobs/next": () => used,
			});
			renderRun(reopened);
			expect(await screen.findByText("Dry run complete.")).toBeVisible();
			expect(await screen.findByText("This dry run was imported.")).toBeVisible();
			expect(named(calls, "jobs/get").map((c) => c.body)).toContainEqual({ id: REAL_ID });
			expect(screen.getByRole("link", { name: "Open the import" })).toHaveAttribute(
				"href",
				expect.stringContaining(`job=${REAL_ID}`),
			);
			expect(screen.queryByRole("button", { name: "Import for real" })).toBeNull();
		});

		it("treats a claim whose import was never created as not imported, and offers the real run (Task 34 N1)", async () => {
			// The claim was written, then the import's creation failed: its job answers 404.
			const stuck = dry({ startedAs: REAL_ID });
			const { calls } = mockRoutes({
				"jobs/get": (b) =>
					(b as { id: string }).id === REAL_ID
						? fail("NOT_FOUND", `Job ${REAL_ID} not found`, 404)
						: stuck,
				"jobs/next": (b) =>
					(b as { id: string }).id === REAL_ID
						? real({ id: REAL_ID, status: "completed", counters: counters(1) })
						: stuck,
				"jobs/create": () => real({ id: REAL_ID, status: "running" }),
			});
			const { user } = renderRun(reopened);
			const button = await screen.findByRole("button", { name: "Import for real" });
			expect(screen.queryByText("This dry run was imported.")).toBeNull();
			expect(screen.queryByRole("link", { name: "Open the import" })).toBeNull();
			await user.click(button);
			// The server repairs the claim under the same ID.
			expect(named(calls, "jobs/create")[0]?.body).toEqual({ dryRunOf: JOB_ID, dryRun: false });
			expect(await screen.findByText("Import complete.")).toBeVisible();
		});

		it("keeps the button and its focus on a 403, which it no longer acts on (M7)", async () => {
			const { calls } = mockRoutes({
				"jobs/get": () => dry(),
				"jobs/next": () => dry(),
				"jobs/create": () => fail("FORBIDDEN", "Insufficient permissions", 403),
			});
			const { user } = renderRun(reopened);
			const button = await screen.findByRole("button", { name: "Import for real" });
			await user.click(button);
			expect(await screen.findByRole("alert")).toBeVisible();
			expect(button).toBeInTheDocument();
			expect(button).toHaveFocus();
			expect(button).toHaveAttribute("aria-disabled", "true");
			await user.click(button);
			expect(named(calls, "jobs/create")).toHaveLength(1);
		});

		it("offers no real run for a dry run without a source, a failed one, a real import or an agent's", async () => {
			const { sourceId: _s, feedSourceId: _f, ...noSource } = dry();
			for (const shown of [
				noSource as Job,
				dry({ status: "failed", error: { code: "KEY_NOT_FOUND", message: "x" } }),
				real({ status: "completed", sourceId: "S1" }),
				// Task 34 N2: an agent's dry run is the agent's to import (start_import).
				dry({ origin: "agent" }),
			]) {
				mockRoutes({ "jobs/get": () => shown, "jobs/next": () => shown });
				const { unmount } = renderRun(reopened);
				await screen.findByRole("region", { name: "Records so far" });
				expect(screen.queryByRole("button", { name: "Import for real" })).toBeNull();
				unmount();
			}
		});

		it("says why the real run was refused, keeping the button and its focus", async () => {
			mockRoutes({
				"jobs/get": () => dry(),
				"jobs/next": () => dry(),
				"jobs/create": () => fail("NO_STAGED_FILE", "gone", 409),
			});
			const { user } = renderRun(reopened);
			const button = await screen.findByRole("button", { name: "Import for real" });
			await user.click(button);
			expect(await screen.findByRole("alert")).toHaveTextContent(
				"The file from the last fetch is no longer stored.",
			);
			expect(button).toHaveFocus();
			expect(button).not.toHaveAttribute("aria-disabled");
		});

		it("names a dry run that found no record with the key, with no Resume", async () => {
			const failed = dry({
				status: "failed",
				onlyKey: "nope",
				error: { code: "KEY_NOT_FOUND", message: 'No record in the file has the key "nope"' },
			});
			mockRoutes({ "jobs/get": () => failed, "jobs/next": () => failed });
			renderRun(reopened, { restart: vi.fn() });
			expect(
				await screen.findByText("No record in the file has this key, so nothing was imported.", {
					exact: false,
				}),
			).toBeVisible();
			expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
		});
	});

	it("shows the error and Try again after the driver gives up", async () => {
		vi.useFakeTimers();
		let failures = 0;
		const { calls } = mockRoutes({
			"jobs/get": () => real({ counters: counters(1) }),
			"jobs/next": () => {
				if (failures < 4) {
					failures += 1;
					return fail("INTERNAL_ERROR", "Worker overloaded", 503);
				}
				return real({ status: "completed", counters: counters(4) });
			},
		});
		const { user } = renderRun(reopened, { fakeTimers: true });
		await tick();
		expect(screen.getByText("Connection lost; retrying (1 of 3)")).toBeVisible();
		await tick(1000);
		expect(screen.getByText("Connection lost; retrying (2 of 3)")).toBeVisible();
		await tick(3000);
		expect(screen.getByText("Connection lost; retrying (3 of 3)")).toBeVisible();
		await tick(9000);
		expect(named(calls, "jobs/next")).toHaveLength(4);
		expect(screen.getByText("Something went wrong on the server. Try again.")).toBeVisible();
		expect(screen.queryByText(/retrying/)).toBeNull();
		await user.click(screen.getByRole("button", { name: "Try again" }));
		await tick();
		expect(screen.getByText("Import complete.")).toBeVisible();
		expect(named(calls, "jobs/next")).toHaveLength(5);
	});

	it("stops driving and shows the administrators-only sentence on a 403", async () => {
		vi.useFakeTimers();
		const { calls } = mockRoutes({
			"jobs/get": () => real({ counters: counters(1) }),
			"jobs/next": () => fail("FORBIDDEN", "Insufficient permissions", 403),
		});
		renderRun(reopened, { fakeTimers: true });
		await tick();
		expect(screen.getByText("Only administrators can import.")).toBeVisible();
		await tick(20_000);
		expect(named(calls, "jobs/next")).toHaveLength(1);
		expect(screen.queryByText("Insufficient permissions")).toBeNull();
		expect(screen.queryByText(/retrying/)).toBeNull();
		expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
		// Pause and Cancel could only answer 403 again (review minor 4).
		expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Cancel import" })).toBeNull();
	});

	it("hides the controls when a control answers 403", async () => {
		mockRoutes({
			"jobs/get": () => real({ status: "paused", counters: counters(1) }),
			"jobs/next": () => real({ status: "paused", counters: counters(1) }),
			"jobs/resume": () => fail("FORBIDDEN", "Insufficient permissions", 403),
		});
		const { user } = renderRun(reopened);
		await user.click(await screen.findByRole("button", { name: "Resume" }));
		expect(await screen.findByText("Only administrators can import.")).toBeVisible();
		expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Cancel import" })).toBeNull();
	});

	it("a failed job's source_missing message never shows the upload ID", async () => {
		const failed = real({
			status: "failed",
			counters: counters(2),
			error: { code: "source_missing", message: `Upload ${DRY_UPLOAD} not found` },
		});
		mockRoutes({ "jobs/get": () => failed, "jobs/next": () => failed });
		renderRun(reopened, { restart: vi.fn() });
		expect(
			await screen.findByText(
				"The file for this import is no longer available; start a new import.",
			),
		).toBeVisible();
		expect(document.body.textContent).not.toContain(DRY_UPLOAD);
	});

	it.each([
		["source_missing", "The file for this import is no longer available; start a new import."],
		["invalid_template", "The import settings no longer fit the collection."],
	])(
		"offers no Resume for a job failed with %s, and starts a new import (final review 2)",
		async (code, sentence) => {
			const failed = real({
				status: "failed",
				counters: counters(2),
				error: { code, message: "x" },
			});
			const { calls } = mockRoutes({ "jobs/get": () => failed, "jobs/next": () => failed });
			const restart = vi.fn();
			const { user } = renderRun(reopened, { restart });
			expect(await screen.findByText(sentence)).toBeVisible();
			expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
			await user.click(screen.getByRole("button", { name: "New import" }));
			expect(restart).toHaveBeenCalledOnce();
			expect(named(calls, "jobs/resume")).toEqual([]);
		},
	);

	it("offers no Resume for a job failed with TOO_FEW_RECORDS, which fails again on the same file", async () => {
		const message = "The source has 3 records; this import needs at least 50";
		const failed = real({
			status: "failed",
			counters: counters(0),
			error: { code: "TOO_FEW_RECORDS", message },
		});
		const { calls } = mockRoutes({ "jobs/get": () => failed, "jobs/next": () => failed });
		renderRun(reopened, { restart: vi.fn() });
		expect(await screen.findByText(message, { exact: false })).toBeVisible();
		expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
		expect(screen.getByRole("button", { name: "New import" })).toBeVisible();
		expect(named(calls, "jobs/resume")).toEqual([]);
	});

	it("offers New import once the job ends, and leaves See all imports to the page title", async () => {
		const held = gate();
		const answer = replies(real({ counters: counters(1) }), held.promise);
		mockRoutes({ "jobs/get": () => real({ counters: counters(1) }), "jobs/next": answer });
		renderRun(reopened, { restart: vi.fn() });
		expect(await screen.findByRole("button", { name: "Pause" })).toBeVisible();
		expect(screen.queryByRole("button", { name: "New import" })).toBeNull();
		held.open(real({ status: "completed", counters: counters(3) }));
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(screen.getByRole("button", { name: "New import" })).toBeVisible();
		// The wizard's title links to the Imports home on Run (wizard.test.tsx), so the step does not.
		expect(screen.queryByRole("link", { name: "See all imports" })).toBeNull();
	});

	it("makes View the entries the one primary action of a completed import (Copy)", async () => {
		const done = real({ status: "completed", counters: counters(2) });
		mockRoutes({ "jobs/get": () => done, "jobs/next": () => done });
		renderRun(reopened, { restart: vi.fn() });
		const view = await screen.findByRole("link", { name: "View the entries" });
		expect(view).toHaveAttribute("href", "/_emdash/admin/content/posts");
		expect(counter("Created")).toBe("2");
		expect(screen.getByRole("button", { name: "Download log" })).toBeVisible();
	});

	it("offers Start a new import beside Resume for a job that failed otherwise", async () => {
		const failed = real({
			status: "failed",
			counters: counters(2),
			error: { code: "internal", message: "D1 timed out" },
		});
		mockRoutes({ "jobs/get": () => failed, "jobs/next": () => failed });
		renderRun(reopened, { restart: vi.fn() });
		expect(await screen.findByRole("button", { name: "Resume" })).toBeVisible();
		expect(screen.getByRole("button", { name: "New import" })).toBeVisible();
	});

	it.each([
		["NOT_FOUND", 404, "This item no longer exists."],
		["VALIDATION_ERROR", 400, "The request was not valid. Check your entries and try again."],
	])(
		"offers Start a new import, not Try again, when jobs/get answers %s (final review 2)",
		async (code, status, sentence) => {
			mockRoutes({ "jobs/get": () => fail(code, "No such job", status) });
			const restart = vi.fn();
			const { user } = renderRun(reopened, { restart });
			expect(await screen.findByText(sentence)).toBeVisible();
			expect(screen.getByRole("alert")).toHaveTextContent(sentence);
			expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
			await user.click(screen.getByRole("button", { name: "New import" }));
			expect(restart).toHaveBeenCalledOnce();
		},
	);

	it.each([
		["INTERNAL_ERROR", 500],
		["RATE_LIMITED", 429],
		["UNAUTHORIZED", 401],
	])("keeps Try again when jobs/get answers %s", async (code, status) => {
		let reads = 0;
		const { calls } = mockRoutes({
			"jobs/get": () => {
				reads += 1;
				return reads === 1 ? fail(code, "Not now", status) : real({ status: "completed" });
			},
			"jobs/next": () => real({ status: "completed" }),
		});
		const { user } = renderRun(reopened, { restart: vi.fn() });
		const again = await screen.findByRole("button", { name: "Try again" });
		expect(screen.queryByRole("button", { name: "New import" })).toBeNull();
		await user.click(again);
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(named(calls, "jobs/get")).toHaveLength(2);
	});

	it("shows the administrators-only sentence alone when jobs/get answers 403", async () => {
		mockRoutes({ "jobs/get": () => fail("FORBIDDEN", "Insufficient permissions", 403) });
		renderRun(reopened, { restart: vi.fn() });
		expect(await screen.findByText("Only administrators can import.")).toBeVisible();
		expect(screen.queryByRole("button")).toBeNull();
	});

	it("shows a failed job's error and resumes it", async () => {
		const failed = real({
			status: "failed",
			counters: counters(2),
			error: { code: "internal", message: "D1 timed out" },
		});
		const { calls } = mockRoutes({
			"jobs/get": () => failed,
			"jobs/next": replies(failed, real({ status: "completed", counters: counters(4) })),
			"jobs/resume": () => real({ counters: counters(2) }),
		});
		const { user } = renderRun(reopened);
		expect(
			await screen.findByText(
				"The import stopped after repeated unexpected errors. Resume it to try again.",
			),
		).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Resume" }));
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(named(calls, "jobs/resume").map((c) => c.body)).toEqual([{ id: JOB_ID }]);
	});

	it("shows a refused jobs/create with Try again, which creates the job", async () => {
		let refused = false;
		const { calls } = mockRoutes({
			"jobs/create": () => {
				if (refused) return real({ status: "created" });
				refused = true;
				return fail("INVALID_TEMPLATE", "The template does not fit", 400, {
					problems: ['Field "title" has type "text"'],
				});
			},
			"jobs/next": () => real({ status: "completed", counters: counters(4) }),
		});
		const { user } = renderRun(draft());
		expect(await screen.findByText("The import settings do not fit the collection.")).toBeVisible();
		expect(screen.getByText('Field "title" has type "text"')).toBeVisible();
		expect(window.location.search).not.toContain("job=");
		await user.click(screen.getByRole("button", { name: "Try again" }));
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(named(calls, "jobs/create")).toHaveLength(2);
	});

	it("a remount while jobs/create is in flight sends one jobs/create", async () => {
		const held = gate();
		const { calls } = mockRoutes({
			"jobs/create": () => held.promise,
			"jobs/get": () => real({ counters: counters(0) }),
			"jobs/next": () => real({ status: "completed", counters: counters(4) }),
		});
		function Remount() {
			const [key, setKey] = useState(0);
			return (
				<>
					<button type="button" onClick={() => setKey((k) => k + 1)}>
						remount
					</button>
					<RunStep key={key} />
				</>
			);
		}
		const { user } = renderAdmin(
			<WizardProvider initial={draft()}>
				<Remount />
			</WizardProvider>,
		);
		await waitFor(() => expect(named(calls, "jobs/create")).toHaveLength(1));
		await user.click(screen.getByRole("button", { name: "remount" }));
		await user.click(screen.getByRole("button", { name: "remount" }));
		held.open(real({ status: "created" }));
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(named(calls, "jobs/create")).toHaveLength(1);
		expect(new URLSearchParams(window.location.search).get("job")).toBe(JOB_ID);
	});
	it("returns to Run when jobs/create answers after the step bar left it (final review 5)", async () => {
		const held = gate();
		const { calls } = mockRoutes({
			"jobs/create": () => held.promise,
			"jobs/get": () => real({ counters: counters(0) }),
			"jobs/next": () => real({ status: "completed", counters: counters(4) }),
		});
		const probe: { state?: WizardState; dispatch?: (a: WizardAction) => void } = {};
		function Steps() {
			const { state, dispatch } = useWizard();
			probe.state = state;
			probe.dispatch = dispatch;
			return state.step === "run" ? <RunStep /> : <p>{`step: ${state.step}`}</p>;
		}
		renderAdmin(
			<WizardProvider initial={draft()}>
				<Steps />
			</WizardProvider>,
		);
		await waitFor(() => expect(named(calls, "jobs/create")).toHaveLength(1));
		act(() => probe.dispatch?.({ type: "stepChanged", step: "preview" }));
		expect(screen.getByText("step: preview")).toBeVisible();
		held.open(real({ status: "created" }));
		expect(await screen.findByText("Import complete.")).toBeVisible();
		expect(probe.state?.step).toBe("run");
		// Once a run exists, only Run can be shown.
		act(() => probe.dispatch?.({ type: "stepChanged", step: "preview" }));
		expect(probe.state?.step).toBe("run");
		expect(screen.getByText("Import complete.")).toBeVisible();
		expect(named(calls, "jobs/create")).toHaveLength(1);
	});

	describe("says how the entries will go live (final review 1)", () => {
		it("says it from the options before the job starts, then from the job while it runs", async () => {
			const created = gate();
			const next = gate();
			mockRoutes({
				"jobs/create": () => created.promise,
				"jobs/next": replies(next.promise),
			});
			renderRun(draft({ options: { ...DEFAULT_OPTIONS, status: "draft" } }));
			expect(await screen.findByText("Entries will be saved as drafts.")).toBeVisible();
			expect(screen.getByText("Starting the import")).toBeVisible();
			created.open(real({ status: "created", publish: false }));
			expect(await screen.findByText("Importing")).toBeVisible();
			expect(screen.getByText("Entries will be saved as drafts.")).toBeVisible();
			next.open(real({ status: "completed", publish: false, counters: counters(4) }));
			expect(await screen.findByText("Import complete.")).toBeVisible();
			expect(screen.queryByText("Entries will be saved as drafts.")).toBeNull();
		});

		it("says the default options publish before the job starts", async () => {
			const created = gate();
			mockRoutes({ "jobs/create": () => created.promise });
			renderRun(draft());
			expect(await screen.findByText("Entries will be published.")).toBeVisible();
		});

		it.each<[string, Partial<Job>, string]>([
			["a published", { publish: true }, "Entries will be published."],
			["a draft", { publish: false }, "Entries will be saved as drafts."],
			[
				"a fixed-date",
				{
					publish: true,
					template: templateSchema.parse({
						...real().template,
						publishAt: { expr: '"2026-12-01T09:30"', tz: "site" },
					}),
				},
				"Entries will be scheduled for 2026-12-01 09:30, in the site's timezone.",
			],
			[
				"a feed-dated",
				{
					publish: true,
					template: templateSchema.parse({ ...real().template, publishAt: { from: "go_live" } }),
				},
				"Entries will be scheduled by the date in the source key go_live.",
			],
		])("says it for %s job reopened by URL", async (_name, over, sentence) => {
			const held = gate();
			mockRoutes({
				"jobs/get": () => real({ counters: counters(1), ...over }),
				"jobs/next": replies(held.promise),
			});
			renderRun(reopened);
			expect(await screen.findByText(sentence)).toBeVisible();
		});

		it("says nothing for a running dry run, which writes nothing", async () => {
			const held = gate();
			mockRoutes({
				"jobs/get": () => job({ id: JOB_ID, status: "running", publish: true }),
				"jobs/next": replies(held.promise),
			});
			renderRun(reopened);
			expect(await screen.findByText("This was a dry run: nothing was written.")).toBeVisible();
			expect(screen.queryByText(/^Entries will/)).toBeNull();
		});

		it("says nothing of the draft's options while a reopened job is read", async () => {
			const held = gate();
			mockRoutes({ "jobs/get": () => held.promise });
			renderRun(reopened);
			expect(screen.getByText("Starting the import")).toBeVisible();
			expect(screen.queryByText(/^Entries will/)).toBeNull();
		});
	});

	/** Pauses, or cancels and confirms, with fake timers. */
	async function stopBy(user: UserEvent, how: "pause" | "cancel") {
		if (how === "pause") {
			await user.click(screen.getByRole("button", { name: "Pause" }));
			await tick();
			expect(screen.getByText("The import is paused.")).toBeVisible();
			return;
		}
		await user.click(screen.getByRole("button", { name: "Cancel import" }));
		await tick();
		const dialog = screen.getByRole("alertdialog");
		await user.click(within(dialog).getByRole("button", { name: "Cancel import" }));
		await tick();
		expect(screen.getByText("The import was cancelled.")).toBeVisible();
	}

	const stopped = (status: "paused" | "cancelled") => real({ status, counters: counters(1) });

	it.each(["pause", "cancel"] as const)(
		"drops the driver's error once a %s stops the job (review 1)",
		async (how) => {
			vi.useFakeTimers();
			mockRoutes({
				"jobs/get": () => real({ counters: counters(1) }),
				"jobs/next": () => fail("INTERNAL_ERROR", "Worker overloaded", 503),
				"jobs/pause": () => stopped("paused"),
				"jobs/cancel": () => stopped("cancelled"),
			});
			const { user } = renderRun(reopened, { fakeTimers: true });
			await tick();
			await tick(1000);
			await tick(3000);
			await tick(9000);
			expect(screen.getByRole("alert")).toHaveTextContent(
				"Something went wrong on the server. Try again.",
			);
			await stopBy(user, how);
			expect(screen.queryByRole("alert")).toBeNull();
			expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
		},
	);

	it.each([
		["pause", "a lease wait"],
		["cancel", "a lease wait"],
		["pause", "a retry"],
		["cancel", "a retry"],
	] as const)("can %s during %s, and the driver stops at once", async (how, during) => {
		vi.useFakeTimers();
		const lease = { holder: "other-tab", expiresAt: Date.now() + 30_000 };
		const { calls } = mockRoutes({
			"jobs/get": () => real({ counters: counters(1) }),
			"jobs/next": () =>
				during === "a retry"
					? fail("INTERNAL_ERROR", "Worker overloaded", 503)
					: real({ counters: counters(1), lease }),
			"jobs/pause": () => stopped("paused"),
			"jobs/cancel": () => stopped("cancelled"),
		});
		const { user } = renderRun(reopened, { fakeTimers: true });
		await tick();
		expect(
			screen.getByText(
				during === "a retry"
					? "Connection lost; retrying (1 of 3)"
					: "Waiting for the previous batch to finish",
			),
		).toBeVisible();
		await stopBy(user, how);
		const sent = named(calls, "jobs/next").length;
		await tick(60_000);
		expect(named(calls, "jobs/next")).toHaveLength(sent);
		expect(screen.queryByText(/retrying|Waiting/)).toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
	});
});
