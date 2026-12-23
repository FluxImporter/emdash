# Pro integrations, Wave 5: design appendix

Date: 2026-12-23. Appendix to `docs/superpowers/specs/2026-12-22-pro-integrations-design.md` (the programme design,
emdash PR #165), whose "Calls made for the builder" bind this document. Wave 5 covers five Flux Importer Pro
integrations, each on EmDash and WordPress:

- **OAuth for APIs**: the client-credentials grant (the already-planned EmDash Pro Task 40 and WordPress Task 33, folded
  in here) and the authorisation-code grant with PKCE and refresh tokens;
- **Shopify**;
- **WooCommerce**;
- **WordPress REST and WXR sync**;
- **webhook push ingestion**.

Its shared pieces, as the programme design names them, are OAuth client credentials and authorisation code, and push
ingestion.

Plan: `docs/superpowers/plans/2026-12-23-pro-integrations-wave-5.md`.

Programme call 5 says Wave 5 "is split at its design": OAuth first, then Shopify, WooCommerce, WordPress sync and
webhook push as separate projects. This appendix designs all five once, so the shared pieces are designed together, and
the plan ships them as four **release trains** (section 1.1). Where this document disagrees with the programme design or
an earlier plan, section 16, "Deviations", says so with a recommendation. Nothing is changed silently.

## 1. Summary of the decisions

| Topic | Decision | Section |
| --- | --- | --- |
| OAuth credential kinds | Two credential kinds join the shared contract: `oauth2-client` (RFC 6749 §4.4) and `oauth2-code` (RFC 6749 §4.1 with PKCE S256, RFC 7636, and refresh, §6). Each has a `profile`: `generic`, `google` or `shopify`, which fixes URLs and quirks. The free cores know both kinds, keep them in templates and exports, and refuse to use them with `PRO_REQUIRED`. Only the Pro packages implement them. | 4 |
| Where OAuth works | The free URL source (a Bearer header, Task 40's scope), the GraphQL connector (`auth: "oauth"`), Google Sheets (`auth: "oauth"`, with a spreadsheet picker), and Shopify. Airtable and Notion keep their tokens. | 4.1 |
| Redirect, state, PKCE | A redirect URL per site, fixed by the platform: `<site>/_emdash/api/plugins/fluximporter/oauth/callback` on EmDash, the Pro REST route `flux-importer-pro/v1/oauth/callback` on WordPress. A 256-bit `state` names a one-time record (10 minutes) holding the PKCE verifier, the credential, the user and the redirect URL. PKCE S256 is always sent, the client secret too when there is one. | 4.3 |
| Token storage | Access and refresh tokens live only in each platform's encrypted credential store: the `credentials` secret setting (AES-GCM with `EMDASH_ENCRYPTION_KEY`) on EmDash, `SecretBox` on WordPress. Nothing secret goes to KV, transients, logs, errors, exports or any route's answer. This replaces Task 40's KV token cache. | 4.4, 16 (D6) |
| Refresh | A token is refreshed when it expires within 60 s, or after one `401`. One refresh at a time per credential (a KV compare-and-set lock on EmDash, the free plugin's `OptionLock` on WordPress), because Shopify and others rotate refresh tokens. `invalid_grant` marks the credential "Reconnect needed". | 4.5 |
| Shopify | A dedicated connector, `shopify`, on the GraphQL Admin API at a pinned version. Products (variants as child records), collections, blog articles and pages. Three auth paths: a legacy custom app's Admin API token (existing apps only), the client-credentials grant (an app in the store's own Shopify organisation) and the authorisation-code grant with expiring offline tokens (any other store). No customers or orders. | 6 |
| WooCommerce | A dedicated connector, `woocommerce`, on the WooCommerce REST API v3 with a read-only consumer key and secret. Products (variations as child records) and product categories. | 7 |
| Dedicated connectors, not presets | Shopify and WooCommerce need variant child records, cost-based throttling, per-product follow-up requests, change hints for push, media identity and Shopify's own OAuth checks. A preset over the generic sources can't do any of those. Each connector ships presets for the mapping on each platform. | 3 |
| WordPress sync | One connector, `wordpress`, with two modes. `rest` reads any post type from a WordPress site's REST API, with an application password as a real auth field, taxonomies by name, the featured image as an attachment and incremental runs. `wxr` reads a WordPress export file, uploaded or from a URL, with post meta, terms, the featured image and comments. It goes past the free sync guide; it doesn't repeat it. | 5 |
| Incremental runs | One pattern, **list and reuse**, for WordPress, Shopify and WooCommerce. Each fetch lists every ID with its modified time (cheap), fetches in full only what changed, and copies the rest from the previous output (`readPrevious`, Wave 3). A full refresh runs every 24 hours and on `force`. The output is always the whole feed, so missing entries keep working. | 8 |
| Webhook push | A delivery is a **change hint**, merged into a mirrored whole feed by the next fetch. It is never imported as a partial feed. Shopify and WooCommerce deliveries name the changed IDs, and the connector fetches those IDs fresh. A generic `push` source takes signed JSON records as they are. Each accepted delivery marks the source's schedules due, as the free push trigger does. | 9 |
| Webhook security | HMAC-SHA256 over the raw body, compared in constant time: Shopify's and WooCommerce's own headers, and for the generic source a Stripe-style `t=…,v1=…` over `<t>.<body>` with a 300 s window and a 10-minute replay store. Bodies are at most 1 MiB. Requests are rate-limited per source, and the inbox is bounded per source; an overflow turns the next fetch into a full refresh rather than dropping changes. | 9.3, 9.4 |
| Public routes | The free cores own every public endpoint: OAuth callbacks and push receivers, next to the existing schedule trigger. They do the generic checks (size, method, rate limit, lookup) and hand the verified request to the Pro extension. Extensions still get no public route of their own. | 10, 16 (D1) |
| Free-core additions | Dormant extension points on both platforms: the two credential kinds and their refusal, token sources for providers, a `file` field for providers (WXR uploads, and Wave 6's export files), the OAuth routes and the push route. Free imports behave the same with or without Pro. | 10 |
| Release trains | 5A OAuth; 5B WordPress sync; 5C Shopify and WooCommerce; 5D webhook push. Each releases on both platforms when it passes the shared fixtures. 5B can ship with or before 5A. 5C needs 5A and Wave 4's child records. 5D needs 5C. | 1.1 |
| Tests | Recorded exchanges for every API. A local OAuth reference server, a pinned WordPress container and wp-env with a pinned WooCommerce plugin are emulators. Shopify has recorded exchanges only. No new runtime dependency on any platform. Live accounts are used only for article capture. | 11 |

### 1.1 Release trains

| Train | Integrations | Free-core release? | Depends on | Articles |
| --- | --- | --- | --- | --- |
| 5A | OAuth for APIs (client credentials, authorisation code, Google Sheets with a Google account, GraphQL with OAuth) | Yes (the credential kinds, token sources, the OAuth routes) | Waves 1 and 3 released | 2 |
| 5B | WordPress REST and WXR sync | Yes (the provider `file` field) | Wave 3 released (`readPrevious`, guarded HTTP) | 2 |
| 5C | Shopify, WooCommerce | No, unless a fix is needed | 5A; Wave 4 child records (EmDash Tasks 41-42, WordPress Task 34) released | 4 |
| 5D | Webhook push (generic, Shopify, WooCommerce) | Yes (the push route) | 5C | 2 |

A train that is ready in the same week as another can ship with it, as Waves 1 and 2 did, so there are fewer owner
gates. The version numbers are fixed at each train's release prep.

## 2. What Wave 5 takes from earlier waves

| Piece | Used for | Where |
| --- | --- | --- |
| API records: JSON Lines, every key on every record, typed values, attachment objects with media identity from `id` | Every Wave 5 connector's output | W1 §3, §4.1 B; `connectors.md` §3.3; `template-format.md` §12.2 |
| Choice fields, pickers, `readPickerInput` / `PickerInput::read`, static `options` with `allowOther` | Post type, Shopify resource, WooCommerce resource, spreadsheet pickers | W1 §4.2; W3 §3.5 |
| Presets (a Pro-shipped template applied to a source, emdash PR #176) | The mapping for each Wave 5 source on each platform | W1 §2; `docs/shared/presets/README.md` |
| Guarded HTTP for hosts the user types (`ProviderContext.fetch`, `createExtensionFetch`, `GuardedHttp`) | WordPress site URLs, WooCommerce store URLs, token and authorisation URLs, the generic URL source's token fetch | W3 §3.1; `connectors.md` §4.2 |
| `readPrevious` / `previousFile` | List and reuse; the push mirror | W3 §3.2 |
| A provider's own total time, up to 270 s (`totalMs`, `DeclaresLimits`) | WooCommerce variations, WordPress with many changed posts, Shopify first fetches | W3 §3.3 |
| `@fluximporter/connectors/api` (`apiClient`, `openClient`, `ApiDeadline`, `jsonlRecords`, `replay`), WordPress Pro `Connectors/Api/*` | Every connector | W1 Task 8; W3 Task 4; WP Pro `src/Connectors/Api/` |
| The GraphQL connector's client, cost-free paging and `THROTTLED` waits | Shopify | W3 §5.2; Pro `packages/connectors/src/api/graphql.ts` |
| The Google service-account path and `GOOGLE_HOSTS` | Google OAuth shares the hosts and the Sheets reading code | `connectors.md` §2.6 |
| Child records (`children`, `template-format.md` §13) | Shopify variants, WooCommerce variations, WXR comments | Wave 4 Task 39 (contract, merged 1093c07); Tasks 41-42 and WP Task 34 (engines) |
| The push trigger: `schedules/trigger` (EmDash Task 33), `TriggerEndpoint` (WordPress Task 29), the 60 s rule, the launch claim | Push marks schedules due through the same path | `packages/emdash/src/plugin/routes.ts` (`pushTrigger`); WP free `src/Schedules/TriggerEndpoint.php` |
| The licence gate (EmDash Pro `licence/gate.ts`, WordPress Pro `Licence/Gate.php`) | Every Wave 5 route, fetch, refresh and receiver | Wave 4 Tasks 19, 20 |

Wave 5 **folds in** EmDash Pro Task 40 and WordPress Task 33 (`.superpowers/sdd/integrations/wave-4/emdash-pro-track-plan.md`,
`wordpress-track-plan.md`), and the OAuth half of Task 39's contract (step 2), which Task 39's report left for Wave 5.
Their tests are kept and extended in the plan's Tasks 1-6. Their branch names and PR titles are replaced by the plan's.
Task 40's one design change is D6: tokens go in the encrypted credential store, not a KV cache.

## 3. Approaches

### 3.1 OAuth: where the flow lives

- **A. In the free core.** It would be simple to reach the credential store and routes. Rejected: the owner ruled on
  2026-12-01 that OAuth stays Pro (Task 39's amendment).
- **B. In Pro, with dormant core hooks.** Recommended. The core knows the credential kinds (so templates and exports stay
  portable and the free plugin can say `PRO_REQUIRED`), owns the public callback route and the encrypted store, and hands
  the protocol work to the Pro extension. This is Task 40's split, extended to the authorisation-code grant.
- **C. A hosted OAuth broker run by Flux** (one registered app per provider, one redirect URL, tokens relayed to sites).
  Rejected: it would hold customers' tokens on Flux infrastructure, it is a hosted service the site doesn't sell, and it
  is a single point of failure for every customer. Bring-your-own app works on every provider Wave 5 targets.

### 3.2 Shopify and WooCommerce: presets or connectors

- **A. Presets over the generic sources.** Shopify over the GraphQL connector with `auth: "oauth"`, WooCommerce over the
  URL source with paging and a header credential. Cheap, but it can't do:
  - variants as children: Shopify's nested `variants` connection needs per-product follow-up paging past 100 variants,
    and WooCommerce's variations are a separate request per variable product;
  - incremental runs: list and reuse needs connector code;
  - push: a change hint needs a fetch of named IDs;
  - Shopify's cost-based throttling, which reads `extensions.cost.throttleStatus`, not `THROTTLED` codes alone;
  - Shopify's OAuth checks: the `shop` domain rule and the callback `hmac`;
  - stable media identity per product image.
- **B. Dedicated connectors, each with presets for the mapping.** Recommended. The connectors reuse the shared pieces
  (the GraphQL client, the OAuth engine, list and reuse, the WordPress REST paging that WooCommerce shares), and the
  presets give one-click mappings on each platform. The free path stays as the articles' "free first" story: the free
  URL source can read a WooCommerce store's REST API with a key today.
- **C. One "commerce" connector with per-platform adapters.** Rejected: the two APIs share almost nothing (GraphQL against
  REST, cost points against none, GIDs against integers), so the adapter layer would be the whole connector twice.

### 3.3 WordPress sync

The free guide "Keep WordPress and EmDash in sync while you migrate" (site `src/content/docs/guides/sync-wordpress-and-emdash-during-migration.mdx`)
already syncs posts with the free URL source, Link-header paging, a hand-built `Basic` header and expressions over
`_embedded`. Its limits section is the Pro brief: the `wp:term` index guesswork, one post type at a time with a
hand-written URL, entity-escaped titles without a hand-built credential, a whole-feed fetch on every run, no post meta
without `show_in_rest`, nothing from an export file, and comments left out.

- **A. A preset over the URL source.** It would fix nothing above except the mapping.
- **B. A `wordpress` connector with `rest` and `wxr` modes.** Recommended. Pickers for the post type, an application
  password as two fields, terms by taxonomy name, list and reuse, WXR with post meta and comments. The free guide stays
  as it is, and gains a line pointing to the Pro guide.
- **C. Separate `wordpress-rest` and `wxr` kinds.** Rejected: the two share the record shape, the presets and the
  mapping, and one kind lets a template move between a live site and its export.

### 3.4 Webhook push

- **A. Push as a trigger only.** The free trigger already starts a schedule from a webhook. That's simple, but every
  delivery costs a full fetch, and it isn't "push ingestion".
- **B. Push payloads as a partial feed, imported per delivery.** Rejected. A partial feed can't run missing entries
  (`template-format.md` §10, `PARTIAL_FEED`). Deliveries arrive out of order and can be replayed, so an old payload
  could overwrite newer data. Shopify webhook bodies are REST-shaped, unlike its GraphQL records, so one template
  couldn't read both. And an import inside a webhook request would break Shopify's 5-second answer rule and the
  Workers limits.
- **C. Change hints merged into a mirrored whole feed.** Recommended. A delivery is verified, coalesced per record key
  into a bounded inbox, and answered at once. It marks the source's schedules due. The next fetch merges the inbox into
  the previous output. For Shopify and WooCommerce it fetches the named IDs fresh, so ordering and replays can't roll
  data back. For the generic source it keeps the newest version per key. The output is always a whole feed, so every
  rule (missing entries, rollback, record rules, children) works unchanged.

## 4. OAuth for APIs

### 4.1 Where OAuth applies

| Source | Field | Credential kinds |
| --- | --- | --- |
| The free URL source (core fetcher; Pro supplies the token) | the source's credential | `oauth2-client`, `oauth2-code` (`generic` or `google` profile) |
| `graphql` | `auth: "oauth"`, `credential` | `oauth2-client`, `oauth2-code` |
| `google-sheets` | `auth: "oauth"`, `credential` | `oauth2-code` with `profile: "google"` |
| `shopify` | `auth: "client-credentials"` or `"authorization-code"`, `credential` | `oauth2-client` / `oauth2-code` with `profile: "shopify"` |

Notion's public connections and Airtable's OAuth integrations are left out (section 13). Their internal tokens work
today, and their OAuth needs an app registered by whoever runs the redirect URL.

### 4.2 The credential kinds

Both kinds are stored in the credential store like `header` and `secret`. Their secret fields are write-only.

**`oauth2-client`** (client credentials):

| Field | Type | Rule |
| --- | --- | --- |
| `profile` | `"generic"` \| `"shopify"` | default `generic` |
| `tokenUrl` | string | `generic`: an `https` URL, checked by the guard of W3 §3.1 (`http` and private hosts in development only). `shopify`: absent; the URL is `https://<shop>/admin/oauth/access_token`. |
| `shop` | string | `shopify` only: `^[a-z0-9][a-z0-9-]*\.myshopify\.com$`, lower-cased. |
| `clientId` | string | 1 to 512 printable characters |
| `clientSecret` | secret | 1 to 4,096 characters |
| `scope` | string | optional, space-separated, up to 2,048 characters; never sent for `shopify` (Shopify ignores it) |
| `audience` | string | optional (Auth0-style APIs), up to 512 characters |
| `clientAuth` | `"basic"` \| `"post"` | default `basic` (`client_secret_basic`, RFC 6749 §2.3.1); `shopify` always `post` |

**`oauth2-code`** (authorisation code):

| Field | Type | Rule |
| --- | --- | --- |
| `profile` | `"generic"` \| `"google"` \| `"shopify"` | default `generic` |
| `authorizeUrl` | string | `generic` only: `https` (`http://localhost` and `127.0.0.1` in development). It is opened in the admin's browser, never fetched by the server. |
| `tokenUrl` | string | `generic` only, as for `oauth2-client` |
| `revokeUrl` | string | optional, `generic` only (RFC 7009) |
| `shop` | string | `shopify` only, as above |
| `clientId` | string | as above |
| `clientSecret` | secret | optional for `generic` (a public client with PKCE only); required for `google` and `shopify` |
| `scope` | string | `google`: fixed by the source that uses it (section 4.6); `shopify`: fixed to the connector's read scopes; `generic`: optional |
| `params` | object | `generic` only: extra authorisation parameters, at most 8, names `^[a-z_]{1,32}$`, values up to 256 characters. Never `response_type`, `client_id`, `redirect_uri`, `state`, `scope`, `code_challenge` or `code_challenge_method`. |
| `clientAuth` | `"basic"` \| `"post"` \| `"none"` | default `basic` with a secret, `none` without one |
| `tokens` | object, secret | written only by the callback and by refresh: `{ accessToken, refreshToken?, expiresAt?, refreshExpiresAt?, scope?, tokenType: "Bearer", connectedAt, connectedBy }` |
| `needsReconnect` | boolean | set when a refresh answers `invalid_grant`, cleared by a new connection |

**What the admin sees.** A listing never includes `clientSecret` or `tokens`. It shows the name, the kind, the profile,
and for `oauth2-code` whether it is connected, `connectedAt`, `expiresAt`, the granted `scope` and `needsReconnect`.
The Credentials dialog has "OAuth 2.0 (client credentials)" and "OAuth 2.0 (sign in)" kinds. The second has a
**Connect** button (and **Reconnect**, **Disconnect**) and shows the redirect URL to register, with a copy button.

**Editing.** Changing `profile`, `shop`, `tokenUrl`, `authorizeUrl`, `clientId` or `scope` drops the stored tokens: the
user connects again. Changing only `clientSecret` keeps them.

**The free cores.** Both free plugins parse, list, export and import the two kinds, so a template stays portable. A
fetch whose source names one fails with `PRO_REQUIRED`: "needs Flux Importer Pro" (status 402 on EmDash, as for the
other Pro-only paths; the same code on WordPress). The Credentials dialog offers the two kinds only when the extension
registers them.

### 4.3 The authorisation-code flow

The flow follows RFC 6749 §4.1, RFC 7636 (PKCE) and RFC 9700 (OAuth 2.0 Security Best Current Practice): exact redirect
URLs, PKCE S256 even for confidential clients, a one-time `state`, and no tokens in the browser.

1. **Start** (private route; EmDash `oauth/start`, WordPress `POST flux-importer-pro/v1/oauth/start` with the REST
   nonce and `manage_options`). Input: `{ credential: "<name>" }`. The licence gate is asked first.
   - It makes `state` (32 random bytes, base64url, 43 characters) and a PKCE `code_verifier` (32 random bytes,
     base64url, 43 characters), and `code_challenge = base64url(SHA-256(verifier))`.
   - It stores the **state record** `{ credential, verifier, redirectUri, userId, createdAt, profile, shop? }` for 600 s
     under the key `oauth:state:<hex SHA-256 of state>`: extension KV on EmDash, a transient on WordPress. At most 20
     open state records per site; past that the oldest is dropped.
   - It answers `{ authorizeUrl }`. The admin navigates the whole window there; no popup, so no `window.opener`.
2. **The authorisation URL**:
   - `generic`: `authorizeUrl` + `response_type=code&client_id&redirect_uri&state&code_challenge&code_challenge_method=S256`,
     plus `scope` and `params`.
   - `google`: `https://accounts.google.com/o/oauth2/v2/auth` with the above and
     `access_type=offline&prompt=consent&include_granted_scopes=true`, so a refresh token is always returned.
   - `shopify`: `https://<shop>/admin/oauth/authorize?client_id&scope&redirect_uri&state` with the PKCE parameters and
     `grant_options[]=` left empty, which asks for an offline token.

   `authorize-urls.json` pins each URL byte for byte.
3. **Callback** (the core's public route; section 10.1). It accepts `GET` only, with `code`, `state` and optionally
   `error`, `error_description`, `iss`, and for Shopify `shop`, `hmac`, `host` and `timestamp`.
   - It reads and **deletes** the state record before anything else, so a second use fails. A missing or expired
     record redirects with `oauth=expired`.
   - `error` from the provider redirects with `oauth=denied` or the provider's `error` code, quoted safely.
   - `iss`, when present (RFC 9207), must equal the issuer the profile expects (`https://accounts.google.com` for
     `google`; `generic` checks it only when the credential has an `issuer` value), else `oauth=mixup`.
   - `shopify`: `shop` must equal the record's `shop`, and `hmac` must verify: hex HMAC-SHA256, with the client secret,
     over the query string without `hmac`, its pairs sorted by name and joined with `&`. It is compared in constant
     time; a failure redirects with `oauth=bad_signature`.
   - It exchanges the code at the token URL (`grant_type=authorization_code`, `code`, `redirect_uri`, `code_verifier`,
     the client authentication; Shopify also gets `expiring=1`, section 6.2).
   - It writes `tokens` and clears `needsReconnect`, through the store's compare-and-set write (section 4.4).
   - It redirects (`303`) to the Credentials tab with `?oauth=connected&credential=<name>`.

   Every redirect goes to a fixed admin path on the site's own origin, never to a URL from the request.
4. **The token answer** (RFC 6749 §5.1). `access_token` is required, and `token_type` must be `Bearer` (case-insensitive;
   anything else is refused with `AUTH_FAILED`: "The provider issued a <type> token; only Bearer tokens are supported").
   `expires_in` sets `expiresAt`. Without it the token is used until a `401`, re-checked at most every hour.
   `refresh_token` and Shopify's `refresh_token_expires_in` are kept. `scope`, when narrower than asked, is stored and
   shown, and a source needing a missing scope fails with `AUTH_FAILED` naming it.

**The redirect URL is per site.** It is built from the site's configured URL: `siteUrl` or `EMDASH_SITE_URL` on EmDash,
which EmDash also uses to check a public route's `Location`; `rest_url()` on WordPress. It must be `https`, or `http`
on `localhost` or `127.0.0.1` in development. Otherwise **Connect** answers `BAD_CONFIG`: "Set the site's public URL
(siteUrl) to an https address to sign in with OAuth". The admin's browser, not the provider, follows the redirect, so a
local development site can connect to a provider that accepts a `localhost` redirect.

### 4.4 Token storage

- **EmDash.** The tokens are a field of the credential entry inside the `credentials` setting. That setting is
  `type: "secret"`, encrypted by EmDash with AES-GCM and `EMDASH_ENCRYPTION_KEY` (`plugin/credentials.ts`). Writes use
  the store's existing compare-and-set loop. The core adds `setOAuthTokens(settings, name, tokens, expected)`, which
  writes only when the credential's identity fields still match `expected`. So a callback can't write tokens into a
  credential that was edited or replaced during sign-in.
- **WordPress.** The free `CredentialStore` stores the entry encrypted with `SecretBox`, as for every credential. The
  same guarded write exists as `CredentialStore::setOAuthTokens()`.
- **Never stored elsewhere.** The state record holds the PKCE verifier, which is useless without the code and expires
  in 10 minutes, and no token. The refresh lock holds only a holder ID and a time. Messages quote the provider's `error`
  and `error_description` through `quoteSafely`, never a token, a code, a verifier or a secret. Templates and site
  exports carry the credential's name only, as today.

### 4.5 Using and refreshing tokens

Providers and the URL source never see refresh tokens. They get a **token source** (section 10.2) with two methods:
`get()` answers a current access token, and `invalidate()` answers a new one after a `401`.

- `get()` answers the stored token while `expiresAt` is more than 60 s away (`OAUTH_TOKEN_SKEW_MS`, Task 40). Otherwise
  it refreshes (`oauth2-code`) or fetches a new token (`oauth2-client`).
- **Client credentials** (Task 40, unchanged apart from storage): `grant_type=client_credentials` (+ `scope`,
  `audience`). The token is stored in the credential entry like an authorisation-code token, so all sources share it
  and it survives restarts.
- **Refresh** (RFC 6749 §6): `grant_type=refresh_token&refresh_token=…` with the client authentication. A new
  `refresh_token` in the answer replaces the old one (rotation). An answer without one keeps the old one.
- **One refresh at a time.** Shopify retires the old refresh token as soon as the new one is used, and warns not to
  refresh concurrently (section 6.2).
  - EmDash takes the lock `oauth:lock:<credential>` in extension KV with `compareAndSet`. It holds for at most 30 s.
    While it waits, it re-reads the credential every 500 ms, so a waiter takes the token the holder wrote.
  - WordPress uses the free plugin's `OptionLock` with the same rules.
- **After a `401`**, the source calls `invalidate()` once, then fails with `AUTH_FAILED`, as Task 40 says.
- **`invalid_grant`** on refresh sets `needsReconnect`. Every source using the credential then fails with `AUTH_FAILED`:
  "Reconnect <name>: the provider no longer accepts the saved sign-in". Schedules pause by their existing rules.
- **Disconnect** posts the token to `revokeUrl` when set (RFC 7009; Google's
  `https://oauth2.googleapis.com/revoke`), then deletes `tokens`, whatever the revocation answered.

### 4.6 The `google` profile and Sheets with a Google account

- **Scopes:** `https://www.googleapis.com/auth/spreadsheets.readonly` and
  `https://www.googleapis.com/auth/drive.metadata.readonly` (the Drive `modifiedTime` skip, `connectors.md` §2.6, and
  the spreadsheet picker).
- **Token URL:** `https://oauth2.googleapis.com/token`, already in `GOOGLE_HOSTS`. `accounts.google.com` is opened in
  the browser only, so it needs no outbound host entry.
- **Sheets.** `auth` gains `"oauth"` beside `serviceAccount` and `apiKey`. A new picker, `pro/google/spreadsheets`
  (`after: ["credential"]`), lists spreadsheets the account can see (Drive `files.list` with
  `q=mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`, `orderBy=modifiedTime desc`, 100 a page, at
  most 1,000), with `allowOther` so a URL or ID can be pasted.
- **The user brings their own OAuth client** (a "Web application" client in their Google Cloud project, with the
  redirect URL). The docs say:
  - an app of user type **Internal** (Google Workspace) needs no verification;
  - an **External** app left in **Testing** issues refresh tokens that expire after 7 days, so it needs publishing for
    unattended schedules;
  - the two scopes are "sensitive", which brings Google's verification screen for published external apps.

  Section 14 F5 tracks these facts.

### 4.7 Errors

| Answer | Code and message |
| --- | --- |
| Token endpoint `400 invalid_client`, `401` | `AUTH_FAILED`: "The provider refused the client ID or secret". |
| `400 invalid_grant` on code exchange | Redirect `oauth=invalid_grant`: "The sign-in expired or was already used; connect again". |
| `400 invalid_grant` on refresh | `AUTH_FAILED` and `needsReconnect` (section 4.5). |
| `400 invalid_scope` | `AUTH_FAILED`, quoting the provider's description. |
| Any other `error` | `AUTH_FAILED: <error>`, as Task 39 says, with the description quoted safely. |
| A non-JSON body, or HTML | `AUTH_FAILED`: "<host> didn't answer with an OAuth token (HTTP <status>)". No body text is quoted. |
| `429`, `5xx` | One retry after 2 s, then `CONNECT_FAILED`. |
| `3xx` | `CONNECT_FAILED`: redirects aren't followed. |
| The guard refuses `tokenUrl` | `BAD_CONFIG` when the credential is saved (`BLOCKED`, as Task 40's test names it); `CONNECT_FAILED` at fetch time for a name that has started resolving privately. |

## 5. WordPress sync (`wordpress`)

### 5.1 Configuration

| Field | Type | Mode | Rule |
| --- | --- | --- | --- |
| `mode` | `"rest"` \| `"wxr"` | both | static choice, default `rest` |
| `site` | string | rest | The site's address, as WordPress's **Settings → General** gives it, checked by the guard of W3 §3.1. The REST root is discovered from the `Link: <…>; rel="https://api.w.org/"` header of `GET <site>/`, else `<site>/wp-json/`. `?rest_route=` sites work through the discovered root. |
| `postType` | string | both | The type's slug. A choice from `pro/wordpress/post-types` (rest: `GET /wp/v2/types`, types with `rest_base`; wxr: the types found in the file), with `allowOther`. Default `post`. |
| `statuses` | list of `publish`, `future`, `draft`, `pending`, `private` | both | Default `["publish"]`. Anything but `publish` needs the application password (rest). |
| `user` | string | rest | optional: the WordPress user name for the application password |
| `appPassword` | secret | rest | optional, with `user`: sent as `Authorization: Basic base64(user:password)`; the form says to create it under **Users → Profile → Application Passwords** |
| `meta` | list of strings | both | Meta keys to output, at most 50. rest: keys registered with `show_in_rest` appear under `meta`; wxr: any key in the file. Protected keys (leading `_`) are output only when named. |
| `comments` | boolean | wxr | default `false`; output each item's approved comments as `comments` (section 5.4) |
| `file` | file field | wxr | an uploaded export (section 10.3), or |
| `url` | string | wxr | a URL to an export, checked by the guard (a scheduled export, or a pre-signed bucket URL). Exactly one of `file` and `url`. |

### 5.2 Output (both modes)

One API record per post. The keys always appear, in this order:

| Key | Value |
| --- | --- |
| `_id` | the post ID (number) |
| `type`, `status`, `slug`, `link` | strings (`link` is `null` in wxr when the item has none) |
| `title` | rest with a password: `title.raw`; without one: `title.rendered` with HTML entities decoded (a fixed decoder: the named entities WordPress emits through `wptexturize` and `esc_html`, and numeric references), so "Tea &#038; cake" arrives as "Tea & cake"; wxr: the `<title>` text |
| `content`, `excerpt` | HTML: rest `content.rendered` and `excerpt.rendered` (or `raw` with a password); wxr `content:encoded` and `excerpt:encoded` |
| `date_gmt` | ISO 8601 with `Z`, or `null` unless the status is `publish`, `private` or `future` (the free guide's rule: WordPress fills a draft's date with its last save) |
| `modified_gmt` | ISO 8601 with `Z`; wxr `wp:post_modified_gmt` when the file has it, else `null` |
| `author` | `{ "id", "name", "slug" }` (rest from `_embed=author`; wxr from the channel's `wp:author` by login, `id` from `wp:author_id`) |
| `parent`, `menu_order` | numbers (`0` when none) |
| `featured_image` | an attachment object or `null`: `id` `wordpress:<site host>:media:<attachment id>`, `url` the full-size source URL, `alt` the alt text, `filename` the URL's last segment |
| `<taxonomy>` | one key per taxonomy on the type, by its REST base (rest) or WXR `domain` (wxr), such as `categories`, `tags` and `product_cat`: the list of term **names**, in the order WordPress gives them |
| `<taxonomy>_slugs` | the same terms' slugs, for templates that match terms by slug |
| `meta` | an object of the named meta keys; values as WordPress gives them (rest), or the stored string, unserialised only when it is a serialised array of scalars (wxr) |
| `acf` | rest only, when the response has an `acf` object (ACF's REST output): the object as given; else not present |
| `comments` | wxr with `comments: true` only (section 5.4) |

Keys from taxonomies or meta that clash with a fixed key get `_2` added, as repeated headers do (W1 §5.4).

### 5.3 REST mode

- **Requests.** `GET <root>wp/v2/<rest_base>?status=<statuses>&per_page=100&page=<n>&orderby=id&order=asc&_embed=author,wp:featuredmedia,wp:term`,
  with `context=edit` when a password is set. Paging is by the `X-WP-TotalPages` header, and a page past it is never
  asked for. An `X-WP-Total` that changes between pages restarts once, then fails with `CONNECT_FAILED`: "Posts changed
  while reading; try again". This guards against a skipped or repeated post when one is published mid-fetch.
- **Taxonomies** come from `GET <root>wp/v2/taxonomies?type=<postType>`. Embedded `wp:term` lists are matched by each
  term's `taxonomy`, never by position. This removes the free guide's index caveat.
- **Incremental** (section 8): the listing is `?_fields=id,modified_gmt&per_page=100`. Changed posts are fetched with
  `include=<up to 100 IDs>`.
- **Errors.**

  | Answer | Code and message |
  | --- | --- |
  | `401` on a request with a password | `AUTH_FAILED`: "WordPress refused the application password. Some hosts drop the Authorization header; ask the host to pass it through" (the free guide's advice). |
  | `400 rest_invalid_param` naming `status` | `AUTH_FAILED`: "Reading drafts and other statuses needs the application password". |
  | `404 rest_no_route` | `NOT_FOUND`: "<postType> isn't available in the REST API (show_in_rest is off)". |
  | `401`/`403` without a password | `AUTH_FAILED`: "The REST API is restricted on this site; add an application password". |
  | A home page with no REST link and no `/wp-json/` | `NOT_FOUND`: "No WordPress REST API at <site>". |
  | `3xx` | `CONNECT_FAILED`, naming the target: "WordPress redirects to <host>; use the address in Settings → General". |

### 5.4 WXR mode

WXR is WordPress's export format (Tools → Export), RSS 2.0 with the `wp:` namespace
`http://wordpress.org/export/1.2/` (1.0 and 1.1 are read too). The reader streams it: no DOM and no DTD, with external
entities refused, so a file up to the site's limit parses within the memory limits of Workers and of PHP.

- **Items.** Each `<item>` whose `wp:post_type` is `postType` and whose `wp:status` is in `statuses` is one record.
  Items of type `attachment` are read only to resolve images: an attachment's `wp:post_id` maps to its
  `wp:attachment_url` and `_wp_attachment_image_alt`.
- **The featured image** is the post's `_thumbnail_id` meta, resolved through the attachment map. An ID with no
  attachment in the file gives `null`.
- **Terms.** Each `<category domain="…" nicename="…">` adds its text to `<domain>` and its `nicename` to
  `<domain>_slugs`. WXR names the domain `category` and `post_tag`, which are output as `categories` and `tags`, so a
  template reads the same key in both modes. Other domains keep their names.
- **Comments** (`comments: true`): each approved `wp:comment` (`wp:comment_approved` `1`, not `spam` or `trash`)
  becomes `{ "_id", "author", "date_gmt", "content", "parent" }`. `author` is the display name only. E-mail, URL and IP
  are never output. The list can be mapped with `children` (`template-format.md` §13) to a comments collection or post
  type.
- **Dates.** `0000-00-00 00:00:00` is `null`. GMT values get `Z`.
- **Change detection.** The file's SHA-256 equal to the previous fetch's means unchanged: an uploaded file is only
  re-read when replaced, and a URL is fetched whole each time.
- **Errors.** Not XML, or no `rss/channel`, is `BAD_CONFIG`: "This isn't a WordPress export file (WXR)". A file with no
  items of `postType` succeeds with no records, and the run says so through the existing empty-feed rules.

### 5.5 Presets

- **EmDash:** "WordPress posts to Posts" and "WordPress pages to Pages". They map title, slug, content as Portable Text
  (HTML, images imported), excerpt, the featured image, categories and tags by name (create missing), `date_gmt` as the
  published date (UTC), and the key `_id`. The missing-entries rule is set to "Leave them", as programme call 8 says.
- **WordPress:** "WordPress posts to posts" and "WordPress pages to pages", with the same fields, the post date, terms,
  the featured image, and `_id` as the key.

## 6. Shopify (`shopify`)

### 6.1 API

The GraphQL Admin API at `https://<shop>/admin/api/<version>/graphql.json`. Shopify's REST Admin API is legacy. The
version is pinned as `SHOPIFY_API_VERSION` (planned `2026-10`; Task 14 confirms the current stable version on the day it
writes the fixtures). Shopify supports each version for at least 12 months, so Flux Importer Pro moves the pin at least
twice a year (section 15, question 8). Every response's `X-Shopify-API-Version` is checked. A different answer (Shopify
falls forward when a version is retired) adds a warning to the run's log, not a failure.

### 6.2 Auth

| `auth` | How | Who it suits |
| --- | --- | --- |
| `token` | `X-Shopify-Access-Token: <token>`, a secret (`shpat_…`). | A legacy custom app made in the Shopify admin before 2026-01-01. Shopify stopped new ones from that date; existing ones keep working. |
| `client-credentials` | An `oauth2-client` credential with `profile: "shopify"`. `POST https://<shop>/admin/oauth/access_token` with `grant_type=client_credentials`, `client_id` and `client_secret`. Tokens last 24 hours (`expires_in` 86399). | An app made in the Dev Dashboard and installed on a store in the **same Shopify organisation** (Shopify's rule; a dev store made from the store admin isn't in the organisation). |
| `authorization-code` | An `oauth2-code` credential with `profile: "shopify"`. The flow of section 4.3, with `expiring=1` on the exchange. The answer is an expiring offline token (1 hour) and a refresh token (90 days, rotating). | Any other store: a client's store, with a Dev Dashboard app on custom distribution installed through the store-specific link. |

Shopify requires expiring offline tokens for every app created on or after 2026-12-01, and refresh tokens rotate: a
refresh retires the token used once the new one is used, and Shopify says not to refresh and re-acquire for one store
at the same time. That is why section 4.5 takes one refresh at a time.

**Scopes** (fixed by the connector): `read_products` for products and collections, and `read_content` for articles and
pages. Task 14 confirms the exact scope names for blogs and pages in the pinned version. A connected credential whose
granted scope lacks one fails a source that needs it with `AUTH_FAILED` naming the scope.

### 6.3 Configuration

| Field | Type | Rule |
| --- | --- | --- |
| `shop` | string | `^[a-z0-9][a-z0-9-]*\.myshopify\.com$`; a custom domain is refused with "Use the store's myshopify.com address (Settings → Domains)" |
| `auth` | static choice | above |
| `token` / `credential` | secret / credential | per `auth` |
| `resource` | `"products"` \| `"collections"` \| `"articles"` \| `"pages"` | static choice, default `products` |
| `status` | list of `ACTIVE`, `DRAFT`, `ARCHIVED` | products only, default `["ACTIVE"]` |
| `metafields` | list of `namespace.key` | at most 20, read with `metafield(namespace:, key:)` aliases |
| `inventory` | boolean | products only, default `false`. Adds each variant's `inventoryQuantity`. Inventory changes don't move a product's `updatedAt` (section 14, F7), so with `inventory` every fetch is a full one. |

### 6.4 Output

**Products.** `_id` (the GID, such as `gid://shopify/Product/1`), `legacyId` (number), `handle`, `title`,
`descriptionHtml`, `vendor`, `productType`, `status`, `tags` (list), `createdAt`, `updatedAt`, `publishedAt`,
`onlineStoreUrl`, `seoTitle`, `seoDescription`, `featuredImage` (attachment or `null`), `images` (attachments, at most
50), `options` (`[{ name, values }]`), `collections` (handles, at most 25), one key per metafield (`namespace.key`, a
dotted key offered as a backtick expression, W1 §4.3), and `variants`:

`variants` is a list of `{ _id, legacyId, title, sku, barcode, price, compareAtPrice, position, selectedOptions: [{ name, value }], image, inventoryQuantity? }`.
`price` and `compareAtPrice` are decimal strings in the shop's currency, as Shopify gives them. A preset maps
`variants` as child records (`template-format.md` §13), keyed by the variant GID.

**Collections.** `_id`, `handle`, `title`, `descriptionHtml`, `image`, `updatedAt`, `sortOrder`, `ruleSet` (`null` for
manual collections), and `products` (handles, at most 250; more gives a warning in the run's log and the first 250).

**Articles.** `_id`, `handle`, `title`, `body` (HTML), `summary`, `author` (name), `tags`, `image`, `publishedAt`,
`updatedAt`, `blog` (`{ handle, title }`), `isPublished`.

**Pages.** `_id`, `handle`, `title`, `body`, `bodySummary`, `publishedAt`, `updatedAt`, `isPublished`.

**Media identity.** `shopify:<shop>:media:<image or media GID>`. Shopify CDN URLs carry a version query, so URL identity
would download a changed URL again. The core's media fetch downloads from `cdn.shopify.com` under its guard.

### 6.5 Reading, throttling and capacity

- **Paging.** Connections are paged by `pageInfo { hasNextPage endCursor }`, with the GraphQL connector's cursor rules
  (W3 §5.2: a repeated cursor or a `hasNextPage` without a cursor is `QUERY_FAILED`).
  - Products page with `first: 25`, `variants(first: 50)`, `images(first: 10)` and `collections(first: 10)`. A product
    with more gets follow-up queries on that product's connection, within the same fetch.
  - Task 15 fixes the exact sizes from recorded `requestedQueryCost`, kept at or under 1,000 points (Shopify's
    single-query maximum).
- **Throttling.** Every response's `extensions.cost.throttleStatus` (`currentlyAvailable`, `restoreRate`) is read.
  Before a query whose last `requestedQueryCost` exceeds `currentlyAvailable`, the connector waits
  `(cost - available) / restoreRate` seconds. A `THROTTLED` error is waited out as the GraphQL connector does, then
  `RATE_LIMITED`.
- **Incremental** (section 8): the listing query is `products(first: 250, sortKey: ID) { nodes { id updatedAt } }`.
  Changed products are read with `nodes(ids: [...])`, 25 at a time.
- **Capacity.** The connector declares `totalMs` 240,000. Task 15 records the cost of a first fetch of 1,000 products
  with the standard restore rate, and the docs give the measured number and the Workers subrequest note (section 14 F9).
  Bulk operations, Shopify's asynchronous export, are left out of Wave 5 (D7).

### 6.6 Errors

| Answer | Code and message |
| --- | --- |
| `401`; GraphQL `ACCESS_DENIED` | `AUTH_FAILED`: "Shopify refused the token" / "The app lacks <scope>". |
| `402` | `AUTH_FAILED`: "The store is frozen or unpaid". |
| `403` | `AUTH_FAILED`. |
| `404` (shop not found) | `NOT_FOUND`: "No Shopify store at <shop>". |
| `423` | `AUTH_FAILED`: "The store is locked". |
| `429`, `THROTTLED` | Waited out (section 6.5), then `RATE_LIMITED`. |
| `5xx` | One retry after 2 s, then `CONNECT_FAILED`. |
| `errors` beside `data` | `QUERY_FAILED`, as GraphQL (W3 §5.2). |

### 6.7 Presets

- **EmDash:** "Shopify products to Products" (title, handle as slug, description as Portable Text, images, price from
  the first variant, tags, variants as children into a "Variants" collection with a reference to the product) and
  "Shopify blog articles to Posts".
- **WordPress:** "Shopify products to a product post type" (the post type is chosen at re-map, Wave 4's `target`
  re-map) and "Shopify blog articles to posts". Writing into WooCommerce's own product tables is a target feature and
  isn't part of Wave 5 (section 13; section 15, question 4).

## 7. WooCommerce (`woocommerce`)

### 7.1 API and auth

The WooCommerce REST API v3 at `<store>/wp-json/wc/v3/`, through the WordPress REST root discovered as in section 5.3.

- **Keys.** A consumer key (`ck_…`) and consumer secret (`cs_…`) with **Read** permission (WooCommerce → Settings →
  Advanced → REST API). They are sent as HTTP Basic authentication over HTTPS. `http` is refused outside development:
  WooCommerce would expect OAuth 1.0a signatures there.
- **`keyInQuery`** (default `false`) sends `consumer_key` and `consumer_secret` as query parameters instead, for hosts
  that drop the `Authorization` header (WooCommerce's documented fallback). The form warns that the secret then
  appears in the store's access logs.
- **Store URL.** User-typed, checked by the guard (W3 §3.1).

WooCommerce's own key-generation flow (`/wc-auth/v1/authorize`, which POSTs keys to a callback URL) is left out (D8).

### 7.2 Configuration

| Field | Type | Rule |
| --- | --- | --- |
| `store` | string | the store's address |
| `consumerKey` | string | `^ck_[0-9a-f]{40}$` |
| `consumerSecret` | secret | `^cs_[0-9a-f]{40}$` |
| `keyInQuery` | boolean | above |
| `resource` | `"products"` \| `"categories"` | static choice, default `products` |
| `status` | list of `publish`, `draft`, `pending`, `private` | products only, default `["publish"]` |
| `variations` | boolean | default `true` |
| `meta` | list of strings | `meta_data` keys to output, at most 50 |

### 7.3 Output

**Products.** `_id`, `name`, `slug`, `permalink`, `type` (`simple`, `variable`, `grouped`, `external`), `status`,
`featured`, `description`, `short_description` (HTML), `sku`, `price`, `regular_price`, `sale_price` (decimal strings,
as WooCommerce gives them), `date_on_sale_from_gmt`, `date_on_sale_to_gmt`, `stock_status`, `stock_quantity`,
`manage_stock`, `weight`, `dimensions` (`{ length, width, height }`), `categories`, `categories_slugs`, `tags`,
`tags_slugs`, `images` (attachments: `woocommerce:<store host>:media:<id>`, `alt`), `featured_image` (the first image),
`attributes` (`[{ name, options }]`), `date_created_gmt`, `date_modified_gmt`, one key per named meta (`meta.<key>`),
and `variations`:

`variations` is a list of `{ _id, sku, price, regular_price, sale_price, stock_status, stock_quantity, attributes: [{ name, option }], image }`,
or `[]` for a product that isn't variable or when `variations` is `false`.

**Categories.** `_id`, `name`, `slug`, `parent`, `description`, `image`, `count`.

### 7.4 Reading

- **Paging:** `per_page=100&page=<n>&orderby=id&order=asc`, by `X-WP-TotalPages`, with the `X-WP-Total` check of
  section 5.3.
- **Variations:** `GET products/<id>/variations?per_page=100`, every page, for each variable product being fetched in
  full.
- **Incremental** (section 8): the listing is `?_fields=id,date_modified_gmt,type`. Changed products are fetched with
  `include=<up to 100 IDs>`. Their variations are fetched again. A variation edit made through the REST API or the
  admin is expected to move its parent's `date_modified`, but WooCommerce doesn't document it, so the 24-hour full
  refresh bounds staleness (D5, F8).
- **Time.** The connector declares `totalMs` 240,000. A first fetch of a store with many variable products costs one
  request per variable product. The docs give the arithmetic (about 600 variable products in 240 s at 400 ms a
  request), and a fetch that runs out of time says how far it got: "Timed out after 240 s, with the variations of 412 of
  950 products read".
- **Errors.** `401 woocommerce_rest_cannot_view` gives `AUTH_FAILED`: "The key can't read products: give it Read
  permission". `401 woocommerce_rest_authentication_error` gives `AUTH_FAILED`: "WooCommerce refused the key. If the
  key is right, the host may drop the Authorization header: try Send the key in the address". `404 rest_no_route` gives
  `NOT_FOUND`: "WooCommerce isn't active at <store>". `429` waits `Retry-After` (at most 3 times), then
  `RATE_LIMITED`. Redirects are refused as in section 5.3.

### 7.5 Presets

- **EmDash:** "WooCommerce products to Products", the same shape as Shopify's, with variations as children.
- **WordPress:** "WooCommerce products to a product post type", with the same caveat as Shopify (section 6.7).

## 8. List and reuse (incremental runs)

One shared helper (`packages/connectors/src/api/mirror.ts`; WordPress Pro `Connectors/Api/Mirror.php`) gives
WordPress REST, Shopify and WooCommerce the same rules. The rules generalise Notion's content reuse (W3 §5.3).

1. **List.** Read every ID with its modified time, in a cheap listing.
2. **Decide.** A record is **changed** when its ID isn't in the previous output, or its modified time differs. It is
   also changed when its modified time is within 60 s before the previous fetch's `startedAt` (minute rounding and
   in-flight saves). Records gone from the listing are gone from the output.
3. **Fetch** changed records in full, in batches (`include=` for WordPress and WooCommerce, `nodes(ids:)` for Shopify).
4. **Reuse** every other record's line from the previous output (`readPrevious`), byte for byte.
5. **Order.** The output keeps the listing's order (by ID), so equal content gives an equal file.
6. **Full refresh** is due with no previous output, with `force`, when the configuration changed (the `configHash` in
   `state`), and 24 hours after `fullAt`. A full refresh reads everything and reuses nothing.
7. **Unchanged.** Nothing changed and nothing gone means the previous file is kept, with `state.startedAt` moved.
8. **State:** `{ startedAt, fullAt, configHash, count }`.

Hints from push (section 9) join step 2: a hinted ID is always changed, and a hinted deletion is gone.

## 9. Webhook push

### 9.1 Receivers

| Receiver | Endpoint used by | Verification | What a delivery records |
| --- | --- | --- | --- |
| `shopify` | Shopify webhook subscriptions for the source's resource: `PRODUCTS_CREATE`, `PRODUCTS_UPDATE`, `PRODUCTS_DELETE` (products); `COLLECTIONS_*` (collections). Articles and pages have no push in Wave 5. | `X-Shopify-Hmac-Sha256`: base64 HMAC-SHA256 of the raw body with the app's client secret. | A hint: the record's GID from `admin_graphql_api_id`, and `deleted` for a delete topic. |
| `woocommerce` | A WooCommerce webhook the user creates (WooCommerce → Settings → Advanced → Webhooks) with the topics "Product created/updated/deleted/restored", the delivery URL and the secret Flux shows. | `X-WC-Webhook-Signature`: base64 HMAC-SHA256 of the raw body with the webhook's secret. | A hint: the product `id`, and `deleted` for `product.deleted`. WooCommerce's creation ping (a form body `webhook_id=<n>`, with no signature) is answered `200` and recorded nowhere. |
| `generic` | A `push` source (section 9.2). | `X-Flux-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`, the timestamp within 300 s of the site's clock, and the signature not seen in the last 10 minutes. | The records themselves. |

**Shopify subscriptions are made by Flux.** On saving a Shopify source with **Push changes** on, the Pro extension
creates the subscriptions with `webhookSubscriptionCreate` (its callback URL is the source's push URL), and deletes them
when push is turned off or the source is deleted. This works with the read scopes the source already has. A
`client-credentials` or `authorization-code` credential gives the client secret that signs the deliveries. With the
legacy `token` auth, the deliveries are signed with the custom app's API secret key, which the form then asks for as
`webhookSecret`.

**WooCommerce subscriptions are made by the user**, because the source's key is read-only. The source dialog shows the
delivery URL and a generated secret, both with copy buttons.

### 9.2 The generic `push` source

A source with no upstream to fetch. Its records arrive by push only.

| Field | Type | Rule |
| --- | --- | --- |
| `key` | string | a path inside each record (`id`, `data.sku`), 1 to 256 characters |
| `records` | string | optional: a path to an array in the body (`items`); without it the body is one record |
| `order` | string | optional: a path to a sortable value (an ISO 8601 time or a number) that decides which version of a key wins; without it, the later delivery wins |
| `deleted` | string | optional: a path to a boolean that marks a delete |
| `secret` | secret | generated by Flux (32 random bytes, hex), shown once with the URL. Rotatable, with the old secret also accepted for 24 hours. |

A body is a JSON object, at most 1 MiB, with at most 100 records. Each record is a JSON object of at most 256 KiB with a
scalar `key`. A record breaking a rule is refused with the whole delivery (`400`, naming the rule), so a sender sees its
mistake at once. The output is API records: every key on every record (union in first-appearance order, `null` fill),
as GraphQL's (W3 §5.2).

### 9.3 Receiving a delivery

The core's public push route (section 10.4) runs these steps, in order, and answers as soon as the inbox write is done:

1. **Size and method:** `POST` only, body at most 1 MiB (`413` past it).
2. **Lookup:** `to=<pushId>` names the source. The `pushId` is 16 random bytes, base64url, made when push is turned on
   and rotated on request. An unknown or disabled `pushId`, or a source whose kind has no receiver (a site without
   Pro), answers `401`, the same as a bad signature, so IDs can't be probed.
3. **Rate limit:** at most 600 requests a minute per source, counted in one-minute windows (EmDash KV
   compare-and-set; WordPress transients). Past that the answer is `429` with `Retry-After`. Shopify and WooCommerce
   both retry failed deliveries.
4. **Licence:** a lapsed licence answers `402 PRO_REQUIRED`, so the sender keeps retrying while the owner renews.
5. **Verify** with the receiver's rule, in constant time. On failure: `401`.
6. **Record** in the source's inbox (section 9.4), coalesced by key.
7. **Mark due:** every active schedule on the source is marked due through the trigger's path (the launch claim and
   pause rules apply, and the 60 s rule coalesces bursts). A paused schedule isn't marked; the inbox still keeps the
   change for its next run.
8. **Answer** `202` with `{ "accepted": <records> }` in EmDash's envelope (WordPress: the same JSON).

Shopify expects an answer within 5 seconds, which steps 1-8 meet without any outbound request. On Workers the import
runs at the next Cron Trigger, as every schedule does there. The docs say the delay equals the cron interval.

### 9.4 The inbox

- **Where.** EmDash: extension KV, one entry per record key, `push:<sourceId>:<hex SHA-256 of key>`. WordPress Pro: a
  table `{prefix}flux_importer_push`, with `(source_id, key_hash)` as the primary key, written with
  `INSERT … ON DUPLICATE KEY UPDATE`.
- **Coalescing.** A new delivery for a key replaces the stored one unless both carry an `order` value and the stored
  one is newer. Hints carry no payload, so they simply replace.
- **Bounds.** At most 10,000 keys and 50 MiB of payload per source. A delivery past a bound is still answered `202`,
  but sets the source's `overflow` flag instead of being stored. The next fetch is then a full refresh for Shopify and
  WooCommerce, which loses nothing. A generic source has no upstream to refresh from, so its overflow is a run warning
  and a log entry naming the dropped count, and the docs advise pushing smaller batches. Entries older than 7 days are
  dropped by the retention sweep.
- **Draining.** A fetch reads the inbox, writes the merged output, stages it, and only then deletes the entries it read,
  each with compare-and-delete on the revision it read. A delivery that arrived during the fetch survives for the next
  one. A failed fetch deletes nothing.

### 9.5 The mirror

- **Shopify and WooCommerce.** Hints join list and reuse (section 8): hinted IDs are fetched fresh, and hinted
  deletions leave the output. When the only reason to fetch is the hints, there are at most 250 of them, no full refresh
  is due and there is no overflow, the fetch skips the listing. It reads just the hinted IDs, merges them into the
  previous output and keeps the rest. A hinted ID that the API no longer returns is treated as deleted.
- **Generic.** The output is the previous output with the inbox applied: an upsert replaces or appends the record by
  key, and a delete removes it. The first output is the first deliveries.
- **Deletions are output changes, never deletes.** A record gone from the mirror follows the template's
  `rules.missing`, which defaults to leaving the entry alone (programme call 8). The mirror is a whole feed, so the
  missing-entries rules, their `maxPercent` safety net and rollback apply unchanged.

## 10. Free-core additions (both platforms)

Each addition is dormant until Flux Importer Pro uses it. A site without Pro behaves exactly as before, except that it
now names `oauth2-client` and `oauth2-code` credentials and refuses to use them with `PRO_REQUIRED`.

### 10.1 OAuth routes and extension hook

- **EmDash.**
  - `FluxImporterExtensions` gains `oauth?: OAuthExtension`, with `profiles` (the credential fields each profile needs,
    for the dialog), `start(input)`, `complete(input)` (the exchange, returning tokens), `tokenSource(input)` and
    `revoke(input)`.
  - The core adds the routes `oauth/start` (private, `import:execute`), `oauth/disconnect` (private) and
    `oauth/callback` (public, `GET`, `request: { body: "none" }`, `response: "raw"`). The callback reads and deletes the
    state record, calls `complete`, writes the tokens with `setOAuthTokens`, and answers `303` to
    `/_emdash/admin/plugins/fluximporter/imports?tab=sources&oauth=<result>&credential=<name>`.
  - Without the extension, every route answers `PRO_REQUIRED`, and the callback redirects with `oauth=pro_required`.
- **WordPress.**
  - The free plugin gains `Security/CredentialKinds` (kind registration), `CredentialStore` support for the two kinds,
    and `setOAuthTokens()`.
  - Pro registers its own REST routes. WordPress lets an add-on add public routes with its own `permission_callback`,
    and the free plugin's REST namespace stays unchanged.

### 10.2 Token sources for providers and the URL source

- **EmDash.**
  - `ProviderFetchInput` gains `tokens: Record<string, TokenSource>`, one per secret name whose credential is an OAuth
    kind (`TokenSource = { get(): Promise<string>; invalidate(): Promise<string> }`).
  - `ProviderContext` gains `tokenSource(credential: string): TokenSource` for picker routes.
  - The free URL source's fetcher asks `extensions.oauth.tokenSource` for an OAuth credential and sends
    `Authorization: Bearer <token>` on every page, the first included. After a `401` it calls `invalidate()` once and
    retries.
- **WordPress.** `FetchStepInput::tokens(): array<string, TokenSource>`, with `interface TokenSource { get(): string;
  invalidate(): string; }`. `UrlProvider` asks the registered kind handler the same way.

### 10.3 A `file` field for providers

WXR needs an uploaded file as a source's configuration. Wave 6's export-file presets (Ghost, Strapi) will need the
same.

- **Form.** `ProviderFormField.type` gains `"file"`, with `accept: string[]` (extensions such as `.xml`, 1 to 10) and the
  site's upload limit. The source dialog uploads through the core's existing staged-upload path. The config then stores
  `{ "uploadId", "name", "bytes", "sha256" }` under the field's name.
- **Retention.** A staged file named by a source's `file` field is kept while the source names it. Replacing it or
  deleting the source deletes the old file. Retention's keep set gains these files.
- **Fetch input.** EmDash: `ProviderFetchInput.readFile(field: string): Promise<ReadableStream<Uint8Array> | null>`.
  WordPress: `FetchStepInput::file(string $field): ?string`, the absolute path, under the plugin's protected uploads
  folder.

### 10.4 The push route

- **EmDash.**
  - `FluxImporterExtensions` gains `pushReceivers?: Readonly<Record<string, PushReceiver>>`, keyed by source kind. A
    `PushReceiver` has `verify(input): Promise<PushVerdict>` and `record(input): Promise<{ accepted: number }>`.
  - The core adds `push` (public, `POST`, `request: { body: "bytes", maxBytes: 1_048_576, headers: [...] }`,
    `response: "raw"`), which runs section 9.3's steps 1-3, 7 and 8 itself and calls the receiver for 4-6.
  - The declared headers are fixed in the core: `content-type`, `x-shopify-hmac-sha256`, `x-shopify-topic`,
    `x-shopify-shop-domain`, `x-shopify-webhook-id`, `x-shopify-event-id`, `x-shopify-triggered-at`,
    `x-shopify-api-version`, `x-wc-webhook-signature`, `x-wc-webhook-topic`, `x-wc-webhook-resource`,
    `x-wc-webhook-event`, `x-wc-webhook-id`, `x-wc-webhook-delivery-id`, `x-wc-webhook-source`, `x-flux-signature`.
  - Source rows gain `pushId` (set and cleared through `sources/update` by the extension) and `overflow`.
- **WordPress.**
  - The free plugin exposes `Scheduler::markDueForSource(int $sourceId): int`, the trigger's due path without its
    token, so Pro's push route can mark schedules due through the lock and pause rules.
  - The route itself is Pro's, `POST flux-importer-pro/v1/push/(?P<push_id>[A-Za-z0-9_-]{22})`, reading
    `$request->get_body()` raw.

## 11. Tests: emulators and recorded exchanges

Automated tests never use a live account (programme call 4). Recorded exchanges use the Wave 1 and Wave 3 layout
(`exchange.json` with `requests[].headers`, `requests[].body`, `previousFile`). Wave 5 adds:

- `tokens` in `exchange.json`: the token sources' answers, a list per secret name, so a case can script a refresh;
- `inbox`: the inbox entries a fetch reads;
- `fileField`: a file in the case folder served by `readFile` / `file()`.

| Emulator or fixture | For | Notes |
| --- | --- | --- |
| `packages/connectors/test/servers/oauth/server.mjs` | OAuth on both platforms | A small `node:http` authorisation server with no dependencies, on an ephemeral port. It covers code with PKCE (it checks S256), client credentials (basic and post), refresh with rotation and reuse detection, `invalid_grant`, a revocation endpoint, and Shopify mode (the `shop` path and the callback `hmac`). |
| A pinned WordPress container in the Pro compose project `flux-connectors-api-test` (beside MinIO) | `wordpress` REST, Docker tests | Official `wordpress` and `mariadb` images pinned by digest, each at least 14 days old. Seeded by WP-CLI with posts in two types, terms, a featured image, an application password and a draft. Bound to `127.0.0.1:9401`. |
| wp-env with WooCommerce | `woocommerce` on WordPress Pro | WooCommerce pinned to a release at least 14 days old, by version and checksum, as a test-only plugin zip. Seeded with simple and variable products and a read-only key. The EmDash Pro Docker tests reach the same container through `FLUX_TEST_WOO_URL`, and skip without it. |
| Recorded Shopify exchanges | `shopify` | Written from the GraphQL Admin reference for the pinned version, with real `extensions.cost` shapes. Checked against the owner's dev store during article capture; any difference becomes a fixture fix before the next release. |
| `docs/shared/fixtures/connectors/wxr/<case>.xml` + `expected.jsonl` | WXR on both platforms | Exports from WordPress 6.x with WXR 1.2, and hand-made 1.0/1.1 cases. |
| `docs/shared/fixtures/oauth/` | OAuth on both platforms | `pkce.json` (RFC 7636 Appendix B's vector first, then our own), `authorize-urls.json`, `shopify-callback-hmac.json`, and token-endpoint exchanges. |
| `docs/shared/fixtures/push/` | Push on both platforms | `signatures.json` (generic, Shopify and WooCommerce vectors, including a tampered body, a stale timestamp and a reused signature), and mirror cases (`previous.jsonl` + `inbox.json` → `expected.jsonl`). |

Ports used: `127.0.0.1:9400` (MinIO, Wave 3), `127.0.0.1:9401` (WordPress), ephemeral ports for the OAuth server, and
wp-env's defaults for WordPress. None of 4392, 4396, 4397 or 8890-8898 is used.

**Supply chain.** Wave 5 adds no runtime dependency on any platform: OAuth, HMAC and PKCE use WebCrypto
(`crypto.subtle`, `crypto.getRandomValues`) and PHP's `hash_hmac`, `random_bytes` and `hash_equals`. The XML readers are
the connectors' own streaming readers. Test-only additions (the images and the WooCommerce zip) are pinned and at least
14 days old, with no exemption, by the release-age rule every repo already applies.

## 12. Per-platform notes

### 12.1 EmDash on Node and on Workers

- **Crypto.** Everything uses WebCrypto: SHA-256 and HMAC for PKCE, Shopify's callback and webhook checks, the generic
  signature, and `crypto.getRandomValues` for state, verifiers, push IDs and secrets. Node has the global `crypto`;
  workerd supports the same algorithms (W3 §7, F5). No `node:` import enters `@fluximporter/connectors/api`.
- **Workers limits** (section 14 F9, F10).
  - The callback makes one outbound request (the token exchange). A fetch makes one more when its token needs a refresh.
    The push route makes none.
  - List and reuse keeps request counts low after the first fetch. First fetches of large stores need the Paid plan's
    subrequest allowance, and the docs say so, as Wave 3 did for Notion.
  - The WXR reader streams, so memory stays flat whatever the file size up to the site's limit.
  - A CPU-heavy step (hashing a 50 MiB WXR) stays within the Paid plan's CPU limit. Task 10 measures it on `test:cf`.
- **Outbound hosts** (the Pro README table):

  | Host | Used by | Why |
  | --- | --- | --- |
  | `oauth2.googleapis.com`, `www.googleapis.com`, `sheets.googleapis.com` | Google OAuth, Sheets | token exchange and refresh, revocation, the Drive picker and `modifiedTime` |
  | `<shop>.myshopify.com` | Shopify | GraphQL Admin, token endpoints, webhook subscriptions; checked by the `shop` rule, never user-typed in any other form |
  | The token URL the user enters | generic OAuth | checked by the core's URL guard |
  | The WordPress site or WooCommerce store the user enters | `wordpress`, `woocommerce` | checked by the core's URL guard |

  Media downloads (`cdn.shopify.com`, WordPress uploads) go through the core's media fetch and guard, as before.
- **The redirect URL** needs `siteUrl` (or `EMDASH_SITE_URL`) set to the public `https` address. EmDash already uses it
  to check a public raw route's `Location`. The docs make it a prerequisite for OAuth.

### 12.2 WordPress

| EmDash | WordPress free | WordPress Pro |
| --- | --- | --- |
| Credential kinds, `setOAuthTokens`, `PRO_REQUIRED` (4.2, 4.4) | `Security/CredentialStore.php`, `Security/CredentialKinds.php`, `Sources/Url/UrlProvider.php` (Bearer from the kind handler), `Credentials.jsx` | `src/OAuth/` (`OAuthClient`, `AuthorizationFlow`, `TokenSource`, `Profiles`, `OAuthRoutes`, `ShopifyCallback`) |
| `tokens` input (10.2) | `FetchStepInput::tokens()`, `FetchRunner` | |
| `file` field (10.3) | `ProviderForm.php`, `ProviderFields.jsx`, the sources endpoint (uploads to the protected folder), retention | |
| Push route (10.4) | `Scheduler::markDueForSource()` | `src/Push/` (`PushRoute`, `Inbox`, `Receivers/*`, `RateLimit`), table created on activation and upgrade |
| `wordpress` | | `src/Connectors/WordPress/` (`WpRestClient`, `WxrReader` (XMLReader, `LIBXML_NONET`, no entity substitution), `WordPressProvider`, `WordPressStep`, `WordPressPickers`) |
| `shopify` | | `src/Connectors/Shopify/` (`ShopifyClient` over the GraphQL client, `ShopifyQueries`, `ShopifyProvider`, `ShopifyStep`, `ShopifySubscriptions`) |
| `woocommerce` | | `src/Connectors/WooCommerce/` (`WooClient`, `WooProvider`, `WooStep`) |
| List and reuse (8) | | `src/Connectors/Api/Mirror.php` |

- **Steps.** Each connector keeps its place in the cursor, as Wave 1 §7 describes: the listing page, the queue of
  changed IDs, the variation queue, the WXR reader's byte offset (XMLReader re-opened and advanced to the item index),
  and throttle waits through `retryAt`.
- **Version gates.** WordPress Pro adds each train's pieces only when the free plugin has what they need: `CredentialKinds`
  for 5A, the `file` field for 5B, and `markDueForSource` for 5D. Otherwise Pro shows the `oldFreePluginNotice()`.
- **Same-site sources.** A `wordpress` or `woocommerce` source may point at the site itself (a public address). The
  guard doesn't refuse it, and nothing in Wave 5 needs it refused.

## 13. Non-goals

- Customers, orders, discounts, inventory locations and other personal or transactional data from Shopify or
  WooCommerce.
- Writing into WooCommerce's own product data (a WooCommerce target) or into Shopify (Flux only reads).
- Shopify bulk operations, Shopify Markets prices and translations (D7).
- WooCommerce's key-generation flow (`/wc-auth/v1/authorize`) (D8).
- OAuth for Notion and Airtable; a Flux-registered OAuth app or broker for any provider (section 3.1 C).
- OAuth grants other than client credentials and authorisation code (device code, JWT bearer for generic APIs, token
  exchange).
- Push for Shopify articles and pages, for WordPress sources (the free trigger covers them), and for any source other
  than `shopify`, `woocommerce` and `push`.
- A hosted push endpoint or relay for sites that aren't publicly reachable (section 15, question 2).
- WordPress comments over REST, menus and users as records.
- Per-record publish status: the free engine publishes per run (the free guide's "Drafts" section stays true).

## 14. Facts this design relies on

| # | Fact | Status |
| --- | --- | --- |
| F1 | EmDash public plugin routes skip authentication. Declared `bytes` or `text` bodies give the exact bytes for HMAC. Only declared headers reach the handler, and credential headers can't be declared. A raw response may set `Location`, which on a public route must be the site's own origin (from `siteUrl` or `EMDASH_SITE_URL`). Private routes need `X-EmDash-Request: 1` even for `GET`, so a provider's redirect can't land on one. | EmDash docs, API routes page, 2026-12-23. |
| F2 | Adding a public route, or making a private one public, asks for consent again when the plugin updates. | Same page. The core already has the public `schedules/trigger`, so Task 2's and Task 21's release notes say an update adds two more. |
| F3 | Shopify: no new admin-made custom apps from 2026-01-01; client-credentials tokens last 24 hours and work only for stores in the app's organisation; expiring offline tokens last 1 hour with 90-day rotating refresh tokens, and are required for apps created from 2026-12-01; `expiring=1` asks for them. | Shopify changelog (2025-10-30 post); client credentials and offline token pages, 2026-12-23. |
| F4 | Shopify signs webhooks with `X-Shopify-Hmac-Sha256` (base64 HMAC-SHA256 of the body with the client secret) and the OAuth redirect with `hmac` (hex, over the sorted query); answers are expected within 5 seconds. | Shopify docs; confirmed by the `oauth` and `push` fixtures in Tasks 1 and 20. |
| F5 | Google: refresh tokens of an External app in Testing expire after 7 days; `access_type=offline` with `prompt=consent` returns a refresh token; the two Sheets scopes are sensitive. | Google Identity docs. Task 1 re-reads them. |
| F6 | WooCommerce: REST v3 Basic auth over HTTPS with consumer keys, the query-string fallback, `modified_after` and `dates_are_gmt`, `_fields`, `include`; webhooks signed with `X-WC-Webhook-Signature` (base64 HMAC-SHA256 of the body). | WooCommerce REST and webhook docs. Pinned by the wp-env tests in Task 19. |
| F7 | A Shopify inventory change doesn't move the product's `updatedAt`. | **Unverified.** The design doesn't depend on it: `inventory` forces full fetches. |
| F8 | A WooCommerce variation edit moves its parent's `date_modified`. | **Unverified.** The 24-hour full refresh bounds it (D5). The wp-env test records what WooCommerce does. |
| F9 | Workers Paid allows 10,000 subrequests per invocation and Free allows 50; the CPU limit is configurable on Paid. | Cloudflare limits page (cited in W3 F6). |
| F10 | `crypto.subtle` HMAC-SHA-256 and SHA-256, and `crypto.getRandomValues`, work in Node and workerd. | W3 F5; the PKCE and signature vectors run in `pnpm test:cf` (Task 4). |
| F11 | WordPress: application passwords (5.6+), `modified_after` (5.7+), `_fields`, `include`, `X-WP-Total`/`X-WP-TotalPages`, the `rel="https://api.w.org/"` discovery link. | WordPress REST handbook. Pinned by the container tests (Task 9). |
| F12 | The current Shopify stable API version in December 2026. | **To confirm** in Task 14 (planned `2026-10`). |

## 15. Open questions for the owner

Most important first. Each has a recommended default, which the plan follows unless the owner says otherwise.

1. **Who registers the Shopify app, and which kind?** *Default:* each merchant, or their agency, creates their own app in
   Shopify's Dev Dashboard and installs it on their store:
   - with client credentials when the store is in their own organisation;
   - with custom distribution and the sign-in flow for a client's store;
   - a legacy admin-made app's token keeps working where one exists.

   Flux registers no public Shopify app in Wave 5. A public App Store app would need Shopify's review, the mandatory
   privacy webhooks, a Flux-hosted redirect and token handling, and Flux acting as a data processor, so it is a
   separate decision for later.
2. **Does push or OAuth need a hosted endpoint?** *Default:* no. Callbacks and webhooks go to each customer's own site.
   OAuth works wherever the admin's browser can reach the site. Push needs a public `https` site, and the docs say so.
   A hosted relay would hold customer data and is a service, not software.
3. **Release split and order.** *Default:* four trains: 5A OAuth, 5B WordPress sync, 5C Shopify and WooCommerce, 5D push.
   5A and 5B run in parallel and may ship together. Each train asks for the owner's go per publish, as always.
4. **A WooCommerce target on WordPress** (writing products through WooCommerce's own product API, so prices, stock and
   lookup tables are right). *Default:* not in Wave 5. Shopify and WooCommerce import into a chosen post type, and the
   WordPress articles take the "catalogue into a content site" angle. A WooCommerce target becomes a vote item, or a
   Wave 6 add-on if the owner wants it.
5. **Accounts for article capture** (no automated test uses them):
   - a Shopify Dev Dashboard organisation with a dev store made from the Dashboard, with sample products and a blog
     post;
   - a WooCommerce store reachable over `https` with sample products and a Read key (a staging site is fine);
   - a Google Cloud project with an OAuth "Web application" client (Internal if the owner has Workspace; otherwise
     External in Testing, enough for capture);
   - a public WordPress site with an application password, and its WXR export;
   - for the OAuth article's client-credentials section, an API account offering that grant (*default:* Spotify's Web
     API, free and with public catalogue data).
6. **Shopify data scope.** *Default:* products with variants, collections, blog articles and pages; no customers or
   orders.
7. **The generic push source** (signed JSON records from any system), beyond Shopify and WooCommerce hints.
   *Default:* include it. It is what "Webhooks (push ingestion)" promises on the integrations page.
8. **Maintenance cadence for the Shopify API version.** *Default:* move the pinned version in a Flux Importer Pro release
   at least every six months. Each version is supported for at least 12 months.
9. **Google sign-in for Sheets in this wave.** *Default:* yes, with each user's own OAuth client. The Sheets guide
   promised "OAuth waits for Wave 5".
10. **Deviations D1-D9** (section 16): accept or overrule.

## 16. Deviations

- **D1. Public routes for OAuth callbacks and push live in the free core, against "no public route" for extensions**
  (`sources/provider.ts`'s header). EmDash can't send a provider's redirect to a private route (F1), and webhooks are
  public by nature. *Recommendation:* the core owns the routes and their generic checks, in open code, beside its
  existing public trigger. The extension gets typed hooks (`oauth`, `pushReceivers`), never a public route of its own.
- **D2. Push doesn't import deliveries as they come** (programme: "push ingestion"). Deliveries are hints merged into a
  whole feed by the next scheduled fetch (section 3.4 C). *Recommendation:* accept. Freshness is the schedule's 60 s
  rule on Node and the cron interval on Workers, and every import rule keeps working.
- **D3. The OAuth callback is bound by `state`, not by the admin's session.** It is a public route, so it has no user
  (F1), and raw responses can't set cookies to bind the browser. *Recommendation:* accept. The state is 256-bit,
  one-time, 10 minutes, and created only by an authenticated user with the import permission. Only an attacker who is
  already an admin could start a flow for a victim to complete.
- **D4. Shopify and WooCommerce are dedicated connectors with presets, not presets alone** (section 3.2).
  *Recommendation:* accept.
- **D5. WooCommerce variations and WordPress term renames aren't exact between full refreshes.** Neither moves the
  parent's modified time reliably (F8). *Recommendation:* the 24-hour full refresh and `force`, as Wave 3's Notion D5.
- **D6. Tokens live in the encrypted credential store, not Task 40's KV cache.** KV isn't encrypted, and a cache per
  process wouldn't share a rotated refresh token. *Recommendation:* accept. One write an hour per credential at most.
- **D7. No Shopify bulk operations.** They are asynchronous (minutes), which doesn't fit EmDash's in-request fetch, and
  list and reuse keeps later fetches small. *Recommendation:* document the first-fetch capacity. Add bulk operations
  later if customers need catalogues past it.
- **D8. No WooCommerce key-generation flow.** It POSTs live keys to a public callback, which would be a third public
  route for a one-time convenience. *Recommendation:* paste a Read key. Revisit with the WooCommerce target.
- **D9. More free-core change than "only where the contract needs it."** Section 10's additions are dormant without Pro
  and are part of the shared contract. *Recommendation:* accept, as Wave 3's D3.

## 17. Articles

Ten guides, two per integration, under `src/content/docs/guides/`, each published when its train's release is live.
Each follows the programme design and the guides design: the keyword check first, real screenshots and animations only,
a top and an end `GuideCTA`, and links to the docs page, `/pricing/` and the other platform's article. None offers a
paid service: "the site sells software only".

| Slug (the keyword check may change it) | Train | Angle | Free first |
| --- | --- | --- | --- |
| `import-from-oauth-apis-into-emdash` | 5A | Sign in to an API once and schedule imports: Google Sheets with a Google account, and a client-credentials API | The free URL source sends API keys and bearer tokens you paste |
| `import-from-oauth-apis-into-wordpress` | 5A | The same | As above |
| `import-wordpress-into-emdash-wxr-rest` | 5B | Every post type, from a live site or an export file, kept in sync until switch-over | The free guide syncs posts over REST with a hand-built mapping; Pro adds post types, WXR, meta, comments, incremental runs |
| `sync-wordpress-sites-wxr-rest` | 5B | Content from one WordPress site into another, on a schedule | The free URL source reads the REST API; Pro reads WXR, meta and terms by name |
| `import-shopify-products-into-emdash` | 5C | A Shopify catalogue as content on an Astro site, variants included | GraphQL (Wave 3) reads Shopify's public mock storefront; the Admin API needs Pro's sign-in |
| `import-shopify-products-into-wordpress` | 5C | Shopify products and blog into WordPress | As above |
| `import-woocommerce-products-into-emdash` | 5C | Moving a WooCommerce catalogue to EmDash | The free URL source reads the REST API with a key; Pro adds variations, images and incremental runs |
| `import-woocommerce-products-into-wordpress` | 5C | A WooCommerce catalogue into another WordPress site | As above |
| `webhook-push-import-emdash` | 5D | Imports that start when the shop changes, and signed pushes from any system | The free trigger starts a schedule from any webhook |
| `webhook-push-import-wordpress` | 5D | The same | As above |

The free guide "Keep WordPress and EmDash in sync while you migrate" gains one sentence and a link to the 5B EmDash
article, in its limits section.

## 18. Owner actions

- **The questions** of section 15.
- **Accounts for article capture** (question 5).
- **Releases.** The go for each publish of each train: the free cores where the train changes them (5A, 5B, 5D),
  `@fluximporter/emdash-pro`, and Flux Importer Pro for WordPress. The licence service doesn't change.
- **Search Console.** Request indexing of each article after it publishes.

## 19. References

- Programme design: `docs/superpowers/specs/2026-12-22-pro-integrations-design.md`. Wave 1:
  `…-wave-1-design.md`. Wave 3: `…-wave-3-design.md`. Contracts: `docs/shared/connectors.md`,
  `docs/shared/template-format.md` (§10 paging, §12 Wave 1 additions, §13 child records).
- Folded tasks: `.superpowers/sdd/integrations/wave-4/emdash-pro-track-plan.md` (Tasks 39, 40),
  `.superpowers/sdd/integrations/wave-4/wordpress-track-plan.md` (Task 33).
- EmDash: API routes <https://docs.emdashcms.com/plugins/creating-plugins/api-routes/>; native plugins
  <https://docs.emdashcms.com/plugins/creating-native-plugins/your-first-native-plugin/>; capabilities
  <https://docs.emdashcms.com/plugins/creating-plugins/capabilities/>.
- OAuth: RFC 6749 <https://www.rfc-editor.org/rfc/rfc6749>; RFC 7636 (PKCE) <https://www.rfc-editor.org/rfc/rfc7636>;
  RFC 7009 (revocation) <https://www.rfc-editor.org/rfc/rfc7009>; RFC 9207 (`iss`)
  <https://www.rfc-editor.org/rfc/rfc9207>; RFC 9700 (Security BCP) <https://www.rfc-editor.org/rfc/rfc9700>.
- Google: OAuth for web server apps <https://developers.google.com/identity/protocols/oauth2/web-server>; Drive
  `files.list` <https://developers.google.com/drive/api/reference/rest/v3/files/list>.
- Shopify: client credentials
  <https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant>; offline tokens
  <https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/offline-access-tokens>; legacy custom
  apps <https://shopify.dev/changelog/posts/legacy-custom-apps-can-t-be-created-after-january-1-2026>; GraphQL Admin
  API <https://shopify.dev/docs/api/admin-graphql>; rate limits <https://shopify.dev/docs/api/usage/limits>; webhooks
  <https://shopify.dev/docs/apps/build/webhooks>; versioning <https://shopify.dev/docs/api/usage/versioning>.
- WooCommerce: REST API <https://woocommerce.github.io/woocommerce-rest-api-docs/>; webhooks
  <https://woocommerce.com/document/webhooks/>.
- WordPress: REST API handbook <https://developer.wordpress.org/rest-api/>; application passwords
  <https://developer.wordpress.org/rest-api/using-the-rest-api/authentication/>.
- Cloudflare Workers limits <https://developers.cloudflare.com/workers/platform/limits/>; Web Crypto
  <https://developers.cloudflare.com/workers/runtime-apis/web-crypto/>.
