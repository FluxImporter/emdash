# Week 1 foundations: handoff

Week 1 ([plan](2026-11-30-week1-foundations.md)) is complete. This note keeps what the next plans need: the facts proven in week 1, the decisions taken along the way, and every deferred item with the point where it must be fixed. The EmDash/Pro and WordPress plans start from here.

## What shipped

| Repo | What | PRs |
| --- | --- | --- |
| FluxImporter/emdash | `docs/shared/template-format.md`, `docs/shared/connectors.md`, `docs/shared/licence-api.md`; source-provider extension point (`SourceProvider`, `createPlugin(options, { sourceProviders })`, `config.credentials`, `LastFetch.state`) | #45, #47, #46, #48, #49, #50 |
| FluxImporter/licence-service (private) | Worker + D1 at `https://licences.fluximporter.com`, Paddle **sandbox** webhooks, activate / status / deactivate / activations, lifecycle, refunds and chargebacks, checkout lookup | #1-#9 |
| FluxImporter/fluximporter-site | Terms, Refund policy, Licence page, privacy updates, FAQ; product renamed "Flux Importer Pro" | #5-#10 |
| FluxImporter/fluximporter | JSONata-in-PHP spike: fork `jhumanj/jsonata-php` and add a policy/limits layer | #28, #29 |

## Facts proven in week 1

- **V1.** A wrapper package whose `createPlugin(options)` calls the core's `createPlugin(options, { sourceProviders })` loads as plugin `fluximporter` on Node and on workerd. EmDash passes `options` through `JSON.stringify`, so providers can only be passed in code. The wrapper sets its own `adminEntry` re-export.
  - Open: a pnpm site that installs only the Pro package can't resolve `@fluximporter/emdash/astro/upload`. Either the Pro install adds the core as a direct dependency, or Pro re-exports the routes integration.
- **V2.** `Paddle-Signature: ts=<unix>;h1=<hex>`, where `h1` = HMAC-SHA256 of `ts + ":" + raw body`. Accept any `h1`, because several arrive during secret rotation.
- **V3.** `PATCH /subscriptions/{id}` with `{ items: [{ price_id: <renewal>, quantity: 1 }], proration_billing_mode: "do_not_bill" }` swaps the price. It leaves `next_billed_at` alone and creates no transaction. This was proven on a manual-collection subscription only.
- **V4.** Cloudflare Email Sending isn't available yet. It needs Workers Paid plus onboarding of the domain, which adds `cf-bounce` MX/SPF/DKIM and `_dmarc p=reject`, and a `send_email` binding. Until then the key is delivered only through `GET /v1/checkout/:transactionId`.

## Decisions to keep

- **Refunds and chargebacks.** A full approved refund of any transaction, renewals included, revokes the licence and cancels the Paddle subscription immediately. So does an approved chargeback. Revoked is final.
- **Status updates.** Status follows each event's `occurred_at`, never arrival order, and the tier follows the subscription's price.
- **Lapsed licences.**
  - Existing activations keep answering `ok`.
  - A new domain, or an existing domain on a new platform, is refused with `LICENCE_LAPSED`.
  - Deactivating is refused, because it would be permanent.
- **Seats.** Relay never uses a seat. Non-production hosts (the spec rule, plus single-label hosts) activate without using one.
- **The licence key never goes in a URL.** The read-only routes take it in a Bearer header, and activate and deactivate take it in the JSON body. Request logs are off; only error logs are kept.
- **Checkout lookup.** `/v1/checkout/:txn` answers 404 until the licence exists, when it is revoked, and 30 days after creation. The success page needs a poll limit and a fallback message. It must also send no custom request headers, set `Referrer-Policy: no-referrer`, and strip the transaction id from the URL.
- **Retention.** Licence data is kept while the licence exists and for 2 years after it ends.
- **Provider secrets.** `config.credentials` maps secret names to stored credentials. The credentials store is header-only, printable ASCII, up to 4,096 characters, so it can't hold a PEM key yet.

## Deferred items, by when they must be fixed

### Before checkout opens (launch)
- [ ] Key email (V4) or another way to recover a lost key. Checkout must not open without one.
- [ ] Terms and FAQ: add single-label hosts to the list of hosts that don't count. The spec and the service already exclude them.
- [ ] Owner decisions for the Terms:
  - does one licence cover both platforms? The service lets one key activate both;
  - keep or drop "we work to fix bugs";
  - how buyers reach "Paddle's customer portal".
- [ ] Lawyer review of the "lost data" exclusion, and of the Iași courts clause against consumers' home courts.
- [ ] Remove the "not on sale yet" lines and update the dates.
- [ ] A job that deletes licence data 2 years after the licence ends.
- [ ] A refund that arrives before its licence exists is dropped, and can't be retried because other products' refunds arrive at the same endpoint. Decide whether to handle it.
- [ ] Owner runbook: when upgrading a tier in Paddle, choose the new tier's **renewal** price. The automatic switch only runs on `subscription.created`.

### EmDash/Pro plan
- [ ] Required work from `template-format.md` §8:
  - accept and ignore `target`;
  - a re-map step on import, for templates without `collection`/`locale` and for `meta:` keys or `blocks`;
  - show the Relay error body.
- [ ] A credentials-store kind for non-header secrets (multi-line, PEM). Needed before the SFTP connector.
- [ ] `templates/suggest` turns a provider `NOT_FOUND` into "source not found" (`suggest.ts`). Fix before the SFTP connector.
- [ ] The admin can't save provider sources and shows them with an empty address. Hide Edit and show the kind before Pro ships.
- [ ] Provider hardening:
  - pass cloned or frozen `config`, `previous` and `limits`;
  - make `stage()` reject after `fetch` settles;
  - add a body cap on `sources/create` and `sources/update`;
  - check at registration that `parseConfig` and `fetch` are functions.
- [ ] 0.9.0 changelog: two URL-source create error responses changed (a missing `url`; extra `config` or `kind` keys).
- [ ] Download and update routes take the key in a header, not `?key=`. That means updating the spec rows for `/v1/download`, `/v1/update/wordpress` and the `tgz?key=` distribution.
- [ ] `licence-api.md` corrections:
  - the checkout 405 has a JSON body;
  - the `LICENCE_LAPSED` wording should say "on this platform".
- [ ] Plugins send punycode domains; the service rejects Unicode domain names.
- [ ] Connector specifics:
  - FTP modification time: MLSD, then MDTM, then none;
  - Relay cache wording: only 304 and HEAD;
  - Relay refresh interval: a config key and a default;
  - what `/v1/sources` answers when the licence stops Relay.

### WordPress plan, by parity slice
- [ ] **Before slice 1:**
  - `publishAt` versus `post_status`, and whether WordPress honours the `publish` job option;
  - filter-migration semantics: index paths are appended without a dot, string conversion follows PHP `(string)`, and `is_empty` on arrays;
  - which taxonomy name rule WordPress applies;
  - the 200-character limit on `meta:` keys in `updateFields`;
  - record shapes are normative;
  - commit the generator script for the JSONata `cases.json`.
- [ ] **Slice 2:** XLSX booleans and dates.
- [ ] **Slice 10:** whether layout images count toward the 5 image and file fields.
- [ ] **Slice 11:** value semantics for `post_author`, `post_parent`, term `parent` and `role`.
- [ ] **FTPS:** pick a PHP client that verifies certificates, because `ftp_ssl_connect` can't.
- [ ] **Hosting time limits:** `max_execution_time` on shared hosting (about 30 s) against the 120 s connector total.

### Can wait
- Licence service:
  - handler lookup through a plain object;
  - HMAC over decoded text rather than raw bytes;
  - `subscription.created` status ignored (fine unless invoiced or trial sales start);
  - `www.` stripped twice;
  - port and label bounds;
  - `counted` never refreshed;
  - a loose IPv6 pattern;
  - no cap on uncounted rows;
  - a missing `occurred_at` retries until Paddle gives up;
  - test gaps and README wording.
- Site:
  - a raw `14px` in `LegalPage.astro`;
  - "its AI mapping" is ambiguous in the privacy policy.
- JSONata spike:
  - the number cutoff and key-order notes;
  - stale result files.

## Owner actions

1. ~~Create a Paddle sandbox API key~~ Done 2026-11-30. A live end-to-end run on an invoice-paid sandbox purchase confirmed: `subscription.created` created the licence; the subscription switched to the $99 renewal price with `next_billed_at` unchanged; the checkout lookup returned the key; activate, `SITE_LIMIT`, staging and Relay without a seat, status and the activations list all worked; a cancellation lapsed the licence, kept the site `ok` and refused new sites and deactivation. Small finding: after an immediate cancel, `updatesUntil` still shows the paid period's end, not the cancel date.
2. Make one sandbox card purchase once a Flux checkout page exists. This proves V3 on a card-paid subscription.
3. Decide on email: Workers Paid and onboarding the domain, which includes a strict `_dmarc` record.
4. Add fluximporter.com as an approved checkout domain in the live Paddle account, and request the `digital-goods` tax category.
5. Create the live catalog ("Flux Importer Pro Site/Studio/Agency"). Ask first, because the live account is shared.
6. Decide the open spec questions D1-D8 in `docs/shared/`:
   - regex filters;
   - `portableText` on WordPress;
   - a `delete` action for missing entries;
   - an existing page as a layout;
   - HTML in placeholders;
   - SFTP host-key pinning;
   - private network hosts;
   - WordPress time limits.
7. Policy that can be softened: a refunded renewal currently revokes the licence.
