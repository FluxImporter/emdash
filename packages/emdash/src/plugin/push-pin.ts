import type { ProviderForm, ProviderFormField, PushReceiver } from "../sources/provider.js";

/**
 * What the source pin reads of a kind's push receiver (connectors.md §11.6), bounded by the kind's
 * form when the extension is checked (`pushPinOf`): the toggle, the push-only fields, and the
 * fields a `secretOf` answer may name.
 */
export interface PushPin {
	readonly toggleField: string;
	/** The toggle and the receiver's `pushOnlyFields`. */
	readonly fields: readonly string[];
	/** The form's optional `secret` and `secret-textarea` fields: any other secret answer pins. */
	readonly secretFields: ReadonlySet<string>;
	readonly secretOf: PushReceiver["secretOf"];
}

/** The push pins by source kind. */
export type PushPins = Readonly<Record<string, PushPin>>;

/**
 * Whether the source pin may leave `field` out besides the toggle: an optional `secret` or
 * `secret-textarea` field of the kind's form (and never `credentials`, the whole secrets map). A
 * text, choice or boolean field (`store`, `shop`, `resource`, `status`, `auth`) says what is
 * fetched, so it always pins. A fetch token is a secret field too: one left out only skips the
 * pause for a rotated token, which doesn't make it another source.
 */
function pushSecret(field: ProviderFormField | undefined): field is ProviderFormField {
	return (
		field !== undefined &&
		field.required !== true &&
		(field.type === "secret" || field.type === "secret-textarea") &&
		field.name !== "credentials"
	);
}

/**
 * The push pin of `kind`'s receiver against the kind's form. Throws on a receiver outside the
 * rule: a `toggleField` that isn't a boolean field of the form, or a `pushOnlyFields` that isn't a
 * list of the form's optional secret fields (`pushSecret`).
 */
export function pushPinOf(
	kind: string,
	receiver: PushReceiver,
	form: ProviderForm | undefined,
): PushPin {
	const fail = (what: string): never => {
		throw new Error(`fluximporter: the push receiver "${kind}"'s ${what}`);
	};
	const byName = new Map((form?.fields ?? []).map((f) => [f.name, f]));
	if (byName.get(receiver.toggleField)?.type !== "boolean") {
		fail(`toggleField ${JSON.stringify(receiver.toggleField)} isn't a boolean field of its form`);
	}
	const extra: unknown = receiver.pushOnlyFields;
	if (extra !== undefined && !Array.isArray(extra)) fail("pushOnlyFields isn't a list");
	const fields = [receiver.toggleField];
	for (const name of (extra ?? []) as unknown[]) {
		if (typeof name !== "string" || !pushSecret(byName.get(name))) {
			fail(
				`pushOnlyFields names ${JSON.stringify(name)}, which isn't an optional secret or secret-textarea field of its form`,
			);
		}
		if (!fields.includes(name as string)) fields.push(name as string);
	}
	const secretFields = new Set([...byName.values()].filter(pushSecret).map((f) => f.name));
	return Object.freeze({
		toggleField: receiver.toggleField,
		fields: Object.freeze(fields),
		secretFields,
		secretOf: receiver.secretOf,
	});
}

/**
 * The config keys a source pin leaves out for push (connectors.md §11.6): the toggle field, the
 * push-only fields, and the secret field `secretOf` names for a config with push on (Shopify's
 * `webhookSecret`, a name in the `credentials` map); with `config`, also the one it names for that
 * config. A secret answer that isn't one of the form's optional secret fields, or a `secretOf`
 * that throws, adds nothing. Turning push on or off, or setting or rotating a push-only secret,
 * then neither pauses a schedule nor asks to update one.
 */
export function pushUnpinnedKeys(
	pin: PushPin,
	config?: Readonly<Record<string, unknown>>,
): string[] {
	const keys = new Set(pin.fields);
	for (const probe of [{ [pin.toggleField]: true }, ...(config ? [config] : [])]) {
		try {
			const ref = pin.secretOf(probe);
			if (ref?.from === "secret" && pin.secretFields.has(ref.field)) keys.add(ref.field);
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
