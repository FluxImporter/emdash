# Licence API

Date: 2026-11-30. Applies to every client of the Flux Importer Pro licence service: the EmDash Pro package
(`@fluximporter/emdash-pro`), the WordPress Pro add-on (Flux Importer Pro) and Flux Relay. Implements "Licence
service", "Runtime gating", "Relay gating", "Production site" and "Lapsed licence" in
`docs/superpowers/specs/2026-11-30-flux-two-platforms-pro-design.md`. It describes the service as deployed at
`https://licences.fluximporter.com` (repository `FluxImporter/licence-service`, private), currently against the Paddle
sandbox.

## 1. Conventions

- **Base URL:** `https://licences.fluximporter.com`. HTTPS only.
- **Server to server.** Clients call from the site's server or from Relay, never from a browser: the plugin API sends
  no CORS headers. Only `GET /v1/checkout/:transactionId` (section 4.5) is meant for a browser.
- **The key never goes in a URL.** `GET` routes take it in `Authorization: Bearer <key>`; `POST` routes take it in the
  JSON body. A key is `FLUX-` and four groups of five Crockford base32 characters (`FLUX-7K2QD-0M4XR-…`); the service
  accepts any string of 1 to 100 characters and answers `LICENCE_NOT_FOUND` for one it doesn't know. Clients never log
  a key or send it anywhere else.
- **`platform`** is required on every route that names a site: `emdash`, `wordpress` or `relay`.
- **`domain`** is the site's host as the client sees it (section 3). The service normalises it, so `www.Shop.com.`,
  `shop.com:8443` and `shop.com` are one site.
- **Responses** are JSON (`Content-Type: application/json`) with `Cache-Control: no-store`. Times are ISO 8601 in UTC
  with milliseconds (`2027-11-30T10:00:00.000Z`).
- **Errors** have a status and a body `{ "error": { "code": "…", "message": "…" } }`. The message is for a person
  (show it to the admin); clients branch on `code`. A method a route doesn't take gets `405` with an `Allow` header and
  a plain-text body.

| Code | Status | When |
| --- | --- | --- |
| `BAD_REQUEST` | 400 | Missing or invalid `key`, `domain` or `platform`; a body that isn't a JSON object; an `Authorization` header that isn't `Bearer <key>`. |
| `LICENCE_NOT_FOUND` | 404 | No licence has this key. The answer says nothing more. |
| `LICENCE_REVOKED` | 403 | The licence was refunded or charged back (except on `GET /v1/status`, which answers `200` with `status: "revoked"`). |
| `LICENCE_LAPSED` | 403 on activate, 409 on deactivate | Activate: the licence has lapsed and this site isn't already activated. Deactivate: the licence has lapsed and the site is activated (section 4.2). |
| `SITE_LIMIT` | 409 | Activating this production domain would use more sites than the tier allows. |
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
| `revoked` | Refunded or charged back. Final: every activation stops at its next check. |

The tier follows the Paddle subscription: an upgrade or downgrade changes it, and the seats with it. After a downgrade
below the sites in use, those sites keep working; new production activations get `SITE_LIMIT` until enough are
deactivated.

**`updatesUntil`** is the end of the paid period (the subscription's next billing date, kept after a cancellation), as
an ISO date, or `null` when the service doesn't know it or the licence is revoked. Pro updates (the WordPress update
API, Pro package downloads) and new Relay images are available while `now <= updatesUntil`. It doesn't affect whether
installed code runs.

## 3. What counts as a production site

The rule is the spec's "Production site" decision. The service applies it to the normalised host: lower-cased, without
a trailing dot, a port or a leading `www.`; a bracketed IPv6 literal is kept as it is. A host that isn't a plausible
host name is `BAD_REQUEST`.

Not counted (they never use a seat, and any number can be activated): `localhost`; IP addresses (IPv4 and IPv6);
single-label hosts without a dot (`wordpress`, `db`, an intranet name); `*.local`, `*.test`, `*.localhost`,
`*.example`; hosts starting `staging.`, `stage.`, `dev.`, `preview.`; and `*.pages.dev`, `*.workers.dev`,
`*.vercel.app`, `*.netlify.app`.

Everything else is a production domain. One production domain uses one seat whatever platforms activate it (EmDash and
WordPress on the same domain use one seat). **A Relay activation never uses a seat**, whatever its host (spec "Relay
gating").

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
  a site that isn't already activated; the message says to buy a new licence), `SITE_LIMIT` (409).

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
licence was made. Clients of sections 4.1 to 4.4 don't use it.

### 4.6 Not built yet

The spec also names `GET /v1/download/<platform>/<version>` and `GET /v1/update/wordpress`. They aren't part of the
service yet; they will gate on `updatesUntil` and are added to this document when built. WordPress core downloads an
update package from a URL without custom headers, so how that download is authorised without a key in the URL is
decided by the WordPress update slice.

## 5. Runtime gating (checks, caching, offline)

From the spec's "Runtime gating" decision:

- **When to check.** A client checks a site's activation (`GET /v1/status`) when a Pro feature is first used, and again
  once `checkAgainAfter` has passed. Between checks it uses the cached answer. `checkAgainAfter` is always 7 days after
  the check. A client also checks when the key or the site's host changes, and when the admin asks.
- **Cache.** The client stores, per site: the key's activation result (`status`, `licence`, `updatesUntil`), when it
  last succeeded, and `checkAgainAfter`. The key itself is stored as a secret (EmDash: encrypted plugin settings;
  WordPress: an encrypted option; Relay: its config file).
- **Unreachable: 30 days.** When a check fails because the service can't be reached (network error, timeout, `5xx`),
  a cached `ok` keeps working for 30 days after the last successful check, and the client keeps retrying on later use.
  After 30 days without a successful check, Pro features stop until one succeeds.
- **Answers are final.** A `4xx` is not "unreachable": `LICENCE_NOT_FOUND`, `status: "not_activated"` and
  `status: "revoked"` stop Pro features at once and clear the cached `ok`.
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
- `updatesUntil` is shown next to the licence ("Updates until …"); Pro package downloads gate on it (section 4.6).

### 6.2 WordPress Pro add-on (Flux Importer Pro)

- **Domain:** the host of `home_url()`; **platform:** `wordpress`. Calls go from the server (`wp_remote_post` /
  `wp_remote_get`), never from the browser.
- **Activate**, **check**, **deactivate** and **list** exactly as EmDash (6.1), from the add-on's licence screen; the
  cached result is an option, the check runs on first Pro use and is refreshed by WP-Cron after `checkAgainAfter`.
- **Updates:** the update checker offers a new version only while `updatesUntil` hasn't passed (the update API itself
  is section 4.6).

### 6.3 Flux Relay

- **Domain:** the public host Relay is reached at, from its configuration; **platform:** `relay`. A Relay activation never uses a seat, so it never gets `SITE_LIMIT`.
- **Activate** at start (idempotent), then **check** at start and once a day (spec "Flux Relay"). Relay refuses to
  start, and `/health` answers `503 LICENCE_INACTIVE`, for `LICENCE_NOT_FOUND`, `LICENCE_REVOKED` / `status:
  "revoked"`, and a lapsed licence it can't activate (`LICENCE_LAPSED` on a host never activated before). A lapsed
  licence keeps an activated Relay working. When the service is unreachable, the 30-day rule of section 5 applies.
- **Images:** a Relay image refuses a key whose `updatesUntil` is before that image's release date (spec "Relay
  gating": newer images refuse a key whose updates have ended).
- **Deactivate** when the admin releases the key from that Relay (Relay's own documentation names how); **list** isn't
  needed.
