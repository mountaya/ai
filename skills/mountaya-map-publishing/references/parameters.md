# Iframe parameters

Read this before writing or editing an embed URL. Parameters and built-in defaults are a snapshot taken 2026-10. Verify against https://docs.mountaya.com/en/map-publishing/parameters/ before relying on a default.

## Contents

1. [How a value is resolved](#how-a-value-is-resolved)
2. [Credentials](#credentials)
3. [Content](#content)
4. [Display and camera](#display-and-camera)
5. [Viewer preferences](#viewer-preferences)
6. [Controls and panels](#controls-and-panels)
7. [Allowlists](#allowlists)
8. [Traps to avoid](#traps-to-avoid)

## How a value is resolved

1. The URL parameter, when set.
2. Otherwise the organization's default for that field.
3. Otherwise the built-in default listed below.

The organization's safety rules cap the result, whatever the three say: a capability they turn off for embeds, the elevation chart, the profile analysis, an overlay or the overlay time control, stays off whatever the URL or the organization's default asks for. Booleans take the text values `true` or `false`. Everything is a query parameter except `view`, which is a fragment.

## Credentials

| Parameter | Required | Value |
| --- | --- | --- |
| `publishable_key` | Yes | A publishable key carrying the `publishing` scope. Without a resolvable key the embed renders a loader, not a map |
| `session_token` | Only when the organization enforces session tokens | A `sess_` token minted on a server. It may be left out: the embed then asks the framing page for one with `mountaya:requestSessionToken` and waits for the answer, for at most 10 seconds, before it reads anything under the key. A token given here is sent until the page first answers, and the embed then reads everything again with the answer, the base map included, so one that expired before the embed loaded blanks it only until then (see `SKILL.md`) |

## Content

| Parameter | Value |
| --- | --- |
| `itinerary_id` | The itinerary to display |
| `collection_id` | A collection: the map renders its public itineraries and its public zones, each as last published, so an itinerary or a zone never published draws nothing. Alone for the whole collection, or with `itinerary_id` to open it focused on one itinerary |
| `activity` | The activity context, as a kebab-case slug such as `hiking-and-trail` |

Whether a collection draws its itineraries and its zones is an organization setting, `with_collection_itineraries` and `with_collection_zones`, and no query parameter asks for them. No parameter shows a zone on its own.

## Display and camera

| Parameter | Built-in default | Value |
| --- | --- | --- |
| `terrain` | `topo` | The basemap slug |
| `terrain_variant` | `light` | `light` or `dark` |
| `segments_color` | none | One hex color for every segment, the start and end markers and the profile bands. Waypoint markers keep their own colors |
| `with_access_restrictions` | `true` | `true` or `false`: whether the route's restricted stretches, from a private track to a way closed to everyone, are drawn as stripes with a warning icon per kind, from the zoom the waypoints show at. No safety rule caps it |
| `overlay` | none | One overlay to show on load, by slug such as `temperature-actual` |
| `enrichments` | none | Enrichment overlays to stack on load, by slug such as `hillshade`. Repeat the parameter for several |
| `time_offset` | now | Forecast time for weather and snow overlays, in minutes from the viewer's clock. Negative is the past. Clamped to roughly 71 hours back and 6 days forward |
| `view` | none | `#view=zoom/lat/lng` or `#view=zoom/lat/lng/bearing/pitch`. The embed rewrites it as the viewer moves, so a copied URL keeps the camera |

`segments_color` is the one parameter where empty differs from absent: omitted, the organization's default applies; written as `segments_color=` with no value, each segment keeps its own color even when the organization sets one.

`time_offset` is relative on purpose. A link to "+6 days" means six days from whoever opens it. The Tile API's `timestamp` is the absolute form.

Overlay slugs are listed in the `mountaya-tile-api` skill (`references/endpoints.md`) and at https://docs.mountaya.com/en/map-publishing/parameters/#overlay-slugs.

## Viewer preferences

| Parameter | Values |
| --- | --- |
| `preferred_language` | `en`, `fr`, `es`, `it`, `de`, `zh`, `ja` |
| `preferred_theme` | `light`, `dark` |
| `preferred_unit_length` | `metric`, `imperial` |
| `preferred_unit_pace` | `per-time` (a speed), `per-distance` (a pace) |
| `preferred_unit_slope` | `degrees`, `percentage` |
| `preferred_unit_temperature` | `celsius`, `fahrenheit` |

These set the initial preferences. The viewer can change them when the preferences control is shown.

## Controls and panels

| Parameter | Built-in default | Shows |
| --- | --- | --- |
| `with_navigation_control` | `true` | Zoom and compass, never geolocation: an embed never asks a visitor for their location |
| `with_preferences_control` | `true` | Units (distance, travel rate, slope, temperature) and language. Never the theme: the embed keeps the publisher's `preferred_theme` |
| `with_overlays_control` | `false` | The overlay time cursor, forecast and history beyond 15 minutes. It never shows or hides the layers control |
| `with_download_control` | `false` | Download of the itinerary as GPX, FIT, TCX, GeoJSON, KML, KMZ or CSV |
| `with_directions_control` | `false` | The stored turn-by-turn directions of the routed segments, to read, print or download as a PDF. It computes no route |
| `with_streetview_control` | `false` | Street view |
| `with_profile_characteristics` | `true` | The row of key figures above the chart |
| `with_profile_elevation` | `true` | The elevation profile chart. Stays off when the organization's safety rule turns it off |
| `with_profile_analysis` | `false` | The surface and way-type bars under the chart, plus the readout's surface, way type, trail difficulty, slope and aspect. Stays off when the organization's safety rule turns it off |
| `with_profile_pace_control` | `true` | A field where a visitor enters their own pace and reads the itinerary re-timed. Nothing is saved |

The four profile parameters depend on each other:

| Parameter | Needs |
| --- | --- |
| `with_profile_characteristics` | Nothing |
| `with_profile_elevation` | Nothing |
| `with_profile_analysis` | `with_profile_elevation` |
| `with_profile_pace_control` | `with_profile_elevation` and `with_profile_characteristics` |

## Allowlists

| Parameter | Value |
| --- | --- |
| `with_overlays` | The overlays the layers control offers. Repeat for several: `?with_overlays=hillshade&with_overlays=steepness`. Capped by the organization's overlay allowlist |
| `with_terrains` | The basemaps the layers control offers. Repeat for several |

Omitted, the organization's default allowlist applies. Confirm with the user before setting either, or `overlay`, or `enrichments`: each enabled layer loads its own tiles.

## Traps to avoid

- Writing `view` as a query parameter, or placing a query parameter after it.
- Passing an activity as `HIKING_AND_TRAIL`, or without its hyphens. The iframe takes `hiking-and-trail`.
- Passing a list as one comma-separated value. Repeat the parameter.
- Turning on `with_profile_analysis` with `with_profile_elevation` off. The bars need the chart.
- Reading `with_overlays_control` as the switch for the layers control. It governs the overlay time cursor alone; the overlays offered follow `with_overlays` and the terrains `with_terrains`.
- Passing `time_offset` in hours or as a timestamp. It is minutes, relative to the viewer.
- Adding the `tiles` scope to the key "to be safe". The iframe needs `publishing` only.
- Leaving the organization's allowed domains empty and expecting the iframe to load on your site. It loads only on a listed site.
- Assuming a default listed here applies. The organization's own default comes first, and its safety rules cap both.
