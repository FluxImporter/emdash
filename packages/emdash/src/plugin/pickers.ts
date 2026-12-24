import type { RouteContext } from "emdash";
import { PluginRouteError } from "emdash";
import { z } from "zod";
import {
	CREDENTIAL_NAME,
	type CredentialSettings,
	getCredential,
	isOAuthCredential,
	SECRET_VALUE,
} from "./credentials.js";
import { withRuntime } from "./runtime.js";
import { ServiceError } from "./service.js";
import { openFileField, providerErrorOf } from "./sources.js";

/**
 * The picker request a choice field's route gets (docs/shared/connectors.md §2.8): the non-secret
 * fields so far, each stored secret's credential name, and each secret typed but not yet saved.
 * Strict, so a misspelt key is refused instead of ignored.
 */
const PICKER_INPUT = z
	.object({
		config: z.record(z.string(), z.unknown()).optional(),
		credentials: z.record(z.string(), z.string().regex(CREDENTIAL_NAME)).optional(),
		// What the credential store would save (`SECRET_VALUE`); empty is "not typed".
		secrets: z
			.record(
				z.string(),
				z.string().refine((value) => value === "" || SECRET_VALUE.test(value)),
			)
			.optional(),
	})
	.strict();

/**
 * Reads a picker route's body for an extension (Flux Importer Pro's `pro/airtable/bases` and the
 * like). Answers the config and the values of the secrets named in `secretNames`: a typed value
 * wins over a stored credential, and any other secret, typed or stored, is dropped unread. A
 * malformed body is `400 BAD_REQUEST`; a credential deleted since is `400 CREDENTIAL_MISSING`, as
 * for a fetch. The answer holds secrets: the route must never return or log them.
 */
export async function readPickerInput(
	ctx: Pick<RouteContext<unknown>, "input"> & { settings: CredentialSettings },
	secretNames: readonly string[],
): Promise<{ config: Record<string, unknown>; secrets: Record<string, string> }> {
	const parsed = PICKER_INPUT.safeParse(ctx.input);
	if (!parsed.success) {
		throw new PluginRouteError(
			"BAD_REQUEST",
			"A picker request is { config, credentials, secrets }: an object of settings, secret names to credential names, and secret names to typed values the credential store would accept",
			400,
		);
	}
	const { config = {}, credentials = {}, secrets: typed = {} } = parsed.data;
	const secrets: Record<string, string> = {};
	for (const name of secretNames) {
		const value = Object.hasOwn(typed, name) ? typed[name] : undefined;
		if (value !== undefined && value !== "") {
			secrets[name] = value;
			continue;
		}
		const credential = Object.hasOwn(credentials, name) ? credentials[name] : undefined;
		if (credential === undefined) continue;
		const stored = await getCredential(ctx.settings, credential);
		if (!stored) {
			throw new PluginRouteError(
				"CREDENTIAL_MISSING",
				`Credential "${credential}" does not exist`,
				400,
			);
		}
		// An OAuth credential reaches a picker as a token source (ProviderContext.tokenSource).
		if (!isOAuthCredential(stored)) secrets[name] = stored.value;
	}
	return { config, secrets };
}

/**
 * The picker reader for an extension's routes (connectors.md §2.8), as `createExtensionFetch()`
 * builds the guarded fetch: what `ProviderContext.readFile` does for a provider. Given a file
 * field's value from a picker request's `config`, it opens that upload read-only; any value that
 * names no file field's upload as its staged record has it, and a file that is gone, rejects with
 * a `ServiceError` `BAD_CONFIG` ("Upload the file again"), which `providerRouteError` answers 400.
 */
export function createFileReader(): (value: unknown) => Promise<ReadableStream<Uint8Array>> {
	return (value) =>
		withRuntime(async (runtime) => {
			if (!runtime.storage) {
				throw new PluginRouteError("NOT_CONFIGURED", "EmDash storage is not configured", 500);
			}
			return openFileField(runtime.storage, value);
		});
}

/** Codes the admin can fix in the source dialog: a picker answers them with 400. */
const FIXABLE = new Set([
	"BAD_CONFIG",
	"AUTH_FAILED",
	"NOT_FOUND",
	"BAD_REQUEST",
	"CREDENTIAL_MISSING",
]);

/**
 * What an extension's picker route throws for a failure (connectors.md §2.8): a picker answers
 * only 400 or 503. A `ProviderError` (from any copy of the core) keeps its code and message, and
 * its status comes from its code alone: 400 for a problem the admin can fix in the form
 * (`BAD_CONFIG`, `AUTH_FAILED`, `NOT_FOUND`, `BAD_REQUEST`, `CREDENTIAL_MISSING`), 503 for the rest
 * (rate limits, upstream failures, timeouts, the network). A `PluginRouteError` (such as
 * `readPickerInput`'s) keeps its code and message, a 4xx but 429 as 400 and anything else as 503. A
 * core `ServiceError` (the picker reader's `BAD_CONFIG`, connectors.md §2.8) keeps its code and
 * message, with its status from its code as a `ProviderError`'s. Any other error is
 * `503 PROVIDER_FAILED` without its message, which could quote a secret.
 */
export function providerRouteError(e: unknown): PluginRouteError {
	if (e instanceof PluginRouteError) {
		if (e.status === 400 || e.status === 503) return e;
		// A rate limit (429) is a wait, not something to fix in the form.
		const status = e.status >= 400 && e.status < 500 && e.status !== 429 ? 400 : 503;
		return new PluginRouteError(e.code, e.message, status, e.details);
	}
	if (e instanceof ServiceError) {
		return new PluginRouteError(e.code, e.message, FIXABLE.has(e.code) ? 400 : 503);
	}
	const provider = providerErrorOf(e);
	if (!provider) return new PluginRouteError("PROVIDER_FAILED", "The connector failed", 503);
	const { code } = provider;
	return new PluginRouteError(code, (e as Error).message, FIXABLE.has(code) ? 400 : 503);
}
