import { Banner, Button } from "@cloudflare/kumo";
import { useT } from "../i18n.js";
import { M } from "../messages.js";
import type { AdminPublishGuard } from "../publish-warning.js";

/**
 * The publish warning (connectors.md §2.18.5, D43, D50): the guard's title and text, a button
 * that dismisses it for the template, and, in the wizard, one that inserts the filter and
 * unpublish rule.
 */
export function PublishWarning(props: {
	/** The source's guard (`publishWarningOf`), whose words the warning says. */
	guard: AdminPublishGuard;
	busy?: boolean;
	/** Absent where there is no template to store a dismissal for. */
	onDismiss?: () => void;
	onAlternative?: () => void;
}) {
	const t = useT();
	return (
		<Banner
			variant="alert"
			role="status"
			title={t(props.guard.title)}
			description={t(props.guard.warning)}
			action={
				<div className="flex flex-wrap gap-2">
					{props.onAlternative === undefined ? null : (
						<Button
							variant="secondary"
							size="sm"
							disabled={props.busy === true}
							onClick={props.onAlternative}
						>
							{t(M.publishWarningAlternative)}
						</Button>
					)}
					{props.onDismiss === undefined ? null : (
						<Button
							variant="secondary"
							size="sm"
							disabled={props.busy === true}
							onClick={props.onDismiss}
						>
							{t(M.publishWarningDismiss)}
						</Button>
					)}
				</div>
			}
		/>
	);
}
