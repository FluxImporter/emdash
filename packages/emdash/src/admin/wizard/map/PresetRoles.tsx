import { useId } from "react";
import { useT } from "../../i18n.js";
import { useWizard } from "../context.js";
import { M } from "./messages.js";

/**
 * The roles of the chosen preset that its template couldn't place on the collection (Wave 1
 * §2.4), each with its `from` path or `expr`, ready to map by hand. Nothing without a preset.
 */
export function PresetRoles() {
	const t = useT();
	const headingId = useId();
	const { state } = useWizard();
	const preset = state.preset;
	if (preset === null || preset.unmatched.length === 0) return null;
	return (
		<section
			aria-labelledby={headingId}
			className="space-y-2 rounded-lg border border-kumo-hairline bg-kumo-base px-4 py-3"
		>
			<h3 id={headingId} className="text-sm font-semibold">
				{t(M.presetRolesHeading, { preset: preset.label })}
			</h3>
			<p className="text-sm text-kumo-subtle">{t(M.presetRolesIntro)}</p>
			<dl className="space-y-1 text-sm">
				{preset.unmatched.map(({ role, label, mapping }) => {
					const path = typeof mapping.from === "string" ? mapping.from : null;
					const expr = typeof mapping.expr === "string" ? mapping.expr : null;
					return (
						<div key={role} className="flex min-w-0 flex-wrap gap-x-2">
							<dt className="font-medium">{label}</dt>
							<dd className="min-w-0 break-all text-kumo-subtle">
								{path !== null
									? `${t(M.presetRolesPath)}: `
									: expr !== null
										? `${t(M.presetRolesExpression)}: `
										: null}
								<code className="font-mono text-xs">{path ?? expr ?? ""}</code>
							</dd>
						</div>
					);
				})}
			</dl>
		</section>
	);
}
