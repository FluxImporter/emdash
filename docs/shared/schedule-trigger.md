# Schedule push trigger

Date: 2026-12-02. Applies to the EmDash plugin (0.10.0, Task 33) and its WordPress counterpart (WordPress Task 29).
Both platforms answer the same statuses and codes, so one webhook set-up works with either.

## Request

`POST <trigger URL>?id=<scheduleId>` with the token in the `X-Flux-Trigger-Token` header, and no body, session,
cookie or CSRF header.

- EmDash: `/_emdash/api/plugins/fluximporter/schedules/trigger?id=<scheduleId>`.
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
| 429 | `TOO_MANY_TRIGGERS` | Within 60 s of the schedule's last accepted trigger. `Retry-After` gives the seconds left. |

The checks run in this order: token, interval, then Run now's own checks (pause, then busy). Only a 202 starts the 60 s
interval. Refusals carry a fixed message, never a job ID or other detail. All five statuses pass through Cloudflare.

EmDash wraps each body in its envelope: `{ "success": true, "data": { "due": "…" } }` or
`{ "success": false, "error": { "code": "…", "message": "…" } }`. WordPress uses its REST error shape; the statuses,
codes and `Retry-After` are the contract.

## Managing the token

An Administrator creates, rotates or revokes the token from the schedule's edit dialog. Creating a token while one
exists replaces it (a rotation), so the old one answers 401 at once. Revoking removes the hash, after which every
trigger answers 401. Neither changes the schedule's revision.
