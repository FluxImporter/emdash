import type { PushReceiver } from "../sources/provider.js";

/** The receivers by source kind, as an extension registers them. */
export type PushReceivers = Readonly<Record<string, PushReceiver>>;

/**
 * The config keys a source pin leaves out for push (connectors.md §11.6): the receiver's toggle
 * field, the fields it declares push-only (`pushOnlyFields`), and the secret field it names for a
 * config with push on (Shopify's `webhookSecret`, a name in the `credentials` map). With `config`, also the secret field it names
 * for that config. Turning push on or off, or setting or rotating a push-only secret, then
 * neither pauses a schedule nor asks to update one. A `secretOf` that throws adds nothing.
 */
export function pushUnpinnedKeys(
	receiver: PushReceiver,
	config?: Readonly<Record<string, unknown>>,
): string[] {
	const keys = new Set([receiver.toggleField, ...(receiver.pushOnlyFields ?? [])]);
	for (const probe of [{ [receiver.toggleField]: true }, ...(config ? [config] : [])]) {
		try {
			const ref = receiver.secretOf(probe);
			if (ref?.from === "secret") keys.add(ref.field);
		} catch {
			// A receiver that can't answer for this config names no secret field.
		}
	}
	return [...keys];
}

/**
 * `config` without `keys`, both as config keys and as names in its `credentials` map, where a
 * secret field's name lives (Shopify's `webhookSecret`). A map left empty by that goes too, so a
 * config that holds nothing push owns comes back as it was (the pin older cores stored).
 */
export function withoutKeys(
	config: Readonly<Record<string, unknown>>,
	keys: ReadonlySet<string>,
): Record<string, unknown> {
	const out = Object.fromEntries(Object.entries(config).filter(([key]) => !keys.has(key)));
	const map = out.credentials;
	if (map !== null && typeof map === "object" && !Array.isArray(map)) {
		const entries = Object.entries(map);
		const kept = entries.filter(([key]) => !keys.has(key));
		if (kept.length < entries.length) {
			if (kept.length === 0) delete out.credentials;
			else out.credentials = Object.fromEntries(kept);
		}
	}
	return out;
}
