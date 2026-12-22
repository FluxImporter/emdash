import type { SourceRow } from "../../../plugin/sources.js";
import type { SourceKindInfo } from "../../api.js";
import { URL_KIND } from "../../limits.js";

/** Whether a row is a URL source, as `isUrlKind` (`src/sources/provider.ts`) says. */
export function isUrlKind(kind: string | undefined): boolean {
	return kind === undefined || kind === URL_KIND;
}

/**
 * The credential names a source uses: a URL source's `credential`, or the names a provider's
 * source keeps in `config.credentials` (secret name to credential name).
 */
export function credentialsOf(row: Pick<SourceRow, "credential" | "config">): string[] {
	if (row.credential !== undefined) return [row.credential];
	const map = row.config?.credentials;
	if (map === null || typeof map !== "object" || Array.isArray(map)) return [];
	return Object.values(map).filter((name): name is string => typeof name === "string");
}

/** A kind as the admin names it: its provider form's label, else the kind itself. */
export function kindLabel(kind: string, kinds: readonly SourceKindInfo[] | undefined): string {
	return kinds?.find((k) => k.kind === kind)?.form?.label ?? kind;
}

/** A provider's source's host, when its config holds one as text; "" otherwise. */
export function providerHost(row: Pick<SourceRow, "config">): string {
	const host = row.config?.host;
	return typeof host === "string" ? host : "";
}

/**
 * A source's address as the list shows it (plan Ruling 19): host and path only. The userinfo and
 * the query may hold a secret, and the fragment is never needed. Text that is not a URL gives "".
 */
export function urlLabel(url: string): string {
	try {
		const parsed = new URL(url);
		return `${parsed.host}${parsed.pathname}`;
	} catch {
		return "";
	}
}

/**
 * Where a source's last fetch stands: the newer of `lastFetch` and `lastError`. A failure carries
 * its code, the HTTP status the server answered and the error the server itself named (its code
 * and message, bounded and cleaned when saved), never `lastError.message` (which can quote the
 * address with its query). A fetch carries its size, and its record count once a
 * completed job has read it.
 */
export function lastFetchState(row: Pick<SourceRow, "lastFetch" | "lastError">):
	| { kind: "never" }
	| { kind: "fetched"; at: string; bytes: number; records?: number }
	| {
			kind: "failed";
			at: string;
			code: string;
			status?: number;
			remoteCode?: string;
			remoteMessage?: string;
	  } {
	const { lastFetch, lastError } = row;
	if (lastError && (!lastFetch || Date.parse(lastError.at) > Date.parse(lastFetch.at))) {
		const { at, code, status, remote } = lastError;
		return {
			kind: "failed",
			at,
			code,
			...(typeof status === "number" ? { status } : {}),
			...(typeof remote?.code === "string" ? { remoteCode: remote.code } : {}),
			...(typeof remote?.message === "string" && remote.message !== ""
				? { remoteMessage: remote.message }
				: {}),
		};
	}
	if (lastFetch) {
		const { at, bytes, records } = lastFetch;
		return { kind: "fetched", at, bytes, ...(typeof records === "number" ? { records } : {}) };
	}
	return { kind: "never" };
}

const SIZE_UNITS = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;

/** A fetch's size in the viewer's words ("4 kB", "1.2 MB"), in steps of 1,024 bytes. */
export function sizeLabel(bytes: number, locale: string): string {
	let n = bytes;
	let unit = 0;
	while (n >= 1024 && unit < SIZE_UNITS.length - 1) {
		n /= 1024;
		unit += 1;
	}
	return new Intl.NumberFormat(locale || "en", {
		style: "unit",
		unit: SIZE_UNITS[unit],
		// CLDR's short byte is "byte" whatever the count ("606 byte"); the long form has plurals.
		unitDisplay: unit === 0 ? "long" : "short",
		maximumFractionDigits: unit === 0 ? 0 : 1,
	}).format(n);
}
