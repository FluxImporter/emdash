import { hasPermission } from "@emdash-cms/auth";
import type { APIRoute } from "astro";
import { isFileName, stageFileUpload } from "../emdash/file-uploads.js";
import { EmDashUploads, stageUpload, UploadTooLargeError } from "../emdash/uploads.js";
import { onWorkers } from "../emdash/workers.js";
import { isAcceptList, nameAccepted } from "../sources/provider.js";
import { maxSourceBytes, maxXlsxBytes } from "./config.js";

export const prerender = false;

/**
 * The extension only gates acceptance and the size limit; the template's `source.format` decides
 * parsing. Other spreadsheet files (.xls, .xlsb, .xlsm, .ods) are refused.
 */
const SOURCE_FILENAME = /^(?=.{1,255}$)[^/\\\0]+\.(?:csv|json|jsonl|ndjson|xml|xlsx)$/i;
const XLSX_FILENAME = /\.xlsx$/i;

/** Same envelope as EmDash's own API errors (`emdash` src/api/error.ts:31-43). */
function apiError(code: string, message: string, status: number): Response {
	return Response.json({ success: false, error: { code, message } }, { status });
}

/**
 * The file field's mode's check (`?accept=`, connectors.md §2.8): the list is 1 to 10 extensions
 * like `.xml`, comma-separated, and the name ends in one of them. An error message, or null.
 */
function fieldFileRefusal(filename: string, acceptParam: string): string | null {
	const accept = acceptParam.split(",");
	if (!isAcceptList(accept)) {
		return 'accept must list 1 to 10 extensions, each "." and 1 to 10 of a-z and 0-9, joined by ","';
	}
	if (!isFileName(filename) || !nameAccepted(filename, accept)) {
		return `The file's name must end in ${accept.join(", ")}`;
	}
	return null;
}

/**
 * POST /_emdash/api/fluximporter/uploads?filename=<name>.csv|.json|.jsonl|.ndjson|.xml|.xlsx
 *
 * EmDash's middleware authenticates this path and applies CSRF (`X-EmDash-Request: 1` for
 * session callers; PATs need the `admin` scope), verification report question 5. The route adds
 * the `import:execute` check and the size limit (`maxXlsxBytes` for .xlsx, else `maxSourceBytes`),
 * enforced while the body streams.
 *
 * With `&accept=<.ext,…>` it stages a provider form's file field's upload (connectors.md §2.8,
 * Wave 5): any extension the list names, within `maxSourceBytes`, with the file's staged record
 * beside it (`stageFileUpload`), and answers `{ uploadId, name, bytes, sha256 }`. A name the list
 * doesn't take, or a malformed list, is `400 BAD_CONFIG`, and nothing is staged.
 *
 * The list is the caller's, not the registered form's (this route can't reach the provider
 * registry), so it only spares a bad name a round trip. The check that counts is the source's
 * save (`checkedFileFields`), which tests the record's name against the field's own `accept`.
 * A picker reads an upload before any save, so a provider's picker must not trust the file's
 * name or type, only its bytes.
 */
export const POST: APIRoute = async ({ request, locals, url }) => {
	if (!hasPermission(locals.user, "import:execute")) {
		return apiError("FORBIDDEN", "Importing requires the import:execute permission", 403);
	}
	const storage = locals.emdash?.storage;
	if (!storage) return apiError("NOT_CONFIGURED", "EmDash storage is not configured", 500);

	const filename = url.searchParams.get("filename") ?? "";
	const accept = url.searchParams.get("accept");
	if (accept !== null) {
		const refusal = fieldFileRefusal(filename, accept);
		if (refusal !== null) {
			void request.body?.cancel().catch(() => {});
			return apiError("BAD_CONFIG", refusal, 400);
		}
	} else if (!SOURCE_FILENAME.test(filename)) {
		return apiError(
			"UNSUPPORTED_SOURCE",
			"filename must name a .csv, .json, .jsonl, .ndjson, .xml or .xlsx file",
			415,
		);
	}
	const limit = accept === null && XLSX_FILENAME.test(filename) ? maxXlsxBytes() : maxSourceBytes();
	const header = request.headers.get("content-length");
	const declared = header === null ? undefined : Number(header);
	if (declared !== undefined && Number.isFinite(declared) && declared > limit) {
		void request.body?.cancel().catch(() => {});
		return apiError("TOO_LARGE", `The upload exceeds the limit of ${limit} bytes`, 413);
	}
	// Workers buffer nothing: R2 needs the length up front (stageUpload), so ask the client for it.
	if (onWorkers() && (declared === undefined || !Number.isSafeInteger(declared))) {
		void request.body?.cancel().catch(() => {});
		return apiError("LENGTH_REQUIRED", "Uploads require a Content-Length header", 411);
	}
	// Over HTTP an empty request still carries a body stream, so a declared or counted length of 0
	// is what catches an empty upload.
	if (!request.body || declared === 0) {
		return apiError("EMPTY_BODY", "The request has no body", 400);
	}

	try {
		const length = declared !== undefined && Number.isSafeInteger(declared) ? declared : undefined;
		if (accept !== null) {
			const file = await stageFileUpload(storage, request.body, {
				name: filename,
				maxBytes: limit,
				declaredLength: length,
				now: new Date(),
			});
			if (file === null) return apiError("EMPTY_BODY", "The request has no body", 400);
			return Response.json({ success: true, data: file }, { status: 201 });
		}
		const staged = await stageUpload(storage, request.body, limit, length);
		if (staged.bytes === 0) {
			await new EmDashUploads(storage).delete(staged.uploadId);
			return apiError("EMPTY_BODY", "The request has no body", 400);
		}
		return Response.json({ success: true, data: staged }, { status: 201 });
	} catch (e) {
		if (e instanceof UploadTooLargeError) return apiError("TOO_LARGE", e.message, 413);
		throw e;
	}
};
