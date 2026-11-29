# Activities and enums

Read this before choosing an `activity` or passing an enum value. Everything here is a snapshot of contract `v0.10.0` taken 2026-11. Which activities route and which are analyzed changes as the product grows, so verify with `python3 scripts/introspect.py` or https://docs.mountaya.com/en/concepts/ before telling a user an activity is or is not supported.

## Contents

1. [Activities](#activities)
2. [What each activity can do](#what-each-activity-can-do)
3. [Enums you pass](#enums-you-pass)
4. [Enums you read](#enums-you-read)
5. [Traps to avoid](#traps-to-avoid)

## Activities

The Map Publishing iframe and the Map Studio API take the kebab-case wire form of the `ActivitySlug` enum value: the same value lowercased, each underscore turned into a hyphen. The Data API takes the enum value itself, and the Tile API the kebab-case form. That one transform maps every enum the surfaces share.

| Activity | Data API value | Wire form | Default speed | Waypoint snapping |
| --- | --- | --- | --- | --- |
| Hiking and trail running | `HIKING_AND_TRAIL` | `hiking-and-trail` | about 4.5 km/h | about 400 m |
| Professional trail | `PROFESSIONAL_TRAIL` | `professional-trail` | about 8 km/h | unlimited |
| Running | `RUNNING` | `running` | about 10 km/h | about 400 m |
| Road cycling | `ROAD_CYCLING` | `road-cycling` | about 25 km/h | not stated |
| Gravel biking | `GRAVEL_BIKE` | `gravel-bike` | unavailable | not applicable |
| Mountain biking | `MOUNTAIN_BIKE` | `mountain-bike` | unavailable | not applicable |
| Backcountry skiing | `BACKCOUNTRY_SKIING` | `backcountry-skiing` | about 4 km/h | not applicable |
| Ski touring | `SKI_TOURING` | `ski-touring` | about 4 km/h | unlimited |
| Cross-country skiing | `CROSS_COUNTRY_SKIING` | `cross-country-skiing` | about 8 km/h | about 400 m |
| Snowshoe walking | `SNOWSHOE_WALKING` | `snowshoe-walking` | about 3.5 km/h | up to a few km |

**Default speed** is the pace on level ground that durations start from when no `speed` is passed. The travel-time model then slows each stretch on a climb, a coarse surface or a technical trail.

**Waypoint snapping** is how far a waypoint may sit from a routable way before the request is refused. Professional trail and ski touring remove the limit on purpose, so a route can start or end far off-network.

## What each activity can do

| Activity | Routes (`directions`, `suggestions`, `isochrones`, `matrix`) | Surface, way-type and trail-difficulty analysis |
| --- | --- | --- |
| Hiking and trail running | Yes | Yes |
| Professional trail | Yes, off-network | Yes |
| Running | Yes | Yes |
| Road cycling | Yes, on the paved network | Yes, trail difficulty on the mountain-biking scale |
| Gravel biking, mountain biking | No. Unavailable: every query refuses them, `analyzeGeometry` included | No |
| Backcountry skiing | No. Freehand line only: the client draws the route | No |
| Ski touring | Yes, off-network | No |
| Cross-country skiing | Yes | No |
| Snowshoe walking | Yes | No |

- All ten values pass GraphQL enum validation, so the schema alone does not say what an activity can do. A routing query does not accept an activity that has no routing profile, backcountry skiing, and no query accepts the two unavailable ones, gravel biking and mountain biking: they fail with `VALIDATION_FAILED` at `["input", "activity"]`.
- `slopeInfo` and `speedInfo` need no road network and are populated for every activity that returns an analysis. `surfaceInfo`, `wayTypeInfo` and `trailDifficultyInfo` are populated for the four analyzed activities only, so check that the lists are not empty before reporting a surface breakdown.
- For a route with a full surface and way-type breakdown, use hiking and trail running, professional trail, running or road cycling.

## Enums you pass

| Enum | Values |
| --- | --- |
| `Language` | `EN`, `FR`, `ES`, `IT`, `DE`, `ZH`, `JA`. Only `EN` and `FR` localize place names today. Error messages follow the `Accept-Language` header |
| `GeocodeLayer` | Coarsest to finest: `COUNTRY`, `REGION`, `COUNTY`, `CITY`, `DISTRICT`, `POSTCODE`, `STREET`, `HOUSE`, `POI`, `NATURAL` |
| `POICategory` | `HUT`, `PEAK`, `PASS`, `VIEWPOINT`, `PARKING`, `WATER_SOURCE`, `CAFE`, `RESTAURANT`, `SUPERMARKET`, `PHARMACY`, `TOILETS`, `CAMPSITE`, `SHELTER`, `CABLE_CAR`, `BUS_STATION`, `TRAIN_STATION`, `AIRPORT`, `ACCOMMODATION`, `CARAVAN_SITE`, `HOSPITAL` |
| `RouteHazard` | `TOLLWAY`, `RESTRICTED_ACCESS` |
| `RangeType` | `TIME`, `DISTANCE` |
| `MatrixMetric` | `DURATION`, `DISTANCE` |
| `ExportFormat` | `GPX`, `GEOJSON`, `KML`, `KMZ`, `FIT`, `TCX`, `CSV` |
| `ExportVariant` | `COURSE`, `ACTIVITY` |

The `categories` argument of `geocode`, `reverseGeocode` and `search` is not an enum list. It is an object of booleans, each defaulting to `true`: `populatedPlace`, `administrativeArea`, `country`, `naturalFeature`, `transitStation`, `amenity`, `address`, `other`. Set the ones to exclude to `false`.

## Enums you read

| Enum | Where it appears |
| --- | --- |
| `AvoidanceOutcome` | `avoidance` on a `directions` route: `NOT_REQUESTED`, `NOT_NEEDED`, `APPLIED`, `NO_ROUTE` |
| `AspectOctant` | Terrain samples: `NORTH`, `NORTH_EAST`, `EAST`, `SOUTH_EAST`, `SOUTH`, `SOUTH_WEST`, `WEST`, `NORTH_WEST` |
| `SteepnessBand` | Terrain samples: `FROM_25_TO_30`, `FROM_30_TO_35`, `FROM_35_TO_40`, `FROM_40_TO_45`, `ABOVE_45` |
| `PlaceCategory` | `category` on a place |
| `SurfaceType`, `WayType`, `TrailDifficultyType`, `ManeuverType`, `TollwayType`, `RoadAccessRestrictionType` | Analysis ranges and steps |
| `ZoneLevel`, `ZoneMode`, `MatchedField`, `OSMType`, `WaypointAmenity` | Search results and itineraries |
| `ErrorCode` | `extensions.code` on an error entry |

Run `python3 scripts/introspect.py` for the full value lists of the enums not spelled out here. They are long and they grow.

`TrailDifficultyType` names its own scale: walking activities are graded on the SAC hiking scale and cycling activities on the mountain-biking scale. Most ways carry no difficulty tag, so `UNKNOWN` is the common value and means "not classified", not "easy".

## Traps to avoid

- Passing the wire form (`hiking-and-trail`) to the Data API, or the enum value (`HIKING_AND_TRAIL`) to the Tile API or the iframe.
- Writing the wire form without its hyphens. The slug is `hiking-and-trail`.
- Asking `directions` for backcountry skiing. It has no routing profile.
- Telling a user that gravel or mountain biking is available. Of the cycling activities only road cycling is, as of 2026-11: the other two are unavailable, and every query refuses them.
- Reporting an empty `surfaceInfo` as "no surface data on this trail". For the winter activities the classification is not produced at all.
- Passing `categories: [NATURAL_FEATURE]` to `geocode`. It takes the boolean object.
- Quoting a default speed as a promise. They are approximate and can be retuned.
