import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { M } from "../../src/admin/messages.js";
import * as admin from "../../src/admin/publish-warning.js";
import {
	DRAFT_BY_DEFAULT_KINDS,
	GUARD_FILTERS,
	publishDefaultOf,
	WORDPRESS_KIND,
	WORDPRESS_PUBLIC_FILTER,
	WORDPRESS_PUBLISH_WARNING,
	wordpressPublishing,
} from "../../src/plugin/wordpress.js";
import { MemoryKv } from "./fakes.js";

describe("the WordPress publish default and warning (connectors.md §2.18.5, D43)", () => {
	it("keeps the admin's kind and filter the server's", () => {
		expect(admin.WORDPRESS_KIND).toBe(WORDPRESS_KIND);
		expect(admin.WORDPRESS_PUBLIC_FILTER).toBe(WORDPRESS_PUBLIC_FILTER);
		// One list of kinds and one map of guard filters, so Wave 5C adds the store kinds there.
		expect(admin.DRAFT_BY_DEFAULT_KINDS).toEqual(DRAFT_BY_DEFAULT_KINDS);
		expect(admin.GUARD_FILTERS).toEqual(GUARD_FILTERS);
		expect(DRAFT_BY_DEFAULT_KINDS).toEqual(["wordpress"]);
		expect(GUARD_FILTERS).toEqual({ wordpress: WORDPRESS_PUBLIC_FILTER });
		expect(WORDPRESS_PUBLIC_FILTER).toBe("status = 'publish' and protected = false");
		expect(M.publishWarning.message).toBe(WORDPRESS_PUBLISH_WARNING);
	});

	it("says the warning as connectors.md §2.18.5 words it", () => {
		const doc = readFileSync(
			new URL("../../../../docs/shared/connectors.md", import.meta.url),
			"utf8",
		);
		const said = /The text\s+says:\s+"([^"]+)"/.exec(doc)?.[1]?.replace(/\s+/g, " ");
		expect(said).toBe(WORDPRESS_PUBLISH_WARNING);
	});

	it("defaults publish to false only for a wordpress source", async () => {
		expect(publishDefaultOf({ kind: "wordpress" })).toBe(false);
		expect(publishDefaultOf({ kind: "ghost" })).toBe(true);
		expect(publishDefaultOf({})).toBe(true);
		expect(publishDefaultOf(null)).toBe(true);
		const sources = new MemoryKv<{ id: string; name: string; kind?: string }>();
		await sources.put("WP", { id: "WP", name: "Blog", kind: "wordpress" });
		await sources.put("URL", { id: "URL", name: "Feed" });
		const kv = sources as never;
		const job = { template: {}, marks: undefined, missing: undefined };
		const of = (publish: boolean | undefined, sourceIds: (string | undefined)[]) =>
			wordpressPublishing(kv, { ...job, publish, sourceIds });
		expect(await of(undefined, [undefined, "WP"])).toEqual({ publish: false, warned: false });
		expect(await of(true, ["WP"])).toEqual({ publish: true, warned: true });
		expect(await of(undefined, ["URL"])).toEqual({ publish: undefined, warned: false });
		expect(await of(true, ["URL"])).toEqual({ publish: true, warned: false });
		expect(await of(undefined, ["gone"])).toEqual({ publish: undefined, warned: false });
		expect(await of(undefined, [])).toEqual({ publish: undefined, warned: false });
	});

	it("warns for a publishing WordPress job unless the template is safe or dismissed", () => {
		const base: admin.PublishWarningInput = {
			kind: "wordpress",
			publish: true,
			filter: WORDPRESS_PUBLIC_FILTER,
			wizardFilter: null,
			missingAction: "unpublish",
			dismissed: false,
		};
		// The same filter, written by hand, isn't the one the wizard inserted.
		expect(admin.publishWarned(base)).toBe(true);
		const safe = { ...base, wizardFilter: WORDPRESS_PUBLIC_FILTER };
		expect(admin.publishWarned(safe)).toBe(false);
		expect(admin.publishWarned({ ...safe, missingAction: "trash" })).toBe(true);
		expect(admin.publishWarned({ ...safe, missingAction: undefined })).toBe(true);
		expect(admin.publishWarned({ ...safe, filter: `${WORDPRESS_PUBLIC_FILTER} and x` })).toBe(true);
		expect(admin.publishWarned({ ...base, dismissed: true })).toBe(false);
		expect(admin.publishWarned({ ...base, publish: false })).toBe(false);
		expect(admin.publishWarned({ ...base, kind: "ghost" })).toBe(false);
	});
});
