import type { ContentEditorPanelExtension, ContentListColumnExtension } from "@emdash-cms/admin";
import type { PluginAdminExports } from "emdash";
import { ImportColumn } from "./entry/ImportColumn.js";
import { ImportPanel, importPanelVisible } from "./entry/ImportPanel.js";
import { SOURCE_ID_WIDGET, SourceIdField } from "./fields/SourceIdField.js";
import { Home, type TabComponents } from "./home/Home.js";
import { JobsTab } from "./home/jobs/JobsTab.js";
import { SchedulesTab } from "./home/schedules/SchedulesTab.js";
import { SourcesTab } from "./home/sources/SourcesTab.js";
import { TemplatesTab } from "./home/templates/TemplatesTab.js";
import { MapStep } from "./wizard/map/MapStep.js";
import { OptionsStep } from "./wizard/options/OptionsStep.js";
import { PreviewStep } from "./wizard/preview/PreviewStep.js";
import { RunStep } from "./wizard/run/RunStep.js";
import { SourceStep } from "./wizard/source/SourceStep.js";
import { TargetStep } from "./wizard/target/TargetStep.js";
import { type StepComponents, Wizard } from "./wizard/Wizard.js";

/**
 * The admin entry (`@fluximporter/emdash/admin`): EmDash's admin renders each page with no props, inside
 * its own `I18nProvider` and `QueryClientProvider` (Facts V7, V8).
 */

const STEPS: StepComponents = {
	source: SourceStep,
	target: TargetStep,
	map: MapStep,
	options: OptionsStep,
	preview: PreviewStep,
	run: RunStep,
};

const TABS: TabComponents = {
	jobs: JobsTab,
	templates: TemplatesTab,
	sources: SourcesTab,
	schedules: SchedulesTab,
};

/** The Imports home, at `/_emdash/admin/plugins/fluximporter/imports` (each tab inside `HomeProvider`). */
function ImportsPage() {
	return <Home tabs={TABS} />;
}

/** The import wizard ("New import"), at `/_emdash/admin/plugins/fluximporter/import`. */
function ImportPage() {
	return <Wizard steps={STEPS} />;
}

/** The home first, as in the descriptor's `admin.pages` (Fact V1). */
export const pages: PluginAdminExports["pages"] = {
	"/imports": ImportsPage,
	"/import": ImportPage,
};

/** `flux_source_id`'s editor widget, `"fluximporter:source-id"` (plan Ruling 1). */
export const fields: PluginAdminExports["fields"] = { [SOURCE_ID_WIDGET]: SourceIdField };

/**
 * Administrator (@emdash-cms/auth `Role.ADMIN`): every route the panel and the column call needs
 * `import:execute`, which is Administrator's. Hiding them from others is not what authorizes them.
 */
const ADMIN_ROLE = 50;

/**
 * Task 35: the entry's import, in a saved entry's settings sidebar, for an entry the importer wrote
 * in any collection (docs "React admin extensions", "Content editor panels":
 * https://docs.emdashcms.com/plugins/creating-native-plugins/react-admin/). The panel and the
 * column are found on this module; they need `admin.entry` only.
 */
export const contentEditorPanels = [
	{
		id: "import-info",
		title: "Import",
		component: ImportPanel,
		minRole: ADMIN_ROLE,
		isVisible: importPanelVisible,
	},
] satisfies readonly ContentEditorPanelExtension[];

/** Task 35: "Last import" in every collection's list; EmDash hides it below 672 px. */
export const contentListColumns = [
	{ id: "last-import", label: "Last import", cell: ImportColumn, minRole: ADMIN_ROLE },
] satisfies readonly ContentListColumnExtension[];
