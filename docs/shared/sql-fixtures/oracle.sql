-- Seed for Oracle Database Free (compose.yaml), run once by the image as SYS. Made-up credentials
-- only. Owner `flux`, reader `flux_reader` with SELECT only (and EXECUTE on one procedure), both
-- in the pluggable database FREEPDB1. Non-ASCII text is written with UNISTR, so the script reads the same whatever the
-- client's character set.
ALTER SESSION SET CONTAINER = FREEPDB1;
ALTER SESSION SET TIME_ZONE = '+00:00';
SET DEFINE OFF
WHENEVER SQLERROR EXIT FAILURE

CREATE USER flux IDENTIFIED BY "flux-root-pass" QUOTA UNLIMITED ON users DEFAULT TABLESPACE users;
GRANT CREATE SESSION, CREATE TABLE TO flux;
CREATE USER flux_reader IDENTIFIED BY "flux-reader-pass";
GRANT CREATE SESSION TO flux_reader;

-- One column per type of connectors.md §3.2's Oracle table. Row 1 holds low values, row 2 only
-- NULLs, row 3 high values. A table may have one LONG column, so LONG RAW is in `strings`.
CREATE TABLE flux.type_cases (
  id NUMBER(10) PRIMARY KEY,
  c_int NUMBER(10),
  c_big NUMBER(19),
  c_safe NUMBER(18),
  c_dec NUMBER(10,2),
  c_num NUMBER,
  c_neg_scale NUMBER(5,-2),
  c_integer INTEGER,
  c_float FLOAT,
  c_bf BINARY_FLOAT,
  c_bd BINARY_DOUBLE,
  c_varchar VARCHAR2(200 CHAR),
  c_nvarchar NVARCHAR2(100),
  c_char CHAR(5),
  c_nchar NCHAR(3),
  c_clob CLOB,
  c_nclob NCLOB,
  c_long LONG,
  c_date DATE,
  c_timestamp TIMESTAMP(9),
  c_tstz TIMESTAMP(9) WITH TIME ZONE,
  c_tsltz TIMESTAMP(6) WITH LOCAL TIME ZONE,
  c_raw RAW(16),
  c_blob BLOB,
  c_rowid ROWID,
  c_urowid UROWID,
  c_bool BOOLEAN,
  c_interval_ds INTERVAL DAY TO SECOND,
  c_interval_ym INTERVAL YEAR TO MONTH,
  c_json JSON,
  c_xml XMLTYPE
);

INSERT INTO flux.type_cases VALUES (
  1, -2147483648, -9223372036854775808, -9007199254740991, -12345678.90, -0.5, -1200, -42, -1.5,
  -1.5, -2.5, UNISTR('t\00EAte \D834\DD1E'), UNISTR('\0219i \00DF'), 'ab', 'a', TO_CLOB('short'),
  TO_NCLOB(UNISTR('\00E9t\00E9')), 'a long value', DATE '1969-07-20',
  TIMESTAMP '2026-03-01 09:30:00.123999999', TIMESTAMP '2026-03-01 09:30:00.123456789 +02:00',
  TIMESTAMP '2026-03-01 09:30:00.5 +02:00', HEXTORAW('00FF10'), TO_BLOB(HEXTORAW('00FF10')),
  CHARTOROWID('AAAAB0AABAAAAOhAAA'), CHARTOROWID('AAAAB0AABAAAAOhAAA'), FALSE,
  INTERVAL '1 02:03:04' DAY TO SECOND, INTERVAL '1-2' YEAR TO MONTH, JSON('{"a":1}'),
  XMLTYPE('<a/>')
);
INSERT INTO flux.type_cases (id) VALUES (2);
INSERT INTO flux.type_cases (
  id, c_int, c_big, c_safe, c_dec, c_num, c_integer, c_float, c_bf, c_bd, c_varchar, c_char,
  c_date, c_timestamp, c_tstz, c_tsltz, c_bool
) VALUES (
  3, 2147483647, 9007199254740993, 9007199254740992, 9.50, 1234567890.0123456789, 42, 0.1,
  1.1, 1.1, 'two' || CHR(10) || 'lines "quoted" \ back', 'abcde', DATE '9999-12-31' + 86399 / 86400,
  TIMESTAMP '2026-03-01 09:30:00', TIMESTAMP '2026-03-01 09:30:00 Europe/Bucharest',
  TIMESTAMP '2026-07-01 09:30:00 +00:00', TRUE
);

-- A CLOB just over 32 KiB.
UPDATE flux.type_cases SET c_clob = EMPTY_CLOB() WHERE id = 3;
DECLARE
  target CLOB;
  chunk VARCHAR2(1000) := RPAD('x', 1000, 'x');
BEGIN
  SELECT c_clob INTO target FROM flux.type_cases WHERE id = 3 FOR UPDATE;
  FOR i IN 1 .. 33 LOOP
    DBMS_LOB.WRITEAPPEND(target, 1000, chunk);
  END LOOP;
END;
/

CREATE TABLE flux.strings (
  id NUMBER(10) PRIMARY KEY,
  v VARCHAR2(400),
  r LONG RAW
);
INSERT INTO flux.strings VALUES (1, UNISTR('\FEFFx'), HEXTORAW('00FF10'));
INSERT INTO flux.strings VALUES (2, 'tab' || CHR(9) || 'bell' || CHR(7) || UNISTR('\2028\2029'), NULL);

-- Doubles that JavaScript writes in its own form, and values JSON can't hold.
CREATE TABLE flux.numbers (
  id NUMBER(10) PRIMARY KEY,
  bd BINARY_DOUBLE,
  bf BINARY_FLOAT,
  d DATE
);
INSERT INTO flux.numbers (id, bd, bf) VALUES (1, 1e300d, 1e38f);
INSERT INTO flux.numbers (id, bd, bf) VALUES (2, 1e-7d, -0f);
INSERT INTO flux.numbers (id, bd) VALUES (3, BINARY_DOUBLE_NAN);
INSERT INTO flux.numbers (id, bf) VALUES (4, BINARY_FLOAT_INFINITY);
INSERT INTO flux.numbers (id, d) VALUES (5, DATE '-0044-03-15');

-- The watermark scenarios (watermark.json).
CREATE TABLE flux.products (
  scenario VARCHAR2(32) NOT NULL,
  sku VARCHAR2(32) NOT NULL,
  name VARCHAR2(100) NOT NULL,
  updated_at TIMESTAMP(6),
  version NUMBER(9),
  PRIMARY KEY (scenario, sku)
);

-- A write for the reader to try: inside the connector's read-only transaction it fails.
CREATE PROCEDURE flux.add_product AS
BEGIN
  INSERT INTO flux.products (scenario, sku, name) VALUES ('write', 'W-1', 'Written by the reader');
END;
/
GRANT EXECUTE ON flux.add_product TO flux_reader;

GRANT SELECT ON flux.type_cases TO flux_reader;
GRANT SELECT ON flux.strings TO flux_reader;
GRANT SELECT ON flux.numbers TO flux_reader;
GRANT SELECT ON flux.products TO flux_reader;
CREATE SYNONYM flux_reader.type_cases FOR flux.type_cases;
CREATE SYNONYM flux_reader.strings FOR flux.strings;
CREATE SYNONYM flux_reader.numbers FOR flux.numbers;
CREATE SYNONYM flux_reader.products FOR flux.products;

COMMIT;
EXIT
