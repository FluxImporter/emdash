export const TABS = ["jobs", "templates", "sources", "schedules"] as const;
export type TabId = (typeof TABS)[number];

/** The tab named by `?tab=`; an unknown or absent one is Jobs (plan Ruling 10). */
export function readTab(search: string): TabId {
	const tab = new URLSearchParams(search).get("tab");
	return TABS.find((id) => id === tab) ?? "jobs";
}

/** Sets `?tab=`, keeping the other parameters; the URL is replaced, keeping `history.state`. */
export function writeTab(tab: TabId): void {
	const url = new URL(window.location.href);
	url.searchParams.set("tab", tab);
	window.history.replaceState(window.history.state, "", url.href);
}

/** Where a finished sign-in lands, its query stripped: the Sources tab (connectors.md §10.3). */
export const SOURCES_PATH = "/_emdash/admin/plugins/fluximporter/imports?tab=sources";

/** The `sessionStorage` key holding a sign-in's `{ state, tabSecret }` in the tab that started it. */
export const oauthStorageKey = (state: string) => `fluximporter.oauth.${state}`;

/** Sends the whole window to `url` (a provider's sign-in page). A function, so tests can stub it. */
export const browser = {
	navigate(url: string): void {
		window.location.assign(url);
	},
};
