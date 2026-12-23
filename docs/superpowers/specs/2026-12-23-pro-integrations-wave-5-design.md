# Pro integrations, Wave 5: design appendix

Date: 2026-12-23. Revised the same day after the plan review (`.superpowers/sdd/integrations/wave-5/plan-review.md`) and
the coordinator's rulings on it.

This is an appendix to `docs/superpowers/specs/2026-12-22-pro-integrations-design.md` (the programme design, emdash PR
#165), whose "Calls made for the builder" bind this document. Wave 5 covers these Flux Importer Pro integrations, each
on EmDash and WordPress:

- **OAuth for APIs**: the client-credentials grant (the already-planned EmDash Pro Task 40 and WordPress Task 33, folded
  in here) and the authorisation-code grant with PKCE and refresh tokens;
- **Shopify**;
- **WooCommerce**;
- **WordPress REST and WXR sync**;
- **webhook push** for Shopify and WooCommerce sources. A generic push source for any system moves to a later train
  (section 18).

The shared pieces, as the programme design names them, are OAuth client credentials and authorisation code, and push
ingestion.

Plan: `docs/superpowers/plans/2026-12-23-pro-integrations-wave-5.md`.

Programme call 5 says Wave 5 "is split at its design". This appendix designs the integrations once, so the shared
pieces are designed together, and the plan ships them as four **release trains** (section 1.1). Section 16 records that
as D10. Where this document disagrees with the programme design or an earlier plan, section 16, "Deviations", says so
with a recommendation. Nothing is changed silently.

## 1. Summary of the decisions

| Topic | Decision | Section |
| --- | --- | --- |
| OAuth credential kinds | Two credential kinds join the shared contract: `oauth2-client` (RFC 6749 §4.4) and `oauth2-code` (RFC 6749 §4.1 with PKCE S256, RFC 7636, and refresh, §6). Each has a `profile`: `generic`, `google` or `shopify`, which fixes URLs and quirks. The free cores know both kinds, keep them in templates and exports, and refuse to use them with `PRO_REQUIRED`. Only Flux Importer Pro implements the protocol. | 4 |
| Who does what | The free core owns everything stateful: credential storage, the token source, the refresh lock, the order of refresh steps, the OAuth state records and the routes. The Pro extension supplies protocol functions only: the authorisation URL, the callback check, `exchange`, `refresh` and `clientCredentials`. Providers keep their scoped `ProviderContext`. | 4.5, 10.1 |
| Where OAuth works | The free URL source (a Bearer header, Task 40's scope), the GraphQL connector (`auth: "oauth"`), Google Sheets (`auth: "oauth"`) and Shopify. Airtable and Notion keep their tokens. A new `credential` form field lets a source pick an existing credential by kind and profile. | 4.1, 10.2 |
| Redirect, state, PKCE | One redirect URL per site. On EmDash it is a public callback route; on WordPress an `admin-post.php` handler with cookie authentication. On both, the callback only records the code, single-use, and a private completion step exchanges it, after checking the signed-in user and a tab secret that only the browser tab which started the flow holds. The state is 256-bit and one-time, and PKCE S256 is always sent. | 4.3 |
| Token storage | Tokens are encrypted at rest and never leave the server. On EmDash they live inside the credential entry of the encrypted `credentials` setting, written by compare-and-set. On WordPress each credential has its own option, sealed with `SecretBox`, written only under that credential's `OptionLock` and read with direct SQL past the object cache. | 4.4 |
| Refresh | Refresh is single-flight, because Shopify rotates refresh tokens. The lock lasts 90 s, longer than a token request (30 s) and its write, so it needs no renewal. A `refresh_token` request is never retried once sent. The new tokens are written until the write lands or the lock runs low; only a changed credential drops them. | 4.5 |
| Shopify | A dedicated connector, `shopify`, on the GraphQL Admin API at a pinned version. It reads products (variants as child records), collections, blog articles and pages, with no customers or orders. There are three auth paths: a legacy custom app's token, the client-credentials grant, and the authorisation-code grant with expiring offline tokens. | 6 |
| WooCommerce | A dedicated connector, `woocommerce`, on the WooCommerce REST API v3 with a read-only key. It reads products (variations as child records) and product categories. | 7 |
| Dedicated connectors, not presets | Shopify and WooCommerce need variant child records, cost-based throttling, per-product follow-up requests, change hints for push, media identity and Shopify's OAuth checks. Each connector also has a shared preset file for the mapping. | 3.2 |
| WordPress sync | One connector, `wordpress`, with two modes. `rest` reads any post type from a live site, with an application password as a real auth field, terms by taxonomy name and incremental runs. `wxr` reads an uploaded WordPress export file. Together they go past the free sync guide; they don't repeat it. | 5 |
| Incremental runs | One pattern, **list and reuse**, for WordPress, Shopify and WooCommerce. Each fetch lists every ID with its modified time, fetches only what changed, and reuses the rest from the previous output. A full refresh runs every 24 hours. The output is always the whole feed. | 8 |
| Webhook push | A delivery is a **change hint**: "re-read this ID". It never carries data into the import. Hints are stored without payloads in a bounded, append-only, paged inbox. The next fetch re-reads the hinted IDs and merges them into the previous output. The output is always a whole feed. A replayed delivery can't force extra work beyond one re-read a minute. | 9 |
| Never kill a subscription | Every verified delivery is answered `2xx`, whatever happens next: a lapsed licence holds hints, a burst of new hints past the rate or a body past a receiver's cap sets `overflow` (a full refresh next time). Only unverified requests get `401`, and a flood of them can't stop a genuine delivery of up to 1 MiB being verified. The route never calls the network, and reads only the cached licence state. | 9.3 |
| Public routes | The free core owns both public routes, the OAuth callback and push. Both ship in the 5A core release, push dormant until 5D, so each EmDash site is asked for consent once. Extensions still get no public route of their own. | 10, 16 (D1) |
| Free-core additions | Dormant extension points on both platforms: the credential kinds and their refusal, the `credential` form field, token sources for providers and the URL source, a `file` form field (for WXR), the OAuth routes, the push route, the inbox and source hooks. Free imports behave the same with or without Pro. | 10 |
| Release trains | 5A OAuth; 5B WordPress sync; 5C Shopify and WooCommerce; 5D push. 5A and 5B are independent. 5C needs 5A, 5B and Wave 4's child records. 5D needs 5C. | 1.1 |
| Tests | Recorded exchanges for every API. The emulators are a local OAuth reference server, a pinned WordPress container, and wp-env with a pinned WooCommerce plugin. Shopify has recorded exchanges only. No new runtime dependency on any platform. | 11 |

### 1.1 Release trains

| Train | Integrations | Free-core release? | Depends on | Articles |
| --- | --- | --- | --- | --- |
| 5A | OAuth for APIs (client credentials, authorisation code, Google Sheets with a Google account, GraphQL with OAuth) | Yes: credential kinds and fields, token sources, the OAuth routes, and the push route shipped dormant | Waves 1 and 3 released | 2 |
| 5B | WordPress REST and WXR sync | Yes: the `file` field | Wave 3 released (`readPrevious`, guarded HTTP, `totalMs`) | 2 |
| 5C | Shopify, WooCommerce | No, unless a fix is needed | 5A (OAuth, the `credential` field), 5B (list and reuse, REST-root discovery, the mirror fixtures), and Wave 4 child records (EmDash Tasks 41-42, WordPress Task 34) released | 4 |
| 5D | Webhook push for Shopify and WooCommerce | Yes: the inbox, the source hooks, and the push route's handler | 5C | 2 |

A train that is ready in the same week as another can ship with it, as Waves 1 and 2 did, so there are fewer owner
gates. The version numbers are fixed at each train's release prep.

## 2. What Wave 5 takes from earlier waves

| Piece | Used for | Where |
| --- | --- | --- |
| API records: JSON Lines, every key on every record, typed values, attachment objects with media identity from `id` | Every Wave 5 connector's output | W1 §3, §4.1 B; `connectors.md` §3.3; `template-format.md` §12.2 |
| Choice fields, pickers, `readPickerInput` / `PickerInput::read`, static `options` with `allowOther` | The post type, Shopify resource and WooCommerce resource choices | W1 §4.2; W3 §3.5 |
| Presets (shared files under `docs/shared/presets/`, byte-for-byte copies in each Pro package, emdash PR #176) | The mapping for each Wave 5 source | `docs/shared/presets/README.md` |
| Guarded HTTP for hosts the user types (`ProviderContext.fetch`, `createExtensionFetch`, `GuardedHttp`) | WordPress sites, WooCommerce stores, token URLs | W3 §3.1; `connectors.md` §4.2 |
| `readPrevious` / `previousFile` | List and reuse; the push mirror | W3 §3.2 |
| A provider's own total time, up to 270 s (`totalMs`, `DeclaresLimits`) | WooCommerce variations, WordPress, Shopify first fetches | W3 §3.3 |
| `@fluximporter/connectors/api` (`apiClient`, `openClient`, `ApiDeadline`, `jsonlRecords`, `replay`), WordPress Pro `Connectors/Api/*` | Every connector | W1 Task 8; W3 Task 4 |
| The GraphQL connector's cursor rules and `THROTTLED` waits | Shopify | W3 §5.2 |
| The Google Sheets connector and `GOOGLE_HOSTS` | Google OAuth reads sheets with the same code | `connectors.md` §2.6 |
| Child records (`children`, `template-format.md` §13) | Shopify variants, WooCommerce variations, WXR comments | Wave 4 Task 39 (contract, merged 1093c07); Tasks 41-42 and WP Task 34 (engines) |
| The push trigger's due path (`triggerSchedule`, the launch claim, the pause rules) | Push marks schedules due through it, with the change of section 9.3 step 9 | `plugin/routes.ts` (`pushTrigger`), `plugin/schedules.ts`; WP free `Schedules/TriggerEndpoint.php` |
| The licence gate (EmDash Pro `licence/gate.ts`, WordPress Pro `Licence/Gate.php`) | Every OAuth route, fetch and picker; its cached state for push | Wave 4 Tasks 19, 20 |

Wave 5 **folds in** EmDash Pro Task 40, WordPress Task 33, and the OAuth half of Task 39's contract (step 2). Their
tests are kept, restated where Wave 5 changes their meaning (plan Tasks 4 and 6). Their branch names and PR titles are
replaced by the plan's. The plan's Task 1 marks them as moved in the Wave 4 ledger.

Task 40's design changes in two places:
- tokens go in the encrypted credential store, not a KV cache (D6);
- the token logic moves from Pro into the core, with Pro supplying the protocol (section 4.5).

## 3. Approaches

### 3.1 OAuth: where the flow lives

- **A. Entirely in the free core.** Rejected: the owner ruled on 2026-12-01 that OAuth stays Pro (Task 39's amendment).
- **B. Entirely in Pro, with dormant core hooks** (the first draft). Rejected after review. The token source, the lock
  and the push receivers would need the credential store, which providers' scoped `ProviderContext` doesn't give and
  shouldn't.
- **C. Storage and order in the core, protocol in Pro.** Recommended. The core knows the credential kinds, stores and
  locks tokens, runs the state records and routes, and decides when to refresh. Pro supplies pure protocol functions:
  build the authorisation URL, check a callback, exchange a code, refresh, fetch a client-credentials token, revoke at
  Google. Without Pro, the core has no protocol functions and answers `PRO_REQUIRED`.
- **D. A hosted OAuth broker run by Flux.** Rejected. It would hold customers' tokens on Flux infrastructure, and it is
  a hosted service, which the site doesn't sell.

### 3.2 Shopify and WooCommerce: presets or connectors

- **A. Presets over the generic sources.** Cheap, but it can't do any of these:
  - variants as children, which need follow-up paging past the first page of variants (Shopify) or a request per
    variable product (WooCommerce);
  - list and reuse;
  - fetching hinted IDs for push;
  - Shopify's cost-based throttling;
  - Shopify's `shop` and callback `hmac` checks;
  - stable media identity.
- **B. Dedicated connectors, each with a shared preset file.** Recommended. They reuse the GraphQL client, the core's
  OAuth, list and reuse, and REST-root discovery.
- **C. One "commerce" connector with adapters.** Rejected: the two APIs share almost nothing.

### 3.3 WordPress sync

The free guide "Keep WordPress and EmDash in sync while you migrate" (site `src/content/docs/guides/sync-wordpress-and-emdash-during-migration.mdx`)
syncs posts with the free URL source, a hand-built `Basic` header and expressions over `_embedded`. Its limits are the
Pro brief:

- the `wp:term` index guesswork;
- one post type per hand-written URL;
- entity-escaped titles without a hand-built credential;
- a whole-feed fetch on every run;
- nothing from an export file;
- comments left out.

- **A. A preset over the URL source.** Fixes only the mapping.
- **B. A `wordpress` connector with `rest` and `wxr` modes.** Recommended.
- **C. Separate kinds.** Rejected: the two share the record shape and the preset.

### 3.4 Webhook push

- **A. Push as a trigger only.** The free trigger already does this. Every delivery costs a full fetch.
- **B. Payloads imported as partial feeds.** Rejected for four reasons:
  - partial feeds can't run missing entries (`PARTIAL_FEED`);
  - deliveries come out of order and can be replayed;
  - Shopify's webhook bodies are REST-shaped, not the connector's GraphQL shape;
  - an import inside the request breaks Shopify's 5-second answer and the Workers limits.
- **C. Change hints merged into a mirrored whole feed.** Recommended. The connector re-reads each hinted ID from the
  API, so ordering and replays can't roll data back. Payloads never reach the import, and the inbox stores IDs only.

## 4. OAuth for APIs

### 4.1 Where OAuth applies

| Source | Field | Credential kinds and profiles |
| --- | --- | --- |
| The free URL source (the core's fetcher) | the source's credential | `oauth2-client` (`generic`); `oauth2-code` (`generic`, `google`) |
| `graphql` | `auth: "oauth"`, `credential` | `oauth2-client` (`generic`); `oauth2-code` (`generic`, `google`) |
| `google-sheets` | `auth: "oauth"`, `credential` | `oauth2-code` (`google`) |
| `shopify` | `auth: "client-credentials"` or `"authorization-code"`, `credential` | `oauth2-client` (`shopify`); `oauth2-code` (`shopify`) |

Notion's public connections and Airtable's OAuth integrations are left out (section 13).

### 4.2 The credential kinds

Both kinds are stored in the credential store beside `header` and `secret`. Secret fields are write-only.

**`oauth2-client`** (client credentials):

| Field | Type | Rule |
| --- | --- | --- |
| `profile` | `"generic"` \| `"shopify"` | default `generic` |
| `tokenUrl` | string | `generic`: an `https` URL, checked by the guard of W3 §3.1 when saved and at each use (`http` and private hosts in development only). `shopify`: absent; the URL is `https://<shop>/admin/oauth/access_token`. |
| `shop` | string | `shopify` only: `^[a-z0-9][a-z0-9-]*\.myshopify\.com$`, lower-cased |
| `clientId` | string | 1 to 512 printable characters |
| `clientSecret` | secret | 1 to 4,096 characters |
| `scope` | string | `generic` only, optional, space-separated, up to 2,048 characters |
| `audience` | string | `generic` only, optional, up to 512 characters |
| `clientAuth` | `"basic"` \| `"post"` | `generic`: default `basic` (`client_secret_basic`, RFC 6749 §2.3.1: the ID and secret are form-encoded before base64). `shopify`: always `post`. |

**`oauth2-code`** (authorisation code):

| Field | Type | Rule |
| --- | --- | --- |
| `profile` | `"generic"` \| `"google"` \| `"shopify"` | default `generic` |
| `authorizeUrl`, `tokenUrl` | string | `generic` only. `authorizeUrl` is `https` (`http://localhost` and `127.0.0.1` in development) and is opened in the browser, never fetched. `tokenUrl` is as for `oauth2-client`. |
| `shop` | string | `shopify` only, as above |
| `clientId` | string | as above |
| `clientSecret` | secret | optional for `generic` (a public client with PKCE only); required for `google` and `shopify` |
| `scope` | string | `generic`: optional. `google` and `shopify`: fixed by the source that uses the credential (sections 4.6 and 6.2), not typed. |
| `clientAuth` | `"basic"` \| `"post"` \| `"none"` | `generic`: `basic` by default with a secret, `none` without. `google`: `post`. `shopify`: `post`. |

**Token state**, stored apart from the fields above (section 4.4):

`{ accessToken, refreshToken?, expiresAt?, refreshExpiresAt?, scope?, connectedAt, connectedBy, needsReconnect? }`.
It is written only by the core's completion step and its refresh.

**What the admin sees.** A listing never includes `clientSecret` or tokens. It shows:

- the name, the kind and the profile;
- for `oauth2-code`: whether it is connected, `connectedAt`, `expiresAt`, the granted `scope` and `needsReconnect`.

The Credentials dialog offers "OAuth 2.0 (client credentials)" and "OAuth 2.0 (sign in)" when the extension registers
the protocol. The second has **Connect**, **Reconnect** and **Disconnect**, and shows the redirect URL to register,
with a copy button.

**Editing.** Changing `profile`, `shop`, `tokenUrl`, `authorizeUrl`, `clientId` or `scope` drops the stored tokens: the
user connects again. Changing only `clientSecret` keeps them. The core compares an **identity**, a SHA-256 of those
fields, before writing tokens.

**Refusals, with their codes:**

| Situation | Code and status |
| --- | --- |
| A free core with no OAuth protocol registered (no Pro, or an older Pro) | `PRO_REQUIRED`: "needs Flux Importer Pro". On EmDash a `ServiceError` with status 403. On WordPress a `ProviderError` with the same code and status. |
| Pro installed but its licence refuses | The gate's own refusal: `403` with `LICENCE_REQUIRED`, `LICENCE_LAPSED`, `LICENCE_REVOKED`, `LICENCE_NOT_FOUND` or `LICENCE_UNREACHABLE` (EmDash Pro `licence/gate.ts`; WordPress Pro `Licence/Gate.php`) |

### 4.3 The authorisation-code flow

The flow follows RFC 6749 §4.1, RFC 7636 and RFC 9700: exact redirect URLs, PKCE S256 for every client, a one-time
`state` bound to the signed-in user, and no tokens in the browser.

1. **Start.** EmDash: the private route `oauth/start`. WordPress: `POST flux-importer/v1/oauth/start` with the REST
   nonce and `manage_options`. The input is `{ credential: "<name>" }`, and the licence gate is asked first.
   - The core makes a `state` (32 random bytes, base64url) and a PKCE `verifier` (32 random bytes, base64url), and
     `challenge = base64url(SHA-256(verifier))`.
   - It also makes a **tab secret** (32 random bytes, base64url), which binds the flow to the browser tab that started
     it.
   - It stores the **state record** `{ credential, identity, verifier, tabSecretHash, redirectUri, userId, createdAt,
     profile, shop? }`
     for 600 s under `oauth:state:<hex SHA-256 of state>`. On EmDash that is the core's KV; on WordPress, an option
     with direct-SQL reads, like the tokens.
   - A site holds at most 20 open records; the oldest is dropped past that. The retention sweep deletes expired ones,
     because EmDash's KV has no TTL.
   - The extension's `authorizeUrl` builds the address (step 2), and the start route answers `{ authorizeUrl, state,
     tabSecret }`.
   - On both platforms the admin page keeps `{ state, tabSecret }` in `sessionStorage` (`fluximporter.oauth.<state>`),
     then navigates the whole window to `authorizeUrl`. `sessionStorage` belongs to one tab, so a link opened in
     another tab, even in the admin's own browser, has neither. A cookie or a session nonce wouldn't do: the admin's
     browser carries both into any tab a link opens.
2. **The authorisation URL** (`authorize-urls.json` pins each byte for byte):
   - `generic`: `authorizeUrl` + `response_type=code&client_id&redirect_uri&state&code_challenge&code_challenge_method=S256`
     (+ `scope`).
   - `google`: `https://accounts.google.com/o/oauth2/v2/auth` with the above and
     `access_type=offline&prompt=consent&include_granted_scopes=true`.
   - `shopify`: `https://<shop>/admin/oauth/authorize?client_id&scope&redirect_uri&state`, with the PKCE parameters.
     Shopify's docs don't mention PKCE, so it is sent but not relied on. Offline access is Shopify's default, so no
     `grant_options[]` is sent.
3. **Callback.**
   - **EmDash**: the core's public route `oauth/callback`, which takes `GET` only and doesn't exchange anything. The
     callback is **single-use**: any outcome other than storing the first code deletes the record.
     - It reads the state record. A missing or expired record redirects with `oauth=expired`.
     - A record that already holds a code means a second callback for the same state. The callback deletes the record,
       so neither side can complete, and redirects with `oauth=expired`.
     - A provider `error` redirects with `oauth=denied`. Only the plan's fixed result names ever reach the `Location`,
       never provider text.
     - `iss`, when present (RFC 9207), must be `https://accounts.google.com` for `google`; otherwise it redirects with
       `oauth=mixup`. The `generic` profile ignores `iss` in Wave 5 (section 18).
     - For `shopify`, `shop` must equal the record's, and the extension checks `hmac` against the **raw** query string
       of `request.url`, with the client secret the core resolves.
     - Every failure above deletes the record before redirecting.
     - On success it stores `code` and `codeAt` by compare-and-set on the record version it read, which held no code.
       If the compare-and-set loses, another callback got there first: it deletes the record and redirects with
       `oauth=expired`. Otherwise it answers `303` to
       `/_emdash/admin/plugins/fluximporter/imports?tab=sources&oauth=complete&state=<state>`. Completion must follow
       within 120 s.
     - The admin page completes only a state it finds in its own `sessionStorage`, so a link someone else sends
       completes nothing. It posts `{ state, tabSecret }` to the private `oauth/complete`, removes the `sessionStorage`
       entry, and strips the query with `history.replaceState`.
   - **EmDash `oauth/complete`** (private, CSRF header, `import:execute`), a JSON `POST` that answers `{ result }`:
     - it checks that `routeCtx.user.id` is the record's `userId`, else answers `{ result: "other_user" }`;
     - it checks that SHA-256 of `tabSecret` equals `tabSecretHash` (constant time), else answers
       `{ result: "expired" }` and deletes the record;
     - it waits for the credential's lock as a refresh waiter does (re-reading every 500 ms, up to 90 s). If the lock
       doesn't come free, it answers `{ result: "error" }` and leaves the record to expire. Holding the lock, it
       deletes the record with compare-and-delete, so a second use fails;
     - it calls the extension's `exchange`, writes the tokens, and releases the lock, so a refresh of the old tokens
       can't overwrite them.
   - **WordPress**: the same pattern. The callback alone never exchanges.
     - Each state record is its own option, `flux_importer_oauth_state_<sha256(state)>`, read by direct SQL.
     - The callback, `admin-post.php?action=flux_importer_oauth` (`admin_post_` only, so a signed-in user), checks the
       record's `userId` against `get_current_user_id()` and `manage_options`, `iss`, and `shop` and `hmac` for
       Shopify. It stores `code` and `codeAt` with a direct SQL `UPDATE … WHERE` the stored value still has no code.
       A second callback, an update that affects no row, and every failed check delete the record. On success it
       redirects to the Sources tab with `oauth=complete&state=<state>`.
     - The Sources tab completes only a state it finds in its own `sessionStorage`, posting `{ state, tabSecret }` to
       REST `POST flux-importer/v1/oauth/complete` with the REST nonce and `manage_options`.
     - `oauth/complete` checks the user and the tab secret as EmDash does. It takes the credential's `OptionLock`,
       trying every 500 ms for up to 30 s, else answers `error`. Single use comes from a direct SQL `DELETE` of the
       record option: only the request whose `DELETE` affects one row goes on, as `OptionLock` does. Then it exchanges
       and writes under the lock.
4. **Exchange.** `grant_type=authorization_code`, `code`, `redirect_uri`, `code_verifier` and the client
   authentication. Shopify also gets `expiring=1` (section 6.2).
5. **The token answer** (RFC 6749 §5.1). `access_token` is required.
   - `token_type` must be `Bearer` (case-insensitive) for `generic` and `google`. `shopify` ignores it: Shopify's
     answers have none, and its tokens go in `X-Shopify-Access-Token`.
   - `expires_in` sets `expiresAt`. Without it the token is used until a `401`.
   - `refresh_token`, and Shopify's `refresh_token_expires_in`, are kept.
   - A narrower `scope` is stored and shown. A source needing a missing scope fails with `AUTH_FAILED` naming it.

**The redirect URL is per site.**
- **EmDash**: `<siteUrl>/_emdash/api/plugins/fluximporter/oauth/callback`, from `siteUrl` or `EMDASH_SITE_URL`, which
  EmDash also uses to check a public route's `Location`.
- **WordPress**: `admin_url('admin-post.php?action=flux_importer_oauth')`. Task 1 confirms that Google and Shopify
  accept a query string in a registered redirect URL (F13).

The URL must be `https`, or `http` on `localhost` or `127.0.0.1` in development. Otherwise **Connect** answers
`BAD_CONFIG`: "Set the site's public URL to an https address to sign in with OAuth". The browser follows the redirect, so
a local development site can connect to a provider that accepts a `localhost` redirect.

### 4.4 Token storage

- **EmDash.** The token state is part of the credential entry inside the `credentials` setting. That setting is
  `type: "secret"`, encrypted by EmDash with AES-GCM and `EMDASH_ENCRYPTION_KEY` (`plugin/credentials.ts`).
  - `setOAuthTokens(settings, name, tokens, expectedIdentity, deadline)` writes through the store's compare-and-set
    loop. It writes only while the identity matches.
  - It keeps retrying the compare-and-set until it lands, until the identity no longer matches (which drops the
    tokens), or until `deadline`: 10 s before the lock expires, or the fetch's deadline if that comes first. Past the
    deadline it logs and fails with `CONNECT_FAILED`: "Couldn't save the new sign-in; reconnect if the next run fails".
    The lock is still held then, so no second refresh can start with the old token.
- **WordPress.** The free `CredentialStore` reads and writes the whole credential list without a lock (`update_option`),
  so a concurrent edit could write back stale tokens. Tokens therefore live apart, in one option per credential:
  - the option is `flux_importer_oauth_<sha256(name)>`, holding `SecretBox::seal(json)`, autoload off;
  - it is written only while holding that credential's `OptionLock` (`flux_importer_oauth_lock_<sha256(name)>`,
    constructed as `new OptionLock($wpdb, null, 90)`), by direct SQL (`INSERT … ON DUPLICATE KEY UPDATE` on the options
    table) followed by `wp_cache_delete`;
  - it is read with direct SQL, as `OptionLock` reads, so a persistent object cache can't serve a stale copy. The
    identity compared at write time is read past the cache in the same way;
  - editing or deleting the credential deletes the option, under the same lock. A save while a refresh holds the lock
    waits up to 30 s for it, then answers "A sign-in is being refreshed; try again in a moment".
- **Nowhere else.**
  - The state record holds the verifier and, for at most 120 s, the code. It holds no token.
  - Locks hold a holder ID and a time.
  - Messages quote the provider's `error` and `error_description` through `quoteSafely`, never a token, code, verifier
    or secret.
  - Templates and site exports carry the credential's name only.

### 4.5 Using and refreshing tokens

The core owns the token source. Providers and the URL source get a `TokenSource` (`get()`, `invalidate()`); a picker
route gets one from `ProviderContext.tokenSource(name)`. The extension never touches storage.

**`get()`** first calls the protocol's `require(context)`, the licence gate, so the free URL source can't use or refresh
a token without an active licence. It then answers the stored access token while `expiresAt` is more than 60 s away
(`OAUTH_TOKEN_SKEW_MS`). Otherwise it runs these steps, in order:

1. Take the credential's lock.
   - EmDash: `oauth:lock:<name>` in the core's KV, by `compareAndSet`.
   - WordPress: `OptionLock`, constructed with a 90 s TTL.
   - The lock lasts 90 s with no renewal. A token request is capped at 30 s, and the write has until 10 s before the
     lock expires, so the holder always finishes or gives up first.
2. Re-read the token state. If another holder refreshed while this one waited, use its token and stop.
3. Call the extension: `refresh({ credential, clientSecret, refreshToken, fetch })` for `oauth2-code`, or
   `clientCredentials({ credential, clientSecret, fetch })` for `oauth2-client`. `fetch` is the core's guarded fetch.
4. Write the answer (section 4.4). The new refresh token replaces the old one when the answer has one, and the old one
   is kept when it doesn't. The write retries until it lands; only a changed identity drops it.
5. Release the lock.

Rules around those steps:

- **A refresh is never retried once its request was sent.** A provider may have processed it and rotated the token, so
  a retry with the old token gives `invalid_grant`, or on providers that detect reuse, revokes the whole family.
  - It is retried only after a connection failure before any byte was sent (DNS, TCP connect).
  - A `5xx`, a timeout after sending, or a lost answer gives `CONNECT_FAILED`: "The refresh may have succeeded; try
    again, and reconnect if it keeps failing". The next `get()` refreshes with the stored token. If the provider had
    rotated it, that gives `invalid_grant` and Reconnect, which is honest. The same holds when a holder times out at
    30 s: the next caller may get `invalid_grant`, and the credential shows Reconnect.
- **A client-credentials request** is idempotent, so it gets one retry after 2 s on `429` or `5xx`.
- **Waiters.**
  - On EmDash, a waiter re-reads every 500 ms for up to 90 s.
  - On WordPress, a waiter inside a fetch step yields with `retryAt` 2 s later instead of sleeping, so a 5-second step
    isn't spent waiting.
  - A waiter on a picker route answers `503` "Signing in again; try in a moment".
- **After a `401`**, the source calls `invalidate()` once. That runs the steps above even if `expiresAt` is in the
  future. If it fails again, the source fails with `AUTH_FAILED`.
- **`invalid_grant`** on refresh sets `needsReconnect`. Every source using the credential then fails with `AUTH_FAILED`:
  "Reconnect <name>: the provider no longer accepts the saved sign-in".
- **Disconnect** deletes the tokens. For `google` it first posts the token to `https://oauth2.googleapis.com/revoke`
  (RFC 7009), whatever the answer. Revocation for `generic` is later (section 18).
- **Undecryptable tokens** (a changed `EMDASH_ENCRYPTION_KEY` or WordPress salts) are treated as none. A client
  credential fetches a new token; a sign-in credential shows Reconnect.

### 4.6 The `google` profile and Sheets with a Google account

- **Scope:** `https://www.googleapis.com/auth/spreadsheets.readonly`, which Google classes as sensitive. The Drive scope
  that the service-account path uses for `modifiedTime` (`drive.metadata.readonly`) is **restricted**. A published
  External app using it needs restricted-scope verification and a yearly security assessment. So the OAuth path leaves
  it out (section 15, question 3):
  - the user pastes the spreadsheet URL, and there is no spreadsheet picker on this path;
  - the `modifiedTime` skip isn't available, so "unchanged" comes from the output's SHA-256, as for GraphQL.
- **Token URL:** `https://oauth2.googleapis.com/token`, already in `GOOGLE_HOSTS`. `accounts.google.com` opens in the
  browser only.
- **Sheets.** `auth` gains `"oauth"` beside `serviceAccount` and `apiKey`, with a `credential` field filtered to
  `oauth2-code`, profile `google`.
- **The user brings their own OAuth client** (a "Web application" client in their Google Cloud project). The docs say:
  - **Internal** (Google Workspace) apps need no verification;
  - **External** apps left in **Testing** issue refresh tokens that expire after 7 days;
  - a published External app with the sensitive Sheets scope goes through Google's verification, or shows the
    unverified-app screen with its user cap.

### 4.7 Errors

| Answer | Code and message |
| --- | --- |
| Token endpoint `400 invalid_client`, `401` | `AUTH_FAILED`: "The provider refused the client ID or secret". |
| `400 invalid_grant` on code exchange | completion result `invalid_grant`: "The sign-in expired or was already used; connect again". |
| `400 invalid_grant` on refresh | `AUTH_FAILED` and `needsReconnect` (section 4.5). |
| `400 invalid_scope` | `AUTH_FAILED`, quoting the provider's description. |
| Any other `error` | `AUTH_FAILED: <error>`, as Task 39 says, with the description quoted safely. |
| A non-JSON or HTML body | `AUTH_FAILED`: "<host> didn't answer with an OAuth token (HTTP <status>)". No body text is quoted. |
| `429`, `5xx` | Client credentials: one retry after 2 s, then `CONNECT_FAILED`. Exchange and refresh: no retry (section 4.5), `CONNECT_FAILED`. |
| `3xx` | `CONNECT_FAILED`: redirects aren't followed. |
| The guard refuses `tokenUrl` | When saved: `BAD_CONFIG`, with the guard's `URL_BLOCKED` message. At use: `CONNECT_FAILED`. |

## 5. WordPress sync (`wordpress`)

### 5.1 Configuration

| Field | Type | Mode | Rule |
| --- | --- | --- | --- |
| `mode` | `"rest"` \| `"wxr"` | both | static choice, default `rest` |
| `site` | string | rest | The site's address, as WordPress's **Settings → General** gives it, checked by the guard of W3 §3.1. The REST root is discovered from the `Link: <…>; rel="https://api.w.org/"` header of `GET <site>/`, else `<site>/wp-json/`. |
| `postType` | string | both | The type's slug. A choice from `pro/wordpress/post-types` (rest: `GET /wp/v2/types`, types with `rest_base`; wxr: the types found in the uploaded file), with `allowOther`. Default `post`. |
| `statuses` | list of `publish`, `future`, `draft`, `pending`, `private` | both | Default `["publish"]`. In rest mode, anything but `publish` needs the application password. |
| `user` | string | rest | optional: the WordPress user name |
| `appPassword` | secret | rest | optional, with `user`: sent as `Authorization: Basic base64(user:password)`. Application passwords work over `https`, or on a site whose environment type is `local`. The docs note that a host ending TLS at a proxy must pass `HTTPS` through to WordPress. |
| `meta` | list of strings | both | Meta keys to output, at most 50. rest: keys registered with `show_in_rest`; wxr: any key in the file. |
| `comments` | boolean | wxr | default `false` (section 5.4) |
| `file` | file field | wxr | an uploaded export (section 10.3), required in wxr mode |

### 5.2 Output (both modes)

One API record per post. The keys always appear, in this order:

| Key | Value |
| --- | --- |
| `_id` | the post ID (number) |
| `type`, `status`, `slug`, `link` | strings (`link` is `null` in wxr when the item has none) |
| `title` | rest with a password: `title.raw`. rest without one: `title.rendered` with HTML entities decoded (the named entities WordPress emits through `wptexturize` and `esc_html`, and numeric references), so "Tea &#038; cake" arrives as "Tea & cake". wxr: the `<title>` text. |
| `content`, `excerpt` | HTML: rest `content.rendered` and `excerpt.rendered` (`raw` with a password); wxr `content:encoded` and `excerpt:encoded` |
| `date_gmt` | ISO 8601 with `Z`, or `null` unless the status is `publish`, `private` or `future` |
| `modified_gmt` | ISO 8601 with `Z`; in wxr, `wp:post_modified_gmt` when the file has it, else `null` |
| `author` | `{ "id", "name", "slug" }` (rest from `_embed=author`; wxr from the channel's `wp:author`) |
| `parent`, `menu_order` | numbers (`0` when none) |
| `featured_image` | an attachment object or `null`: `id` `wordpress:<site host>:media:<attachment id>`, `url`, `alt`, `filename` |
| `<taxonomy>` | one key per taxonomy on the type, by REST base (rest) or WXR `domain` (wxr; `category` and `post_tag` become `categories` and `tags`): the term **names** |
| `<taxonomy>_slugs` | the same terms' slugs |
| `meta` | an object of the named meta keys |
| `comments` | wxr with `comments: true` only (section 5.4) |

Keys from taxonomies or meta that clash with a fixed key get `_2` added (W1 §5.4). ACF's REST output is later (section
18). Meanwhile ACF fields registered with `show_in_rest` arrive through `meta`.

### 5.3 REST mode

- **Requests.** `GET <root>wp/v2/<rest_base>?status=<statuses>&per_page=100&page=<n>&orderby=id&order=asc&_embed=author,wp:featuredmedia,wp:term`,
  with `context=edit` when a password is set. Paging is by `X-WP-TotalPages`.
- **A moving total.** An `X-WP-Total` that changes between pages restarts once, then fails with `CONNECT_FAILED`:
  "Posts changed while reading; try again".
- **Taxonomies** come from `GET <root>wp/v2/taxonomies?type=<postType>`. Embedded `wp:term` lists are matched by each
  term's `taxonomy`, never by position.
- **Incremental** (section 8). The listing is `?_fields=id,modified_gmt&per_page=100`, and changed posts are fetched
  with `include=<up to 100 IDs>`.
- **Errors.**

  | Answer | Code and message |
  | --- | --- |
  | `401` with a password | `AUTH_FAILED`: "WordPress refused the application password. Some hosts drop the Authorization header; ask the host to pass it through". |
  | `400 rest_invalid_param` naming `status` | `AUTH_FAILED`: "Reading drafts and other statuses needs the application password". |
  | `404 rest_no_route` | `NOT_FOUND`: "<postType> isn't available in the REST API (show_in_rest is off)". |
  | `401`/`403` without a password | `AUTH_FAILED`: "The REST API is restricted on this site; add an application password". |
  | No REST link and no `/wp-json/` | `NOT_FOUND`: "No WordPress REST API at <site>". |
  | `3xx` | `CONNECT_FAILED`: "WordPress redirects to <host>; use the address in Settings → General". |

### 5.4 WXR mode

WXR is WordPress's export format (Tools → Export): RSS 2.0 with the `wp:` namespace `http://wordpress.org/export/1.2/`.
Versions 1.0 and 1.1 are read too.

- **The reader.** It streams the uploaded file, with no DOM. A DOCTYPE with an internal subset or an external entity is
  refused before anything is read. It makes two passes over the upload, which `readFile` / `file()` can re-open: first
  attachments, then items.
- **Items.** Each `<item>` whose `wp:post_type` is `postType` and whose `wp:status` is in `statuses` is one record.
  Attachment items map `wp:post_id` to `wp:attachment_url` and `_wp_attachment_image_alt`.
- **The featured image** is `_thumbnail_id` resolved through that map, or `null`.
- **Terms.** `<category domain nicename>` adds its text to `<domain>` and its nicename to `<domain>_slugs`.
- **Comments** (`comments: true`). Each approved `wp:comment` becomes `{ "_id", "author", "date_gmt", "content",
  "parent" }`, with no e-mail, URL or IP.
  - EmDash can map them with `children` into a comments collection.
  - On WordPress, children are posts only (`template-format.md` §13), so comments can become posts of a chosen type,
    not WordPress comments.
- **Dates.** `0000-00-00 00:00:00` is `null`.
- **Change detection.** The upload's SHA-256 equal to the previous fetch's means unchanged.
- **Errors.** Not WXR gives `BAD_CONFIG`: "This isn't a WordPress export file (WXR)". No items of `postType` succeeds
  with no records.

WXR from a URL is later (section 18).

### 5.5 Preset

The shared file is `docs/shared/presets/wordpress.json`, with one variant, `post`, which fits any post type (posts
and pages have the same record shape). Its `requires` is `["modified_gmt", "link"]`, so it doesn't match other JSON
Lines feeds in the wizard. It maps:

- title, slug, content (as HTML, images imported), excerpt and the featured image;
- terms by name (create missing);
- `date_gmt` as the published date;
- the key `_id`.

Per the presets README it sets no `rules.missing`. Each Pro package ships a byte-for-byte copy.

## 6. Shopify (`shopify`)

### 6.1 API

The GraphQL Admin API, at `https://<shop>/admin/api/<version>/graphql.json`.

- The version is pinned as `SHOPIFY_API_VERSION` (planned `2026-10`; Task 14 confirms it, F12).
- Each version is supported for at least 12 months, so Flux Importer Pro moves the pin at least every six months
  (section 15, question 14).
- A response whose `X-Shopify-API-Version` differs adds a run warning, not a failure.

### 6.2 Auth

| `auth` | How | Who it suits |
| --- | --- | --- |
| `token` | `X-Shopify-Access-Token: <token>`, a secret. | A legacy custom app made in the Shopify admin before 2026-01-01. Shopify stopped new ones from that date. |
| `client-credentials` | `oauth2-client`, profile `shopify`: `POST https://<shop>/admin/oauth/access_token` with `grant_type=client_credentials`, `client_id` and `client_secret`. Tokens last 24 hours. | A Dev Dashboard app installed on a store in the **same Shopify organisation**. |
| `authorization-code` | `oauth2-code`, profile `shopify`: section 4.3 with `expiring=1`. The access token lasts 1 hour; the refresh token lasts 90 days and rotates. | Any other store, with a Dev Dashboard app on custom distribution. Custom distribution allows one store per app, so an agency needs one app per client store (section 15, question 7). |

**Scopes** (fixed): `read_products`, and `read_content` for articles and pages. Task 14 confirms both names for the
pinned version.

### 6.3 Configuration

| Field | Type | Rule |
| --- | --- | --- |
| `shop` | string | `^[a-z0-9][a-z0-9-]*\.myshopify\.com$`. A custom domain is refused with "Use the store's myshopify.com address (Settings → Domains)". |
| `auth` | static choice | as above |
| `token` / `credential` | secret / `credential` field (kinds per `auth`, profile `shopify`) | per `auth` |
| `webhookSecret` | secret | only with `auth: "token"` and push on: the legacy app's API secret key, which signs its webhooks |
| `resource` | `"products"` \| `"collections"` \| `"articles"` \| `"pages"` | default `products` |
| `status` | list of `ACTIVE`, `DRAFT`, `ARCHIVED` | products, default `["ACTIVE"]` |
| `metafields` | list of `namespace.key` | at most 20 |
| `inventory` | boolean | products, default `false`. With it, every fetch is full (F7). |
| `push` | boolean | products and collections, default `false` (section 9) |

### 6.4 Output

**Products.** `_id` (GID), `legacyId`, `handle`, `title`, `descriptionHtml`, `vendor`, `productType`, `status`, `tags`,
`createdAt`, `updatedAt`, `publishedAt`, `onlineStoreUrl`, `seoTitle`, `seoDescription`, `featuredImage`, `images`
(at most 50), `options`, `collections` (handles, at most 25), one key per metafield, and `variants`.

`variants` is a list of `{ _id, legacyId, title, sku, barcode, price, compareAtPrice, position, selectedOptions, image, inventoryQuantity? }`.
Shopify allows up to 2,048 variants per product, and child records allow at most 1,000 per record
(`too_many_children`, `template-format.md` §13). A product past that fails as that rule says, and the docs say so.

**Collections.** `_id`, `handle`, `title`, `descriptionHtml`, `image`, `updatedAt`, `sortOrder`, `ruleSet`, and
`products` (handles, at most 250, with a warning past that).

**Articles.** `_id`, `handle`, `title`, `body`, `summary`, `author`, `tags`, `image`, `publishedAt`, `updatedAt`,
`blog`, `isPublished`.

**Pages.** `_id`, `handle`, `title`, `body`, `bodySummary`, `publishedAt`, `updatedAt`, `isPublished`.

**Media identity.** `shopify:<shop>:media:<GID>`, because CDN URLs carry a version query.

### 6.5 Reading, throttling and capacity

- **Paging.** By `pageInfo`, with the GraphQL connector's cursor rules.
  - Products use `first: 25`, `variants(first: 50)`, `images(first: 10)` and `collections(first: 10)`, with follow-up
    queries per product past those.
  - Task 15 fixes the sizes so each recorded `requestedQueryCost` is at most 1,000 points.
- **Throttling.** The connector reads `extensions.cost.throttleStatus`. Before a query whose last cost exceeds
  `currentlyAvailable`, it waits `(cost - available) / restoreRate` seconds. `THROTTLED` is waited out, then
  `RATE_LIMITED`.
- **Incremental.** The listing is `products(first: 250, sortKey: ID) { nodes { id updatedAt } }`. Changed products are
  read with `nodes(ids:)`, 25 at a time.
- **Capacity.** The connector declares `totalMs` 240,000. Shopify's buckets are:

  | Plan | Points | Restored per second |
  | --- | --- | --- |
  | Standard | 2,000 | 100 |
  | Advanced | 4,000 | 200 |
  | Plus | 20,000 | 1,000 |

  At about 700 points per full product page, a Standard store sustains about 3.5 pages, or 85 products, a second
  before network time. Task 15 records the real first-fetch time for 1,000 products from the fixtures' costs, and the
  docs give it with the Workers subrequest note.
- **Bulk operations** are left out (D7).

### 6.6 Errors

| Answer | Code and message |
| --- | --- |
| `401`; GraphQL `ACCESS_DENIED` | `AUTH_FAILED`: "Shopify refused the token" / "The app lacks <scope>". |
| `402` | `AUTH_FAILED`: "The store is frozen or unpaid". |
| `403` | `AUTH_FAILED`. |
| `404` | `NOT_FOUND`: "No Shopify store at <shop>". |
| `423` | `AUTH_FAILED`: "The store is locked". |
| `429`, `THROTTLED` | Waited out, then `RATE_LIMITED`. |
| `5xx` | One retry after 2 s, then `CONNECT_FAILED`. |
| `errors` beside `data` | `QUERY_FAILED` (W3 §5.2). |

### 6.7 Preset

The shared file is `docs/shared/presets/shopify.json`, with variants `products` (`requires: ["variants"]`) and
`articles` (`requires: ["blog"]`). It carries no `children`: the preset format has no roles for a child collection or
a parent field. The docs give the children map for variants as a step to add by hand (D11).

## 7. WooCommerce (`woocommerce`)

### 7.1 API and auth

The WooCommerce REST API v3 at `<store>/wp-json/wc/v3/`, found through REST-root discovery (section 5.3).

- **Keys.** A consumer key and secret with **Read** permission, sent as HTTP Basic over HTTPS. `http` is refused outside
  development.
- **`keyInQuery`** (default `false`) sends the key as query parameters, for hosts that drop `Authorization`. The form
  warns that the secret then appears in the store's access logs.
- **Store URL.** User-typed, checked by the guard.

WooCommerce's key-generation flow is left out (D8).

### 7.2 Configuration

| Field | Type | Rule |
| --- | --- | --- |
| `store` | string | the store's address |
| `consumerKey` | string | `^ck_[0-9a-f]{40}$` |
| `consumerSecret` | secret | `^cs_[0-9a-f]{40}$` |
| `keyInQuery` | boolean | above |
| `resource` | `"products"` \| `"categories"` | default `products` |
| `status` | list of `publish`, `draft`, `pending`, `private` | products, default `["publish"]` |
| `variations` | boolean | default `true` |
| `meta` | list of strings | `meta_data` keys to output, at most 50 |
| `push` | boolean | products, default `false` (section 9) |

### 7.3 Output

**Products.** `_id`, `name`, `slug`, `permalink`, `type`, `status`, `featured`, `description`, `short_description`,
`sku`, `price`, `regular_price`, `sale_price`, `date_on_sale_from_gmt`, `date_on_sale_to_gmt`, `stock_status`,
`stock_quantity`, `manage_stock`, `weight`, `dimensions`, `categories`, `categories_slugs`, `tags`, `tags_slugs`,
`images` (attachments `woocommerce:<store host>:media:<id>`), `featured_image`, `attributes`, `date_created_gmt`,
`date_modified_gmt`, the named `meta.<key>` keys, and `variations`.

`variations` is a list of `{ _id, sku, price, regular_price, sale_price, stock_status, stock_quantity, attributes, image }`,
with at most 1,000 per product (the child-record limit).

**Categories.** `_id`, `name`, `slug`, `parent`, `description`, `image`, `count`.

### 7.4 Reading

- **Paging.** `per_page=100&page=<n>&orderby=id&order=asc` by `X-WP-TotalPages`, with the moving-total check of section
  5.3.
- **Variations.** `GET products/<id>/variations?per_page=100`, every page, for each variable product fetched in full.
- **Incremental.** The listing is `?_fields=id,date_modified_gmt,type`, and changed products are fetched with
  `include=`. Whether a variation edit moves the parent's `date_modified` is unverified (F8), so the 24-hour full
  refresh bounds it (D5).
- **Time.** The connector declares `totalMs` 240,000. At 400 ms a request, a fetch reads the variations of about 600
  variable products. A fetch that runs out says how far it got.
- **Errors.**

  | Answer | Code and message |
  | --- | --- |
  | `401 woocommerce_rest_cannot_view` | `AUTH_FAILED`: "The key can't read products: give it Read permission". |
  | `401 woocommerce_rest_authentication_error` | `AUTH_FAILED`, suggesting **Send the key in the address**. |
  | `404 rest_no_route` | `NOT_FOUND`: "WooCommerce isn't active at <store>". |
  | `429` | Wait `Retry-After` (at most 3 times), then `RATE_LIMITED`. |
  | Redirects | Refused, as in section 5.3. |

### 7.5 Preset

The shared file is `docs/shared/presets/woocommerce.json`, with the variant `products` (`requires: ["permalink",
"stock_status"]`). Like Shopify's, it carries no children (D11).

## 8. List and reuse (incremental runs)

One shared helper gives WordPress REST, Shopify and WooCommerce the same rules: `packages/connectors/src/api/mirror.ts`
on EmDash and `Connectors/Api/Mirror.php` in WordPress Pro.

1. **List** every ID with its modified time.
2. **Decide which records changed.** A record is changed when:
   - its ID is new;
   - its modified time differs;
   - its modified time is within 60 s before the previous fetch's `startedAt`;
   - or push hinted it (section 9).

   Records gone from the listing are gone from the output.
3. **Fetch** changed records in batches.
4. **Reuse** every other line from the previous output, byte for byte.
5. **Order** the output by ID, so equal content gives an equal file.
6. **Full refresh** is due with no previous output, with `force`, on a changed configuration (`configHash`), 24 hours
   after `fullAt`, or with the inbox's `overflow` set (section 9.4).
7. **Unchanged.** Nothing changed and nothing gone keeps the previous file.
8. **State:** `{ startedAt, fullAt, configHash, count, inboxMark }`. `inboxMark` is the inbox sequence number the fetch
   read up to (section 9.4), or 0.

## 9. Webhook push (Shopify and WooCommerce)

### 9.1 Receivers

| Receiver | Subscriptions | Verification | The hint |
| --- | --- | --- | --- |
| `shopify` | Created by Flux with `webhookSubscriptionCreate` when the source's **Push changes** is turned on, deleted when it's turned off or the source is deleted (`onSourceSaved` / `onSourceDeleted`, section 10.4). Topics: `PRODUCTS_CREATE`, `PRODUCTS_UPDATE` and `PRODUCTS_DELETE` for products; `COLLECTIONS_*` for collections. Each is created with `includeFields: ["id", "admin_graphql_api_id", "updated_at"]`, so bodies stay tiny. | `X-Shopify-Hmac-Sha256`: base64 HMAC-SHA256 of the raw body, keyed by the credential's client secret (or `webhookSecret` with `auth: "token"`). | The GID from `admin_graphql_api_id`. When it is missing (delete bodies carry only `id`), the GID is built as `gid://shopify/Product/<id>` or `gid://shopify/Collection/<id>` from the topic. |
| `woocommerce` | Made by the user under WooCommerce → Settings → Advanced → Webhooks, topics "Product created/updated/deleted/restored", with the delivery URL and the secret the source dialog shows (the key is read-only). | `X-WC-Webhook-Signature`: base64 HMAC-SHA256 of the raw body, keyed by the generated secret, or by the previous secret for 24 hours after **Rotate**, so deliveries keep verifying until the new secret is pasted into WooCommerce. WooCommerce's creation ping (a form body `webhook_id=<n>`, unsigned) is answered `200` and recorded nowhere. | The product `id`, or for a variation (`parent_id` not 0) its parent's ID, so the parent and all its variations are re-read. |

Every hint means "re-read this ID". A deletion needs no flag: an ID the API no longer returns leaves the output.

**Keeping subscriptions alive.**
- **Shopify** retries a failed delivery 8 times over about 4 hours, then removes subscriptions created through the
  Admin API. So the Shopify connector's daily full refresh lists the source's subscriptions and recreates any that are
  missing, with a run warning: "Shopify had removed the push subscriptions; they were recreated".
- **WooCommerce** doesn't retry. It disables a webhook after 5 consecutive failures
  (`woocommerce_max_webhook_delivery_failures`) and doesn't replay what it missed.
  - The source shows **Last delivery** (the time of the last verified delivery).
  - The docs explain how to set the webhook back to Active.
  - The daily full refresh catches up whatever was missed.
- The site answers `2xx` to every verified delivery (section 9.3), so Flux itself never causes either. What remains is
  a site that is down, or a body over 8 MiB, which EmDash refuses before the route runs. The docs say both.

### 9.2 Turning push on

The source dialog shows **Push changes** for kinds with a receiver. Turning it on makes the core (WordPress Pro, on
WordPress) generate:

- a `pushId` (16 random bytes, base64url), stored on the source row. On EmDash the core also writes the KV key
  `push:to:<pushId>` → `sourceId`, and clears it with the `pushId`, so a delivery finds its source with one key read;
- for WooCommerce, the webhook secret (32 random bytes, hex), stored as a `secret` credential named by the source,
  shown with the URL and copy buttons, and rotatable.
  - **Rotate** keeps the previous secret, accepted for 24 hours, and the dialog says to paste the new one into
    WooCommerce. On EmDash the previous secret is a second `secret` credential, `<name>-previous`, and the rotation
    time is `pushRotatedAt` on the source row. The retention sweep deletes the previous credential after 24 hours.
  - **Revoke the old secret now** sits next to Rotate, for a leaked secret: it deletes the previous secret at once.

On WordPress, Pro keeps the `pushId`, the secret and the previous secret in its own table keyed by source ID
(section 10.4), never through the free plugin's source store, so saving them doesn't fire
`flux_importer_source_saved` again.

The push URL is `<site>/_emdash/api/plugins/fluximporter/push?to=<pushId>` on EmDash, and
`<site>/wp-json/flux-importer-pro/v1/push/<pushId>` on WordPress. Turning push off clears the `pushId`, and the inbox is
deleted.

### 9.3 Receiving a delivery

The core's public push route runs these steps, in order. It makes no outbound request and answers within Shopify's 5
seconds.

1. **Size and method.** `POST` only. The route accepts up to 8 MiB (EmDash's maximum). `Content-Length` is checked
   first on WordPress, where PHP has already read the body.
2. **Lookup.** `to=<pushId>` names the source through one key read (`push:to:<pushId>` on EmDash; the meta table's
   `push_id` column, indexed, on WordPress). An unknown `pushId`, a source with push off, or
   a kind with no receiver answers `401 {"error":"unauthorized"}`, the same body as a bad signature.
3. **Unverified limit.** A body of 1 MiB or less is always verified (an HMAC over 1 MiB costs a few milliseconds,
   and the body is already read), so a flood can't stop a genuine delivery of that size. Shopify's bodies with
   `includeFields`, and almost all WooCommerce product bodies, are far under it. Past 120 failed verifications a
   minute per source, a body over 1 MiB answers `401` without computing an HMAC. A genuine WooCommerce body that
   large, sent during a flood, can therefore be refused; the daily full refresh catches up, and the docs say so.
4. **Verify.** The core resolves the receiver's secrets (the source's credential `clientSecret`, `webhookSecret`, or
   the generated secret and, for 24 hours after a rotation, the previous one). It passes only those secrets, the raw
   body and the declared headers to the receiver's `verify`, which compares in constant time. On failure it answers
   `401` and counts toward step 3's limit.
5. **From here on, every answer is `2xx`.**
   - A body over the receiver's own cap (Shopify 1 MiB, WooCommerce 8 MiB) sets `overflow` and answers `202`.
   - A body the receiver can't read sets `overflow`, logs a warning, and answers `202`.
6. **Replays.** The headers aren't signed, so these stop naive replays only. Step 7 bounds a crafted one.
   - The meta record keeps a ring of the last 64 delivery IDs (`x-shopify-webhook-id`, else `x-shopify-event-id`;
     `x-wc-webhook-delivery-id`). A delivery whose ID is in the ring answers `200` and does nothing, not even a mark.
   - A Shopify delivery whose `x-shopify-triggered-at` is more than 5 hours old (Shopify's 4-hour retry window plus a
     margin) answers `200` and does nothing.
7. **Record the hint** in the inbox (section 9.4).
   - A hint whose record ID is already pending (unread by any fetch) adds nothing and never sets `overflow`, even past
     the rate. So a replayed body, whatever its headers, costs at most one re-read of that ID a minute.
   - A new hint past 600 a minute per source sets `overflow` instead of being stored, and answers `202`. The counter
     `push:rate:<sourceId>:<minute>` is read before storing and incremented only when a hint is stored, so it counts
     new hints only.
8. **Licence.** The core asks the extension for the **cached** licence state only (`await licenceCached(context)`),
   never the network. A cached "ok but lapsed" answer, and no cached answer at all, count as inactive. While inactive,
   the hint stays in the inbox, the schedule isn't marked, and the answer is `202`. The next run after renewal reads
   the held hints.
9. **Mark due.** Every active schedule on the source is marked due at the earliest moment the trigger's rules allow
   (`markDueSoon`). This changes the first draft:
   - a mark within 60 s of the last, or while a run is busy, is **deferred**, not refused;
   - a paused schedule isn't marked.
10. **Answer** `202 { accepted: 1 }` (a ping or a replay: `200`).

At the end of every run of a push source, the core checks the inbox for hints newer than the committed `inboxMark`, and
marks the schedule due again if there are any. So a delivery that lands during a run is never stranded until the next
cron time.

On Workers, the import runs at the next Cron Trigger, as every schedule does there. The docs say so.

### 9.4 The inbox

Rows are **append-only**, so a drain can never delete a hint that arrived after the fetch that read it.

- **EmDash rows.** A core storage collection, `pushHints`, indexed by `sourceId` and `["sourceId", "seq"]`. Each row is
  keyed `<sourceId>:<seq>` and holds `{ sourceId, recordId, seq, receivedAt }`. There are no payloads.
- **Pending markers.** Core KV `push:pending:<sourceId>:<hex SHA-256 of the record ID>` holds the `seq` of that ID's
  latest row. A marker whose `seq` is at or below the meta record's `readMark` is stale and counts as absent.
- **The meta record per source** (core KV `push:meta:<sourceId>`, updated by compare-and-set):
  `{ count, seq, readMark, inflight, overflow, overflowSeq, lastDeliveryAt, recent }`. `recent` is the ring of
  step 6, and `inflight` lists the `seq` values reserved but not yet written, each with its time. A delivery does its
  checks with single-key reads and writes, and no list or query:
  1. read the meta record and the record ID's marker;
  2. if the marker's `seq` is above `readMark`, the hint is pending: compare-and-set only `recent` and
     `lastDeliveryAt`, and store nothing;
  3. otherwise, if `count` is 10,000 or the rate is exceeded, set `overflow` (and `overflowSeq`) instead of storing;
  4. otherwise **reserve**: compare-and-set `seq + 1`, `count + 1`, and add `{ seq, at }` to `inflight`;
  5. write the row and the marker. If more than 30 s have passed since the reservation, skip them and set `overflow`
     in the next step instead, so a late row can't land under a read;
  6. **settle**: compare-and-set to remove the `seq` from `inflight`, and only then add the delivery ID to `recent`.
     A delivery that crashes before settling leaves its ID out of `recent`, so the sender's retry is processed.

  A fetch starts with `beginRead`, which sets `readMark` by compare-and-set on the same meta record, so a delivery and
  a fetch start are serialised. It drops `inflight` entries older than 60 s as crashes, then sets `readMark` to
  `min(inflight) - 1` if any remain, else to `seq`. A row still being written therefore stays above the mark, and the
  next fetch reads it. A delivery after the fetch started sees its marker as stale and appends a new row.
- **WordPress Pro.**
  - `{prefix}flux_importer_push` has an auto-increment `seq` as the primary key, with indexes on `(source_id, seq)` and
    `(source_id, key_hash, seq)`.
  - `{prefix}flux_importer_push_meta` has one row per source: `count`, `seq`, `read_mark`, `overflow`,
    `overflow_seq`, `last_delivery_at`, `recent`, and the push settings (`push_id`, the sealed secret and previous
    secret, `rotated_at`).
  - A delivery and a fetch start each take a row lock on the source's meta row (`SELECT … FOR UPDATE` in a
    transaction), so the pending check, the insert and the `read_mark` update are serialised. The insert happens
    inside that lock, so WordPress needs no `inflight` list.
  - **Revoke the old secret now** clears `previous_secret` at once.
- **Reading, in pages.** The fetch gets `push: { count, overflow, seq, pages() }`, where `seq` is the `readMark` that
  `beginRead` set, and `pages()` yields record IDs 100 rows at a time in `seq` order, up to it (EmDash storage cursors;
  SQL `LIMIT` on WordPress).
  - It reads up to the `readMark` it set at the start, and records that as `state.inboxMark`.
  - The same ID in several rows is read once (a set of the IDs seen, at most 10,000).
  - With 1 to 250 rows, no overflow and no full refresh due, the fetch is **hint-only**: it skips the listing,
    re-reads the hinted IDs, and reuses everything else. A run with no hints lists and reuses as usual, so a webhook
    the sender disabled can't leave the mirror stale.
- **Draining** happens at the start of the next fetch, never inside the one that read the hints.
  - The core deletes, in pages, the rows with `seq` up to the committed `previous.state.inboxMark`. Rows never change,
    so a hint delivered later has a higher `seq` and survives.
  - It then **recomputes** `count` from storage (an indexed count of the source's rows), so no crash, duplicate or
    sweep can make it drift.
  - It clears `overflow` when the committed fetch was a full refresh started after `overflowSeq`.
  - A fetch the core refused, or one that failed, committed nothing, so nothing is drained.
- **Bounds.**
  - At most 10,000 rows per source, about 1 MB, since there are no payloads. Reading a full inbox holds at most 10,000
    IDs in memory, well inside a Worker's 128 MB; Task 23 measures it on `test:cf`.
  - The retention sweep deletes rows older than 7 days and stale markers. If it deletes rows that no committed fetch
    read (a `seq` above the committed `state.inboxMark`, not above `readMark`, which a failed fetch also advances), it
    sets `overflow`, so the next fetch is a full refresh. It then recomputes `count`.

### 9.5 The mirror

Hints join list and reuse (section 8). Hinted IDs are re-read, and an ID the API no longer returns leaves the output.
Records gone from the mirror follow `rules.missing`, which defaults to leaving them alone (programme call 8).

## 10. Free-core additions (both platforms)

Each addition is dormant until Flux Importer Pro uses it. Without Pro, a site behaves as before, except that it names
the two OAuth kinds and refuses to use them with `PRO_REQUIRED`.

### 10.1 OAuth: storage, routes and the protocol hook

- **EmDash.**
  - `FluxImporterExtensions` gains `oauth?: OAuthProtocol`, pure functions with no storage:
    - `profiles`;
    - `fixedScope(profile)`: the one scope Wave 5 uses for `google` and `shopify`, which `oauthIdentity` also uses;
    - `authorizeUrl(input)`;
    - `verifyCallback?(input: { rawQuery, clientSecret })` (Shopify);
    - `exchange(input)`, `refresh(input)` and `clientCredentials(input)`, each answering a `TokenAnswer`;
    - `revoke?(input)` (Google);
    - `require(context)`, the licence gate.
  - The core owns `setOAuthTokens`, the token source, the lock and the state records. It adds the routes `oauth/start`,
    `oauth/complete` and `oauth/disconnect` (private, `import:execute`), and `oauth/callback` (public, `GET`,
    `request: { body: "none" }`, `response: "raw"`).
- **WordPress.**
  - The free plugin gains:
    - `Security/OAuthProtocol` (the interface Pro implements);
    - `Security/OAuthTokenStore` (per-credential options, `OptionLock`, direct-SQL reads);
    - `Security/OAuthTokenSource`;
    - the start and completion routes;
    - the `admin-post.php` callback;
    - `CredentialStore` support for the two kinds.
  - Pro registers its `OAuthProtocol` implementation.

### 10.2 The `credential` form field and token sources

- **The field.** `ProviderFormField.type` gains `"credential"`, with `kinds: string[]` and `profile?: string`. The source
  dialog shows a select of existing credentials of those kinds and that profile, with "Add a credential" beside it. The
  config stores the name in `credentials` like any secret.
- **Token sources.**
  - EmDash: `ProviderFetchInput.tokens: Record<string, TokenSource>`, one per `credential` field whose credential is an
    OAuth kind. `ProviderContext.tokenSource(name)` serves picker routes. `ProviderContext` gains nothing else.
  - The URL source's fetcher sends `Authorization: Bearer <token>` on every page, and after a `401` calls
    `invalidate()` once.
  - WordPress: `FetchStepInput::tokens()`, and `UrlProvider` does the same as EmDash's fetcher.

### 10.3 A `file` form field

- **The field.** `ProviderFormField.type` gains `"file"`, with `accept` (1 to 10 extensions) and the site's upload
  limit. The dialog uploads through the core's staged-upload path. The config stores
  `{ uploadId, name, bytes, sha256 }`.
- **Retention.** A staged file a source names is kept while the source names it, and is deleted when it is replaced or
  the source is deleted.
- **Fetch input.**
  - EmDash: `ProviderFetchInput.readFile(field)`, which can be called more than once.
  - WordPress: `FetchStepInput::file($field)`, a path in the plugin's protected uploads folder.

WXR is its only user in Wave 5.

### 10.4 Push: the route, the inbox and source hooks

- **EmDash.**
  - The route `push`: `public: true`, `methods: ["POST"]`,
    `request: { body: "bytes", maxBytes: 8_388_608, headers: PUSH_HEADERS }`, `response: "raw"`. It is **registered
    in the 5A core release** with this final declaration and a handler that answers `401 {"error":"unauthorized"}`,
    so sites are asked for consent once (F2). Train 5D's core release gives it its handler, which answers an unknown
    target and a bad signature with that same body.
  - `PUSH_HEADERS` is fixed: `content-type`, `content-length`, `x-shopify-hmac-sha256`, `x-shopify-topic`,
    `x-shopify-shop-domain`, `x-shopify-webhook-id`, `x-shopify-event-id`, `x-shopify-triggered-at`,
    `x-shopify-api-version`, `x-wc-webhook-signature`, `x-wc-webhook-topic`, `x-wc-webhook-resource`,
    `x-wc-webhook-event`, `x-wc-webhook-id`, `x-wc-webhook-delivery-id`, `x-wc-webhook-source`.
  - `FluxImporterExtensions` gains:
    - `pushReceivers?: Record<kind, PushReceiver>`, where `PushReceiver` is `{ toggleField; maxBytes;
      secretOf(config); deliveryId(headers); verify({ body, headers, secrets }); hints({ body, headers, config }) }`,
      pure functions again.
      `secretOf` names where the secret lives (a credential's `clientSecret`, a secret field, or the generated
      secret), and the core resolves it;
    - `licenceCached(context): Promise<"active" | "inactive">`, which reads the gate's cached state from KV and never
      calls the licence service;
    - `onSourceSaved?(input: { source, previous, pushUrl | null, tokens, context })` and `onSourceDeleted?(input)`
      (Shopify subscriptions). A hook's error saves the source anyway and shows as a warning on it.
  - The core generates or clears `pushId` itself when the receiver's `toggleField` changes, so the extension never
    sets one.
  - The core owns `pushId`, the generated secret, the `pushHints` collection, the meta record, the rate counters,
    draining, `markDueSoon` and the end-of-run re-mark. `ProviderFetchInput` gains `push?`.
- **WordPress.**
  - The free plugin gains:
    - `Scheduler::markDueSoon(int $sourceId): int`;
    - the end-of-run re-mark hook (`flux_importer_run_finished`);
    - the actions `flux_importer_source_saved` and `flux_importer_source_deleted`.
  - Pro owns the route, the tables (rows, and a meta row per source that also keeps `pushId` and the secrets), the
    receivers and the admin push section. The WordPress add-on model lets Pro register its own public REST route.
    `Licence/Gate.php` gains `cachedState()`, read from its cached option with no request.

## 11. Tests: emulators and recorded exchanges

Automated tests never use a live account (programme call 4). Recorded exchanges use the Wave 1 and Wave 3 layout.
Wave 5 adds three fields:

- `tokens`: scripted token-source answers;
- `push`: inbox rows and meta for a fetch;
- `fileField`: a file served by `readFile` / `file()`.

| Emulator or fixture | For | Notes |
| --- | --- | --- |
| `packages/connectors/test/servers/oauth/server.mjs` | OAuth on both platforms | `node:http`, no dependencies, ephemeral port. Code with PKCE (checks S256), client credentials, refresh with rotation and reuse detection, a "slow refresh" mode that answers after 25 s, inside the 30 s token-request cap (for the lock test), `invalid_grant`, Google-style revocation, and Shopify mode (the `shop` path, the callback `hmac`, no `token_type`). |
| WordPress and MariaDB in the Pro compose project `flux-connectors-api-test` | `wordpress` REST | Official images pinned by digest, at least 14 days old. Seeded by WP-CLI with `WP_ENVIRONMENT_TYPE=local`, so application passwords work over `http://127.0.0.1:9401`. |
| wp-env with WooCommerce | `woocommerce`, WooCommerce push | WooCommerce pinned by version and checksum, at least 14 days old, test-only. Seeded products, variations, a Read key, and a webhook pointing at the test site. |
| Recorded Shopify exchanges | `shopify`, Shopify push | Written from the reference for the pinned version. Checked against the owner's dev store at article capture. |
| `docs/shared/fixtures/oauth/` | OAuth | `pkce.json` (RFC 7636 Appendix B first), `authorize-urls.json`, `shopify-callback-hmac.json`, token exchanges, callback cases. |
| `docs/shared/fixtures/connectors/{wordpress,wxr,mirror,shopify,woocommerce}/` | the connectors | as listed in the plan's contract tasks |
| `docs/shared/fixtures/push/` | push | `signatures.json`, receive cases, hint cases, inbox and drain cases |

Ports used: `127.0.0.1:9400` (MinIO), `127.0.0.1:9401` (WordPress), ephemeral ports, and wp-env's defaults. None of
4392, 4396, 4397 or 8890-8898 is used.

**Supply chain.** No new runtime dependency on any platform: WebCrypto (`crypto.subtle`, `crypto.getRandomValues`) and
PHP's `hash_hmac`, `random_bytes` and `hash_equals`. Test-only additions are pinned and at least 14 days old. No new
exemption is added to `minimumReleaseAgeExclude`; the existing entries (`emdash`, `@emdash-cms/*`, `@cloudflare/kumo`,
`@fluximporter/emdash`) stay as they are.

## 12. Per-platform notes

### 12.1 EmDash on Node and on Workers

- **Where it runs.** HTTPS API integrations run directly on every EmDash setup, sandboxed and Cloudflare Workers
  included (programme constraint).
- **Crypto.** WebCrypto only, with no `node:` import in `@fluximporter/connectors/api`.
- **Workers limits** (F9):
  - 128 MB of memory;
  - 50 subrequests on Free and 10,000 on Paid;
  - CPU time configurable on Paid.

  How Wave 5 stays inside them:
  - The callback and completion make one outbound request; a refresh makes one more. The push route makes none.
  - Inbox reads are paged and payload-free.
  - The WXR reader streams.
  - First fetches of large stores, and WXR hashing at the size limit, need Workers Paid, and the docs say so (section
    15, question 10). Task 10 records the WXR CPU time on `test:cf`, and Task 23 records a full inbox's memory.
- **Outbound hosts:**

  | Host | Used by | Why |
  | --- | --- | --- |
  | `oauth2.googleapis.com`, `sheets.googleapis.com` | Google OAuth, Sheets | token exchange, refresh and revocation; the sheet |
  | `<shop>.myshopify.com` | Shopify | GraphQL Admin, token endpoints, subscriptions; by the `shop` rule only |
  | The token URL the user enters | generic OAuth | checked by the core's URL guard when saved and at use |
  | The WordPress site or WooCommerce store the user enters | `wordpress`, `woocommerce` | checked by the core's URL guard |

- **The redirect URL** needs `siteUrl` (or `EMDASH_SITE_URL`) set to the public `https` address.
- **Consent.** The 5A core release adds the two public routes in one update (F2).

### 12.2 WordPress

| EmDash | WordPress free | WordPress Pro |
| --- | --- | --- |
| Credential kinds, token store, token source, lock, state records, routes (4, 10.1) | `Security/CredentialStore.php`, `Security/OAuthTokenStore.php`, `Security/OAuthTokenSource.php`, `Security/OAuthProtocol.php`, `Security/OAuthStart.php`, `Security/OAuthCallback.php` (`admin-post.php`), `Security/OAuthComplete.php`, `Sources/Url/UrlProvider.php`, `Credentials.jsx` | `src/OAuth/` (`Protocol` implementing `OAuthProtocol`, `Pkce`, `AuthorizeUrls`, `TokenRequests`, `ShopifyCallback`, `Profiles`) |
| `credential` field, `tokens` input (10.2) | `ProviderForm.php`, `ProviderFields.jsx`, `FetchStepInput::tokens()` | |
| `file` field (10.3) | `ProviderForm.php`, `ProviderFields.jsx`, the sources endpoint, retention | |
| Push (10.4) | `Scheduler::markDueSoon()`, the run-finished re-mark, the source actions | `src/Push/` (`PushRoute`, `Inbox`, `RateLimit`, `Receivers/Shopify`, `Receivers/WooCommerce`, `PushSettings` for the admin section), tables created on activation and upgrade |
| `wordpress` | | `src/Connectors/WordPress/` |
| `shopify` | | `src/Connectors/Shopify/` (with `ShopifySubscriptions`) |
| `woocommerce` | | `src/Connectors/WooCommerce/` |
| List and reuse | | `src/Connectors/Api/Mirror.php` |

- **Steps.** Each connector keeps its place in the cursor (Wave 1 §7). A refresh waiter yields with `retryAt`.
- **Version gates.** WordPress Pro adds each train's parts only when the free plugin has what they need: `OAuthProtocol`
  for 5A, the `file` field for 5B, and `markDueSoon` for 5D. Otherwise it shows `oldFreePluginNotice()`.
- **WordPress.org review.** The free plugin's 1.0.1 fixes are held for the pending review. How each train's free
  changes reach users is section 15, question 4.

## 13. Non-goals

- Customers, orders, discounts and other personal or transactional data from Shopify or WooCommerce.
- Writing into WooCommerce's product data (a WooCommerce target), or writing anything to Shopify.
- Shopify bulk operations, Markets prices and translations (D7).
- WooCommerce's key-generation flow (D8).
- OAuth for Notion and Airtable; a Flux-registered app or broker; grants other than client credentials and
  authorisation code.
- Push for Shopify articles and pages, and for WordPress sources (the free trigger covers them).
- A hosted push endpoint or relay (section 15, question 2).
- WordPress comments over REST, menus and users as records.
- Per-record publish status.
- Children in presets (D11).

## 14. Facts this design relies on

| # | Fact | Status |
| --- | --- | --- |
| F1 | EmDash public routes skip authentication and have no `routeCtx.user`. `bytes` bodies give exact bytes. Only declared headers reach the handler. `maxBytes` goes up to 8 MiB. A public raw `Location` must be on the site's origin. A foreign `Origin` gets `403`. Private routes need `X-EmDash-Request` even for `GET`. | EmDash API routes page, 2026-12-23. |
| F2 | Adding a public route asks each site for consent again on update. | Same page. Both new routes ship in the 5A core release. |
| F3 | Shopify: no new admin-made custom apps from 2026-01-01; client-credentials tokens last 24 hours, same organisation only, with no `token_type` in the answer; expiring offline tokens last 1 hour with 90-day rotating refresh tokens, required for apps created from 2026-12-01; `expiring=1`. | Shopify docs and changelog, 2026-12-23. |
| F4 | Shopify webhooks: `X-Shopify-Hmac-Sha256`; a 5-second answer; 8 retries over about 4 hours, then API-created subscriptions are removed; `includeFields` limits the body. OAuth redirect `hmac` over the sorted query. | Shopify docs; fixtures in Tasks 1 and 20. |
| F5 | Google: `spreadsheets.readonly` is sensitive; `drive.metadata.readonly` is restricted (yearly assessment for published External apps); refresh tokens of External apps in Testing expire after 7 days; `access_type=offline` with `prompt=consent` returns a refresh token. | Google Identity docs (review sources). Task 1 re-reads them. |
| F6 | WooCommerce: REST v3 Basic auth with consumer keys over HTTPS, the query-string fallback, `_fields`, `include`, `modified_after`; webhooks signed with `X-WC-Webhook-Signature`; no retries, disabled after 5 consecutive failures; `product.updated` fires for variation saves with `parent_id`. | WooCommerce docs; the `parent_id` behaviour is recorded in wp-env by Task 16. |
| F7 | A Shopify inventory change doesn't move the product's `updatedAt`. | **Unverified.** The design doesn't depend on it (`inventory` forces full fetches). |
| F8 | A WooCommerce variation edit moves its parent's `date_modified`. | **Unverified.** The 24-hour full refresh bounds it; push hints map variations to parents anyway. |
| F9 | Workers: 128 MB of memory; 50 and 10,000 subrequests; CPU configurable on Paid. | Cloudflare limits page. |
| F10 | `crypto.subtle` and `crypto.getRandomValues` work in Node and workerd. | W3 F5; run in `pnpm test:cf` (Task 4). |
| F11 | WordPress application passwords (5.6+, https or a `local` environment), `modified_after` (5.7+), `_fields`, `include`, `X-WP-Total`/`X-WP-TotalPages`, the discovery link. | REST handbook; the container tests (Task 9). |
| F12 | The current Shopify stable API version in December 2026. | **To confirm** in Task 14. |
| F13 | Google and Shopify accept a registered redirect URL with a query string (WordPress's `admin-post.php?action=…`). | **To confirm** in Task 1. If either refuses, WordPress registers a rewrite path, `<site>/flux-importer-oauth/`, that hands over to the same handler with the same cookie and user checks. Task 1 records the outcome. |
| F14 | EmDash plugin storage supports range filters and cursors on indexed fields. | `plugin/definition.ts` comments and `emdash` `storage-query.ts`; Task 21 checks the docs. |

## 15. Open questions for the owner

Most important first. Each has a recommended default, which the plan follows unless the owner says otherwise.

1. **Who registers the Shopify app?** *Default:* each merchant or agency creates their own Dev Dashboard app (client
   credentials in their own organisation, custom distribution otherwise). Flux registers no public App Store app in
   Wave 5.
2. **A hosted endpoint for push or OAuth?** *Default:* no. Everything goes to the customer's own site, and push needs a
   public https site.
3. **Google sign-in for Sheets, and its scopes.** *Default:* include it this wave, with only the sensitive Sheets scope.
   Users paste the sheet URL, so there is no picker and no Drive `modifiedTime` skip. The restricted Drive scope is left
   out.
4. **The free WordPress plugin's releases while WordPress.org's review is pending.** *Default:* ship each train's free
   changes as GitHub releases, as now, and send WordPress.org the next version only once the review ends. The free
   `file` upload endpoint (admin-only, nonce-checked, protected folder) is acceptable in a later submission.
5. **The release split and order.** *Default:* four trains: 5A OAuth, 5B WordPress sync, 5C Shopify and WooCommerce,
   5D push. 5A and 5B run in parallel and may ship together.
6. **A WooCommerce target on WordPress.** *Default:* not in Wave 5. It becomes a vote item, and the WordPress articles
   take the "catalogue into a content site" angle.
7. **Shopify custom distribution's one store per app.** *Default:* document it as the limit: an agency makes one app
   per client store. A public app stays question 1's later decision.
8. **Accounts for article capture.** *Default ask:*
   - a Shopify Dev Dashboard organisation and a dev store made from it;
   - an https WooCommerce store with a Read key;
   - a Google Cloud OAuth client;
   - a public WordPress site with an application password and its WXR export;
   - Spotify's Web API for the client-credentials example.
9. **Shopify data scope.** *Default:* products with variants, collections, blog articles and pages; no customers or
   orders.
10. **Workers plan wording.** *Default:* each docs page says when Workers Paid is needed (large first fetches, WXR
    near the size limit), and the pricing FAQ gets one line. OAuth and push work on Workers Free.
11. **Privacy wording.** *Default:* add one line to the privacy page saying that imported data (WXR comment author
    names included), OAuth tokens and push hints stay on the customer's own site, and that Flux processes none of it
    beyond licence checks.
12. **Support for app and key setup.** *Default:* docs, plus the usual email support for customers' questions. Never a
    paid setup service.
13. **A generic push source for any system.** *Default:* later (section 18), after Wave 5.
14. **The Shopify API version cadence.** *Default:* move the pin in a Flux Importer Pro release at least every six
    months.
15. **Deviations D1-D11** (section 16). *Default:* accept them.

## 16. Deviations

- **D1. The free core owns the public routes**, against "no public route" for extensions. *Recommendation:* the core
  owns both public routes, the OAuth callback and push, and their checks, in open code. Extensions supply pure
  functions.
- **D2. Push doesn't import deliveries as they come.** Deliveries are hints merged by the next fetch. *Recommendation:*
  accept.
- **D3. On EmDash the callback is public**, because a provider's redirect can't land on a private route (F1). The
  binding to the admin's session moves to the private `oauth/complete`, which checks the record's `userId`.
  *Recommendation:* accept. It meets RFC 9700's browser-binding aim with EmDash's route rules.
- **D4. Shopify and WooCommerce are dedicated connectors**, each with a shared preset. *Recommendation:* accept.
- **D5. WooCommerce variations and WordPress term renames aren't exact between full refreshes.** *Recommendation:* the
  24-hour full refresh and `force`; push hints map variations to their parents.
- **D6. Tokens live in the encrypted credential store, not Task 40's KV cache.** On WordPress they live in per-credential
  sealed options (section 4.4). *Recommendation:* accept.
- **D7. No Shopify bulk operations.** *Recommendation:* document the first-fetch capacity.
- **D8. No WooCommerce key-generation flow.** *Recommendation:* paste a Read key.
- **D9. More free-core change than "only where the contract needs it."** It includes token storage and the refresh
  order, which move into the cores (C1 of the review). *Recommendation:* accept. All of it is dormant without Pro.
- **D10. Wave 5 is designed in one document, not split at its design** (programme call 5). The split happens at release
  instead, as four trains. *Recommendation:* accept, because the shared pieces (OAuth, list and reuse, push) are
  designed once.
- **D11. Presets carry no children.** The preset format has no roles for a child collection or a parent field, so the
  docs give the children map as a manual step. *Recommendation:* accept for Wave 5, and extend the preset format
  later, with Wave 6's `sources` key.

## 17. Articles

Ten guides, two per integration, each published when its train's release is live, under `src/content/docs/guides/`.
They follow the programme design and the guides design, and none offers a paid service.

| Slug (the keyword check may change it) | Train | Angle | Free first |
| --- | --- | --- | --- |
| `import-from-oauth-apis-into-emdash` | 5A | Sign in to an API once and schedule imports: Google Sheets with a Google account, and a client-credentials API | The free URL source sends API keys and bearer tokens you paste |
| `import-from-oauth-apis-into-wordpress` | 5A | The same | As above |
| `import-wordpress-into-emdash-wxr-rest` | 5B | Every post type, from a live site or an export file | The free guide syncs posts over REST with a hand-built mapping |
| `sync-wordpress-sites-wxr-rest` | 5B | Content from one WordPress site into another | The free URL source reads the REST API |
| `import-shopify-products-into-emdash` | 5C | A Shopify catalogue on an Astro site, variants included | GraphQL reads Shopify's public mock storefront |
| `import-shopify-products-into-wordpress` | 5C | Shopify products and blog into WordPress | As above |
| `import-woocommerce-products-into-emdash` | 5C | Moving a WooCommerce catalogue to EmDash | The free URL source reads the REST API with a key |
| `import-woocommerce-products-into-wordpress` | 5C | A WooCommerce catalogue into another WordPress site | As above |
| `webhook-push-import-emdash` | 5D | Imports that start when the shop changes | The free trigger starts a schedule from any webhook |
| `webhook-push-import-wordpress` | 5D | The same | As above |

The free sync guide gains one sentence linking the 5B EmDash article.

## 18. Later (designed when built)

Moved out of Wave 5 on the coordinator's ruling of 2026-12-23, so Wave 5 is smaller and easier to secure:

- **The generic `push` source** (signed JSON records from any system). When it's built, it needs the review's C4 fixes:
  - **Durable storage of its own.** It has no upstream to re-read, so either the core passes `readPrevious` for this
    kind even with `force` and retention pins that file, or the source keeps its records in its own storage.
  - **Draining** only up to the `inboxMark` of the committed state, at the start of the next fetch (as section 9.4 does
    for hints).
  - **Payloads** stored as staged uploads, or under much lower caps on EmDash.
  - Stripe-style signatures with a timestamp window, and a replay store with a sweep, since KV has no TTL.
  - The tests "force keeps the generic mirror" and "a refused result drains nothing".
- **RFC 7009 revocation** for the `generic` profile (Google's is in Wave 5), and `generic` `params` and `issuer` (with
  the `iss` check).
- **The ACF passthrough** in WordPress REST.
- **WXR from a URL** (it needs a way to read back a file staged in the same fetch, or two downloads).
- **Children in presets**, with the preset format's `sources` key (D11).

## 19. Owner actions

- **The questions** of section 15.
- **Accounts for article capture** (question 8).
- **Releases.** The go for each publish of each train. The licence service doesn't change.
- **Search Console.** Request indexing of each article after it publishes.

## 20. References

- Programme design and the Wave 1 and 3 appendices; `docs/shared/connectors.md`, `docs/shared/template-format.md`,
  `docs/shared/presets/README.md`.
- The review: `.superpowers/sdd/integrations/wave-5/plan-review.md`. Folded tasks:
  `.superpowers/sdd/integrations/wave-4/emdash-pro-track-plan.md` (39, 40) and `wordpress-track-plan.md` (33).
- EmDash API routes: <https://docs.emdashcms.com/plugins/creating-plugins/api-routes/>.
- OAuth:
  - RFC 6749 <https://www.rfc-editor.org/rfc/rfc6749>;
  - RFC 7636 <https://www.rfc-editor.org/rfc/rfc7636>;
  - RFC 7009 <https://www.rfc-editor.org/rfc/rfc7009>;
  - RFC 9207 <https://www.rfc-editor.org/rfc/rfc9207>;
  - RFC 9700 <https://www.rfc-editor.org/rfc/rfc9700>.
- Google:
  - <https://developers.google.com/identity/protocols/oauth2/web-server>;
  - restricted scopes <https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification>;
  - Drive scopes <https://developers.google.com/workspace/drive/api/guides/api-specific-auth>.
- Shopify:
  - client credentials <https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant>;
  - offline tokens <https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/offline-access-tokens>;
  - legacy custom apps <https://shopify.dev/changelog/posts/legacy-custom-apps-can-t-be-created-after-january-1-2026>;
  - rate limits <https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits>;
  - webhooks <https://shopify.dev/docs/apps/build/webhooks>, troubleshooting <https://shopify.dev/docs/apps/build/webhooks/troubleshoot>;
  - versioning <https://shopify.dev/docs/api/usage/versioning>.
- WooCommerce:
  - REST API <https://woocommerce.github.io/woocommerce-rest-api-docs/>;
  - webhooks <https://developer.woocommerce.com/docs/apis/rest-api/v3/webhooks/>.
- WordPress REST handbook <https://developer.wordpress.org/rest-api/>.
- Cloudflare Workers limits <https://developers.cloudflare.com/workers/platform/limits/>.
