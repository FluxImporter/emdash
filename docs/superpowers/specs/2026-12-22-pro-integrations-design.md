# Pro integrations and their articles: design

Status: approved by the owner on 2026-12-22. Open questions resolved: the owner will create service accounts per wave; relabel the integrations page to Pro now; Passle left out until confirmed; webhook push stays in Wave 5.

## Why

www.fluximporter.com/integrations/ lists 15 planned integrations. The owner wants all of them built on EmDash and
WordPress. Each one should get an article per platform, and each article should help sell Flux Importer Pro and
bring in search traffic.

## Owner decisions (2026-12-22)

1. **Every planned integration is Pro**, including the ones the page currently marks Free: Google Sheets, S3/R2,
   GraphQL, Airtable, Notion, RSS/Atom, the Google Merchant feed, and the CMS migration presets.
2. **Two articles per integration**, "Import X into EmDash" and "Import X into WordPress". Each has calls to
   action, real screenshots, and short animations (GIFs) of the key steps.
3. **Articles reach search engines through the sitemap, IndexNow and Search Console.** The sitemap and IndexNow are
   already automatic on deploy (site #43/#44). Google has no general push API, so asking Search Console to index
   key pages stays a manual click for the owner.

## Constraints

- **No free feature is taken away.** The free plugins already read any CSV, JSON, XML or XLSX file or URL feed:
  - an RSS feed is XML;
  - a published Google Sheet is CSV;
  - a JSON API with paging and a saved credential works today.

  The Pro integrations add what the generic import can't do:
  - presets that map the feed's known fields automatically;
  - pickers (base, table, sheet, bucket);
  - API authentication flows;
  - field-type awareness (attachments as media, linked records as references);
  - incremental runs;
  - rate-limit handling.

  The articles may say that a basic import works with the free plugin, then show what Pro adds.
- **One licence covers both platforms.** Every integration ships on EmDash and WordPress in the same release wave,
  under the same shared contract (`docs/shared/`).
- **Placement:** Pro code lives in the Pro packages:
  - EmDash: `flux-pro`, `packages/connectors` and `packages/emdash-pro`.
  - WordPress: `fluximporter-pro`, `src/Connectors`.

  Each integration is a new connector kind or a preset, described in `docs/shared/connectors.md` like FTP, SFTP
  and SQL Server.
- **Where it runs:** HTTPS API integrations run directly on every EmDash setup, sandboxed and Cloudflare Workers
  included, and on WordPress. Database integrations follow the SQL Server rule: direct on EmDash on Node and on
  WordPress, through Flux Relay on Workers and sandboxed EmDash.
- **Release gates:** each npm publish, tag and live licence-service release still waits for the owner's go.
- **Article screenshots and animations** come only from real imports, as the existing guides do. No mock-ups.
- **The site sells software only.** No paid services are listed.

## Approaches considered (order of work)

- **A. One integration at a time, in order of search demand.** Simple, but the shared pieces would be designed
  piecemeal: OAuth, child records, the preset mechanism.
- **B. Waves that group integrations sharing a mechanism.** Recommended and taken. Each wave designs its shared
  piece once, then its integrations reuse it.
- **C. All the connectors first, articles at the end.** Rejected. It holds back search value for months, and
  articles written long after the build lose detail.

## The waves

Each wave runs as follows:
1. a short design for its integrations, an appendix to this spec;
2. a plan;
3. builds on both platforms, each with a review;
4. a release, with the owner's go;
5. the articles.

| Wave | Integrations | Shared piece designed in the wave |
| --- | --- | --- |
| 1 | RSS/Atom, Google Merchant feed, Google Sheets, Airtable | Pro presets (a source type that carries its own field mapping) and API-key/token connectors with pickers |
| 2 | MySQL/MariaDB, PostgreSQL | Generalise the SQL Server connector and Relay to more database engines |
| 3 | S3/R2 file pickup, GraphQL APIs, Notion | Object-storage listing; POST-with-body API sources |
| 4 | Child records (Tasks 39-42, already planned) | Nested records (comments, variants, sessions) |
| 5 | OAuth for APIs (Task 40), Shopify, WooCommerce, WordPress REST/WXR sync, webhook push | OAuth client credentials and authorisation code; push ingestion |
| 6 | Contentful, Sanity, Strapi and Ghost migration presets | Builds on presets, OAuth and child records |

The "Vote" entries (Google Drive/Dropbox/OneDrive, email attachments, Salesforce, HubSpot, Business Central, Odoo,
SAP, Akeneo) stay as votes.

### Wave 1 outline (detailed in its own appendix before the plan)

- **RSS/Atom preset.**
  - Reads RSS 2.0, RSS 1.0/RDF and Atom 1.0.
  - Maps title, link, guid/id (the key), published and updated dates, author, `content:encoded`/content, summary,
    categories (to a taxonomy) and enclosure/`media:content` (to media).
  - Runs on a schedule. Items no longer in the feed are left alone by default: feeds are windows, not full lists.
- **Google Merchant feed preset.**
  - Reads RSS and Atom product feeds in the `g:` namespace.
  - Maps `g:id` (the key), title, description, link, `image_link` and `additional_image_link` (media), price and
    sale price (amount and currency split), availability, brand, gtin/mpn, condition and product type.
  - `item_group_id` variants come in as separate products until Wave 4's child records.
- **Google Sheets connector.**
  - Auth: a Google service account key (JSON) shared on the sheet, or an API key for public sheets. OAuth waits
    for Wave 5.
  - Pickers for the spreadsheet (by URL or ID), the tab and the header row. Typed cells.
  - Incremental runs: skip when the Drive `modifiedTime` hasn't changed.
- **Airtable connector.**
  - Auth: a personal access token.
  - Pickers for the base, table and view.
  - Field-type aware: attachments become media, linked records become references (by the linked table's key),
    and multiple selects become lists.
  - Incremental runs on the last-modified time.
  - Respects the per-base rate limit with backoff.

## Articles

**Location.** `src/content/docs/guides/`. Two per integration: "Import X into EmDash" and "Import X into
WordPress". Each follows the guides design (`.superpowers/sdd/articles/2026-12-09-site-articles-design.md`): a
keyword check first, one search need per page, plain language. Each has:

- **Calls to action.** A Pro call to action near the top, after the reader knows it fits: "Flux Importer Pro adds
  the X connector · See pricing". Another at the end, with the founder code while it's valid. Each CTA is one
  reusable site component, not hand-written markup.
- **Screenshots.** Real screenshots from a working import, at 1280 wide, in the site's existing image style.
- **Animations.** Two or three short animations of the key steps: connecting, mapping, the run result.
  - Each is recorded with Playwright's video capture from a real import.
  - Each is converted to an animated image of at most about 1 MB, using a static ffmpeg build from npm, so the
    system needs no installs.
  - Each is lazy-loaded, has a still poster frame and alt text, and respects `prefers-reduced-motion` by showing
    the still.
- **Links.** Links to the integration's docs page, the pricing page, and the other platform's article.
- **Publishing.** Published when the integration's release is live.
  - The sitemap and IndexNow pick the pages up on deploy.
  - The owner requests indexing in Search Console for each new article.
- **The integrations page.** Each integration's card moves from Planned to Available and links its two articles.

## Non-goals

- Building the Vote items.
- Taking anything away from the free plugins.
- Per-article social preview images.
- Paid placements or listings.

## Anti-goals

- **Articles for integrations that haven't shipped.** These would be pages that promise what the product can't do
  yet.
- **Fake screenshots or animations.**
- **A Pro integration on one platform only.**
- **Heavy animations** that slow pages down. Pages must keep their current speed.

## Open questions for the owner

1. **Passle:** it isn't on the integrations page. Should it be added as a Pro integration, and is it passle.net?
   If yes, it fits Wave 3, as an API-key connector.
2. **Webhook push:** the original design listed push ingestion as a non-goal, but the page lists it as Planned.
   It stays in Wave 5 unless the owner moves it back to Vote.
3. **The integrations page now:** relabel the Free planned items to Pro right away? The recommendation is yes,
   with one site PR before Wave 1.

## Calls made for the builder (2026-12-22; the owner can overrule any of them)

1. **What a preset is.** A preset is a Pro-shipped template applied to a URL source. Its mapping stays editable,
   and it uses the existing template format (`docs/shared/template-format.md`), so it exports and imports on both
   platforms.
   - If a preset needs a contract field (for example `source.preset`), Wave 1 starts with a shared-contract task.
   - The free engine only changes where the contract needs it. Free imports behave the same with or without Pro.
2. **API connectors (Sheets, Airtable).** These are a new connector output kind, "API records", added to
   `connectors.md`. The Wave 1 appendix fixes its shape: paging, typed fields and attachments.
   - Pickers get Pro admin routes.
   - On EmDash, the Pro plugin declares the minimum outbound hosts (`sheets.googleapis.com`,
     `oauth2.googleapis.com`, `www.googleapis.com` for Drive `modifiedTime`, `api.airtable.com`), each justified
     in the manifest.
3. **Order inside a wave.** First the shared contract and shared fixtures, then EmDash and WordPress in parallel. A
   wave releases only when both platforms pass the same fixtures. A slip on one platform holds back the other.
4. **Tests and accounts.**
   - Automated tests use recorded API responses and fixtures, never live accounts.
   - Live accounts are used only to capture the articles.
   - Article capture follows the release, so it never blocks one.
5. **Detail per wave.** Waves 1-4 get detailed appendices and plans. Waves 5 and 6 stay outlines until Wave 4 ends.
   Wave 5 is split at its design: OAuth authorisation code and refresh tokens first, then Shopify, WooCommerce,
   WordPress sync and webhook push as separate projects. WordPress REST/WXR sync must be checked against the
   existing free sync guide before it's designed, to avoid duplicating it.
6. **Databases.**
   - MySQL and PostgreSQL drivers join the existing Relay service and image. There is no new service and no hosting
     change.
   - The engine abstraction refactors the released SQL Server code. That refactor is its own task, with SQL Server
     regression tests and a review before any new engine lands.
7. **Licence.** No per-connector entitlements. Every Pro licence tier gets every integration. The licence service
   doesn't change. Each connector refuses to run without an active licence, as the current connectors do.
8. **Deletions.** Nothing upstream deletes anything by default. Records that disappear from Airtable, a sheet or a
   feed follow the existing "Missing entries" setting, which defaults to leaving them alone. Run history, undo and
   rollback work as they do for every other source.
9. **The Google service account on Workers.**
   - A short spike opens Wave 1, to confirm two things: that the credential store holds the JSON key, and that RS256
     JWT signing works with WebCrypto in the plugin sandbox.
   - If either fails, Sheets ships first with the API-key path for public sheets, and the service-account path
     follows.
10. **Articles.** Both articles are written for every integration, as the owner asked. The keyword check picks the
    title and angle, not whether a page exists. The CTA component and the animation pipeline (recording, conversion,
    poster frame, reduced-motion fallback) are built once, as the first site task of Wave 1, with a size and quality
    spike: under about 1 MB each, and no regression in page weight beyond lazy-loaded media.
11. **Where recordings are made.** They are made locally, in WSL, with Playwright. CI doesn't record.
12. **Passle.** Wave 3 is planned without Passle until the owner confirms it.
13. **Existing tasks.**
    - Tasks 39-42 are unchanged and become Wave 4, with OAuth client credentials joining Wave 5's OAuth work.
    - Task 43 (Airtable/Passle design) is replaced by this spec.
    - Task 44's articles follow this spec's article rules.
    - The launch is done. WordPress.org's pending review doesn't block any wave.

## Left to the builder

- The internal shape of a "preset": whether it's a template the Pro plugin ships, or a source kind.
- How to store service-account keys and tokens. Use the existing credential store on each platform.
- The CTA component's look, within the site's design.
- The animation format: GIF, or animated WebP with a GIF fallback. Use whichever is smaller at good quality.
