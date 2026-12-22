-- Seed for the shared SQL fixtures (README.md) on MySQL 8.4 and MariaDB 11.4. Run once, as root,
-- on an empty server: the Docker images run it from /docker-entrypoint-initdb.d/. Made-up
-- credentials only.
--
-- Database flux, with:
--   type_cases  one column per type of connectors.md §3.2 (MySQL table), rows 1 to 4, row 2 all NULL;
--   strings     Unicode text and control characters for the JSON Lines escaping cases;
--   numbers     doubles that JavaScript writes in its own form;
--   products    empty, for the watermark scenarios (watermark.json), which fill it;
--   writes      written only by flux_write, to show a write failing in the read-only transaction.
-- Login flux_reader can SELECT, and EXECUTE the two fixture procedures. Nothing else.

SET NAMES utf8mb4;
SET SESSION time_zone = '+00:00';
-- Zero dates are MySQL's "no date" and must be storable here (connectors.md §3.2).
SET SESSION sql_mode = '';

CREATE DATABASE flux CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
USE flux;

CREATE TABLE type_cases (
	id INT PRIMARY KEY,
	c_tinyint TINYINT,
	c_tinyint_u TINYINT UNSIGNED,
	c_smallint SMALLINT,
	c_smallint_u SMALLINT UNSIGNED,
	c_mediumint MEDIUMINT,
	c_mediumint_u MEDIUMINT UNSIGNED,
	c_int INT,
	c_int_u INT UNSIGNED,
	c_bigint BIGINT,
	c_bigint_u BIGINT UNSIGNED,
	c_year YEAR,
	c_bit1 BIT(1),
	c_bit8 BIT(8),
	c_bit64 BIT(64),
	c_float FLOAT,
	c_double DOUBLE,
	c_decimal DECIMAL(10, 2),
	c_char CHAR(4),
	c_varchar VARCHAR(100),
	c_text TEXT,
	c_enum ENUM('small', 'large'),
	c_set SET('a', 'b', 'c'),
	c_json JSON,
	c_date DATE,
	c_datetime DATETIME(6),
	c_timestamp TIMESTAMP(6) NULL,
	c_time TIME(6),
	c_binary BINARY(2),
	c_varbinary VARBINARY(16),
	c_blob BLOB,
	c_geometry GEOMETRY
);

-- Row 1: usual values and the low ends. Row 2: every column NULL. Rows 3 and 4: the other ends,
-- zero dates, times outside one day, fractions finer than a millisecond.
-- c_json holds MySQL's own form of each value (keys sorted, one space after ':' and ','), which
-- MariaDB, storing JSON as text, keeps as written: both servers return the same text.
INSERT INTO type_cases VALUES
(1, -128, 255, -32768, 65535, -8388608, 16777215, -2147483648, 4294967295,
	9007199254740991, 9007199254740991, 2026, b'1', b'00000101', 0xFFFFFFFFFFFFFFFF,
	1.5, 0.1, 9.50, 'ab', 'Desk lamp', 'Line one\nline two', 'small', 'a,b',
	'{"a": "x\\ny", "b": 12345678901234567890}',
	'2026-03-01', '2026-03-01 09:30:00', '2026-03-01 08:30:00', '09:30:00',
	0x00FF, 0x00FF10, 'hello', ST_GeomFromText('POINT(1 2)')),
(2, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
	NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
	NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
(3, 127, 0, 32767, 0, 8388607, 0, 2147483647, 0,
	-9007199254740991, 9007199254740992, 1901, b'0', b'00000000', 0x0000000000000000,
	-0.25, 1e300, -0.01, '', 'a/b é', '', 'large', '',
	'[1, 2.5, "x  y", null, true, {"k": []}]',
	'0000-00-00', '0000-00-00 00:00:00', '0000-00-00 00:00:00', '-12:00:00',
	0x4100, '', '', NULL),
(4, 0, 1, 0, 1, 0, 1, 0, 1,
	9007199254740992, 18446744073709551615, 2155, b'1', b'11111111', 0x001FFFFFFFFFFFFF,
	0, -1.7976931348623157e308, 12345678.99, 'abcd', '😀', 'tab\there', NULL, 'a,b,c',
	'"tête 😀"',
	'2026-00-00', '2026-03-01 09:30:00.123456', '2026-03-01 08:30:00.999999', '100:00:00.5',
	0xFFFF, 0x00, 0xDEADBEEF, NULL);

-- One line with the characters JSON Lines escaping cares about: '/', 'é', U+2028, an emoji, quotes,
-- a backslash and U+0001.
CREATE TABLE strings (
	id INT PRIMARY KEY,
	s VARCHAR(100)
);
INSERT INTO strings VALUES
(1, CONCAT('a/b é ', _utf8mb4 X'E280A8', ' 😀 "q" \\ ', _utf8mb4 X'01')),
(2, CHAR(8, 12, 13, 31, 127 USING utf8mb4));

-- Numbers that JavaScript writes in its own form (1e+21, 1e-7), the smallest double, and one past
-- 2^53 that JavaScript writes in full.
CREATE TABLE numbers (
	id INT PRIMARY KEY,
	d DOUBLE
);
INSERT INTO numbers VALUES (1, 1e21), (2, 1e-7), (3, 5e-324), (4, 123456789012345680000);

-- watermark.json fills it; each scenario reads only its own rows.
CREATE TABLE products (
	scenario VARCHAR(32) NOT NULL,
	sku VARCHAR(32) NOT NULL,
	name VARCHAR(100) NOT NULL,
	updated_at DATETIME(6) NULL,
	version INT NULL,
	PRIMARY KEY (scenario, sku)
);

CREATE TABLE writes (
	id INT AUTO_INCREMENT PRIMARY KEY
);

-- A procedure's rows come with a status result: two result sets.
CREATE PROCEDURE flux_rows() READS SQL DATA SELECT 1 AS n;

-- A write the reader may call, which the read-only transaction refuses.
CREATE PROCEDURE flux_write() MODIFIES SQL DATA SQL SECURITY DEFINER INSERT INTO writes () VALUES ();

CREATE USER 'flux_reader'@'%' IDENTIFIED BY 'flux-reader-pass';
GRANT SELECT ON flux.* TO 'flux_reader'@'%';
GRANT EXECUTE ON PROCEDURE flux.flux_rows TO 'flux_reader'@'%';
GRANT EXECUTE ON PROCEDURE flux.flux_write TO 'flux_reader'@'%';
