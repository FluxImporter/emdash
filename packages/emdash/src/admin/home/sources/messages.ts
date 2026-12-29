import type { Msg, PluralMsg } from "../../i18n.js";

/** The Sources tab's messages: URL and provider sources, and the credentials below them. */
export const M = {
	loading: { id: "fluximporter.home-sources.loading", message: "Loading sources" },
	loadFailed: {
		id: "fluximporter.home-sources.load-failed",
		message: "Sources could not be loaded.",
	},
	/** `sources/kinds` failed: a connector's source shows its raw kind and has no Edit. */
	kindsFailed: {
		id: "fluximporter.home-sources.kinds-failed",
		message: "Source kinds could not be loaded, so connector sources can't be edited.",
	},
	sourcesTitle: { id: "fluximporter.home-sources.sources-title", message: "Saved sources" },
	sourcesHint: {
		id: "fluximporter.home-sources.sources-hint",
		message: "Feeds and servers that imports and schedules fetch.",
	},
	add: { id: "fluximporter.home-sources.add", message: "Add a source" },
	empty: { id: "fluximporter.home-sources.empty", message: "No sources yet" },
	colSource: { id: "fluximporter.home-sources.col-source", message: "Source" },
	colCredential: { id: "fluximporter.home-sources.col-credential", message: "Credential" },
	colLastFetch: { id: "fluximporter.home-sources.col-last-fetch", message: "Last fetch" },
	colActions: { id: "fluximporter.home-sources.col-actions", message: "Actions" },
	noCredential: { id: "fluximporter.home-sources.no-credential", message: "No credential" },
	credentialMissing: {
		id: "fluximporter.home-sources.credential-missing",
		message: "{name} (missing)",
	},
	fetched: { id: "fluximporter.home-sources.fetched", message: "Fetched {when}" },
	failed: { id: "fluximporter.home-sources.failed", message: "Failed {when}" },
	never: { id: "fluximporter.home-sources.never", message: "Never fetched" },
	/** Under a failed fetch the server answered with an error status (Copy.dc.html). */
	httpStatus: {
		id: "fluximporter.home-sources.http-status",
		message: "HTTP {status} from the server",
	},
	/** As above, when the server also named its own error code (Flux Relay does). */
	httpStatusRemote: {
		id: "fluximporter.home-sources.http-status-remote",
		message: "HTTP {status} · {code}",
	},
	/** Under a fetch: `{records}` is the record count's own message (`N.records`). */
	recordsAndSize: {
		id: "fluximporter.home-sources.records-and-size",
		message: "{records} · {size}",
	},
	fetchNow: { id: "fluximporter.home-sources.fetch-now", message: "Fetch now" },
	fetchNowRow: { id: "fluximporter.home-sources.fetch-now-row", message: "Fetch now {name}" },
	actionsRow: { id: "fluximporter.home-sources.actions-row", message: "Actions for {name}" },
	edit: { id: "fluximporter.home-sources.edit", message: "Edit" },
	editRow: { id: "fluximporter.home-sources.edit-row", message: "Edit {name}" },
	deleteRow: { id: "fluximporter.home-sources.delete-row", message: "Delete {name}" },
	fetchedNew: { id: "fluximporter.home-sources.fetched-new", message: "New content fetched." },
	fetchedSame: {
		id: "fluximporter.home-sources.fetched-same",
		message: "No change since the last fetch.",
	},
	fetchFailed: {
		id: "fluximporter.home-sources.fetch-failed",
		message: "Couldn't fetch {name}: {reason}",
	},
	/** `{detail}` is the specifics the server named (a Flux Relay error's code and message). */
	fetchFailedDetail: {
		id: "fluximporter.home-sources.fetch-failed-detail",
		message: "Couldn't fetch {name}: {reason} ({detail})",
	},
	// The dialog
	addTitle: { id: "fluximporter.home-sources.add-title", message: "Add a source" },
	editTitle: { id: "fluximporter.home-sources.edit-title", message: "Edit {name}" },
	dialogSentence: {
		id: "fluximporter.home-sources.dialog-sentence",
		message: "A source is where the site fetches its data from.",
	},
	/**
	 * A provider's config in a draft mode (connectors.md §2.18.5, D72), under the mode's publish
	 * warning title.
	 */
	readsDrafts: {
		id: "fluximporter.home-sources.reads-drafts",
		message:
			"Reading drafts? Publish starts off; turning it on publishes drafts on your live site.",
	},
	/** An edit that moves a saved source into a draft mode: saving drafts its schedules (D72). */
	readsDraftsSchedules: {
		id: "fluximporter.home-sources.reads-drafts-schedules",
		message: "Saving turns Publish off in the schedules of this source that publish.",
	},
	fieldName: { id: "fluximporter.home-sources.field-name", message: "Name" },
	fieldUrl: { id: "fluximporter.home-sources.field-url", message: "Address" },
	fieldCredential: { id: "fluximporter.home-sources.field-credential", message: "Credential" },
	fieldKind: { id: "fluximporter.home-sources.field-kind", message: "Kind" },
	/** The built-in kind in the Kind list. */
	kindUrl: { id: "fluximporter.home-sources.kind-url", message: "URL" },
	/** Under a provider's source's name: its kind's label and the host it reads. */
	kindAndHost: { id: "fluximporter.home-sources.kind-and-host", message: "{kind} · {host}" },
	// A provider's form
	secretStored: {
		id: "fluximporter.home-sources.secret-stored",
		message: "Stored. Leave blank to keep it.",
	},
	secretRemoved: {
		id: "fluximporter.home-sources.secret-removed",
		message: "Removed when you save.",
	},
	remove: { id: "fluximporter.home-sources.remove", message: "Remove" },
	removeSecret: {
		id: "fluximporter.home-sources.remove-secret",
		message: "Remove the stored {label}",
	},
	keepSecret: { id: "fluximporter.home-sources.keep-secret", message: "Keep the stored {label}" },
	wholeNumber: { id: "fluximporter.home-sources.whole-number", message: "Enter a whole number." },
	/** Under a choice field whose route waits for other fields: `{fields}` are their labels. */
	choiceWaiting: {
		id: "fluximporter.home-sources.choice-waiting",
		message: "Fill in {fields} first.",
	},
	/** Joins the waiting fields' labels: `{list}` is all but the last, joined with ", ". */
	listAnd: { id: "fluximporter.home-sources.list-and", message: "{list} and {last}" },
	/** Joins the labels of a list of fields of which any one will do. */
	listOr: { id: "fluximporter.home-sources.list-or", message: "{list} or {last}" },
	choiceLoading: { id: "fluximporter.home-sources.choice-loading", message: "Loading choices…" },
	choicePick: { id: "fluximporter.home-sources.choice-pick", message: "Choose one" },
	/** Under a choice field whose route answered no items and no notice. */
	choiceEmpty: { id: "fluximporter.home-sources.choice-empty", message: "Nothing to choose from." },
	choiceRetryField: {
		id: "fluximporter.home-sources.choice-retry-field",
		message: "Try again for {label}",
	},
	/** The last item of a choice field with `allowOther`: it opens a text box. */
	choiceOther: { id: "fluximporter.home-sources.choice-other", message: "Other…" },
	/** The accessible name of that text box. */
	choiceOtherField: {
		id: "fluximporter.home-sources.choice-other-field",
		message: "{label}: other value",
	},
	/** A stored value the choice field's route no longer lists. */
	choiceNotFound: {
		id: "fluximporter.home-sources.choice-not-found",
		message: "{value} (not found)",
	},
	/** A file field's button that uploads another file in place of the current one (§2.8). */
	fileReplace: { id: "fluximporter.home-sources.file-replace", message: "Replace" },
	fileReplaceField: {
		id: "fluximporter.home-sources.file-replace-field",
		message: "Replace {label}",
	},
	/** While a file field's file uploads: `{percent}` is how much has been sent. */
	fileUploading: {
		id: "fluximporter.home-sources.file-uploading",
		message: "Uploading… {percent}%",
	},
	/** A read-only value a fetch stores, such as SFTP's host key, before the first fetch. */
	pinNone: { id: "fluximporter.home-sources.pin-none", message: "None yet." },
	pinCleared: { id: "fluximporter.home-sources.pin-cleared", message: "Cleared when you save." },
	forget: { id: "fluximporter.home-sources.forget", message: "Forget" },
	forgetField: { id: "fluximporter.home-sources.forget-field", message: "Forget {label}" },
	keep: { id: "fluximporter.home-sources.keep", message: "Keep" },
	keepField: { id: "fluximporter.home-sources.keep-field", message: "Keep {label}" },
	save: { id: "fluximporter.home-sources.save", message: "Save" },
	close: { id: "fluximporter.home-sources.close", message: "Close" },
	nameTaken: {
		id: "fluximporter.home-sources.name-taken",
		message: "A source with this name already exists.",
	},
	saved: { id: "fluximporter.home-sources.saved", message: "Saved {name}." },
	savedUpdated: {
		id: "fluximporter.home-sources.saved-updated",
		message: "Saved {name}. Schedules updated: {count}.",
	},
	savedPartly: {
		id: "fluximporter.home-sources.saved-partly",
		message: "Saved {name}. Schedules updated: {count}. Not updated: {names}.",
	},
	savedFailures: {
		id: "fluximporter.home-sources.saved-failures",
		message: "Saved {name}, but some schedules could not be updated.",
	},
	// Delete
	deleteTitle: { id: "fluximporter.home-sources.delete-title", message: "Delete {name}" },
	deleteSentence: {
		id: "fluximporter.home-sources.delete-sentence",
		message: "This removes the saved source. Imports already made from it stay.",
	},
	delete: { id: "fluximporter.home-sources.delete", message: "Delete" },
	inUse: {
		id: "fluximporter.home-sources.in-use",
		message: "Schedules that read this source: {names}.",
	},
	deleted: { id: "fluximporter.home-sources.deleted", message: "Deleted {name}." },
	// Credentials
	checkingSchedules: {
		id: "fluximporter.home-sources.checking-schedules",
		message: "Checking the schedules that read this source",
	},
	schedulesUnchecked: {
		id: "fluximporter.home-sources.schedules-unchecked",
		message: "Couldn't check which schedules read this source: {reason}",
	},
	credentialsTitle: { id: "fluximporter.home-sources.credentials-title", message: "Credentials" },
	credentialsHint: {
		id: "fluximporter.home-sources.credentials-hint",
		message: "Write-only. Values are stored on the site and never shown again.",
	},
	credentialsEmpty: {
		id: "fluximporter.home-sources.credentials-empty",
		message: "No credentials yet",
	},
	credAdd: { id: "fluximporter.home-sources.cred-add", message: "Add a credential" },
	credSentIn: {
		id: "fluximporter.home-sources.cred-sent-in",
		message: "Sent in the {header} header",
	},
	credNotUsed: { id: "fluximporter.home-sources.cred-not-used", message: "not used yet" },
	valueHidden: { id: "fluximporter.home-sources.value-hidden", message: "Value hidden" },
	credKind: { id: "fluximporter.home-sources.cred-kind", message: "Kind" },
	credKindHeader: { id: "fluximporter.home-sources.cred-kind-header", message: "Sent as a header" },
	credKindSecret: { id: "fluximporter.home-sources.cred-kind-secret", message: "Secret" },
	credSecretRow: {
		id: "fluximporter.home-sources.cred-secret-row",
		message: "Secret, for connectors such as SFTP",
	},
	credSecretHint: {
		id: "fluximporter.home-sources.cred-secret-hint",
		message: "Multi-line text, such as a private key. Stored on the site and never shown again.",
	},
	credName: { id: "fluximporter.home-sources.cred-name", message: "Name" },
	credHeader: { id: "fluximporter.home-sources.cred-header", message: "Header" },
	credValue: { id: "fluximporter.home-sources.cred-value", message: "Value" },
	credNameHint: {
		id: "fluximporter.home-sources.cred-name-hint",
		message: "Lowercase letters, digits and hyphens, up to 64.",
	},
	credHeaderHint: {
		id: "fluximporter.home-sources.cred-header-hint",
		message: "The header the value is sent in, such as Authorization.",
	},
	credValueHint: {
		id: "fluximporter.home-sources.cred-value-hint",
		message: "Stored on the site and never shown again.",
	},
	credSave: { id: "fluximporter.home-sources.cred-save", message: "Save credential" },
	credSaved: {
		id: "fluximporter.home-sources.cred-saved",
		message: "Saved the credential {name}.",
	},
	credReplaceShort: { id: "fluximporter.home-sources.cred-replace-short", message: "Replace" },
	credReplace: {
		id: "fluximporter.home-sources.cred-replace",
		message: "Replace the credential {name}",
	},
	credDeleteRow: {
		id: "fluximporter.home-sources.cred-delete-row",
		message: "Delete the credential {name}",
	},
	credDeleteTitle: {
		id: "fluximporter.home-sources.cred-delete-title",
		message: "Delete the credential {name}",
	},
	credDeleteSentence: {
		id: "fluximporter.home-sources.cred-delete-sentence",
		message: "The credential is removed from the site. This cannot be undone.",
	},
	credUsedBy: {
		id: "fluximporter.home-sources.cred-used-by",
		message:
			"Sources that use it: {names}. Their fetches will fail until the credential is set again, and schedules that read them will pause.",
	},
	credNoRevoke: {
		id: "fluximporter.home-sources.cred-no-revoke",
		message: "Flux Importer can't revoke this sign-in without Pro. {instruction}",
	},
	credNoRevokeEndpoint: {
		id: "fluximporter.home-sources.cred-no-revoke-endpoint",
		message: "{provider} has no way for Flux Importer to revoke this sign-in. {instruction}",
	},
	credNotRevoked: {
		id: "fluximporter.home-sources.cred-not-revoked",
		message: "The sign-in of {name} wasn't revoked. {instruction}",
	},
	removeAccess: {
		id: "fluximporter.home-sources.remove-access",
		message: "Remove its access in your {provider} account.",
	},
	uninstallShopifyApp: {
		id: "fluximporter.home-sources.uninstall-shopify-app",
		message: "Uninstall the app in your Shopify admin to remove its access.",
	},
	providerAccount: { id: "fluximporter.home-sources.provider-account", message: "provider" },
	thisProvider: { id: "fluximporter.home-sources.this-provider", message: "This provider" },
	credUnused: {
		id: "fluximporter.home-sources.cred-unused",
		message: "No source uses it.",
	},
	credDeleted: {
		id: "fluximporter.home-sources.cred-deleted",
		message: "Deleted the credential {name}.",
	},
	credKindOAuthClient: {
		id: "fluximporter.home-sources.cred-kind-oauth-client",
		message: "OAuth 2.0 (client credentials)",
	},
	credKindOAuthCode: {
		id: "fluximporter.home-sources.cred-kind-oauth-code",
		message: "OAuth 2.0 (sign in)",
	},
	credProfile: { id: "fluximporter.home-sources.cred-profile", message: "Provider" },
	profileGeneric: {
		id: "fluximporter.home-sources.profile-generic",
		message: "Other (any OAuth 2.0 server)",
	},
	profileGoogle: { id: "fluximporter.home-sources.profile-google", message: "Google" },
	profileShopify: { id: "fluximporter.home-sources.profile-shopify", message: "Shopify" },
	credShop: { id: "fluximporter.home-sources.cred-shop", message: "Shop domain" },
	credShopHint: {
		id: "fluximporter.home-sources.cred-shop-hint",
		message: "Your store's address, such as your-store.myshopify.com.",
	},
	credAuthorizeUrl: {
		id: "fluximporter.home-sources.cred-authorize-url",
		message: "Authorisation URL",
	},
	credTokenUrl: { id: "fluximporter.home-sources.cred-token-url", message: "Token URL" },
	credClientId: { id: "fluximporter.home-sources.cred-client-id", message: "Client ID" },
	credClientSecret: {
		id: "fluximporter.home-sources.cred-client-secret",
		message: "Client secret",
	},
	credClientSecretKeep: {
		id: "fluximporter.home-sources.cred-client-secret-keep",
		message: "Leave blank to keep the saved secret.",
	},
	credClientSecretOptional: {
		id: "fluximporter.home-sources.cred-client-secret-optional",
		message: "Optional for a public client that signs in with PKCE only.",
	},
	credScope: { id: "fluximporter.home-sources.cred-scope", message: "Scope" },
	credScopeHint: {
		id: "fluximporter.home-sources.cred-scope-hint",
		message: "Optional. Scopes separated by spaces, as the provider names them.",
	},
	credAudience: { id: "fluximporter.home-sources.cred-audience", message: "Audience" },
	credRedirect: {
		id: "fluximporter.home-sources.cred-redirect",
		message: "Redirect URL to register with the provider",
	},
	credOtherOrigin: {
		id: "fluximporter.home-sources.cred-other-origin",
		message:
			"This admin is open at {here}, but the provider sends the browser back to {there}. Open the admin at {there} to connect.",
	},
	credRedirectMissing: {
		id: "fluximporter.home-sources.cred-redirect-missing",
		message: "Set the site's public URL to an https address to sign in with OAuth.",
	},
	copy: { id: "fluximporter.home-sources.copy", message: "Copy" },
	copied: { id: "fluximporter.home-sources.copied", message: "Copied the redirect URL." },
	credOAuthRow: { id: "fluximporter.home-sources.cred-oauth-row", message: "{kind}, {profile}" },
	credConnected: { id: "fluximporter.home-sources.cred-connected", message: "connected" },
	credNotConnected: {
		id: "fluximporter.home-sources.cred-not-connected",
		message: "not connected",
	},
	credNeedsReconnect: {
		id: "fluximporter.home-sources.cred-needs-reconnect",
		message: "needs to sign in again",
	},
	connect: { id: "fluximporter.home-sources.connect", message: "Connect" },
	reconnect: { id: "fluximporter.home-sources.reconnect", message: "Reconnect" },
	disconnect: { id: "fluximporter.home-sources.disconnect", message: "Disconnect" },
	connectRow: {
		id: "fluximporter.home-sources.connect-row",
		message: "Connect the credential {name}",
	},
	reconnectRow: {
		id: "fluximporter.home-sources.reconnect-row",
		message: "Reconnect the credential {name}",
	},
	disconnectRow: {
		id: "fluximporter.home-sources.disconnect-row",
		message: "Disconnect the credential {name}",
	},
	disconnected: {
		id: "fluximporter.home-sources.disconnected",
		message: "Disconnected the credential {name}.",
	},
	oauthConnected: {
		id: "fluximporter.home-sources.oauth-connected",
		message: "Connected. The credential can now be used by sources.",
	},
	oauthExpired: {
		id: "fluximporter.home-sources.oauth-expired",
		message: "The sign-in expired or was already used. Connect again.",
	},
	oauthDenied: {
		id: "fluximporter.home-sources.oauth-denied",
		message: "The sign-in was cancelled or refused at the provider.",
	},
	oauthMixup: {
		id: "fluximporter.home-sources.oauth-mixup",
		message: "The answer didn't come from the expected provider, so it was refused. Connect again.",
	},
	oauthBadSignature: {
		id: "fluximporter.home-sources.oauth-bad-signature",
		message:
			"Shopify's answer didn't carry a valid signature. Check the client secret, then connect again.",
	},
	oauthShopMismatch: {
		id: "fluximporter.home-sources.oauth-shop-mismatch",
		message: "The answer came from another shop than the credential names.",
	},
	oauthOtherUser: {
		id: "fluximporter.home-sources.oauth-other-user",
		message: "Another administrator started this sign-in; only they can finish it.",
	},
	oauthInvalidGrant: {
		id: "fluximporter.home-sources.oauth-invalid-grant",
		message: "The provider refused the sign-in code. Connect again.",
	},
	oauthError: {
		id: "fluximporter.home-sources.oauth-error",
		message: "The sign-in couldn't be finished. Try again.",
	},
	oauthProRequired: {
		id: "fluximporter.home-sources.oauth-pro-required",
		message: "Signing in with OAuth 2.0 needs Flux Importer Pro, with an active licence.",
	},
	fieldCredentialPick: {
		id: "fluximporter.home-sources.field-credential-pick",
		message: "Choose a credential",
	},
	fieldCredentialNone: {
		id: "fluximporter.home-sources.field-credential-none",
		message: "No matching credential yet. Add one under Credentials on this tab.",
	},
	/** Wave 5: a push source's section in its edit dialog (connectors.md §11.2). */
	pushTitle: { id: "fluximporter.home-sources.push-title", message: "Push changes" },
	pushHint: {
		id: "fluximporter.home-sources.push-hint",
		message:
			"The store sends a webhook to this address when a record changes, and the source's schedules run soon after.",
	},
	pushUrl: { id: "fluximporter.home-sources.push-url", message: "Push URL" },
	pushNoUrl: {
		id: "fluximporter.home-sources.push-no-url",
		message: "Set the site's address in EmDash to get a push URL.",
	},
	copyPushUrl: { id: "fluximporter.home-sources.copy-push-url", message: "Copy the push URL" },
	copySecret: { id: "fluximporter.home-sources.copy-secret", message: "Copy the secret" },
	pushCopied: { id: "fluximporter.home-sources.push-copied", message: "Copied." },
	pushCopyFailed: {
		id: "fluximporter.home-sources.push-copy-failed",
		message: "Couldn't copy. Select the text and copy it yourself.",
	},
	pushSecret: { id: "fluximporter.home-sources.push-secret", message: "Secret" },
	pushSecretOnce: {
		id: "fluximporter.home-sources.push-secret-once",
		message:
			"Shown once. Paste it into WooCommerce (Settings → Advanced → Webhooks) as each webhook's secret, with the push URL as its delivery URL.",
	},
	pushLastDelivery: {
		id: "fluximporter.home-sources.push-last-delivery",
		message: "Last delivery {when}",
	},
	pushNoDelivery: { id: "fluximporter.home-sources.push-no-delivery", message: "No delivery yet" },
	pushLastFailed: {
		id: "fluximporter.home-sources.push-last-failed",
		message: "Last failed verification {when}",
	},
	pushRotate: { id: "fluximporter.home-sources.push-rotate", message: "Rotate the secret" },
	pushRotated: {
		id: "fluximporter.home-sources.push-rotated",
		message:
			"The old secret is still accepted for 24 hours after {when}, until you paste the new one into WooCommerce.",
	},
	pushRevoke: {
		id: "fluximporter.home-sources.push-revoke",
		message: "Revoke the old secret now",
	},
	pushLoadFailed: {
		id: "fluximporter.home-sources.push-load-failed",
		message: "The push details could not be loaded.",
	},
	pushSavedTitle: { id: "fluximporter.home-sources.push-saved", message: "Saved {name}." },
} satisfies Record<string, Msg>;

/** Counts in words, with plural forms. */
export const N = {
	sources: {
		id: "fluximporter.home-sources.count-sources",
		one: "{count} source",
		other: "{count} sources",
	},
	credentials: {
		id: "fluximporter.home-sources.count-credentials",
		one: "{count} credential",
		other: "{count} credentials",
	},
	usedBy: {
		id: "fluximporter.home-sources.used-by",
		one: "used by {count} source",
		other: "used by {count} sources",
	},
	/** The schedules a save into a draft mode set to save drafts (connectors.md §2.18.5, D72). */
	draftedSchedules: {
		id: "fluximporter.home-sources.drafted-schedules",
		one: "{count} schedule of this source now saves drafts. Turn Publish on in the schedule if you want drafts published.",
		other:
			"{count} schedules of this source now save drafts. Turn Publish on in a schedule if you want drafts published.",
	},
	/** The records the last fetch held, once a completed import or dry run has read it. */
	records: {
		id: "fluximporter.home-sources.count-records",
		one: "{count} record",
		other: "{count} records",
	},
} satisfies Record<string, PluralMsg>;
