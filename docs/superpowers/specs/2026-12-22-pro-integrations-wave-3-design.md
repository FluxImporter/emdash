# Pro integrations, Wave 3: design appendix

Date: 2026-12-22. Appendix to `docs/superpowers/specs/2026-12-22-pro-integrations-design.md` (the programme design,
emdash PR #165), whose "Calls made for the builder" bind this document. Wave 3 covers three Flux Importer Pro
integrations, each on EmDash and WordPress: **S3/R2 file pickup**, **GraphQL APIs** and **Notion**. Its shared pieces,
as the programme design names them, are object-storage listing and POST-with-body API sources.

Plan: `docs/superpowers/plans/2026-12-22-pro-integrations-wave-3.md`.

Wave 3 builds on Wave 1 (`docs/superpowers/specs/2026-12-22-pro-integrations-wave-1-design.md`, emdash PR #166, on
`main`). Section 2 lists exactly what it takes from Wave 1. Where this document disagrees with the programme design, it
says so in section 11, "Deviations", with a recommendation. Nothing is changed silently.

## 1. Summary of the decisions

| Topic | Decision | Section |
| --- | --- | --- |
| S3/R2 | A new file connector, `s3`. It lists with ListObjectsV2, picks the newest match with the FTP/SFTP rules (`connectors.md` §3.1: path, glob in the last segment, newest modification time, ties by name), and stages the object byte for byte. It signs SigV4 with WebCrypto, with no SDK. AWS, R2, MinIO and other S3-compatible stores use the same code. | 5.1, 7 |
| GraphQL | A new API connector, `graphql`. It POSTs one query document with variables, pages by Relay cursor (`pageInfo.hasNextPage`/`endCursor`) or by offset, refuses mutations, and fails on any `errors` entry. Its output is Wave 1's "API records". | 5.2 |
| Notion | A new API connector, `notion`, on API version `2026-12-01`. It reads one data source (Notion's 2025 split of databases into data sources) and writes each page as an API record: typed properties, files as attachment objects, and optionally the page's content as HTML through one shared block mapping. EmDash turns that HTML into Portable Text with the core's existing converter; WordPress stores it as post content. | 5.3 |
| Hosts the user types | The S3 endpoint and the GraphQL URL go through the core's own SSRF guard, the one the free URL source uses: public addresses only, private ones in development, no redirects. Notion is pinned to `api.notion.com`, like Wave 1's connectors. | 3.1, 6, 11 (D1) |
| Expiring file links | Notion's file URLs last an hour. Attachment objects gain `expiresAt` and `refresh`. When a link has expired, or its download is refused, the import asks the source's provider for a fresh link once, then downloads it in the same run. Images inside page content carry the same identity and refresh data as `<img>` attributes. | 3.4 |
| Notion incremental runs | Every fetch lists all pages, which is cheap. Page content is fetched again only for pages whose `last_edited_time` changed, and the rest is reused from the previous staged output. A full content refresh runs at least every 24 hours and on every run with `force`. A change hash that ignores signed URLs decides "unchanged". | 5.3, 11 (D5) |
| Notion time limit | A provider may declare a longer total time. Notion declares 240 s, because of its rate limit of about 3 requests a second. Every other connector keeps 120 s. | 3.3, 11 (D2) |
| Free-core additions | Six small, dormant extension points on both platforms: guarded HTTP for extensions, reading the previous output, a provider's total time, attachment refresh with HTML image identity, static choice options, and an HTML hint for suggestions. Free imports behave the same with or without Pro. | 3, 11 (D3) |
| Tests | MinIO in Docker for S3, a local GraphQL reference server for GraphQL, and recorded Notion exchanges. Shared exchange fixtures pin all three on both platforms. Live accounts are used only for article capture. | 9 |

## 2. What Wave 3 takes from Wave 1

Wave 1's appendix is on `main`, so Wave 3 cites it rather than restating it. Wave 3 needs these Wave 1 pieces merged
first. Section numbers are the Wave 1 appendix's; task numbers are the Wave 1 plan's.

| Wave 1 piece | Used for | Wave 1 § / task |
| --- | --- | --- |
| The "API records" output: JSON Lines, every key on every record, typed values, attachment objects, linked records as ID lists, `TOO_LARGE` past the site's limit, nothing staged on a failed page. | GraphQL and Notion output | §3; Task 2 (contract), Tasks 8 and 15 (writers) |
| Attachment objects in `image` and `file` mappings, with the media identity taken from `id`. | Notion files, covers, icons | §4.1 B; Tasks 4, 12 |
| Choice fields, the picker request and answer, `readPickerInput` / `PickerInput::read`. | The S3 bucket picker and the Notion data source picker | §4.2 (2.8); Tasks 5, 13 |
| The provider form's `format` and `suggest` hints. | `format: "jsonl"` for GraphQL and Notion; Notion's `suggest` | §4.2 (2.8); Tasks 5, 6, 13 |
| Dotted keys offered as backtick expressions. | Notion property names such as `No. of seats` | §4.3; Tasks 6, 13 |
| `RATE_LIMITED`; the 15 s per-request and per-fetch limits for API connectors. | All three | §4.2 (5-7) |
| `@fluximporter/connectors/api`: the Node-free entry, `apiClient`, `ApiDeadline`, `jsonlRecords`, the `replay` fixture helper, `scripts/sync-shared.mjs`, and the Workers entry registering API providers. | All three on EmDash, Workers included | §10 D2; Task 8, Task 11 |
| WordPress Pro `Connectors/Api/` (`HostGuard`, `ApiHttp`, `JsonlWriter`, `Backoff`) and the version-gate pattern for a free plugin that is too old. | All three on WordPress | §7; Tasks 15, 17 |
| The shared exchange fixture layout (`exchange.json`, `expected.*`). | All recorded fixtures | §4.4; Task 2 |
| The site's `GuideCTA` (top and end placements) and `GuideAnimation`, and the `tools/animations` pipeline. | The six articles | §8; Tasks 18, 19 |

Wave 3 **extends** Wave 1 in five places, each additive:

1. Attachment objects gain two optional keys, `expiresAt` and `refresh` (section 3.4). An attachment without them
   behaves as Wave 1 says.
2. Choice fields gain static `options` and `allowOther` beside Wave 1's `route` (section 3.5).
3. `ProviderSuggest` gains `html` (section 3.6).
4. The exchange fixture layout gains `requests[].headers`, `requests[].body`, `response.bodyFile`, `previousFile` and a
   `refresh` block (section 9.1).
5. `@fluximporter/connectors/api` gains `openClient`, an HTTP client for hosts the user typed, which takes the core's
   guarded fetch instead of a pinned host list (section 3.1).

If Wave 1 changes one of these pieces before it ships, Wave 3's Task 1 adapts the contract text to match, and keeps
these five additions on top.

## 3. Free-core additions (both platforms)

Each addition is an extension point that does nothing until Flux Importer Pro uses it. A site without Pro behaves
exactly as before. All six land in the free cores before the Pro tasks that need them.

### 3.1 Guarded HTTP for extensions

A provider gets no network helper today (`ProviderContext`, `sources/provider.ts:93-100`). Wave 1's connectors pin
their hosts in code. The S3 endpoint and the GraphQL URL are typed by the user, so they need the same checks the free
URL source makes (`sources/net.ts`): `http`/`https` only, no user name or password, at most 2,048 characters, blocked
names (`localhost`, `metadata.google.internal`, `*.internal` and the rest), and every resolved address public, unless
the site allows private networks (`allowPrivateNetwork()` in development on EmDash, a `local` or `development`
environment on WordPress, through `UrlGuard::forSite()`).

- **EmDash.** `ProviderContext` gains `fetch(url: string, init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string | Uint8Array; signal?: AbortSignal }): Promise<Response>`. It checks the URL and every address it resolves to, as `guardedRequest` does (`net.ts:366`). It always sends `redirect: "manual"` and returns a `3xx` as it is, never following it. It refuses an opaque redirect with `URL_BLOCKED`. The core also exports `createExtensionFetch(): ProviderContext["fetch"]`, which builds the same function for an extension's routes (pickers), with `allowPrivateNetwork()` and the default resolver. The body is not buffered (S3 downloads stream).
- **WordPress.** A new `FluxImporter\Sources\Url\GuardedHttp`: `request(string $method, string $url, array $headers, ?string $body, float $headersDeadline, float $deadline, Closure $onHead, Closure $onBody): TransportResult`. It checks the URL with `UrlGuard`, pins the checked address with `CURLOPT_RESOLVE` as `WpHttpTransport` does, follows no redirect, and streams the body to `$onBody`. `WpHttpTransport` gains the method and body it needs for this; `get()` keeps its behaviour.

The checks are the same as the URL source's, so the two can't drift. Section 6 explains why this is the right rule on
EmDash, and section 11 D1 why it differs from `connectors.md` D7.

### 3.2 Reading the previous output

Notion reuses the content of unchanged pages from the previous fetch (section 5.3). A provider can't read its previous
staged file today.

- **EmDash.** `ProviderFetchInput` gains `readPrevious(): Promise<ReadableStream<Uint8Array> | null>`. It opens
  `previous.uploadId`'s staged file, read-only. It answers `null` without `previous` (and so always with `force`), or
  when the file is gone.
- **WordPress.** `FetchStepInput` gains `previousFile(): ?string`, the absolute path of `previous->stagedId`'s staged
  file, or `null`. Providers only read it.

### 3.3 A provider's own total time

`connectors.md` §6 gives every fetch 120 s. Notion paces itself at about 3 requests a second. A data source of 400 pages
with content needs at least one request per page (section 5.3), so it can't finish its first fetch in 120 s.

- **EmDash.** `SourceProvider` gains `totalMs?: number`, from 120,000 to 270,000. The core uses it as `limits.totalMs`
  for that provider's fetches. A larger value is refused when the provider registers. 270 s stays under Node's default
  `server.requestTimeout` of 300 s (<https://nodejs.org/api/http.html#serverrequesttimeout>). EmDash fetches inside the
  admin's request.
- **WordPress.** A new interface, `DeclaresLimits` with `totalSeconds(): int` (120 to 270). `FetchRunner` passes it to
  `FetchLimits` as `totalSeconds`, which the class already takes.

Only Notion declares it, with 240 s. Section 11 D2 has the recommendation.

### 3.4 Expiring attachments and refresh

Notion's own file URLs are "valid for 1 hour". The docs say: don't cache them, and re-fetch the file object for a
working link (<https://developers.notion.com/reference/file-object>). Wave 1 keys media by attachment `id`, so a known
file is never downloaded again (Wave 1 §4.1 B). A new file still has to be downloaded in the run, and a run can start
more than an hour after its fetch. This happens with a real run made from an older dry run, or with a long run whose
later batches start after the hour.

**Attachment objects** (Wave 1 §3) gain two optional keys:

| Key | Type | Meaning |
| --- | --- | --- |
| `expiresAt` | string, ISO 8601 | When `url` stops working. |
| `refresh` | string, 1 to 500 characters | An opaque reference that the source's provider can turn into a fresh URL. The core never reads it. |

**Images inside HTML** (a `portableText` mapping with `format: "html"` on EmDash; the same mapping on WordPress, which
writes HTML) may carry the same data as attributes on `<img>`:

- `data-flux-attachment-id` (required for the rest to count, 1 to 200 characters);
- `data-flux-attachment-ref`;
- `data-flux-attachment-expires`.

With `data-flux-attachment-id`, the image's media identity is the attachment's, as Wave 1 §4.1 B defines it (EmDash
`attachmentMapKey(id)`, WordPress meta `_flux_importer_media_key`), not its URL. The three attributes are removed from
what is stored: EmDash's Portable Text doesn't keep `<img>` attributes, and WordPress strips them before saving post
content.

**Refresh.** Before downloading an attachment, or an image with an attachment id, that isn't in the media map:

1. If `expiresAt` is less than 300 s away, or has passed, and `refresh` is set, the core asks for a fresh URL first.
2. If the download answers `400`, `401`, `403`, `404` or `410`, `refresh` is set, and no refresh was made for this
   attachment in this job, the core asks once, then downloads the fresh URL.
3. "Asks" means it calls the provider of the job's source:
   - EmDash: `SourceProvider.refreshAttachment?(input: { config; secrets; context: ProviderContext; refresh: string; now: () => number }): Promise<{ url: string; expiresAt?: string } | null>`;
   - WordPress: the interface `RefreshesAttachments` with `refreshAttachment(array $config, array $secrets, string $refresh): ?array{url: string, expiresAt?: string}`.

   A job without a source (an upload), or whose provider doesn't implement it, skips the refresh. `null`, a thrown
   error or a URL the media guard refuses all fall back to Wave 1's message: "The attachment link may have expired:
   fetch the source again."
4. Refreshes are cached by `refresh` for the job, and capped at 1,000 per job. Past the cap, the fallback message
   applies. They count against the batch's time like downloads (EmDash `MEDIA_MIN_LEFT_MS`; WordPress's step budget).
   A refresh that would start past the budget defers the record as a download does (`MediaDeferred`).

The Pro providers check the licence in `refreshAttachment`, as in `fetch`.

### 3.5 Static choice options

Wave 1's choice fields take their items from a route. GraphQL's `paging` and `auth`, and S3's `addressing`, are fixed
lists. So `choices` takes exactly one of:

- `route` (Wave 1);
- `options: [{ "value": "<text or number>", "label": "<text>" }]`, 1 to 50 items.

It also takes `allowOther: boolean` (default `false`). With `allowOther`, the select offers "Other…", which opens a text
box. A stored value that isn't in the list shows as typed, not as Wave 1's "(not found)". The S3 bucket picker uses it,
because many keys can't list buckets (section 5.1), and so does the Notion picker, so an ID can be pasted.

### 3.6 An HTML hint for suggestions

`ProviderSuggest` (Wave 1 §4.2, 2.8) gains `html?: string[]`: keys whose values are HTML. When the deterministic
suggester maps one of them to a `portableText` field (EmDash) or to `post_content` or a `portableText` mapping
(WordPress), it writes `"format": "html", "images": "import", "imageErrors": "drop"`. Notion sets
`html: ["_content"]`.

## 4. Contract changes

### 4.1 `docs/shared/connectors.md`

- **Section 1.** Three rows. `s3`, `graphql` and `notion` run directly on EmDash on Node, on Workers and on sandboxed
  sites, and directly on WordPress. HTTPS connectors never go through Relay. "A connector produces one staged file":
  `s3` produces a file (section 3.1); `graphql` and `notion` produce API records (section 3.3).
- **Section 2.9, S3** (section 5.1 here); **section 2.10, GraphQL** (5.2); **section 2.11, Notion** (5.3). The secret
  names `secretAccessKey` and `sessionToken` join the list a configuration may not hold. `token` is already on it
  (Wave 1).
- **Section 2.8, provider forms.** Static `options` and `allowOther` (section 3.5); `suggest.html` (section 3.6).
- **Section 3.1, files.** "FTP, FTPS, SFTP" becomes "FTP, FTPS, SFTP, S3". S3's "directory" is a key prefix ending in
  `/` (section 5.1).
- **Section 3.3, API records.** Attachment objects gain `expiresAt` and `refresh` (section 3.4).
- **Section 3.4, new: Notion page content.** The block-to-HTML mapping of section 5.3, word for word.
- **Section 4, change detection.** S3: like files, plus the ETag (section 5.1). GraphQL: the output's SHA-256, as for
  SQL Server. Notion: section 5.3 "Incremental runs".
- **Section 4.2, new: extension inputs.** `readPrevious` / `previousFile` (section 3.2).
- **Section 6, timeouts.** "A provider may declare a total of up to 270 s (`totalMs`, `DeclaresLimits`). Notion
  declares 240 s." Per-request limits don't change.
- **Section 7, errors.** New: `TOO_MANY_PAGES` for GraphQL, as `template-format.md` §10 defines it for URL paging.
  `QUERY_FAILED` also covers GraphQL errors.
- **Section 9.** D15 (hosts the user types follow the URL source's guard), D16 (attachment refresh), D17 (Notion's
  total time and content reuse).

### 4.2 `docs/shared/template-format.md`

Section 12.2 (Wave 1's attachment objects) gains:

- the keys `expiresAt` and `refresh`;
- the three `<img>` attributes;
- the refresh rules of section 3.4.

The first-release table gets one row. New cases in Wave 1's generated `media-cases.json`:

- an attachment with `expiresAt` and `refresh`, giving a request that carries both;
- one with a 501-character `refresh` (`not_scalar`, as for a bad `id`);
- an HTML `<img>` with `data-flux-attachment-id`, giving the attachment's key and HTML with no `data-flux-*` attribute
  left.

### 4.3 Shared fixtures

| Path | Holds | Made by |
| --- | --- | --- |
| `docs/shared/fixtures/connectors/s3/<case>/` | Recorded S3 exchanges (section 9.1), and `object.bin` bodies where a case downloads. | Hand-written, normative. |
| `docs/shared/fixtures/connectors/s3-sigv4/cases.json` | Signing vectors: the canonical request, the string to sign and the `Authorization` header for fixed keys, clock, method, host, path, query and headers. They include the AWS documentation's examples and our own (path-style, virtual-host, a session token, a key with spaces and non-ASCII characters, an R2 `auto` region). | Hand-written; our own vectors computed once by a Node script in Task 1, which is then deleted. |
| `docs/shared/fixtures/connectors/graphql/<case>/` | Recorded GraphQL exchanges. | Hand-written, normative. |
| `docs/shared/fixtures/connectors/graphql-documents.json` | Query documents and whether each is accepted, with its operation names (mutations, subscriptions, fragments, comments, strings holding the word `mutation`, several operations). | Hand-written. |
| `docs/shared/fixtures/connectors/notion/<case>/` | Recorded Notion exchanges, with a `previous.jsonl` where a case reuses content. | Hand-written, normative. |
| `docs/shared/fixtures/connectors/notion-blocks/<case>.json` + `<case>.html` | Block trees and the exact HTML each gives (section 5.3). | Hand-written, normative. |
| `docs/shared/fixtures/connectors/notion-properties.json` | One property value per type and its output value. | Hand-written, normative. |

The cases are listed in the plan's Task 1. Both Pro test suites replay them from pinned copies. Both free cores run
the `media-cases.json` additions.

## 5. Per-integration behaviour

### 5.1 S3 and R2 file pickup (`s3`)

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `endpoint` | string | no | An `http` or `https` URL with no path, query or user info, checked by the guard of section 3.1. Absent means AWS: `https://s3.<region>.amazonaws.com`. R2 is `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, or `https://<ACCOUNT_ID>.eu.r2.cloudflarestorage.com` for an EU-jurisdiction bucket (<https://developers.cloudflare.com/r2/api/tokens/>). |
| `region` | string | no, default `us-east-1` | `^[a-z0-9-]{1,32}$`. R2 uses `auto`, and treats an empty value or `us-east-1` as `auto` (<https://developers.cloudflare.com/r2/api/s3/api/>). |
| `bucket` | string | yes | `^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$` (the general-purpose bucket naming rules). A static choice with `allowOther`, fed by the bucket picker. |
| `path` | string | yes | 1 to 1,024 characters: an object key, or a glob in its last segment (`connectors.md` §3.1), with no leading `/`. |
| `addressing` | `"auto"` \| `"path"` \| `"virtual"` | no, default `"auto"` | `auto` means virtual-host style for AWS (no `endpoint`) when the bucket name has no `.`, and path style otherwise. |
| `accessKeyId` | string | yes | 1 to 128 printable ASCII characters. Not a secret: AWS and R2 show it as an identifier. |
| `secretAccessKey` | string, secret | yes | 1 to 1,024 characters. |
| `sessionToken` | string, secret | no | Up to 8,192 characters, for temporary credentials. |

**Addressing** (<https://docs.aws.amazon.com/AmazonS3/latest/userguide/VirtualHosting.html>). Virtual-host style is
`https://<bucket>.s3.<region>.amazonaws.com/<key>`. Path style is `<endpoint>/<bucket>/<key>`. AWS still supports path
style and has postponed its deprecation. Virtual-host style over HTTPS fails for bucket names that contain dots,
because the wildcard certificate doesn't match them, so `auto` uses path style for those. R2's documentation gives only
the account endpoint and doesn't state an addressing style. Flux uses path style there (`auto` with an `endpoint`),
which is what R2 clients are told to configure. MinIO serves path style by default. Section 11 lists the R2 point under
facts to confirm at capture.

**Listing** (<https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html>):

1. Split `path` as `connectors.md` §3.1 does (`splitPath`). The directory part becomes the prefix, with a trailing `/`
   unless it is empty. A plain key (no glob) is listed too, with the key as `prefix`, so its size and time come from
   the listing.
2. `GET /?list-type=2&prefix=<prefix + the glob's literal start>&delimiter=/&max-keys=1000&encoding-type=url`, then
   `continuation-token=<NextContinuationToken>` while `IsTruncated` is `true`. At most 100 pages (100,000 keys), past
   which it is `TOO_LARGE`: "More than 100,000 objects under <prefix>; narrow the path". "The glob's literal start" is
   the last segment's text up to its first `*`, `?`, `[` or `\`. It narrows the listing without changing the match.
3. Keys are URL-decoded (`encoding-type=url`), then matched by the existing `globMatcher` against the part after the
   prefix. Keys ending in `/` (console "folders") and `CommonPrefixes` are never files.
4. The connector takes the newest `LastModified`. A tie goes to the greatest key in code-point order (`pickNewest`). No
   match is `NOT_FOUND`, naming the bucket, the prefix and the pattern.
5. `Size` over the site's limit is `TOO_LARGE` before downloading.

**Downloading.** `GET /<key>` with the signed headers of section 7, streamed to `stage` with `Content-Length` as the
byte count, under the file's own name (the key's last segment). A body that ends at another length than the listed
`Size` is `CONNECT_FAILED`, as for FTP. WordPress resumes across steps with `Range: bytes=<offset>-` and
`If-Match: <ETag>`, which R2 supports (<https://developers.cloudflare.com/r2/api/s3/api/>). A `412` restarts the
download from 0, once.

**Change detection.** `state` is `{ path, size, mtime, etag }`: the joined key, `Size`, `LastModified` in Unix seconds,
and the `ETag` without quotes. All four equal to `previous.state` means unchanged, with no download. Otherwise the
connector downloads and compares the SHA-256, as for files (`connectors.md` §4.1).

**Bucket picker.** `pro/s3/buckets`, `after: ["accessKeyId", "secretAccessKey"]`, plus `endpoint` and `region` when set.
It calls ListBuckets (`GET /` on the endpoint, path style). A `403 AccessDenied` answers no items, with the notice "This
key can't list buckets. Type the bucket name." R2's object-scoped tokens ("Object Read only … in specific buckets") are
the least-privilege choice, and they can't list buckets, so typing stays the normal path for them.

**Errors.**

| Answer | Code and message |
| --- | --- |
| `403 InvalidAccessKeyId`, `403 SignatureDoesNotMatch` | `AUTH_FAILED`: "Check the access key ID, the secret access key and the region". |
| `403 AccessDenied` | `AUTH_FAILED`: "The key can't list or read <bucket>/<prefix>: it needs `s3:ListBucket` and `s3:GetObject` (R2: Object Read)". |
| `403 RequestTimeTooSkewed` | `AUTH_FAILED`: "The server's clock is more than 15 minutes off". |
| `404 NoSuchBucket` | `NOT_FOUND`. |
| `404 NoSuchKey` on download (deleted since the listing) | `NOT_FOUND`. |
| `301 PermanentRedirect`, `400 AuthorizationHeaderMalformed` naming a region | `BAD_CONFIG`: "The bucket is in <region from the body>; set the region". |
| `500`, `503 SlowDown` | Retried after 1 s, then 2 s, while the 120 s allow. Then `CONNECT_FAILED`. |
| Any other `3xx` | `CONNECT_FAILED`. Redirects are never followed. |

Messages quote the XML `<Code>` and `<Message>` through `quoteSafely`. The XML is parsed without DTDs or external
entities.

### 5.2 GraphQL APIs (`graphql`)

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `url` | string | yes | As a URL source's URL (`parseSourceUrl`), checked by the guard of section 3.1. |
| `query` | string | yes | 1 to 65,536 characters: a GraphQL document whose operations are all `query` operations (below). |
| `operationName` | string | no | `^[_A-Za-z][_0-9A-Za-z]*$`, naming a query operation in `query`. Required when the document has more than one operation. |
| `variables` | string | no, default `{}` | A JSON object as text, at most 65,536 characters. It may not set the variables paging sets. |
| `records` | string | yes | A dot path inside `data`, 1 to 256 characters, for example `products.edges`. |
| `paging` | `"none"` \| `"cursor"` \| `"offset"` | no, default `"none"` | A static choice. |
| `cursorVariable` | string | no, default `after` | A variable name. Cursor paging only. |
| `pageInfo` | string | no | A dot path inside `data`. Default: `records` without a final `.edges` or `.nodes`, plus `.pageInfo`. Cursor paging only. |
| `offsetVariable` | string | no, default `offset` | Offset paging only. |
| `sizeVariable` | string | no | When set, sent as `pageSize` on every request. Offset paging only. |
| `pageSize` | integer | no, default `100` | 1 to 10,000. |
| `maxPages` | integer | no, default `100` | 1 to 1,000, with `template-format.md` §10's rule 3 (one more request; records on it is `TOO_MANY_PAGES`). |
| `auth` | `"none"` \| `"bearer"` \| `"header"` | no, default `"none"` | A static choice. |
| `authHeader` | string | with `header` | A header name, by the credential store's rules (`HEADER_NAME`, and not a forbidden header). |
| `token` | string, secret | with `bearer` or `header` | 1 to 4,096 printable characters. `bearer` sends `Authorization: Bearer <token>`; `header` sends `<authHeader>: <token>`. |

**The document.** A small lexer (strings, block strings and comments skipped) reads the top-level definitions. Each
starts with `query`, `mutation`, `subscription`, `fragment` or `{` (a shorthand query). Any `mutation` or `subscription`
is `BAD_CONFIG`: "Flux only reads: the document has a <kind> operation". So is a document with no operation. A GraphQL
GET may only carry queries; POST may carry mutations
(<https://graphql.org/learn/serving-over-http/>), so the connector checks before it sends anything.

**Request** (<https://graphql.org/learn/serving-over-http/>, which follows the GraphQL over HTTP draft,
<https://graphql.github.io/graphql-over-http/draft/>): `POST <url>` with `Content-Type: application/json`,
`Accept: application/graphql-response+json, application/json;q=0.9`, the auth header, and the body
`{"query": …, "variables": {…}, "operationName"?: …}`.

**Paging.**

- `none`: one request.
- `cursor` (the Relay connection spec, <https://relay.dev/graphql/connections.htm>: `pageInfo` has non-null
  `hasNextPage` and a nullable `endCursor`): the first request leaves `cursorVariable` out. Each next request sets it to
  the previous page's `endCursor`. The fetch stops when `hasNextPage` is `false`. A `pageInfo` without a boolean
  `hasNextPage` is `QUERY_FAILED`: "<path>.hasNextPage not found: add pageInfo { hasNextPage endCursor } to the query".
  `hasNextPage: true` with a null or empty `endCursor`, or an `endCursor` already used in this fetch, is
  `QUERY_FAILED`.
- `offset`: `offsetVariable` starts at 0 and grows by the number of records each page returned. The fetch stops on an
  empty page.
- Every page counts toward `maxPages`, the size limit (bytes received over all pages) and the 120 s total.

**Records.** The value at `data.<records>`:

- an array: each item is a record, and must be an object;
- an object with an `edges` array: each edge's `node` (an edge without an object `node` is `QUERY_FAILED`);
- an object with a `nodes` array: the nodes;
- anything else, or missing: `QUERY_FAILED`, naming the path.

The output has every key that appears at the top level of any record, in order of first appearance, on every record,
with `null` where a record lacks it (Wave 1 §3, "every record has every key"). Nested values stay as the server gave
them.

**Responses** (GraphQL spec §7.1: `errors` is "a non-empty list"; a field error gives "a partial result",
<https://spec.graphql.org/October2021/#sec-Response-Format>):

| Answer | Result |
| --- | --- |
| `2xx` with no `errors` and an object `data` | The page. |
| `2xx` with `errors` (even alongside `data`) | `QUERY_FAILED` with the first error's `message` and `path`, and the count of the others. Flux never imports a partial result. Exception: an error whose `extensions.code` is `THROTTLED` is waited out (2 s, 4 s, 8 s while the total allows), then `RATE_LIMITED`. |
| `2xx` with `data` null or missing | `QUERY_FAILED`. |
| `401`, `403` | `AUTH_FAILED`, with the first error message when the body has one. |
| `429` | Wait `Retry-After` (seconds or an HTTP date) when it fits in the total, at most 3 times. Then `RATE_LIMITED`. |
| Another `4xx` with GraphQL `errors` (`application/graphql-response+json` uses `400` for validation errors) | `QUERY_FAILED` with the first message. |
| Another `4xx` without them | `CONNECT_FAILED`: "<host> answered HTTP <status>". |
| `5xx` | One retry after 2 s, then `CONNECT_FAILED`. |
| `3xx` | `CONNECT_FAILED`: redirects aren't followed for a POST. |
| A body that isn't a JSON object | `QUERY_FAILED`: "<host> didn't answer with a GraphQL response (HTTP <status>)". No body text is quoted. |

Quoted messages go through `quoteSafely` and are cut to 500 characters.

**Change detection.** There is no early skip. The output's SHA-256 equal to the last fetch's means unchanged, as for
SQL Server. Section 11 D6 explains why there is no `since` variable.

**Mapping defaults.** The form names `format: "jsonl"`. Nothing else: GraphQL schemas have no common key.

### 5.3 Notion (`notion`)

**API version.** Every request sends `Notion-Version: 2026-12-01`, the current version
(<https://developers.notion.com/reference/versioning>; upgrade guide
<https://developers.notion.com/guides/get-started/upgrade-guide-2026-12-01>). Since `2025-09-03` a database is "a
container for one or more data sources", and rows are queried per data source
(<https://developers.notion.com/reference/retrieve-a-database>). On `2026-12-01`, a query returns only the title unless
`filter_properties` lists every property wanted, and a person's `name` may be `null`.

**Auth and sharing** (<https://developers.notion.com/docs/authorization>). The user creates an internal connection in
Notion's developer portal and copies its API token. Creating one needs a workspace owner. The token gives read access
to nothing until a page or database is shared with the connection: "•••" menu → "Add connections". Each request sends
`Authorization: Bearer <token>`. The form's help says this, and asks for a connection with only "Read content"
(<https://developers.notion.com/reference/capabilities>).

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `dataSource` | string | yes | A UUID, with or without dashes, stored dashed and lower-case. A choice from `pro/notion/data-sources`, with `allowOther` so an ID can be pasted. |
| `content` | boolean | no, default `true` | Fetch each page's content into `_content`. |
| `archived` | boolean | no, default `false` | Include archived pages (`archive_status: "all"`). Pages in the trash are never included. |
| `token` | string, secret | yes | 1 to 1,024 characters. |

**Picker.** `pro/notion/data-sources`, `after: ["token"]`: `POST /v1/search` with
`{"filter": {"property": "object", "value": "data_source"}, "page_size": 100}`, every page
(<https://developers.notion.com/reference/post-search>). Each item is the data source ID, labelled with its title. An
`incomplete` `request_status` adds the notice "Notion listed only part of your data sources; paste an ID if yours is
missing".

**Reading the data source.**

1. Schema: `GET /v1/data_sources/{id}` (<https://developers.notion.com/reference/retrieve-a-data-source>). Its
   `properties` give each property's `id`, `name` and `type`, in the order Notion returns them. `404` is `NOT_FOUND`:
   "The data source isn't shared with this connection: open its database in Notion, ••• → Add connections".
2. Pages: `POST /v1/data_sources/{id}/query` (<https://developers.notion.com/reference/query-a-data-source>), with one
   `filter_properties` query parameter per property ID and the body
   `{"page_size": 100, "archive_status": "active" | "all", "sorts": [{"timestamp": "created_time", "direction": "ascending"}], "start_cursor"?: …}`,
   until `has_more` is `false`. Property IDs are sent as the schema gives them, which may already contain `%XX`
   sequences, and are never encoded twice. A `request_status.type` of `incomplete` (Notion's 10,000-results cap) is
   `TOO_LARGE`: "Notion returns at most 10,000 pages per query; split the database or filter it in a view-specific
   data source". A sort by `created_time` keeps the order stable between fetches.
3. Long values: a `relation` with `has_more: true`, or a `people` value with 25 entries, is read in full from
   `GET /v1/pages/{page_id}/properties/{property_id}`, every page
   (<https://developers.notion.com/reference/page-property-values>). Rich-text mentions past 25 aren't fetched: they
   only shorten the plain text of a very long mention list.
4. Content (when `content` is `true`): `GET /v1/blocks/{page_id}/children?page_size=100`, every page, then the same for
   each block with `has_children`, depth first (<https://developers.notion.com/reference/get-block-children>: "Returns
   only the first level of children"). `child_page` and `child_database` blocks aren't descended. A `synced_block`
   whose `synced_from` names another block reads that block's children instead. A `404` there (the original isn't
   shared) leaves it empty. More than 10,000 blocks in one page is `TOO_LARGE`, naming the page.

**Output keys.** In this order:

1. `_id` (the page ID, dashed), `_url`, `_createdTime`, `_lastEditedTime` (ISO 8601 with `Z`);
2. `_icon` (an emoji string, an attachment object, or `null`), `_cover` (an attachment object or `null`);
3. every property, by name, in schema order;
4. `_content` (HTML, `""` for an empty page), only when `content` is `true`.

A property named like one of the `_` keys gets `_2` added, as repeated headers do (Wave 1 §5.4).

**Property values** (<https://developers.notion.com/reference/page-property-values>):

| Type | Output |
| --- | --- |
| `title`, `rich_text` | The `plain_text` of every item, joined. |
| `number` | number or `null` |
| `select`, `status` | the option's `name`, or `null` |
| `multi_select` | list of option names |
| `date` | `start` only. Date only: `YYYY-MM-DD`. With a time: ISO 8601 in UTC with `Z`. With no offset but a `time_zone`, it is read in that zone. With neither, it is kept without a zone. `end` isn't written; the docs say a range imports its start. |
| `people`, `created_by`, `last_edited_by` | `{ "id", "name", "email" }`, `name` and `email` `null` when Notion gives none (2026-12-01); a list for `people`. Groups give `{ "id", "name", "email": null }`. |
| `files` | list of attachment objects (below) |
| `checkbox` | `true` or `false` |
| `url`, `email`, `phone_number` | string or `null` |
| `formula` | the inner value: string, number, boolean, or a `date` as above; `null` for `unsupported` |
| `relation` | list of page IDs (dashed) |
| `rollup` | `number` or `date` as above; `array`: each item converted by its own type; `null` for `unsupported` or `incomplete` |
| `created_time`, `last_edited_time` | ISO 8601 with `Z` |
| `unique_id` | `"<prefix>-<number>"`, or the number when there is no prefix |
| `verification` | its `state` |
| `place` | `{ "lat", "lon", "name", "address" }` or `null` |
| `button` | `null` |
| any other type | the value as the API gives it |

**Files.** Each file object (<https://developers.notion.com/reference/file-object>) becomes an attachment object:

| Source | `id` | `url` | `filename` | `expiresAt` | `refresh` |
| --- | --- | --- | --- | --- | --- |
| `files` property, `type: "file"` | `notion:f:` + SHA-256 hex of `page_id`, `property_id`, index and `name`, each followed by LF | `file.url` | `name` | `file.expiry_time` | `property:<page_id>:<property_id>:<index>` |
| `files` property, `type: "external"` | `notion:x:` + SHA-256 hex of the URL | `external.url` | `name` | none | none |
| file block (`image`, `file`, `pdf`, `video`, `audio`) | `notion:b:` + SHA-256 hex of `block_id` and the block's `last_edited_time` | the file's URL | `name`, else the URL's last segment | `expiry_time` for `file` | `block:<block_id>` for `file` |
| cover and icon, `type: "file"` | `notion:c:` + SHA-256 hex of `page_id`, `cover` or `icon`, and the URL's last path segment | `file.url` | the URL's last segment | `expiry_time` | `page:<page_id>:cover` or `page:<page_id>:icon` |

Identity follows what the user can change. A property file keeps its media item until its name or position changes. A
replaced file with the same name in the same position isn't downloaded again: the docs say to set `refresh: true` on
the mapping for that case. A block file gets a new identity whenever its block is edited.

**Refresh** (section 3.4). `refreshAttachment` reads the reference:

- `block:<id>` → `GET /v1/blocks/{id}`;
- `property:<page>:<prop>:<index>` → `GET /v1/pages/{page}/properties/{prop}`, item `index`;
- `page:<id>:cover|icon` → `GET /v1/pages/{id}`.

Each answers the new `url` and `expiry_time`. A missing item, or a file that is now external, answers `null`.

**Page content: the block mapping.** The connector writes one HTML string per page. The table is normative on both
platforms, and `notion-blocks` fixtures pin it byte for byte. The HTML uses only tags the EmDash converter knows
(`engine/portable-text.ts`) and that `wp_kses_post` keeps. So EmDash's Portable Text comes from the core's existing
HTML conversion (`format: "html"`), and WordPress stores the sanitised HTML, as `template-format.md` D2 already
defines for `portableText`.

| Notion block | HTML written | EmDash Portable Text (core converter) | WordPress |
| --- | --- | --- | --- |
| `paragraph` | `<p>…</p>`; an empty one is skipped | `normal` block | as written |
| `heading_1` … `heading_4` | `<h2>` … `<h5>` (the entry's title is the page's h1); a toggleable heading's children follow it | `h2` … `h5` | as written |
| `bulleted_list_item` | consecutive items in one `<ul>`, children inside the `<li>` | `bullet` list items, nested by level | as written |
| `numbered_list_item` | consecutive items in one `<ol>`, `start` from `list_start_index` when it isn't 1 | `number` list items | as written |
| `to_do` | in a `<ul>`, text prefixed `☐ ` or `☑ ` | bullet items with the box character | as written |
| `toggle` | `<p>summary</p>`, then its children | paragraphs | as written |
| `quote` | `<blockquote>` holding its text and children | `blockquote` | as written |
| `callout` | `<blockquote><p>` + the emoji icon and a space, when the icon is an emoji + text `</p>` + children `</blockquote>` | `blockquote` | as written |
| `code` | `<pre><code class="language-<lang>">…</code></pre>`: `lang` lower-cased with spaces as `-`, and no class for `plain text`; a caption follows as `<p>` | `code` block with `language` | as written |
| `equation` | `<pre><code class="language-latex">expression</code></pre>` | `code`, language `latex` | as written |
| `divider` | `<hr>` | `break` | as written |
| `image` | `<figure><img src="…" alt="<caption text>" data-flux-attachment-id="…" data-flux-attachment-ref="…" data-flux-attachment-expires="…"><figcaption>caption</figcaption></figure>`; no `figcaption` without a caption; the `ref` and `expires` attributes only for Notion-hosted files | an image block, imported as media (`images: "import"`) with its caption | `<img>` rewritten to the imported attachment; `data-flux-*` removed |
| `video`, `audio`, `file`, `pdf`, external | `<p><a href="url">caption, else name, else url</a></p>` | a linked paragraph | as written |
| `video`, `audio`, `file`, `pdf`, Notion-hosted | `<p>caption, else name</p>`, no link: the link would expire within the hour. Map the `files` property to a `file` field to import files. | a paragraph | as written |
| `bookmark`, `embed`, `link_preview` | `<p><a href="url">caption, else url</a></p>` | a linked paragraph | as written |
| `table`, `table_row` | `<table>` with `<thead>` for a column header row and `<th>` for a row header cell; `merged_cells` ignored | rows flattened to `a \| b` lines (the converter has no table block) | a table |
| `column_list`, `column` | the columns' children in order, with no wrapper | their blocks | their blocks |
| `child_page` | `<p>title</p>` | a paragraph | as written |
| `synced_block` | its (or its original's) children | their blocks | their blocks |
| `tab` | for each tab: `<p><strong>label</strong></p>` + its content | paragraphs | as written |
| `child_database`, `link_to_page`, `breadcrumb`, `table_of_contents`, `template`, `meeting_notes`, `custom_block`, `unsupported`, an HTML `embed.file_upload` | nothing | | |

Rich text, in every block that has it:

- Text is HTML-escaped (`&`, `<`, `>`, `"`). Each LF becomes `<br>`.
- Annotations nest in the fixed order `<a>`, `<code>`, `<strong>`, `<em>`, `<s>`, `<u>`, outermost first. Colours are
  dropped.
- `href` becomes `<a href>` only for `http`, `https` and `mailto`; other schemes keep the text.
- Mentions write their `plain_text`. A `link_preview` mention is a link. An inline `equation` is `<code>`.
- Raw HTML is never passed through.

Notion also has a page-as-Markdown endpoint (`GET /v1/pages/{id}/markdown`,
<https://developers.notion.com/guides/data-apis/working-with-markdown-content>). It wasn't chosen: its "Notion-flavored"
Markdown has custom tags (`<callout>`, `<toggle>`, `<columns>`) that the core's Markdown reader would show as text,
its file URLs carry no stable identity, and pages over about 20,000 blocks are truncated.

**Mapping defaults.** The form's `format` is `"jsonl"`, and its `suggest` is
`{ "key": "_id", "referenceMatch": "key", "html": ["_content"] }`. Every Notion data source is keyed by page ID, a
relation links to entries imported from the related data source, and a content field is mapped as HTML with images
imported. Relations to a data source not shared with the connection don't appear in the schema at all (data source
page), and the docs say so.

**Incremental runs.** `state` is `{ dataSource, content, archived, startedAt, fullAt, stableHash }`, with `content` and
`archived` as 0 or 1.

1. Every fetch reads the schema and lists every page. That costs `ceil(pages / 100) + 1` requests, plus long relations.
   Property changes, computed ones included, so always reach the output.
2. **Content reuse.** Unless a full content refresh is due, the content of a page whose `_lastEditedTime` equals the
   previous output's is copied from the previous output (`readPrevious`, section 3.2). The condition is that its
   `_lastEditedTime` is more than 60 s before the previous fetch's `startedAt`, because Notion's timestamps can be
   minute-rounded. Other pages' content is fetched.
3. **A full content refresh** is due when there is no previous output, `force` is set, `dataSource`, `content` or
   `archived` changed, or 24 hours have passed since `fullAt`. Notion doesn't document whether editing a block moves
   its page's `last_edited_time` (only the page's own "when this page was updated" is defined,
   <https://developers.notion.com/reference/page>). The 24-hour refresh bounds how stale content can get if it doesn't,
   and a run with `force` always fetches everything (section 11 D5).
4. **Unchanged.** `stableHash` is the SHA-256 of the output with every Notion-hosted attachment's `url` and `expiresAt`
   removed, and every `src` and `data-flux-attachment-expires` removed from `_content`. Signed URLs change on every
   read, so the plain SHA-256 would never match. Equal `stableHash` (with the same `dataSource`, `content` and
   `archived`) means unchanged: the previous file is kept, and only `state.startedAt` and `fullAt` move. The links in
   the kept file have expired by the next run, and refresh (section 3.4) covers any new media.

**Rate limits** (<https://developers.notion.com/reference/request-limits>): 180 requests a minute (about 3 a second) on
most plans and 600 a minute on Business and Enterprise. A data source query has its own limit of about 3 a second per
connection, and the workspace limit is shared by all its connections.

- The connector paces itself to at least 350 ms between requests (about 2.9 a second) on every plan.
- On `429` it waits `Retry-After` ("an integer number of seconds", at most 60 for the connection limit), or
  `additional_data.retry_after`, when the wait fits in the total. It does this at most 5 times in a fetch, then gives
  `RATE_LIMITED`.
- A `429` with `public_api_request_blocked` isn't retried: `RATE_LIMITED` with Notion's message.
- `500`, `502`, `503`, `504` and `529` are retried after 1 s, then 2 s. Then they are `CONNECT_FAILED`.

**Capacity.** In 240 s at 350 ms a request, a fetch makes at most about 680 requests. A first fetch with content reads
about 600 short pages. Later fetches read the listing and the changed pages only. A data source past that needs
`content: false` for its first import, or a narrower data source. The docs give this arithmetic. A fetch that runs out
of time says how far it got: "Timed out after 240 s, with the content of 412 of 950 pages read".

**Errors.**

| Answer | Code and message |
| --- | --- |
| `401 unauthorized` | `AUTH_FAILED`: "Notion refused the token". |
| `403 restricted_resource` | `AUTH_FAILED`: "The connection lacks the Read content capability". |
| `404 object_not_found` | `NOT_FOUND`, with the sharing message of step 1. |
| `400 validation_error` | `BAD_CONFIG`, with Notion's message. |
| `409 conflict_error` | Retried once after 1 s, then `CONNECT_FAILED`. |

## 6. Outbound hosts on EmDash

The core declares `network:request:unrestricted`, and Flux Importer Pro is the core's native plugin (Wave 1 §6, D1).
The EmDash docs say what that capability is for and what the platform does with it:

- "`network:request:unrestricted` exists for user-configured URLs. A webhook plugin where the operator types in the
  destination URL needs to reach hosts that aren't in the manifest."
  (<https://docs.emdashcms.com/plugins/creating-plugins/capabilities/>)
- For sandboxed plugins, "the sandbox bridge still accepts only HTTP and HTTPS, blocks known internal hosts and private
  literal addresses, rechecks every redirect, and removes credential headers when a redirect crosses origins" (same
  page). The manifest reference adds that it "deliberately permits any public host"
  (<https://docs.emdashcms.com/plugins/creating-plugins/manifest/>).
- Native code "can also call fetch()" directly; it isn't routed through the bridge
  (<https://docs.emdashcms.com/plugins/creating-plugins/choosing-a-format/>).

So the S3 endpoint and the GraphQL URL are exactly the "user-configured URLs" the capability names. The free URL source
already applies its own guard to them, modelled on EmDash's internal `ssrfSafeFetch` (`sources/net.ts:1-10`), because
native code bypasses the bridge. It also checks resolved addresses, which the bridge's "private literal addresses" rule
doesn't. Wave 3 reuses that guard (section 3.1), so Pro's operator-entered hosts get the same promise as the core's
declared capability: any public host, nothing internal.

Notion uses Wave 1's pinned-host client with one host, `api.notion.com`. Notion's file downloads go through the core's
media fetch, which uses the same guard and allows any public host (`prod-files-secure.s3.us-west-2.amazonaws.com` and
external file hosts). The Pro README's "Outbound hosts" table (Wave 1 Task 11) gains:

| Host | Used by | Why |
| --- | --- | --- |
| `api.notion.com` | Notion | Schema, pages, page properties, block children, search for the picker, and link refresh. |
| The S3 endpoint the user enters | S3 | ListBuckets, ListObjectsV2 and GetObject. Checked by the core's URL guard. |
| The GraphQL URL the user enters | GraphQL | The query. Checked by the core's URL guard. |

## 7. SigV4 with WebCrypto, without an SDK

SigV4 for S3 (<https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html>,
<https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-authenticating-requests.html>):

1. **Canonical request.** The method, the canonical URI, the canonical query string, the canonical headers, the signed
   headers and the hashed payload, joined with LF.
   - The URI encodes every byte except `A-Z a-z 0-9 - . _ ~`, as uppercase `%XX`, with a space as `%20`, and keeps
     `/` inside the object key. S3 paths are encoded once and not normalised.
   - Query names and values are encoded the same way (a `/` is encoded there too), then sorted by name.
   - The headers are `host`, `x-amz-content-sha256`, `x-amz-date`, and `x-amz-security-token` with a session token,
     plus `range` and `if-match` when WordPress resumes. Names are lower-case, sorted, with trimmed values.
   - The payload hash is the SHA-256 of the empty body, `e3b0c442…b855`, for every request Flux makes (all are GETs).
     The same value goes in `x-amz-content-sha256`, which S3 requires.
2. **String to sign.** `AWS4-HMAC-SHA256`, the `x-amz-date` (`YYYYMMDDTHHMMSSZ`), the scope
   `YYYYMMDD/<region>/s3/aws4_request`, and the hex SHA-256 of the canonical request, joined with LF.
3. **Key.** `HMAC("AWS4" + secret, date)`, then the region, `s3` and `aws4_request`.
4. **Header.** `Authorization: AWS4-HMAC-SHA256 Credential=<id>/<scope>, SignedHeaders=<list>, Signature=<hex>`.

WebCrypto provides everything this needs: `crypto.subtle.digest("SHA-256", …)` and HMAC with SHA-256
(`importKey("raw", …, { name: "HMAC", hash: "SHA-256" })`, then `sign`). Node has it as the global `crypto`
(<https://nodejs.org/api/webcrypto.html>), and workerd supports HMAC and SHA-256
(<https://developers.cloudflare.com/workers/runtime-apis/web-crypto/>). EmDash's sandbox runners are workerd isolates
(the Cloudflare Worker Loader, or `workerd` on Node), so the same code would also sign inside the sandbox. Pro doesn't
run there, though (Wave 1 D2): it runs on Node and in the Workers bundle, and both have `crypto.subtle`. A sandboxed
plugin couldn't stream an S3 object anyway, because `ctx.http.fetch()` buffers bodies with an 8 MiB limit (capabilities
page). The signer lives in `@fluximporter/connectors/api` with no `node:` import, and the `s3-sigv4` vectors pin it on
both platforms. WordPress signs with `hash_hmac('sha256', …, true)` and `hash('sha256', …)`.

## 8. WordPress equivalents

| EmDash | WordPress free | WordPress Pro |
| --- | --- | --- |
| `ProviderContext.fetch`, `createExtensionFetch` (3.1) | `Sources/Url/GuardedHttp.php`; `WpHttpTransport` gains a method and body | |
| `readPrevious` (3.2) | `FetchStepInput::previousFile()`, set by `FetchRunner` | |
| `SourceProvider.totalMs` (3.3) | `Sources/Provider/DeclaresLimits.php`; `FetchRunner` | |
| `refreshAttachment`, `expiresAt`, `<img>` attributes (3.4) | `Sources/Provider/RefreshesAttachments.php`; `Media/Attachment.php` (Wave 1) gains the two keys; `Media/HtmlImages.php` reads and strips the attributes; `Media/AttachmentRefresher.php` (the per-job cache and cap); `Media/RecordMedia.php` calls it | |
| Static choice options, `allowOther` (3.5); `suggest.html` (3.6) | `ProviderForm.php`, `ProviderFields.jsx`, `FieldMappingSuggester.php` | |
| `s3` | | `src/Connectors/S3/` (`SigV4`, `S3Client`, `S3Listing`, `S3Provider`, `S3Step`, `S3Pickers`) |
| `graphql` | | `src/Connectors/GraphQl/` (`GraphQlDocument`, `GraphQlClient`, `GraphQlProvider`, `GraphQlStep`) |
| `notion` | | `src/Connectors/Notion/` (`NotionClient`, `NotionProperties`, `NotionBlocks`, `NotionProvider`, `NotionStep`, `NotionPickers`) |

- **Steps.** Each connector keeps its position in the cursor, as Wave 1 §7 describes: S3's listing token, or its
  download offset with the ETag; GraphQL's page variables and the records written so far; Notion's query cursor, its
  queue of pages still needing content, and the block stack of the page in progress. Rate-limit waits cross steps
  through `retryAt`, as in Wave 1.
- **Version gate.** WordPress Pro adds the three providers only when the free plugin has `GuardedHttp`,
  `DeclaresLimits` and `RefreshesAttachments`. An older free plugin keeps what it had, and Pro's notice asks for the
  update (the `oldFreePluginNotice()` pattern).
- **XML.** S3 listings are read with `XMLReader`, with `LIBXML_NONET` and no entity substitution.

## 9. Tests: emulators and recorded responses

Automated tests never use a live account (programme call 4).

### 9.1 Recorded exchanges

The Wave 1 layout, `exchange.json`, is `{ config, secrets, previous?, now, requests: [{ method, host, path, query, response: { status, headers, body } }] }`. Wave 3 adds optional fields, which the shared `replay` helpers on both platforms learn:

- `requests[].headers`: lower-case names, each compared exactly. This pins SigV4's `authorization`, `x-amz-date`,
  `Notion-Version`, `content-type`, and the GraphQL auth header.
- `requests[].body`: compared as parsed JSON (GraphQL bodies, Notion query bodies).
- `response.bodyFile`: a file in the case folder for binary bodies (S3 objects).
- `previousFile`: a previous staged output (`previous.jsonl`) that `readPrevious` / `previousFile()` answers.
- `refresh`: `{ "ref": "<refresh>", "expected": { "url", "expiresAt" } | null }` for a `refreshAttachment` case.

### 9.2 Emulators

- **S3: MinIO in Docker.** A separate compose project, `packages/connectors/test/servers/api/compose.yaml`
  (`flux-connectors-api-test`), so Wave 2's database services don't collide with it. MinIO is pinned by digest and
  bound to `127.0.0.1:9400`. A setup container creates the bucket `flux-test` and uploads the fixtures, in a set order
  with gaps, so their `LastModified` values differ. The Docker tests run the real connector against it (path style,
  region `us-east-1`):
  - a key, and the newest of a glob;
  - an unchanged second fetch;
  - a wrong secret (`AUTH_FAILED`), a missing bucket (`NOT_FOUND`), and an object over a small `maxBytes` (`TOO_LARGE`);
  - more than 1,000 keys under one prefix, so the listing pages.
- **GraphQL: a local reference server.** `packages/connectors/test/servers/graphql/server.mjs` serves a schema over
  fixture data with the reference packages `graphql` and `graphql-http`. Vitest's `globalSetup` starts it on an
  ephemeral port (`listen(0)`), so no fixed port is used. It offers a Relay `products` connection, an offset `items`
  list, a field that raises an error, a bearer-token check and a `THROTTLED` mode.
- **Notion: recorded exchanges only.** There is no official emulator. The exchanges are written from the API reference
  pages cited in section 5.3, using version `2026-12-01` shapes.
- **WordPress.** Unit tests replay the same shared exchanges through a transport fake. The integration tests against
  MinIO and the GraphQL server run under wp-env when `FLUX_TEST_S3_ENDPOINT` and `FLUX_TEST_GRAPHQL_URL` are set, and
  skip with a message otherwise. They reach the host through the Docker bridge gateway, and wp-env's `local`
  environment type lets the guard allow it.

Ports used: `127.0.0.1:9400` (MinIO), and ephemeral ports for the GraphQL server. None of 4392, 4396, 4397 or 8890-8898
is used.

## 10. Articles

Six guides, after the release is live, under `src/content/docs/guides/`. Each follows the programme design and the
guides design: the keyword check first, real screenshots and animations only, a top and an end `GuideCTA`, and links
to the docs page, `/pricing/` and the other platform's article.

| Slug (the keyword check may change it) | Angle | Free first |
| --- | --- | --- |
| `import-files-from-s3-r2-into-emdash` | Pick up the newest export from a bucket on a schedule, on Workers too | The free plugin reads any file URL, including a public or pre-signed bucket URL; Pro lists a private bucket and picks the newest match |
| `import-files-from-s3-r2-into-wordpress` | The same for WordPress | As above |
| `import-graphql-api-into-emdash` | Products from a GraphQL API with cursor paging (mock.shop, Shopify's public mock storefront) | The free URL source pages GET JSON APIs; GraphQL needs POST with a query |
| `import-graphql-api-into-wordpress` | The same for WordPress | As above |
| `import-notion-database-into-emdash` | A Notion database as a content source: properties to fields, pages to Portable Text, images imported | A CSV export from Notion works with the free plugin, without content or images |
| `import-notion-database-into-wordpress` | The same, with pages to post content | As above |

**Owner accounts for article capture only** (no automated test uses them):

- **Notion.** A workspace where the owner can create an internal connection, its API token, and a demo database with
  every common property type and pages with images, toggles, code and a table, shared with the connection.
- **R2.** A bucket with a few exports, and an R2 API token with "Object Read only" on that bucket, giving its Access
  Key ID and Secret Access Key. An "Admin Read only" token is optional, only to show the bucket picker listing.
- **GraphQL.** None. `https://mock.shop/api` answered a Relay `products(first: 2)` query with `pageInfo` and image
  URLs, without auth, on 2026-12-22. `https://swapi-graphql.netlify.app/graphql` is the fallback; its `allFilms`
  connection paged on the same day.

## 11. Deviations

- **D1. Hosts the user types follow the URL source's guard, not `connectors.md` D7.** D7 lets connector hosts be private
  or loopback, because an admin enters them. It was written for FTP, SFTP and SQL Server over raw TCP. S3 and GraphQL
  are HTTP to a URL the user types: the case the core's guard exists for, where cloud metadata endpoints are the
  classic target. EmDash's own meaning for `network:request:unrestricted` is "any public host" (section 6).
  *Recommendation:* public only, private in development (section 3.1). If a customer needs a MinIO on their LAN, add
  an operator-side allowlist later: an option in `astro.config` on EmDash, or a `wp-config.php` constant on WordPress.
  It would be set by whoever deploys the site, never in the admin.
- **D2. Notion's fetch total is 240 s, not 120 s** (`connectors.md` §6; Wave 1 D6 kept 120 s for its API
  connectors). Notion's rate limit makes 120 s too short for a first fetch with content. *Recommendation:* the
  provider-declared total of section 3.3, capped at 270 s for Node's 300 s request timeout, with content reuse keeping
  later fetches short.
- **D3. More free-core change than "only where the contract needs it."** The six additions of section 3 are all
  dormant without Pro, and each is part of the shared contract (sections 4.1 and 4.2). The alternatives were worse: a
  copy of the SSRF guard in Pro, which could drift; no content reuse; no way to download expired Notion files.
  *Recommendation:* accept.
- **D4. The bucket picker can't always list buckets.** The programme design promises pickers, "bucket" included.
  ListBuckets needs account-level permission, and R2's least-privilege "Object Read only" tokens are scoped to buckets.
  *Recommendation:* the picker lists when it can and otherwise asks for the name, with `allowOther` (sections 3.5 and
  5.1).
- **D5. Notion incremental runs aren't exact.** Notion doesn't document whether block edits move a page's
  `last_edited_time`, and timestamps may be minute-rounded. *Recommendation:* reuse content only for pages whose
  timestamp is unchanged and older than the previous fetch by more than 60 s, refresh all content every 24 hours, and
  always refresh with `force` (section 5.3). Property changes are never stale.
- **D6. GraphQL has no incremental runs.** A generic `since` variable would produce partial feeds, which the
  missing-entries rules refuse for paged sources (`template-format.md` §10). *Recommendation:* unchanged by output
  hash, as for SQL Server. A schema that supports it can filter in the query itself.
- **D7. Notion content becomes Portable Text through HTML.** Building Portable Text directly would keep more meaning:
  callouts, toggles and colours. But it would need a second mapping per platform and a custom block schema the site
  may not have. *Recommendation:* one shared HTML mapping, converted by the core's existing, tested HTML conversion.
  Direct Portable Text can come later, if EmDash sites adopt custom blocks for it.

## 12. Facts this design relies on

| # | Fact | Status |
| --- | --- | --- |
| F1 | Notion `2026-12-01` is current; queries need `filter_properties`; person `name` may be `null`. | From the versioning page and the upgrade guide (2026-12-22). |
| F2 | Notion-hosted file URLs last one hour and carry `expiry_time`. | File object page. |
| F3 | Block edits move the page's `last_edited_time`. | **Unverified.** The design doesn't depend on it (D5). |
| F4 | R2 accepts path-style requests on the account endpoint. | **Not stated in R2's docs.** Proven at article capture. If R2 refuses, the docs tell R2 users to set `addressing: "virtual"`; the code supports both. |
| F5 | `crypto.subtle` HMAC-SHA-256 and SHA-256 work in Node and workerd. | Node and Cloudflare docs; the `s3-sigv4` vectors run in `pnpm test:cf` (Task 7). |
| F6 | Workers Paid allows 10,000 subrequests per invocation; Free allows 50 (<https://developers.cloudflare.com/workers/platform/limits/>). | Docs. A Notion first fetch with content can make about 680 requests, so on Workers it needs the Paid plan. The docs say so. |
| F7 | `mock.shop` answers Relay product queries without auth. | Checked 2026-12-22. Not used by any test. |

## 13. Owner actions

- **Accounts for article capture** (section 10): a Notion workspace and an internal connection token; an R2 bucket and
  an R2 API token. No GraphQL account is needed.
- **Releases.** The go for each publish: the next minor of `@fluximporter/emdash` and Flux Importer for WordPress (the
  free-core additions), of `@fluximporter/emdash-pro`, and of Flux Importer Pro for WordPress. Wave 3 releases after
  Wave 2, so the numbers are fixed at release prep. The licence service doesn't change.
- **Search Console.** Request indexing of the six articles after they publish.
- **D1-D7.** Accept or overrule.

## 14. References

- Programme design: `docs/superpowers/specs/2026-12-22-pro-integrations-design.md`; Wave 1:
  `docs/superpowers/specs/2026-12-22-pro-integrations-wave-1-design.md`.
- EmDash capabilities: <https://docs.emdashcms.com/plugins/creating-plugins/capabilities/>; manifest:
  <https://docs.emdashcms.com/plugins/creating-plugins/manifest/>; formats:
  <https://docs.emdashcms.com/plugins/creating-plugins/choosing-a-format/>.
- AWS SigV4: <https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html>; S3 SigV4:
  <https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-authenticating-requests.html>; ListObjectsV2:
  <https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html>; ListBuckets:
  <https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListBuckets.html>; virtual hosting:
  <https://docs.aws.amazon.com/AmazonS3/latest/userguide/VirtualHosting.html>.
- R2 S3 API: <https://developers.cloudflare.com/r2/api/s3/api/>; R2 tokens: <https://developers.cloudflare.com/r2/api/tokens/>;
  R2 S3 setup: <https://developers.cloudflare.com/r2/get-started/s3/>.
- WebCrypto: <https://nodejs.org/api/webcrypto.html>, <https://developers.cloudflare.com/workers/runtime-apis/web-crypto/>.
- Workers limits: <https://developers.cloudflare.com/workers/platform/limits/>; Node request timeout:
  <https://nodejs.org/api/http.html#serverrequesttimeout>.
- GraphQL over HTTP: <https://graphql.org/learn/serving-over-http/>, <https://graphql.github.io/graphql-over-http/draft/>;
  GraphQL response format: <https://spec.graphql.org/October2021/#sec-Response-Format>; Relay connections:
  <https://relay.dev/graphql/connections.htm>.
- Notion: versioning <https://developers.notion.com/reference/versioning>; upgrade guide 2026-12-01
  <https://developers.notion.com/guides/get-started/upgrade-guide-2026-12-01>; authorization
  <https://developers.notion.com/docs/authorization>; capabilities <https://developers.notion.com/reference/capabilities>;
  retrieve a data source <https://developers.notion.com/reference/retrieve-a-data-source>; query a data source
  <https://developers.notion.com/reference/query-a-data-source>; search <https://developers.notion.com/reference/post-search>;
  page <https://developers.notion.com/reference/page>; page property values
  <https://developers.notion.com/reference/page-property-values>; block <https://developers.notion.com/reference/block>;
  block children <https://developers.notion.com/reference/get-block-children>; file object
  <https://developers.notion.com/reference/file-object>; request limits <https://developers.notion.com/reference/request-limits>;
  Markdown <https://developers.notion.com/guides/data-apis/working-with-markdown-content>; changelog
  <https://developers.notion.com/page/changelog>.
