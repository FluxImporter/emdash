/**
 * `entries/info` (Task 35): the latest import of each entry, for the editor panel and the list
 * column. An entry is the importer's when a link names it in the asked collection and locale (the
 * importer wrote or matched it); its latest import is the newest record row of a real job of that
 * collection and locale. Dry runs never count: they write nothing. An entry whose job log is gone
 * (retention deletes a job with its rows) is answered like one the importer never wrote.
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

export interface EntryInfo {
	/** The saved template's name; "" for a one-off import (no `templateId`) or a deleted template. */
	template: string;
	/** The saved template the job ran; absent for a one-off import. */
	templateId?: string;
	/** The name of the schedule that launched the job; absent otherwise, or once deleted. */
	schedule?: string;
	/** The URL source the job read; absent for an uploaded or pasted file. */
	sourceId?: string;
	jobId: string;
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

/** The asked collection's and locale's links naming `ids`, by entry ID. */
async function linksOf(
	deps: EntryInfoDeps,
	{ collection, locale, ids }: EntryInfoInput,
): Promise<Map<string, LinkRow>> {
	const found = new Map<string, LinkRow>();
	let cursor: string | undefined;
	do {
		const page = await deps.links.query({
			where: { entryId: { in: ids }, collection },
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

	const answers = await Promise.all(
		[...links.values()].map(async (link): Promise<[string, EntryInfo] | null> => {
			const found = await latest(link);
			if (found === null) return null;
			const { row, job: run } = found;
			const schedule =
				run.origin === "schedule" && run.scheduleId !== undefined
					? await scheduleName(run.scheduleId)
					: undefined;
			const sourceId = run.feedSourceId ?? run.sourceId;
			const info: EntryInfo = {
				template: run.templateId === undefined ? "" : await templateName(run.templateId),
				...(run.templateId === undefined ? {} : { templateId: run.templateId }),
				...(schedule === undefined ? {} : { schedule }),
				...(sourceId === undefined ? {} : { sourceId }),
				jobId: run.id,
				status: row.status,
				at: row.updatedAt,
				key: row.sourceKey ?? link.sourceKey,
			};
			return [link.entryId, info];
		}),
	);
	return Object.fromEntries(answers.filter((a) => a !== null));
}
