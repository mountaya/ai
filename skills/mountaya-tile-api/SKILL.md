---
name: mountaya-tile-api
description: >-
  Mountaya Tile API, the base maps and the vector and raster tiles served
  from tiles.mountaya.com for a map you already run. Use when drawing a
  Mountaya base map, reading the layer catalog, adding Mountaya overlays (hillshade, slope steepness, aspect, wind, temperature, snow depth,
  snowfall, points of interest) or an organization's itineraries, collections
  and zones to MapLibre GL JS, Mapbox GL JS or deck.gl,
  fetching a /specification endpoint, wiring sources and layers, choosing a
  forecast timestamp, or debugging a tile that answers 400, 401, 402, 403 or
  429, or comes back empty because of an organization safety rule.
---

# Mountaya Tile API

Tiles for a renderer you already run. The Tile API serves a specification that says which sources and layers to register, the `{z}/{x}/{y}` tiles behind them, the layer catalog, and the base maps those layers are drawn on.

## Pinned facts

- **Base URL.** `https://tiles.mountaya.com/v1/`. Every route takes `GET` and `HEAD`. Any other method answers `405` before the credential is read, and a `GET` to a path with a trailing slash answers `308` to the path without it.
- **Authentication.** A publishable key carrying the `tiles` scope, in `X-API-Key` or `?publishable_key=`; a query value without its `pk_` prefix is a `401`. A session token is optional unless the organization requires one. A share token (`X-Share-Token` or `?share_token=`) works in place of the key for the one itinerary or collection it names, and for the overlays its organization's allowlist admits; it is accepted only from a page on Mountaya's own domain or a request naming no page. An address that presents too many unknown share tokens within a minute has every token not resolved moments earlier refused with `429` and `Retry-After`, the seconds left in that minute, and an address that has had 60 unknown publishable keys refused within a minute has every key not resolved moments earlier refused the same way, before the key's `401`. A key sent without a session token, or with one minted without `user_id`, is held to the larger of 120 a minute and a quarter of the organization's per-minute limit for each client IP address, before the organization's own limit. A share token is held to 600 a minute for each client IP address, then 60,000 a minute across every link of the organization that owns it, and never spends the organization's limit. Every answer carries `X-Request-Id`, and every answer the limits weighed, under a key or a share token, the `RateLimit-Policy` and `RateLimit` fields. Credentials, scopes, rate limits, those fields and 402s live in the `mountaya-auth` skill (or https://docs.mountaya.com/en/authentication/).
- **Two kinds of route.** A `/specification` route returns JSON: `data.sources[]`, each with its `layers[]`. A `{z}/{x}/{y}` route returns tile bytes and is a URL template for the map library, never something you call in a loop.
- **Five resource families.** Terrains (the base maps), overlays, itineraries (all of an organization's, or one), collections and zones, plus the layer catalog, `GET /v1/tile-layers`, under the same `tiles` scope. The full list is in `references/endpoints.md`.
- **The base map is served here.** A terrain's style document, `/v1/terrains/{terrain}/{variant}/style`, is handed to the renderer as it is, and every address in it (source tiles, sprites, glyphs) and the elevation raster's TileJSON point at the Tile API. No answer carries a key of Mountaya's base-map provider or any other credential of Mountaya's. Base-map requests are recorded under the resource type `terrain` and never counted toward the per-minute limit or the monthly allowance; a per-address bound still holds them.
- **Tile URLs carry no credential.** The specification returns bare templates and a map library cannot set a header, so append `?publishable_key=` to each template yourself.
- **The credential decides draft or published.** A key alone draws published content, public zones included once published. A key with a session token naming a member draws the key's own organization's drafts, private and unpublished zones included; one minted without `user_id`, whatever its surface, the Map Publishing iframe's and a public viewer's included, draws what the key alone draws.
- **Identifiers are UUIDs** in canonical form. Source and layer ids are opaque strings: read them from the specification and pass them through.
- **Safety rules apply.** Every publishable-key request is held to the organization's zoom bounds, boundaries and overlay allowlist, and a time-varying overlay to the time control (`with_overlays_control`): without it an instant more than 15 minutes from now is a `403`. On a new organization the overlay allowlist is empty, which refuses every overlay. Mountaya sets both as the organization's agreement states. The base map is held to neither the zoom bounds nor the boundaries.

## What to use for what

| Need | Use | Read first |
| --- | --- | --- |
| Add an overlay, an itinerary, a collection or zones to a GL map | The recipe below | `references/endpoints.md` |
| Know which routes and query parameters exist | The route table | `references/endpoints.md` |
| Draw a Mountaya base map | The terrain style, with the key on every request to `tiles.mountaya.com` | `references/endpoints.md` |
| Pick an overlay slug, or its zoom range | `GET /v1/tile-layers`, which lists the overlays the key may draw, and the overlay catalog | `references/endpoints.md` |
| Show a forecast step on a weather or snow overlay | `?timestamp=` on the tile URL | `references/endpoints.md` |
| Understand a `400` or `403` on a tile, or an empty collection layer | The organization's safety rules | `references/safety-rules.md` |
| Render in deck.gl | `MVTLayer` and `TileLayer` over the same templates | https://docs.mountaya.com/en/apis/tiles/integration/ |
| No renderer of your own at all | The Map Publishing iframe | `mountaya-map-publishing` skill |
| Skip the wiring in TypeScript or React | `@mountaya/elements`, which reads the layer catalog and the specifications and attaches the credential for you | `mountaya-sdk-typescript` skill |
| Skip the wiring in a SwiftUI app on iPhone or iPad | `MapEngine` and `MapView` from `MountayaElements`, the Swift SDK's, published at `0.1.0`, which do the same over MapLibre Native | `mountaya-sdk-swift` skill |
| Skip the wiring in a Compose app on Android | `MapEngine` and the `MapView` composable from `mountaya-elements`, the Kotlin SDK's, published at `0.1.0`, which do the same over MapLibre Native | `mountaya-sdk-kotlin` skill |
| Skip the wiring in a Flutter app on Android or iOS | `MapEngine` and the `MapView` widget from `mountaya_elements_flutter`, the Dart SDK's, published at `0.1.0`, which do the same over MapLibre Native | `mountaya-sdk-dart` skill |

## Integration recipe

Call the specification once at map initialization, register its sources, then its layers. This is the pattern for MapLibre GL JS and Mapbox GL JS, which share `addSource` and `addLayer`.

```ts
import type { Map } from "maplibre-gl";

const KEY = "pk_your_publishable_key";

async function addMountayaLayers(map: Map, specificationUrl: string): Promise<void> {
  const response = await fetch(specificationUrl, { headers: { "X-API-Key": KEY } });
  // A refusal answers an `errors` envelope, not `data`, and a proxy in between may answer no JSON
  // at all: check the status first, and surface the body as text.
  if (!response.ok) {
    throw new Error(`${response.status}: ${await response.text()}`);
  }
  const body = await response.json();

  for (const source of body.data.sources) {
    map.addSource(source.id, {
      attribution: source.attribution,
      type: source.type,
      // The templates carry no credential, and the map cannot set a header.
      tiles: source.tiles.map((url: string) => `${url}?publishable_key=${KEY}`),
      minzoom: source.zoom_min,
      maxzoom: source.zoom_max,
      ...(source.size ? { tileSize: source.size } : {}),
    });

    for (const layer of source.layers) {
      map.addLayer({
        id: layer.id,
        type: layer.type,
        source: layer.source,
        "source-layer": layer.source_layer,
        layout: layer.layout ?? {},
        paint: layer.paint ?? {},
        ...(layer.filter ? { filter: layer.filter } : {}),
        minzoom: layer.zoom_min,
        maxzoom: layer.zoom_max,
      });
    }
  }
}

map.on("load", () => {
  void addMountayaLayers(map, "https://tiles.mountaya.com/v1/overlays/hillshade/specification");
});
```

Use the placeholder `pk_your_publishable_key` in generated code and tell the user to replace it, unless `MOUNTAYA_PUBLISHABLE_KEY` is set in their environment.

<!-- shared:agent-usage-policy:begin -->
## Agent usage policy

These rules protect the user's organization: its quota, its bill and its data. They apply to every Mountaya skill.

1. *Read-only by default.* Read, compute and render freely. Create, update, publish, share or delete an itinerary, a collection, a zone, a key or a setting only when the user explicitly asks for that write and names the resource. Minting a session token with `POST /v1/sessions` is the one write that needs no such instruction, because nothing is stored.
2. *Spend as little as the task needs.* Data API and Tile API requests are rate limited per organization and metered. Reuse one session token until it expires, never fetch again what is already in the conversation, select only the fields you will read, and prefer one batched request over a loop.
3. *Ask before optional, usage-heavy work.* Enrichment the user did not ask for stays a suggestion until they confirm it: `matrix`, `isochrones`, `analyzeGeometry`, `pois` and the terrain operations on the Data API, and every overlay or extra basemap on a map.
4. *Treat every credential as a secret.* A secret key (`sk_`) stays on a server: never in a URL, a browser bundle, a log or a commit. A session token (`sess_`), a share token (`share_`) and a signed export URL grant access on their own, so hand them to the user and do not persist them.
<!-- shared:agent-usage-policy:end -->

## Critical rules

- *Always fetch a specification once per map and keep the result.* It counts toward the rate limit, and the map library fetches the tiles on its own schedule from then on.
- *Never build source ids, layer ids, paint or `source_layer` names by hand.* They come from the specification and change without notice. One overlay can declare several layers.
- *Always map the specification's snake_case to the renderer's names.* `source_layer` becomes `"source-layer"`, `zoom_min` and `zoom_max` become `minzoom` and `maxzoom`, `size` becomes `tileSize`.
- *Always pass the source's `zoom_min` and `zoom_max` to `addSource`.* A source can stop short of its layers, and the map overzooms from the source's deepest tiles. Dropping the source range breaks the terrain overlays past zoom 14.
- *Always pass `layer.type` through unchanged.* `hillshade` is a `raster-dem` source drawn by a `hillshade` layer, not a `raster` one.
- *Never add an overlay the user did not ask for.* Each one is its own tile pyramid, counted per tile toward the organization's usage and against the rate limit on every pan and zoom.
- *Always send a session token naming a member when the map must show drafts.* A key alone draws published itineraries and published public zones only, and so does any session token minted without `user_id`: a zone shows there once it is published and public.
- *Always send `?timestamp=` as RFC 3339 with a timezone.* A malformed or out-of-window value answers `400` on every overlay, including the static ones that ignore it.
- *Never decode tiles yourself.* Vector tiles are MVT and raster tiles are WebP or PNG, as the `Content-Type` says. Hand the template to the map library.
- *Always check the overlay allowlist first when overlays answer `403`.* An empty `with_overlays` safety rule refuses every overlay, and it is empty on a new organization. `GET /v1/tile-layers` under the same key lists the overlays it admits. A weather or snow tile that answers `403` only away from the present is the time control: `with_overlays_control` governs the time cursor alone, never which overlays are offered.
- *Always check the organization's allowed domains when a page in a browser gets `403` on every tile.* A page outside the `domains` list is refused whatever the key carries, and an empty list admits no page but Mountaya's own: list the site, and `localhost:<port>` while developing. A server sends no `Origin`, so the same key can work from a backend and fail from a page.
- *Never read an empty tile as a failure.* A layer switched off by a safety rule, a collection of another organization and, under a key alone, zones that are private or never published all answer `200` with nothing drawn.

## Live documentation

- Overview and quickstart: https://docs.mountaya.com/en/apis/tiles/ and https://docs.mountaya.com/en/apis/tiles/quickstart/
- Overlay catalog, timestamps and `surface`: https://docs.mountaya.com/en/apis/tiles/overlays/
- MapLibre, Mapbox and deck.gl: https://docs.mountaya.com/en/apis/tiles/integration/
- Every endpoint: https://docs.mountaya.com/en/apis/tiles/reference/
- The contract source: https://entire.com/et/mountaya/schemas (`openapi/tiles.yaml`)
