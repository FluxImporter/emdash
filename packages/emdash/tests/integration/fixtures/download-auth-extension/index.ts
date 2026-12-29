/**
 * A test-only stand-in for a Flux Importer Pro connector whose media needs the source's
 * credentials (connectors.md §3.6, template-format.md §12.3): the core plugin with a fake source
 * provider of kind `fakepim`. Its fetch stages the JSON records its config holds; its
 * `downloadHeaders` answers `Bearer` and the source's `token` secret for the origin of its
 * config's `base` only, and null for any other. It has no licence gate. `sites/dev` loads it in
 * place of `fluxImporter()`'s entrypoint through `FLUX_DEV_OAUTH_PROTOCOL`, which names any such
 * module by its absolute path (`tests/integration/download-auth.test.ts`). It imports the
 * package's own source, as `fixtures/oauth-protocol` does.
 */
import {
	createPlugin as createCore,
	type FluxImporterOptions,
	ProviderError,
	type SourceProvider,
} from "../../../../src/index.js";

const provider: SourceProvider = {
	kind: "fakepim",
	parseConfig(config) {
		const { base, records, credentials } = (config ?? {}) as Record<string, unknown>;
		if (typeof base !== "string" || typeof records !== "string") {
			throw new ProviderError("BAD_CONFIG", "base and records must be text");
		}
		return { base, records, ...(credentials === undefined ? {} : { credentials }) };
	},
	async fetch(input) {
		const staged = await input.stage(new TextEncoder().encode(String(input.config.records)));
		return {
			changed: true,
			fetch: {
				at: new Date(input.now()).toISOString(),
				status: 200,
				sha256: staged.sha256,
				bytes: staged.bytes,
				uploadId: staged.uploadId,
			},
		};
	},
	async downloadHeaders(input) {
		const token = input.secrets.token;
		if (token === undefined || input.origin !== new URL(String(input.config.base)).origin) {
			return null;
		}
		return { authorization: `Bearer ${token}` };
	},
};

export function createPlugin(options: FluxImporterOptions = {}) {
	return createCore(options, { sourceProviders: [provider] });
}

export default createPlugin;
