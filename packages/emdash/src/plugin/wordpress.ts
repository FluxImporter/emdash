import type { KvCollection } from "../engine/ports.js";
import type { SourceRow } from "./sources.js";

/** The WordPress connector's source kind (connectors.md §2.18). */
export const WORDPRESS_KIND = "wordpress";

/**
 * The filter the wizard inserts for a WordPress source, with `rules.missing` unpublish, as the
 * alternative to keeping `publish` off (connectors.md §2.18.5, D43).
 */
export const WORDPRESS_PUBLIC_FILTER = "status = 'publish' and protected = false";

/**
 * Whether a job for `source` publishes when its `publish` is left out (connectors.md §2.18.5,
 * D43): never for a WordPress source, whose private, protected and draft posts would otherwise
 * become public entries; otherwise the usual default, `true`.
 */
export function publishDefaultOf(source: Pick<SourceRow, "kind"> | null | undefined): boolean {
	return source?.kind !== WORDPRESS_KIND;
}

/**
 * `publish` for a job that may have left it out: as given, or `false` for a WordPress source
 * (the first of `sourceIds` that is set). `undefined` keeps the caller's own default.
 */
export async function defaultedPublish(
	sources: Pick<KvCollection<SourceRow>, "get">,
	publish: boolean | undefined,
	sourceIds: readonly (string | undefined)[],
): Promise<boolean | undefined> {
	if (publish !== undefined) return publish;
	const id = sourceIds.find((s) => s !== undefined);
	if (id === undefined) return undefined;
	return publishDefaultOf(await sources.get(id)) ? undefined : false;
}
