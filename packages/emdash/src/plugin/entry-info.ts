/**
 * `entries/info` (Task 35): the latest import of each entry, for the editor panel and the list
 * column. An entry is the importer's when a link names it in the asked collection and locale (the
 * importer wrote or matched it); its latest import is the newest record row of a real job of that
 * collection and locale. Dry runs never count: they write nothing. An entry whose job log is gone
 * (retention deletes a job with its rows) is answered like one the importer never wrote.
 *
 * Cost: EmDash binds every `in` value as a SQL parameter, and D1 takes about 100 per statement, so
 * IDs are asked about 50 at a time (EmDash's own `SQL_BATCH_SIZE`). A page of 100 imported entries
 * is 2 link queries, 2 record queries and one read per distinct job, template and schedule;
 * an entry the batched pass can't settle (rows of many newer dry runs) costs a query of its own.
 */
import { sameSiteLocale } from "../emdash/locale.js";
import type { KvCollection } from "../engine/ports.js";
import type { Job, LinkRow, RecordRow, RecordStatus } from "../engine/types.js";
import type { ScheduleRow } from "./schedules.js";
import type { SavedTemplate } from "./templates.js";

/** The most entry IDs one call takes: a content list's page (EmDash's largest is 100). */
export const ENTRY_INFO_MAX_IDS = 100;
/** Record rows read per page while looking past dry runs for an entry's newest real run. */
const ROW_PAGE = 10;
/** Pages of an entry's rows read before falling back to the job its link names. */
const ROW_PAGES = 3;
/** IDs per `in` query: D1 binds each, and takes about 100 parameters per statement. */
const IN_CHUNK = 50;
/** Record rows read for a chunk of entries in the batched first pass. */
const BATCH_ROWS = 100;

export interface EntryInfo {
	/** The saved template's name; "" for a one-off import (no `templateId`) or a deleted template. */
	template: string;
	/** The saved template the job ran; absent for a one-off import. */
	templateId?: string;
	/** The name of the schedule that launched the job; absent otherwise, or once deleted. */
	schedule?: string;
	/**
	 * The URL source the import read; absent for an uploaded or pasted file, and for a rollback
	 * whose import is gone.
	 */
	sourceId?: string;
	/** The job of the last run (an import, or a rollback). */
	jobId: string;
	/**
	 * When the last run was a rollback, the import it undid, which "Re-import this entry" runs
	 * again: its source and its publish setting, not the rollback's.
	 */
	importJobId?: string;
	status: RecordStatus;
	/** When the job handled the entry: its record row's `updatedAt`. */
	at: string;
	/** The entry's record key. */
	key: string;
}

export interface EntryInfoDeps {
	jobs: Pick<KvCollection<Job>, "get">;
	records: Pick<KvCollection<RecordRow>, "query">;
	links: Pick<KvCollection<LinkRow>, "query">;
	templates: Pick<KvCollection<SavedTemplate>, "get">;
	schedules: Pick<KvCollection<ScheduleRow>, "get">;
}

export interface EntryInfoInput {
	collection: string;
	locale: string;
	ids: string[];
}

/** One read per ID, shared by every entry that asks for it. */
function memo<T>(read: (id: string) => Promise<T>): (id: string) => Promise<T> {
	const seen = new Map<string, Promise<T>>();
	return (id) => {
		let found = seen.get(id);
		if (found === undefined) {
			found = read(id);
			seen.set(id, found);
		}
		return found;
	};
}

/** `ids` in runs of `IN_CHUNK`. */
function chunks(ids: string[]): string[][] {
	const out: string[][] = [];
	for (let i = 0; i < ids.length; i += IN_CHUNK) out.push(ids.slice(i, i + IN_CHUNK));
	return out;
}

/** The asked collection's and locale's links naming `ids`, by entry ID. */
async function linksOf(
	deps: EntryInfoDeps,
	{ collection, locale, ids }: EntryInfoInput,
): Promise<Map<string, LinkRow>> {
	const found = new Map<string, LinkRow>();
	for (const chunk of chunks(ids)) {
		let cursor: string | undefined;
		do {
			const page = await deps.links.query({
				where: { entryId: { in: chunk }, collection },
				limit: 100,
				...(cursor === undefined ? {} : { cursor }),
			});
			for (const { data } of page.items) {
				// The locale as EmDash reads it: a configured locale in any casing, or its alias.
				if (data.collection === collection && sameSiteLocale(data.locale, locale)) {
					found.set(data.entryId, data);
				}
			}
			cursor = page.hasMore ? page.cursor : undefined;
		} while (cursor !== undefined);
	}
	return found;
}

export async function entriesInfo(
	deps: EntryInfoDeps,
	input: EntryInfoInput,
): Promise<Record<string, EntryInfo>> {
	const { collection, locale } = input;
	const ids = [...new Set(input.ids)];
	const links = await linksOf(deps, { ...input, ids });
	const job = memo((id) => deps.jobs.get(id));
	const templateName = memo(async (id) => (await deps.templates.get(id))?.name ?? "");
	const scheduleName = memo(async (id) => (await deps.schedules.get(id))?.name);

	/** A real job of the asked collection and locale, not being deleted. */
	const ownJob = async (id: string): Promise<Job | null> => {
		const found = await job(id);
		if (found === null || found.dryRun || found.purging === true) return null;
		const { template } = found;
		if (template.collection !== collection) return null;
		return sameSiteLocale(template.locale, locale) ? found : null;
	};

	type Found = { row: RecordRow; job: Job };

	/**
	 * The batched first pass: the newest rows of up to 50 entries at once. An entry whose first
	 * row of a real job is in the page is settled: every newer row of it is in the page too. When
	 * the page holds every row, an entry without one has none. The rest (`unsettled`) get their own
	 * scan.
	 */
	const batched = async (
		entryIds: string[],
	): Promise<{ found: Map<string, Found>; unsettled: string[] }> => {
		const rows = await deps.records.query({
			where: { entryId: { in: entryIds } },
			orderBy: { updatedAt: "desc" },
			limit: BATCH_ROWS,
		});
		const found = new Map<string, Found>();
		for (const { data: row } of rows.items) {
			const { entryId } = row;
			if (entryId === null || found.has(entryId)) continue;
			const own = await ownJob(row.jobId);
			if (own === null) continue;
			found.set(entryId, { row, job: own });
		}
		const unsettled = rows.hasMore ? entryIds.filter((id) => !found.has(id)) : [];
		return { found, unsettled };
	};

	/** The entry's newest row of a real job, past any newer dry runs. */
	const latest = async (link: LinkRow): Promise<{ row: RecordRow; job: Job } | null> => {
		let cursor: string | undefined;
		for (let page = 0; page < ROW_PAGES; page++) {
			const rows = await deps.records.query({
				where: { entryId: link.entryId },
				orderBy: { updatedAt: "desc" },
				limit: ROW_PAGE,
				...(cursor === undefined ? {} : { cursor }),
			});
			for (const { data: row } of rows.items) {
				const own = await ownJob(row.jobId);
				if (own !== null) return { row, job: own };
			}
			if (!rows.hasMore) return null;
			cursor = rows.cursor;
		}
		// Many newer dry runs: the row of the job that last wrote the entry, which the link names.
		if (link.jobId === undefined) return null;
		const own = await ownJob(link.jobId);
		if (own === null) return null;
		const rows = await deps.records.query({
			where: { jobId: link.jobId, sourceKey: link.sourceKey },
			limit: 1,
		});
		const row = rows.items[0]?.data;
		return row === undefined || row.entryId !== link.entryId ? null : { row, job: own };
	};

	const settled = new Map<string, Found | null>();
	for (const chunk of chunks([...links.keys()])) {
		const { found, unsettled } = await batched(chunk);
		for (const id of chunk) settled.set(id, found.get(id) ?? null);
		await Promise.all(unsettled.map(async (id) => settled.set(id, await latest(links.get(id)!))));
	}

	const answers = await Promise.all(
		[...links.values()].map(async (link): Promise<[string, EntryInfo] | null> => {
			const found = settled.get(link.entryId) ?? null;
			if (found === null) return null;
			const { row, job: run } = found;
			const schedule =
				run.origin === "schedule" && run.scheduleId !== undefined
					? await scheduleName(run.scheduleId)
					: undefined;
			// A rollback re-imports from the import it undid: that job's source, not the rollback's
			// (which names only a feed's), and none when the import is gone.
			const imported =
				run.kind === "rollback"
					? run.rollbackOf === undefined
						? null
						: await job(run.rollbackOf)
					: run;
			const sourceId = imported === null ? undefined : (imported.feedSourceId ?? imported.sourceId);
			const info: EntryInfo = {
				template: run.templateId === undefined ? "" : await templateName(run.templateId),
				...(run.templateId === undefined ? {} : { templateId: run.templateId }),
				...(schedule === undefined ? {} : { schedule }),
				...(sourceId === undefined ? {} : { sourceId }),
				jobId: run.id,
				...(imported === null || imported === run ? {} : { importJobId: imported.id }),
				status: row.status,
				at: row.updatedAt,
				key: row.sourceKey ?? link.sourceKey,
			};
			return [link.entryId, info];
		}),
	);
	return Object.fromEntries(answers.filter((a) => a !== null));
}
