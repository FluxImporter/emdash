# Authenticated media downloads: shared cases

**Hand-written and normative** (`docs/shared/template-format.md` §12.3, `docs/shared/connectors.md` §3.6; design
appendix `docs/superpowers/specs/2026-12-29-pro-integrations-wave-7-design.md` §3.4, §3.5 and §3.9). `cases.json` pins
when the core asks a source's provider for a download header, how long it keeps the answer, where it sends the header
and what a refused download says, on both cores: the EmDash core runs every case from this folder, and the WordPress
free plugin runs every case through `Media\MediaImporter` from its pinned copy (`tests/Fixtures/shared/`).

No case holds a real secret: every header value starts `Bearer test-download-token-` (or `Basic dGVzdA`, base64 of
`test`), which no provider issues, and `--check` refuses any other (below). Hosts are documented example domains
(`pim.example.com`, `cdn.example.net`, `files.example.org`, `img<n>.example.com`). Every case uses the clock
`2026-12-29T12:00:00.000Z`.

## A case

```ts
Array<{
  name: string;
  attachments: Array<{ id: string; url: string; auth?: unknown; expiresAt?: string; refresh?: string; mapHit?: true; html?: true }>;
  job?: { kind: "source" | "upload"; dryRun?: true; feedSource?: true };
  hook?: Array<{ origin: string; answer: { authorization: string; expiresAt?: string } | null | "throws" | "waiting" | "deadline" | { authorization: unknown } }>;
  refresh?: Array<{ url: string; expiresAt?: string } | null>;
  responses: Array<{ url: string; status: number; location?: string; body?: string }>;
  now: string;
  expected: {
    requests: Array<{ url: string; authorization: string | null }>;
    hookCalls: number;
    refreshCalls?: number;
    fields: Array<{ id: string; media: true } | { id: string; deferred: true } | { id: string; error: string; messageIncludes: string }>;
  };
}>
```

- **`attachments`**: the media of one import batch (EmDash) or step (WordPress), in order. Each is one record with one
  `image` mapping whose value is the attachment object `{ id, url, auth, expiresAt, refresh }` as written (the keys
  present only). `auth` is given as the connector wrote it, so `auth: true` is a value the core must ignore.
  - `mapHit: true`: the attachment's media key (`a` plus the SHA-256 of `id`) is already in the media map, as a ready
    item from an earlier job, and the mapping has no `refresh: true`: a hit.
  - `html: true`: the attachment is an image inside HTML instead, in a `portableText` mapping with `format: "html"`:
    `<img data-flux-attachment-id="<id>" data-flux-attachment-auth="<auth>" src="<url>">` (and
    `data-flux-attachment-ref` / `data-flux-attachment-expires` for `refresh` / `expiresAt`). `mapHit` and `html` are
    the runner's instructions, never part of the value.
- **`job`**: absent means a source job, real run, whose source is the provider under test. `kind: "upload"` is a job
  without a source. `dryRun: true` is a dry run. `feedSource: true` is a job with a feed source: the job's `sourceId`
  and `feedSourceId` name two sources with different providers, the feed source's provider answers `hook`, and the
  other provider has a hook that fails the case if it is called (`feedSourceId ?? sourceId`).
- **`hook`**: the provider's `downloadHeaders` answers, in call order. Absent means the provider has no hook (on
  WordPress, doesn't implement `SuppliesDownloadHeaders`). Each call must ask for the next entry's `origin`, as `new
  URL(url).origin` writes it; a call for another origin, or a call past the end of the list, fails the case. A case may
  list answers the core must never ask for (`upload-job`, `dry-run`, `hit-no-call`, `auth-true-ignored`): `hookCalls`
  counts the calls made, not the list. The answers:
  - an object: returned as written (`{ authorization: 12345 }` is a malformed answer, returned as is);
  - `null`: returned;
  - `"throws"`: the hook throws an error whose message is `token request refused for test-download-token-9`;
  - `"waiting"`: the token source is busy, another request holding its refresh lock. On WordPress the hook throws
    `ProviderError::waiting(retryAt)`, as `OAuthTokenSource::get()` does; on EmDash it throws what its token source
    throws while it waits on the lock (Task 6 names it);
  - `"deadline"`: the token source reaches the batch's media deadline while it waits. On EmDash the hook throws what
    `tokenSourceOf`'s token source throws then; on WordPress, the step's time runs out during the call. Both
    `"waiting"` and `"deadline"` defer the record and are not cached.
- **`refresh`**: the provider's `refreshAttachment` answers, in call order, for the cases with a `refresh` reference.
  Absent means none are expected; a call past the end fails the case.
- **`responses`**: the download server's answers, one per request, in request order. A request whose URL isn't the next
  response's `url` fails the case. A `3xx` carries `location`. A `200` without `body` answers the runner's own small
  valid PNG, `Content-Type: image/png`, so the field takes it. Every host resolves to a public address (the runner's
  fake resolver), so the guard allows every hop.
- **`now`**: the wall clock for the whole batch; `expiresAt` values (an attachment's and a header's) compare with it.
  The runner gives the batch no lookup budget and time enough for every download, so nothing defers but a busy token.

## What a case expects

- **`requests`**: every download request made, in order, with the `Authorization` header it carried (`null` for none).
  Redirect hops are requests of their own.
- **`hookCalls`**: the number of `downloadHeaders` calls made; **`refreshCalls`**: the number of `refreshAttachment`
  calls made (absent: none).
- **`fields`**: each attachment's field result, in order: `{ media: true }` (it became a media item, downloaded or
  reused), `{ deferred: true }` (the record was deferred: `MediaDeferred`, nothing downloaded, nothing cached), or
  `{ error, messageIncludes }` (the field's error code, the code the download gives today for that HTTP status, and a
  text its message contains). A dry run downloads nothing and lists no field results.

On both cores the runner also checks, in every case, that no field message, log line, journal entry or media map row
contains `test-download-token`: neither a header nor the thrown error's message leaves the authoriser.

## Readings the cases settle

- **A refused origin.** After a header and its fresh re-ask both got a `401` (`401-twice-fails`), the origin is refused
  for the batch: a later download to it makes no request and no call, and fails `media_http_error` with the message
  "This file needs the source's credentials: check the source's sign-in, and that Flux Importer Pro is active."
  (`401-reask-once-per-origin`). A refreshed URL on another origin is asked for as any URL is
  (`401-header-then-refresh`).
- **A `401` without a header** (the hook answered `null` or threw) is not re-asked: one call, one request, and the
  message (`message-fixed-text`).
- **A `403`** fails its field with the message and doesn't refuse the origin: the next download still gets the cached
  header (`403-not-retried`).
- **A header's own `expiresAt`** is checked only when it is reused from the cache: the answer is used for the download
  it was asked for, and a later download asks again when less than 300 s are left (`expires-soon-asks-again`).
- **Origins** carry the port when it isn't the scheme's default: `https://pim.example.com:8443` is its own origin, with
  its own call (`two-origins-two-calls`).
- **Length** counts the characters of an ASCII value: 8,192 is sent, 8,193 is `null` (`bad-value-too-long`). A CR, LF
  or NUL anywhere makes the answer `null` (`bad-value-crlf`).
- **The cap** of 50 calls counts every call of the batch over all origins; the 51st origin downloads without a header
  and without a call (`cap-50`).

## The cases

`same-origin-sent`, `other-origin-asks-provider-null`, `cached-per-origin`, `two-origins-two-calls`,
`redirect-same-origin-keeps`, `redirect-cross-origin-drops`, `redirect-back-not-readded`, `401-asks-again-once`,
`401-twice-fails`, `401-reask-once-per-origin`, `403-not-retried`, `hook-null`, `hook-throws`, `hook-throws-cached`,
`token-waiting-defers`, `token-deadline-defers`, `bad-value-crlf`, `bad-value-too-long`, `bad-value-not-string`,
`expires-soon-asks-again`, `no-hook`, `upload-job`, `dry-run`, `hit-no-call`, `refresh-then-auth`,
`401-header-then-refresh`, `feed-source-asked`, `cap-50`, `message-fixed-text`, `html-image-auth`, `auth-true-ignored`.

## The check

`node packages/emdash/scripts/shared-fixtures.mjs --check` parses `cases.json` and fails, naming the case, when two
cases share a name or when any string `authorization` (in `hook` answers or in `expected.requests`) doesn't start
`Bearer test-download-token-` or `Basic dGVzdA`. `--download-auth <dir>` checks another folder (the unit test's broken
copy).
