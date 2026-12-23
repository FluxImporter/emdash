import { useLingui } from "@lingui/react";
import type { ChildCounts } from "../../plugin/summaries.js";
import { useT, useTn } from "../i18n.js";
import { CHILD_COUNTS, COUNTS, type CountKey, M } from "./messages.js";

/** The order counts are read in, wherever they appear. */
const ORDER: readonly CountKey[] = [
	"created",
	"updated",
	"reverted",
	"removed",
	"unpublished",
	"removedAny",
	"kept",
	"unchanged",
	"filtered",
	"conflict",
	"locked",
	"failed",
];

const CHILD_ORDER = ["created", "updated", "removed"] as const;

/** Keys whose count, when not zero, is a problem: shown in the danger colour. */
const DANGER: ReadonlySet<CountKey> = new Set(["failed", "conflict"]);

/**
 * Record counts as one line (Critique 2): zero counts hidden, numbers bold, failures in danger,
 * "No changes" when every count is zero. `quiet` keys (e.g. unchanged) are left out unless they
 * are the only non-zero count. The same format on Jobs, the run log and the Run step. A
 * template's child records (Task 42) follow, counted by map, and are changes too.
 */
export function RecordCounts(props: {
	counts: Partial<Record<CountKey, number>>;
	quiet?: readonly CountKey[];
	/** Smaller text, for table cells and stacked rows. */
	small?: boolean;
	/** The child records' counts, for a template with child maps. */
	childCounts?: ChildCounts | undefined;
}) {
	const t = useT();
	const tn = useTn();
	const { i18n } = useLingui();
	const format = (n: number) => new Intl.NumberFormat(i18n.locale || "en").format(n);
	const nonZero = ORDER.filter((k) => (props.counts[k] ?? 0) > 0);
	const loud = nonZero.filter((k) => !props.quiet?.includes(k));
	const kids = props.childCounts;
	const childTexts =
		kids === undefined
			? []
			: CHILD_ORDER.filter((k) => kids[k] > 0).map((k) => {
					const one = kids.maps.length === 1;
					const msg = one ? CHILD_COUNTS[k].map : CHILD_COUNTS[k].any;
					return {
						key: `child-${k}`,
						n: kids[k],
						text: tn(msg, kids[k], one ? { map: kids.maps[0] ?? "" } : {}),
					};
				});
	// Unchanged parents beside changed children are left out, as beside changed parents.
	const shown = loud.length > 0 || childTexts.length > 0 ? loud : nonZero;
	if (shown.length === 0 && childTexts.length === 0) {
		return <p className={props.small ? "text-xs" : "text-sm"}>{t(M.noChanges)}</p>;
	}
	return (
		<p
			className={
				props.small
					? "flex flex-wrap gap-x-3 gap-y-1 text-xs"
					: "flex flex-wrap gap-x-3 gap-y-1 text-sm"
			}
		>
			{[
				...shown.map((k) => {
					const n = props.counts[k] ?? 0;
					return { key: k, n, text: tn(COUNTS[k], n), danger: DANGER.has(k) };
				}),
				...childTexts.map((c) => ({ ...c, danger: false })),
			].map(({ key, n, text, danger }) => {
				const number = format(n);
				const at = text.indexOf(number);
				return (
					<span key={key} className={danger ? "text-kumo-danger" : ""}>
						{at < 0 ? (
							text
						) : (
							<>
								{text.slice(0, at)}
								<span className="font-semibold tabular-nums">{number}</span>
								{text.slice(at + number.length)}
							</>
						)}
					</span>
				);
			})}
		</p>
	);
}
