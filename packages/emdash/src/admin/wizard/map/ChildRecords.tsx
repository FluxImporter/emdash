import { Banner, Button, Input, Loader, Select } from "@cloudflare/kumo";
import { type ChangeEvent, useEffect, useId, useRef, useState } from "react";
import { describeError } from "../../errors.js";
import { useT } from "../../i18n.js";
import { M as SHARED } from "../../messages.js";
import { useFields, useSite } from "../../queries.js";
import type { SampleColumn, SchemaField } from "../../types.js";
import { useWizard } from "../context.js";
import { M as OPTIONS } from "../options/messages.js";
import { CHILD_FORMATS, type ChildDraft, type RowMapping } from "../state.js";
import { M as TARGET } from "../target/messages.js";
import {
	arrayPaths,
	childColumns,
	filledChildMap,
	MAX_CHILD_MAPS,
	mapName,
	newChildMap,
	parentFields,
	plainType,
	writableFields,
} from "./children.js";
import { CHILD as M } from "./messages.js";

/** Select values that are never a field slug (neither allows `#`). */
const NONE = "#none";
/** The share of a map's children one job may remove when `maxPercent` is left out (§13.4). */
const MAX_PERCENT_DEFAULT = 25;

/** A select's change handler that keeps only a string value. */
const chosen = (set: (value: string) => void) => (value: unknown) => {
	if (typeof value === "string") set(value);
};

/** A key mapping as a select value: `from:<path>` or `expr:<expression>`. */
const keyValue = (key: ChildDraft["key"]): string =>
	"expr" in key ? `expr:${key.expr}` : `from:${key.from}`;

/** What a mapping reads, as a row of the fields table: its `from`, else its expression. */
const readOf = (m: RowMapping): string =>
	typeof m.from === "string" ? `from:${m.from}` : `expr:${String(m.expr)}`;

/**
 * Child records (template-format.md §13, Task 42): the lists of objects in each record imported as
 * entries of their own, linked to the record's entry. Shown for a JSON, JSON Lines or XML source;
 * at most two child maps, one per list.
 */
export function ChildRecords() {
	const t = useT();
	const { state, dispatch } = useWizard();
	const sectionRef = useRef<HTMLFieldSetElement>(null);
	// Focus moves with what it was on: to a map just added, or to the section when one is removed.
	const [added, setAdded] = useState<string | null>(null);
	const [removed, setRemoved] = useState(0);
	useEffect(() => {
		if (removed > 0) sectionRef.current?.focus();
	}, [removed]);
	const { children } = state;
	const format = state.sourceBlock.format;
	if (!CHILD_FORMATS.includes(format) || state.target === null) return null;
	const columns = state.columns ?? [];
	const names = Object.keys(children);
	const read = new Set(Object.values(children).map((m) => m.from));
	const paths = arrayPaths(columns).filter((p) => !read.has(p));
	const set = (next: Record<string, ChildDraft>) =>
		dispatch({ type: "childrenChanged", children: next });

	return (
		<fieldset
			ref={sectionRef}
			tabIndex={-1}
			className="flex flex-col gap-4 rounded-lg border border-kumo-hairline bg-kumo-base p-4"
		>
			<legend className="px-1 text-base font-semibold">{t(M.heading)}</legend>
			<p className="text-sm text-kumo-subtle">{t(M.intro)}</p>
			{names.map((name) => (
				<ChildMap
					key={name}
					name={name}
					map={children[name]!}
					columns={columns}
					focusOnMount={name === added}
					onChange={(map) => {
						const next = { ...children };
						if (map === null) {
							delete next[name];
							setRemoved((n) => n + 1);
						} else next[name] = map;
						set(next);
					}}
				/>
			))}
			{names.length < MAX_CHILD_MAPS && paths.length > 0 ? (
				<div className="max-w-sm">
					<Select
						className="w-full"
						label={t(M.add)}
						placeholder={t(M.addPlaceholder)}
						value={null}
						onValueChange={chosen((path) => {
							const map = newChildMap(path, state.rows.key, columns, format);
							const name = mapName(path, names);
							setAdded(name);
							set({ ...children, [name]: map });
						})}
						items={paths.map((p) => ({ value: p, label: p }))}
					/>
				</div>
			) : null}
			{names.length === 0 && paths.length === 0 ? (
				<p className="text-sm text-kumo-subtle">{t(M.none)}</p>
			) : null}
		</fieldset>
	);
}

/**
 * One child map: the collection its children go to, their key, the reference field that links
 * each to its parent, what happens to a child that leaves its record, and the field each of the
 * child's columns writes.
 */
function ChildMap(props: {
	name: string;
	map: ChildDraft;
	columns: readonly SampleColumn[];
	/** A map just added: its first question takes the focus the Add select had. */
	focusOnMount?: boolean;
	onChange(map: ChildDraft | null): void;
}) {
	const t = useT();
	const { state } = useWizard();
	const rootRef = useRef<HTMLFieldSetElement>(null);
	const focusOnMount = props.focusOnMount === true;
	useEffect(() => {
		if (focusOnMount) rootRef.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
	}, [focusOnMount]);
	const site = useSite();
	const { name, map, onChange } = props;
	const parentCollection = state.target?.collection ?? "";
	const format = state.sourceBlock.format;
	const fields = useFields(map.collection === "" ? null : map.collection);
	const columns = childColumns(props.columns, map.from ?? "", format);
	const collections = site.data?.collections ?? [];
	const labelOf = (slug: string) => collections.find((c) => c.slug === slug)?.label ?? slug;
	// Filled once its fields arrive, after the collection is chosen here (not for a loaded map).
	const [filling, setFilling] = useState<string | null>(null);
	const [percentText, setPercentText] = useState(String(map.maxPercent ?? MAX_PERCENT_DEFAULT));
	const percentId = useId();

	useEffect(() => {
		if (filling === null || filling !== map.collection || fields.data === undefined) return;
		setFilling(null);
		onChange(filledChildMap(map, fields.data, parentCollection, columns));
	});

	// Neither the parent's collection nor another map's: their keys would share an import link.
	const others = Object.entries(state.children)
		.filter(([n]) => n !== name)
		.map(([, m]) => m.collection);
	const collectionItems = collections
		.filter(
			(c) => c.slug === map.collection || (c.slug !== parentCollection && !others.includes(c.slug)),
		)
		.map((c) => ({
			value: c.slug,
			label: c.hidden ? t(TARGET.hiddenCollection, { label: c.label }) : c.label,
		}));

	const keyItems = [
		...("expr" in map.key
			? [{ value: keyValue(map.key), label: t(M.keyExpression, { expr: map.key.expr }) }]
			: []),
		...columns.map((c) => ({ value: `from:${c.key}`, label: c.key })),
	];
	if (!keyItems.some((i) => i.value === keyValue(map.key))) {
		keyItems.unshift({ value: keyValue(map.key), label: "from" in map.key ? map.key.from : "" });
	}

	// The slug: what the key reads (proposed), a column, or none.
	const slugValue = map.slug === undefined ? NONE : keyValue(map.slug);
	const slugItems = [
		{ value: NONE, label: t(M.noSlug) },
		...[map.slug, map.key]
			.filter((s): s is { expr: string } => s !== undefined && "expr" in s)
			.filter((s, i, all) => all.findIndex((x) => x.expr === s.expr) === i)
			.map((s) => ({ value: keyValue(s), label: t(M.keyExpression, { expr: s.expr }) })),
		...columns.map((c) => ({ value: `from:${c.key}`, label: c.key })),
	];
	if (!slugItems.some((i) => i.value === slugValue) && map.slug !== undefined) {
		slugItems.push({ value: slugValue, label: "from" in map.slug ? map.slug.from : "" });
	}
	const chooseSlug = (value: string) => {
		const { slug: _s, ...rest } = map;
		if (value === NONE) onChange(rest as ChildDraft);
		else {
			const slug = value.startsWith("expr:") ? { expr: value.slice(5) } : { from: value.slice(5) };
			onChange({ ...rest, slug } as ChildDraft);
		}
	};

	const schema: readonly SchemaField[] = fields.data ?? [];
	const links = parentFields(schema, parentCollection);
	const parentItems = links.map((f) => ({ value: f.slug, label: f.label }));
	if (map.parent !== "" && !parentItems.some((i) => i.value === map.parent)) {
		parentItems.unshift({ value: map.parent, label: map.parent });
	}

	const choose = (collection: string) => {
		if (collection === map.collection) return;
		setFilling(collection);
		onChange({ ...map, collection, parent: "", fields: {} });
	};

	const missing = map.missing ?? "leave";
	const chooseMissing = (value: string) => {
		const { missing: _m, maxPercent: _p, ...rest } = map;
		if (value === "unpublish" || value === "trash") {
			onChange({
				...rest,
				missing: value,
				...(map.maxPercent === undefined ? {} : { maxPercent: map.maxPercent }),
			});
		} else {
			setPercentText(String(MAX_PERCENT_DEFAULT));
			onChange(rest as ChildDraft);
		}
	};
	const changePercent = (text: string) => {
		setPercentText(text);
		const n = /^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : null;
		const { maxPercent: _p, ...rest } = map;
		// An unreadable threshold is kept as NaN, which holds Next (`childBlockers`).
		if (n === null || n > 100) onChange({ ...rest, maxPercent: Number.NaN });
		else onChange(n === MAX_PERCENT_DEFAULT ? (rest as ChildDraft) : { ...rest, maxPercent: n });
	};
	const percentValid = /^\d{1,3}$/.test(percentText.trim()) && Number(percentText.trim()) <= 100;

	return (
		<fieldset ref={rootRef} className="flex flex-col gap-3 rounded-md border border-kumo-line p-3">
			<legend className="px-1 text-sm font-semibold">
				{t(M.legend, { map: name, path: map.from ?? map.expr ?? "" })}
			</legend>
			<div className="grid items-start gap-3 sm:grid-cols-2">
				<Select
					className="w-full"
					label={t(M.collection)}
					placeholder={t(M.collectionPlaceholder)}
					value={map.collection === "" ? null : map.collection}
					onValueChange={chosen(choose)}
					items={collectionItems}
				/>
				<Select
					className="w-full"
					label={t(M.key)}
					description={t(M.keyHelp)}
					value={keyValue(map.key)}
					onValueChange={chosen((value) =>
						onChange({
							...map,
							key: value.startsWith("expr:") ? { expr: value.slice(5) } : { from: value.slice(5) },
						}),
					)}
					items={keyItems}
				/>
				<Select
					className="w-full"
					label={t(M.slug)}
					description={t(M.slugHelp)}
					value={slugValue}
					onValueChange={chosen(chooseSlug)}
					items={slugItems}
				/>
				<Select
					className="w-full"
					label={t(M.parent)}
					placeholder={t(M.parentPlaceholder)}
					value={map.parent === "" ? null : map.parent}
					disabled={map.collection === ""}
					onValueChange={chosen((parent) => {
						// A field holds one thing: the parent link drops a mapping into the same field.
						const { [parent]: _dropped, ...rest } = map.fields;
						onChange({ ...map, parent, fields: rest });
					})}
					items={parentItems}
				/>
				<Select
					className="w-full"
					label={t(M.missing)}
					value={missing}
					onValueChange={chosen(chooseMissing)}
					items={[
						{ value: "leave", label: t(M.missingLeave) },
						{ value: "unpublish", label: t(M.missingUnpublish) },
						{ value: "trash", label: t(M.missingTrash) },
					]}
				/>
				{missing === "leave" ? null : (
					<Input
						id={percentId}
						inputMode="numeric"
						label={t(M.maxPercent)}
						value={percentText}
						onChange={(e: ChangeEvent<HTMLInputElement>) => changePercent(e.target.value)}
						{...(percentValid ? {} : { error: t(OPTIONS.thresholdInvalid) })}
					/>
				)}
			</div>
			{map.collection !== "" && fields.data !== undefined && links.length === 0 ? (
				<p className="text-sm text-kumo-danger">
					{t(M.noParentField, {
						collection: labelOf(map.collection),
						parent: labelOf(parentCollection),
					})}
				</p>
			) : null}
			{map.collection === "" ? null : fields.isError ? (
				<FieldsError error={fields.error} onRetry={() => void fields.refetch()} />
			) : fields.data === undefined ? (
				<Loader aria-label={t(M.fieldsLoading)} />
			) : (
				<ChildFields map={map} columns={columns} fields={fields.data} onChange={onChange} />
			)}
			<div>
				<Button variant="secondary-destructive" size="sm" onClick={() => onChange(null)}>
					{t(M.remove, { map: name })}
				</Button>
			</div>
		</fieldset>
	);
}

/**
 * The child's columns, and what each writes: one of the collection's fields a plain mapping can
 * write, or nothing. A mapping the map has that reads no column of the sample (an expression, a
 * loaded template's) has a row of its own, so it can be left out too.
 */
function ChildFields(props: {
	map: ChildDraft;
	columns: readonly SampleColumn[];
	fields: readonly SchemaField[];
	onChange(map: ChildDraft): void;
}) {
	const t = useT();
	const { map, fields, onChange } = props;
	// The field each row writes now, by what the row reads.
	const written = new Map<string, string>();
	for (const [field, m] of Object.entries(map.fields)) written.set(readOf(m), field);
	const rows = [
		...props.columns.map((c) => ({ read: `from:${c.key}`, label: c.key })),
		...[...written.keys()]
			.filter((read) => !props.columns.some((c) => `from:${c.key}` === read))
			.map((read) => ({ read, label: read.slice(5) })),
	];
	const writable = writableFields(fields, map.parent);
	// Required fields no column writes: job creation would refuse the template for each.
	const required = fields.filter(
		(f) => f.required && f.slug !== map.parent && !Object.hasOwn(map.fields, f.slug),
	);
	const notes =
		required.length === 0 ? null : (
			<ul className="space-y-1 text-sm text-kumo-danger">
				{required.map((f) => (
					<li key={f.slug}>{t(M.requiredUnmapped, { field: f.label })}</li>
				))}
			</ul>
		);
	if (rows.length === 0) return notes;

	const setRow = (read: string, target: string) => {
		const next = { ...map.fields };
		const was = written.get(read);
		let mapping: RowMapping | undefined = was === undefined ? undefined : next[was];
		if (was !== undefined) delete next[was];
		if (target !== NONE) {
			const field = fields.find((f) => f.slug === target);
			const type = field === undefined ? null : plainType(field);
			// A column keeps its mapping when it moves; a new one takes the field's plain type.
			if (mapping === undefined || mapping.type === undefined) {
				const source = read.startsWith("expr:") ? { expr: read.slice(5) } : { from: read.slice(5) };
				mapping = { ...source, type: type ?? "text" } as RowMapping;
			} else if (type !== null && was !== target) {
				const { from: _f, expr: _e, ...settings } = mapping;
				const source = read.startsWith("expr:") ? { expr: read.slice(5) } : { from: read.slice(5) };
				mapping = { ...(settings.type === type ? settings : { type }), ...source } as RowMapping;
			}
			// A field holds one column: the row that wrote it before gives it up.
			next[target] = mapping;
		}
		onChange({ ...map, fields: next });
	};

	return (
		<div className="space-y-2">
			{notes}
			<div className="overflow-x-auto">
				<table className="w-full text-sm">
					<thead>
						<tr className="text-left text-kumo-subtle">
							<th scope="col" className="py-1 pr-3 font-medium">
								{t(M.fieldColumn)}
							</th>
							<th scope="col" className="py-1 font-medium">
								{t(M.writesColumn)}
							</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => {
							const current = written.get(row.read);
							const items = [
								{ value: NONE, label: t(M.leaveOut) },
								...writable.map((f) => ({ value: f.slug, label: f.label })),
								...(current !== undefined && !writable.some((f) => f.slug === current)
									? [
											{
												value: current,
												label: fields.find((f) => f.slug === current)?.label ?? current,
											},
										]
									: []),
							];
							return (
								<tr key={row.read} className="border-t border-kumo-line">
									<th scope="row" className="py-1.5 pr-3 text-left font-mono font-normal break-all">
										{row.label}
									</th>
									<td className="py-1.5">
										<Select
											className="w-full min-w-40"
											aria-label={t(M.writes, { key: row.label })}
											value={current ?? NONE}
											onValueChange={chosen((target) => setRow(row.read, target))}
											items={items}
										/>
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
		</div>
	);
}

/** A failed fields read as its sentence, with Try again. */
function FieldsError(props: { error: unknown; onRetry(): void }) {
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
					{t(SHARED.tryAgain)}
				</Button>
			}
		/>
	);
}
