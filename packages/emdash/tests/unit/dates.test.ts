import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import { dateConverter, localInstant, parseRfc2822 } from "../../src/engine/dates.js";

const ok = (value: string | null) => ({ ok: true, value });
const invalid = expect.objectContaining({ ok: false, code: "invalid_date" });

describe("dateConverter", () => {
	it("reads ISO text in the zone, keeping an explicit offset, into EmDash's canonical form", () => {
		const utc = dateConverter({ tz: "UTC" }, "datetime");
		expect(utc("2025-01-24T12:00")).toEqual(ok("2025-01-24T12:00:00.000Z"));
		expect(utc("2025-01-24")).toEqual(ok("2025-01-24T00:00:00.000Z"));
		const chisinau = dateConverter({ tz: "Europe/Chisinau" }, "datetime");
		expect(chisinau("2026-03-01")).toEqual(ok("2026-02-28T22:00:00.000Z"));
		expect(chisinau("2026-07-01T10:00")).toEqual(ok("2026-07-01T07:00:00.000Z"));
		expect(chisinau("2026-03-01T10:00:00+05:00")).toEqual(ok("2026-03-01T05:00:00.000Z"));
		expect(chisinau("2026-03-01T10:00:00Z")).toEqual(ok("2026-03-01T10:00:00.000Z"));
		expect(chisinau(" ")).toEqual(ok(null));
		expect(chisinau(null)).toEqual(ok(null));
		expect(chisinau("soon")).toEqual({
			ok: false,
			code: "invalid_date",
			message: '"soon" is not a ISO 8601 date',
		});
		expect(chisinau({ at: "x" })).toEqual(expect.objectContaining({ code: "not_scalar" }));
		expect(chisinau(1700000000)).toEqual(invalid);
	});

	it("reads a Luxon format in the zone", () => {
		const de = dateConverter({ format: "dd/MM/yyyy HH:mm", tz: "Europe/Berlin" }, "datetime");
		expect(de("24/01/2025 13:00")).toEqual(ok("2025-01-24T12:00:00.000Z"));
		expect(de("31/02/2025 13:00")).toEqual(invalid);
		const offset = dateConverter({ format: "dd/MM/yyyy HH:mm ZZ", tz: "Europe/Berlin" }, null);
		expect(offset("24/01/2025 13:00 +03:00")).toEqual(ok("2025-01-24T10:00:00.000Z"));
	});

	it("reads Unix seconds and milliseconds from numbers and text, fractions included", () => {
		const unix = dateConverter({ format: "unix", tz: "UTC" }, "datetime");
		expect(unix(1737720000)).toEqual(ok("2025-01-24T12:00:00.000Z"));
		expect(unix("1737720000.25")).toEqual(ok("2025-01-24T12:00:00.250Z"));
		expect(unix(" -86400 ")).toEqual(ok("1969-12-31T00:00:00.000Z"));
		expect(unix("17e8")).toEqual(invalid);
		expect(unix(true)).toEqual(invalid);
		expect(unix(1e15)).toEqual(invalid);
		const ms = dateConverter({ format: "unixMs", tz: "Asia/Tokyo" }, "datetime");
		expect(ms(1737720000123)).toEqual(ok("2025-01-24T12:00:00.123Z"));
		expect(ms("1737720000123.6")).toEqual(ok("2025-01-24T12:00:00.124Z"));
		const day = dateConverter({ format: "unix", tz: "Asia/Tokyo" }, "string");
		expect(day(1737720000 + 15 * 3600)).toEqual(ok("2025-01-25"));
	});

	it("fails a local time in a DST gap and takes the earlier instant in an overlap", () => {
		const ny = dateConverter({ tz: "America/New_York" }, "datetime");
		expect(ny("2026-03-08T02:30")).toEqual({
			ok: false,
			code: "invalid_date",
			message: '"2026-03-08T02:30" does not exist in America/New_York (the clocks skip it)',
		});
		expect(ny("2026-03-08T03:30")).toEqual(ok("2026-03-08T07:30:00.000Z"));
		expect(ny("2026-11-01T01:30")).toEqual(ok("2026-11-01T05:30:00.000Z"));
		expect(ny("2026-11-01T01:30-05:00")).toEqual(ok("2026-11-01T06:30:00.000Z"));
		const md = dateConverter({ format: "yyyy-MM-dd HH:mm", tz: "Europe/Chisinau" }, "datetime");
		// Moldova moves from 03:00 to 04:00 in spring, and from 04:00 back to 03:00 in autumn.
		expect(md("2026-03-29 03:30")).toEqual(invalid);
		expect(md("2026-10-25 03:30")).toEqual(ok("2026-10-25T00:30:00.000Z"));
		expect(md("2026-10-25 04:30")).toEqual(ok("2026-10-25T02:30:00.000Z"));
	});

	it("formats into text fields in the zone, by default as a calendar date", () => {
		const text = dateConverter({ tz: "Europe/Chisinau" }, "text");
		expect(text("2026-03-01T23:30:00Z")).toEqual(ok("2026-03-02"));
		const custom = dateConverter({ tz: "UTC", output: "dd.MM.yyyy HH:mm" }, "string");
		expect(custom("2026-03-01T08:05")).toEqual(ok("01.03.2026 08:05"));
		expect(dateConverter({ tz: "UTC", output: "yyyy" }, "datetime")("2026-03-01")).toEqual(
			ok("2026-03-01T00:00:00.000Z"),
		);
	});

	it("refuses years outside 0000-9999", () => {
		const utc = dateConverter({ tz: "UTC" }, "datetime");
		expect(utc("+010000-01-01")).toEqual(invalid);
		expect(utc("9999-12-31T23:59:59.999")).toEqual(ok("9999-12-31T23:59:59.999Z"));
		expect(dateConverter({ format: "unix", tz: "UTC" }, "datetime")(253402300800)).toEqual(invalid);
	});
});

describe("dateConverter edge cases", () => {
	it("applies an explicit offset or zone in the text once", () => {
		const fixed = dateConverter({ tz: "UTC+2" }, "datetime");
		expect(fixed("2026-01-01T00:00+02:00")).toEqual(ok("2025-12-31T22:00:00.000Z"));
		const named = dateConverter(
			{ format: "yyyy-MM-dd HH:mm z", tz: "America/New_York" },
			"datetime",
		);
		expect(named("2026-11-01 01:30 America/New_York")).toEqual(ok("2026-11-01T05:30:00.000Z"));
	});

	it("takes a date's first instant when midnight falls in a DST gap", () => {
		const cl = dateConverter({ tz: "America/Santiago" }, "datetime");
		expect(cl("2026-09-06")).toEqual(ok("2026-09-06T04:00:00.000Z"));
		expect(cl("2026-09-06T00:30")).toEqual(invalid);
		expect(dateConverter({ tz: "America/Santiago" }, "text")("2026-09-06")).toEqual(
			ok("2026-09-06"),
		);
		const fmt = dateConverter({ format: "dd/MM/yyyy", tz: "America/Havana" }, "datetime");
		expect(fmt("08/03/2026")).toEqual(ok("2026-03-08T05:00:00.000Z"));
	});

	it("tells time tokens from week-year tokens in a format", () => {
		const macro = dateConverter({ format: "D t", tz: "America/Santiago" }, "datetime");
		expect(macro("9/6/2026 12:30 AM")).toEqual(invalid);
		const week = dateConverter({ format: "kkkk-'W'WW-c", tz: "America/Santiago" }, "datetime");
		expect(week("2026-W36-7")).toEqual(ok("2026-09-06T04:00:00.000Z"));
	});

	it("refuses time-only ISO text, bad zones, and bare numbers without a unix format", () => {
		const utc = dateConverter({ tz: "UTC" }, "datetime");
		expect(utc("12:00")).toEqual(invalid);
		expect(utc("12:00:00")).toEqual(invalid);
		expect(utc("12")).toEqual(invalid);
		expect(utc("1200")).toEqual(ok("1200-01-01T00:00:00.000Z"));
		expect(utc(2025)).toEqual(invalid);
		expect(utc(2025n)).toEqual(invalid);
		expect(utc("2025")).toEqual(ok("2025-01-01T00:00:00.000Z"));
		const bad = dateConverter({ tz: "Mars/X" }, "datetime")("2026-01-01");
		expect(bad).toEqual(expect.objectContaining({ ok: false, code: "invalid_date" }));
		expect((bad as { message: string }).message).toContain("Mars/X");
	});
});

describe("localInstant", () => {
	it("finds the earliest instant showing a wall-clock time, or none in a gap", () => {
		const zone = DateTime.utc().setZone("America/New_York").zone;
		expect(localInstant(Date.UTC(2026, 2, 8, 2, 30), zone)).toBeNull();
		expect(localInstant(Date.UTC(2026, 10, 1, 1, 30), zone)).toBe(Date.UTC(2026, 10, 1, 5, 30));
		expect(localInstant(Date.UTC(2026, 0, 1), zone)).toBe(Date.UTC(2026, 0, 1, 5));
	});
});

describe("dateConverter with formats Luxon refuses to parse", () => {
	it.each([
		["kkkk-MM-dd", "2026-10-27"],
		["HH a", "08 AM"],
	])("returns invalid_date for format %s instead of throwing", (format, text) => {
		const result = dateConverter({ format, tz: "UTC" }, "datetime")(text);
		expect(result).toMatchObject({ ok: false, code: "invalid_date" });
		expect(!result.ok && result.message).toContain(`"${format}" is not a usable date format: `);
	});
});

describe("dateConverter with format rfc2822 (section 12.1)", () => {
	const read = dateConverter({ format: "rfc2822", tz: "UTC" }, "datetime");
	const at = (text: unknown) => {
		const r = read(text);
		return r.ok ? r.value : r.code;
	};

	it("reads GMT, US zones, a one-digit day and no weekday", () => {
		expect(read("Tue, 10 Jun 2003 04:00:00 GMT")).toEqual({
			ok: true,
			value: "2003-06-10T04:00:00.000Z",
		});
		expect(read("10 Jun 2003 04:00 EST")).toEqual({ ok: true, value: "2003-06-10T09:00:00.000Z" });
		expect(read("Mon, 1 jun 03 04:00:00 +0200 (CEST)")).toEqual({
			ok: true,
			value: "2003-06-01T02:00:00.000Z",
		});
	});

	it("reads every zone form, in any case", () => {
		const base = "10 Jun 2003 12:00:00";
		const cases: [string, string][] = [
			["UT", "12:00"],
			["gmt", "12:00"],
			["Z", "12:00"],
			["-0000", "12:00"],
			["+0000", "12:00"],
			["EDT", "16:00"],
			["est", "17:00"],
			["CDT", "17:00"],
			["CST", "18:00"],
			["MDT", "18:00"],
			["MST", "19:00"],
			["PDT", "19:00"],
			["PST", "20:00"],
			["+0530", "06:30"],
			["-0930", "21:30"],
		];
		for (const [zone, utc] of cases) {
			expect(at(`${base} ${zone}`), zone).toBe(`2003-06-10T${utc}:00.000Z`);
		}
	});

	it("ignores a weekday that doesn't match, and takes a missing space after the comma", () => {
		expect(at("Fri, 10 Jun 2003 04:00:00 GMT")).toBe("2003-06-10T04:00:00.000Z");
		expect(at("mon,20 NOV 2026 09:30:00 gmt")).toBe("2026-11-20T09:30:00.000Z");
		expect(at("Someday, 10 Jun 2003 04:00 GMT")).toBe("invalid_date");
		expect(at("Tue 10 Jun 2003 04:00 GMT")).toBe("invalid_date");
	});

	it("reads two-digit years 49 as 2049 and 50 as 1950", () => {
		expect(at("1 Jan 49 00:00 GMT")).toBe("2049-01-01T00:00:00.000Z");
		expect(at("1 Jan 50 00:00 GMT")).toBe("1950-01-01T00:00:00.000Z");
		expect(at("1 Jan 00 00:00 GMT")).toBe("2000-01-01T00:00:00.000Z");
		expect(at("1 Jan 99 00:00 GMT")).toBe("1999-01-01T00:00:00.000Z");
		expect(at("1 Jan 0099 00:00 GMT")).toBe("0099-01-01T00:00:00.000Z");
		expect(at("1 Jan 099 00:00 GMT")).toBe("invalid_date");
	});

	it("drops comments, nested ones too, and collapses whitespace", () => {
		expect(at("10 Jun 2003 04:00 (a (b) c) GMT")).toBe("2003-06-10T04:00:00.000Z");
		expect(at("  Tue,\t10\r\n Jun   2003  04:00:00   GMT  ")).toBe("2003-06-10T04:00:00.000Z");
		expect(at("10 Jun 2003 04:00 GMT (end)")).toBe("2003-06-10T04:00:00.000Z");
		expect(at("10 Jun 2003 04:00 (open GMT")).toBe("invalid_date");
		expect(at("10 Jun 2003 04:00 (a (b) GMT")).toBe("invalid_date");
		expect(at("10 Jun 2003 04:00 GMT)")).toBe("invalid_date");
		expect(at(")10 Jun 2003 04:00 GMT")).toBe("invalid_date");
	});

	it("needs a space before a zone", () => {
		expect(at("10 Jun 2003 04:00:00+0200")).toBe("invalid_date");
		expect(at("10 Jun 2003 04:00:00GMT")).toBe("invalid_date");
		expect(at("10 Jun 2003 04:00:00 +0200")).toBe("2003-06-10T02:00:00.000Z");
	});

	it("reads a text without a zone in tz", () => {
		const bucharest = dateConverter({ format: "rfc2822", tz: "Europe/Bucharest" }, "datetime");
		expect(bucharest("10 Jun 2003 04:00:00")).toEqual({
			ok: true,
			value: "2003-06-10T01:00:00.000Z",
		});
		expect(bucharest("10 Jun 2003 04:00:00 GMT")).toEqual({
			ok: true,
			value: "2003-06-10T04:00:00.000Z",
		});
		// 2024-03-31 03:30 doesn't exist in Bucharest (clocks skip 03:00-04:00).
		const gap = bucharest("31 Mar 2024 03:30");
		expect(gap.ok).toBe(false);
	});

	it("refuses 31 Feb, 24:00, ISO text, numbers and other text with invalid_date", () => {
		for (const text of [
			"31 Feb 2003 04:00 GMT",
			"29 Feb 2003 04:00 GMT",
			"10 Jun 2003 24:00 GMT",
			"10 Jun 2003 23:60 GMT",
			"10 Jun 2003 23:59:60 GMT",
			"2003-06-10T04:00:00Z",
			"10 Jun 2003",
			"10 Jun 2003 4:00 GMT",
			"10 Foo 2003 04:00 GMT",
			"0 Jun 2003 04:00 GMT",
			"10 Jun 2003 04:00 XYZ",
			"10 Jun 2003 04:00 +02",
			"10 Jun 2003 04:00 +2400",
			"10 Jun 2003 04:00 +0260",
			"not a date",
			1054000000,
			true,
		]) {
			expect(at(text), String(text)).toBe("invalid_date");
		}
		expect(at("29 Feb 2004 04:00 GMT")).toBe("2004-02-29T04:00:00.000Z");
	});

	it("pins the open readings (review I1)", () => {
		expect(at("10 Jun 2003 04:00 +2359")).toBe("2003-06-09T04:01:00.000Z");
		expect(at("29 Feb 00 04:00 GMT")).toBe("2000-02-29T04:00:00.000Z");
		expect(at("10 Jun 2003 04:00 (GMT)")).toBe("2003-06-10T04:00:00.000Z");
		for (const text of [
			"10 Jun 2003 04:00 +2400",
			"10 Jun 2003 04:00 +0060",
			"10 Jun 2003 04:00 -0160",
			"10 Jun 2003 9:30 GMT",
			"10 Jun 2003 09:5 GMT",
			"10 Jun 2003 04:00:60 GMT",
			"10 Jun 003 04:00 GMT",
			"10 Jun 20003 04:00 GMT",
			"Tue 10 Jun 2003 04:00 GMT",
			"Tue , 10 Jun 2003 04:00 GMT",
			"Foo, 10 Jun 2003 04:00 GMT",
			"10 Sept 2003 04:00 GMT",
			"10 Jun 2003 04:00 A",
			"10 Jun 2003 04:00 J",
			"0 Jun 2003 04:00 GMT",
			"32 Jun 2003 04:00 GMT",
			"29 Feb 2003 04:00 GMT",
			"29 Feb 1900 04:00 GMT",
			"29 Feb 99 04:00 GMT",
			"1 Jan 0000 00:00 +0100",
			"\u00a0Tue, 10 Jun 2003 04:00:00 GMT",
			"Tue, 10 Jun 2003 04:00:00 GMT\f",
		]) {
			expect(at(text), text).toBe("invalid_date");
		}
	});

	it("reads empty and missing as empty, and objects as not_scalar", () => {
		expect(read(null)).toEqual({ ok: true, value: null });
		expect(read("  ")).toEqual({ ok: true, value: null });
		expect(at({ a: 1 })).toBe("not_scalar");
	});

	it("formats into text fields in tz and fails past year 9999", () => {
		const text = dateConverter(
			{ format: "rfc2822", tz: "Europe/Bucharest", output: "dd.MM.yyyy HH:mm" },
			"text",
		);
		expect(text("10 Jun 2003 22:30 GMT")).toEqual({ ok: true, value: "11.06.2003 01:30" });
		expect(at("31 Dec 9999 23:00 -0100")).toBe("invalid_date");
	});
});

describe("parseRfc2822", () => {
	it("gives the fields and the offset, null when no zone was written", () => {
		expect(parseRfc2822("Mon, 1 jun 03 04:05:06 +0230 (CEST)")).toEqual({
			fields: { year: 2003, month: 6, day: 1, hour: 4, minute: 5, second: 6 },
			offsetMinutes: 150,
		});
		expect(parseRfc2822("10 Jun 2003 04:00 pst")?.offsetMinutes).toBe(-480);
		expect(parseRfc2822("10 Jun 2003 04:00")).toEqual({
			fields: { year: 2003, month: 6, day: 10, hour: 4, minute: 0, second: 0 },
			offsetMinutes: null,
		});
		expect(parseRfc2822("31 Feb 2003 04:00")).toBeNull();
	});
});
