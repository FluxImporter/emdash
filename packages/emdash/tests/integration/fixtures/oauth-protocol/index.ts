/**
 * A test-only stand-in for Flux Importer Pro's OAuth protocol: the core plugin with a fake
 * `OAuthProtocol` (connectors.md §10) that speaks plain OAuth 2.0 to the credential's own token
 * URL. It has no licence gate. `sites/dev` uses it in place of `fluxImporter()`'s entrypoint
 * when `FLUX_DEV_OAUTH_PROTOCOL` names this module (`tests/integration/oauth.test.ts`). It imports
 * the package's own source, the module `sites/dev` loads as `@fluximporter/emdash` (a symlink to
 * this package), so both share one copy.
 */
import {
	createPlugin as createCore,
	type FluxImporterOptions,
	OAuthInvalidGrant,
	type OAuthProtocol,
	type TokenAnswer,
} from "../../../../src/index.js";

async function tokenCall(
	fetch: Parameters<OAuthProtocol["exchange"]>[0]["fetch"],
	tokenUrl: string | undefined,
	form: Record<string, string>,
): Promise<TokenAnswer> {
	if (tokenUrl === undefined) throw new Error("The fixture protocol needs a token URL");
	const res = await fetch(tokenUrl, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
		body: new URLSearchParams(form).toString(),
	});
	const body = (await res.json()) as Record<string, unknown>;
	if (res.status === 400 && body.error === "invalid_grant") throw new OAuthInvalidGrant();
	if (!res.ok || typeof body.access_token !== "string") {
		throw new Error(`The fixture token endpoint answered ${res.status}`);
	}
	return {
		accessToken: body.access_token,
		...(typeof body.refresh_token === "string" ? { refreshToken: body.refresh_token } : {}),
		...(typeof body.expires_in === "number"
			? { expiresAt: Date.now() + body.expires_in * 1000 }
			: {}),
		...(typeof body.scope === "string" ? { scope: body.scope } : {}),
	};
}

const protocol: OAuthProtocol = {
	profiles: { "oauth2-client": ["generic"], "oauth2-code": ["generic"] },
	fixedScope: () => undefined,
	issuer: () => undefined,
	authorizeUrl({ credential, redirectUri, state, challenge, scope }) {
		const url = new URL(credential.authorizeUrl ?? "");
		url.searchParams.set("response_type", "code");
		url.searchParams.set("client_id", credential.clientId);
		url.searchParams.set("redirect_uri", redirectUri);
		url.searchParams.set("state", state);
		url.searchParams.set("code_challenge", challenge);
		url.searchParams.set("code_challenge_method", "S256");
		if (scope !== undefined) url.searchParams.set("scope", scope);
		return url.toString();
	},
	exchange: ({ credential, clientSecret, code, verifier, redirectUri, fetch }) =>
		tokenCall(fetch, credential.tokenUrl, {
			grant_type: "authorization_code",
			code,
			code_verifier: verifier,
			redirect_uri: redirectUri,
			client_id: credential.clientId,
			...(clientSecret === undefined ? {} : { client_secret: clientSecret }),
		}),
	refresh: ({ credential, clientSecret, refreshToken, fetch }) =>
		tokenCall(fetch, credential.tokenUrl, {
			grant_type: "refresh_token",
			refresh_token: refreshToken,
			client_id: credential.clientId,
			...(clientSecret === undefined ? {} : { client_secret: clientSecret }),
		}),
	clientCredentials: ({ credential, clientSecret, fetch }) =>
		tokenCall(fetch, credential.tokenUrl, {
			grant_type: "client_credentials",
			client_id: credential.clientId,
			client_secret: clientSecret,
		}),
	require: async () => {},
};

export function createPlugin(options: FluxImporterOptions = {}) {
	return createCore(options, { oauth: protocol });
}

export default createPlugin;
