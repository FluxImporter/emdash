import type { RouteContext } from "emdash";
import { PluginRouteError } from "emdash";
import { z } from "zod";
import {
	CREDENTIAL_NAME,
	type CredentialSettings,
	getCredential,
	SECRET_VALUE,
} from "./credentials.js";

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
 * malformed body is `400 BAD_REQUEST`; a credential deleted since is `409 CREDENTIAL_MISSING`, as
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
				409,
			);
		}
		secrets[name] = stored.value;
	}
	return { config, secrets };
}
