# Licence API

Date: 2026-11-30. Applies to every client of the Flux Importer Pro licence service: the EmDash Pro package
(`@fluximporter/emdash-pro`), the WordPress Pro add-on (Flux Importer Pro) and Flux Relay. Implements "Licence
service", "Runtime gating", "Relay gating", "Production site" and "Lapsed licence" in
`docs/superpowers/specs/2026-11-30-flux-two-platforms-pro-design.md`. The service is the private repository
`FluxImporter/licence-service`, deployed at `https://licences-sandbox.fluximporter.com` (against the Paddle sandbox)
and at `https://licences.fluximporter.com` (the live service, not yet connected to Paddle's live account).

This document is the contract. Parts without a tag are deployed. Parts tagged "(planned: EmDash/Pro track Task N; not
deployed yet)" are the target behaviour that task builds; the tag is removed when the task merges.

## 1. Conventions

- **Base URL:** `https://licences.fluximporter.com`. HTTPS only. The sandbox service, against Paddle's sandbox, is
  `https://licences-sandbox.fluximporter.com`. A client accepts an override of the base URL only when it is exactly
  one of these two origins; it ignores any other value and uses the base URL. The override is named per platform:
  the `FLUX_LICENCE_URL` environment variable for EmDash Pro and Relay, and the `FLUX_IMPORTER_PRO_LICENCE_URL`
  constant in `wp-config.php` for the WordPress Pro add-on.
- **Server to server.** Clients call from the site's server or from Relay, never from a browser: the plugin API sends
  no CORS headers. Only two routes answer a browser, both for the checkout success page:
  `GET /v1/checkout/:transactionId` (section 4.5), and the download route for the page's download button
  (section 4.6.1) (planned: EmDash/Pro track Task 12; not deployed yet).
- **The key never goes in a URL.** `GET` routes take it in `Authorization: Bearer <key>`; `POST` routes take it in the
  JSON body. A key is `FLUX-` and four groups of five Crockford base32 characters (`FLUX-7K2QD-0M4XR-…`); the service
  accepts any string of 1 to 100 characters and answers `LICENCE_NOT_FOUND` for one it doesn't know. Clients never log
  a key or send it anywhere else.
- **`platform`** is required on every route that names a site: `emdash`, `wordpress` or `relay`.
- **`domain`** is the site's host as the client sees it (section 3). The service normalises it, so `www.Shop.com.`,
  `shop.com:8443` and `shop.com` are one site. It is sent in ASCII: a Unicode host name goes as punycode, as
  `new URL(…).hostname` gives it (`https://bücher.example` is `xn--bcher-kva.example`). The service refuses a host
  with non-ASCII characters with `BAD_REQUEST`.
- **Responses** are JSON (`Content-Type: application/json`) with `Cache-Control: no-store`. Times are ISO 8601 in UTC
  with milliseconds (`2027-11-30T10:00:00.000Z`).
- **Errors** have a status and a body `{ "error": { "code": "…", "message": "…" } }`. The message is for a person
  (show it to the admin); clients branch on `code`. A method a route doesn't take gets `405` with an `Allow` header.
  The body is plain text on the plugin API (sections 4.1 to 4.4 and 4.6), and the JSON error body with the code
  `METHOD_NOT_ALLOWED` on the checkout route (section 4.5).

| Code | Status | When |
| --- | --- | --- |
| `BAD_REQUEST` | 400 | Missing or invalid `key`, `domain`, `platform` or `version`; a `domain` with non-ASCII characters; a body that isn't a JSON object; an `Authorization` header that isn't `Bearer <key>`. |
| `UNAUTHORIZED` | 401 | Downloads and updates (section 4.6) only: the request has no `Authorization` header, `Bearer` with no key, or a token that isn't shaped like a licence key. The answer carries `WWW-Authenticate: Bearer`. (planned: EmDash/Pro track Task 12; not deployed yet) |
| `LICENCE_NOT_FOUND` | 404 | No licence has this key. The answer says nothing more. |
| `LICENCE_REVOKED` | 403 | The licence was refunded or charged back (except on `GET /v1/status`, which answers `200` with `status: "revoked"`). |
| `LICENCE_LAPSED` | 403 on activate, 409 on deactivate | Activate: the licence has lapsed and this site isn't already activated on this platform. Deactivate: the licence has lapsed and the site is activated (section 4.2). |
| `SITE_LIMIT` | 409 | Activating this production domain would use more sites than the tier allows. |
| `VERSION_NOT_FOUND` | 404 | Downloads (section 4.6.1): no release of that platform has that version. (planned: EmDash/Pro track Task 12; not deployed yet) |
| `UPDATES_ENDED` | 403 | Downloads (section 4.6.1): the version was released after the licence's `updatesUntil`. (planned: EmDash/Pro track Task 12; not deployed yet) |
| `METHOD_NOT_ALLOWED` | 405 | The checkout route (section 4.5) only; the plugin API's `405` has a plain-text body. |
| `INTERNAL` | 500 | The service failed; try again later (counts as "unreachable", section 5). |

## 2. Licences

A licence has a **tier** and a **status**:

| Tier | Production sites (`seats.allowed`) |
| --- | --- |
| `site` | 1 |
| `studio` | 5 |
| `agency` | unlimited (`null`) |

| Status | Meaning |
| --- | --- |
| `active` | Paid up. |
| `past_due` | A renewal payment is being retried. Treated exactly like `active`. |
| `lapsed` | The subscription ended. Activated sites keep working; new activations are refused; updates stop after `updatesUntil`. |
| `revoked` | Refunded or charged back, a refunded renewal included (owner, 2026-11-30). Final: every activation stops at its next check. |

The tier follows the Paddle subscription: an upgrade or downgrade changes it, and the seats with it. After a downgrade
below the sites in use, those sites keep working; new production activations get `SITE_LIMIT` until enough are
deactivated.

**`updatesUntil`** is the end of the paid period, as an ISO date, or `null` when the service doesn't know it or the
licence is revoked. It is the subscription's next billing date, kept after a cancellation at the end of the period;
after an immediate cancel it is the time of the cancel. Pro updates gate on it by release date: a Pro package version
downloads, and is offered as a WordPress update, when it was released on or before `updatesUntil` (section 4.6) (planned: EmDash/Pro track Task 12; not deployed yet), and a Relay
image refuses a key whose `updatesUntil` is before the image's release (section 6.3). It doesn't affect whether
installed code runs.

## 3. What counts as a production site

The rule is the spec's "Production site" decision. The service applies it to the normalised host: lower-cased, without
a trailing dot, a port or a leading `www.`; a bracketed IPv6 literal is kept as it is. A host that isn't a plausible
host name is `BAD_REQUEST`.

Not counted (they never use a seat, and any number can be activated): `localhost`; IP addresses (IPv4 and IPv6);
single-label hosts without a dot (`wordpress`, `db`, an intranet name); `*.local`, `*.test`, `*.localhost`,
`*.example`; hosts starting `staging.`, `stage.`, `dev.`, `preview.`; and `*.pages.dev`, `*.workers.dev`,
`*.vercel.app`, `*.netlify.app`.

Everything else is a production domain. One licence covers both platforms, with shared seats (owner, 2026-11-30): one
production domain uses one seat whatever platforms activate it (EmDash and WordPress on the same domain use one seat).
**A Relay activation never uses a seat**, whatever its host (spec "Relay gating").

## 4. Routes

### 4.1 `POST /v1/activate`

Activates a site, or confirms an existing activation (idempotent: it then only updates its last-seen time).

Request:

```json
{ "key": "FLUX-7K2QD-0M4XR-PZ9TB-3HC1W", "domain": "shop.example.org", "platform": "emdash" }
```

`200`:

```json
{
  "status": "active",
  "tier": "studio",
  "seats": { "used": 3, "allowed": 5 },
  "updatesUntil": "2027-11-30T10:00:00.000Z"
}
```

- `status` is the licence's status (`active`, `past_due` or `lapsed`).
- `seats.used` counts the licence's distinct production domains after this call; `allowed` is `null` for Agency.
- Errors: `BAD_REQUEST`, `LICENCE_NOT_FOUND`, `LICENCE_REVOKED`, `LICENCE_LAPSED` (403: a lapsed licence can't activate
  a site that isn't already activated on this platform; the message says to buy a new licence), `SITE_LIMIT` (409).

Two activations racing for the last seat can't both take it.

### 4.2 `POST /v1/deactivate`

Removes one activation (this `platform` on this `domain`) and frees its seat when no other platform holds that domain.

Request: as activate. `200`:

```json
{ "deactivated": true }
```

- Deactivating a site that isn't activated is a harmless `200`.
- On a **lapsed** licence, deactivating an activated site is refused with `409 LICENCE_LAPSED` ("This licence has
  lapsed: deactivating would be permanent until you buy a new licence."), because a lapsed licence can't activate it
  again. The activation is kept.
- Errors: `BAD_REQUEST`, `LICENCE_NOT_FOUND`, `LICENCE_REVOKED`, `LICENCE_LAPSED` (409).

### 4.3 `GET /v1/status`

`GET /v1/status?domain=<domain>&platform=<platform>` with `Authorization: Bearer <key>`. The check a client runs on
first use and then every 7 days (section 5). It updates the activation's last-seen time.

`200`:

```json
{
  "status": "ok",
  "licence": "active",
  "checkAgainAfter": "2026-12-07T10:00:00.000Z",
  "updatesUntil": "2027-11-30T10:00:00.000Z"
}
```

| `status` | Meaning | Client |
| --- | --- | --- |
| `ok` | This site is activated on this platform. | Pro features run. |
| `not_activated` | It isn't (never activated, or deactivated). | Pro features stop; ask the admin to activate. |
| `revoked` | The licence was revoked (`licence` is `revoked`, `updatesUntil` is `null`). | Pro features stop. |

- `licence` is the licence's status; `lapsed` with `status: "ok"` keeps working (spec "Lapsed licence").
- `checkAgainAfter` is 7 days after the check (section 5).
- Errors: `BAD_REQUEST` (also without `platform`), `LICENCE_NOT_FOUND`.
- **Deprecated:** `?key=<key>` in the query is still read when the request has no `Authorization` header. New clients
  must not use it (URLs end up in logs); it will be removed.

### 4.4 `GET /v1/activations`

`GET /v1/activations` with `Authorization: Bearer <key>` (the key is read only from the header). Lists every
activation, for a licence screen where the admin sees which sites use the licence and can free one.

`200`:

```json
{
  "activations": [
    {
      "domain": "shop.example.org",
      "platform": "emdash",
      "counted": true,
      "firstSeen": "2026-11-30T10:00:00.000Z",
      "lastSeen": "2026-12-05T08:12:44.512Z"
    },
    {
      "domain": "relay.example.org",
      "platform": "relay",
      "counted": false,
      "firstSeen": "2026-11-30T10:05:00.000Z",
      "lastSeen": "2026-12-05T00:00:03.101Z"
    }
  ],
  "seats": { "used": 1, "allowed": 5 }
}
```

- `counted` says whether the activation uses a seat (section 3). Ordered by `firstSeen`.
- Errors: `BAD_REQUEST` (no or malformed `Authorization`), `LICENCE_NOT_FOUND`, `LICENCE_REVOKED`.

### 4.5 `GET /v1/checkout/:transactionId`

For the checkout success page on `https://www.fluximporter.com` only (CORS allows that origin). Returns
`200 { "key": "FLUX-…", "tier": "site" }` once Paddle's webhook has made the licence for the Paddle transaction; `404
NOT_FOUND` before that, for an unknown or non-Flux transaction, for a revoked licence, and more than 30 days after the
licence was made. Clients of sections 4.1 to 4.4 don't use it. The key is also emailed to the buyer when the licence is
made, through Cloudflare Email Sending on Workers Paid (owner, 2026-11-30) (planned: EmDash/Pro track Task 14; not
deployed yet).

### 4.6 Downloads and WordPress updates

All of section 4.6 is (planned: EmDash/Pro track Task 12; not deployed yet). Today both origins answer these
paths with a catch-all `200`.

Both routes read the key only from `Authorization: Bearer <key>`. A `?key=` in the URL is never read: without the
header the answer is `401 UNAUTHORIZED`, whatever the query holds. A `Bearer` header with no key (pnpm sends one when
the token's variable is empty) is also `401`, and so is a token that isn't shaped like a licence key (`FLUX-` and four
groups of five characters from `0-9` and `A-Z` without `I`, `L`, `O` and `U`, in either case): npm sends the literal
`${FLUX_PRO_KEY}` when the variable is unset. A key-shaped token no licence has is `LICENCE_NOT_FOUND`. Any other
malformed `Authorization` header is `BAD_REQUEST`. Neither
route needs an activated site: both gate on the licence alone.

Both routes check the request itself first: a bad path or query is `BAD_REQUEST`, with or without a key. Then they
check the key (`401`, then `LICENCE_NOT_FOUND`, then `LICENCE_REVOKED`), so an unknown key learns nothing about which
versions exist.

#### 4.6.1 `GET|HEAD /v1/download/<platform>/<version>`

Serves a Pro package: `<platform>` is `emdash` (the `@fluximporter/emdash-pro` tarball) or `wordpress` (the Flux
Importer Pro add-on zip), and `<version>` is a release's version (`1.0.0`, `1.1.0-rc.1`: three numbers and an
optional pre-release suffix, at most 64 characters). Anything else in either segment is `BAD_REQUEST`. A pre-release
downloads like any other version.

**What downloads.** A version downloads when the licence isn't revoked and the version's release date is on or before
`updatesUntil`. Today's date doesn't matter, so a lapsed licence still downloads every version released while it was
paid, and a reinstall (a CI run with a frozen lockfile, months later) keeps working. A version released after
`updatesUntil`, or any version while `updatesUntil` is `null`, is refused with `UPDATES_ENDED`.

`200` with the file:

| Header | Value |
| --- | --- |
| `Content-Type` | `application/gzip` for `emdash`, `application/zip` for `wordpress` |
| `Content-Length` | The byte count. |
| `ETag` | The stored object's ETag. |
| `Cache-Control` | `private, no-store` |
| `Content-Disposition` | `attachment; filename="fluximporter-pro-<platform>-<version>.<tgz\|zip>"` |

`HEAD` answers with the same status and headers and no body. `Range` isn't supported: a `Range` header is ignored and
the whole file comes back with `200`. Other methods get `405` with `Allow: GET, HEAD, OPTIONS`.

| Status | Code | When |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | An unknown platform, a version that isn't one, or an `Authorization` header that isn't `Bearer <key>`. |
| 401 | `UNAUTHORIZED` | No `Authorization` header, `Bearer` with no key, or a token that isn't shaped like a licence key. The answer carries `WWW-Authenticate: Bearer`. |
| 404 | `LICENCE_NOT_FOUND` | No licence has this key (a key-shaped token). |
| 403 | `LICENCE_REVOKED` | The licence is revoked. |
| 404 | `VERSION_NOT_FOUND` | No release of this platform has this version. |
| 403 | `UPDATES_ENDED` | The version was released after `updatesUntil` (or `updatesUntil` is `null`). |

The checks run in this table's order. Error answers are JSON (section 1); a `HEAD` error has the status and no body.

The checkout success page's download button calls this route from the browser, so it answers CORS requests from the
site's origin `https://www.fluximporter.com` (the sandbox service also allows `http://localhost:4321`, the site's dev
server), as section 4.5 does. The `OPTIONS` preflight allows the `Authorization` header and `GET` and `HEAD`. No
credentials are involved (the key is in the header), and `Content-Length`, `ETag` and `Content-Disposition` are
exposed to the page. Any other origin gets no CORS headers.

**Installing EmDash Pro.** The key goes in the package manager's auth token for the service's host, never in the
URL. In `.npmrc`:

```ini
//licences.fluximporter.com/:_authToken=${FLUX_PRO_KEY}
```

then `pnpm add https://licences.fluximporter.com/v1/download/emdash/<version>` (or `npm install` with the same URL).
The key lives in the `FLUX_PRO_KEY` environment variable, locally and in CI. npm and pnpm send it as
`Authorization: Bearer` for that host; the lockfile stores only the URL, and a frozen reinstall sends the header
again. Without the variable, or with it empty, the service answers `401` and the install fails (npm reports `E401`,
pnpm `ERR_PNPM_FETCH_401`). For a package manager
that doesn't send the token: download the tarball once with `curl -H "Authorization: Bearer $FLUX_PRO_KEY" -o …`,
commit it, and install `file:vendor/emdash-pro-<version>.tgz`.

#### 4.6.2 `GET /v1/update/wordpress`

`GET /v1/update/wordpress?domain=<domain>&version=<version>` with `Authorization: Bearer <key>`. The WordPress Pro
add-on's update check. `domain` is the site's host (section 1) and `version` the add-on's installed version (a version
as in section 4.6.1); both are required (`BAD_REQUEST` otherwise). `domain` must be a valid host but isn't otherwise
used: the route needs no activation and records nothing. Only `GET` (`405` with `Allow: GET` otherwise); no CORS.

The service takes the newest `wordpress` release the licence may download (section 4.6.1: released on or before
`updatesUntil`), by semver precedence, leaving out pre-releases. When it is newer than `version`, the answer is `200`
with the JSON WordPress's update checker expects:

```json
{
  "version": "1.1.0",
  "package": "https://licences.fluximporter.com/v1/download/wordpress/1.1.0",
  "url": "https://www.fluximporter.com/wordpress/",
  "tested": "6.8",
  "requires": "6.5",
  "requires_php": "8.1",
  "sections": { "changelog": "<h4>1.1.0</h4><ul><li>…</li></ul>" }
}
```

- `package` is the plain download URL of section 4.6.1 on the host that answered (the sandbox service gives sandbox
  URLs), with no key or token in it. WordPress core downloads update packages without custom headers, so the add-on
  downloads it itself with the key in `Authorization: Bearer` (an `upgrader_pre_download` filter).
- `tested`, `requires` and `requires_php` are the release's WordPress and PHP versions; a value the release doesn't
  record is left out. `sections.changelog` is the release's changelog as HTML; `sections` is `{}` when the release
  has none.
- `204` with no body when no release the licence may download is newer than `version`: the add-on is current, or the
  newer releases came after `updatesUntil` (a lapsed licence is offered nothing newer).
- Pre-releases are never offered. A site running one is offered the stable release that follows it (`1.1.0` is newer
  than `1.1.0-rc.1`).
- Errors: `BAD_REQUEST`, `UNAUTHORIZED` (no `Authorization` header, or `Bearer` with no key), `LICENCE_NOT_FOUND`,
  `LICENCE_REVOKED`.

## 5. Runtime gating (checks, caching, offline)

From the spec's "Runtime gating" decision:

- **When to check.** A client checks a site's activation (`GET /v1/status`) when a Pro feature is first used, and again
  once `checkAgainAfter` has passed. Between checks it uses the cached answer. `checkAgainAfter` is always 7 days after
  the check. A client also checks when the key or the site's host changes, and when the admin asks.
- **Cache.** The client stores, per site: the key's activation result (`status`, `licence`, `updatesUntil`), when it
  last succeeded, and `checkAgainAfter`. The key itself is stored as a secret (EmDash: encrypted plugin settings;
  WordPress: an encrypted option; Relay: its config file).
- **Unreachable: 30 days.** When a check fails because the service can't be reached, a cached `ok` keeps working
  for 30 days after the last successful check, and the client keeps retrying on later use. After 30 days without a
  successful check, Pro features stop until one succeeds. "Can't be reached" is: a network error, a timeout, a
  redirect (clients don't follow one, so the key goes nowhere else), `429`, `5xx`, and any other answer that isn't
  the service's own: a body that isn't JSON (a proxy's or firewall's HTML page, of any status), or a JSON error
  whose `code` isn't one of the service's codes for these routes.
- **Answers are final.** The service's own answers are not "unreachable": a `4xx` with the JSON error body and one of
  the codes `BAD_REQUEST`, `UNAUTHORIZED`, `LICENCE_NOT_FOUND`, `LICENCE_REVOKED`, `LICENCE_LAPSED` or `SITE_LIMIT`,
  and `status: "not_activated"` or `status: "revoked"`. `LICENCE_NOT_FOUND`, `not_activated` and `revoked` stop Pro
  features at once and clear the cached `ok`. The shared client `@fluximporter/licence-client` (FluxImporter/pro)
  implements this section.
- **Lapsed** keeps every already-activated site working forever (`status: "ok"`, `licence: "lapsed"`); only updates
  (after `updatesUntil`), new activations, new Relay images and support stop.
- **Tier limits** are enforced only at activation (`SITE_LIMIT`), never by a status check.

## 6. How each client uses it

### 6.1 EmDash Pro (`@fluximporter/emdash-pro`)

- **Domain:** the host of the site's public URL; **platform:** `emdash`.
- **Activate** when the admin saves a key in the Pro settings, and again when the site's host changes. Show `SITE_LIMIT`
  and `LICENCE_LAPSED` messages as they come, with the `seats` numbers.
- **Check** as section 5 says, before a Pro connector fetches (a cached `ok` within `checkAgainAfter` needs no call).
  A sandboxed or Workers site checks the same way; Relay is gated separately.
- **Deactivate** when the admin removes the key or moves the licence to another site. On `409 LICENCE_LAPSED`
  show the message and keep the key.
- **List** on the licence settings screen (`GET /v1/activations`), so the admin can see which sites use seats.
- `updatesUntil` is shown next to the licence ("Updates until …"); Pro package downloads gate on it (section 4.6)
  (planned: EmDash/Pro track Task 12; not deployed yet).

### 6.2 WordPress Pro add-on (Flux Importer Pro)

- **Domain:** the host of `home_url()`; **platform:** `wordpress`. Calls go from the server (`wp_remote_post` /
  `wp_remote_get`), never from the browser.
- **Activate**, **check**, **deactivate** and **list** exactly as EmDash (6.1), from the add-on's licence screen; the
  cached result is an option, the check runs on first Pro use and is refreshed by WP-Cron after `checkAgainAfter`.
- **Updates** (planned: EmDash/Pro track Task 12; not deployed yet): the add-on's `Update URI` header points at
  `https://licences.fluximporter.com/v1/update/wordpress`; its update checker calls section 4.6.2, which offers only
  versions released on or before `updatesUntil`, and downloads the offered `package` with the key in `Authorization:
  Bearer` (section 4.6.1).

### 6.3 Flux Relay

- **Domain:** the public host Relay is reached at, from its configuration; **platform:** `relay`. A Relay activation never uses a seat, so it never gets `SITE_LIMIT`.
- **Activate** at start (idempotent), then **check** at start and once a day (spec "Flux Relay"). The licence is
  inactive on `LICENCE_NOT_FOUND`, `LICENCE_REVOKED` / `status: "revoked"`, `status: "not_activated"`, a lapsed
  licence it can't activate (`LICENCE_LAPSED` on a host never activated before), and a key the image refuses (below).
  A lapsed licence keeps an activated Relay working. When the service is unreachable, the 30-day rule of section 5
  applies; 30 days without a successful check also makes the licence inactive.
- **At start**, an inactive licence makes Relay exit with a non-zero status and a message naming the reason; it
  serves nothing (spec "Relay gating": Relay refuses to start).
- **While running**, a check that finds the licence inactive doesn't stop the process: `/health` and every
  `/v1/sources*` route answer `503 LICENCE_INACTIVE`, nothing is fetched, and Relay checks again every hour. A check
  that answers `ok` resumes serving and fetching (`docs/shared/connectors.md` §8.6).
- **Images:** a Relay image refuses a key whose `updatesUntil` is before that image's release date, or is `null`, as
  downloads do (section 4.6.1) (spec "Relay gating": newer images refuse a key whose updates have ended). The release
  date is compiled into the image when it is built; nothing at run time changes it.
- **Deactivate** when the admin releases the key from that Relay: Relay's command `deactivate` (its own
  documentation shows how to run it). **List** isn't needed.
