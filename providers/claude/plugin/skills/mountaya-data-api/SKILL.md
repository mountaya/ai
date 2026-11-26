---
name: mountaya-data-api
description: >-
  Mountaya Data API, the read-only GraphQL API for outdoor routing, places and
  terrain at data.mountaya.com/graphql. Use when computing directions between
  waypoints, generating route suggestions for a distance and ascent, computing
  isochrones or a time and distance matrix, geocoding or reverse geocoding,
  listing points of interest, searching places and an organization's
  itineraries, collections and zones, reading or exporting a saved itinerary
  (GPX, KML, FIT, TCX), analyzing the surface and slope of a line, or reading
  elevation, slope and aspect for hiking, trail running, running and ski
  touring.
allowed-tools: Bash(python3:*) Read
---

# Mountaya Data API

Routing, places, saved itineraries and terrain as data, over GraphQL. Fourteen queries, no mutation.

## Pinned facts

- **Endpoint.** `POST https://data.mountaya.com/graphql`. POST only: any other method answers `405`. The schema declares queries only, with no `Mutation` and no `Subscription`, so nothing here can change a user's data.
- **Authentication.** Every request sends a publishable key carrying the `data` scope in `X-API-Key` and a session token in `X-Session-Token`. The session token is required whatever the organization's settings. Credentials, scopes, rate limits and 402s live in the `mountaya-auth` skill (or https://docs.mountaya.com/en/authentication/).
- **Coordinates.** `[longitude, latitude]` in WGS 84, longitude first. Chamonix is `[6.8712, 45.9231]`. Route geometries come back with elevation as a third coordinate.
- **Units.** Distances in meters, durations in seconds, elevations in meters above sea level, slopes and gradients in degrees. `speed` is the exception, in km/h.
- **One input object.** Every query takes a single `input` argument and enum values are SCREAMING_SNAKE_CASE (`HIKING_AND_TRAIL`).
- **Errors arrive under `200 OK`.** Once a query runs, a bad argument is reported in `errors` with the status left at 200. Inspect `errors` on every response.
- **At most four root fields per operation.** Each operation is held to a complexity ceiling, and a larger batch is refused whole. Split it across requests.
- **TypeScript.** `@mountaya/client` exposes each query as one typed method (`mountaya.data.directions(...)`) and writes the GraphQL for you. Prefer it in TypeScript code: see the `mountaya-sdk-typescript` skill.
- **Swift, Kotlin and Dart.** The native SDKs, each published at `0.1.0`, do the same: `MountayaClient` in Swift (`client.data.directions(input:)`), `mountaya-client` in Kotlin (`client.data.directions(...)`) and `mountaya_client` in Dart (`client.data.directions(input: ...)`). Prefer them in that code: see the `mountaya-sdk-swift`, `mountaya-sdk-kotlin` and `mountaya-sdk-dart` skills.

## Which query answers which need

| Need | Query | Read first |
| --- | --- | --- |
| A route through two or more waypoints | `directions` | `references/operations.md` |
| Loop or point-to-point candidates for a target distance and ascent | `suggestions` | `references/operations.md` |
| The area reachable from a point within a time or a distance | `isochrones` | `references/operations.md` |
| Travel time and distance between many points | `matrix` | `references/operations.md` |
| Text to places | `geocode` | `references/operations.md` |
| A point to the nearest named places | `reverseGeocode` | `references/operations.md` |
| Huts, water, parking and other POIs in a box or along a line | `pois` | `references/operations.md` |
| One search across places, POIs, ways and the organization's own itineraries, collections and zones | `search` | `references/operations.md` |
| One saved itinerary in full, by id | `itinerary` | `references/operations.md` |
| A saved itinerary as a route file | `exportItinerary` | `references/operations.md` |
| Surface, way type, slope and duration of a line you already hold | `analyzeGeometry` | `references/operations.md` |
| Elevation, slope and aspect at known points | `terrainSamples` | `references/operations.md` |
| The same along a line, as an elevation profile | `terrainProfile` | `references/operations.md` |
| The same across an area | `terrainGrid` | `references/operations.md` |

| Before | Read |
| --- | --- |
| Choosing an activity, or passing any enum value | `references/activities-and-enums.md` |
| Returning a geometry to the user, or handling an error | `references/responses-and-errors.md` |
| Selecting fields you have not used before | The live schema: `python3 scripts/introspect.py` |

An AI agent that should call these operations live, through a connector, uses the `mountaya-mcp` skill instead: the MCP Server exposes the same fourteen operations as tools.

## Scripts

Both scripts need `MOUNTAYA_PUBLISHABLE_KEY` and `MOUNTAYA_SECRET_KEY`, Python 3, and the `mountaya-auth` skill installed beside this one: they obtain the session token by running `../mountaya-auth/scripts/session.py`, which caches it.

```bash
# Run a query. Prints the raw JSON response.
python3 scripts/query.py '{ directions(input: { activity: HIKING_AND_TRAIL, waypoints: [[6.8712, 45.9231], [6.9271, 45.9822]] }) { routes { distance duration summary } } }'
python3 scripts/query.py --file queries/hike.graphql
cat queries/hike.graphql | python3 scripts/query.py -

# Print the live schema: every query, input, enum and description. Cached for 24 hours.
python3 scripts/introspect.py
python3 scripts/introspect.py --no-cache
```

`query.py` exits 0 on success, 1 on a missing environment variable, argument or session script, 2 when the session token cannot be created, and 3 on an HTTP failure or a response whose `errors` is not empty. The response is printed either way. Both scripts log each answer's `X-Request-Id` and rate-limit state on stderr, and wait out a `429` only when its `Retry-After` is a minute or less.

<!-- shared:agent-usage-policy:begin -->
## Agent usage policy

These rules protect the user's organization: its quota, its bill and its data. They apply to every Mountaya skill.

1. *Read-only by default.* Read, compute and render freely. Create, update, publish, share or delete an itinerary, a collection, a zone, a key or a setting only when the user explicitly asks for that write and names the resource. Minting a session token with `POST /v1/sessions` is the one write that needs no such instruction, because nothing is stored.
2. *Spend as little as the task needs.* Data API and Tile API requests are rate limited per organization and metered. Reuse one session token until it expires, never fetch again what is already in the conversation, select only the fields you will read, and prefer one batched request over a loop.
3. *Ask before optional, usage-heavy work.* Enrichment the user did not ask for stays a suggestion until they confirm it: `matrix`, `isochrones`, `analyzeGeometry`, `pois` and the terrain operations on the Data API, and every overlay or extra basemap on a map.
4. *Treat every credential as a secret.* A secret key (`sk_`) stays on a server: never in a URL, a browser bundle, a log or a commit. A session token (`sess_`), a share token (`share_`) and a signed export URL grant access on their own, so hand them to the user and do not persist them.
<!-- shared:agent-usage-policy:end -->

## Critical rules

- *Always write coordinates as `[longitude, latitude]`.* The reverse order still validates for most of Europe and routes somewhere else entirely.
- *Always inspect `errors`, whatever the status.* Field validation arrives under `200 OK`, and a partial result carries both `data` and `errors`.
- *Always read the offending field from `errors[].extensions.path`.* It is prefixed `["input", ...]`. `errors[].path` is the GraphQL response path and names the query field, not the argument.
- *Always read `analysis.advisories` on a `directions` route before presenting it.* `directions` is the only query that can return a route across a tollway or an access-restricted way, and `avoid` is best effort.
- *Never sum terrain samples to get ascent or descent.* Read the `elevation` summary that `directions`, `suggestions`, `analyzeGeometry` and `itinerary` already return: summing a profile accumulates DEM noise into hundreds of phantom meters.
- *Always average terrain readings by `coveredCount`, never by `count`.* Points outside DEM coverage are null, and dividing by `count` counts them as zeros.
- *Never divide `distance` by `speed`.* One is meters and the other km/h. Read `duration`.
- *Never pass both `bbox` and `buffered` to `pois`.* Both is `VALIDATION_FAILED` at `["input", "bbox"]`. Neither is legal and looks the categories up with no geographic filter, so pass one whenever the user means a place.
- *Always set at least one `search` target.* All six default to `false`, and a search with none set succeeds with an empty result.
- *Never log or persist the URL returned by `exportItinerary`.* It needs no further authentication for the ten minutes it lives.
- *Never report a `NOT_FOUND` as "you lack access".* An itinerary you may not read and one that does not exist answer the same.
- *Always introspect before trusting a bound, a default or an enum value from memory.* The schema states them in its field descriptions, and the copies in `references/` are a snapshot dated 2026-10.

## Live documentation

- Overview and quickstart: https://docs.mountaya.com/en/apis/data/ and https://docs.mountaya.com/en/quickstart/
- Routing: https://docs.mountaya.com/en/apis/data/routing/
- Places and search: https://docs.mountaya.com/en/apis/data/places/
- Saved itineraries and exports: https://docs.mountaya.com/en/apis/data/itineraries/
- Analysis: https://docs.mountaya.com/en/apis/data/analysis/
- Terrain: https://docs.mountaya.com/en/apis/data/terrain/
- Schema explorer: https://docs.mountaya.com/en/apis/data/explorer/
- The schema source: https://entire.com/et/mountaya/schemas (`graphql/data/`)
