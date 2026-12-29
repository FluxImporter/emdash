import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { HomeProvider } from "../../src/admin/home/Home.js";
import { sizeLabel } from "../../src/admin/home/sources/display.js";
import { credentialNameFor } from "../../src/admin/home/sources/ProviderFields.js";
import { SourcesTab } from "../../src/admin/home/sources/SourcesTab.js";
import { CREDENTIAL_NAME } from "../../src/admin/limits.js";
import { queryKeys } from "../../src/admin/queries.js";
import type { SourceRow } from "../../src/plugin/sources.js";
import type { ProviderForm } from "../../src/sources/provider.js";
import { UPLOAD_ID } from "./fixtures.js";
import { fail, mockRoutes, type RouteHandler, renderAdmin } from "./harness.js";
import { schedule, sourceRow } from "./home-fixtures.js";

const SECRET_URL = "https://u:p@feed.example.com/a/b.json?token=s3cret";
const page = <T,>(items: T[]) => ({ items, hasMore: false });

function setup(table: Record<string, RouteHandler>) {
	const routes = mockRoutes({
		"sources/list": () => page([sourceRow()]),
		"credentials/list": () => [],
		"schedules/list": () => page([]),
		"sources/kinds": () => ({ kinds: [] }),
		...table,
	});
	const view = renderAdmin(
		<HomeProvider>
			<SourcesTab />
		</HomeProvider>,
	);
	return { ...routes, ...view };
}

/** Opens the source's menu and picks `item` (its accessible name names the row). */
async function pick(user: UserEvent, name: string, item: string) {
	await user.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
	await user.click(await screen.findByRole("menuitem", { name: `${item} ${name}` }));
}

const bodies = (calls: { route: string; body: unknown }[], route: string) =>
	calls.filter((c) => c.route === route).map((c) => c.body);

describe("SourcesTab", () => {
	it("lists name, host and path only, the credential's name, and the last fetch in words (Review Focus 3)", async () => {
		setup({
			"sources/list": () =>
				page([
					sourceRow({
						url: SECRET_URL,
						credential: "feed-token",
						lastFetch: {
							at: "2026-11-20T10:00:00.000Z",
							status: 200,
							sha256: "abc",
							bytes: 10,
							uploadId: UPLOAD_ID,
						},
						lastError: {
							at: "2026-11-21T10:00:00.000Z",
							code: "HTTP_ERROR",
							message: `HTTP 500 from ${SECRET_URL}`,
						},
					}),
					sourceRow({ id: "S2", name: "Plain", url: "https://plain.example.com/x.csv" }),
				]),
			"credentials/list": () => [{ name: "feed-token", kind: "header", header: "Authorization" }],
		});
		expect(await screen.findByText("feed.example.com/a/b.json")).toBeVisible();
		expect(screen.getByText("plain.example.com/x.csv")).toBeVisible();
		expect(screen.getAllByText("feed-token").length).toBeGreaterThan(0);
		expect(screen.getByText("No credential")).toBeVisible();
		// The newer failure, with its code in words under the time (never its message).
		const failed = screen.getByText(/^Failed /);
		expect(failed).toHaveTextContent(/^Failed (Today|Yesterday|.+) 10:00 UTC$/);
		expect(failed.nextElementSibling).toHaveTextContent(/^The address answered with an error\.$/);
		expect(screen.getByText("Never fetched")).toBeVisible();
		for (const head of ["Source", "Credential", "Last fetch"]) {
			expect(screen.getByRole("columnheader", { name: head })).toBeVisible();
		}
		// The summary line: the sources, then the credentials.
		expect(screen.getByText("2 sources").parentElement).toHaveTextContent(
			/^2 sources · 1 credential$/,
		);
		for (const secret of ["s3cret", "u:p", UPLOAD_ID, "HTTP 500 from"]) {
			expect(document.body.textContent).not.toContain(secret);
		}
	});

	it("says a source's credential is missing once it is no longer saved", async () => {
		setup({
			"sources/list": () =>
				page([
					sourceRow({ credential: "gone-token" }),
					sourceRow({ id: "S2", name: "Kept", credential: "feed-token" }),
				]),
			"credentials/list": () => [{ name: "feed-token", kind: "header", header: "Authorization" }],
		});
		expect(await screen.findByText("gone-token (missing)")).toBeVisible();
		const kept = screen.getByText("Kept").closest("tr")!;
		expect(within(kept).getByText("feed-token")).toBeVisible();
		expect(screen.queryByText("feed-token (missing)")).toBeNull();
	});

	it("offers no Try again after a 403 on the list", async () => {
		setup({ "sources/list": () => fail("FORBIDDEN", "Insufficient permissions", 403) });
		expect(await screen.findByText("Only administrators can import.")).toBeVisible();
		expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
	});

	it("says Fetched when the fetch is newer than the last failure", async () => {
		setup({
			"sources/list": () =>
				page([
					sourceRow({
						lastFetch: {
							at: "2026-11-22T10:00:00.000Z",
							status: 200,
							sha256: "abc",
							bytes: 10,
							uploadId: UPLOAD_ID,
						},
						lastError: { at: "2026-11-21T10:00:00.000Z", code: "HTTP_ERROR", message: "x" },
					}),
				]),
		});
		expect(await screen.findByText(/^Fetched /)).toBeVisible();
		expect(screen.queryByText(/^Failed /)).toBeNull();
		// The fetch's size, in the viewer's words.
		expect(screen.getByText("10 bytes")).toBeVisible();
	});

	it("says how many records the last fetch held, and the HTTP status a failed one got", async () => {
		const fetch = { status: 200, sha256: "abc", bytes: 4096, uploadId: UPLOAD_ID };
		setup({
			"sources/list": () =>
				page([
					sourceRow({
						lastFetch: { ...fetch, at: "2026-11-22T10:00:00.000Z", records: 10 },
					}),
					sourceRow({
						id: "S2",
						name: "Stock",
						lastFetch: { ...fetch, at: "2026-11-20T10:00:00.000Z" },
						lastError: {
							at: "2026-11-22T10:00:00.000Z",
							code: "HTTP_ERROR",
							message: `The server answered HTTP 503 at ${SECRET_URL}`,
							status: 503,
						},
					}),
				]),
		});
		expect(await screen.findByText("10 records · 4 kB")).toBeVisible();
		const failed = screen.getByText("Stock").closest("tr")!;
		expect(within(failed).getByText("HTTP 503 from the server")).toBeVisible();
		expect(document.body.textContent).not.toContain("s3cret");
	});

	it("lists the remote code next to the status", async () => {
		setup({
			"sources/list": () =>
				page([
					sourceRow({
						lastError: {
							at: "2026-11-22T10:00:00.000Z",
							code: "HTTP_ERROR",
							message: "The server answered HTTP 502: CONNECT_FAILED: Could not reach it",
							status: 502,
							remote: { code: "CONNECT_FAILED", message: "Could not reach it" },
						},
					}),
				]),
		});
		const row = (await screen.findByText("Feed")).closest("tr")!;
		expect(row).toHaveTextContent("HTTP 502 · CONNECT_FAILED");
		expect(within(row).getByText("Could not reach it")).toBeVisible();
	});

	it("shows the server's message in the banner after a failed Fetch now", async () => {
		const { user } = setup({
			"sources/fetch": () =>
				fail(
					"HTTP_ERROR",
					"The server answered HTTP 502: CONNECT_FAILED: Could not reach files.example.com:21",
					502,
				),
		});
		await user.click(await screen.findByRole("button", { name: "Fetch now Feed" }));
		expect(
			await screen.findByText(
				/The server answered HTTP 502: CONNECT_FAILED: Could not reach files\.example\.com:21/,
			),
		).toBeVisible();
	});

	it("adds a source with name, URL and credential", async () => {
		const { calls, user } = setup({
			"credentials/list": () => [{ name: "feed-token", kind: "header", header: "Authorization" }],
			"sources/create": () => sourceRow({ id: "S9", name: "New feed" }),
		});
		await user.click(await screen.findByRole("button", { name: "Add a source" }));
		const dialog = await screen.findByRole("dialog");
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "New feed");
		await user.type(
			within(dialog).getByRole("textbox", { name: "Address" }),
			"https://new.example.com/f.json",
		);
		await user.click(within(dialog).getByRole("combobox", { name: "Credential" }));
		await user.click(await screen.findByRole("option", { name: "feed-token" }));
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "sources/create")).toEqual([
			{ name: "New feed", url: "https://new.example.com/f.json", credential: "feed-token" },
		]);
	});

	it("says the name is taken for a CONFLICT from create", async () => {
		const { user } = setup({
			"sources/create": () => fail("CONFLICT", "name", 409),
		});
		await user.click(await screen.findByRole("button", { name: "Add a source" }));
		const dialog = await screen.findByRole("dialog");
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Feed");
		await user.type(
			within(dialog).getByRole("textbox", { name: "Address" }),
			"https://a.example/x",
		);
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(
			await within(dialog).findByText("A source with this name already exists."),
		).toBeVisible();
	});

	it("offers Also update for enabled schedules only when the URL or credential changes (Review Focus 4)", async () => {
		const schedules = [
			schedule({ id: "SC1", name: "Nightly", revision: 2 }),
			schedule({ id: "SC2", name: "Weekly", enabled: false }),
		];
		const { calls, user } = setup({
			"schedules/list": () => page(schedules),
			"sources/update": () => sourceRow(),
			"schedules/update": () => ({ schedule: schedules[0] }),
		});
		// A name-only edit offers nothing and updates no schedule.
		await pick(user, "Feed", "Edit");
		let dialog = await screen.findByRole("dialog");
		const name = within(dialog).getByRole("textbox", { name: "Name" });
		await user.clear(name);
		await user.type(name, "Renamed");
		expect(within(dialog).queryByText("Also update these schedules")).toBeNull();
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "sources/update")).toEqual([{ id: "S1", name: "Renamed" }]);
		expect(bodies(calls, "schedules/update")).toEqual([]);

		// A URL edit names the enabled schedule and updates it after the save.
		await pick(user, "Feed", "Edit");
		dialog = await screen.findByRole("dialog");
		const url = within(dialog).getByRole("textbox", { name: "Address" });
		await user.clear(url);
		await user.type(url, "https://feed.example.com/new.json");
		expect(within(dialog).getByText("These schedules read this source: Nightly.")).toBeVisible();
		expect(
			within(dialog).getByRole("checkbox", { name: "Also update these schedules" }),
		).toBeChecked();
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "sources/update")[1]).toEqual({
			id: "S1",
			url: "https://feed.example.com/new.json",
		});
		expect(bodies(calls, "schedules/update")).toEqual([{ id: "SC1", revision: 2, enabled: true }]);
		expect(await screen.findByText("Saved Feed. Schedules updated: 1.")).toBeInTheDocument();
	});

	it("leaves the schedules alone when Also update is unchecked", async () => {
		const { calls, user } = setup({
			"schedules/list": () => page([schedule()]),
			"sources/update": () => sourceRow(),
		});
		await pick(user, "Feed", "Edit");
		const dialog = await screen.findByRole("dialog");
		const url = within(dialog).getByRole("textbox", { name: "Address" });
		await user.clear(url);
		await user.type(url, "https://feed.example.com/new.json");
		await user.click(within(dialog).getByRole("checkbox", { name: "Also update these schedules" }));
		expect(
			within(dialog).getByText("They will pause at their next run until they are updated."),
		).toBeVisible();
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "schedules/update")).toEqual([]);
	});

	it("removes the credential with null and offers the update for it too", async () => {
		const { calls, user } = setup({
			"sources/list": () => page([sourceRow({ credential: "feed-token" })]),
			"credentials/list": () => [{ name: "feed-token", kind: "header", header: "Authorization" }],
			"schedules/list": () => page([schedule()]),
			"sources/update": () => sourceRow(),
			"schedules/update": () => ({ schedule: schedule() }),
		});
		await pick(user, "Feed", "Edit");
		const dialog = await screen.findByRole("dialog");
		await user.click(within(dialog).getByRole("combobox", { name: "Credential" }));
		await user.click(await screen.findByRole("option", { name: "No credential" }));
		expect(within(dialog).getByText("These schedules read this source: Nightly.")).toBeVisible();
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "sources/update")).toEqual([{ id: "S1", credential: null }]);
		expect(bodies(calls, "schedules/update")).toHaveLength(1);
	});

	it("names a schedule whose update failed and announces it", async () => {
		const { user } = setup({
			"schedules/list": () => page([schedule()]),
			"sources/update": () => sourceRow(),
			"schedules/update": () => fail("SCHEDULE_BUSY", "busy", 409),
		});
		await pick(user, "Feed", "Edit");
		const dialog = await screen.findByRole("dialog");
		const url = within(dialog).getByRole("textbox", { name: "Address" });
		await user.clear(url);
		await user.type(url, "https://feed.example.com/new.json");
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(
			await within(dialog).findByText(
				/Couldn't update Nightly: .* It will pause at its next run\./,
			),
		).toBeVisible();
		expect(
			await screen.findByText("Saved Feed. Schedules updated: 0. Not updated: Nightly."),
		).toBeInTheDocument();
		await user.click(within(dialog).getByRole("button", { name: "Close" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	it("uses the global conflict sentence for a CONFLICT from an update that kept the name", async () => {
		const { user } = setup({ "sources/update": () => fail("CONFLICT", "x", 409) });
		await pick(user, "Feed", "Edit");
		const dialog = await screen.findByRole("dialog");
		const url = within(dialog).getByRole("textbox", { name: "Address" });
		await user.clear(url);
		await user.type(url, "https://feed.example.com/new.json");
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(
			await within(dialog).findByText("Something else changed this at the same time. Try again."),
		).toBeVisible();
		expect(within(dialog).queryByText("A source with this name already exists.")).toBeNull();
	});

	it("fetches now and says whether the content changed", async () => {
		let changed = true;
		const { calls, user } = setup({
			"sources/fetch": () => ({ changed, uploadId: UPLOAD_ID, bytes: 1, sha256: "a" }),
		});
		await user.click(await screen.findByRole("button", { name: "Fetch now Feed" }));
		expect(await screen.findByText("New content fetched.")).toBeInTheDocument();
		changed = false;
		await user.click(screen.getByRole("button", { name: "Fetch now Feed" }));
		expect(await screen.findByText("No change since the last fetch.")).toBeInTheDocument();
		expect(bodies(calls, "sources/fetch")).toEqual([{ id: "S1" }, { id: "S1" }]);
		expect(document.body.textContent).not.toContain(UPLOAD_ID);
	});

	it("refuses to delete a source a schedule reads, naming the schedules", async () => {
		const { user } = setup({
			"schedules/list": () => page([schedule()]),
			"sources/delete": () => fail("SOURCE_IN_USE", "in use", 409, { scheduleIds: ["SC1"] }),
		});
		await pick(user, "Feed", "Delete");
		const dialog = await screen.findByRole("dialog");
		await user.click(within(dialog).getByRole("button", { name: "Delete" }));
		expect(
			await within(dialog).findByText("Schedules that read this source: Nightly."),
		).toBeVisible();
		expect(
			within(dialog).getByText(
				"A schedule reads this source. Delete or change the schedule first.",
			),
		).toBeVisible();
	});

	it("deletes a source", async () => {
		const { calls, user } = setup({ "sources/delete": () => ({ deleted: true }) });
		await pick(user, "Feed", "Delete");
		const dialog = await screen.findByRole("dialog");
		await user.click(within(dialog).getByRole("button", { name: "Delete" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "sources/delete")).toEqual([{ id: "S1" }]);
	});

	it("adds a credential in a dialog through a password input and never shows the value again (Review Focus 3)", async () => {
		const { calls, user } = setup({
			"credentials/set": () => ({ name: "feed-token", kind: "header", header: "Authorization" }),
		});
		await screen.findByText("Feed");
		// No form until it is asked for (Critique 9).
		expect(screen.queryByLabelText("Value")).toBeNull();
		const add = screen.getByRole("button", { name: "Add a credential" });
		await user.click(add);
		const dialog = await screen.findByRole("dialog", { name: "Add a credential" });
		const value = within(dialog).getByLabelText("Value");
		expect(value).toHaveAttribute("type", "password");
		expect(value).toHaveAttribute("autocomplete", "off");
		const save = within(dialog).getByRole("button", { name: "Save credential" });
		expect(save).toBeDisabled();
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "feed-token");
		await user.type(within(dialog).getByRole("textbox", { name: "Header" }), "Authorization");
		expect(save).toBeDisabled();
		await user.type(value, "Bearer k-123");
		await user.click(save);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "credentials/set")).toEqual([
			{ name: "feed-token", header: "Authorization", value: "Bearer k-123" },
		]);
		expect(await screen.findByText("Saved the credential feed-token.")).toBeInTheDocument();
		await waitFor(() => expect(add).toHaveFocus());
		expect(document.body.textContent).not.toContain("k-123");
		expect((document.body as HTMLElement).innerHTML).not.toContain("k-123");
	});

	it("the credentials list shows Secret for a secret", async () => {
		setup({
			"credentials/list": () => [
				{ name: "feed-token", kind: "header", header: "Authorization" },
				{ name: "sftp-key", kind: "secret" },
			],
		});
		const row = (await screen.findByText("sftp-key")).closest("li") as HTMLElement;
		expect(row).toHaveTextContent("Secret");
		expect(row).not.toHaveTextContent("header");
	});

	it("replacing a credential keeps its kind: the choice is locked", async () => {
		const { calls, user } = setup({
			"credentials/list": () => [
				{ name: "feed-token", kind: "header", header: "Authorization" },
				{ name: "sftp-key", kind: "secret" },
			],
			"credentials/set": () => ({ name: "sftp-key", kind: "secret" }),
		});
		await user.click(
			await screen.findByRole("button", { name: "Replace the credential sftp-key" }),
		);
		const dialog = await screen.findByRole("dialog");
		expect(within(dialog).getByRole("radio", { name: "Secret" })).toBeChecked();
		expect(within(dialog).getByRole("radio", { name: "Secret" })).toHaveAttribute(
			"aria-disabled",
			"true",
		);
		expect(within(dialog).getByRole("radio", { name: "Sent as a header" })).toHaveAttribute(
			"aria-disabled",
			"true",
		);
		await user.type(within(dialog).getByLabelText("Value"), "new{Enter}key");
		await user.click(within(dialog).getByRole("button", { name: "Save credential" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "credentials/set")).toEqual([
			{ name: "sftp-key", kind: "secret", value: "new\nkey" },
		]);
		await user.click(screen.getByRole("button", { name: "Replace the credential feed-token" }));
		const again = await screen.findByRole("dialog");
		expect(within(again).getByRole("radio", { name: "Sent as a header" })).toBeChecked();
		expect(within(again).getByRole("radio", { name: "Secret" })).toHaveAttribute(
			"aria-disabled",
			"true",
		);
	});

	it("the source dialog's credential picker hides secrets", async () => {
		const { user } = setup({
			"credentials/list": () => [
				{ name: "feed-token", kind: "header", header: "Authorization" },
				{ name: "sftp-key", kind: "secret" },
			],
		});
		await user.click(await screen.findByRole("button", { name: "Add a source" }));
		const dialog = await screen.findByRole("dialog");
		await user.click(within(dialog).getByRole("combobox", { name: "Credential" }));
		expect(await screen.findByRole("option", { name: "feed-token" })).toBeVisible();
		expect(screen.queryByRole("option", { name: "sftp-key" })).toBeNull();
	});

	it("saves a multi-line secret from a textarea", async () => {
		const { calls, user } = setup({
			"credentials/set": () => ({ name: "sftp-key", kind: "secret" }),
		});
		await screen.findByText("Feed");
		await user.click(screen.getByRole("button", { name: "Add a credential" }));
		const dialog = await screen.findByRole("dialog", { name: "Add a credential" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "sftp-key");
		await user.click(within(dialog).getByRole("radio", { name: "Secret" }));
		expect(within(dialog).queryByRole("textbox", { name: "Header" })).toBeNull();
		await user.type(within(dialog).getByLabelText("Value"), "line1{Enter}line2");
		await user.click(within(dialog).getByRole("button", { name: "Save credential" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "credentials/set")).toEqual([
			{ name: "sftp-key", kind: "secret", value: "line1\nline2" },
		]);
	});

	it("refuses a credential name or header outside the pattern before sending it", async () => {
		const { calls, user } = setup({});
		await user.click(await screen.findByRole("button", { name: "Add a credential" }));
		const dialog = await screen.findByRole("dialog", { name: "Add a credential" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Feed Token");
		await user.type(within(dialog).getByRole("textbox", { name: "Header" }), "Authorization");
		await user.type(within(dialog).getByLabelText("Value"), "x");
		expect(within(dialog).getByRole("button", { name: "Save credential" })).toBeDisabled();
		await user.keyboard("{Enter}");
		expect(bodies(calls, "credentials/set")).toEqual([]);
	});

	it("deletes a credential after naming the sources that use it", async () => {
		const { calls, user } = setup({
			"sources/list": () => page([sourceRow({ credential: "feed-token" })]),
			"credentials/list": () => [
				{ name: "feed-token", header: "Authorization" },
				{ name: "spare", header: "X-Key" },
			],
			"credentials/delete": () => ({ deleted: true }),
		});
		await user.click(
			await screen.findByRole("button", { name: "Delete the credential feed-token" }),
		);
		let dialog = await screen.findByRole("dialog");
		expect(
			within(dialog).getByText(
				"Sources that use it: Feed. Their fetches will fail until the credential is set again, and schedules that read them will pause.",
			),
		).toBeVisible();
		await user.click(within(dialog).getByRole("button", { name: "Delete" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "credentials/delete")).toEqual([{ name: "feed-token" }]);

		await user.click(screen.getByRole("button", { name: "Delete the credential spare" }));
		dialog = await screen.findByRole("dialog");
		expect(within(dialog).getByText("No source uses it.")).toBeVisible();
	});

	it("says the schedules could not be checked when they cannot be read, and offers Try again", async () => {
		let failing = true;
		const { calls, user } = setup({
			"schedules/list": () => (failing ? fail("VALIDATION_ERROR", "bad", 400) : page([schedule()])),
			"sources/update": () => sourceRow(),
		});
		await pick(user, "Feed", "Edit");
		const dialog = await screen.findByRole("dialog");
		// A name-only edit needs no schedules, so there is nothing to say.
		expect(within(dialog).queryByText(/Couldn't check/)).toBeNull();
		const url = within(dialog).getByRole("textbox", { name: "Address" });
		await user.clear(url);
		await user.type(url, "https://feed.example.com/new.json");
		expect(
			await within(dialog).findByText(
				"Couldn't check which schedules read this source: The request was not valid. Check your entries and try again.",
			),
		).toBeVisible();
		expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
		failing = false;
		await user.click(within(dialog).getByRole("button", { name: "Try again" }));
		expect(
			await within(dialog).findByText("These schedules read this source: Nightly."),
		).toBeVisible();
		expect(within(dialog).queryByText(/Couldn't check/)).toBeNull();
		expect(within(dialog).getByRole("button", { name: "Save" })).toBeEnabled();
		expect(bodies(calls, "sources/update")).toEqual([]);
	});

	it("names the saved source, trimmed, when schedules failed to update", async () => {
		const { user } = setup({
			"schedules/list": () => page([schedule()]),
			"sources/update": () => sourceRow({ name: "Feed" }),
			"schedules/update": () => fail("SCHEDULE_BUSY", "busy", 409),
		});
		await pick(user, "Feed", "Edit");
		const dialog = await screen.findByRole("dialog");
		const name = within(dialog).getByRole("textbox", { name: "Name" });
		await user.clear(name);
		await user.type(name, "  Feed  ");
		const url = within(dialog).getByRole("textbox", { name: "Address" });
		await user.clear(url);
		await user.type(url, "https://feed.example.com/new.json");
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(
			await within(dialog).findByText("Saved Feed, but some schedules could not be updated."),
		).toBeVisible();
	});

	it("replaces a credential in a dialog with its name and header filled in and the value focused", async () => {
		const { calls, user } = setup({
			"credentials/list": () => [{ name: "feed-token", kind: "header", header: "Authorization" }],
			"credentials/set": () => ({ name: "feed-token", kind: "header", header: "Authorization" }),
		});
		const replace = await screen.findByRole("button", {
			name: "Replace the credential feed-token",
		});
		await user.click(replace);
		const dialog = await screen.findByRole("dialog", {
			name: "Replace the credential feed-token",
		});
		await waitFor(() => expect(within(dialog).getByLabelText("Value")).toHaveFocus());
		expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveValue("feed-token");
		expect(within(dialog).getByRole("textbox", { name: "Header" })).toHaveValue("Authorization");
		await user.keyboard("new-secret{Enter}");
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "credentials/set")).toEqual([
			{ name: "feed-token", header: "Authorization", value: "new-secret" },
		]);
		// Closed, focus is back on the button that opened it.
		await waitFor(() => expect(replace).toHaveFocus());
	});

	it("closes the credential dialog with Cancel, sending nothing, and opens it empty again", async () => {
		const { calls, user } = setup({});
		const add = await screen.findByRole("button", { name: "Add a credential" });
		await user.click(add);
		let dialog = await screen.findByRole("dialog", { name: "Add a credential" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "draft");
		await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		await waitFor(() => expect(add).toHaveFocus());
		await user.click(add);
		dialog = await screen.findByRole("dialog", { name: "Add a credential" });
		expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveValue("");
		expect(bodies(calls, "credentials/set")).toEqual([]);
	});

	it("keeps the credential dialog open with the refusal in words, and clears the value", async () => {
		const { user } = setup({
			"credentials/set": () => fail("VALIDATION_ERROR", "bad", 400),
		});
		await user.click(await screen.findByRole("button", { name: "Add a credential" }));
		const dialog = await screen.findByRole("dialog", { name: "Add a credential" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "feed-token");
		await user.type(within(dialog).getByRole("textbox", { name: "Header" }), "Authorization");
		await user.type(within(dialog).getByLabelText("Value"), "Bearer k-123");
		await user.click(within(dialog).getByRole("button", { name: "Save credential" }));
		expect(
			await within(dialog).findByText(
				"The request was not valid. Check your entries and try again.",
			),
		).toBeVisible();
		expect(within(dialog).getByLabelText("Value")).toHaveValue("");
		expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveValue("feed-token");
		expect(document.body.innerHTML).not.toContain("k-123");
	});

	it("names a source and a credential with one name apart", async () => {
		const { user } = setup({
			"sources/list": () => page([sourceRow({ name: "shared" })]),
			"credentials/list": () => [{ name: "shared", header: "X-Key" }],
		});
		expect(await screen.findByRole("button", { name: "Actions for shared" })).toBeVisible();
		expect(screen.getByRole("button", { name: "Delete the credential shared" })).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Actions for shared" }));
		expect(await screen.findByRole("menuitem", { name: "Delete shared" })).toBeVisible();
	});

	it("keeps row actions short, names the row in each accessible name, and scrolls the table (Task 16)", async () => {
		const name = "127.0.0.1:4602/products.json";
		const { user } = setup({
			"sources/list": () => page([sourceRow({ name })]),
			"credentials/list": () => [{ name: "feed-token", kind: "header", header: "Authorization" }],
		});
		const cases: [string, string][] = [
			[`Fetch now ${name}`, "Fetch now"],
			["Replace the credential feed-token", "Replace"],
			["Delete the credential feed-token", "Delete"],
		];
		for (const [accessible, visible] of cases) {
			expect(await screen.findByRole("button", { name: accessible })).toHaveTextContent(
				new RegExp(`^${visible}$`),
			);
		}
		// Edit and Delete sit in the row's menu, Delete last in the danger colour.
		await user.click(screen.getByRole("button", { name: `Actions for ${name}` }));
		const items = await screen.findAllByRole("menuitem");
		expect(items.map((i) => [i.getAttribute("aria-label"), i.textContent])).toEqual([
			[`Edit ${name}`, "Edit"],
			[`Delete ${name}`, "Delete"],
		]);
		expect(items[1]).toHaveClass("text-kumo-danger");
		// A long name widens the table, never the page: it scrolls in its own box.
		const table = screen.getAllByRole("table")[0] as HTMLElement;
		expect(table.parentElement).toHaveClass("overflow-x-auto");
	});

	it("stacks the source rows when the tab is narrow", async () => {
		// The width is measured on the tab (ResizeObserver), not the viewport.
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
			width: 460,
		} as DOMRect);
		setup({});
		const row = (await screen.findByText("Feed")).closest("li") as HTMLElement;
		expect(row).not.toBeNull();
		expect(screen.queryByRole("table")).toBeNull();
		expect(within(row).getByRole("button", { name: "Fetch now Feed" })).toBeVisible();
		expect(within(row).getByRole("button", { name: "Actions for Feed" })).toBeVisible();
	});

	it("lists credentials by name, header and use, with the value masked", async () => {
		setup({
			"sources/list": () => page([sourceRow({ credential: "feed-token" })]),
			"credentials/list": () => [
				{ name: "feed-token", header: "Authorization" },
				{ name: "spare", header: "X-Key" },
			],
		});
		const heading = await screen.findByRole("heading", { level: 2, name: "Credentials" });
		expect(heading).toBeVisible();
		expect(
			screen.getByText("Write-only. Values are stored on the site and never shown again."),
		).toBeVisible();
		const used = screen.getByText("Sent in the Authorization header · used by 1 source");
		expect(used).toBeVisible();
		expect(screen.getByText("Sent in the X-Key header · not used yet")).toBeVisible();
		expect(screen.getAllByText("Value hidden")).toHaveLength(2);
		expect(screen.getByRole("heading", { level: 2, name: "Saved sources" })).toBeVisible();
	});

	it("shows both empty states", async () => {
		setup({ "sources/list": () => page([]) });
		expect(await screen.findByText("No sources yet")).toBeVisible();
		expect(await screen.findByText("No credentials yet")).toBeVisible();
		expect(screen.getByText("0 sources")).toBeVisible();
	});

	it("shows a failed list with Try again", async () => {
		let failing = true;
		const { user } = setup({
			"sources/list": () => (failing ? fail("VALIDATION_ERROR", "bad", 400) : page([sourceRow()])),
		});
		expect(await screen.findByText("Sources could not be loaded.")).toBeVisible();
		expect(
			screen.getByText(
				"The request was not valid. Check your entries and try again. Your imports are not affected.",
			),
		).toBeVisible();
		failing = false;
		await user.click(screen.getByRole("button", { name: "Try again" }));
		expect(await screen.findByText("Feed")).toBeVisible();
	});
});

const NOTICE = "Plain FTP sends the password and the file in clear text.";

const FILE_FIELDS: ProviderForm["fields"] = [
	{ name: "host", label: "Host", type: "text", required: true },
	{ name: "port", label: "Port", type: "number", default: 21 },
	{ name: "user", label: "User", type: "text", required: true },
	{ name: "password", label: "Password", type: "secret", required: true },
	{ name: "path", label: "Path", type: "text", required: true },
	{ name: "passive", label: "Passive mode", type: "boolean", default: true },
];

const SFTP_FORM: ProviderForm = {
	label: "SFTP",
	fields: [
		{ name: "host", label: "Host", type: "text", required: true },
		{ name: "port", label: "Port", type: "number", default: 22 },
		{ name: "user", label: "User", type: "text", required: true },
		{ name: "password", label: "Password", type: "secret" },
		{ name: "privateKey", label: "Private key", type: "secret-textarea" },
		{ name: "passphrase", label: "Passphrase", type: "secret" },
		{ name: "path", label: "Path", type: "text", required: true },
		{
			name: "hostKey",
			label: "Host key",
			type: "text",
			readOnly: true,
			help: "Stored on the first connection.",
		},
	],
};

/** What `sources/kinds` answers on a site with Pro, sorted by kind, plus a kind with no form. */
const KINDS = {
	kinds: [
		{ kind: "bare", label: "bare", form: null },
		{ kind: "ftp", label: "FTP", form: { label: "FTP", notice: NOTICE, fields: FILE_FIELDS } },
		{ kind: "ftps", label: "FTPS", form: { label: "FTPS", fields: FILE_FIELDS } },
		{ kind: "sftp", label: "SFTP", form: SFTP_FORM },
		{
			kind: "sqlserver",
			label: "SQL Server",
			form: {
				label: "SQL Server",
				fields: [
					{ name: "host", label: "Host", type: "text", required: true },
					{ name: "query", label: "Query", type: "textarea", required: true },
				],
			},
		},
	],
};

const HOST_KEY = "SHA256:ht+qb8ckV14AvQbgJldN09NwZ23vdwTiRnXHtaFRcEY";

/** A saved SFTP source with a pinned host key and a private key. */
function sftpRow(over: Partial<SourceRow> = {}): SourceRow {
	const { url: _url, ...base } = sourceRow();
	return {
		...base,
		id: "S2",
		name: "Nightly stock",
		kind: "sftp",
		config: {
			host: "sftp.example.com",
			port: 22,
			user: "feeds",
			path: "outgoing/stock_*.jsonl",
			hostKey: HOST_KEY,
			credentials: { privateKey: "nightly-stock-privatekey" },
		},
		pinnedKeys: ["hostKey"],
		...over,
	};
}

const SECRETS = [{ name: "nightly-stock-privatekey", kind: "secret" }];

/** Sets up a Pro site and opens the edit dialog of the SFTP source `row`. */
async function editSftp(row: SourceRow, table: Record<string, RouteHandler> = {}) {
	const view = setup({
		"sources/list": () => page([row]),
		"sources/kinds": () => KINDS,
		"credentials/list": () => SECRETS,
		"sources/update": (body) => ({ ...row, ...(body as object) }),
		...table,
	});
	const label = await screen.findByText("SFTP · sftp.example.com");
	expect(label).toBeVisible();
	await pick(view.user, row.name, "Edit");
	const dialog = await screen.findByRole("dialog", { name: `Edit ${row.name}` });
	return { ...view, dialog };
}

/** Opens Add a source on a Pro site and picks the kind labelled `kind`. */
async function addOfKind(user: UserEvent, kind: string) {
	await user.click(await screen.findByRole("button", { name: "Add a source" }));
	const dialog = await screen.findByRole("dialog", { name: "Add a source" });
	await user.click(within(dialog).getByRole("combobox", { name: "Kind" }));
	await user.click(await screen.findByRole("option", { name: kind }));
	return dialog;
}

describe("provider sources", () => {
	it("shows a provider source's kind and host instead of an empty address", async () => {
		setup({
			"sources/list": () => page([sourceRow(), sftpRow()]),
			"sources/kinds": () => KINDS,
			"credentials/list": () => SECRETS,
		});
		const row = (await screen.findByText("Nightly stock")).closest("tr")!;
		await waitFor(() => expect(row).toHaveTextContent("SFTP · sftp.example.com"));
		// The secrets it names are its credentials.
		expect(within(row).getByText("nightly-stock-privatekey")).toBeVisible();
		expect(within(row).queryByText("No credential")).toBeNull();
		// The URL source still shows its address.
		expect(screen.getByText("feed.example.com/a/b.json")).toBeVisible();
		expect(screen.getByText("2 sources").parentElement).toHaveTextContent(
			/^2 sources · 1 credential$/,
		);
		expect(
			screen.getByText("Secret, for connectors such as SFTP · used by 1 source"),
		).toBeVisible();
	});

	it("shows the raw kind when no provider has it, and no host when the config has none", async () => {
		const { config: _config, ...bare } = sftpRow({ kind: "gone" });
		setup({
			"sources/list": () => page([bare]),
			"sources/kinds": () => KINDS,
			"credentials/list": () => SECRETS,
		});
		const row = (await screen.findByText("Nightly stock")).closest("tr")!;
		await waitFor(() => expect(within(row).getByText("gone")).toBeVisible());
		expect(row).not.toHaveTextContent("·");
	});

	it("hides Edit for a kind with no provider or no form", async () => {
		const { user } = setup({
			"sources/list": () =>
				page([
					sftpRow(),
					sftpRow({ id: "S3", name: "No form", kind: "bare" }),
					sftpRow({ id: "S4", name: "No provider", kind: "gone" }),
				]),
			"sources/kinds": () => KINDS,
			"credentials/list": () => SECRETS,
		});
		// Once the kinds are read: the SFTP source can be edited.
		expect(await screen.findByText("SFTP · sftp.example.com")).toBeVisible();
		await pick(user, "Nightly stock", "Edit");
		expect(await screen.findByRole("dialog", { name: "Edit Nightly stock" })).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Cancel" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		for (const name of ["No form", "No provider"]) {
			await user.click(screen.getByRole("button", { name: `Actions for ${name}` }));
			expect(await screen.findByRole("menuitem", { name: `Delete ${name}` })).toBeVisible();
			expect(screen.queryByRole("menuitem", { name: /Edit/ })).toBeNull();
			await user.keyboard("{Escape}");
			await waitFor(() => expect(screen.queryByRole("menuitem")).toBeNull());
		}
	});

	it("offers each registered kind in Add a source", async () => {
		const { user } = setup({ "sources/kinds": () => KINDS });
		await user.click(await screen.findByRole("button", { name: "Add a source" }));
		const dialog = await screen.findByRole("dialog", { name: "Add a source" });
		const kind = await within(dialog).findByRole("combobox", { name: "Kind" });
		expect(kind).toHaveTextContent("URL");
		await user.click(kind);
		await screen.findByRole("option", { name: "SFTP" });
		expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
			"URL",
			"FTP",
			"FTPS",
			"SFTP",
			"SQL Server",
		]);
	});

	it("offers no kind on a site without providers", async () => {
		const { calls, user } = setup({});
		await user.click(await screen.findByRole("button", { name: "Add a source" }));
		const dialog = await screen.findByRole("dialog", { name: "Add a source" });
		await waitFor(() => expect(bodies(calls, "sources/kinds")).toHaveLength(1));
		expect(within(dialog).getByRole("textbox", { name: "Address" })).toBeVisible();
		expect(within(dialog).queryByRole("combobox", { name: "Kind" })).toBeNull();
	});

	it("renders the form and its notice", async () => {
		const { user } = setup({ "sources/kinds": () => KINDS });
		const dialog = await addOfKind(user, "FTP");
		expect(screen.getByText(NOTICE)).toBeVisible();
		expect(within(dialog).getByRole("textbox", { name: "Host" })).toBeVisible();
		expect(within(dialog).getByRole("spinbutton", { name: "Port" })).toHaveValue(21);
		expect(within(dialog).getByLabelText("Password")).toHaveAttribute("type", "password");
		expect(within(dialog).getByRole("checkbox", { name: "Passive mode" })).toBeChecked();
		expect(within(dialog).queryByRole("textbox", { name: "Address" })).toBeNull();
		// A form without a notice shows none.
		await user.click(within(dialog).getByRole("combobox", { name: "Kind" }));
		await user.click(await screen.findByRole("option", { name: "SFTP" }));
		expect(screen.queryByText(NOTICE)).toBeNull();
		expect(within(dialog).getByRole("textbox", { name: "Private key" })).toBeVisible();
		expect(within(dialog).getByText("Stored on the first connection.")).toBeVisible();
		expect(within(dialog).queryByRole("button", { name: /Forget/ })).toBeNull();
	});

	it("renders a form's label, notice and help as plain text", async () => {
		const markup = '<img src="x" onerror="alert(1)">';
		const { user } = setup({
			"sources/kinds": () => ({
				kinds: [
					{
						kind: "odd",
						label: `Odd ${markup}`,
						form: {
							label: `Odd ${markup}`,
							notice: `Notice ${markup}`,
							fields: [
								{ name: "host", label: `Host ${markup}`, type: "text", help: `Help ${markup}` },
							],
						},
					},
				],
			}),
		});
		const dialog = await addOfKind(user, `Odd ${markup}`);
		expect(screen.getByText(`Notice ${markup}`)).toBeVisible();
		expect(within(dialog).getByText(`Help ${markup}`)).toBeVisible();
		expect(within(dialog).getByRole("textbox", { name: `Host ${markup}` })).toBeVisible();
		expect(document.querySelector("img")).toBeNull();
	});

	it("saves secrets as secret credentials and names them in config.credentials", async () => {
		const { calls, user } = setup({
			"sources/kinds": () => KINDS,
			"credentials/list": () => [{ name: "feed-token", kind: "header", header: "Authorization" }],
			"credentials/set": (body) => ({ name: (body as { name: string }).name, kind: "secret" }),
			"sources/create": () => sftpRow(),
		});
		const dialog = await addOfKind(user, "SFTP");
		const save = within(dialog).getByRole("button", { name: "Save" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Nightly stock");
		await user.type(within(dialog).getByRole("textbox", { name: "Host" }), "sftp.example.com");
		await user.type(within(dialog).getByRole("textbox", { name: "User" }), "feeds");
		// Every required field is needed first.
		expect(save).toBeDisabled();
		await user.type(within(dialog).getByRole("textbox", { name: "Path" }), "outgoing/*.jsonl");
		await user.type(
			within(dialog).getByRole("textbox", { name: "Private key" }),
			"-----BEGIN KEY-----{Enter}k3y-body",
		);
		await user.click(save);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "credentials/set")).toEqual([
			{ name: "nightly-stock-privatekey", kind: "secret", value: "-----BEGIN KEY-----\nk3y-body" },
		]);
		expect(bodies(calls, "sources/create")).toEqual([
			{
				name: "Nightly stock",
				kind: "sftp",
				config: {
					host: "sftp.example.com",
					port: 22,
					user: "feeds",
					path: "outgoing/*.jsonl",
					credentials: { privateKey: "nightly-stock-privatekey" },
				},
			},
		]);
		// The credential is saved before the source that names it.
		const order = calls.map((c) => c.route);
		expect(order.indexOf("credentials/set")).toBeLessThan(order.indexOf("sources/create"));
		expect(await screen.findByText("Saved Nightly stock.")).toBeInTheDocument();
		expect(document.body.innerHTML).not.toContain("k3y-body");
	});

	it("names a credential apart from the ones the site already has", async () => {
		const { calls, user } = setup({
			"sources/kinds": () => KINDS,
			"credentials/list": () => SECRETS,
			"credentials/set": (body) => ({ name: (body as { name: string }).name, kind: "secret" }),
			"sources/create": () => sftpRow(),
		});
		const dialog = await addOfKind(user, "FTP");
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Nightly stock");
		await user.type(within(dialog).getByRole("textbox", { name: "Host" }), "files.example.com");
		await user.type(within(dialog).getByRole("textbox", { name: "User" }), "feeds");
		await user.type(within(dialog).getByRole("textbox", { name: "Path" }), "/x.csv");
		await user.type(within(dialog).getByLabelText("Password"), "pw");
		await user.click(within(dialog).getByRole("checkbox", { name: "Passive mode" }));
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "credentials/set")).toEqual([
			{ name: "nightly-stock-password", kind: "secret", value: "pw" },
		]);
		expect(bodies(calls, "sources/create")).toEqual([
			{
				name: "Nightly stock",
				kind: "ftp",
				config: {
					host: "files.example.com",
					port: 21,
					user: "feeds",
					path: "/x.csv",
					passive: false,
					credentials: { password: "nightly-stock-password" },
				},
			},
		]);
	});

	it("deletes the credentials it saved when the source is refused", async () => {
		const { calls, user } = setup({
			"sources/kinds": () => KINDS,
			"credentials/set": (body) => ({ name: (body as { name: string }).name, kind: "secret" }),
			"credentials/delete": () => ({ deleted: true }),
			"sources/create": () => fail("CONFLICT", "name", 409),
		});
		const dialog = await addOfKind(user, "FTP");
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Feed");
		await user.type(within(dialog).getByRole("textbox", { name: "Host" }), "files.example.com");
		await user.type(within(dialog).getByRole("textbox", { name: "User" }), "feeds");
		await user.type(within(dialog).getByRole("textbox", { name: "Path" }), "/x.csv");
		await user.type(within(dialog).getByLabelText("Password"), "pw");
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(
			await within(dialog).findByText("A source with this name already exists."),
		).toBeVisible();
		await waitFor(() =>
			expect(bodies(calls, "credentials/delete")).toEqual([{ name: "feed-password" }]),
		);
	});

	it("keeps a stored secret when its field is left blank on edit", async () => {
		const { calls, user, dialog } = await editSftp(sftpRow());
		expect(within(dialog).queryByRole("combobox", { name: "Kind" })).toBeNull();
		expect(within(dialog).getByRole("textbox", { name: "Host" })).toHaveValue("sftp.example.com");
		expect(within(dialog).getByRole("textbox", { name: "Private key" })).toHaveValue("");
		expect(within(dialog).getAllByText("Stored. Leave blank to keep it.")).toHaveLength(1);
		const path = within(dialog).getByRole("textbox", { name: "Path" });
		await user.clear(path);
		await user.type(path, "outgoing/new_*.jsonl");
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "credentials/set")).toEqual([]);
		expect(bodies(calls, "sources/update")).toEqual([
			{
				id: "S2",
				config: {
					host: "sftp.example.com",
					port: 22,
					user: "feeds",
					path: "outgoing/new_*.jsonl",
					hostKey: HOST_KEY,
					credentials: { privateKey: "nightly-stock-privatekey" },
				},
			},
		]);
	});

	it("sends no config when only the name changes", async () => {
		const { calls, user, dialog } = await editSftp(sftpRow());
		const name = within(dialog).getByRole("textbox", { name: "Name" });
		await user.clear(name);
		await user.type(name, "Stock");
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "sources/update")).toEqual([{ id: "S2", name: "Stock" }]);
	});

	it("replaces a stored secret in place, and sends no update when nothing else changed", async () => {
		const { calls, user, dialog } = await editSftp(sftpRow(), {
			"credentials/set": () => SECRETS[0],
		});
		const save = within(dialog).getByRole("button", { name: "Save" });
		expect(save).toBeDisabled();
		await user.type(within(dialog).getByRole("textbox", { name: "Private key" }), "new-key");
		await user.click(save);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "credentials/set")).toEqual([
			{ name: "nightly-stock-privatekey", kind: "secret", value: "new-key" },
		]);
		expect(bodies(calls, "sources/update")).toEqual([]);
	});

	it("saves a new secret under a new name when another source names the stored one", async () => {
		const other = sftpRow({ id: "S5", name: "Other" });
		const { calls, user } = setup({
			"sources/list": () => page([sftpRow(), other]),
			"sources/kinds": () => KINDS,
			"credentials/list": () => SECRETS,
			"credentials/set": (body) => ({ name: (body as { name: string }).name, kind: "secret" }),
			"sources/update": () => sftpRow(),
		});
		await screen.findAllByText("SFTP · sftp.example.com");
		await pick(user, "Nightly stock", "Edit");
		const dialog = await screen.findByRole("dialog");
		await user.type(within(dialog).getByRole("textbox", { name: "Private key" }), "new-key");
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "credentials/set")).toEqual([
			{ name: "nightly-stock-privatekey-2", kind: "secret", value: "new-key" },
		]);
		expect(bodies(calls, "sources/update")).toEqual([
			{
				id: "S2",
				config: expect.objectContaining({
					credentials: { privateKey: "nightly-stock-privatekey-2" },
				}),
			},
		]);
	});

	it("removes a stored secret, to switch from a password to a private key", async () => {
		const row = sftpRow({
			config: { ...sftpRow().config, credentials: { password: "nightly-stock-password" } },
		});
		const { calls, user, dialog } = await editSftp(row, {
			"credentials/list": () => [{ name: "nightly-stock-password", kind: "secret" }],
			"credentials/set": (body) => ({ name: (body as { name: string }).name, kind: "secret" }),
		});
		await user.click(within(dialog).getByRole("button", { name: "Remove the stored Password" }));
		expect(within(dialog).getByText("Removed when you save.")).toBeVisible();
		await user.type(within(dialog).getByRole("textbox", { name: "Private key" }), "key");
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "credentials/set")).toEqual([
			{ name: "nightly-stock-privatekey", kind: "secret", value: "key" },
		]);
		expect(bodies(calls, "sources/update")).toEqual([
			{
				id: "S2",
				config: expect.objectContaining({
					credentials: { privateKey: "nightly-stock-privatekey" },
				}),
			},
		]);
	});

	it("Forget host key clears hostKey", async () => {
		const { calls, user, dialog } = await editSftp(sftpRow(), {
			"schedules/list": () => page([schedule({ sourceId: "S2" })]),
		});
		expect(within(dialog).getByText(HOST_KEY)).toBeVisible();
		await user.click(within(dialog).getByRole("button", { name: "Forget Host key" }));
		expect(within(dialog).queryByText(HOST_KEY)).toBeNull();
		expect(within(dialog).getByText("Cleared when you save.")).toBeVisible();
		// A pinned key is not part of a schedule's pin: no schedule to update.
		expect(within(dialog).queryByText("Also update these schedules")).toBeNull();
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "sources/update")).toEqual([
			{
				id: "S2",
				config: {
					host: "sftp.example.com",
					port: 22,
					user: "feeds",
					path: "outgoing/stock_*.jsonl",
					credentials: { privateKey: "nightly-stock-privatekey" },
				},
			},
		]);
		expect(bodies(calls, "schedules/update")).toEqual([]);
	});

	it("keeps the host key after Keep", async () => {
		const { user, dialog } = await editSftp(sftpRow());
		await user.click(within(dialog).getByRole("button", { name: "Forget Host key" }));
		await user.click(within(dialog).getByRole("button", { name: "Keep Host key" }));
		expect(within(dialog).getByText(HOST_KEY)).toBeVisible();
		expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
	});

	for (const [label, value] of [
		["Host", "sftp2.example.com"],
		["Port", "2222"],
	] as const) {
		it(`drops the host key when the ${label.toLowerCase()} changes`, async () => {
			const { calls, user, dialog } = await editSftp(sftpRow());
			const input = within(dialog).getByLabelText(label);
			await user.clear(input);
			await user.type(input, value);
			await user.click(within(dialog).getByRole("button", { name: "Save" }));
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			const [body] = bodies(calls, "sources/update") as { config: Record<string, unknown> }[];
			expect(body?.config).not.toHaveProperty("hostKey");
			expect(body?.config).toMatchObject({ host: expect.any(String), port: expect.any(Number) });
		});
	}

	it("offers Also update when a provider source's config changes", async () => {
		const { calls, user, dialog } = await editSftp(sftpRow(), {
			"schedules/list": () => page([schedule({ sourceId: "S2", revision: 4 })]),
			"schedules/update": () => ({ schedule: schedule() }),
		});
		const path = within(dialog).getByRole("textbox", { name: "Path" });
		await user.clear(path);
		await user.type(path, "outgoing/other.jsonl");
		expect(within(dialog).getByText("These schedules read this source: Nightly.")).toBeVisible();
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "schedules/update")).toEqual([{ id: "SC1", revision: 4, enabled: true }]);
	});

	it("sees no change in a source whose stored list is empty, so a rename prompts no schedule (dialog-lists review I1)", async () => {
		const row = sftpRow({
			id: "S3",
			name: "Blog",
			kind: "wordpress",
			config: { mode: "rest", site: "https://blog.example", statuses: ["publish"], meta: [] },
			pinnedKeys: [],
		});
		const { calls, user } = setup({
			"sources/list": () => page([row]),
			"sources/kinds": () => ({
				kinds: [
					{
						kind: "wordpress",
						label: "WordPress",
						form: {
							label: "WordPress",
							fields: [
								{ name: "site", label: "Site", type: "text" },
								{ name: "statuses", label: "Statuses", type: "text" },
								{ name: "meta", label: "Meta keys", type: "text" },
							],
						},
					},
				],
			}),
			"schedules/list": () => page([schedule({ sourceId: "S3", revision: 4 })]),
			"schedules/update": () => ({ schedule: schedule() }),
			"sources/update": (body) => ({ ...row, ...(body as object) }),
		});
		await pick(user, "Blog", "Edit");
		const dialog = await screen.findByRole("dialog", { name: "Edit Blog" });
		expect(within(dialog).getByRole("textbox", { name: "Meta keys" })).toHaveValue("");
		// Opened and untouched: nothing to save.
		expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
		const name = within(dialog).getByRole("textbox", { name: "Name" });
		await user.clear(name);
		await user.type(name, "Blog renamed");
		expect(within(dialog).queryByText(/These schedules read this source/)).toBeNull();
		expect(within(dialog).queryByText("Also update these schedules")).toBeNull();
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "sources/update")).toEqual([{ id: "S3", name: "Blog renamed" }]);
		expect(bodies(calls, "schedules/update")).toEqual([]);
	});

	it("introduces the dialog in words that fit every kind", async () => {
		const { user } = setup({ "sources/kinds": () => KINDS });
		const dialog = await addOfKind(user, "SQL Server");
		expect(
			within(dialog).getByText("A source is where the site fetches its data from."),
		).toBeVisible();
		expect(within(dialog).queryByText(/address/)).toBeNull();
	});

	it("shows a field's default on edit when the stored config lacks it, and leaves it unset", async () => {
		const { port: _port, ...config } = sftpRow().config as Record<string, unknown>;
		const ftp = sftpRow({
			kind: "ftp",
			config: { ...config, credentials: { password: "nightly-stock-privatekey" } },
		});
		const { calls, user } = setup({
			"sources/list": () => page([ftp]),
			"sources/kinds": () => KINDS,
			"credentials/list": () => SECRETS,
			"sources/update": (body) => ({ ...ftp, ...(body as object) }),
		});
		expect(await screen.findByText("FTP · sftp.example.com")).toBeVisible();
		await pick(user, "Nightly stock", "Edit");
		const dialog = await screen.findByRole("dialog", { name: "Edit Nightly stock" });
		expect(within(dialog).getByRole("spinbutton", { name: "Port" })).toHaveValue(21);
		expect(within(dialog).getByRole("checkbox", { name: "Passive mode" })).toBeChecked();
		const path = within(dialog).getByRole("textbox", { name: "Path" });
		await user.clear(path);
		await user.type(path, "outgoing/other.jsonl");
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		const sent = bodies(calls, "sources/update")[0] as { config: Record<string, unknown> };
		expect(sent.config.path).toBe("outgoing/other.jsonl");
		expect(sent.config).not.toHaveProperty("port");
		expect(sent.config).not.toHaveProperty("passive");
	});

	it.each(["22.5", "1e3"])("refuses the port %s, which isn't a whole number", async (port) => {
		const { user } = setup({ "sources/kinds": () => KINDS });
		const dialog = await addOfKind(user, "SFTP");
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Nightly stock");
		await user.type(within(dialog).getByRole("textbox", { name: "Host" }), "sftp.example.com");
		await user.type(within(dialog).getByRole("textbox", { name: "User" }), "feeds");
		await user.type(within(dialog).getByRole("textbox", { name: "Path" }), "outgoing/*.jsonl");
		const save = within(dialog).getByRole("button", { name: "Save" });
		expect(save).toBeEnabled();
		const field = within(dialog).getByRole("spinbutton", { name: "Port" });
		await user.clear(field);
		// A number input's value is what the browser parsed; set the typed text as it would be.
		fireEvent.change(field, { target: { value: port } });
		expect(save).toBeDisabled();
		expect(within(dialog).getByText("Enter a whole number.")).toBeVisible();
		fireEvent.change(field, { target: { value: "2222" } });
		expect(save).toBeEnabled();
		expect(within(dialog).queryByText("Enter a whole number.")).toBeNull();
	});

	it("says so when the source kinds can't be read, and offers Try again", async () => {
		let failing = true;
		const { user } = setup({
			"sources/list": () => page([sftpRow()]),
			"sources/kinds": () => (failing ? fail("INTERNAL", "boom", 400) : KINDS),
			"credentials/list": () => SECRETS,
		});
		expect(
			await screen.findByText(
				"Source kinds could not be loaded, so connector sources can't be edited.",
			),
		).toBeVisible();
		failing = false;
		await user.click(screen.getByRole("button", { name: "Try again" }));
		expect(await screen.findByText("SFTP · sftp.example.com")).toBeVisible();
		expect(
			screen.queryByText("Source kinds could not be loaded, so connector sources can't be edited."),
		).toBeNull();
		await pick(user, "Nightly stock", "Edit");
		expect(await screen.findByRole("dialog", { name: "Edit Nightly stock" })).toBeVisible();
	});

	it("keeps quiet when a background read of the kinds fails over kinds it already has", async () => {
		let failing = false;
		const { user, queryClient } = setup({
			"sources/list": () => page([sftpRow()]),
			// Not a 5xx, which the query itself retries once after a delay.
			"sources/kinds": () => (failing ? fail("VALIDATION_ERROR", "boom", 400) : KINDS),
			"credentials/list": () => SECRETS,
		});
		expect(await screen.findByText("SFTP · sftp.example.com")).toBeVisible();
		failing = true;
		await act(() => queryClient.refetchQueries({ queryKey: queryKeys.sourceKinds }));
		await waitFor(() =>
			expect(queryClient.getQueryState(queryKeys.sourceKinds)?.status).toBe("error"),
		);
		expect(
			screen.queryByText("Source kinds could not be loaded, so connector sources can't be edited."),
		).toBeNull();
		await pick(user, "Nightly stock", "Edit");
		expect(await screen.findByRole("dialog", { name: "Edit Nightly stock" })).toBeVisible();
	});
});

describe("credentialNameFor", () => {
	it("credentialNameFor avoids taken names", () => {
		expect(
			credentialNameFor("Nightly stock!", "privateKey", new Set(["nightly-stock-privatekey"])),
		).toBe("nightly-stock-privatekey-2");
		expect(
			credentialNameFor(
				"Nightly stock!",
				"privateKey",
				new Set(["nightly-stock-privatekey", "nightly-stock-privatekey-2"]),
			),
		).toBe("nightly-stock-privatekey-3");
		expect(credentialNameFor("Nightly stock!", "privateKey", new Set())).toBe(
			"nightly-stock-privatekey",
		);
	});

	it("slugs accents, symbols and an empty name", () => {
		expect(credentialNameFor("  Stock für Café — 2026 ", "password", new Set())).toBe(
			"stock-fur-cafe-2026-password",
		);
		expect(credentialNameFor("!!!", "passphrase", new Set())).toBe("source-passphrase");
	});

	it("always stays within the credential name pattern, for a long name and many taken", () => {
		const long = `${"Very long source name ".repeat(6)}x`;
		for (const secret of ["privateKey", "passphrase", "password"]) {
			const first = credentialNameFor(long, secret, new Set());
			expect(first).toMatch(CREDENTIAL_NAME);
			expect(first.startsWith("very-long-source-name-very-long-source-n")).toBe(true);
			expect(first.endsWith(`-${secret.toLowerCase()}`)).toBe(true);
			const taken = new Set([first]);
			for (let i = 2; i <= 120; i++) {
				const next = credentialNameFor(long, secret, taken);
				expect(next).toMatch(CREDENTIAL_NAME);
				expect(next.endsWith(`-${i}`)).toBe(true);
				expect(taken.has(next)).toBe(false);
				taken.add(next);
			}
		}
		// A secret name of any length still fits.
		expect(credentialNameFor(long, "a".repeat(80), new Set())).toMatch(CREDENTIAL_NAME);
		expect(
			credentialNameFor(
				long,
				"a".repeat(80),
				new Set([credentialNameFor(long, "a".repeat(80), new Set())]),
			),
		).toMatch(CREDENTIAL_NAME);
	});
});

describe("sizeLabel", () => {
	it("says bytes for any count but one, and larger units in short form", () => {
		expect(sizeLabel(1, "en")).toBe("1 byte");
		expect(sizeLabel(0, "en")).toBe("0 bytes");
		expect(sizeLabel(606, "en")).toBe("606 bytes");
		expect(sizeLabel(1023, "en")).toBe("1,023 bytes");
		expect(sizeLabel(1024, "en")).toBe("1 kB");
		expect(sizeLabel(2_500_000, "en")).toBe("2.4 MB");
		expect(sizeLabel(606, "de")).toBe("606 Byte");
		expect(sizeLabel(606, "")).toBe("606 bytes");
	});
});

describe("file fields (connectors.md §2.8, Wave 5)", () => {
	const FILE_ID = `01JFXR3W2Q4M8N6P7R9S0T1V2W${"a".repeat(32)}`;
	const NEXT_ID = `01JFXR3W2Q4M8N6P7R9S0T1V2X${"b".repeat(32)}`;
	const SHA = "c".repeat(64);
	const WXR_KINDS = {
		kinds: [
			{
				kind: "wxr",
				label: "WordPress",
				form: {
					label: "WordPress",
					fields: [
						{
							name: "file",
							label: "Export file",
							type: "file",
							accept: [".xml"],
							help: "Tools → Export in WordPress.",
						},
						{ name: "postType", label: "Post type", type: "text", default: "post" },
					],
				},
			},
		],
	};
	const fileOf = (uploadId: string, name: string, bytes: number) => ({
		uploadId,
		name,
		bytes,
		sha256: SHA,
	});
	const wxrRow = (over: Partial<SourceRow> = {}): SourceRow => {
		const { url: _url, ...base } = sourceRow();
		return {
			...base,
			id: "S7",
			name: "Blog export",
			kind: "wxr",
			config: { file: fileOf(FILE_ID, "blog.xml", 2048), postType: "post" },
			...over,
		};
	};

	it("the dialog uploads a file, shows its name and size, and offers Replace", async () => {
		const { calls, user } = setup({
			"sources/kinds": () => WXR_KINDS,
			upload: (_body, call) => {
				const name = new URL(call.path, "http://x").searchParams.get("filename") ?? "";
				return name === "export.xml"
					? fileOf(FILE_ID, "export.xml", 2048)
					: fileOf(NEXT_ID, name, 3 * 1024 * 1024);
			},
			"sources/create": () => wxrRow(),
		});
		const dialog = await addOfKind(user, "WordPress");
		const input = within(dialog).getByLabelText("Export file", { selector: "input" });
		expect(input).toHaveAttribute("type", "file");
		expect(input).toHaveAttribute("accept", ".xml");
		expect(within(dialog).getByText("Tools → Export in WordPress.")).toBeVisible();
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Blog export");
		await user.upload(input, new File(["x".repeat(2048)], "export.xml", { type: "text/xml" }));
		// The upload goes through the wizard's upload route, in the file field's mode.
		const upload = calls.find((c) => c.route === "upload");
		expect(upload?.path).toBe("/_emdash/api/fluximporter/uploads?filename=export.xml&accept=.xml");
		expect(await within(dialog).findByText("export.xml")).toBeVisible();
		expect(within(dialog).getByText(sizeLabel(2048, "en"))).toBeVisible();
		// Replace uploads another file in its place.
		await user.click(within(dialog).getByRole("button", { name: "Replace Export file" }));
		await user.upload(
			within(dialog).getByLabelText("Export file", { selector: "input" }),
			new File(["y"], "other.xml", { type: "text/xml" }),
		);
		expect(await within(dialog).findByText("other.xml")).toBeVisible();
		expect(within(dialog).getByText(sizeLabel(3 * 1024 * 1024, "en"))).toBeVisible();
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "sources/create")).toEqual([
			{
				name: "Blog export",
				kind: "wxr",
				config: { file: fileOf(NEXT_ID, "other.xml", 3 * 1024 * 1024), postType: "post" },
			},
		]);
	});

	it("shows a saved source's file and keeps it on save", async () => {
		const row = wxrRow();
		const { calls, user } = setup({
			"sources/list": () => page([row]),
			"sources/kinds": () => WXR_KINDS,
			"sources/update": (body) => ({ ...row, ...(body as object) }),
		});
		await screen.findByText("Blog export");
		await waitFor(() => expect(bodies(calls, "sources/kinds")).toHaveLength(1));
		await pick(user, "Blog export", "Edit");
		const dialog = await screen.findByRole("dialog", { name: "Edit Blog export" });
		expect(within(dialog).getByText("blog.xml")).toBeVisible();
		expect(within(dialog).getByText(sizeLabel(2048, "en"))).toBeVisible();
		expect(within(dialog).getByRole("button", { name: "Replace Export file" })).toBeVisible();
		const postType = within(dialog).getByRole("textbox", { name: "Post type" });
		await user.clear(postType);
		await user.type(postType, "page");
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(bodies(calls, "sources/update")).toEqual([
			{ id: "S7", config: { file: fileOf(FILE_ID, "blog.xml", 2048), postType: "page" } },
		]);
	});

	it("shows the route's refusal of a file, and uploads nothing more", async () => {
		const { user } = setup({
			"sources/kinds": () => WXR_KINDS,
			upload: () => fail("BAD_CONFIG", "The file's name must end in .xml", 400),
		});
		const dialog = await addOfKind(user, "WordPress");
		await user.upload(
			within(dialog).getByLabelText("Export file", { selector: "input" }),
			new File(["a"], "export.xml", { type: "text/xml" }),
		);
		expect(await within(dialog).findByText("The file's name must end in .xml")).toBeVisible();
		expect(within(dialog).queryByRole("button", { name: /Replace/ })).toBeNull();
	});
});

describe("a source that reads drafts (connectors.md §2.18.5, D72)", () => {
	const NOTION_KINDS = {
		kinds: [
			{
				kind: "notion",
				label: "Notion",
				form: {
					label: "Notion",
					fields: [
						{ name: "dataSource", label: "Data source", type: "text", required: true },
						{ name: "archived", label: "Include archived pages", type: "boolean", default: false },
					],
				},
			},
		],
	};
	const READS =
		"Reading drafts? Publish starts off; turning it on publishes drafts on your live site.";
	const SCHEDULES = "Saving turns Publish off in the schedules of this source that publish.";

	it("says, once the config reads archived pages, that its jobs start unpublished", async () => {
		const { user } = setup({ "sources/kinds": () => NOTION_KINDS });
		const dialog = await addOfKind(user, "Notion");
		expect(within(dialog).queryByText("Archived pages can be published")).toBeNull();
		await user.click(within(dialog).getByRole("checkbox", { name: "Include archived pages" }));
		expect(within(dialog).getByText("Archived pages can be published")).toBeVisible();
		// The whole text: a new source has no schedules yet.
		expect(within(dialog).getByText(READS)).toBeVisible();
		await user.click(within(dialog).getByRole("checkbox", { name: "Include archived pages" }));
		expect(within(dialog).queryByText(READS)).toBeNull();
	});

	it("says that saving drafts the schedules, then how many it drafted", async () => {
		const { url: _url, ...base } = sourceRow();
		const row: SourceRow = {
			...base,
			id: "S9",
			name: "Wiki",
			kind: "notion",
			config: { dataSource: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0", archived: false },
		};
		const { calls, user } = setup({
			"sources/list": () => page([row]),
			"sources/kinds": () => NOTION_KINDS,
			"schedules/list": () => ({ items: [], hasMore: false }),
			"sources/update": (body) => ({
				...row,
				...(body as object),
				draftedSchedules: [
					{ id: "SC1", name: "Nightly" },
					{ id: "SC2", name: "Hourly" },
				],
			}),
		});
		await screen.findByText("Wiki");
		await waitFor(() => expect(screen.getByText("Wiki").closest("tr")).toHaveTextContent("Notion"));
		await pick(user, "Wiki", "Edit");
		const dialog = await screen.findByRole("dialog", { name: "Edit Wiki" });
		expect(within(dialog).queryByRole("status")).toBeNull();
		await user.click(within(dialog).getByRole("checkbox", { name: "Include archived pages" }));
		expect(within(dialog).getByText(`${READS} ${SCHEDULES}`)).toBeVisible();
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		// The dialog stays open on what the save did to the schedules.
		expect(
			await within(dialog).findByText(
				"2 schedules of this source now save drafts. Turn Publish on in a schedule if you want drafts published.",
			),
		).toBeVisible();
		expect(bodies(calls, "sources/update")).toEqual([
			expect.objectContaining({ id: "S9", config: expect.objectContaining({ archived: true }) }),
		]);
		await user.click(within(dialog).getByRole("button", { name: "Close" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	/** The Wiki source, not in a draft mode yet. */
	function wikiRow(): SourceRow {
		const { url: _url, ...base } = sourceRow();
		return {
			...base,
			id: "S9",
			name: "Wiki",
			kind: "notion",
			config: { dataSource: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0", archived: false },
		};
	}

	/** Opens the Wiki's edit dialog and ticks Include archived pages. */
	async function editIntoArchived(user: UserEvent) {
		await screen.findByText("Wiki");
		await waitFor(() => expect(screen.getByText("Wiki").closest("tr")).toHaveTextContent("Notion"));
		await pick(user, "Wiki", "Edit");
		const dialog = await screen.findByRole("dialog", { name: "Edit Wiki" });
		await user.click(within(dialog).getByRole("checkbox", { name: "Include archived pages" }));
		return dialog;
	}

	it("re-pins a schedule it just drafted at the schedule's new revision (review I1)", async () => {
		const row = wikiRow();
		const { calls, user } = setup({
			"sources/list": () => page([row]),
			"sources/kinds": () => NOTION_KINDS,
			"schedules/list": () => page([schedule({ sourceId: "S9", revision: 3 })]),
			"sources/update": (body) => ({
				...row,
				...(body as object),
				draftedSchedules: [{ id: "SC1", name: "Nightly", revision: 4 }],
			}),
			"schedules/update": () => ({ schedule: schedule({ sourceId: "S9", revision: 5 }) }),
		});
		const dialog = await editIntoArchived(user);
		expect(within(dialog).getByText("These schedules read this source: Nightly.")).toBeVisible();
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(
			await within(dialog).findByText(
				"1 schedule of this source now saves drafts. Turn Publish on in the schedule if you want drafts published.",
			),
		).toBeVisible();
		expect(bodies(calls, "schedules/update")).toEqual([{ id: "SC1", revision: 4, enabled: true }]);
		expect(within(dialog).queryByText(/couldn't be updated|Not updated/)).toBeNull();
	});

	it("shows each schedule it couldn't draft, beside those it did, until Close (review I2)", async () => {
		const row = wikiRow();
		const STILL =
			"Schedule Hourly (SC2) still publishes: turn Publish off in it, so it saves drafts";
		const { calls, user } = setup({
			"sources/list": () => page([row]),
			"sources/kinds": () => NOTION_KINDS,
			"schedules/list": () => ({ items: [], hasMore: false }),
			"sources/update": (body) => ({
				...row,
				...(body as object),
				draftedSchedules: [{ id: "SC1", name: "Nightly", revision: 2 }],
				warnings: [STILL],
				draftWarnings: [STILL],
			}),
		});
		const dialog = await editIntoArchived(user);
		const listed = bodies(calls, "schedules/list").length;
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(await within(dialog).findByText(STILL)).toBeVisible();
		// The schedules list is read again, as their Publish changed (review Minor 1).
		await waitFor(() => expect(bodies(calls, "schedules/list").length).toBeGreaterThan(listed));
		expect(
			within(dialog).getByText(
				"1 schedule of this source now saves drafts. Turn Publish on in the schedule if you want drafts published.",
			),
		).toBeVisible();
		await user.click(within(dialog).getByRole("button", { name: "Close" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	it("stays open on a draft warning even when it drafted nothing (review I2)", async () => {
		const row = wikiRow();
		const UNCHECKED =
			"The schedules of this source couldn't be checked: turn Publish off in each one that publishes, so it saves drafts";
		const { user } = setup({
			"sources/list": () => page([row]),
			"sources/kinds": () => NOTION_KINDS,
			"schedules/list": () => ({ items: [], hasMore: false }),
			"sources/update": (body) => ({
				...row,
				...(body as object),
				warnings: [UNCHECKED],
				draftWarnings: [UNCHECKED],
			}),
		});
		const dialog = await editIntoArchived(user);
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		expect(await within(dialog).findByText(UNCHECKED)).toBeVisible();
		expect(within(dialog).queryByText(/now saves? drafts/)).toBeNull();
	});

	it("closes as before when a save drafted no schedule", async () => {
		const { url: _url, ...base } = sourceRow();
		const row: SourceRow = {
			...base,
			id: "S9",
			name: "Wiki",
			kind: "notion",
			config: { dataSource: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0", archived: false },
		};
		const { user } = setup({
			"sources/list": () => page([row]),
			"sources/kinds": () => NOTION_KINDS,
			"schedules/list": () => ({ items: [], hasMore: false }),
			"sources/update": (body) => ({ ...row, ...(body as object) }),
		});
		await screen.findByText("Wiki");
		await waitFor(() => expect(screen.getByText("Wiki").closest("tr")).toHaveTextContent("Notion"));
		await pick(user, "Wiki", "Edit");
		const dialog = await screen.findByRole("dialog", { name: "Edit Wiki" });
		await user.click(within(dialog).getByRole("checkbox", { name: "Include archived pages" }));
		await user.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});
});
