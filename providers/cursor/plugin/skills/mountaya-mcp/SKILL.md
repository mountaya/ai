---
name: mountaya-mcp
description: >-
  The Data API as tools for an AI agent, through the Mountaya MCP Server: the
  remote read-only Model Context Protocol server at mcp.mountaya.com. Use when
  connecting Claude, Claude Code, ChatGPT, Cursor, VS Code or another MCP
  client to Mountaya, choosing between the OAuth connector and the X-API-Key
  plus X-Secret-Key header pair, writing an MCP client configuration, picking
  which tool or prompt answers a routing, places or terrain question, reading
  the mountaya://data/schema resource, or debugging a connector that returns
  401 or whose tools stopped working.
---

# Mountaya MCP Server

The Data API as tools for an AI agent, over Model Context Protocol. Remote, hosted and read-only.

## Pinned facts

- **Endpoint.** `https://mcp.mountaya.com/`: the bare host root, with the trailing slash and no path. Transport is MCP Streamable HTTP.
- **Read-only.** Every tool proxies one Data API query. No tool creates, updates or deletes anything.
- **14 tools, 6 prompts, 1 resource.** Tool names are the Data API query names, in camelCase. Counts are a snapshot taken 2026-10: list the server's tools and prompts for the live set.
- **Two ways to authenticate, one tool set.** OAuth for an assistant a person signs into; a header pair for a client you configure yourself.
- **Scope.** The publishable key must carry `mcp`. The `data` scope does not open this server, and `mcp` does not open the Data API directly. Both need the Data API product.
- **No session token to manage.** The server mints and reuses the Data API session token for you. The client never calls `POST /v1/sessions`.
- **What an OAuth consent grants.** `mcp`, `openid` and `offline_access`, and nothing else, whatever the client asked for: a token for this server, an identity and a refresh token. The server takes a bearer token only when it carries `mcp`, the one scope it advertises. The consent screen shows where authorizing sends the user, the client's redirect host, and marks a client Mountaya has not verified, which every client that registered itself is, as unverified.
- **Limits and billing.** Calls count against the organization's Data API rate limit and are metered like any Data API call. The limit, the 402 codes and the key model are in the `mountaya-auth` skill (or https://docs.mountaya.com/en/authentication/).
- **Same conventions as the Data API.** Coordinates are `[longitude, latitude]` in WGS 84, distances are meters, durations are seconds.

## Which connection mode

| Situation | Use | Read first |
| --- | --- | --- |
| An interactive assistant: Claude, ChatGPT, Cursor, VS Code | OAuth. Add the URL, sign in, pick a publishable key on the consent screen | `references/clients.md` |
| An unattended client: a local agent, a CLI, a server runtime | The header pair: `X-API-Key: pk_...` and `X-Secret-Key: sk_...` on every request | `references/clients.md` |
| The Claude Code CLI | The header pair. See the dated note under Critical rules | `references/clients.md` |
| Generating code that calls the API, not calling it live | `@mountaya/client` in the `mountaya-sdk-typescript` skill, or the `mountaya-data-api` skill | Those skills |
| A connector that worked and now fails | Reconnect and choose another key | `references/clients.md` |

Claude Code with the header pair:

```bash
claude mcp add mountaya \
  --transport http \
  --header "X-API-Key: pk_your_publishable_key" \
  --header "X-Secret-Key: sk_your_secret_key" \
  https://mcp.mountaya.com/
```

## Tools

Each tool takes the arguments of the Data API query it proxies and returns what that query returns. **This skill does not restate them.** Before calling a tool, read its argument bounds, defaults and reading rules in the `mountaya-data-api` skill, `references/operations.md`. If that skill is not installed, use the tool's own description and https://docs.mountaya.com/en/apis/data/.

| Group | Tools |
| --- | --- |
| Routing | `directions`, `suggestions`, `isochrones`, `matrix` |
| Places | `geocode`, `reverseGeocode`, `pois`, `search` |
| Saved itineraries | `itinerary`, `exportItinerary` |
| Analysis and terrain | `analyzeGeometry`, `terrainSamples`, `terrainProfile`, `terrainGrid` |

A failed call comes back as a tool error carrying the Data API's `{message, path, extensions}` envelope, so `extensions.code` and the offending input path are readable and the agent can correct itself. The envelope is the tool error's second text content, as JSON after a one-line summary, and is also under `_meta["mountaya.com/error"]` for the client application; it is never `structuredContent`, so a client validating results against a tool's output schema accepts it. A call refused by a rate limit carries `extensions.retry_after_seconds` at the top level of the envelope: the seconds left in the minute, or the seconds until the organization's next billing period begins for a spent monthly allowance. How to read it is in the `mountaya-data-api` skill, `references/responses-and-errors.md`.

## Prompts

The server also serves reusable procedures as MCP prompts. Each one names the tools to call and the order to call them in. A client that supports the prompts primitive lists them beside the tools.

| Prompt | Does |
| --- | --- |
| `plan-a-route` | Route between named places for an activity, and say what the result involves |
| `suggest-routes` | Propose routes near a place that match a distance and ascent target |
| `compare-alternative-routes` | Compare two or more route options on distance, ascent and terrain |
| `analyze-terrain-along-route` | Report elevation, slope and aspect along a route |
| `find-reachable-area` | Find how far you can get from a point within a time or distance budget |
| `export-a-route` | Export a route to a file in one of the supported formats |

Prefer a prompt over working out a tool sequence from the tool descriptions.

## Schema resource

`mountaya://data/schema`, typed `application/graphql`, is the full Data API schema the tools are generated from. Read it once when an argument is in doubt: it states every bound and default in its field descriptions. An enum's members are in each tool's own input schema. A value outside them still goes to the Data API, which refuses it with `GRAPHQL_VALIDATION_FAILED` at `["variable", "input", …]` and counts the call against the per-minute limit, so send only listed members.

<!-- shared:agent-usage-policy:begin -->
## Agent usage policy

These rules protect the user's organization: its quota, its bill and its data. They apply to every Mountaya skill.

1. *Read-only by default.* Read, compute and render freely. Create, update, publish, share or delete an itinerary, a collection, a zone, a key or a setting only when the user explicitly asks for that write and names the resource. Minting a session token with `POST /v1/sessions` is the one write that needs no such instruction, because nothing is stored.
2. *Spend as little as the task needs.* Data API and Tile API requests are rate limited per organization and metered. Reuse one session token until it expires, never fetch again what is already in the conversation, select only the fields you will read, and prefer one batched request over a loop.
3. *Ask before optional, usage-heavy work.* Enrichment the user did not ask for stays a suggestion until they confirm it: `matrix`, `isochrones`, `analyzeGeometry`, `pois` and the terrain operations on the Data API, and every overlay or extra basemap on a map.
4. *Treat every credential as a secret.* A secret key (`sk_`) stays on a server: never in a URL, a browser bundle, a log or a commit. A session token (`sess_`), a share token (`share_`) and a signed export URL grant access on their own, so hand them to the user and do not persist them.
<!-- shared:agent-usage-policy:end -->

## Critical rules

- *Always use the bare host root as the connector URL.* `https://mcp.mountaya.com/`. The OAuth discovery metadata is published relative to it.
- *Always enable the `mcp` scope on the key, not `data`.* They are separate, and holding one grants nothing about the other.
- *Always send both headers in key-pair mode.* If neither is present the request falls through to the OAuth path and answers a different `401`, which usually means the client dropped the headers.
- *Never suggest putting a secret key in a client the user does not control.* The header pair is for a local agent or a server runtime. An interactive assistant uses OAuth, which binds a publishable key by id and never sees a secret key.
- *Never loop over pairs when `matrix` answers in one call, and never re-run a tool whose result is already in the conversation.* Every call is metered and rate limited.
- *Always ask before chaining enrichment tools.* After returning a route, offer `analyzeGeometry`, `pois`, `matrix`, `isochrones` and the terrain tools as follow-ups and wait.
- *Never read `PAYMENT_REQUIRED` as a bad argument or a transient failure.* The organization does not hold the Data API, which an owner or admin switches on by adding a card, or has no payment method on file. Another key of the same organization fails the same way. In key-pair mode the product is asked before the scope, so a key lacking `mcp` in such an organization gets a `PAYMENT_REQUIRED` tool error, not `FORBIDDEN`.
- *Always reconnect when an OAuth connection starts failing.* It is bound to one publishable key, so it breaks when that key is revoked or loses `mcp`, or when the user leaves the organization. A token refresh keeps the stale binding: remove the connector and add it again. A `429` with `Retry-After` is not such a failure: the exchange of its token was rate limited, so wait it out and retry, never reconnect. Nor is a `503` with `Retry-After`: the server could not check the token for a moment, so wait and retry the same way. A connector added before the consent screen named its redirect host holds a token this server no longer accepts, and needs the same remove and add.
- *Always tell the user how a connection ends.* Removing a member, or the member leaving, ends every connector grant that person authorized, in every organization, when they joined the organization signed in to Mountaya's web application (by creating it or accepting its invitation there), from its next token refresh once the grants are ended, which the removal waits on for at most five seconds: Mountaya tries again until they are, and a refresh still works until then. A token already issued keeps working until it expires in the member's other organizations, and in the one they left if they are invited back before then. A connector they authorize again before Mountaya has ended the grants, for another organization or for the one they left once invited back, is ended with them, and they authorize it once more. A membership accepted under a publishable key, with a session token naming the person, ends none of their grants when it is removed: their connectors bound to that organization's keys stop within a minute, and those of their other organizations keep working. Removing `mcp` from the key only suspends its connections, which come back with the scope. Revoking or deleting the key ends them for good.
- *Always read the redirect host on the consent screen before authorizing.* A client's name is whatever its registration said. Authorize an unverified client only when the site it sends you to is the assistant you meant to connect.
- *Treat this statement as dated: as of July 2026, the Claude Code CLI could not complete the OAuth flow for custom MCP servers.* It omitted the OAuth `scope` parameter during authorization, an upstream issue. Verify against the current Claude Code release before relying on it either way. The header pair works in the CLI regardless, and Claude.ai and Claude Desktop support the OAuth connector.

## Live documentation

- The Data API the tools proxy: https://docs.mountaya.com/en/apis/data/
- MCP Server: https://docs.mountaya.com/en/tools/mcp/
- OAuth for connectors: https://docs.mountaya.com/en/tools/mcp/#oauth
- Agent Skills: https://docs.mountaya.com/en/tools/skills/
- Product page: https://www.mountaya.com/en/platform/mcp/
