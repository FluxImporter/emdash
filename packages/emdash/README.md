# Flux Importer for EmDash

Import CSV, JSON, XML and Excel files, and live URL feeds, into [EmDash](https://emdashcms.com).
You map columns to fields in a visual wizard, preview a dry run, schedule repeat imports and roll
back any run. Built for EmDash 1.6 and later.

Documentation: **[fluximporter.com/emdash](https://www.fluximporter.com/emdash/)**

## Requirements

- EmDash 1.6 or later, on Node 22 or Cloudflare Workers
- Astro 6 or later, with `@astrojs/react` (EmDash's admin needs it already). Releases are tested
  with Astro 7; 0.8 was also checked on Node with Astro 6.4 (`@astrojs/node` 10, `@astrojs/react`
  5).
- `@cloudflare/kumo` at the exact version EmDash's admin uses: 2.19.0 for EmDash 1.6 and 1.7

Each release follows one Kumo version, because EmDash's admin only styles the Kumo version it
ships:

| Flux Importer | EmDash      | `@cloudflare/kumo` |
| ------------- | ----------- | ------------------ |
| 0.12          | 1.6 and 1.7 | 2.19.0             |
| 0.11          | 1.6 and 1.7 | 2.19.0             |
| 0.10          | 1.6         | 2.19.0             |
| 0.9           | 1.6         | 2.19.0             |
| 0.8           | 1.6         | 2.19.0             |
| 0.7           | 1.2 to 1.4  | 2.6.0              |

EmDash 1.5 (Kumo 2.15.0) has no matching release; update EmDash to 1.6.

## Install

```sh
pnpm add @fluximporter/emdash
```

Register two things in `astro.config.mjs`:

- **`fluxImporter()`** goes in EmDash's `plugins`. It's the plugin itself: the admin pages, the
  API and the scheduled tasks.
- **`fluxImporterRoutes()`** goes in Astro's `integrations`. It adds the streamed upload route.
  EmDash's plugin routes cap request bodies at 8 MiB, so large files are uploaded through this
  route instead.

```js
import node from "@astrojs/node";
import react from "@astrojs/react";
import { defineConfig } from "astro/config";
import emdash, { local } from "emdash/astro";
import { sqlite } from "emdash/db";
import { fluxImporter, fluxImporterRoutes } from "@fluximporter/emdash";

export default defineConfig({
	output: "server",
	adapter: node({ mode: "standalone" }),
	integrations: [
		react(),
		emdash({
			database: sqlite({ url: "file:./data.db" }),
			storage: local({ directory: "./uploads", baseUrl: "/_emdash/api/media/file" }),
			plugins: [fluxImporter()],
		}),
		fluxImporterRoutes(),
	],
});
```

On Cloudflare, use `d1()` and `r2()` from `@emdash-cms/cloudflare` instead; nothing else changes.

Then start the site, sign in to the admin at `/_emdash/admin` and open **Imports** in the sidebar.

### Options

`fluxImporterRoutes()` takes:

| Option                | Default         | What it does                                                                                     |
| --------------------- | --------------- | ------------------------------------------------------------------------------------------------ |
| `maxSourceBytes`      | 52428800 (50 MiB) | The largest file the upload route accepts, and the largest URL source it fetches.             |
| `allowPrivateNetwork` | `false`         | Lets URL sources reach private and loopback addresses. Only for local development: production builds ignore it. |
| `shareReactQuery`     | automatic       | Points every `@tanstack/react-query` import in the site at the copy EmDash's admin uses. See below. `true` always does, `false` never does. |

`fluxImporter()` takes no options.

### React Query and npm

The importer's admin pages must use the same `@tanstack/react-query` as EmDash's admin. pnpm
installs one copy. npm installs a second, newer one, and without help the pages stay blank with
"No QueryClient set" in the browser console. So `fluxImporterRoutes()` points React Query
imports at the admin's copy, the way EmDash already does for Lingui. This applies to the whole
site, so React Query code of your own also gets the admin's version.

If your site's `package.json` asks for another major version of `@tanstack/react-query` than the
admin's, the plugin leaves React Query alone, so your pages keep their version, and the build
prints a warning. The importer's pages then get your version too, and may fail to build or stay
blank. Pass `shareReactQuery: true` to share the admin's copy anyway, or `false` to never share
it.

If the pages stay blank with "No QueryClient set":

- check that `fluxImporterRoutes()` is in Astro's `integrations`;
- read the build output for a Flux Importer warning about React Query;
- or install the admin's exact version in the site: `npm view @emdash-cms/admin@<your emdash
  version> dependencies.@tanstack/react-query` prints it.

### Settings

Administrators change these on the plugin's settings page in the admin:

| Setting                          | Default | What it does                                                                                          |
| -------------------------------- | ------- | ----------------------------------------------------------------------------------------------------- |
| Keep import logs for (days)      | 30      | Job records and staged files older than this are deleted hourly.                                       |
| Mapping suggestions              | None    | `None` matches fields by name only. `Anthropic` or an OpenAI-compatible endpoint also suggests a mapping. |
| Provider API key, Model, Base URL | empty  | For the suggestion provider above.                                                                     |

Secrets (the provider key and URL source credentials) are stored encrypted, so the site needs
`EMDASH_ENCRYPTION_KEY` set to use them.

When suggestions are on, each one sends the provider the target collection's name and the
fields that name matching didn't settle, the column names and up to 5 sample records, each value cut
to 200 characters. It never sends IDs, source URLs, credentials or user details.

## Who can use it

Every page and API route needs EmDash's `import:execute` permission, which only Administrators
have, except a schedule's webhook trigger (below). Scheduled imports run as the Administrator who
set them up, and stop if that user no longer holds the permission.

A schedule can also be started by a webhook. In the schedule's edit dialog, **Create a trigger
token** shows its URL, on the site's configured address, and a token, once, each with a Copy
button. A service starts the schedule with a `POST` to that URL and the token in the
`X-Flux-Trigger-Token` header, with no session. Any body, such as a CMS's JSON payload, is
ignored; one over 64 KiB gets EmDash's `413`.

| Status | Code | Meaning |
| --- | --- | --- |
| `202` | | Queued: the run starts as **Run now**'s does, within about 10 seconds on Node, or at the next Cron Trigger run on Cloudflare Workers. |
| `401` | `UNAUTHORIZED` | Wrong or missing token, or no such schedule or trigger. Checked first. |
| `409` | `SCHEDULE_PAUSED` | The schedule is paused. |
| `409` | `SCHEDULE_BUSY` | It's already running. The trigger isn't queued: retry once the run has ended. |
| `409` | `CONFLICT` | The schedule kept changing while being queued. Retry. |
| `429` | `TOO_MANY_TRIGGERS` | Within 60 seconds of the last accepted trigger; see `Retry-After`. |
| `403` | (EmDash) | The request carried a browser `Origin` from another site. |
| `405` | (EmDash) | Not a `POST`. |
| `413` | (EmDash) | The body is over 64 KiB. |
| `500` | (EmDash) | An unexpected server error. Retry later. |

Only the token's SHA-256 is stored; rotating it ends the old one, and revoking it turns the
trigger off. A site behind Cloudflare Access needs `/_emdash/api/plugins/fluximporter/schedules/trigger`
in an Access application with a **Bypass** policy (see EmDash's
[Set up Access](https://docs.emdashcms.com/guides/authentication/#set-up-access), step 2), or the
webhook gets the Access login page. To cap calls before they reach the site, add a Cloudflare rate
limiting rule for that path; [docs/shared/schedule-trigger.md](../../docs/shared/schedule-trigger.md)
suggests one.

A schedule can email up to 10 addresses: a summary after every run, or only when something went
wrong, and an alert when the feed can't be fetched or read, has too few records, or the schedule
pauses itself. Sending needs an email provider under **Settings → Email**; without one, each email
is recorded on the run as not sent.

## Permissions it declares, and why

Flux Importer is a **native** plugin: it runs in your site's own process, like any npm package you
add to your Astro config. The capabilities below tell administrators what it does; for a native
plugin they are not an isolation boundary. Install it only if you trust the publisher.

| Capability                     | Why                                                                                                                                                                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content:read`                 | An import reads existing entries to match each record to the entry it updates.                                                                                                                                                |
| `content:write`                | An import creates and updates entries. Entries that left the source can be moved to the trash or unpublished, when you choose that.                                                                                                              |
| `content:publish`              | An import can publish the entries it writes, or schedule them, when you choose to.                                                                                                                                                       |
| `content:restore`              | A rollback restores entries an import moved to the trash.                                                                                                                                                                     |
| `schema:read`                  | The wizard lists your collections and fields to map columns to.                                                                                                                                                               |
| `taxonomies:write`             | An import looks up categories and tags by name, and creates the ones that don't exist yet.                                                                                                                                    |
| `bylines:read`                 | An import looks up existing bylines by name to credit entries. It never creates bylines.                                                                                                                                      |
| `media:write`                  | An import uploads the images and files that image and file fields point to.                                                                                                                                                   |
| `users:read`                   | Before each scheduled run, it checks that the Administrator who set the schedule still exists and can import.                                                                                                                 |
| `network:request:unrestricted` | It fetches URLs an Administrator enters: URL sources, the media your records point to, and the suggestion provider. Their hosts aren't known in advance, so they can't be listed. Private and loopback addresses are refused. |
| `email:send`                   | It emails the addresses an Administrator lists on a schedule: a summary of its runs, and alerts when a run fails or the schedule pauses itself. Nothing is sent without such a list. |

The wizard can also add one field to a collection, `flux_source_id`, which links each entry to its
record in the source, and can create the fields you map to, when you choose that. Plugins can't
declare a capability for schema changes, so this one is listed here instead.

## What it stores

Its own data lives in EmDash's plugin storage under the ID `fluximporter`: jobs and their record
logs, templates, URL sources, schedules and the journal that rollbacks use. Uploaded files are
staged in your site's media storage until the job no longer needs them.

## MCP tools for agents

Eight of its routes are also MCP tools on your site's MCP server: listing templates, sources and
schedules, a dry run, starting an import, running it batch by batch, and checking its status. An
Administrator enables them once under **Agent access**. A token needs the `mcp:tools:fluximporter`
(or `mcp:tools`) scope, and the user behind it still needs `import:execute`. Starting an import and
running a batch are marked destructive, so clients ask before each call.

For AI coding assistants, the repo ships an [agent skill](https://github.com/FluxImporter/emdash/tree/main/skills/fluximporter)
that covers installing the plugin and running imports through these tools:

```sh
npx skills add FluxImporter/emdash
```

## Upgrading

Update `@fluximporter/emdash` and `emdash` together. When an EmDash release moves its admin to a
new Kumo version, a Flux Importer release follows with the matching `@cloudflare/kumo` version.
After an upgrade that changes the MCP tools, EmDash stops serving them until an Administrator turns
**Agent access** off and on again, even though the switch still shows it on.
Releases before 1.0 may change stored data or options; the release notes say how.

## License

MIT
