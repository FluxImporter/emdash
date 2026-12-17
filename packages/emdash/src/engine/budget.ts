import type { EngineDeps, Job } from "./types.js";

/**
 * Room a batch leaves before its lease ends: the lease's grace past the budget
 * (`LEASE_GRACE_MS`, 30 s) less the time media downloads may run past it (`MEDIA_GRACE_MS`, 20 s),
 * which is what one record's write and publish get.
 */
export const LEASE_MARGIN_MS = 10_000;

/**
 * Whether a batch must stop before its next record. The budget is timed on the steady clock, so a
 * wall-clock step neither cuts it nor stretches it. The lease is on the wall clock, which other
 * drivers compare it against, so the batch also stops once the wall clock is within
 * `LEASE_MARGIN_MS` of the lease's end: a forward step can't let it write past its lease.
 */
export function outOfTime(
	deps: Pick<EngineDeps, "now" | "monotonic">,
	job: Job,
	started: number,
): boolean {
	if (deps.monotonic() - started >= job.budgetMs) return true;
	const end = job.lease?.expiresAt;
	return end !== undefined && deps.now() >= end - LEASE_MARGIN_MS;
}
