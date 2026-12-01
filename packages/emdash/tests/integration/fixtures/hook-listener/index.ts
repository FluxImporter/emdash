/**
 * A test-only native plugin standing in for "another EmDash plugin": it logs every
 * `content:afterSave` and `content:afterDelete` event it receives as one JSON line in
 * `options.logFile`, so `content-hooks.test.ts` can read what an import made EmDash fire.
 * `sites/dev` registers it when `FLUX_DEV_HOOK_LISTENER` is set (`hookListenerEnv` in server.ts).
 * Hooks: https://docs.emdashcms.com/reference/hooks/#content-hooks
 */
import { appendFileSync } from "node:fs";
import { definePlugin } from "emdash";

export interface HookListenerOptions {
	logFile?: string;
}

export function createPlugin(options: HookListenerOptions = {}) {
	const { logFile } = options;
	if (!logFile) throw new Error("hook-listener needs options.logFile");
	// Synchronous, so the lines keep the order EmDash runs the hooks in.
	const log = (hook: string, event: unknown) =>
		appendFileSync(logFile, `${JSON.stringify({ hook, event })}\n`);
	return definePlugin({
		id: "hook-listener",
		version: "0.0.0",
		// The two hooks need content:read (docs, Hook reference).
		capabilities: ["content:read"],
		hooks: {
			"content:afterSave": async (event) => {
				log("content:afterSave", event);
			},
			"content:afterDelete": async (event) => {
				log("content:afterDelete", event);
			},
		},
	});
}

export default createPlugin;
