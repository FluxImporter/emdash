/**
 * Fresh links for a job's expiring attachments (template-format.md section 12.2, Wave 3). An
 * attachment's `refresh` reference goes to the provider of the job's source
 * (`SourceProvider.refreshAttachment`, which `plugin/services.ts` reaches through
 * `EngineDeps.attachmentRefresh`), once per reference and at most `MAX_REFRESHES_PER_JOB` times
 * over the job's batches (the count is kept as `Job.refreshes`). `obtainMedia` decides when to ask
 * and checks the fresh URL as any media URL.
 */
import type { RefreshedLink } from "../sources/provider.js";
import type { Job } from "./types.js";

/** Refreshes per job, over all its batches. */
export const MAX_REFRESHES_PER_JOB = 1000;

/** One refresh of the job's source provider; `null` when it has no fresh link. */
export type RefreshCall = (ref: string) => Promise<RefreshedLink | null>;

export interface AttachmentRefresher {
	/** A fresh link for `ref`, or null: none from the provider, or the job's cap reached. */
	refresh(ref: string): Promise<RefreshedLink | null>;
}

/** `answer` as a link: a non-empty string `url`, and `expiresAt` when it is a string; else null. */
function linkOf(answer: unknown): RefreshedLink | null {
	if (typeof answer !== "object" || answer === null) return null;
	const { url, expiresAt } = answer as Record<string, unknown>;
	if (typeof url !== "string" || url === "") return null;
	return { url, ...(typeof expiresAt === "string" ? { expiresAt } : {}) };
}

/**
 * A refresher over `call`: one call per ref, its answer cached, a ref asked again while its call
 * runs sharing it. A `null` answer, a thrown error (its message could quote a secret, so it isn't
 * kept) and a malformed answer are all null, and cached as such. Past `max` calls a new ref is
 * null without a call; a ref asked before still has its answer.
 */
export function cachedRefresher(
	call: RefreshCall,
	max = MAX_REFRESHES_PER_JOB,
): AttachmentRefresher {
	const answers = new Map<string, Promise<RefreshedLink | null>>();
	let made = 0;
	return {
		refresh(ref) {
			const cached = answers.get(ref);
			if (cached) return cached;
			if (made >= max) return Promise.resolve(null);
			made++;
			const answer = (async () => {
				try {
					return linkOf(await call(ref));
				} catch {
					return null;
				}
			})();
			answers.set(ref, answer);
			return answer;
		},
	};
}

/**
 * The refresher of one batch of `job`, and the job's refresh count once the batch has run (the
 * earlier batches' `Job.refreshes` included); null when the job can't refresh: a dry run (it
 * downloads nothing), a rollback, a job without a source (an upload), a site without
 * `attachmentRefresh`, or a source whose provider has no `refreshAttachment`. The source is the
 * one whose data the job reads (`feedSourceId`, else `sourceId`). A failure to read it refreshes
 * nothing, so the import falls back to the expired-link message.
 */
export async function batchRefresher(
	deps: { attachmentRefresh?: (sourceId: string) => Promise<RefreshCall | null> },
	job: Pick<Job, "dryRun" | "kind" | "sourceId" | "feedSourceId" | "refreshes">,
): Promise<{ refresher: AttachmentRefresher; total: () => number } | null> {
	const sourceId = job.feedSourceId ?? job.sourceId;
	if (job.dryRun || job.kind === "rollback" || sourceId === undefined) return null;
	if (deps.attachmentRefresh === undefined) return null;
	let call: RefreshCall | null;
	try {
		call = await deps.attachmentRefresh(sourceId);
	} catch {
		return null;
	}
	if (call === null) return null;
	const ask = call;
	const before = job.refreshes ?? 0;
	let made = 0;
	const counted: RefreshCall = (ref) => {
		made++;
		return ask(ref);
	};
	return {
		refresher: cachedRefresher(counted, Math.max(0, MAX_REFRESHES_PER_JOB - before)),
		total: () => before + made,
	};
}
