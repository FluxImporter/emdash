# Authenticated media downloads: shared cases

**Hand-written and normative** (`docs/shared/template-format.md` §12.3, `docs/shared/connectors.md` §3.6; design
appendix `docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` §3.4, §3.5 and §3.9). `cases.json` pins
when the core asks a source's provider for a download header, how long it keeps the answer, where it sends the header
and what a refused download says, on both cores: the EmDash core runs every case from this folder, and the WordPress
free plugin runs every case through `Media\MediaImporter` from its pinned copy (`tests/Fixtures/shared/`).

No case holds a real secret: every header value starts `Bearer test-download-token-` (or `Basic dGVzdA`, base64 of
`test`), every stored token starts `test-download-token-`, which no provider issues, and `--check` refuses any other
(below). Hosts are documented example domains (`pim.example.com`, `cdn.example.net`, `files.example.org`,
`img<n>.example.com`). Every case uses the clock `2026-12-29T12:00:00.000Z`.

## A case

```ts
Array<{
  name: string;
  attachments: Array<{
    id: string; url: string; auth?: unknown; expiresAt?: string; refresh?: string;
    mapHit?: true; refreshHit?: true; html?: true;
  }>;
  job?: { kind: "source" | "upload" | "url"; dryRun?: true; feedSource?: true };
  clock?: { mediaLeftMs?: number; leaseLeftMs?: number };
  hook?: Array<{
    origin: string;
    fresh: boolean;
    answer: Record<string, unknown> | null | "throws" | "waiting" | "token-source";
  }>;
  tokenSource?: { accessToken: string; expiresAt: string; refreshTo: string; lockHeld?: boolean };
  refresh?: Array<{ url: string; expiresAt?: string } | null>;
  responses: Array<{ url: string; status: number; location?: string; body?: string; elapsedMs?: number }>;
  now: string;
  expected: {
    requests: Array<{ url: string; authorization: string | null }>;
    hookCalls: number;
    refreshCalls?: number;
    tokenRequests?: number;
    fields: Array<
      | { id: string; media: true }
      | { id: string; deferred: true }
      | { id: string; error: string; messageIncludes: string; messageExcludes?: string }
    >;
  };
}>
```

- **`attachments`**: the media of one import batch (EmDash) or step (WordPress), in order. Each is one record with one
  `image` mapping whose value is the attachment object `{ id, url, auth, expiresAt, refresh }` as written (the keys
  present only). `auth` is given as the connector wrote it, so `auth: true` is a value the core must ignore. These keys
  are the runner's instructions, never part of the value:
  - `mapHit: true`: the attachment's media key (`a` plus the SHA-256 of `id`) is already in the media map, as a ready
    item from an earlier job, and the mapping has no `refresh: true`: a hit.
  - `refreshHit: true`: the same hit, with the map row's `etag` `"fixture-v1"`, and the mapping has `refresh: true`: a
    conditional download (`If-None-Match`) whose `304` reuses the item.
  - `html: true`: the attachment is an image inside HTML instead, in a `portableText` mapping with `format: "html"`:
    `<img data-flux-attachment-id="<id>" data-flux-attachment-auth="<auth>" src="<url>">` (and
    `data-flux-attachment-ref` / `data-flux-attachment-expires` for `refresh` / `expiresAt`).
- **`job`**: absent means a source job, real run, whose source is the provider under test. `kind: "upload"` is a job
  without a source; `kind: "url"` is a job whose source is the free URL source, which has no hook. `dryRun: true` is a
  dry run. `feedSource: true` is a job with a feed source: the job's `sourceId` and `feedSourceId` name two sources
  with different providers, the feed source's provider answers `hook`, and the other provider has a hook that fails the
  case if it is called (`feedSourceId ?? sourceId`).
- **`clock`**: the batch's media time left at its start (`mediaLeftMs`, on the steady clock: until the media deadline)
  and the time until its lease ends (`leaseLeftMs`, on the wall clock). Absent, each is unlimited. The batch's lease
  deadline, where its token deadlines are capped, is the lease end less the core's lease margin (EmDash
  `LEASE_MARGIN_MS`, WordPress `LEASE_MARGIN_SECONDS`: 10 s), so `leaseLeftMs: 15000` leaves 5 s to the lease deadline.
  The runner's clocks move only by a response's `elapsedMs`; nothing else takes time.
- **`hook`**: the provider's `downloadHeaders` answers, in call order. Absent means the provider has no hook (on
  WordPress, doesn't implement `SuppliesDownloadHeaders`). Each call must ask for the next entry's `origin`, as `new
  URL(url).origin` writes it, with the entry's `fresh` (`true` only on the re-ask after a `401`); a call for another
  origin or with another `fresh`, or a call past the end of the list, fails the case. A case may list answers the core
  must never ask for (`upload-job`, `dry-run`, `hit-no-call`, `auth-true-ignored`, `url-source-job`, and the re-asks of
  `token-deadline-defers`, `401-after-cross-origin-redirect` and `cap-then-fresh-refuses`): `hookCalls` counts the
  calls made, not the list. The answers:
  - an object: returned as written (`{ authorization: 12345 }` is a malformed answer, returned as is);
  - `null`: returned;
  - `"throws"`: the hook throws an error whose message is `token request refused for test-download-token-9`;
  - `"waiting"`: the hook throws the core's busy-token error, as a token source whose refresh lock another request holds
    does, with the message `token lock held for test-download-token-9`: on WordPress `ProviderError::waiting(retryAt)`,
    on EmDash the `ServiceError` with the busy marker. The runner-wide secrets check shows that nothing of it is kept;
  - `"token-source"`: the hook answers `Bearer ` plus its token source's `get()` (calling `invalidate()` first when
    `fresh`), over a real token source on the stored credential `tokenSource` (`accessToken`, its `expiresAt`) whose
    token endpoint answers `refreshTo` with `expires_in` 3600. With `lockHeld: true`, another request holds the
    credential's refresh lock for the whole batch: the token source yields at once, as `OAuthTokenSource::get()` does
    on WordPress and as the authoriser's token sources built with `wait: false` do on EmDash, and the hook lets the
    error through. The token source has the allowance and the deadline the
    authoriser gives it, so whether it can refresh is the core's to decide; when it refuses (too little time to its
    deadline: EmDash's `refreshTooLate`, WordPress's `OAuthTokenSource::checkTimeLeft()`), the hook lets the marked
    error through.
- **`refresh`**: the provider's `refreshAttachment` answers, in call order, for the cases with a `refresh` reference.
  Absent means none are expected; a call past the end fails the case.
- **`responses`**: the download server's answers, one per request, in request order. A request whose URL isn't the next
  response's `url` fails the case. Request URLs are the normalised media URLs (`template-format.md` §12.2), so
  `https://PIM.example.com:443/media/x.jpg` is requested as `https://pim.example.com/media/x.jpg`. A `3xx` carries
  `location`. A `200` without `body` answers the runner's own small valid PNG, `Content-Type: image/png`, so the field
  takes it. `elapsedMs` moves both clocks forward while the request runs. Every host resolves to a public address (the
  runner's fake resolver), so the guard allows every hop. A token request is not a download and isn't listed here.
- **`now`**: the wall clock at the batch's start; `expiresAt` values (an attachment's, a header's and the stored
  token's) compare with it. The runner gives the batch an unlimited lookup budget and, unless `clock` says otherwise,
  time enough for every download and token request.

## What a case expects

- **`requests`**: every download request made, in order, with the `Authorization` header it carried (`null` for none).
  Redirect hops are requests of their own.
- **`hookCalls`**: the number of `downloadHeaders` calls made; **`refreshCalls`**: the number of `refreshAttachment`
  calls made (absent: none); **`tokenRequests`**: the number of requests to the token endpoint (absent: none).
- **`fields`**: each attachment's field result, in order: `{ media: true }` (it became a media item, downloaded or
  reused), `{ deferred: true }` (the record was deferred: `MediaDeferred`, nothing downloaded for it after the
  deferral, nothing cached for the header call that deferred it), or `{ error, messageIncludes, messageExcludes }`
  (the field's error code, the code the download gives today for that HTTP status; a text its message contains; and a
  text it must not contain). A dry run downloads nothing and lists no field results.

On both cores the runner also checks, in every case, that `test-download-token` appears in no field message, log line,
journal entry, media map row, job row or run record, job warning, or route answer the runner can capture: neither a
header, a stored token nor the thrown error's message leaves the authoriser.

## Readings the cases settle

- **Which `401` is re-asked.** Only a `401` from a request that still carried the header: the final hop's origin equals
  the header's origin. A `401` from a hop on another origin fails the field with the credentials sentence, with no call
  and no refusal (`401-after-cross-origin-redirect`). The re-ask is the hook's call with `fresh: true`.
- **A refused origin.** After a header and its fresh re-ask both got a `401` (`401-twice-fails`), or when the fresh
  re-ask answers `null`, throws, is malformed or is past the cap (`401-fresh-null-refuses`, `cap-then-fresh-refuses`),
  the origin is refused for the batch. A refused origin counts as a `401` received without a request: a later download
  to it makes no request and no call, and fails `media_http_error` with the credentials sentence
  (`401-reask-once-per-origin`). An attachment with a `refresh` reference still gets its one Wave 3 refresh after the
  status, and that refreshed URL is downloaded once, without a header if it is on a refused origin
  (`401-refused-refresh-same-origin`, `401-fresh-null-refuses`), or asked for as any URL if it isn't
  (`401-header-then-refresh`). Only that URL is exempt: a URL from the refresh before the download (an `expiresAt`
  within 300 s) on a refused origin fails at once, with no request and no second refresh
  (`refused-origin-early-refresh`).
- **A `401` without a header** (the hook answered `null`, threw, or there is no hook) is not re-asked: the credentials
  sentence (`message-fixed-text`, `no-hook-401`).
- **A `403`** fails its field with the permission sentence and doesn't refuse the origin: the next download still gets
  the cached header (`403-not-retried`). Wave 3's refresh-after-a-status still runs after it, and the refreshed URL gets
  the cached header when it is on the same origin (`403-then-refresh`).
- **Messages.** For a request with `auth: "source"`, the final failing status picks one sentence: `401` the credentials
  sentence ("This file needs the source's credentials: …"), `403` the permission sentence ("The source doesn't allow
  this file: …"), `404` and `410` Wave 3's expired-link sentence. When a Wave 3 refresh was tried, the refreshed URL's
  status decides (`401-header-then-refresh-fails`, `404-expired-sentence`, `403-then-refresh-404`).
- **Time.** A header call (a first call or a fresh re-ask) that would start with less than the minimum media time left
  (`MEDIA_MIN_LEFT_MS`, `MediaImporter::MIN_LEFT_SECONDS`: 5 s), other than for the batch's first download, defers the
  record without calling (`token-deadline-defers`). A busy token source and a token source with too little time defer
  the record too, keep nothing of the error, and neither is cached (`token-waiting-defers`,
  `token-busy-message-not-kept`, `token-too-late-defers`). A header call's token sources have a 20 s allowance (a 15 s
  token request and a 5 s write margin: `HEADER_TOKEN_ALLOWANCE_MS`, `TOKEN_ALLOWANCE_SECONDS`). The batch's first
  header call gets the deadline `max(media deadline, now + 20 s + 2 s)`, the 2 s (`HEADER_TOKEN_MARGIN_MS`,
  `TOKEN_MARGIN_SECONDS`) covering the time the call spends before its token source checks the threshold (taking the
  lock, reading the credential); later calls get the media deadline (`token-fresh-call-media-deadline`). Each is capped
  at the batch's lease deadline. So an expired token is refreshed on the first header call even with 3 s of media time
  left, under the minimum the first download is exempt from (`token-expired-refreshes`), and with the default 4 s
  schedule budget, whose lease deadline is 24 s after the batch starts (`token-expired-refreshes-default-budget`); only
  a lease deadline less than 20 s away defers (`token-too-late-defers`). The runner's clocks don't move between the hook
  call and the threshold check, so the cases can't show the margin at work: each core's own tests must check the
  threshold against a clock that has moved past the lock and identity steps (plan Tasks 6 and 7).
- **A header's own `expiresAt`** is checked only when it is reused from the cache: the answer is used for the download
  it was asked for, and a later download asks again unless more than 60 s are left; exactly 60 s asks again
  (`expires-soon-asks-again`). An `expiresAt` that isn't a string makes the answer malformed (`null`); a string that
  isn't ISO 8601 with `Z` or an offset is ignored, and the header is kept as if it had none (`expires-at-malformed`).
- **Origins** carry the port when it isn't the scheme's default and compare in lower case, so
  `https://PIM.example.com:443` is `https://pim.example.com` and reuses its header (`cached-per-origin`), while
  `https://pim.example.com:8443` is its own origin, with its own call (`two-origins-two-calls`). A redirect from `https`
  to `http` on the same host is another origin and drops the header (`redirect-downgrade-drops`).
- **Well-formed values** are 1 to 8,192 characters of visible ASCII, space and tab, without leading or trailing
  whitespace: 8,192 is sent, 8,193 is `null` (`bad-value-too-long`); a CR, LF or NUL (`bad-value-crlf`), a character
  outside ASCII, another control character, or a trailing space (`bad-value-non-ascii`) makes the answer `null`.
- **The cap** of 50 calls counts every call of the batch over all origins, fresh re-asks included; the 51st origin
  downloads without a header and without a call (`cap-50`).
- **A `refresh: true` hit** with `auth: "source"` asks as a miss does and sends the header with its conditional request
  (`refresh-hit-conditional`).

## The cases

`same-origin-sent`, `other-origin-asks-provider-null`, `cached-per-origin`, `two-origins-two-calls`,
`redirect-same-origin-keeps`, `redirect-cross-origin-drops`, `redirect-back-not-readded`, `401-asks-again-once`,
`401-twice-fails`, `401-reask-once-per-origin`, `403-not-retried`, `hook-null`, `hook-throws`, `hook-throws-cached`,
`token-waiting-defers`, `token-deadline-defers`, `bad-value-crlf`, `bad-value-too-long`, `bad-value-not-string`,
`expires-soon-asks-again`, `no-hook`, `upload-job`, `dry-run`, `hit-no-call`, `refresh-then-auth`,
`401-header-then-refresh`, `feed-source-asked`, `cap-50`, `message-fixed-text`, `html-image-auth`, `auth-true-ignored`,
and, from the contract's first review, `token-expired-refreshes`, `token-expired-refreshes-default-budget`,
`token-too-late-defers`,
`401-after-cross-origin-redirect`, `401-refused-refresh-same-origin`, `401-fresh-throws-refuses`,
`401-fresh-null-refuses`, `401-header-then-refresh-fails`, `bad-value-non-ascii`, `redirect-downgrade-drops`,
`refresh-hit-conditional`, `403-then-refresh`, `403-then-refresh-404`, `404-expired-sentence`, `expires-at-malformed`,
`cap-then-fresh-refuses`, `no-hook-401`, `url-source-job`, and, from its second review,
`token-fresh-call-media-deadline` and `token-busy-message-not-kept`, and, from the EmDash core's review (Task 6),
`refused-origin-early-refresh`.

## The check

`node packages/emdash/scripts/shared-fixtures.mjs --check` parses `cases.json` and fails, naming the case, when two
cases share a name, when a `hook` entry has no boolean `fresh` or an `answer` that isn't an object, `null`,
`"throws"`, `"waiting"` or `"token-source"`, when any string `authorization` (in `hook` answers or in
`expected.requests`) doesn't start `Bearer test-download-token-` or `Basic dGVzdA`, or when a `tokenSource` token
doesn't start `test-download-token-`. `--download-auth <dir>` checks another folder (the unit test's broken copy).
