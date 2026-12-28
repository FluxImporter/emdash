import { createHash } from "node:crypto";
import type { PluginContext } from "emdash";
import { describe, expect, it } from "vitest";
import { JobError, JobExistsError } from "../../src/engine/jobs.js";
import type { Job } from "../../src/engine/types.js";
import { type JobRequest, jobTemplateRef } from "../../src/plugin/job-templates.js";
import {
	cancelLaunched,
	errorCode,
	type LaunchDeps,
	launch,
	markDue,
	userRoleOf,
} from "../../src/plugin/launch.js";
import { pushPinOf } from "../../src/plugin/push-pin.js";
import {
	BUSY_SCAN_PAGES,
	PUMP_SCHEDULE,
	PUMP_TASK,
	type ScheduleRow,
	sourcePinOf,
	writeSchedule,
} from "../../src/plugin/schedules.js";
import { ServiceError } from "../../src/plugin/service.js";
import {
	jobFromSource,
	type SkippedJob,
	type SourceDeps,
	type SourceRow,
} from "../../src/plugin/sources.js";
import { dismissPublishWarning } from "../../src/plugin/templates.js";
import type { PushReceiver } from "../../src/sources/provider.js";
import { FakeStorage, fakeProviderContext, MemorySettings, makeDeps } from "./fakes.js";
import {
	jobRow,
	NOW,
	PLAIN,
	savedTemplate,
	scheduleDeps,
	scheduleRow,
	sourceRow,
} from "./schedule-fakes.js";

const AT = new Date(NOW).toISOString();

type Users = NonNullable<PluginContext["users"]>;
type UserInfo = NonNullable<Awaited<ReturnType<Users["get"]>>>;

/** `ctx.users` over a map, as `users:read` gives it. */
function usersOf(rows: ReadonlyMap<string, UserInfo>): Users {
	return {
		get: async (id) => rows.get(id) ?? null,
		getByEmail: async () => null,
		list: async () => ({ items: [...rows.values()] }),
	};
}

/** `setup`'s row options; `due: undefined` leaves the schedule without a due mark (preflight F3). */
type RowOptions = Omit<Partial<ScheduleRow>, "due"> & { due?: ScheduleRow["due"] | undefined };

/**
 * The launch's dependencies over `scheduleDeps`: Admin "admin" (50), editor "editor" (40), a
 * disabled Admin "disabled" (EmDash still returns the user with its role, spec F13) and "odd",
 * whose role is not a number. `create` records each request and answers with `answer`, storing a
 * job it returns; `cancel` is the real `cancelLaunched` over the same jobs and sources.
 */
async function setup(extra: RowOptions = {}) {
	const { deps: base, clock } = await scheduleDeps();
	const users = new Map<string, UserInfo>(
		(
			[
				["admin", 50],
				["editor", 40],
				["disabled", 50],
				["odd", Number.NaN],
			] as const
		).map(([id, role]) => [id, { id, email: `${id}@x`, name: null, role, createdAt: AT }]),
	);
	const requests: JobRequest[] = [];
	const warnings: string[] = [];
	const fake = {
		answer: async (request: JobRequest): Promise<Job | SkippedJob> =>
			jobRow(request.id ?? "", { origin: "schedule", scheduleId: request.scheduleId ?? "" }),
	};
	const engine = { ...makeDeps({ clock }).deps, jobs: base.jobs };
	let ids = 0;
	const warn = (message: string) => {
		warnings.push(message);
	};
	const deps: LaunchDeps = {
		schedules: base.schedules,
		jobs: base.jobs,
		templates: base.templates,
		sources: base.sources,
		cron: base.cron,
		userRole: userRoleOf(usersOf(users), warn),
		create: async (request) => {
			requests.push(request);
			const result = await fake.answer(request);
			if ("id" in result) await base.jobs.put(result.id, result);
			return result;
		},
		cancel: (jobId) =>
			cancelLaunched(
				{
					deps: engine,
					uploads: { delete: async () => {} },
					keep: async () => false,
					sources: { sources: base.sources },
				},
				jobId,
			),
		warn,
		now: () => clock.t,
		newId: () => `J${++ids}`,
		// No schedule here has notify; notify.test.ts covers the alerts.
		mail: { send: null, site: { name: "Site", url: "https://site.example" } },
	};
	const sourcePin = await sourcePinOf(sourceRow("S1"));
	const { due, ...rest } = extra;
	const mark = "due" in extra ? due : { at: AT };
	await base.schedules.put(
		"A",
		scheduleRow("A", { sourcePin, ...rest, ...(mark ? { due: mark } : {}) }),
	);
	const row = async () => (await base.schedules.get("A")) as ScheduleRow;
	const markAgain = (force?: true) =>
		writeSchedule(base.schedules, "A", undefined, (r) => ({
			...r,
			due: { at: AT, ...(force ? { force } : {}) },
		}));
	return { deps, base, clock, requests, warnings, fake, row, markAgain };
}

const PUSH_RECEIVER: PushReceiver = {
	toggleField: "push",
	maxBytes: 1,
	secretOf: () => ({ from: "generated" }),
	deliveryId: () => null,
	verify: async () => "invalid",
	hints: () => [],
};

describe('launch (spec "Launch")', () => {
	it("creates the job under the claimed ID with the schedule's options, and records it started", async () => {
		const t = await setup({
			templateId: "T2",
			missing: { maxPercent: 5 },
			due: { at: AT, force: true },
		});
		expect(await launch(t.deps, await t.row())).toBe("started");
		expect(t.requests).toEqual([
			{
				id: "J1",
				sourceId: "S1",
				templateId: "T2",
				templateRevision: 1,
				dryRun: false,
				force: true,
				origin: "schedule",
				scheduleId: "A",
				scheduled: "open",
				feedSourceId: "S1",
				publish: true,
				batchSize: 50,
				budgetMs: 4000,
				journal: true,
				missing: { maxPercent: 5 },
			},
		]);
		const row = await t.row();
		expect(row).toMatchObject({
			lastLaunch: { at: AT, outcome: "started", jobId: "J1" },
			launchFailures: 0,
			enabled: true,
		});
		expect(row).not.toHaveProperty("current");
		expect(row).not.toHaveProperty("due");
	});

	it.each([
		["template", {}],
		[false, { missing: false }],
	] as const)("maps the schedule's missing %j to the job options %j", async (missing, expected) => {
		const t = await setup({ templateId: "T2", missing });
		await launch(t.deps, await t.row());
		expect(t.requests[0]).toMatchObject(expected);
		if (missing === "template") expect(t.requests[0]).not.toHaveProperty("missing");
	});

	it("still runs after the publish warning is dismissed for its template, which keeps its revision (§2.18.5, D43)", async () => {
		const t = await setup();
		const before = await t.base.templates.get("T1");
		expect(await dismissPublishWarning({ templates: t.base.templates }, "T1")).toEqual({
			dismissed: true,
		});
		const after = await t.base.templates.get("T1");
		expect(after).toEqual({ ...before, publishWarningDismissed: true });
		expect(await launch(t.deps, await t.row())).toBe("started");
		expect(t.requests).toEqual([
			expect.objectContaining({ templateId: "T1", templateRevision: before?.revision }),
		]);
		expect(await t.row()).toMatchObject({ enabled: true, lastLaunch: { outcome: "started" } });
	});

	it("a schedule passes minRecords to its job", async () => {
		const t = await setup({ minRecords: 10 });
		await launch(t.deps, await t.row());
		expect(t.requests[0]?.minRecords).toBe(10);
	});

	it("records unchanged content and resets the failure count", async () => {
		const t = await setup({ launchFailures: 2 });
		t.fake.answer = async () => ({ skipped: "unchanged", sourceId: "S1", uploadId: "u1" });
		expect(await launch(t.deps, await t.row())).toBe("unchanged");
		expect(await t.row()).toMatchObject({
			lastLaunch: { at: AT, outcome: "unchanged" },
			launchFailures: 0,
		});
	});

	it("is busy while another real import reads the source: records busy and clears the mark (spec Ruling 33)", async () => {
		const t = await setup();
		await t.base.jobs.put("J9", jobRow("J9", { status: "running", feedSourceId: "S1" }));
		expect(await launch(t.deps, await t.row())).toBe("busy");
		const row = await t.row();
		expect(row.lastLaunch).toEqual({ at: AT, outcome: "busy", jobId: "J9" });
		expect(row).not.toHaveProperty("due");
		expect(t.requests).toEqual([]);
	});

	it("is busy over a push mark and keeps it, so the mark launches once the source is free (review I1)", async () => {
		const t = await setup({ due: { at: AT, push: true } });
		await t.base.jobs.put("J9", jobRow("J9", { status: "running", feedSourceId: "S1" }));
		expect(await launch(t.deps, await t.row())).toBe("busy");
		const row = await t.row();
		expect(row.lastLaunch).toEqual({ at: AT, outcome: "busy", jobId: "J9" });
		// It waits a minute (review C1), so other due schedules launch meanwhile.
		expect(row.due).toEqual({ at: new Date(NOW + 60_000).toISOString(), push: true });
	});

	it("is busy while the schedule's own job waits for finalization, whatever its status", async () => {
		const t = await setup();
		// Failed, so busyJob passes it, but still open: the pump has not finalized it yet.
		await t.base.jobs.put(
			"F1",
			jobRow("F1", { status: "failed", feedSourceId: "S1", scheduleId: "A", scheduled: "open" }),
		);
		// Another schedule's open job does not make this one busy.
		await t.base.jobs.put(
			"F2",
			jobRow("F2", { status: "failed", feedSourceId: "S2", scheduleId: "B", scheduled: "open" }),
		);
		let queries = 0;
		const query = t.base.jobs.query.bind(t.base.jobs);
		t.base.jobs.query = (opts) => {
			queries++;
			return query(opts);
		};
		expect(await launch(t.deps, await t.row())).toBe("busy");
		// The busy scan and one indexed query of the open jobs.
		expect(queries).toBe(2);
		const row = await t.row();
		expect(row.lastLaunch).toEqual({ at: AT, outcome: "busy", jobId: "F1" });
		expect(row).not.toHaveProperty("due");
		expect(t.requests).toEqual([]);
		await t.base.jobs.put("F1", { ...((await t.base.jobs.get("F1")) as Job), scheduled: "closed" });
		await t.markAgain();
		expect(await launch(t.deps, await t.row())).toBe("started");
	});

	it("is not busy for unfinished dry runs, and fails closed past the busy scan's cap (preflight F13)", async () => {
		const t = await setup();
		const dryRuns = BUSY_SCAN_PAGES * 20;
		for (let i = 0; i < dryRuns; i++) {
			const id = `D${String(i).padStart(3, "0")}`;
			await t.base.jobs.put(id, jobRow(id, { dryRun: true, feedSourceId: "S1" }));
		}
		expect(await launch(t.deps, await t.row())).toBe("started");
		await t.markAgain();
		await t.base.jobs.put("D999", jobRow("D999", { dryRun: true, feedSourceId: "S1" }));
		expect(await launch(t.deps, await t.row())).toBe("busy");
		expect((await t.row()).lastLaunch).toMatchObject({ outcome: "busy" });
		expect(t.requests).toHaveLength(1);
	});

	it("leaves a young claim with no job in flight, and replaces a stale claim or one whose job finished (plan Ruling 20)", async () => {
		const young = { jobId: "X", claimedAt: new Date(NOW - 60_000).toISOString() };
		const t = await setup({ current: young });
		expect(await launch(t.deps, await t.row())).toBe("in_flight");
		expect(await t.row()).toMatchObject({ current: young, due: { at: AT } });
		t.clock.t += 600_000;
		expect(await launch(t.deps, await t.row())).toBe("started");
		await t.base.jobs.put("Y", jobRow("Y", { status: "completed", feedSourceId: "S1" }));
		await writeSchedule(t.base.schedules, "A", undefined, (r) => ({
			...r,
			due: { at: AT },
			current: { jobId: "Y", claimedAt: new Date(t.clock.t).toISOString() },
		}));
		expect(await launch(t.deps, await t.row())).toBe("started");
		expect(t.requests.map((r) => r.id)).toEqual(["J2", "J3"]);
	});

	it("retries a claim whose compare-and-set lost to another write, keeping that write (F16)", async () => {
		const t = await setup();
		const cas = t.base.schedules.compareAndSet.bind(t.base.schedules);
		let interposed = false;
		t.base.schedules.compareAndSet = async (id, revision, data) => {
			if (!interposed) {
				interposed = true;
				// A route write lands between the claim's read and its compare-and-set.
				const read = await t.base.schedules.getVersioned(id);
				if (read) await cas(id, read.revision, { ...read.value, name: "renamed" });
			}
			return cas(id, revision, data);
		};
		expect(await launch(t.deps, await t.row())).toBe("started");
		expect(await t.row()).toMatchObject({ name: "renamed", lastLaunch: { jobId: "J1" } });
		expect(t.requests).toHaveLength(1);
	});

	it.each([
		["template_gone", "TEMPLATE_NOT_FOUND", { templateId: "nope" }],
		["template_changed", "TEMPLATE_CHANGED", { templateRevision: 2 }],
		["source_gone", "SOURCE_NOT_FOUND", { sourceId: "S9" }],
		["source_changed", "SOURCE_CHANGED", { sourcePin: "other" }],
		["creator_gone", "CREATOR_GONE", { armedBy: "ghost" }],
		["creator_gone", "CREATOR_GONE", { armedBy: "editor" }],
		["creator_gone", "CREATOR_GONE", { armedBy: "odd" }],
	] as const)("pauses %s (%s) before any fetch", async (reason, code, extra) => {
		const t = await setup();
		await writeSchedule(t.base.schedules, "A", undefined, (r) => ({ ...r, ...extra }));
		await t.base.cron.schedule("schedule-A", { schedule: "0 3 * * *" });
		expect(await launch(t.deps, await t.row())).toBe("paused");
		const row = await t.row();
		expect(row).toMatchObject({
			enabled: false,
			pause: { reason, at: AT },
			lastLaunch: { at: AT, outcome: "failed", errorCode: code },
		});
		expect(row).not.toHaveProperty("current");
		expect(row).not.toHaveProperty("due");
		expect(t.base.cron.tasks.has("schedule-A")).toBe(false);
		expect(t.requests).toEqual([]);
	});

	it("pauses source_changed when only the credential's name changed (spec Ruling 40)", async () => {
		const t = await setup();
		await t.base.sources.put("S1", sourceRow("S1", { credential: "renamed" }));
		expect(await launch(t.deps, await t.row())).toBe("paused");
		expect((await t.row()).pause).toMatchObject({ reason: "source_changed" });
	});

	it("turning push on or off pauses nothing, and an older core's pin is kept under the push rule (connectors.md §11.6)", async () => {
		const receivers = {
			woocommerce: pushPinOf("woocommerce", PUSH_RECEIVER, {
				label: "WooCommerce",
				fields: [
					{ name: "store", label: "Store", type: "text" },
					{ name: "push", label: "Push", type: "boolean" },
				],
			}),
		};
		const { url: _url, ...base } = sourceRow("S1");
		const woo: SourceRow = {
			...base,
			kind: "woocommerce",
			config: { store: "https://shop.example.com", push: true },
		};
		await t0(woo);
		async function t0(source: SourceRow) {
			// The schedule was armed by an older core: its pin holds `push`.
			const t = await setup({ sourcePin: await sourcePinOf(source) });
			t.deps.pushPins = receivers;
			await t.base.sources.put("S1", source);
			expect(await launch(t.deps, await t.row())).toBe("started");
			expect((await t.row()).sourcePin).toBe(await sourcePinOf(source, receivers));
			// Push turned off, then a store change: only the second pauses.
			await t.base.sources.put("S1", { ...source, config: { store: "https://shop.example.com" } });
			await t.base.jobs.delete("J1");
			await t.markAgain();
			expect(await launch(t.deps, await t.row())).toBe("started");
			await t.base.sources.put("S1", { ...source, config: { store: "https://other.example.com" } });
			await t.base.jobs.delete("J2");
			await t.markAgain();
			expect(await launch(t.deps, await t.row())).toBe("paused");
			expect((await t.row()).pause).toMatchObject({ reason: "source_changed" });
		}
	});

	it("pauses creator_gone without ctx.users, releasing the claim (preflight F18)", async () => {
		const t = await setup();
		t.deps.userRole = userRoleOf(undefined, (m) => t.warnings.push(m));
		expect(await launch(t.deps, await t.row())).toBe("paused");
		const row = await t.row();
		expect(row).toMatchObject({ enabled: false, pause: { reason: "creator_gone" } });
		expect(row).not.toHaveProperty("current");
		expect(t.warnings).toEqual([
			"fluximporter: ctx.users is not available (users:read); the creator check fails",
		]);
	});

	it("lets a disabled creator pass: users:read cannot see the flag (spec F13, pinned so the gap is visible)", async () => {
		const t = await setup({ armedBy: "disabled" });
		expect(await launch(t.deps, await t.row())).toBe("started");
	});

	it("counts an error of the pin checks as a transient failure and releases the claim", async () => {
		const t = await setup();
		t.deps.userRole = async () => {
			throw new Error("D1 is down");
		};
		expect(await launch(t.deps, await t.row())).toBe("failed");
		const row = await t.row();
		expect(row).toMatchObject({ launchFailures: 1, lastLaunch: { errorCode: "INTERNAL_ERROR" } });
		expect(row).not.toHaveProperty("current");
		expect(t.warnings).toEqual([
			"fluximporter: schedule A: launch failed (INTERNAL_ERROR): D1 is down",
		]);
	});

	it.each([
		["source_gone", new ServiceError("NOT_FOUND", "Source S1 not found", 404)],
		[
			"credential_missing",
			new ServiceError("CREDENTIAL_MISSING", 'Credential "k" does not exist', 409),
		],
		["url_blocked", new ServiceError("URL_BLOCKED", "blocked", 400)],
		["too_large", new ServiceError("TOO_LARGE", "too large", 413)],
		["too_many_pages", new ServiceError("TOO_MANY_PAGES", "more than 100 pages", 413)],
		["paging_other_host", new ServiceError("PAGING_OTHER_HOST", "next page elsewhere", 400)],
		["invalid_template", new ServiceError("INVALID_SOURCE", "Page 2 is not valid JSON", 400)],
		["invalid_template", new JobError("invalid_template", "Template is invalid")],
		["invalid_template", new JobError("invalid_options", "Options are invalid")],
		["invalid_template", new JobError("invalid_source", "Missing column sku")],
	] as const)("pauses %s on the launch error %s", async (reason, error) => {
		const t = await setup();
		await t.base.cron.schedule("schedule-A", { schedule: "0 3 * * *" });
		t.fake.answer = async () => {
			throw error;
		};
		expect(await launch(t.deps, await t.row())).toBe("paused");
		const code = error instanceof JobError ? error.code.toUpperCase() : error.code;
		const row = await t.row();
		expect(row).toMatchObject({
			enabled: false,
			pause: { reason },
			lastLaunch: { outcome: "failed", errorCode: code },
			launchFailures: 0,
		});
		expect(row).not.toHaveProperty("current");
		expect(t.base.cron.tasks.has("schedule-A")).toBe(false);
	});

	it("counts transient failures and pauses fetch_failed at the third; the message goes to the log only", async () => {
		const t = await setup();
		t.fake.answer = async () => {
			throw new ServiceError("HTTP_ERROR", "The server answered 503", 502);
		};
		for (const failures of [1, 2]) {
			expect(await launch(t.deps, await t.row())).toBe("failed");
			expect(await t.row()).toMatchObject({
				enabled: true,
				launchFailures: failures,
				lastLaunch: { outcome: "failed", errorCode: "HTTP_ERROR" },
			});
			await t.markAgain();
		}
		expect(await launch(t.deps, await t.row())).toBe("paused");
		expect(await t.row()).toMatchObject({
			enabled: false,
			launchFailures: 3,
			pause: { reason: "fetch_failed" },
		});
		expect(JSON.stringify(await t.row())).not.toContain("503");
		expect(t.warnings).toHaveLength(3);
		expect(t.warnings[0]).toBe(
			"fluximporter: schedule A: launch failed (HTTP_ERROR): The server answered 503",
		);
	});

	it("resets the count when a launch succeeds after two failures (F16)", async () => {
		const t = await setup();
		const answer = t.fake.answer;
		t.fake.answer = async () => {
			throw new ServiceError("FETCH_FAILED", "timeout", 502);
		};
		for (const _ of [1, 2]) {
			expect(await launch(t.deps, await t.row())).toBe("failed");
			await t.markAgain();
		}
		t.fake.answer = answer;
		expect(await launch(t.deps, await t.row())).toBe("started");
		expect(await t.row()).toMatchObject({ enabled: true, launchFailures: 0 });
	});

	it("counts an unexpected error as a transient failure", async () => {
		const t = await setup();
		t.fake.answer = async () => {
			throw new Error("boom");
		};
		expect(await launch(t.deps, await t.row())).toBe("failed");
		expect(await t.row()).toMatchObject({
			launchFailures: 1,
			lastLaunch: { errorCode: "INTERNAL_ERROR" },
		});
	});

	it("leaves a claim whose job is unfinished in flight, however old, when the busy scan cannot see it (plan Ruling 20)", async () => {
		const held = { jobId: "K", claimedAt: new Date(NOW - 3_600_000).toISOString() };
		const t = await setup({ current: held });
		// No feedSourceId: busyJob does not find it, so only the claim guards it.
		await t.base.jobs.put("K", jobRow("K", { status: "running" }));
		expect(await launch(t.deps, await t.row())).toBe("in_flight");
		expect(await t.row()).toMatchObject({ current: held, due: { at: AT } });
		expect(t.requests).toEqual([]);
	});

	it("records busy while a crashed launch's claim stands: the mark goes, the claim stays", async () => {
		const held = { jobId: "J7", claimedAt: AT };
		const t = await setup({ current: held });
		await t.base.jobs.put("J7", jobRow("J7", { status: "created", feedSourceId: "S1" }));
		expect(await launch(t.deps, await t.row())).toBe("busy");
		const row = await t.row();
		expect(row).toMatchObject({ current: held, lastLaunch: { outcome: "busy", jobId: "J7" } });
		expect(row).not.toHaveProperty("due");
	});

	it("does not record busy over a launch that already consumed the mark", async () => {
		const t = await setup();
		const stale = await t.row();
		expect(await launch(t.deps, stale)).toBe("started");
		// J1 now runs on the source; a tick holding the pump's old row launches again.
		await t.base.jobs.put("J1", jobRow("J1", { status: "running", feedSourceId: "S1" }));
		expect(await launch(t.deps, stale)).toBe("busy");
		expect((await t.row()).lastLaunch).toEqual({ at: AT, outcome: "started", jobId: "J1" });
	});

	it("answers failed, not paused, when the claim was gone before the failure was recorded", async () => {
		const t = await setup();
		t.fake.answer = async () => {
			const { current: _current, ...rest } = await t.row();
			await t.base.schedules.put("A", { ...rest, enabled: false });
			throw new ServiceError("URL_BLOCKED", "blocked", 400);
		};
		expect(await launch(t.deps, await t.row())).toBe("failed");
		expect(await t.row()).not.toHaveProperty("pause");
	});

	it("answers failed, not paused, when the schedule was already disabled with the claim held", async () => {
		const t = await setup();
		t.fake.answer = async () => {
			// schedules/update { enabled: false } keeps the claim.
			await writeSchedule(t.base.schedules, "A", "J1", (r) => ({ ...r, enabled: false }));
			throw new ServiceError("URL_BLOCKED", "blocked", 400);
		};
		expect(await launch(t.deps, await t.row())).toBe("failed");
		expect(await t.row()).toMatchObject({ enabled: false, pause: { reason: "url_blocked" } });
	});

	it("keeps the existing pause of a row an Admin disabled with the claim held (an automatic pause)", async () => {
		const t = await setup();
		const first = { reason: "creator_gone", at: "2026-11-17T10:00:00.000Z" } as const;
		t.fake.answer = async () => {
			// schedules/update { enabled: false } keeps the claim and any pause already there.
			await writeSchedule(t.base.schedules, "A", "J1", (r) => ({
				...r,
				enabled: false,
				pause: first,
			}));
			throw new ServiceError("URL_BLOCKED", "blocked", 400);
		};
		expect(await launch(t.deps, await t.row())).toBe("failed");
		const row = await t.row();
		expect(row).toMatchObject({
			enabled: false,
			pause: first,
			lastLaunch: { errorCode: "URL_BLOCKED" },
		});
		expect(row).not.toHaveProperty("current");
	});

	it("logs a cancelled job it could not close apart from one it could not cancel (preflight F6)", async () => {
		const t = await setup();
		const cas = t.base.jobs.compareAndSet.bind(t.base.jobs);
		t.base.jobs.compareAndSet = async (id, revision, data) => {
			if (data.scheduled === "closed") throw new Error("D1 is down");
			return cas(id, revision, data);
		};
		t.fake.answer = async (request) => {
			const { current: _current, ...rest } = await t.row();
			await t.base.schedules.put("A", { ...rest, enabled: false });
			return jobRow(request.id ?? "", { scheduled: "open" });
		};
		expect(await launch(t.deps, await t.row())).toBe("started");
		expect(await t.base.jobs.get("J1")).toMatchObject({ status: "cancelled", scheduled: "open" });
		expect(t.warnings).toEqual([
			"fluximporter: schedule A: the launch lost its claim; cancelled job J1, which could not be closed: D1 is down",
		]);
	});

	it("creates one job from two overlapping launches of one due schedule (spec F19)", async () => {
		const t = await setup();
		const row = await t.row();
		const outcomes = await Promise.all([launch(t.deps, row), launch(t.deps, row)]);
		expect(outcomes.sort()).toEqual(["in_flight", "started"]);
		expect(t.requests).toHaveLength(1);
		expect((await t.base.jobs.query({ limit: 10 })).items).toHaveLength(1);
	});

	it("creates no second job when its busy check went stale: another launch started a job, then the schedule came due again", async () => {
		const t = await setup();
		t.fake.answer = async (request) =>
			jobRow(request.id ?? "", {
				origin: "schedule",
				scheduleId: "A",
				scheduled: "open",
				feedSourceId: "S1",
			});
		// The late launch reads the jobs (busy check: the source, then the schedule's own open job)
		// before the other launch creates its job, and waits there.
		const query = t.base.jobs.query.bind(t.base.jobs);
		let reads = 0;
		let checked!: () => void;
		let resume!: () => void;
		const busyChecked = new Promise<void>((r) => {
			checked = r;
		});
		const resumed = new Promise<void>((r) => {
			resume = r;
		});
		t.base.jobs.query = async (opts) => {
			const page = await query(opts);
			if (++reads === 2) {
				checked();
				await resumed;
			}
			return page;
		};
		const late = launch(t.deps, await t.row());
		await busyChecked;
		// Meanwhile the other launch takes the mark and starts J1, and the schedule's cron task
		// marks it due again while J1 runs.
		expect(await launch(t.deps, await t.row())).toBe("started");
		expect(await markDue(t.deps, "A", "2026-11-17T03:00:00.000Z")).toBe("marked");
		resume();
		expect(await late).toBe("busy");
		expect(t.requests.map((r) => r.id)).toEqual(["J1"]);
		const row = await t.row();
		expect(row.lastLaunch).toEqual({ at: AT, outcome: "busy", jobId: "J1" });
		expect(row).not.toHaveProperty("current");
		expect(row).not.toHaveProperty("due");
	});

	it("keeps a push mark it found busy under its claim, a minute later, and releases the claim", async () => {
		const t = await setup({ due: { at: AT, push: true } });
		await t.base.jobs.put("J9", jobRow("J9", { status: "running", feedSourceId: "S1" }));
		// The busy check ran before J9 existed: it is seen only under the claim.
		const query = t.base.jobs.query.bind(t.base.jobs);
		let reads = 0;
		t.base.jobs.query = async (opts) => {
			reads++;
			return reads <= 2 ? { items: [], hasMore: false } : query(opts);
		};
		expect(await launch(t.deps, await t.row())).toBe("busy");
		expect(t.requests).toEqual([]);
		const row = await t.row();
		expect(row).not.toHaveProperty("current");
		expect(row.due).toEqual({ at: new Date(NOW + 60_000).toISOString(), push: true });
		expect(row.lastLaunch).toEqual({ at: AT, outcome: "busy", jobId: "J9" });
	});

	it("releases its claim and keeps the mark when the busy check under its claim throws", async () => {
		const t = await setup();
		const query = t.base.jobs.query.bind(t.base.jobs);
		let reads = 0;
		t.base.jobs.query = async (opts) => {
			if (++reads === 3) throw new Error("D1_ERROR: storage hiccup");
			return query(opts);
		};
		await expect(launch(t.deps, await t.row())).rejects.toThrow("storage hiccup");
		expect(t.requests).toEqual([]);
		const row = await t.row();
		expect(row).not.toHaveProperty("current");
		expect(row.due).toEqual({ at: AT });
		// The next tick launches.
		expect(await launch(t.deps, row)).toBe("started");
	});

	it("releases its claim and keeps the mark when recording busy under its claim throws", async () => {
		const t = await setup();
		await t.base.jobs.put("J9", jobRow("J9", { status: "running", feedSourceId: "S1" }));
		const query = t.base.jobs.query.bind(t.base.jobs);
		let reads = 0;
		t.base.jobs.query = async (opts) => {
			reads++;
			return reads <= 2 ? { items: [], hasMore: false } : query(opts);
		};
		// The claim's write applies; the next one, recordBusy's, throws once.
		const compareAndSet = t.base.schedules.compareAndSet.bind(t.base.schedules);
		let writes = 0;
		t.base.schedules.compareAndSet = async (id, revision, data) => {
			if (++writes === 2) throw new Error("D1_ERROR: storage hiccup");
			return compareAndSet(id, revision, data);
		};
		await expect(launch(t.deps, await t.row())).rejects.toThrow("storage hiccup");
		expect(t.requests).toEqual([]);
		const row = await t.row();
		expect(row).not.toHaveProperty("current");
		expect(row.due).toEqual({ at: AT });
	});

	it("creates nothing from a row read before another launch consumed its mark", async () => {
		const t = await setup();
		const stale = await t.row();
		expect(await launch(t.deps, stale)).toBe("started");
		await t.base.jobs.put("J1", jobRow("J1", { status: "completed" }));
		expect(await launch(t.deps, stale)).toBe("in_flight");
		expect(t.requests).toHaveLength(1);
	});

	it("writes nothing once the claim changed under it, and cancels the job it created (spec Ruling 34, preflight F6)", async () => {
		const t = await setup();
		await t.base.sources.put("S1", {
			...sourceRow("S1"),
			lastImport: { sha256: "h", uploadId: "u1", jobId: "J1", at: AT },
		});
		t.fake.answer = async (request) => {
			// A route paused the schedule mid-launch, which drops the claim.
			const { current: _current, ...rest } = await t.row();
			await t.base.schedules.put("A", { ...rest, enabled: false });
			return jobRow(request.id ?? "", {
				origin: "schedule",
				scheduleId: "A",
				scheduled: "open",
				sourceId: "S1",
				feedSourceId: "S1",
			});
		};
		expect(await launch(t.deps, await t.row())).toBe("started");
		const row = await t.row();
		expect(row).not.toHaveProperty("lastLaunch");
		expect(row.due).toEqual({ at: AT });
		// Cancelled as jobs/cancel does, and closed so finalization does not pause over it.
		expect(await t.base.jobs.get("J1")).toMatchObject({ status: "cancelled", scheduled: "closed" });
		expect(await t.base.sources.get("S1")).not.toHaveProperty("lastImport");
		expect(t.warnings).toEqual([
			"fluximporter: schedule A: the launch lost its claim; cancelled job J1",
		]);
	});

	it("leaves a finished job to finalization when the claim is gone (preflight F6)", async () => {
		const t = await setup();
		t.fake.answer = async (request) => {
			const { current: _current, ...rest } = await t.row();
			await t.base.schedules.put("A", { ...rest, enabled: false });
			return jobRow(request.id ?? "", { status: "completed", scheduled: "open" });
		};
		expect(await launch(t.deps, await t.row())).toBe("started");
		expect(await t.base.jobs.get("J1")).toMatchObject({ status: "completed", scheduled: "open" });
		expect(t.warnings[0]).toMatch(
			/^fluximporter: schedule A: the launch lost its claim; job J1 was not cancelled: /,
		);
	});

	it("keeps the job when the record lost every attempt but the claim still stands", async () => {
		const t = await setup();
		t.fake.answer = async (request) => {
			// From here on every compare-and-set loses, as under heavy contention.
			t.base.schedules.compareAndSet = async () => ({ applied: false });
			return jobRow(request.id ?? "", { origin: "schedule", scheduleId: "A" });
		};
		expect(await launch(t.deps, await t.row())).toBe("started");
		expect(await t.row()).toMatchObject({ current: { jobId: "J1" } });
		expect(await t.base.jobs.get("J1")).toMatchObject({ status: "created" });
		expect(t.warnings).toEqual([]);
	});

	it("takes the job an overlapping launch created under the same claim (spec F19)", async () => {
		const t = await setup();
		await t.base.jobs.put(
			"J1",
			jobRow("J1", { status: "completed", origin: "schedule", scheduleId: "A" }),
		);
		t.fake.answer = async (request) => {
			throw new JobExistsError(request.id ?? "");
		};
		expect(await launch(t.deps, await t.row())).toBe("started");
		expect((await t.row()).lastLaunch).toEqual({ at: AT, outcome: "started", jobId: "J1" });
	});
});

describe("launch through jobFromSource (M6a Ruling 29)", () => {
	const BODY = "sku,Name\nA,One\n";

	/** `create` as `createJobFrom`'s source branch: the fetch, the template-aware skip, the job. */
	async function viaSource() {
		const t = await setup();
		const storage = new FakeStorage();
		let uploads = 0;
		const sources: SourceDeps = {
			sources: t.base.sources,
			jobs: t.base.jobs,
			settings: new MemorySettings(),
			storage,
			net: {
				allowPrivateNetwork: false,
				resolver: async () => ["93.184.215.14"],
				fetch: async () => new Response(BODY),
			},
			limits: { maxBytes: 10_000, headersMs: 15_000, totalMs: 120_000, bufferBytes: 5_000 },
			workers: false,
			now: () => t.clock.t,
			newId: () => `U${++uploads}`,
			context: fakeProviderContext(),
		};
		t.deps.create = async (request, resolved) => {
			t.requests.push(request);
			const options = {
				force: request.force ?? false,
				dryRun: false,
				template: await jobTemplateRef(resolved),
			};
			return jobFromSource(sources, request.sourceId ?? "", options, async (uploadId) => {
				const job = jobRow(request.id ?? "", { uploadId, feedSourceId: "S1" });
				await t.base.jobs.put(job.id, job);
				return job;
			});
		};
		/** The pump finishing the job it drove, and the next due mark. */
		const finish = async (id: string, force?: true) => {
			await t.base.jobs.put(id, jobRow(id, { status: "completed", feedSourceId: "S1" }));
			await t.markAgain(force);
		};
		return { ...t, finish };
	}

	it("is unchanged at the same revision, starts after a revision change, and starts on a forced mark", async () => {
		const t = await viaSource();
		expect(await launch(t.deps, await t.row())).toBe("started");
		expect((await t.base.sources.get("S1"))?.lastImport).toMatchObject({
			jobId: "J1",
			sha256: createHash("sha256").update(BODY).digest("hex"),
			template: { id: "T1", revision: 1 },
		});
		await t.finish("J1");
		expect(await launch(t.deps, await t.row())).toBe("unchanged");
		await t.markAgain();
		// The template moves to revision 2 and the schedule is updated to run it.
		await t.base.templates.put("T1", savedTemplate("T1", PLAIN, 2));
		await writeSchedule(t.base.schedules, "A", undefined, (r) => ({ ...r, templateRevision: 2 }));
		expect(await launch(t.deps, await t.row())).toBe("started");
		expect((await t.row()).lastLaunch).toMatchObject({ outcome: "started", jobId: "J3" });
		await t.finish("J3");
		expect(await launch(t.deps, await t.row())).toBe("unchanged");
		await t.finish("J3", true);
		expect(await launch(t.deps, await t.row())).toBe("started");
		expect(t.requests.map((r) => [r.id, r.force])).toEqual([
			["J1", false],
			["J2", false],
			["J3", false],
			["J4", false],
			["J5", true],
		]);
	});
});

describe("cancelLaunched (preflight F6)", () => {
	it("cancels and closes an open job, and clears the source's lastImport that names it", async () => {
		const { deps } = makeDeps();
		const t = await setup();
		const engine = { ...deps, jobs: t.base.jobs };
		await t.base.jobs.put("J1", jobRow("J1", { scheduled: "open", sourceId: "S1" }));
		await t.base.sources.put("S1", {
			...sourceRow("S1"),
			lastImport: { sha256: "h", uploadId: "u1", jobId: "J1", at: AT },
		});
		const deleted: string[] = [];
		await cancelLaunched(
			{
				deps: engine,
				uploads: { delete: async (id) => void deleted.push(id) },
				keep: async () => false,
				sources: { sources: t.base.sources },
			},
			"J1",
		);
		expect(await t.base.jobs.get("J1")).toMatchObject({ status: "cancelled", scheduled: "closed" });
		expect(await t.base.sources.get("S1")).not.toHaveProperty("lastImport");
		expect(deleted).toEqual(["u1"]);
	});
});

describe("errorCode (spec Ruling 47)", () => {
	const coded = (code: unknown) => Object.assign(new Error("x"), { code });

	it.each([
		["a service error's code", new ServiceError("HTTP_ERROR", "m", 502), "HTTP_ERROR"],
		["a job error's code in capitals", new JobError("invalid_source", "m"), "INVALID_SOURCE"],
		["a Node error's code", coded("ECONNRESET"), "ECONNRESET"],
		["a lowercase code", coded("econnreset"), "INTERNAL_ERROR"],
		["a code of 65 characters", coded(`E${"X".repeat(64)}`), "INTERNAL_ERROR"],
		["a code holding a URL", coded("FETCH https://user:pw@feeds.example/x"), "INTERNAL_ERROR"],
		[
			"a service error with a free-text code",
			new ServiceError("bad code: x", "m", 500),
			"INTERNAL_ERROR",
		],
		["a code that is not a string", coded(503), "INTERNAL_ERROR"],
		["no error at all", "boom", "INTERNAL_ERROR"],
	] as const)("keeps %s", (_, error, code) => {
		expect(errorCode(error)).toBe(code);
	});

	it("stores no free-text code on the schedule", async () => {
		const t = await setup();
		t.fake.answer = async () => {
			throw coded("connect https://feeds.example/S1.csv");
		};
		expect(await launch(t.deps, await t.row())).toBe("failed");
		expect((await t.row()).lastLaunch).toMatchObject({ errorCode: "INTERNAL_ERROR" });
	});
});

describe("userRoleOf (spec Ruling 43)", () => {
	it("answers the user's role, null for a missing user or without ctx.users", async () => {
		const warnings: string[] = [];
		const user = { id: "a", email: "a@x", name: null, role: 50, createdAt: AT };
		const role = userRoleOf(usersOf(new Map([["a", user]])), (m) => warnings.push(m));
		expect(await role("a")).toBe(50);
		expect(await role("b")).toBeNull();
		expect(warnings).toEqual([]);
		expect(await userRoleOf(undefined, (m) => warnings.push(m))("a")).toBeNull();
		expect(warnings).toHaveLength(1);
	});
});

describe('markDue (spec "Due marks")', () => {
	it("marks the schedule due at the event's time and arms the pump; an older mark is kept", async () => {
		const t = await setup({ due: undefined });
		const at = "2026-11-17T03:00:00.000Z";
		expect(await markDue(t.deps, "A", at)).toBe("marked");
		expect((await t.row()).due).toEqual({ at });
		expect(t.base.cron.tasks.get(PUMP_TASK)).toEqual({ schedule: PUMP_SCHEDULE });
		expect(await markDue(t.deps, "A", "2026-11-17T04:00:00.000Z")).toBe("kept");
		expect((await t.row()).due).toEqual({ at });
	});

	/** Runs `race` on the stored row once, right after markDue's first read. */
	function afterFirstRead(
		t: Awaited<ReturnType<typeof setup>>,
		race: (row: ScheduleRow) => Promise<unknown>,
	) {
		const getVersioned = t.base.schedules.getVersioned.bind(t.base.schedules);
		let raced = false;
		t.base.schedules.getVersioned = async (id) => {
			const read = await getVersioned(id);
			if (!raced && read) {
				raced = true;
				await race(read.value);
			}
			return read;
		};
	}

	it("writes nothing when a launch claimed the schedule between the read and the write", async () => {
		const t = await setup({ due: undefined });
		afterFirstRead(t, (row) =>
			t.base.schedules.put("A", { ...row, current: { jobId: "J9", claimedAt: AT } }),
		);
		expect(await markDue(t.deps, "A", AT)).toBe("kept");
		expect(await t.row()).not.toHaveProperty("due");
		expect(t.base.cron.tasks.has(PUMP_TASK)).toBe(true);
	});

	it("keeps a mark that landed between its read and its write", async () => {
		const t = await setup({ due: undefined });
		const older = { at: "2026-11-17T02:00:00.000Z" };
		afterFirstRead(t, (row) => t.base.schedules.put("A", { ...row, due: older }));
		expect(await markDue(t.deps, "A", AT)).toBe("kept");
		expect((await t.row()).due).toEqual(older);
	});

	it("retries a write lost to another change and marks the newest row", async () => {
		const t = await setup({ due: undefined });
		afterFirstRead(t, (row) => t.base.schedules.put("A", { ...row, name: "renamed" }));
		expect(await markDue(t.deps, "A", AT)).toBe("marked");
		expect(await t.row()).toMatchObject({ name: "renamed", due: { at: AT } });
	});

	it.each([
		[
			"disabled",
			(t: Awaited<ReturnType<typeof setup>>, row: ScheduleRow) =>
				t.base.schedules.put("A", { ...row, enabled: false }),
		],
		["deleted", (t: Awaited<ReturnType<typeof setup>>) => t.base.schedules.delete("A")],
	] as const)(
		"cancels its task when the schedule is %s between the read and the write",
		async (_, race) => {
			const t = await setup({ due: undefined });
			await t.base.cron.schedule("schedule-A", { schedule: "0 3 * * *" });
			afterFirstRead(t, (row) => race(t, row));
			expect(await markDue(t.deps, "A", AT)).toBe("cancelled");
			expect([...t.base.cron.tasks.keys()]).toEqual([]);
			expect((await t.base.schedules.get("A"))?.due).toBeUndefined();
		},
	);

	it('reads the row once and writes it once: four D1 queries with the pump (spec "Due marks")', async () => {
		const t = await setup({ due: undefined });
		const calls: string[] = [];
		const kv = t.base.schedules;
		for (const name of ["get", "getVersioned", "compareAndSet", "put", "query"] as const) {
			const original = kv[name].bind(kv) as (...args: unknown[]) => Promise<unknown>;
			(kv as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
				calls.push(name);
				return original(...args);
			};
		}
		t.base.cron.calls.length = 0;
		expect(await markDue(t.deps, "A", AT)).toBe("marked");
		expect(calls).toEqual(["getVersioned", "compareAndSet"]);
		expect(t.base.cron.calls).toEqual([`schedule ${PUMP_TASK} ${PUMP_SCHEDULE}`]);
	});

	it("cancels the task of a missing or disabled schedule", async () => {
		const t = await setup({ due: undefined, enabled: false });
		await t.base.cron.schedule("schedule-A", { schedule: "0 3 * * *" });
		await t.base.cron.schedule("schedule-B", { schedule: "0 3 * * *" });
		expect(await markDue(t.deps, "A", AT)).toBe("cancelled");
		expect(await markDue(t.deps, "B", AT)).toBe("cancelled");
		expect([...t.base.cron.tasks.keys()]).toEqual([]);
		expect(await t.row()).not.toHaveProperty("due");
	});
});
