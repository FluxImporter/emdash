import { Banner, Button, Checkbox, Input, Select, Textarea } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react";
import { type ChangeEvent, useEffect, useId, useRef, useState } from "react";
import type { CredentialInfo } from "../../../plugin/credentials.js";
import type { SourceRow } from "../../../plugin/sources.js";
import type {
	PickerAnswer,
	PickerItem,
	ProviderFileValue,
	ProviderForm,
	ProviderFormField,
} from "../../../sources/provider.js";
import { api, type PickerRequest } from "../../api.js";
import { ApiError, redact } from "../../api-error.js";
import { describeError } from "../../errors.js";
import { type Msg, useT, type Values } from "../../i18n.js";
import { M as PAGE } from "../../messages.js";
import { credentialsOf, sizeLabel } from "./display.js";
import { M } from "./messages.js";

/**
 * A provider's form in the source dialog (`ProviderForm`, from `sources/kinds`). The form comes
 * from a wrapper package, so its label, notice and help are shown as plain text, never as markup.
 * Secrets are never read back: a stored one shows as stored, a blank field keeps it, "Remove"
 * drops it. A read-only field (SFTP's host key, pinned by a fetch) shows its value with "Forget".
 * A choice field is a select whose items its route answers (connectors.md §2.8), asked once the
 * fields it waits for have values, or whose items its form lists (`choices.options`). A file field
 * (Wave 5) uploads its file through the upload route at once, and shows its name and size with
 * "Replace".
 */

/** What the form holds while it is edited. */
export interface ProviderValues {
	/**
	 * Each non-secret field: text for text, textarea, number and choice fields (a number choice's
	 * value as its digits); true or false for a boolean.
	 */
	fields: Record<string, string | boolean>;
	/** Each secret's newly typed value; blank keeps a stored one. */
	secrets: Record<string, string>;
	/** The stored secrets removed and the read-only values forgotten, by field name. */
	cleared: readonly string[];
	/** Each file field's upload (connectors.md §2.8): the stored one, or one uploaded since. */
	files?: Record<string, ProviderFileValue | null>;
}

const isSecret = (f: ProviderFormField) => f.type === "secret" || f.type === "secret-textarea";
const isFile = (f: ProviderFormField) => f.type === "file";

/** A stored file field's value, when it is one: `{ uploadId, name, bytes, sha256 }`. */
function storedFile(value: unknown): ProviderFileValue | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
	const { uploadId, name, bytes, sha256 } = value as Record<string, unknown>;
	return typeof uploadId === "string" &&
		typeof name === "string" &&
		typeof bytes === "number" &&
		typeof sha256 === "string"
		? { uploadId, name, bytes, sha256 }
		: null;
}

/** A stored list of strings, which a text field shows as its items joined with ", ". */
const isTextList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((item) => typeof item === "string");

/** A shown list's text as a list: the pieces between commas, trimmed, without empty ones. */
const listOf = (text: string) =>
	text
		.split(",")
		.map((piece) => piece.trim())
		.filter((piece) => piece !== "");

/** A file field's upload in the form, or null. */
const fileOf = (values: ProviderValues, f: ProviderFormField) => values.files?.[f.name] ?? null;
/** An OAuth credential field (connectors.md §2.8): its value is a stored credential's name. */
const isCredential = (f: ProviderFormField) => f.type === "credential";

/** A config's `credentials`: each secret's name to a stored credential's name. */
function credentialMap(
	config: Readonly<Record<string, unknown>> | undefined,
): Record<string, string> {
	const map = config?.credentials;
	if (map === null || typeof map !== "object" || Array.isArray(map)) return {};
	return Object.fromEntries(
		Object.entries(map).filter((e): e is [string, string] => typeof e[1] === "string"),
	);
}

/**
 * The form's first values: each field's default, or for an edit the stored config's value where
 * it has one (a source made over the API may leave out a field that has a default). A text
 * field's stored list of strings (WordPress's `statuses` and `meta`) shows as its items joined
 * with ", ".
 */
export function initialValues(
	form: ProviderForm,
	stored?: Readonly<Record<string, unknown>>,
): ProviderValues {
	const fields: Record<string, string | boolean> = {};
	const files: Record<string, ProviderFileValue | null> = {};
	const names = credentialMap(stored);
	for (const f of form.fields) {
		if (isSecret(f)) continue;
		if (isFile(f)) {
			files[f.name] = storedFile(stored?.[f.name]);
			continue;
		}
		if (isCredential(f)) {
			fields[f.name] = names[f.name] ?? "";
			continue;
		}
		const value = stored?.[f.name] === undefined ? f.default : stored[f.name];
		fields[f.name] =
			f.type === "boolean"
				? value === true
				: typeof value === "string" || typeof value === "number"
					? String(value)
					: f.type === "text" && isTextList(value)
						? value.join(", ")
						: "";
	}
	return {
		fields,
		secrets: {},
		cleared: [],
		...(Object.keys(files).length > 0 ? { files } : {}),
	};
}

/**
 * A number field's text as a number; undefined when blank, NaN when it isn't a whole number in
 * decimal digits (`Number` also takes "22.5", "1e3" and "0x16"). Every connector setting a form
 * asks as a number (a port) is a whole number.
 */
function numberOf(text: string): number | undefined {
	const trimmed = text.trim();
	if (trimmed === "") return undefined;
	return /^-?\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/**
 * A text field's value as config stores it: trimmed text (not a textarea's), a whole number for a
 * number field or a number choice (NaN when it isn't one); undefined when blank.
 */
function typedValue(f: ProviderFormField, value: string): string | number | undefined {
	const text = f.type === "text" || f.type === "choice" ? value.trim() : value;
	if (f.type === "number") return numberOf(text);
	if (text === "") return undefined;
	// A number choice's value is a whole number, as a number field's is ("1.5" and "1e3" are NaN).
	return f.type === "choice" && f.choices?.valueType === "number"
		? (numberOf(text) ?? Number.NaN)
		: text;
}

/**
 * The config the form describes, without `credentials`. An edit starts from the stored config and
 * writes only the fields changed since it opened, so keys the form doesn't show stay as they are.
 * A blank text or number field is left out. A text field that shows a stored list of strings
 * saves a list when it changes, the pieces between commas, and removes the key when it is blank,
 * so the provider's default applies; an untouched empty list stays as stored (connectors.md §2.8).
 * A forgotten read-only value is dropped, and so is every read-only value when `host` or `port`
 * changes: a pin belongs to the server it came from.
 */
function configOf(
	form: ProviderForm,
	values: ProviderValues,
	stored: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
	const { credentials: _credentials, ...rest } = stored ?? {};
	const config: Record<string, unknown> = rest;
	const initial = stored === undefined ? undefined : initialValues(form, stored);
	for (const f of form.fields) {
		if (isSecret(f) || isCredential(f)) continue;
		if (isFile(f)) {
			const file = fileOf(values, f);
			// An unchanged stored file stays as stored.
			if (initial !== undefined && file?.uploadId === initial.files?.[f.name]?.uploadId) continue;
			if (file === null) delete config[f.name];
			else config[f.name] = file;
			continue;
		}
		if (f.readOnly) {
			if (values.cleared.includes(f.name)) delete config[f.name];
			continue;
		}
		const value = values.fields[f.name] ?? "";
		const unchanged = initial !== undefined && value === initial.fields[f.name];
		const storedValue = stored?.[f.name];
		const storedList = f.type === "text" && isTextList(storedValue);
		// A blank field that showed a stored list removes it, so the provider's default applies
		// (ruling 12-24). An untouched empty list stays as stored: Pro's parsers always store
		// `meta: []`, which must not look edited (dialog-lists review I1).
		if (storedList && typeof value === "string" && listOf(value).length === 0) {
			if (unchanged && storedValue.length === 0) continue;
			delete config[f.name];
			continue;
		}
		if (unchanged) continue;
		if (typeof value === "boolean") config[f.name] = value;
		else if (storedList) config[f.name] = listOf(value as string);
		else {
			const typed = typedValue(f, value);
			if (typed === undefined) delete config[f.name];
			else config[f.name] = typed;
		}
	}
	if (stored !== undefined && (config.host !== stored.host || config.port !== stored.port)) {
		for (const f of form.fields) if (f.readOnly) delete config[f.name];
	}
	return config;
}

/** A source name as a credential name's start: lowercase a-z, 0-9 and single hyphens. */
function slug(text: string): string {
	return text
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

/** At most `max` characters of `text`, without a trailing hyphen. */
const cut = (text: string, max: number) => text.slice(0, max).replace(/-+$/, "");

/**
 * The credential name for a source's secret: the source name as a slug cut to 40 characters, `-`,
 * the secret's name lowercased, then `-2`, `-3`… until the name is not in `taken`. It always
 * matches `CREDENTIAL_NAME` (1-64 of a-z, 0-9 and -).
 */
export function credentialNameFor(
	sourceName: string,
	secret: string,
	taken: ReadonlySet<string>,
): string {
	const base = cut(`${cut(slug(sourceName), 40) || "source"}-${slug(secret) || "secret"}`, 64);
	if (!taken.has(base)) return base;
	for (let n = 2; ; n++) {
		const suffix = `-${n}`;
		const name = `${cut(base, 64 - suffix.length)}${suffix}`;
		if (!taken.has(name)) return name;
	}
}

/** A secret to save before the source: in place (`created: false`) or under a new name. */
export interface SecretWrite {
	name: string;
	value: string;
	created: boolean;
}

/**
 * What a save sends: the config with `credentials`, and the secrets to save first. A typed secret
 * replaces its stored credential in place when that is a secret no other source names, and gets a
 * new name (`credentialNameFor`) otherwise. A blank one keeps its stored name unless removed.
 */
export function providerSave(
	form: ProviderForm,
	values: ProviderValues,
	opts: {
		sourceName: string;
		source?: Pick<SourceRow, "id" | "config">;
		credentials: readonly CredentialInfo[];
		sources: readonly SourceRow[];
	},
): { config: Record<string, unknown>; writes: SecretWrite[] } {
	const stored = opts.source?.config;
	const storedNames = credentialMap(stored);
	const taken = new Set(opts.credentials.map((c) => c.name));
	const credentials: Record<string, string> = {};
	const writes: SecretWrite[] = [];
	for (const f of form.fields) {
		if (!isSecret(f)) continue;
		const current = storedNames[f.name];
		const removed = values.cleared.includes(f.name);
		const value = removed ? "" : (values.secrets[f.name] ?? "");
		if (value === "") {
			if (current !== undefined && !removed) credentials[f.name] = current;
			continue;
		}
		const own =
			current !== undefined &&
			opts.credentials.some((c) => c.name === current && c.kind === "secret") &&
			!opts.sources.some((s) => s.id !== opts.source?.id && credentialsOf(s).includes(current));
		const name = own ? current : credentialNameFor(opts.sourceName, f.name, taken);
		taken.add(name);
		credentials[f.name] = name;
		writes.push({ name, value, created: !own });
	}
	// An OAuth credential field names an existing credential; nothing is saved for it.
	for (const f of form.fields) {
		if (!isCredential(f)) continue;
		const chosen = values.fields[f.name];
		if (typeof chosen === "string" && chosen !== "") credentials[f.name] = chosen;
	}
	const config = configOf(form, values, stored);
	if (Object.keys(credentials).length > 0) config.credentials = credentials;
	return { config, writes };
}

/** Whether the form can be saved: required fields filled, numbers valid, required secrets set. */
export function providerReady(
	form: ProviderForm,
	values: ProviderValues,
	stored: Readonly<Record<string, unknown>> | undefined,
): boolean {
	const storedNames = credentialMap(stored);
	return form.fields.every((f) => {
		if (f.readOnly) return true;
		if (isSecret(f)) {
			const kept = storedNames[f.name] !== undefined && !values.cleared.includes(f.name);
			return !f.required || kept || (values.secrets[f.name] ?? "") !== "";
		}
		if (isFile(f)) return !f.required || fileOf(values, f) !== null;
		const value = values.fields[f.name] ?? "";
		if (isCredential(f)) return !f.required || value !== "";
		if (typeof value === "boolean") return true;
		if (f.type === "number" || f.type === "choice") {
			const typed = typedValue(f, value);
			if (typed === undefined) return !f.required;
			return typeof typed === "string" || Number.isFinite(typed);
		}
		// A field that shows a stored list is blank when nothing is left once split (" , ").
		if (f.type === "text" && isTextList(stored?.[f.name])) {
			return !f.required || listOf(value).length > 0;
		}
		return !f.required || value.trim() !== "";
	});
}

/** Whether a field has a value a choice field can wait for: a typed or stored secret counts. */
function hasValue(
	f: ProviderFormField,
	values: ProviderValues,
	storedNames: Readonly<Record<string, string>>,
): boolean {
	if (values.cleared.includes(f.name)) return false;
	if (isSecret(f))
		return (values.secrets[f.name] ?? "") !== "" || storedNames[f.name] !== undefined;
	// A file field has a value once it has an upload (connectors.md §2.8).
	if (isFile(f)) return fileOf(values, f) !== null;
	const value = values.fields[f.name] ?? "";
	if (typeof value === "boolean") return true;
	if (isCredential(f)) return value !== "";
	const typed = typedValue(f, value);
	return typed !== undefined && !Number.isNaN(typed);
}

/** An `after` entry's field names: one, or a list of which any one will do. */
const namesOf = (entry: string | readonly string[]): readonly string[] =>
	typeof entry === "string" ? [entry] : entry;

/** The `after` entries of a choice field that have no value yet (connectors.md §2.8). */
function unmetEntries(
	form: ProviderForm,
	values: ProviderValues,
	storedNames: Readonly<Record<string, string>>,
	field: ProviderFormField,
): ProviderFormField[][] {
	const byName = new Map(form.fields.map((f) => [f.name, f]));
	return (field.choices?.after ?? []).flatMap((entry) => {
		const fields = namesOf(entry).flatMap((name) => byName.get(name) ?? []);
		return fields.some((f) => hasValue(f, values, storedNames)) ? [] : [fields];
	});
}

/**
 * What a choice field's route is asked (connectors.md §2.8): the non-secret fields before it and
 * those it waits for, wherever the form lists them, that have a value; each secret typed in the
 * form (`secrets`) and each stored one otherwise kept (`credentials`, by credential name); empty
 * maps are left out. Null until every `choices.after` entry has a value: a name when its field
 * has one, a list when any of its fields does.
 */
export function pickerRequest(
	form: ProviderForm,
	values: ProviderValues,
	stored: Readonly<Record<string, unknown>> | undefined,
	field: ProviderFormField,
): PickerRequest | null {
	const storedNames = credentialMap(stored);
	if (unmetEntries(form, values, storedNames, field).length > 0) return null;
	const after = new Set((field.choices?.after ?? []).flatMap(namesOf));
	const config: Record<string, unknown> = {};
	let before = true;
	for (const f of form.fields) {
		if (f === field) before = false;
		if (!(before || after.has(f.name))) continue;
		if (isSecret(f) || isCredential(f) || !hasValue(f, values, storedNames)) continue;
		// A file field's upload goes as its object (connectors.md §2.8).
		if (isFile(f)) {
			config[f.name] = fileOf(values, f);
			continue;
		}
		const value = values.fields[f.name] ?? "";
		config[f.name] = typeof value === "boolean" ? value : typedValue(f, value);
	}
	const credentials: Record<string, string> = {};
	const secrets: Record<string, string> = {};
	for (const f of form.fields) {
		if (!isSecret(f) || values.cleared.includes(f.name)) continue;
		const typed = values.secrets[f.name] ?? "";
		const name = storedNames[f.name];
		if (typed !== "") secrets[f.name] = typed;
		else if (name !== undefined) credentials[f.name] = name;
	}
	// A chosen OAuth credential goes by name, never in `secrets` (connectors.md §2.8).
	for (const f of form.fields) {
		const chosen = values.fields[f.name];
		if (isCredential(f) && typeof chosen === "string" && chosen !== "") {
			credentials[f.name] = chosen;
		}
	}
	return {
		config,
		...(Object.keys(credentials).length > 0 ? { credentials } : {}),
		...(Object.keys(secrets).length > 0 ? { secrets } : {}),
	};
}

/** How long typing must pause before a choice field asks its route again. */
const PICK_DELAY_MS = 400;
/** The most items a choice field shows (connectors.md §2.8). */
const PICK_MAX_ITEMS = 1000;

/**
 * The well-formed items of a route's answer, each value once (the first wins), at most 1,000, and
 * its notice.
 */
function readAnswer(answer: PickerAnswer | null | undefined): {
	items: PickerItem[];
	notice?: string;
} {
	const seen = new Set<string>();
	const items = Array.isArray(answer?.items)
		? answer.items
				.filter((i): i is PickerItem => {
					if (typeof i !== "object" || i === null || typeof i.label !== "string") return false;
					if (typeof i.value !== "string" && !Number.isFinite(i.value)) return false;
					const value = String(i.value);
					if (seen.has(value)) return false;
					seen.add(value);
					return true;
				})
				.slice(0, PICK_MAX_ITEMS)
		: [];
	return typeof answer?.notice === "string" ? { items, notice: answer.notice } : { items };
}

/**
 * A choice route's failure for the admin: the route's own message (the connector's, such as
 * "Airtable refused the token"), except for sign-in, permission and network failures, which read
 * as everywhere else.
 */
function pickerError(e: unknown): { text: string } | { msg: Msg; values?: Values } {
	if (e instanceof ApiError && e.status !== 401 && e.status !== 403) {
		return { text: redact(e.message) };
	}
	const { msg, values } = describeError(e);
	return values === undefined ? { msg } : { msg, values };
}

type PickState =
	| { key: string; items: PickerItem[]; notice?: string }
	| { key: string; error: unknown };

/** The select's value for "Other…" (`allowOther`): no option's value, which can't hold NUL. */
const OTHER = "\u0000other";

/**
 * A choice field: a select of the items its route answers, or of its form's fixed `options`,
 * which no route is asked for. It waits, saying for which fields, until `pickerRequest` has a
 * request, and asks the route again once the request stops changing for `PICK_DELAY_MS`. A value
 * the answer doesn't list (a stored base since deleted) stays, shown as "<value> (not found)"; an
 * item whose value is "" (Airtable's "All records") is selected for an empty value. The route's
 * error shows under the select with "Try again"; a change to a field the request holds asks again
 * too. The answer's notice describes the select.
 *
 * With `allowOther` (Wave 3: S3's bucket, which many keys can't list, and Notion's data source,
 * whose ID can be pasted) the select ends with "Other…", which opens a text box for a value the
 * list lacks. Choosing it keeps the current value in the box, to edit. A stored value the list
 * lacks shows in the box as typed, never as "(not found)", once the list isn't loading.
 */
function ChoiceField(props: {
	field: ProviderFormField;
	form: ProviderForm;
	values: ProviderValues;
	stored: Readonly<Record<string, unknown>> | undefined;
	onSelect(value: string): void;
}) {
	const t = useT();
	const { field: f, form, values, stored } = props;
	const fixed = Array.isArray(f.choices?.options) ? f.choices.options : null;
	// A fixed list asks no route.
	const route = fixed === null ? (f.choices?.route ?? "") : null;
	const allowOther = f.choices?.allowOther === true;
	const request = pickerRequest(form, values, stored, f);
	// "Try again" bumps `attempt`, which is part of the key, so the same request is asked again.
	const [attempt, setAttempt] = useState(0);
	const key = request === null ? null : `${attempt}\n${JSON.stringify(request)}`;
	const [state, setState] = useState<PickState | null>(null);
	const [otherChosen, setOtherChosen] = useState(false);
	useEffect(() => {
		if (key === null || route === null) return;
		const controller = new AbortController();
		const body = JSON.parse(key.slice(key.indexOf("\n") + 1)) as PickerRequest;
		const timer = setTimeout(() => {
			api.pick(route, body, controller.signal).then(
				(answer) => {
					if (!controller.signal.aborted) setState({ key, ...readAnswer(answer) });
				},
				(error: unknown) => {
					if (!controller.signal.aborted) setState({ key, error });
				},
			);
		}, PICK_DELAY_MS);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, [key, route]);

	// A fixed list is there at once; it waits for its `after` fields only to be enabled.
	const current =
		fixed !== null
			? { key: key ?? "", ...readAnswer({ items: [...fixed] }) }
			: state !== null && state.key === key
				? state
				: null;
	const loaded = current !== null && "items" in current ? current : null;
	const failed = current !== null && "error" in current ? pickerError(current.error) : null;
	const loading = key !== null && current === null;
	const raw = values.fields[f.name];
	const value = typeof raw === "string" ? raw : "";
	const items = (loaded?.items ?? [])
		.map((i) => ({ value: String(i.value), label: i.label }))
		// "Other…" owns its value: a route item with it would open the text box.
		.filter((i) => i.value !== OTHER);
	const listed = items.some((i) => i.value === value);
	// Typed in the box: "Other…" chosen, or a value the list lacks once it isn't loading.
	const other = allowOther && (otherChosen || (value !== "" && !listed && !loading));
	if (value !== "" && !listed && !other) {
		items.push({ value, label: loaded ? t(M.choiceNotFound, { value }) : value });
	}
	if (allowOther) items.push({ value: OTHER, label: t(M.choiceOther) });
	// An empty value shows as selected only when an item stands for it.
	const selected = other ? OTHER : value !== "" || items.some((i) => i.value === "") ? value : null;
	const storedNames = credentialMap(stored);
	// "Spreadsheet and Service account key or API key": each entry's labels joined with "or",
	// the entries with "and" (connectors.md §2.8).
	const joined = (labels: readonly string[], last: Msg) =>
		labels.length < 2
			? (labels[0] ?? "")
			: t(last, { list: labels.slice(0, -1).join(", "), last: labels.at(-1) ?? "" });
	const waitingFor =
		key !== null
			? []
			: unmetEntries(form, values, storedNames, f).map((fields) =>
					joined(
						fields.map((x) => x.label),
						M.listOr,
					),
				);
	const empty =
		loaded !== null && loaded.items.length === 0 && loaded.notice === undefined && !allowOther;
	const lines =
		waitingFor.length > 0
			? [t(M.choiceWaiting, { fields: joined(waitingFor, M.listAnd) })]
			: [loaded?.notice ?? (empty ? t(M.choiceEmpty) : undefined), f.help].filter(
					(line): line is string => line !== undefined,
				);
	const description =
		lines.length === 0
			? undefined
			: lines.length === 1
				? lines[0]
				: lines.map((line) => (
						<span key={line} className="block">
							{line}
						</span>
					));
	const error =
		failed === null ? undefined : "text" in failed ? failed.text : t(failed.msg, failed.values);
	return (
		<div className="flex flex-col gap-1">
			<Select
				label={f.label}
				value={selected}
				// Base UI counts "" as no value and would show the placeholder over its item.
				{...(selected === "" ? {} : { placeholder: t(loading ? M.choiceLoading : M.choicePick) })}
				loading={loading}
				// With allowOther a failed route still leaves "Other…", beside the error and Try
				// again (as WordPress): the select waits only for its fields and for the answer.
				disabled={key === null || loading || (loaded === null && !allowOther)}
				{...(description === undefined ? {} : { description })}
				{...(error === undefined ? {} : { error })}
				onValueChange={(v: unknown) => {
					if (typeof v !== "string") return;
					// Other… keeps the current value in the box, to edit rather than retype.
					setOtherChosen(v === OTHER);
					if (v !== OTHER) props.onSelect(v);
				}}
				items={items}
			>
				{items.map((i) => (
					<Select.Option key={i.value} value={i.value}>
						{i.label}
					</Select.Option>
				))}
			</Select>
			{other ? (
				<Input
					aria-label={t(M.choiceOtherField, { label: f.label })}
					autoComplete="off"
					spellCheck={false}
					{...(f.choices?.valueType === "number" ? { inputMode: "numeric" as const } : {})}
					disabled={key === null}
					value={value}
					onChange={(e: ChangeEvent<HTMLInputElement>) => props.onSelect(e.target.value)}
				/>
			) : null}
			{failed === null ? null : (
				<div>
					<Button
						variant="secondary"
						size="sm"
						aria-label={t(M.choiceRetryField, { label: f.label })}
						onClick={() => setAttempt((n) => n + 1)}
					>
						{t(PAGE.tryAgain)}
					</Button>
				</div>
			)}
		</div>
	);
}

/**
 * A file field (connectors.md §2.8): a file input taking the field's `accept`, which uploads the
 * chosen file at once through the upload route (`uploadFieldFile`), then the file's name and size
 * with "Replace", which opens the input again. The route's refusal (a name `accept` doesn't take,
 * a file past the site's limit) shows under it, and keeps the field's current upload.
 */
function FileField(props: {
	field: ProviderFormField;
	value: ProviderFileValue | null;
	onUpload(value: ProviderFileValue): void;
}) {
	const t = useT();
	const { i18n } = useLingui();
	const f = props.field;
	const id = useId();
	const helpId = useId();
	const input = useRef<HTMLInputElement>(null);
	const upload = useRef<AbortController | null>(null);
	const [percent, setPercent] = useState<number | null>(null);
	const [error, setError] = useState<{ text: string } | { msg: Msg; values?: Values } | null>(null);
	useEffect(() => () => upload.current?.abort(), []);
	const accept = f.accept ?? [];
	const choose = async (file: File | undefined) => {
		if (file === undefined) return;
		upload.current?.abort();
		const controller = new AbortController();
		upload.current = controller;
		setError(null);
		setPercent(0);
		try {
			const value = await api.uploadFieldFile(file, accept, {
				signal: controller.signal,
				onProgress: (sent, total) =>
					setPercent(total > 0 ? Math.min(100, Math.round((sent / total) * 100)) : 0),
			});
			if (!controller.signal.aborted) props.onUpload(value);
		} catch (e) {
			if (!controller.signal.aborted) setError(pickerError(e));
		} finally {
			if (upload.current === controller) {
				upload.current = null;
				setPercent(null);
			}
			if (input.current) input.current.value = "";
		}
	};
	const shown = props.value;
	const problem = error === null ? null : "text" in error ? error.text : t(error.msg, error.values);
	return (
		<div className="flex flex-col items-start gap-1">
			<label htmlFor={id} className={shown === null ? "text-base font-medium" : "sr-only"}>
				{f.label}
			</label>
			{shown === null ? null : (
				<span className="text-base font-medium text-kumo-default" aria-hidden="true">
					{f.label}
				</span>
			)}
			<input
				ref={input}
				id={id}
				type="file"
				accept={accept.join(",")}
				className={shown === null ? "text-sm" : "sr-only"}
				disabled={percent !== null}
				{...(f.help === undefined ? {} : { "aria-describedby": helpId })}
				onChange={(e: ChangeEvent<HTMLInputElement>) => void choose(e.target.files?.[0])}
			/>
			{shown === null ? null : (
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
					<span className="min-w-0 break-all font-mono text-sm">{shown.name}</span>
					<span className="text-sm text-kumo-subtle">{sizeLabel(shown.bytes, i18n.locale)}</span>
					<Button
						variant="secondary"
						size="sm"
						aria-label={t(M.fileReplaceField, { label: f.label })}
						disabled={percent !== null}
						onClick={() => input.current?.click()}
					>
						{t(M.fileReplace)}
					</Button>
				</div>
			)}
			{percent === null ? null : (
				<p role="status" className="text-sm text-kumo-subtle">
					{t(M.fileUploading, { percent })}
				</p>
			)}
			{f.help === undefined ? null : (
				<p id={helpId} className="text-sm text-kumo-subtle">
					{f.help}
				</p>
			)}
			{problem === null ? null : (
				<p role="alert" className="text-sm text-kumo-danger">
					{problem}
				</p>
			)}
		</div>
	);
}

/**
 * The credentials a credential field offers (connectors.md §2.8): those of its kinds and, when
 * it sets one, its profile.
 */
export function credentialChoices(
	field: ProviderFormField,
	credentials: readonly CredentialInfo[],
): CredentialInfo[] {
	const kinds: readonly string[] = field.kinds ?? [];
	return credentials.filter(
		(c) => kinds.includes(c.kind) && (field.profile === undefined || c.profile === field.profile),
	);
}

/** A credential field: a select of the matching credentials, with "Add a credential" beside it. */
function CredentialField(props: {
	field: ProviderFormField;
	value: string;
	credentials: readonly CredentialInfo[];
	onAdd?: (() => void) | undefined;
	onSelect(value: string): void;
}) {
	const t = useT();
	const f = props.field;
	const names = credentialChoices(f, props.credentials).map((c) => c.name);
	// A stored name no longer listed (deleted, or of another kind now) stays visible, to replace.
	if (props.value !== "" && !names.includes(props.value)) names.push(props.value);
	const description =
		names.length === 0 ? t(M.fieldCredentialNone) : f.help === undefined ? undefined : f.help;
	return (
		<div className="flex flex-col items-start gap-1">
			<div className="w-full">
				<Select
					label={f.label}
					value={props.value === "" ? null : props.value}
					placeholder={t(M.fieldCredentialPick)}
					disabled={names.length === 0}
					{...(description === undefined ? {} : { description })}
					onValueChange={(v: unknown) => props.onSelect(typeof v === "string" ? v : "")}
					items={names.map((n) => ({ value: n, label: n }))}
				>
					{names.map((n) => (
						<Select.Option key={n} value={n}>
							{n}
						</Select.Option>
					))}
				</Select>
			</div>
			{props.onAdd ? (
				<Button variant="secondary" size="sm" onClick={props.onAdd}>
					{t(M.credAdd)}
				</Button>
			) : null}
		</div>
	);
}

/** The form's notice and fields. `stored` is the source's config when editing. */
export function ProviderFields(props: {
	form: ProviderForm;
	values: ProviderValues;
	stored?: Readonly<Record<string, unknown>> | undefined;
	/** The stored credentials, for credential fields: only those of a field's kinds and profile. */
	credentials?: readonly CredentialInfo[] | undefined;
	/** "Add a credential" beside a credential field. */
	onAddCredential?: ((field: ProviderFormField) => void) | undefined;
	onChange(values: ProviderValues): void;
}) {
	const t = useT();
	const { form, values, onChange } = props;
	const storedNames = credentialMap(props.stored);
	const setField = (name: string, value: string | boolean) =>
		onChange({ ...values, fields: { ...values.fields, [name]: value } });
	const setSecret = (name: string, value: string) =>
		onChange({ ...values, secrets: { ...values.secrets, [name]: value } });
	const setFile = (name: string, value: ProviderFileValue) =>
		onChange({ ...values, files: { ...values.files, [name]: value } });
	const toggleCleared = (name: string) =>
		onChange({
			...values,
			secrets: { ...values.secrets, [name]: "" },
			cleared: values.cleared.includes(name)
				? values.cleared.filter((n) => n !== name)
				: [...values.cleared, name],
		});

	const field = (f: ProviderFormField) => {
		const cleared = values.cleared.includes(f.name);
		if (f.readOnly) {
			const value = values.fields[f.name];
			const shown = typeof value === "string" ? value : "";
			return (
				<div key={f.name} className="flex flex-col gap-1">
					<span className="text-base font-medium text-kumo-default">{f.label}</span>
					<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
						{cleared ? (
							<span className="text-sm text-kumo-subtle">{t(M.pinCleared)}</span>
						) : shown === "" ? (
							<span className="text-sm text-kumo-subtle">{t(M.pinNone)}</span>
						) : (
							<code className="min-w-0 break-all font-mono text-sm">{shown}</code>
						)}
						{shown === "" ? null : (
							<Button
								variant="secondary"
								size="sm"
								aria-label={t(cleared ? M.keepField : M.forgetField, { label: f.label })}
								onClick={() => toggleCleared(f.name)}
							>
								{t(cleared ? M.keep : M.forget)}
							</Button>
						)}
					</div>
					{f.help === undefined ? null : <p className="text-sm text-kumo-subtle">{f.help}</p>}
				</div>
			);
		}
		if (isSecret(f)) {
			const stored = storedNames[f.name] !== undefined;
			const description = cleared ? t(M.secretRemoved) : stored ? t(M.secretStored) : f.help;
			const common = {
				label: f.label,
				autoComplete: "off",
				spellCheck: false,
				disabled: cleared,
				value: values.secrets[f.name] ?? "",
				...(description === undefined ? {} : { description }),
			};
			return (
				<div key={f.name} className="flex flex-col items-start gap-1">
					<div className="w-full">
						{f.type === "secret-textarea" ? (
							<Textarea
								{...common}
								rows={4}
								className="font-mono"
								onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
									setSecret(f.name, e.target.value)
								}
							/>
						) : (
							<Input
								{...common}
								type="password"
								onChange={(e: ChangeEvent<HTMLInputElement>) => setSecret(f.name, e.target.value)}
							/>
						)}
					</div>
					{stored ? (
						<Button
							variant="secondary"
							size="sm"
							aria-label={t(cleared ? M.keepSecret : M.removeSecret, { label: f.label })}
							onClick={() => toggleCleared(f.name)}
						>
							{t(cleared ? M.keep : M.remove)}
						</Button>
					) : null}
				</div>
			);
		}
		if (isFile(f)) {
			return (
				<FileField
					key={f.name}
					field={f}
					value={fileOf(values, f)}
					onUpload={(value) => setFile(f.name, value)}
				/>
			);
		}
		if (isCredential(f)) {
			return (
				<CredentialField
					key={f.name}
					field={f}
					value={typeof values.fields[f.name] === "string" ? (values.fields[f.name] as string) : ""}
					credentials={props.credentials ?? []}
					onAdd={props.onAddCredential ? () => props.onAddCredential?.(f) : undefined}
					onSelect={(value) => setField(f.name, value)}
				/>
			);
		}
		if (f.type === "choice") {
			return (
				<ChoiceField
					key={f.name}
					field={f}
					form={form}
					values={values}
					stored={props.stored}
					onSelect={(value) => setField(f.name, value)}
				/>
			);
		}
		const value = values.fields[f.name];
		if (f.type === "boolean") {
			return (
				<div key={f.name} className="flex flex-col gap-1">
					<Checkbox
						label={f.label}
						checked={value === true}
						onCheckedChange={(checked: boolean) => setField(f.name, checked)}
					/>
					{f.help === undefined ? null : <p className="text-sm text-kumo-subtle">{f.help}</p>}
				</div>
			);
		}
		const text = typeof value === "string" ? value : "";
		const help = f.help === undefined ? {} : { description: f.help };
		const invalid = f.type === "number" && Number.isNaN(numberOf(text) ?? 0);
		return f.type === "textarea" ? (
			<Textarea
				key={f.name}
				label={f.label}
				{...help}
				rows={4}
				className="font-mono"
				spellCheck={false}
				value={text}
				onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setField(f.name, e.target.value)}
			/>
		) : (
			<Input
				key={f.name}
				label={f.label}
				{...help}
				{...(f.type === "number" ? { type: "number", inputMode: "numeric", step: 1 } : {})}
				{...(invalid ? { error: t(M.wholeNumber) } : {})}
				autoComplete="off"
				spellCheck={false}
				value={text}
				onChange={(e: ChangeEvent<HTMLInputElement>) => setField(f.name, e.target.value)}
			/>
		);
	};

	return (
		<div className="space-y-4">
			{form.notice === undefined ? null : <Banner variant="alert" description={form.notice} />}
			{form.fields.map(field)}
		</div>
	);
}
