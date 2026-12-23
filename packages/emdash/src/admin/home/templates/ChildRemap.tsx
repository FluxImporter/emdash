import { Banner, Button, Loader, Select } from "@cloudflare/kumo";
import type { ChildRemap as ChildRemapAnswer, ChildRemapNeeds } from "../../../engine/remap.js";
import { describeError } from "../../errors.js";
import { useT } from "../../i18n.js";
import { M as COMMON } from "../../messages.js";
import { useFields } from "../../queries.js";
import type { SiteInfo } from "../../types.js";
import { parentFields } from "../../wizard/map/children.js";
import { M as TARGET } from "../../wizard/target/messages.js";
import { M } from "./messages.js";

/** Select values that are never a collection or field slug (neither allows `#`). */
export const CHILD_DROP = "#drop";

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** A select's change handler that keeps only a string value. */
const chosen = (set: (value: string) => void) => (value: unknown) => {
	if (typeof value === "string") set(value);
};

/** An own entry of `record`, never an inherited one (a template may map `__proto__`). */
const get = <V,>(record: Record<string, V>, key: string): V | undefined =>
	Object.hasOwn(record, key) ? record[key] : undefined;

/**
 * A child map's answers so far (Task 42); a missing key is unanswered. `collection` is
 * `CHILD_DROP` to leave the map's children out.
 */
export interface ChildAnswers {
	collection?: string;
	parent?: string;
	/** A field slug or `CHILD_DROP`, by the child mapping's key. */
	fields: Record<string, string>;
}

/** The map's own collection and parent link, as the template names them. */
function ownOf(map: unknown): { collection: string | null; parent: string | null } {
	const m = isObject(map) ? map : {};
	return {
		collection: typeof m.collection === "string" ? m.collection : null,
		parent: typeof m.parent === "string" ? m.parent : null,
	};
}

/**
 * The child map's answer for the re-map (engine `ChildRemap`), null to drop it, or undefined
 * while a listed need is unanswered. What the step doesn't ask (the collection, the parent link)
 * is the template's own; a `blocks` mapping is dropped, as only WordPress has block layouts.
 */
export function childAnswer(
	need: ChildRemapNeeds,
	map: unknown,
	a: ChildAnswers | undefined,
): ChildRemapAnswer | null | undefined {
	const own = ownOf(map);
	const collection = need.collection ? a?.collection : (a?.collection ?? own.collection);
	if (collection === undefined || collection === null) return undefined;
	if (collection === CHILD_DROP) return null;
	const parent = need.parent ? a?.parent : own.parent;
	if (parent === undefined || parent === null) return undefined;
	const fields: ChildRemapAnswer["fields"] = {};
	for (const f of need.fields) {
		const answer = f.reason === "blocks" ? CHILD_DROP : get(a?.fields ?? {}, f.key);
		if (answer === undefined) return undefined;
		// Defined, not assigned, so a `__proto__` key stays an own key.
		Object.defineProperty(fields, f.key, {
			value: answer === CHILD_DROP ? null : answer,
			enumerable: true,
			writable: true,
			configurable: true,
		});
	}
	return { collection, fields, parent };
}

/**
 * One child map in the re-map step (template-format.md §6 "Child maps"): the collection its
 * children go to, or leave them out; the reference field linking each child to its parent's
 * entry, among the collection's fields that link to `parentCollection`; and a field for each
 * listed mapping. A field the map keeps, the parent link or another mapping holds can't be chosen
 * again. The locale is never asked: the children take the template's.
 */
export function ChildRemap(props: {
	name: string;
	need: ChildRemapNeeds;
	map: unknown;
	parentCollection: string;
	site: SiteInfo;
	answers: ChildAnswers | undefined;
	onAnswers(next: ChildAnswers): void;
	busy: boolean;
	/** The step's id for the map, so its focus can find the map's first question. */
	choiceId: string;
	/** The collections the other maps' answers send their children to: two maps can't share one. */
	taken: readonly string[];
}) {
	const t = useT();
	const { name, need, site, busy } = props;
	const a = props.answers ?? { fields: {} };
	const own = ownOf(props.map);
	const value = need.collection ? (a.collection ?? null) : (a.collection ?? own.collection);
	const collection = value === null || value === CHILD_DROP ? null : value;
	const fields = useFields(collection);
	const labelOf = (slug: string) => site.collections.find((c) => c.slug === slug)?.label ?? slug;

	const collectionItems = [
		...(need.collection
			? site.collections.filter(
					(c) =>
						c.slug === value ||
						(c.slug !== props.parentCollection && !props.taken.includes(c.slug)),
				)
			: site.collections.filter((c) => c.slug === own.collection)
		).map((c) => ({
			value: c.slug,
			label: c.hidden ? t(TARGET.hiddenCollection, { label: c.label }) : c.label,
		})),
		{ value: CHILD_DROP, label: t(M.childDrop) },
	];

	const schema = fields.data ?? [];
	const links = parentFields(schema, props.parentCollection);
	const parent = need.parent ? (a.parent ?? null) : own.parent;
	// Who holds each field slug: the parent link, what the map keeps, then the answers.
	const listed = new Set(need.fields.map((f) => f.key));
	const holder = new Map<string, string>();
	if (parent !== null) holder.set(parent, "#parent");
	const kept =
		isObject(props.map) && isObject(props.map.fields) ? Object.keys(props.map.fields) : [];
	for (const key of kept) if (!listed.has(key)) holder.set(key, key);
	for (const [key, to] of Object.entries(a.fields)) {
		if (to !== CHILD_DROP && !holder.has(to)) holder.set(to, key);
	}

	let body = null;
	if (value === CHILD_DROP || value === null) body = null;
	else if (fields.isError) {
		const { msg, values, detail } = describeError(fields.error);
		body = (
			<Banner
				variant="error"
				role="alert"
				title={t(msg, values)}
				{...(detail === undefined ? {} : { description: detail })}
				action={
					<Button variant="secondary" onClick={() => void fields.refetch()}>
						{t(COMMON.tryAgain)}
					</Button>
				}
			/>
		);
	} else if (fields.data === undefined) {
		body = <Loader aria-label={t(M.remapFieldsLoading)} />;
	} else {
		body = (
			<div className="space-y-3">
				{need.parent ? (
					links.length === 0 ? (
						<p className="text-sm text-kumo-danger">
							{t(M.childNoParentField, {
								collection: labelOf(value),
								parent: labelOf(props.parentCollection),
							})}
						</p>
					) : (
						<Select
							className="w-full max-w-sm"
							label={t(M.childParent)}
							placeholder={t(M.childParentPlaceholder)}
							value={a.parent ?? null}
							disabled={busy}
							onValueChange={chosen((slug) => {
								// The link holds its field: a mapping into it starts over.
								const rest = Object.fromEntries(
									Object.entries(a.fields).filter(([, to]) => to !== slug),
								);
								props.onAnswers({ ...a, parent: slug, fields: rest });
							})}
							items={links.map((f) => ({ value: f.slug, label: f.label }))}
						/>
					)
				) : null}
				{need.fields.length > 0 ? (
					<ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
						{need.fields.map((f) => (
							<li key={f.key} className="grid gap-2 p-3 sm:grid-cols-2 sm:items-start sm:gap-4">
								<div className="min-w-0">
									<p className="break-all font-mono text-sm text-kumo-default">{f.key}</p>
									{f.type === "" ? null : (
										<p className="text-sm text-kumo-subtle">
											{t(M.remapMappingType, { type: f.type })}
										</p>
									)}
								</div>
								{f.reason === "blocks" ? (
									<p className="text-sm text-kumo-subtle">{t(M.childBlocksNote)}</p>
								) : (
									<Select
										className="w-full"
										aria-label={t(M.childFieldFor, { key: f.key })}
										placeholder={t(M.fieldPlaceholder)}
										value={get(a.fields, f.key) ?? null}
										disabled={busy}
										onValueChange={chosen((to) =>
											props.onAnswers({ ...a, fields: { ...a.fields, [f.key]: to } }),
										)}
										items={[
											...schema.map((x) => ({ value: x.slug, label: x.label })),
											{ value: CHILD_DROP, label: t(M.dropMapping) },
										]}
									>
										{schema.map((x) => {
											const by = holder.get(x.slug);
											return (
												<Select.Option
													key={x.slug}
													value={x.slug}
													disabled={by !== undefined && by !== f.key}
												>
													{x.label}
												</Select.Option>
											);
										})}
										<Select.Separator />
										<Select.Option value={CHILD_DROP}>{t(M.dropMapping)}</Select.Option>
									</Select>
								)}
							</li>
						))}
					</ul>
				) : null}
			</div>
		);
	}

	return (
		<fieldset
			data-choice={props.choiceId}
			className="space-y-3 rounded-lg border border-kumo-line p-3"
		>
			<legend className="px-1 text-sm font-semibold">{t(M.childHeading, { map: name })}</legend>
			<p className="text-sm text-kumo-subtle">{t(M.childIntro)}</p>
			<Select
				className="w-full max-w-sm"
				label={t(M.childCollection)}
				placeholder={t(TARGET.collectionPlaceholder)}
				value={value}
				disabled={busy}
				// Another collection has other fields: the link and the fields start over.
				onValueChange={chosen((slug) => props.onAnswers({ collection: slug, fields: {} }))}
				items={collectionItems}
			/>
			{body}
		</fieldset>
	);
}
