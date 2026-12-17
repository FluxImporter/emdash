import { ulid } from "emdash";

/**
 * Clocks that don't step. The wall clock (`Date.now()`) can jump back or forward when NTP or a
 * resumed VM sets it; a batch budget timed by it then ends early or runs long, and a job ID made
 * from it can sort before the ID of a job made earlier.
 */

/** Readings of `source` that never go back: each is at least the one before. */
export function steadyClock(source: () => number): () => number {
	let last = Number.NEGATIVE_INFINITY;
	return () => {
		const t = source();
		if (t > last) last = t;
		return last;
	};
}

/**
 * Milliseconds for batch budgets (`EngineDeps.monotonic`): `performance.now()`, which Node keeps
 * monotonic (it doesn't count time a suspended host spends asleep, which is why a batch also
 * watches its wall-clock lease: `engine/budget.ts`). On Workers it equals `Date.now()` and only
 * advances after I/O (Cloudflare's Performance API docs), so there this is the wall clock as
 * before, kept from going back.
 */
export const monotonicNow = steadyClock(
	typeof globalThis.performance?.now === "function" ? () => performance.now() : Date.now,
);

/**
 * IDs made by `make` from a time that is always at least one millisecond after the last ID's, so
 * each ID sorts after the one before and never shares its millisecond (which `laterJob` can't
 * order). A burst of IDs runs ahead of the clock by a millisecond per ID and the clock catches up.
 */
export function monotonicIds(now: () => number, make: (time: number) => string): () => string {
	let last = Number.NEGATIVE_INFINITY;
	return () => {
		const t = Math.max(Math.floor(now()), last + 1);
		last = t;
		return make(t);
	};
}

/**
 * The plugin's IDs: EmDash's ULIDs, kept in order in this process or isolate when the wall clock
 * steps back (the missing phase orders jobs by ID: spec Ruling 11, `laterJob`).
 */
export const newId: () => string = monotonicIds(
	() => Date.now(),
	(time) => ulid(time),
);
