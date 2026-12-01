import { Banner, Button, Checkbox, Input, Textarea } from "@cloudflare/kumo";
import type { ChangeEvent } from "react";
import type { CredentialInfo } from "../../../plugin/credentials.js";
import type { SourceRow } from "../../../plugin/sources.js";
import type { ProviderForm, ProviderFormField } from "../../../sources/provider.js";
import { useT } from "../../i18n.js";
import { credentialsOf } from "./display.js";
import { M } from "./messages.js";

/**
 * A provider's form in the source dialog (`ProviderForm`, from `sources/kinds`). The form comes
 * from a wrapper package, so its label, notice and help are shown as plain text, never as markup.
 * Secrets are never read back: a stored one shows as stored, a blank field keeps it, "Remove"
 * drops it. A read-only field (SFTP's host key, pinned by a fetch) shows its value with "Forget".
 */

/** What the form holds while it is edited. */
export interface ProviderValues {
	/** Each non-secret field: text for text, textarea and number fields; true or false for a boolean. */
	fields: Record<string, string | boolean>;
	/** Each secret's newly typed value; blank keeps a stored one. */
	secrets: Record<string, string>;
	/** The stored secrets removed and the read-only values forgotten, by field name. */
	cleared: readonly string[];
}

const isSecret = (f: ProviderFormField) => f.type === "secret" || f.type === "secret-textarea";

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
 * it has one (a source made over the API may leave out a field that has a default).
 */
export function initialValues(
	form: ProviderForm,
	stored?: Readonly<Record<string, unknown>>,
): ProviderValues {
	const fields: Record<string, string | boolean> = {};
	for (const f of form.fields) {
		if (isSecret(f)) continue;
		const value = stored?.[f.name] === undefined ? f.default : stored[f.name];
		fields[f.name] =
			f.type === "boolean"
				? value === true
				: typeof value === "string" || typeof value === "number"
					? String(value)
					: "";
	}
	return { fields, secrets: {}, cleared: [] };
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
 * The config the form describes, without `credentials`. An edit starts from the stored config and
 * writes only the fields changed since it opened, so keys the form doesn't show stay as they are.
 * A blank text or number field is left out. A forgotten read-only value is dropped, and so is
 * every read-only value when `host` or `port` changes: a pin belongs to the server it came from.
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
		if (isSecret(f)) continue;
		if (f.readOnly) {
			if (values.cleared.includes(f.name)) delete config[f.name];
			continue;
		}
		const value = values.fields[f.name] ?? "";
		if (initial !== undefined && value === initial.fields[f.name]) continue;
		if (typeof value === "boolean") config[f.name] = value;
		else {
			const text = f.type === "text" ? value.trim() : value;
			const typed = f.type === "number" ? numberOf(text) : text === "" ? undefined : text;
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
		const value = values.fields[f.name] ?? "";
		if (typeof value === "boolean") return true;
		if (f.type === "number") {
			const n = numberOf(value);
			return n === undefined ? !f.required : Number.isFinite(n);
		}
		return !f.required || value.trim() !== "";
	});
}

/** The form's notice and fields. `stored` is the source's config when editing. */
export function ProviderFields(props: {
	form: ProviderForm;
	values: ProviderValues;
	stored?: Readonly<Record<string, unknown>> | undefined;
	onChange(values: ProviderValues): void;
}) {
	const t = useT();
	const { form, values, onChange } = props;
	const storedNames = credentialMap(props.stored);
	const setField = (name: string, value: string | boolean) =>
		onChange({ ...values, fields: { ...values.fields, [name]: value } });
	const setSecret = (name: string, value: string) =>
		onChange({ ...values, secrets: { ...values.secrets, [name]: value } });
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
