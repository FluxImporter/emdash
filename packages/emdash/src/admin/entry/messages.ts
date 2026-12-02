import type { RecordStatus } from "../../engine/types.js";
import type { EntryInfo } from "../../plugin/entry-info.js";
import type { Msg } from "../i18n.js";

/**
 * The entry's import panel and the content list's "Last import" column (Task 35). The panel's
 * title and the column's label are the host's plain strings (`ContentEditorPanelExtension.title`,
 * `ContentListColumnExtension.label`), not messages.
 */
export const M = {
	importedBy: {
		id: "fluximporter.entry.imported-by",
		message: "Imported by {template}, last run {when} · {status}",
	},
	importedByOneOff: {
		id: "fluximporter.entry.imported-by-one-off",
		message: "Imported by a one-off import, last run {when} · {status}",
	},
	importedByDeleted: {
		id: "fluximporter.entry.imported-by-deleted",
		message: "Imported by a deleted template, last run {when} · {status}",
	},
	schedule: { id: "fluximporter.entry.schedule", message: "Run by the schedule {schedule}" },
	key: { id: "fluximporter.entry.key", message: "Record key" },
	openLog: { id: "fluximporter.entry.open-log", message: "Open the run log" },
	reimport: { id: "fluximporter.entry.reimport", message: "Re-import this entry" },
	reimportHint: {
		id: "fluximporter.entry.reimport-hint",
		message:
			"Dry runs this entry's record from the source's last fetch. Nothing changes until you import the dry run for real.",
	},
	noSource: {
		id: "fluximporter.entry.no-source",
		message:
			"Re-import needs a URL source. This entry came from an uploaded or pasted file: start a new import with it instead.",
	},
	templateDeleted: {
		id: "fluximporter.entry.template-deleted",
		message: "Its template was deleted: start a new import to import this entry again.",
	},
	started: { id: "fluximporter.entry.started", message: "Dry run started." },
	openDryRun: { id: "fluximporter.entry.open-dry-run", message: "Open the dry run" },
	loading: { id: "fluximporter.entry.loading", message: "Loading the import" },
	loadFailed: {
		id: "fluximporter.entry.load-failed",
		message: "The import of this entry could not be loaded.",
	},
	none: {
		id: "fluximporter.entry.none",
		message: "No import of this entry is on record.",
	},
	cell: { id: "fluximporter.entry.cell", message: "{when} · {status}" },
	notImported: { id: "fluximporter.entry.not-imported", message: "Not imported" },
	unavailable: { id: "fluximporter.entry.unavailable", message: "Import info unavailable" },
	cellLoading: { id: "fluximporter.entry.cell-loading", message: "Loading" },
} satisfies Record<string, Msg>;

/** A record's status in words, as the run log and Preview name them. */
export const STATUS = {
	writing: { id: "fluximporter.entry.status-writing", message: "Writing" },
	created: { id: "fluximporter.entry.status-created", message: "Created" },
	updated: { id: "fluximporter.entry.status-updated", message: "Updated" },
	unchanged: { id: "fluximporter.entry.status-unchanged", message: "Unchanged" },
	locked: { id: "fluximporter.entry.status-locked", message: "Locked" },
	conflict: { id: "fluximporter.entry.status-conflict", message: "Conflict" },
	failed: { id: "fluximporter.entry.status-failed", message: "Failed" },
	planned: { id: "fluximporter.entry.status-planned", message: "Planned" },
	filtered: { id: "fluximporter.entry.status-filtered", message: "Filtered" },
	reverted: { id: "fluximporter.entry.status-reverted", message: "Reverted" },
	removed: { id: "fluximporter.entry.status-removed", message: "Removed" },
} satisfies Record<RecordStatus, Msg>;

/** "Imported by …, last run … · …", for a saved template, a one-off import or a deleted one. */
export function importedLine(info: EntryInfo): Msg {
	if (info.templateId === undefined) return M.importedByOneOff;
	return info.template === "" ? M.importedByDeleted : M.importedBy;
}
