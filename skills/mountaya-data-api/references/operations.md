# Data API operations: arguments, bounds and reading rules

Read the section for an operation before writing a query for it. Bounds and defaults are a snapshot of contract `v0.10.0` taken 2026-11. The schema states every one of them in its field descriptions, so confirm with `python3 scripts/introspect.py` or https://docs.mountaya.com/en/apis/data/explorer/ before relying on a number.

## Contents

1. [Shared argument rules](#shared-argument-rules)
2. [directions](#directions)
3. [suggestions](#suggestions)
4. [isochrones](#isochrones)
5. [matrix](#matrix)
6. [geocode and reverseGeocode](#geocode-and-reversegeocode)
7. [pois](#pois)
8. [search](#search)
9. [itinerary](#itinerary)
10. [exportItinerary](#exportitinerary)
11. [analyzeGeometry](#analyzegeometry)
12. [terrainSamples, terrainProfile, terrainGrid](#terrainsamples-terrainprofile-terraingrid)
13. [Keeping usage low](#keeping-usage-low)
14. [Traps to avoid](#traps-to-avoid)

## Shared argument rules

| Argument | Rule |
| --- | --- |
| Any coordinate | Exactly two numbers, longitude between -180 and 180, latitude between -90 and 90 |
| `speed` (`directions`, `suggestions`, `isochrones`, `analyzeGeometry`) | km/h, a finite number greater than 0: NaN and Infinity are `VALIDATION_FAILED` at `["input", "speed"]`. On `directions`, `suggestions` and `analyzeGeometry` it replaces the activity's level-ground pace and rescales duration only: the route and its distance do not change. On `isochrones` it changes the polygon: see that section |
| `bbox` (`geocode`, `pois`, `search`) | `[minLongitude, minLatitude, maxLongitude, maxLatitude]`, each minimum strictly below its maximum, at most 90 degrees per axis |
| `limit` | 1 to 50 everywhere it exists |
| `language` | Only `EN` and `FR` are localized. Any other value reads English |
| An itinerary `id` | A UUID in canonical form. The nil UUID is refused |

A violated bound is `VALIDATION_FAILED` under `200 OK`, with the field at `errors[].extensions.path`. An input is checked in stages, so correct what was reported and send again: a refused `speed` can hide a refused waypoint.

## directions

A route through an ordered list of waypoints.

```graphql
{
  directions(input: { activity: HIKING_AND_TRAIL, waypoints: [[6.8712, 45.9231], [6.9271, 45.9822]] }) {
    routes {
      distance duration summary avoidance geometry
      elevation { ascent descent altitude { min max } }
      analysis { advisories { tollway restrictedAccess } }
    }
  }
}
```

| Argument | Bound |
| --- | --- |
| `activity` | Required |
| `waypoints` | 2 to 45. The straight-line polyline through them is at most 100 km, measured on the waypoints as given |
| `speed` | Optional, greater than 0 |
| `avoid` | Optional list of `TOLLWAY`, `RESTRICTED_ACCESS` |

- `summary` is a one-line string such as `9.0 km, ~2h40m, +277m / -56m elevation, 67% path, 12% track, 8% road.`
- `analysis.advisories` reports `tollway` and `restrictedAccess` as booleans, with `tollwayInfo` and `roadAccessInfo` giving the coordinate index ranges. Restricted means private, destination-only, customers, delivery, permit or forbidden. Permissive ways do not count.
- `avoid` costs a second routing pass only when the first route crosses a named hazard. Read `avoidance` on each route:

| `avoidance` | Meaning |
| --- | --- |
| `NOT_REQUESTED` | No `avoid` list was given |
| `NOT_NEEDED` | Nothing named was crossed, so nothing was re-routed |
| `APPLIED` | The route returned is the re-routed one. Up to about 10 km of hazardous way is excluded, so a longer hazard can still be crossed, and a different hazard can appear |
| `NO_ROUTE` | No route survived the exclusion. The original route is returned and still crosses the hazard. Usually a waypoint sits on the hazardous way. When the re-route failed on Mountaya's side instead, an `INTERNAL_ERROR` entry sits in `errors` beside the route, and the request is recorded as a failure |

- For `SKI_TOURING`, `CROSS_COUNTRY_SKIING` and `SNOWSHOE_WALKING`, `avoidance` is always `NOT_NEEDED`: those routes carry no per-stretch hazard data, so the advisories alone say what is crossed.
- `steps` index the same coordinate array as the analysis ranges. `fromIndex` and `toIndex` are inclusive.
- Of the routing engine's refusals, only three are yours to fix: a point no routable way reaches and waypoints no route connects, both `VALIDATION_FAILED` at `["input", "waypoints"]`, and waypoints within the 100 km bound that the engine still measures past it, `VALIDATION_FAILED` at `["input"]` with the engine's own message in English. Every other failure of the engine is `INTERNAL_ERROR`: retry it, never change the request for it.

## suggestions

Loop or point-to-point candidates shaped to a target distance.

```graphql
{
  suggestions(input: { activity: HIKING_AND_TRAIL, start: [6.8712, 45.9231], distance: 20000, candidates: 3 }) {
    routes { seed distance duration summary elevation { ascent descent } geometry }
  }
}
```

| Argument | Bound |
| --- | --- |
| `activity`, `start`, `distance`, `candidates` | Required |
| `candidates` | 1 to 10. No default |
| `distance` | Meters, greater than 0, at most 100 km, the routing engine's own ceiling for a route and for a loop. For point-to-point, at least the straight-line distance from `start` to `end`. Either refusal is `VALIDATION_FAILED` at `["input", "distance"]` |
| `end` | Optional. Omit it for a loop |
| `ascent` | Optional target in meters, 0 or more |
| `points` | 2 to 10, default 5. Higher is rounder. Loops only |
| `seeds` | `include` pins seeds, `exclude` (at most 100) filters them out of fresh candidates |

- Suggested routes never cross a tollway or an access-restricted way. There is no `avoid` input. When no hazard-free candidate exists the query fails with a validation error. Use `directions` when the user wants to go through one deliberately.
- A request no candidate survives is `VALIDATION_FAILED` at `["input", "start"]` only when the routing engine found no routable point or no route for every candidate, and `INTERNAL_ERROR` as soon as one failed on Mountaya's side. A candidate that failed there is asked once more when the time budget allows; one still failing leaves the candidates that survived, with an `INTERNAL_ERROR` entry in `errors` beside them, and the request is recorded as a failure.
- `distance` is a target, not a promise: rank on the returned `distance`.
- A positive `ascent` drops every fresh candidate more than 50% above or below it, so fewer routes than `candidates`, or none, can come back with no error.
- `seeds.include` may hold no more entries than `candidates`, with no repeats. To reproduce a route, pass its `seed` with `candidates: 1` and the same `start`, `end`, `distance` and `points`.

## isochrones

Reachability polygons from one or more locations.

```graphql
{
  isochrones(input: { activity: HIKING_AND_TRAIL, locations: [[6.8712, 45.9231]], range: [1800, 3600], rangeType: TIME }) {
    isochrones { value area reachFactor center geometry }
  }
}
```

| Argument | Bound |
| --- | --- |
| `activity`, `locations`, `range`, `rangeType` | Required |
| `locations` | 1 or 2. Each is placed on the activity's network before any polygon is computed: one no way of the activity lies near (a point in a lake, out at sea) is `VALIDATION_FAILED` at `["input", "locations", i]` |
| `range` | 1 to 6 values, each greater than 0 and at most 7,200 seconds (`TIME`) or 25,000 meters (`DISTANCE`). Several values give concentric polygons |
| `rangeType` | `TIME` (seconds) or `DISTANCE` (meters) |
| `speed` | A finite number greater than 0, and only with `rangeType: TIME`. Paired with `DISTANCE` it is a validation error, not ignored |

A `TIME` budget is measured with the routing engine's own travel-time model, not the terrain-aware model behind `duration` on a route. An isochrone's edge and a route's duration are not interchangeable figures.

`speed` widens or narrows the polygon: the time budget is stretched by the ratio of that pace to the engine's own, 5 km/h on foot and on skis and 20 km/h for `ROAD_CYCLING`. The stretched budget is held to the same 7,200 seconds, so a speed that takes any range value past it is `VALIDATION_FAILED` at `["input", "speed"]`. At 10 km/h on foot, every range value must be at most 3,600 seconds. Any failure of the routing engine after a request passes these bounds, a limit of its own included, is `INTERNAL_ERROR`.

## matrix

Travel time and distance between locations.

```graphql
{
  matrix(input: { activity: RUNNING, locations: [[6.8712, 45.9231], [6.9271, 45.9822], [6.1946, 45.8683]], metrics: [DURATION, DISTANCE], sources: [0] }) {
    durations distances
  }
}
```

| Argument | Bound |
| --- | --- |
| `activity`, `locations`, `metrics` | Required |
| `locations` | 2 to 50, no two more than 20 km apart in a straight line: farther is `VALIDATION_FAILED` at `["input", "locations"]`. A request the routing engine refuses or cannot compute within those bounds is `INTERNAL_ERROR` |
| `metrics` | At least one of `DURATION`, `DISTANCE` |
| `sources`, `destinations` | Optional index lists into `locations`, at most 50 each. Each index must exist. Both default to every location |

A grid comes back only for a metric you requested: selecting `distances` without `DISTANCE` in `metrics` yields `null`. A `null` cell means that pair is unreachable. The costs are the engine's over its whole network, which may cross a ferry, a ford or steps the activity avoids: use `directions` for a route exact to the activity.

## geocode and reverseGeocode

```graphql
{ geocode(input: { query: "Chamonix", limit: 5, layers: [CITY, NATURAL] }) { count places { name label layer category point } } }
{ reverseGeocode(input: { point: [6.8712, 45.9231], radiusMeters: 1000, limit: 3 }) { count places { name label layer point } } }
```

| Query | Argument | Bound |
| --- | --- | --- |
| `geocode` | `query` | Required, 1 to 200 characters after trimming |
| `geocode` | `limit` | Default 10 |
| `geocode` | `focus`, `bbox`, `layers`, `categories` | Optional. `layers` holds at most 10 |
| `reverseGeocode` | `point` | Required |
| `reverseGeocode` | `radiusMeters` | 1 to 5000, default 500 |
| `reverseGeocode` | `limit` | Default **1** |
| `reverseGeocode` | `layers`, `categories` | Optional. `layers` holds at most 10 |

`places` come back in the geocoder's ranking order and carry no relevance score. Keep the order. `categories` filters after `limit` is applied, so it can leave fewer than `limit` results.

## pois

Points of interest inside a box, within a buffer around a line or polygon, or anywhere.

```graphql
{ pois(input: { categories: [HUT, WATER_SOURCE], bbox: [6.80, 45.88, 6.95, 45.99], limit: 20 }) { count pois { name category point elevation tags { key value } } } }
```

| Argument | Bound |
| --- | --- |
| `categories` | Required, 1 to 20 |
| `bbox`, `buffered` | Optional and mutually exclusive: send at most one. With neither, the categories are looked up with no geographic filter, and `[0, 0, 0, 0]` or an empty `bbox` counts as none. Both is `VALIDATION_FAILED` at `["input", "bbox"]` |
| `buffered.geometry` | A GeoJSON `LineString` or `Polygon`, 2 to 10,000 positions, at most 500 km long |
| `buffered.bufferMeters` | 1 to 5000 |
| `limit` | Default 50 |

A buffered area is asked as its bounding box, capped at `limit` before the buffer applies, so a long or diagonal line can return fewer POIs than the area holds. `distanceMeters` on each POI is populated for buffered queries only. It is the straight distance to the geometry's nearest edge, not a routed detour, and `0` for a POI inside a `Polygon` (outside its holes).

A query the geocoder refuses is `INTERNAL_ERROR`, as on `geocode` and `reverseGeocode`: every parameter it is asked with is checked or built by the Data API first.

## search

One full-text search across six targets.

```graphql
{
  search(input: { query: "Chamonix", targets: { places: true, itineraries: true } }) {
    errors { target code message }
    places { count places { name label point } }
    itineraries { count itineraries { id name distance ascent activitySlug isPrivate } }
  }
}
```

| Argument | Bound |
| --- | --- |
| `query` | Required, at most 200 characters. Every target but `pois` needs at least one character |
| `targets` | Required. Six booleans, all defaulting to `false`: `places`, `pois`, `ways`, `itineraries`, `collections`, `zones` |
| `limit` | Default 8, applied per enabled target |
| `focus`, `bbox` | Apply to `places`, `pois` and `ways` |
| `activity`, `verifyWays` | Apply to the `ways` target. `verifyWays` adds latency |
| `pois`, `categories` | Category filters for the `pois` and `places` targets |

- Each enabled target runs on its own. A target that fails leaves its section `null` and adds an entry to the result's `errors`, so one failure never aborts the others. A section is also `null` when its target was not enabled.
- When every enabled target fails, a single one included, the field fails as a whole instead: no result and one error, the refusal of the first target in the order the sections are listed, whatever its code, where every target refused with a `4xx`, and `INTERNAL_ERROR` otherwise. It counts toward neither the monthly allowance nor an invoice, and neither does a request one of whose targets failed on Mountaya's side, which keeps every section that answered. A `ways` target whose `verifyWays` check fails there keeps its section and reports an `INTERNAL_ERROR` entry in `errors`.
- With no target set, the query succeeds, returns nothing and records no usage, so it counts toward neither the monthly allowance nor an invoice, though it still counts toward the per-minute limit.
- `itineraries`, `collections` and `zones` list the key's own organization only. Under a session token naming a member, public and private, as they stand (an itinerary or a zone as its draft); under one minted without `user_id`, what a publishable key alone lists: public itineraries and zones currently published, each as last published, and public collections. Another organization's entities are never listed, and neither is a personal one. Read another organization's public itinerary by id with `itinerary`.
- A collection belongs to an organization, not to a person: every active member sees it, so `isPrivate` on a collection means "members only".
- A feature found by several of `places`, `pois` and `ways` is returned once.

## itinerary

One saved itinerary in full, by id.

```graphql
{
  itinerary(input: { id: "0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21" }) {
    id name activitySlug distance ascent segmentCount
    segments { name position distance duration ascent descent altitude { min max } geometry }
    waypoints { name position point }
    groups { id name color speed }
  }
}
```

- The key's own organization's itinerary, public or private, is served as its current draft under a session token naming a member, and as last published under one minted without `user_id`, as a publishable key alone would read it. Another organization's public itinerary is served as last published.
- An id that does not exist and an itinerary the key may not read both answer `NOT_FOUND`.
- An itinerary of more than 500,000 positions, every position of its segments' geometry, the vias of its routed lines included, plus one per waypoint, is more than one answer carries. It is refused with `PAYLOAD_TOO_LARGE` at `["input"]`, naming none of its fields, in a `200` whose other fields still run. The positions are counted over the whole itinerary before anything is loaded, whatever the selection asks for, so asking for fewer fields does not get past it, and the refusal comes after every other, `NOT_FOUND` included.
- Measured fields are nullable, and zero is a real reading: a flat segment ascends 0 m. `null` means never computed.
- To reason about the ground a saved route covers with `terrainProfile` or `analyzeGeometry`, take the segment's LineString (`segments[].geometry` itself, or the GeometryCollection's LineString member), reduce each position to `[longitude, latitude]`, and send those as `coordinates`, at most 10,000 at a time. Both queries take exactly two numbers per position, and a saved segment's positions carry altitude. Only do so when the user asks.

## exportItinerary

A saved itinerary as a route file. Returns a signed URL, not the bytes.

```graphql
{ exportItinerary(input: { id: "0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21", format: GPX }) { url filename format expiresAt } }
```

| Argument | Bound |
| --- | --- |
| `id`, `format` | Required. `format` is one of `GPX`, `GEOJSON`, `KML`, `KMZ`, `FIT`, `TCX`, `CSV` |
| `variant` | `COURSE` (default) or `ACTIVITY`, for `FIT` and `TCX` only. With any other format it is a validation error |

- The URL names one itinerary in one format, stops working ten minutes after it is minted (`expiresAt` is authoritative) and needs no further authentication. Hand it to the user or fetch it. Do not log it.
- Every download re-checks access, and downloads are rate limited per address (the figure is in the `mountaya-auth` skill, `references/errors-and-limits.md`). The signed URL also gives again, as they are, the refusals a mint gives for the itinerary when they have come to apply since: `402` for a draft whose organization's agreement does not include Map Publishing, and `413` for an itinerary grown past 500,000 positions since the URL was minted. So a `402` or a `413` from a plain fetch of that URL is the export's; the `mountaya-auth` skill says what a `402` means.
- Nothing is stored: no share is created and the itinerary is not changed.
- A personal itinerary, made from an individual account and owned by no organization, is never exported and no URL is minted. It answers `NOT_FOUND` to every key, public or private, like any other itinerary the key may not read.
- An itinerary of more than 500,000 positions, counted as `itinerary` counts them, is refused with `PAYLOAD_TOO_LARGE` at `["input"]`, naming none of its fields, and no URL is minted. The count comes after every other refusal, `NOT_FOUND` included.
- A draft is exported only under a session token naming a member; one minted without `user_id` exports the published snapshot. An organization whose agreement does not include Map Publishing is refused with `PAYMENT_REQUIRED` when exporting a draft. See the `mountaya-auth` skill.

## analyzeGeometry

Surface, way type, slope and duration of a line you already hold, such as a GPX track or a drawn line. Every routed result already carries the same analysis under `analysis`, so do not call this for a route you just computed.

```graphql
{
  analyzeGeometry(input: { activity: HIKING_AND_TRAIL, coordinates: [[6.8667, 45.9195], [6.8712, 45.9231], [6.8790, 45.9160]] }) {
    duration
    analysis {
      elevation { ascent descent }
      elevations
      surfaceInfo { fromIndex toIndex value }
      wayTypeInfo { fromIndex toIndex value }
      slopeInfo { fromIndex toIndex value }
      advisories { tollway restrictedAccess }
    }
  }
}
```

| Argument | Bound |
| --- | --- |
| `activity`, `coordinates` | Required. `coordinates` holds 2 to 10,000 positions, along a line at most 500 km long, measured along its positions. A longer line is `VALIDATION_FAILED` at `["input", "coordinates"]`, refused before any elevation or routing work |
| `speed` | Optional, a finite number greater than 0 |

- `elevations` holds one value per input coordinate, in order. `fromIndex` and `toIndex` are inclusive.
- Surface, way-type and trail-difficulty classification covers `HIKING_AND_TRAIL`, `PROFESSIONAL_TRAIL`, `RUNNING` and `ROAD_CYCLING`. The four winter activities return those three lists empty, with elevation, slope and speed still filled in. `GRAVEL_BIKE` and `MOUNTAIN_BIKE` are unavailable, so `analyzeGeometry` refuses them with `VALIDATION_FAILED` at `["input", "activity"]`. See `references/activities-and-enums.md`.
- `UNKNOWN` in a surface, way-type or difficulty range means "not classified". It is not a finding about the ground. A stretch the routing engine failed to classify on Mountaya's side is `UNKNOWN` too, and the field then carries an `INTERNAL_ERROR` entry beside the analysis and is recorded as a failure.
- A vertex beyond 85.0511 degrees of latitude, past the elevation source's coverage, reads `0` in `elevations` (on `directions` and `suggestions` too) and is left out of the ascent, descent, altitude, gradient and slope figures.

## terrainSamples, terrainProfile, terrainGrid

Elevation, slope and aspect from the digital elevation model, independent of any route.

| You have | Use | Bounds |
| --- | --- | --- |
| Specific points | `terrainSamples` | `locations`: 1 to 100 |
| A line | `terrainProfile` | `coordinates`: 2 to 10,000, along a line at most 500 km long. `spacingMeters`: 10 to 1000, default 100 |
| An area | `terrainGrid` | `bbox` of at most 100 km². `cols`, `rows`: 2 to 64 each, default 16 |

```graphql
{
  terrainProfile(input: { coordinates: [[6.8667, 45.9195], [6.8712, 45.9231], [6.879, 45.916]], spacingMeters: 50 }) {
    count coveredCount zoom resolutionMeters
    samples { point distanceMeters elevation slope aspect aspectOctant steepnessBand }
  }
}
```

- Every result reports `count` (points asked for) and `coveredCount` (points the model answered). A point outside coverage has null `elevation`, `slope` and `aspect`.
- `slope` is degrees. `aspect` is a downhill compass bearing from 0 to 360 where 0 is north, and is null on flat ground.
- `aspectOctant` and `steepnessBand` use the vocabulary of the aspect and steepness map overlays, so a value matches the legend a user sees. `steepnessBand` starts at 25 degrees (`FROM_25_TO_30` to `ABOVE_45`) and is null on gentler ground, where `slope` still carries the reading.
- `spacingMeters` is a target in both directions: every input vertex is kept, so a sample after a bend sits closer, and a very long line is sampled coarser. Read each sample's own `distanceMeters`. It is populated by `terrainProfile` only.
- `terrainGrid` returns `cells` instead of `samples` and echoes `cols` and `rows`. A grid finer than `resolutionMeters` returns the same ground twice: narrow the box instead of raising the resolution.
- Each query reads at most 256 distinct elevation tiles at zoom 14, counted from the laid-out points before any is fetched. More is `VALIDATION_FAILED` at `["input", "locations"]`, `["input", "coordinates"]` or `["input", "bbox"]`. A tile covers less ground toward the poles, so a full 64 by 64 grid over 100 km² fits up to about 70 degrees of latitude, and nearer the poles needs a smaller box or fewer cells.

## Keeping usage low

- Introspect at most once per task. The script caches the schema for 24 hours.
- Batch with `matrix` (and `sources: [0]` for one origin) instead of looping over pairs.
- Ask for the largest `candidates` you might need in one `suggestions` call.
- Skip `geometry` when distance and duration are enough, and skip `analysis` when `summary` is enough.
- Enable only the `search` targets you will read. Each one is a separate lookup, and each adds latency.
- Up to four root fields fit in one operation. Use aliases to send related queries together: the per-minute limit counts the request once, while a monthly allowance counts each root field answered without an error.

## Traps to avoid

- Passing `[latitude, longitude]`.
- Omitting `candidates` on `suggestions`. It is required.
- Expecting `reverseGeocode` to return several places. Its `limit` defaults to 1.
- Selecting `waytypeInfo` or `surfaceInfo` at the root of `analyzeGeometry`. The ranges sit under `analysis`, and the field is `wayTypeInfo`.
- Pairing `speed` with `rangeType: DISTANCE` on `isochrones`.
- Sending `variant` with `GPX` or any format other than `FIT` and `TCX`.
- Treating an `APPLIED` avoidance as a guarantee. Read the advisories.
- Reading an empty `search` result as "nothing matched" before checking which targets were enabled and whether `errors` is empty.
- Multiplying a profile sample's index by `spacingMeters`.
- Calling `analyzeGeometry`, `pois` or a terrain query automatically after returning a route. Offer it and wait.
