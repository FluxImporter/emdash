import { Banner, Button, Checkbox, Input, Loader, Select } from "@cloudflare/kumo";
import {
	type ChangeEvent,
	type Dispatch,
	type ReactNode,
	type Ref,
	type SetStateAction,
	useEffect,
	useId,
	useRef,
} from "react";
import type { Remap, RemapNeeds } from "../../../engine/remap.js";
import { describeError } from "../../errors.js";
import { useT } from "../../i18n.js";
import { M as COMMON } from "../../messages.js";
import { useFields, useSite } from "../../queries.js";
import { M as OPTIONS } from "../../wizard/options/messages.js";
import { M as TARGET } from "../../wizard/target/messages.js";
import { type ChildAnswers, ChildRemap, childAnswer } from "./ChildRemap.js";
import { M } from "./messages.js";

/** Select values that are never a field slug or taxonomy name (neither allows `#`). */
const DROP = "#drop";
const TEXT = "#text";

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** The keys of `body[key]` when it is an object, else none. */
const keysOf = (body: Json, key: string): string[] =>
	isObject(body[key]) ? Object.keys(body[key]) : [];

const text = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** An own entry of `answers`, never an inherited one (a template may map `__proto__`). */
const get = <V = string>(answers: Record<string, V>, key: string): V | undefined =>
	Object.hasOwn(answers, key) ? answers[key] : undefined;

/** A select's change handler that keeps only a string value. */
const chosen = (set: (value: string) => void) => (value: unknown) => {
	if (typeof value === "string") set(value);
};

/** Every entry of `record` but `key`. */
const without = (record: Record<string, string>, key: string): Record<string, string> =>
	Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

/**
 * The answers so far; a missing key is unanswered. The dialog holds them, so they outlive the
 * step: Back, and a name or owner clash on the file step, keep them.
 */
export interface RemapAnswers {
	/** The collection chosen, when the step asks for one. */
	collection: string | null;
	/** The locale chosen, when the step asks for one; null shows the site's default. */
	locale: string | null;
	/** A field slug or `DROP`; for a `blocks` mapping `TEXT` or `DROP`. */
	fields: Record<string, string>;
	/** For a `blocks` mapping replaced by text: the field it writes and the column it reads. */
	blockTo: Record<string, string>;
	blockColumn: Record<string, string>;
	/** A taxonomy name or `DROP`. */
	taxonomies: Record<string, string>;
	updateFields: string[];
	/** Task 42: each child map's answers, by its name. */
	children: Record<string, ChildAnswers>;
}

/** No answer yet. */
export const NO_ANSWERS: RemapAnswers = {
	collection: null,
	locale: null,
	fields: {},
	blockTo: {},
	blockColumn: {},
	taxonomies: {},
	updateFields: [],
	children: {},
};

type Answers = RemapAnswers;

/** The field slug a listed mapping writes to under `a`, or null (dropped or unanswered). */
function writesTo(a: Answers, key: string, blocks: boolean): string | null {
	const answer = get(a.fields, key);
	if (answer === undefined || answer === DROP) return null;
	if (!blocks) return answer;
	return answer === TEXT ? (get(a.blockTo, key) ?? null) : null;
}

/**
 * Whether the re-map drops every `rules.updateFields` entry (engine `applyRemap`): only then is
 * the user asked which fields to update, since the import refuses it otherwise.
 */
function dropsEveryUpdateField(needs: RemapNeeds, a: Answers): boolean {
	const listed = needs.updateFields;
	if (listed === null || listed.length === 0) return false;
	return listed.every((entry) => {
		if (entry.startsWith("taxonomies.")) {
			const name = entry.slice("taxonomies.".length);
			return needs.taxonomies.includes(name) && get(a.taxonomies, name) === DROP;
		}
		return needs.fields.some((f) => f.key === entry) && get(a.fields, entry) === DROP;
	});
}

/**
 * The re-map step of Import a template (template-format.md §6): where each mapping of a template
 * made on another platform goes on this site. It asks only what `needs` lists, and every listed
 * need must be answered. A field or taxonomy name already in use can't be chosen again, as two
 * mappings under one name are refused. `template` is the file's template body.
 */
export function RemapStep(props: {
	needs: RemapNeeds;
	template: Json;
	answers: RemapAnswers;
	onAnswers: Dispatch<SetStateAction<RemapAnswers>>;
	busy: boolean;
	error: unknown;
	onSubmit(remap: Remap): void;
	onBack(): void;
}) {
	const t = useT();
	const { needs, template, busy, answers: a, onAnswers: setA } = props;
	const site = useSite();
	const info = site.data;
	const idBase = useId();
	const idOf = (part: string) => `${idBase}-${part}`;

	// The collection is asked when the server asks, and also when the template's own is missing or
	// isn't one of this site's: otherwise the step could never be completed. Nothing is read
	// before the site's collections are known.
	const onSite = (slug: string) => info?.collections.some((c) => c.slug === slug) === true;
	const ownCollection = needs.collection ? null : text(template.collection);
	const asksCollection = ownCollection === null || !onSite(ownCollection);
	const collection = asksCollection
		? a.collection !== null && onSite(a.collection)
			? a.collection
			: null
		: ownCollection;
	const ownLocale = needs.locale ? null : text(template.locale);
	const asksLocale = ownLocale === null;
	const locale = asksLocale ? (a.locale ?? info?.defaultLocale ?? null) : ownLocale;
	const fields = useFields(collection);

	const set = (patch: Partial<Answers>) => setA((prev) => ({ ...prev, ...patch }));
	const setIn = <K extends "fields" | "blockTo" | "blockColumn" | "taxonomies">(
		part: K,
		key: string,
		value: string,
	) => setA((prev) => ({ ...prev, [part]: { ...prev[part], [key]: value } }));

	// Who holds each field slug and taxonomy name: what the template keeps, then the answers.
	// Two names under one, which the import refuses, leave the step incomplete.
	let clash = false;
	const hold = (holders: Map<string, string>, to: string, by: string) => {
		if (holders.has(to)) clash = true;
		else holders.set(to, by);
	};
	const listedKeys = new Set(needs.fields.map((f) => f.key));
	const fieldHolder = new Map<string, string>();
	for (const key of keysOf(template, "fields")) {
		if (!listedKeys.has(key)) hold(fieldHolder, key, key);
	}
	for (const f of needs.fields) {
		const to = writesTo(a, f.key, f.reason === "blocks");
		if (to !== null) hold(fieldHolder, to, f.key);
	}
	const taxonomyHolder = new Map<string, string>();
	for (const name of keysOf(template, "taxonomies")) {
		if (!needs.taxonomies.includes(name)) hold(taxonomyHolder, name, name);
	}
	for (const name of needs.taxonomies) {
		const to = get(a.taxonomies, name);
		if (to !== undefined && to !== DROP) hold(taxonomyHolder, to, name);
	}

	const schemaFields = fields.data ?? [];
	const fieldLabel = new Map(schemaFields.map((f) => [f.slug, f.label]));
	const siteTaxonomies = (info?.taxonomies ?? []).filter(
		(x) => collection !== null && x.collections.includes(collection),
	);
	const taxonomyLabel = new Map((info?.taxonomies ?? []).map((x) => [x.name, x.label]));

	const asksUpdateFields = dropsEveryUpdateField(needs, a);
	// The re-mapped template's mapping names (engine `mappingNames`), for "Fields to update".
	const names: { value: string; label: string }[] = [];
	if (asksUpdateFields) {
		for (const key of keysOf(template, "fields")) {
			const need = needs.fields.find((f) => f.key === key);
			const to = need === undefined ? key : writesTo(a, key, need.reason === "blocks");
			if (to !== null) names.push({ value: to, label: fieldLabel.get(to) ?? to });
		}
		if (template.slug !== undefined) names.push({ value: "slug", label: t(OPTIONS.slugName) });
		for (const name of keysOf(template, "taxonomies")) {
			const to = needs.taxonomies.includes(name) ? get(a.taxonomies, name) : name;
			if (to === undefined || to === DROP) continue;
			names.push({ value: `taxonomies.${to}`, label: taxonomyLabel.get(to) ?? to });
		}
		if (template.bylines !== undefined) {
			names.push({ value: "bylines", label: t(OPTIONS.bylinesName) });
		}
	}
	const updateFields = a.updateFields.filter((n) => names.some((x) => x.value === n));

	// Task 42: each child map asked about, and its answer (undefined while unanswered).
	const childNeeds = Object.entries(needs.children ?? {});
	const childMaps = isObject(template.children) ? template.children : {};
	const childAnswers = childNeeds.map(
		([name, need]) => [name, childAnswer(need, childMaps[name], get(a.children, name))] as const,
	);

	/** The first choice still empty, in the order the step shows them; a child map's last. */
	const firstEmpty = (() => {
		if (collection === null) return idOf("collection");
		for (const f of needs.fields) {
			const answer = get(a.fields, f.key);
			if (answer === undefined) return idOf(`field-${f.key}`);
			if (f.reason === "blocks" && answer === TEXT && get(a.blockTo, f.key) === undefined) {
				return idOf(`to-${f.key}`);
			}
		}
		for (const name of needs.taxonomies) {
			if (get(a.taxonomies, name) === undefined) return idOf(`taxonomy-${name}`);
		}
		const child = childAnswers.find(([, answer]) => answer === undefined);
		return child === undefined ? null : idOf(`child-${child[0]}`);
	})();

	// Focus goes to the first empty choice once it shows, else to the first choice or Import: the
	// button that had it is gone, and focus must stay in the dialog.
	const rootRef = useRef<HTMLDivElement>(null);
	const importRef = useRef<HTMLButtonElement>(null);
	const focused = useRef(false);
	const ready =
		info !== undefined && (collection === null || fields.data !== undefined || fields.isError);
	useEffect(() => {
		if (focused.current) return;
		const root = rootRef.current;
		let target: HTMLElement | null | undefined;
		if (firstEmpty !== null) {
			const holder = [...(root?.querySelectorAll("[data-choice]") ?? [])].find(
				(el) => el.getAttribute("data-choice") === firstEmpty,
			);
			target = holder?.querySelector<HTMLElement>('[role="combobox"]');
		} else if (ready) {
			target = root?.querySelector<HTMLElement>('[role="combobox"]') ?? importRef.current;
		}
		if (!target) return;
		focused.current = true;
		target.focus();
	});

	const complete =
		firstEmpty === null &&
		!clash &&
		locale !== null &&
		needs.fields.every(
			(f) =>
				f.reason !== "blocks" ||
				get(a.fields, f.key) !== TEXT ||
				(get(a.blockColumn, f.key) ?? "").trim() !== "",
		) &&
		(!asksUpdateFields || updateFields.length > 0);

	const submit = () => {
		if (!complete || collection === null || locale === null) return;
		// Entries, not assignments, so a `__proto__` key stays an own key.
		const answers: Remap["fields"] = Object.fromEntries(
			needs.fields.map((f) => {
				const answer = get(a.fields, f.key);
				if (answer === DROP) return [f.key, null];
				if (f.reason !== "blocks") return [f.key, answer ?? null];
				const mapping = { type: "text", from: (get(a.blockColumn, f.key) ?? "").trim() };
				return [f.key, { to: get(a.blockTo, f.key) ?? "", mapping }];
			}),
		);
		const taxonomies = Object.fromEntries(
			needs.taxonomies.map((name) => {
				const answer = get(a.taxonomies, name);
				return [name, answer === undefined || answer === DROP ? null : answer];
			}),
		);
		props.onSubmit({
			collection,
			locale,
			fields: answers,
			...(needs.taxonomies.length > 0 ? { taxonomies } : {}),
			...(asksUpdateFields ? { updateFields } : {}),
			...(childAnswers.length > 0
				? { children: Object.fromEntries(childAnswers.map(([n, c]) => [n, c ?? null])) }
				: {}),
		});
	};

	/** The field choices for the mapping `key`: the collection's fields, then Drop. */
	const fieldSelect = (
		key: string,
		id: string,
		value: string | undefined,
		onPick: (v: string) => void,
		drop: boolean,
	) => {
		const items = [
			...schemaFields.map((f) => ({ value: f.slug, label: f.label })),
			...(drop ? [{ value: DROP, label: t(M.dropMapping) }] : []),
		];
		return (
			<div data-choice={id}>
				<Select
					className="w-full"
					aria-label={t(M.fieldFor, { key })}
					placeholder={t(M.fieldPlaceholder)}
					value={value ?? null}
					disabled={busy}
					onValueChange={chosen(onPick)}
					items={items}
				>
					{schemaFields.map((f) => {
						const holder = fieldHolder.get(f.slug);
						return (
							<Select.Option
								key={f.slug}
								value={f.slug}
								disabled={holder !== undefined && holder !== key}
							>
								{f.label}
							</Select.Option>
						);
					})}
					{drop ? (
						<>
							<Select.Separator />
							<Select.Option value={DROP}>{t(M.dropMapping)}</Select.Option>
						</>
					) : null}
				</Select>
			</div>
		);
	};

	let where: ReactNode;
	if (site.isError) {
		where = <ReadError error={site.error} onRetry={() => void site.refetch()} />;
	} else if (info === undefined) {
		where = <Loader aria-label={t(M.remapLoading)} />;
	} else if (!asksCollection && !asksLocale) {
		where = (
			<p className="text-sm">
				{t(M.remapCollectionKnown, { collection: collection ?? "", locale: locale ?? "" })}
			</p>
		);
	} else {
		const collectionItems = info.collections.map((c) => ({
			value: c.slug,
			label: c.hidden ? t(TARGET.hiddenCollection, { label: c.label }) : c.label,
		}));
		where = (
			<div className="grid gap-4 sm:grid-cols-2">
				{asksCollection ? (
					<div data-choice={idOf("collection")}>
						<Select
							className="w-full"
							label={t(TARGET.collection)}
							placeholder={t(TARGET.collectionPlaceholder)}
							value={collection}
							disabled={busy}
							// Another collection has other fields: the answers that name them start over.
							onValueChange={chosen((collection) =>
								set({
									collection,
									fields: {},
									blockTo: {},
									blockColumn: {},
									taxonomies: {},
									updateFields: [],
									// A child's parent link names a field linking to the collection.
									children: {},
								}),
							)}
							items={collectionItems}
						/>
					</div>
				) : null}
				{asksLocale ? (
					<Select
						className="w-full"
						label={t(TARGET.locale)}
						value={locale}
						disabled={busy}
						onValueChange={chosen((value) => set({ locale: value }))}
						items={info.locales.map((l) => ({ value: l, label: l }))}
					/>
				) : null}
			</div>
		);
	}

	let mappings: ReactNode = null;
	if (needs.fields.length > 0 || needs.taxonomies.length > 0) {
		if (collection === null) {
			mappings = <p className="text-sm text-kumo-subtle">{t(M.remapChooseCollection)}</p>;
		} else if (fields.isError) {
			mappings = <ReadError error={fields.error} onRetry={() => void fields.refetch()} />;
		} else if (fields.data === undefined || info === undefined) {
			mappings = <Loader aria-label={t(M.remapFieldsLoading)} />;
		} else {
			mappings = (
				<div className="space-y-4">
					{needs.fields.length > 0 ? (
						<ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
							{needs.fields.map((f) => (
								<li key={f.key} className="grid gap-2 p-3 sm:grid-cols-2 sm:items-start sm:gap-4">
									<MappingName name={f.key} type={f.type} />
									{f.reason === "blocks" ? (
										<div className="space-y-2">
											<p className="text-sm text-kumo-subtle">{t(M.blocksNote)}</p>
											<div data-choice={idOf(`field-${f.key}`)}>
												<Select
													className="w-full"
													aria-label={t(M.replaceFor, { key: f.key })}
													placeholder={t(M.replacePlaceholder)}
													value={get(a.fields, f.key) ?? null}
													disabled={busy}
													// A new choice starts the field and column over, so an old field
													// can't come back once another mapping has taken it.
													onValueChange={chosen((v) =>
														setA((prev) => ({
															...prev,
															fields: { ...prev.fields, [f.key]: v },
															blockTo: without(prev.blockTo, f.key),
															blockColumn: without(prev.blockColumn, f.key),
														})),
													)}
													items={[
														{ value: TEXT, label: t(M.textFromColumn) },
														{ value: DROP, label: t(M.dropMapping) },
													]}
												/>
											</div>
											{get(a.fields, f.key) === TEXT ? (
												<>
													{fieldSelect(
														f.key,
														idOf(`to-${f.key}`),
														get(a.blockTo, f.key),
														(v) => setIn("blockTo", f.key, v),
														false,
													)}
													<Input
														label={t(M.columnFor, { key: f.key })}
														description={t(M.columnHint)}
														value={get(a.blockColumn, f.key) ?? ""}
														disabled={busy}
														onChange={(e: ChangeEvent<HTMLInputElement>) =>
															setIn("blockColumn", f.key, e.target.value)
														}
													/>
												</>
											) : null}
										</div>
									) : (
										fieldSelect(
											f.key,
											idOf(`field-${f.key}`),
											get(a.fields, f.key),
											(v) => setIn("fields", f.key, v),
											true,
										)
									)}
								</li>
							))}
						</ul>
					) : null}
					{needs.taxonomies.length > 0 ? (
						<ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
							{needs.taxonomies.map((name) => (
								<li key={name} className="grid gap-2 p-3 sm:grid-cols-2 sm:items-start sm:gap-4">
									<div className="min-w-0">
										<p className="break-all font-mono text-sm text-kumo-default">{name}</p>
										<p className="text-sm text-kumo-subtle">{t(M.taxonomyRule)}</p>
									</div>
									<div data-choice={idOf(`taxonomy-${name}`)}>
										<Select
											className="w-full"
											aria-label={t(M.taxonomyFor, { name })}
											placeholder={t(M.taxonomyPlaceholder)}
											value={get(a.taxonomies, name) ?? null}
											disabled={busy}
											onValueChange={chosen((v) => setIn("taxonomies", name, v))}
											items={[
												...siteTaxonomies.map((x) => ({ value: x.name, label: x.label })),
												{ value: DROP, label: t(M.dropTaxonomy) },
											]}
										>
											{siteTaxonomies.map((x) => {
												const holder = taxonomyHolder.get(x.name);
												return (
													<Select.Option
														key={x.name}
														value={x.name}
														disabled={holder !== undefined && holder !== name}
													>
														{x.label}
													</Select.Option>
												);
											})}
											{siteTaxonomies.length > 0 ? <Select.Separator /> : null}
											<Select.Option value={DROP}>{t(M.dropTaxonomy)}</Select.Option>
										</Select>
									</div>
								</li>
							))}
						</ul>
					) : null}
					{asksUpdateFields ? (
						<Checkbox.Group
							legend={t(M.updateFieldsLegend)}
							description={t(M.updateFieldsHint)}
							value={updateFields}
							disabled={busy}
							onValueChange={(value: string[]) => set({ updateFields: value })}
						>
							{names.map((n) => (
								<Checkbox.Item key={n.value} value={n.value} label={n.label} />
							))}
						</Checkbox.Group>
					) : null}
				</div>
			);
		}
	}

	const children =
		childNeeds.length === 0 ? null : collection === null || info === undefined ? (
			mappings === null ? (
				<p className="text-sm text-kumo-subtle">{t(M.remapChooseCollection)}</p>
			) : null
		) : (
			<div className="space-y-4">
				{childNeeds.map(([name, need]) => (
					<ChildRemap
						key={name}
						name={name}
						need={need}
						map={childMaps[name]}
						parentCollection={collection}
						site={info}
						answers={get(a.children, name)}
						onAnswers={(next) =>
							setA((prev) => ({ ...prev, children: { ...prev.children, [name]: next } }))
						}
						busy={busy}
						choiceId={idOf(`child-${name}`)}
						taken={childNeeds
							.filter(([other]) => other !== name)
							.map(([other]) => get(a.children, other)?.collection ?? "")}
					/>
				))}
			</div>
		);

	const described = props.error === null ? null : describeError(props.error);

	return (
		<div ref={rootRef} className="space-y-5">
			{where}
			{mappings === null ? null : (
				<section className="space-y-3" aria-labelledby={idOf("mappings")}>
					<h3 id={idOf("mappings")} className="text-sm font-semibold">
						{t(M.remapMappings)}
					</h3>
					{mappings}
				</section>
			)}
			{children}
			{described === null ? null : (
				<div role="alert" className="space-y-1 text-sm text-kumo-danger">
					<p>
						{t(described.msg, described.values)}
						{described.detail === undefined ? "" : ` ${described.detail}`}
					</p>
					{described.problems === undefined ? null : (
						<ul className="list-disc space-y-1 pl-4 break-words">
							{described.problems.map((p) => (
								<li key={p}>{p}</li>
							))}
						</ul>
					)}
				</div>
			)}
			<div className="flex justify-end gap-3">
				<Button variant="secondary" disabled={busy} onClick={props.onBack}>
					{t(M.back)}
				</Button>
				<ImportButton ref={importRef} busy={busy} disabled={!complete} onClick={submit} />
			</div>
		</div>
	);
}

/**
 * Import: while `busy` it shows a spinner and ignores clicks but stays enabled, so the focus it
 * holds stays in the dialog (a disabled button drops it).
 */
export function ImportButton(props: {
	ref?: Ref<HTMLButtonElement>;
	busy: boolean;
	disabled: boolean;
	onClick(): void;
}) {
	const t = useT();
	return (
		<Button
			ref={props.ref}
			variant="primary"
			icon={props.busy ? <Loader size={14} /> : undefined}
			aria-label={t(M.import)}
			aria-busy={props.busy || undefined}
			aria-disabled={props.busy || undefined}
			disabled={!props.busy && props.disabled}
			onClick={() => {
				if (!props.busy) props.onClick();
			}}
		>
			{t(M.import)}
		</Button>
	);
}

/** A mapping's key as the template names it, with its type. */
function MappingName(props: { name: string; type: string }) {
	const t = useT();
	return (
		<div className="min-w-0">
			<p className="break-all font-mono text-sm text-kumo-default">{props.name}</p>
			{props.type === "" ? null : (
				<p className="text-sm text-kumo-subtle">{t(M.remapMappingType, { type: props.type })}</p>
			)}
		</div>
	);
}

/** A failed read as its sentence, with Try again. */
function ReadError(props: { error: unknown; onRetry(): void }) {
	const t = useT();
	const { msg, values, detail } = describeError(props.error);
	return (
		<Banner
			variant="error"
			role="alert"
			title={t(msg, values)}
			{...(detail === undefined ? {} : { description: detail })}
			action={
				<Button variant="secondary" onClick={props.onRetry}>
					{t(COMMON.tryAgain)}
				</Button>
			}
		/>
	);
}
