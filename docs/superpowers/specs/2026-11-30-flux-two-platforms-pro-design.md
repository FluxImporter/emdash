# Flux on two platforms, Pro connectors and licensing: design

Date: 2026-11-30. Status: approved approach (1), decisions confirmed by the owner in conversation.

## Intent

Flux Importer should be one product on two platforms, EmDash and WordPress, with the same features, so it can be
promoted as a whole. From here on, features ship on both. On top of the free core comes Flux Importer Pro: paid connectors
(FTP, SFTP, FTPS, SQL Server) and Flux Relay, sold through Paddle with a licence key. The owner wants this in about a
month, with both platforms worked on at the same time, so promotion can start.

## Goals

1. **WordPress parity.** The WordPress plugin does what the EmDash plugin does today (0.9.0 on `main`), within what
   WordPress allows, and reads and writes the same template format.
2. **Pro connectors** on EmDash (Node directly, Cloudflare Workers and sandboxed sites through Relay) and on WordPress
   (PHP directly, SQL Server through Relay).
3. **Flux Relay**, a small HTTPS service that serves file servers and databases to sites that can't reach them.
4. **Licensing and checkout:** Paddle sells Pro; a licence service issues keys, counts production sites, gates Pro
   downloads and updates, and moves subscriptions to the renewal price.
5. **Sellable site:** Terms, Refund policy and a Pro licence page written, so Paddle approves fluximporter.com.

## Non-goals (this month)

- MySQL, PostgreSQL and the rest of the "Planned" and "Vote" rows on /integrations/.
- "Pro operations features" (listed as planned on /pricing/).
- Services checkout: services are human work, which Paddle doesn't sell. The PFA invoices them directly.
- A hosted import service. Both plugins keep running inside the customer's site.
- WordPress multisite network admin, and WooCommerce/ACF destinations beyond what the rewrite already has.

## Anti-goals

- Two products that drift: a template exported from one platform must import in the other, for the parts both
  platforms have. A feature that lands on one platform only is a bug in the plan, unless this document says why.
- Pro code that stops a site working when a licence lapses. The pricing page promises the installed version keeps
  working; only updates, Relay releases and support stop.
- Credentials leaving the customer's infrastructure. Database and file server passwords live in the site's encrypted
  settings or in Relay's own config, never in the licence service.
- Anything that breaks wordpress.org's plugin guidelines in the free WordPress plugin (no locked features, no
  phoning home without consent, GPL).

## Constraints

- **Platform facts** (from the connector spike, `spikes/connectors/FEASIBILITY.md`, 2026-11-25, untracked in this
  repo): native Node runs tedious/mssql, basic-ftp and ssh2-sftp-client unchanged. On Workers only plain FTP and
  unencrypted SQL Server worked, locally; SFTP needed four workarounds; FTPS failed; nothing was tried on the real
  edge, which refuses private IPs. EmDash's sandbox allows HTTPS only (`ctx.http.fetch`). So: Node direct, Workers and
  sandbox through Relay.
- **EmDash APIs** change fast: check the EmDash docs (Docs MCP or llms.txt) before writing EmDash-specific code; never
  guess capability strings, hooks or config keys (see CLAUDE.md).
- **WordPress:** PHP 8.1+, WordPress 6.x, shared hosting is common (no long-running processes, no extra services,
  `max_execution_time` around 30 s). The free plugin and the Pro add-on are GPL.
- **Paddle:** merchant of record. The live account (`slr_01m6h7d8bg09xvnqmbpyab0x74`) is shared with the owner's
  agentbolt.dev products, its webhook and checkout domain, so every Flux catalog item carries
  `custom_data.app = "fluximporter"` and the licence service ignores everything else. The sandbox catalog exists (see
  "Catalog" below); the live one is created after the sandbox flow works, with the owner's go-ahead.
- **The seller** is LAPTEACRU DAN PERSOANĂ FIZICĂ AUTORIZATĂ (CUI 44470365), not VAT-registered. Paddle handles
  customer VAT. Tax questions about the PFA's own position go to the owner's accountant, not into code.
- **Pricing** is fixed by the site (`fluximporter-site/src/data/pricing.ts`): Site $149 first year, $99 renewal;
  Studio $299/$199 (5 production sites); Agency $599/$399 (unlimited); same amounts in EUR in the eurozone; VAT on
  top; founder offer 40% off the first year for waitlist members, until 60 days after launch; 30-day refund.
- **One month**, with both tracks in parallel. The order inside each track is in "Schedule".

## Approaches considered

1. **Shared design, connectors native where possible (chosen).** One shared contract (template format, connector
   behaviour, licence API). EmDash and Relay share one TypeScript connector package; WordPress connects from PHP
   directly, with Relay only for SQL Server. Cost: FTP and SFTP exist in TypeScript and PHP. Benefit: most customers
   never run Relay, and the pricing page's "Direct on Node" stays true.
2. **Every Pro connector only in Relay.** One implementation, but every Pro buyer must run a service, which shared
   WordPress hosting often can't, and "Direct on Node" would be false. Rejected.
3. **Rebuild WordPress from scratch as a copy of EmDash.** Closest match, but throws away 18 tested slices of the
   WordPress rewrite and can't fit the month. Rejected.

## Decisions

| Topic | Decision |
| --- | --- |
| WordPress codebase | Continue the rewrite in `FluxImporter/fluximporter` (slices A to R, last merged 2026-09-21). The older `FluxImporter/flux-importer` repo is retired once the rewrite ships. |
| WordPress distribution | Free core on wordpress.org. Pro is a separate add-on plugin ("Flux Importer Pro"), downloaded from fluximporter.com after purchase; the licence key activates it on a site (see "Runtime gating") and unlocks updates through the plugin update API. The add-on isn't hosted on wordpress.org, so its guidelines apply only to the free plugin. |
| EmDash distribution | Core stays `@fluximporter/emdash` on npm (MIT). Pro is `@fluximporter/emdash-pro`, installed from a licence-bound tarball URL served by the licence service, with the key in `Authorization: Bearer` from the package manager's auth token, never in the URL (`//licences.fluximporter.com/:_authToken=${FLUX_PRO_KEY}` in `.npmrc`, then `pnpm add https://licences.fluximporter.com/v1/download/emdash/<version>`; verified with pnpm and npm) (updated 2026-11-30, see docs/shared/licence-api.md §4.6). |
| Production site | A site's domain (host without `www.`). Not counted: `localhost`, IP addresses, `*.local`, `*.test`, `*.localhost`, `*.example`, hosts starting `staging.`, `stage.`, `dev.`, `preview.`, and preview domains `*.pages.dev`, `*.workers.dev`, `*.vercel.app`, `*.netlify.app`, nor single-label hosts without a dot such as `wordpress` (updated 2026-11-30, see docs/shared/licence-api.md). Activating Pro on a counted domain uses one of the licence's sites (Site 1, Studio 5, Agency unlimited). Deactivating frees it. |
| Lapsed licence | Installed Pro code keeps working. Updates, new Relay images and support stop. Activation of new sites needs an active licence. |
| Template format | EmDash template v1 (documented at fluximporter.com/emdash/reference/template-format/) is the shared format. WordPress adds a `target` block for what EmDash calls `collection` (see "Shared template format"). |
| Connectors as staged files | A connector's job is to produce a file the existing readers parse: FTP/SFTP/FTPS download a file; SQL Server runs a query and writes rows as JSON Lines. The import engines don't change. |
| Relay protocol | Relay answers HTTPS requests with a bearer token, returning the same staged-file bytes. To EmDash it is a URL source with a credential; to WordPress, the staged-file URL source (parity slice 3) with a credential header. (updated 2026-11-30, see docs/shared/connectors.md) |
| Licence service | A Cloudflare Worker with D1 on `licences.fluximporter.com` (name is the builder's call), receiving Paddle webhooks. |
| Renewal price | Checkout sells the first-year price. On `subscription.created` the licence service schedules the subscription's next billing to the tier's renewal price (Paddle subscription update, no proration). |
| Runtime gating (designer's call) | Pro connectors run only on a site activated with a key. Activation is checked when a connector is first used and then cached for 7 days; if the licence service is unreachable, a cached activation keeps working for 30 days. Tier limits are enforced at activation. A lapsed licence keeps every already-activated site working forever (only updates and new activations stop). A refunded licence is revoked: its activations stop at their next check. |
| Relay gating (designer's call) | The Relay image is public on GHCR, but Relay refuses to start without a key that is active or lapsed-after-activation; a revoked (refunded) key stops it. A Relay instance doesn't use one of the licence's sites. Lapsed: the running and restarted instance keep working; newer images refuse a key whose updates have ended. |
| Licences of the parts (designer's call) | Core: MIT (unchanged). WordPress Pro add-on: GPL-2.0-or-later, as WordPress requires; the key gates updates and support. `@fluximporter/emdash-pro`, `@fluximporter/connectors` and Relay: commercial licence (the Flux Importer Pro licence on /licence/); `connectors` is private and bundled into the Pro tarball and the Relay image, never published publicly. The Licence page explains both. |
| Existing WordPress users (checked) | None: no Flux Importer plugin is on wordpress.org (slugs `flux-importer`, `fluximporter`, `flux-import` checked 2026-11-30) and both WordPress repos are private. The rewrite's hooks, `$config` shapes and REST API are free to change; the migration is a schema change, not an upgrade path for live sites. |
| WordPress admin design (owner) | The admin follows the design handoff in `docs/flux-design-handoff/admin/` (Imports home with Jobs, Templates, Sources and Schedules tabs; the New import wizard: Source, Map, Preview, Run; Rollback and Run log dialogs; the copy in `Copy.dc.html`), rebuilt with `@wordpress/components` so it looks native in wp-admin. The rewrite's existing wizard screens are reshaped to it, not kept alongside. |
| Gutenberg block layouts (owner) | WordPress can fill a block layout per record: in the Map step, `post_content` can be "a block layout" chosen from synced patterns (`wp_block`), registered or theme patterns, or an existing page (updated 2026-11-30: patterns only at launch; an existing page as a layout is out for launch, owner decision D4 in docs/shared/template-format.md). Placeholders `{{source.path}}` in rich text and in image, button and link attributes are replaced with the record's values (escaped for their context; images go through the media pipeline and the block gets the attachment's id and URL). The result is serialized blocks in `post_content`, editable like any page. Template format: `"post_content": { "type": "blocks", "layout": { "pattern": "<slug or wp_block id>" } }` (WordPress only; EmDash's wizard asks to re-map it). EmDash's counterpart, a Portable Text layout, comes after this month. |
| WordPress-only and EmDash-only features (owner) | Exempt from the parity anti-goal this month: users and terms as import targets and block layouts (WordPress has no EmDash equivalent yet); the rewrite's API pagination, XPath record selection, AI chat, guided onboarding and live progress, which EmDash gains after this month. |
| Launch (owner) | Launch day is the first day Pro is on sale. EmDash Pro and checkout launch as soon as they are ready. The free WordPress plugin is submitted to wordpress.org as soon as it is complete; WordPress Pro goes on sale once the free plugin is downloadable, from fluximporter.com if wordpress.org's review is still pending. `FLUXFOUNDER` expires launch day + 60 days. |
| Terms (owner, with designer's defaults) | Romanian law, courts of Iași. Liability capped at what the customer paid in the previous 12 months. Support for Pro customers by email, first reply within 2 business days. A refund ends the licence. A lawyer's review before checkout opens is recommended, not blocking. |
| Founder code (designer's call) | One code, `FLUXFOUNDER`, emailed to waitlist members at launch; the risk that it spreads is accepted. |
| Tier changes (designer's call) | Not self-serve this month: plan changes are disabled in the Paddle customer portal and handled by email (the owner applies them in Paddle; the licence service follows the webhook and keeps activations). Re-buying after a cancellation is a new first-year purchase. |

## Shared template format

- The shared format is EmDash template v1 unchanged for everything both platforms have: `version`, `source`
  (`format`, `records`, `filter`, CSV/XLSX options), `key`, `slug`, `fields` with types, `expr` (JSONata),
  `taxonomies`, `rules` (`mode`, `fields`, `protectEdited`, missing entries), publication time.
- WordPress-only targeting goes in a `target` block that EmDash ignores and WordPress requires:
  `{ "entity": "post" | "user" | "term", "postType": "…", "taxonomy": "…" }`. EmDash's `collection` and `locale`
  are ignored by WordPress, except `locale` maps to WPML/Polylang when present (later, see non-goals).
- Field targets on WordPress name core fields (`post_title`, …), meta keys (`meta:<key>`) and, through the
  rewrite's destination registry, third-party prefixes (`acf:<field>`). EmDash field names are collection fields.
  A template moved between platforms keeps everything except the field targets, which the wizard asks to re-map.
- The WordPress rewrite's `field_mapping`/`source_config` columns are migrated to this format by a database migration;
  the old shape is read once and converted. Its filter operators (equals, contains, regex, …) map to the template's
  `filter` expression.
- Expressions use JSONata on both platforms. PHP has no maintained JSONata port, so WordPress either evaluates a
  documented JSONata subset or the builder proves a port works; the subset must cover every example in the EmDash
  template docs. This is the riskiest part of parity and gets its own spike first in the WordPress track.

## Connectors

Each connector is described once, in a `connectors/` spec shared by both platforms, and implemented in the
`@fluximporter/connectors` TypeScript package (used by `emdash-pro` and Relay) and in PHP in the WordPress Pro add-on.

| Connector | Config | Produces | EmDash Node | EmDash Workers / sandbox | WordPress |
| --- | --- | --- | --- | --- | --- |
| FTP | host, port, user, password, path or glob, passive | the newest matching file | direct | Relay | direct (cURL, one client for FTP and FTPS) (updated 2026-11-30, see docs/shared/connectors.md) |
| FTPS (explicit) | as FTP plus TLS options | as FTP | direct | Relay | direct (cURL, the same client as FTP), verifying the server certificate and accepting a CA; PHP's `ftp_ssl_connect` can't (updated 2026-11-30, see docs/shared/connectors.md) |
| SFTP | host, port, user, password or private key, path or glob | as FTP | direct | Relay | direct (phpseclib, bundled) |
| SQL Server | host, port, database, user, password, encrypt, trust cert, query, page size | JSON Lines of the query's rows | direct | Relay | Relay (sqlsrv is rarely installed) |

- Format detection: a file's format comes from the template's `source.format`, else the file extension.
- Change detection: the connector records size and modified time (files) or a hash (queries), so a schedule skips an
  unchanged source, as URL sources do with ETag.
- Credentials are stored like URL-source credentials: EmDash encrypted plugin settings (needs
  `EMDASH_ENCRYPTION_KEY`), WordPress encrypted options (key derived from `AUTH_KEY` unless the builder finds a
  better documented practice).
- Limits match the core's upload limits; a connector refuses a file or result larger than the site allows.
- On EmDash, Pro registers its connectors with the core through a new, documented extension point in
  `@fluximporter/emdash` (a source-provider registry). The core ships the extension point under MIT with no Pro code.

## Flux Relay

- Node service, published as a Docker image on GHCR (`ghcr.io/fluximporter/relay`), configured by a file of named
  connections (credentials stay on the customer's server).
- Relay fetches each connection upstream on its own schedule or on a refresh trigger (`POST /v1/sources/<name>/refresh`)
  and stages the result. A request never waits for an upstream fetch (updated 2026-11-30, see docs/shared/connectors.md).
- Endpoints: `GET /health`; `GET /v1/sources/<name>` returns the last staged file's bytes at once, with `ETag`; HEAD
  for change checks. Auth: `Authorization: Bearer <relay token>`. TLS: the customer's reverse proxy or Relay's own certificate.
- Relay checks the licence key at start and once a day; a lapsed licence keeps the running version working but the
  image stops receiving updates.

## Licence service

- **Data:** licences (key, tier, Paddle subscription and customer IDs, status, renews_at), activations (licence,
  platform `emdash` | `wordpress` | `relay`, domain, counted or not, first and last seen).
- **Paddle webhooks** (signature verified, `custom_data.app = "fluximporter"` only): `transaction.completed` creates
  the licence and emails the key; `subscription.created` schedules the renewal price; `subscription.updated`,
  `subscription.past_due`, `subscription.canceled` update status; `adjustment.*` (refunds) revoke.
- **Plugin API:** `POST /v1/activate {key, domain, platform}`, `POST /v1/deactivate`, `GET /v1/status?domain=&platform=`
  (key in `Authorization: Bearer`), `GET /v1/activations` (updated 2026-11-30, see docs/shared/licence-api.md),
  `GET /v1/download/<platform>/<version>` (tarball or zip from R2) and `GET /v1/update/wordpress?domain=&version=`
  (the JSON WordPress's update checker expects), both with the key in `Authorization: Bearer`, never in the URL
  (updated 2026-11-30, see docs/shared/licence-api.md §4.6).
- **Key delivery:** shown on the checkout success page (looked up by transaction ID) and emailed. Sending email needs
  a provider; Cloudflare's Email Service is preferred if available on the account, else the builder proposes one.
- **Founder offer:** discount `FLUXFOUNDER` (40%, first-year prices only); its expiry is set to launch day + 60.

## Catalog (Paddle sandbox, created 2026-11-30)

Products (`tax_category` `standard`; `digital-goods` needs Paddle's approval, requested from the dashboard before
the live catalog): Flux Importer Pro Site, Studio, Agency, each with a first-year and a renewal yearly price, `tax_mode`
external, USD with an EUR override for the eurozone, quantity 1, `custom_data {app, tier, kind}`. IDs are recorded
in the licence service's config, not in this document.

## WordPress parity (what the rewrite needs)

Ordered as EmDash built them; each is a slice with its own spec and plan in the WordPress repo:

1. Shared template format and migration (above), with the JSONata spike.
2. XLSX source.
3. URL sources: saved feeds, credentials, ETag/Last-Modified, SSRF guard.
4. Schedules (WP-Cron, plus an authenticated endpoint for a real cron).
5. Templates: save, export and import as files, revisions.
6. Dry run with a per-record diff, before every real run.
7. Run journal and rollback.
8. Record rules: create-only, update-only, fields to update, protect edited fields, missing entries (trash,
   unpublish, delete) (updated 2026-11-30: no `delete` at launch, owner decision D3 in
   docs/shared/template-format.md).
9. Media from URLs (dedupe by hash), images inside HTML.
10. Gutenberg block layouts (see Decisions), after media because image blocks use it.
11. Taxonomies, references (post relationships), authors.
12. Run log with CSV export.
13. AI mapping parity (the rewrite has it; align prompts and behaviour with EmDash's).
14. Agent access: WordPress's Abilities API / MCP adapter if documented and stable, else a REST surface plus WP-CLI.

Alongside the slices, the admin is reshaped to the design handoff (Imports home and tabs first, then the wizard).

## Site and legal

- Terms, Refund policy and Licence (Pro) pages written from facts and the pricing page's promises; Security page
  points to the GitHub policy. Paddle's domain review follows.
- Checkout on /pricing/ (Paddle.js overlay) only once Pro is installable; until then the waitlist stays.
- FAQ "What counts as a site?" answered from the "Production site" decision; "Does it renew automatically?" from
  Paddle subscription behaviour (yes, yearly, cancel any time from the Paddle customer portal).
- A WordPress page replaces "coming soon"; docs gain a WordPress section mirroring the EmDash one.

## Schedule

- **Week 1:** connector spec and template-format spec (shared); licence service with sandbox webhooks end to end;
  Terms, Refund and Licence pages; JSONata spike for PHP; EmDash source-provider extension point.
- **Weeks 2-4, EmDash/Pro track:** `@fluximporter/connectors` (FTP, FTPS, SFTP, SQL Server) with tests against Docker
  servers; `@fluximporter/emdash-pro` with activation; Relay image; Workers parity run through Relay; live catalog;
  checkout on the site.
- **Weeks 2-4, WordPress track:** parity slices 1-10 first (what a buyer compares, plus block layouts, the feature
  WordPress promotion leads with), then 11-14 as time allows;
  Pro add-on with FTP, FTPS, SFTP direct and SQL Server via Relay; wordpress.org submission (review takes days to weeks,
  so submit as soon as the free plugin is complete).

## Review focus

- A template exported from EmDash and imported into WordPress (and back) for a CSV of posts with taxonomies.
- A Paddle refund revoking a licence; a lapsed licence leaving installed Pro working.
- Domain counting: `www.` and apex counted once; staging hosts not counted; Agency unlimited.
- A connector on a file larger than the site's upload limit, and a SQL query returning no rows.
- Relay unreachable or with a wrong token: a clear error in both plugins, no partial import.
- A block layout whose placeholder value contains HTML or `-->`: escaped, and the saved post still parses into the
  same blocks (`parse_blocks` round trip); a missing value leaves the block empty, not the placeholder.

## Left to the builder

Package and repo layout for the connector package and Relay; the licence key format; database schemas; the email
provider if Cloudflare's isn't available; the exact WordPress update-checker integration; the JSONata approach in PHP
(after the spike); test infrastructure (Docker servers from the spike are a starting point).
