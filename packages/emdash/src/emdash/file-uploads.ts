import { SourceMissingError } from "../engine/ports.js";
import type { ProviderFileValue } from "../sources/provider.js";
import { emdashErrorCode } from "./errors.js";
import {
	EmDashUploads,
	isUploadId,
	type StagedUpload,
	stageUpload,
	type UploadStorage,
} from "./uploads.js";

/**
 * A provider form's file fields (connectors.md §2.8, Wave 5) upload through the same route as the
 * wizard (`astro/upload-route.ts`). Each such upload also gets a staged record beside it: the
 * file's name, size and SHA-256 as the core measured them. The record is what makes an upload a
 * file field's: a source may name, and a picker may open, only an upload whose record matches.
 *
 * Records are their own storage objects, under their own prefix, so the retention's purge of
 * staged files (which lists `fluximporter-upload-`) never sees them. Like the upload, a record is
 * reachable only by its ID, which is a secret (see `uploads.ts`).
 */
export const FILE_RECORD_PREFIX = "fluximporter-file-";
/** An upload a dialog made but no source saved is deleted this long after it was staged. */
export const UNSAVED_FILE_MS = 24 * 60 * 60 * 1000;
/** A file name's most characters (UTF-16 code units). */
const FILE_NAME_MAX = 255;
const SHA256 = /^[0-9a-f]{64}$/;
const PAGE = 100;

interface FileRecord {
	name: string;
	bytes: number;
	sha256: string;
	stagedAt: string;
}

/** Never builds a key from an unchecked ID, as `uploadKey`. */
function recordKey(uploadId: string): string | null {
	return isUploadId(uploadId) ? `${FILE_RECORD_PREFIX}${uploadId}.json` : null;
}

/**
 * Whether a character can't be in a file name: a path separator, a C0 or C1 control (NUL
 * included) or DEL, or a bidirectional embedding, override or isolate, which would show the name
 * reversed ("export\u202Elmx.php" ends in ".xml" but reads as ".php").
 */
function refusedInName(code: number): boolean {
	return (
		code === 0x2f ||
		code === 0x5c ||
		code <= 0x1f ||
		(code >= 0x7f && code <= 0x9f) ||
		(code >= 0x202a && code <= 0x202e) ||
		(code >= 0x2066 && code <= 0x2069)
	);
}

/**
 * Whether `name` is a file name an upload may carry: 1-255 characters, none of them a path
 * separator, a control character or a bidirectional control.
 */
export function isFileName(name: string): boolean {
	if (name.length === 0 || name.length > FILE_NAME_MAX) return false;
	for (let i = 0; i < name.length; i++) if (refusedInName(name.charCodeAt(i))) return false;
	return true;
}

/** Saves the staged record of a file field's upload, which `stageUpload` just staged. */
export async function saveFileRecord(
	storage: UploadStorage,
	staged: StagedUpload,
	name: string,
	now: Date,
): Promise<ProviderFileValue> {
	const key = recordKey(staged.uploadId);
	if (key === null) throw new Error(`fluximporter: ${staged.uploadId} is not an upload ID`);
	const record: FileRecord = {
		name,
		bytes: staged.bytes,
		sha256: staged.sha256,
		stagedAt: now.toISOString(),
	};
	await storage.upload({
		key,
		body: new TextEncoder().encode(JSON.stringify(record)),
		contentType: "application/json",
	});
	return { uploadId: staged.uploadId, name, bytes: staged.bytes, sha256: staged.sha256 };
}

/**
 * Stages a file field's upload (`stageUpload`, within `maxBytes`) and saves its record. An empty
 * body stages nothing and answers null.
 */
export async function stageFileUpload(
	storage: UploadStorage,
	body: ReadableStream<Uint8Array>,
	opts: { name: string; maxBytes: number; declaredLength?: number | undefined; now: Date },
): Promise<ProviderFileValue | null> {
	const staged = await stageUpload(storage, body, opts.maxBytes, opts.declaredLength);
	if (staged.bytes === 0) {
		await new EmDashUploads(storage).delete(staged.uploadId);
		return null;
	}
	try {
		return await saveFileRecord(storage, staged, opts.name, opts.now);
	} catch (e) {
		await new EmDashUploads(storage).delete(staged.uploadId).catch(() => {});
		throw e;
	}
}

/** The upload's staged record; null for an ID that isn't an upload's, or with no record. */
async function readRecord(storage: UploadStorage, uploadId: string): Promise<FileRecord | null> {
	const key = recordKey(uploadId);
	if (key === null) return null;
	let text: string;
	try {
		const { body } = await storage.download(key);
		text = await new Response(body).text();
	} catch (e) {
		if (emdashErrorCode(e) === "NOT_FOUND") return null;
		throw e;
	}
	try {
		const record = JSON.parse(text) as Partial<FileRecord>;
		return typeof record.name === "string" &&
			typeof record.bytes === "number" &&
			typeof record.sha256 === "string"
			? (record as FileRecord)
			: null;
	} catch {
		return null;
	}
}

/**
 * `value` as a file field's value: exactly `{ uploadId, name, bytes, sha256 }` with an upload ID,
 * a file name, a whole size and a lowercase SHA-256; null for anything else.
 */
export function fileValueOf(value: unknown): ProviderFileValue | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
	const { uploadId, name, bytes, sha256, ...rest } = value as Record<string, unknown>;
	if (Object.keys(rest).length > 0) return null;
	if (typeof uploadId !== "string" || !isUploadId(uploadId)) return null;
	if (typeof name !== "string" || !isFileName(name)) return null;
	if (!Number.isSafeInteger(bytes) || (bytes as number) < 0) return null;
	if (typeof sha256 !== "string" || !SHA256.test(sha256)) return null;
	return { uploadId, name, bytes: bytes as number, sha256 };
}

/**
 * The upload IDs a source's config names through file fields: every top-level value shaped as a
 * file field's value. Read without the provider's form, so a source whose provider is no longer
 * registered still keeps its file.
 */
export function fileUploadsOf(config: Readonly<Record<string, unknown>> | undefined): string[] {
	const ids: string[] = [];
	for (const value of Object.values(config ?? {})) {
		const file = fileValueOf(value);
		if (file) ids.push(file.uploadId);
	}
	return ids;
}

/**
 * Whether `value` names a file field's upload as its staged record has it: the same `bytes` and
 * `sha256`, and with `withName` the same `name` too (a source's save checks the name, which its
 * `accept` is checked against). With `stagedSince`, a record staged before it doesn't match: a
 * save never names an unsaved upload the retention's sweep may be deleting (`UNSAVED_FILE_MS`).
 */
export async function matchesRecord(
	storage: UploadStorage,
	value: ProviderFileValue,
	opts: { withName?: boolean; stagedSince?: number } = {},
): Promise<boolean> {
	const record = await readRecord(storage, value.uploadId);
	if (record === null) return false;
	if (opts.stagedSince !== undefined) {
		const staged = Date.parse(record.stagedAt);
		if (!Number.isFinite(staged) || staged < opts.stagedSince) return false;
	}
	return (
		record.bytes === value.bytes &&
		record.sha256 === value.sha256 &&
		(opts.withName !== true || record.name === value.name)
	);
}

/**
 * Opens a file field's upload, read-only, from its start: null unless `value` is a file field's
 * value whose staged record matches it (`matchesRecord`) and whose file is still there.
 */
export async function openFileValue(
	storage: UploadStorage,
	value: unknown,
): Promise<ReadableStream<Uint8Array> | null> {
	const file = fileValueOf(value);
	if (!file || !(await matchesRecord(storage, file))) return null;
	try {
		// A file that is gone is `SourceMissingError`, so no `exists` call first.
		return await new EmDashUploads(storage).open(file.uploadId, 0);
	} catch (e) {
		if (e instanceof SourceMissingError) return null;
		throw e;
	}
}

/** Deletes a file field's upload and its staged record; either may be gone already. */
export async function deleteFileUpload(storage: UploadStorage, uploadId: string): Promise<void> {
	const key = recordKey(uploadId);
	if (key === null) return;
	await new EmDashUploads(storage).delete(uploadId);
	try {
		await storage.delete(key);
	} catch (e) {
		if (emdashErrorCode(e) !== "NOT_FOUND") throw e;
	}
}

/**
 * Deletes each file field's upload staged before `cutoff` that no source names (`keep`), with its
 * record: an upload made in a dialog that was never saved (connectors.md §2.8). A record whose
 * upload is gone goes too. Answers how many records it deleted.
 */
export async function purgeUnsavedFiles(
	storage: UploadStorage,
	cutoff: Date,
	keep: ReadonlySet<string>,
): Promise<number> {
	const expired: string[] = [];
	let cursor: string | undefined;
	do {
		const page = await storage.list({
			prefix: FILE_RECORD_PREFIX,
			limit: PAGE,
			...(cursor ? { cursor } : {}),
		});
		for (const file of page.files) {
			const id = file.key.slice(FILE_RECORD_PREFIX.length).replace(/\.json$/, "");
			if (!isUploadId(id) || keep.has(id)) continue;
			if (file.lastModified.getTime() < cutoff.getTime()) expired.push(id);
		}
		cursor = page.nextCursor;
	} while (cursor);
	for (const id of expired) await deleteFileUpload(storage, id);
	return expired.length;
}
