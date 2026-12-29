import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runBatch } from "../../src/engine/batch.js";
import { LEASE_MARGIN_MS } from "../../src/engine/budget.js";
import {
	batchAuthoriser,
	HEADER_TOKEN_ALLOWANCE_MS,
	HEADER_TOKEN_MARGIN_MS,
	type HeaderCall,
	MAX_HEADER_CALLS,
	MediaAuthDeferred,
	wellFormedHeader,
} from "../../src/engine/download-auth.js";
import { createJob } from "../../src/engine/jobs.js";
import {
	attachmentMapKey,
	lookupRecordMedia,
	type MediaContext,
	MediaDeferred,
	obtainRecordMedia,
} from "../../src/engine/media.js";
import {
	lookupPortableTextImages,
	obtainPortableTextImages,
} from "../../src/engine/portable-text-images.js";
import { batchRefresher } from "../../src/engine/refresh.js";
import { LookupCache } from "../../src/engine/resolve.js";
import { applyTemplate, compileTemplate, templateSchema } from "../../src/engine/template.js";
import type { Job } from "../../src/engine/types.js";
import { OAUTH_LOCK_PREFIX } from "../../src/plugin/oauth/tokens.js";
import { ServiceError } from "../../src/plugin/service.js";
import {
	attachmentRefreshOf,
	downloadAuthOf,
	type SourceDeps,
	type SourceRow,
} from "../../src/plugin/sources.js";
import { createMediaFetcher } from "../../src/sources/media-fetch.js";
import type { NetOptions } from "../../src/sources/net.js";
import {
	type DownloadHeadersInput,
	type OAuthProtocol,
	providerRegistry,
	type SourceProvider,
} from "../../src/sources/provider.js";
import { FakeStorage, MemoryKv, MemoryPluginKv, MemorySettings, makeDeps } from "./fakes.js";
import { CLIENT_CREDENTIAL, saveOAuth, stubProtocol } from "./oauth-fakes.js";

const guarded = vi.hoisted(() => ({ requests: [] as { credentialHeader?: string }[] }));
vi.mock("../../src/sources/net.js", async (original) => {
	const net = await original<typeof import("../../src/sources/net.js")>();
	return {
		...net,
		guardedFetch: (...args: Parameters<typeof net.guardedFetch>) => {
			guarded.requests.push({ ...args[1] });
			return net.guardedFetch(...args);
		},
	};
});

/** The shared cases (docs/shared/fixtures/download-auth/README.md gives the format). */
type HookAnswer = Record<string, unknown> | null | "throws" | "waiting" | "token-source";
type Case = {
	name: string;
	attachments: Array<{
		id: string;
		url: string;
		auth?: unknown;
		expiresAt?: string;
		refresh?: string;
		mapHit?: true;
		refreshHit?: true;
		html?: true;
	}>;
	job?: { kind: "source" | "upload" | "url"; dryRun?: true; feedSource?: true };
	clock?: { mediaLeftMs?: number; leaseLeftMs?: number };
	hook?: Array<{ origin: string; fresh: boolean; answer: HookAnswer }>;
	tokenSource?: { accessToken: string; expiresAt: string; refreshTo: string; lockHeld?: boolean };
	refresh?: Array<{ url: string; expiresAt?: string } | null>;
	responses: Array<{
		url: string;
		status: number;
		location?: string;
		body?: string;
		elapsedMs?: number;
	}>;
	now: string;
	expected: {
		requests: Array<{ url: string; authorization: string | null }>;
		hookCalls: number;
		refreshCalls?: number;
		tokenRequests?: number;
		fields: Array<
			| { id: string; media: true }
			| { id: string; deferred: true }
			| { id: string; error: string; messageIncludes: string; messageExcludes?: string }
		>;
	};
};

const downloadAuthCases = JSON.parse(
	readFileSync(
		new URL("../../../../docs/shared/fixtures/download-auth/cases.json", import.meta.url),
		"utf8",
	),
) as Case[];

const SECRET_MARK = "test-download-token";
const TOKEN_URL = CLIENT_CREDENTIAL.tokenUrl;
const CREDENTIAL = "pim-login";
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

type Outcome = {
	requests: Array<{ url: string; authorization: string | null }>;
	hookCalls: number;
	refreshCalls: number;
	tokenRequests: number;
	fields: Array<
		| { id: string; media: true }
		| { id: string; deferred: true }
		| { id: string; error: string; message: string }
	>;
	/** Anything the runner saw go wrong: an unexpected request or hook call. */
	problems: string[];
	/** Every text the import kept or logged: messages, map and journal rows, log lines. */
	kept: string[];
};

/** A protocol for the token source over the fake net: client credentials from `TOKEN_URL`. */
function tokenProtocol(now: () => number): OAuthProtocol {
	return {
		...stubProtocol(),
		clientCredentials: async ({ fetch }) => {
			const res = await fetch(TOKEN_URL, {
				method: "POST",
				headers: { "content-type": "application/x-www-form-urlencoded" },
				body: "grant_type=client_credentials",
			});
			const body = (await res.json()) as { access_token: string; expires_in: number };
			return { accessToken: body.access_token, expiresAt: now() + body.expires_in * 1000 };
		},
	};
}

/** The source deps the runner's providers are reached through, over `net` and the clock. */
function sourceDepsOver(
	net: NetOptions,
	now: () => number,
	providers: SourceProvider[],
	opts: { oauth?: boolean } = {},
) {
	const storage = new FakeStorage();
	const settings = new MemorySettings();
	const kv = new MemoryPluginKv();
	const deps: SourceDeps = {
		sources: new MemoryKv<SourceRow>(),
		jobs: new MemoryKv<Job>(),
		settings,
		storage,
		net,
		limits: { maxBytes: 100, headersMs: 15_000, totalMs: 120_000, bufferBytes: 50 },
		workers: false,
		now,
		newId: () => "unused",
		providers: providerRegistry(providers),
		context: {
			kv,
			settings,
			siteUrl: "https://site.example.org",
			settingKeys: new Set(),
			storage,
			...(opts.oauth === false ? {} : { oauth: tokenProtocol(now) }),
		},
	};
	return { deps, settings, kv };
}

/** A provider of `kind` whose hook and refresh are the test's. */
function provider(
	kind: string,
	downloadHeaders?: SourceProvider["downloadHeaders"],
	refreshAttachment?: SourceProvider["refreshAttachment"],
): SourceProvider {
	return {
		kind,
		parseConfig: (config) => (config ?? {}) as Record<string, unknown>,
		fetch: () => Promise.reject(new Error("not fetched here")),
		...(downloadHeaders ? { downloadHeaders } : {}),
		...(refreshAttachment ? { refreshAttachment } : {}),
	};
}

/** Runs one case as one import batch of its attachments, at the media layer of the engine. */
async function runDownloadAuthCase(c: Case): Promise<Outcome> {
	const wall = { t: Date.parse(c.now) };
	const steady = { t: 7_000_000 };
	const { deps } = makeDeps({ clock: wall, steady });
	const out: Outcome = {
		requests: [],
		hookCalls: 0,
		refreshCalls: 0,
		tokenRequests: 0,
		fields: [],
		problems: [],
		kept: [],
	};
	const responses = [...c.responses];
	let served = 0;
	const net: NetOptions = {
		allowPrivateNetwork: false,
		resolver: async () => ["93.184.215.14"],
		fetch: async (input, init) => {
			const url = String(input);
			if (url === TOKEN_URL) {
				out.tokenRequests++;
				const token = c.tokenSource?.refreshTo ?? "unexpected";
				return Response.json({ access_token: token, expires_in: 3600, token_type: "Bearer" });
			}
			const authorization = new Headers(init?.headers).get("authorization");
			out.requests.push({ url, authorization });
			const next = responses.shift();
			if (next === undefined || next.url !== url) {
				out.problems.push(`unexpected request ${url}`);
				return new Response("no such response", { status: 599 });
			}
			wall.t += next.elapsedMs ?? 0;
			steady.t += next.elapsedMs ?? 0;
			const headers = new Headers();
			if (next.location !== undefined) headers.set("location", next.location);
			if (next.status === 304) return new Response(null, { status: 304, headers });
			if (next.status === 200 && next.body === undefined) {
				headers.set("content-type", "image/png");
				return new Response(new Uint8Array([...PNG_SIGNATURE, ++served]), { status: 200, headers });
			}
			return new Response(next.body ?? "refused", { status: next.status, headers });
		},
	};
	deps.mediaFetcher = createMediaFetcher(net, () => steady.t) as typeof deps.mediaFetcher;

	// The provider under test answers `c.hook` in order; the other one fails the case if asked.
	const hook = c.hook;
	let refreshAt = 0;
	const answerHook = async (input: DownloadHeadersInput) => {
		const at = out.hookCalls++;
		const entry = hook?.[at];
		if (entry === undefined) {
			out.problems.push(`hook call ${at + 1} past the list (${input.origin})`);
			return null;
		}
		if (entry.origin !== input.origin || entry.fresh !== input.fresh) {
			out.problems.push(
				`hook call ${at + 1} asked ${input.origin} fresh ${input.fresh}, expected ${entry.origin} fresh ${entry.fresh}`,
			);
		}
		const answer = entry.answer;
		if (answer === "throws") throw new Error("token request refused for test-download-token-9");
		if (answer === "waiting") {
			throw Object.assign(
				new ServiceError("CONNECT_FAILED", "token lock held for test-download-token-9", 503),
				{ tokenBusy: true },
			);
		}
		if (answer === "token-source") {
			const token = input.tokens.credential;
			if (token === undefined) throw new Error("no token source");
			if (input.fresh) await token.invalidate();
			return { authorization: `Bearer ${await token.get()}` };
		}
		return answer as never;
	};
	const refreshAttachment = async () => {
		out.refreshCalls++;
		const answer = c.refresh?.[refreshAt++];
		if (answer === undefined) out.problems.push(`refresh call ${refreshAt} past the list`);
		return answer ?? null;
	};
	const underTest = provider("pim", hook === undefined ? undefined : answerHook, refreshAttachment);
	const other = provider(
		"other",
		async () => {
			out.problems.push("the job's other source was asked");
			return null;
		},
		async () => {
			out.problems.push("the job's other source was refreshed");
			return null;
		},
	);
	const sources = sourceDepsOver(net, () => wall.t, [underTest, other]);
	const at = new Date(wall.t).toISOString();
	const credentials = c.tokenSource ? { credentials: { credential: CREDENTIAL } } : {};
	await sources.deps.sources.put("s1", {
		id: "s1",
		name: "PIM",
		kind: "pim",
		config: credentials,
		createdAt: at,
		updatedAt: at,
	});
	await sources.deps.sources.put("s0", {
		id: "s0",
		name: "Other",
		kind: "other",
		config: {},
		createdAt: at,
		updatedAt: at,
	});
	await sources.deps.sources.put("su", {
		id: "su",
		name: "Feed",
		url: "https://feeds.example.com/a.json",
		createdAt: at,
		updatedAt: at,
	});
	if (c.tokenSource) {
		await saveOAuth(sources.settings, CREDENTIAL, CLIENT_CREDENTIAL, {
			accessToken: c.tokenSource.accessToken,
			expiresAt: Date.parse(c.tokenSource.expiresAt),
			connectedAt: wall.t - 86_400_000,
			connectedBy: "client-credentials",
		});
		if (c.tokenSource.lockHeld) {
			await sources.kv.set(`${OAUTH_LOCK_PREFIX}${CREDENTIAL}`, {
				holder: "another-request",
				at: wall.t,
			});
		}
	}

	const kind = c.job?.kind ?? "source";
	const job = {
		id: "j1",
		dryRun: c.job?.dryRun === true,
		...(kind === "url" ? { sourceId: "su" } : {}),
		...(kind === "source"
			? c.job?.feedSource
				? { sourceId: "s0", feedSourceId: "s1" }
				: { sourceId: "s1" }
			: {}),
	} as Job;
	const cache = new LookupCache();
	cache.mediaDeadline =
		c.clock?.mediaLeftMs === undefined ? Number.POSITIVE_INFINITY : steady.t + c.clock.mediaLeftMs;
	cache.leaseDeadline =
		c.clock?.leaseLeftMs === undefined
			? Number.POSITIVE_INFINITY
			: wall.t + c.clock.leaseLeftMs - LEASE_MARGIN_MS;
	const engineDeps = {
		downloadAuth: (sourceId: string) => downloadAuthOf(sources.deps, sourceId),
		attachmentRefresh: (sourceId: string) => attachmentRefreshOf(sources.deps, sourceId),
	};
	cache.refresher = (await batchRefresher(engineDeps, job))?.refresher ?? null;
	cache.authoriser = await batchAuthoriser(
		engineDeps,
		job,
		{ now: deps.now, monotonic: deps.monotonic },
		cache.mediaDeadline,
		cache.leaseDeadline,
	);

	const compile = (refresh: boolean) => {
		const t = templateSchema.parse({
			version: 1,
			source: { format: "json" },
			collection: "posts",
			locale: "en",
			key: { from: "key" },
			fields: {
				photo: { from: "photo", type: "image", refresh },
				body: { from: "body", type: "portableText", format: "html", imageErrors: "fail" },
			},
		});
		const compiled = compileTemplate(t);
		if (!compiled.ok) throw new Error(compiled.problems.join("; "));
		return compiled.compiled;
	};
	const ctx: MediaContext = {
		jobId: "j1",
		dryRun: job.dryRun,
		maxBytes: 1_000_000,
		targets: {},
	};
	let deferred = false;
	for (const [i, a] of c.attachments.entries()) {
		if (deferred) {
			out.fields.push({ id: a.id, deferred: true });
			continue;
		}
		if (a.mapHit || a.refreshHit) {
			const mediaId = `hit${i}`;
			deps.media.items.set(mediaId, {
				id: mediaId,
				filename: "hit.png",
				mimeType: "image/png",
				size: 9,
				width: 4,
				height: 3,
				alt: null,
				storageKey: `K${mediaId}.png`,
				blurhash: null,
				dominantColor: null,
				status: "ready",
				hash: mediaId,
			});
			await deps.mediaMap.put(attachmentMapKey(a.id), {
				url: a.url,
				mediaId,
				storageKey: `K${mediaId}.png`,
				mimeType: "image/png",
				bytes: 9,
				...(a.refreshHit ? { etag: '"fixture-v1"' } : {}),
				fetchedAt: c.now,
				jobId: "an-earlier-job",
				created: true,
			});
		}
		const value: Record<string, unknown> = { id: a.id, url: a.url };
		for (const k of ["auth", "expiresAt", "refresh"] as const) if (k in a) value[k] = a[k];
		const record = a.html
			? {
					key: `r${i}`,
					body:
						`<p><img data-flux-attachment-id="${a.id}" data-flux-attachment-auth="${String(a.auth)}"` +
						(a.refresh === undefined ? "" : ` data-flux-attachment-ref="${a.refresh}"`) +
						(a.expiresAt === undefined ? "" : ` data-flux-attachment-expires="${a.expiresAt}"`) +
						` src="${a.url}"></p>`,
				}
			: { key: `r${i}`, photo: value };
		const mapped = await applyTemplate(compile(a.refreshHit === true), record);
		if (!mapped.ok) throw new Error(`${c.name}: ${JSON.stringify(mapped.errors)}`);
		try {
			if (a.html) {
				const drafts = mapped.value.portableText ?? {};
				const options = compile(false).portableText;
				const found = await lookupPortableTextImages(deps, cache, ctx, drafts, options);
				if (found.errors.length > 0) throw new Error(JSON.stringify(found.errors));
				if (ctx.dryRun) continue;
				const got = await obtainPortableTextImages(deps, cache, ctx, found.images, []);
				const error = got.ok ? undefined : got.errors[0];
				out.fields.push(
					error === undefined
						? { id: a.id, media: true }
						: { id: a.id, error: error.code, message: error.message },
				);
			} else {
				const requests = mapped.value.media ?? {};
				const found = await lookupRecordMedia(deps, cache, ctx, requests);
				if (found.errors.length > 0) throw new Error(JSON.stringify(found.errors));
				if (ctx.dryRun) continue;
				const got = await obtainRecordMedia(deps, cache, ctx, found.lookups);
				const error = got.ok ? undefined : got.errors[0];
				out.fields.push(
					error === undefined
						? { id: a.id, media: true }
						: { id: a.id, error: error.code, message: error.message },
				);
			}
		} catch (e) {
			if (!(e instanceof MediaDeferred)) throw e;
			deferred = true;
			out.fields.push({ id: a.id, deferred: true });
		}
	}
	for (const f of out.fields) if ("message" in f) out.kept.push(f.message);
	for (const row of deps.mediaMap.rows.values()) out.kept.push(JSON.stringify(row.value));
	for (const row of deps.journalMedia.rows.values()) out.kept.push(JSON.stringify(row.value));
	for (const failure of cache.mediaFailed.values()) out.kept.push(JSON.stringify(failure));
	return out;
}

function expectDownloadAuthOutcome(outcome: Outcome, expected: Case["expected"]) {
	expect(outcome.problems).toEqual([]);
	expect(outcome.requests).toEqual(expected.requests);
	expect(outcome.hookCalls).toBe(expected.hookCalls);
	expect(outcome.refreshCalls).toBe(expected.refreshCalls ?? 0);
	expect(outcome.tokenRequests).toBe(expected.tokenRequests ?? 0);
	expect(outcome.fields.map((f) => f.id)).toEqual(expected.fields.map((f) => f.id));
	for (const [i, want] of expected.fields.entries()) {
		const got = outcome.fields[i];
		if ("error" in want) {
			expect(got).toMatchObject({ id: want.id, error: want.error });
			const message = (got as { message: string }).message;
			expect(message).toContain(want.messageIncludes);
			if (want.messageExcludes !== undefined) expect(message).not.toContain(want.messageExcludes);
		} else expect(got).toEqual(want);
	}
	for (const text of outcome.kept) expect(text).not.toContain(SECRET_MARK);
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("download-auth shared cases", () => {
	it("has the 52 cases", () => {
		expect(downloadAuthCases).toHaveLength(52);
	});
	for (const c of downloadAuthCases) {
		it(`download-auth: ${c.name}`, async () => {
			const logged: string[] = [];
			for (const level of ["log", "info", "warn", "error", "debug"] as const) {
				vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
					logged.push(args.map(String).join(" "));
				});
			}
			const outcome = await runDownloadAuthCase(c);
			outcome.kept.push(...logged);
			expectDownloadAuthOutcome(outcome, c.expected);
		});
	}
});

describe("wellFormedHeader", () => {
	it("takes 1 to 8,192 visible ASCII, space and tab, trimmed, and an ISO expiresAt", () => {
		expect(wellFormedHeader({ authorization: "Basic dGVzdA" })).toEqual({
			authorization: "Basic dGVzdA",
		});
		expect(wellFormedHeader({ authorization: "x".repeat(8192) })).not.toBeNull();
		expect(wellFormedHeader({ authorization: "x".repeat(8193) })).toBeNull();
		expect(wellFormedHeader({ authorization: "" })).toBeNull();
		expect(wellFormedHeader({ authorization: "\tBearer a" })).toBeNull();
		expect(wellFormedHeader({ authorization: "Bearer\ta" })).not.toBeNull();
		expect(wellFormedHeader({ authorization: "Bearer a\u007f" })).toBeNull();
		expect(wellFormedHeader({ authorization: "Bearer a", expiresAt: 5 })).toBeNull();
		expect(wellFormedHeader({ authorization: "Bearer a", expiresAt: "soon" })).toEqual({
			authorization: "Bearer a",
		});
		expect(
			wellFormedHeader({ authorization: "Bearer a", expiresAt: "2026-12-29T13:00:00+01:00" }),
		).toEqual({ authorization: "Bearer a", expiresAt: "2026-12-29T13:00:00+01:00" });
		expect(wellFormedHeader(null)).toBeNull();
		expect(wellFormedHeader("Bearer a")).toBeNull();
	});
});

describe("the batch's authoriser", () => {
	const job = (over: Partial<Record<keyof Job, unknown>> = {}) =>
		({ id: "j1", dryRun: false, sourceId: "s1", ...over }) as Job;

	it("asks the feed source's provider when the job has one", async () => {
		const asked: string[] = [];
		const deps = {
			downloadAuth: async (sourceId: string): Promise<HeaderCall> => {
				asked.push(sourceId);
				return async () => ({ authorization: "Bearer test-download-token-1" });
			},
		};
		const clock = { now: () => 0, monotonic: () => 0 };
		const auth = await batchAuthoriser(deps, job({ feedSourceId: "s2" }), clock, 1e9, 1e9);
		expect(await auth.headerFor("https://pim.example.com/a.jpg")).toBe(
			"Bearer test-download-token-1",
		);
		expect(asked).toEqual(["s2"]);
		for (const none of [
			job({ dryRun: true }),
			job({ kind: "rollback" }),
			job({ sourceId: undefined }),
		]) {
			const noop = await batchAuthoriser(deps, none, clock, 1e9, 1e9);
			expect(await noop.headerFor("https://pim.example.com/a.jpg")).toBeNull();
		}
		expect(asked).toEqual(["s2"]);
		const failing = { downloadAuth: () => Promise.reject(new Error("KV down")) };
		const noop = await batchAuthoriser(failing, job(), clock, 1e9, 1e9);
		expect(await noop.headerFor("https://pim.example.com/a.jpg")).toBeNull();
	});

	it("gives the first call max(media deadline, now + 22 s) and later calls the media deadline, each capped at the lease deadline", async () => {
		const wall = { t: 1_000_000 };
		const steady = { t: 50 };
		const deadlines: number[] = [];
		const deps = {
			downloadAuth: async (): Promise<HeaderCall> => async (_origin, _fresh, tokenDeadline) => {
				deadlines.push(tokenDeadline);
				return { authorization: "Bearer test-download-token-1" };
			},
		};
		const clock = { now: () => wall.t, monotonic: () => steady.t };
		// 3 s of media time: the first call still gets 22 s; the next one the media deadline.
		const auth = await batchAuthoriser(deps, job(), clock, steady.t + 3000, wall.t + 60_000);
		await auth.headerFor("https://a.example.com/1.jpg", false, true);
		steady.t += 500;
		wall.t += 500;
		await auth.headerFor("https://b.example.com/1.jpg", false, true);
		expect(deadlines).toEqual([
			1_000_000 + HEADER_TOKEN_ALLOWANCE_MS + HEADER_TOKEN_MARGIN_MS,
			1_000_000 + 3000,
		]);
		// 30 s of media time with a lease deadline 10 s away: the lease caps both.
		deadlines.length = 0;
		const capped = await batchAuthoriser(deps, job(), clock, steady.t + 30_000, wall.t + 10_000);
		await capped.headerFor("https://a.example.com/1.jpg", false, true);
		await capped.headerFor("https://b.example.com/1.jpg", false, true);
		expect(deadlines).toEqual([wall.t + 10_000, wall.t + 10_000]);
		// Plenty of media time: the media deadline itself.
		deadlines.length = 0;
		const long = await batchAuthoriser(
			deps,
			job(),
			clock,
			steady.t + 50_000,
			Number.POSITIVE_INFINITY,
		);
		await long.headerFor("https://a.example.com/1.jpg", false, true);
		expect(deadlines).toEqual([wall.t + 50_000]);
	});

	it("defers a busy or too-late token without caching it or keeping its message", async () => {
		let calls = 0;
		const deps = {
			downloadAuth: async (): Promise<HeaderCall> => async () => {
				calls++;
				const mark = calls === 1 ? "tokenBusy" : "tokenTooLate";
				throw Object.assign(new ServiceError("CONNECT_FAILED", "test-download-token-9", 503), {
					[mark]: true,
				});
			},
		};
		const clock = { now: () => 0, monotonic: () => 0 };
		const auth = await batchAuthoriser(deps, job(), clock, 1e9, 1e9);
		const first = await auth.headerFor("https://pim.example.com/a.jpg").catch((e: unknown) => e);
		expect(first).toBeInstanceOf(MediaAuthDeferred);
		expect(String((first as Error).message)).not.toContain(SECRET_MARK);
		// Not cached: the same origin asks again.
		await expect(auth.headerFor("https://pim.example.com/b.jpg")).rejects.toBeInstanceOf(
			MediaAuthDeferred,
		);
		expect(calls).toBe(2);
		// Only the token source's own error counts, as on WordPress: one a connector wrapped as
		// another error's cause is any other throw, cached as no header.
		let wrappedCalls = 0;
		const wrapped = {
			downloadAuth: async (): Promise<HeaderCall> => async () => {
				wrappedCalls++;
				throw new Error("wrapped", {
					cause: Object.assign(new Error("busy"), { tokenBusy: true }),
				});
			},
		};
		const again = await batchAuthoriser(wrapped, job(), clock, 1e9, 1e9);
		expect(await again.headerFor("https://pim.example.com/a.jpg")).toBeNull();
		expect(await again.headerFor("https://pim.example.com/b.jpg")).toBeNull();
		expect(wrappedCalls).toBe(1);
	});

	it("stops calling at MAX_HEADER_CALLS", async () => {
		let calls = 0;
		const deps = {
			downloadAuth: async (): Promise<HeaderCall> => async () => {
				calls++;
				return null;
			},
		};
		const auth = await batchAuthoriser(deps, job(), { now: () => 0, monotonic: () => 0 }, 1e9, 1e9);
		for (let i = 0; i < MAX_HEADER_CALLS + 5; i++)
			await auth.headerFor(`https://h${i}.example.com/`);
		expect(calls).toBe(MAX_HEADER_CALLS);
	});

	it("past the cap answers null with less than 5 s left, instead of deferring", async () => {
		let calls = 0;
		const deps = {
			downloadAuth: async (): Promise<HeaderCall> => async () => {
				calls++;
				return { authorization: "Bearer test-download-token-1" };
			},
		};
		const steady = { t: 0 };
		const clock = { now: () => 0, monotonic: () => steady.t };
		const auth = await batchAuthoriser(deps, job(), clock, 100_000, 1e9);
		for (let i = 0; i < MAX_HEADER_CALLS; i++) await auth.headerFor(`https://h${i}.example.com/`);
		expect(calls).toBe(MAX_HEADER_CALLS);
		steady.t = 100_000 - 4_999;
		// Under the cap this would defer; past it no call would be made, so no time is needed.
		expect(await auth.headerFor("https://late.example.com/")).toBeNull();
		// A fresh ask past the cap refuses its origin, also without deferring.
		expect(await auth.headerFor("https://h0.example.com/", true)).toBeNull();
		expect(auth.isRefused("https://h0.example.com/x")).toBe(true);
		expect(calls).toBe(MAX_HEADER_CALLS);
	});

	it("defers a call under the cap with less than 5 s left, except for the batch's first download", async () => {
		let calls = 0;
		const deps = {
			downloadAuth: async (): Promise<HeaderCall> => async () => {
				calls++;
				return { authorization: "Bearer test-download-token-1" };
			},
		};
		const clock = { now: () => 0, monotonic: () => 100_000 - 4_999 };
		const auth = await batchAuthoriser(deps, job(), clock, 100_000, 1e9);
		await expect(auth.headerFor("https://a.example.com/")).rejects.toBeInstanceOf(
			MediaAuthDeferred,
		);
		expect(calls).toBe(0);
		expect(await auth.headerFor("https://a.example.com/", false, true)).toBe(
			"Bearer test-download-token-1",
		);
		expect(calls).toBe(1);
	});
});

describe("downloadAuthOf", () => {
	const ORIGIN = "https://pim.example.com";

	/** A source "s1" whose provider answers `Bearer` and its token source's token. */
	async function oauthSource(opts: { oauth?: boolean; expiresAt?: number; lock?: boolean } = {}) {
		const wall = { t: Date.parse("2026-12-29T12:00:00.000Z") };
		const tokenRequests: { signal?: AbortSignal | null }[] = [];
		let hang = false;
		const net: NetOptions = {
			allowPrivateNetwork: false,
			resolver: async () => ["93.184.215.14"],
			fetch: (_input, init) => {
				tokenRequests.push({ signal: init?.signal ?? null });
				if (hang) {
					return new Promise((_resolve, reject) => {
						init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
					});
				}
				return Promise.resolve(
					Response.json({ access_token: "test-download-token-2", expires_in: 3600 }),
				);
			},
		};
		const inputs: DownloadHeadersInput[] = [];
		const pim = provider("pim", async (input) => {
			inputs.push(input);
			const token = input.tokens.credential;
			if (token === undefined) return null;
			if (input.fresh) await token.invalidate();
			return { authorization: `Bearer ${await token.get()}` };
		});
		const s = sourceDepsOver(net, () => wall.t, [pim], { oauth: opts.oauth ?? true });
		await s.deps.sources.put("s1", {
			id: "s1",
			name: "PIM",
			kind: "pim",
			config: { credentials: { credential: CREDENTIAL } },
			createdAt: "2026-12-29T12:00:00.000Z",
			updatedAt: "2026-12-29T12:00:00.000Z",
		});
		await saveOAuth(s.settings, CREDENTIAL, CLIENT_CREDENTIAL, {
			accessToken: "test-download-token-1",
			expiresAt: opts.expiresAt ?? wall.t - 60_000,
			connectedAt: wall.t - 86_400_000,
			connectedBy: "client-credentials",
		});
		if (opts.lock) {
			await s.kv.set(`${OAUTH_LOCK_PREFIX}${CREDENTIAL}`, { holder: "another", at: wall.t });
		}
		const call = await downloadAuthOf(s.deps, "s1");
		if (call === null) throw new Error("no header call");
		return { wall, call, inputs, tokenRequests, kv: s.kv, hang: () => (hang = true) };
	}

	it("gives the hook the job's token sources, built per call with wait: false and the 20 s allowance", async () => {
		const held = await oauthSource({ lock: true });
		// A held lock throws at once, with the busy mark.
		const busy = await held.call(ORIGIN, false, held.wall.t + 60_000).catch((e: unknown) => e);
		expect(busy).toMatchObject({ tokenBusy: true });
		expect(held.tokenRequests).toEqual([]);
		// 19,999 ms to the deadline is too little; 20,000 ms refreshes.
		const late = await oauthSource();
		const tooLate = await late.call(ORIGIN, false, late.wall.t + 19_999).catch((e: unknown) => e);
		expect(tooLate).toMatchObject({ tokenTooLate: true });
		expect(late.tokenRequests).toEqual([]);
		expect(await late.call(ORIGIN, false, late.wall.t + 20_000)).toEqual({
			authorization: "Bearer test-download-token-2",
		});
		expect(late.tokenRequests).toHaveLength(1);
		// Each call gets its own token sources, with the call's origin and fresh.
		expect(late.inputs.map((i) => [i.origin, i.fresh])).toEqual([
			[ORIGIN, false],
			[ORIGIN, false],
		]);
		expect(late.inputs[0]?.tokens).not.toBe(late.inputs[1]?.tokens);
		expect(Object.isFrozen(late.inputs[0]?.tokens)).toBe(true);
		expect(Object.isFrozen(late.inputs[0]?.config)).toBe(true);
	});

	it("refreshes on the first call with the default 4 s budget, and defers a fresh call held to the media deadline", async () => {
		const s = await oauthSource({ expiresAt: Date.parse("2026-12-29T13:00:00.000Z") });
		const wall = s.wall;
		const steady = { t: 100 };
		const deps = { downloadAuth: async () => s.call };
		const clock = { now: () => wall.t, monotonic: () => steady.t };
		const auth = await batchAuthoriser(
			deps,
			{ id: "j1", dryRun: false, sourceId: "s1" } as Job,
			clock,
			steady.t + 12_000,
			Number.POSITIVE_INFINITY,
		);
		expect(await auth.headerFor(`${ORIGIN}/1.jpg`, false, true)).toBe(
			"Bearer test-download-token-1",
		);
		await expect(auth.headerFor(`${ORIGIN}/1.jpg`, true, true)).rejects.toBeInstanceOf(
			MediaAuthDeferred,
		);
		expect(s.tokenRequests).toEqual([]);
	});

	it("the first call's threshold check still finds 20 s after the lock and the stored credential take up to 2 s", async () => {
		for (const [spent, refreshes] of [
			[1900, true],
			[2100, false],
		] as const) {
			const s = await oauthSource();
			const steady = { t: 100 };
			// Taking the lock (and so everything before the threshold check) takes `spent` of
			// wall-clock time.
			const take = s.kv.compareAndSet.bind(s.kv);
			s.kv.compareAndSet = (async (...args: Parameters<typeof take>) => {
				s.wall.t += spent;
				return take(...args);
			}) as typeof take;
			const deps = { downloadAuth: async () => s.call };
			const clock = { now: () => s.wall.t, monotonic: () => steady.t };
			// No media time left; the lease far.
			const auth = await batchAuthoriser(
				deps,
				{ id: "j1", dryRun: false, sourceId: "s1" } as Job,
				clock,
				steady.t,
				s.wall.t + 600_000,
			);
			const got = auth.headerFor(`${ORIGIN}/1.jpg`, false, true);
			if (refreshes) {
				expect(await got).toBe("Bearer test-download-token-2");
				expect(s.tokenRequests).toHaveLength(1);
			} else {
				await expect(got).rejects.toBeInstanceOf(MediaAuthDeferred);
				expect(s.tokenRequests).toEqual([]);
			}
		}
	});

	it("cuts a header call's token request off after 15 s", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		try {
			const s = await oauthSource();
			s.hang();
			const result = s.call(ORIGIN, false, s.wall.t + 60_000).catch((e: unknown) => e);
			// The lock and the credential's identity (WebCrypto) come first, on real time: under a
			// loaded test run that can take a while, so wait on the real clock (Date isn't faked here).
			const until = Date.now() + 10_000;
			while (s.tokenRequests.length === 0 && Date.now() < until) {
				await new Promise((resolve) => setImmediate(resolve));
			}
			await vi.advanceTimersByTimeAsync(14_999);
			expect(s.tokenRequests).toHaveLength(1);
			expect(s.tokenRequests[0]?.signal?.aborted).toBe(false);
			await vi.advanceTimersByTimeAsync(1);
			expect(s.tokenRequests[0]?.signal?.aborted).toBe(true);
			const error = await result;
			expect(error).toBeInstanceOf(ServiceError);
			expect(error).not.toHaveProperty("tokenBusy");
			expect(error).not.toHaveProperty("tokenTooLate");
		} finally {
			vi.useRealTimers();
		}
	});

	it("gives a source with tokens but no OAuth extension no call", async () => {
		const s = await oauthSource({ oauth: false });
		expect(await s.call(ORIGIN, false, s.wall.t + 60_000)).toBeNull();
		expect(s.inputs).toEqual([]);
	});

	it("has no call for a URL source, a gone source or a provider without the hook", async () => {
		const net = { allowPrivateNetwork: false, resolver: async () => [], fetch } as NetOptions;
		const s = sourceDepsOver(net, Date.now, [provider("plain")]);
		await s.deps.sources.put("u", {
			id: "u",
			name: "U",
			url: "https://a.example.com/",
			createdAt: "x",
			updatedAt: "x",
		});
		await s.deps.sources.put("p", {
			id: "p",
			name: "P",
			kind: "plain",
			config: {},
			createdAt: "x",
			updatedAt: "x",
		});
		expect(await downloadAuthOf(s.deps, "u")).toBeNull();
		expect(await downloadAuthOf(s.deps, "p")).toBeNull();
		expect(await downloadAuthOf(s.deps, "gone")).toBeNull();
	});
});

describe("sending the header", () => {
	it("goes to guardedFetch as credentialHeader, so a cross-origin hop deletes it", async () => {
		guarded.requests.length = 0;
		const seen: Array<string | null> = [];
		const net: NetOptions = {
			allowPrivateNetwork: false,
			resolver: async () => ["93.184.215.14"],
			fetch: async (input, init) => {
				seen.push(new Headers(init?.headers).get("authorization"));
				return String(input).startsWith("https://pim.example.com")
					? new Response(null, {
							status: 302,
							headers: { location: "https://cdn.example.net/1.png" },
						})
					: new Response(new Uint8Array([...PNG_SIGNATURE, 1]), {
							headers: { "content-type": "image/png" },
						});
			},
		};
		const fetcher = createMediaFetcher(net, () => 0);
		await fetcher.fetch("https://pim.example.com/1/download", {
			kind: "image",
			maxBytes: 1000,
			deadline: 60_000,
			authorization: "Bearer test-download-token-1",
		});
		expect(guarded.requests).toEqual([
			expect.objectContaining({ credentialHeader: "authorization" }),
		]);
		expect(guarded.requests[0] && "headers" in guarded.requests[0]).toBe(true);
		expect(seen).toEqual(["Bearer test-download-token-1", null]);
		// Without a header, none is named.
		guarded.requests.length = 0;
		await fetcher.fetch("https://cdn.example.net/1.png", {
			kind: "image",
			maxBytes: 1000,
			deadline: 60_000,
		});
		expect(guarded.requests[0]).not.toHaveProperty("credentialHeader");
	});
});

describe("download headers in a running job", () => {
	const template = {
		version: 1,
		collection: "products",
		locale: "en",
		key: { from: "sku" },
		source: { format: "json" },
		fields: {
			photo: { from: "Photo", type: "image" },
			body: { from: "Body", type: "portableText", format: "html", imageErrors: "fail" },
		},
	};
	const records = JSON.stringify([
		{
			sku: "A1",
			Photo: { id: "pim:1", url: "https://pim.example.com/media/1.jpg", auth: "source" },
		},
		{
			sku: "A2",
			Photo: { id: "pim:2", url: "https://pim.example.com/media/2.jpg", auth: "source" },
		},
		{
			sku: "A3",
			Body: '<p><img data-flux-attachment-id="pim:3" data-flux-attachment-auth="source" src="https://pim.example.com/media/3.jpg"></p>',
		},
		{
			sku: "A4",
			Photo: { id: "pim:4", url: "https://pim.example.com/media/4.jpg", auth: "source" },
		},
	]);

	/** A job over `records`, its downloads answered by a server that wants the header. */
	async function start(answer: HeaderCall) {
		const { deps } = makeDeps();
		const requests: Array<{ url: string; authorization: string | null }> = [];
		const net: NetOptions = {
			allowPrivateNetwork: false,
			resolver: async () => ["93.184.215.14"],
			fetch: async (input, init) => {
				const url = String(input);
				const authorization = new Headers(init?.headers).get("authorization");
				requests.push({ url, authorization });
				if (url.endsWith("/4.jpg")) return new Response("no", { status: 403 });
				if (authorization !== "Bearer test-download-token-1") {
					return new Response("no", { status: 401 });
				}
				return new Response(new Uint8Array([...PNG_SIGNATURE, requests.length]), {
					headers: { "content-type": "image/png" },
				});
			},
		};
		deps.mediaFetcher = createMediaFetcher(net, deps.monotonic) as typeof deps.mediaFetcher;
		const asked: string[] = [];
		const withAuth = {
			...deps,
			downloadAuth: async (sourceId: string) => {
				asked.push(sourceId);
				return answer;
			},
		};
		deps.source.add("u1", records);
		const created = await createJob(deps, {
			uploadId: "u1",
			template,
			schemaFields: [
				{ slug: "photo", type: "image" },
				{ slug: "body", type: "portableText" },
				{ slug: "flux_source_id", type: "string" },
			],
			mediaMaxBytes: 1000,
			sourceId: "s0",
			feedSourceId: "s1",
		});
		return { deps, withAuth, id: created.id, requests, asked };
	}

	async function runToEnd(deps: Parameters<typeof runBatch>[0], id: string) {
		for (let i = 0; i < 20; i++) {
			const ran = await runBatch(deps, id, "driver");
			if (ran.status !== "running") return ran;
		}
		throw new Error("did not finish");
	}

	/** Every text the job kept: its rows, the journal, the media map, the content, and the log. */
	function keptTexts(deps: ReturnType<typeof makeDeps>["deps"], logged: string[]): string {
		const all = [
			deps.jobs,
			deps.records,
			deps.links,
			deps.mediaMap,
			deps.journal,
			deps.journalMedia,
		].flatMap((kv) => [...kv.rows.values()].map((row) => JSON.stringify(row.value)));
		all.push(...[...deps.content.entries.values()].map((e) => JSON.stringify(e)));
		all.push(...logged);
		return all.join("\n");
	}

	it("keeps no header value in the media map, the journal, the job's rows, the content or any logged line", async () => {
		const logged: string[] = [];
		for (const level of ["log", "info", "warn", "error", "debug"] as const) {
			vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
				logged.push(args.map(String).join(" "));
			});
		}
		const calls: Array<[string, boolean]> = [];
		const { deps, withAuth, id, requests, asked } = await start(async (origin, fresh) => {
			calls.push([origin, fresh]);
			return { authorization: "Bearer test-download-token-1" };
		});
		const done = await runToEnd(withAuth, id);
		expect(done).toMatchObject({ status: "completed", counters: { created: 3, failed: 1 } });
		// The feed source's provider, once per origin for the batch.
		expect(new Set(asked)).toEqual(new Set(["s1"]));
		expect(calls).toEqual([["https://pim.example.com", false]]);
		expect(requests.map((r) => r.authorization)).toEqual(
			Array(4).fill("Bearer test-download-token-1"),
		);
		const rows = [...deps.records.rows.values()].map((r) => r.value);
		expect(rows.find((r) => r.seq === 3)?.errors).toEqual([
			expect.objectContaining({
				code: "media_http_error",
				message: expect.stringContaining("The source doesn't allow this file"),
			}),
		]);
		const kept = keptTexts(deps, logged);
		expect(kept).not.toContain(SECRET_MARK);
		// Stored Portable Text keeps no data-flux attribute, the auth marker included.
		expect(kept).not.toContain("data-flux-attachment-auth");
	});

	it("defers a busy token's record and asks again in the next batch", async () => {
		let calls = 0;
		const { deps, withAuth, id, requests } = await start(async () => {
			calls++;
			if (calls === 1) {
				throw Object.assign(
					new ServiceError("CONNECT_FAILED", "token lock held for test-download-token-9", 503),
					{ tokenBusy: true },
				);
			}
			return { authorization: "Bearer test-download-token-1" };
		});
		const first = await runBatch(withAuth, id, "driver");
		expect(first.status).toBe("running");
		expect(first.cursor.seq).toBe(0);
		expect(requests).toEqual([]);
		expect(calls).toBe(1);
		const done = await runToEnd(withAuth, id);
		expect(done).toMatchObject({ status: "completed", counters: { created: 3, failed: 1 } });
		expect(calls).toBe(2);
		expect(keptTexts(deps, [])).not.toContain(SECRET_MARK);
	});
});
