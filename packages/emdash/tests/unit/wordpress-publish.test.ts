import { describe, expect, it } from "vitest";
import * as admin from "../../src/admin/publish-warning.js";
import {
	defaultedPublish,
	publishDefaultOf,
	WORDPRESS_KIND,
	WORDPRESS_PUBLIC_FILTER,
} from "../../src/plugin/wordpress.js";
import { MemoryKv } from "./fakes.js";

describe("the WordPress publish default and warning (connectors.md §2.18.5, D43)", () => {
	it("keeps the admin's kind and filter the server's", () => {
		expect(admin.WORDPRESS_KIND).toBe(WORDPRESS_KIND);
		expect(admin.WORDPRESS_PUBLIC_FILTER).toBe(WORDPRESS_PUBLIC_FILTER);
		expect(WORDPRESS_PUBLIC_FILTER).toBe("status = 'publish' and protected = false");
	});

	it("defaults publish to false only for a wordpress source", async () => {
		expect(publishDefaultOf({ kind: "wordpress" })).toBe(false);
		expect(publishDefaultOf({ kind: "ghost" })).toBe(true);
		expect(publishDefaultOf({})).toBe(true);
		expect(publishDefaultOf(null)).toBe(true);
		const sources = new MemoryKv<{ id: string; name: string; kind?: string }>();
		await sources.put("WP", { id: "WP", name: "Blog", kind: "wordpress" });
		await sources.put("URL", { id: "URL", name: "Feed" });
		const get = sources as never;
		expect(await defaultedPublish(get, undefined, [undefined, "WP"])).toBe(false);
		expect(await defaultedPublish(get, true, ["WP"])).toBe(true);
		expect(await defaultedPublish(get, undefined, ["URL"])).toBeUndefined();
		expect(await defaultedPublish(get, undefined, ["gone"])).toBeUndefined();
		expect(await defaultedPublish(get, undefined, [])).toBeUndefined();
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
