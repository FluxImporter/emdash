import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HomeProvider } from "../../src/admin/home/Home.js";
import { SourcesTab } from "../../src/admin/home/sources/SourcesTab.js";
import { browser, oauthStorageKey, SOURCES_PATH } from "../../src/admin/home/url.js";
import { mockRoutes, type RouteHandler, renderAdmin } from "./harness.js";
import { sourceRow } from "./home-fixtures.js";

const page = <T,>(items: T[]) => ({ items, hasMore: false });
const REDIRECT = "https://site.example.com/_emdash/api/plugins/fluximporter/oauth/callback";

/** What `sources/kinds` answers with Pro: OAuth 2.0 offered, with the redirect URL. */
const PRO_KINDS = {
	kinds: [],
	oauth: {
		profiles: {
			"oauth2-client": ["generic", "shopify"],
			"oauth2-code": ["generic", "google", "shopify"],
		},
		redirectUri: REDIRECT,
	},
};

const SIGN_IN = {
	name: "sheets-login",
	kind: "oauth2-code",
	profile: "google",
	connected: false,
};

/** Shown on screen, not only in the screen-reader live region (jsdom has no CSS to hide it). */
async function shownText(text: string): Promise<HTMLElement> {
	const matches = await screen.findAllByText(text);
	const shown = matches.filter((el) => el.closest(".sr-only") === null);
	expect(shown).toHaveLength(1);
	return shown[0] as HTMLElement;
}

function setup(table: Record<string, RouteHandler>) {
	const routes = mockRoutes({
		"sources/list": () => page([sourceRow()]),
		"credentials/list": () => [],
		"schedules/list": () => page([]),
		"sources/kinds": () => PRO_KINDS,
		...table,
	});
	const view = renderAdmin(
		<HomeProvider>
			<SourcesTab />
		</HomeProvider>,
	);
	return { ...routes, ...view };
}

const bodies = (calls: { route: string; body: unknown }[], route: string) =>
	calls.filter((c) => c.route === route).map((c) => c.body);

afterEach(() => {
	window.sessionStorage.clear();
	window.history.replaceState(null, "", "/");
});

describe("OAuth credentials", () => {
	it("offers only header and secret credentials without Pro, and never asks for OAuth", async () => {
		const { user } = setup({ "sources/kinds": () => ({ kinds: [] }) });
		await user.click(await screen.findByRole("button", { name: "Add a credential" }));
		const dialog = await screen.findByRole("dialog");
		await waitFor(() =>
			expect(
				within(dialog)
					.getAllByRole("radio")
					.map((r) => r.closest("label")?.textContent),
			).toEqual(["Sent as a header", "Secret"]),
		);
		expect(within(dialog).queryByRole("radio", { name: "OAuth 2.0 (sign in)" })).toBeNull();
	});

	it("saves a generic sign-in credential with its URLs, client and scope", async () => {
		const { user, calls } = setup({ "credentials/set": () => ({ saved: true }) });
		await user.click(await screen.findByRole("button", { name: "Add a credential" }));
		const dialog = await screen.findByRole("dialog");
		await user.click(await within(dialog).findByRole("radio", { name: "OAuth 2.0 (sign in)" }));
		await user.type(within(dialog).getByLabelText("Name"), "crm-login");
		await user.type(
			within(dialog).getByLabelText("Authorisation URL"),
			"https://auth.example.com/authorize",
		);
		await user.type(within(dialog).getByLabelText("Token URL"), "https://auth.example.com/token");
		await user.type(within(dialog).getByLabelText("Client ID"), "flux-fixture-client");
		await user.type(within(dialog).getByLabelText("Client secret"), "test-secret-not-real");
		await user.type(within(dialog).getByLabelText("Scope"), "read write");
		expect(within(dialog).getByText(REDIRECT)).toBeVisible();
		await user.click(within(dialog).getByRole("button", { name: "Save credential" }));
		await waitFor(() =>
			expect(bodies(calls, "credentials/set")).toEqual([
				{
					name: "crm-login",
					kind: "oauth2-code",
					profile: "generic",
					clientId: "flux-fixture-client",
					clientSecret: "test-secret-not-real",
					tokenUrl: "https://auth.example.com/token",
					scope: "read write",
					authorizeUrl: "https://auth.example.com/authorize",
				},
			]),
		);
	});

	it("asks a Shopify client-credentials credential for its shop, not for URLs", async () => {
		const { user, calls } = setup({ "credentials/set": () => ({ saved: true }) });
		await user.click(await screen.findByRole("button", { name: "Add a credential" }));
		const dialog = await screen.findByRole("dialog");
		await user.click(
			await within(dialog).findByRole("radio", { name: "OAuth 2.0 (client credentials)" }),
		);
		await user.click(within(dialog).getByRole("combobox", { name: "Provider" }));
		await user.click(await screen.findByRole("option", { name: "Shopify" }));
		expect(within(dialog).queryByLabelText("Token URL")).toBeNull();
		await user.type(within(dialog).getByLabelText("Name"), "shop-app");
		await user.type(within(dialog).getByLabelText("Shop domain"), "Fixture-Shop.myshopify.com");
		await user.type(within(dialog).getByLabelText("Client ID"), "flux-fixture-client");
		await user.type(within(dialog).getByLabelText("Client secret"), "test-secret-not-real");
		await user.click(within(dialog).getByRole("button", { name: "Save credential" }));
		await waitFor(() =>
			expect(bodies(calls, "credentials/set")).toEqual([
				{
					name: "shop-app",
					kind: "oauth2-client",
					profile: "shopify",
					clientId: "flux-fixture-client",
					clientSecret: "test-secret-not-real",
					shop: "fixture-shop.myshopify.com",
				},
			]),
		);
	});

	it("lists a sign-in credential's provider and status, with Connect", async () => {
		setup({
			"credentials/list": () => [
				SIGN_IN,
				{ ...SIGN_IN, name: "crm-login", profile: "generic", connected: true },
				{ ...SIGN_IN, name: "old-login", needsReconnect: true },
			],
		});
		expect(
			await screen.findByText("OAuth 2.0 (sign in), Google · not connected · not used yet"),
		).toBeVisible();
		expect(
			screen.getByText(
				"OAuth 2.0 (sign in), Other (any OAuth 2.0 server) · connected · not used yet",
			),
		).toBeVisible();
		expect(
			screen.getByText("OAuth 2.0 (sign in), Google · needs to sign in again · not used yet"),
		).toBeVisible();
		expect(
			await screen.findByRole("button", { name: "Connect the credential sheets-login" }),
		).toHaveTextContent("Connect");
		expect(
			screen.getByRole("button", { name: "Reconnect the credential crm-login" }),
		).toBeVisible();
		expect(
			screen.getByRole("button", { name: "Disconnect the credential crm-login" }),
		).toBeVisible();
		expect(
			screen.queryByRole("button", { name: "Disconnect the credential sheets-login" }),
		).toBeNull();
	});

	it("Connect posts oauth/start, keeps the state and tab secret in sessionStorage, and navigates to the answer", async () => {
		const navigate = vi.spyOn(browser, "navigate").mockImplementation(() => {});
		const { user, calls } = setup({
			"credentials/list": () => [SIGN_IN],
			"oauth/start": () => ({
				authorizeUrl: "https://accounts.example.com/o/oauth2/auth?state=fixture-state",
				state: "fixture-state",
				tabSecret: "fixture-tab-secret",
			}),
		});
		await user.click(
			await screen.findByRole("button", { name: "Connect the credential sheets-login" }),
		);
		await waitFor(() =>
			expect(navigate).toHaveBeenCalledWith(
				"https://accounts.example.com/o/oauth2/auth?state=fixture-state",
			),
		);
		expect(bodies(calls, "oauth/start")).toEqual([{ credential: "sheets-login" }]);
		expect(
			JSON.parse(window.sessionStorage.getItem(oauthStorageKey("fixture-state")) ?? ""),
		).toEqual({ state: "fixture-state", tabSecret: "fixture-tab-secret" });
	});

	it("Disconnect posts oauth/disconnect", async () => {
		const { user, calls } = setup({
			"credentials/list": () => [{ ...SIGN_IN, connected: true }],
			"oauth/disconnect": () => ({ disconnected: true }),
		});
		await user.click(
			await screen.findByRole("button", { name: "Disconnect the credential sheets-login" }),
		);
		await waitFor(() =>
			expect(bodies(calls, "oauth/disconnect")).toEqual([{ credential: "sheets-login" }]),
		);
	});

	it("on ?oauth=complete it posts complete for a state it started, shows Connected, and strips the query", async () => {
		window.sessionStorage.setItem(
			oauthStorageKey("fixture-state"),
			JSON.stringify({ state: "fixture-state", tabSecret: "fixture-tab-secret" }),
		);
		window.history.replaceState(null, "", `${SOURCES_PATH}&oauth=complete&state=fixture-state`);
		const { calls } = setup({ "oauth/complete": () => ({ result: "connected" }) });
		expect(
			await screen.findByText("Connected. The credential can now be used by sources."),
		).toBeVisible();
		expect(bodies(calls, "oauth/complete")).toEqual([
			{ state: "fixture-state", tabSecret: "fixture-tab-secret" },
		]);
		expect(window.location.pathname + window.location.search).toBe(SOURCES_PATH);
		expect(window.sessionStorage.getItem(oauthStorageKey("fixture-state"))).toBeNull();
	});

	it("shows a refused completion's result in words", async () => {
		window.sessionStorage.setItem(
			oauthStorageKey("fixture-state"),
			JSON.stringify({ state: "fixture-state", tabSecret: "fixture-tab-secret" }),
		);
		window.history.replaceState(null, "", `${SOURCES_PATH}&oauth=complete&state=fixture-state`);
		setup({ "oauth/complete": () => ({ result: "invalid_grant" }) });
		expect(
			await screen.findByText("The provider refused the sign-in code. Connect again."),
		).toBeVisible();
	});

	it("ignores a state this tab didn't start", async () => {
		window.history.replaceState(null, "", `${SOURCES_PATH}&oauth=complete&state=foreign-state`);
		const { calls } = setup({});
		expect(await screen.findByRole("heading", { level: 2, name: "Credentials" })).toBeVisible();
		expect(bodies(calls, "oauth/complete")).toEqual([]);
		expect(window.location.search).toContain("state=foreign-state");
	});

	it("ignores a result a callback can't give, such as a crafted ?oauth=connected", async () => {
		window.history.replaceState(null, "", `${SOURCES_PATH}&oauth=connected`);
		setup({});
		expect(await screen.findByRole("heading", { level: 2, name: "Credentials" })).toBeVisible();
		expect(screen.queryByText("Connected. The credential can now be used by sources.")).toBeNull();
	});

	it("shows a refused completion's own message, such as a licence's", async () => {
		window.sessionStorage.setItem(
			oauthStorageKey("fixture-state"),
			JSON.stringify({ state: "fixture-state", tabSecret: "fixture-tab-secret" }),
		);
		window.history.replaceState(null, "", `${SOURCES_PATH}&oauth=complete&state=fixture-state`);
		setup({
			"oauth/complete": () => ({
				result: "error",
				code: "LICENCE_LAPSED",
				message: "The Flux Importer Pro licence has lapsed",
			}),
		});
		expect(await screen.findByText("The Flux Importer Pro licence has lapsed")).toBeVisible();
	});

	it("warns when the admin is open on another origin than the redirect URL's", async () => {
		const { user } = setup({});
		await user.click(await screen.findByRole("button", { name: "Add a credential" }));
		const dialog = await screen.findByRole("dialog");
		await user.click(await within(dialog).findByRole("radio", { name: "OAuth 2.0 (sign in)" }));
		expect(
			within(dialog).getByText(
				`This admin is open at ${window.location.origin}, but the provider sends the browser back to https://site.example.com. Open the admin at https://site.example.com to connect.`,
			),
		).toBeVisible();
	});

	it("gives no origin warning when the admin is open on the redirect URL's origin", async () => {
		const here = `${window.location.origin}/_emdash/api/plugins/fluximporter/oauth/callback`;
		const { user } = setup({
			"sources/kinds": () => ({ ...PRO_KINDS, oauth: { ...PRO_KINDS.oauth, redirectUri: here } }),
		});
		await user.click(await screen.findByRole("button", { name: "Add a credential" }));
		const dialog = await screen.findByRole("dialog");
		await user.click(await within(dialog).findByRole("radio", { name: "OAuth 2.0 (sign in)" }));
		expect(within(dialog).getByText(here)).toBeVisible();
		expect(within(dialog).queryByText(/This admin is open at/)).toBeNull();
	});

	it("says, before deleting a connected sign-in without Pro, that it can't be revoked", async () => {
		const { user } = setup({
			"sources/kinds": () => ({ kinds: [] }),
			"credentials/list": () => [{ ...SIGN_IN, connected: true }],
		});
		await user.click(
			await screen.findByRole("button", { name: "Delete the credential sheets-login" }),
		);
		const dialog = await screen.findByRole("dialog");
		expect(
			await within(dialog).findByText(
				"Flux Importer can't revoke this sign-in without Pro. Remove its access in your Google account.",
			),
		).toBeVisible();
	});

	it("tells the admin to uninstall a Shopify app, which has no revoke endpoint, even with Pro", async () => {
		const { user } = setup({
			"credentials/list": () => [
				{ ...SIGN_IN, name: "shop-login", profile: "shopify", connected: true },
			],
		});
		await user.click(
			await screen.findByRole("button", { name: "Delete the credential shop-login" }),
		);
		const dialog = await screen.findByRole("dialog");
		expect(
			await within(dialog).findByText(
				"Shopify has no way for Flux Importer to revoke this sign-in. Uninstall the app in your Shopify admin to remove its access.",
			),
		).toBeVisible();
	});

	it("tells the admin to remove a generic sign-in's access in their provider account, even with Pro", async () => {
		const { user } = setup({
			"credentials/list": () => [
				{ ...SIGN_IN, name: "crm-login", profile: "generic", connected: true },
			],
		});
		await user.click(
			await screen.findByRole("button", { name: "Delete the credential crm-login" }),
		);
		const dialog = await screen.findByRole("dialog");
		expect(
			await within(dialog).findByText(
				"This provider has no way for Flux Importer to revoke this sign-in. Remove its access in your provider account.",
			),
		).toBeVisible();
	});

	it("gives no such warning with Pro, and says so when the revoke failed", async () => {
		const { user, calls } = setup({
			"credentials/list": () => [{ ...SIGN_IN, connected: true }],
			"credentials/delete": () => ({ deleted: true, revoke: "failed" }),
		});
		await user.click(
			await screen.findByRole("button", { name: "Delete the credential sheets-login" }),
		);
		const dialog = await screen.findByRole("dialog");
		expect(within(dialog).queryByText(/can't revoke this sign-in without Pro/)).toBeNull();
		await user.click(within(dialog).getByRole("button", { name: "Delete" }));
		await waitFor(() =>
			expect(bodies(calls, "credentials/delete")).toEqual([{ name: "sheets-login" }]),
		);
		expect(
			await shownText(
				"The sign-in of sheets-login wasn't revoked. Remove its access in your Google account.",
			),
		).toBeVisible();
	});

	it("Disconnect shows the remove-access notice when the grant wasn't revoked", async () => {
		const { user } = setup({
			"credentials/list": () => [{ ...SIGN_IN, connected: true }],
			"oauth/disconnect": () => ({ disconnected: true, revoke: "failed" }),
		});
		await user.click(
			await screen.findByRole("button", { name: "Disconnect the credential sheets-login" }),
		);
		expect(
			await shownText(
				"The sign-in of sheets-login wasn't revoked. Remove its access in your Google account.",
			),
		).toBeVisible();
	});

	it("Disconnect shows no notice when the grant was revoked", async () => {
		const { user, calls } = setup({
			"credentials/list": () => [{ ...SIGN_IN, connected: true }],
			"oauth/disconnect": () => ({ disconnected: true, revoke: "revoked" }),
		});
		await user.click(
			await screen.findByRole("button", { name: "Disconnect the credential sheets-login" }),
		);
		await waitFor(() => expect(bodies(calls, "oauth/disconnect")).toHaveLength(1));
		expect(
			await screen.findByText("Disconnected the credential sheets-login."),
		).toBeInTheDocument();
		expect(screen.queryByText(/wasn't revoked/)).toBeNull();
	});

	it("an edit that drops a sign-in shows its remove-access notice visibly", async () => {
		const shop = {
			name: "shop-login",
			kind: "oauth2-code",
			profile: "shopify",
			shop: "flux-fixture.myshopify.com",
			connected: true,
		};
		const { user, calls } = setup({
			"credentials/list": () => [shop],
			"credentials/set": () => ({ ...shop, connected: false, revoke: "unavailable" }),
		});
		await user.click(
			await screen.findByRole("button", { name: "Replace the credential shop-login" }),
		);
		const dialog = await screen.findByRole("dialog");
		await user.type(within(dialog).getByLabelText("Client ID"), "flux-fixture-client");
		await user.type(within(dialog).getByLabelText("Client secret"), "test-secret-not-real");
		await user.click(within(dialog).getByRole("button", { name: "Save credential" }));
		await waitFor(() => expect(bodies(calls, "credentials/set")).toHaveLength(1));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(
			await shownText(
				"The sign-in of shop-login wasn't revoked. Uninstall the app in your Shopify admin to remove its access.",
			),
		).toBeVisible();
	});

	it("Add under a taken name names the replaced sign-in's provider in its notice", async () => {
		const { user, calls } = setup({
			"credentials/list": () => [
				{
					name: "shop-login",
					kind: "oauth2-code",
					profile: "shopify",
					shop: "flux-fixture.myshopify.com",
					connected: true,
				},
			],
			"credentials/set": () => ({
				name: "shop-login",
				kind: "header",
				header: "Authorization",
				revoke: "unavailable",
			}),
		});
		await screen.findByText("shop-login");
		await user.click(screen.getByRole("button", { name: "Add a credential" }));
		const dialog = await screen.findByRole("dialog", { name: "Add a credential" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "shop-login");
		await user.type(within(dialog).getByRole("textbox", { name: "Header" }), "Authorization");
		await user.type(within(dialog).getByLabelText("Value"), "test-value-not-real");
		await user.click(within(dialog).getByRole("button", { name: "Save credential" }));
		await waitFor(() => expect(bodies(calls, "credentials/set")).toHaveLength(1));
		expect(
			await shownText(
				"The sign-in of shop-login wasn't revoked. Uninstall the app in your Shopify admin to remove its access.",
			),
		).toBeVisible();
	});

	it("a credential saved from the source dialog shows its remove-access notice there", async () => {
		const sheets = {
			kind: "sheets",
			label: "Google Sheets",
			form: {
				label: "Google Sheets",
				format: "jsonl",
				fields: [
					{
						name: "login",
						label: "Google account",
						type: "credential",
						kinds: ["oauth2-code"],
						profile: "google",
						required: true,
					},
				],
			},
		};
		const { user, calls } = setup({
			"sources/kinds": () => ({ ...PRO_KINDS, kinds: [sheets] }),
			"credentials/list": () => [{ ...SIGN_IN, connected: true }],
			// Added under a taken name, so it replaced a connected sign-in (connectors.md §10.5).
			"credentials/set": () => ({ ...SIGN_IN, revoke: "failed" }),
		});
		await user.click(await screen.findByRole("button", { name: "Add a source" }));
		const dialog = await screen.findByRole("dialog");
		await user.click(within(dialog).getByRole("combobox", { name: "Kind" }));
		await user.click(await screen.findByRole("option", { name: "Google Sheets" }));
		await user.click(within(dialog).getByRole("button", { name: "Add a credential" }));
		const nested = await screen.findByRole("dialog", { name: "Add a credential" });
		await user.type(within(nested).getByLabelText("Name"), "sheets-login");
		await user.type(within(nested).getByLabelText("Client ID"), "flux-fixture-client");
		await user.type(within(nested).getByLabelText("Client secret"), "test-secret-not-real");
		await user.click(within(nested).getByRole("button", { name: "Save credential" }));
		await waitFor(() => expect(bodies(calls, "credentials/set")).toHaveLength(1));
		await waitFor(() =>
			expect(screen.queryByRole("dialog", { name: "Add a credential" })).toBeNull(),
		);
		const notice = await shownText(
			"The sign-in of sheets-login wasn't revoked. Remove its access in your Google account.",
		);
		expect(within(await screen.findByRole("dialog")).getByText(notice.textContent ?? "")).toBe(
			notice,
		);
	});

	it("shows a failed callback's result and strips the query", async () => {
		window.history.replaceState(null, "", `${SOURCES_PATH}&oauth=denied&state=fixture-state`);
		setup({});
		expect(
			await screen.findByText("The sign-in was cancelled or refused at the provider."),
		).toBeVisible();
		expect(window.location.pathname + window.location.search).toBe(SOURCES_PATH);
	});
});
