import type { StorageCollection } from "emdash";
import { kvCollection } from "../emdash/storage.js";
import { utf8Length } from "../engine/portable-text.js";
import type { KvCollection, LookupPort } from "../engine/ports.js";
import { shapeProblems, templateShapeProblems } from "../engine/shape.js";
import {
	checkTemplate,
	linkWarnings,
	type Template,
	TRANSLATION_LOCALE_NOT_SET,
	targetFieldsOf,
	translationWarnings,
	usesSiteTimezone,
} from "../engine/template.js";
import type { LinkRow } from "../engine/types.js";
import type { SourceFormat } from "../sources/reader.js";
import {
	type FieldLookup,
	type LocaleResolver,
	linkSchemaFor,
	type Page,
	page,
	ServiceError,
	type TranslationLocaleResolver,
} from "./service.js";
import { assertRevision, templateNotFound } from "./template-errors.js";

/** The most UTF-8 bytes of `JSON.stringify` of a saved template (spec Rulings 28 and 39). */
export const TEMPLATE_MAX_BYTES = 262_144;
/** The most characters (UTF-16 code units) of a template name, after NFC. */
export const TEMPLATE_NAME_MAX = 100;
/** The most characters of a template description. */
export const TEMPLATE_DESCRIPTION_MAX = 2000;
export const TEMPLATE_NAME_RULE =
	"A template name is 1-100 characters, with no leading or trailing whitespace and no control or format characters";

/** A saved template, as the `templates` storage collection holds it. */
export interface SavedTemplate {
	id: string;
	name: string;
	description?: string;
	template: Template;
	revision: number;
	collection: string;
	locale: string;
	owner?: string;
	format: SourceFormat;
	createdAt: string;
	updatedAt: string;
	createdBy: string;
	updatedBy: string;
	/**
	 * The `source.filter` the wizard inserted for a WordPress source (connectors.md §2.18.5, D43),
	 * recorded when it inserts it and dropped once `source.filter` is anything else. Kept beside
	 * the template, never in it, so a template file doesn't carry it.
	 */
	wizardFilter?: string;
	/** The admin dismissed the WordPress publish warning for this template (§2.18.5, D43). */
	publishWarningDismissed?: true;
}

export type TemplateSummary = Omit<SavedTemplate, "template">;

export interface TemplateCheck {
	problems: string[];
	warnings: string[];
}

export interface SavedResult {
	template: SavedTemplate;
	check: TemplateCheck;
}

/**
 * `TEMPLATE_NAME_RULE` when the NFC form of `name` is empty, over `TEMPLATE_NAME_MAX`, starts
 * or ends with whitespace, or holds a control or format character (spec "Names", Ruling 38).
 */
export function templateNameProblem(name: string): string | null {
	const n = name.normalize("NFC");
	if (n.length === 0 || n.length > TEMPLATE_NAME_MAX) return TEMPLATE_NAME_RULE;
	if (/^\s|\s$/u.test(n) || /[\p{Cc}\p{Cf}]/u.test(n)) return TEMPLATE_NAME_RULE;
	return null;
}

/** Refuses `UNSUPPORTED_TEMPLATE_VERSION` for a template object whose `version` is another integer. */
export function assertTemplateVersion(input: unknown): void {
	if (typeof input !== "object" || input === null || Array.isArray(input)) return;
	const version = Object.hasOwn(input, "version")
		? (input as { version: unknown }).version
		: undefined;
	if (Number.isInteger(version) && version !== 1) {
		throw new ServiceError(
			"UNSUPPORTED_TEMPLATE_VERSION",
			`This template has format version ${version}; this version of fluximporter reads version 1`,
			400,
		);
	}
}

/**
 * The template the template routes save (create, update, import), parsed with its defaults:
 * an integer `version` other than 1 is `UNSUPPORTED_TEMPLATE_VERSION`; every shape problem is
 * `INVALID_TEMPLATE` with `details.problems`; then the size cap (spec Ruling 28). Inline
 * `jobs/create` keeps M5c's codes and has no size cap.
 */
export function templateForSave(input: unknown): Template {
	assertTemplateVersion(input);
	const shape = templateShapeProblems(input);
	const problems = shape.ok ? shapeProblems(shape) : shape.problems;
	if (!shape.ok || problems.length > 0) {
		throw new ServiceError("INVALID_TEMPLATE", "The template is invalid", 400, { problems });
	}
	assertTemplateSize(shape.template);
	return shape.template;
}

/** Refuses `TEMPLATE_TOO_LARGE` when the template's JSON is over `TEMPLATE_MAX_BYTES` UTF-8 bytes. */
export function assertTemplateSize(t: Template): void {
	const bytes = utf8Length(JSON.stringify(t));
	if (bytes > TEMPLATE_MAX_BYTES) {
		throw new ServiceError(
			"TEMPLATE_TOO_LARGE",
			`The template is ${bytes} bytes of JSON; at most ${TEMPLATE_MAX_BYTES} are allowed`,
			413,
		);
	}
}

/**
 * The one place a stored template is read for use (`jobs/create`, `schema/apply`), which
 * re-validate it. A future template `version` 2 upgrades version 1 rows here (spec
 * "Versioning"); M6a has nothing to upgrade.
 */
export function readSavedTemplate(row: Pick<SavedTemplate, "template">): unknown {
	return row.template;
}

/** Summaries per `templates/list` page: a query returns whole rows (spec Ruling 32). */
export const TEMPLATE_PAGE = 8;
/** Rows the shared-owner query reads, one storage page (spec Ruling 31). */
export const OWNER_QUERY_LIMIT = 100;

export interface TemplateDeps {
	templates: KvCollection<SavedTemplate>;
	links: KvCollection<LinkRow>;
	lookups: Pick<LookupPort, "taxonomyDefs">;
	lookupFields: FieldLookup;
	resolveLocale: LocaleResolver;
	resolveTranslation: TranslationLocaleResolver;
	/** The site timezone setting; read only for templates with tz: "site". */
	siteTimezone: () => Promise<string>;
	now: () => number;
	newId: () => string;
}

/** Who already uses a template's owner in its collection and locale (spec Ruling 30). */
export interface OwnerUse {
	owner: string;
	locale: string;
	templates: { id: string; name: string }[];
	links: boolean;
}

/** What the wizard records beside a template as it saves it (connectors.md §2.18.5, D43). */
export interface TemplateMarks {
	/** The wizard inserted the template's `source.filter`: it is recorded as `wizardFilter`. */
	wizardFilter?: true | undefined;
	/** The admin dismissed the publish warning before the template was saved. */
	publishWarningDismissed?: true | undefined;
}

export interface CreateTemplateInput extends TemplateMarks {
	name: string;
	description?: string | undefined;
	template: unknown;
}

export interface UpdateTemplateInput extends Pick<TemplateMarks, "wizardFilter"> {
	id: string;
	revision: number;
	name?: string | undefined;
	description?: string | null | undefined;
	template?: unknown;
}

/** The `templates` storage collection declared in the plugin definition. */
export function templatesCollection(
	storage: Record<string, StorageCollection | undefined>,
): KvCollection<SavedTemplate> {
	if (!storage.templates) {
		throw new Error("fluximporter: the templates storage collection is missing");
	}
	return kvCollection<SavedTemplate>(storage.templates);
}

type CopiedFields = Pick<SavedTemplate, "collection" | "locale" | "owner" | "format">;

/**
 * The wizard's record of the filter it inserted, for a template saved with `filter`: recorded
 * when `inserted`, kept while the filter is still the recorded one, else none (§2.18.5, D43).
 */
function wizardFilterOf(
	t: Template,
	inserted: boolean,
	recorded: string | undefined,
): Pick<SavedTemplate, "wizardFilter"> {
	const filter = t.source.filter;
	if (typeof filter !== "string" || filter === "") return {};
	return inserted || filter === recorded ? { wizardFilter: filter } : {};
}

/** The fields copied out of the template on every write, for queries and listings. */
function copied(t: Template): CopiedFields {
	return {
		collection: t.collection,
		locale: t.locale,
		...(t.rules?.owner === undefined ? {} : { owner: t.rules.owner }),
		format: t.source.format,
	};
}

/** A row without its copied fields, so a field the new template lacks (`owner`) is not kept. */
function withoutCopied(row: SavedTemplate): Omit<SavedTemplate, keyof CopiedFields> {
	const { collection: _c, locale: _l, owner: _o, format: _f, ...rest } = row;
	return rest;
}

/** A write lost its compare-and-set or compare-and-delete (spec Rulings 6, 37). */
function changedWhileSaving(id: string, current: SavedTemplate | null): ServiceError {
	return new ServiceError(
		"TEMPLATE_CHANGED",
		`Template ${id} changed while it was being saved; read it again`,
		409,
		current ? { revision: current.revision } : undefined,
	);
}

/**
 * The site checks of a template that passed the shape checks (spec "Site checks", plan Ruling 8):
 * the locales as `jobs/create` resolves them, the collection, what remains of `checkTemplate`
 * without source columns, the link and translation warnings, and the owner warnings. `self` is
 * the stored row of the template being updated, which never warns about itself, nor about the
 * entries it already owns (its owner, collection and resolved locale unchanged).
 */
export async function siteCheck(
	deps: TemplateDeps,
	t: Template,
	self?: Pick<SavedTemplate, "id" | "owner" | "collection" | "locale" | "template">,
): Promise<{ check: TemplateCheck; owner: OwnerUse | null }> {
	const problems: string[] = [];
	const warnings: string[] = [];
	const resolved = deps.resolveLocale(t.locale);
	if (!resolved.ok) problems.push(`locale: ${resolved.message}`);
	const locale = resolved.ok ? resolved.locale : t.locale;
	// The checks read the site's casing of the locale, as jobs/create does (`withSiteLocale`).
	let effective: Template = { ...t, locale };
	let translationFailed = false;
	if (t.translationOf !== undefined && !resolved.ok) {
		// An unknown locale is the one problem, as jobs/create reports it (`withSiteLocale`).
		translationFailed = true;
	} else if (t.translationOf !== undefined) {
		const translation = deps.resolveTranslation(t.translationOf.locale, locale);
		if (translation.ok) {
			effective = {
				...effective,
				translationOf: { ...t.translationOf, locale: translation.locale },
			};
		} else {
			problems.push(translation.message);
			translationFailed = true;
		}
	}
	const fields = await deps.lookupFields(t.collection);
	if (fields === null) {
		problems.push(`Collection "${t.collection}" does not exist`);
	} else {
		const links = await linkSchemaFor(deps, effective, fields, deps.lookupFields, t.collection);
		const tz = usesSiteTimezone(t) ? await deps.siteTimezone() : "UTC";
		const site = checkTemplate(effective, fields, null, tz, links);
		problems.push(
			...(translationFailed ? site.filter((p) => p !== TRANSLATION_LOCALE_NOT_SET) : site),
		);
		warnings.push(
			...linkWarnings(effective, links.taxonomies ?? []),
			...translationWarnings(effective, targetFieldsOf(effective, fields)),
		);
	}
	const owner = t.rules?.owner;
	if (owner === undefined) return { check: { problems, warnings }, owner: null };
	const use: OwnerUse = { owner, locale, templates: [], links: false };
	const sameOwner = await deps.templates.query({
		where: { owner, collection: t.collection },
		limit: OWNER_QUERY_LIMIT,
	});
	for (const { id, data } of sameOwner.items) {
		if (id === self?.id || rowLocale(deps, data) !== locale) continue;
		const name = String(data.name);
		use.templates.push({ id, name });
		warnings.push(
			`Saved template ${name} (${id}) uses the same owner ${owner} for ${t.collection}/${locale}: the two act as one import, and each one's missing phase treats the other's entries as its own; give each feed its own owner`,
		);
	}
	const ownEntries =
		self !== undefined &&
		self.owner === owner &&
		self.collection === t.collection &&
		rowLocale(deps, self) === locale;
	if (resolved.ok && !ownEntries) {
		const owned = await deps.links.query({
			where: { owner, collection: t.collection, locale },
			limit: 1,
		});
		if (owned.items.length > 0) {
			use.links = true;
			warnings.push(
				`Owner ${owner} already owns entries in ${t.collection}/${locale}: this template will treat them as its own (and with rules.missing may trash or unpublish the ones its feed lacks)`,
			);
		}
	}
	return { check: { problems, warnings }, owner: use };
}

/**
 * A stored row's locale, resolved (or as written when it does not resolve): the copied `locale`,
 * else its template's. Null when neither is a string, since EmDash reads a missing locale as the
 * default one and the row cannot be compared.
 */
function rowLocale(
	deps: Pick<TemplateDeps, "resolveLocale">,
	row: Pick<SavedTemplate, "locale" | "template">,
): string | null {
	const body: unknown = row.template;
	const written: unknown =
		typeof row.locale === "string"
			? row.locale
			: typeof body === "object" && body !== null
				? (body as { locale?: unknown }).locale
				: undefined;
	if (typeof written !== "string") return null;
	const resolved = deps.resolveLocale(written);
	return resolved.ok ? resolved.locale : written;
}

/**
 * Refuses `NAME_TAKEN` when a template other than `self` has the (NFC) name (spec "Names"). The
 * race between this check and the write is accepted, and no unique index is used (Ruling 5).
 */
export async function assertNameFree(
	deps: Pick<TemplateDeps, "templates">,
	name: string,
	self?: string,
): Promise<void> {
	await assertNameFreeIn(deps.templates, "template", name, self);
}

/**
 * `assertNameFree` for any collection with a `name` index: templates, and schedules, whose names
 * follow M6a "Names" (M6b spec "Behaviour", Ruling 49).
 */
export async function assertNameFreeIn(
	rows: Pick<KvCollection<unknown>, "query">,
	kind: "template" | "schedule",
	name: string,
	self?: string,
): Promise<void> {
	const { items } = await rows.query({ where: { name }, limit: 2 });
	const other = items.find((i) => i.id !== self);
	if (other) {
		throw new ServiceError("NAME_TAKEN", `A ${kind} named "${name}" already exists`, 409, {
			id: other.id,
		});
	}
}

/**
 * Writes a new row at revision 1 (create, import); `name` is already NFC and free. An empty
 * description is no description (plan Ruling 13).
 */
export async function insertTemplate(
	deps: TemplateDeps,
	user: string,
	fields: { name: string; description?: string | undefined; template: Template },
	check: TemplateCheck,
	marks: TemplateMarks = {},
): Promise<SavedResult> {
	const id = deps.newId();
	const at = new Date(deps.now()).toISOString();
	const row: SavedTemplate = {
		id,
		name: fields.name,
		...(fields.description ? { description: fields.description } : {}),
		template: fields.template,
		revision: 1,
		...copied(fields.template),
		...wizardFilterOf(fields.template, marks.wizardFilter === true, undefined),
		...(marks.publishWarningDismissed ? { publishWarningDismissed: true as const } : {}),
		createdAt: at,
		updatedAt: at,
		createdBy: user,
		updatedBy: user,
	};
	const written = await deps.templates.compareAndSet(id, null, row);
	if (!written.applied) throw new Error(`Template id ${id} already exists`);
	return { template: row, check };
}

/** One page of summaries in creation order, optionally of one collection (spec Rulings 15, 32). */
export async function listTemplates(
	deps: Pick<TemplateDeps, "templates">,
	opts: { collection?: string | undefined; cursor?: string | undefined },
): Promise<Page<TemplateSummary>> {
	const result = await deps.templates.query({
		...(opts.collection ? { where: { collection: opts.collection } } : {}),
		limit: TEMPLATE_PAGE,
		...(opts.cursor ? { cursor: opts.cursor } : {}),
	});
	const rows = page(result);
	return { ...rows, items: rows.items.map(({ template: _, ...summary }) => summary) };
}

/** The row as stored, without checks; `NOT_FOUND` when there is none. */
export async function getTemplate(
	deps: Pick<TemplateDeps, "templates">,
	id: string,
): Promise<SavedTemplate> {
	const row = await deps.templates.get(id);
	if (!row) throw templateNotFound("NOT_FOUND", id);
	return row;
}

export async function createTemplate(
	deps: TemplateDeps,
	user: string,
	input: CreateTemplateInput,
): Promise<SavedResult> {
	const template = templateForSave(input.template);
	const name = input.name.normalize("NFC");
	await assertNameFree(deps, name);
	const { check } = await siteCheck(deps, template);
	return insertTemplate(deps, user, { name, description: input.description, template }, check, {
		wizardFilter: input.wizardFilter,
		publishWarningDismissed: input.publishWarningDismissed,
	});
}

/**
 * Changes a template at the revision the caller read (spec Ruling 6): a stale revision, or a
 * write that lands between the read and the compare-and-set, is `TEMPLATE_CHANGED`, with no
 * retry. The site checks run on every update (plan Ruling 12); `null` or `""` removes the
 * description (plan Ruling 13). Without a new template, the stored one must still pass
 * `templateForSave`.
 */
export async function updateTemplate(
	deps: TemplateDeps,
	user: string,
	input: UpdateTemplateInput,
): Promise<SavedResult> {
	const given = input.template === undefined ? undefined : templateForSave(input.template);
	const stored = await deps.templates.getVersioned(input.id);
	if (!stored) throw templateNotFound("NOT_FOUND", input.id);
	const row = stored.value;
	assertRevision(input.id, row.revision, input.revision);
	const name = input.name === undefined ? row.name : input.name.normalize("NFC");
	if (name !== row.name) await assertNameFree(deps, name, input.id);
	// A stored row is re-checked like a new template, so one that no longer parses is refused
	// with its code; sending a template in the same update repairs it.
	const template = given ?? templateForSave(readSavedTemplate(row));
	const { check } = await siteCheck(deps, template, row);
	const description = input.description === undefined ? row.description : input.description;
	const nextOf = (from: SavedTemplate): SavedTemplate => {
		const { description: _, wizardFilter: recorded, ...rest } = withoutCopied(from);
		return {
			...rest,
			name,
			...(description ? { description } : {}),
			template,
			...copied(template),
			...wizardFilterOf(template, input.wizardFilter === true, recorded),
			revision: from.revision + 1,
			updatedAt: new Date(deps.now()).toISOString(),
			updatedBy: user,
		};
	};
	let next = nextOf(row);
	let written = await deps.templates.compareAndSet(input.id, stored.revision, next);
	if (!written.applied) {
		// A write beside the template (a dismissal, D43) moves the stored row but not `revision`:
		// that is no edit, so the update is made once more on the newer row, keeping the write.
		const current = await deps.templates.getVersioned(input.id);
		if (current?.value.revision !== row.revision) {
			throw changedWhileSaving(input.id, current?.value ?? null);
		}
		next = nextOf(current.value);
		written = await deps.templates.compareAndSet(input.id, current.revision, next);
		if (!written.applied) throw changedWhileSaving(input.id, await deps.templates.get(input.id));
	}
	return { template: next, check };
}

/** Attempts of the compare-and-set that dismisses the publish warning. */
const DISMISS_ATTEMPTS = 5;

/**
 * Dismisses the WordPress publish warning for a template (connectors.md §2.18.5, D43): stored
 * beside it, so neither its revision nor its `updatedAt` changes, and a schedule pinned to the
 * template's revision still runs it. Retries a write that lands meanwhile.
 */
export async function dismissPublishWarning(
	deps: Pick<TemplateDeps, "templates">,
	id: string,
): Promise<{ dismissed: true }> {
	for (let attempt = 0; attempt < DISMISS_ATTEMPTS; attempt++) {
		const stored = await deps.templates.getVersioned(id);
		if (!stored) throw templateNotFound("NOT_FOUND", id);
		if (stored.value.publishWarningDismissed) return { dismissed: true };
		const next: SavedTemplate = { ...stored.value, publishWarningDismissed: true };
		if ((await deps.templates.compareAndSet(id, stored.revision, next)).applied) {
			return { dismissed: true };
		}
	}
	throw changedWhileSaving(id, await deps.templates.get(id));
}

/** Deletes a template at the revision the caller read (spec Ruling 37). */
export async function deleteTemplate(
	deps: Pick<TemplateDeps, "templates">,
	input: { id: string; revision: number },
): Promise<{ deleted: true }> {
	const stored = await deps.templates.getVersioned(input.id);
	if (!stored) throw templateNotFound("NOT_FOUND", input.id);
	assertRevision(input.id, stored.value.revision, input.revision);
	const removed = await deps.templates.compareAndDelete(input.id, stored.revision);
	if (!removed.applied) throw changedWhileSaving(input.id, await deps.templates.get(input.id));
	return { deleted: true };
}
