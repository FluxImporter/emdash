import { describe, expect, it } from "vitest";
import { JobError } from "../../src/engine/jobs.js";
import { type Job, TOO_FEW_RECORDS } from "../../src/engine/types.js";
import { launch } from "../../src/plugin/launch.js";
import {
	type FailedRow,
	JOB_NOTIFICATIONS_KEPT,
	keepLaunchNotifications,
	NO_PROVIDER,
	NOTIFICATIONS_KEPT,
	NOTIFY_MAX_RECIPIENTS,
	type NotificationKind,
	type NotificationRecord,
	type ScheduleNotify,
	shouldAlert,
	sourceLabel,
	summaryMessage,
} from "../../src/plugin/notify.js";
import { type PumpDeps, pumpTick } from "../../src/plugin/pump.js";
import { SCHEDULE_CREATE_INPUT, SCHEDULE_UPDATE_INPUT } from "../../src/plugin/routes.js";
import { type ScheduleRow, sourcePinOf, writeSchedule } from "../../src/plugin/schedules.js";
import { getJob, ServiceError } from "../../src/plugin/service.js";
import { jobRow, NOW, scheduleDeps, scheduleRow, sourceRow } from "./schedule-fakes.js";

const AT = new Date(NOW).toISOString();
const SITE = { name: "Shop", url: "https://shop.example" };
const open = { origin: "schedule", scheduleId: "A", scheduled: "open" } as const;
const TWO: ScheduleNotify = { recipients: ["a@example.com", "b@example.com"], summary: "always" };

interface Sent {
	to: string;
	subject: string;
	text: string;
}

/** The alert kind a subject names; a summary's subject starts "Import report:". */
const SUBJECT_KINDS: [RegExp, NotificationKind][] = [
	[/^Import report: /, "summary"],
	[/ · the feed could not be fetched$/, "fetch_failed"],
	[/ · the source could not be read$/, "source_syntax"],
	[/ · the source had too few records$/, "too_few_records"],
	[/ · the schedule paused$/, "schedule_paused"],
];
const kinds = (sent: readonly Sent[]) =>
	sent.map((m) => SUBJECT_KINDS.find(([re]) => re.test(m.subject))?.[1] ?? m.subject);

/**
 * The pump's dependencies over `scheduleDeps`, with schedule A (on T1 and S1) telling `notify`.
 * `send` records each message; `provider: false` is a site with no email provider (EmDash leaves
 * `ctx.email` undefined). `failedRows` answers what `failed` holds for a job.
 */
async function setup(
	row: Omit<Partial<ScheduleRow>, "notify"> & { notify?: ScheduleNotify | undefined } = {},
	options: { provider?: boolean; send?: (m: Sent) => Promise<void> } = {},
) {
	const { deps: base, clock } = await scheduleDeps();
	const sent: Sent[] = [];
	const failed = new Map<string, FailedRow[]>();
	const create: { answer: () => Promise<Job> } = {
		answer: async () => {
			throw new ServiceError("HTTP_ERROR", "The server answered 503", 502);
		},
	};
	let ids = 0;
	const send =
		options.send ??
		(async (m: Sent) => {
			sent.push(m);
		});
	const deps: PumpDeps = {
		schedules: base.schedules,
		jobs: base.jobs,
		templates: base.templates,
		sources: base.sources,
		cron: base.cron,
		userRole: async () => 50,
		create: async () => create.answer(),
		cancel: async () => {},
		warn: () => {},
		now: () => clock.t,
		newId: () => `J${++ids}`,
		mail: { send: options.provider === false ? null : send, site: SITE },
		fence: async () => "clear",
		batch: async (id) => (await base.jobs.get(id)) as Job,
		failedRows: async (jobId, limit) => (failed.get(jobId) ?? []).slice(0, limit),
		clearLastImport: async () => {},
		error: () => {},
	};
	const sourcePin = await sourcePinOf(sourceRow("S1"));
	// `notify: undefined` leaves the schedule without one.
	const { notify = "notify" in row ? undefined : TWO, ...rest } = row;
	const told = notify === undefined ? {} : { notify };
	await base.schedules.put("A", scheduleRow("A", { sourcePin, ...told, ...rest }));
	const schedule = async () => (await base.schedules.get("A")) as ScheduleRow;
	const markDue = () =>
		writeSchedule(base.schedules, "A", undefined, (r) => ({ ...r, due: { at: AT } }));
	return { deps, base, sent, failed, create, schedule, markDue };
}

/** A finished job of schedule A that read `read` records. */
const finished = (id: string, extra: Partial<Job> = {}, read = 3) =>
	jobRow(id, { ...open, status: "completed", cursor: { offset: 9, seq: read }, ...extra });

const counters = (extra: Partial<Job["counters"]>) => ({ ...jobRow("x").counters, ...extra });

describe("run notifications (Task 31)", () => {
	it("sends a summary to each recipient after a scheduled job", async () => {
		const t = await setup();
		await t.base.jobs.put("J1", finished("J1", { counters: counters({ created: 2 }) }));
		await pumpTick(t.deps);
		expect(t.sent.map((m) => m.to)).toEqual(["a@example.com", "b@example.com"]);
		// One message per recipient, so the addresses stay private.
		expect(t.sent.every((m) => !m.text.includes("b@example.com"))).toBe(true);
		expect(t.sent[0]?.subject).toBe("Import report: A · Shop · 17 Nov 2026");
		expect((await t.schedule()).runs[0]?.notified).toEqual([
			{ to: "a@example.com", ok: true },
			{ to: "b@example.com", ok: true },
		]);
	});

	it("sends nothing on a clean run when summary is problems", async () => {
		const t = await setup({ notify: { ...TWO, summary: "problems" } });
		await t.base.jobs.put("J1", finished("J1", { counters: counters({ updated: 4 }) }));
		await pumpTick(t.deps);
		expect(t.sent).toHaveLength(0);
		expect((await t.schedule()).runs[0]).not.toHaveProperty("notified");
	});

	it("sends nothing when summary is off, or with no recipients", async () => {
		const off = await setup({ notify: { ...TWO, summary: "off" } });
		await off.base.jobs.put("J1", finished("J1", { counters: counters({ failed: 1 }) }));
		await pumpTick(off.deps);
		expect(off.sent).toHaveLength(0);
		const none = await setup({ notify: { recipients: [], summary: "always" } });
		await none.base.jobs.put("J1", finished("J1"));
		await pumpTick(none.deps);
		const unset = await setup({ notify: undefined });
		await unset.base.jobs.put("J1", finished("J1"));
		await pumpTick(unset.deps);
		expect([...none.sent, ...unset.sent]).toHaveLength(0);
	});

	it("a failed record makes it a problem run and lists at most 10 failed rows", async () => {
		const t = await setup({ notify: { recipients: ["a@example.com"], summary: "problems" } });
		t.failed.set(
			"J1",
			Array.from({ length: 12 }, (_, i) => ({
				key: `SKU-${i}`,
				seq: i,
				message: "title: Required",
			})),
		);
		await t.base.jobs.put("J1", finished("J1", { counters: counters({ created: 1, failed: 12 }) }));
		await pumpTick(t.deps);
		expect(t.sent).toHaveLength(1);
		expect(t.sent[0]?.text.match(/^ {2}- /gm)).toHaveLength(10);
		expect(t.sent[0]?.text).toContain("  - SKU-0: title: Required\n");
		expect(t.sent[0]?.text).toContain("  and 2 more\n");
	});

	it("alerts once on the first fetch failure and again when the schedule pauses", async () => {
		const t = await setup({ notify: { recipients: ["a@example.com"], summary: "always" } });
		for (const _ of [1, 2, 3]) {
			await t.markDue();
			await launch(t.deps, await t.schedule());
		}
		expect((await t.schedule()).pause?.reason).toBe("fetch_failed");
		expect(kinds(t.sent)).toEqual(["fetch_failed", "schedule_paused"]);
		expect(t.sent.every((m) => m.subject.startsWith("Import problem: A · Shop · "))).toBe(true);
		// A launch that made no job is recorded on the schedule, newest first.
		expect((await t.schedule()).notifications).toEqual([
			{ kind: "schedule_paused", to: "a@example.com", at: AT, ok: true },
			{ kind: "fetch_failed", to: "a@example.com", at: AT, ok: true },
		]);
	});

	it("does not alert on a retry that fails the same way", () => {
		const previous = { at: AT, outcome: "failed", errorCode: "HTTP_ERROR" } as const;
		expect(shouldAlert(previous, "fetch_failed", false)).toBe(false);
		expect(shouldAlert(previous, "fetch_failed", true)).toBe(true);
		expect(shouldAlert({ at: AT, outcome: "started", jobId: "J1" }, "fetch_failed", false)).toBe(
			true,
		);
		expect(shouldAlert(undefined, "fetch_failed", false)).toBe(true);
		expect(shouldAlert(previous, "source_syntax", false)).toBe(true);
	});

	it("alerts on TOO_FEW_RECORDS and on a source syntax error", async () => {
		const t = await setup({ notify: { recipients: ["a@example.com"], summary: "off" } });
		const tooFew = {
			code: TOO_FEW_RECORDS,
			message: "The source has 3 records; this import needs at least 50",
		};
		const counted = { offset: 9, seq: 3, records: 3 };
		await t.base.jobs.put(
			"J1",
			finished("J1", { status: "failed", error: tooFew, minRecords: 50, counted }, 0),
		);
		await pumpTick(t.deps);
		expect((await t.schedule()).pause?.reason).toBe("too_few_records");
		const { pause: _pause, ...paused } = await t.schedule();
		await t.base.schedules.put("A", { ...paused, enabled: true });
		const syntax = { code: "source_syntax", message: "Unexpected end of input at byte 9" };
		await t.base.jobs.put("J2", finished("J2", { status: "failed", error: syntax }));
		await pumpTick(t.deps);
		expect(kinds(t.sent)).toEqual(["too_few_records", "source_syntax"]);
		expect(t.sent[0]?.text).toContain("The source has 3 records; this import needs at least 50");
	});

	it("alerts source_syntax on a launch the unreadable source paused", async () => {
		const t = await setup({ notify: { recipients: ["a@example.com"], summary: "off" } });
		t.create.answer = async () => {
			throw new JobError("invalid_source", "Unterminated quote", [], "csv_syntax");
		};
		await t.markDue();
		await launch(t.deps, await t.schedule());
		expect((await t.schedule()).pause?.reason).toBe("invalid_template");
		expect(kinds(t.sent)).toEqual(["source_syntax"]);
		expect(t.sent[0]?.text).toContain("paused");
	});

	it("records each notification on the job, a failed send included", async () => {
		const t = await setup(
			{ notify: { recipients: ["a@example.com"], summary: "always" } },
			{ provider: false },
		);
		await t.base.jobs.put("J1", finished("J1"));
		await pumpTick(t.deps);
		expect((await getJob(t.deps as never, "J1")).notifications).toEqual([
			{
				kind: "summary",
				to: "a@example.com",
				at: AT,
				ok: false,
				error: "No email provider is set up in Settings → Email",
			},
		]);
		expect(NO_PROVIDER).toBe("No email provider is set up in Settings → Email");
		expect((await t.schedule()).runs[0]?.notified).toEqual([{ to: "a@example.com", ok: false }]);
		// A failed send never fails the job: it is finalized and closed.
		expect(await t.base.jobs.get("J1")).toMatchObject({ status: "completed", scheduled: "closed" });
	});

	it("records a provider's error, and never fails the launch or the job over it", async () => {
		const t = await setup(
			{ notify: { recipients: ["a@example.com"], summary: "always" } },
			{
				send: async () => {
					throw new Error("SMTP refused the message");
				},
			},
		);
		await t.base.jobs.put("J1", finished("J1"));
		await pumpTick(t.deps);
		expect((await t.base.jobs.get("J1"))?.notifications).toEqual([
			{
				kind: "summary",
				to: "a@example.com",
				at: AT,
				ok: false,
				error: "SMTP refused the message",
			},
		]);
		expect(await t.base.jobs.get("J1")).toMatchObject({ scheduled: "closed" });
		await t.markDue();
		expect(await launch(t.deps, await t.schedule())).toBe("failed");
		expect((await t.schedule()).notifications?.[0]).toMatchObject({ ok: false });
	});

	it("does not send again when a finalization is repeated", async () => {
		const t = await setup({ notify: { recipients: ["a@example.com"], summary: "always" } });
		await t.base.jobs.put("J1", finished("J1"));
		await pumpTick(t.deps);
		// As if the close was lost: the job is open again and finalized a second time.
		await t.base.jobs.put("J1", { ...((await t.base.jobs.get("J1")) as Job), scheduled: "open" });
		await pumpTick(t.deps);
		expect(t.sent).toHaveLength(1);
		expect((await t.schedule()).runs).toHaveLength(1);
	});

	it("never notifies for a dry run or a wizard job", async () => {
		const t = await setup();
		await t.base.jobs.put("J1", finished("J1", { dryRun: true }));
		await t.base.jobs.put("J2", finished("J2", { origin: "wizard" }));
		await pumpTick(t.deps);
		expect(t.sent).toHaveLength(0);
	});

	it("refuses 11 recipients and an invalid address", () => {
		const scheduleInput = (extra: object) => ({
			name: "Nightly",
			templateId: "T1",
			templateRevision: 1,
			sourceId: "S1",
			cron: "0 3 * * *",
			...extra,
		});
		const issues = (input: object) => {
			const parsed = SCHEDULE_CREATE_INPUT.safeParse(input);
			return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join("."));
		};
		const eleven = Array.from({ length: 11 }, (_, i) => `ops${i}@example.com`);
		expect(NOTIFY_MAX_RECIPIENTS).toBe(10);
		expect(
			issues(scheduleInput({ notify: { recipients: [...eleven], summary: "always" } })),
		).toEqual(["notify.recipients"]);
		expect(
			issues(scheduleInput({ notify: { recipients: ["not an address"], summary: "always" } })),
		).toEqual(["notify.recipients"]);
		expect(
			issues(
				scheduleInput({
					notify: { recipients: ["a@example.com", "A@example.com"], summary: "off" },
				}),
			),
		).toEqual(["notify.recipients"]);
		expect(
			issues(scheduleInput({ notify: { recipients: eleven.slice(1), summary: "problems" } })),
		).toEqual([]);
		expect(issues(scheduleInput({ notify: { recipients: [], summary: "weekly" } }))).toEqual([
			"notify.summary",
		]);
		const update = (notify: unknown) =>
			SCHEDULE_UPDATE_INPUT.safeParse({ id: "A", revision: 1, notify }).success;
		expect(update({ recipients: ["ops@example.com"], summary: "problems" })).toBe(true);
		expect(update(null)).toBe(true);
		expect(update({ recipients: eleven, summary: "problems" })).toBe(false);
	});
});

describe("summaryMessage (Task 31)", () => {
	const job = finished("J1", {
		counters: counters({ created: 1, updated: 5, unchanged: 335, failed: 1 }),
		updatedAt: "2026-05-01T06:15:00.000Z",
	});
	const row = scheduleRow("A", { name: "Brooklands courses" });

	it("follows the digest: subject, non-zero counts, failed rows, source, next run and a link", () => {
		const { subject, text } = summaryMessage(job, row, SITE, {
			failedRows: [{ key: "EXT-4821", seq: 4, message: "start_date: Required" }],
			source: "Courses feed (api.example.ac.uk)",
			nextRunAt: "2026-05-02T06:00:00.000Z",
		});
		expect(subject).toBe("Import report: Brooklands courses · Shop · 01 May 2026");
		expect(text).toBe(
			[
				"Brooklands courses finished an import at 01 May 2026 06:15 UTC: completed.",
				"",
				"Summary:",
				"  Created: 1",
				"  Updated: 5",
				"  Unchanged: 335",
				"  Failed: 1",
				"",
				"Failed rows:",
				"  - EXT-4821: start_date: Required",
				"",
				"Source: Courses feed (api.example.ac.uk)",
				"Next run: 02 May 2026 06:00 UTC",
				"Open the import: https://shop.example/_emdash/admin/plugins/fluximporter/import?step=run&job=J1",
				"",
			].join("\n"),
		);
	});

	it('says "No changes" when every count is zero, and has no HTML', () => {
		const { text } = summaryMessage(finished("J2"), row, SITE);
		expect(text).toContain("Summary:\n  No changes\n");
		expect(text).not.toMatch(/<[a-z]/i);
		expect(text).toContain("Next run: not scheduled");
	});
});

describe("run notifications after review (Task 31, fix round 1)", () => {
	it("does not alert again when a busy launch comes between two failures (Minor 1)", async () => {
		const t = await setup({ notify: { recipients: ["a@example.com"], summary: "off" } });
		await t.markDue();
		expect(await launch(t.deps, await t.schedule())).toBe("failed");
		// An Admin's real import on the same source makes the next launch busy.
		const admin = jobRow("ADMIN", { status: "running", feedSourceId: "S1", sourceId: "S1" });
		await t.base.jobs.put("ADMIN", admin);
		await t.markDue();
		expect(await launch(t.deps, await t.schedule())).toBe("busy");
		expect((await t.schedule()).lastLaunch?.outcome).toBe("busy");
		await t.base.jobs.delete("ADMIN");
		await t.markDue();
		expect(await launch(t.deps, await t.schedule())).toBe("failed");
		expect(kinds(t.sent)).toEqual(["fetch_failed"]);
		// The third failure still pauses and alerts.
		await t.markDue();
		expect(await launch(t.deps, await t.schedule())).toBe("paused");
		expect(kinds(t.sent)).toEqual(["fetch_failed", "schedule_paused"]);
	});

	it("never puts a job error's message in an email: its code and a fixed sentence only (Minor 2)", async () => {
		const t = await setup({ notify: { recipients: ["a@example.com"], summary: "problems" } });
		const message =
			"fetch https://api.example.com/v2/items?token=s3cr3t-T0KEN failed: 401 for user admin@corp.example";
		await t.base.jobs.put(
			"J1",
			finished("J1", { status: "failed", error: { code: "internal", message } }),
		);
		await pumpTick(t.deps);
		const text = t.sent.map((m) => `${m.subject}\n${m.text}`).join("\n");
		expect(t.sent).toHaveLength(1);
		expect(text).toContain(
			"Error: the import stopped after repeated unexpected errors (internal).",
		);
		for (const leak of ["s3cr3t", "api.example.com", "token=", "admin@corp.example", "401"]) {
			expect(text).not.toContain(leak);
		}
		// A code that is not shaped like one is not echoed either.
		const odd = await setup({ notify: { recipients: ["a@example.com"], summary: "problems" } });
		const error = { code: "https://x.example/?k=v", message: "boom" };
		await odd.base.jobs.put("J1", finished("J1", { status: "failed", error }));
		await pumpTick(odd.deps);
		expect(odd.sent[0]?.text).toContain("Error: the import stopped with an error.");
		expect(odd.sent[0]?.text).not.toContain("x.example");
	});

	it("keeps TOO_FEW_RECORDS' counts, which the engine builds from numbers only (Minor 2)", () => {
		const job = finished("J1", {
			status: "failed",
			error: {
				code: TOO_FEW_RECORDS,
				message: "The source has 3 records; this import needs at least 50",
			},
			counted: { offset: 9, seq: 3, records: 3 },
		});
		const { text } = summaryMessage(job, scheduleRow("A"), SITE);
		expect(text).toContain(
			"Error: the source had fewer records than this import needs (TOO_FEW_RECORDS). The source has 3 records; this import needs at least 50.",
		);
	});

	it("keeps the last 20 launch alerts whole, with 10 recipients each (Minor 3)", async () => {
		const { deps } = await scheduleDeps();
		await deps.schedules.put("A", scheduleRow("A"));
		const ten = Array.from({ length: NOTIFY_MAX_RECIPIENTS }, (_, i) => `ops${i}@example.com`);
		const alert = (n: number): NotificationRecord[] =>
			ten.map((to) => ({
				kind: n % 2 === 0 ? "fetch_failed" : "schedule_paused",
				to,
				at: new Date(NOW + n * 60_000).toISOString(),
				ok: true,
			}));
		for (let n = 0; n < 25; n++) await keepLaunchNotifications(deps.schedules, "A", alert(n));
		const kept = (await deps.schedules.get("A"))?.notifications ?? [];
		expect(NOTIFICATIONS_KEPT).toBe(20);
		expect(kept).toHaveLength(20 * NOTIFY_MAX_RECIPIENTS);
		// Newest first, and the oldest kept alert (the 6th) has all its recipients.
		expect(kept.slice(0, 10)).toEqual(alert(24));
		expect(kept.slice(-10)).toEqual(alert(5));
	});

	it("keeps an alert whole when the newest pushes the oldest out, with 3 recipients (Minor 3)", async () => {
		const { deps } = await scheduleDeps();
		const three = ["a@example.com", "b@example.com", "c@example.com"];
		const alert = (n: number): NotificationRecord[] =>
			three.map((to) => ({
				kind: "fetch_failed",
				to,
				at: new Date(NOW + n).toISOString(),
				ok: true,
			}));
		await deps.schedules.put("A", scheduleRow("A"));
		for (let n = 0; n < 21; n++) await keepLaunchNotifications(deps.schedules, "A", alert(n));
		const kept = (await deps.schedules.get("A"))?.notifications ?? [];
		expect(kept).toHaveLength(60);
		expect(kept.slice(-3)).toEqual(alert(1));
	});

	it("keeps only the newest notifications on a job an Admin retried many times (Minor 5)", async () => {
		const t = await setup({ notify: { recipients: ["a@example.com"], summary: "always" } });
		const old: NotificationRecord[] = Array.from({ length: 40 }, (_, i) => ({
			kind: "summary",
			to: `old${i}@example.com`,
			at: "2026-11-17T10:00:00.000Z",
			ok: true,
		}));
		await t.base.jobs.put("J1", finished("J1", { notifications: old }));
		await pumpTick(t.deps);
		const kept = (await t.base.jobs.get("J1"))?.notifications ?? [];
		expect(JOB_NOTIFICATIONS_KEPT).toBe(2 * NOTIFY_MAX_RECIPIENTS);
		expect(kept).toHaveLength(JOB_NOTIFICATIONS_KEPT);
		// The newest last: this ending's record, after the 19 newest of the older ones.
		expect(kept.at(-1)).toEqual({ kind: "summary", to: "a@example.com", at: AT, ok: true });
		expect(kept[0]?.to).toBe("old21@example.com");
		expect(t.sent).toHaveLength(1);
	});

	it("shows a source URL's host only, never its path, query or credentials (Minor 9)", async () => {
		const url = "https://feed-user:p4ss@feeds.example.com:8443/v1/items.csv?token=s3cr3t#frag";
		const { deps } = await scheduleDeps();
		await deps.sources.put("S9", sourceRow("S9", { name: "Supplier feed", url }));
		expect(await sourceLabel(deps.sources, "S9")).toBe("Supplier feed (feeds.example.com)");
		// And in the email a run sends.
		const t = await setup({ notify: { recipients: ["a@example.com"], summary: "always" } });
		await t.base.sources.put("S1", sourceRow("S1", { name: "Supplier feed", url }));
		await t.base.jobs.put("J1", finished("J1"));
		await pumpTick(t.deps);
		expect(t.sent[0]?.text).toContain("Source: Supplier feed (feeds.example.com)\n");
		for (const leak of ["s3cr3t", "p4ss", "feed-user", "items.csv", "8443", "token"]) {
			expect(t.sent[0]?.text).not.toContain(leak);
		}
	});
});
