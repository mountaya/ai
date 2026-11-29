# Tile API routes, parameters and the overlay catalog

Read this before writing a specification or tile URL. The route list, overlay slugs and zoom ranges are a snapshot of contract `v0.10.0` taken 2026-11. Verify them against https://docs.mountaya.com/en/apis/tiles/reference/ before relying on a slug or a number.

## Contents

1. [Routes](#routes)
2. [The specification response](#the-specification-response)
3. [What each credential draws](#what-each-credential-draws)
4. [Query parameters](#query-parameters)
5. [Overlay catalog](#overlay-catalog)
6. [Timestamps](#timestamps)
7. [Caching and counting](#caching-and-counting)
8. [Traps to avoid](#traps-to-avoid)

## Routes

All under `https://tiles.mountaya.com`. A publishable-key request from your own pages needs the `tiles` scope; one from Mountaya's own hosted embed is checked against `publishing` instead, and a share token carries no scope.

| Family | Specification | Tiles | Source layers in the tile |
| --- | --- | --- | --- |
| Overlays | `/v1/overlays/{overlay}/specification` | `/v1/overlays/{overlay}/{z}/{x}/{y}` | Per overlay. Read them from the specification |
| Itineraries, all of the organization's | `/v1/itineraries/specification` | `/v1/itineraries/{z}/{x}/{y}` | `itinerary_lines`, `itinerary_points` |
| One itinerary | `/v1/itineraries/{itinerary_id}/specification` | `/v1/itineraries/{itinerary_id}/{z}/{x}/{y}` | `itinerary_lines`, `itinerary_points` |
| One collection | `/v1/collections/{collection_id}/specification` | `/v1/collections/{collection_id}/{z}/{x}/{y}` | `fills` for zones, `itinerary_lines`, `itinerary_points` |
| Zones, all of the organization's | `/v1/zones/specification` | `/v1/zones/{z}/{x}/{y}` | `fills` |

The layer catalog and the base map:

| Route | Answers |
| --- | --- |
| `/v1/tile-layers` | The layer catalog: terrains, the elevation raster, the overlay groups, the itinerary and zone layers. Under a key or a share token, only the overlays the organization's allowlist admits |
| `/v1/terrains/{terrain}/{variant}/style` | A terrain rendition (`light` or `dark`) as a MapLibre style document, every address in it the Tile API's. Not wrapped in `data` |
| `/v1/terrains/{terrain}/{variant}/tiles.json`, `/v1/terrains/{terrain}/{variant}/{z}/{x}/{y}` | A raster rendition's TileJSON and tiles |
| `/v1/terrains/{terrain}/{variant}/sprites/{sprite_file}` | The style's sprites |
| `/v1/terrains/{terrain}/{variant}/sources/{terrain_source}/{z}/{x}/{y}` | The tiles of a style's sources. A source the rendition's style does not name answers `404` |
| `/v1/terrains/{terrain}/{variant}/glyphs/{fontstack}/{glyph_range}` | The style's glyphs. A font the rendition's style does not name answers `404`, the renderer's default fonts excepted |
| `/v1/elevation/tiles.json`, `/v1/elevation/{z}/{x}/{y}` | The elevation raster (`raster-dem`) and its tiles |

Read each address from the catalog (`terrains[].variants.<variant>.style.url`, `elevation.url`) rather than writing it. A renderer fetches the style's sources, sprites and glyphs itself and cannot set a header, so add the key to each Tile API request in `transformRequest`. The terrain routes take an overlay tile's credentials, draw the same base map for every caller, are recorded under the resource type `terrain`, are never counted toward the per-minute limit or the monthly allowance, and are held to neither the zoom bounds nor the boundaries. `@mountaya/client` binds `getTileLayers` and no method for the terrain routes, which are addresses handed to a renderer.

- An unknown overlay, itinerary or collection answers `404`, and so does one the credential may not view.
- `z` accepts 0 to 22 on every route. What refuses a structurally valid `z` is the organization's zoom-bounds safety rule, with a `400`.
- A path written other than in its canonical form, with a trailing slash or an empty or dot segment, answers `308` to the canonical path for `GET` and `HEAD`, query string kept, before the credential is read. Any other method is answered as on the canonical path: a write `405` before the credential is read, and an `OPTIONS` that is not a preflight `405` after it.
- Every route takes `HEAD` beside `GET`, answered with the headers the `GET` would carry, limited as the `GET` is and never counted as usage.
- `@mountaya/client` binds a method for each specification route (`mountaya.tiles.getOverlaySpecification`, `getItinerarySpecification` and so on) and none for the tile routes, which are URL templates.

`itinerary_points` holds waypoints and the derived start and end markers. Every point feature carries `icon` and `color`. Zone features carry `id`, `name`, `level` (`info`, `warning`, `danger`, `resolved`), `mode`, `is_private` and, when set, `start_at` and `end_at` as Unix seconds.

## The specification response

```json
{
  "data": {
    "sources": [
      {
        "id": "fc79978a-0e9c-4491-a5e4-b0de35a8b508",
        "type": "vector",
        "attribution": "<a href=\"https://mountaya.com/\" target=\"_blank\">&copy; Mountaya</a>",
        "tiles": ["https://tiles.mountaya.com/v1/zones/{z}/{x}/{y}"],
        "zoom_min": 5,
        "zoom_max": 18,
        "layers": []
      }
    ]
  }
}
```

| Field | Notes |
| --- | --- |
| `sources[].id` | Opaque string. First argument of `addSource`, and the `source` of each layer |
| `sources[].type` | `vector`, `raster` or `raster-dem` |
| `sources[].tiles` | URL templates with `{z}`, `{x}`, `{y}` intact. No credential in them |
| `sources[].size` | Raster tile edge in pixels, for `tileSize`. Absent on vector sources |
| `sources[].zoom_min`, `zoom_max` | Where the map should ask for this source's tiles |
| `sources[].attribution` | HTML to display. Mountaya for a resource source, the data provider for an overlay |
| `layers[].id`, `type`, `source`, `source_layer` | One `addLayer` call each, in paint order |
| `layers[].paint`, `layout` | The styling. Either can be `null`: pass `?? {}` |
| `layers[].filter`, `legend`, `key` | Optional. `legend` carries what a legend UI needs |
| `layers[].zoom_min`, `zoom_max` | Where the layer is drawn. Can reach deeper than its source |

A specification served to a publishable key reports every zoom range already narrowed to the organization's zoom bounds, so a map that follows it only asks for tiles the organization serves.

## What each credential draws

| The request carries | Aggregate tiles (`/v1/itineraries/...`, `/v1/zones/...`) | Single-resource tiles | Content |
| --- | --- | --- | --- |
| A share token | Nothing. The tile is empty | The itinerary or collection the token names | Published |
| A publishable key alone | The organization's public itineraries and zones, each published | The organization's itinerary or collection, public or private, plus another organization's public one | Published |
| A publishable key and a session token minted without `user_id`, whatever its surface | As a publishable key alone | As a publishable key alone | Published |
| A publishable key and a session token naming a member | The organization's itineraries and zones, public and private | Same as above | The organization's draft. Another organization's content stays as published |

- A zone is published as an itinerary is, and is public or private independently of that. Zone tiles draw only the key's own organization's zones: under a key alone, or a session token minted without `user_id`, its public zones as last published; with a session token naming a member, its drafts, private and unpublished zones included. There is no tile of one zone alone.
- A collection tile draws the members the same credential could list. Under a key alone that is the organization's public itineraries and public zones, as last published. Under a collection's share token it is the collection's itineraries and zones, as last published, whatever their privacy.
- Another organization's public collection is reachable and its specification is served, but its tile draws nothing.
- Overlays sit outside this model: every credential that reaches an overlay draws the same one. A share token reaches the overlays its organization's allowlist admits.

## Query parameters

| Parameter | Routes | Effect |
| --- | --- | --- |
| `timestamp` | Overlay tiles, collection tiles, zone tiles | See [Timestamps](#timestamps) |
| `surface` | Itinerary tiles (all and one), collection tiles, zone tiles | `published` is the only accepted value. It narrows a request that would be served the draft to the published snapshot. Any other value is a validation error |
| `revision` | One-itinerary tiles | An opaque change token from the collaboration event stream. It never changes what is drawn, only how long the response may be cached |
| `with_itineraries`, `with_zones` | Collection specification and tiles | Whether that layer is part of the answer. Absent, the organization's own default applies. The organization's safety rules can switch a layer off but never on |
| `itinerary_id` | Collection tiles | Narrows the collection to one itinerary |
| `organization_id` | Overlay specification and tiles | The organization a map draws its overlays for. Under a key or a share token it may name only the credential's own organization, any other being a `403`, and it changes nothing but being echoed in the specification's URL templates. Omit it |

Use `surface=published` whenever a map built with a session token is shown to someone other than the itinerary's own editors.

## Overlay catalog

| Slug | Group | Source type | Varies with `timestamp` |
| --- | --- | --- | --- |
| `pois` | Terrain enrichment | vector | No |
| `hillshade` | Terrain enrichment | raster-dem | No |
| `temperature-actual` | Weather | vector | Yes |
| `temperature-perceived` | Weather | vector | Yes |
| `temperature-soil` | Weather | vector | Yes |
| `visibility` | Weather | vector | Yes |
| `humidity` | Weather | vector | Yes |
| `wind` | Weather | vector | Yes |
| `steepness` | Surface | raster | No |
| `aspectslope` | Surface | raster | No |
| `snowdepth` | Snow | vector | Yes |
| `snowfall-daily` | Snow | vector | Yes |
| `snowfall-hourly` | Snow | vector | Yes |

The live list, with each overlay's `slug`, is what `GET https://tiles.mountaya.com/v1/tile-layers` (`getTileLayers`) returns under the `tiles` scope: under a key or a share token it lists only the overlays the organization's allowlist admits. The Map Studio API's `GET https://api.mountaya.com/v1/layers` answers the same catalog under `publishing`.

Every overlay starts at zoom 7. The layer ceiling is 18 for the weather and snow overlays, 14 for hillshade, and 22 for `steepness`, `aspectslope` and `pois`. The sources of `steepness` and `aspectslope` stop at 14 and that of `pois` at 15: the map overzooms past it. Read the exact `zoom_min` and `zoom_max` of each source and layer from the specification rather than from these figures.

## Timestamps

`timestamp` is an RFC 3339 date-time such as `2026-09-04T12:00:00Z`.

| Route | When absent | When present |
| --- | --- | --- |
| Overlay tiles | Now | The overlay is drawn for that instant, rounded down to the hour in UTC |
| Collection tiles | Now: only zones active now are drawn | Only zones active at that instant |
| Zone tiles | No filter: every zone, whatever its validity window | Only zones active at that instant |

- The accepted window is 3 days into the past to 6 days into the future, measured when the request arrives. Outside it: `400` naming `timestamp`.
- Only the weather and snow overlays change with the instant. A static overlay is drawn the same whatever is sent, but a malformed or out-of-window value is still a `400`.
- On a time-varying overlay, an instant more than 15 minutes from now answers `403` unless the organization's `with_overlays_control` safety rule allows it. That rule governs the time cursor alone: it never hides an overlay the allowlist admits.
- A different instant is a different set of tiles. Update the source's tile URLs, or re-add the source, when a time selector changes.

## Caching and counting

- Responses to a publishable-key request generally carry `Cache-Control: public, max-age=300`. Read the header rather than assuming it. A shared cache may serve such a tile for up to those 5 minutes after an itinerary is unpublished or a share link rotated, while Mountaya answers the next request it receives accordingly.
- A one-itinerary tile of a draft requested with a `revision` token may be cached for good (`private, max-age=31536000, immutable`): change the token when the itinerary changes. A published snapshot is never `immutable`, token or not: a public one is `public, max-age=300`, a private one `private`.
- Every tile served is recorded as the organization's usage, under the surface it comes from, and only its own clients' and its hosted embed's count. A tile requested with a publishable key from your own pages or servers, with no session token or one minted for `api`, is `api` usage, counted per tile toward the rate limit and the monthly allowance. A tile drawn by Mountaya's hosted embed is `embedding` usage, recorded apart and counted as `api` is. A tile drawn by an Embedded Studio on its `studio-embedded` session (`studio-embedded`, while the organization holds Embedded Studio), through a share link (`share`, for the organization that owns the link) or by Map Studio in Mountaya's web application (`studio-online`) is recorded apart and never counted. The base map is the exception on every surface, the hosted embed's included: every terrain route's answer (styles, source tiles, sprites, glyphs, elevation tiles) is recorded under the resource type `terrain`, never counted toward the rate limit or an allowance, and held to 6,000 a minute per client IP address alone, so a spent allowance never refuses it. A specification, the layer catalog and a `HEAD` are never recorded as usage, served or refused, though all three count toward the rate limit.
- The organization holds a monthly allowance on the Tile API, 2,000,000 tiles by default, unless its agreement sets another figure or leaves it unlimited. Once it is spent, every request of the organization's own clients and of its hosted embed but the base map's answers `429` with `Retry-After`, the seconds until the organization's next billing period begins. A share link and a `studio-embedded` session are never refused for it.
- Before the organization's limit, a key sent without a session token, or with one minted without `user_id`, the hosted embed's included, is held per client IP address to the larger of 120 a minute and a quarter of that limit, under the policy `"address"`. "Per client IP address" counts the requests from one client IP address, an IPv6 address counted by its `/64` prefix. A share token is held to 600 a minute per client IP address (`"address"`), then 60,000 a minute across every link of the organization that owns it (`"share"`), and a `studio-embedded` session to 6,000 a minute per member, or per address for one minted without `user_id`, then 60,000 per organization.
- Every answer the limits weighed, under a key or a share token, carries the `RateLimit-Policy` and `RateLimit` fields, but a tile a shared cache may store, which is the same for every caller, so the fields would show one organization's figures to everyone; a copy a shared cache serves never reaches Mountaya and counts toward no limit. A refusal made before the limits (the credential, the page, the product's `402`, the scope's `403`) carries neither.
- The rate limits, the monthly allowance, those fields and what a `402` means are in the `mountaya-auth` skill, `references/errors-and-limits.md`.

## Traps to avoid

- Requesting a tile route in a loop. It is a template for the map library.
- Forgetting to append the credential to the templates. The map then requests tiles with no key and every one answers `401`.
- Expecting a key alone, or with a session token minted without `user_id`, to draw a draft, a private zone or a zone never published.
- Passing `surface=draft`. There is no such value.
- Assuming one zoom range for every overlay.
- Sending a bare timestamp with no timezone.
- Using an activity wire slug or a Data API enum value as an overlay slug. Overlay slugs are their own vocabulary.
- Calling a path that is not in the route table. An unpublished path answers `404`.
- Embedding a base-map provider's key, or any third-party base-map URL, for a Mountaya terrain. Draw the terrain style from the Tile API, with your key on its requests.
- Reading the overlay catalog from `api.mountaya.com` with a `tiles`-only key. That route takes `publishing`; read `tiles.mountaya.com/v1/tile-layers` instead.
- Reading a blank embed or share link as a tile bug. Check its tile requests for a `402`, which names a product the agreement does not include, or a `429` whose `Retry-After` runs to the organization's next billing period, a spent monthly allowance, first. A `429` whose `Retry-After` is the rest of the minute, under a share token, is the bound on the client's IP address, named `"address"` in the `RateLimit` field, the bound the organization's links share, named `"share"`, or the address that has had 60 unknown share tokens refused within the minute. Under a key, a short `429` answered where the key's `401` would be is the address that has had too many unknown publishable keys refused.
- MapLibre does not retry a `429`. If tiles are wired by hand, handle it in your own request layer.
