-- Seed for the shared SQL fixtures (README.md) on PostgreSQL 16. Run once, as the superuser
-- postgres, in an empty database flux: the Docker image runs it from /docker-entrypoint-initdb.d/
-- in POSTGRES_DB. Made-up credentials only.
--
-- Database flux, with:
--   type_cases  one column per type of connectors.md §3.2 (PostgreSQL table), rows 1 to 4, row 2
--               all NULL, every value one the connector can read or a type it refuses;
--   bad_values  one row of values the connector refuses: NaN, infinities, dates outside 1 to 9999;
--   strings     Unicode text and control characters for the JSON Lines escaping cases;
--   numbers     doubles that JavaScript writes in its own form;
--   products    empty, for the watermark scenarios (watermark.json), which fill it;
--   writes      written only by flux_write(), to show a write failing in the read-only transaction.
--
-- Database flux_ascii (encoding SQL_ASCII, which stores bytes unchecked), with:
--   strings     row 1 valid UTF-8, row 2 bytes that aren't UTF-8 (C3 28), row 3 a real U+FFFD.
--
-- Login flux_reader can SELECT in both, and call flux_write() (functions are executable by anyone).
-- Nothing else.

SET client_encoding = 'UTF8';
SET TimeZone = 'UTC';

-- citext: a type in category S (string) that isn't one of the named types. It ships with the
-- postgres image's contrib modules.
CREATE EXTENSION citext;

CREATE TYPE flux_size AS ENUM ('small', 'large');
CREATE DOMAIN flux_label AS text;
CREATE DOMAIN flux_price AS numeric(10, 2);

CREATE TABLE type_cases (
	id int PRIMARY KEY,
	c_bool bool,
	c_int2 int2,
	c_int4 int4,
	c_int8 int8,
	c_oid oid,
	c_float4 float4,
	c_float8 float8,
	c_numeric numeric(10, 2),
	c_numeric_any numeric,
	c_money money,
	c_text text,
	c_varchar varchar(100),
	c_bpchar char(4),
	c_name name,
	c_char "char",
	c_xml xml,
	c_inet inet,
	c_cidr cidr,
	c_macaddr macaddr,
	c_macaddr8 macaddr8,
	c_uuid uuid,
	c_enum flux_size,
	c_citext citext,
	c_label flux_label,
	c_price flux_price,
	c_json json,
	c_jsonb jsonb,
	c_date date,
	c_time time(6),
	c_timetz timetz(6),
	c_timestamp timestamp(6),
	c_timestamptz timestamptz(6),
	c_interval interval,
	c_bytea bytea,
	c_array int4[],
	c_bit bit(3),
	c_varbit varbit(8),
	c_point point,
	c_int4range int4range,
	c_tsvector tsvector
);

-- Row 1: usual values and the low ends. Row 2: every column NULL. Rows 3 and 4: the other ends,
-- times at 24:00 and with offsets, fractions finer than a millisecond, an empty bytea.
INSERT INTO type_cases VALUES
(1, true, -32768, -2147483648, 9007199254740991, 4294967295, 1.5, 0.1, 9.5,
	12345678901234567890.123456789, 1234.5, E'Line one\nline two', 'Desk lamp', 'ab', 'flux', 'x',
	'<a>1</a>', '192.168.0.1', '10.0.0.0/8', '08:00:2b:01:02:03', '08:00:2b:01:02:03:04:05',
	'A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11', 'small', 'Hello', 'label', 9.5,
	'{"b": 1,  "b": 2}', '{"b": 12345678901234567890, "a": "x\ny"}',
	'2026-03-01', '09:30:00', '09:30:00+01', '2026-03-01 09:30:00', '2026-03-01 09:30:00+01',
	'1 day 2 hours', '\x00ff', '{1,2}', B'101', B'1', '(1,2)', '[1,10)', 'a fat cat'),
(2, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
	NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
	NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
(3, false, 32767, 2147483647, -9007199254740991, 0, -0.25, 1e300, -0.01,
	-0.5, 0, '', 'a/b é', '', '', 'y',
	'', '::1', '2001:db8::/32', 'ff:ff:ff:ff:ff:ff', 'ff:ff:ff:ff:ff:ff:ff:ff',
	'00000000-0000-0000-0000-000000000000', 'large', '', '', -0.01,
	E'[\n  1,\n  "x  y"\n]', '[]',
	'0001-01-01', '24:00:00', '09:30:00.5-05:30', '0001-01-01 00:00:00', '9999-12-31 23:59:59.999999+00',
	'-1 mons', '\x', '{}', B'000', B'', '(0,0)', 'empty', ''),
(4, NULL, 0, 0, 9007199254740992, 1, 0, -1.7976931348623157e308, 12345678.99,
	100, NULL, E'tab\there', '😀', 'abcd', NULL, NULL,
	NULL, NULL, NULL, NULL, NULL,
	NULL, NULL, NULL, NULL, NULL,
	'"text"', '{"n": [1, 2.50, 1e2], "s": "x  y"}',
	'9999-12-31', '09:30:00.123456', '23:59:59.999999+14', '2026-03-01 09:30:00.123456',
	'2026-03-01 08:30:00.999999+00', 'P1Y2M3DT4H5M6.789S', '\xdeadbeef', NULL, NULL, NULL, NULL,
	NULL, NULL);

-- Each column holds a value the connector refuses (connectors.md §3.2).
CREATE TABLE bad_values (
	c_float8_nan float8,
	c_float8_infinity float8,
	c_float4_minus_infinity float4,
	c_numeric_nan numeric,
	c_numeric_infinity numeric,
	c_date_infinity date,
	c_date_bc date,
	c_date_after_9999 date,
	c_timestamp_minus_infinity timestamp,
	c_timestamp_after_9999 timestamp,
	c_timestamptz_infinity timestamptz
);
INSERT INTO bad_values VALUES
('NaN', 'Infinity', '-Infinity', 'NaN', 'Infinity', 'infinity', '0044-03-15 BC', '10000-01-01',
	'-infinity', '10000-01-01 00:00:00', 'infinity');

-- One line with the characters JSON Lines escaping cares about: '/', 'é', U+2028, an emoji, quotes,
-- a backslash and U+0001.
CREATE TABLE strings (
	id int PRIMARY KEY,
	s varchar(100)
);
INSERT INTO strings VALUES
(1, E'a/b é \u2028 \U0001F600 "q" \\ \u0001'),
(2, E'\b\f\r\u001f\u007f');

-- Numbers that JavaScript writes in its own form (1e+21, 1e-7), the smallest double, and one past
-- 2^53 that JavaScript writes in full.
CREATE TABLE numbers (
	id int PRIMARY KEY,
	d float8
);
INSERT INTO numbers VALUES (1, 1e21), (2, 1e-7), (3, 5e-324), (4, 123456789012345680000);

-- watermark.json fills it; each scenario reads only its own rows.
CREATE TABLE products (
	scenario varchar(32) NOT NULL,
	sku varchar(32) NOT NULL,
	name varchar(100) NOT NULL,
	updated_at timestamp(6) NULL,
	version int NULL,
	PRIMARY KEY (scenario, sku)
);

CREATE TABLE writes (
	id serial PRIMARY KEY
);

-- A write the reader may call, which the read-only transaction refuses.
CREATE FUNCTION flux_write() RETURNS int LANGUAGE sql SECURITY DEFINER
	AS 'INSERT INTO writes DEFAULT VALUES RETURNING 1';

CREATE ROLE flux_reader LOGIN PASSWORD 'flux-reader-pass';
GRANT CONNECT ON DATABASE flux TO flux_reader;
GRANT USAGE ON SCHEMA public TO flux_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO flux_reader;

-- A SQL_ASCII database stores bytes unchecked; under client_encoding = UTF8 the server refuses the
-- invalid ones as they go out (SQLSTATE 22021), so no driver receives them (connectors.md §3.2,
-- "Text that isn't UTF-8"). It needs template0 and the C locale. The bytes are written as escapes,
-- so this file stays UTF-8.
CREATE DATABASE flux_ascii ENCODING 'SQL_ASCII' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
GRANT CONNECT ON DATABASE flux_ascii TO flux_reader;
\connect flux_ascii
SET client_encoding = 'SQL_ASCII';
CREATE TABLE strings (
	id int PRIMARY KEY,
	s text
);
INSERT INTO strings VALUES
(1, E'\x74\xc3\xaa\x74\x65'),
(2, E'\xc3\x28'),
(3, E'\xef\xbf\xbd');
GRANT SELECT ON strings TO flux_reader;
