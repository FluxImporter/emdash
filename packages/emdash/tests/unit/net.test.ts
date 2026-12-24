import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { allowPrivateNetwork, isDev } from "../../src/astro/config.js";
import {
	checkHost,
	createExtensionFetch,
	dohResolver,
	extensionFetch,
	guardedFetch,
	guardedRequest,
	isBlockedHostname,
	isPublicAddress,
	MAX_REDIRECTS,
	type NetOptions,
	neverSent,
	nodeResolver,
	type PostInit,
	parseSourceUrl,
	RequestNotSentError,
	type Resolver,
	URL_MAX_LENGTH,
	UrlSourceError,
} from "../../src/sources/net.js";

interface Sent {
	url: string;
	headers: Record<string, string>;
	redirect: RequestRedirect | undefined;
}

/** A fetch that answers from `routes` by URL and records every request. */
function fakeNet(
	routes: Record<string, () => Response>,
	resolver: Resolver = async () => ["93.184.215.14"],
	allowPrivate = false,
) {
	const sent: Sent[] = [];
	const resolved: string[] = [];
	const net: NetOptions = {
		allowPrivateNetwork: allowPrivate,
		resolver: async (host) => {
			resolved.push(host);
			return resolver(host);
		},
		fetch: async (input, init) => {
			const url = String(input);
			sent.push({
				url,
				headers: Object.fromEntries(new Headers(init?.headers).entries()),
				redirect: init?.redirect,
			});
			const answer = routes[url];
			if (!answer) throw new TypeError("fetch failed", { cause: new Error("ECONNREFUSED") });
			return answer();
		},
	};
	return { net, sent, resolved };
}

const redirect =
	(location: string, status = 302) =>
	() =>
		new Response("moved", { status, headers: { location } });
const ok =
	(body = "a,b\n1,2\n") =>
	() =>
		new Response(body, { status: 200 });

function request(headers: Record<string, string> = {}, credentialHeader?: string) {
	return {
		headers: new Headers(headers),
		signal: new AbortController().signal,
		...(credentialHeader === undefined ? {} : { credentialHeader }),
	};
}

async function failure(promise: Promise<unknown>): Promise<UrlSourceError> {
	const error = await promise.then(
		() => {
			throw new Error("expected a rejection");
		},
		(e: unknown) => e,
	);
	expect(error).toBeInstanceOf(UrlSourceError);
	return error as UrlSourceError;
}

describe("parseSourceUrl", () => {
	it("accepts http and https URLs", () => {
		expect(parseSourceUrl("https://feeds.example.com/a.csv?x=1").href).toBe(
			"https://feeds.example.com/a.csv?x=1",
		);
		expect(parseSourceUrl("http://example.com").href).toBe("http://example.com/");
	});

	it.each([
		["ftp://example.com/a.csv", 'The URL scheme "ftp:" is not allowed; use http or https'],
		["file:///etc/passwd", 'The URL scheme "file:" is not allowed; use http or https'],
		["data:text/csv,a", 'The URL scheme "data:" is not allowed; use http or https'],
		["https://user@example.com/", "URLs cannot contain a user name or password; use a credential"],
		["https://:pw@example.com/", "URLs cannot contain a user name or password; use a credential"],
		["not a url", "The URL is not valid"],
		[`https://example.com/${"a".repeat(URL_MAX_LENGTH)}`, "URLs are limited to 2048 characters"],
	])("rejects %s", (text, message) => {
		expect(() => parseSourceUrl(text)).toThrow(new UrlSourceError("URL_BLOCKED", message));
	});
});

describe("isPublicAddress", () => {
	it.each([
		"0.0.0.0",
		"0.255.255.255",
		"10.0.0.1",
		"10.255.255.255",
		"100.64.0.1",
		"100.127.255.255",
		"127.0.0.1",
		"127.255.255.254",
		"169.254.169.254",
		"172.16.0.1",
		"172.31.255.255",
		"192.0.0.8",
		"192.168.1.1",
		"198.18.0.1",
		"198.19.255.255",
		"224.0.0.1",
		"239.255.255.250",
		"240.0.0.1",
		"255.255.255.255",
		"::",
		"::1",
		"fc00::1",
		"fd12:3456::1",
		"fe80::1",
		"febf::1",
		"ff02::1",
		"::ffff:127.0.0.1",
		"::ffff:7f00:1",
		"::ffff:10.1.2.3",
		"::ffff:a9fe:a9fe",
		"::127.0.0.1",
		"64:ff9b::10.0.0.1",
		"64:ff9b::a00:1",
		"64:ff9b::7f00:1",
		"2001::1",
		"2001:db8::1",
		"2002:7f00:1::1",
	])("blocks %s", (address) => {
		expect(isPublicAddress(address)).toBe(false);
	});

	it.each([
		"8.8.8.8",
		"1.1.1.1",
		"93.184.215.14",
		"100.63.255.255",
		"100.128.0.0",
		"172.15.255.255",
		"172.32.0.0",
		"192.0.1.1",
		"198.17.255.255",
		"198.20.0.0",
		"223.255.255.255",
		"2606:4700:4700::1111",
		"2a00:1450:4001:80b::200e",
		"::ffff:8.8.8.8",
		"64:ff9b::808:808",
	])("allows %s", (address) => {
		expect(isPublicAddress(address)).toBe(true);
	});

	it.each([
		"example.com",
		"1.2.3",
		"1.2.3.4.5",
		"01.2.3.4",
		"256.1.1.1",
		"1::2::3",
		"fe80::1%eth0",
		"12345::",
		"1:2:3:4:5:6:7:8:9",
	])("does not read %s as an address", (text) => {
		expect(isPublicAddress(text)).toBeNull();
	});
});

describe("checkHost", () => {
	it.each([
		"http://localhost/",
		"http://LOCALHOST./feed",
		"http://api.localhost/",
		"http://printer.local/",
		"http://db.internal/",
		"http://metadata.google.internal/computeMetadata/v1/",
		"http://metadata/",
		"http://nas.home.arpa/",
	])("blocks the host of %s", (text) => {
		expect(() => checkHost(new URL(text), false)).toThrow(UrlSourceError);
	});

	it.each([
		["http://2130706433/", "127.0.0.1"],
		["http://0x7f.1/", "127.0.0.1"],
		["http://0177.0.0.1/", "127.0.0.1"],
		["http://127.1/", "127.0.0.1"],
		["http://0xa9fea9fe/", "169.254.169.254"],
		["http://[::ffff:127.0.0.1]/", "::ffff:7f00:1"],
		["http://[64:ff9b::10.0.0.1]/", "64:ff9b::a00:1"],
		["http://[::1]:8080/", "::1"],
	])("blocks %s, which URL normalises to %s", (text, host) => {
		expect(() => checkHost(new URL(text), false)).toThrow(
			new UrlSourceError("URL_BLOCKED", `The address ${host} is not public`),
		);
	});

	it("allows public hosts and addresses, and anything when private networks are allowed", () => {
		for (const text of ["https://example.com/", "http://8.8.8.8/", "http://[2606:4700::1]/"]) {
			expect(() => checkHost(new URL(text), false)).not.toThrow();
		}
		for (const text of ["http://localhost/", "http://127.0.0.1:4000/", "http://[::1]/"]) {
			expect(() => checkHost(new URL(text), true)).not.toThrow();
		}
		expect(isBlockedHostname("localhost.example.com")).toBe(false);
		expect(isBlockedHostname("internal.example.com")).toBe(false);
	});
});

describe("guardedFetch", () => {
	it("resolves the host, then fetches with manual redirects", async () => {
		const { net, sent, resolved } = fakeNet({ "https://feeds.example.com/a.csv": ok() });
		const response = await guardedFetch("https://feeds.example.com/a.csv", request(), net);
		expect(await response.text()).toBe("a,b\n1,2\n");
		expect(resolved).toEqual(["feeds.example.com"]);
		expect(sent).toEqual([
			{ url: "https://feeds.example.com/a.csv", headers: {}, redirect: "manual" },
		]);
	});

	it("blocks a host that resolves to a private address before connecting", async () => {
		const { net, sent } = fakeNet({}, async () => ["93.184.215.14", "10.0.0.5"]);
		const error = await failure(guardedFetch("https://evil.example.com/", request(), net));
		expect(error).toMatchObject({
			code: "URL_BLOCKED",
			message: "evil.example.com resolves to an address that is not public",
		});
		expect(sent).toEqual([]);
	});

	it("fails with FETCH_FAILED when DNS fails or gives no address", async () => {
		const down = fakeNet({}, async () => {
			throw new Error("getaddrinfo ENOTFOUND nowhere.example");
		});
		expect(await failure(guardedFetch("https://nowhere.example/", request(), down.net))).toEqual(
			new UrlSourceError(
				"FETCH_FAILED",
				"Could not resolve nowhere.example: getaddrinfo ENOTFOUND nowhere.example",
			),
		);
		const empty = fakeNet({}, async () => []);
		expect(await failure(guardedFetch("https://empty.example/", request(), empty.net))).toEqual(
			new UrlSourceError("FETCH_FAILED", "empty.example has no addresses"),
		);
	});

	it("fails with FETCH_FAILED when the connection fails, naming the host only", async () => {
		const { net } = fakeNet({});
		expect(
			await failure(guardedFetch("https://down.example/feed?key=SECRET", request(), net)),
		).toEqual(
			new UrlSourceError(
				"FETCH_FAILED",
				"Could not fetch from down.example: fetch failed: ECONNREFUSED",
			),
		);
	});

	it("checks every redirect target and blocks one that points to a private host", async () => {
		const { net, sent } = fakeNet({
			"https://a.example/feed": redirect("http://169.254.169.254/latest/meta-data/"),
		});
		expect(await failure(guardedFetch("https://a.example/feed", request(), net))).toEqual(
			new UrlSourceError("URL_BLOCKED", "The address 169.254.169.254 is not public"),
		);
		expect(sent.map((s) => s.url)).toEqual(["https://a.example/feed"]);
	});

	it("blocks a redirect to another scheme or to a URL with a user name", async () => {
		const ftp = fakeNet({ "https://a.example/": redirect("ftp://a.example/x") });
		expect((await failure(guardedFetch("https://a.example/", request(), ftp.net))).code).toBe(
			"URL_BLOCKED",
		);
		const user = fakeNet({ "https://a.example/": redirect("https://u:p@b.example/") });
		expect((await failure(guardedFetch("https://a.example/", request(), user.net))).code).toBe(
			"URL_BLOCKED",
		);
	});

	it("keeps the credential on same-origin hops and drops it for good once the origin changes", async () => {
		const { net, sent } = fakeNet({
			"https://a.example/1": redirect("/2", 301),
			"https://a.example/2": redirect("https://b.example/3", 307),
			"https://b.example/3": redirect("https://a.example/4", 308),
			"https://a.example/4": ok(),
		});
		const response = await guardedFetch(
			"https://a.example/1",
			request({ "x-api-key": "k1", "if-none-match": '"v1"' }, "x-api-key"),
			net,
		);
		expect(response.status).toBe(200);
		expect(sent.map((s) => [s.url, s.headers["x-api-key"], s.headers["if-none-match"]])).toEqual([
			["https://a.example/1", "k1", '"v1"'],
			["https://a.example/2", "k1", '"v1"'],
			["https://b.example/3", undefined, '"v1"'],
			["https://a.example/4", undefined, '"v1"'],
		]);
	});

	it("drops the credential when a redirect moves from https to http on the same host", async () => {
		const { net, sent } = fakeNet({
			"https://a.example/": redirect("http://a.example/"),
			"http://a.example/": ok(),
		});
		await guardedFetch(
			"https://a.example/",
			request({ authorization: "Bearer t" }, "authorization"),
			net,
		);
		expect(sent.map((s) => s.headers.authorization)).toEqual(["Bearer t", undefined]);
	});

	it(`follows ${MAX_REDIRECTS} redirects and fails on the next one`, async () => {
		const chain = (hops: number) =>
			Object.fromEntries(
				Array.from({ length: hops + 1 }, (_, i) => [
					`https://a.example/${i}`,
					i < hops ? redirect(`/${i + 1}`) : ok(),
				]),
			);
		const five = fakeNet(chain(MAX_REDIRECTS));
		expect((await guardedFetch("https://a.example/0", request(), five.net)).status).toBe(200);
		expect(five.sent).toHaveLength(6);
		const six = fakeNet(chain(MAX_REDIRECTS + 1));
		expect(await failure(guardedFetch("https://a.example/0", request(), six.net))).toEqual(
			new UrlSourceError("TOO_MANY_REDIRECTS", "More than 5 redirects"),
		);
		expect(six.sent).toHaveLength(6);
	});

	it("returns a redirect status without a Location, and a 304, as the response", async () => {
		const { net } = fakeNet({
			"https://a.example/300": () => new Response(null, { status: 300 }),
			"https://a.example/304": () => new Response(null, { status: 304 }),
		});
		expect((await guardedFetch("https://a.example/300", request(), net)).status).toBe(300);
		expect((await guardedFetch("https://a.example/304", request(), net)).status).toBe(304);
	});

	it("skips host and address checks, but not the scheme, when private networks are allowed", async () => {
		const { net, resolved } = fakeNet(
			{
				"http://127.0.0.1:4000/feed": redirect("http://localhost:4000/x"),
				"http://localhost:4000/x": ok(),
			},
			async () => ["127.0.0.1"],
			true,
		);
		expect((await guardedFetch("http://127.0.0.1:4000/feed", request(), net)).status).toBe(200);
		expect(resolved).toEqual([]);
		expect((await failure(guardedFetch("ftp://127.0.0.1/", request(), net))).code).toBe(
			"URL_BLOCKED",
		);
	});

	it("rejects with the abort reason when the signal aborts during DNS", async () => {
		const controller = new AbortController();
		const { net } = fakeNet({}, () => new Promise<string[]>(() => {}));
		const pending = guardedFetch(
			"https://slow-dns.example/",
			{ headers: new Headers(), signal: controller.signal },
			net,
		);
		const reason = new UrlSourceError("FETCH_FAILED", "No response headers within 15 s");
		controller.abort(reason);
		expect(await failure(pending)).toBe(reason);
	});
});

interface Posted {
	url: string;
	init: RequestInit;
}

/** A runtime fetch for `guardedRequest`: records each call and answers with `answer`. */
function postNet(
	answer: (url: string, init: RequestInit) => Response | Promise<Response>,
	resolver: Resolver = async () => ["93.184.215.14"],
	allowPrivate = false,
) {
	const sent: Posted[] = [];
	const net: NetOptions = {
		allowPrivateNetwork: allowPrivate,
		resolver,
		fetch: async (input, init) => {
			sent.push({ url: String(input), init: init ?? {} });
			return answer(String(input), init ?? {});
		},
	};
	return { net, sent };
}

const POST = {
	method: "POST" as const,
	headers: { authorization: "Bearer k", "content-type": "application/json" },
	body: '{"a":1}',
};
const CAP = { maxResponseBytes: 2_500 };

describe("guardedRequest (M6d spec Ruling 48, plan Ruling 1)", () => {
	it("refuses a blocked host, a private address and a bad URL before any fetch", async () => {
		const { net, sent } = postNet(
			() => new Response("{}"),
			async (host) => (host === "inside.example" ? ["10.0.0.7"] : ["93.184.215.14"]),
		);
		for (const url of [
			"https://localhost/v1",
			"https://10.0.0.1/v1",
			"https://metadata.google.internal/x",
			"https://inside.example/v1",
			"ftp://api.example/v1",
			"https://user:pw@api.example/v1",
			"not a url",
			"https://[::ffff:127.0.0.1]/",
		]) {
			const error = await failure(guardedRequest(url, POST, net, CAP));
			expect(error.code, url).toBe("URL_BLOCKED");
		}
		expect(sent).toEqual([]);
	});

	it("posts once with redirect manual, the headers, the body and the caller's signal", async () => {
		const { net, sent } = postNet(() => Response.json({ ok: true }));
		const signal = new AbortController().signal;
		// The caller cannot ask for a redirect: whatever arrives, manual is sent (spec Ruling 9).
		const init = { ...POST, signal, redirect: "follow" } as PostInit;
		const res = await guardedRequest("https://api.example/v1/chat/completions", init, net, CAP);
		expect(await res.json()).toEqual({ ok: true });
		expect(sent).toHaveLength(1);
		expect(sent[0]?.url).toBe("https://api.example/v1/chat/completions");
		expect(sent[0]?.init).toMatchObject({ method: "POST", body: '{"a":1}', redirect: "manual" });
		expect(sent[0]?.init.signal).toBe(signal);
		expect(sent[0]?.init.headers).toEqual(POST.headers);
	});

	it("returns a 3xx with its location and follows nothing", async () => {
		const { net, sent } = postNet(
			() => new Response(null, { status: 307, headers: { location: "https://evil.example/" } }),
		);
		const res = await guardedRequest("https://api.example/v1", POST, net, CAP);
		expect(res.status).toBe(307);
		expect(res.headers.get("location")).toBe("https://evil.example/");
		expect(sent).toHaveLength(1);
	});

	it("refuses a reply over the cap while it streams, before the rest is read", async () => {
		let pulled = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled++;
				if (pulled > 100) controller.close();
				else controller.enqueue(new Uint8Array(1_000));
			},
		});
		const { net } = postNet(() => new Response(body, { status: 200 }));
		const error = await failure(guardedRequest("https://api.example/v1", POST, net, CAP));
		expect(error.code).toBe("TOO_LARGE");
		expect(pulled).toBeLessThanOrEqual(5);
	});

	it("reads the reply to its end before it resolves, so a stalled body fails inside the fetch", async () => {
		// Fact V1c: the SDK's timer stops when the fetch resolves; the body must be read inside it.
		const reason = new DOMException("The operation was aborted due to timeout", "TimeoutError");
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode('{"id":'));
				setTimeout(() => controller.error(reason), 20);
			},
		});
		const { net } = postNet(() => new Response(body, { status: 200 }));
		await expect(guardedRequest("https://api.example/v1", POST, net, CAP)).rejects.toBe(reason);
	});

	it("re-throws an AbortError and a TimeoutError from the runtime fetch as the same objects", async () => {
		for (const name of ["AbortError", "TimeoutError"]) {
			const raised = new DOMException("stopped", name);
			const { net } = postNet(() => Promise.reject(raised));
			await expect(guardedRequest("https://api.example/v1", POST, net, CAP)).rejects.toBe(raised);
		}
		const network = new TypeError("fetch failed");
		const { net } = postNet(() => Promise.reject(network));
		await expect(guardedRequest("https://api.example/v1", POST, net, CAP)).rejects.toBe(network);
	});

	it("rejects with the signal's reason when it aborts during DNS", async () => {
		const reason = new DOMException("stopped", "TimeoutError");
		const { net, sent } = postNet(
			() => new Response("{}"),
			() => new Promise(() => {}),
		);
		const init = { ...POST, signal: AbortSignal.abort(reason) };
		await expect(guardedRequest("https://api.example/v1", init, net, CAP)).rejects.toBe(reason);
		expect(sent).toEqual([]);
	});

	it("skips the host and address checks only under allowPrivateNetwork", async () => {
		const { net, sent } = postNet(() => Response.json({}), undefined, true);
		await guardedRequest("http://127.0.0.1:4580/v1/messages", POST, net, CAP);
		expect(sent).toHaveLength(1);
		const strict = postNet(() => Response.json({}));
		const error = await failure(
			guardedRequest("http://127.0.0.1:4580/v1/messages", POST, strict.net, CAP),
		);
		expect(error.code).toBe("URL_BLOCKED");
	});

	it("keeps the status, status text and headers of the reply", async () => {
		const { net } = postNet(
			() => new Response("nope", { status: 429, statusText: "Too Many", headers: { "x-a": "1" } }),
		);
		const res = await guardedRequest("https://api.example/v1", POST, net, CAP);
		expect([res.status, res.statusText, res.headers.get("x-a"), await res.text()]).toEqual([
			429,
			"Too Many",
			"1",
			"nope",
		]);
	});

	it("cancels the reply's stream when it passes the cap", async () => {
		let cancelled = false;
		let pulled = 0;
		// Ends after 100 KB, so a guard without its cap finishes instead of reading forever.
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled++;
				if (pulled > 100) controller.close();
				else controller.enqueue(new Uint8Array(1_000));
			},
			cancel() {
				cancelled = true;
			},
		});
		const { net } = postNet(() => new Response(body, { status: 200 }));
		const error = await failure(guardedRequest("https://api.example/v1", POST, net, CAP));
		expect(error.code).toBe("TOO_LARGE");
		expect(cancelled).toBe(true);
	});

	it("accepts a reply of exactly the cap and refuses one byte more", async () => {
		const exact = postNet(() => new Response(new Uint8Array(CAP.maxResponseBytes)));
		const res = await guardedRequest("https://api.example/v1", POST, exact.net, CAP);
		expect((await res.arrayBuffer()).byteLength).toBe(CAP.maxResponseBytes);
		const over = postNet(() => new Response(new Uint8Array(CAP.maxResponseBytes + 1)));
		const error = await failure(guardedRequest("https://api.example/v1", POST, over.net, CAP));
		expect(error.code).toBe("TOO_LARGE");
	});

	it("refuses an opaque redirect and a status 0 reply with FETCH_FAILED, naming no host", async () => {
		const opaque = {
			type: "opaqueredirect",
			status: 0,
			statusText: "",
			headers: new Headers(),
			body: null,
		} as unknown as Response;
		for (const answer of [() => opaque, () => Response.error()]) {
			const { net } = postNet(answer);
			const error = await failure(guardedRequest("https://api.example/v1", POST, net, CAP));
			expect(error.code).toBe("FETCH_FAILED");
			expect(error.message).not.toContain("api.example");
		}
	});

	it("drops content-encoding and content-length, which describe the wire body", async () => {
		const { net } = postNet(
			() =>
				new Response('{"a":1}', {
					headers: {
						"content-encoding": "gzip",
						"content-length": "27",
						"content-type": "application/json",
					},
				}),
		);
		const res = await guardedRequest("https://api.example/v1", POST, net, CAP);
		expect(res.headers.get("content-encoding")).toBeNull();
		expect(res.headers.get("content-length")).toBeNull();
		expect(res.headers.get("content-type")).toBe("application/json");
		expect(await res.text()).toBe('{"a":1}');
	});

	it.each([204, 205, 304])("returns a %i reply with a null body", async (status) => {
		const { net } = postNet(() => new Response(null, { status }));
		const res = await guardedRequest("https://api.example/v1", POST, net, CAP);
		expect(res.status).toBe(status);
		expect(res.body).toBeNull();
		expect(await res.text()).toBe("");
	});

	it("leaves no unhandled rejection when the address is refused after the signal aborted", async () => {
		const errors: unknown[] = [];
		const record = (e: unknown) => {
			errors.push(e);
		};
		process.on("unhandledRejection", record);
		try {
			const reason = new DOMException("stopped", "TimeoutError");
			const { net, sent } = postNet(
				() => new Response("{}"),
				() => new Promise((resolve) => setTimeout(() => resolve(["10.0.0.7"]), 10)),
			);
			const init = { ...POST, signal: AbortSignal.abort(reason) };
			await expect(guardedRequest("https://api.example/v1", init, net, CAP)).rejects.toBe(reason);
			// Let the resolver answer and the check refuse the private address after the abort.
			await new Promise((r) => setTimeout(r, 40));
			expect(errors).toEqual([]);
			expect(sent).toEqual([]);
		} finally {
			process.off("unhandledRejection", record);
		}
	});
});

describe("extensionFetch (connectors.md section 4.2, Wave 3 design section 3.1)", () => {
	const GET = { method: "GET" as const, headers: {} };

	it("extension fetch refuses a name that resolves to a private address and never calls fetch", async () => {
		const fetchSpy = vi.fn();
		const f = extensionFetch({
			resolver: async () => ["10.0.0.5"],
			allowPrivateNetwork: false,
			fetch: fetchSpy,
		});
		await expect(
			f("https://minio.example/x", { method: "GET", headers: {} }),
		).rejects.toMatchObject({ code: "URL_BLOCKED" });
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it("marks the guard's refusals, and RequestNotSentError, as never sent; not a sent request's failure", async () => {
		const resolverFails = extensionFetch({
			resolver: async () => {
				throw new Error("getaddrinfo ENOTFOUND auth.example");
			},
			allowPrivateNetwork: false,
			fetch: vi.fn(),
		});
		const dns = await failure(resolverFails("https://auth.example/token", GET));
		expect(dns.code).toBe("FETCH_FAILED");
		expect(neverSent(dns)).toBe(true);
		expect(neverSent(new Error("wrapped", { cause: dns }))).toBe(true);
		expect(neverSent(new RequestNotSentError("connect ECONNREFUSED"))).toBe(true);
		const reset = extensionFetch({
			resolver: async () => ["93.184.215.14"],
			allowPrivateNetwork: false,
			fetch: vi.fn(async () => {
				throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
			}),
		});
		expect(neverSent(await reset("https://auth.example/token", GET).catch((e) => e))).toBe(false);
		expect(neverSent(new UrlSourceError("FETCH_FAILED", "made elsewhere"))).toBe(false);
	});

	it("extension fetch refuses 169.254.169.254 and localhost literally", async () => {
		const fetchSpy = vi.fn();
		const resolver = vi.fn(async () => ["93.184.215.14"]);
		const f = extensionFetch({ resolver, allowPrivateNetwork: false, fetch: fetchSpy });
		for (const url of [
			"http://169.254.169.254/latest/meta-data/",
			"http://localhost:9000/bucket",
			"https://metadata.google.internal/x",
			"ftp://files.example/x",
			"https://user:pw@api.example/graphql",
			`https://api.example/${"a".repeat(URL_MAX_LENGTH)}`,
		]) {
			const error = await failure(f(url, GET));
			expect(error.code, url).toBe("URL_BLOCKED");
		}
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(resolver).not.toHaveBeenCalled();
	});

	it("extension fetch allows a private address when allowPrivateNetwork is true", async () => {
		const fetchSpy = vi.fn(async () => new Response("ok"));
		const f = extensionFetch({
			resolver: async () => ["10.0.0.5"],
			allowPrivateNetwork: true,
			fetch: fetchSpy,
		});
		const res = await f("http://localhost:9000/bucket?list-type=2", GET);
		expect(await res.text()).toBe("ok");
		expect(fetchSpy).toHaveBeenCalledTimes(1);
	});

	it("extension fetch never follows a redirect and returns the 302", async () => {
		const { net, sent } = postNet(
			() => new Response(null, { status: 302, headers: { location: "http://10.0.0.5/" } }),
		);
		const res = await extensionFetch(net)("https://api.example/graphql", GET);
		expect(res.status).toBe(302);
		expect(res.headers.get("location")).toBe("http://10.0.0.5/");
		expect(sent).toHaveLength(1);
		expect(sent[0]?.init.redirect).toBe("manual");
	});

	it("posts the method, headers, body and signal as given, with redirect manual", async () => {
		const { net, sent } = postNet(() => Response.json({ data: {} }));
		const signal = new AbortController().signal;
		const body = new TextEncoder().encode('{"query":"{ a }"}');
		const headers = { "content-type": "application/json", authorization: "Bearer t" };
		// A caller can't ask for a redirect: whatever arrives, manual is sent.
		const init = { method: "POST", headers, body, signal, redirect: "follow" } as never;
		await extensionFetch(net)("https://api.example/graphql", init);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.url).toBe("https://api.example/graphql");
		expect(sent[0]?.init).toMatchObject({ method: "POST", headers, body, redirect: "manual" });
		expect(sent[0]?.init.signal).toBe(signal);
		// A GET sends no body.
		await extensionFetch(net)("https://api.example/x", GET);
		expect(sent[1]?.init).not.toHaveProperty("body");
		expect(sent[1]?.init).not.toHaveProperty("signal");
	});

	it("returns the response unbuffered, its stream unread", async () => {
		let pulled = 0;
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled++;
				controller.enqueue(new Uint8Array(1_000));
				if (pulled >= 3) controller.close();
			},
		});
		const answer = new Response(stream, { headers: { "content-length": "3000" } });
		const { net } = postNet(() => answer);
		const res = await extensionFetch(net)("https://s3.example/bucket/big.csv", GET);
		expect(res).toBe(answer);
		expect(res.bodyUsed).toBe(false);
		expect(res.headers.get("content-length")).toBe("3000");
	});

	it("refuses an opaque redirect and a status 0 reply with URL_BLOCKED", async () => {
		const opaque = {
			type: "opaqueredirect",
			status: 0,
			statusText: "",
			headers: new Headers(),
			body: null,
		} as unknown as Response;
		for (const answer of [() => opaque, () => Response.error()]) {
			const { net } = postNet(answer);
			const error = await failure(extensionFetch(net)("https://api.example/x", GET));
			expect(error.code).toBe("URL_BLOCKED");
		}
	});

	it("refuses a method other than GET and POST, and a GET with a body, before anything is sent", async () => {
		const { net, sent } = postNet(() => new Response("ok"));
		const f = extensionFetch(net);
		await expect(
			f("https://api.example/x", { method: "PUT", headers: {} } as never),
		).rejects.toThrow("fluximporter: the extension fetch sends only GET or POST");
		await expect(f("https://api.example/x", { ...GET, body: "x" })).rejects.toThrow(
			"fluximporter: the extension fetch sends a body only with POST",
		);
		expect(sent).toEqual([]);
	});

	it("is FETCH_FAILED for a name that doesn't resolve, and re-throws the runtime's errors as raised", async () => {
		const { net, sent } = postNet(
			() => new Response("ok"),
			async () => {
				throw new Error("ENOTFOUND");
			},
		);
		const error = await failure(extensionFetch(net)("https://nowhere.example/x", GET));
		expect(error.code).toBe("FETCH_FAILED");
		expect(sent).toEqual([]);
		const raised = new DOMException("stopped", "TimeoutError");
		const stopped = postNet(() => Promise.reject(raised));
		await expect(extensionFetch(stopped.net)("https://api.example/x", GET)).rejects.toBe(raised);
	});

	it("rejects with the signal's reason when it aborts during DNS", async () => {
		const reason = new DOMException("stopped", "AbortError");
		const { net, sent } = postNet(
			() => new Response("{}"),
			() => new Promise(() => {}),
		);
		const init = { ...GET, signal: AbortSignal.abort(reason) };
		await expect(extensionFetch(net)("https://api.example/x", init)).rejects.toBe(reason);
		expect(sent).toEqual([]);
	});

	it("createExtensionFetch builds the guard for an extension's routes, private networks off outside development", async () => {
		const f = createExtensionFetch();
		const error = await failure(f("http://127.0.0.1:9000/", GET));
		expect(error.code).toBe("URL_BLOCKED");
	});
});

describe("resolvers", () => {
	it("dohResolver asks for A and AAAA records and keeps only addresses of that type", async () => {
		const asked: string[] = [];
		const resolve = dohResolver(async (input, init) => {
			asked.push(`${String(input)} ${new Headers(init?.headers).get("accept")}`);
			const type = new URL(String(input)).searchParams.get("type");
			return Response.json({
				Status: 0,
				Answer:
					type === "A"
						? [
								{ name: "feeds.example.com", type: 5, data: "cdn.example.net." },
								{ name: "cdn.example.net", type: 1, data: "93.184.215.14" },
							]
						: [
								{
									name: "cdn.example.net",
									type: 28,
									data: "2606:2800:21f:cb07:6820:80da:af6b:8b2c",
								},
							],
			});
		});
		expect(await resolve("feeds.example.com")).toEqual([
			"93.184.215.14",
			"2606:2800:21f:cb07:6820:80da:af6b:8b2c",
		]);
		expect(asked).toEqual([
			"https://cloudflare-dns.com/dns-query?name=feeds.example.com&type=A application/dns-json",
			"https://cloudflare-dns.com/dns-query?name=feeds.example.com&type=AAAA application/dns-json",
		]);
	});

	it("dohResolver gives no addresses for NXDOMAIN and rejects other failures", async () => {
		expect(await dohResolver(async () => Response.json({ Status: 3 }))("nx.example")).toEqual([]);
		await expect(
			dohResolver(async () => Response.json({ Status: 2 }))("x.example"),
		).rejects.toThrow("DNS over HTTPS failed with status 2");
		await expect(
			dohResolver(async () => new Response("no", { status: 503 }))("x.example"),
		).rejects.toThrow("DNS over HTTPS answered 503");
	});

	it("nodeResolver returns every address from the system resolver", async () => {
		const addresses = await nodeResolver("localhost");
		expect(addresses.length).toBeGreaterThan(0);
		expect(addresses.every((a) => isPublicAddress(a) === false)).toBe(true);
	});
});

/** A host's DNS records as `cloudflare-dns.com` would answer them (DoH JSON). */
interface Zone {
	a?: string[];
	aaaa?: string[];
	/** Seconds; left out, the records carry no TTL. */
	ttl?: number;
	/** The SOA TTL of a type with no records (a NODATA answer's Authority section). */
	soaTtl?: number;
}

/**
 * One fetch, as a Worker's: DoH queries answered from `zones`, every other URL from `routes`.
 * Counts every subrequest, so a test sees what the Workers Free plan's 50 would be spent on.
 */
function workerNet(zones: Record<string, Zone>, routes: Record<string, () => Response> = {}) {
	const queries: string[] = [];
	const sent: string[] = [];
	const fetchFn: typeof globalThis.fetch = async (input) => {
		const url = new URL(String(input));
		if (url.origin + url.pathname === "https://cloudflare-dns.com/dns-query") {
			const name = url.searchParams.get("name") ?? "";
			const type = url.searchParams.get("type") === "A" ? "A" : "AAAA";
			queries.push(`${name} ${type}`);
			const zone = zones[name];
			if (!zone) return Response.json({ Status: 3 });
			const data = (type === "A" ? zone.a : zone.aaaa) ?? [];
			const ttl = zone.ttl === undefined ? {} : { TTL: zone.ttl };
			const Answer = data.map((d) => ({ name, type: type === "A" ? 1 : 28, ...ttl, data: d }));
			const Authority =
				data.length === 0 && zone.soaTtl !== undefined
					? [{ name, type: 6, TTL: zone.soaTtl, data: "ns.example. admin.example. 1 2 3 4 5" }]
					: [];
			return Response.json({ Status: 0, Answer, Authority });
		}
		sent.push(url.href);
		const answer = routes[url.href];
		if (!answer) throw new TypeError("fetch failed", { cause: new Error("ECONNREFUSED") });
		return answer();
	};
	let clock = 1_000_000;
	const time = {
		now: () => clock,
		advance: (ms: number) => {
			clock += ms;
		},
	};
	const net: NetOptions = {
		resolver: dohResolver(fetchFn, time.now),
		allowPrivateNetwork: false,
		fetch: fetchFn,
	};
	const subrequests = () => queries.length + sent.length;
	return { net, queries, sent, subrequests, time };
}

const V4 = "93.184.215.14";
const V6 = "2606:2800:21f:cb07:6820:80da:af6b:8b2c";
const PUBLIC_ZONE: Zone = { a: [V4], aaaa: [V6], ttl: 300 };

describe("dohResolver's cache (one resolver per route call or cron task)", () => {
	const GET = { method: "GET" as const, headers: {} };

	it("resolves one host once across N requests: N + 2 subrequests, not 3N", async () => {
		const routes: Record<string, () => Response> = {};
		for (let page = 1; page <= 30; page++) {
			routes[`https://cms.example/api/posts?page=${page}`] = () => Response.json({ page });
		}
		const { net, queries, sent, subrequests } = workerNet({ "cms.example": PUBLIC_ZONE }, routes);
		const f = extensionFetch(net);
		for (let page = 1; page <= 30; page++) {
			const res = await f(`https://cms.example/api/posts?page=${page}`, GET);
			expect(await res.json()).toEqual({ page });
		}
		expect(queries).toEqual(["cms.example A", "cms.example AAAA"]);
		expect(sent).toHaveLength(30);
		// Without the cache this was 90, and the Free plan's 50 ran out at the 17th request.
		expect(subrequests()).toBe(32);
	});

	it("shares one pair of queries between concurrent lookups of a host", async () => {
		const { net, queries } = workerNet({ "cms.example": PUBLIC_ZONE });
		const answers = await Promise.all([1, 2, 3, 4].map(() => net.resolver("cms.example")));
		for (const a of answers) expect(a).toEqual([V4, V6]);
		expect(queries).toEqual(["cms.example A", "cms.example AAAA"]);
	});

	it("a redirect to another host resolves that host, and a cached host is not asked again", async () => {
		const { net, queries, sent } = workerNet(
			{ "a.example": PUBLIC_ZONE, "b.example": PUBLIC_ZONE },
			{
				"https://a.example/feed.csv": redirect("https://b.example/feed.csv"),
				"https://b.example/feed.csv": ok(),
			},
		);
		for (let i = 0; i < 2; i++) {
			const res = await guardedFetch("https://a.example/feed.csv", request(), net);
			expect(await res.text()).toBe("a,b\n1,2\n");
		}
		expect(queries).toEqual(["a.example A", "a.example AAAA", "b.example A", "b.example AAAA"]);
		expect(sent).toHaveLength(4);
	});

	it("a redirect to a host that resolves to a private address is refused", async () => {
		const { net, queries, sent } = workerNet(
			{ "a.example": PUBLIC_ZONE, "inside.example": { a: ["10.0.0.5"], ttl: 300, soaTtl: 300 } },
			{ "https://a.example/feed.csv": redirect("https://inside.example/feed.csv") },
		);
		const error = await failure(guardedFetch("https://a.example/feed.csv", request(), net));
		expect(error.code).toBe("URL_BLOCKED");
		expect(queries).toContain("inside.example A");
		expect(sent).toEqual(["https://a.example/feed.csv"]);
	});

	it("still refuses a private address when it is served from the cache", async () => {
		const zone: Zone = { a: ["93.184.215.14"], aaaa: ["fd00::1"], ttl: 300 };
		const { net, queries, sent } = workerNet({ "mixed.example": zone });
		const f = extensionFetch(net);
		for (let i = 0; i < 3; i++) {
			const error = await failure(f("https://mixed.example/graphql", GET));
			expect(error.code).toBe("URL_BLOCKED");
			expect(error.message).toBe("mixed.example resolves to an address that is not public");
		}
		// Asked once, refused three times: the check runs on the cached addresses.
		expect(queries).toEqual(["mixed.example A", "mixed.example AAAA"]);
		expect(sent).toEqual([]);
	});

	it("re-resolves when the TTL runs out, counted from when the host was asked for", async () => {
		const { net, queries, time } = workerNet({ "cms.example": { ...PUBLIC_ZONE, ttl: 30 } });
		await net.resolver("cms.example");
		time.advance(29_999);
		await net.resolver("cms.example");
		expect(queries).toHaveLength(2);
		time.advance(1);
		await net.resolver("cms.example");
		expect(queries).toHaveLength(4);
		time.advance(29_999);
		await net.resolver("cms.example");
		expect(queries).toHaveLength(4);
	});

	it("keeps an answer for the lowest TTL of its records, the SOA of an empty type included", async () => {
		const { net, queries, time } = workerNet({
			"v4.example": { a: ["93.184.215.14"], ttl: 300, soaTtl: 60 },
		});
		await net.resolver("v4.example");
		time.advance(59_999);
		await net.resolver("v4.example");
		expect(queries).toHaveLength(2);
		time.advance(1);
		await net.resolver("v4.example");
		expect(queries).toHaveLength(4);
	});

	it("doesn't keep a TTL of 0, records without a TTL, or an empty type without an SOA", async () => {
		const { net, queries } = workerNet({
			"zero.example": { ...PUBLIC_ZONE, ttl: 0 },
			"none.example": { a: [V4], aaaa: [V6] },
			"v4.example": { a: ["93.184.215.14"], ttl: 300 },
		});
		for (const host of ["zero.example", "none.example", "v4.example"]) {
			await net.resolver(host);
			await net.resolver(host);
			expect(
				queries.filter((q) => q.startsWith(`${host} `)),
				host,
			).toHaveLength(4);
		}
	});

	it("doesn't keep a failure or NXDOMAIN", async () => {
		let failing = true;
		const asked: string[] = [];
		const resolve = dohResolver(async (input) => {
			asked.push(String(input));
			if (failing) return new Response("no", { status: 503 });
			const type = new URL(String(input)).searchParams.get("type");
			return Response.json({
				Status: 0,
				Answer: type === "A" ? [{ type: 1, TTL: 300, data: "93.184.215.14" }] : [],
				Authority: type === "A" ? [] : [{ type: 6, TTL: 300, data: "soa" }],
			});
		});
		await expect(resolve("cms.example")).rejects.toThrow("DNS over HTTPS answered 503");
		failing = false;
		expect(await resolve("cms.example")).toEqual(["93.184.215.14"]);
		expect(await resolve("cms.example")).toEqual(["93.184.215.14"]);
		expect(asked).toHaveLength(4);

		const { net, queries } = workerNet({});
		expect(await net.resolver("nx.example")).toEqual([]);
		expect(await net.resolver("nx.example")).toEqual([]);
		expect(queries).toHaveLength(4);
	});

	it("is one cache per resolver, so each route call or cron task asks again", async () => {
		const a = workerNet({ "cms.example": PUBLIC_ZONE });
		await a.net.resolver("cms.example");
		const b = workerNet({ "cms.example": PUBLIC_ZONE });
		await b.net.resolver("cms.example");
		expect(a.queries).toHaveLength(2);
		expect(b.queries).toHaveLength(2);
	});

	it("hands each caller its own copy of the addresses", async () => {
		const { net } = workerNet({ "cms.example": PUBLIC_ZONE });
		const first = await net.resolver("cms.example");
		first.push("10.0.0.5");
		expect(await net.resolver("cms.example")).not.toContain("10.0.0.5");
	});
});

describe("allowPrivateNetwork", () => {
	it("is honoured only in development", () => {
		expect(allowPrivateNetwork(true, true)).toBe(true);
		expect(allowPrivateNetwork(true, false)).toBe(false);
		expect(allowPrivateNetwork(false, true)).toBe(false);
	});

	it("takes only a DEV of true as development, never a string Astro inlined (Task 11 review I1)", () => {
		for (const dev of ["1", "0", "false", "true", "development"]) {
			expect(allowPrivateNetwork(true, dev)).toBe(false);
		}
		expect(allowPrivateNetwork(true, 1)).toBe(false);
		expect(allowPrivateNetwork(true, null)).toBe(false);
	});

	it("isDev takes only true as development (ruling 12-24)", () => {
		expect(isDev(true)).toBe(true);
		for (const dev of [false, "1", "0", "false", "true", "development", 1, null]) {
			expect(isDev(dev)).toBe(false);
		}
	});

	it("says once, in development, why a DEV that isn't a boolean keeps the dev-only paths closed (review M8)", () => {
		const warn = vi.fn();
		expect(isDev("1", "production", warn)).toBe(false);
		expect(isDev(true, "development", warn)).toBe(true);
		expect(isDev(false, "development", warn)).toBe(false);
		expect(warn).not.toHaveBeenCalled();
		expect(isDev("1", "development", warn)).toBe(false);
		expect(isDev("true", "development", warn)).toBe(false);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0]?.[0]).toMatch(/import\.meta\.env\.DEV is "1".*Unset DEV/s);
	});

	it("reads import.meta only in astro/config.ts, so every route asks isDev (review M6)", () => {
		// Comments are dropped first; then any reach for import.meta counts: a property, a bracket,
		// optional chaining, destructuring or an alias, across lines too. Only .url, .dirname and
		// .filename are harmless.
		const src = join(import.meta.dirname, "../../src");
		const reads = readdirSync(src, { recursive: true, encoding: "utf8" })
			.filter((f) => /\.(m?[jt]sx?|astro)$/.test(f))
			.filter((f) => f.split(sep).join("/") !== "astro/config.ts")
			.filter((f) => {
				const code = readFileSync(join(src, f), "utf8")
					.replace(/\/\*[\s\S]*?\*\//g, "")
					.replace(/\/\/[^\n]*/g, "");
				return /\bimport\s*\.\s*meta\b(?!\s*\.\s*(url|dirname|filename)\b)/.test(code);
			});
		expect(reads).toEqual([]);
		// The check itself catches the forms the review listed.
		const caught = (code: string) =>
			/\bimport\s*\.\s*meta\b(?!\s*\.\s*(url|dirname|filename)\b)/.test(code);
		for (const code of [
			"import.meta.env.DEV",
			'import.meta.env["DEV"]',
			"import.meta.env?.DEV",
			"const { DEV } = import.meta.env",
			"const env = import.meta.env",
			"const m = import.meta",
			"import\n\t.meta\n\t.env.PROD",
			"!import.meta.env.PROD",
			"import.meta.env.MODE",
		]) {
			expect(caught(code)).toBe(true);
		}
		expect(caught("new URL('.', import.meta.url)")).toBe(false);
	});

	it("is off when fluxImporterRoutes() did not set it", () => {
		expect(allowPrivateNetwork()).toBe(false);
	});
});

describe("RequestNotSentError (connectors.md §10.5)", () => {
	const GET = { method: "GET" as const, headers: {} };
	const failing = (cause: unknown) =>
		extensionFetch({
			resolver: async () => ["93.184.215.14"],
			allowPrivateNetwork: false,
			fetch: async () => {
				throw new TypeError("fetch failed", { cause });
			},
		});

	it("marks a DNS or connect failure as never sent", async () => {
		for (const code of ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED"]) {
			const error = await failing({ code })("https://api.example/x", GET).catch((e: unknown) => e);
			expect(error, code).toBeInstanceOf(RequestNotSentError);
			expect((error as Error).name).toBe("RequestNotSentError");
		}
		const all = await failing({
			errors: [{ code: "ECONNREFUSED" }, { code: "ECONNREFUSED" }],
		})("https://api.example/x", GET).catch((e: unknown) => e);
		expect(all).toBeInstanceOf(RequestNotSentError);
	});

	it("leaves a failure after sending as it is", async () => {
		for (const cause of [{ code: "ECONNRESET" }, { code: "UND_ERR_SOCKET" }, undefined]) {
			const error = await failing(cause)("https://api.example/x", GET).catch((e: unknown) => e);
			expect(error).not.toBeInstanceOf(RequestNotSentError);
			expect(error).toBeInstanceOf(TypeError);
		}
		const mixed = await failing({
			errors: [{ code: "ECONNREFUSED" }, { code: "ECONNRESET" }],
		})("https://api.example/x", GET).catch((e: unknown) => e);
		expect(mixed).not.toBeInstanceOf(RequestNotSentError);
	});
});
