import type { ScheduleView } from "../../../plugin/schedules.js";
import type { SourceRow } from "../../../plugin/sources.js";

/**
 * Schedules pinned to an edited template or source (plan Ruling 14). A schedule runs a template at
 * one revision and pins its source's URL and credential; a launch whose pin no longer matches
 * pauses the schedule (`template_changed`, `source_changed`). The edit dialogs name these schedules
 * and, after the save, update them one at a time.
 */
export type PinChange =
	| { kind: "template"; templateId: string }
	| { kind: "source"; sourceId: string };

/** A `schedules/update` body that re-pins one schedule. */
export interface PinUpdate {
	id: string;
	revision: number;
	templateId?: string;
	templateRevision?: number;
	enabled?: true;
}

/**
 * The schedules a save re-pins. A template: every schedule on it, enabled or not, since resuming
 * one re-pins only its source. A source: the enabled ones; a disabled one re-pins when resumed.
 */
export function pinnedSchedules(
	schedules: readonly ScheduleView[],
	change: PinChange,
): ScheduleView[] {
	return change.kind === "template"
		? schedules.filter((s) => s.templateId === change.templateId)
		: schedules.filter((s) => s.enabled && s.sourceId === change.sourceId);
}

/** The URL as the server stores it (`URL.href`); the text itself when it is not a URL. */
function storedUrl(text: string): string {
	try {
		return new URL(text).href;
	} catch {
		return text;
	}
}

/**
 * Whether a `sources/update` body moves the source's pin: a new URL or credential, compared as
 * `sourcePinOf` and `updateSource` do (no credential is `undefined` in the row, `null` in the edit).
 */
export function sourcePinChanged(
	row: Pick<SourceRow, "url" | "credential">,
	edit: { url?: string; credential?: string | null },
): boolean {
	const url = edit.url !== undefined && storedUrl(edit.url) !== row.url;
	const credential =
		edit.credential !== undefined && (edit.credential ?? null) !== (row.credential ?? null);
	return url || credential;
}

/** `value` as JSON with every object's keys sorted, so two equal configs read the same. */
export function canonicalJson(value: unknown): string {
	return JSON.stringify(value, (_key, v: unknown) =>
		v !== null && typeof v === "object" && !Array.isArray(v)
			? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
			: v,
	);
}

/**
 * `config` without the keys push owns, as config keys and as names in its `credentials` map, a map
 * left empty going too: the core's `withoutKeys` (`plugin/push-pin.ts`), which the admin's
 * boundary keeps it from importing.
 */
function withoutKeys(
	config: Readonly<Record<string, unknown>>,
	keys: ReadonlySet<string>,
): Record<string, unknown> {
	const out = Object.fromEntries(Object.entries(config).filter(([key]) => !keys.has(key)));
	const map = out.credentials;
	if (map !== null && typeof map === "object" && !Array.isArray(map)) {
		const entries = Object.entries(map);
		const kept = entries.filter(([key]) => !keys.has(key));
		if (kept.length < entries.length) {
			if (kept.length === 0) delete out.credentials;
			else out.credentials = Object.fromEntries(kept);
		}
	}
	return out;
}

/** `config` without `keys`, as canonical JSON. */
function without(config: Readonly<Record<string, unknown>>, keys: readonly string[]): string {
	return canonicalJson(
		Object.fromEntries(Object.entries(config).filter(([k]) => !keys.includes(k))),
	);
}

/**
 * Whether a provider source's new `config` moves its pin, as `sourcePinOf` and `updateSource` do:
 * the pin leaves out the keys a fetch pinned, and a pinned key stays pinned only while the new
 * config keeps its value. So forgetting a pinned key (SFTP's host key) moves no pin. It also
 * leaves out `unpinned`, the keys push owns (`sources/kinds`, connectors.md §11.6), so turning
 * push on or off moves no pin.
 */
export function providerPinChanged(
	row: Pick<SourceRow, "config" | "pinnedKeys">,
	config: Readonly<Record<string, unknown>>,
	unpinned: readonly string[] = [],
): boolean {
	const stored = row.config ?? {};
	const pinned = row.pinnedKeys ?? [];
	const kept = pinned.filter(
		(k) => Object.hasOwn(config, k) && canonicalJson(config[k]) === canonicalJson(stored[k]),
	);
	const push = new Set(unpinned);
	return without(withoutKeys(stored, push), pinned) !== without(withoutKeys(config, push), kept);
}

/**
 * The update that re-pins `s`. A template's names its new revision; a source's is `enabled: true`,
 * the only update that re-pins a source (it also clears the launch failures and re-arms the
 * schedule as the editor, `updateSchedule`).
 */
export function pinUpdate(s: ScheduleView, change: PinChange, newRevision?: number): PinUpdate {
	if (change.kind === "source") return { id: s.id, revision: s.revision, enabled: true };
	if (newRevision === undefined) throw new Error("A template's pin needs its new revision");
	return {
		id: s.id,
		revision: s.revision,
		templateId: change.templateId,
		templateRevision: newRevision,
	};
}

/**
 * Updates each schedule in turn after the save, going on past a failure (`SCHEDULE_BUSY`, a
 * schedule changed meanwhile, the network): the updated IDs, and each failure by schedule name.
 */
export async function updatePinned(
	rows: readonly ScheduleView[],
	change: PinChange,
	newRevision: number | undefined,
	update: (i: PinUpdate) => Promise<unknown>,
): Promise<{ updated: string[]; failed: { name: string; error: unknown }[] }> {
	const updated: string[] = [];
	const failed: { name: string; error: unknown }[] = [];
	for (const s of rows) {
		try {
			await update(pinUpdate(s, change, newRevision));
			updated.push(s.id);
		} catch (error) {
			failed.push({ name: s.name, error });
		}
	}
	return { updated, failed };
}
