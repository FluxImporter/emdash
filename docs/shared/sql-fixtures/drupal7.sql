-- Seed for the Drupal 7 recipe (README.md; connectors.md §2.24) on MySQL 8.4 and MariaDB 11.4: database
-- drupal7, read by the login flux_reader that mysql.sql creates, so this file runs after it (compose.yaml
-- mounts it under a later name). Made-up content only.
--
-- The tables hold the columns the two recipe queries of cases.json read, with their keys, as Drupal 7.103's
-- schema hooks define them:
--   node, node_revision                        modules/node/node.install (node_schema)
--   users                                      modules/user/user.install (user_schema)
--   file_managed, url_alias                    modules/system/system.install (system_schema)
--   taxonomy_term_data, taxonomy_vocabulary,
--   taxonomy_index                             modules/taxonomy/taxonomy.install (taxonomy_schema)
--   field_data_*                               modules/field/modules/field_sql_storage/field_sql_storage.module
--                                              (_field_sql_storage_schema), with the field's columns from
--                                              modules/field/modules/text/text.install (body),
--                                              modules/taxonomy/taxonomy.install (field_tags) and
--                                              modules/image/image.install (field_image)
-- Drupal keeps taxonomy_index for published nodes only (taxonomy_build_node_index, taxonomy.module), so the
-- article query reads field_data_field_tags instead.

SET NAMES utf8mb4;

CREATE DATABASE drupal7 CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
USE drupal7;

CREATE TABLE node (
	nid int unsigned NOT NULL AUTO_INCREMENT,
	vid int unsigned DEFAULT NULL,
	type varchar(32) NOT NULL DEFAULT '',
	uid int NOT NULL DEFAULT 0,
	status int NOT NULL DEFAULT 1,
	created int NOT NULL DEFAULT 0,
	changed int NOT NULL DEFAULT 0,
	PRIMARY KEY (nid),
	UNIQUE KEY vid (vid)
);

CREATE TABLE node_revision (
	nid int unsigned NOT NULL DEFAULT 0,
	vid int unsigned NOT NULL AUTO_INCREMENT,
	title varchar(255) NOT NULL DEFAULT '',
	PRIMARY KEY (vid),
	KEY nid (nid)
);

CREATE TABLE users (
	uid int unsigned NOT NULL DEFAULT 0,
	name varchar(60) NOT NULL DEFAULT '',
	PRIMARY KEY (uid),
	UNIQUE KEY name (name)
);

CREATE TABLE field_data_body (
	entity_type varchar(128) NOT NULL DEFAULT '',
	bundle varchar(128) NOT NULL DEFAULT '',
	deleted tinyint NOT NULL DEFAULT 0,
	entity_id int unsigned NOT NULL,
	revision_id int unsigned DEFAULT NULL,
	language varchar(32) NOT NULL DEFAULT '',
	delta int unsigned NOT NULL,
	body_value longtext,
	body_summary longtext,
	body_format varchar(255) DEFAULT NULL,
	PRIMARY KEY (entity_type, entity_id, deleted, delta, language)
);

CREATE TABLE field_data_field_tags (
	entity_type varchar(128) NOT NULL DEFAULT '',
	bundle varchar(128) NOT NULL DEFAULT '',
	deleted tinyint NOT NULL DEFAULT 0,
	entity_id int unsigned NOT NULL,
	revision_id int unsigned DEFAULT NULL,
	language varchar(32) NOT NULL DEFAULT '',
	delta int unsigned NOT NULL,
	field_tags_tid int unsigned DEFAULT NULL,
	PRIMARY KEY (entity_type, entity_id, deleted, delta, language)
);

CREATE TABLE field_data_field_image (
	entity_type varchar(128) NOT NULL DEFAULT '',
	bundle varchar(128) NOT NULL DEFAULT '',
	deleted tinyint NOT NULL DEFAULT 0,
	entity_id int unsigned NOT NULL,
	revision_id int unsigned DEFAULT NULL,
	language varchar(32) NOT NULL DEFAULT '',
	delta int unsigned NOT NULL,
	field_image_fid int unsigned DEFAULT NULL,
	field_image_alt varchar(512) DEFAULT NULL,
	field_image_title varchar(1024) DEFAULT NULL,
	field_image_width int unsigned DEFAULT NULL,
	field_image_height int unsigned DEFAULT NULL,
	PRIMARY KEY (entity_type, entity_id, deleted, delta, language)
);

CREATE TABLE taxonomy_vocabulary (
	vid int unsigned NOT NULL AUTO_INCREMENT,
	name varchar(255) NOT NULL DEFAULT '',
	machine_name varchar(255) NOT NULL DEFAULT '',
	PRIMARY KEY (vid),
	UNIQUE KEY machine_name (machine_name)
);

CREATE TABLE taxonomy_term_data (
	tid int unsigned NOT NULL AUTO_INCREMENT,
	vid int unsigned NOT NULL DEFAULT 0,
	name varchar(255) NOT NULL DEFAULT '',
	description longtext,
	weight int NOT NULL DEFAULT 0,
	PRIMARY KEY (tid)
);

CREATE TABLE taxonomy_index (
	nid int unsigned NOT NULL DEFAULT 0,
	tid int unsigned NOT NULL DEFAULT 0,
	KEY nid (nid)
);

CREATE TABLE file_managed (
	fid int unsigned NOT NULL AUTO_INCREMENT,
	uri varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT '',
	PRIMARY KEY (fid),
	UNIQUE KEY uri (uri)
);

CREATE TABLE url_alias (
	pid int unsigned NOT NULL AUTO_INCREMENT,
	source varchar(255) NOT NULL DEFAULT '',
	alias varchar(255) NOT NULL DEFAULT '',
	language varchar(12) NOT NULL DEFAULT '',
	PRIMARY KEY (pid)
);

INSERT INTO users (uid, name) VALUES (1, 'editor');

-- Three articles (node 3 unpublished) and one page. The article query leaves out node 3, the page and node
-- 1's older revision. Timestamps are 2026-11-05, 11-07, 11-09 and 11-11 at 09:00 UTC.
INSERT INTO node (nid, vid, type, uid, status, created, changed) VALUES
	(1, 2, 'article', 1, 1, 1793869200, 1794387600),
	(2, 3, 'article', 1, 1, 1794042000, 1794042000),
	(3, 4, 'article', 1, 0, 1794214800, 1794214800),
	(4, 5, 'page', 1, 1, 1794387600, 1794387600);

INSERT INTO node_revision (nid, vid, title) VALUES
	(1, 1, 'Choosing a lamp'),
	(1, 2, 'Choosing a desk lamp'),
	(2, 3, 'Floor lamps and reading'),
	(3, 4, 'Unpublished draft'),
	(4, 5, 'About');

INSERT INTO field_data_body
	(entity_type, bundle, deleted, entity_id, revision_id, language, delta, body_value, body_summary, body_format)
VALUES
	('node', 'article', 0, 1, 2, 'und', 0, '<p>Choose a <strong>warm</strong> bulb.</p>', 'What to look for.', 'filtered_html'),
	('node', 'article', 0, 2, 3, 'und', 0, '<p>Stand it behind the chair.</p>', '', 'filtered_html'),
	('node', 'article', 0, 3, 4, 'und', 0, '<p>Not ready.</p>', NULL, 'filtered_html'),
	('node', 'page', 0, 4, 5, 'und', 0, '<p>About us.</p>', '', 'filtered_html');

INSERT INTO taxonomy_vocabulary (vid, name, machine_name) VALUES (1, 'Tags', 'tags');

INSERT INTO taxonomy_term_data (tid, vid, name, description, weight) VALUES
	(1, 1, 'Lamps', '<p>Everything that gives light.</p>', 0),
	(2, 1, 'Desks', NULL, 0);

INSERT INTO field_data_field_tags
	(entity_type, bundle, deleted, entity_id, revision_id, language, delta, field_tags_tid)
VALUES
	('node', 'article', 0, 1, 2, 'und', 0, 1),
	('node', 'article', 0, 1, 2, 'und', 1, 2),
	('node', 'article', 0, 2, 3, 'und', 0, 1),
	('node', 'article', 0, 3, 4, 'und', 0, 2);

INSERT INTO taxonomy_index (nid, tid) VALUES (1, 1), (1, 2), (2, 1);

INSERT INTO file_managed (fid, uri) VALUES (1, 'public://field/image/desk-lamp.png');

INSERT INTO field_data_field_image
	(entity_type, bundle, deleted, entity_id, revision_id, language, delta, field_image_fid, field_image_alt, field_image_title, field_image_width, field_image_height)
VALUES
	('node', 'article', 0, 1, 2, 'und', 0, 1, 'A desk lamp on a desk', '', 640, 480);

INSERT INTO url_alias (pid, source, alias, language) VALUES
	(1, 'node/1', 'content/choosing-a-lamp', 'und'),
	(2, 'node/1', 'articles/choosing-a-desk-lamp', 'und'),
	(3, 'node/2', 'articles/floor-lamps', 'und');

GRANT SELECT ON drupal7.* TO 'flux_reader'@'%';
