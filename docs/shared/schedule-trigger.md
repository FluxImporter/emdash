# Schedule push trigger

Date: 2026-12-02. Applies to the EmDash plugin (0.10.0, Task 33) and its WordPress counterpart (WordPress Task 29).
Both platforms answer the same statuses and codes, so one webhook set-up works with either.

## Request

`POST <trigger URL>?id=<scheduleId>` with the token in the `X-Flux-Trigger-Token` header, and no session, cookie or
CSRF header. A body is optional and ignored, so a CMS webhook's JSON payload works as is. The schedule's id comes
from the URL only, never from the body.

- EmDash: `/_emdash/api/plugins/fluximporter/schedules/trigger?id=<scheduleId>`. The admin builds the URL on the
  site's configured address (`ctx.site.url`), or on the admin's own origin when the site has none. EmDash reads at most
  64 KiB of body (`request: { body: "bytes", maxBytes: 65536 }`); a larger one gets its own 413.
- The token is 32 random bytes in base64url (43 characters). It is shown once, when it is made or rotated. Only its
  SHA-256 (hex) is stored, and tokens are compared in constant time over the hashes.
- The token never goes in a URL, a log, an error message or a read tool's output. A schedule's views may say whether a
  trigger is set (`trigger`), never the token or its hash.

## Answers

| Status | Code | When |
| --- | --- | --- |
| 202 | (none) | Accepted: the schedule is marked due, as Run now marks it. The body carries `due` (ISO time). |
| 401 | `UNAUTHORIZED` | A wrong token, no token, an unknown schedule or one with no trigger: one answer for all. |
| 409 | `SCHEDULE_PAUSED` | The schedule is paused or turned off. |
| 409 | `SCHEDULE_BUSY` | A run of the schedule, or another import of its source, is in progress. |
| 409 | `CONFLICT` | The schedule kept changing while the trigger was being recorded. |
| 429 | `TOO_MANY_TRIGGERS` | Within 60 s of the schedule's last accepted trigger. `Retry-After` gives the seconds left. |

EmDash itself answers these before the plugin runs, in its own envelope:

| Status | Code | When |
| --- | --- | --- |
| 403 | (EmDash) | The request carries an `Origin` header from another site. A server-to-server call sends none. |
| 405 | (EmDash) | A method other than `POST`; `Allow: POST`. |
| 413 | `INVALID_PLUGIN_REQUEST` | The body is over 64 KiB. Checked before the token. |
| 500 | `INTERNAL_ERROR` | An unexpected failure. Retry later with backoff. |

The checks run in this order: token, interval, then Run now's own checks (pause, then busy). A wrong token is always 401,
even inside the 60 s interval or on a paused schedule, so a 429 or 409 tells the caller nothing without the token. Only a
202 starts the 60 s interval, and of two simultaneous triggers only one gets it. Refusals carry a fixed message, never a
job ID or other detail. All of these statuses pass through Cloudflare.

### Retrying

- 409 `SCHEDULE_BUSY`: a trigger during a run is refused, not queued (Ruling 37). Retry once the run has ended; the
  run's length depends on the feed, so back off (for example 1, 2, then 5 minutes) rather than retry at once.
- 409 `CONFLICT`: retry after a few seconds.
- 429: retry after `Retry-After` seconds.
- 401 and 409 `SCHEDULE_PAUSED`: don't retry; fix the token or resume the schedule.

## Behind Cloudflare

A site behind Cloudflare Access must let the trigger through, or the webhook gets the Access login page. Following
EmDash's [Set up Access](https://docs.emdashcms.com/guides/authentication/#set-up-access), step 2, add
`/_emdash/api/plugins/fluximporter/schedules/trigger` on the site's hostname to an Access application with a
**Bypass** policy that includes **Everyone**. The trigger still checks its token.

The trigger allows one accepted call a minute per schedule, but every call still reaches the Worker. To drop floods
at the edge, add a rate limiting rule under **Security → WAF → Rate limiting rules**, for example:

- If incoming requests match: `http.request.uri.path eq "/_emdash/api/plugins/fluximporter/schedules/trigger"`.
- With the same characteristics: IP.
- When the rate exceeds 10 requests per 10 seconds, then Block for 10 seconds.

Pick a rate above what the webhook's sender needs; a CMS that fires on every save may send bursts.

EmDash wraps each body in its envelope: `{ "success": true, "data": { "due": "…" } }` or
`{ "success": false, "error": { "code": "…", "message": "…" } }`. WordPress uses its REST error shape; the statuses,
codes and `Retry-After` are the contract.

## Managing the token

An Administrator creates, rotates or revokes the token from the schedule's edit dialog. Creating a token while one
exists replaces it (a rotation), so the old one answers 401 at once. Revoking removes the hash, after which every
trigger answers 401. Neither changes the schedule's revision.
