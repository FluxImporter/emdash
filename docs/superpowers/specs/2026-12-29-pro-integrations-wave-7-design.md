# Pro integrations, Wave 7: design appendix

Date: 2026-12-29. Appendix to `docs/superpowers/specs/2026-12-22-pro-integrations-design.md` (the programme design),
whose "Calls made for the builder" bind this document. Wave 7 builds seven of the integrations the site lists as
"Vote", each in Flux Importer Pro on EmDash and WordPress, plus one free-core piece they share:

1. **Authenticated media downloads** (free cores, first): a source's provider can supply the `Authorization` header for
   downloading a record's media from the source itself.
2. **Odoo**, **Akeneo**, **Webflow**, **Drupal** (JSON:API for 9 to 12, plus a Drupal 7 recipe), **HubSpot** (reduced:
   blog posts, HubDB, CRM objects), **Oracle** (a node-oracledb Thin engine; Relay on Workers and WordPress), and **cloud
   drives** (Google Drive with a service account; Dropbox and OneDrive with the generic `oauth2-code` profile).

Plan: `docs/superpowers/plans/2026-12-29-pro-integrations-wave-7.md`.

**Sources.** The scope comes from the owner's rulings of 2026-12-29 (`.superpowers/sdd/integrations/wave-7/progress.md`,
"Scope rulings"), which are binding. The provider facts come from three research reports in the same folder,
`research-erp-pim.md` (cited "R-ERP §"), `research-crm-cms.md` ("R-CMS §") and `research-data-storage.md` ("R-DATA §"),
and from official provider pages read on 2026-12-29, linked where used. Nothing here is a guess: a fact that neither the
research nor an official page settles is listed in section 10 with a spike or a design that doesn't depend on it.

Where this document disagrees with the brief or the research, it says so in section 11, "Deviations". The decisions a
builder would otherwise have to make are listed in section 15, "Calls made".

## 1. Summary of the decisions

| Topic | Decision | Section |
| --- | --- | --- |
| The shared piece | A new, optional provider hook, **`downloadHeaders`**, answers an `Authorization` header for one origin. The core calls it only for attachments (and HTML images) that the connector marked **`auth: "source"`**, at most once per origin per import batch, sends the header only to that origin, and never stores, logs or shows it. `refreshAttachment` stays as it is. | 3, D1 |
| WordPress transport | WordPress free already downloads media through its own guarded fetcher (`Media\MediaFetcher` over `WpHttpTransport`, which calls `wp_remote_request` with the address pinned), not `download_url()`. It keeps that transport and gains the header. It doesn't move to `wp_safe_remote_get`, which would lose the pin, the separate headers deadline and the private-network rule of development sites. | 3.5, D2 |
| Redirects | The media fetcher's redirect rules don't change (each hop guarded, at most 5). An authenticated download sends the header on the first URL's origin only: it is dropped at the first hop to another origin and never added again, as the URL source already does for its credential header. | 3.5, D3 |
| Odoo | A connector over JSON-2 (Odoo 19+) or JSON-RPC (16 to 18), chosen from `/web/version`. Products with variants, blog posts and events, published records only, so images are public URLs and need no core change. | 4.1 |
| Akeneo | A connector over the REST API with a password-grant token fetched per run inside the connector, as Ghost signs its JWT. Product models become records with their variant products as a child array; media files use the shared piece. | 4.2 |
| Webflow | A connector over Data API v2 with the customer's site token, live items (staged later, `connectors.md` D62), one collection per source, a US/EU region choice. No Marketplace app. | 4.3 |
| Drupal | A connector over JSON:API (Drupal 9 to 12). Private files use the shared piece. Drupal 7 gets a docs page and two sample queries on the existing MySQL connector, tested against a Drupal 7 schema fixture. | 4.4 |
| HubSpot | A connector with three modes (`blog`, `hubdb`, `crm`) on the v3 paths with a service key or legacy private-app token, or none for a public HubDB table. No OAuth, no push. | 4.5 |
| Oracle | A new `SqlEngine` (`oracle`) on node-oracledb in Thin mode: direct on EmDash on Node, through Relay on Workers and on WordPress. Oracle Database 12.1 and later. | 4.6 |
| Cloud drives | Three file connectors (`google-drive`, `dropbox`, `onedrive`) shaped like S3: the newest file matching a path or glob, staged byte for byte for the existing parsers, streamed with its listed length. | 4.7 |
| Presets | `odoo.json` (three variants), `akeneo.json`, `webflow.json`, `drupal.json`, `hubspot.json`. None for Oracle or the drives, whose output is a query's rows or a file. | 7 |
| Open facts | Three spikes. HubSpot's page sizes (S2, a desk check) is done: only documented defaults are used. The Google Drive `alt=media` redirect (S1) and Webflow's Starter plan and locale IDs (S3) are live checks deferred to article capture, when the owner provides the accounts (ruling, 2026-12-29). No train waits for them: each is designed to work whatever they find. | 10 |
| Releases | Two release groups (decided 2026-12-29): R1, the five trains that need no core change (Odoo, Webflow, HubSpot, Oracle, drives), and R2, the core piece with Akeneo and Drupal. Pro Wave 7 work stacks on `emdash-pro-wave-7` (cut from `emdash-pro-wave-6`), with R2's Pro work on `emdash-pro-wave-7-r2` above it, until Wave 6 is on Pro's `main`. | 3.7, 12, 14 |

## 2. What Wave 7 takes from earlier waves

| Piece | Used for | Where defined |
| --- | --- | --- |
| API records: JSON Lines, every key on every record, typed values, attachment objects, linked records as IDs | Odoo, Akeneo, Webflow, Drupal and HubSpot output | `connectors.md` §3.3; Wave 1 §3 |
| Attachment objects in `image` and `file`, keyed by `id`; `expiresAt`/`refresh` and `refreshAttachment` | The new `auth` key sits beside them | `template-format.md` §12.2; Wave 3 §3.4; `connectors.md` D16 |
| `data-flux-attachment-*` on `<img>` in HTML | The core reads them; Wave 7 connectors write none in HTML and neutralise any that arrive from upstream (section 4) | `template-format.md` §12.2 |
| Wave 6's metadata keys (`_id`, `_type`, `_locale`, `_createdAt`, `_updatedAt`, `_publishedAt`) and the count-plus-newest change check with a 24-hour full fetch | Odoo, Akeneo, Webflow, Drupal, HubSpot | `connectors.md` §3.3, §4, D36; Wave 6 §4.5 |
| Pinned-host `apiClient`, `ApiDeadline`, `jsonlRecords`, `replay`, `quoteSafely`; WordPress `ApiHttp`, `HostGuard`, `JsonlWriter`, `Backoff`, `StepClock` | Webflow, HubSpot, Google Drive, Dropbox, OneDrive | Wave 1 Tasks 8 and 15 |
| The core's guarded fetch (`ProviderContext.fetch`, `guardedFetch`), Pro's `openClient` / WordPress `OpenHttp` | Odoo, Akeneo and Drupal base URLs, OneDrive's download URL | Wave 3 §3.1; `connectors.md` D15 |
| Choice fields, pickers (`PickerInputLike`, `PickerAnswer`), `format`, `suggest` (`key`, `referenceMatch`, `html`, `translationOf`) | Every source form | `connectors.md` §2.8; Wave 6 §3.2 |
| Child arrays and `children` maps | Odoo variants, Akeneo variant products | `template-format.md` §13; `connectors.md` §3.3 |
| Presets with `sources` and variants with `requires` | The five presets | `docs/shared/presets/README.md`; Wave 6 §3.1 |
| OAuth credentials (`oauth2-client`, `oauth2-code`, `generic` profile), token sources, the `credential` form field | Dropbox, OneDrive, Drupal's optional OAuth | `connectors.md` §2.8, §10 |
| Google service-account JWT (`google-auth.ts`, `GoogleAuth.php`) | Google Drive | `connectors.md` §2.6 |
| S3's file pipeline: `files.ts` (`pickNewest`, `isUnchanged`, `contentTypeFor`, `tooLarge`), `glob.ts`, `{path,size,mtime,etag}` state, known-length streaming, WordPress `S3Step`'s resumable `Range` download | The three drives | `connectors.md` §2.9, §3.1 |
| The SQL engine abstraction (`SqlEngine`, `SqlSession`, watermark check), JSON Lines bytes, Relay config and serving, WordPress `RelaySetup` | Oracle | `connectors.md` §2.4, §2.12, §3.2, §4, §8 |

## 3. The shared piece: authenticated media downloads

### 3.1 Why a new hook, and not headers on `refreshAttachment`

The research proposed letting `refreshAttachment` also return headers, with each such attachment carrying an
`expiresAt` in the past so the core always asks first (R-ERP, summary). That works for one file, but not for a catalogue:

- **The cap.** Refreshes are capped at 1,000 per job (`MAX_REFRESHES_PER_JOB`, `template-format.md` §12.2 step 4). An
  Akeneo import of 5,000 products with one image each needs 5,000 different references, so most images would fail.
- **The cost.** One refresh per file means one provider call per file. For Akeneo each call is a token request, so every
  image would cost two requests.
- **What actually varies.** Akeneo, Business Central and Salesforce all download from a URL that is known at fetch time
  and never changes (`/api/rest/v1/media-files/{code}/download`, BC's `pictureContent`, Salesforce's
  `richTextImageFields`, R-ERP §1.1 and §4.1, R-CMS §4.2). What they need is a bearer token for one host, valid for about
  an hour. That is one answer per origin, not one per file.
- **No fake expiry.** An `expiresAt` in the past is a lie in the staged file, which a user reads in the sample.

So the core gains a second, separate hook, `downloadHeaders`, asked once per origin per import batch. `refreshAttachment`
keeps its meaning (a new URL for an expiring link) and its cap. An attachment may use both: a fresh URL first, then the
header for that URL's origin.

### 3.2 The attachment key `auth` and the HTML attribute

`template-format.md` §12.2 gains one optional attachment key and one HTML attribute (a new §12.3, "Wave 7: attachments
that need the source's credentials"):

| Where | Name | Type | Rule |
| --- | --- | --- | --- |
| Attachment object | `auth` | the string `"source"` | The file's URL needs the source's credentials. Any other value, or another type, is ignored as if absent (as a bad `expiresAt` is): the download runs without a header and fails on its own if the server refuses it. |
| `<img>` in HTML | `data-flux-attachment-auth` | `source` | The same, for an image that also has `data-flux-attachment-id` (without the id it counts for nothing, as `data-flux-attachment-ref` doesn't). Removed from what is stored, as the other `data-flux-*` attributes are. |

- `auth` doesn't change the media identity (`a` plus the SHA-256 of `id`), so a file already in the media map is reused
  without any request, as today.
- `media-cases.json` gains three cases (section 3.9).
- Connectors write `auth` after `refresh`, so the key order is `id`, `url`, `filename`, `type`, `size`, `width`, `height`,
  connector extras, `expiresAt`, `refresh`, `auth`. Each connector section names its exact order.

### 3.3 The hook

**EmDash** (`packages/emdash/src/sources/provider.ts`):

```ts
/** What `downloadHeaders` is given: the job's source's config, secrets and token sources, as `fetch` gets them. */
export interface DownloadHeadersInput {
	config: Readonly<Record<string, unknown>>;
	secrets: Record<string, string>;
	/** One token source per OAuth `credential` field, as `ProviderFetchInput.tokens`. */
	tokens: Readonly<Record<string, TokenSource>>;
	context: ProviderContext;
	/** The download URL's origin, as `new URL(url).origin` writes it: "https://pim.example.com". */
	origin: string;
	/** True only on the core's one re-ask after a `401`: drop any cached token (`invalidate()`) before answering. */
	fresh: boolean;
	now: () => number;
}
/** The header for one origin; `expiresAt` (ISO 8601) when the credential stops working. */
export interface DownloadHeaders {
	authorization: string;
	expiresAt?: string;
}
// SourceProvider gains:
downloadHeaders?(input: DownloadHeadersInput): Promise<DownloadHeaders | null>;
```

`registerProvider` refuses a `downloadHeaders` that isn't a function, as it does for `refreshAttachment`.

**WordPress** (`src/Sources/Provider/SuppliesDownloadHeaders.php`, free):

```php
interface SuppliesDownloadHeaders
{
    /**
     * @param array<string, mixed>       $config  The source's config, as parseConfig returned it.
     * @param array<string, string>      $secrets Each credential config.credentials names, by its secret's name.
     * @param array<string, TokenSource> $tokens  One token source per OAuth credential field.
     * @param string                     $origin  The download URL's origin: scheme, lower-cased host, and port when not the default.
     * @param bool                       $fresh   True only on the core's one re-ask after a 401: drop any cached token first.
     * @return array{authorization: string, expiresAt?: string}|null
     */
    public function downloadHeaders(array $config, array $secrets, array $tokens, string $origin, bool $fresh = false): ?array;
}
```

**The provider's duty.** It answers `null` for any origin that isn't the source's own (the base URL the user typed, or
the API host it pins). It checks the licence first, as `fetch` and `refreshAttachment` do. It may make requests (Akeneo's
token request) through the same guarded fetch its `fetch` uses.

**Which source.** The hook belongs to the source the job's data comes from: the job's feed source when it has one,
else its source (`feedSourceId ?? sourceId`), exactly as Wave 3's refresher picks it (`batchRefresher`,
`engine/refresh.ts`).

**Tokens for later providers.** `downloadHeaders` gets the source's OAuth token sources, which `refreshAttachment`
doesn't (`plugin/sources.ts`: "refreshing a link gets no token in Wave 5"). That is what Business Central
(`oauth2-client`) and Salesforce (`oauth2-client` or `oauth2-code`) need in Wave 8: `Bearer` plus the token source's
`get()`, and `invalidate()` after a `401`. Wave 7 builds the token sources for the job the same way the fetch does, on
each platform:

- **EmDash:** `tokenSourceOf(deps, name, stored, deadline)` with `wait: false` (a held lock throws at once, as on
  WordPress) and the header calls' allowance, `HEADER_TOKEN_ALLOWANCE_MS = 20_000` (a 15 s token request and a 5 s
  write margin, where a fetch has 30 s and 10 s; the 15 s also cuts off the token request). They are built for each
  header call. The first header call of a batch gets the wall-clock deadline `now() + max(mediaDeadline - monotonic(),
  HEADER_TOKEN_ALLOWANCE_MS + HEADER_TOKEN_MARGIN_MS)`, with `HEADER_TOKEN_MARGIN_MS = 2_000` for the time the call
  spends before the threshold check; later calls get the media deadline. Each is capped at the batch's lease deadline,
  `cache.leaseDeadline` (the lease's end less `LEASE_MARGIN_MS`). So with the default 4 s budget (lease deadline 24 s
  after the batch starts) an expired token is refreshed on the batch's first header call, and a refresh never outlasts
  the lease. A provider whose fetch would throw
  `proRequired()` because the source has tokens but `context.oauth` is missing (Pro inactive) gets no call: the
  authoriser answers `null` for it.
- **WordPress:** the token sources `FetchRunner::inputs()` builds for a fetch, built the same way for the step, with
  `DownloadAuthoriser::TOKEN_ALLOWANCE_SECONDS = 20` (15 s request, 5 s margin) and, from the step clock, the deadline
  `max(step's media deadline, now + 20 s + 2 s)` (`TOKEN_MARGIN_SECONDS = 2`) for the step's first header call and the
  media deadline for later ones, each capped at the step's stop point (its lease's end less `LEASE_MARGIN_SECONDS`).
  `OAuthTokenSource`'s deadline is a constructor argument, so they are built for each header call. `OAuthTokenSource`
  already yields on a held lock (`ProviderError::waiting`). Its `TOKEN_REQUEST_SECONDS` only feeds the threshold: the
  token request's own 30 s is Flux Importer Pro's (`TokenRequests::TOKEN_REQUEST_SECONDS`). `OAuthProtocol`'s
  signatures don't change (an older Pro's `Protocol` implements them and would fail to load against a new parameter).
  Instead the free plugin adds a separate optional interface, `TimeLimitedOAuthProtocol`, with `refreshWithin(...,
  int $timeoutSeconds)` and `clientCredentialsWithin(..., int $timeoutSeconds)`. A header call's token source uses
  them, passing 15, when its protocol is an `instanceof` that interface, which a newer Pro's is; otherwise it calls
  `refresh()` and `clientCredentials()` as a fetch does. With an older Pro a header call's token request can then run
  30 s, past the 20 s allowance; at worst that costs a deferral, which is accepted.

**`fresh`.** The core calls with `fresh: true` only on its one re-ask per origin per batch, after the provider's header
got a `401` from that origin. The provider drops whatever it would reuse first (`invalidate()`, or its own cached
token); otherwise the re-ask would answer the same rejected token (fix round 1).

### 3.4 When the core asks, and how long it keeps the answer

Amended by the contract's first review (emdash PR #221, fix round 1): `fresh`, the token sources' deadline and
`wait: false`, the clock-driven deferral, the final hop's origin, refused origins and their refresh, the 60 s reuse
lead, the character set, and one sentence per status; by its second review (fix round 2): the token margin, the lease
deadline as the cap, token sources built per call, and a deferral keeping nothing of the error. `template-format.md`
§12.3 holds the same text.

For each media download in a real run (never a dry run, which downloads nothing, and never a rollback):

1. The request must be a miss (not in the media map, or a hit with `refresh: true`) and carry `auth: "source"`.
   Anything else downloads as today, with no header.
2. If Wave 3's refresh applies before the download (`expiresAt` close, `refresh` set), the fresh URL comes first.
3. The core takes the URL's origin and asks the job's authoriser for it:
   - the authoriser belongs to the batch (EmDash) or the step (WordPress), like the job's refresher;
   - it answers from its cache when it has a header for that origin whose `expiresAt` is absent or more than 60 s
     away (`HEADER_REUSE_LEAD_MS = 60_000`, `DownloadAuthoriser::REUSE_LEAD_SECONDS = 60`; exactly 60 s asks again).
     A header is used once for the download it was asked for whatever its `expiresAt`; only a reuse checks it. 60 s is
     the token sources' own refresh lead (`OAUTH_TOKEN_SKEW_MS`, `OAuthTokenSource::SKEW_SECONDS`), and a download
     takes at most 30 s;
   - otherwise it calls the provider once, with `fresh: false`, and caches the outcome for the batch, `null` included.
     A thrown error and a malformed answer are both cached as `null`: only the outcome is kept, never the error or its
     message (which could quote a secret). So a provider that keeps failing costs one call per origin per batch, not
     one per file (as Wave 3's `cachedRefresher` caches a thrown error as `null`).
   - **The exceptions: a token source that can't answer now.** The record is deferred (`MediaDeferred`, as a refresh
     that runs out of time defers it), nothing is cached, nothing is downloaded, and the next batch or step asks again,
     when the provider's token source:
     - finds its refresh lock held by another request. It yields at once on both cores: on WordPress
       `OAuthTokenSource::get()` throws `ProviderError::waiting(retryAt)`; on EmDash the authoriser builds its token
       sources with `wait: false`, so `get()` throws at once instead of waiting up to 90 s on the lock;
     - or refuses to start a refresh because its deadline leaves too little time for a token request (EmDash's
       `refreshTooLate`, WordPress's `OAuthTokenSource::checkTimeLeft()`). That error is never cached as `null`.

     Pro connectors let these errors pass through unchanged, and each core tells them apart from the provider's other
     failures by a marker its token source sets (Tasks 6 and 7). A deferral keeps nothing of the error: not its message,
     which may quote a token, in the field, the log or the record.
   - **The token sources' allowance and deadline.** The token sources a header call uses have a shorter token-request
     allowance than a fetch's: a 15 s token request and a 5 s write margin, 20 s in all (`HEADER_TOKEN_ALLOWANCE_MS =
     20_000` on EmDash, `DownloadAuthoriser::TOKEN_ALLOWANCE_SECONDS = 20` on WordPress), so they refuse a refresh only
     with less than 20 s to their deadline, not 40 s, and the token request itself is cut off after 15 s (on WordPress
     by a Flux Importer Pro whose protocol implements `TimeLimitedOAuthProtocol`, `connectors.md` §3.6). They are built
     for each header call, with that call's deadline. The first header call of a batch (step) gets the deadline
     `max(media deadline, now + 20 s + 2 s)`: the 2 s (`HEADER_TOKEN_MARGIN_MS = 2_000` on EmDash,
     `DownloadAuthoriser::TOKEN_MARGIN_SECONDS = 2` on WordPress) cover what the call does before its token source
     checks the threshold (taking the lock, reading the stored credential), so the check still finds 20 s. Later calls
     get the media deadline. Either is capped at the batch's lease deadline, on the wall clock: on EmDash
     `cache.leaseDeadline` (the lease's end less `LEASE_MARGIN_MS`, 10 s), on WordPress the step's stop point (its
     lease's end less `LEASE_MARGIN_SECONDS`, 10 s). So with the default schedule budget (4 s: media deadline 24 s and
     lease end 34 s after the batch starts, so the lease deadline at 24 s too) an expired token is refreshed on the
     batch's first header call; a batch whose lease deadline is less than 20 s away even then defers the record, and a
     later batch tries again. On EmDash the media deadline is on the steady clock, so the first call's wall-clock
     deadline is `min(now() + max(mediaDeadline - monotonic(), HEADER_TOKEN_ALLOWANCE_MS + HEADER_TOKEN_MARGIN_MS),
     cache.leaseDeadline)`; WordPress takes the same from its step clock.
4. A header is well formed when `authorization` is a string of 1 to 8,192 characters, each a visible ASCII character,
   a space or a tab (`^[\x20-\x7E\t]{1,8192}$`), with no space or tab at either end, and `expiresAt`, when present, is
   a string (one that isn't ISO 8601 with `Z` or an offset is ignored, as if absent). Anything else, a CR, LF or NUL
   included, is `null`. So both cores send the same bytes: Node's `Headers` refuses characters above U+00FF and trims
   spaces, and curl sends what it is given.
5. With a header, the download sends it (section 3.5). Without one (`null`, no hook, a job without a
   source, a URL source), the download runs without a header.
6. **After a `401`** to a download whose final request still carried the header (the final hop's origin equals the
   header's origin):
   - the first time for that origin in this batch, the core asks the provider once more for that origin with `fresh:
     true`, bypassing the cache, and downloads again with the new header. That is the only fresh call an origin gets
     per batch;
   - if the fresh header also gets a `401`, or the fresh call answers `null`, throws, is malformed, or is past the cap
     of step 7, the origin is marked refused for the batch (a `null` fresh answer makes no second download). A refused
     origin counts as a `401` received without a request: this download and every later one to that origin go without
     asking, make no request, and fail `media_http_error` with the credentials sentence of step 8;
   - only then, and only when the attachment also has a `refresh` reference, does Wave 3's refresh-after-a-status run
     (`REFRESH_STATUSES` includes `401`), once per attachment as before, for this download and for a later one that
     fails on the refused origin. The refreshed URL is downloaded once, without a header if it is on a refused origin,
     and asked for as any URL if it isn't. So the order after a `401` is: the fresh header, then the refresh, never the
     refresh first.

   A `401` from a hop on another origin than the header's (the header was dropped on the way) isn't the header's: the
   field fails with the credentials sentence, with no call and no refusal, and Wave 3's refresh-after-a-status runs as
   before. A `401` to a download sent without a header (the hook answered `null` or threw, or there is no hook) is
   never re-asked. A `403` is never re-asked and never refuses the origin: it fails the field with the permission
   sentence of step 8, after Wave 3's refresh-after-a-status when the attachment has a `refresh` reference.
7. **Caps.** At most 50 provider calls per batch (EmDash) or step (WordPress), over all origins, fresh re-asks
   included: `MAX_HEADER_CALLS = 50`. Past it, the authoriser answers `null` without calling. The calls count against
   the batch's time as downloads do: a header call, first or fresh, that would start with less than the minimum media
   time left (`MEDIA_MIN_LEFT_MS`, `MediaImporter::MIN_LEFT_SECONDS`: 5 s), other than for the batch's first download,
   defers the record (`MediaDeferred`) without calling, as a refresh does. They aren't charged to the batch's lookup
   budget (`COST_MEDIA`): a Workers batch holds at most about 10 downloads (`WORKERS_LOOKUP_BUDGET` 600 / `COST_MEDIA`
   60), and the header adds at most one token request and two DNS lookups to them, well inside the 50 subrequests a
   Workers Free invocation allows.
8. **Messages.** A download refused for a request with `auth: "source"` adds one sentence to its message, picked by the
   final failing status (when a Wave 3 refresh was tried, the refreshed URL's status):
   - `401`, and a refused origin: "This file needs the source's credentials: check the source's sign-in, and that Flux
     Importer Pro is active." (the credentials sentence);
   - `403`: "The source doesn't allow this file: check that the source's account can read it, and that Flux Importer
     Pro is active." (the permission sentence);
   - `404` and `410`, and `400` after a Wave 3 refresh: Wave 3's `ATTACHMENT_EXPIRED` sentence ("The attachment link
     may have expired: fetch the source again."), as today.

   Only one sentence is added: the credentials and permission sentences replace `ATTACHMENT_EXPIRED` for that request,
   whose `403` today adds it.

Per-batch caching means one token request per batch for Akeneo. EmDash keeps nothing between batches: a token kept in
the job would be a secret at rest, and batches are seconds long. A batch on Workers spends the token request and its
two DNS lookups from its own subrequest budget, as its downloads do.

### 3.5 Sending the header

- **EmDash.** `MediaFetchOptions` gains `authorization?: string`. The fetcher passes it to `guardedFetch` as the
  `authorization` header with `credentialHeader: "authorization"`, which already deletes it from the first hop to
  another origin and from every hop after (`sources/net.ts`). A redirect back to the first origin doesn't add it again.
- **WordPress.** `Media\MediaFetcher::fetch()` gains `?string $authorization = null`. It sends `Authorization` while the
  hop's origin equals the first URL's, and drops it for good at the first hop to another origin, as `UrlProvider` does
  for a URL source's credential header. The transport (`WpHttpTransport`) doesn't change: it already takes headers, pins
  the address the guard checked, and follows no redirect itself.
- **Unchanged:** the guard on every hop, at most 5 redirects, the 10 s headers deadline and 30 s total, the size limit
  checked on `Content-Length` and while streaming, the conditional `If-None-Match`/`If-Modified-Since` of a `refresh: true`
  hit, the type sniffing, and the media map row (which stores the URL, never a header).
- **Origins compare** as `new URL(url).origin` does: scheme, lower-cased ASCII host, and the port when it isn't the
  scheme's default. `http://pim.example.com` and `https://pim.example.com` are different origins, so a redirect from
  `https` to `http` on the same host drops the header; `https://PIM.example.com:443` is `https://pim.example.com`.
- **The final hop.** Each fetcher tells the caller the origin of the request that got the final status (`MediaError`
  gains it beside `status` on both cores), so section 3.4 step 6 can tell the header's `401` from another origin's.

### 3.6 Secrets

- The header value never reaches a log, an error message, a route answer, the journal, the media map, the run record or
  the browser. `MediaError` messages already never contain header values (`sources/media-fetch.ts`); the new sentences
  are fixed text. Only visible ASCII, space and tab are sent (section 3.4 step 4), so no core's header API fails or
  rewrites a value, and no runtime error can quote it.
- The provider's own failures (a refused token request) stay inside the provider: the core sees only `null`. The
  provider's message would go nowhere anyway, since the field's error is the download's.
- The authoriser lives in memory for one batch or step only.
- `allowPrivateNetwork` doesn't change what the header can reach: the header follows the guard's decision about the
  URL, and the provider answers only for its own origin.
- **Known limit on WordPress.** WordPress's own HTTP hooks (`http_api_debug`, `pre_http_request`, `http_request_args`)
  and debugging plugins such as Query Monitor see the arguments of `wp_remote_request`, headers included, as they
  already see a URL source's credential header. Flux Importer can't hide a request's headers from code running in the
  same WordPress; the docs say so.
- **Forged attributes.** Every connector here that reads upstream values (Odoo, Drupal, HubSpot, Webflow, Akeneo)
  neutralises incoming `data-flux-*` attribute names in every string (section 4), so a source editor can't forge an attachment `id`
  (and reuse another record's media) or an `auth` marker. Even a forged marker could only send the source's own
  header to the source's own origin.

### 3.7 Older cores, older plugins, and the release gate

- A core without this release ignores `auth` (attachments ignore unknown keys) and never calls `downloadHeaders`. An
  Akeneo import on such a core downloads without a header and each image fails with the old message.
- So the Pro release that ships Akeneo and Drupal requires the core release with the hook: by its dependency range on
  EmDash (`@fluximporter/emdash-pro` depends on `~<that core minor>`), and by a feature check on WordPress (WordPress Pro
  registers the Akeneo and Drupal providers only when `interface_exists(SuppliesDownloadHeaders::class)`, and shows the
  existing "update the free plugin" notice otherwise).
- **Keeping R1 free of that requirement.** All Pro Wave 7 work stacks on branch `emdash-pro-wave-7` (owner ruling,
  2026-12-29). The Pro work of the core piece, Akeneo and Drupal stacks one level further, on `emdash-pro-wave-7-r2`
  (cut from `emdash-pro-wave-7`), so the release group R1 can be cut from `emdash-pro-wave-7` without them and without
  the new core range. After R1 is cut, `emdash-pro-wave-7-r2` merges into `emdash-pro-wave-7` (or, once Wave 6 is on
  Pro's `main`, both rebase onto `main`). WordPress Pro needs no such split: its feature check works at run time.
- Free imports don't change: no free source writes `auth`, and no free provider has the hook.

### 3.8 Who uses it

| Integration | Wave | URL | Header |
| --- | --- | --- | --- |
| Akeneo media files | 7 | `<base>/api/rest/v1/media-files/<code>/download` | `Bearer <password-grant token>` |
| Drupal private files (`private://`), with OAuth (and with basic auth only if F15 confirms it) | 7 | `<base>/system/files/…` (the file's `uri.url`) | `Bearer <token>` from the `credential` token source, or `Basic …` (F15) |
| Business Central pictures | 8 | `…/items(<id>)/picture/pictureContent` (R-ERP §1.1) | `Bearer` from the `oauth2-client` token source |
| Salesforce rich-text images and Files | 8 | `…/richTextImageFields/<field>/<ref>`, `ContentVersion/VersionData` (R-CMS §4.2) | `Bearer` from the token source |
| Odoo unpublished records | later, maybe | `/web/image/…` serves session cookies, not bearer tokens (R-ERP §2.4), so the hook doesn't fit as is | none |

### 3.9 Fixtures

- `media-cases.json` gains:
  - an attachment with `auth: "source"`, giving a request that carries `auth: "source"`;
  - an attachment with `auth: true`, giving a request without `auth`;
  - an HTML `<img>` with `data-flux-attachment-id` and `data-flux-attachment-auth="source"`, giving the attachment's key
    and `auth`, and stored HTML with no `data-flux-*` attribute.
- A new `docs/shared/fixtures/download-auth/cases.json` pins the behaviour of section 3.4 and 3.5 on both cores. Each case
  names the attachments of one batch, the hook's answers in order (an answer, `null`, `"throws"`, a busy token, or a real token source), and the downloads'
  responses (status and optional `location`), and expects every request made (URL and the `authorization` sent, or
  `null`), the number of hook calls and each field's result (a media key or an error code with `messageIncludes`). The
  cases: `same-origin-sent`, `other-origin-asks-provider-null`, `cached-per-origin`, `two-origins-two-calls`,
  `redirect-same-origin-keeps`, `redirect-cross-origin-drops`, `redirect-back-not-readded`, `401-asks-again-once`,
  `401-twice-fails`, `401-reask-once-per-origin` (two images on one origin: one fresh call, and the second image fails
  without asking), `403-not-retried`, `hook-null`, `hook-throws`, `hook-throws-cached` (two images, one call),
  `token-waiting-defers`, `token-deadline-defers`, `bad-value-crlf`, `bad-value-too-long`, `bad-value-not-string`,
  `expires-soon-asks-again`, `no-hook`, `upload-job`, `dry-run`, `hit-no-call`, `refresh-then-auth`,
  `401-header-then-refresh` (the order of section 3.4 step 6), `feed-source-asked`, `cap-50`, `message-fixed-text`,
  `html-image-auth`, `auth-true-ignored`, and from the first review `token-expired-refreshes`,
  `token-expired-refreshes-default-budget`, `token-too-late-defers`,
  `401-after-cross-origin-redirect`, `401-refused-refresh-same-origin`, `401-fresh-throws-refuses`,
  `401-fresh-null-refuses`, `401-header-then-refresh-fails`, `bad-value-non-ascii`, `redirect-downgrade-drops`,
  `refresh-hit-conditional`, `403-then-refresh`, `403-then-refresh-404`, `404-expired-sentence`,
  `expires-at-malformed`, `cap-then-fresh-refuses`, `no-hook-401`, `url-source-job`, and from the second review
  `token-fresh-call-media-deadline` and `token-busy-message-not-kept`. Each hook entry carries the `fresh` it must be asked with; `token-deadline-defers` is driven by the
  runner's clock; a failed field has `messageIncludes` and, where it matters, `messageExcludes`
  (`docs/shared/fixtures/download-auth/README.md` gives the format). No case contains a real secret: the header values
  are `Bearer test-download-token-1` and `-2`.

## 4. The connectors

Every API connector here (Odoo, Akeneo, Webflow, Drupal, HubSpot) writes API records (`connectors.md` §3.3), names
`format: "jsonl"` on its form, and starts each record with Wave 6's metadata keys (`_id`, `_type`, `_locale`,
`_createdAt`, `_updatedAt`, `_publishedAt`; ISO 8601 instants with `Z`, or `null`). A source field named like a metadata
key gets `_2` added. Each form's `suggest` is `{ "key": "_id", "referenceMatch": "key" }` plus what the section adds.
Limits are the API connectors' unless a section says otherwise: 15 s per request, 120 s per fetch, the site's size limit
(on Workers `min(maxBytes, bufferBytes)`, Wave 6 §4.6). Quoted upstream text goes through `quoteSafely`, cut to 500
characters. Every error maps to `BAD_CONFIG`, `CONNECT_FAILED`, `AUTH_FAILED`, `NOT_FOUND`, `TOO_LARGE`, `TIMEOUT` or
`RATE_LIMITED`. A `429` waits `Retry-After` (at most 60 s) at most 3 times a fetch while the total allows, then
`RATE_LIMITED`; a `5xx` is retried once after 2 s, then `CONNECT_FAILED`. Hosts the user types go only through the core's
guard, never follow a redirect, and a `3xx` is `CONNECT_FAILED` naming its target cut to a base URL without query or
fragment (Strapi's rule, `connectors.md` §2.16).

Two more rules for every connector of this section:

- **No secrets over `http`.** A base URL with the `http` scheme is refused (`BAD_CONFIG`) outside development for Odoo,
  Akeneo, and Drupal with `basic` or `oauth`, as WooCommerce refuses it for its keys (`connectors.md` §2.20.1). API keys,
  passwords, tokens and download headers would otherwise travel in clear text. Drupal with `auth: "none"` may use
  `http`.
- **No forged Flux attributes.** Each of these connectors **neutralises** `data-flux-*` attribute names in every string
  value it writes into a record, recursively through arrays and objects. Not only in rich text and HTML fields: a preset
  or the user may map any field as HTML. Every ASCII case-insensitive occurrence of `data-flux-` that comes right after
  tab, LF, FF, CR, space, `/`, `"` or `'` has its final `-` replaced by `&#45;`. This is the whole rule: nothing is
  removed and the HTML isn't tokenised. Object keys aren't values. A URL whose path contains `/data-flux-` is also
  rewritten (to `/data-flux&#45;`): that's accepted as vanishingly rare, and isn't special-cased, because a template can
  splice any string into an attribute (`connectors.md` §3.3).
  - JavaScript: `html.replace(/(?<=[\t\n\f\r /"'])(data-flux)-/gi, "$1&#45;")`
  - PHP: `preg_replace('/(?<=[\t\n\f\r \/"\'])(data-flux)-/i', '$1&#45;', $html)`

  Why it is complete: in the HTML tokenizer an attribute name starts only after whitespace, `/` or a closing quote, so
  its first character always follows one of those eight, in every tokenizer state (raw text, script escapes, foreign
  content and CDATA included), and an attribute name never decodes a character reference. So no `data-flux-*` attribute
  reaches a converter. Text and attribute values decode `&#45;` back, so what is shown means what it did; only the
  literal bytes inside `script`, `style`, comments and CDATA differ, which both converters drop. The inert attribute
  stays in the HTML. No Wave 7 connector writes a `data-flux-*` attribute itself.
  `docs/shared/fixtures/connectors/html-attributes.json` (Odoo's contract task) pins the bytes, shared by all five
  connectors, whose inline images stay plain URLs.

### 4.1 Odoo (`odoo`)

**API** (R-ERP §2.2). Odoo 19 and later: the external JSON-2 API, `POST <url>/json/2/<model>/<method>`, headers
`Authorization: bearer <apiKey>`, `X-Odoo-Database` when `database` is set, `Content-Type: application/json`, a JSON body
of the method's parameters; errors are `4xx`/`5xx` with a JSON object
(<https://www.odoo.com/documentation/19.0/developer/reference/external_api.html>). Odoo 16 to 18: JSON-RPC,
`POST <url>/jsonrpc`, `common.authenticate(db, login, key)` for the user ID, then
`object.execute_kw(db, uid, key, model, method, args, kwargs)`
(<https://www.odoo.com/documentation/18.0/developer/reference/external_api.html>). XML-RPC is never used (PHP 8 may lack
its extension). JSON-RPC is removed in Odoo 22 and Odoo Online 21.1, so JSON-2 is the main path.

**Version.** `GET <url>/web/version` gives `version_info` (`[19, 0, 0, "final", 0, ""]`, R-ERP §2.2). Major 19 or later
uses JSON-2; 16 to 18 use JSON-RPC; anything else is `BAD_CONFIG` ("Odoo <version> isn't supported: Flux Importer reads
Odoo 16 and later"). Tested: 17, 18 and 19 (the official `odoo` Docker images). 16 works over the same JSON-RPC path but
isn't tested; the docs promise 17 and later (owner decision, 2026-12-29).

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `url` | string | yes | The Odoo address (`https://example.odoo.com`, an Odoo.sh or self-hosted URL): `parseSourceUrl`'s rules, no user info, query or fragment, checked by the guard. A path is kept as a prefix. |
| `database` | string | 16 to 18: yes; 19+: no | `^[A-Za-z0-9_.-]{1,63}$`. On JSON-2 it is sent as `X-Odoo-Database` only when set. Missing on 16 to 18 is `BAD_CONFIG` ("Odoo <version> needs the database name"). |
| `login` | string | 16 to 18: yes; 19+: no | The user's login (often an e-mail address), 1 to 255 characters without control characters. Only `authenticate` uses it. |
| `resource` | `"products"` \| `"blog-posts"` \| `"events"` | no, default `"products"` | A static choice. |
| `lang` | string | no | `^[a-z]{2,3}(_[A-Za-z0-9]{2,8})?(@[a-z]+)?$`. Sent as `context.lang`. A choice from `pro/odoo/languages` (active `res.lang` records: `code`, `name`), `allowOther`. |
| `websiteId` | integer | no | Only records of that website or of none (`website_id in [id, false]`). A choice from `pro/odoo/websites` (`website`: `id`, `name`). |
| `apiKey` | string, secret | yes | An Odoo user's API key (Preferences, Account Security, New API Key). |

**Published records only.** Every read adds `("is_published", "=", true)` to the domain (the `website.published.mixin`
field; when `fields_get` doesn't have it, `website_published`). Odoo's `website` module serves `/web/image/<model>/<id>/<field>`
to anonymous visitors for a published record, checking "if `'website_published' in record._fields` and
`record.sudo().website_published`" (R-ERP §2.4). That covers `product.template`, `blog.post` and `event.event`, so their
image attachments are plain public URLs and need no core change. Unpublished records aren't offered in Wave 7 (D6).

**Variant and gallery images** (`product.product` `image_variant_1920`, `product.image` `image_1920`) aren't shown by the
research to be public: neither model is shown to have its own `website_published` field (section 10 F16). The contract
task makes an anonymous GET of each of the three image URL kinds for a published product in the Docker recording. A
kind that answers `200` with the image is written as below; a kind that answers `403`, a redirect to the login page, or
Odoo's placeholder image is not written: a variant's `image` is `null` and `images` is `[]`, and the docs say that
variant and gallery images aren't imported. The contract task writes the result into `connectors.md` §2.21, with a case
for each kind.

**Reading** (requests in order; each JSON-2 call is a POST to `/json/2/<model>/<method>`, each JSON-RPC call an
`execute_kw`):

1. `GET /web/version`; on 16 to 18, `authenticate`.
2. `fields_get` on the resource's model with `attributes: ["type", "relation"]`. The connector reads only the fields of
   its list (below) that exist, as Contentful reads its content type, so modules and versions don't matter.
3. `search_read` with the domain plus `("id", ">", <last ID read>)` (nothing on the first page), the fields,
   `limit: 100`, no `offset`, `order: "id asc"`, and `context: { lang, bin_size: true }`, until a page has fewer than
   100. Paging by key means a record deleted or unpublished mid-fetch can't shift a page and skip another record; on
   WordPress the last ID is kept across steps. `bin_size` makes binary fields answer their size instead of their
   bytes, so an image field is read as "set or not" without downloading it (Odoo's ORM; confirmed by the Docker
   recordings, section 10 F5).
4. One `search_read` per related model named in the resource's table, with `[("id", "in", ids)]` in chunks of 1,000
   IDs, for the names of many-to-many fields and of variants.

**Models and fields.** A field missing from `fields_get` is left out of the output.

| `resource` | Model | Fields read | Related reads |
| --- | --- | --- | --- |
| `products` | `product.template` | `name`, `default_code`, `barcode`, `list_price`, `compare_list_price`, `currency_id`, `website_description`, `description_ecommerce`, `description_sale`, `public_categ_ids`, `product_template_image_ids`, `website_ribbon_id`, `website_url`, `image_1920`, `product_variant_ids`, `create_date`, `write_date` | `product.public.category` (`name`), `product.image` (`name`, `image_1920`), `product.product` for the variants (`default_code`, `barcode`, `lst_price`, `product_template_attribute_value_ids`, `image_variant_1920`), `product.template.attribute.value` (`name`) |
| `blog-posts` | `blog.post` | `name`, `subtitle`, `content`, `teaser`, `author_id`, `blog_id`, `tag_ids`, `post_date`, `published_date`, `website_url`, `create_date`, `write_date` | `blog.tag` (`name`) |
| `events` | `event.event` | `name`, `subtitle`, `description`, `date_begin`, `date_end`, `date_tz`, `address_id`, `tag_ids`, `website_url`, `create_date`, `write_date` | `event.tag` (`name`), `res.partner` for `address_id` (`name`, `street`, `city`, `zip`, `country_id`) |

**Output keys.** `_id` (the record's integer ID, a number), `_type` (the model), `_locale` (`lang` or `null`),
`_createdAt` (`create_date`), `_updatedAt` (`write_date`), `_publishedAt` (`blog-posts`: `post_date`; otherwise
`null`), then the fields in the table's order, as below. Odoo writes datetimes as UTC `YYYY-MM-DD HH:MM:SS`; the output
writes them as ISO 8601 with `Z`.

| Odoo value | Output |
| --- | --- |
| `false` for a non-boolean field | `null` |
| `char`, `text`, `selection` | string |
| `html` (`website_description`, `description_ecommerce`, `content`, `description`) | HTML string, with every ` src="/` and ` href="/` (a space, the attribute, `="`, then `/` not followed by `/`) rewritten to the base URL's origin and prefix, so relative editor images and links become absolute. Exact bytes in the fixtures; no other change to the HTML. |
| `integer`, `float`, `monetary` | number |
| `boolean` | boolean |
| `date` | `YYYY-MM-DD` |
| `datetime` | ISO 8601 with `Z` |
| `many2one` (`[id, "name"]`) | `<field>`: the ID (number); `<field>_name`: the name |
| `many2many`, `one2many` to a model with names read | `<field>`: list of IDs; `<field>_names`: list of names in the same order |
| `image_1920` (set) | an attachment object `{ id, url }`: `url` `<base>/web/image/<model>/<id>/image_1920`, `id` `odoo:` + SHA-256 hex of the base URL's origin and prefix, the model, the record ID, the field and `write_date`, each followed by LF |
| `product_template_image_ids` | `images`: list of attachment objects for each `product.image` with an image (`/web/image/product.image/<id>/image_1920`) |
| `product_variant_ids` | `variants`: a child array, one object per variant: `_id` (ID), `default_code`, `barcode`, `price` (`lst_price`), `attributes` (the names of its attribute values), `image` (an attachment object for `image_variant_1920` when set, else `null`) |
| `address_id` (events) | `address_id`, `address_id_name`, and `venue`: `{ name, street, city, zip, country }` (`country` is `country_id`'s name) |
| `website_url` | absolute: the base URL's origin and prefix followed by the value when it starts with `/`; otherwise as given. So the preset's `source_url` needs no expression. |

The image identity includes `write_date` because Odoo's image URL doesn't change when the image does (R-ERP §2.4). So
an edit to a record downloads its images once more; the docs say so (D7).

**Change detection.** `state`: the shaping fields (`url`, `database`, `resource`, `lang`, `websiteId`), `count`,
`updated`, `fullAt`. The check is `search_count(domain)` and `search_read(domain, ["write_date"], limit: 1, order:
"write_date desc")`: two calls. Equal `count` and newest `write_date` mean unchanged. A product's `write_date` doesn't move
when only a variant or a category name changes, so the 24-hour full fetch and every `force` bound it (as WooCommerce,
`connectors.md` D39).

**Errors.** JSON-2 `401` and a JSON-RPC `AccessDenied` are `AUTH_FAILED`: "The Odoo API key was refused or has expired
(Odoo 18 and later limit keys to 90 days unless an administrator made them)" (R-ERP §2.3). A JSON-RPC `AccessError` or
a JSON-2 `403` is `AUTH_FAILED` naming the model. A model that doesn't exist (the module isn't installed) is
`NOT_FOUND`: "<model> isn't in this Odoo: install <Website Sale | Blog | Events>". The docs' FAQ adds Odoo Online's plan
gate: "Access to the external API is only available on Custom Odoo pricing plans" (R-ERP §2.3).

**Form.** `suggest`: `{ "key": "_id", "referenceMatch": "key", "html": ["website_description", "description_ecommerce",
"content", "description"], "translationOf": "_id" }`. Odoo translations are fields read in another `lang`, so a second
source per language keys the same records (R-ERP §2.1).

### 4.2 Akeneo (`akeneo`)

**API** (R-ERP §4.2; endpoint list <https://api.akeneo.com/api-reference-index.html>). REST, JSON, `/api/rest/v1/`.
Paths used: `GET /products-uuid`, `GET /product-models`, `GET /attributes`, `GET /categories`, `GET /channels/{code}`,
`GET /families` (picker), `GET /media-files/{code}/download`, and `POST /api/oauth/v1/token`. Lists page with `limit`
up to 100 and `_links.next`; products and product models with `pagination_type=search_after` ("strongly recommend",
R-ERP §4.2).

**Auth** (<https://api.akeneo.com/documentation/authentication.html>). A Connection (Connect, Connections) gives a client
ID, a secret, a username and a password. The token request is `POST <url>/api/oauth/v1/token` with
`Authorization: Basic base64(clientId ":" clientSecret)`, `Content-Type: application/json` and the body
`{"grant_type":"password","username":…,"password":…}`. The answer has `access_token`, `expires_in` (3,600 by default),
`token_type` `bearer` and a `refresh_token`, which is never used. API requests send `Authorization: Bearer <token>`.

The connector requests a token at the start of each fetch, each picker call and each `downloadHeaders` call, keeps it in
memory for that call only, and stores nothing (D5, as Ghost's JWT). The token joins the secrets `quoteSafely` withholds.
App OAuth (Akeneo's own code challenge, R-ERP §4.3) is out of scope.

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `url` | string | yes | The PIM address (`https://example.cloud.akeneo.com` or a self-hosted URL): `parseSourceUrl`'s rules, checked by the guard; a path is kept as a prefix. |
| `clientId` | string | yes | 1 to 255 characters without control characters. Not a secret (it is half of a Basic pair the secret completes). |
| `username` | string | yes | 1 to 255 characters without control characters. |
| `resource` | `"products"` \| `"categories"` | no, default `"products"` | A static choice. |
| `channel` | string | products: yes | `^[A-Za-z0-9_]{1,100}$`. A choice from `pro/akeneo/channels`, `allowOther`. |
| `locale` | string | yes | `^[a-z]{2,3}_[A-Za-z0-9]{2,8}$` (Akeneo's `en_US`). A choice from `pro/akeneo/locales` (the channel's locales), `allowOther`. Products: must be one of the channel's locales, else `BAD_CONFIG`. |
| `family` | string | no | `^[A-Za-z0-9_]{1,100}$`. Only products and models of that family. A choice from `pro/akeneo/families`. |
| `enabledOnly` | boolean | no, default `true` | Products only: `enabled = true`. |
| `clientSecret` | string, secret | yes | The Connection's secret. A new secret name (section 9). |
| `password` | string, secret | yes | The Connection user's password. |

**Reading products** (requests in order):

1. The token.
2. `GET /channels/{channel}`: its `locales`; `locale` must be among them.
3. `GET /attributes?limit=100`, every page: each attribute's `code`, `type` and `wysiwyg_enabled`, in the order the
   API lists them.
4. `GET /categories?limit=100`, every page: each category's `code` and its label in `locale`.
5. `GET /product-models?limit=100&pagination_type=search_after` plus `search` (the family filter when set), every page,
   held in memory.
6. `GET /products-uuid?limit=100&pagination_type=search_after` plus `search` (`enabled` and `family` when set), every
   page.

`search` is the JSON filter of Akeneo's filter page (<https://api.akeneo.com/documentation/filter.html>), sent URL-encoded
as one query parameter.

**Records.** Akeneo's product models have one or two levels above variant products (R-ERP §4.1). The output has:

- one record per **root product model** (`parent` `null`), with every variant product below it, through its sub-model if
  any, in a `variants` child array;
- one record per **simple product** (a product with no `parent`).

A variant product whose model isn't in the listing (filtered out by `family`, or deleted mid-fetch) is left out and
counted in the run warnings ("12 variant products skipped: their product model wasn't read").

Products arrive in UUID order, not grouped by model, so the join holds data until the end of the listing:

- **EmDash:** the connector holds each root model and each variant already shaped into its output values (not the raw
  API objects, whose `values` arrays are several times larger), keyed by root model code, and counts the held bytes
  against `maxBytes`, as Sanity counts its held records. So a catalogue that fits the size limit also fits a Workers
  isolate's 128 MB. Simple products are written as they arrive; the models with their variants are written at the end.
- **WordPress:** each step appends the shaped variants to the step's temporary store keyed by root model code (a JSON
  Lines file beside the output, as the step state's `held` path), writes simple products straight to the output, and
  the last step writes each root model with its variants from the store, in model order.

**Output keys.** `_id` (a root model's `code`; a simple product's `uuid`), `_type` (`product_model` or `product`),
`_locale` (`locale`), `_createdAt` (`created`), `_updatedAt` (`updated`; for a model, the latest of the model's and its
variants'), `_publishedAt` (`null`), `family`, `categories` (codes), `categories_labels` (labels in `locale`, the code
when a category has none), `enabled` (a product's, `null` for a model), then each attribute with a value on any record,
by its code, in attribute order, then `variants` (models only; `null` on simple products). A variant object is
`{ _id: uuid, identifier, enabled, <attribute codes> }`: its values, including those it inherits (Akeneo's answer
includes them, section 10 F7).

**Values.** For each attribute, the value whose `locale` is `locale` (or `null`) and whose `scope` is `channel` (or
`null`) is taken, an exact match beating a `null` one. None is `null`.

| Akeneo attribute type | Output |
| --- | --- |
| `pim_catalog_identifier`, `pim_catalog_text` | string |
| `pim_catalog_textarea` | string; HTML when the attribute has `wysiwyg_enabled` |
| `pim_catalog_number` | as Akeneo gives it (a number, or a string for decimals) |
| `pim_catalog_boolean` | boolean |
| `pim_catalog_date` | `YYYY-MM-DD` |
| `pim_catalog_simpleselect` | the option's label in `locale` from `linked_data`, else its code |
| `pim_catalog_multiselect` | list of labels, as above |
| `pim_catalog_price_collection` | list of `{ amount, currency }` as given |
| `pim_catalog_metric` | `{ amount, unit }` as given |
| `pim_catalog_image`, `pim_catalog_file` | an attachment object (below) |
| any other type (reference data, asset collections, tables) | the value's `data` as given |

The type names are Akeneo's (<https://api.akeneo.com/concepts/products.html>); the contract task quotes the list from the
attributes concept page and the CE recording. `linked_data` is available from Akeneo 5.0 (R-ERP §4.1), but `products-uuid` starts at
7.0, so the connector supports Akeneo 7.0 or later, or SaaS.

**Media files.** The value's `data` is the media file's code (`f/2/e/6/f2e6674e0766acdc70f814_myFile.pdf`). The
attachment object is `{ id, url, filename, auth }`:

- `url`: `_links.download.href` when the value has it and it is on the base URL's origin; otherwise
  `<base>/api/rest/v1/media-files/<code>/download`, the code's segments kept as Akeneo writes them;
- `id`: `akeneo:` + SHA-256 hex of the base URL's origin and prefix and the code, each followed by LF. A replaced file has
  a new code, so a new identity;
- `filename`: the code's last segment after its first `_` (`myFile.pdf`); the whole last segment when it has no `_`;
- `auth`: `"source"`.

**`downloadHeaders`.** For the base URL's origin only: the licence gate, a token request, and
`{ authorization: "Bearer <token>", expiresAt: now + expires_in }`. Any other origin is `null`.

**Categories** (`resource: "categories"`): `GET /categories?limit=100`, every page. Records: `_id` (code), `_type`
(`category`), `_locale`, `_createdAt` and `_updatedAt` (`null` when Akeneo doesn't give them), `_publishedAt` `null`,
`parent`, `label` (in `locale`), `labels` (the object as given).

**Change detection.** `state`: the shaping fields, `updated`, `fullAt`. The check is the token plus one
`GET /product-models?limit=1&search={"updated":[{"operator":">","value":"<updated>"}]…}` and the same on
`/products-uuid`, with the fetch's filters. Neither answering an item means unchanged. Akeneo's filter returns a variant
whose parent model changed too (R-ERP §4.2). Deletions show at the 24-hour full fetch. `updated` is written in the form
Akeneo's filter page gives (`YYYY-MM-DD HH:MM:SS`). The research doesn't say which time zone Akeneo reads that value
in, while products carry `updated` with an offset (section 10 F17). The contract task records CE with a PIM time zone
other than UTC, and pins the conversion (the newest `updated` seen, converted to the zone the filter uses) with the case
`check-timezone`. Until then, the check subtracts 24 hours from the stored `updated` before filtering, which can only
make it answer "changed" more often, never miss a change.

**Errors.** A refused token request (`400` or `401`) is `AUTH_FAILED`: "Akeneo refused the connection's credentials".
`403` on a list is `AUTH_FAILED` naming the resource (the connection's permissions). `404` on the channel is `NOT_FOUND`.
`422` is `BAD_CONFIG` with Akeneo's `message`.

**Form.** `suggest`: `{ "key": "_id", "referenceMatch": "key", "translationOf": "_id" }`. The UUID and the model code are
the same in every locale, so one source per locale works as Contentful's does (R-ERP §4.7).

### 4.3 Webflow (`webflow`)

**Changed at the contract (`connectors.md` §2.23, D62), which wins over this section and §6 and §7:** live items only
(no `items` field; staged mode comes later with a core guard), `isDraft` written `false`, IDs
`^[A-Za-z0-9]{1,64}$`, a `pro/webflow/locales` picker, and a `wp_post_status` role in the preset.

**API** (R-CMS §1.2). Data API v2. Live items `GET /v2/collections/{collection_id}/items/live`; staged items
`GET /v2/collections/{collection_id}/items`; the schema `GET /v2/collections/{collection_id}`; pickers `GET /v2/sites` and
`GET /v2/sites/{site_id}/collections`. The live list takes `offset`, `limit` ("max limit: 100"), `cmsLocaleId`,
`sortBy` (`createdOn`, `lastPublished`, `lastUpdated`, `name`, `slug`) and `sortOrder`; its `pagination` has `limit`,
`offset` and an optional `total`
(<https://developers.webflow.com/data/reference/cms/collection-items/live-items/list-items-live>, read 2026-12-29). Items
carry `id`, `createdOn`, `lastUpdated`, `lastPublished`, `isDraft`, `isArchived`, `cmsLocaleId` and `fieldData`.

**Hosts.** `api.webflow.com`, or `api.eu.webflow.com` for EU-hosted sites; "The US API rejects EU tokens, and the EU API
rejects US tokens", and no API field gives the region (R-CMS §1.2). Both pinned.

**Auth.** A site token (Site settings, Apps & integrations, API access; site administrators only), sent as
`Authorization: Bearer`. Tokens expire after 365 days without use (R-CMS §1.3). The scopes the docs page names are
`CMS:read` and, for the site picker, `sites:read`. The customer's own token only: no Marketplace app (owner ruling;
R-CMS §1.5).

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `region` | `"us"` \| `"eu"` | no, default `"us"` | A static choice. |
| `site` | string | no | `^[0-9a-f]{24}$`. Only feeds the collection picker. A choice from `pro/webflow/sites`. |
| `collection` | string | yes | `^[0-9a-f]{24}$`. A choice from `pro/webflow/collections` (given `site`), `allowOther`. |
| `items` | `"live"` \| `"staged"` | no, default `"live"` | `staged` includes drafts. |
| `locale` | string | no | `^[0-9a-f]{24}$`: a `cmsLocaleId`, sent as `cmsLocaleId`. Typed, with `allowOther`; a picker only if the contract task finds the site's locales in `GET /v2/sites/{site_id}` (section 10 F9). |
| `token` | string, secret | yes | A site token. |

The 24-hex ID rule comes from Webflow's examples; the contract task checks it against the reference's examples and the
recordings, and widens it to `^[A-Za-z0-9]{1,64}$` if any ID differs.

**Reading.** The schema first: its `fields` (each with `slug`, `type`, `displayName`, and `validations.options` for
Option fields). Then the items, `limit=100&offset=<n>&sortBy=createdOn&sortOrder=asc` (plus `cmsLocaleId`), until a page
has fewer than 100. `sortBy` and `sortOrder` are confirmed for the live list; the contract task confirms them on the
staged list's reference page too. If the staged list lacks them, `items: "staged"` reads in Webflow's default order and
its change check compares `pagination.total` only. **Known limit:** Webflow offers only offset paging, so an item
deleted or unpublished mid-fetch shifts later pages and one item can be missed until the next fetch (the change check
then sees the new total, and the 24-hour full fetch reads it). Requests are paced at least 1,000 ms apart: Webflow allows 60 a minute on Starter and Basic plans and
120 on others, per key (R-CMS §1.2), and the plan isn't known. The connector declares `totalMs: 240000` (a 10,000-item
collection needs about 100 requests).

**Output keys.** `_id` (`id`), `_type` (the collection's `slug`), `_locale` (`cmsLocaleId` or `null`), `_createdAt`
(`createdOn`), `_updatedAt` (`lastUpdated`), `_publishedAt` (`lastPublished`), `isDraft`, `isArchived`, then each schema
field by its `slug`, in schema order (`name` and `slug` first, as `fieldData` has them).

| Webflow field type | Output |
| --- | --- |
| `PlainText`, `Link`, `Email`, `Phone`, `Color`, `VideoLink` | string |
| `RichText` | HTML string ("string containing HTML"; code blocks become empty strings, R-CMS §1.2) |
| `Number` | number |
| `Switch` | boolean |
| `DateTime` | ISO 8601 with `Z` |
| `Image`, `File` | an attachment object `{ id, url, alt }`: `id` `webflow:` + `fileId`; `alt` when given |
| `MultiImage` | list of attachment objects |
| `Option` | the option's **name**, from the schema's `validations.options` (the API gives the ID) |
| `Reference` | the referenced item's ID |
| `MultiReference` | list of IDs |
| any other type | as given |

**Change detection.** `state`: the shaping fields, `count`, `updated`, `fullAt`. The check is one request:
`…?limit=1&sortBy=lastUpdated&sortOrder=desc` (plus `cmsLocaleId`): `pagination.total` and the first item's
`lastUpdated`. When `total` is absent, only the time is compared. Equal means unchanged; the 24-hour full fetch and
`force` catch the rest.

**Errors.** `401` is `AUTH_FAILED` ("The site token was refused: check it belongs to this site and region"); `404` is
`NOT_FOUND` naming the collection; `400` is `BAD_CONFIG` with Webflow's `message`.

**Form.** `suggest`: `{ "key": "_id", "referenceMatch": "key" }`. `translationOf: "_id"` is added only if the live check
(section 10 F10) confirms that an item keeps its `id` across locales.

### 4.4 Drupal (`drupal`)

**API** (R-CMS §2.2). JSON:API, a core module since Drupal 8.7, for Drupal 9 to 12. Collections at
`/jsonapi/<entity type>/<bundle>`; paging follows `links.next`, pages hold at most 50 and may hold fewer when access
filters items; `include` pulls related resources into `included`; a multilingual site's translations are at
`/<langcode>/jsonapi/…`. JSON:API is read-only by default and respects entity access. The docs tell the user to enable
JSON:API under Extend, a core module.

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `url` | string | yes | The site's address: `parseSourceUrl`'s rules, checked by the guard; a path is kept as a prefix (a Drupal in a subdirectory). |
| `entityType` | `"node"` \| `"taxonomy_term"` \| `"media"` | no, default `"node"` | A static choice. |
| `bundle` | string | yes | `^[a-z0-9_]{1,128}$` (`article`, `tags`, `image`). A choice from `pro/drupal/bundles` (the resource types of `GET /jsonapi` for the entity type), `allowOther`. |
| `language` | string | no | `^[a-z]{2,3}(-[A-Za-z0-9]{1,8})?$`. Reads `/<language>/jsonapi/…`. |
| `include` | string | no | Comma-separated dotted relationship paths, each `^[a-z0-9_]{1,128}(\.[a-z0-9_]{1,128}){0,4}$`, at most 2,048 characters in all. Sent as `include`. Anything else is `BAD_CONFIG`. |
| `auth` | `"none"` \| `"basic"` \| `"oauth"` | no, default `"none"` | `basic`: the core `basic_auth` module. `oauth`: client credentials through the contrib `simple_oauth` module, with an `oauth2-client` `generic` credential (R-CMS §2.3). |
| `username` | string | with `basic` | 1 to 255 characters without control characters. |
| `password` | string, secret | with `basic` | |
| `credential` | credential | with `oauth` | An `oauth2-client` credential (`connectors.md` §2.8). |

**Sign-in check.** With `basic`, a fetch's first request is `GET <base>[/<language>]/jsonapi`; no `meta.links.me` is
`AUTH_FAILED`, because Drupal answers a wrong password `200` as to an anonymous visitor.

**Published only.** A resource whose `status` is `false` is not written, and an included node, media, term or paragraph
resource with `status: false` is removed from its relationships. The check is not filtered.

**Reading.** `GET <base>[/<language>]/jsonapi/<entityType>/<bundle>?page[limit]=50` (plus `include`), then each
`links.next.href` as given, until there is none. A `links.next.href` on another origin than the base URL is
`CONNECT_FAILED`. Without `include`, the connector reads page 1 once without `include`, derives the image, file and term
relationships from its resources (the first identifier left after dropping `virtual` and `missing` has `type`
`file--file` or `taxonomy_term--*`), and, when it found any, requests page 1 again with them as `include` and follows
that answer's `links.next`. That costs one extra request. Two limits, both documented: a file or term field that is
empty on every page-1 item isn't included; and a media image needs a nested path (`field_media.field_media_image`),
which the derived `include` doesn't add, so a media field's file (and the preset's `field_media_image`) needs a typed
`include`. On WordPress the derived `include` is kept in the step state.

**Output keys.** `_id` (the resource `id`, a UUID, shared by a node's translations), `_type` (`node--article`),
`_locale` (`attributes.langcode` or `null`), `_createdAt` (`created`), `_updatedAt` (`changed`), `_publishedAt` (`null`:
core has no publication time), `status`, then every other attribute in the order of the first resource, then every
relationship, in that order (attributes `drupal_internal__*`, `langcode`, `created`, `changed` and `status` don't
repeat).

| JSON:API value | Output |
| --- | --- |
| A formatted text field (`{ value, format, processed, summary? }`) | `<field>`: `processed` (HTML the site's text format already filtered), else `value`; `<field>_summary`: `summary` when the field has one, else no key |
| `path` (`{ alias, pid, langcode }`) | `path`: the alias made absolute (the base URL's origin and prefix, then `/<language>` when `language` is set, then the alias), or `null` without an alias. So the preset's `source_url` needs no expression. |
| Other attributes | as given |
| A relationship to `file--file` resources in `included` | an attachment object, or a list of them: `{ id, url, filename, type, size, width, height, alt, auth }`. `id` `drupal:` + SHA-256 hex of the base URL's origin and prefix and the file's UUID, each followed by LF; `url` the file's `uri.url`, absolute against the base URL's origin when it starts with `/`; `filename`, `type`, `size` from `filename`, `filemime`, `filesize`; `width`, `height`, `alt` from the relationship's `meta`; `auth: "source"` only when `uri.value` starts with `private://` and `auth` isn't `none` |
| A relationship to `media--*` resources whose own file relationship is in `included` | the media item's file, as above (`alt` from the media's file relationship `meta`) |
| A relationship to `paragraph--*` resources, at least one in `included` | a list of objects for the included, published ones (the rest dropped), each `{ _id, _type, <attributes and relationships normalised the same way> }`, for a child map (D8) |
| Any other relationship | `<field>`: the target's UUID, or a list; `<field>_names`: the targets' `name` (terms) or `title` (nodes) in the same order, when every target is in `included` |
| A relationship whose targets aren't in `included` | the UUID or the list, and no `_names` key |

**`downloadHeaders`.** For the base URL's origin only, when `auth` isn't `none`: `basic` answers
`Basic base64(username ":" password)` (but see F15: it answers `null`); `oauth` answers `Bearer` plus
`tokens.credential.get()`, and on `fresh: true`, the core's one re-ask after a `401` (section 3.4 step 6),
`invalidate()` first. `none` answers `null`.

**Basic auth on private files is unconfirmed** (section 10 F15). R-CMS §2.3 lists Basic auth for unpublished content
through JSON:API, not for `/system/files/…`. Drupal runs a non-global authentication provider only on routes that list
it, and JSON:API's routes list every provider while the private-file route may not, so a Basic header there may be
ignored and the file answer `403`. The contract task downloads one private file's `uri.url` from the Docker site with
Basic, and with a Bearer token if `simple_oauth` can be scripted, and records each status in `connectors.md` §2.24:

- if Basic works, the rules above stand;
- if Basic is refused, `auth: "source"` is written only with `oauth`, `downloadHeaders` answers `null` for `basic`, and
  the docs say that private files need OAuth (or a site route change);
- if the Bearer download is refused too, or can't be recorded, no `auth` is written at all, and the docs say private
  files aren't imported.

**Change detection.** `state`: the shaping fields, `updated`, `fullAt`. The check is
`…?page[limit]=1&sort=-changed&fields[<entityType>--<bundle>]=changed`: the newest `changed`. JSON:API's core
pagination gives no total (R-CMS §2.2), so the count isn't compared; deletions show at the 24-hour full fetch.

**Errors.** `401` and `403` are `AUTH_FAILED`; a `404` on `/jsonapi` is `NOT_FOUND`: "No JSON:API at <url>: enable the
JSON:API module under Extend"; a `404` on the bundle is `NOT_FOUND` naming it; a `400` (a bad `include` path) is
`BAD_CONFIG` with JSON:API's `errors[0].detail`.

**Form.** `suggest`: `{ "key": "_id", "referenceMatch": "key", "translationOf": "_id" }`.

**Drupal 7** (R-CMS §2.2, §2.9). No connector. A site docs page shows how to read a Drupal 7 database with the existing
MySQL connector (or PostgreSQL), with two sample queries:

- **Articles:** published nodes only (`node.status = 1`): `node` joined with `node_revision`, `field_data_body` (body
  value, summary, format), `url_alias` (`source = CONCAT('node/', nid)`), the tags through `field_data_field_tags` and
  `taxonomy_term_data` (one comma-separated column; Drupal keeps `taxonomy_index` for published nodes only, and only
  when `taxonomy_maintain_index_table` is on), and the image through `field_data_field_image` and `file_managed` (its
  `uri`).
- **Terms:** `taxonomy_term_data` with `taxonomy_vocabulary`.

The queries and a minimal schema with seed rows, written from Drupal 7's own table definitions (`node.install`,
`field_sql_storage.module`, `taxonomy.install`, `system.install` for `file_managed` and `url_alias` in Drupal 7.x), live
in `docs/shared/sql-fixtures/` (`drupal7.sql`, a database `drupal7` on the MySQL server, and `cases.json` entries with
`"database": "drupal7"`) and are tested against MySQL 8.4 by `check.mjs` and Pro's `test:docker`. The docs explain that
`public://` image URIs become `https://<old site>/sites/default/files/…` with an expression.

### 4.5 HubSpot (`hubspot`)

**API** (R-CMS §3.2; spike S2, `spike-s2-hubspot.md`). REST/JSON on `https://api.hubapi.com`, pinned. Wave 7 uses the
v3 paths for all three modes. HubSpot's docs now file the `/cms/v3` and `/crm/v3` references under "legacy" (S2); the
date-versioned paths (`/cms/blogs/2026-09/…`) come later (D9):

- Blog posts: `GET /cms/v3/blogs/posts` with `limit`, `after` (from `paging.next.after`), `state=PUBLISHED`,
  `archived=false`, `updatedAfter` (<https://developers.hubspot.com/docs/api-reference/cms-posts-v3/guide>, read
  2026-12-29). "The maximum number of results to return. Default is 20." No maximum is stated (S2).
- Authors: `GET /cms/v3/blogs/authors` with `limit` and `offset` (fields `id`, `fullName`, `email`, `slug`, `name`,
  `language`, `translatedFromId`; <https://developers.hubspot.com/docs/api-reference/cms-authors-v3/guide>). Default
  100, no maximum stated (S2).
- Tags: `GET /cms/v3/blogs/tags` with `limit` and `after` (fields `id`, `name`, `language`, `translatedFromId`;
  <https://developers.hubspot.com/docs/api-reference/cms-tags-v3/guide>). Default 100, no maximum stated (S2).
- HubDB: `GET /cms/v3/hubdb/tables/{tableIdOrName}/rows` (published rows), with `portalId` for a public table read
  without auth (R-CMS §3.2); the table with its columns from `GET /cms/v3/hubdb/tables/{tableIdOrName}`. The rows'
  `limit` has neither a default nor a maximum in the reference (S2), so the connector sends **no `limit`** and follows
  `paging.next.after` to the end.
- CRM: `GET /crm/v3/objects/{objectType}` with `limit`, `after`, `properties` and `archived=false` (R-CMS §3.2); custom
  object types from `GET /crm/v3/schemas` (scope `crm.schemas.custom.read`). Default 10, no maximum stated (S2). (The
  CRM search endpoints' maximum of 200 applies to search only and isn't used.)

**Page sizes.** Only documented values are sent, never a guessed maximum (owner ruling, 2026-12-29):
`HUBSPOT_BLOG_LIMIT = 20`, `HUBSPOT_AUTHOR_LIMIT = 100`, `HUBSPOT_TAG_LIMIT = 100`, `HUBSPOT_CRM_LIMIT = 10`, and no
`limit` for HubDB rows. Every reader follows the cursor to its end, so the page size changes only the request count.

**Rate limits** (S2, HubSpot's usage guidelines). Private apps and service keys: 100 requests per 10 s per app on Free
and Starter, 190 on Professional and Enterprise, plus a daily limit shared by the account. Public HubDB reads without
auth: "limited to 10 requests per second". The connector keeps requests at least 100 ms apart
(`HUBSPOT_MIN_GAP_MS = 100`), which stays under both the 100-per-10-s burst limit and the 10-per-second HubDB limit. A
`429` follows the common rule, except that without `Retry-After` it waits 10 s (the burst window); and when the
answer's `policyName` names the daily limit (the contract task quotes the exact value from the usage-guidelines page),
it fails at once with `RATE_LIMITED`: "HubSpot's daily API limit for this account is used up".

**Auth.** A `token` secret: a service key (Development, Keys, Service keys) or a legacy private-app token, both sent as
`Authorization: Bearer` (R-CMS §3.3). Read scopes (S2): `cms.blogs.blog_posts.read` covers posts, authors and tags
(the authors and tags references accept it or `cms.blogs.authors.read` / `cms.blogs.tags.read`); HubDB rows `hubdb` or
`hubdb.rows.read`, the tables list `hubdb` or `hubdb.tables.read`; `crm.objects.<type>.read`;
`crm.schemas.custom.read`. Or, for `hubdb` only, none, with `portalId`. No OAuth in Wave 7 (D10).

**Configuration.**

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `mode` | `"blog"` \| `"hubdb"` \| `"crm"` | no, default `"blog"` | A static choice. |
| `table` | string | with `hubdb` | A table ID or name, `^[A-Za-z0-9_-]{1,128}$`. A choice from `pro/hubspot/tables`, `allowOther`. |
| `portalId` | string | `hubdb` without a token | `^[0-9]{1,20}$`. |
| `objectType` | string | with `crm` | `products`, `companies`, or a custom object type ID (`^[0-9]+-[0-9]+$`) or name (`^[a-z][a-z0-9_]{0,99}$`). A choice from `pro/hubspot/object-types` (the two standard types and the account's custom schemas), `allowOther`. |
| `properties` | string | no | `crm` only: comma-separated property names, each `^[A-Za-z0-9_]{1,100}$`, at most 100. Absent: HubSpot's default properties. |
| `token` | string, secret | `blog`, `crm`: yes; `hubdb`: unless `portalId` | |

Contacts aren't offered as an object type: they are personal data with no place on a public site (they can still be
typed, and the docs warn).

**Blog reading.** Every authors page, then every tags page, then every posts page (`state=PUBLISHED&archived=false`).
Output keys: `_id` (`id`), `_type` (`blog-post`), `_locale` (`language` or `null`), `_createdAt` (`created`),
`_updatedAt` (`updated`), `_publishedAt` (`publishDate`), then `name`, `slug`, `url`, `postBody` (HTML), `postSummary`
(HTML), `featuredImage` (an attachment object `{ id, url, alt }`: `id` `hubspot:` + SHA-256 hex of the URL, `alt`
`featuredImageAltText`, or `null` when there is no image), `metaDescription`, `htmlTitle`, `blogAuthorId`, `author`
(the author's `fullName`, or `null`), `authorSlug`, `tagIds`, `tags` (names in `tagIds` order), `translatedFromId`.
No author e-mail is written. `authorName` isn't written: HubSpot says it is the last publisher, not the author.

HubSpot posts that use drag-and-drop layouts may hold content outside `postBody` (R-CMS §3.8, not confirmed either way);
the docs say only `postBody` is read.

**HubDB reading.** The table (its columns: `name`, `type`), then every rows page. Output keys: `_id` (row `id`), `_type`
(`hubdb-row`), `_locale` `null`, `_createdAt` (`createdAt`), `_updatedAt` (`updatedAt`), `_publishedAt` `null`, `path`,
`name`, then each column by name in table order. The column `type` enum (S2, identical in the v3 and 2026-09 table
references) is `BOOLEAN`, `CODE`, `COMPOSITE`, `CTA`, `CURRENCY`, `DATE`, `DATETIME`, `EMBED`, `FILE`, `FOREIGN_ID`,
`HUBSPOT_VIDEO`, `IMAGE`, `JSON`, `LOCATION`, `MULTISELECT`, `NULL`, `NUMBER`, `RICHTEXT`, `SELECT`, `TEXT`, `URL`,
`VIDEO`. Values:

- `TEXT`, `URL` string; `RICHTEXT` HTML string (Flux attributes stripped, section 4); `NUMBER`, `CURRENCY` number;
- `BOOLEAN` `true` or `false` (HubSpot: "Use `0` for unchecked and `1` for checked");
- `DATE` `YYYY-MM-DD` ("a millisecond timestamp set to midnight UTC"); `DATETIME` ISO 8601 with `Z` ("a date and a
  time as a millisecond timestamp");
- `IMAGE` an attachment object `{ id, url, alt }` (`id` `hubspot:` + SHA-256 hex of the URL); `FILE` an attachment
  object `{ id, url }` the same way;
- `FOREIGN_ID` a list of row IDs; `SELECT` the option's name; `MULTISELECT` the names;
- every other type as given.

The guide documents the value shape of only 14 types (S2); the recorded cases pin the shapes the contract task can
confirm, and the rest stay "as given".

**CRM reading.** Every page of `GET /crm/v3/objects/{objectType}?limit=…&archived=false(&properties=…)`. Output keys:
`_id` (`id`), `_type` (`objectType`), `_locale` `null`, `_createdAt` (`createdAt`), `_updatedAt` (`updatedAt`),
`_publishedAt` `null`, then the properties by name, in the order of `properties` (or the first record's order), each as
HubSpot gives it (strings). No list-and-reuse in Wave 7 (D11).

**Change detection.** `blog`: `state` holds `updated` and `fullAt`; the check is one request,
`posts?limit=1&state=PUBLISHED&archived=false&updatedAfter=<updated>`: no result means unchanged. `hubdb` and `crm`:
no check; every fetch reads everything, and the output's SHA-256 decides, as for the SQL kinds without a watermark. The
24-hour full fetch catches blog deletions.

**Errors.** `401` is `AUTH_FAILED`; `403` is `AUTH_FAILED` naming the missing scope when HubSpot's `message` names one,
and the tier note ("The blog API needs Content Hub Starter or higher; HubDB, Professional or higher", R-CMS §3.8); `404`
is `NOT_FOUND`; `429` as for every connector.

**Form.** `suggest`: `{ "key": "_id", "referenceMatch": "key", "html": ["postBody", "postSummary"], "translationOf":
"translatedFromId" }`. A translated post's `translatedFromId` is its primary post's ID; the EmDash Map step proposes it
only when the sample has the key (Wave 6 §3.2).

**Wording.** Docs and articles say "publish", "sync" or "move your blog", never "replace HubSpot" (owner ruling; HubSpot
Developer Terms §4.B.5, R-CMS §3.5).

### 4.6 Oracle (`oracle`)

**Where it runs** (R-DATA §2.4; owner ruling). Direct on EmDash on Node; through Flux Relay on EmDash on Workers and on
WordPress. PHP's `oci8` left PHP's bundle in 8.4 and needs Oracle Instant Client, so WordPress joins SQL Server on Relay.
`connectors.md` §1's table gains the row `Oracle | oracle | direct (node-oracledb Thin) | Relay | Relay`.

**Driver.** `oracledb` on npm, Thin mode (pure JavaScript, the default; "Apache-2.0 OR UPL-1.0"; no Instant Client).
Thin mode "Connects directly to database version 12.1 and later" and "does not support connections using Oracle
Database native network encryption or checksumming" (R-DATA §2.4, citing node-oracledb's Thin/Thick appendix). The owner
accepted these limits on 2026-12-29; the docs state them. It joins `@fluximporter/connectors`' Node entry, EmDash Pro's
runtime `dependencies` (beside `mysql2`, `pg` and `tedious`) and Relay, never the Node-free `./api` entry. The engine
imports `oracledb` lazily inside `open()`, so a site that never uses Oracle never loads it. The version pinned is the
newest release at least 14 days old on the day it is pinned (the workspace's `minimumReleaseAge`; owner decision, no
exemption): 26.2.0, released 2026-12-24, qualifies from 2027-01-07.

**Configuration.** The SQL kinds' fields (`connectors.md` §2.12), so the four read alike:

| Field | Type | Required | Default |
| --- | --- | --- | --- |
| `host` | string | yes | |
| `port` | integer | no | `2484` when `encrypt` is `true`, `1521` when it is `false`. Oracle's TCPS isn't negotiated in-band like the other SQL kinds' TLS: it is a separate listener, by convention on port 2484. |
| `database` | string | yes | The **service name** (the form labels it "Service name"): `^[A-Za-z0-9_.$#-]{1,128}$`. |
| `user` | string | yes | |
| `password` | string, secret | yes | |
| `encrypt` | boolean | no | `true`: TCPS (TLS). `false`: plain TCP; the login exchange is Oracle's own, but the rows travel in clear text, and the admin says so as for the other kinds. |
| `ca` | string | no | PEM certificates trusted in addition to the system's, when node-oracledb Thin accepts PEM content for TCPS (the contract task checks node-oracledb's TLS docs; without such an option, `ca` isn't offered). |
| `query` | string | yes | 1 to 65,536 characters; must not end with `;` (the connector names it). |
| `pageSize` | integer | no | `1000` |
| `watermark` | string | no | none |

`trustServerCertificate` isn't offered: node-oracledb Thin documents no switch that skips the certificate check (the
contract task confirms; if one exists it is still left out, D12).

A connection failure (refused, reset or timed out) with `encrypt` on adds the hint: "Oracle serves TLS on its own
listener (often port 2484): check the port, or turn encryption off if the server has no TLS listener."

**TCPS is tested.** The contract task configures a TCPS listener in the pinned `gvenzl/oracle-free` image, following the
image's own documentation if it gives a TCPS setup, or else by hand in the compose file's seed (a wallet with a
self-signed certificate and a `TCPS` listener entry), and adds the cases `tcps-connects` (with `ca`, if offered) and
`tcps-wrong-port-hint`. It records which route it took.

**Session.** After the login, on one connection:

1. `ALTER SESSION SET TIME_ZONE = 'UTC'`.
2. `SELECT SYS_EXTRACT_UTC(SYSTIMESTAMP) FROM DUAL`: the session's `before` (MySQL's `SqlSession.before` pattern). It is
   read **before** the snapshot, so it is "at or before the moment the query's rows are fixed", as `connectors.md` §4
   requires.
3. `SET TRANSACTION READ ONLY`, so the watermark check and the query read the same data ("a read-only transaction …
   sees only data committed before it began"; Oracle's SET TRANSACTION reference,
   <https://docs.oracle.com/en/database/oracle/oracle-database/23/sqlrf/SET-TRANSACTION.html>). `SET TRANSACTION` must
   be the first statement of a transaction. If Oracle refuses it after step 2's query (the contract task records
   whether it does, against the Docker image), the engine sends `COMMIT` between steps 2 and 3, which ends the
   query-only transaction and changes nothing.
4. The watermark check, when `watermark` is set:
   `SELECT COUNT(*), MAX("<watermark>"), SYS_EXTRACT_UTC(SYSTIMESTAMP) FROM (\n<query>\n) flux_watermark`. Its third
   column is the `after` clock. There is no separate `clockSql` for Oracle. Oracle refuses `AS` before a table alias, so
   there is none (SELECT reference, <https://docs.oracle.com/en/database/oracle/oracle-database/23/sqlrf/SELECT.html>).
   A `"` in the name is doubled.
5. The query, read a page at a time (a result set's `getRows(pageSize)`, R-DATA §2.2).

`connectors.md` §4's engine table gets the Oracle row with these two statements (the clock before the snapshot, the
check with its own clock), and `watermark.json` and `clock.json` pin them.

**Timeouts.** Oracle has no per-session statement limit like MySQL's `max_execution_time`; node-oracledb's
`connection.callTimeout` limits each round trip on the client, set to the time left of the fetch's total (R-DATA §2.2).
The docs say the limit is client-side only.

**Column names.** Oracle upper-cases unquoted names, so `SELECT sku FROM products` gives the key `SKU`. The docs show
`SELECT sku AS "sku"`, and the watermark names the column as the output does.

**Types** (added to `connectors.md` §3.2):

| Oracle type | JSON value |
| --- | --- |
| `NULL` (any type) | `null` |
| `NUMBER` with scale 0 and precision 1 to 18 | number when between -(2^53 - 1) and 2^53 - 1, else a string of its digits |
| any other `NUMBER` (a scale, or no precision) | string with the exact decimal value, as node-oracledb Thin's string fetch writes it (pinned by the Docker fixtures) |
| `BINARY_FLOAT`, `BINARY_DOUBLE` | number; `NaN` and infinities are `QUERY_FAILED` |
| `VARCHAR2`, `NVARCHAR2`, `CHAR`, `NCHAR`, `CLOB`, `NCLOB`, `LONG` | string (LOBs fetched as strings) |
| `DATE` | ISO 8601 date and time to seconds with `.000`, without offset: `"2026-03-01T09:30:00.000"` |
| `TIMESTAMP` | ISO 8601 to milliseconds, without offset (finer digits truncated) |
| `TIMESTAMP WITH TIME ZONE`, `TIMESTAMP WITH LOCAL TIME ZONE` | ISO 8601 in UTC with `Z` |
| `RAW`, `BLOB`, `LONG RAW` | string, base64 with padding |
| `ROWID`, `UROWID` | string |
| `BOOLEAN` (23ai) | `true` or `false` |
| any other type (`INTERVAL`, `JSON`, `XMLTYPE`, object types, `VECTOR`) | `QUERY_FAILED` naming the column; `CAST` or `TO_CHAR` it in the query |

How the engine reads each type (fetch type handlers, string fetches) is the implementer's; the shared fixtures, recorded
from `gvenzl/oracle-free` (Oracle Database Free 23), pin the bytes, as `docs/shared/sql-fixtures/` does for the other
engines.

**Errors.** A refused login (`ORA-01017`) is `AUTH_FAILED`; a server requiring native network encryption refuses Thin
mode, which is `CONNECT_FAILED` with the hint "This server requires Oracle native network encryption, which Flux
Importer doesn't support: connect over TCPS (encrypt on)"; any other connect failure is `CONNECT_FAILED`; a failed
statement is `QUERY_FAILED` with the `ORA-` code and message through `quoteSafely`. The contract task records the exact
error codes from the Docker image and node-oracledb's error list.

**Relay.** `SocketConnectorKind` gains `oracle`, so Relay's config accepts `kind: "oracle"`, serves its JSON Lines like
the other SQL kinds, and its image gains `oracledb`. WordPress Pro's `RelaySetup` names Oracle in its labels and help
("Database through Flux Relay (SQL Server, MySQL, PostgreSQL, Oracle)"). Nothing else changes on WordPress.

### 4.7 Cloud drives (`google-drive`, `dropbox`, `onedrive`)

All three produce a file (`connectors.md` §3.1), as S3 does: the newest file matching a path or glob, staged byte for
byte, read by the existing CSV, JSON, JSONL, XML and XLSX parsers in the format the admin confirms (proposed from the
extension). They are HTTPS only, so direct on every runtime, from the Node-free `./api` entry (R-DATA §4.4).

**Shared rules.**

- **Path and glob.** A file path, or a folder path whose last segment is a glob (`/Exports/stock-*.csv`), split with
  `glob.ts`'s `splitPath` and matched with `globMatcher`, exactly as S3 (`connectors.md` §2.9). Google Drive names its
  folder by ID instead (below).
- **Newest.** `pickNewest` over the matches (modification time, then the greatest name in code-point order). No match is
  `NOT_FOUND` naming the folder and the glob. Folders, and Google-native documents on Drive, never match.
- **State.** `{ path, size, mtime, etag }`: the file's ID or path, its listed size, its modification time in Unix
  seconds, and the provider's version tag (Drive `md5Checksum`, else `""`; Dropbox `rev`; OneDrive `eTag`). All four
  equal to the last fetch's means unchanged, with no download (unless `force`). After a download, an equal SHA-256 and
  size is unchanged too (the core's rule).
- **Size.** A listed size over `maxBytes` is `TOO_LARGE` before any download.
- **Known length.** The output streams with the **listed** size as `bytes`, and the connector declares
  `streamsWithKnownLength`, so EmDash on Workers keeps the site's full limit (Wave 6 §4.6). A download's
  `Content-Length`, when present, must equal the listed size, else `CONNECT_FAILED` ("the file changed since it was
  listed"); when absent, the stream is counted and must end at exactly the listed size, else `CONNECT_FAILED`. So the
  design doesn't depend on whether a provider sends `Content-Length` (section 10 F2).
- **WordPress** downloads in resumable steps as `S3Step` does: a step that ends mid-file keeps what it wrote, the next
  sends `Range: bytes=<written>-`, a `200` to a ranged request restarts the file from 0 with that answer, and a `206`
  whose `Content-Range` isn't the range asked for is `CONNECT_FAILED`. So the design doesn't depend on whether a
  provider honours `Range` either.
- **A resumed download checks the file's version** (added in review). The first step records it (Drive `version`, or
  `modifiedTime` without one, so Drive's `fields` include `version`; Dropbox `rev`; OneDrive `eTag`), and each later
  step reads the file again and compares it. A changed version restarts the download from 0 once, instead of joining
  two versions; a second change is `CONNECT_FAILED` (`connectors.md` §2.27).
- **Pickers** list folders only (`pro/<kind>/folders`), at most 1,000 items, each labelled with its name.
- **Errors.** `401` after the token source's one `invalidate()` (or a fresh service-account token) is `AUTH_FAILED`;
  `403` is `AUTH_FAILED` naming what to grant; `404` is `NOT_FOUND`; `429` as for every connector.

#### Google Drive (`google-drive`)

- **Auth.** A Google service account only (owner ruling: no Picker, no tokens in the browser). The user shares the file
  or folder with the service account's e-mail address, as for Sheets. Scope
  `https://www.googleapis.com/auth/drive.readonly`. `google-auth.ts` (`GoogleAuth.php`) takes the scope as a parameter,
  and its token cache keys by the key **and** the scope, so a Sheets token is never used for Drive or the reverse.
- **Configuration.** `file` (a file ID, `^[A-Za-z0-9_-]{1,256}$`, or a URL containing `/file/d/<id>`), or `folder` (an
  ID, or a URL containing `/folders/<id>`) with `pattern` (a glob, default `*`); exactly one of `file` and `folder`, else
  `BAD_CONFIG`. `serviceAccountKey` (secret). The folder picker lists folders the service account can see
  (`q=mimeType = 'application/vnd.google-apps.folder' and trashed = false`).
- **Listing** (<https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list>):
  `GET https://www.googleapis.com/drive/v3/files?q='<folder>' in parents and trashed = false&fields=nextPageToken,files(id,name,mimeType,size,modifiedTime,md5Checksum)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true`,
  every page, at most 100 pages. The folder ID is checked against its pattern before it goes into `q`, so it can hold no
  quote. A single file: `GET …/files/<id>?fields=id,name,mimeType,size,modifiedTime,md5Checksum&supportsAllDrives=true`.
- **Google-native files** (`mimeType` starting `application/vnd.google-apps.`) are refused: "This is a Google Sheets
  file: use the Google Sheets source" (or "a Google Docs file, which can't be imported"). Drive's export is "limited to
  10 MB" and Sheets has its own source (R-DATA §4.2).
- **Download** (<https://developers.google.com/workspace/drive/api/guides/manage-downloads>):
  `GET …/files/<id>?alt=media&supportsAllDrives=true` with `Authorization: Bearer`. A `2xx` is the file. A `3xx` (section
  10 F1, spike S1): the connector reads `Location`, and fetches it once through the core's guarded fetch **without** the
  `Authorization` header; a second `3xx` is `CONNECT_FAILED`. The listed-size rule applies to whichever answers. Both
  the `2xx` and the `3xx` path are main recorded cases until S1 runs at article capture.
- **Hosts.** `www.googleapis.com`, `oauth2.googleapis.com` (already in `GOOGLE_HOSTS`); a redirect target only through
  the guard.

#### Dropbox (`dropbox`)

- **Auth.** A `credential` field: an `oauth2-code` credential with the `generic` profile (owner ruling). The docs give
  the exact values (R-DATA §4.3): authorise URL `https://www.dropbox.com/oauth2/authorize?token_access_type=offline` (the
  core appends its parameters with `&`, `connectors.md` §10.9), token URL `https://api.dropboxapi.com/oauth2/token`, scope
  `files.metadata.read files.content.read`, PKCE (always sent). "App folder" access is the least privilege; "Full Dropbox"
  reaches an existing shared folder. Team spaces (`Dropbox-API-Path-Root`) are out of scope.
- **Configuration.** `path` (a file path or a folder path with a glob, 1 to 1,024 characters, starting with `/`) and
  `credential`.
- **Listing** (<https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/download>, R-DATA §4.2):
  `POST https://api.dropboxapi.com/2/files/list_folder` with `{ "path": "<folder>", "recursive": false,
  "include_deleted": false }`, then `/2/files/list_folder/continue` with `{ "cursor" }` while `has_more`, at most 100
  pages; entries with `.tag` `file` carry `name`, `path_lower`, `size`, `server_modified`, `content_hash` and `rev`. A
  single file: `POST /2/files/get_metadata` with `{ "path" }`. How the top folder is named in `path` follows the
  list_folder reference, which the contract task quotes.
- **Download.** `POST https://content.dropboxapi.com/2/files/download` with `Authorization: Bearer` and
  `Dropbox-API-Arg: {"path":"<path_lower>"}`, the JSON with every character above U+007E written as `\uXXXX` (R-DATA §4.2),
  and no body.
- **Errors.** Dropbox answers endpoint errors with `409` and an `error_summary` (its error-handling page,
  <https://docs.dropboxapi.com/dropbox-api/docs/error-handling>): one starting `path/not_found` is `NOT_FOUND`; any other
  is `BAD_CONFIG` quoting the summary.
- **Hosts.** `api.dropboxapi.com`, `content.dropboxapi.com`, pinned. The token request goes through the core's OAuth
  code (guarded).

#### OneDrive (`onedrive`)

- **Auth.** A `credential` field (owner ruling: generic OAuth), one of:
  - `oauth2-code`, `generic`: authorise `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/authorize`, token
    `…/oauth2/v2.0/token`, scope `offline_access Files.Read`, `<tenant>` a tenant ID, or `common` or `consumers` for
    personal accounts. `Files.Read` reaches the user's own files and needs no admin consent (R-DATA §4.3);
  - `oauth2-client`, `generic` (app-only, unattended): token `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token`,
    scope `https://graph.microsoft.com/.default`, application permission `Files.Read.All` with admin consent.

  The connector reads `tokens.credential.kind` to know which it has.
- **Configuration.** `drive`: `me` (default; only with `oauth2-code`) or a drive ID (`^[A-Za-z0-9!_-]{1,128}$`; required
  with `oauth2-client`); `path` (as Dropbox's); `credential`. A drive picker isn't offered in Wave 7; the docs show where
  to find a drive ID.
- **Listing** (R-DATA §4.2, <https://learn.microsoft.com/graph/api/driveitem-get-content>): with a glob,
  `GET https://graph.microsoft.com/v1.0/<me/drive | drives/<drive>>/root:/<folder>:/children`, following
  `@odata.nextLink` (on `graph.microsoft.com` only), at most 100 pages; items with a `file` facet carry `id`, `name`,
  `size`, `lastModifiedDateTime` and `eTag`. A file path: `GET …/root:/<path>`. Path segments are percent-encoded.
- **Download.** The chosen item is read again by ID (`GET …/items/<id>`) for its `@microsoft.graph.downloadUrl`, a
  short-lived, pre-authenticated URL; the file is fetched from it through the core's guarded fetch, **without** the token
  (its host varies by tenant). `/content` isn't used: it answers `302` to the same URL, and connectors follow no
  redirect (R-DATA §4.2). On WordPress each step reads the item again for a fresh URL; a changed `eTag` restarts the
  download once (as S3's `412`), and a second change is `CONNECT_FAILED`.
- **Errors.** `403` is `AUTH_FAILED`: "This sign-in can't read that drive: files outside your own OneDrive need
  Files.Read.All with an administrator's consent".
- **Hosts.** `graph.microsoft.com`, pinned; the download URL through the guard; the token host through the core's OAuth
  code.

## 5. Change detection, all connectors

| Connector | Check | Requests | Catches | Left to the 24-hour full fetch and `force` |
| --- | --- | --- | --- | --- |
| Odoo | `search_count` + newest `write_date` | 2 (+1 version, +1 `authenticate` on 16-18, +2 DNS) | edits, additions, deletions | variant-only and category-name edits |
| Akeneo | any model or product `updated` after the last | 1 token + 2 | edits, additions | deletions |
| Webflow | `total` + newest `lastUpdated` | 1 | edits, additions, deletions (when `total` is given) | referenced items' changes |
| Drupal | newest `changed` | 1 (+2 DNS) | edits, additions | deletions, related entities' edits |
| HubSpot `blog` | any post `updatedAfter` the last | 1 | edits, additions | deletions, author and tag renames |
| HubSpot `hubdb`, `crm` | none: the output's SHA-256 | every page | everything | |
| Oracle | the SQL kinds' watermark check (`connectors.md` §4) | 2 statements | as for the other SQL kinds | as for the other SQL kinds |
| Drives | `{path, size, mtime, etag}` from the listing | the listing | everything | |

## 6. Limits and Workers

Requests per fetch, and what fits in Workers Free's 50 subrequests (one is the licence check; a guarded host costs 2 DNS
lookups, `connectors.md` §5). The change check runs in the same invocation as the fetch it lets through, so its
requests count too. Media downloads and the import job's `downloadHeaders` calls belong to the import job's batches,
not the fetch: they aren't charged to the batch's lookup budget either, which is safe because a Workers batch holds at
most about 10 downloads (`WORKERS_LOOKUP_BUDGET` 600 / `COST_MEDIA` 60) and the header adds at most one token request,
two DNS lookups and the licence check to them (section 3.4 step 7).

| Connector | Requests for `n` records | Workers Free | Workers Paid |
| --- | --- | --- | --- |
| Odoo `products` (JSON-2) | 1 + 2 DNS + 1 version + 2 check + 1 `fields_get` + `ceil(n / 100)` + related reads | about 3,800 products (JSON-RPC, and Odoo 16 to 18's extra version request, take 2 more requests; `connectors.md` §2.21.7) | the 120 s total and the size limit bind first |
| Akeneo | 1 + 2 DNS + 1 token + 2 check (sharing the token) + 1 channel + attribute and category pages + `ceil(models / 100)` + `ceil(products / 100)` | about 3,800 products and models (R-ERP §4.4) | as above |
| Webflow | 1 + 1 check + 1 schema + `floor(n / 100) + 1`, paced 1 a second | 4,699 items | 240 s at 1 a second: about 23,000 items |
| Drupal | 1 + 2 DNS + 1 sign-in check (`basic`) + 1 check + 1 (page 1 again with the derived `include`) + `ceil(n / 50)` | about 2,200 entities, fewer when access thins pages | the time and size limits |
| HubSpot `blog` | 1 + 1 check + `ceil(authors / 100)` + `ceil(tags / 100)` + `ceil(n / 20)` | about 900 posts | the time and size limits |
| HubSpot `hubdb` | 1 + 1 table + one request per page of HubSpot's own size (no `limit` sent, S2) | 48 pages of HubSpot's default size | the time and size limits |
| HubSpot `crm` | 1 + `ceil(n / 10)` | about 480 objects | the time and size limits |
| Oracle | through Relay: 1 URL request (+2 DNS) | the size limit | the size limit |
| Drives | 1 + listing pages + 1 download (+1 item read and 2 DNS for OneDrive; +1 token for Drive when not cached; +1 request and 2 DNS for a Drive redirect hop; +3 when an OAuth token refreshes) | the size limit | the size limit |

A fetch past 50 on Workers Free fails with `CONNECT_FAILED` naming the subrequest limit, and the docs say large sources
on Workers need the Paid plan, as in Wave 6. Each API connector has a `-workerd` test that replays its largest
recorded case and checks the request count against this table's formula.

## 7. Presets

Each preset sets `sources` to its connector's kind. Variants `require` keys only their connector writes, so they never
match another JSON Lines feed. `key` is `_id`; `rules` is `{ "mode": "upsert" }`; no preset writes `children` (Wave 6
D5); taxonomy expressions wrap their result in `[…]`.

| Preset | Variants (requires) | Style | Roles |
| --- | --- | --- | --- |
| `odoo.json` | `products` (`list_price`, `product_variant_ids`), `blog-posts` (`blog_id`, `content`), `events` (`date_begin`, `date_end`) | exact: Odoo's fields are fixed | title `name`; content `website_description`, else `description_ecommerce` (products), `content` (posts), `description` (events), HTML, images imported; excerpt `description_sale` (products), `teaser` (posts), `subtitle` (events); image `image_1920`; price `list_price`; sku `default_code`; categories taxonomy `[public_categ_ids_names]`, tags `[tag_ids_names]`; author `author_id_name` (text); `source_url` `website_url` (absolute, section 4.1); `publishedAt` `_publishedAt` (posts); event start `date_begin`, end `date_end`, venue `address_id_name` |
| `akeneo.json` | `products` (`family`, `categories_labels`) | common names (the attribute codes are the PIM's own) | title `name ? name : label ? label : _id`; content `description ? description : long_description`, HTML; excerpt `short_description`; image `image ? image : picture ? picture : main_image`; sku `sku ? sku : identifier`; categories `[categories_labels]` |
| `webflow.json` | `items` (`isDraft`, `isArchived`) | common names (Webflow's blog template's slugs) | title `name`; slug `slug`; content `post-body ? post-body : body ? body : content`, HTML; excerpt `post-summary ? post-summary : summary`; image `main-image ? main-image : thumbnail-image ? thumbnail-image : image`; author reference `author`; `publishedAt` `_publishedAt` |
| `drupal.json` | `nodes` (`status`, `path`) | common names, `wp_post_status` | title `title`; content `body`, HTML; excerpt `body_summary`; image `field_image ? field_image : field_media_image`; tags `[field_tags_names]`; `source_url` `path` (the absolute alias, section 4.4); author reference `uid`; `publishedAt` `_createdAt`; `wp_post_status` `status ? 'publish' : 'draft'` |
| `hubspot.json` | `blog-posts` (`postBody`, `blogAuthorId`) | exact | title `name`; slug `slug`; content `postBody`, HTML; excerpt `postSummary`, HTML; image `featuredImage` with its `alt`; author `author` (text); tags `[tags]`; seo description `metaDescription`; `source_url` `url`; `publishedAt` `_publishedAt` |

WordPress targets follow the Wave 6 tables (`post_title`, `post_content`, `post_excerpt`, `post_thumbnail`, `post_tag`,
`meta:source_url`, `meta:price`, `meta:sku`, `meta:event_start`, `meta:event_end`, `meta:venue`). The exact role keys,
match names and expressions are written into the files by the contract tasks, with preset fixtures
(`docs/shared/fixtures/presets/<prefix>-<case>.jsonl` and `.expected.json`, prefixes `odoo-`, `akeneo-`, `webflow-`,
`drupal-`, `hubspot-`) and a `not-a-cms` sample that gives `PRESET_NO_MATCH` for each new preset. Expression syntax is
the template format's (JSONata); a hyphenated key such as `post-body` is written in backticks, as `connectors.md` §3.3
says for names a path can't hold.

## 8. Outbound hosts

| Host | Used by | Rule |
| --- | --- | --- |
| `api.webflow.com`, `api.eu.webflow.com` | Webflow | Pinned, chosen by `region`. |
| `api.hubapi.com` | HubSpot | Pinned. |
| `www.googleapis.com`, `oauth2.googleapis.com` | Google Drive | Pinned (already in `GOOGLE_HOSTS`). |
| `api.dropboxapi.com`, `content.dropboxapi.com` | Dropbox | Pinned. |
| `graph.microsoft.com` | OneDrive | Pinned. |
| The Odoo, Akeneo and Drupal base URLs; a Drive redirect target; OneDrive's download URL; OAuth token URLs | those connectors; the core's OAuth code | The core's guard (`connectors.md` D15): public addresses only, private in development, no redirect followed by connectors. |
| The Oracle host | EmDash on Node, Relay | TCP 1521 (or the configured port), from Node or Relay only. |
| Media hosts (Webflow's and HubSpot's CDNs, Odoo, Akeneo, Drupal) | The core's media download | Not the connector: the core's media fetch and its guard. |

The EmDash Pro README's "Outbound hosts" table and WordPress Pro's readme gain these rows.

## 9. Secrets

| Connector | Secrets | Notes |
| --- | --- | --- |
| Odoo | `apiKey` | |
| Akeneo | `clientSecret`, `password` | `clientSecret` is a new secret name: it joins Pro's `SECRET_NAMES` (`packages/connectors/src/fields.ts`), WordPress Pro's list, and `connectors.md` §2.5. The free cores don't list secret names. |
| Webflow, HubSpot | `token` | HubSpot `hubdb` may have none. |
| Drupal | `password` (basic) or `credential` (OAuth) | |
| Oracle | `password` | |
| Google Drive | `serviceAccountKey` | |
| Dropbox, OneDrive | `credential` | Tokens live in the core's token store (`connectors.md` §10.4). |

The Akeneo token, the Drupal Basic value and every `downloadHeaders` answer join the secrets `quoteSafely` withholds.

## 10. Open facts and spikes

| # | Fact | Status | Effect if it goes the other way |
| --- | --- | --- | --- |
| F1 | Does Drive `files.get?alt=media` answer directly or redirect? Google's page doesn't say (its curl sample uses `-L`), R-DATA §4.2. | **Spike S1**, live, deferred to the Drive article's capture (ruling, 2026-12-29), with the owner's existing Google Cloud service account. | None for the build: the connector handles a `2xx` and a one-hop `3xx` without the token (section 4.7), and both are main recorded cases. If S1 finds a redirect target that refuses a request without the token (a `401` there), the Drive section and both platforms are fixed before the Drive article publishes; until S1 runs, the R1 release notes and the Drive docs list the redirect behaviour as unconfirmed. |
| F2 | Do Dropbox and OneDrive downloads carry `Content-Length`? R-DATA §7. | **Designed away.** | None: the listed size is the known length; a present header must match it (section 4.7). |
| F3 | Do Dropbox and OneDrive's download URLs honour `Range`? | **Designed away.** | None: WordPress restarts from 0 on a `200`, as S3 (section 4.7). |
| F4 | Does Webflow's Data API work with a site token on the free Starter plan? R-CMS §1.6. | **Spike S3**, live, deferred to the Webflow article's capture (ruling, 2026-12-29), with the owner's Webflow account. | Only the article capture: automated tests replay recorded exchanges. If Starter refuses, the owner chooses a paid site plan for the capture month (section 14). |
| F5 | Odoo's `bin_size` context makes binary fields answer their size. | Checked in the contract task against the Docker images (17, 18, 19). | If not, the connector doesn't read the binary fields: it writes the image attachment for every published record, and a record without an image fails only that field, which the preset sets to drop. The contract task records which applies. |
| F6 | HubSpot's maximum `limit` for blog posts, HubDB rows and CRM objects. | **Done: spike S2** (`spike-s2-hubspot.md`, 2026-12-29). No maximum is stated anywhere; defaults are posts 20, authors and tags 100, CRM 10, HubDB rows none. | The connector sends only those defaults, and no `limit` for HubDB rows (section 4.5). |
| F7 | Akeneo variant products include inherited values in the product list answer. | Checked in the contract task against the CE Docker recording. | If not, the connector merges the parent models' values into each variant itself (model values first, the variant's own winning). |
| F8 | Akeneo's media download answers directly (no redirect to another origin). | Checked in the contract task against CE; SaaS unconfirmed. | None: a cross-origin redirect drops the header (section 3.5). If SaaS's target needs the token, those images fail with the fixed message, and Wave 8 revisits. |
| F9 | Where Webflow lists a site's locales (for a locale picker). | Contract task reads the Get Site reference. | Without it, `locale` stays typed (`allowOther`, no picker). |
| F10 | Does a Webflow item keep its `id` across `cmsLocaleId`s? R-CMS §1.7. | **Spike S3**, deferred to capture. | Without confirmation, no `translationOf` hint; a user can still map it. |
| F11 | Drupal fresh installs leave JSON:API off. R-CMS §2.2 ("from Drupal practice"). | Contract task's Docker recording. | Docs wording only. |
| F12 | node-oracledb Thin: a PEM CA option for TCPS, and no "skip the check" switch. | Contract task reads node-oracledb's TLS docs and tests TCPS against the Docker image (section 4.6). | `ca` is offered or not. |
| F13 | Oracle error codes for a refused login and a native-network-encryption refusal. | Contract task, against the Docker image. | Message wording only. |
| F14 | The HubDB table reference's column-type list and its table endpoint. | **Done: spike S2.** The 22-type enum is in section 4.5. | Types without a documented value shape are written as given. |
| F15 | Does Drupal's private-file route (`/system/files/…`) accept Basic auth, and a `simple_oauth` Bearer token? R-CMS §2.3 checks Basic only for JSON:API content. | Contract task downloads one private file from the Docker site with each (section 4.4). | Basic refused: `auth` only with `oauth`, and `downloadHeaders` answers `null` for `basic`. Both refused: no `auth`, and private files aren't imported. The docs say which. |
| F16 | Does Odoo serve `product.product` and `product.image` images to anonymous visitors for a published product? R-ERP §2.4 shows the check only for models with `website_published`. | Contract task makes an anonymous GET of each image URL kind in the Docker recording (section 4.1). | A refused kind isn't written (`image: null`, `images: []`), and the docs say so. |
| F17 | Which time zone Akeneo reads the `updated` filter's `YYYY-MM-DD HH:MM:SS` in. | Contract task records CE with a PIM time zone other than UTC (section 4.2). | Until pinned, the check filters from 24 hours before the stored time, so it can only answer "changed" more often. |
| F18 | Does Oracle accept `SET TRANSACTION READ ONLY` after a query in the same session? | Contract task, against the Docker image (section 4.6). | If not, the engine sends `COMMIT` before it. |

**Why only three spikes.** Each other open fact is either designed away (F2, F3, F8) or settled by a local Docker image
that a contract task records from (F5, F7, F11-F13, F15-F18), which programme call 4 allows ("emulators, not
accounts"). S1 and S3 need a live account, which call 4 keeps for article capture, so they run then (ruling, 2026-12-29)
and no train waits for them.

## 11. Deviations

- **D1. A `downloadHeaders` hook, not headers on `refreshAttachment`.** The brief allows "`refreshAttachment` (or an
  equivalent hook)". Headers per attachment would hit the 1,000-refresh cap on any catalogue and cost a token request per
  image (section 3.1). *Recommendation:* the per-origin hook of section 3.3.
- **D2. WordPress keeps its own guarded transport.** The brief says "On WordPress the download moves to
  `wp_safe_remote_get`", and the research describes a `download_url()` path. WordPress free no longer has one: since
  parity slice 3, media go through `Media\MediaFetcher` over `WpHttpTransport` (`wp_remote_request` with
  `CURLOPT_RESOLVE` pinning, a headers deadline, streaming to a temporary file with the size cap, and the guard on every
  hop). That transport already takes headers. `wp_safe_remote_get` would lose the pin and the private-network rule of
  development sites (`WpHttpTransport`'s docblock says why it isn't used). *Recommendation:* add the header to
  `MediaFetcher`; no transport change.
- **D3. Redirects keep the media fetcher's rule, and the header never crosses origins.** The brief says to keep the
  "no-redirect rules". Connectors never follow redirects (D15), but the core's media download has always followed up to
  5 guarded hops, which CDN-hosted files need. *Recommendation:* keep that, and drop the header at the first hop to
  another origin for good, as the URL source does with its credential header. Refusing every redirect on authenticated
  downloads would break a provider that hands files to signed storage URLs.
- **D4. Google Drive: service account only.** R-DATA §4.9 also proposed an API key for "anyone with the link" files.
  Those already import through the free URL source, which follows Drive's redirects (R-DATA §0). *Recommendation:* the
  owner ruling's service account only.
- **D5. Akeneo's password grant lives in the connector.** Neither OAuth kind supports it, and adding it to `oauth2-client`
  would be core work on both platforms for one provider (R-ERP §4.3). *Recommendation:* in-connector, nothing stored.
- **D6. Odoo: published records only.** Unpublished records' images need Odoo's session cookie, not a bearer header
  (R-ERP §2.4), so the shared piece doesn't cover them. *Recommendation:* published only; revisit if users ask.
- **D7. Odoo image identity includes `write_date`.** The image URL doesn't change with the image; the attachment
  checksum would need extra reads of `ir.attachment` that integration users may not be allowed. *Recommendation:*
  accept one re-download per record edit, and say so.
- **D8. Drupal paragraphs stay objects.** R-CMS §2.7 proposed also writing `_paragraphsHtml`. Which paragraph fields are
  text, and in what order they join, varies per site, and getting it wrong silently loses content. *Recommendation:*
  paragraphs as objects for child maps; HTML rendering later.
- **D9. HubSpot on the v3 paths.** The date-versioned paths are the newer ones (R-CMS §3.2), but the authors and tags
  guides read here document v3 only. Spike S2 found HubSpot now files the v3 references under "legacy", still
  documented. *Recommendation:* v3 for all three modes in Wave 7, one version for the whole connector; move with
  HubSpot's deprecation notices.
- **D10. HubSpot without OAuth.** A service key is lighter than registering an app, and PKCE support wasn't confirmed
  (R-CMS §3.3). *Recommendation:* tokens only, as the ruling says.
- **D11. HubSpot CRM without list-and-reuse.** The mirror needs a cheap "changed since" listing, which for CRM means the
  stricter Search API (R-CMS §3.2). *Recommendation:* full reads decided by the output hash; the mirror later if large
  catalogues need it.
- **D12. Oracle without `trustServerCertificate`.** *Recommendation:* TCPS with a checked certificate, or plain TCP with
  the clear-text warning; nothing in between that pretends to be secure.
- **D13. HubSpot blogs aren't filtered by blog.** The posts guide read here documents no blog filter parameter.
  *Recommendation:* every blog's posts in one source; the docs show a template filter on `url` for one blog.

## 12. Site docs and the integrations page

- **Now (Task 4 of the plan):** `src/data/integrations.ts` moves the seven rows (`odoo`, `akeneo`, `webflow`, `drupal`,
  `hubspot`, `oracle`, `cloud-drives`) from `Vote` to `Planned`, with `plan: "Pro"` and the `emdash`/`wordpress` strings
  ("Node and Workers" / "Yes"; Oracle "Node; Workers through Flux Relay" / "Through Flux Relay"). `hubspot`'s name becomes
  "HubSpot (blog, HubDB, CRM objects)". Salesforce, Business Central, email attachments and MongoDB stay `Vote` (Wave 8);
  SAP and Passle stay `Vote`.
- **At each release:** the release's rows become `Available`, and the docs pages publish:
  `src/content/docs/emdash/pro/<odoo|akeneo|webflow|drupal|hubspot|oracle|google-drive|dropbox|onedrive>.md` and their
  twins under `wordpress/pro/` (Oracle's WordPress page is about Relay), plus `drupal-7.md` on both platforms. Each
  covers where to make the key or token with the least privilege, the fields, what each value becomes, change detection,
  limits and the Workers arithmetic (EmDash), outbound hosts (EmDash), errors and what each asks the user to do. The
  template-format reference page documents `auth` and `data-flux-attachment-auth`.

## 13. Articles (the final train)

After each release is live, two articles per integration, and two per drive, following the programme design (keyword
check first, real captures only, two CTAs, links to docs, pricing and the other platform's article). Capture accounts are
asked for at article time (owner ruling):

| Integration | Articles | Capture source and what the owner provides |
| --- | --- | --- |
| Odoo | EmDash, WordPress | Local Docker Odoo 19 with demo data. Nothing. |
| Akeneo | EmDash, WordPress | Local Docker Akeneo CE with the icecat demo catalogue. Nothing. |
| Webflow | EmDash, WordPress | The owner's Webflow account: one site from the blog template with 2-3 collections and a site token (a paid site plan only if S3 finds Starter refused). |
| Drupal | EmDash, WordPress (the Drupal 7 recipe as a section) | Local Docker Drupal 11 with generated content, and a Drupal 7 fixture database. Nothing. |
| HubSpot | EmDash, WordPress | A HubSpot developer account with one test account (90-day Enterprise trials), a service key with read scopes, 2-3 posts, a HubDB table and a few products. |
| Oracle | EmDash, WordPress | Local Docker Oracle Database Free and a local Relay. Nothing. |
| Google Drive | EmDash, WordPress | The owner's existing Google Cloud project's service account and a Drive folder shared with it. |
| Dropbox | EmDash, WordPress | A free Dropbox Basic account and an App Console app (development status). |
| OneDrive | EmDash, WordPress | A personal Microsoft account and an Entra app registration. |

HubSpot's articles say "publish", "sync" or "move", never "replace" (owner ruling). Webflow's articles use the angle
"move your Webflow CMS content" with the customer's own site token; no terms query is sent to Webflow (decided
2026-12-29). The Drive capture also runs spike S1, and the Webflow capture spike S3 (section 10).

## 14. Owner actions and open questions

**Decided on 2026-12-29** (owner rulings and accepted defaults, `progress.md`):

1. **Live spikes S1 and S3** are deferred to article capture, when the owner provides the accounts. No train waits for
   them.
2. **The WordPress media path** keeps the existing guarded `wp_remote_request` transport and adds the header (D2); the
   header is dropped at the first hop to another host (D3).
3. **Release groups R1 and R2** as proposed (section 1). Each publish still waits for the owner's go.
4. **No Webflow terms query.** The customer's own site token; the article angle is "move your Webflow CMS content", as
   R-CMS §1.5 reads the terms.
5. **`oracledb`** gets the newest release at least 14 days old when Task 26 pins it (26.2.0 from 2027-01-07), with no
   exemption.
6. **Odoo 17 and later** are promised; 16 works untested.
7. **Oracle Thin limits** (Oracle Database 12.1 and later; no native network encryption, so TCPS or clear text) are
   accepted and documented.
8. **OneDrive docs** explain tenant admin consent: delegated `Files.Read` (no admin consent) first, app-only
   `Files.Read.All` (admin consent) second.
9. **Pro branches.** Pro Wave 7 work stacks on `emdash-pro-wave-7`, cut from `origin/emdash-pro-wave-6`, until a release
   lands Wave 6 on Pro's `main` (R2's Pro work one level up, on `emdash-pro-wave-7-r2`, section 3.7).
10. **HubSpot page sizes** use only the documented defaults from spike S2, and no `limit` for HubDB rows.
11. **D1-D13** accepted as recommended.

**Still open:**

1. **A paid Webflow site plan** for the capture, only if S3 finds Starter refused. *Default:* ask then.
2. **Capture accounts at article time** (section 13): a Webflow account, a HubSpot developer test account, a free
   Dropbox account, a Microsoft account with an Entra app, and the existing Google Cloud project (S1 runs with it).
   *Default:* asked for when each article starts.

## 15. Calls made (builder check, 2026-12-29)

These were decided while writing the appendix and the plan, by reading both as a builder who knows neither the codebase
nor the research. Each can be overruled by the owner.

1. **The shared piece is a new hook** (`downloadHeaders`), asked per origin per batch, with the attachment key `auth:
   "source"`, rather than headers on `refreshAttachment` (D1). Its input carries token sources so Wave 8's OAuth providers
   can use it unchanged.
2. **Only `Authorization`.** The hook answers one header, named in its type. A provider needing another header later
   widens the type in a contract change.
3. **WordPress keeps its transport** (D2): the brief's `wp_safe_remote_get` premise was out of date; the free plugin's
   media download is already a guarded `wp_remote_request` that takes headers.
4. **Redirects**: guarded, at most 5, header dropped at the first other origin and never restored (D3).
5. **Caps**: 50 header calls per batch or step, fresh re-asks included; a thrown or malformed answer cached as `null`
   for the batch; one fresh re-ask (`fresh: true`) per origin per batch after the header's own `401`, then the origin
   is refused for the batch; no re-ask after a `403`; a busy OAuth token, a token with too little time and a call past
   the minimum time left defer the record instead of failing it (amended by fix round 1 of emdash #221).
6. **Fixed error sentences** for refused authenticated downloads, one per status (credentials for `401`, permission
   for `403`, the expired link for `404` and `410`), never quoting the provider.
7. **Release gate**: Akeneo and Drupal need the core release with the hook (EmDash range, WordPress `interface_exists`).
8. **Odoo**: JSON-2 from 19, JSON-RPC for 16-18, never XML-RPC; published only (D6); paging by `id >` last ID, never by
   offset; `bin_size` to detect images; variant and gallery images only if F16 shows them public; image identity with
   `write_date` (D7); relative `src`/`href` in HTML and `website_url` made absolute.
9. **Akeneo**: password-grant token per fetch, picker call and header call (D5); root models with variants as children;
   simple products as their own records; values flattened by locale and channel with exact-over-null precedence;
   filenames from the media code; `clientSecret` as a new secret name; variants held already shaped until the listing
   ends; the change check widened by 24 hours until F17 pins the time zone.
10. **Webflow**: paced 1 request a second for every plan, `totalMs` 240 s; Option IDs mapped to names; no
    `translationOf` until confirmed.
11. **Drupal**: image and file relationships included automatically when `include` is empty (page 1 requested again);
    formatted text as `processed`; `path` written absolute; paragraphs as objects (D8); private files through the shared
    piece with OAuth, and with Basic only if F15 confirms it; Drupal 7 as a tested SQL recipe.
12. **HubSpot**: v3 paths (D9); only the documented page sizes from S2, and no `limit` for HubDB rows; requests 100 ms
    apart for the burst and public-HubDB limits; author names but no e-mails; `hubdb` and `crm` decided by the output
    hash (D11); every blog in one source (D13); contacts not offered.
13. **Oracle**: service name in `database`; the `before` clock read before `SET TRANSACTION READ ONLY`, the check's own
    clock as `after`; no `AS` before the alias; port 2484 by default with TLS, 1521 without, and a TCPS case; no
    `trustServerCertificate` (D12); `oracledb` loaded lazily; upper-case keys documented.
14. **Drives**: listed size as the known length, so `Content-Length` and `Range` don't matter; Drive redirect followed
    once without the token; OneDrive via `downloadUrl` re-read per step; Dropbox team spaces out.
15. **Three spikes only**: S2 done; S1 and S3 live and deferred to article capture; every train works whatever they
    find.
16. **No secrets over `http`** (Odoo, Akeneo, Drupal with credentials) outside development, and **no forged
    `data-flux-*` attributes** in upstream HTML (names neutralised, section 4).
17. **Fixed numbering** so trains don't collide: `connectors.md` §2.21 Odoo, §2.22 Akeneo, §2.23 Webflow, §2.24 Drupal,
    §2.25 HubSpot, §2.26 Oracle, §2.27 Google Drive, §2.28 Dropbox, §2.29 OneDrive, §3.6 authenticated downloads;
    decisions D55-D57 (shared piece), D58-D59 (Odoo), D60-D61 (Akeneo), D62 (Webflow), D63-D64 (Drupal), D65-D66
    (HubSpot), D67-D68 (Oracle), D69-D71 (drives).
18. **Presets**: five files, Odoo with three variants including events; no presets for Oracle or the drives.
19. **Two release groups** (decided, section 14), with R2's Pro work on its own stacked branch so R1 can be cut
    without the new core range.
20. **Eighteen articles**, two per integration and two per drive.

## 16. References

- Rulings and research: `.superpowers/sdd/integrations/wave-7/progress.md`, `research-brief.md`,
  `research-erp-pim.md`, `research-crm-cms.md`, `research-data-storage.md`.
- Programme design and earlier appendices: `docs/superpowers/specs/2026-12-22-pro-integrations-design.md`, the Wave 1,
  3, 5 and 6 appendices.
- Contracts: `docs/shared/connectors.md` (§2.4-§2.20, §3, §4, §5, §8, §9, §10), `docs/shared/template-format.md` §12.2
  and §13, `docs/shared/presets/README.md`, `docs/shared/fixtures/README.md`.
- Code read: EmDash core `packages/emdash/src/sources/provider.ts`, `sources/media-fetch.ts`, `sources/net.ts`,
  `engine/media.ts`, `engine/refresh.ts`, `plugin/sources.ts`; WordPress free `src/Media/MediaFetcher.php`,
  `src/Media/AttachmentRefresher.php`, `src/Sources/Url/WpHttpTransport.php`, `src/Sources/Url/UrlProvider.php`,
  `src/Sources/Provider/RefreshesAttachments.php`; Pro `packages/connectors/src/config.ts`, `api/s3.ts`,
  `api/google-auth.ts`, `sql/engine.ts`, `packages/emdash-pro/src/providers.ts`, `packages/relay/src/config.ts`
  (branch `emdash-pro-wave-6`); WordPress Pro `src/Connectors/S3/S3Step.php`, `src/Relay/RelaySetup.php`.
- Provider pages read on 2026-12-29: Webflow list live items
  <https://developers.webflow.com/data/reference/cms/collection-items/live-items/list-items-live>; HubSpot posts
  <https://developers.hubspot.com/docs/api-reference/cms-posts-v3/guide>, authors
  <https://developers.hubspot.com/docs/api-reference/cms-authors-v3/guide>, tags
  <https://developers.hubspot.com/docs/api-reference/cms-tags-v3/guide>; Akeneo authentication
  <https://api.akeneo.com/documentation/authentication.html>, endpoint index
  <https://api.akeneo.com/api-reference-index.html>, products <https://api.akeneo.com/concepts/products.html>; Oracle SET
  TRANSACTION and SELECT references (23ai). Every other provider fact cites its research section, which links the
  official page.
