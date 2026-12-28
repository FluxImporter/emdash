import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { HomeProvider } from "../../src/admin/home/Home.js";
import { SourcesTab } from "../../src/admin/home/sources/SourcesTab.js";
import type { SourceRow } from "../../src/plugin/sources.js";
import { fail, mockRoutes, type RouteHandler, renderAdmin } from "./harness.js";
import { schedule, sourceRow } from "./home-fixtures.js";

const page = <T,>(items: T[]) => ({ items, hasMore: false });
const PUSH_ID = "Zml4dHVyZS1wdXNoLWlkMg";
const URL = `https://site.example/_emdash/api/plugins/fluximporter/push?to=${PUSH_ID}`;
const SECRET = "0123456789abcdef".repeat(4);
const NEW_SECRET = "fedcba9876543210".repeat(4);

const KINDS = {
	kinds: [
		{
			kind: "woocommerce",
			label: "WooCommerce",
			form: {
				label: "WooCommerce",
				fields: [
					{ name: "store", label: "Store", type: "text", required: true },
					{ name: "push", label: "Push changes", type: "boolean" },
				],
			},
			push: { toggleField: "push", unpinned: ["push"] },
		},
	],
};

function wooRow(over: Partial<SourceRow> = {}): SourceRow {
	const { url: _url, ...base } = sourceRow();
	return {
		...base,
		id: "S2",
		name: "Shop",
		kind: "woocommerce",
		config: { store: "https://shop.example.com", push: true },
		pushId: PUSH_ID,
		pushSecretName: "push-s2",
		...over,
	};
}

const status = (over: Record<string, unknown> = {}) => ({
	url: URL,
	generated: true,
	lastDeliveryAt: "2026-11-20T10:00:00.000Z",
	lastFailedVerificationAt: null,
	rotatedAt: null,
	...over,
});

function setup(table: Record<string, RouteHandler>) {
	const routes = mockRoutes({
		"sources/list": () => page([wooRow()]),
		"credentials/list": () => [],
		"schedules/list": () => page([]),
		"sources/kinds": () => KINDS,
		"sources/push": () => status(),
		...table,
	});
	const view = renderAdmin(
		<HomeProvider>
			<SourcesTab />
		</HomeProvider>,
	);
	return { ...routes, ...view };
}

async function edit(user: UserEvent, name = "Shop") {
	await screen.findByText(/WooCommerce/);
	await user.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
	await user.click(await screen.findByRole("menuitem", { name: `Edit ${name}` }));
	return screen.findByRole("dialog", { name: `Edit ${name}` });
}

const bodies = (calls: { route: string; body: unknown }[], route: string) =>
	calls.filter((c) => c.route === route).map((c) => c.body);

describe("the push section (connectors.md §11.2)", () => {
	it("shows the push URL with a copy button, and the last delivery", async () => {
		const { user, calls } = setup({});
		const dialog = await edit(user);
		const section = await within(dialog).findByRole("group", { name: "Push changes" });
		expect(within(section).getByRole("textbox", { name: "Push URL" })).toHaveValue(URL);
		await user.click(within(section).getByRole("button", { name: "Copy the push URL" }));
		expect(await navigator.clipboard.readText()).toBe(URL);
		expect(within(section).getByText(/^Last delivery /)).toHaveTextContent(/10:00 UTC/);
		expect(within(section).queryByText(/Last failed verification/)).toBeNull();
		expect(bodies(calls, "sources/push")).toEqual([{ id: "S2", action: "status" }]);
	});

	it("says when no delivery came yet, and names the last failed verification", async () => {
		const { user } = setup({
			"sources/push": () =>
				status({ lastDeliveryAt: null, lastFailedVerificationAt: "2026-11-20T11:00:00.000Z" }),
		});
		const dialog = await edit(user);
		const section = await within(dialog).findByRole("group", { name: "Push changes" });
		expect(await within(section).findByText("No delivery yet")).toBeVisible();
		expect(within(section).getByText(/^Last failed verification /)).toHaveTextContent(/11:00 UTC/);
	});

	it("shows the WooCommerce secret once after the save that turned push on", async () => {
		const { user } = setup({
			"sources/list": () => {
				const { pushId: _pushId, ...off } = wooRow({
					config: { store: "https://shop.example.com" },
				});
				return page([off]);
			},
			"sources/update": () => ({ ...wooRow(), pushSecret: SECRET }),
		});
		const dialog = await edit(user);
		await user.click(within(dialog).getByRole("checkbox", { name: "Push changes" }));
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		const secret = await within(dialog).findByRole("textbox", { name: "Secret" });
		expect(secret).toHaveValue(SECRET);
		expect(within(dialog).getByText(/Paste it into WooCommerce/)).toBeVisible();
		await user.click(within(dialog).getByRole("button", { name: "Copy the secret" }));
		expect(await navigator.clipboard.readText()).toBe(SECRET);
		await user.click(within(dialog).getByRole("button", { name: "Close" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	it("shows the secret beside the schedules a save couldn't update (review Minor 6)", async () => {
		const { user } = setup({
			"sources/list": () => {
				const { pushId: _pushId, ...off } = wooRow({
					config: { store: "https://shop.example.com" },
				});
				return page([off]);
			},
			"schedules/list": () => page([schedule({ sourceId: "S2" })]),
			"sources/update": () => ({ ...wooRow(), pushSecret: SECRET }),
			"schedules/update": () => fail("SCHEDULE_BUSY", "busy", 409),
		});
		const dialog = await edit(user);
		await user.click(within(dialog).getByRole("checkbox", { name: "Push changes" }));
		// Push alone moves no pin (§11.6): the store moves it, so the schedule is updated.
		const store = within(dialog).getByRole("textbox", { name: "Store" });
		await user.clear(store);
		await user.type(store, "https://other.example.com");
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(await within(dialog).findByText(/Couldn't update Nightly/)).toBeVisible();
		expect(await within(dialog).findByRole("textbox", { name: "Secret" })).toHaveValue(SECRET);
	});

	it("turning push on or off asks to update no schedule; another config change still asks (connectors.md §11.6)", async () => {
		const { user } = setup({
			"schedules/list": () => page([schedule({ sourceId: "S2" })]),
		});
		const dialog = await edit(user);
		const toggle = within(dialog).getByRole("checkbox", { name: "Push changes" });
		await user.click(toggle);
		expect(within(dialog).queryByText(/These schedules read this source/)).toBeNull();
		await user.click(toggle);
		const store = within(dialog).getByRole("textbox", { name: "Store" });
		await user.clear(store);
		await user.type(store, "https://other.example.com");
		expect(
			await within(dialog).findByText("These schedules read this source: Nightly."),
		).toBeVisible();
	});

	it("shows a hook's warning after a save, and keeps the dialog open to read it", async () => {
		const { user } = setup({
			"sources/update": () => ({
				...wooRow({ name: "Shop 2" }),
				hookWarning: {
					at: "2026-11-20T12:00:00.000Z",
					message: "Shopify refused the webhook subscription",
				},
				warnings: ["Shopify refused the webhook subscription"],
			}),
		});
		const dialog = await edit(user);
		const name = within(dialog).getByRole("textbox", { name: "Name" });
		await user.clear(name);
		await user.type(name, "Shop 2");
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(
			await within(dialog).findByText("Shopify refused the webhook subscription"),
		).toBeVisible();
	});

	it("rotates: shows the new secret once, then Revoke the old secret now", async () => {
		let rotated = false;
		const { user, calls } = setup({
			"sources/push": (body) => {
				const { action } = body as { action: string };
				if (action === "rotate") {
					rotated = true;
					return { secret: NEW_SECRET, rotatedAt: "2026-11-20T12:00:00.000Z" };
				}
				if (action === "revoke-previous") {
					rotated = false;
					return { revoked: true };
				}
				return status(rotated ? { rotatedAt: "2026-11-20T12:00:00.000Z" } : {});
			},
		});
		const dialog = await edit(user);
		const section = await within(dialog).findByRole("group", { name: "Push changes" });
		expect(within(section).queryByRole("button", { name: "Revoke the old secret now" })).toBeNull();
		await user.click(within(section).getByRole("button", { name: "Rotate the secret" }));
		expect(await within(section).findByRole("textbox", { name: "Secret" })).toHaveValue(NEW_SECRET);
		expect(within(section).getByText(/old secret is still accepted/)).toBeVisible();
		await user.click(
			await within(section).findByRole("button", { name: "Revoke the old secret now" }),
		);
		await waitFor(() =>
			expect(
				within(section).queryByRole("button", { name: "Revoke the old secret now" }),
			).toBeNull(),
		);
		expect(bodies(calls, "sources/push")).toContainEqual({ id: "S2", action: "revoke-previous" });
	});

	it("has no Rotate for a secret the source names (Shopify's client secret)", async () => {
		const { user } = setup({ "sources/push": () => status({ generated: false }) });
		const dialog = await edit(user);
		const section = await within(dialog).findByRole("group", { name: "Push changes" });
		await within(section).findByText(/^Last delivery /);
		expect(within(section).queryByRole("button", { name: "Rotate the secret" })).toBeNull();
	});

	it("shows no push section for a source with push off", async () => {
		const { user, calls } = setup({
			"sources/list": () => {
				const { pushId: _pushId, ...off } = wooRow({ config: { store: "x" } });
				return page([off]);
			},
		});
		const dialog = await edit(user);
		expect(within(dialog).queryByRole("group", { name: "Push changes" })).toBeNull();
		expect(bodies(calls, "sources/push")).toEqual([]);
	});
});
