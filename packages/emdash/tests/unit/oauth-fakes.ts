import { vi } from "vitest";
import {
	CREDENTIALS_SETTING,
	type CredentialInput,
	getCredential,
	type OAuthTokens,
	oauthIdentity,
	setCredential,
	setOAuthTokens,
} from "../../src/plugin/credentials.js";
import type { OAuthProtocol, ProviderContext, TokenAnswer } from "../../src/sources/provider.js";
import type { MemorySettings } from "./fakes.js";

/** The fixtures' clock: 2026-12-01T12:00:00Z. */
export const FIXTURE_NOW = Date.parse("2026-12-01T12:00:00.000Z");

/**
 * A virtual clock for the lock's waits. `sleep` and `after` queue virtual timers; one fires per
 * real millisecond, jumping the clock to it, so every await in between (WebCrypto included) runs
 * before the next one. `advance` moves the clock by hand.
 */
export class VirtualClock {
	t: number;
	private timers: { at: number; seq: number; fire: () => void }[] = [];
	private seq = 0;
	private pumping = false;

	constructor(start = FIXTURE_NOW) {
		this.t = start;
	}

	now = () => this.t;

	sleep = (ms: number) => new Promise<void>((resolve) => this.at(ms, resolve));

	/** Resolves `ms` virtual milliseconds from now with `value` (called, when a function). */
	after<T>(ms: number, value: T | (() => T | Promise<T>)): Promise<T> {
		return new Promise<T>((resolve, reject) =>
			this.at(ms, () => {
				try {
					resolve(typeof value === "function" ? (value as () => T | Promise<T>)() : value);
				} catch (e) {
					reject(e);
				}
			}),
		);
	}

	advance(ms: number) {
		this.t += ms;
	}

	private at(ms: number, fire: () => void) {
		this.timers.push({ at: this.t + ms, seq: this.seq++, fire });
		this.pump();
	}

	private pump() {
		if (this.pumping) return;
		this.pumping = true;
		setTimeout(() => this.tick(), 1);
	}

	private tick() {
		this.pumping = false;
		this.timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
		const next = this.timers.shift();
		if (!next) return;
		this.t = Math.max(this.t, next.at);
		next.fire();
		if (this.timers.length > 0) this.pump();
	}
}

/** Makes the next `n` compare-and-sets of the credentials lose (Infinity: all of them). */
export function loseWrites(settings: MemorySettings, n: number) {
	let left = n;
	settings.beforeWrite = () => {
		if (left <= 0) return;
		left--;
		const row = settings.values.get(CREDENTIALS_SETTING);
		if (row) settings.put(CREDENTIALS_SETTING, row.value);
	};
}

export const CODE_CREDENTIAL = {
	kind: "oauth2-code",
	profile: "generic",
	authorizeUrl: "https://auth.example.com/oauth/authorize",
	tokenUrl: "https://auth.example.com/oauth/token",
	clientId: "flux-fixture-client",
	clientSecret: "test-client-secret-not-real",
	scope: "catalog.read",
} as const satisfies CredentialInput;

export const CLIENT_CREDENTIAL = {
	kind: "oauth2-client",
	profile: "generic",
	tokenUrl: "https://auth.example.com/oauth/token",
	clientId: "flux-fixture-client",
	clientSecret: "test-client-secret-not-real",
	scope: "catalog.read",
} as const satisfies CredentialInput;

export const GOOGLE_CREDENTIAL = {
	kind: "oauth2-code",
	profile: "google",
	clientId: "test-google-client-id-not-real",
	clientSecret: "test-google-client-secret-not-real",
} as const satisfies CredentialInput;

export const SHOPIFY_CREDENTIAL = {
	kind: "oauth2-code",
	profile: "shopify",
	shop: "flux-fixture.myshopify.com",
	clientId: "test-shopify-client-id-not-real",
	clientSecret: "test-shopify-client-secret-not-real",
} as const satisfies CredentialInput;

export function fixtureTokens(over: Partial<OAuthTokens> = {}): OAuthTokens {
	return {
		accessToken: "fixture-access",
		refreshToken: "fixture-refresh",
		expiresAt: FIXTURE_NOW + 3_600_000,
		scope: "catalog.read",
		connectedAt: FIXTURE_NOW - 86_400_000,
		connectedBy: "u1",
		...over,
	};
}

/** Saves `credential` under `name`, with `tokens` written through the core's own write. */
export async function saveOAuth(
	settings: MemorySettings,
	name: string,
	credential: CredentialInput,
	tokens?: OAuthTokens,
) {
	await setCredential(settings, name, credential);
	if (tokens) {
		const stored = await getCredential(settings, name);
		if (!stored) throw new Error("not saved");
		await setOAuthTokens(settings, name, tokens, await oauthIdentity(stored), {
			deadline: Number.POSITIVE_INFINITY,
		});
	}
}

type Arg<K extends keyof OAuthProtocol> =
	NonNullable<OAuthProtocol[K]> extends (input: infer I) => unknown ? I : never;

/** The stored token state of `name`, if any. */
export async function tokensOf(settings: MemorySettings, name: string) {
	const c = await getCredential(settings, name);
	return c && "tokens" in c ? c.tokens : undefined;
}

/** Whether `name` is marked to reconnect. */
export async function needsReconnectOf(settings: MemorySettings, name: string) {
	const c = await getCredential(settings, name);
	return c?.kind === "oauth2-code" && c.needsReconnect === true;
}

/** A protocol stub with Pro's issuers and fixed scopes; each function is a spy. */
export function stubProtocol(answer: TokenAnswer = newAnswer()) {
	return {
		profiles: {
			"oauth2-client": ["generic", "shopify"] as const,
			"oauth2-code": ["generic", "google", "shopify"] as const,
		},
		fixedScope: vi.fn((profile: string) =>
			profile === "google"
				? "https://www.googleapis.com/auth/spreadsheets.readonly"
				: profile === "shopify"
					? "read_products,read_content"
					: undefined,
		),
		issuer: vi.fn((profile: string) =>
			profile === "google" ? { issuer: "https://accounts.google.com", required: true } : undefined,
		),
		authorizeUrl: vi.fn(
			(input: { state: string; challenge: string }) =>
				`https://auth.example.com/oauth/authorize?state=${input.state}&code_challenge=${input.challenge}`,
		),
		verifyCallback: vi.fn(async (_input: Arg<"verifyCallback">) => true),
		exchange: vi.fn(async (_input: Arg<"exchange">) => answer),
		refresh: vi.fn(async (_input: Arg<"refresh">) => answer),
		clientCredentials: vi.fn(async (_input: Arg<"clientCredentials">) => answer),
		revoke: vi.fn(async (_input: Arg<"revoke">) => {}),
		require: vi.fn(async (_context: ProviderContext) => {}),
	} satisfies OAuthProtocol;
}

export function newAnswer(over: Partial<TokenAnswer> = {}): TokenAnswer {
	return {
		accessToken: "new-access",
		refreshToken: "rotated-refresh",
		expiresAt: FIXTURE_NOW + 7_200_000,
		...over,
	};
}

export const noContext = () => ({}) as ProviderContext;
