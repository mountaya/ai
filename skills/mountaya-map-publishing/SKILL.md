---
name: mountaya-map-publishing
description: >-
  Mountaya Map Publishing, the product that puts an organization's published
  maps outside it (publishing an itinerary or a zone, the hosted embed, share
  links, route-file downloads such as GPX, and video export), and above all its
  read-only iframe that puts a published itinerary or collection on any
  website from app.mountaya.com/studio/embed. Use when writing the iframe tag,
  choosing the key's `publishing` scope, choosing its
  query parameters (itinerary_id, collection_id, terrain, overlays, elevation
  profile, download and navigation controls, language, units, theme), setting
  the initial camera with the view hash, switching the displayed itinerary
  with the mountaya:setItinerary postMessage, listening for mountaya:ready,
  or debugging an embed that stays blank or shows fewer controls than asked.
---

# Mountaya Map Publishing

Map Publishing is everything that takes an organization's maps outside it: publishing an itinerary or a zone, the hosted embed, share links, downloading an itinerary as a route file such as GPX, and video export. Its capability and key scope are both `publishing`, and the organization's agreement grants it. Map Studio is the editor, a product of its own. This skill is mostly the hosted embed: one `<iframe>` that shows a published course on any page, the map, its elevation profile and the controls you choose. It is read-only. Visitors always get the published version of an itinerary, never draft edits.

## Pinned facts

- **URL.** `https://app.mountaya.com/studio/embed`. The publishable key and the configuration travel in the query string, because a page cannot set the headers of an iframe it frames. A session token is handed over at runtime instead (below).
- **Credential.** `publishable_key=pk_...` with the `publishing` scope, and nothing else: the tiles the iframe draws are checked against `publishing`, so the key does not need `tiles`. Its overlay and content tiles are recorded as the organization's `embedding` usage and count toward its Tile API limit and allowance as its own clients' tiles do; the base map they are drawn on is recorded under `terrain` and never counted. The embed is granted by the organization's agreement, never by a card. Where the organization requires session tokens, the framing page hands the embed one with `mountaya:setSessionToken` when the embed asks, through the session script the embed wizard's snippet carries; a `session_token=sess_...` in the `src` is the secondary form, sent only until the page first answers. Credentials and scopes live in the `mountaya-auth` skill (or https://docs.mountaya.com/en/authentication/).
- **Where it loads.** Only on a site listed in the organization's allowed domains (`domains` in its safety rules), and on Mountaya's own domain. With no domain listed it loads on no other site, and the API answers no other page either. An entry is a host with an optional port, `maps.example.com` or `localhost:3000`, and a host with an underscore or an IPv6 address cannot frame the iframe. The organization lists 1 domain unless its agreement allows more.
- **Content.** `itinerary_id` or `collection_id`, each a UUID. An itinerary must be published to appear. There is no single-zone embed: a collection embed draws the collection's zones that are published and public, while the organization's `with_collection_zones` setting allows them.
- **Camera.** `#view=zoom/lat/lng`, optionally `/bearing/pitch`. It is a URL fragment, so it comes last.
- **Runtime protocol.** Two commands in (`mountaya:setItinerary`, `mountaya:setSessionToken`) and two events out (`mountaya:ready`, `mountaya:requestSessionToken`), over `postMessage`, with the origin `https://app.mountaya.com`.
- **Precedence.** A URL parameter wins over the organization's default for that field, which wins over the built-in default. The organization's safety rules cap all three.
- **Naming.** The product is Map Publishing, and its capability and key scope are both `publishing`, which replaced the `embedding` scope. The usage surface the iframe's tiles are recorded under is still `embedding`. The docs file the product under `/en/map-publishing/`.
- **What it gates beyond the iframe.** Publishing an itinerary (`postItineraryPublication`, which acts as a member under `studio-embedded`) needs Map Publishing beside Map Studio, within the `published-itineraries` limit. Publishing a zone (`postZonePublication`) is the same act under the same rules, within the `published-zones` limit, which allows none until the agreement names a number; a zone has no share link, download or video of its own, and its privacy is a toggle of its own, independent of publication. In a studio, publishing, downloading a draft and the ways into an embed are offered only to a member holding the `publish` entitlement, which every member of an organization holding Map Studio and Map Publishing holds. A draft leaves as a file (`getItineraryExport`, or the Data API's `exportItinerary`) only while the organization holds it. The studio's video export (`video-export`, `video-organization-modes`) takes it beside Map Studio. While the organization does not hold it, what it published, share links and the iframe included, is withdrawn.
- **Not an editor.** To let people edit inside your product, use Embedded Studio (`@mountaya/studio-react`). To build your own map from components, use `@mountaya/elements-react`. Both are in the `mountaya-sdk-typescript` skill.

## What to use for what

| Need | Use | Read first |
| --- | --- | --- |
| Put one published itinerary on a page | The iframe below with `itinerary_id` | `references/parameters.md` |
| Show a whole collection, or a collection focused on one itinerary | `collection_id`, alone or with `itinerary_id` | `references/parameters.md` |
| Choose the basemap, overlays, controls, language or units | The `terrain`, `with_*` and `preferred_*` parameters | `references/parameters.md` |
| Switch the itinerary without reloading | `mountaya:setItinerary` | `references/events.md` |
| Know when the map has loaded, or get the itinerary's bounds | `mountaya:ready` | `references/events.md` |
| Understand why a control or an overlay does not appear | The organization's safety rules | `mountaya-tile-api` skill, `references/safety-rules.md` |
| Build the `src` in TypeScript without string concatenation | `buildEmbedSrc` and `buildEmbedIframe`, exported by `@mountaya/studio` | That package's README |
| Publish or unpublish an itinerary, or mint its share link | `postItineraryPublication`, `postItineraryShareLink` (writes, under `studio-embedded`) | `mountaya-auth` skill, `references/credentials.md` |
| Publish or unpublish a zone, so a collection embed draws it | `postZonePublication`, `deleteZonePublication` (writes, under `studio-embedded`), on a public zone | `mountaya-auth` skill, `references/credentials.md` |
| Download an itinerary as GPX, KML, FIT or another route file | `getItineraryExport`, or the Data API's `exportItinerary` for a signed URL | `mountaya-data-api` skill |

If the `mountaya-tile-api` skill is not installed, the safety rules are described at https://docs.mountaya.com/en/apis/map-studio/reference/organizations/#organization-settings-object, the organization settings.

## The iframe

```html
<iframe
  src="https://app.mountaya.com/studio/embed?publishable_key=pk_your_publishable_key&itinerary_id=b61e7f93-fa79-4326-9a30-937e53d110c6&terrain=topo&with_preferences_control=true#view=11.50/45.88796/6.97656"
  title="Mountaya map"
  width="100%"
  height="520"
  style="border: 0; border-radius: 8px;"
  loading="lazy"
  referrerpolicy="strict-origin-when-cross-origin"
></iframe>
```

Keep `referrerpolicy="strict-origin-when-cross-origin"` on the iframe. The embed serves a frame only when the request names the framing page, and a page-wide `Referrer-Policy: no-referrer` does not override the attribute. Without it the embed answers `401` and stays blank.

When the organization enforces session tokens, mint each token on a server, for the default surface and with no `user_id`: a token minted without `user_id` reads what the key alone reaches, so the iframe shows what the organization publishes. The embed renews its own token through the framing page, whenever it is framed and either the organization sets `require_session_token` or the `src` carries a `session_token`. It posts `mountaya:requestSessionToken` as it loads, even when the `src` carried a token, whose expiry it cannot read, then one minute before the `expires_at` of each answer, and again after an ask left unanswered, keeping the token it holds. The page answers `mountaya:setSessionToken` with `{ token, expiresAt }`, posted to the embed's origin alone. An embed whose `src` carries no token waits for the first answer, for at most 10 seconds, before it reads anything under the key; looking the organization up needs no session token and does not wait. The embed wizard's preview never asks. The snippet the embed wizard copies carries a script that does this from the integrator's own endpoint, `/api/mountaya-embed-session` by default (one line names it), which calls `POST /v1/sessions` with the secret key and returns its JSON as it is, or its `data` member alone: the script reads `token` and `expires_at` from either. It is the embed's own endpoint, not the Embedded Studio's `/api/mountaya-session`, and the script posts nothing for an answer whose `user_id` is a string. Paste the script once per page, or move it into the page's own bundle under a strict Content Security Policy. Schedule from `expires_at`, never a fixed five minutes: a token minted moments earlier is answered again while it has more than two minutes left. A `session_token` in the `src`, before the `#view` fragment, is sent only until the page first answers, and the embed then reads everything again with the answer, the base map included. It never replaces the script: it may have expired by the time a lazy iframe or a cached page loads, and the map then shows once the script first answers.

Use the placeholder `pk_your_publishable_key` in generated markup and tell the user to replace it, unless `MOUNTAYA_PUBLISHABLE_KEY` is set in their environment.

<!-- shared:agent-usage-policy:begin -->
## Agent usage policy

These rules protect the user's organization: its quota, its bill and its data. They apply to every Mountaya skill.

1. *Read-only by default.* Read, compute and render freely. Create, update, publish, share or delete an itinerary, a collection, a zone, a key or a setting only when the user explicitly asks for that write and names the resource. Minting a session token with `POST /v1/sessions` is the one write that needs no such instruction, because nothing is stored.
2. *Spend as little as the task needs.* Data API and Tile API requests are rate limited per organization and metered. Reuse one session token until it expires, never fetch again what is already in the conversation, select only the fields you will read, and prefer one batched request over a loop.
3. *Ask before optional, usage-heavy work.* Enrichment the user did not ask for stays a suggestion until they confirm it: `matrix`, `isochrones`, `analyzeGeometry`, `pois` and the terrain operations on the Data API, and every overlay or extra basemap on a map.
4. *Treat every credential as a secret.* A secret key (`sk_`) stays on a server: never in a URL, a browser bundle, a log or a commit. A session token (`sess_`), a share token (`share_`) and a signed export URL grant access on their own, so hand them to the user and do not persist them.
<!-- shared:agent-usage-policy:end -->

## Critical rules

- *Always check the allowed domains first when an embed stays blank on one site and works on another.* The iframe is framed only by a listed site, and a subdomain is not covered by its parent: list the exact host the page is served from. The rule is in the `mountaya-tile-api` skill, `references/safety-rules.md`.
- *Always pass the publishable key and the configuration as query parameters.* An `X-API-Key` header is never sent by an iframe. The session token is handed over by the session script with `mountaya:setSessionToken`; a `session_token` on the `src` is only the secondary form, and never replaces the script.
- *Never put a secret key in the `src`.* The URL is visible to every visitor.
- *Always put `#view` last.* It is a fragment, and anything after it is not a query parameter.
- *Always check `event.origin` in the `mountaya:ready` listener.* The event is posted with a wildcard target origin, so any frame can imitate it.
- *Always pass the origin `https://app.mountaya.com` as the `postMessage` target.* An origin, with no path.
- *Always wait for `mountaya:ready` before sending a command.* A command posted before the map has loaded can arrive too early.
- *Always test `error === null` on the ready event.* The field is always present, and is `"timeout"` or `"not_found"` on a failed load.
- *Never enable overlays or extra terrains the user did not ask for.* Leave `with_overlays`, `with_terrains`, `overlay` and `enrichments` unset so the organization's defaults apply. Every enabled layer loads its own tiles on each pan and zoom.
- *Always use snake_case in the URL and camelCase in a message.* `with_overlays_control` in the query string is `withOverlaysControl` in `mountaya:setItinerary`.
- *Always check the organization's agreement when an embed shows its map unavailable.* A key of an organization whose agreement does not include Map Publishing answers `402 PAYMENT_REQUIRED` on its tiles, and the published content of one whose agreement no longer includes Map Publishing is withdrawn and reads as not found. Neither is fixed by a card: Talk to us (https://mountaya.com/en/contact/).
- *Never pass `zone_id`.* The embed shows no zone alone. A zone draws inside a collection embed, once it is published and public.
- *Never promise a control the organization has locked off.* A safety rule set by the organization wins over any URL parameter or message, and the embed applies it without an error.
- *Never build on other `mountaya:` message types.* They are internal, and the embed ignores them from another origin. The public ones are `mountaya:setItinerary`, `mountaya:ready`, `mountaya:requestSessionToken` and `mountaya:setSessionToken`.
- *Never post `mountaya:setSessionToken` to `"*"`.* It carries a credential: post it to `https://app.mountaya.com` alone, and answer only a `mountaya:requestSessionToken` whose `event.origin` is that origin.

## Live documentation

- Overview and quickstart: https://docs.mountaya.com/en/map-publishing/ and https://docs.mountaya.com/en/map-publishing/quickstart/
- Every parameter: https://docs.mountaya.com/en/map-publishing/parameters/
- Events: https://docs.mountaya.com/en/map-publishing/events/
- React recipes (an itinerary switcher, a bounds-driven layout): https://docs.mountaya.com/en/map-publishing/examples/
- Product page: https://www.mountaya.com/en/publishing/
