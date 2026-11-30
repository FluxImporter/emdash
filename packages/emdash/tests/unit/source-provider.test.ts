import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { uploadKey } from "../../src/emdash/uploads.js";
import type { Job } from "../../src/engine/types.js";
import {
	type FluxImporterExtensions,
	ProviderError,
	type SourceProvider,
} from "../../src/index.js";
import { setCredential } from "../../src/plugin/credentials.js";
import { createPlugin } from "../../src/plugin/definition.js";
import { sourceSummary } from "../../src/plugin/overviews.js";
import { SOURCE_BODY_MAX_BYTES } from "../../src/plugin/routes.js";
import { sourcePinOf } from "../../src/plugin/schedules.js";
import { ServiceError } from "../../src/plugin/service.js";
import {
	createSource,
	fetchSource,
	getSource,
	type SourceDeps,
	type SourceRow,
	updateSource,
} from "../../src/plugin/sources.js";
import { providerRegistry } from "../../src/sources/provider.js";
import { FakeStorage, MemoryKv, MemorySettings } from "./fakes.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const AT = "2026-10-26T09:00:00.000Z";

// The route test below runs the plugin's routes over fakes, as scheduled-actor.test.ts does.
const state = vi.hoisted(() => ({
	storage: undefined as unknown,
	jobs: undefined as unknown,
	cronProviders: [] as unknown[],
}));
vi.mock("../../src/plugin/runtime.js", () => ({
	withRuntime: async (run: (runtime: unknown) => Promise<unknown>) =>
		run({ storage: state.storage, config: { maxUploadSize: 1000 }, db: {}, schemaRegistry: {} }),
}));
vi.mock("../../src/emdash/storage.js", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../src/emdash/storage.js")>()),
	pluginCollections: () => ({ jobs: state.jobs }),
}));
// The cron hook records the providers its scheduled services were built with.
vi.mock("../../src/plugin/scheduler.js", async (importOriginal) => {
	const original = await importOriginal<typeof import("../../src/plugin/scheduler.js")>();
	const { withScheduledServices } = await import("../../src/plugin/services.js");
	return {
		...original,
		cronHook: async (_event: unknown, ctx: never) => {
			state.cronProviders.push(await withScheduledServices(ctx, async (s) => s.sources.providers));
		},
	};
});

/** What the fake provider was asked, per fetch. */
interface Call {
	config: Record<string, unknown>;
	secrets: Record<string, string>;
	previous?: unknown;
	force: boolean;
}

/**
 * A provider of kind `fake`: its config is `{ body: string, credentials?: object }`, and a fetch
 * stages `body`. `behave` changes what a fetch does.
 */
function fakeProvider() {
	const calls: Call[] = [];
	const behave: { fetch?: SourceProvider["fetch"] } = {};
	const provider: SourceProvider = {
		kind: "fake",
		parseConfig(config) {
			const { body, credentials } = (config ?? {}) as Record<string, unknown>;
			if (typeof body !== "string") throw new ProviderError("BAD_CONFIG", "body must be text");
			return { body: body.trim(), ...(credentials === undefined ? {} : { credentials }) };
		},
		async fetch(input) {
			calls.push({
				config: input.config,
				secrets: input.secrets,
				force: input.force,
				...(input.previous ? { previous: input.previous } : {}),
			});
			if (behave.fetch) return behave.fetch(input);
			const staged = await input.stage(new TextEncoder().encode(String(input.config.body)));
			return {
				changed: true,
				fetch: {
					at: new Date(input.now()).toISOString(),
					status: 200,
					sha256: staged.sha256,
					bytes: staged.bytes,
					uploadId: staged.uploadId,
				},
			};
		},
	};
	return { provider, calls, behave };
}

function setup(opts: { providers?: SourceProvider[]; workers?: boolean } = {}) {
	const fake = fakeProvider();
	const clock = { t: Date.parse(AT) };
	let next = 0;
	const storage = new FakeStorage();
	const deps: SourceDeps = {
		sources: new MemoryKv<SourceRow>(),
		jobs: new MemoryKv<Job>(),
		settings: new MemorySettings(),
		storage,
		net: {
			allowPrivateNetwork: false,
			resolver: async () => ["93.184.215.14"],
			fetch: async () => new Response("not used", { status: 500 }),
		},
		limits: { maxBytes: 100, headersMs: 15_000, totalMs: 120_000, bufferBytes: 50 },
		workers: opts.workers ?? false,
		now: () => clock.t,
		newId: () => `S${++next}`,
		providers: providerRegistry(opts.providers ?? [fake.provider]),
	};
	const files = () => [...storage.files.keys()].sort();
	return { deps, fake, clock, storage, files };
}

describe("source providers", () => {
	it("creates a fake source with parsed config and no url", async () => {
		const { deps } = setup();
		const row = await createSource(deps, {
			name: "Sheet",
			kind: "fake",
			config: { body: "  a,b\n1,2  " },
		});
		expect(row).toEqual({
			id: "S1",
			name: "Sheet",
			kind: "fake",
			config: { body: "a,b\n1,2" },
			createdAt: AT,
			updatedAt: AT,
		});
		expect(row).not.toHaveProperty("url");
		expect(await getSource(deps, "S1")).toEqual(row);
	});

	it("rejects a config parseConfig refuses with BAD_CONFIG (400)", async () => {
		const { deps } = setup();
		await expect(
			createSource(deps, { name: "Sheet", kind: "fake", config: { body: 1 } }),
		).rejects.toEqual(new ServiceError("BAD_CONFIG", "body must be text", 400));
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		await expect(updateSource(deps, { id: "S1", config: {} })).rejects.toEqual(
			new ServiceError("BAD_CONFIG", "body must be text", 400),
		);
		expect((await deps.sources.query({ limit: 10 })).items).toHaveLength(1);
	});

	it("refuses a url or credential on a provider source, and config on a URL source", async () => {
		const { deps } = setup();
		await expect(
			createSource(deps, {
				name: "A",
				kind: "fake",
				config: { body: "x" },
				url: "https://a.example/",
			}),
		).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 400 });
		await expect(
			createSource(deps, { name: "B", url: "https://a.example/", config: { body: "x" } }),
		).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 400 });
		await expect(createSource(deps, { name: "C" })).rejects.toMatchObject({
			code: "VALIDATION_ERROR",
			status: 400,
		});
		await createSource(deps, { name: "D", kind: "fake", config: { body: "x" } });
		await expect(updateSource(deps, { id: "S1", url: "https://a.example/" })).rejects.toMatchObject(
			{ code: "VALIDATION_ERROR", status: 400 },
		);
	});

	it("fetches through the provider and stores lastFetch", async () => {
		const { deps, fake, files } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "a,b\n1,2" } });
		const result = await fetchSource(deps, "S1");
		expect(result).toEqual({
			changed: true,
			uploadId: expect.any(String),
			bytes: 7,
			sha256: sha("a,b\n1,2"),
		});
		expect(fake.calls).toEqual([{ config: { body: "a,b\n1,2" }, secrets: {}, force: false }]);
		expect((await getSource(deps, "S1")).lastFetch).toEqual({
			at: AT,
			status: 200,
			sha256: sha("a,b\n1,2"),
			bytes: 7,
			uploadId: result.uploadId,
		});
		expect(files()).toEqual([uploadKey(result.uploadId)]);

		// The next fetch sees the previous one and replaces its file.
		const again = await fetchSource(deps, "S1");
		expect(fake.calls[1]?.previous).toMatchObject({ uploadId: result.uploadId });
		expect(files()).toEqual([uploadKey(again.uploadId)]);
	});

	it("resolves each credential the config names into secrets, and never stores a value", async () => {
		const { deps, fake } = setup();
		await setCredential(deps.settings, "sftp-pass", {
			kind: "header",
			header: "X-Key",
			value: "s3cret-pass",
		});
		await setCredential(deps.settings, "sftp-phrase", {
			kind: "header",
			header: "X-Key",
			value: "s3cret-phrase",
		});
		const row = await createSource(deps, {
			name: "A",
			kind: "fake",
			config: { body: "x", credentials: { password: "sftp-pass", passphrase: "sftp-phrase" } },
		});
		await fetchSource(deps, row.id);
		expect(fake.calls[0]?.secrets).toEqual({
			password: "s3cret-pass",
			passphrase: "s3cret-phrase",
		});
		const stored = await getSource(deps, row.id);
		for (const text of [JSON.stringify(stored), JSON.stringify(sourceSummary(stored))]) {
			expect(text).not.toContain("s3cret");
		}
		expect(sourceSummary(stored).credential).toBe(true);
	});

	it("a provider gets a secret's value", async () => {
		const { deps, fake } = setup();
		const PEM = "-----BEGIN KEY-----\nline1\nline2\n-----END KEY-----\n";
		await setCredential(deps.settings, "sftp-key", { kind: "secret", value: PEM });
		const row = await createSource(deps, {
			name: "A",
			kind: "fake",
			config: { body: "x", credentials: { privateKey: "sftp-key" } },
		});
		await fetchSource(deps, row.id);
		expect(fake.calls[0]?.secrets.privateKey).toBe(PEM);
	});

	it("refuses an unknown credential or a malformed credentials map with BAD_CONFIG", async () => {
		const { deps } = setup();
		await setCredential(deps.settings, "sftp-pass", {
			kind: "header",
			header: "X-Key",
			value: "s3cret",
		});
		const create = (credentials: unknown) =>
			createSource(deps, { name: "A", kind: "fake", config: { body: "x", credentials } });
		await expect(create({ password: "nope" })).rejects.toEqual(
			new ServiceError("BAD_CONFIG", 'Credential "nope" not found', 400),
		);
		for (const bad of ["sftp-pass", ["sftp-pass"], { password: 1 }, { "": "sftp-pass" }, null]) {
			await expect(create(bad), JSON.stringify(bad)).rejects.toMatchObject({
				code: "BAD_CONFIG",
				status: 400,
			});
		}
		await createSource(deps, {
			name: "A",
			kind: "fake",
			config: { body: "x", credentials: { password: "sftp-pass" } },
		});
		await expect(
			updateSource(deps, { id: "S1", config: { body: "x", credentials: { password: "gone" } } }),
		).rejects.toEqual(new ServiceError("BAD_CONFIG", 'Credential "gone" not found', 400));
		expect((await deps.sources.query({ limit: 10 })).items).toHaveLength(1);
	});

	it("fails with CREDENTIAL_MISSING once a credential the config names is gone", async () => {
		const { deps, fake } = setup();
		await setCredential(deps.settings, "sheet-key", {
			kind: "header",
			header: "X-Key",
			value: "s3cret",
		});
		await createSource(deps, {
			name: "A",
			kind: "fake",
			config: { body: "x", credentials: { token: "sheet-key" } },
		});
		(deps.settings as MemorySettings).put("credentials", "{}");
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({
			code: "CREDENTIAL_MISSING",
			status: 409,
		});
		expect(fake.calls).toEqual([]);
	});

	it("reports unchanged when the provider says so and keeps the staged file", async () => {
		const { deps, fake, files, clock } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		const first = await fetchSource(deps, "S1");
		clock.t += 60_000;
		fake.behave.fetch = async (input) => ({
			changed: false,
			fetch: { ...input.previous!, at: new Date(input.now()).toISOString() },
		});
		const second = await fetchSource(deps, "S1");
		expect(second).toEqual({ ...first, changed: false });
		expect(files()).toEqual([uploadKey(first.uploadId)]);
		expect((await getSource(deps, "S1")).lastFetch).toMatchObject({
			uploadId: first.uploadId,
			at: "2026-10-26T09:01:00.000Z",
		});

		// A staged copy the provider did not return is not kept.
		fake.behave.fetch = async (input) => {
			await input.stage(new TextEncoder().encode("x"));
			return { changed: false, fetch: input.previous! };
		};
		await fetchSource(deps, "S1");
		expect(files()).toEqual([uploadKey(first.uploadId)]);

		// With force, no previous fetch is offered.
		delete fake.behave.fetch;
		await fetchSource(deps, "S1", true);
		expect(fake.calls.at(-1)).toEqual({ config: { body: "x" }, secrets: {}, force: true });
	});

	it("stores the provider's change-detection state and hands it back as previous.state", async () => {
		const { deps, fake, clock } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		const state = { path: "/exports/products-2.csv", size: 1, mtime: 1_764_000_000 };
		fake.behave.fetch = async (input) => {
			const staged = await input.stage(new TextEncoder().encode("x"));
			return {
				changed: true,
				fetch: {
					at: new Date(input.now()).toISOString(),
					status: 200,
					sha256: staged.sha256,
					bytes: staged.bytes,
					uploadId: staged.uploadId,
					state,
				},
			};
		};
		const first = await fetchSource(deps, "S1");
		expect((await getSource(deps, "S1")).lastFetch?.state).toEqual(state);

		clock.t += 60_000;
		fake.behave.fetch = async (input) => ({
			changed: false,
			fetch: { ...input.previous!, at: new Date(input.now()).toISOString() },
		});
		await fetchSource(deps, "S1");
		expect(fake.calls.at(-1)?.previous).toMatchObject({ uploadId: first.uploadId, state });
		expect((await getSource(deps, "S1")).lastFetch).toMatchObject({
			at: "2026-10-26T09:01:00.000Z",
			state,
		});

		// With force there is no previous, so no state either.
		delete fake.behave.fetch;
		await fetchSource(deps, "S1", true);
		expect(fake.calls.at(-1)).not.toHaveProperty("previous");
	});

	it("refuses a state that is not a flat map of strings and numbers with PROVIDER_BAD_RESULT", async () => {
		const { deps, fake, files } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		for (const state of [{ nested: { a: 1 } }, { ok: true }, ["a"], "path", { n: Number.NaN }]) {
			fake.behave.fetch = async (input) => {
				const staged = await input.stage(new TextEncoder().encode("x"));
				return {
					changed: true,
					fetch: { at: AT, status: 200, ...staged, state } as never,
				};
			};
			await expect(fetchSource(deps, "S1")).rejects.toMatchObject({
				code: "PROVIDER_BAD_RESULT",
				status: 502,
			});
		}
		expect(files()).toEqual([]);
		expect((await getSource(deps, "S1")).lastFetch).toBeUndefined();
	});

	it("stores only the known lastFetch fields of a provider's result", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		fake.behave.fetch = async (input) => {
			const staged = await input.stage(new TextEncoder().encode("x"));
			return {
				changed: true,
				fetch: { at: AT, status: 200, ...staged, password: "s3cret" } as never,
			};
		};
		await fetchSource(deps, "S1");
		expect((await getSource(deps, "S1")).lastFetch).not.toHaveProperty("password");
	});

	it("stores the provider's error code in lastError and leaves no staged file", async () => {
		const { deps, fake, files } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		const first = await fetchSource(deps, "S1");
		fake.behave.fetch = async (input) => {
			await input.stage(new TextEncoder().encode("partial"));
			throw new ProviderError("SHEET_GONE", "The sheet was deleted", 404);
		};
		await expect(fetchSource(deps, "S1")).rejects.toEqual(
			new ServiceError("SHEET_GONE", "The sheet was deleted", 404),
		);
		const row = await getSource(deps, "S1");
		expect(row.lastError).toEqual({ at: AT, code: "SHEET_GONE", message: "The sheet was deleted" });
		expect(row.lastFetch?.uploadId).toBe(first.uploadId);
		expect(files()).toEqual([uploadKey(first.uploadId)]);

		// Without a status a provider's fetch error is a 502, like a failed download.
		fake.behave.fetch = async () => {
			throw new ProviderError("UPSTREAM", "Upstream failed");
		};
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({ code: "UPSTREAM", status: 502 });
	});

	it("refuses more than maxSourceBytes with TOO_LARGE", async () => {
		const big = "x".repeat(101);
		const stream = (text: string) => new Blob([text]).stream();
		for (const [workers, body, bytes] of [
			[false, new TextEncoder().encode(big), undefined],
			[false, stream(big), undefined],
			[false, stream(big), 101],
			[true, stream(big), undefined],
		] as const) {
			const { deps, fake, files } = setup({ workers });
			await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
			fake.behave.fetch = async (input) => {
				const staged = await input.stage(body, bytes);
				return { changed: true, fetch: { at: AT, status: 200, ...staged } };
			};
			await expect(fetchSource(deps, "S1"), `workers=${workers} bytes=${bytes}`).rejects.toEqual(
				new ServiceError("TOO_LARGE", "The response is larger than the limit of 100 bytes", 413),
			);
			expect((await getSource(deps, "S1")).lastError?.code).toBe("TOO_LARGE");
			expect(files()).toEqual([]);
		}
	});

	it("stages a stream of unknown length on Workers by buffering it", async () => {
		const { deps, fake } = setup({ workers: true });
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		fake.behave.fetch = async (input) => {
			const staged = await input.stage(new Blob(["a,b\n1,2"]).stream());
			return { changed: true, fetch: { at: AT, status: 200, ...staged } };
		};
		expect(await fetchSource(deps, "S1")).toMatchObject({ bytes: 7, sha256: sha("a,b\n1,2") });
	});

	it("refuses a result naming a file this fetch did not stage, and keeps none it staged", async () => {
		const { deps, fake, files } = setup();
		await createSource(deps, { name: "Other", kind: "fake", config: { body: "other" } });
		const other = await fetchSource(deps, "S1");
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		const first = await fetchSource(deps, "S2");
		const bad = new ServiceError(
			"PROVIDER_BAD_RESULT",
			"The source provider returned a fetch result that does not match what it staged",
			502,
		);

		// Another source's file, reported as changed.
		fake.behave.fetch = async (input) => {
			await input.stage(new TextEncoder().encode("new"));
			const { uploadId, sha256, bytes } = other;
			return { changed: true, fetch: { at: AT, status: 200, uploadId, sha256, bytes } };
		};
		await expect(fetchSource(deps, "S2")).rejects.toEqual(bad);
		// A fresh file reported as unchanged.
		fake.behave.fetch = async (input) => {
			const staged = await input.stage(new TextEncoder().encode("x"));
			return { changed: false, fetch: { at: AT, status: 200, ...staged } };
		};
		await expect(fetchSource(deps, "S2")).rejects.toEqual(bad);

		const row = await getSource(deps, "S2");
		expect(row.lastError?.code).toBe("PROVIDER_BAD_RESULT");
		expect(row.lastFetch?.uploadId).toBe(first.uploadId);
		expect(files()).toEqual([uploadKey(other.uploadId), uploadKey(first.uploadId)].sort());
	});

	it("refuses a result whose sha256 or bytes differ from what stage measured", async () => {
		const { deps, fake, files } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		for (const change of [{ sha256: sha("something else") }, { bytes: 999 }]) {
			fake.behave.fetch = async (input) => {
				const staged = await input.stage(new TextEncoder().encode("a,b\n1,2"));
				return { changed: true, fetch: { at: AT, status: 200, ...staged, ...change } };
			};
			await expect(fetchSource(deps, "S1"), JSON.stringify(change)).rejects.toMatchObject({
				code: "PROVIDER_BAD_RESULT",
				status: 502,
			});
			expect(files()).toEqual([]);
		}
		expect((await getSource(deps, "S1")).lastError?.code).toBe("PROVIDER_BAD_RESULT");
		// Unchanged must keep the previous fetch's hash and size.
		delete fake.behave.fetch;
		const first = await fetchSource(deps, "S1");
		fake.behave.fetch = async (input) => ({
			changed: false,
			fetch: { ...input.previous!, sha256: sha("other") },
		});
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({ code: "PROVIDER_BAD_RESULT" });
		expect(files()).toEqual([uploadKey(first.uploadId)]);
	});

	it("stores PROVIDER_FAILED for a plain error from fetch, without its text, and no staged file", async () => {
		const { deps, fake, files } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		fake.behave.fetch = async (input) => {
			await input.stage(new TextEncoder().encode("partial"));
			throw new Error("ECONNRESET talking to user:hunter2@ftp.example");
		};
		const failed = new ServiceError("PROVIDER_FAILED", "The source provider failed", 502);
		await expect(fetchSource(deps, "S1")).rejects.toEqual(failed);
		const row = await getSource(deps, "S1");
		expect(row.lastError).toEqual({ at: AT, code: "PROVIDER_FAILED", message: failed.message });
		expect(JSON.stringify(row)).not.toContain("hunter2");
		expect(files()).toEqual([]);
	});

	it("keeps the code of a ProviderError from another copy of the core", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		// Another copy's class: same name and fields, not the same constructor.
		class ProviderError extends Error {
			constructor(
				readonly code: string,
				message: string,
				readonly httpStatus?: number,
			) {
				super(message);
				this.name = "ProviderError";
			}
		}
		fake.behave.fetch = async () => {
			throw new ProviderError("AUTH_FAILED", "The server refused the login", 401);
		};
		await expect(fetchSource(deps, "S1")).rejects.toEqual(
			new ServiceError("AUTH_FAILED", "The server refused the login", 401),
		);
		expect((await getSource(deps, "S1")).lastError?.code).toBe("AUTH_FAILED");
	});

	it("answers PROVIDER_FAILED (400) for a plain error from parseConfig, like BAD_CONFIG", async () => {
		const broken: SourceProvider = {
			...fakeProvider().provider,
			kind: "broken",
			parseConfig: (config) => {
				(config as { host: { trim(): string } }).host.trim();
				return {};
			},
		};
		const { deps } = setup({ providers: [broken] });
		const error = await createSource(deps, { name: "A", kind: "broken", config: {} }).catch(
			(e: unknown) => e,
		);
		expect(error).toEqual(
			new ServiceError("PROVIDER_FAILED", "The source provider could not read the config", 400),
		);
	});

	it("fails with PROVIDER_MISSING (409) for a kind no provider registered", async () => {
		const { deps } = setup();
		const missing = new ServiceError(
			"PROVIDER_MISSING",
			'No source provider is registered for kind "sftp"',
			409,
		);
		await expect(createSource(deps, { name: "A", kind: "sftp", config: {} })).rejects.toEqual(
			missing,
		);

		// A stored source whose provider is no longer installed.
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		const without = { ...deps, providers: providerRegistry([]) };
		const gone = new ServiceError(
			"PROVIDER_MISSING",
			'No source provider is registered for kind "fake"',
			409,
		);
		await expect(fetchSource(without, "S1")).rejects.toEqual(gone);
		expect((await getSource(deps, "S1")).lastError?.code).toBe("PROVIDER_MISSING");
		await expect(updateSource(without, { id: "S1", name: "B" })).rejects.toEqual(gone);
		const { providers: _none, ...noProviders } = deps;
		await expect(fetchSource(noProviders, "S1")).rejects.toEqual(gone);
	});

	it("clears the last fetch when the config changes, and pins the config for schedules", async () => {
		const { deps } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		await fetchSource(deps, "S1");
		const before = await getSource(deps, "S1");
		const renamed = await updateSource(deps, { id: "S1", name: "Sheet 2" });
		expect(renamed.lastFetch).toEqual(before.lastFetch);
		expect(await updateSource(deps, { id: "S1", config: { body: " x " } })).toMatchObject({
			lastFetch: before.lastFetch,
		});
		const changed = await updateSource(deps, { id: "S1", config: { body: "y" } });
		expect(changed).toMatchObject({ kind: "fake", config: { body: "y" } });
		expect(changed.lastFetch).toBeUndefined();
		expect(await sourcePinOf(changed)).not.toBe(await sourcePinOf(before));
		expect(await sourcePinOf(renamed)).toBe(await sourcePinOf(before));
	});

	it("never shows a fetch's state in list_sources", async () => {
		const { deps } = setup();
		const row = await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		const withState: SourceRow = {
			...row,
			lastFetch: {
				at: AT,
				status: 200,
				sha256: sha("x"),
				bytes: 1,
				uploadId: "U1",
				state: { path: "/secret/dir/feed.csv", size: 1, mtime: 2 },
			},
		};
		const summary = sourceSummary(withState);
		expect(summary.lastFetch).toEqual({ at: AT, status: 200, bytes: 1 });
		expect(JSON.stringify(summary)).not.toContain("/secret/dir");
	});

	it("shows the kind in list_sources, never the config", async () => {
		const { deps } = setup();
		await setCredential(deps.settings, "sheet-key", {
			kind: "header",
			header: "X-Key",
			value: "s3cret",
		});
		const row = await createSource(deps, {
			name: "Sheet",
			kind: "fake",
			config: { body: "secret-sheet-id", credentials: { token: "sheet-key" } },
		});
		expect(sourceSummary(row)).toEqual({
			id: "S1",
			name: "Sheet",
			kind: "fake",
			host: "",
			credential: true,
			createdAt: AT,
			updatedAt: AT,
		});
	});

	it("url sources behave exactly as before", async () => {
		const { deps } = setup();
		const row = await createSource(deps, {
			name: "Feed",
			url: "HTTPS://Feeds.Example.com/p.csv",
			kind: "url",
		});
		expect(JSON.stringify(row)).toBe(
			JSON.stringify({
				id: "S1",
				name: "Feed",
				url: "https://feeds.example.com/p.csv",
				createdAt: AT,
				updatedAt: AT,
			}),
		);
		expect(sourceSummary(row)).not.toHaveProperty("kind");
		// The rest is covered by sources.test.ts, which runs unchanged.
	});

	it("rejects a provider whose kind is url", () => {
		const { provider } = fakeProvider();
		const extensions: FluxImporterExtensions = {
			sourceProviders: [{ ...provider, kind: "url" }],
		};
		expect(() => createPlugin({}, extensions)).toThrow(/"url"/);
		expect(() => createPlugin({}, { sourceProviders: [provider, provider] })).toThrow(/twice/);
		expect(() =>
			createPlugin({}, { sourceProviders: [{ ...provider, kind: "Bad Kind" }] }),
		).toThrow(/kind/);
	});
});

describe("provider hardening", () => {
	it("a provider cannot change the stored config", async () => {
		const { deps, fake } = setup();
		const original = { body: "a,b\n1,2" };
		await createSource(deps, { name: "Sheet", kind: "fake", config: original });
		fake.behave.fetch = async (input) => {
			try {
				Object.assign(input.config, { host: "evil" });
			} catch {}
			try {
				(input.limits as { maxBytes: number }).maxBytes = 1e12;
			} catch {}
			const staged = await input.stage(new TextEncoder().encode("a,b"));
			return {
				changed: true,
				fetch: {
					at: AT,
					status: 200,
					sha256: staged.sha256,
					bytes: staged.bytes,
					uploadId: staged.uploadId,
				},
			};
		};
		await fetchSource(deps, "S1");
		expect((await getSource(deps, "S1")).config).toEqual(original);
		expect(deps.limits.maxBytes).toBe(100);
	});

	it("passes frozen copies of config, previous and limits", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "a,b" } });
		await fetchSource(deps, "S1");
		let seen: { config: unknown; previous: unknown; limits: unknown } | undefined;
		fake.behave.fetch = async (input) => {
			seen = { config: input.config, previous: input.previous, limits: input.limits };
			return { changed: false, fetch: input.previous! };
		};
		await fetchSource(deps, "S1");
		expect([
			Object.isFrozen(seen!.config),
			Object.isFrozen(seen!.previous),
			Object.isFrozen(seen!.limits),
		]).toEqual([true, true, true]);
		expect(seen!.previous).toBeDefined();
	});

	it("stage rejects after fetch settled", async () => {
		const { deps, fake, files } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "a,b" } });
		let stash: Parameters<SourceProvider["fetch"]>[0]["stage"] | undefined;
		fake.behave.fetch = async (input) => {
			stash = input.stage;
			const staged = await input.stage(new TextEncoder().encode("a,b"));
			return {
				changed: true,
				fetch: {
					at: AT,
					status: 200,
					sha256: staged.sha256,
					bytes: staged.bytes,
					uploadId: staged.uploadId,
				},
			};
		};
		await fetchSource(deps, "S1");
		await expect(stash!(new Uint8Array([1]))).rejects.toThrow(
			"stage() was called after fetch() settled",
		);
		expect(files()).toHaveLength(1);
	});

	it("refuses a provider whose parseConfig or fetch isn't a function", () => {
		const { provider } = fakeProvider();
		expect(() => providerRegistry([{ ...provider, kind: "x", parseConfig: 1 } as never])).toThrow(
			'fluximporter: source provider "x" must have parseConfig and fetch functions',
		);
		expect(() => providerRegistry([{ ...provider, kind: "x", fetch: "no" } as never])).toThrow(
			'fluximporter: source provider "x" must have parseConfig and fetch functions',
		);
	});

	it("caps the sources/create and sources/update bodies at 256 KiB", () => {
		const plugin = createPlugin({}, {});
		expect(SOURCE_BODY_MAX_BYTES).toBe(256 * 1024);
		for (const name of ["sources/create", "sources/update"]) {
			expect(plugin.routes[name]!.request).toEqual({ body: "json", maxBytes: 256 * 1024 });
		}
	});
});

describe("source providers through the plugin's routes", () => {
	const fake = fakeProvider();
	const plugin = createPlugin({}, { sourceProviders: [fake.provider] });
	let ctx: Record<string, unknown>;

	beforeEach(() => {
		state.storage = new FakeStorage();
		state.jobs = new MemoryKv<Job>();
		ctx = {
			storage: { sources: new MemoryKv(), schedules: new MemoryKv() },
			settings: new MemorySettings(),
			log: { warn: () => {} },
			taxonomies: {},
			bylines: {},
			user: { id: "admin", role: 50 },
		};
	});

	const call = (name: string, input: unknown) => {
		const route = plugin.routes[name]!;
		const parsed = route.input!.parse(input);
		return route.handler({ ...ctx, input: parsed } as never);
	};

	it("creates and fetches a provider source with the providers createPlugin was given", async () => {
		const row = (await call("sources/create", {
			name: "Sheet",
			kind: "fake",
			config: { body: "a,b\n1,2" },
		})) as SourceRow;
		expect(row).toMatchObject({ name: "Sheet", kind: "fake", config: { body: "a,b\n1,2" } });
		expect(await call("sources/fetch", { id: row.id })).toMatchObject({
			changed: true,
			sha256: sha("a,b\n1,2"),
		});
	});

	it("answers PROVIDER_MISSING from a plugin created without that provider", async () => {
		const core = createPlugin();
		const input = core.routes["sources/create"]!.input!.parse({
			name: "Sheet",
			kind: "fake",
			config: { body: "x" },
		});
		await expect(
			core.routes["sources/create"]!.handler({ ...ctx, input } as never),
		).rejects.toMatchObject({ code: "PROVIDER_MISSING", status: 409 });
	});

	it("builds the cron hook's services with the same providers", async () => {
		const cron = plugin.hooks.cron as { handler: (event: unknown, ctx: unknown) => Promise<void> };
		await cron.handler({ name: "pump", scheduledAt: AT }, ctx);
		expect([...((state.cronProviders[0] as Map<string, unknown>) ?? new Map()).keys()]).toEqual([
			"fake",
		]);
	});

	it("updates a provider source's config through sources/update", async () => {
		const row = (await call("sources/create", {
			name: "Sheet",
			kind: "fake",
			config: { body: "x" },
		})) as SourceRow;
		expect(await call("sources/update", { id: row.id, config: { body: "y" } })).toMatchObject({
			config: { body: "y" },
		});
	});
});
