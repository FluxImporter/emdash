import { createHash } from "node:crypto";
import { z } from "astro/zod";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stageFileUpload, UNSAVED_FILE_MS } from "../../src/emdash/file-uploads.js";
import { stageUpload, uploadKey } from "../../src/emdash/uploads.js";
import type { Job } from "../../src/engine/types.js";
import {
	createFileReader,
	type FluxImporterExtensions,
	type ProviderContext,
	ProviderError,
	type ProviderFetchInput,
	type ProviderForm,
	type ProviderFormField,
	type RefreshInput,
	type SourceProvider,
} from "../../src/index.js";
import { deleteCredential, setCredential } from "../../src/plugin/credentials.js";
import { createPlugin, STORAGE } from "../../src/plugin/definition.js";
import { sourceSummary } from "../../src/plugin/overviews.js";
import { providerRouteError } from "../../src/plugin/pickers.js";
import { SOURCE_BODY_MAX_BYTES } from "../../src/plugin/routes.js";
import { type ScheduleRow, sourcePinOf } from "../../src/plugin/schedules.js";
import { ServiceError } from "../../src/plugin/service.js";
import {
	attachmentRefreshOf,
	createSource,
	deleteSource,
	fetchSource,
	getSource,
	providerContext,
	type SavedSource,
	type SourceDeps,
	type SourceRow,
	updateSource,
} from "../../src/plugin/sources.js";
import {
	extensionKv,
	PROVIDER_TOTAL_MS_MAX,
	providerRegistry,
} from "../../src/sources/provider.js";
import { FakeStorage, MemoryKv, MemoryPluginKv, MemorySettings } from "./fakes.js";
import { streamOf } from "./helpers.js";
import {
	CLIENT_CREDENTIAL,
	CODE_CREDENTIAL,
	fixtureTokens,
	SHOPIFY_CREDENTIAL,
	saveOAuth,
	stubProtocol,
} from "./oauth-fakes.js";
import { scheduleRow } from "./schedule-fakes.js";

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
			const { body, credentials, hostKey } = (config ?? {}) as Record<string, unknown>;
			if (typeof body !== "string") throw new ProviderError("BAD_CONFIG", "body must be text");
			if (
				hostKey !== undefined &&
				!(typeof hostKey === "string" && hostKey.startsWith("SHA256:"))
			) {
				throw new ProviderError("BAD_CONFIG", "hostKey must be a SHA256 fingerprint");
			}
			return {
				body: body.trim(),
				...(credentials === undefined ? {} : { credentials }),
				...(hostKey === undefined ? {} : { hostKey }),
			};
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

function setup(
	opts: { providers?: SourceProvider[]; workers?: boolean; settingKeys?: string[] } = {},
) {
	const fake = fakeProvider();
	const clock = { t: Date.parse(AT) };
	let next = 0;
	const storage = new FakeStorage();
	const settings = new MemorySettings();
	const kv = new MemoryPluginKv();
	const deps: SourceDeps = {
		sources: new MemoryKv<SourceRow>(),
		jobs: new MemoryKv<Job>(),
		settings,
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
		context: {
			kv,
			settings,
			siteUrl: "https://shop.example.org",
			settingKeys: new Set(opts.settingKeys ?? []),
			storage,
		},
	};
	const files = () => [...storage.files.keys()].sort();
	return { deps, fake, clock, storage, files, settings, kv };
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
				status: 503,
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

		// Without a status a provider's fetch error is a 503, like a failed download (Ruling 28).
		fake.behave.fetch = async () => {
			throw new ProviderError("UPSTREAM", "Upstream failed");
		};
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({ code: "UPSTREAM", status: 503 });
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
			503,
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
				status: 503,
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
		const failed = new ServiceError("PROVIDER_FAILED", "The source provider failed", 503);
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

	it("providerRegistry refuses a choice field without choices.route", () => {
		const { provider } = fakeProvider();
		const withFields = (fields: unknown[], extra: Record<string, unknown> = {}) =>
			({ ...provider, kind: "x", form: { label: "X", fields, ...extra } }) as SourceProvider;
		const token = { name: "token", label: "Token", type: "secret" };
		expect(() =>
			providerRegistry([withFields([token, { name: "base", label: "Base", type: "choice" }])]),
		).toThrow('fluximporter: source provider "x": the choice field "base" needs choices.route');
		expect(() =>
			providerRegistry([
				withFields([{ name: "base", label: "Base", type: "choice", choices: { route: "" } }]),
			]),
		).toThrow('fluximporter: source provider "x": the choice field "base" needs choices.route');
		expect(() =>
			providerRegistry([
				withFields([
					{ name: "base", label: "Base", type: "choice", choices: { route: "../sources/list" } },
				]),
			]),
		).toThrow(
			'fluximporter: source provider "x": the choice field "base" has a route that isn\'t a plugin route name',
		);
		expect(() =>
			providerRegistry([
				withFields([
					token,
					{
						name: "base",
						label: "Base",
						type: "choice",
						choices: { route: "pro/airtable/bases", after: ["tokn"] },
					},
				]),
			]),
		).toThrow(
			'fluximporter: source provider "x": the choice field "base" waits for "tokn", which isn\'t a field of its form',
		);
		expect(() =>
			providerRegistry([
				withFields([
					{
						name: "row",
						label: "Row",
						type: "choice",
						choices: { route: "pro/rows", valueType: "date" },
					},
				]),
			]),
		).toThrow(
			'fluximporter: source provider "x": the choice field "row" has a valueType other than "text" or "number"',
		);
		expect(() => providerRegistry([withFields([token], { format: "yaml" })])).toThrow(
			'fluximporter: source provider "x": its form\'s format "yaml" isn\'t a source format',
		);
		// A well-formed choice field and format pass.
		const form: ProviderForm = {
			label: "X",
			format: "jsonl",
			suggest: { key: "_id", referenceMatch: "key" },
			fields: [
				{ name: "token", label: "Token", type: "secret" },
				{
					name: "base",
					label: "Base",
					type: "choice",
					choices: { route: "pro/airtable/bases", after: ["token"], valueType: "text" },
				},
			],
		};
		expect(providerRegistry([{ ...provider, kind: "x", form }]).get("x")?.form).toBe(form);
	});

	it("providerRegistry takes any-one-of lists in choices.after and refuses malformed ones", () => {
		const { provider } = fakeProvider();
		const sheets = (after: unknown) =>
			({
				...provider,
				kind: "x",
				form: {
					label: "X",
					fields: [
						{ name: "spreadsheet", label: "Spreadsheet", type: "text" },
						{ name: "tab", label: "Tab", type: "choice", choices: { route: "pro/tabs", after } },
						{ name: "serviceAccountKey", label: "Service account key", type: "secret-textarea" },
						{ name: "apiKey", label: "API key", type: "secret" },
					],
				},
			}) as SourceProvider;
		expect(() =>
			providerRegistry([sheets(["spreadsheet", ["serviceAccountKey", "apiKey"]])]),
		).not.toThrow();
		expect(() => providerRegistry([sheets([["apiKey"]])])).not.toThrow();
		expect(() => providerRegistry([sheets(["spreadsheet", []])])).toThrow(
			'fluximporter: source provider "x": the choice field "tab" has an empty list in choices.after',
		);
		for (const after of [
			[1],
			["spreadsheet", ["apiKey", 2]],
			[["apiKey", ["serviceAccountKey"]]],
			"spreadsheet",
		]) {
			expect(() => providerRegistry([sheets(after)])).toThrow(
				'fluximporter: source provider "x": the choice field "tab" has choices.after that isn\'t a list of field names and lists of field names',
			);
		}
		expect(() => providerRegistry([sheets(["spreadsheet", ["apiKey", "apikey"]])])).toThrow(
			'fluximporter: source provider "x": the choice field "tab" waits for "apikey", which isn\'t a field of its form',
		);
		expect(() => providerRegistry([sheets([["tab", "apiKey"]])])).toThrow(
			'fluximporter: source provider "x": the choice field "tab" waits for "tab", which isn\'t a field of its form',
		);
	});

	it("refuses a choice field with both route and options", () => {
		const { provider } = fakeProvider();
		const choice = (choices: unknown) =>
			({
				...provider,
				kind: "x",
				form: {
					label: "X",
					fields: [
						{ name: "endpoint", label: "Endpoint", type: "text" },
						{ name: "paging", label: "Paging", type: "choice", choices },
					],
				},
			}) as SourceProvider;
		const prefix = 'fluximporter: source provider "x": the choice field "paging"';
		const OPTIONS = [
			{ value: "none", label: "None" },
			{ value: "cursor", label: "Relay cursor" },
		];
		expect(() => providerRegistry([choice({ route: "pro/pages", options: OPTIONS })])).toThrow(
			`${prefix} needs exactly one of choices.route and choices.options`,
		);
		expect(() => providerRegistry([choice({})])).toThrow(`${prefix} needs choices.route`);
		// Static options: 1 to 50 items, each value of the field's value type and given once.
		expect(() => providerRegistry([choice({ options: OPTIONS })])).not.toThrow();
		expect(() =>
			providerRegistry([choice({ options: OPTIONS, after: ["endpoint"], allowOther: true })]),
		).not.toThrow();
		expect(() =>
			providerRegistry([
				choice({
					valueType: "number",
					options: [
						{ value: 1, label: "Row 1" },
						{ value: 2, label: "Row 2" },
					],
				}),
			]),
		).not.toThrow();
		const fifty = Array.from({ length: 50 }, (_, i) => ({ value: `v${i}`, label: `V ${i}` }));
		expect(() => providerRegistry([choice({ options: fifty })])).not.toThrow();
		for (const options of [[], [...fifty, { value: "v50", label: "V 50" }], "none", null]) {
			expect(() => providerRegistry([choice({ options })]), JSON.stringify(options)).toThrow(
				`${prefix} has choices.options that isn't a list of 1 to 50 items`,
			);
		}
		for (const option of [
			{ value: "a" },
			{ value: "a", label: 1 },
			{ value: "a", label: "" },
			{ label: "A" },
			{ value: true, label: "A" },
			{ value: 1, label: "A" },
			{ value: "a\u0000b", label: "A" },
			"a",
			null,
		]) {
			expect(
				() => providerRegistry([choice({ options: [option] })]),
				JSON.stringify(option),
			).toThrow(`${prefix} has an option that isn't { value: text, label: text }`);
		}
		for (const option of [
			{ value: "1", label: "A" },
			{ value: 1.5, label: "A" },
			{ value: Number.NaN, label: "A" },
		]) {
			expect(
				() => providerRegistry([choice({ valueType: "number", options: [option] })]),
				JSON.stringify(option),
			).toThrow(`${prefix} has an option that isn't { value: whole number, label: text }`);
		}
		expect(() =>
			providerRegistry([
				choice({
					options: [
						{ value: "cursor", label: "A" },
						{ value: "cursor", label: "B" },
					],
				}),
			]),
		).toThrow(`${prefix} gives the option value "cursor" twice`);
		expect(() => providerRegistry([choice({ options: OPTIONS, allowOther: "yes" })])).toThrow(
			`${prefix} has a choices.allowOther that isn't true or false`,
		);
	});

	it("checks a form's suggest.html: a list of keys", () => {
		const { provider } = fakeProvider();
		const hinted = (suggest: unknown) =>
			({
				...provider,
				kind: "x",
				form: { label: "X", fields: [], suggest },
			}) as SourceProvider;
		expect(() => providerRegistry([hinted({ html: ["_content"] })])).not.toThrow();
		expect(() => providerRegistry([hinted({ key: "_id", html: [] })])).not.toThrow();
		const many = (n: number) => Array.from({ length: n }, (_, i) => `k${i}`);
		expect(() => providerRegistry([hinted({ html: many(1000) })])).not.toThrow();
		for (const html of ["_content", [""], [1], ["a".repeat(1025)], null, many(1001)]) {
			expect(() => providerRegistry([hinted({ html })]), JSON.stringify(html)).toThrow(
				"fluximporter: source provider \"x\": its form's suggest.html isn't a list of at most 1000 keys of 1 to 1024 characters",
			);
		}
	});

	it("refuses a suggest.translationOf that isn't a 1-256 character string at registration", () => {
		const { provider } = fakeProvider();
		const hinted = (suggest: unknown) =>
			({
				...provider,
				kind: "contentful",
				form: { label: "Contentful", fields: [], suggest },
			}) as SourceProvider;
		for (const translationOf of ["_id", "_translationOf", "a".repeat(256)]) {
			expect(() => providerRegistry([hinted({ key: "_id", translationOf })])).not.toThrow();
		}
		for (const translationOf of ["", "a".repeat(257), 5, null, ["_id"]]) {
			expect(
				() => providerRegistry([hinted({ translationOf })]),
				JSON.stringify(translationOf),
			).toThrow(
				"fluximporter: source provider \"contentful\": its form's suggest.translationOf isn't a key of 1 to 256 characters",
			);
		}
	});

	it("caps the sources/create and sources/update bodies at 256 KiB", () => {
		const plugin = createPlugin({}, {});
		expect(SOURCE_BODY_MAX_BYTES).toBe(256 * 1024);
		for (const name of ["sources/create", "sources/update"]) {
			expect(plugin.routes[name]!.request).toEqual({ body: "json", maxBytes: 256 * 1024 });
		}
	});
});

/** A fetch that stages `body` and returns it as changed, with `pin` when given. */
function stagingFetch(body: string, pin?: Record<string, string>): SourceProvider["fetch"] {
	return async (input) => {
		const staged = await input.stage(new TextEncoder().encode(body));
		return {
			changed: true,
			fetch: { at: AT, status: 200, ...staged },
			...(pin === undefined ? {} : { pin }),
		};
	};
}

describe("provider context", () => {
	it("hands the provider the site URL, kv and settings", async () => {
		const { deps, fake, settings } = setup({ settingKeys: ["licenceKey"] });
		settings.put("licenceKey", "FLUX-1234");
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		let seen: { context: ProviderContext; licence: unknown } | undefined;
		fake.behave.fetch = async (input) => {
			seen = { context: input.context, licence: await input.context.settings.get("licenceKey") };
			await input.context.kv.set("cursor", 7);
			return stagingFetch("x")(input);
		};
		await fetchSource(deps, "S1");
		expect(seen?.context.siteUrl).toBe("https://shop.example.org");
		expect(seen?.licence).toBe("FLUX-1234");
		expect(await seen?.context.kv.get("cursor")).toBe(7);
	});

	it("gives every provider the extension's one kv namespace, never the core's keys", async () => {
		const seen: unknown[] = [];
		const reader = (kind: string): SourceProvider => ({
			...fakeProvider().provider,
			kind,
			fetch: async (input) => {
				const { kv } = input.context;
				seen.push(
					await kv.get("ai:usage"),
					await kv.get("settings:credentials"),
					await kv.get(":settings:credentials"),
					await kv.get("../settings:credentials"),
					await kv.get("cursor"),
				);
				await kv.set("cursor", kind);
				seen.push(await kv.list(), await kv.delete("ai:usage"));
				return stagingFetch("x")(input);
			},
		});
		const { deps, kv } = setup({ providers: [reader("fake"), reader("other")] });
		await kv.set("ai:usage", { count: 3 });
		await kv.set("settings:credentials", "{}");
		await createSource(deps, { name: "A", kind: "fake", config: { body: "x" } });
		await createSource(deps, { name: "B", kind: "other", config: { body: "x" } });
		await fetchSource(deps, "S1");
		await fetchSource(deps, "S2");
		// The second kind reads what the first wrote: one namespace per extension.
		expect(seen).toEqual([
			null,
			null,
			null,
			null,
			null,
			[{ key: "cursor", value: "fake" }],
			false,
			null,
			null,
			null,
			null,
			"fake",
			[{ key: "cursor", value: "other" }],
			false,
		]);
		expect([...kv.values.keys()].sort()).toEqual([
			"ai:usage",
			"ext:cursor",
			"settings:credentials",
		]);
		expect(await kv.get("ai:usage")).toEqual({ count: 3 });
	});

	it("extensionKv reaches the keys a provider sees through context.kv", async () => {
		const { deps, fake, kv } = setup();
		await extensionKv({ kv }).set("state:pro-licence", { status: "ok" });
		expect(await kv.get("ext:state:pro-licence")).toEqual({ status: "ok" });
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		let read: unknown;
		fake.behave.fetch = async (input) => {
			read = await input.context.kv.get("state:pro-licence");
			await input.context.kv.set("state:pro-licence", { status: "revoked" });
			return stagingFetch("x")(input);
		};
		await fetchSource(deps, "S1");
		expect(read).toEqual({ status: "ok" });
		expect(await extensionKv({ kv }).get("state:pro-licence")).toEqual({ status: "revoked" });
		expect(await extensionKv({ kv }).list("state:")).toEqual([
			{ key: "state:pro-licence", value: { status: "revoked" } },
		]);
	});

	it("answers only the settings an extension declared, and rejects any other key", async () => {
		const { deps, fake, settings } = setup({ settingKeys: ["licenceKey"] });
		settings.put("licenceKey", "FLUX-1234");
		settings.put("aiApiKey", "sk-s3cret");
		await setCredential(settings, "sftp-pass", {
			kind: "header",
			header: "X-Key",
			value: "s3cret",
		});
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		const outcomes: unknown[] = [];
		fake.behave.fetch = async (input) => {
			for (const key of ["licenceKey", "credentials", "aiApiKey", "retentionDays"]) {
				outcomes.push(
					await input.context.settings.get(key).then(
						(value) => ({ value }),
						(e: Error) => ({ error: e.message }),
					),
				);
			}
			return stagingFetch("x")(input);
		};
		await fetchSource(deps, "S1");
		const refused = (key: string) => ({
			error: `fluximporter: a source provider can read only the settings an extension declares, not "${key}"`,
		});
		expect(outcomes).toEqual([
			{ value: "FLUX-1234" },
			refused("credentials"),
			refused("aiApiKey"),
			refused("retentionDays"),
		]);
	});
});

describe("provider pins", () => {
	it("stores a provider's pin in config once", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		fake.behave.fetch = stagingFetch("x", { hostKey: "SHA256:abc" });
		await fetchSource(deps, "S1");
		const row = await getSource(deps, "S1");
		expect(row.config).toEqual({ body: "x", hostKey: "SHA256:abc" });
		expect(row.lastFetch).toMatchObject({ sha256: sha("x") });
		// The next fetch gets the pinned key in its config.
		await fetchSource(deps, "S1");
		expect(fake.calls.at(-1)?.config).toEqual({ body: "x", hostKey: "SHA256:abc" });
	});

	it("never replaces a stored pin", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		fake.behave.fetch = stagingFetch("x", { hostKey: "SHA256:abc" });
		await fetchSource(deps, "S1");
		fake.behave.fetch = stagingFetch("x", { hostKey: "SHA256:other" });
		await fetchSource(deps, "S1");
		expect((await getSource(deps, "S1")).config?.hostKey).toBe("SHA256:abc");
	});

	it("re-parses the config with the pin and drops a pin parseConfig refuses", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		// parseConfig keeps only the keys it knows.
		fake.behave.fetch = stagingFetch("x", { evil: "1", hostKey: "SHA256:abc" });
		await fetchSource(deps, "S1");
		expect((await getSource(deps, "S1")).config).not.toHaveProperty("evil");
		expect((await getSource(deps, "S1")).config).toEqual({ body: "x", hostKey: "SHA256:abc" });
		// parseConfig refuses the merged config: the pin is dropped and the fetch still succeeds.
		await createSource(deps, { name: "Other", kind: "fake", config: { body: "x" } });
		fake.behave.fetch = stagingFetch("y", { hostKey: "not-a-fingerprint" });
		const result = await fetchSource(deps, "S2");
		const row = await getSource(deps, "S2");
		expect(row.config).toEqual({ body: "x" });
		expect(row.lastFetch?.uploadId).toBe(result.uploadId);
		expect(row.lastError).toBeUndefined();
	});

	it("never pins the core's credentials map, and ignores a pin that is not a map of strings", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		for (const pin of [
			{ credentials: "sftp-pass" },
			{ hostKey: 1 },
			["SHA256:abc"],
			"SHA256:abc",
		]) {
			fake.behave.fetch = stagingFetch("x", pin as never);
			await fetchSource(deps, "S1");
			expect((await getSource(deps, "S1")).config, JSON.stringify(pin)).toEqual({ body: "x" });
		}
		fake.behave.fetch = stagingFetch("x", { hostKey: "SHA256:abc" });
		await fetchSource(deps, "S1");
		expect((await getSource(deps, "S1")).config).toEqual({ body: "x", hostKey: "SHA256:abc" });
	});

	it("stores a pin carried by a thrown error, and leaves lastFetch unchanged", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		await fetchSource(deps, "S1");
		const before = (await getSource(deps, "S1")).lastFetch;
		fake.behave.fetch = async () => {
			throw new ProviderError("NOT_FOUND", "No such file", 404, { pin: { hostKey: "SHA256:abc" } });
		};
		await expect(fetchSource(deps, "S1")).rejects.toEqual(
			new ServiceError("NOT_FOUND", "No such file", 404),
		);
		const row = await getSource(deps, "S1");
		expect(row.config).toEqual({ body: "x", hostKey: "SHA256:abc" });
		expect(row.lastFetch).toEqual(before);
		expect(row.lastError).toMatchObject({ code: "NOT_FOUND" });

		// Any thrown error's pin counts (another copy's ProviderError, a plain error); the stored
		// pin is never replaced.
		const plain = Object.assign(new Error("auth"), { pin: { hostKey: "SHA256:other" } });
		fake.behave.fetch = async () => {
			throw plain;
		};
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({ code: "PROVIDER_FAILED" });
		expect((await getSource(deps, "S1")).config?.hostKey).toBe("SHA256:abc");

		await updateSource(deps, { id: "S1", config: { body: "x" } });
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({ code: "PROVIDER_FAILED" });
		const after = await getSource(deps, "S1");
		expect(after.config).toEqual({ body: "x", hostKey: "SHA256:other" });
		expect(after.lastFetch).toBeUndefined();
	});

	it("stores no pin from a result that does not check out", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		fake.behave.fetch = async (input) => {
			const staged = await input.stage(new TextEncoder().encode("x"));
			return {
				changed: true,
				fetch: { at: AT, status: 200, ...staged, bytes: 999 },
				pin: { hostKey: "SHA256:abc" },
			};
		};
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({ code: "PROVIDER_BAD_RESULT" });
		expect((await getSource(deps, "S1")).config).toEqual({ body: "x" });
		// The same pin on a result that checks out is stored.
		fake.behave.fetch = stagingFetch("x", { hostKey: "SHA256:abc" });
		await fetchSource(deps, "S1");
		expect((await getSource(deps, "S1")).config).toEqual({ body: "x", hostKey: "SHA256:abc" });
	});
});

describe("pins and schedules", () => {
	it("records the pinned keys and leaves them out of the schedule pin", async () => {
		const { deps, fake } = setup();
		const row = await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		const armed = await sourcePinOf(row);
		fake.behave.fetch = stagingFetch("x", { hostKey: "SHA256:abc" });
		await fetchSource(deps, "S1");
		const pinned = await getSource(deps, "S1");
		expect(pinned.pinnedKeys).toEqual(["hostKey"]);
		expect(await sourcePinOf(pinned)).toBe(armed);

		// Forget, then the next fetch pins again: the schedule pin never moves.
		const forgotten = await updateSource(deps, { id: "S1", config: { body: "x" } });
		expect(forgotten).not.toHaveProperty("pinnedKeys");
		expect(await sourcePinOf(forgotten)).toBe(armed);
		fake.behave.fetch = stagingFetch("x", { hostKey: "SHA256:new" });
		await fetchSource(deps, "S1");
		const repinned = await getSource(deps, "S1");
		expect(repinned.config).toEqual({ body: "x", hostKey: "SHA256:new" });
		expect(await sourcePinOf(repinned)).toBe(armed);

		// A rename or an unchanged config keeps the pinned keys.
		const renamed = await updateSource(deps, {
			id: "S1",
			name: "Sheet 2",
			config: { body: "x", hostKey: "SHA256:new" },
		});
		expect(renamed.pinnedKeys).toEqual(["hostKey"]);
	});

	it("moves the schedule pin when a user edits a key, pinned or not", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		fake.behave.fetch = stagingFetch("x", { hostKey: "SHA256:abc" });
		await fetchSource(deps, "S1");
		const pinned = await getSource(deps, "S1");
		const armed = await sourcePinOf(pinned);

		const edited = await updateSource(deps, {
			id: "S1",
			config: { body: "y", hostKey: "SHA256:abc" },
		});
		expect(edited.pinnedKeys).toEqual(["hostKey"]);
		expect(await sourcePinOf(edited)).not.toBe(armed);

		// A user's own value for a pinned key is no longer the core's pin.
		const own = await updateSource(deps, {
			id: "S1",
			config: { body: "x", hostKey: "SHA256:mine" },
		});
		expect(own).not.toHaveProperty("pinnedKeys");
		expect(await sourcePinOf(own)).not.toBe(armed);
	});
});

describe("provider fetch edges", () => {
	it("deletes the file of a stage still in flight when fetch settled", async () => {
		for (const outcome of ["unchanged", "throws"] as const) {
			const { deps, fake, files } = setup();
			await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
			const first = await fetchSource(deps, "S1");
			let release = () => {};
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			let late: Promise<unknown> = Promise.resolve();
			fake.behave.fetch = async (input) => {
				const body = new ReadableStream<Uint8Array>({
					async pull(controller) {
						await gate;
						controller.enqueue(new TextEncoder().encode("late"));
						controller.close();
					},
				});
				late = input.stage(body, 4);
				late.catch(() => {});
				if (outcome === "throws") throw new ProviderError("UPSTREAM", "Upstream failed");
				return { changed: false, fetch: input.previous! };
			};
			await fetchSource(deps, "S1").catch(() => {});
			release();
			await expect(late, outcome).rejects.toThrow(
				"fetch() settled before stage() finished; the staged file was deleted",
			);
			expect(files(), outcome).toEqual([uploadKey(first.uploadId)]);
		}
	});

	it("does not blame the provider when the core cannot copy its input", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		const broken = { ...deps, limits: { ...deps.limits, onProgress: () => {} } as never };
		const error = (await fetchSource(broken, "S1").catch((e: unknown) => e)) as Error;
		expect(error).not.toBeInstanceOf(ServiceError);
		expect(error.name).toBe("DataCloneError");
		expect(fake.calls).toEqual([]);
		expect((await getSource(deps, "S1")).lastError).toBeUndefined();
	});

	it("types config, previous and limits as readonly", () => {
		const mutate = (input: ProviderFetchInput) => {
			// @ts-expect-error config is Readonly
			input.config.body = "x";
			// @ts-expect-error limits is Readonly
			input.limits.maxBytes = 1;
			// @ts-expect-error previous is Readonly
			if (input.previous) input.previous.sha256 = "x";
		};
		expect(mutate).toBeTypeOf("function");
	});
});

describe("fetch warnings (connectors.md D49)", () => {
	it("keeps a provider's warnings on the fetch and the source, not in state or previous", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Shop", kind: "fake", config: { body: "x" } });
		fake.behave.fetch = async (input) => ({
			...(await stagingFetch("x")(input)),
			warnings: [
				"Shopify answered with API version 2027-01, not 2026-10: update Flux Importer Pro",
			],
		});
		const first = await fetchSource(deps, "S1");
		expect(first.warnings).toEqual([
			"Shopify answered with API version 2027-01, not 2026-10: update Flux Importer Pro",
		]);
		const row = await getSource(deps, "S1");
		expect(row.lastFetch?.warnings).toEqual(first.warnings);
		expect(row.lastFetch).not.toHaveProperty("state");
		// The next fetch's previous doesn't carry them, and an unchanged fetch keeps its own.
		let previous: unknown;
		fake.behave.fetch = async (input) => {
			previous = input.previous;
			return { changed: false, fetch: input.previous!, warnings: ["Collection a has more"] };
		};
		const second = await fetchSource(deps, "S1");
		expect(previous).not.toHaveProperty("warnings");
		expect(second).toMatchObject({ changed: false, warnings: ["Collection a has more"] });
		expect((await getSource(deps, "S1")).lastFetch?.warnings).toEqual(["Collection a has more"]);
		// A fetch without any drops the previous fetch's.
		fake.behave.fetch = async (input) => ({ changed: false, fetch: input.previous! });
		const third = await fetchSource(deps, "S1");
		expect(third).not.toHaveProperty("warnings");
		expect((await getSource(deps, "S1")).lastFetch).not.toHaveProperty("warnings");
	});

	it("keeps at most 20, each cut to 500 characters, and only non-empty text", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Shop", kind: "fake", config: { body: "x" } });
		const many = Array.from({ length: 25 }, (_, i) => `warning ${i}`);
		fake.behave.fetch = async (input) =>
			({
				...(await stagingFetch("x")(input)),
				warnings: ["a".repeat(600), 7, "", null, ...many],
			}) as never;
		const { warnings } = await fetchSource(deps, "S1");
		expect(warnings).toHaveLength(20);
		expect(warnings?.[0]).toBe("a".repeat(500));
		expect(warnings?.[1]).toBe("warning 0");
		expect(warnings?.[19]).toBe("warning 18");
		// Cut by code point, as WordPress's mb_substr cuts: no half of a surrogate pair is left.
		fake.behave.fetch = async (input) =>
			({ ...(await stagingFetch("z")(input)), warnings: ["😀".repeat(600)] }) as never;
		expect((await fetchSource(deps, "S1")).warnings).toEqual(["😀".repeat(500)]);
		// A list that isn't one gives none, and never fails the fetch.
		fake.behave.fetch = async (input) =>
			({ ...(await stagingFetch("y")(input)), warnings: "Collection a" }) as never;
		expect(await fetchSource(deps, "S1")).not.toHaveProperty("warnings");
	});
});

/** A stream's bytes as text. */
async function textOf(stream: ReadableStream<Uint8Array> | null): Promise<string | null> {
	return stream === null ? null : new Response(stream).text();
}

describe("extension inputs (connectors.md section 4.2, Wave 3 design sections 3.1-3.3)", () => {
	it("readPrevious answers the previous staged bytes, and null without previous", async () => {
		const { deps, fake } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "a,b\n1,2" } });
		const seen: (string | null)[] = [];
		fake.behave.fetch = async (input) => {
			seen.push(await textOf(await input.readPrevious()));
			return stagingFetch(String(input.config.body))(input);
		};
		// The first fetch has no previous.
		await fetchSource(deps, "S1");
		// The second reads the first's file.
		await fetchSource(deps, "S1");
		// With force there is no previous, so nothing to read.
		await fetchSource(deps, "S1", true);
		expect(seen).toEqual([null, "a,b\n1,2", null]);
	});

	it("readPrevious answers null when the previous file is gone, and can read it twice", async () => {
		const { deps, fake, storage } = setup();
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x,y" } });
		await fetchSource(deps, "S1");
		const seen: (string | null)[] = [];
		fake.behave.fetch = async (input) => {
			seen.push(await textOf(await input.readPrevious()));
			seen.push(await textOf(await input.readPrevious()));
			storage.files.delete(uploadKey(input.previous!.uploadId));
			seen.push(await textOf(await input.readPrevious()));
			return stagingFetch("x,y")(input);
		};
		await fetchSource(deps, "S1");
		expect(seen).toEqual(["x,y", "x,y", null]);
	});

	it("a provider's totalMs becomes limits.totalMs, and 270001 is refused at registration", async () => {
		const plain = fakeProvider();
		const notion = fakeProvider();
		const slow: SourceProvider = { ...notion.provider, kind: "slow", totalMs: 240_000 };
		const { deps } = setup({ providers: [plain.provider, slow] });
		const limits: number[] = [];
		const record: SourceProvider["fetch"] = async (input) => {
			limits.push(input.limits.totalMs);
			return stagingFetch("x")(input);
		};
		plain.behave.fetch = record;
		notion.behave.fetch = record;
		await createSource(deps, { name: "Plain", kind: "fake", config: { body: "x" } });
		await createSource(deps, { name: "Notion", kind: "slow", config: { body: "x" } });
		await fetchSource(deps, "S1");
		await fetchSource(deps, "S2");
		expect(limits).toEqual([120_000, 240_000]);
		// The core's own limits are untouched.
		expect(deps.limits.totalMs).toBe(120_000);

		expect(PROVIDER_TOTAL_MS_MAX).toBe(270_000);
		const declaring = (totalMs: unknown) =>
			({ ...fakeProvider().provider, kind: "x", totalMs }) as SourceProvider;
		expect(() => providerRegistry([declaring(270_000)])).not.toThrow();
		expect(() => providerRegistry([declaring(120_000)])).not.toThrow();
		for (const bad of [270_001, 119_999, 0, -1, 150_000.5, Number.NaN, Infinity, "240000", null]) {
			expect(() => providerRegistry([declaring(bad)]), String(bad)).toThrow(
				'fluximporter: source provider "x" declares a totalMs of',
			);
		}
		expect(() => providerRegistry([declaring(270_001)])).toThrow(
			'fluximporter: source provider "x" declares a totalMs of 270001; it must be a whole number of milliseconds from 120000 to 270000',
		);
	});

	it("refuses a refreshAttachment that isn't a function, and keeps one that is", () => {
		const { provider } = fakeProvider();
		expect(() =>
			providerRegistry([{ ...provider, kind: "x", refreshAttachment: "no" } as never]),
		).toThrow('fluximporter: source provider "x" has a refreshAttachment that isn\'t a function');
		const refreshAttachment: NonNullable<SourceProvider["refreshAttachment"]> = async (input) =>
			input.refresh === "ok" ? { url: "https://files.example/a.png" } : null;
		const registry = providerRegistry([{ ...provider, kind: "x", refreshAttachment }]);
		expect(registry.get("x")?.refreshAttachment).toBe(refreshAttachment);
	});

	it("refuses a downloadHeaders that isn't a function, and keeps one that is (Wave 7)", () => {
		const { provider } = fakeProvider();
		for (const bad of ["no", 1, {}, null]) {
			expect(() =>
				providerRegistry([{ ...provider, kind: "x", downloadHeaders: bad } as never]),
			).toThrow('fluximporter: source provider "x" has a downloadHeaders that isn\'t a function');
		}
		const downloadHeaders: NonNullable<SourceProvider["downloadHeaders"]> = async (input) =>
			input.origin === "https://pim.example.com" ? { authorization: "Basic dGVzdA" } : null;
		const registry = providerRegistry([{ ...provider, kind: "x", downloadHeaders }]);
		expect(registry.get("x")?.downloadHeaders).toBe(downloadHeaders);
	});

	it("gives the provider a guarded fetch over the core's net options", async () => {
		const { deps, fake } = setup();
		const sent: { url: string; init: RequestInit }[] = [];
		deps.net = {
			allowPrivateNetwork: false,
			resolver: async (host) => (host === "minio.example" ? ["10.0.0.5"] : ["93.184.215.14"]),
			fetch: async (input, init) => {
				sent.push({ url: String(input), init: init ?? {} });
				return new Response(null, { status: 302, headers: { location: "http://10.0.0.5/" } });
			},
		};
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		const seen: unknown[] = [];
		fake.behave.fetch = async (input) => {
			const res = await input.context.fetch("https://api.example/graphql", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			});
			seen.push(res.status);
			seen.push(
				await input.context
					.fetch("https://minio.example/bucket", { method: "GET", headers: {} })
					.catch((e: { code?: unknown }) => e.code),
			);
			return stagingFetch("x")(input);
		};
		await fetchSource(deps, "S1");
		expect(seen).toEqual([302, "URL_BLOCKED"]);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.init.redirect).toBe("manual");
	});

	it("lets the guarded fetch reach a private address when the site allows private networks", async () => {
		const { deps, fake } = setup();
		let calls = 0;
		deps.net = {
			allowPrivateNetwork: true,
			resolver: async () => ["10.0.0.5"],
			fetch: async () => {
				calls++;
				return new Response("ok");
			},
		};
		await createSource(deps, { name: "Sheet", kind: "fake", config: { body: "x" } });
		fake.behave.fetch = async (input) => {
			await input.context.fetch("http://localhost:9000/bucket", { method: "GET", headers: {} });
			return stagingFetch("x")(input);
		};
		await fetchSource(deps, "S1");
		expect(calls).toBe(1);
	});
});

/**
 * A provider of kind `wxr` with a file field (connectors.md §2.8): its config is
 * `{ file?: object, other?: string }`, kept as given; a fetch stages the file's bytes.
 */
function fileProvider() {
	const seen: string[] = [];
	const behave: { fetch?: SourceProvider["fetch"] } = {};
	const provider: SourceProvider = {
		kind: "wxr",
		form: {
			label: "WordPress export",
			fields: [
				{ name: "file", label: "Export file", type: "file", accept: [".xml"] },
				{ name: "other", label: "Other", type: "text" },
			],
		},
		parseConfig(config) {
			const { file, other } = (config ?? {}) as Record<string, unknown>;
			return {
				...(file === undefined ? {} : { file }),
				...(other === undefined ? {} : { other }),
			};
		},
		async fetch(input) {
			if (behave.fetch) return behave.fetch(input);
			const text = await new Response(await input.readFile("file")).text();
			seen.push(text);
			return stagingFetch(text)(input);
		},
	};
	return { provider, seen, behave };
}

/** Stages `text` as a file field's upload, as the upload route does. */
async function staged(storage: FakeStorage, text: string, name = "export.xml") {
	const file = await stageFileUpload(storage, streamOf(text), {
		name,
		maxBytes: 1000,
		now: new Date(AT),
	});
	if (file === null) throw new Error("nothing staged");
	return file;
}

describe("file fields (connectors.md §2.8 and §4.2, Wave 5)", () => {
	it("refuses a file field without accept, or with an entry that isn't an extension", () => {
		const withField = (field: Record<string, unknown>): SourceProvider => ({
			...fakeProvider().provider,
			form: { label: "X", fields: [{ name: "file", label: "File", ...field } as never] },
		});
		for (const accept of [
			undefined,
			[],
			["xml"],
			[".XML"],
			[".abcdefghijk"],
			[".x-y"],
			Array.from({ length: 11 }, (_, i) => `.e${i}`),
		]) {
			expect(() =>
				providerRegistry([withField({ type: "file", ...(accept ? { accept } : {}) })]),
			).toThrow(/accept/);
		}
		expect(() =>
			providerRegistry([withField({ type: "file", accept: [".xml", ".wxr", ".a1"] })]),
		).not.toThrow();
	});

	it("stores the staged upload's id, name, bytes and sha256 under the field", async () => {
		const wxr = fileProvider();
		const { deps, storage } = setup({ providers: [wxr.provider] });
		const file = await staged(storage, "<rss/>", "Blog.WordPress.XML");
		const row = await createSource(deps, { name: "Blog", kind: "wxr", config: { file } });
		expect(row.config).toEqual({
			file: {
				uploadId: file.uploadId,
				name: "Blog.WordPress.XML",
				bytes: 6,
				sha256: sha("<rss/>"),
			},
		});
		expect((await getSource(deps, row.id)).config?.file).toEqual(row.config?.file);
		// A form's file field is never required by the core.
		await expect(
			createSource(deps, { name: "Empty", kind: "wxr", config: {} }),
		).resolves.toMatchObject({ config: {} });
	});

	it("refuses a file value no file field staged, or one that doesn't match its record", async () => {
		const wxr = fileProvider();
		const { deps, storage } = setup({ providers: [wxr.provider] });
		const file = await staged(storage, "<rss/>");
		// An upload staged another way (a fetch's output, the wizard's file) has no record.
		const other = await stageUpload(storage, streamOf("<rss/>"), 1000);
		const bad = [
			{ ...file, uploadId: other.uploadId },
			{ ...file, bytes: 7 },
			{ ...file, sha256: sha("other") },
			{ ...file, name: "renamed.xml" },
			{ ...file, extra: true },
			"not a file",
		];
		for (const value of bad) {
			await expect(
				createSource(deps, { name: "Blog", kind: "wxr", config: { file: value } }),
			).rejects.toMatchObject({ code: "BAD_CONFIG", status: 400 });
		}
		// A name outside the field's accept is refused too.
		const csv = await staged(storage, "a,b", "export.csv");
		await expect(
			createSource(deps, { name: "Blog", kind: "wxr", config: { file: csv } }),
		).rejects.toMatchObject({ code: "BAD_CONFIG", status: 400, message: /\.xml/ });
		expect((await deps.sources.query({ limit: 10 })).items).toEqual([]);
	});

	it("refuses an unsaved upload staged over 24 hours ago, but keeps one the source already names", async () => {
		const wxr = fileProvider();
		const { deps, storage, clock } = setup({ providers: [wxr.provider] });
		const kept = await staged(storage, "<rss>kept</rss>");
		const late = await staged(storage, "<rss>late</rss>");
		await createSource(deps, { name: "Blog", kind: "wxr", config: { file: kept } });
		clock.t += UNSAVED_FILE_MS + 1;
		// The retention's sweep may be deleting it: a save never names it.
		await expect(
			createSource(deps, { name: "Late", kind: "wxr", config: { file: late } }),
		).rejects.toMatchObject({ code: "BAD_CONFIG", status: 400 });
		await expect(updateSource(deps, { id: "S1", config: { file: late } })).rejects.toMatchObject({
			code: "BAD_CONFIG",
		});
		// The source's own file stays savable whatever its age.
		const saved = await updateSource(deps, { id: "S1", config: { file: kept, other: "y" } });
		expect(saved.config).toEqual({ file: kept, other: "y" });
	});

	it("readFile hands over the stored file chunk by chunk, never as one buffer", async () => {
		const wxr = fileProvider();
		const { deps, storage } = setup({ providers: [wxr.provider] });
		const file = await staged(storage, "<rss>abcd</rss>");
		await createSource(deps, { name: "Blog", kind: "wxr", config: { file } });
		const CHUNKS = 4;
		let produced = 0;
		const download = storage.download.bind(storage);
		storage.download = async (key, options) => {
			if (key !== uploadKey(file.uploadId)) return download(key, options);
			const body = new ReadableStream<Uint8Array>(
				{
					pull(controller) {
						produced++;
						controller.enqueue(new TextEncoder().encode(`chunk${produced};`));
						if (produced === CHUNKS) controller.close();
					},
				},
				{ highWaterMark: 0 },
			);
			return { body, contentType: "text/csv", size: file.bytes };
		};
		const seen: { first: string; producedThen: number; rest: string }[] = [];
		wxr.behave.fetch = async (input) => {
			const reader = (await input.readFile("file")).getReader();
			const first = await reader.read();
			const producedThen = produced;
			let rest = "";
			for (let r = await reader.read(); !r.done; r = await reader.read()) {
				rest += new TextDecoder().decode(r.value);
			}
			seen.push({ first: new TextDecoder().decode(first.value), producedThen, rest });
			return stagingFetch("x")(input);
		};
		await fetchSource(deps, "S1");
		expect(seen).toEqual([
			{ first: "chunk1;", producedThen: expect.any(Number), rest: "chunk2;chunk3;chunk4;" },
		]);
		// The first chunk arrived before the storage had produced the last one.
		expect(seen[0]!.producedThen).toBeLessThan(CHUNKS);
	});

	it("readFile answers the same bytes twice, and BAD_CONFIG for a field with no upload", async () => {
		const wxr = fileProvider();
		const { deps, storage } = setup({ providers: [wxr.provider] });
		const file = await staged(storage, "<rss>one</rss>");
		await createSource(deps, { name: "Blog", kind: "wxr", config: { file, other: "x" } });
		const seen: string[] = [];
		const refusals: unknown[] = [];
		wxr.behave.fetch = async (input) => {
			seen.push(await new Response(await input.readFile("file")).text());
			seen.push(await new Response(await input.readFile("file")).text());
			for (const field of ["other", "missing"]) {
				await input.readFile(field).catch((e: unknown) => refusals.push(e));
			}
			return stagingFetch("x")(input);
		};
		await fetchSource(deps, "S1");
		expect(seen).toEqual(["<rss>one</rss>", "<rss>one</rss>"]);
		expect(refusals).toEqual([
			new ServiceError("BAD_CONFIG", "Upload the file again", 400),
			new ServiceError("BAD_CONFIG", "Upload the file again", 400),
		]);
	});

	it("a fetch that needs a file that is gone fails with BAD_CONFIG, and one that doesn't call readFile runs", async () => {
		const wxr = fileProvider();
		const { deps, storage } = setup({ providers: [wxr.provider] });
		const file = await staged(storage, "<rss/>");
		await createSource(deps, { name: "Blog", kind: "wxr", config: { file } });
		storage.files.delete(uploadKey(file.uploadId));
		await expect(fetchSource(deps, "S1")).rejects.toEqual(
			new ServiceError("BAD_CONFIG", "Upload the file again", 400),
		);
		expect((await getSource(deps, "S1")).lastError).toMatchObject({ code: "BAD_CONFIG" });
		await createSource(deps, { name: "Rest", kind: "wxr", config: { other: "rest" } });
		wxr.behave.fetch = stagingFetch("rest");
		await expect(fetchSource(deps, "S2")).resolves.toMatchObject({ changed: true });
	});

	it("replacing the file deletes the old upload and its record, unless another source names it", async () => {
		const wxr = fileProvider();
		const { deps, storage, files } = setup({ providers: [wxr.provider] });
		const first = await staged(storage, "<rss>1</rss>");
		const second = await staged(storage, "<rss>2</rss>");
		await createSource(deps, { name: "Blog", kind: "wxr", config: { file: first } });
		await updateSource(deps, { id: "S1", config: { file: second } });
		expect(files()).toEqual(
			[uploadKey(second.uploadId), `fluximporter-file-${second.uploadId}.json`].sort(),
		);
		// Two sources may name one upload: replacing it in one keeps it for the other.
		await createSource(deps, { name: "Copy", kind: "wxr", config: { file: second } });
		const third = await staged(storage, "<rss>3</rss>");
		await updateSource(deps, { id: "S1", config: { file: third } });
		expect(await storage.exists(uploadKey(second.uploadId))).toBe(true);
		// Saving the same file again keeps it.
		await updateSource(deps, { id: "S1", config: { file: third, other: "x" } });
		expect(await storage.exists(uploadKey(third.uploadId))).toBe(true);
	});

	it("deleting the source deletes its file, unless another source names it", async () => {
		const wxr = fileProvider();
		const { deps, storage, files } = setup({ providers: [wxr.provider] });
		const file = await staged(storage, "<rss/>");
		await createSource(deps, { name: "Blog", kind: "wxr", config: { file } });
		await createSource(deps, { name: "Copy", kind: "wxr", config: { file } });
		await deleteSource(deps, "S1");
		expect(await storage.exists(uploadKey(file.uploadId))).toBe(true);
		await deleteSource(deps, "S2");
		expect(files()).toEqual([]);
	});

	it("context.readFile opens a staged upload, saved or not, and refuses any other", async () => {
		const wxr = fileProvider();
		const { deps, storage } = setup({ providers: [wxr.provider] });
		const context = providerContext(deps.context, deps.net);
		const file = await staged(storage, "<rss>unsaved</rss>");
		expect(await textOf(await context.readFile(file))).toBe("<rss>unsaved</rss>");
		expect(await textOf(await context.readFile(file))).toBe("<rss>unsaved</rss>");
		// Another source's staged fetch output, a forged size, and a file that is gone.
		await createSource(deps, { name: "Blog", kind: "wxr", config: { file } });
		const fetched = await fetchSource(deps, "S1");
		const gone = await staged(storage, "<gone/>");
		storage.files.delete(uploadKey(gone.uploadId));
		const refused = [
			{ ...file, uploadId: fetched.uploadId, bytes: fetched.bytes, sha256: fetched.sha256 },
			{ ...file, bytes: 1 },
			gone,
			null,
		];
		for (const value of refused) {
			await expect(context.readFile(value)).rejects.toEqual(
				new ServiceError("BAD_CONFIG", "Upload the file again", 400),
			);
		}
		// A picker route answers the refusal with 400.
		const error = await context.readFile(null).catch((e: unknown) => e);
		expect(providerRouteError(error)).toMatchObject({ code: "BAD_CONFIG", status: 400 });
	});

	it("createFileReader gives an extension's routes the same reader", async () => {
		const storage = new FakeStorage();
		state.storage = storage;
		const read = createFileReader();
		const file = await staged(storage, "<rss>route</rss>");
		expect(await textOf(await read(file))).toBe("<rss>route</rss>");
		await expect(read({ ...file, sha256: sha("x") })).rejects.toMatchObject({
			code: "BAD_CONFIG",
			message: "Upload the file again",
		});
	});
});

describe("attachmentRefreshOf (template-format.md section 12.2, Wave 3)", () => {
	it("calls the source's refreshAttachment with its config, secrets, context and ref", async () => {
		const seen: RefreshInput[] = [];
		const { provider } = fakeProvider();
		const refreshing: SourceProvider = {
			...provider,
			kind: "notion",
			async refreshAttachment(input) {
				seen.push(input);
				return { url: `https://files.example/${input.refresh}.png` };
			},
		};
		const { deps, settings } = setup({ providers: [provider, refreshing] });
		await setCredential(settings, "notion-token", {
			kind: "header",
			header: "X-Key",
			value: "s3cret",
		});
		await createSource(deps, {
			name: "Notion",
			kind: "notion",
			config: { body: "x", credentials: { token: "notion-token" } },
		});
		const call = await attachmentRefreshOf(deps, "S1");
		expect(await call?.("block:b1")).toEqual({ url: "https://files.example/block:b1.png" });
		await call?.("block:b2");
		expect(seen.map((i) => i.refresh)).toEqual(["block:b1", "block:b2"]);
		expect(seen[0]).toMatchObject({
			config: { body: "x", credentials: { token: "notion-token" } },
			secrets: { token: "s3cret" },
			context: { siteUrl: "https://shop.example.org" },
		});
		expect(seen[0]?.now()).toBe(Date.parse(AT));
		expect(Object.isFrozen(seen[0]?.config)).toBe(true);
	});

	it("is null for a URL source, a kind without refresh, a missing kind or source", async () => {
		const { provider } = fakeProvider();
		const { deps } = setup({ providers: [provider] });
		await createSource(deps, { name: "Url", url: "https://example.com/feed.json" });
		await createSource(deps, { name: "Fake", kind: "fake", config: { body: "x" } });
		expect(await attachmentRefreshOf(deps, "S1")).toBeNull();
		expect(await attachmentRefreshOf(deps, "S2")).toBeNull();
		expect(await attachmentRefreshOf(deps, "S9")).toBeNull();
		deps.providers = providerRegistry([]);
		expect(await attachmentRefreshOf(deps, "S2")).toBeNull();
	});

	it("reads the secrets at the first call, and a missing credential makes each call throw", async () => {
		const { provider } = fakeProvider();
		let calls = 0;
		const refreshing: SourceProvider = {
			...provider,
			kind: "notion",
			async refreshAttachment() {
				calls++;
				return null;
			},
		};
		const { deps, settings } = setup({ providers: [refreshing] });
		await setCredential(settings, "notion-token", { kind: "secret", value: "s3cret" });
		await createSource(deps, {
			name: "Notion",
			kind: "notion",
			config: { body: "x", credentials: { token: "notion-token" } },
		});
		await deleteCredential(settings, "notion-token");
		const call = await attachmentRefreshOf(deps, "S1");
		await expect(call?.("block:b1")).rejects.toMatchObject({ code: "CREDENTIAL_MISSING" });
		expect(calls).toBe(0);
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
			site: { name: "Shop", url: "https://shop.example.org", locale: "en" },
			kv: new MemoryPluginKv(),
		};
	});

	const call = (name: string, input: unknown, on = plugin) => {
		const route = on.routes[name]!;
		const parsed = route.input!.parse(input);
		return route.handler({ ...ctx, input: parsed } as never);
	};

	it("hands the provider the site URL, kv and the settings an extension declared", async () => {
		const seen: unknown[] = [];
		const reader: SourceProvider = {
			...fakeProvider().provider,
			fetch: async (input) => {
				seen.push(
					input.context.siteUrl,
					await input.context.settings.get("licenceKey"),
					await input.context.settings.get("credentials").catch(() => "refused"),
				);
				await input.context.kv.set("cursor", 1);
				return stagingFetch("x")(input);
			},
		};
		const pro = createPlugin(
			{},
			{
				sourceProviders: [reader],
				admin: {
					entry: "@fluximporter/emdash-pro/admin",
					settings: { licenceKey: { type: "secret", label: "Licence key" } },
				},
			},
		);
		(ctx.settings as MemorySettings).put("licenceKey", "FLUX-1234");
		const row = (await call(
			"sources/create",
			{ name: "Sheet", kind: "fake", config: { body: "x" } },
			pro,
		)) as SourceRow;
		await call("sources/fetch", { id: row.id }, pro);
		expect(seen).toEqual(["https://shop.example.org", "FLUX-1234", "refused"]);
		expect(await (ctx.kv as MemoryPluginKv).get("ext:cursor")).toBe(1);
	});

	it("shares the extension's kv between its routes (extensionKv) and its providers", async () => {
		let read: unknown;
		const reader: SourceProvider = {
			...fakeProvider().provider,
			fetch: async (input) => {
				read = await input.context.kv.get("state:pro-licence");
				return stagingFetch("x")(input);
			},
		};
		const pro = createPlugin(
			{},
			{
				sourceProviders: [reader],
				routes: {
					"pro/licence/activate": {
						input: z.object({}),
						permission: "plugins:manage",
						handler: async (routeCtx) => {
							await extensionKv(routeCtx).set("state:pro-licence", { status: "ok" });
							return { ok: true };
						},
					},
				},
			},
		);
		await call("pro/licence/activate", {}, pro);
		const row = (await call(
			"sources/create",
			{ name: "Sheet", kind: "fake", config: { body: "x" } },
			pro,
		)) as SourceRow;
		await call("sources/fetch", { id: row.id }, pro);
		expect(read).toEqual({ status: "ok" });
	});

	it("lists provider kinds with their forms, sorted by kind", async () => {
		const fakeForm: ProviderForm = {
			label: "Fake",
			notice: "For tests",
			fields: [
				{ name: "body", label: "Body", type: "textarea", required: true },
				{ name: "token", label: "Token", type: "secret" },
				{ name: "hostKey", label: "Host key", type: "text", readOnly: true },
			],
		};
		const withForm = createPlugin({}, { sourceProviders: [{ ...fake.provider, form: fakeForm }] });
		expect(await call("sources/kinds", {}, withForm)).toEqual({
			kinds: [{ kind: "fake", label: "Fake", form: fakeForm }],
		});
		const two = createPlugin(
			{},
			{
				sourceProviders: [
					{ ...fake.provider, form: fakeForm },
					{ ...fake.provider, kind: "alpha" },
				],
			},
		);
		expect(await call("sources/kinds", {}, two)).toEqual({
			kinds: [
				{ kind: "alpha", label: "alpha", form: null },
				{ kind: "fake", label: "Fake", form: fakeForm },
			],
		});
		expect(await call("sources/kinds", {}, createPlugin())).toEqual({ kinds: [] });
	});

	it("lists a form's choice fields, format and suggest as the provider gives them", async () => {
		const apiForm: ProviderForm = {
			label: "Airtable",
			format: "jsonl",
			suggest: { key: "_id", referenceMatch: "key", html: ["_content"] },
			fields: [
				{ name: "token", label: "Token", type: "secret", required: true },
				{
					name: "base",
					label: "Base",
					type: "choice",
					required: true,
					choices: { route: "pro/airtable/bases", after: ["token"], allowOther: true },
				},
				{
					name: "headerRow",
					label: "Header row",
					type: "choice",
					choices: { route: "pro/rows", after: ["token", "base"], valueType: "number" },
				},
				{
					name: "paging",
					label: "Paging",
					type: "choice",
					choices: {
						options: [
							{ value: "none", label: "None" },
							{ value: "cursor", label: "Relay cursor" },
						],
					},
				},
			],
		};
		const picker = { input: z.object({}).passthrough(), handler: async () => ({ items: [] }) };
		const plugin = createPlugin(
			{},
			{
				sourceProviders: [{ ...fake.provider, form: apiForm }],
				routes: { "pro/airtable/bases": picker, "pro/rows": picker },
			},
		);
		expect(await call("sources/kinds", {}, plugin)).toEqual({
			kinds: [{ kind: "fake", label: "Airtable", form: apiForm }],
		});
	});

	it("refuses a choice field whose route isn't one of the extension's routes", () => {
		const form: ProviderForm = {
			label: "Fake",
			fields: [
				{ name: "token", label: "Token", type: "secret" },
				{ name: "base", label: "Base", type: "choice", choices: { route: "credentials/list" } },
			],
		};
		expect(() => createPlugin({}, { sourceProviders: [{ ...fake.provider, form }] })).toThrow(
			'fluximporter: source provider "fake": the choice field "base" asks "credentials/list", which isn\'t one of the extension\'s routes',
		);
		const picker = { input: z.object({}).passthrough(), handler: async () => ({ items: [] }) };
		const ok = {
			...form,
			fields: [form.fields[0]!, { ...form.fields[1]!, choices: { route: "pro/bases" } }],
		};
		expect(() =>
			createPlugin(
				{},
				{ sourceProviders: [{ ...fake.provider, form: ok }], routes: { "pro/bases": picker } },
			),
		).not.toThrow();
	});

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

describe("a provider's OAuth credential field (connectors.md §2.8)", () => {
	const field = (over: Partial<ProviderFormField> = {}): ProviderFormField => ({
		name: "credential",
		label: "Sign-in",
		type: "credential",
		kinds: ["oauth2-code", "oauth2-client"],
		...over,
	});
	const withField = (f: ProviderFormField) => {
		const fake = fakeProvider();
		fake.provider.form = {
			label: "Fake",
			fields: [{ name: "body", label: "Body", type: "text" }, f],
		};
		return fake;
	};

	it("a provider gets tokens keyed by credential field, for OAuth credentials only", async () => {
		const fake = withField(field());
		let input: ProviderFetchInput | undefined;
		fake.behave.fetch = async (i) => {
			input = i;
			throw new ProviderError("BAD_CONFIG", "stop");
		};
		const { deps } = setup({ providers: [fake.provider] });
		const protocol = stubProtocol();
		deps.context = { ...deps.context, oauth: protocol };
		await saveOAuth(deps.settings as MemorySettings, "api", CODE_CREDENTIAL, fixtureTokens());
		await setCredential(deps.settings, "plain", { kind: "header", header: "X-Key", value: "k1" });
		await createSource(deps, {
			name: "A",
			kind: "fake",
			config: { body: "x", credentials: { credential: "api", other: "plain" } },
		});
		await fetchSource(deps, "S1").catch(() => {});
		expect(Object.keys(input?.tokens ?? {})).toEqual(["credential"]);
		expect(input?.secrets).toEqual({ other: "k1" });
		const token = input?.tokens.credential;
		expect(token).toMatchObject({ kind: "oauth2-code", profile: "generic" });
		expect(await token?.get()).toBe("fixture-access");
		expect(JSON.stringify(input?.secrets)).not.toContain("not-real");
	});

	it("a shopify credential's token source carries its shop; others carry none", async () => {
		const fake = withField(field());
		let input: ProviderFetchInput | undefined;
		fake.behave.fetch = async (i) => {
			input = i;
			throw new ProviderError("BAD_CONFIG", "stop");
		};
		const { deps } = setup({ providers: [fake.provider] });
		deps.context = { ...deps.context, oauth: stubProtocol() };
		await saveOAuth(deps.settings as MemorySettings, "store", SHOPIFY_CREDENTIAL, fixtureTokens());
		await createSource(deps, {
			name: "A",
			kind: "fake",
			config: { body: "x", credentials: { credential: "store" } },
		});
		await fetchSource(deps, "S1").catch(() => {});
		expect(input?.tokens.credential).toMatchObject({
			profile: "shopify",
			shop: SHOPIFY_CREDENTIAL.shop,
		});
		await saveOAuth(deps.settings as MemorySettings, "store", CODE_CREDENTIAL, fixtureTokens());
		await fetchSource(deps, "S1").catch(() => {});
		expect(input?.tokens.credential).toMatchObject({ profile: "generic" });
		expect(input?.tokens.credential).not.toHaveProperty("shop");
	});

	it("a credential field refuses a credential of another kind or profile", async () => {
		const { deps } = setup({
			providers: [withField(field({ kinds: ["oauth2-code"], profile: "google" })).provider],
		});
		await setCredential(deps.settings, "plain-secret", { kind: "secret", value: "s" });
		await saveOAuth(deps.settings as MemorySettings, "client", CLIENT_CREDENTIAL);
		await saveOAuth(deps.settings as MemorySettings, "store", SHOPIFY_CREDENTIAL);
		for (const name of ["plain-secret", "client", "store"]) {
			await expect(
				createSource(deps, {
					name: `S-${name}`,
					kind: "fake",
					config: { body: "x", credentials: { credential: name } },
				}),
			).rejects.toMatchObject({ code: "BAD_CONFIG", status: 400 });
		}
	});

	it("an OAuth credential named in a plain secret entry is BAD_CONFIG", async () => {
		const { deps } = setup({ providers: [withField(field()).provider] });
		await saveOAuth(deps.settings as MemorySettings, "api", CODE_CREDENTIAL);
		await expect(
			createSource(deps, {
				name: "A",
				kind: "fake",
				config: { body: "x", credentials: { password: "api" } },
			}),
		).rejects.toMatchObject({ code: "BAD_CONFIG" });
	});

	it("a fetch naming an OAuth credential without a protocol fails PRO_REQUIRED before the provider runs", async () => {
		const fake = withField(field());
		const { deps } = setup({ providers: [fake.provider] });
		await saveOAuth(deps.settings as MemorySettings, "api", CODE_CREDENTIAL, fixtureTokens());
		await createSource(deps, {
			name: "A",
			kind: "fake",
			config: { body: "x", credentials: { credential: "api" } },
		});
		await expect(fetchSource(deps, "S1")).rejects.toMatchObject({
			code: "PRO_REQUIRED",
			status: 403,
		});
		expect(fake.calls).toEqual([]);
	});

	it("the provider context's tokenSource carries kind and profile, and refuses a plain credential", async () => {
		const { deps } = setup();
		deps.context = { ...deps.context, oauth: stubProtocol() };
		await saveOAuth(deps.settings as MemorySettings, "store", SHOPIFY_CREDENTIAL, fixtureTokens());
		await setCredential(deps.settings, "plain", { kind: "header", header: "X-Key", value: "k1" });
		const context = providerContext(deps.context, deps.net);
		expect(await context.tokenSource("store")).toMatchObject({
			kind: "oauth2-code",
			profile: "shopify",
		});
		await expect(context.tokenSource("plain")).rejects.toMatchObject({ code: "BAD_CONFIG" });
	});

	it("refuses a credential field without kinds, or with an unknown profile", () => {
		for (const bad of [field({ kinds: [] }), field({ profile: "github" })]) {
			const fake = withField(bad);
			expect(() => providerRegistry([fake.provider])).toThrow(/credential field/);
		}
	});
});

describe("a save into a draft mode drafts the source's schedules (connectors.md §2.18.5, D72)", () => {
	// A Ghost provider whose config is its `status` and `body`, as given.
	const ghost: SourceProvider = {
		...fakeProvider().provider,
		kind: "ghost",
		parseConfig: (config) => ({ ...(config as Record<string, unknown>) }),
	};
	const plugin = createPlugin({}, { sourceProviders: [ghost] });
	let schedules: MemoryKv<ScheduleRow>;
	let ctx: Record<string, unknown>;

	beforeEach(async () => {
		state.storage = new FakeStorage();
		state.jobs = new MemoryKv<Job>();
		schedules = new MemoryKv(STORAGE.schedules.indexes);
		ctx = {
			storage: { sources: new MemoryKv(STORAGE.sources.indexes), schedules },
			settings: new MemorySettings(),
			log: { warn: () => {} },
			taxonomies: {},
			bylines: {},
			user: { id: "editor", role: 50 },
			site: { name: "Shop", url: "https://shop.example.org", locale: "en" },
			kv: new MemoryPluginKv(),
		};
	});

	const call = (name: string, input: unknown) => {
		const route = plugin.routes[name]!;
		return route.handler({
			...ctx,
			input: route.input!.parse(input),
		} as never) as Promise<SavedSource>;
	};

	/** A Ghost source in `status`, with two publishing schedules, a drafting one and another's. */
	async function withSchedules(status: string) {
		const row = await call("sources/create", { name: "Blog", kind: "ghost", config: { status } });
		await schedules.put("A", scheduleRow("A", { name: "Nightly", sourceId: row.id }));
		await schedules.put("B", scheduleRow("B", { name: "Hourly", sourceId: row.id }));
		await schedules.put("C", scheduleRow("C", { sourceId: row.id, publish: false }));
		await schedules.put("D", scheduleRow("D", { sourceId: "other" }));
		return row;
	}

	it("turns Publish off in each publishing schedule of the source, in the same save", async () => {
		const row = await withSchedules("published");
		const saved = await call("sources/update", { id: row.id, config: { status: "all" } });
		// Each with its new revision, which a re-pin after the save sends (review I1).
		expect(saved.draftedSchedules).toEqual([
			{ id: "A", name: "Nightly", revision: 2 },
			{ id: "B", name: "Hourly", revision: 2 },
		]);
		expect(saved).not.toHaveProperty("draftWarnings");
		// The pin warnings of the config change only (plan Ruling 14): no schedule still publishes.
		expect(saved.warnings?.filter((w) => w.includes("still publishes")) ?? []).toEqual([]);
		for (const id of ["A", "B"]) {
			expect(await schedules.get(id)).toMatchObject({
				publish: false,
				revision: 2,
				updatedBy: "editor",
			});
		}
		// A drafting schedule and another source's are left as they were.
		expect(await schedules.get("C")).toMatchObject({ publish: false, revision: 1 });
		expect(await schedules.get("D")).toMatchObject({ publish: true, revision: 1 });
	});

	it("touches nothing when the mode is unchanged, and never turns Publish back on", async () => {
		const row = await withSchedules("all");
		// Already in the draft mode: a schedule given Publish since keeps it.
		const renamed = await call("sources/update", { id: row.id, name: "Ghost blog" });
		expect(renamed).not.toHaveProperty("draftedSchedules");
		const same = await call("sources/update", { id: row.id, config: { status: "all", body: "x" } });
		expect(same).not.toHaveProperty("draftedSchedules");
		expect(await schedules.get("A")).toMatchObject({ publish: true, revision: 1 });
		// Leaving it doesn't flip anything back, or anything at all.
		await schedules.put(
			"A",
			scheduleRow("A", { name: "Nightly", sourceId: row.id, publish: false }),
		);
		const left = await call("sources/update", { id: row.id, config: { status: "published" } });
		expect(left).not.toHaveProperty("draftedSchedules");
		expect(await schedules.get("A")).toMatchObject({ publish: false, revision: 1 });
		expect(await schedules.get("B")).toMatchObject({ publish: true, revision: 1 });
	});

	it("answers a schedule it couldn't draft as a warning; the source is saved", async () => {
		const row = await withSchedules("published");
		const write = schedules.compareAndSet.bind(schedules);
		schedules.compareAndSet = async (id, revision, value) =>
			id === "B" ? { applied: false } : write(id, revision, value);
		const saved = await call("sources/update", { id: row.id, config: { status: "all" } });
		expect(saved.config).toEqual({ status: "all" });
		expect(saved.draftedSchedules).toEqual([{ id: "A", name: "Nightly", revision: 2 }]);
		const warning =
			"Schedule Hourly (B) still publishes: turn Publish off in it, so it saves drafts";
		expect(saved.warnings?.filter((w) => w.includes("still publishes"))).toEqual([warning]);
		// Apart, for the dialog (review I2).
		expect(saved.draftWarnings).toEqual([warning]);
	});

	it("says when the schedules couldn't be read at all", async () => {
		const row = await withSchedules("published");
		schedules.query = async () => {
			throw new Error("storage down");
		};
		const saved = await call("sources/update", { id: row.id, config: { status: "all" } });
		expect(saved.config).toEqual({ status: "all" });
		expect(saved.draftWarnings).toEqual([
			"The schedules of this source couldn't be checked: turn Publish off in each one that publishes, so it saves drafts",
		]);
	});

	it("judges the move against the row the save replaced, not an earlier read (review Minor 2)", async () => {
		const row = await withSchedules("all");
		// Another save leaves the draft mode just before this one writes; this one puts it back.
		const sources = ctx.storage as { sources: MemoryKv<SourceRow> };
		const write = sources.sources.compareAndSet.bind(sources.sources);
		let raced = false;
		sources.sources.compareAndSet = async (id, revision, value) => {
			if (!raced) {
				raced = true;
				const current = (await sources.sources.get(id))!;
				await sources.sources.put(id, { ...current, config: { status: "published" } });
				return { applied: false };
			}
			return write(id, revision, value);
		};
		const saved = await call("sources/update", { id: row.id, config: { status: "all" } });
		expect(saved.draftedSchedules?.map((d) => d.id)).toEqual(["A", "B"]);
	});
});
