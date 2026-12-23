import type { Msg, PluralMsg } from "../../i18n.js";

/** The Templates tab's own messages. */
export const M = {
	loading: { id: "fluximporter.home-templates.loading", message: "Loading templates" },
	loadFailed: {
		id: "fluximporter.home-templates.load-failed",
		message: "Templates could not be loaded.",
	},
	summary: {
		id: "fluximporter.home-templates.summary",
		message: "saved mappings you can reuse or share",
	},
	empty: { id: "fluximporter.home-templates.empty", message: "No templates yet" },
	emptyHint: {
		id: "fluximporter.home-templates.empty-hint",
		message: "Save one from the wizard: Options, Save as template.",
	},
	openWizard: { id: "fluximporter.home-templates.open-wizard", message: "Open the wizard" },
	colTemplate: { id: "fluximporter.home-templates.col-template", message: "Template" },
	colTarget: { id: "fluximporter.home-templates.col-target", message: "Collection" },
	colRevision: { id: "fluximporter.home-templates.col-revision", message: "Revision" },
	colChanged: { id: "fluximporter.home-templates.col-changed", message: "Last change" },
	colActions: { id: "fluximporter.home-templates.col-actions", message: "Actions" },
	target: { id: "fluximporter.home-templates.target", message: "{collection} \u00b7 {locale}" },
	revisionShort: {
		id: "fluximporter.home-templates.revision-short",
		message: "Rev. {revision}",
	},
	noDescription: { id: "fluximporter.home-templates.no-description", message: "No description" },
	actionsRow: { id: "fluximporter.home-templates.actions-row", message: "Actions for {name}" },
	use: { id: "fluximporter.home-templates.use", message: "Use" },
	useRow: { id: "fluximporter.home-templates.use-row", message: "Use {name}" },
	exportRow: { id: "fluximporter.home-templates.export-row", message: "Export {name}" },
	export: { id: "fluximporter.home-templates.export", message: "Export" },
	editRow: { id: "fluximporter.home-templates.edit-row", message: "Rename and describe {name}" },
	edit: { id: "fluximporter.home-templates.edit", message: "Rename and describe" },
	deleteRow: { id: "fluximporter.home-templates.delete-row", message: "Delete {name}" },
	delete: { id: "fluximporter.home-templates.delete", message: "Delete" },
	importButton: { id: "fluximporter.home-templates.import-button", message: "Import a template" },
	exported: { id: "fluximporter.home-templates.exported", message: "Exported {name}." },
	editTitle: {
		id: "fluximporter.home-templates.edit-title",
		message: "Rename and describe {name}",
	},
	editSentence: {
		id: "fluximporter.home-templates.edit-sentence",
		message: "The import settings stay as they are.",
	},
	nameLabel: { id: "fluximporter.home-templates.name-label", message: "Name" },
	nameInvalid: {
		id: "fluximporter.home-templates.name-invalid",
		message: "A name is 1-100 characters, with no space at either end.",
	},
	descriptionLabel: { id: "fluximporter.home-templates.description-label", message: "Description" },
	descriptionHint: {
		id: "fluximporter.home-templates.description-hint",
		message: "Up to 2,000 characters. Leave it empty for none.",
	},
	save: { id: "fluximporter.home-templates.save", message: "Save" },
	close: { id: "fluximporter.home-templates.close", message: "Close" },
	saved: { id: "fluximporter.home-templates.saved", message: "Saved {name}." },
	savedSchedules: {
		id: "fluximporter.home-templates.saved-schedules",
		message: "Saved {name}. Schedules updated: {count}.",
	},
	savedPartly: {
		id: "fluximporter.home-templates.saved-partly",
		message: "Saved {name}. Schedules updated: {count}. Some schedules could not be updated.",
	},
	runAsYou: {
		id: "fluximporter.home-templates.run-as-you",
		message: "Enabled schedules will run as you from now on.",
	},
	schedulesLoading: {
		id: "fluximporter.home-templates.schedules-loading",
		message: "Checking the schedules",
	},
	schedulesFailed: {
		id: "fluximporter.home-templates.schedules-failed",
		message: "Couldn't check which schedules run this template.",
	},
	missingRequired: {
		id: "fluximporter.home-templates.missing-required",
		message:
			"Couldn't update {name}: this revision tracks missing entries, so edit that schedule and say what to do about them. It will pause at its next run.",
	},
	changedElsewhere: {
		id: "fluximporter.home-templates.changed-elsewhere",
		message: "This template changed elsewhere.",
	},
	reload: { id: "fluximporter.home-templates.reload", message: "Reload" },
	deleteTitle: { id: "fluximporter.home-templates.delete-title", message: "Delete {name}" },
	deleteSentence: {
		id: "fluximporter.home-templates.delete-sentence",
		message: "Delete the template {name}? Jobs made from it keep their copy.",
	},
	inUse: {
		id: "fluximporter.home-templates.in-use",
		message: "{names} run this template. Delete or change those schedules first.",
	},
	deleted: { id: "fluximporter.home-templates.deleted", message: "Deleted {name}." },
	importTitle: { id: "fluximporter.home-templates.import-title", message: "Import a template" },
	importSentence: {
		id: "fluximporter.home-templates.import-sentence",
		message: "Choose a template file that was exported from Flux Importer.",
	},
	fileLabel: { id: "fluximporter.home-templates.file-label", message: "Template file (.json)" },
	chosenFile: { id: "fluximporter.home-templates.chosen-file", message: "Chosen file: {name}" },
	newNameLabel: {
		id: "fluximporter.home-templates.new-name-label",
		message: "New name (optional)",
	},
	ownerLabel: { id: "fluximporter.home-templates.owner-label", message: "Owner (optional)" },
	ownerHint: {
		id: "fluximporter.home-templates.owner-hint",
		message: "Letters, digits and . _ : - only, up to 100.",
	},
	ownerInvalid: {
		id: "fluximporter.home-templates.owner-invalid",
		message: "An owner is letters, digits and . _ : - only, up to 100.",
	},
	fileTooLarge: {
		id: "fluximporter.home-templates.file-too-large",
		message: "This file is over 2 MiB, too large for a template.",
	},
	fileNotJson: {
		id: "fluximporter.home-templates.file-not-json",
		message: "This file is not JSON.",
	},
	import: { id: "fluximporter.home-templates.import", message: "Import" },
	imported: { id: "fluximporter.home-templates.imported", message: "Imported {name}." },
	remapTitle: { id: "fluximporter.home-templates.remap-title", message: "Re-map this template" },
	remapIntro: {
		id: "fluximporter.home-templates.remap-intro",
		message:
			"This template was made for another site or platform. Choose where each mapping goes on this site.",
	},
	remapLoading: {
		id: "fluximporter.home-templates.remap-loading",
		message: "Reading the site's collections",
	},
	remapFieldsLoading: {
		id: "fluximporter.home-templates.remap-fields-loading",
		message: "Reading the collection's fields",
	},
	remapCollectionKnown: {
		id: "fluximporter.home-templates.remap-collection-known",
		message: "Collection: {collection} · Locale: {locale}",
	},
	remapMappings: { id: "fluximporter.home-templates.remap-mappings", message: "Mappings" },
	remapChooseCollection: {
		id: "fluximporter.home-templates.remap-choose-collection",
		message: "Choose a collection to see its fields.",
	},
	remapMappingType: {
		id: "fluximporter.home-templates.remap-mapping-type",
		message: "{type} mapping",
	},
	fieldFor: { id: "fluximporter.home-templates.field-for", message: "Field for {key}" },
	fieldPlaceholder: {
		id: "fluximporter.home-templates.field-placeholder",
		message: "Choose a field",
	},
	dropMapping: { id: "fluximporter.home-templates.drop-mapping", message: "Drop this mapping" },
	/** Task 42: a child map of the template, where its children go on this site (§6). */
	childHeading: {
		id: "fluximporter.home-templates.child-heading",
		message: "Child records {map}",
	},
	childIntro: {
		id: "fluximporter.home-templates.child-intro",
		message:
			"The template imports a list inside each record as entries of their own. Choose their collection, the reference field that links each to its record's entry, and where each mapping goes.",
	},
	childCollection: {
		id: "fluximporter.home-templates.child-collection",
		message: "Import children as",
	},
	childDrop: {
		id: "fluximporter.home-templates.child-drop",
		message: "Leave these child records out",
	},
	childParent: {
		id: "fluximporter.home-templates.child-parent",
		message: "Link to the parent through",
	},
	childParentPlaceholder: {
		id: "fluximporter.home-templates.child-parent-placeholder",
		message: "Choose a reference field",
	},
	childNoParentField: {
		id: "fluximporter.home-templates.child-no-parent-field",
		message:
			"{collection} has no reference field that links to {parent}. Add one in the collection's settings, or leave these child records out.",
	},
	childFieldFor: {
		id: "fluximporter.home-templates.child-field-for",
		message: "Child field for {key}",
	},
	childBlocksNote: {
		id: "fluximporter.home-templates.child-blocks-note",
		message: "Block layouts are WordPress-only, so a child's is left out.",
	},
	blocksNote: {
		id: "fluximporter.home-templates.blocks-note",
		message: "Block layouts are WordPress-only.",
	},
	replaceFor: { id: "fluximporter.home-templates.replace-for", message: "Replace {key}" },
	replacePlaceholder: {
		id: "fluximporter.home-templates.replace-placeholder",
		message: "Choose what to do",
	},
	textFromColumn: {
		id: "fluximporter.home-templates.text-from-column",
		message: "Text from a column",
	},
	columnFor: { id: "fluximporter.home-templates.column-for", message: "Column for {key}" },
	columnHint: {
		id: "fluximporter.home-templates.column-hint",
		message: "The source column, or path, whose value becomes the text.",
	},
	taxonomyFor: { id: "fluximporter.home-templates.taxonomy-for", message: "Taxonomy for {name}" },
	taxonomyPlaceholder: {
		id: "fluximporter.home-templates.taxonomy-placeholder",
		message: "Choose a taxonomy",
	},
	dropTaxonomy: { id: "fluximporter.home-templates.drop-taxonomy", message: "Drop this taxonomy" },
	taxonomyRule: {
		id: "fluximporter.home-templates.taxonomy-rule",
		message: "EmDash can't use this taxonomy name.",
	},
	updateFieldsLegend: {
		id: "fluximporter.home-templates.update-fields-legend",
		message: "Fields to update",
	},
	updateFieldsHint: {
		id: "fluximporter.home-templates.update-fields-hint",
		message:
			"Every field this template updated is dropped. Choose the fields an update may change.",
	},
	back: { id: "fluximporter.home-templates.back", message: "Back" },
	editRemap: { id: "fluximporter.home-templates.edit-remap", message: "Edit the re-map" },
	remapKept: {
		id: "fluximporter.home-templates.remap-kept",
		message: "Your re-map answers are kept.",
	},
} satisfies Record<string, Msg>;

/** Counts in words, with plural forms. */
export const N = {
	templates: {
		id: "fluximporter.home-templates.count",
		one: "{count} template",
		other: "{count} templates",
	},
} satisfies Record<string, PluralMsg>;
