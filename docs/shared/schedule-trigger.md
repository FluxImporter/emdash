# Schedule push trigger

Date: 2026-12-02, tightened 2026-12-08 for WordPress. Applies to the EmDash plugin (0.10.0, Task 33) and its
WordPress counterpart (WordPress Task 29). Both platforms answer the same statuses and codes, so one webhook set-up
works with either.

## Request

`POST <trigger URL>?id=<scheduleId>` with the token in the `X-Flux-Trigger-Token` header, and no session, cookie or
CSRF header. The schedule's id comes from the URL's `id` query parameter only, never from the body.

- **URL.**
  - EmDash: `/_emdash/api/plugins/fluximporter/schedules/trigger?id=<scheduleId>`. The admin builds the URL on the
    site's configured address (`ctx.site.url`), or on the admin's own origin when the site has none.
  - WordPress: `/wp-json/flux-importer/v1/schedules/trigger?id=<scheduleId>`, built with `rest_url()`, so a site
    without pretty permalinks gets `/?rest_route=/flux-importer/v1/schedules/trigger&id=<scheduleId>`.
- **Body.** A body is optional and ignored, so a CMS webhook's JSON payload works as is. Both platforms accept a body
  of up to 64 KiB (65,536 bytes) and answer 413 to a larger one, before the token is checked.
  - EmDash reads at most 64 KiB (`request: { body: "bytes", maxBytes: 65536 }`); EmDash itself answers the 413.
  - WordPress answers the 413 itself (`body_too_large`).
- **Header.** The header's name is case-insensitive. These count as no token, and so answer 401:
  - a missing header;
  - an empty value;
  - a header sent more than once. EmDash reads the values joined by a comma, which no token matches. WordPress
    refuses a value with a comma, which is how PHP sees a repeated header; a web server that passes on only one of the
    values passes that one.
- **Id.** A missing or empty `id` answers 401, as an unknown schedule does, not 400.
- **Token.** It is 32 random bytes in base64url (43 characters). It is shown once, when it is made or rotated. Only its
  SHA-256 (hex) is stored, and tokens are compared in constant time over the hashes.
- **Secrecy.** The token never goes in a URL, a log, an error message or a read tool's output. A schedule's views may
  say whether a trigger is set (`trigger`), never the token or its hash.

## Answers

This table is the contract, and binds both platforms:

| Status | Code | When |
| --- | --- | --- |
| 202 | (none) | Accepted: the schedule is marked due, as Run now marks it. The body carries `due` (ISO time). |
| 401 | `UNAUTHORIZED` | A wrong token, no token, an unknown schedule or one with no trigger: one answer for all. |
| 409 | `SCHEDULE_PAUSED` | The schedule is paused or turned off. |
| 409 | `SCHEDULE_BUSY` | A run of the schedule is in progress, or another import that would make its launch busy: of its source on EmDash, of its template on WordPress. |
| 409 | `CONFLICT` | The schedule kept changing while the trigger was being recorded. |
| 413 | (the platform's) | The body is over 64 KiB. Checked before the token. |
| 429 | `TOO_MANY_TRIGGERS` | Within 60 s of the schedule's last accepted trigger. `Retry-After` gives the seconds left, as a whole number from 1 to 60. |

**Codes on WordPress.** WordPress writes each code in lower case, as its REST errors do: `unauthorized`,
`schedule_paused`, `schedule_busy`, `conflict` and `too_many_triggers`. The 413's code is `body_too_large`. Upper-casing
the WordPress code gives the code above.

The checks run in this order: body size, token, interval, then Run now's own checks (pause, then busy). A wrong token
is always 401, even inside the 60 s interval or on a paused schedule, so a 429 or 409 tells the caller nothing without
the token. Only a 202 starts the 60 s interval, and of two simultaneous triggers only one gets it. Refusals carry a fixed
message, never a job ID or other detail.

Each platform's own framework also answers some requests before the trigger runs. These answers are not part of the
contract, and they differ between the platforms.

- **EmDash**, in its own envelope:

  | Status | Code | When |
  | --- | --- | --- |
  | 403 | (EmDash) | The request carries an `Origin` header from another site. A server-to-server call sends none. |
  | 405 | (EmDash) | A method other than `POST`; `Allow: POST`. |
  | 413 | `INVALID_PLUGIN_REQUEST` | The body is over 64 KiB. |
  | 500 | `INTERNAL_ERROR` | An unexpected failure. Retry later with backoff. |

- **WordPress**, in its REST error shape:
  - a body sent as JSON (`Content-Type: application/json`) that doesn't parse gets 400 `rest_invalid_json` before the
    route runs;
  - a method other than `POST` doesn't reach the trigger; WordPress answers it as another route or with 404
    `rest_no_route`.

### Retrying

- 409 `SCHEDULE_BUSY`: a trigger during a run is refused, not queued (Ruling 37). Retry once the run has ended; the
  run's length depends on the feed, so back off (for example 1, 2, then 5 minutes) rather than retry at once.
- 409 `CONFLICT`: retry after a few seconds.
- 429: retry after `Retry-After` seconds.
- 401 and 409 `SCHEDULE_PAUSED`: don't retry; fix the token or resume the schedule.

## Envelopes

EmDash wraps each body in its envelope: `{ "success": true, "data": { "due": "…" } }` or
`{ "success": false, "error": { "code": "…", "message": "…" } }`. WordPress answers `{ "due": "…" }`, or its REST error
shape `{ "code": "…", "message": "…", "data": { "status": … } }`. The statuses, codes and `Retry-After` are the
contract.

## EmDash: behind Cloudflare

This section applies to EmDash only.

A site behind Cloudflare Access must let the trigger through, or the webhook gets the Access login page. Following
EmDash's [Set up Access](https://docs.emdashcms.com/guides/authentication/#set-up-access), step 2, add
`/_emdash/api/plugins/fluximporter/schedules/trigger` on the site's hostname to an Access application with a
**Bypass** policy that includes **Everyone**. The trigger still checks its token. All the statuses above pass through
Cloudflare.

The trigger allows one accepted call a minute per schedule, but every call still reaches the Worker. To drop floods
at the edge, add a rate limiting rule under **Security → WAF → Rate limiting rules**, for example:

- If incoming requests match: `http.request.uri.path eq "/_emdash/api/plugins/fluximporter/schedules/trigger"`.
- With the same characteristics: IP.
- When the rate exceeds 10 requests per 10 seconds, then Block for 10 seconds.

Pick a rate above what the webhook's sender needs; a CMS that fires on every save may send bursts.

## WordPress: what can block the trigger

This section applies to WordPress only.

The trigger is a public REST route that checks its own token, as the real-cron endpoint (`flux-importer/v1/cron`) does.
A plugin or host rule that limits the REST API to logged-in users, or a firewall that blocks unknown POSTs to
`/wp-json/`, must let `flux-importer/v1/schedules/trigger` through, or the webhook gets that rule's answer (often 401 or
403) and the schedule never runs. A host's rate limit or firewall rule on that path can drop floods before WordPress
loads, as the Cloudflare rule above does.

## Managing the token

An Administrator creates, rotates or revokes the token from the schedule's edit dialog. Creating a token while one
exists replaces it (a rotation), so the old one answers 401 at once. Revoking removes the hash, after which every
trigger answers 401. Neither changes the schedule's revision.
